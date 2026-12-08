(function () {
  "use strict";

  function detectBrowser() {
    var brands = (navigator.userAgentData && Array.isArray(navigator.userAgentData.brands))
      ? navigator.userAgentData.brands.map(function (b) { return String((b && b.brand) || ""); })
      : [];
    for (var i = 0; i < brands.length; i++) {
      if (/thorium/i.test(brands[i])) return { key: "chromium", label: "Thorium" };
    }
    for (var j = 0; j < brands.length; j++) {
      if (/edge/i.test(brands[j])) return { key: "edge", label: "Edge" };
    }
    for (var k = 0; k < brands.length; k++) {
      if (/google chrome/i.test(brands[k])) return { key: "chromium", label: "Chrome" };
    }
    for (var m = 0; m < brands.length; m++) {
      if (/chromium/i.test(brands[m])) return { key: "chromium", label: "Chromium" };
    }
    var ua = String(navigator.userAgent || "");
    if (/\bfirefox\//i.test(ua)) return { key: "firefox", label: "Firefox" };
    if (/thorium/i.test(ua)) return { key: "chromium", label: "Thorium" };
    if (/\bedg\//i.test(ua)) return { key: "edge", label: "Edge" };
    if (/\bchrome\//i.test(ua)) return { key: "chromium", label: "Chrome" };
    return { key: null, label: "未识别（已展示全部入口）" };
  }

  function isSafeHttpUrl(url) {
    if (typeof url !== "string") return false;
    try {
      var parsed = new URL(url.trim());
      return parsed.protocol === "http:" || parsed.protocol === "https:";
    } catch (e) {
      return false;
    }
  }

  function copyText(text, onDone) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(function () {
        onDone(true);
      }).catch(function () {
        fallbackCopy(text, onDone);
      });
    } else {
      fallbackCopy(text, onDone);
    }
  }

  function fallbackCopy(text, onDone) {
    try {
      var ta = document.createElement("textarea");
      ta.value = text;
      ta.setAttribute("readonly", "");
      ta.className = "hidden";
      document.body.appendChild(ta);
      ta.select();
      var ok = document.execCommand("copy");
      document.body.removeChild(ta);
      onDone(ok);
    } catch (err) {
      onDone(false);
    }
  }

  function showToast(toastEl, message) {
    if (!toastEl) return;
    toastEl.textContent = message;
    toastEl.classList.remove("hidden");
    clearTimeout(toastEl._timer);
    toastEl._timer = setTimeout(function () {
      toastEl.classList.add("hidden");
    }, 4000);
  }

  var serverOrigin = window.location.origin;
  var originCode = document.getElementById("server-origin-code");
  var firefoxOriginHint = document.getElementById("firefox-origin-hint");
  if (originCode) originCode.textContent = serverOrigin;
  if (firefoxOriginHint) firefoxOriginHint.textContent = serverOrigin;

  var copyOriginBtn = document.getElementById("copy-origin-btn");
  var originToast = document.getElementById("origin-copy-toast");
  if (copyOriginBtn) {
    copyOriginBtn.addEventListener("click", function () {
      copyText(serverOrigin, function (ok) {
        showToast(originToast, ok ? "已复制服务器地址" : "请手动复制上方地址");
      });
    });
  }

  var detected = detectBrowser();
  var pill = document.getElementById("detect-pill");
  if (pill) {
    pill.textContent = "当前浏览器：" + detected.label;
  }

  var cardsList = document.getElementById("cards-list");
  if (cardsList && detected.key) {
    var target = cardsList.querySelector('.browser-card[data-browser="' + detected.key + '"]');
    if (target) {
      target.classList.add("is-current");
      cardsList.insertBefore(target, cardsList.firstChild);
    }
  }

  document.querySelectorAll(".copy-btn[data-copy]").forEach(function (btn) {
    btn.addEventListener("click", function () {
      var text = btn.getAttribute("data-copy") || "";
      var bar = btn.closest(".ext-url-bar");
      var toast = bar ? bar.querySelector(".copy-toast") : null;
      copyText(text, function (ok) {
        showToast(toast, ok ? "已复制，粘贴到地址栏回车" : "请手动复制上方地址");
      });
    });
  });

  document.querySelectorAll(".ext-link").forEach(function (link) {
    link.addEventListener("click", function (e) {
      e.preventDefault();
      var url = link.getAttribute("data-ext-url") || link.getAttribute("href") || "";
      var bar = link.closest(".ext-url-bar");
      var toast = bar ? bar.querySelector(".copy-toast") : null;
      copyText(url, function (ok) {
        showToast(toast, ok ? "浏览器禁止网页直接跳转内部页；已复制，粘贴到地址栏回车" : "浏览器禁止直接跳转，请手动复制");
      });
    });
  });

  async function loadReleaseConfig() {
    var desc = document.getElementById("release-desc");
    var actions = document.getElementById("release-actions");
    var tip = document.getElementById("local-build-tip");
    var btnChromium = document.getElementById("btn-dl-chromium");
    var btnFirefox = document.getElementById("btn-dl-firefox");
    var btnOpenReleases = document.getElementById("btn-open-releases");

    try {
      var resp = await fetch("/api/public-config", { cache: "no-store" });
      if (!resp.ok) throw new Error("HTTP " + resp.status);
      var cfg = await resp.json();
      var releaseUrl = String((cfg && cfg.release_url) || "").trim();

      if (releaseUrl && isSafeHttpUrl(releaseUrl)) {
        var base = releaseUrl.replace(/\/+$/, "");
        if (desc) {
          desc.textContent = "点击下方按钮从配置的 Release 地址获取通用无密钥扩展包，安装后填入上方服务器地址即可。";
        }
        if (/\/releases$/i.test(base)) {
          btnChromium.href = base + "/latest/download/favrelay-chromium.zip";
          btnFirefox.href = base + "/latest/download/favrelay-firefox.xpi";
          btnOpenReleases.href = base;
        } else {
          btnChromium.href = base;
          btnFirefox.href = base;
          btnOpenReleases.href = base;
        }
        actions.classList.remove("hidden");
        return;
      }
    } catch (e) {
      // fall through to local build guidance
    }

    if (desc) {
      desc.textContent = "扩展安装包为通用无密钥构建，不会绑定任何默认服务器。";
    }
    if (tip) {
      tip.classList.remove("hidden");
    }
  }

  loadReleaseConfig();
})();
