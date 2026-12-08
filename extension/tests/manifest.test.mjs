import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { CONFIG } from "../src/config.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SRC_DIR = path.resolve(__dirname, "../src");

test("extension source has blank serverBaseUrl and dynamic optional_host_permissions only", () => {
  assert.equal(CONFIG.serverBaseUrl, "");

  const manifest = JSON.parse(fs.readFileSync(path.join(SRC_DIR, "manifest.template.json"), "utf8"));
  assert.equal(manifest.manifest_version, 3);
  assert.equal(manifest.host_permissions, undefined);
  assert.deepEqual(manifest.optional_host_permissions, ["https://*/*", "http://*/*"]);
  assert.deepEqual(manifest.permissions, ["bookmarks", "storage"]);
});

test("extension popup UI avoids innerHTML, inline styles, and javascript: links", () => {
  const popupHtml = fs.readFileSync(path.join(SRC_DIR, "popup.html"), "utf8");
  const popupJs = fs.readFileSync(path.join(SRC_DIR, "popup.js"), "utf8");
  const bgJs = fs.readFileSync(path.join(SRC_DIR, "background.js"), "utf8");

  assert.equal(/\binnerHTML\b/.test(popupJs), false);
  assert.equal(/\binnerHTML\b/.test(bgJs), false);
  assert.equal(/\bjavascript:/i.test(popupHtml), false);
  assert.equal(/\bstyle="/i.test(popupHtml), false);
  assert.equal(popupHtml.includes("/download/"), false);
  assert.equal(popupJs.includes("/download/"), false);
  assert.equal(bgJs.includes("/download/"), false);
  assert.ok(popupHtml.includes('id="auth-server-url"'));
});
