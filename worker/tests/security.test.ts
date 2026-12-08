import { SELF } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { compressJsonToBase64, decompressBase64ToJson, DecompressionLimitError } from "../src/compression";
import app from "../src/index";
import { isSafeHttpUrl } from "../src/security";
import { makeSampleSnapshot, registerUser, resetDatabase } from "./helpers";

describe("FavRelay Security Verification Suite", () => {
  beforeEach(async () => {
    await resetDatabase();
  });

  it("stores PBKDF2-SHA256 password hashes and SHA-256 session token hashes (never plaintext)", async () => {
    const plainPassword = "UltraSecretPassword!99";
    const reg = await registerUser("sec_user", plainPassword);
    expect(reg.resp.status).toBe(201);

    const userRow = await env.DB.prepare("SELECT username, password_hash FROM users WHERE username = ?")
      .bind("sec_user")
      .first<{ username: string; password_hash: string }>();
    expect(userRow).toBeTruthy();
    expect(userRow!.password_hash).toMatch(/^pbkdf2_sha256\$100000\$[A-Za-z0-9+/=]+\$[A-Za-z0-9+/=]+$/);
    expect(userRow!.password_hash).not.toContain(plainPassword);

    const sessionRow = await env.DB.prepare("SELECT token_hash FROM sessions WHERE user_id = ?")
      .bind(reg.data.user.id)
      .first<{ token_hash: string }>();
    expect(sessionRow).toBeTruthy();
    expect(sessionRow!.token_hash).toMatch(/^[a-f0-9]{64}$/);
    expect(sessionRow!.token_hash).not.toBe(reg.token);
  });

  it("prevents username enumeration with uniform 401 login error response", async () => {
    await registerUser("existing_user", "CorrectPass123!");

    const wrongPassResp = await SELF.fetch("https://sync.example.com/api/auth/login", {
      method: "POST",
      headers: { "Content-Type": "application/json", "CF-Connecting-IP": "198.51.100.21" },
      body: JSON.stringify({ username: "existing_user", password: "WrongPass123!" }),
    });
    const missingUserResp = await SELF.fetch("https://sync.example.com/api/auth/login", {
      method: "POST",
      headers: { "Content-Type": "application/json", "CF-Connecting-IP": "198.51.100.22" },
      body: JSON.stringify({ username: "nonexistent_user", password: "WrongPass123!" }),
    });
    const badSyntaxResp = await SELF.fetch("https://sync.example.com/api/auth/login", {
      method: "POST",
      headers: { "Content-Type": "application/json", "CF-Connecting-IP": "198.51.100.23" },
      body: JSON.stringify({ username: "x", password: "WrongPass123!" }),
    });

    expect(wrongPassResp.status).toBe(401);
    expect(missingUserResp.status).toBe(401);
    expect(badSyntaxResp.status).toBe(401);

    const body1 = await wrongPassResp.json();
    const body2 = await missingUserResp.json();
    const body3 = await badSyntaxResp.json();
    expect(body1).toEqual(body2);
    expect(body2).toEqual(body3);
  });

  it("enforces strict user isolation across read, write, history, and rollback", async () => {
    const userA = await registerUser("user_a", "PasswordA123!", { ip: "198.51.100.31" });
    const userB = await registerUser("user_b", "PasswordB123!", { ip: "198.51.100.32" });

    // User A creates private profile
    const putA1 = await SELF.fetch("https://sync.example.com/api/profiles/PrivateSpace", {
      method: "PUT",
      headers: {
        Authorization: `Bearer ${userA.token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        snapshot: makeSampleSnapshot("A Secret", "https://secret-a.example.com"),
      }),
    });
    expect(putA1.status).toBe(201);

    // Update once to generate history for User A
    const putA2 = await SELF.fetch("https://sync.example.com/api/profiles/PrivateSpace", {
      method: "PUT",
      headers: {
        Authorization: `Bearer ${userA.token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        base_version: 1,
        snapshot: makeSampleSnapshot("A Secret v2", "https://secret-a2.example.com"),
      }),
    });
    expect(putA2.status).toBe(200);

    // User B list should NOT include User A's profile
    const listB = await SELF.fetch("https://sync.example.com/api/profiles", {
      headers: { Authorization: `Bearer ${userB.token}` },
    });
    expect(await listB.json()).toEqual([]);

    // User B cannot read User A's profile
    const getB = await SELF.fetch("https://sync.example.com/api/profiles/PrivateSpace", {
      headers: { Authorization: `Bearer ${userB.token}` },
    });
    expect(getB.status).toBe(404);

    // User B cannot view User A's history
    const histB = await SELF.fetch("https://sync.example.com/api/profiles/PrivateSpace/history", {
      headers: { Authorization: `Bearer ${userB.token}` },
    });
    expect(histB.status).toBe(404);

    // User B cannot rollback User A's profile
    const rbB = await SELF.fetch("https://sync.example.com/api/profiles/PrivateSpace/rollback", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${userB.token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ version: 1 }),
    });
    expect(rbB.status).toBe(404);

    // User B writing same profile name creates B's own isolated profile, leaving A's untouched
    const putB = await SELF.fetch("https://sync.example.com/api/profiles/PrivateSpace", {
      method: "PUT",
      headers: {
        Authorization: `Bearer ${userB.token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        snapshot: makeSampleSnapshot("B Own", "https://own-b.example.com"),
      }),
    });
    expect(putB.status).toBe(201);

    const getA = await SELF.fetch("https://sync.example.com/api/profiles/PrivateSpace", {
      headers: { Authorization: `Bearer ${userA.token}` },
    });
    const dataA = (await getA.json()) as any;
    expect(dataA.version).toBe(2);
    expect(dataA.snapshot.roots.bar[0].url).toBe("https://secret-a2.example.com");
  });

  it("sets strict cookie attributes (HttpOnly, SameSite=Strict, Path=/, Secure on HTTPS) and omits unsafe CORS", async () => {
    const httpsReg = await registerUser("cookie_https", "Password123!", {
      url: "https://sync.example.com/api/auth/register",
      ip: "198.51.100.41",
    });
    const httpsCookie = httpsReg.resp.headers.get("set-cookie") || "";
    expect(httpsCookie).toContain("HttpOnly");
    expect(httpsCookie).toContain("SameSite=Strict");
    expect(httpsCookie).toContain("Path=/");
    expect(httpsCookie).toContain("Secure");

    const localReg = await registerUser("cookie_local", "Password123!", {
      url: "http://localhost:8787/api/auth/register",
      ip: "198.51.100.42",
    });
    const localCookie = localReg.resp.headers.get("set-cookie") || "";
    expect(localCookie).toContain("HttpOnly");
    expect(localCookie).toContain("SameSite=Strict");
    expect(localCookie).toContain("Path=/");
    expect(localCookie).not.toContain("Secure");

    // Verify no wildcard CORS + credentials on any API response
    const acao = httpsReg.resp.headers.get("access-control-allow-origin");
    const acac = httpsReg.resp.headers.get("access-control-allow-credentials");
    expect(acao === "*" && acac === "true").toBe(false);
    expect(acao).toBeNull();
  });

  it("blocks cross-origin and originless Cookie-authenticated write requests with CSRF 403", async () => {
    const reg = await registerUser("csrf_user", "Password123!", { ip: "198.51.100.51" });
    expect(reg.cookie).toBeTruthy();

    // Cross-site Origin on Cookie PUT -> 403
    const crossPut = await SELF.fetch("https://sync.example.com/api/profiles/Test", {
      method: "PUT",
      headers: {
        Cookie: reg.cookie!,
        Origin: "https://evil.example",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ snapshot: makeSampleSnapshot() }),
    });
    expect(crossPut.status).toBe(403);

    // Missing Origin & Referer on Cookie POST change-password -> 403
    const noOriginPwd = await SELF.fetch("https://sync.example.com/api/auth/change-password", {
      method: "POST",
      headers: {
        Cookie: reg.cookie!,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ current_password: "Password123!", new_password: "NewPassword123!" }),
    });
    expect(noOriginPwd.status).toBe(403);

    // Cross-site Referer on Cookie POST logout -> 403
    const crossLogout = await SELF.fetch("https://sync.example.com/api/auth/logout", {
      method: "POST",
      headers: {
        Cookie: reg.cookie!,
        Referer: "https://evil.example/attack.html",
      },
    });
    expect(crossLogout.status).toBe(403);

    // Same-origin Cookie PUT -> 201
    const sameOriginPut = await SELF.fetch("https://sync.example.com/api/profiles/Test", {
      method: "PUT",
      headers: {
        Cookie: reg.cookie!,
        Origin: "https://sync.example.com",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ snapshot: makeSampleSnapshot() }),
    });
    expect(sameOriginPut.status).toBe(201);

    // Same-origin Cookie logout -> 200
    const sameOriginLogout = await SELF.fetch("https://sync.example.com/api/auth/logout", {
      method: "POST",
      headers: {
        Cookie: reg.cookie!,
        Origin: "https://sync.example.com",
      },
    });
    expect(sameOriginLogout.status).toBe(200);
  });

  it("blocks javascript:, data:, vbscript: URLs in /web/ allowlist and avoids innerHTML", async () => {
    expect(isSafeHttpUrl("https://example.com/docs")).toBe(true);
    expect(isSafeHttpUrl("http://localhost:8080/test")).toBe(true);
    expect(isSafeHttpUrl("javascript:alert(1)")).toBe(false);
    expect(isSafeHttpUrl("JAVASCRIPT:alert(document.cookie)")).toBe(false);
    expect(isSafeHttpUrl("data:text/html,<script>alert(1)</script>")).toBe(false);
    expect(isSafeHttpUrl("vbscript:msgbox(1)")).toBe(false);
    expect(isSafeHttpUrl("chrome://settings")).toBe(false);

    const webAppJs = await (await SELF.fetch("https://sync.example.com/web/app.js")).text();
    expect(webAppJs).not.toContain("innerHTML");
    expect(webAppJs).toContain('parsed.protocol === "http:" || parsed.protocol === "https:"');
    expect(webAppJs).toContain('document.createElement(httpOk ? "a" : "div")');
    expect(webAppJs).toContain('row.rel = "noopener noreferrer"');
  });

  it("enforces strict CSP without unsafe-inline on pages and APIs", async () => {
    const resp = await SELF.fetch("https://sync.example.com/web/");
    const csp = resp.headers.get("content-security-policy") || "";
    expect(csp).toBe(
      "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'"
    );
    expect(csp).not.toContain("unsafe-inline");
  });

  it("enforces body size limit (413), compressed limit (413), and anti-gzip-bomb decompression limit", async () => {
    const reg = await registerUser("dos_user", "Password123!", { ip: "198.51.100.61" });

    // 1. Body size > MAX_BODY_BYTES -> 413
    const oversizedReq = new Request("https://sync.example.com/api/profiles/Big", {
      method: "PUT",
      headers: {
        Authorization: `Bearer ${reg.token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        snapshot: {
          version: 1,
          roots: {
            bar: [{ type: "bookmark", title: "A".repeat(2048), url: "https://example.com" }],
            other: [],
            mobile: [],
          },
        },
      }),
    });
    const res413 = await app.fetch(oversizedReq, { ...env, MAX_BODY_BYTES: "1500" });
    expect(res413.status).toBe(413);

    // 2. Compressed snapshot > MAX_COMPRESSED_BYTES -> 413
    const randomBookmarks = Array.from({ length: 80 }, (_, idx) => ({
      type: "bookmark",
      title: `Random-${idx}-${Math.random().toString(36).slice(2)}`,
      url: `https://example.com/${idx}/${Math.random().toString(36).slice(2)}`,
    }));
    const compReq = new Request("https://sync.example.com/api/profiles/CompBig", {
      method: "PUT",
      headers: {
        Authorization: `Bearer ${reg.token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        snapshot: { version: 1, roots: { bar: randomBookmarks, other: [], mobile: [] } },
      }),
    });
    const compRes = await app.fetch(compReq, { ...env, MAX_COMPRESSED_BYTES: "1024" });
    expect(compRes.status).toBe(413);

    // 3. Anti-gzip-bomb decompression cap
    const repetitive = {
      version: 1,
      roots: {
        bar: [{ type: "bookmark", title: "X".repeat(50000), url: "https://example.com" }],
        other: [],
        mobile: [],
      },
    };
    const { base64 } = await compressJsonToBase64(repetitive, 800 * 1024);
    await expect(decompressBase64ToJson(base64, 4096)).rejects.toThrow(DecompressionLimitError);
  });

  it("rate-limits repeated login and register attempts with 429 and never stores plaintext IPs", async () => {
    const attackerIp = "203.0.113.77";

    // Login rate limit (default 10 per 300s)
    for (let i = 0; i < 10; i += 1) {
      const r = await SELF.fetch("https://sync.example.com/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json", "CF-Connecting-IP": attackerIp },
        body: JSON.stringify({ username: "nobody", password: "wrongpassword" }),
      });
      expect(r.status).toBe(401);
    }

    const blockedLogin = await SELF.fetch("https://sync.example.com/api/auth/login", {
      method: "POST",
      headers: { "Content-Type": "application/json", "CF-Connecting-IP": attackerIp },
      body: JSON.stringify({ username: "nobody", password: "wrongpassword" }),
    });
    expect(blockedLogin.status).toBe(429);
    expect(blockedLogin.headers.get("retry-after")).toBeTruthy();

    // Register rate limit (default 5 per 3600s)
    const regIp = "203.0.113.88";
    for (let i = 0; i < 5; i += 1) {
      const r = await SELF.fetch("https://sync.example.com/api/auth/register", {
        method: "POST",
        headers: { "Content-Type": "application/json", "CF-Connecting-IP": regIp },
        body: JSON.stringify({ username: `rl_user_${i}`, password: "Password123!" }),
      });
      expect(r.status).toBe(201);
    }

    const blockedReg = await SELF.fetch("https://sync.example.com/api/auth/register", {
      method: "POST",
      headers: { "Content-Type": "application/json", "CF-Connecting-IP": regIp },
      body: JSON.stringify({ username: "rl_user_5", password: "Password123!" }),
    });
    expect(blockedReg.status).toBe(429);

    // Ensure rate_limits keys contain zero plaintext IPs
    const rows = await env.DB.prepare("SELECT key FROM rate_limits").all<{ key: string }>();
    for (const row of rows.results ?? []) {
      expect(row.key).not.toContain(attackerIp);
      expect(row.key).not.toContain(regIp);
      expect(row.key).toMatch(/^(login|register):[a-f0-9]{64}$/);
    }
  });

  it("enforces INVITE_CODE and ALLOW_REGISTRATION flags and handles SQLi inputs safely", async () => {
    // INVITE_CODE enforcement
    const badInviteReq = new Request("https://sync.example.com/api/auth/register", {
      method: "POST",
      headers: { "Content-Type": "application/json", "CF-Connecting-IP": "198.51.100.91" },
      body: JSON.stringify({
        username: "invited_user",
        password: "Password123!",
        invite_code: "wrong-code",
      }),
    });
    const badInviteRes = await app.fetch(badInviteReq, { ...env, INVITE_CODE: "vip-2026" });
    expect(badInviteRes.status).toBe(403);

    const goodInviteReq = new Request("https://sync.example.com/api/auth/register", {
      method: "POST",
      headers: { "Content-Type": "application/json", "CF-Connecting-IP": "198.51.100.92" },
      body: JSON.stringify({
        username: "invited_user",
        password: "Password123!",
        invite_code: "vip-2026",
      }),
    });
    const goodInviteRes = await app.fetch(goodInviteReq, { ...env, INVITE_CODE: "vip-2026" });
    expect(goodInviteRes.status).toBe(201);

    // ALLOW_REGISTRATION=false enforcement
    const closedRegReq = new Request("https://sync.example.com/api/auth/register", {
      method: "POST",
      headers: { "Content-Type": "application/json", "CF-Connecting-IP": "198.51.100.93" },
      body: JSON.stringify({ username: "blocked_new", password: "Password123!" }),
    });
    const closedRegRes = await app.fetch(closedRegReq, { ...env, ALLOW_REGISTRATION: "false" });
    expect(closedRegRes.status).toBe(403);

    // SQLi attempt in profile name & username rejected cleanly without 500 or stack trace
    const goodData = await goodInviteRes.json() as { token: string };
    const sqliProfile = await SELF.fetch(
      `https://sync.example.com/api/profiles/${encodeURIComponent("test'; DROP TABLE users; --")}`,
      {
        method: "PUT",
        headers: {
          Authorization: `Bearer ${goodData.token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ snapshot: makeSampleSnapshot() }),
      }
    );
    expect([201, 400]).toContain(sqliProfile.status);
    // Users table still intact!
    const countRow = await env.DB.prepare("SELECT COUNT(*) AS cnt FROM users").first<{ cnt: number }>();
    expect(countRow?.cnt).toBe(1);
  });

  it("never leaks stack traces or SQL details on unexpected 500 errors and sanitizes EXTENSION_RELEASES_URL", async () => {
    const brokenDb = {
      prepare() {
        throw new Error("SQLITE_ERROR: secret table details at /internal/path.ts:42");
      },
    } as unknown as D1Database;

    const req = new Request("https://sync.example.com/api/auth/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username: "alice", password: "Password123!" }),
    });
    const res = await app.fetch(req, { ...env, DB: brokenDb });
    expect(res.status).toBe(500);
    const bodyText = await res.text();
    expect(bodyText).not.toContain("SQLITE_ERROR");
    expect(bodyText).not.toContain("/internal/path.ts");
    expect(JSON.parse(bodyText)).toEqual({ detail: "服务器内部错误" });

    // Valid https EXTENSION_RELEASES_URL is exposed via /api/public-config
    const cfgRes = await app.fetch(new Request("https://sync.example.com/api/public-config"), {
      ...env,
      EXTENSION_RELEASES_URL: "https://github.com/example/favrelay/releases",
    });
    expect(cfgRes.status).toBe(200);
    expect(await cfgRes.json()).toMatchObject({
      extension_releases_url: "https://github.com/example/favrelay/releases",
    });

    // Unsafe javascript: EXTENSION_RELEASES_URL is stripped to empty string
    const badCfgRes = await app.fetch(new Request("https://sync.example.com/api/public-config"), {
      ...env,
      EXTENSION_RELEASES_URL: "javascript:alert(1)",
    });
    expect(badCfgRes.status).toBe(200);
    expect(await badCfgRes.json()).toMatchObject({
      extension_releases_url: "",
    });
  });
});
