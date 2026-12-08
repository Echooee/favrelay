import { CONFIG } from "./config.js";
import { diffSnapshots } from "./diff.js";
import { getOriginPatternFromUrl, normalizeServerBaseUrl } from "./server_url.js";
import {
  buildRestoreTargets,
  chromeTreeToSnapshot,
  countSnapshot,
  createBookmarkWithFallback,
  resolveBookmarkRoots,
} from "./tree.js";

const MAX_LOCAL_BACKUPS = 5;
let activeSync = false;

function isFirefoxRuntime() {
  return typeof chrome.runtime?.getBrowserInfo === "function";
}

function formatHHMM(date = new Date()) {
  const hh = String(date.getHours()).padStart(2, "0");
  const mm = String(date.getMinutes()).padStart(2, "0");
  return `${hh}:${mm}`;
}

function normalizeProfileName(raw) {
  const trimmed = String(raw || "").trim();
  return trimmed || "默认";
}

function validateProfileName(name) {
  if (name.length > 64) {
    throw new Error("档案名长度不能超过 64 个字符");
  }
  if (name === "." || name === ".." || name.includes("..") || /[\x00-\x1f/\\]/.test(name)) {
    throw new Error("档案名不能包含 /、\\ 或 ..");
  }
}

async function getRawConfiguredServerUrl() {
  const stored = await chrome.storage.local.get(["serverBaseUrl"]);
  const raw = String(stored.serverBaseUrl || "").trim() || String(CONFIG.serverBaseUrl || "").trim();
  if (!raw) return "";
  try {
    return normalizeServerBaseUrl(raw);
  } catch {
    return "";
  }
}

async function getServerBaseUrl() {
  const stored = await chrome.storage.local.get(["serverBaseUrl"]);
  return normalizeServerBaseUrl(stored.serverBaseUrl, CONFIG.serverBaseUrl);
}

async function clearAuthStorage() {
  await chrome.storage.local.remove(["authToken", "authUser"]);
}

async function apiRequest(path, options = {}) {
  const requireAuth = options.auth !== false;
  const base = await getServerBaseUrl();
  const headers = {
    ...(options.headers || {}),
  };

  if (requireAuth) {
    const stored = await chrome.storage.local.get(["authToken"]);
    const token = String(stored.authToken || "").trim();
    if (!token) {
      const err = new Error("请先登录账号");
      err.status = 401;
      err.authRequired = true;
      throw err;
    }
    headers.Authorization = `Bearer ${token}`;
  }

  if (options.body !== undefined) {
    headers["Content-Type"] = "application/json";
  }

  let resp;
  try {
    resp = await fetch(`${base}${path}`, {
      method: options.method || "GET",
      headers,
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
      cache: "no-store",
    });
  } catch (err) {
    throw new Error(`无法连接同步服务器：${err?.message || "网络错误"}`);
  }

  const text = await resp.text();
  let data = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = null;
    }
  }

  if (!resp.ok) {
    if (resp.status === 401 && requireAuth) {
      await clearAuthStorage();
    }
    const err = new Error(data?.detail || `请求失败（HTTP ${resp.status}）`);
    err.status = resp.status;
    err.data = data;
    err.authRequired = resp.status === 401 && requireAuth;
    throw err;
  }
  return data;
}

async function getLocalTreeAndSnapshot() {
  const tree = await chrome.bookmarks.getTree();
  const resolvedRoots = resolveBookmarkRoots(tree);
  const snapshot = chromeTreeToSnapshot(tree);
  const counts = countSnapshot(snapshot);
  return { tree, resolvedRoots, snapshot, counts };
}

async function setSyncState(state) {
  await chrome.storage.local.set({ syncState: { ...state, updatedAt: Date.now() } });
}

async function saveBackupToStorage(snapshot, counts, targetProfileName) {
  const stored = await chrome.storage.local.get(["localBackups"]);
  const existing = Array.isArray(stored.localBackups) ? stored.localBackups : [];
  const entry = {
    createdAt: new Date().toISOString(),
    beforePullProfile: targetProfileName,
    bookmarkCount: counts.bookmarkCount,
    folderCount: counts.folderCount,
    snapshot,
  };
  let next = [...existing, entry].slice(-MAX_LOCAL_BACKUPS);

  while (next.length >= 1) {
    try {
      await chrome.storage.local.set({ localBackups: next });
      return;
    } catch (err) {
      if (next.length === 1) {
        throw new Error(`保存本地备份失败：${err?.message || "存储空间不足"}`);
      }
      next = next.slice(1);
    }
  }
}

async function clearRootChildren(rootNode) {
  const children = Array.isArray(rootNode?.children) ? [...rootNode.children] : [];
  for (const child of children) {
    if (child.type === "separator" || (typeof child.url === "string" && child.url.length > 0)) {
      await chrome.bookmarks.remove(child.id);
    } else {
      await chrome.bookmarks.removeTree(child.id);
    }
  }
}

async function createNodesSequentially(parentId, nodes, stats, options = {}) {
  if (!Array.isArray(nodes)) return;
  for (const node of nodes) {
    if (!node) continue;
    if (node.type === "separator") {
      if (options.supportsSeparators) {
        try {
          await chrome.bookmarks.create({ parentId, type: "separator" });
          stats.createdSeparators += 1;
        } catch (err) {
          console.warn("Skip separator create:", err?.message || err);
          stats.skippedSeparators += 1;
        }
      } else {
        stats.skippedSeparators += 1;
      }
    } else if (node.type === "bookmark") {
      const res = await createBookmarkWithFallback(
        (details) => chrome.bookmarks.create(details),
        parentId,
        node.title,
        node.url,
        { tryAlternateScheme: !options.isFirefox }
      );
      if (res.ok) {
        stats.created += 1;
        if (res.converted) stats.converted += 1;
      } else {
        console.warn("Skip bookmark create:", node.url, res.reason);
        stats.skipped += 1;
        const reason = String(res.reason || "写入失败");
        stats.skipReasons.set(reason, (stats.skipReasons.get(reason) || 0) + 1);
      }
    } else if (node.type === "folder") {
      const folder = await chrome.bookmarks.create({
        parentId,
        title: String(node.title || ""),
      });
      await createNodesSequentially(folder.id, node.children, stats, options);
    }
  }
}

async function executeUpload({ profileName, baseVersion, snapshot, browserName, deviceName, successMessage }) {
  activeSync = true;
  await setSyncState({ status: "running", action: "upload", message: `正在上传到「${profileName}」...` });
  try {
    const encoded = encodeURIComponent(profileName);
    await apiRequest(`/api/profiles/${encoded}`, {
      method: "PUT",
      body: {
        base_version: baseVersion,
        source_browser: browserName,
        source_device: deviceName,
        snapshot,
      },
    });
    const lastUpload = { time: formatHHMM(), profileName };
    await chrome.storage.local.set({ lastUpload });
    await setSyncState({ status: "done", action: "upload", message: successMessage });
    return { ok: true, message: successMessage, lastUpload };
  } catch (err) {
    const msg =
      err?.status === 409
        ? "服务器档案已被其他设备更新，请重新点击上传以比对最新版本"
        : err?.message || "上传失败";
    await setSyncState({
      status: "error",
      action: "upload",
      message: msg,
      authRequired: Boolean(err?.authRequired),
    });
    return { ok: false, error: msg, authRequired: Boolean(err?.authRequired) };
  } finally {
    activeSync = false;
  }
}

async function handlePrepareUpload(msg) {
  if (activeSync) {
    return { ok: false, error: "当前有同步任务正在进行，请稍候" };
  }
  const profileName = normalizeProfileName(msg.profileName);
  validateProfileName(profileName);
  const browserName = String(msg.browserName || "Chrome");
  const deviceName = String(msg.deviceName || "未命名设备").trim() || "未命名设备";

  const { snapshot, counts } = await getLocalTreeAndSnapshot();
  const encoded = encodeURIComponent(profileName);

  let serverProfile = null;
  try {
    serverProfile = await apiRequest(`/api/profiles/${encoded}`);
  } catch (err) {
    if (err?.status !== 404) {
      return { ok: false, error: err?.message || "读取服务器档案失败", authRequired: Boolean(err?.authRequired) };
    }
  }

  if (!serverProfile) {
    return await executeUpload({
      profileName,
      baseVersion: null,
      snapshot,
      browserName,
      deviceName,
      successMessage: `已新建档案「${profileName}」并同步（${counts.bookmarkCount} 条书签）`,
    });
  }

  const diff = diffSnapshots(serverProfile.snapshot, snapshot);
  if (diff.isIdentical) {
    const message = `与服务器档案「${profileName}」内容一致，无需重复同步`;
    await setSyncState({ status: "done", action: "upload", message });
    return { ok: true, message, unchanged: true };
  }

  if (!diff.hasConflict) {
    let directMsg = "书签排序已直接同步";
    if (diff.addedCount > 0) {
      directMsg = `本机新增 ${diff.addedCount} 条书签，已直接同步`;
    } else if (diff.addedFolderCount > 0) {
      directMsg = `本机新增 ${diff.addedFolderCount} 个文件夹，已直接同步`;
    }
    return await executeUpload({
      profileName,
      baseVersion: serverProfile.version,
      snapshot,
      browserName,
      deviceName,
      successMessage: directMsg,
    });
  }

  return {
    ok: true,
    needsConfirm: true,
    profileName,
    baseVersion: serverProfile.version,
    diff,
  };
}

async function handleConfirmUpload(msg) {
  if (activeSync) {
    return { ok: false, error: "当前有同步任务正在进行，请稍候" };
  }
  const profileName = normalizeProfileName(msg.profileName);
  validateProfileName(profileName);
  const browserName = String(msg.browserName || "Chrome");
  const deviceName = String(msg.deviceName || "未命名设备").trim() || "未命名设备";
  const { snapshot } = await getLocalTreeAndSnapshot();

  return await executeUpload({
    profileName,
    baseVersion: msg.baseVersion ?? null,
    snapshot,
    browserName,
    deviceName,
    successMessage: `已覆盖服务器档案「${profileName}」`,
  });
}

async function executeDownloadInBackground(profileName) {
  activeSync = true;
  await setSyncState({ status: "running", action: "download", message: `正在拉取「${profileName}」...` });
  try {
    const encoded = encodeURIComponent(profileName);
    const serverProfile = await apiRequest(`/api/profiles/${encoded}`);

    await setSyncState({ status: "running", action: "download", message: "正在备份本机书签..." });
    const { tree, resolvedRoots, snapshot, counts } = await getLocalTreeAndSnapshot();
    const plan = buildRestoreTargets(serverProfile.snapshot, resolvedRoots);
    if (plan.missingRoots.length > 0) {
      const missingDesc = plan.missingRoots
        .map((r) => `「${r.label}」(${r.bookmarkCount} 条)`)
        .join("、");
      throw new Error(`本机未找到可写根节点 ${missingDesc}，已中止覆盖以免丢失书签（可点开底部「诊断」查看根节点状态）`);
    }

    await saveBackupToStorage(snapshot, counts, profileName);

    await setSyncState({ status: "running", action: "download", message: "正在清空并写入新书签..." });
    const rootChildren = Array.isArray(tree) && Array.isArray(tree[0]?.children) ? tree[0].children : [];
    const rootMap = new Map(rootChildren.map((node) => [node.id, node]));

    for (const target of plan.targets) {
      const rootNode = rootMap.get(target.rootId);
      if (rootNode) {
        await clearRootChildren(rootNode);
      }
    }

    const isFirefox = isFirefoxRuntime();
    const supportsSeparators = isFirefox || Boolean(resolvedRoots.menu);
    const perRootSummary = [];
    let totalSkipped = 0;
    let totalConverted = 0;
    let totalSkippedSeparators = 0;
    const allSkipReasons = new Map();

    for (const target of plan.targets) {
      if (!rootMap.has(target.rootId)) {
        throw new Error(`写入前根节点「${target.label}」(${target.rootId}) 失效`);
      }
      const stats = {
        created: 0,
        skipped: 0,
        converted: 0,
        createdSeparators: 0,
        skippedSeparators: 0,
        skipReasons: new Map(),
      };
      await createNodesSequentially(target.rootId, target.nodes, stats, {
        isFirefox,
        supportsSeparators,
      });
      perRootSummary.push(`${target.label} ${stats.created} 条`);
      totalSkipped += stats.skipped;
      totalConverted += stats.converted;
      totalSkippedSeparators += stats.skippedSeparators;
      for (const [reason, cnt] of stats.skipReasons.entries()) {
        allSkipReasons.set(reason, (allSkipReasons.get(reason) || 0) + cnt);
      }
    }

    const lastDownload = { time: formatHHMM(), profileName };
    await chrome.storage.local.set({ lastDownload });

    const parts = [`已拉取「${profileName}」：${perRootSummary.join("、")}`];
    if (plan.mobileMergedIntoOther) {
      parts.push(`（移动 ${plan.mobileMergedCount} 条已并入其他/移动设备书签）`);
    }
    if (plan.menuMergedIntoOther) {
      parts.push(`（书签菜单 ${plan.menuMergedCount} 条已并入其他/书签菜单）`);
    }
    if (totalConverted > 0) {
      parts.push(`（${totalConverted} 条已转换 chrome://↔edge://）`);
    }
    if (totalSkippedSeparators > 0) {
      parts.push(`；跳过 ${totalSkippedSeparators} 条分隔线`);
    }
    if (totalSkipped > 0) {
      const reasonsText = [...allSkipReasons.entries()]
        .map(([reason, cnt]) => `${reason} ×${cnt}`)
        .join("；");
      parts.push(`；跳过 ${totalSkipped} 条（${reasonsText}）`);
    } else {
      parts.push("；跳过 0 条");
    }
    const message = parts.join("");
    await setSyncState({
      status: totalSkipped > 0 ? "warning" : "done",
      action: "download",
      message,
    });
  } catch (err) {
    await setSyncState({
      status: "error",
      action: "download",
      message: err?.message || "拉取覆盖失败",
      authRequired: Boolean(err?.authRequired),
    });
  } finally {
    activeSync = false;
  }
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  (async () => {
    switch (message?.type) {
      case "GET_INITIAL_DATA": {
        const { counts, resolvedRoots } = await getLocalTreeAndSnapshot();
        const serverBaseUrl = await getRawConfiguredServerUrl();
        const requiredOrigin = getOriginPatternFromUrl(serverBaseUrl);
        const stored = await chrome.storage.local.get([
          "authToken",
          "authUser",
          "deviceName",
          "lastUpload",
          "lastDownload",
          "syncState",
        ]);

        let syncState = stored.syncState || null;
        if (!activeSync && syncState?.status === "running") {
          syncState = { status: "error", message: "上次同步被浏览器中断，请重试" };
          await chrome.storage.local.set({ syncState });
        }

        const hasToken = Boolean(String(stored.authToken || "").trim()) && Boolean(serverBaseUrl);
        if (!hasToken) {
          return {
            ok: true,
            authenticated: false,
            user: null,
            serverBaseUrl,
            defaultServerBaseUrl: CONFIG.serverBaseUrl,
            requiredOrigin,
            localCounts: counts,
            rootDiagnostics: resolvedRoots.diagnostics,
            deviceName: stored.deviceName || "未命名设备",
            lastUpload: stored.lastUpload || null,
            lastDownload: stored.lastDownload || null,
            syncState: null,
            profiles: [],
            serverError: null,
          };
        }

        let user = stored.authUser || null;
        let profiles = [];
        let serverError = null;
        let authenticated = true;
        let authExpired = false;

        try {
          const [me, profs] = await Promise.all([
            apiRequest("/api/auth/me"),
            apiRequest("/api/profiles"),
          ]);
          user = me;
          profiles = profs;
          await chrome.storage.local.set({ authUser: me });
        } catch (err) {
          if (err?.authRequired) {
            authenticated = false;
            authExpired = true;
            user = null;
          } else {
            serverError = err?.message || "连接服务器失败";
          }
        }

        return {
          ok: true,
          authenticated,
          authExpired,
          user,
          serverBaseUrl,
          defaultServerBaseUrl: CONFIG.serverBaseUrl,
          requiredOrigin,
          localCounts: counts,
          rootDiagnostics: resolvedRoots.diagnostics,
          deviceName: stored.deviceName || "未命名设备",
          lastUpload: stored.lastUpload || null,
          lastDownload: stored.lastDownload || null,
          syncState,
          profiles,
          serverError,
        };
      }

      case "TEST_SERVER": {
        const [health, authCfg] = await Promise.all([
          apiRequest("/api/health", { auth: false }),
          apiRequest("/api/auth/config", { auth: false }),
        ]);
        return { ok: true, health, config: authCfg };
      }

      case "GET_AUTH_CONFIG": {
        const data = await apiRequest("/api/auth/config", { auth: false });
        return { ok: true, config: data };
      }

      case "SET_SERVER_URL": {
        const raw = String(message.serverBaseUrl || "").trim();
        if (!raw) {
          await chrome.storage.local.remove(["serverBaseUrl"]);
          const fallback = CONFIG.serverBaseUrl ? normalizeServerBaseUrl(CONFIG.serverBaseUrl) : "";
          return {
            ok: true,
            serverBaseUrl: fallback,
            requiredOrigin: getOriginPatternFromUrl(fallback),
          };
        }
        const nextUrl = normalizeServerBaseUrl(raw);
        await chrome.storage.local.set({ serverBaseUrl: nextUrl });
        return {
          ok: true,
          serverBaseUrl: nextUrl,
          requiredOrigin: getOriginPatternFromUrl(nextUrl),
        };
      }

      case "AUTH_LOGIN": {
        const res = await apiRequest("/api/auth/login", {
          method: "POST",
          auth: false,
          body: {
            username: String(message.username || "").trim(),
            password: String(message.password || ""),
          },
        });
        await chrome.storage.local.set({
          authToken: res.token,
          authUser: res.user,
        });
        await chrome.storage.local.remove(["syncState"]);
        return { ok: true, user: res.user };
      }

      case "AUTH_REGISTER": {
        const res = await apiRequest("/api/auth/register", {
          method: "POST",
          auth: false,
          body: {
            username: String(message.username || "").trim(),
            password: String(message.password || ""),
            invite_code: String(message.inviteCode || "").trim(),
          },
        });
        await chrome.storage.local.set({
          authToken: res.token,
          authUser: res.user,
        });
        await chrome.storage.local.remove(["syncState"]);
        return { ok: true, user: res.user };
      }

      case "AUTH_LOGOUT": {
        try {
          await apiRequest("/api/auth/logout", { method: "POST" });
        } catch {
          // Always clear local credentials even if server is unreachable.
        }
        await clearAuthStorage();
        await chrome.storage.local.remove(["syncState"]);
        return { ok: true };
      }

      case "AUTH_CHANGE_PASSWORD": {
        await apiRequest("/api/auth/change-password", {
          method: "POST",
          body: {
            current_password: String(message.currentPassword || ""),
            new_password: String(message.newPassword || ""),
          },
        });
        await clearAuthStorage();
        await chrome.storage.local.remove(["syncState"]);
        return { ok: true, reauthRequired: true };
      }

      case "REFRESH_PROFILES": {
        try {
          const profiles = await apiRequest("/api/profiles");
          return { ok: true, profiles };
        } catch (err) {
          return {
            ok: false,
            error: err?.message || "获取档案列表失败",
            authRequired: Boolean(err?.authRequired),
          };
        }
      }

      case "SAVE_DEVICE_NAME": {
        const clean = String(message.deviceName || "").trim().slice(0, 64) || "未命名设备";
        await chrome.storage.local.set({ deviceName: clean });
        return { ok: true, deviceName: clean };
      }

      case "PREPARE_UPLOAD": {
        return await handlePrepareUpload(message);
      }

      case "CONFIRM_UPLOAD": {
        return await handleConfirmUpload(message);
      }

      case "START_DOWNLOAD": {
        if (activeSync) {
          return { ok: false, error: "当前有同步任务正在进行，请稍候" };
        }
        const profileName = normalizeProfileName(message.profileName);
        validateProfileName(profileName);
        executeDownloadInBackground(profileName);
        return { ok: true, started: true };
      }

      default:
        return { ok: false, error: "未知指令" };
    }
  })()
    .then(sendResponse)
    .catch((err) => {
      sendResponse({
        ok: false,
        error: err?.message || "操作失败",
        authRequired: Boolean(err?.authRequired),
      });
    });

  return true;
});
