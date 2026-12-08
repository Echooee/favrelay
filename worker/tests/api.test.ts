import { SELF } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import app from "../src/index";
import { makeSampleSnapshot, registerUser, resetDatabase } from "./helpers";

describe("FavRelay Worker Core API & Static Assets", () => {
  beforeEach(async () => {
    await resetDatabase();
  });

  it("health and public-config endpoints return expected status and metadata", async () => {
    const healthResp = await SELF.fetch("https://sync.example.com/api/health");
    expect(healthResp.status).toBe(200);
    expect(await healthResp.json()).toEqual({
      ok: true,
      service: "favrelay",
      version: "1.0.0",
    });

    const healthzResp = await SELF.fetch("https://sync.example.com/healthz");
    expect(healthzResp.status).toBe(200);
    expect(await healthzResp.json()).toEqual({
      ok: true,
      service: "favrelay",
      version: "1.0.0",
    });

    const cfgResp = await SELF.fetch("https://sync.example.com/api/public-config");
    expect(cfgResp.status).toBe(200);
    const cfg = await cfgResp.json();
    expect(cfg).toEqual({
      allow_registration: true,
      invite_required: false,
      extension_releases_url: "",
      version: "1.0.0",
    });

    const rootResp = await SELF.fetch("https://sync.example.com/", { redirect: "manual" });
    expect(rootResp.status).toBe(302);
    expect(rootResp.headers.get("location")).toBe("/web/");

    const downloadResp = await SELF.fetch("https://sync.example.com/download/");
    expect(downloadResp.status).toBe(404);
    const downloadFileResp = await SELF.fetch(
      "https://sync.example.com/download/files/favrelay-chromium.zip"
    );
    expect(downloadFileResp.status).toBe(404);
  });

  it("supports register, login, me, logout, and revokes all sessions on password change", async () => {
    const reg = await registerUser("Alice_01", "StrongPass123!");
    expect(reg.resp.status).toBe(201);
    expect(reg.data.user.username).toBe("alice_01");
    expect(reg.token.length).toBeGreaterThanOrEqual(40);

    // Second login creates a second session
    const loginResp = await SELF.fetch("https://sync.example.com/api/auth/login", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "CF-Connecting-IP": "198.51.100.11",
      },
      body: JSON.stringify({ username: "ALICE_01", password: "StrongPass123!" }),
    });
    expect(loginResp.status).toBe(200);
    const loginData = (await loginResp.json()) as any;
    const token2 = loginData.token as string;
    expect(token2).not.toBe(reg.token);

    // Both tokens work before logout/change-password
    const me1 = await SELF.fetch("https://sync.example.com/api/auth/me", {
      headers: { Authorization: `Bearer ${reg.token}` },
    });
    expect(me1.status).toBe(200);
    expect(((await me1.json()) as any).username).toBe("alice_01");

    // Logout revokes token1 only
    const logoutResp = await SELF.fetch("https://sync.example.com/api/auth/logout", {
      method: "POST",
      headers: { Authorization: `Bearer ${reg.token}` },
    });
    expect(logoutResp.status).toBe(200);

    const me1AfterLogout = await SELF.fetch("https://sync.example.com/api/auth/me", {
      headers: { Authorization: `Bearer ${reg.token}` },
    });
    expect(me1AfterLogout.status).toBe(401);

    // token2 still valid
    const me2BeforePwd = await SELF.fetch("https://sync.example.com/api/auth/me", {
      headers: { Authorization: `Bearer ${token2}` },
    });
    expect(me2BeforePwd.status).toBe(200);

    // Change password with token2 -> revokes ALL sessions (including token2!)
    const chgResp = await SELF.fetch("https://sync.example.com/api/auth/change-password", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token2}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        current_password: "StrongPass123!",
        new_password: "NewerStrongPass456!",
      }),
    });
    expect(chgResp.status).toBe(200);

    const me2AfterPwd = await SELF.fetch("https://sync.example.com/api/auth/me", {
      headers: { Authorization: `Bearer ${token2}` },
    });
    expect(me2AfterPwd.status).toBe(401);

    // Old password fails, new password succeeds
    const oldLogin = await SELF.fetch("https://sync.example.com/api/auth/login", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "CF-Connecting-IP": "198.51.100.12",
      },
      body: JSON.stringify({ username: "alice_01", password: "StrongPass123!" }),
    });
    expect(oldLogin.status).toBe(401);

    const newLogin = await SELF.fetch("https://sync.example.com/api/auth/login", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "CF-Connecting-IP": "198.51.100.12",
      },
      body: JSON.stringify({ username: "alice_01", password: "NewerStrongPass456!" }),
    });
    expect(newLogin.status).toBe(200);
  });

  it("handles gzip snapshot round-trip, optimistic lock 409, history retention, and rollback", async () => {
    const reg = await registerUser("bob", "Password123!");
    const authHeaders = {
      Authorization: `Bearer ${reg.token}`,
      "Content-Type": "application/json",
    };

    const snap1 = makeSampleSnapshot("First Site", "https://first.example.com");
    const put1 = await SELF.fetch("https://sync.example.com/api/profiles/%E9%BB%98%E8%AE%A4", {
      method: "PUT",
      headers: authHeaders,
      body: JSON.stringify({
        base_version: null,
        source_browser: "Firefox",
        source_device: "Linux-Desktop",
        snapshot: snap1,
      }),
    });
    expect(put1.status).toBe(201);
    const p1 = (await put1.json()) as any;
    expect(p1.version).toBe(1);
    expect(p1.bookmark_count).toBe(3);
    expect(p1.folder_count).toBe(1);

    // Gzip round-trip fidelity
    const get1 = await SELF.fetch("https://sync.example.com/api/profiles/%E9%BB%98%E8%AE%A4", {
      headers: { Authorization: `Bearer ${reg.token}` },
    });
    expect(get1.status).toBe(200);
    const fetched1 = (await get1.json()) as any;
    expect(fetched1.snapshot).toEqual(snap1);

    // Update v1 -> v2
    const snap2 = makeSampleSnapshot("Second Site", "https://second.example.com");
    const put2 = await SELF.fetch("https://sync.example.com/api/profiles/%E9%BB%98%E8%AE%A4", {
      method: "PUT",
      headers: authHeaders,
      body: JSON.stringify({
        base_version: 1,
        source_browser: "Thorium",
        source_device: "Workstation",
        snapshot: snap2,
      }),
    });
    expect(put2.status).toBe(200);
    expect(((await put2.json()) as any).version).toBe(2);

    // Stale base_version=1 triggers 409 optimistic lock conflict
    const stalePut = await SELF.fetch("https://sync.example.com/api/profiles/%E9%BB%98%E8%AE%A4", {
      method: "PUT",
      headers: authHeaders,
      body: JSON.stringify({
        base_version: 1,
        source_browser: "Edge",
        source_device: "Laptop",
        snapshot: snap1,
      }),
    });
    expect(stalePut.status).toBe(409);

    // History lists v1
    const histResp = await SELF.fetch(
      "https://sync.example.com/api/profiles/%E9%BB%98%E8%AE%A4/history",
      { headers: { Authorization: `Bearer ${reg.token}` } }
    );
    expect(histResp.status).toBe(200);
    const histData = (await histResp.json()) as any;
    expect(histData.current_version).toBe(2);
    expect(histData.history).toHaveLength(1);
    expect(histData.history[0].version).toBe(1);

    // Rollback to v1 -> creates v3 with snap1, archives v2
    const rbResp = await SELF.fetch(
      "https://sync.example.com/api/profiles/%E9%BB%98%E8%AE%A4/rollback",
      {
        method: "POST",
        headers: authHeaders,
        body: JSON.stringify({ version: 1, base_version: 2 }),
      }
    );
    expect(rbResp.status).toBe(200);
    const rbData = (await rbResp.json()) as any;
    expect(rbData.version).toBe(3);
    expect(rbData.restored_from_version).toBe(1);

    const get3 = await SELF.fetch("https://sync.example.com/api/profiles/%E9%BB%98%E8%AE%A4", {
      headers: { Authorization: `Bearer ${reg.token}` },
    });
    expect(((await get3.json()) as any).snapshot).toEqual(snap1);

    // Verify history cap (MAX_HISTORY_PER_PROFILE=2 when overridden)
    let curVer = 3;
    for (let i = 0; i < 4; i += 1) {
      const req = new Request("https://sync.example.com/api/profiles/%E9%BB%98%E8%AE%A4", {
        method: "PUT",
        headers: authHeaders,
        body: JSON.stringify({
          base_version: curVer,
          source_browser: "Chrome",
          source_device: "Test",
          snapshot: makeSampleSnapshot(`Site-${i}`, `https://s${i}.example.com`),
        }),
      });
      const r = await app.fetch(req, { ...env, MAX_HISTORY_PER_PROFILE: "2" });
      expect(r.status).toBe(200);
      curVer += 1;
    }

    const histCapped = await SELF.fetch(
      "https://sync.example.com/api/profiles/%E9%BB%98%E8%AE%A4/history",
      { headers: { Authorization: `Bearer ${reg.token}` } }
    );
    const histCappedData = (await histCapped.json()) as any;
    expect(histCappedData.history).toHaveLength(2);
    expect(histCappedData.history.map((h: any) => h.version)).toEqual([6, 5]);
  });

  it("enforces max profiles per user limit", async () => {
    const reg = await registerUser("carol", "Password123!");
    for (const name of ["p1", "p2"]) {
      const req = new Request(`https://sync.example.com/api/profiles/${name}`, {
        method: "PUT",
        headers: {
          Authorization: `Bearer ${reg.token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ snapshot: makeSampleSnapshot() }),
      });
      const res = await app.fetch(req, { ...env, MAX_PROFILES_PER_USER: "2" });
      expect(res.status).toBe(201);
    }

    const req3 = new Request("https://sync.example.com/api/profiles/p3", {
      method: "PUT",
      headers: {
        Authorization: `Bearer ${reg.token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ snapshot: makeSampleSnapshot() }),
    });
    const res3 = await app.fetch(req3, { ...env, MAX_PROFILES_PER_USER: "2" });
    expect(res3.status).toBe(403);
  });

  it("serves static /web/ assets cleanly without inline script, style, or /download/ coupling", async () => {
    const paths = ["/web/", "/web/styles.css", "/web/app.js"];
    for (const p of paths) {
      const resp = await SELF.fetch(`https://sync.example.com${p}`);
      expect(resp.status).toBe(200);
      expect(resp.headers.get("content-security-policy")).toContain("script-src 'self'");
      expect(resp.headers.get("content-security-policy")).not.toContain("unsafe-inline");
      expect(resp.headers.get("x-content-type-options")).toBe("nosniff");
      expect(resp.headers.get("x-frame-options")).toBe("DENY");
      expect(resp.headers.get("referrer-policy")).toBe("no-referrer");
    }

    const webHtml = await (await SELF.fetch("https://sync.example.com/web/")).text();
    expect(webHtml).not.toMatch(/<style[\s>]/i);
    expect(webHtml).not.toMatch(/<script(?![^>]*\bsrc=)[^>]*>/i);
    expect(webHtml).not.toContain("/download/");
  });
});
