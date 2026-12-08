import { detectBrowserName } from "./browser_detect.js";
import { buildWebBookmarksUrl, getDisplayHost } from "./server_url.js";

let browserName = detectBrowserName(navigator.userAgentData, navigator.userAgent);

const el = {
  authScreen: document.getElementById("auth-screen"),
  mainScreen: document.getElementById("main-screen"),

  authTabLogin: document.getElementById("auth-tab-login"),
  authTabReg: document.getElementById("auth-tab-reg"),
  authBanner: document.getElementById("auth-banner"),
  authPermBox: document.getElementById("auth-perm-box"),
  authPermText: document.getElementById("auth-perm-text"),
  btnAuthGrant: document.getElementById("btn-auth-grant"),
  authForm: document.getElementById("auth-form"),
  authServerUrl: document.getElementById("auth-server-url"),
  btnTestServer: document.getElementById("btn-test-server"),
  authUsername: document.getElementById("auth-username"),
  authPassword: document.getElementById("auth-password"),
  authConfirmWrap: document.getElementById("auth-confirm-wrap"),
  authConfirm: document.getElementById("auth-confirm"),
  authInviteWrap: document.getElementById("auth-invite-wrap"),
  authInvite: document.getElementById("auth-invite"),
  authSubmitBtn: document.getElementById("auth-submit-btn"),

  userPillBtn: document.getElementById("user-pill-btn"),
  userAvatar: document.getElementById("user-avatar"),
  userPillName: document.getElementById("user-pill-name"),
  acctPopover: document.getElementById("acct-popover"),
  acctOpenWeb: document.getElementById("acct-open-web"),
  acctSwitchServer: document.getElementById("acct-switch-server"),
  acctChangePwd: document.getElementById("acct-change-pwd"),
  acctLogout: document.getElementById("acct-logout"),

  browserBadge: document.getElementById("browser-badge"),
  deviceNameBtn: document.getElementById("device-name-btn"),
  deviceNameText: document.getElementById("device-name-text"),
  deviceNameInput: document.getElementById("device-name-input"),

  tabUpload: document.getElementById("tab-upload"),
  tabDownload: document.getElementById("tab-download"),
  mainBanner: document.getElementById("main-banner"),
  mainPermBox: document.getElementById("main-perm-box"),
  mainPermText: document.getElementById("main-perm-text"),
  btnGrantPerm: document.getElementById("btn-grant-perm"),

  panelUpload: document.getElementById("panel-upload"),
  profileInput: document.getElementById("profile-input"),
  profileChips: document.getElementById("profile-chips"),
  statBookmarks: document.getElementById("stat-bookmarks"),
  statFolders: document.getElementById("stat-folders"),
  statTarget: document.getElementById("stat-target"),
  btnUpload: document.getElementById("btn-upload"),

  panelDownload: document.getElementById("panel-download"),
  downloadList: document.getElementById("download-list"),
  btnDownload: document.getElementById("btn-download"),
  btnOpenWeb: document.getElementById("btn-open-web"),

  lastSyncText: document.getElementById("last-sync-text"),
  diagToggle: document.getElementById("diag-toggle"),
  diagPanel: document.getElementById("diag-panel"),
  diagBody: document.getElementById("diag-body"),

  modalOverlay: document.getElementById("modal-overlay"),
  modalTitle: document.getElementById("modal-title"),
  modalBody: document.getElementById("modal-body"),
  modalNote: document.getElementById("modal-note"),
  modalCancel: document.getElementById("modal-cancel"),
  modalConfirm: document.getElementById("modal-confirm"),

  pwdModalOverlay: document.getElementById("pwd-modal-overlay"),
  pwdBanner: document.getElementById("pwd-banner"),
  pwdForm: document.getElementById("pwd-form"),
  pwdCurrent: document.getElementById("pwd-current"),
  pwdNew: document.getElementById("pwd-new"),
  pwdConfirm: document.getElementById("pwd-confirm"),
  pwdCancel: document.getElementById("pwd-cancel"),
  pwdConfirmBtn: document.getElementById("pwd-confirm-btn"),
};

const state = {
  authenticated: false,
  authMode: "login",
  inviteRequired: false,
  allowRegistration: true,
  user: null,
  serverBaseUrl: "",
  requiredOrigin: null,
  deviceName: "未命名设备",
  profiles: [],
  selectedDownloadProfile: null,
  activeTab: "upload",
  lastUpload: null,
  lastDownload: null,
  isRunning: false,
  pendingModalConfirm: null,
};

async function resolveBrowserName() {
  let browserInfo = null;
  if (typeof chrome.runtime?.getBrowserInfo === "function") {
    try {
      browserInfo = await chrome.runtime.getBrowserInfo();
    } catch {
      browserInfo = null;
    }
  }
  browserName = detectBrowserName(navigator.userAgentData, navigator.userAgent, browserInfo);
  el.browserBadge.textContent = browserName;
}

function updatePermissionHints(originPattern) {
  const hostText = state.serverBaseUrl ? getDisplayHost(state.serverBaseUrl) : "同步服务器";
  const isFirefox = browserName === "Firefox";
  const message = isFirefox
    ? `请授权扩展访问 ${hostText}。若弹窗未自动弹出，请打开 about:addons → FavRelay →「权限与数据」手动开启 ${originPattern || "该域名"} 权限。`
    : `需要授予扩展访问 ${hostText} (${originPattern || ""}) 的权限。`;
  el.authPermText.textContent = message;
  el.mainPermText.textContent = message;
}

async function hasHostPermission(originPattern) {
  if (!originPattern || typeof chrome.permissions?.contains !== "function") {
    return Boolean(originPattern);
  }
  try {
    return await chrome.permissions.contains({ origins: [originPattern] });
  } catch {
    return false;
  }
}

async function ensureHostPermission() {
  const originPattern = state.requiredOrigin;
  if (!originPattern) return false;
  updatePermissionHints(originPattern);
  if (typeof chrome.permissions?.request !== "function") {
    return true;
  }
  const alreadyGranted = await hasHostPermission(originPattern);
  if (alreadyGranted) {
    el.authPermBox.classList.add("hidden");
    el.mainPermBox.classList.add("hidden");
    return true;
  }
  try {
    const granted = await chrome.permissions.request({ origins: [originPattern] });
    el.authPermBox.classList.toggle("hidden", granted);
    el.mainPermBox.classList.toggle("hidden", granted);
    return granted;
  } catch {
    el.authPermBox.classList.remove("hidden");
    el.mainPermBox.classList.remove("hidden");
    return false;
  }
}

function showAuthBanner(type, text) {
  if (!text) {
    el.authBanner.className = "banner hidden";
    el.authBanner.textContent = "";
    return;
  }
  el.authBanner.className = `banner ${type}`;
  el.authBanner.textContent = text;
}

function showMainBanner(type, text) {
  if (!text) {
    el.mainBanner.className = "banner banner-in-main hidden";
    el.mainBanner.textContent = "";
    return;
  }
  el.mainBanner.className = `banner banner-in-main ${type}`;
  el.mainBanner.textContent = text;
}

function formatUpdatedTime(isoString) {
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) return isoString || "";
  const mm = String(date.getMonth() + 1).padStart(2, "0");
  const dd = String(date.getDate()).padStart(2, "0");
  const hh = String(date.getHours()).padStart(2, "0");
  const mi = String(date.getMinutes()).padStart(2, "0");
  return `${mm}-${dd} ${hh}:${mi}`;
}

function getTargetProfileName() {
  return (el.profileInput.value || "").trim() || "默认";
}

function updateUploadTargetUI() {
  const target = getTargetProfileName();
  el.statTarget.textContent = target;
  el.btnUpload.textContent = state.isRunning ? "正在同步..." : `⬆ 上传到「${target}」`;
}

function renderFooter() {
  if (state.activeTab === "upload") {
    el.lastSyncText.textContent = state.lastUpload
      ? `上次：${state.lastUpload.time} 上传「${state.lastUpload.profileName}」`
      : "上次：暂无上传记录";
  } else {
    el.lastSyncText.textContent = state.lastDownload
      ? `上次：${state.lastDownload.time} 拉取「${state.lastDownload.profileName}」`
      : "上次：暂无拉取记录";
  }
}

function renderProfileChips() {
  el.profileChips.replaceChildren();
  if (!state.profiles.length) {
    const empty = document.createElement("span");
    empty.className = "muted";
    empty.textContent = "暂无服务器档案";
    el.profileChips.appendChild(empty);
    return;
  }
  const currentInput = getTargetProfileName();
  for (const p of state.profiles) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = `chip${p.name === currentInput ? " act" : ""}`;
    btn.textContent = p.name;
    btn.addEventListener("click", () => {
      el.profileInput.value = p.name;
      renderProfileChips();
      updateUploadTargetUI();
    });
    el.profileChips.appendChild(btn);
  }
}

function updateDownloadButton() {
  if (state.isRunning) {
    el.btnDownload.disabled = true;
    return;
  }
  if (!state.selectedDownloadProfile) {
    el.btnDownload.disabled = true;
    el.btnDownload.textContent = "请选择一个档案";
    return;
  }
  el.btnDownload.disabled = false;
  el.btnDownload.textContent = `⬇ 拉取「${state.selectedDownloadProfile}」并覆盖本机`;
}

function renderDownloadList() {
  el.downloadList.replaceChildren();
  if (!state.profiles.length) {
    const empty = document.createElement("div");
    empty.className = "muted empty-dl";
    empty.textContent = "当前账号暂无档案，请先在「上传」页上传书签";
    el.downloadList.appendChild(empty);
    state.selectedDownloadProfile = null;
    updateDownloadButton();
    return;
  }

  const stillExists = state.profiles.some((p) => p.name === state.selectedDownloadProfile);
  if (!stillExists) {
    state.selectedDownloadProfile = state.profiles[0].name;
  }

  for (const p of state.profiles) {
    const label = document.createElement("label");
    label.className = `p-item${p.name === state.selectedDownloadProfile ? " sel" : ""}`;

    const radio = document.createElement("input");
    radio.type = "radio";
    radio.name = "download-profile";
    radio.value = p.name;
    radio.checked = p.name === state.selectedDownloadProfile;
    radio.addEventListener("change", () => {
      state.selectedDownloadProfile = p.name;
      renderDownloadList();
    });

    const rad = document.createElement("span");
    rad.className = "rad";

    const info = document.createElement("div");
    info.className = "p-info";

    const nameRow = document.createElement("div");
    nameRow.className = "p-name";

    const nameTxt = document.createElement("span");
    nameTxt.className = "p-name-txt";
    nameTxt.textContent = p.name;

    const cntBadge = document.createElement("span");
    cntBadge.className = "p-cnt";
    cntBadge.textContent = `${p.bookmark_count} 条`;

    nameRow.append(nameTxt, cntBadge);

    const meta = document.createElement("div");
    meta.className = "p-meta";
    meta.textContent = `${p.source_browser} · ${p.source_device} · ${formatUpdatedTime(p.updated_at)}`;

    info.append(nameRow, meta);
    label.append(radio, rad, info);
    el.downloadList.appendChild(label);
  }

  updateDownloadButton();
}

function setRunning(running) {
  state.isRunning = running;
  el.btnUpload.disabled = running;
  updateUploadTargetUI();
  updateDownloadButton();
}

function renderDiagnostics(rootDiagnostics) {
  const version = chrome.runtime.getManifest()?.version || "?";
  const rows = Array.isArray(rootDiagnostics) ? rootDiagnostics : [];
  if (!rows.length) {
    el.diagBody.textContent = `FavRelay v${version} | 服务器 ${state.serverBaseUrl || "未配置"}\n未检测到书签根节点`;
    return;
  }
  const lines = [`FavRelay v${version} | 根节点数: ${rows.length} | 服务器: ${state.serverBaseUrl || "未配置"}`];
  for (const r of rows) {
    const ft = r.folderType || "无";
    const title = r.title || "无标题";
    const flags = [];
    if (r.unmodifiable) flags.push(`unmodifiable=${r.unmodifiable}`);
    if (r.syncing !== null) flags.push(`syncing=${r.syncing}`);
    const extra = flags.length ? ` (${flags.join(",")})` : "";
    lines.push(`id=${r.id} | ft=${ft} | ${title} | ${r.bookmarkCount}条 | ${r.status}${extra}`);
  }
  el.diagBody.textContent = lines.join("\n");
}

function applySyncState(syncState) {
  if (!syncState) {
    setRunning(false);
    return;
  }
  if (syncState.authRequired) {
    setRunning(false);
    switchToAuthScreen(syncState.message || "登录已过期，请重新登录");
    return;
  }
  if (syncState.status === "running") {
    setRunning(true);
    showMainBanner("info", syncState.message || "正在同步...");
  } else if (syncState.status === "done") {
    setRunning(false);
    showMainBanner("success", `✓ ${syncState.message || "同步完成"}`);
  } else if (syncState.status === "warning") {
    setRunning(false);
    showMainBanner("warning", syncState.message || "同步完成（有部分跳过）");
  } else if (syncState.status === "error") {
    setRunning(false);
    showMainBanner("error", syncState.message || "同步失败");
  }
}

function openModal({ title, bodyNode, note, confirmText, onConfirm }) {
  el.modalTitle.textContent = title;
  el.modalBody.replaceChildren(bodyNode);
  el.modalNote.textContent = note;
  el.modalConfirm.textContent = confirmText;
  state.pendingModalConfirm = onConfirm;
  el.modalOverlay.classList.remove("hidden");
}

function closeModal() {
  state.pendingModalConfirm = null;
  el.modalOverlay.classList.add("hidden");
}

function switchTab(tabName) {
  state.activeTab = tabName;
  const isUpload = tabName === "upload";
  el.tabUpload.classList.toggle("on", isUpload);
  el.tabDownload.classList.toggle("on", !isUpload);
  el.panelUpload.classList.toggle("hidden", !isUpload);
  el.panelDownload.classList.toggle("hidden", isUpload);
  renderFooter();
}

function setAuthMode(mode) {
  state.authMode = mode;
  const isReg = mode === "register";
  el.authTabLogin.classList.toggle("on", !isReg);
  el.authTabReg.classList.toggle("on", isReg);
  el.authConfirmWrap.classList.toggle("hidden", !isReg);
  el.authInviteWrap.classList.toggle("hidden", !(isReg && state.inviteRequired));
  el.authPassword.setAttribute("autocomplete", isReg ? "new-password" : "current-password");
  el.authSubmitBtn.textContent = isReg ? "注册并登录" : "登录";
  showAuthBanner("", "");
}

async function probeAuthConfig() {
  if (!state.requiredOrigin) return;
  const hasPerm = await hasHostPermission(state.requiredOrigin);
  if (!hasPerm) return;
  try {
    const res = await chrome.runtime.sendMessage({ type: "GET_AUTH_CONFIG" });
    if (res?.ok && res.config) {
      state.allowRegistration = Boolean(res.config.allow_registration);
      state.inviteRequired = Boolean(res.config.invite_required);
      el.authTabReg.classList.toggle("hidden", !state.allowRegistration);
      if (!state.allowRegistration && state.authMode === "register") {
        setAuthMode("login");
      } else {
        el.authInviteWrap.classList.toggle("hidden", !(state.authMode === "register" && state.inviteRequired));
      }
    }
  } catch {
    // Ignore probe errors while offline
  }
}

function switchToAuthScreen(bannerMessage = "", bannerType = "warning") {
  state.authenticated = false;
  state.user = null;
  state.profiles = [];
  el.acctPopover.classList.add("hidden");
  el.mainScreen.classList.add("hidden");
  el.authScreen.classList.remove("hidden");
  el.authServerUrl.value = state.serverBaseUrl || "";
  if (bannerMessage) {
    showAuthBanner(bannerType, bannerMessage);
  } else {
    showAuthBanner("", "");
  }
  probeAuthConfig();
}

function switchToMainScreen(data) {
  state.authenticated = true;
  state.user = data.user || { username: "user" };
  const uname = state.user.username || "user";
  el.userAvatar.textContent = uname.slice(0, 1).toUpperCase();
  el.userPillName.textContent = `@${uname}`;

  el.authScreen.classList.add("hidden");
  el.mainScreen.classList.remove("hidden");

  state.deviceName = data.deviceName || "未命名设备";
  el.deviceNameText.textContent = state.deviceName;
  el.statBookmarks.textContent = `${data.localCounts.bookmarkCount} 条`;
  el.statFolders.textContent = `${data.localCounts.folderCount} 个`;
  updateUploadTargetUI();
  renderDiagnostics(data.rootDiagnostics);

  state.profiles = data.profiles || [];
  state.lastUpload = data.lastUpload || null;
  state.lastDownload = data.lastDownload || null;
  renderProfileChips();
  renderDownloadList();
  renderFooter();
}

async function refreshProfiles() {
  const res = await chrome.runtime.sendMessage({ type: "REFRESH_PROFILES" });
  if (res?.ok) {
    state.profiles = res.profiles || [];
    renderProfileChips();
    renderDownloadList();
    return;
  }
  if (res?.authRequired) {
    switchToAuthScreen(res.error || "登录已过期，请重新登录");
  }
}

function openWebBookmarksPage() {
  try {
    const url = buildWebBookmarksUrl(state.serverBaseUrl);
    if (typeof chrome.tabs?.create === "function") {
      chrome.tabs.create({ url });
    } else {
      window.open(url, "_blank", "noopener");
    }
  } catch (err) {
    showMainBanner("error", err?.message || "无法打开在线书签页");
  }
}

async function saveServerFromInput() {
  const raw = el.authServerUrl.value.trim();
  if (!raw) {
    showAuthBanner("error", "请先输入同步服务器地址");
    return false;
  }
  const res = await chrome.runtime.sendMessage({ type: "SET_SERVER_URL", serverBaseUrl: raw });
  if (!res?.ok) {
    showAuthBanner("error", res?.error || "服务器地址无效");
    return false;
  }
  state.serverBaseUrl = res.serverBaseUrl;
  state.requiredOrigin = res.requiredOrigin;
  el.authServerUrl.value = res.serverBaseUrl;
  return true;
}

async function init() {
  el.browserBadge.textContent = browserName;
  await resolveBrowserName();

  const res = await chrome.runtime.sendMessage({ type: "GET_INITIAL_DATA" });
  if (!res?.ok) {
    switchToAuthScreen(res?.error || "初始化失败", "error");
    return;
  }

  state.serverBaseUrl = res.serverBaseUrl || "";
  state.requiredOrigin = res.requiredOrigin || null;
  updatePermissionHints(state.requiredOrigin);

  const hasPerm = state.requiredOrigin ? await hasHostPermission(state.requiredOrigin) : true;
  el.authPermBox.classList.toggle("hidden", !state.requiredOrigin || hasPerm);
  el.mainPermBox.classList.toggle("hidden", !state.requiredOrigin || hasPerm);

  if (!res.authenticated) {
    switchToAuthScreen(res.authExpired ? "登录已过期，请重新登录" : "");
    return;
  }

  switchToMainScreen(res);
  if (!hasPerm) {
    showMainBanner("warning", "请先点击下方按钮授予同步服务器访问权限");
  } else if (res.serverError) {
    showMainBanner("error", res.serverError);
  } else if (res.syncState?.status === "running") {
    applySyncState(res.syncState);
  } else {
    showMainBanner("", "");
  }
}

el.authTabLogin.addEventListener("click", () => setAuthMode("login"));
el.authTabReg.addEventListener("click", () => setAuthMode("register"));

el.btnTestServer.addEventListener("click", async () => {
  showAuthBanner("", "");
  const saved = await saveServerFromInput();
  if (!saved) return;

  const granted = await ensureHostPermission();
  if (!granted) {
    showAuthBanner("warning", "请授予服务器访问权限后再测试连接");
    return;
  }

  el.btnTestServer.disabled = true;
  try {
    const res = await chrome.runtime.sendMessage({ type: "TEST_SERVER" });
    if (!res?.ok) {
      showAuthBanner("error", res?.error || "连接服务器失败");
      return;
    }
    if (res.config) {
      state.allowRegistration = Boolean(res.config.allow_registration);
      state.inviteRequired = Boolean(res.config.invite_required);
      el.authTabReg.classList.toggle("hidden", !state.allowRegistration);
      el.authInviteWrap.classList.toggle("hidden", !(state.authMode === "register" && state.inviteRequired));
    }
    showAuthBanner("success", `已连接到 ${getDisplayHost(state.serverBaseUrl)}`);
  } finally {
    el.btnTestServer.disabled = false;
  }
});

el.btnAuthGrant.addEventListener("click", async () => {
  const saved = await saveServerFromInput();
  if (!saved) return;
  const granted = await ensureHostPermission();
  if (granted) {
    showAuthBanner("info", "已授权访问服务器");
    probeAuthConfig();
  } else {
    showAuthBanner("error", "未授予服务器访问权限，无法连接");
  }
});

el.authForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  showAuthBanner("", "");

  const saved = await saveServerFromInput();
  if (!saved) return;

  const username = el.authUsername.value.trim();
  const password = el.authPassword.value;
  if (!username || !password) {
    showAuthBanner("error", "请输入用户名和密码");
    return;
  }
  if (state.authMode === "register" && password !== el.authConfirm.value) {
    showAuthBanner("error", "两次输入的密码不一致");
    return;
  }

  const granted = await ensureHostPermission();
  if (!granted) {
    showAuthBanner("error", "未授予服务器访问权限，无法登录");
    return;
  }

  el.authSubmitBtn.disabled = true;
  try {
    const type = state.authMode === "login" ? "AUTH_LOGIN" : "AUTH_REGISTER";
    const res = await chrome.runtime.sendMessage({
      type,
      username,
      password,
      inviteCode: el.authInvite.value.trim(),
    });
    if (!res?.ok) {
      showAuthBanner("error", res?.error || "登录失败");
      return;
    }
    el.authPassword.value = "";
    el.authConfirm.value = "";
    await init();
  } finally {
    el.authSubmitBtn.disabled = false;
  }
});

el.userPillBtn.addEventListener("click", (e) => {
  e.stopPropagation();
  el.acctPopover.classList.toggle("hidden");
});

document.addEventListener("click", (e) => {
  if (!el.acctPopover.classList.contains("hidden") && !el.acctPopover.contains(e.target) && e.target !== el.userPillBtn) {
    el.acctPopover.classList.add("hidden");
  }
});

el.acctOpenWeb.addEventListener("click", () => {
  el.acctPopover.classList.add("hidden");
  openWebBookmarksPage();
});

el.btnOpenWeb.addEventListener("click", openWebBookmarksPage);

el.acctSwitchServer.addEventListener("click", async () => {
  el.acctPopover.classList.add("hidden");
  await chrome.runtime.sendMessage({ type: "AUTH_LOGOUT" });
  switchToAuthScreen("请输入新的同步服务器地址并登录", "info");
  el.authServerUrl.focus();
  el.authServerUrl.select();
});

el.acctLogout.addEventListener("click", async () => {
  el.acctPopover.classList.add("hidden");
  await chrome.runtime.sendMessage({ type: "AUTH_LOGOUT" });
  switchToAuthScreen("");
});

el.acctChangePwd.addEventListener("click", () => {
  el.acctPopover.classList.add("hidden");
  el.pwdBanner.className = "banner hidden";
  el.pwdCurrent.value = "";
  el.pwdNew.value = "";
  el.pwdConfirm.value = "";
  el.pwdModalOverlay.classList.remove("hidden");
});

el.pwdCancel.addEventListener("click", () => {
  el.pwdModalOverlay.classList.add("hidden");
});

el.pwdForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  el.pwdBanner.className = "banner hidden";
  if (el.pwdNew.value !== el.pwdConfirm.value) {
    el.pwdBanner.className = "banner error";
    el.pwdBanner.textContent = "两次输入的新密码不一致";
    return;
  }
  el.pwdConfirmBtn.disabled = true;
  try {
    const res = await chrome.runtime.sendMessage({
      type: "AUTH_CHANGE_PASSWORD",
      currentPassword: el.pwdCurrent.value,
      newPassword: el.pwdNew.value,
    });
    if (!res?.ok) {
      if (res?.authRequired) {
        el.pwdModalOverlay.classList.add("hidden");
        switchToAuthScreen(res.error);
        return;
      }
      el.pwdBanner.className = "banner error";
      el.pwdBanner.textContent = res?.error || "修改密码失败";
      return;
    }
    el.pwdModalOverlay.classList.add("hidden");
    switchToAuthScreen("密码已修改，所有旧会话已失效，请使用新密码重新登录", "success");
  } finally {
    el.pwdConfirmBtn.disabled = false;
  }
});

el.deviceNameBtn.addEventListener("click", () => {
  el.deviceNameInput.value = state.deviceName;
  el.deviceNameBtn.classList.add("hidden");
  el.deviceNameInput.classList.remove("hidden");
  el.deviceNameInput.focus();
  el.deviceNameInput.select();
});

async function commitDeviceName() {
  if (el.deviceNameInput.classList.contains("hidden")) return;
  const raw = el.deviceNameInput.value;
  el.deviceNameInput.classList.add("hidden");
  el.deviceNameBtn.classList.remove("hidden");
  const res = await chrome.runtime.sendMessage({ type: "SAVE_DEVICE_NAME", deviceName: raw });
  if (res?.ok) {
    state.deviceName = res.deviceName;
    el.deviceNameText.textContent = state.deviceName;
  }
}

el.deviceNameInput.addEventListener("blur", commitDeviceName);
el.deviceNameInput.addEventListener("keydown", (e) => {
  if (e.key === "Enter") {
    e.preventDefault();
    commitDeviceName();
  } else if (e.key === "Escape") {
    el.deviceNameInput.classList.add("hidden");
    el.deviceNameBtn.classList.remove("hidden");
  }
});

el.tabUpload.addEventListener("click", () => switchTab("upload"));
el.tabDownload.addEventListener("click", () => switchTab("download"));
el.profileInput.addEventListener("input", () => {
  renderProfileChips();
  updateUploadTargetUI();
});

el.diagToggle.addEventListener("click", () => {
  const hidden = el.diagPanel.classList.toggle("hidden");
  el.diagToggle.textContent = hidden ? "诊断 ▾" : "诊断 ▴";
});

el.btnGrantPerm.addEventListener("click", async () => {
  const granted = await ensureHostPermission();
  if (granted) {
    showMainBanner("info", "已授权，正在连接服务器...");
    await init();
  } else {
    showMainBanner("error", "未授予服务器访问权限，无法同步");
  }
});

el.btnUpload.addEventListener("click", async () => {
  if (state.isRunning) return;
  const granted = await ensureHostPermission();
  if (!granted) {
    showMainBanner("error", "未授予服务器访问权限，无法上传");
    return;
  }
  setRunning(true);
  showMainBanner("info", "正在与服务器比对书签...");

  const profileName = el.profileInput.value;
  const res = await chrome.runtime.sendMessage({
    type: "PREPARE_UPLOAD",
    profileName,
    browserName,
    deviceName: state.deviceName,
  });

  if (!res?.ok) {
    setRunning(false);
    if (res?.authRequired) {
      switchToAuthScreen(res.error || "登录已过期，请重新登录");
      return;
    }
    showMainBanner("error", res?.error || "上传失败");
    return;
  }

  if (res.needsConfirm) {
    setRunning(false);
    showMainBanner("", "");
    const { diff } = res;
    const container = document.createElement("div");

    const intro = document.createElement("div");
    intro.textContent = `档案「${res.profileName}」与服务器存在差异：`;

    const list = document.createElement("ul");
    list.className = "diff-list";

    const liAdd = document.createElement("li");
    const spanAdd = document.createElement("span");
    spanAdd.className = "diff-add";
    spanAdd.textContent = `+${diff.addedCount}`;
    liAdd.append("本机新增 ", spanAdd);

    const liDel = document.createElement("li");
    const spanDel = document.createElement("span");
    spanDel.className = "diff-del";
    spanDel.textContent = `−${diff.deletedCount}`;
    liDel.append("会被删 ", spanDel);
    if (diff.deletedFolderCount > 0) {
      liDel.append(`（另删 ${diff.deletedFolderCount} 个空文件夹）`);
    }

    const liMod = document.createElement("li");
    const spanMod = document.createElement("span");
    spanMod.className = "diff-mod";
    spanMod.textContent = String(diff.modifiedCount);
    liMod.append("标题或位置变了 ", spanMod);

    list.append(liAdd, liDel, liMod);
    container.append(intro, list);

    openModal({
      title: "确认覆盖服务器档案？",
      bodyNode: container,
      note: "覆盖前服务器会自动保留旧版本（最近 20 份）。",
      confirmText: "覆盖服务器",
      onConfirm: async () => {
        closeModal();
        setRunning(true);
        showMainBanner("info", `正在覆盖「${res.profileName}」...`);
        const confirmRes = await chrome.runtime.sendMessage({
          type: "CONFIRM_UPLOAD",
          profileName: res.profileName,
          baseVersion: res.baseVersion,
          browserName,
          deviceName: state.deviceName,
        });
        setRunning(false);
        if (confirmRes?.ok) {
          showMainBanner("success", `✓ ${confirmRes.message}`);
          await refreshProfiles();
        } else if (confirmRes?.authRequired) {
          switchToAuthScreen(confirmRes.error || "登录已过期，请重新登录");
        } else {
          showMainBanner("error", confirmRes?.error || "覆盖失败");
        }
      },
    });
    return;
  }

  setRunning(false);
  showMainBanner("success", `✓ ${res.message}`);
  await refreshProfiles();
});

el.btnDownload.addEventListener("click", async () => {
  const targetName = state.selectedDownloadProfile;
  if (!targetName || state.isRunning) return;
  const granted = await ensureHostPermission();
  if (!granted) {
    showMainBanner("error", "未授予服务器访问权限，无法拉取");
    return;
  }

  const container = document.createElement("div");
  container.textContent = `确定要用服务器档案「${targetName}」覆盖本机书签栏和其他书签吗？`;

  openModal({
    title: "确认覆盖本机书签？",
    bodyNode: container,
    note: "覆盖前会先把本机当前书签完整备份到扩展本地存储（保留最近 5 份）。",
    confirmText: "确认覆盖本机",
    onConfirm: async () => {
      closeModal();
      setRunning(true);
      showMainBanner("info", `正在拉取「${targetName}」...`);
      const res = await chrome.runtime.sendMessage({
        type: "START_DOWNLOAD",
        profileName: targetName,
      });
      if (!res?.ok) {
        setRunning(false);
        if (res?.authRequired) {
          switchToAuthScreen(res.error || "登录已过期，请重新登录");
          return;
        }
        showMainBanner("error", res?.error || "启动拉取失败");
      }
    },
  });
});

el.modalCancel.addEventListener("click", closeModal);
el.modalConfirm.addEventListener("click", async () => {
  if (typeof state.pendingModalConfirm === "function") {
    await state.pendingModalConfirm();
  }
});

chrome.storage.onChanged.addListener(async (changes, areaName) => {
  if (areaName !== "local" || !state.authenticated) return;
  if (changes.syncState?.newValue) {
    applySyncState(changes.syncState.newValue);
    if (changes.syncState.newValue.status === "done" || changes.syncState.newValue.status === "warning") {
      const initRes = await chrome.runtime.sendMessage({ type: "GET_INITIAL_DATA" });
      if (initRes?.ok && initRes.authenticated) {
        el.statBookmarks.textContent = `${initRes.localCounts.bookmarkCount} 条`;
        el.statFolders.textContent = `${initRes.localCounts.folderCount} 个`;
        renderDiagnostics(initRes.rootDiagnostics);
        state.profiles = initRes.profiles || [];
        renderProfileChips();
        renderDownloadList();
      }
    }
  }
  if (changes.lastUpload || changes.lastDownload) {
    const stored = await chrome.storage.local.get(["lastUpload", "lastDownload"]);
    state.lastUpload = stored.lastUpload || null;
    state.lastDownload = stored.lastDownload || null;
    renderFooter();
  }
});

init();
