import { applyD1Migrations, SELF } from "cloudflare:test";
import { env } from "cloudflare:workers";

let migrationsApplied = false;

export async function ensureMigrated(): Promise<void> {
  if (!migrationsApplied) {
    await applyD1Migrations(env.DB, env.TEST_MIGRATIONS);
    migrationsApplied = true;
  }
}

export async function resetDatabase(): Promise<void> {
  await ensureMigrated();
  await env.DB.batch([
    env.DB.prepare("DELETE FROM profile_history"),
    env.DB.prepare("DELETE FROM profiles"),
    env.DB.prepare("DELETE FROM sessions"),
    env.DB.prepare("DELETE FROM users"),
    env.DB.prepare("DELETE FROM rate_limits"),
  ]);
}

export function extractSessionCookie(resp: Response): string | null {
  const setCookie = resp.headers.get("set-cookie");
  if (!setCookie) return null;
  const match = /favrelay_session=([^;]+)/.exec(setCookie);
  return match ? `favrelay_session=${match[1]}` : null;
}

export async function registerUser(
  username: string,
  password: string,
  options: { ip?: string; inviteCode?: string; url?: string } = {}
): Promise<{ resp: Response; data: any; token: string; cookie: string | null }> {
  const url = options.url ?? "https://sync.example.com/api/auth/register";
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    "CF-Connecting-IP": options.ip ?? "198.51.100.10",
  };
  const body: Record<string, unknown> = { username, password };
  if (options.inviteCode !== undefined) {
    body.invite_code = options.inviteCode;
  }
  const resp = await SELF.fetch(url, {
    method: "POST",
    headers,
    body: JSON.stringify(body),
  });
  const data = (await resp.json().catch(() => null)) as any;
  return {
    resp,
    data,
    token: data?.token ?? "",
    cookie: extractSessionCookie(resp),
  };
}

export function makeSampleSnapshot(title = "Example", url = "https://example.com") {
  return {
    version: 1,
    roots: {
      bar: [
        { type: "bookmark", title, url },
        {
          type: "folder",
          title: "Dev",
          children: [
            { type: "bookmark", title: "MDN", url: "https://developer.mozilla.org" },
            { type: "separator" },
          ],
        },
      ],
      other: [],
      mobile: [],
      menu: [{ type: "bookmark", title: "MenuItem", url: "https://menu.example.com" }],
    },
  };
}
