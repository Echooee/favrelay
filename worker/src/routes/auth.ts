import { Hono, type MiddlewareHandler } from "hono";
import {
  constantTimeEqualStrings,
  generateSessionToken,
  hashPassword,
  sha256Hex,
  verifyPassword,
} from "../crypto";
import {
  checkAndConsumeRateLimit,
  createSession,
  createUser,
  deleteAllSessionsForUser,
  deleteSessionByTokenHash,
  getActiveSessionUser,
  getUserById,
  getUserByUsername,
  touchSession,
  updateUserPassword,
} from "../db";
import {
  type AppHonoEnv,
  SESSION_COOKIE_NAME,
  buildClearSessionCookie,
  buildRateLimitKey,
  buildSessionCookie,
  enforceCookieCsrf,
  extractBearerToken,
  getClientIp,
  isSameOriginWriteRequest,
  parseCookieValue,
  readJsonBodyWithLimit,
  validatePassword,
  validateUsername,
} from "../security";

// Precomputed PBKDF2-SHA256 dummy hash (100k iterations) to equalize login timing on unknown usernames.
const DUMMY_PASSWORD_HASH =
  "pbkdf2_sha256$100000$AAAAAAAAAAAAAAAAAAAAAA==$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=";

export const requireAuth: MiddlewareHandler<AppHonoEnv> = async (c, next) => {
  const bearer = extractBearerToken(c.req.header("authorization"));
  const cookieToken = parseCookieValue(c.req.header("cookie"), SESSION_COOKIE_NAME);

  const token = bearer || cookieToken;
  const authSource = bearer ? "bearer" : cookieToken ? "cookie" : null;

  if (!token || !authSource) {
    return c.json({ detail: "未登录或登录已过期" }, 401);
  }

  const tokenHash = await sha256Hex(token);
  const nowIso = new Date().toISOString();
  const session = await getActiveSessionUser(c.env.DB, tokenHash, nowIso);
  if (!session) {
    return c.json({ detail: "未登录或登录已过期" }, 401);
  }

  await touchSession(c.env.DB, session.sessionId, nowIso);
  c.set("user", session.user);
  c.set("authSource", authSource);
  c.set("tokenHash", tokenHash);
  await next();
};

export const authRoutes = new Hono<AppHonoEnv>();

authRoutes.get("/api/auth/config", (c) => {
  const config = c.get("config");
  return c.json({
    allow_registration: config.allowRegistration,
    invite_required: Boolean(config.inviteCode),
  });
});

authRoutes.post("/api/auth/register", async (c) => {
  const config = c.get("config");
  if (!config.allowRegistration) {
    return c.json({ detail: "当前服务器已关闭新用户注册" }, 403);
  }

  const nowSec = Math.floor(Date.now() / 1000);
  const rlKey = await buildRateLimitKey("register", getClientIp(c), config.rateLimitSalt);
  const rl = await checkAndConsumeRateLimit(
    c.env.DB,
    rlKey,
    config.rateLimitRegisterMax,
    config.rateLimitRegisterWindowSeconds,
    nowSec
  );
  if (!rl.allowed) {
    c.header("Retry-After", String(rl.retryAfterSeconds));
    return c.json({ detail: "注册请求过于频繁，请稍后再试" }, 429);
  }

  const bodyRes = await readJsonBodyWithLimit<{
    username?: unknown;
    password?: unknown;
    invite_code?: unknown;
  }>(c, config.maxBodyBytes);
  if (!bodyRes.ok) {
    return c.json({ detail: bodyRes.error }, bodyRes.status);
  }

  const usernameRes = validateUsername(bodyRes.data.username);
  if (!usernameRes.ok) {
    return c.json({ detail: usernameRes.error }, 400);
  }

  const passwordRes = validatePassword(bodyRes.data.password);
  if (!passwordRes.ok) {
    return c.json({ detail: passwordRes.error }, 400);
  }

  if (config.inviteCode) {
    const providedInvite =
      typeof bodyRes.data.invite_code === "string" ? bodyRes.data.invite_code.trim() : "";
    if (!constantTimeEqualStrings(providedInvite, config.inviteCode)) {
      return c.json({ detail: "邀请码无效" }, 403);
    }
  }

  const existing = await getUserByUsername(c.env.DB, usernameRes.username);
  if (existing) {
    return c.json({ detail: "该用户名已被注册" }, 409);
  }

  const passwordHash = await hashPassword(passwordRes.password);
  const now = new Date();
  const nowIso = now.toISOString();

  let user;
  try {
    user = await createUser(c.env.DB, usernameRes.username, passwordHash, nowIso);
  } catch (err) {
    const msg = err instanceof Error ? err.message : "";
    if (/unique/i.test(msg)) {
      return c.json({ detail: "该用户名已被注册" }, 409);
    }
    throw err;
  }

  const token = generateSessionToken();
  const tokenHash = await sha256Hex(token);
  const ttlSeconds = config.sessionTtlDays * 86400;
  const expiresAt = new Date(now.getTime() + ttlSeconds * 1000).toISOString();
  await createSession(c.env.DB, user.id, tokenHash, nowIso, expiresAt);

  c.header("Set-Cookie", buildSessionCookie(c, token, ttlSeconds));
  return c.json({ token, user }, 201);
});

authRoutes.post("/api/auth/login", async (c) => {
  const config = c.get("config");
  const nowSec = Math.floor(Date.now() / 1000);
  const rlKey = await buildRateLimitKey("login", getClientIp(c), config.rateLimitSalt);
  const rl = await checkAndConsumeRateLimit(
    c.env.DB,
    rlKey,
    config.rateLimitLoginMax,
    config.rateLimitLoginWindowSeconds,
    nowSec
  );
  if (!rl.allowed) {
    c.header("Retry-After", String(rl.retryAfterSeconds));
    return c.json({ detail: "登录尝试过于频繁，请稍后再试" }, 429);
  }

  const bodyRes = await readJsonBodyWithLimit<{
    username?: unknown;
    password?: unknown;
  }>(c, config.maxBodyBytes);
  if (!bodyRes.ok) {
    return c.json({ detail: bodyRes.error }, bodyRes.status);
  }

  const usernameRes = validateUsername(bodyRes.data.username);
  const rawPassword = typeof bodyRes.data.password === "string" ? bodyRes.data.password : "";
  if (!usernameRes.ok || !rawPassword || rawPassword.length > 256) {
    return c.json({ detail: "用户名或密码错误" }, 401);
  }

  const userRow = await getUserByUsername(c.env.DB, usernameRes.username);
  if (!userRow) {
    await verifyPassword(rawPassword, DUMMY_PASSWORD_HASH);
    return c.json({ detail: "用户名或密码错误" }, 401);
  }

  const valid = await verifyPassword(rawPassword, userRow.password_hash);
  if (!valid) {
    return c.json({ detail: "用户名或密码错误" }, 401);
  }

  const now = new Date();
  const nowIso = now.toISOString();
  const token = generateSessionToken();
  const tokenHash = await sha256Hex(token);
  const ttlSeconds = config.sessionTtlDays * 86400;
  const expiresAt = new Date(now.getTime() + ttlSeconds * 1000).toISOString();
  await createSession(c.env.DB, userRow.id, tokenHash, nowIso, expiresAt);

  c.header("Set-Cookie", buildSessionCookie(c, token, ttlSeconds));
  return c.json({
    token,
    user: {
      id: userRow.id,
      username: userRow.username,
      created_at: userRow.created_at,
    },
  });
});

authRoutes.get("/api/auth/me", requireAuth, (c) => {
  const user = c.get("user")!;
  return c.json(user);
});

authRoutes.post("/api/auth/logout", async (c) => {
  if (!enforceCookieCsrf(c)) {
    return c.json({ detail: "CSRF validation failed" }, 403);
  }

  const bearer = extractBearerToken(c.req.header("authorization"));
  const cookieToken = parseCookieValue(c.req.header("cookie"), SESSION_COOKIE_NAME);
  const token = bearer || cookieToken;
  if (token) {
    const tokenHash = await sha256Hex(token);
    await deleteSessionByTokenHash(c.env.DB, tokenHash);
  }

  c.header("Set-Cookie", buildClearSessionCookie(c));
  return c.json({ ok: true });
});

authRoutes.post("/api/auth/change-password", requireAuth, async (c) => {
  if (c.get("authSource") === "cookie" && !isSameOriginWriteRequest(c)) {
    return c.json({ detail: "CSRF validation failed" }, 403);
  }

  const config = c.get("config");
  const bodyRes = await readJsonBodyWithLimit<{
    current_password?: unknown;
    new_password?: unknown;
  }>(c, config.maxBodyBytes);
  if (!bodyRes.ok) {
    return c.json({ detail: bodyRes.error }, bodyRes.status);
  }

  const currentPassword =
    typeof bodyRes.data.current_password === "string" ? bodyRes.data.current_password : "";
  if (!currentPassword || currentPassword.length > 256) {
    return c.json({ detail: "当前密码错误" }, 401);
  }

  const newPasswordRes = validatePassword(bodyRes.data.new_password);
  if (!newPasswordRes.ok) {
    return c.json({ detail: newPasswordRes.error }, 400);
  }

  const user = c.get("user")!;
  const userRow = await getUserById(c.env.DB, user.id);
  if (!userRow) {
    return c.json({ detail: "未登录或登录已过期" }, 401);
  }

  const valid = await verifyPassword(currentPassword, userRow.password_hash);
  if (!valid) {
    return c.json({ detail: "当前密码错误" }, 401);
  }

  const nextHash = await hashPassword(newPasswordRes.password);
  const nowIso = new Date().toISOString();
  await updateUserPassword(c.env.DB, user.id, nextHash, nowIso);
  await deleteAllSessionsForUser(c.env.DB, user.id);

  c.header("Set-Cookie", buildClearSessionCookie(c));
  return c.json({ ok: true });
});
