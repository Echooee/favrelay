(function () {
  "use strict";

  var ROOT_DEFS = [
    { key: "bar", label: "书签栏" },
    { key: "other", label: "其他" },
    { key: "mobile", label: "移动" },
    { key: "menu", label: "书签菜单" }
  ];

  var state = {
    authMode: "login",
    allowRegistration: true,
    inviteRequired: false,
    user: null,
    profiles: [],
    currentProfileName: null,
    currentProfile: null,
    activeRoot: "bar",
    searchQuery: "",
    expandedFolders: new Set()
  };

  var el = {
    authView: document.getElementById("auth-view"),
    appView: document.getElementById("app-view"),
    authTabLogin: document.getElementById("auth-tab-login"),
    authTabReg: document.getElementById("auth-tab-reg"),
    authErr: document.getElementById("auth-err"),
    authOk: document.getElementById("auth-ok"),
    authForm: document.getElementById("auth-form"),
    authUsername: document.getElementById("auth-username"),
    authPassword: document.getElementById("auth-password"),
    authConfirmWrap: document.getElementById("auth-confirm-wrap"),
    authConfirm: document.getElementById("auth-confirm"),
    authInviteWrap: document.getElementById("auth-invite-wrap"),
    authInvite: document.getElementById("auth-invite"),
    authSubmit: document.getElementById("auth-submit"),
    authExtLink: document.getElementById("auth-ext-link"),
    profileSelect: document.getElementById("profile-select"),
    avatarBtn: document.getElementById("avatar-btn"),
    userMenu: document.getElementById("user-menu"),
    userMenuName: document.getElementById("user-menu-name"),
    menuChangePwd: document.getElementById("menu-change-pwd"),
    menuExtLink: document.getElementById("menu-ext-link"),
    menuLogout: document.getElementById("menu-logout"),
    searchInput: document.getElementById("search-input"),
    searchClear: document.getElementById("search-clear"),
    rootTabs: document.getElementById("root-tabs"),
    metaStrip: document.getElementById("meta-strip"),
    bookmarksBody: document.getElementById("bookmarks-body"),
    pwdModal: document.getElementById("pwd-modal"),
    pwdErr: document.getElementById("pwd-err"),
    pwdForm: document.getElementById("pwd-form"),
    pwdCurrent: document.getElementById("pwd-current"),
    pwdNew: document.getElementById("pwd-new"),
    pwdConfirm: document.getElementById("pwd-confirm"),
    pwdCancel: document.getElementById("pwd-cancel")
  };

  async function apiFetch(path, options) {
    var opts = Object.assign({ credentials: "same-origin", cache: "no-store" }, options || {});
    if (opts.body !== undefined) {
      opts.headers = Object.assign({ "Content-Type": "application/json" }, opts.headers || {});
      opts.body = JSON.stringify(opts.body);
    }
    var resp = await fetch("/" + path.replace(/^\/+/, ""), opts);
    var text = await resp.text();
    var data = null;
    if (text) {
      try {
        data = JSON.parse(text);
      } catch (e) {
        data = null;
      }
    }
    if (!resp.ok) {
      var err = new Error((data && data.detail) || ("请求失败 (HTTP " + resp.status + ")"));
      err.status = resp.status;
      throw err;
    }
    return data;
  }

  function showAuthError(msg) {
    if (!msg) {
      el.authErr.classList.add("hidden");
      el.authErr.textContent = "";
    } else {
      el.authOk.classList.add("hidden");
      el.authOk.textContent = "";
      el.authErr.classList.remove("hidden");
      el.authErr.textContent = msg;
    }
  }

  function showAuthOk(msg) {
    if (!msg) {
      el.authOk.classList.add("hidden");
      el.authOk.textContent = "";
    } else {
      el.authErr.classList.add("hidden");
      el.authErr.textContent = "";
      el.authOk.classList.remove("hidden");
      el.authOk.textContent = msg;
    }
  }

  function setAuthMode(mode) {
    state.authMode = mode;
    el.authTabLogin.classList.toggle("on", mode === "login");
    el.authTabReg.classList.toggle("on", mode === "register");
    el.authConfirmWrap.classList.toggle("hidden", mode !== "register");
    el.authInviteWrap.classList.toggle("hidden", !(mode === "register" && state.inviteRequired));
    el.authPassword.setAttribute("autocomplete", mode === "login" ? "current-password" : "new-password");
    el.authSubmit.textContent = mode === "login" ? "登录" : "注册并登录";
    showAuthError("");
    showAuthOk("");
  }

  function showAuthScreen(okMessage) {
    state.user = null;
    state.profiles = [];
    state.currentProfile = null;
    el.appView.classList.add("hidden");
    el.authView.classList.remove("hidden");
    if (okMessage) {
      showAuthOk(okMessage);
    }
  }

  function showAppScreen(user) {
    state.user = user;
    var initial = (user.username || "U").slice(0, 1).toUpperCase();
    el.avatarBtn.textContent = initial;
    el.userMenuName.textContent = "@" + user.username;
    el.authView.classList.add("hidden");
    el.appView.classList.remove("hidden");
  }

  function countNodes(nodes) {
    var total = 0;
    if (!Array.isArray(nodes)) return 0;
    for (var i = 0; i < nodes.length; i++) {
      var n = nodes[i];
      if (!n || n.type === "separator") continue;
      if (n.type === "bookmark") total += 1;
      else if (n.type === "folder") total += countNodes(n.children);
    }
    return total;
  }

  function hasAnyContent(nodes) {
    if (!Array.isArray(nodes)) return false;
    for (var i = 0; i < nodes.length; i++) {
      var n = nodes[i];
      if (n && n.type !== "separator") return true;
    }
    return false;
  }

  function formatTime(iso) {
    var d = new Date(iso);
    if (isNaN(d.getTime())) return iso || "";
    var mm = String(d.getMonth() + 1).padStart(2, "0");
    var dd = String(d.getDate()).padStart(2, "0");
    var hh = String(d.getHours()).padStart(2, "0");
    var mi = String(d.getMinutes()).padStart(2, "0");
    return mm + "-" + dd + " " + hh + ":" + mi;
  }

  function isSafeHttpUrl(url) {
    if (typeof url !== "string") return false;
    var trimmed = url.trim();
    if (!trimmed) return false;
    try {
      var parsed = new URL(trimmed);
      return parsed.protocol === "http:" || parsed.protocol === "https:";
    } catch (e) {
      return false;
    }
  }

  function extractDomainAndBadge(url) {
    var raw = String(url || "").trim();
    var host = raw;
    var safe = isSafeHttpUrl(raw);
    if (safe) {
      try {
        host = new URL(raw).hostname.replace(/^www\./i, "") || raw;
      } catch (e) {
        host = raw;
      }
    }
    var ch = (host.replace(/[^A-Za-z0-9\u4e00-\u9fa5]/g, "").slice(0, 1) || "★").toUpperCase();
    var code = ch.charCodeAt(0) || 0;
    return { host: host, badge: ch, paletteIdx: code % 6, safe: safe };
  }

  function createFolderSvgIcon() {
    var svgNs = "http://www.w3.org/2000/svg";
    var svg = document.createElementNS(svgNs, "svg");
    svg.setAttribute("width", "16");
    svg.setAttribute("height", "16");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("fill", "currentColor");
    svg.setAttribute("stroke", "#ca8a04");
    svg.setAttribute("stroke-width", "1.5");
    var path = document.createElementNS(svgNs, "path");
    path.setAttribute("d", "M3 6a2 2 0 0 1 2-2h4.5l2 2H19a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6z");
    svg.appendChild(path);
    return svg;
  }

  function filterTree(nodes, queryLower) {
    if (!Array.isArray(nodes)) return [];
    var out = [];
    for (var i = 0; i < nodes.length; i++) {
      var n = nodes[i];
      if (!n || n.type === "separator") continue;
      if (n.type === "bookmark") {
        var titleMatch = String(n.title || "").toLowerCase().indexOf(queryLower) !== -1;
        var urlMatch = String(n.url || "").toLowerCase().indexOf(queryLower) !== -1;
        if (titleMatch || urlMatch) out.push(n);
      } else if (n.type === "folder") {
        var matchedChildren = filterTree(n.children, queryLower);
        var folderTitleMatch = String(n.title || "").toLowerCase().indexOf(queryLower) !== -1;
        if (matchedChildren.length > 0) {
          out.push({ type: "folder", title: n.title, children: matchedChildren });
        } else if (folderTitleMatch && countNodes(n.children) > 0) {
          out.push(n);
        }
      }
    }
    return out;
  }

  function createBookmarkRow(node) {
    var info = extractDomainAndBadge(node.url);
    var httpOk = info.safe;
    var row = document.createElement(httpOk ? "a" : "div");
    row.className = "bm" + (httpOk ? "" : " bm-disabled");
    if (httpOk) {
      row.href = String(node.url).trim();
      row.target = "_blank";
      row.rel = "noopener noreferrer";
    }

    var fav = document.createElement("div");
    fav.className = "fav fav-p" + info.paletteIdx;
    fav.textContent = info.badge;

    var textWrap = document.createElement("div");
    textWrap.className = "bm-t";
    var b = document.createElement("b");
    b.textContent = node.title || info.host || "(无标题)";
    var sub = document.createElement("span");
    sub.textContent = httpOk ? info.host : (node.url ? "[不可点击协议] " + node.url : "非网页链接");
    textWrap.append(b, sub);

    var arr = document.createElement("span");
    arr.className = "ext-arr";
    arr.textContent = httpOk ? "↗" : "·";

    row.append(fav, textWrap, arr);
    return row;
  }

  function renderNodesList(nodes, pathPrefix, isSubfolder, forceExpand) {
    var frag = document.createDocumentFragment();
    var looseBookmarks = [];

    function flushLoose() {
      if (!looseBookmarks.length) return;
      var card = document.createElement("div");
      card.className = isSubfolder ? "" : "folder";
      for (var j = 0; j < looseBookmarks.length; j++) {
        card.appendChild(createBookmarkRow(looseBookmarks[j]));
      }
      frag.appendChild(card);
      looseBookmarks = [];
    }

    for (var i = 0; i < nodes.length; i++) {
      var node = nodes[i];
      if (!node || node.type === "separator") continue;
      if (node.type === "bookmark") {
        looseBookmarks.push(node);
      } else if (node.type === "folder") {
        flushLoose();
        var folderKey = pathPrefix + "/" + i + ":" + (node.title || "");
        var expanded = forceExpand || state.expandedFolders.has(folderKey);
        var cnt = countNodes(node.children);

        var box = document.createElement("div");
        box.className = isSubfolder ? "subfolder" : "folder";

        var hd = document.createElement("button");
        hd.type = "button";
        hd.className = "f-hd";
        hd.setAttribute("aria-expanded", expanded ? "true" : "false");

        var titleWrap = document.createElement("span");
        titleWrap.className = "f-hd-title";
        var icon = document.createElement("span");
        icon.setAttribute("aria-hidden", "true");
        icon.className = "f-icon";
        icon.appendChild(createFolderSvgIcon());

        var nameEl = document.createElement("span");
        nameEl.className = "f-hd-name";
        nameEl.textContent = node.title || "未命名文件夹";
        var cntEl = document.createElement("small");
        cntEl.textContent = String(cnt);
        titleWrap.append(icon, nameEl, cntEl);

        var arr = document.createElement("span");
        arr.className = "f-arr";
        arr.textContent = expanded ? "▾" : "▸";

        hd.append(titleWrap, arr);

        var list = document.createElement("div");
        list.className = "f-list" + (expanded ? "" : " hide");

        if (Array.isArray(node.children) && node.children.length > 0) {
          list.appendChild(renderNodesList(node.children, folderKey, true, forceExpand));
        } else {
          var emptyRow = document.createElement("div");
          emptyRow.className = "bm bm-disabled bm-empty-folder";
          emptyRow.textContent = "（空文件夹）";
          list.appendChild(emptyRow);
        }

        (function (key, listEl, arrEl, btnEl) {
          btnEl.addEventListener("click", function () {
            if (state.searchQuery.trim()) {
              var hiddenNow = listEl.classList.toggle("hide");
              arrEl.textContent = hiddenNow ? "▸" : "▾";
              btnEl.setAttribute("aria-expanded", hiddenNow ? "false" : "true");
              return;
            }
            if (state.expandedFolders.has(key)) {
              state.expandedFolders.delete(key);
              listEl.classList.add("hide");
              arrEl.textContent = "▸";
              btnEl.setAttribute("aria-expanded", "false");
            } else {
              state.expandedFolders.add(key);
              listEl.classList.remove("hide");
              arrEl.textContent = "▾";
              btnEl.setAttribute("aria-expanded", "true");
            }
          });
        })(folderKey, list, arr, hd);

        box.append(hd, list);
        frag.appendChild(box);
      }
    }
    flushLoose();
    return frag;
  }

  function renderBookmarks() {
    var profile = state.currentProfile;
    el.rootTabs.replaceChildren();
    el.metaStrip.replaceChildren();
    el.bookmarksBody.replaceChildren();

    if (!profile) {
      el.searchInput.placeholder = "暂无书签档案";
      var emptyDiv = document.createElement("div");
      emptyDiv.className = "empty-state";
      emptyDiv.textContent = state.profiles.length === 0
        ? "当前账号还没有上传任何书签档案，请在桌面浏览器扩展中上传后刷新。"
        : "正在加载书签...";
      el.bookmarksBody.appendChild(emptyDiv);
      return;
    }

    el.searchInput.placeholder = "搜索 " + profile.bookmark_count + " 条书签标题或网址…";

    var metaLeft = document.createElement("span");
    metaLeft.textContent = "只读同步 · 来源 " + profile.source_browser + " (" + profile.source_device + ")";
    var metaRight = document.createElement("span");
    metaRight.textContent = "v" + profile.version + " · 更新于 " + formatTime(profile.updated_at);
    el.metaStrip.append(metaLeft, metaRight);

    var roots = (profile.snapshot && profile.snapshot.roots) || {};
    var availableRoots = [];
    for (var i = 0; i < ROOT_DEFS.length; i++) {
      var rd = ROOT_DEFS[i];
      var nodes = roots[rd.key];
      if (hasAnyContent(nodes)) {
        availableRoots.push({
          key: rd.key,
          label: rd.label,
          nodes: nodes,
          count: countNodes(nodes)
        });
      }
    }

    if (!availableRoots.length) {
      var noBm = document.createElement("div");
      noBm.className = "empty-state";
      noBm.textContent = "档案「" + profile.name + "」中暂无书签内容。";
      el.bookmarksBody.appendChild(noBm);
      return;
    }

    var activeValid = availableRoots.some(function (r) { return r.key === state.activeRoot; });
    if (!activeValid) {
      state.activeRoot = availableRoots[0].key;
    }

    for (var rIdx = 0; rIdx < availableRoots.length; rIdx++) {
      (function (rt) {
        var btn = document.createElement("button");
        btn.type = "button";
        btn.className = "ph-tab" + (rt.key === state.activeRoot ? " on" : "");
        btn.textContent = rt.label + " (" + rt.count + ")";
        btn.addEventListener("click", function () {
          state.activeRoot = rt.key;
          renderBookmarks();
        });
        el.rootTabs.appendChild(btn);
      })(availableRoots[rIdx]);
    }

    var query = state.searchQuery.trim().toLowerCase();
    if (query) {
      var totalMatches = 0;
      for (var sIdx = 0; sIdx < availableRoots.length; sIdx++) {
        var rtSearch = availableRoots[sIdx];
        var matched = filterTree(rtSearch.nodes, query);
        var cnt = countNodes(matched);
        if (matched.length > 0) {
          totalMatches += cnt;
          var secHd = document.createElement("div");
          secHd.className = "root-section-hd";
          secHd.textContent = rtSearch.label + " · 匹配 " + cnt + " 条";
          el.bookmarksBody.appendChild(secHd);
          el.bookmarksBody.appendChild(renderNodesList(matched, rtSearch.key, false, true));
        }
      }
      if (totalMatches === 0 && el.bookmarksBody.children.length === 0) {
        var none = document.createElement("div");
        none.className = "empty-state";
        none.textContent = "未找到包含「" + state.searchQuery.trim() + "」的书签";
        el.bookmarksBody.appendChild(none);
      }
      return;
    }

    var activeObj = availableRoots.find(function (r) { return r.key === state.activeRoot; }) || availableRoots[0];
    el.bookmarksBody.appendChild(renderNodesList(activeObj.nodes, activeObj.key, false, false));
  }

  function seedDefaultExpanded(profile) {
    state.expandedFolders.clear();
    var roots = (profile && profile.snapshot && profile.snapshot.roots) || {};
    for (var i = 0; i < ROOT_DEFS.length; i++) {
      var key = ROOT_DEFS[i].key;
      var nodes = roots[key];
      if (!Array.isArray(nodes)) continue;
      for (var j = 0; j < nodes.length; j++) {
        if (nodes[j] && nodes[j].type === "folder") {
          state.expandedFolders.add(key + "/" + j + ":" + (nodes[j].title || ""));
          break;
        }
      }
    }
  }

  async function loadProfileDetail(name) {
    state.currentProfileName = name;
    var detail = await apiFetch("/api/profiles/" + encodeURIComponent(name));
    state.currentProfile = detail;
    seedDefaultExpanded(detail);
    renderBookmarks();
  }

  function renderProfileSelect() {
    el.profileSelect.replaceChildren();
    if (!state.profiles.length) {
      var opt = document.createElement("option");
      opt.value = "";
      opt.textContent = "档案：暂无";
      el.profileSelect.appendChild(opt);
      el.profileSelect.disabled = true;
      return;
    }
    el.profileSelect.disabled = false;
    for (var i = 0; i < state.profiles.length; i++) {
      var p = state.profiles[i];
      var optItem = document.createElement("option");
      optItem.value = p.name;
      optItem.textContent = "档案：" + p.name + " (" + p.bookmark_count + ")";
      if (p.name === state.currentProfileName) optItem.selected = true;
      el.profileSelect.appendChild(optItem);
    }
  }

  async function loadWorkspace() {
    var profiles = await apiFetch("/api/profiles");
    state.profiles = profiles || [];
    if (state.profiles.length > 0) {
      var defaultProfile = state.profiles.find(function (p) { return p.name === "默认"; }) || state.profiles[0];
      state.currentProfileName = defaultProfile.name;
      renderProfileSelect();
      await loadProfileDetail(defaultProfile.name);
    } else {
      state.currentProfileName = null;
      state.currentProfile = null;
      renderProfileSelect();
      renderBookmarks();
    }
  }

  function applyExtensionReleaseLinks(rawUrl) {
    var safeUrl = isSafeHttpUrl(rawUrl) ? String(rawUrl).trim() : "";
    [el.authExtLink, el.menuExtLink].forEach(function (linkEl) {
      if (!linkEl) return;
      if (safeUrl) {
        linkEl.href = safeUrl;
        linkEl.classList.remove("hidden");
      } else {
        linkEl.href = "#";
        linkEl.classList.add("hidden");
      }
    });
  }

  async function bootstrap() {
    try {
      var cfg = await apiFetch("/api/public-config");
      state.allowRegistration = Boolean(cfg.allow_registration);
      state.inviteRequired = Boolean(cfg.invite_required);
      el.authTabReg.classList.toggle("hidden", !state.allowRegistration);
      applyExtensionReleaseLinks(cfg.extension_releases_url);
    } catch (e) {
      applyExtensionReleaseLinks("");
    }

    try {
      var me = await apiFetch("/api/auth/me");
      showAppScreen(me);
      await loadWorkspace();
    } catch (err) {
      showAuthScreen();
    }
  }

  el.authTabLogin.addEventListener("click", function () { setAuthMode("login"); });
  el.authTabReg.addEventListener("click", function () { setAuthMode("register"); });

  el.authForm.addEventListener("submit", async function (e) {
    e.preventDefault();
    showAuthError("");
    showAuthOk("");
    var username = el.authUsername.value.trim();
    var password = el.authPassword.value;
    if (!username || !password) {
      showAuthError("请输入用户名和密码");
      return;
    }
    if (state.authMode === "register" && password !== el.authConfirm.value) {
      showAuthError("两次输入的密码不一致");
      return;
    }

    el.authSubmit.disabled = true;
    try {
      var endpoint = state.authMode === "login" ? "/api/auth/login" : "/api/auth/register";
      var body = state.authMode === "login"
        ? { username: username, password: password }
        : { username: username, password: password, invite_code: el.authInvite.value.trim() };
      var res = await apiFetch(endpoint, { method: "POST", body: body });
      el.authPassword.value = "";
      el.authConfirm.value = "";
      showAppScreen(res.user);
      await loadWorkspace();
    } catch (err) {
      showAuthError(err.message || "操作失败");
    } finally {
      el.authSubmit.disabled = false;
    }
  });

  el.profileSelect.addEventListener("change", async function () {
    var name = el.profileSelect.value;
    if (!name) return;
    try {
      await loadProfileDetail(name);
    } catch (err) {
      if (err.status === 401) showAuthScreen();
    }
  });

  el.searchInput.addEventListener("input", function () {
    state.searchQuery = el.searchInput.value || "";
    el.searchClear.classList.toggle("hidden", state.searchQuery.length === 0);
    renderBookmarks();
  });

  el.searchClear.addEventListener("click", function () {
    el.searchInput.value = "";
    state.searchQuery = "";
    el.searchClear.classList.add("hidden");
    renderBookmarks();
    el.searchInput.focus();
  });

  el.avatarBtn.addEventListener("click", function (e) {
    e.stopPropagation();
    el.userMenu.classList.toggle("hidden");
  });

  document.addEventListener("click", function (e) {
    if (!el.userMenu.classList.contains("hidden") && !el.userMenu.contains(e.target) && e.target !== el.avatarBtn) {
      el.userMenu.classList.add("hidden");
    }
  });

  el.menuLogout.addEventListener("click", async function () {
    el.userMenu.classList.add("hidden");
    try {
      await apiFetch("/api/auth/logout", { method: "POST" });
    } catch (e) {
      // ignore
    }
    el.searchInput.value = "";
    state.searchQuery = "";
    showAuthScreen();
  });

  el.menuChangePwd.addEventListener("click", function () {
    el.userMenu.classList.add("hidden");
    el.pwdErr.classList.add("hidden");
    el.pwdCurrent.value = "";
    el.pwdNew.value = "";
    el.pwdConfirm.value = "";
    el.pwdModal.classList.remove("hidden");
  });

  el.pwdCancel.addEventListener("click", function () {
    el.pwdModal.classList.add("hidden");
  });

  el.pwdForm.addEventListener("submit", async function (e) {
    e.preventDefault();
    el.pwdErr.classList.add("hidden");
    if (el.pwdNew.value !== el.pwdConfirm.value) {
      el.pwdErr.textContent = "两次输入的新密码不一致";
      el.pwdErr.classList.remove("hidden");
      return;
    }
    try {
      await apiFetch("/api/auth/change-password", {
        method: "POST",
        body: {
          current_password: el.pwdCurrent.value,
          new_password: el.pwdNew.value
        }
      });
      el.pwdModal.classList.add("hidden");
      showAuthScreen("密码已修改，所有旧会话已吊销，请使用新密码重新登录。");
    } catch (err) {
      el.pwdErr.textContent = err.message || "修改密码失败";
      el.pwdErr.classList.remove("hidden");
    }
  });

  bootstrap();
})();
