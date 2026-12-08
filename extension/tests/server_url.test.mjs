import test from "node:test";
import assert from "node:assert/strict";
import {
  buildWebBookmarksUrl,
  getDisplayHost,
  getOriginPatternFromUrl,
  normalizeServerBaseUrl,
} from "../src/server_url.js";

test("normalizeServerBaseUrl validates scheme and strips trailing slashes", () => {
  assert.equal(
    normalizeServerBaseUrl("https://sync.example.com/favrelay///"),
    "https://sync.example.com/favrelay"
  );
  assert.equal(
    normalizeServerBaseUrl("", "https://favrelay.example.com/"),
    "https://favrelay.example.com"
  );
  assert.throws(() => normalizeServerBaseUrl(""));
  assert.throws(() => normalizeServerBaseUrl("ftp://example.com"));
  assert.throws(() => normalizeServerBaseUrl("javascript:alert(1)"));
  assert.throws(() => normalizeServerBaseUrl("not-a-url"));
});

test("origin pattern, host display, and web url helpers work cleanly", () => {
  assert.equal(
    getOriginPatternFromUrl("https://sync.example.com/subpath"),
    "https://sync.example.com/*"
  );
  assert.equal(getOriginPatternFromUrl(""), null);
  assert.equal(
    getDisplayHost("https://sync.example.com:8443/subpath"),
    "sync.example.com:8443"
  );
  assert.equal(getDisplayHost(""), "未配置");
  assert.equal(
    buildWebBookmarksUrl("https://sync.example.com/"),
    "https://sync.example.com/web/"
  );
});
