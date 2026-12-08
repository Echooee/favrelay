import type { Context, MiddlewareHandler } from "hono";
import { sha256Hex } from "./crypto";
import type { AppConfig, Env } from "./config";

export const SESSION_COOKIE_NAME = "favrelay_session";

export const STRICT_CSP =
  "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'";

export interface AuthContextUser {
  id: number;
  username: string;
  created_at: string;
}

export type AuthSource = "bearer" | "cookie";

export interface AppVariables {
  config: AppConfig;
  user?: AuthContextUser;
  authSource?: AuthSource;
  tokenHash?: string;
}

export type AppHonoEnv = {
  Bindings: Env;
  Variables: AppVariables;
};

export interface BookmarkNode {
  type: "bookmark" | "folder" | "separator";
  title?: string;
  url?: string;
  children?: BookmarkNode[];
}

export interface BookmarkSnapshot {
  version: number;
  roots: {
    bar: BookmarkNode[];
    other: BookmarkNode[];
    mobile: BookmarkNode[];
    menu?: BookmarkNode[];
  };
}

const USERNAME_RE = /^[a-zA-Z0-9_-]{3,32}$/;
const MAX_SNAPSHOT_DEPTH = 64;
const MAX_SNAPSHOT_NODES = 50_000;

export function applySecurityHeaders(headers: Headers, isApi: boolean): void {
  headers.set("Content-Security-Policy", STRICT_CSP);
  headers.set("X-Content-Type-Options", "nosniff");
  headers.set("X-Frame-Options", "DENY");
  headers.set("Referrer-Policy", "no-referrer");
  headers.set("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
  if (isApi) {
    headers.set("Cache-Control", "no-store");
  }
}

export const securityHeadersMiddleware: MiddlewareHandler<AppHonoEnv> = async (c, next) => {
  await next();
  const isApi = c.req.path.startsWith("/api/");
  applySecurityHeaders(c.res.headers, isApi);
};

export function isLocalhostHostname(hostname: string): boolean {
  const lower = hostname.toLowerCase();
  return lower === "localhost" || lower === "127.0.0.1" || lower === "[::1]" || lower === "::1";
}

export function isHttpsRequest(c: Context<AppHonoEnv>): boolean {
  try {
    const url = new URL(c.req.url);
    if (url.protocol === "https:") return true;
  } catch {
    // ignore
  }
  const forwardedProto = c.req.header("x-forwarded-proto");
  if (forwardedProto) {
    const first = forwardedProto.split(",")[0].trim().toLowerCase();
    if (first === "https") return true;
  }
  return false;
}

export function buildSessionCookie(
  c: Context<AppHonoEnv>,
  token: string,
  maxAgeSeconds: number
): string {
  const parts = [
    `${SESSION_COOKIE_NAME}=${token}`,
    "HttpOnly",
    "SameSite=Strict",
    "Path=/",
    `Max-Age=${Math.max(0, Math.floor(maxAgeSeconds))}`,
  ];
  if (isHttpsRequest(c)) {
    parts.push("Secure");
  }
  return parts.join("; ");
}

export function buildClearSessionCookie(c: Context<AppHonoEnv>): string {
  const parts = [
    `${SESSION_COOKIE_NAME}=`,
    "HttpOnly",
    "SameSite=Strict",
    "Path=/",
    "Max-Age=0",
  ];
  if (isHttpsRequest(c)) {
    parts.push("Secure");
  }
  return parts.join("; ");
}

export function parseCookieValue(cookieHeader: string | undefined, name: string): string | null {
  if (!cookieHeader) return null;
  const pairs = cookieHeader.split(";");
  for (const pair of pairs) {
    const idx = pair.indexOf("=");
    if (idx <= 0) continue;
    const key = pair.slice(0, idx).trim();
    if (key === name) {
      return pair.slice(idx + 1).trim() || null;
    }
  }
  return null;
}

export function extractBearerToken(authHeader: string | undefined): string | null {
  if (!authHeader) return null;
  const match = /^Bearer\s+(\S+)$/i.exec(authHeader.trim());
  return match ? match[1] : null;
}

export function getExpectedRequestOrigin(c: Context<AppHonoEnv>): string | null {
  try {
    const url = new URL(c.req.url);
    const hostHeader = c.req.header("host")?.trim();
    const proto = isHttpsRequest(c) ? "https:" : url.protocol;
    const host = hostHeader || url.host;
    if (!host) return null;
    return `${proto}//${host}`.toLowerCase();
  } catch {
    return null;
  }
}

export function isSameOriginWriteRequest(c: Context<AppHonoEnv>): boolean {
  const expectedOrigin = getExpectedRequestOrigin(c);
  if (!expectedOrigin) return false;

  const originHeader = c.req.header("origin")?.trim();
  if (originHeader) {
    try {
      return new URL(originHeader).origin.toLowerCase() === expectedOrigin;
    } catch {
      return false;
    }
  }

  const refererHeader = c.req.header("referer")?.trim();
  if (refererHeader) {
    try {
      return new URL(refererHeader).origin.toLowerCase() === expectedOrigin;
    } catch {
      return false;
    }
  }

  return false;
}

/**
 * Enforce CSRF same-origin validation on any state-changing request that is not using Bearer token auth.
 */
export function enforceCookieCsrf(c: Context<AppHonoEnv>): boolean {
  const authHeader = c.req.header("authorization");
  if (extractBearerToken(authHeader)) {
    return true;
  }
  return isSameOriginWriteRequest(c);
}

export function validateUsername(raw: unknown): { ok: true; username: string } | { ok: false; error: string } {
  if (typeof raw !== "string") {
    return { ok: false, error: "用户名格式无效" };
  }
  const trimmed = raw.trim();
  if (!USERNAME_RE.test(trimmed)) {
    return { ok: false, error: "用户名必须为 3-32 位字母、数字、下划线或横线" };
  }
  return { ok: true, username: trimmed.toLowerCase() };
}

export function validatePassword(raw: unknown): { ok: true; password: string } | { ok: false; error: string } {
  if (typeof raw !== "string") {
    return { ok: false, error: "密码格式无效" };
  }
  if (raw.length < 6) {
    return { ok: false, error: "密码长度至少需要 6 位" };
  }
  if (raw.length > 256) {
    return { ok: false, error: "密码长度不能超过 256 位" };
  }
  return { ok: true, password: raw };
}

export function validateProfileName(raw: unknown): { ok: true; name: string } | { ok: false; error: string } {
  if (typeof raw !== "string") {
    return { ok: false, error: "档案名无效" };
  }
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 64) {
    return { ok: false, error: "档案名长度必须在 1-64 个字符之间" };
  }
  if (trimmed === "." || trimmed === ".." || trimmed.includes("..") || /[\x00-\x1f/\\]/.test(trimmed)) {
    return { ok: false, error: "档案名包含非法字符" };
  }
  return { ok: true, name: trimmed };
}

export function sanitizeDeviceOrBrowserLabel(raw: unknown, fallback: string): string {
  if (typeof raw !== "string") return fallback;
  const cleaned = raw.replace(/[\x00-\x1f\x7f]/g, "").trim().slice(0, 64);
  return cleaned || fallback;
}

export function isSafeHttpUrl(url: unknown): boolean {
  if (typeof url !== "string") return false;
  const trimmed = url.trim();
  if (!trimmed) return false;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}

export function validateAndNormalizeSnapshot(
  raw: unknown
):
  | { ok: true; snapshot: BookmarkSnapshot; bookmarkCount: number; folderCount: number }
  | { ok: false; error: string } {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { ok: false, error: "书签快照格式无效" };
  }
  const obj = raw as Record<string, unknown>;
  if (!obj.roots || typeof obj.roots !== "object" || Array.isArray(obj.roots)) {
    return { ok: false, error: "书签快照缺少 roots 对象" };
  }

  const rawRoots = obj.roots as Record<string, unknown>;
  let nodeBudget = MAX_SNAPSHOT_NODES;
  let bookmarkCount = 0;
  let folderCount = 0;

  function sanitizeNodeList(list: unknown, depth: number): BookmarkNode[] {
    if (!Array.isArray(list)) {
      throw new Error("书签节点列表必须为数组");
    }
    if (depth > MAX_SNAPSHOT_DEPTH) {
      throw new Error("书签目录层级过深");
    }
    const out: BookmarkNode[] = [];
    for (const item of list) {
      nodeBudget -= 1;
      if (nodeBudget < 0) {
        throw new Error("书签节点数量超过上限");
      }
      if (!item || typeof item !== "object" || Array.isArray(item)) {
        throw new Error("书签节点结构无效");
      }
      const node = item as Record<string, unknown>;
      if (node.type === "separator") {
        out.push({ type: "separator" });
      } else if (node.type === "bookmark") {
        if (typeof node.url !== "string" || node.url.length === 0 || node.url.length > 8192) {
          throw new Error("书签 URL 无效");
        }
        const title = typeof node.title === "string" ? node.title.slice(0, 1024) : "";
        bookmarkCount += 1;
        out.push({
          type: "bookmark",
          title,
          url: node.url,
        });
      } else if (node.type === "folder") {
        const title = typeof node.title === "string" ? node.title.slice(0, 512) : "";
        const children = sanitizeNodeList(node.children ?? [], depth + 1);
        folderCount += 1;
        out.push({
          type: "folder",
          title,
          children,
        });
      } else {
        throw new Error("未知书签节点类型");
      }
    }
    return out;
  }

  try {
    const roots: BookmarkSnapshot["roots"] = {
      bar: sanitizeNodeList(rawRoots.bar ?? [], 1),
      other: sanitizeNodeList(rawRoots.other ?? [], 1),
      mobile: sanitizeNodeList(rawRoots.mobile ?? [], 1),
    };
    if (rawRoots.menu !== undefined) {
      roots.menu = sanitizeNodeList(rawRoots.menu, 1);
    }
    return {
      ok: true,
      snapshot: {
        version: 1,
        roots,
      },
      bookmarkCount,
      folderCount,
    };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : "书签快照校验失败",
    };
  }
}

export function getClientIp(c: Context<AppHonoEnv>): string {
  const cfIp = c.req.header("cf-connecting-ip")?.trim();
  if (cfIp) return cfIp;
  const xff = c.req.header("x-forwarded-for")?.trim();
  if (xff) {
    const first = xff.split(",")[0].trim();
    if (first) return first;
  }
  return "127.0.0.1";
}

export async function buildRateLimitKey(
  scope: string,
  ip: string,
  salt: string
): Promise<string> {
  const dayBucket = new Date().toISOString().slice(0, 10);
  const ipHash = await sha256Hex(`${salt}:${dayBucket}:${scope}:${ip}`);
  return `${scope}:${ipHash}`;
}

export async function readJsonBodyWithLimit<T>(
  c: Context<AppHonoEnv>,
  maxBodyBytes: number
): Promise<{ ok: true; data: T } | { ok: false; status: 400 | 413; error: string }> {
  const contentLengthHeader = c.req.header("content-length");
  if (contentLengthHeader) {
    const declared = Number.parseInt(contentLengthHeader, 10);
    if (Number.isFinite(declared) && declared > maxBodyBytes) {
      return { ok: false, status: 413, error: "请求体大小超过限制" };
    }
  }

  const rawBody = c.req.raw.body;
  if (!rawBody) {
    return { ok: false, status: 400, error: "请求体不能为空" };
  }

  const reader = rawBody.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value || value.byteLength === 0) continue;
      total += value.byteLength;
      if (total > maxBodyBytes) {
        await reader.cancel("Request body exceeds limit");
        return { ok: false, status: 413, error: "请求体大小超过限制" };
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }

  if (total === 0) {
    return { ok: false, status: 400, error: "请求体不能为空" };
  }

  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }

  try {
    const text = new TextDecoder().decode(merged);
    const parsed = JSON.parse(text) as T;
    return { ok: true, data: parsed };
  } catch {
    return { ok: false, status: 400, error: "JSON 格式无效" };
  }
}
