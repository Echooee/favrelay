import { Hono, type Context } from "hono";
import type { AppHonoEnv } from "../security";

export const healthRoutes = new Hono<AppHonoEnv>();

async function handleHealth(c: Context<AppHonoEnv>) {
  try {
    await c.env.DB.prepare("SELECT 1 AS ok").first();
    return c.json({ ok: true, service: "favrelay", version: "1.0.0" });
  } catch {
    return c.json({ ok: false, detail: "Service unavailable" }, 503);
  }
}

healthRoutes.get("/api/health", handleHealth);
healthRoutes.get("/healthz", handleHealth);

healthRoutes.get("/api/public-config", (c) => {
  const config = c.get("config");
  return c.json({
    allow_registration: config.allowRegistration,
    invite_required: Boolean(config.inviteCode),
    extension_releases_url: config.extensionReleasesUrl,
    version: "1.0.0",
  });
});
