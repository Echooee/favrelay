import { Hono } from "hono";
import type { AppHonoEnv } from "../security";

export const healthRoutes = new Hono<AppHonoEnv>();

healthRoutes.get("/api/health", async (c) => {
  try {
    await c.env.DB.prepare("SELECT 1 AS ok").first();
    return c.json({ ok: true, service: "favrelay", version: "1.0.0" });
  } catch {
    return c.json({ ok: false, detail: "Service unavailable" }, 503);
  }
});

healthRoutes.get("/api/public-config", (c) => {
  const config = c.get("config");
  return c.json({
    allow_registration: config.allowRegistration,
    invite_required: Boolean(config.inviteCode),
    release_url: config.releaseUrl,
    version: "1.0.0",
  });
});
