/**
 * Pure helpers for server URL normalization, origin permissions, and web page links.
 */

export function normalizeServerBaseUrl(rawUrl, fallbackUrl = "") {
  const candidate = String(rawUrl || "").trim() || String(fallbackUrl || "").trim();
  if (!candidate) {
    throw new Error("请先输入同步服务器地址（例如 https://your-worker.workers.dev）");
  }
  let parsed;
  try {
    parsed = new URL(candidate);
  } catch {
    throw new Error("服务器地址格式无效，请输入完整 http(s):// 地址");
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error("服务器地址必须使用 http:// 或 https://");
  }
  if (!parsed.host) {
    throw new Error("服务器地址缺少主机名");
  }
  const cleanPath = parsed.pathname.replace(/\/+$/, "");
  return `${parsed.origin}${cleanPath}`;
}

export function getOriginPatternFromUrl(serverBaseUrl) {
  if (!serverBaseUrl) return null;
  try {
    const parsed = new URL(serverBaseUrl);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return null;
    }
    return `${parsed.origin}/*`;
  } catch {
    return null;
  }
}

export function getDisplayHost(serverBaseUrl) {
  if (!serverBaseUrl) return "未配置";
  try {
    return new URL(serverBaseUrl).host;
  } catch {
    return String(serverBaseUrl || "");
  }
}

export function buildWebBookmarksUrl(serverBaseUrl) {
  const normalized = normalizeServerBaseUrl(serverBaseUrl);
  return `${normalized}/web/`;
}
