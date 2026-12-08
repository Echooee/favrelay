import { Hono } from "hono";
import { DecompressionLimitError, PayloadLimitError } from "./compression";
import { parseConfig } from "./config";
import { authRoutes } from "./routes/auth";
import { healthRoutes } from "./routes/health";
import { profileRoutes } from "./routes/profiles";
import { type AppHonoEnv, applySecurityHeaders, securityHeadersMiddleware } from "./security";

const app = new Hono<AppHonoEnv>();

app.use("*", async (c, next) => {
  c.set("config", parseConfig(c.env));
  await next();
});

app.use("*", securityHeadersMiddleware);

app.onError((err, c) => {
  if (err instanceof PayloadLimitError) {
    return c.json({ detail: err.message }, 413);
  }
  if (err instanceof DecompressionLimitError) {
    return c.json({ detail: err.message }, 422);
  }
  return c.json({ detail: "服务器内部错误" }, 500);
});

app.route("/", healthRoutes);
app.route("/", authRoutes);
app.route("/", profileRoutes);

app.get("/", (c) => c.redirect("/web/", 302));
app.get("/web", (c) => c.redirect("/web/", 302));
app.get("/download", (c) => c.redirect("/download/", 302));

app.all("/api/*", (c) => c.json({ detail: "接口不存在" }, 404));

app.all("*", async (c) => {
  if (!c.env.ASSETS) {
    return c.text("Not Found", 404);
  }
  const assetResp = await c.env.ASSETS.fetch(c.req.raw);
  const resp = new Response(assetResp.body, assetResp);
  applySecurityHeaders(resp.headers, false);
  return resp;
});

export default app;
