import { Hono } from "hono";
import {
  PayloadLimitError,
  compressJsonToBase64,
  decompressBase64ToJson,
} from "../compression";
import {
  countProfilesForUser,
  getProfileForUser,
  getProfileHistoryEntryForUser,
  insertProfile,
  listProfileHistoryForUser,
  listProfilesForUser,
  updateProfileWithArchive,
} from "../db";
import {
  type AppHonoEnv,
  type BookmarkSnapshot,
  isSameOriginWriteRequest,
  readJsonBodyWithLimit,
  sanitizeDeviceOrBrowserLabel,
  validateAndNormalizeSnapshot,
  validateProfileName,
} from "../security";
import { requireAuth } from "./auth";

export const profileRoutes = new Hono<AppHonoEnv>();

profileRoutes.use("/api/profiles", requireAuth);
profileRoutes.use("/api/profiles/*", requireAuth);

function decodeProfileParam(raw: string): string | null {
  try {
    return decodeURIComponent(raw);
  } catch {
    return null;
  }
}

profileRoutes.get("/api/profiles", async (c) => {
  const user = c.get("user")!;
  const profiles = await listProfilesForUser(c.env.DB, user.id);
  return c.json(profiles);
});

profileRoutes.get("/api/profiles/:name", async (c) => {
  const rawName = decodeProfileParam(c.req.param("name"));
  const nameRes = validateProfileName(rawName);
  if (!nameRes.ok) {
    return c.json({ detail: nameRes.error }, 400);
  }

  const user = c.get("user")!;
  const config = c.get("config");
  const profile = await getProfileForUser(c.env.DB, user.id, nameRes.name);
  if (!profile) {
    return c.json({ detail: "档案不存在" }, 404);
  }

  const snapshot = await decompressBase64ToJson<BookmarkSnapshot>(
    profile.snapshot_gz,
    config.maxDecompressedBytes
  );

  return c.json({
    name: profile.name,
    version: profile.version,
    bookmark_count: profile.bookmark_count,
    folder_count: profile.folder_count,
    source_browser: profile.source_browser,
    source_device: profile.source_device,
    created_at: profile.created_at,
    updated_at: profile.updated_at,
    snapshot,
  });
});

profileRoutes.put("/api/profiles/:name", async (c) => {
  if (c.get("authSource") === "cookie" && !isSameOriginWriteRequest(c)) {
    return c.json({ detail: "CSRF validation failed" }, 403);
  }

  const rawName = decodeProfileParam(c.req.param("name"));
  const nameRes = validateProfileName(rawName);
  if (!nameRes.ok) {
    return c.json({ detail: nameRes.error }, 400);
  }

  const config = c.get("config");
  const bodyRes = await readJsonBodyWithLimit<{
    base_version?: unknown;
    source_browser?: unknown;
    source_device?: unknown;
    snapshot?: unknown;
  }>(c, config.maxBodyBytes);
  if (!bodyRes.ok) {
    return c.json({ detail: bodyRes.error }, bodyRes.status);
  }

  const snapshotRes = validateAndNormalizeSnapshot(bodyRes.data.snapshot);
  if (!snapshotRes.ok) {
    return c.json({ detail: snapshotRes.error }, 400);
  }

  let compressed;
  try {
    compressed = await compressJsonToBase64(snapshotRes.snapshot, config.maxCompressedBytes);
  } catch (err) {
    if (err instanceof PayloadLimitError) {
      return c.json({ detail: err.message }, 413);
    }
    throw err;
  }

  const user = c.get("user")!;
  const sourceBrowser = sanitizeDeviceOrBrowserLabel(bodyRes.data.source_browser, "Chrome");
  const sourceDevice = sanitizeDeviceOrBrowserLabel(bodyRes.data.source_device, "Unknown");
  const nowIso = new Date().toISOString();

  const existing = await getProfileForUser(c.env.DB, user.id, nameRes.name);
  const baseVersion = bodyRes.data.base_version;

  if (!existing) {
    if (baseVersion !== undefined && baseVersion !== null) {
      return c.json({ detail: "档案不存在或版本冲突" }, 409);
    }
    const count = await countProfilesForUser(c.env.DB, user.id);
    if (count >= config.maxProfilesPerUser) {
      return c.json({ detail: `已达到单账号最大档案数量限制 (${config.maxProfilesPerUser})` }, 403);
    }

    const created = await insertProfile(c.env.DB, {
      userId: user.id,
      name: nameRes.name,
      snapshotGz: compressed.base64,
      bookmarkCount: snapshotRes.bookmarkCount,
      folderCount: snapshotRes.folderCount,
      sourceBrowser,
      sourceDevice,
      nowIso,
    });

    return c.json(
      {
        name: created.name,
        version: created.version,
        bookmark_count: created.bookmark_count,
        folder_count: created.folder_count,
        source_browser: created.source_browser,
        source_device: created.source_device,
        created_at: created.created_at,
        updated_at: created.updated_at,
      },
      201
    );
  }

  if (typeof baseVersion !== "number" || !Number.isInteger(baseVersion) || baseVersion !== existing.version) {
    return c.json(
      {
        detail: "服务器档案已被其他设备更新，请刷新比对后再同步",
        current_version: existing.version,
      },
      409
    );
  }

  const updateRes = await updateProfileWithArchive(c.env.DB, {
    existing,
    snapshotGz: compressed.base64,
    bookmarkCount: snapshotRes.bookmarkCount,
    folderCount: snapshotRes.folderCount,
    sourceBrowser,
    sourceDevice,
    nowIso,
    maxHistory: config.maxHistoryPerProfile,
  });

  if (!updateRes.ok) {
    return c.json({ detail: "服务器档案已被其他设备更新，请刷新比对后再同步" }, 409);
  }

  const updated = updateRes.profile;
  return c.json({
    name: updated.name,
    version: updated.version,
    bookmark_count: updated.bookmark_count,
    folder_count: updated.folder_count,
    source_browser: updated.source_browser,
    source_device: updated.source_device,
    created_at: updated.created_at,
    updated_at: updated.updated_at,
  });
});

profileRoutes.get("/api/profiles/:name/history", async (c) => {
  const rawName = decodeProfileParam(c.req.param("name"));
  const nameRes = validateProfileName(rawName);
  if (!nameRes.ok) {
    return c.json({ detail: nameRes.error }, 400);
  }

  const user = c.get("user")!;
  const config = c.get("config");
  const profile = await getProfileForUser(c.env.DB, user.id, nameRes.name);
  if (!profile) {
    return c.json({ detail: "档案不存在" }, 404);
  }

  const history = await listProfileHistoryForUser(
    c.env.DB,
    user.id,
    nameRes.name,
    config.maxHistoryPerProfile
  );
  return c.json({
    profile_name: nameRes.name,
    current_version: profile.version,
    history,
  });
});

profileRoutes.post("/api/profiles/:name/rollback", async (c) => {
  if (c.get("authSource") === "cookie" && !isSameOriginWriteRequest(c)) {
    return c.json({ detail: "CSRF validation failed" }, 403);
  }

  const rawName = decodeProfileParam(c.req.param("name"));
  const nameRes = validateProfileName(rawName);
  if (!nameRes.ok) {
    return c.json({ detail: nameRes.error }, 400);
  }

  const config = c.get("config");
  const bodyRes = await readJsonBodyWithLimit<{
    version?: unknown;
    history_id?: unknown;
    base_version?: unknown;
  }>(c, config.maxBodyBytes);
  if (!bodyRes.ok) {
    return c.json({ detail: bodyRes.error }, bodyRes.status);
  }

  const versionParam =
    typeof bodyRes.data.version === "number" && Number.isInteger(bodyRes.data.version)
      ? bodyRes.data.version
      : undefined;
  const historyIdParam =
    typeof bodyRes.data.history_id === "number" && Number.isInteger(bodyRes.data.history_id)
      ? bodyRes.data.history_id
      : undefined;

  if (versionParam === undefined && historyIdParam === undefined) {
    return c.json({ detail: "请提供要回滚的 version 或 history_id" }, 400);
  }

  const user = c.get("user")!;
  const existing = await getProfileForUser(c.env.DB, user.id, nameRes.name);
  if (!existing) {
    return c.json({ detail: "档案不存在" }, 404);
  }

  const baseVersion = bodyRes.data.base_version;
  if (
    baseVersion !== undefined &&
    baseVersion !== null &&
    (typeof baseVersion !== "number" || !Number.isInteger(baseVersion) || baseVersion !== existing.version)
  ) {
    return c.json(
      { detail: "档案版本已变化，请刷新后再回滚", current_version: existing.version },
      409
    );
  }

  const entry = await getProfileHistoryEntryForUser(c.env.DB, user.id, nameRes.name, {
    version: versionParam,
    historyId: historyIdParam,
  });
  if (!entry) {
    return c.json({ detail: "目标历史版本不存在" }, 404);
  }

  await decompressBase64ToJson<BookmarkSnapshot>(entry.snapshot_gz, config.maxDecompressedBytes);

  const nowIso = new Date().toISOString();
  const updateRes = await updateProfileWithArchive(c.env.DB, {
    existing,
    snapshotGz: entry.snapshot_gz,
    bookmarkCount: entry.bookmark_count,
    folderCount: entry.folder_count,
    sourceBrowser: entry.source_browser,
    sourceDevice: entry.source_device,
    nowIso,
    maxHistory: config.maxHistoryPerProfile,
  });

  if (!updateRes.ok) {
    return c.json({ detail: "档案版本已变化，请刷新后再回滚" }, 409);
  }

  const updated = updateRes.profile;
  return c.json({
    name: updated.name,
    version: updated.version,
    restored_from_version: entry.version,
    bookmark_count: updated.bookmark_count,
    folder_count: updated.folder_count,
    source_browser: updated.source_browser,
    source_device: updated.source_device,
    updated_at: updated.updated_at,
  });
});
