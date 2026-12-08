export interface UserRow {
  id: number;
  username: string;
  password_hash: string;
  created_at: string;
  updated_at: string;
}

export interface PublicUser {
  id: number;
  username: string;
  created_at: string;
}

export interface ProfileSummaryRow {
  name: string;
  version: number;
  bookmark_count: number;
  folder_count: number;
  source_browser: string;
  source_device: string;
  created_at: string;
  updated_at: string;
}

export interface ProfileRow extends ProfileSummaryRow {
  id: number;
  user_id: number;
  snapshot_gz: string;
}

export interface ProfileHistorySummaryRow {
  id: number;
  profile_name: string;
  version: number;
  bookmark_count: number;
  folder_count: number;
  source_browser: string;
  source_device: string;
  archived_at: string;
}

export interface ProfileHistoryRow extends ProfileHistorySummaryRow {
  profile_id: number;
  user_id: number;
  snapshot_gz: string;
}

export interface RateLimitResult {
  allowed: boolean;
  retryAfterSeconds: number;
}

export async function createUser(
  db: D1Database,
  username: string,
  passwordHash: string,
  nowIso: string
): Promise<PublicUser> {
  const result = await db
    .prepare(
      "INSERT INTO users (username, password_hash, created_at, updated_at) VALUES (?, ?, ?, ?) RETURNING id, username, created_at"
    )
    .bind(username, passwordHash, nowIso, nowIso)
    .first<PublicUser>();

  if (!result) {
    throw new Error("Failed to create user");
  }
  return result;
}

export async function getUserByUsername(
  db: D1Database,
  username: string
): Promise<UserRow | null> {
  return await db
    .prepare(
      "SELECT id, username, password_hash, created_at, updated_at FROM users WHERE username = ?"
    )
    .bind(username)
    .first<UserRow>();
}

export async function getUserById(
  db: D1Database,
  userId: number
): Promise<UserRow | null> {
  return await db
    .prepare(
      "SELECT id, username, password_hash, created_at, updated_at FROM users WHERE id = ?"
    )
    .bind(userId)
    .first<UserRow>();
}

export async function updateUserPassword(
  db: D1Database,
  userId: number,
  passwordHash: string,
  nowIso: string
): Promise<void> {
  await db
    .prepare("UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?")
    .bind(passwordHash, nowIso, userId)
    .run();
}

export async function createSession(
  db: D1Database,
  userId: number,
  tokenHash: string,
  createdAt: string,
  expiresAt: string
): Promise<void> {
  await db
    .prepare(
      "INSERT INTO sessions (user_id, token_hash, created_at, expires_at, last_used_at) VALUES (?, ?, ?, ?, ?)"
    )
    .bind(userId, tokenHash, createdAt, expiresAt, createdAt)
    .run();
}

export async function getActiveSessionUser(
  db: D1Database,
  tokenHash: string,
  nowIso: string
): Promise<{ sessionId: number; user: PublicUser } | null> {
  const row = await db
    .prepare(
      `SELECT s.id AS session_id, u.id AS user_id, u.username, u.created_at
       FROM sessions s
       INNER JOIN users u ON u.id = s.user_id
       WHERE s.token_hash = ? AND s.expires_at > ?`
    )
    .bind(tokenHash, nowIso)
    .first<{ session_id: number; user_id: number; username: string; created_at: string }>();

  if (!row) return null;
  return {
    sessionId: row.session_id,
    user: {
      id: row.user_id,
      username: row.username,
      created_at: row.created_at,
    },
  };
}

export async function touchSession(
  db: D1Database,
  sessionId: number,
  nowIso: string
): Promise<void> {
  await db
    .prepare("UPDATE sessions SET last_used_at = ? WHERE id = ?")
    .bind(nowIso, sessionId)
    .run();
}

export async function deleteSessionByTokenHash(
  db: D1Database,
  tokenHash: string
): Promise<void> {
  await db.prepare("DELETE FROM sessions WHERE token_hash = ?").bind(tokenHash).run();
}

export async function deleteAllSessionsForUser(
  db: D1Database,
  userId: number
): Promise<void> {
  await db.prepare("DELETE FROM sessions WHERE user_id = ?").bind(userId).run();
}

export async function listProfilesForUser(
  db: D1Database,
  userId: number
): Promise<ProfileSummaryRow[]> {
  const result = await db
    .prepare(
      `SELECT name, version, bookmark_count, folder_count, source_browser, source_device, created_at, updated_at
       FROM profiles
       WHERE user_id = ?
       ORDER BY updated_at DESC, name ASC`
    )
    .bind(userId)
    .all<ProfileSummaryRow>();
  return result.results ?? [];
}

export async function getProfileForUser(
  db: D1Database,
  userId: number,
  name: string
): Promise<ProfileRow | null> {
  return await db
    .prepare(
      `SELECT id, user_id, name, version, snapshot_gz, bookmark_count, folder_count, source_browser, source_device, created_at, updated_at
       FROM profiles
       WHERE user_id = ? AND name = ?`
    )
    .bind(userId, name)
    .first<ProfileRow>();
}

export async function countProfilesForUser(db: D1Database, userId: number): Promise<number> {
  const row = await db
    .prepare("SELECT COUNT(*) AS cnt FROM profiles WHERE user_id = ?")
    .bind(userId)
    .first<{ cnt: number }>();
  return Number(row?.cnt ?? 0);
}

export async function insertProfile(
  db: D1Database,
  params: {
    userId: number;
    name: string;
    snapshotGz: string;
    bookmarkCount: number;
    folderCount: number;
    sourceBrowser: string;
    sourceDevice: string;
    nowIso: string;
  }
): Promise<ProfileRow> {
  const row = await db
    .prepare(
      `INSERT INTO profiles (user_id, name, version, snapshot_gz, bookmark_count, folder_count, source_browser, source_device, created_at, updated_at)
       VALUES (?, ?, 1, ?, ?, ?, ?, ?, ?, ?)
       RETURNING id, user_id, name, version, snapshot_gz, bookmark_count, folder_count, source_browser, source_device, created_at, updated_at`
    )
    .bind(
      params.userId,
      params.name,
      params.snapshotGz,
      params.bookmarkCount,
      params.folderCount,
      params.sourceBrowser,
      params.sourceDevice,
      params.nowIso,
      params.nowIso
    )
    .first<ProfileRow>();

  if (!row) {
    throw new Error("Failed to insert profile");
  }
  return row;
}

export async function updateProfileWithArchive(
  db: D1Database,
  params: {
    existing: ProfileRow;
    snapshotGz: string;
    bookmarkCount: number;
    folderCount: number;
    sourceBrowser: string;
    sourceDevice: string;
    nowIso: string;
    maxHistory: number;
  }
): Promise<{ ok: true; profile: ProfileRow } | { ok: false; conflict: true }> {
  const { existing } = params;
  const nextVersion = existing.version + 1;

  const updateRes = await db
    .prepare(
      `UPDATE profiles
       SET version = ?, snapshot_gz = ?, bookmark_count = ?, folder_count = ?, source_browser = ?, source_device = ?, updated_at = ?
       WHERE id = ? AND user_id = ? AND version = ?`
    )
    .bind(
      nextVersion,
      params.snapshotGz,
      params.bookmarkCount,
      params.folderCount,
      params.sourceBrowser,
      params.sourceDevice,
      params.nowIso,
      existing.id,
      existing.user_id,
      existing.version
    )
    .run();

  const changes = Number(updateRes.meta?.changes ?? 0);
  if (changes !== 1) {
    return { ok: false, conflict: true };
  }

  await db
    .prepare(
      `INSERT INTO profile_history (profile_id, user_id, profile_name, version, snapshot_gz, bookmark_count, folder_count, source_browser, source_device, archived_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .bind(
      existing.id,
      existing.user_id,
      existing.name,
      existing.version,
      existing.snapshot_gz,
      existing.bookmark_count,
      existing.folder_count,
      existing.source_browser,
      existing.source_device,
      params.nowIso
    )
    .run();

  await db
    .prepare(
      `DELETE FROM profile_history
       WHERE user_id = ? AND profile_name = ? AND id NOT IN (
         SELECT id FROM profile_history
         WHERE user_id = ? AND profile_name = ?
         ORDER BY version DESC, id DESC
         LIMIT ?
       )`
    )
    .bind(
      existing.user_id,
      existing.name,
      existing.user_id,
      existing.name,
      params.maxHistory
    )
    .run();

  const updated = await getProfileForUser(db, existing.user_id, existing.name);
  if (!updated) {
    throw new Error("Profile disappeared after update");
  }
  return { ok: true, profile: updated };
}

export async function listProfileHistoryForUser(
  db: D1Database,
  userId: number,
  profileName: string,
  limit: number
): Promise<ProfileHistorySummaryRow[]> {
  const result = await db
    .prepare(
      `SELECT id, profile_name, version, bookmark_count, folder_count, source_browser, source_device, archived_at
       FROM profile_history
       WHERE user_id = ? AND profile_name = ?
       ORDER BY version DESC, id DESC
       LIMIT ?`
    )
    .bind(userId, profileName, limit)
    .all<ProfileHistorySummaryRow>();
  return result.results ?? [];
}

export async function getProfileHistoryEntryForUser(
  db: D1Database,
  userId: number,
  profileName: string,
  selector: { version?: number; historyId?: number }
): Promise<ProfileHistoryRow | null> {
  if (typeof selector.historyId === "number") {
    return await db
      .prepare(
        `SELECT id, profile_id, user_id, profile_name, version, snapshot_gz, bookmark_count, folder_count, source_browser, source_device, archived_at
         FROM profile_history
         WHERE user_id = ? AND profile_name = ? AND id = ?`
      )
      .bind(userId, profileName, selector.historyId)
      .first<ProfileHistoryRow>();
  }
  if (typeof selector.version === "number") {
    return await db
      .prepare(
        `SELECT id, profile_id, user_id, profile_name, version, snapshot_gz, bookmark_count, folder_count, source_browser, source_device, archived_at
         FROM profile_history
         WHERE user_id = ? AND profile_name = ? AND version = ?
         ORDER BY id DESC
         LIMIT 1`
      )
      .bind(userId, profileName, selector.version)
      .first<ProfileHistoryRow>();
  }
  return null;
}

export async function checkAndConsumeRateLimit(
  db: D1Database,
  key: string,
  maxAttempts: number,
  windowSeconds: number,
  nowEpochSeconds: number
): Promise<RateLimitResult> {
  await db
    .prepare("DELETE FROM rate_limits WHERE expires_at <= ?")
    .bind(nowEpochSeconds)
    .run();

  const existing = await db
    .prepare("SELECT count, expires_at FROM rate_limits WHERE key = ?")
    .bind(key)
    .first<{ count: number; expires_at: number }>();

  if (!existing || existing.expires_at <= nowEpochSeconds) {
    const expiresAt = nowEpochSeconds + windowSeconds;
    await db
      .prepare("INSERT OR REPLACE INTO rate_limits (key, count, expires_at) VALUES (?, 1, ?)")
      .bind(key, expiresAt)
      .run();
    return { allowed: true, retryAfterSeconds: 0 };
  }

  if (existing.count >= maxAttempts) {
    return {
      allowed: false,
      retryAfterSeconds: Math.max(1, existing.expires_at - nowEpochSeconds),
    };
  }

  await db
    .prepare("UPDATE rate_limits SET count = count + 1 WHERE key = ?")
    .bind(key)
    .run();

  return { allowed: true, retryAfterSeconds: 0 };
}
