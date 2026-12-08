export interface Env {
  DB: D1Database;
  ASSETS?: Fetcher;
  ALLOW_REGISTRATION?: string;
  INVITE_CODE?: string;
  SESSION_TTL_DAYS?: string;
  MAX_PROFILES_PER_USER?: string;
  MAX_HISTORY_PER_PROFILE?: string;
  MAX_BODY_BYTES?: string;
  MAX_COMPRESSED_BYTES?: string;
  MAX_DECOMPRESSED_BYTES?: string;
  RATE_LIMIT_LOGIN_MAX?: string;
  RATE_LIMIT_LOGIN_WINDOW_SECONDS?: string;
  RATE_LIMIT_REGISTER_MAX?: string;
  RATE_LIMIT_REGISTER_WINDOW_SECONDS?: string;
  RATE_LIMIT_SALT?: string;
  EXTENSION_RELEASES_URL?: string;
}

export interface AppConfig {
  allowRegistration: boolean;
  inviteCode: string;
  sessionTtlDays: number;
  maxProfilesPerUser: number;
  maxHistoryPerProfile: number;
  maxBodyBytes: number;
  maxCompressedBytes: number;
  maxDecompressedBytes: number;
  rateLimitLoginMax: number;
  rateLimitLoginWindowSeconds: number;
  rateLimitRegisterMax: number;
  rateLimitRegisterWindowSeconds: number;
  rateLimitSalt: string;
  extensionReleasesUrl: string;
}

function parseBool(raw: string | undefined, fallback: boolean): boolean {
  if (raw === undefined || raw === "") return fallback;
  const normalized = raw.trim().toLowerCase();
  if (["false", "0", "no", "off"].includes(normalized)) return false;
  if (["true", "1", "yes", "on"].includes(normalized)) return true;
  return fallback;
}

function parseBoundedInt(
  raw: string | undefined,
  fallback: number,
  min: number,
  max: number
): number {
  if (raw === undefined || raw === "") return fallback;
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(max, Math.max(min, parsed));
}

function parseSafeHttpUrl(raw: string | undefined): string {
  const trimmed = String(raw ?? "").trim();
  if (!trimmed) return "";
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === "http:" || parsed.protocol === "https:" ? trimmed : "";
  } catch {
    return "";
  }
}

export function parseConfig(env: Env): AppConfig {
  return {
    allowRegistration: parseBool(env.ALLOW_REGISTRATION, true),
    inviteCode: String(env.INVITE_CODE ?? "").trim(),
    sessionTtlDays: parseBoundedInt(env.SESSION_TTL_DAYS, 30, 1, 365),
    maxProfilesPerUser: parseBoundedInt(env.MAX_PROFILES_PER_USER, 20, 1, 200),
    maxHistoryPerProfile: parseBoundedInt(env.MAX_HISTORY_PER_PROFILE, 20, 1, 200),
    maxBodyBytes: parseBoundedInt(env.MAX_BODY_BYTES, 2 * 1024 * 1024, 1024, 10 * 1024 * 1024),
    maxCompressedBytes: parseBoundedInt(env.MAX_COMPRESSED_BYTES, 800 * 1024, 1024, 950 * 1024),
    maxDecompressedBytes: parseBoundedInt(
      env.MAX_DECOMPRESSED_BYTES,
      8 * 1024 * 1024,
      1024,
      32 * 1024 * 1024
    ),
    rateLimitLoginMax: parseBoundedInt(env.RATE_LIMIT_LOGIN_MAX, 10, 1, 1000),
    rateLimitLoginWindowSeconds: parseBoundedInt(env.RATE_LIMIT_LOGIN_WINDOW_SECONDS, 300, 10, 86400),
    rateLimitRegisterMax: parseBoundedInt(env.RATE_LIMIT_REGISTER_MAX, 5, 1, 1000),
    rateLimitRegisterWindowSeconds: parseBoundedInt(
      env.RATE_LIMIT_REGISTER_WINDOW_SECONDS,
      3600,
      10,
      86400
    ),
    rateLimitSalt: String(env.RATE_LIMIT_SALT ?? "").trim() || "favrelay-rl-default-salt",
    extensionReleasesUrl: parseSafeHttpUrl(env.EXTENSION_RELEASES_URL),
  };
}
