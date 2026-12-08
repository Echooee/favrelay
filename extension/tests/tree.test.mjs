import test from "node:test";
import assert from "node:assert/strict";
import {
  buildRestoreTargets,
  chromeTreeToSnapshot,
  countSnapshot,
  createBookmarkWithFallback,
  getAlternateInternalUrl,
  resolveBookmarkRoots,
} from "../src/tree.js";
import { detectBrowserName } from "../src/browser_detect.js";

test("positional fallback handles non-1/2/3 root IDs when folderType is absent", () => {
  const fakeEdgeTree = [
    {
      id: "0",
      title: "",
      children: [
        {
          id: "1",
          title: "收藏夹栏",
          children: [{ id: "10", title: "Example", url: "https://example.com" }],
        },
        {
          id: "7",
          title: "其他收藏夹",
          children: [
            {
              id: "20",
              title: "Tech",
              children: [{ id: "21", title: "MDN", url: "https://developer.mozilla.org" }],
            },
          ],
        },
        {
          id: "9",
          title: "移动设备收藏夹",
          children: [{ id: "90", title: "Mobile", url: "https://m.example.com" }],
        },
        {
          id: "12",
          title: "Edge Extra Root",
          children: [{ id: "40", title: "Ignored", url: "https://ignored.example.com" }],
        },
      ],
    },
  ];

  const resolved = resolveBookmarkRoots(fakeEdgeTree);
  assert.equal(resolved.bar.id, "1");
  assert.equal(resolved.other.id, "7");
  assert.equal(resolved.mobile.id, "9");

  const snapshot = chromeTreeToSnapshot(fakeEdgeTree);
  assert.deepEqual(snapshot, {
    version: 1,
    roots: {
      bar: [{ type: "bookmark", title: "Example", url: "https://example.com" }],
      other: [
        {
          type: "folder",
          title: "Tech",
          children: [{ type: "bookmark", title: "MDN", url: "https://developer.mozilla.org" }],
        },
      ],
      mobile: [{ type: "bookmark", title: "Mobile", url: "https://m.example.com" }],
    },
  });
  assert.deepEqual(countSnapshot(snapshot), { bookmarkCount: 3, folderCount: 1 });
});

test("folderType mapping overrides ID/order and ignores managed & unmodifiable roots", () => {
  const tree = [
    {
      id: "0",
      children: [
        {
          id: "managed-1",
          title: "Managed bookmarks",
          folderType: "managed",
          unmodifiable: "managed",
          children: [{ id: "m1", title: "Corp", url: "https://corp.example.com" }],
        },
        {
          id: "55",
          title: "Other Favorites",
          folderType: "other",
          children: [{ id: "o1", title: "Docs", url: "https://docs.example.com" }],
        },
        {
          id: "44",
          title: "Favorites Bar",
          folderType: "bookmarks-bar",
          children: [{ id: "b1", title: "Bar", url: "https://bar.example.com" }],
        },
      ],
    },
  ];

  const resolved = resolveBookmarkRoots(tree);
  assert.equal(resolved.bar.id, "44");
  assert.equal(resolved.other.id, "55");
  assert.equal(resolved.mobile, null);

  const snapshot = chromeTreeToSnapshot(tree);
  assert.equal(snapshot.roots.bar.length, 1);
  assert.equal(snapshot.roots.other[0].url, "https://docs.example.com");
  assert.equal(resolved.diagnostics[0].status, "ignored:managed");
});

test("dual account/local roots skip unmodifiable and prefer writable syncing account set", () => {
  const tree = [
    {
      id: "0",
      children: [
        {
          id: "1",
          title: "本地书签栏",
          folderType: "bookmarks-bar",
          syncing: false,
          children: [{ id: "l1", title: "Local", url: "https://local.example.com" }],
        },
        {
          id: "2",
          title: "本地其他书签",
          folderType: "other",
          syncing: false,
          children: [],
        },
        {
          id: "101",
          title: "账户书签栏",
          folderType: "bookmarks-bar",
          syncing: true,
          children: [{ id: "a1", title: "Account", url: "https://account.example.com" }],
        },
        {
          id: "102",
          title: "只读账户其他",
          folderType: "other",
          syncing: true,
          unmodifiable: "managed",
          children: [{ id: "a2", title: "Locked", url: "https://locked.example.com" }],
        },
      ],
    },
  ];

  const resolved = resolveBookmarkRoots(tree);
  assert.equal(resolved.bar.id, "101");
  assert.equal(resolved.other.id, "2");
});

test("buildRestoreTargets merges mobile into Other when mobile root absent and reports missing writable roots", () => {
  const snapshot = {
    version: 1,
    roots: {
      bar: [{ type: "bookmark", title: "Bar", url: "https://bar.example.com" }],
      other: [{ type: "bookmark", title: "Other", url: "https://other.example.com" }],
      mobile: [{ type: "bookmark", title: "Mob", url: "https://mob.example.com" }],
    },
  };

  const edgeResolved = { bar: { id: "1" }, other: { id: "6" }, mobile: null };
  const edgePlan = buildRestoreTargets(snapshot, edgeResolved);
  assert.equal(edgePlan.missingRoots.length, 0);
  assert.equal(edgePlan.mobileMergedIntoOther, true);
  assert.equal(edgePlan.mobileMergedCount, 1);
  assert.equal(edgePlan.targets.length, 2);
  assert.equal(edgePlan.targets[1].rootId, "6");
  assert.equal(edgePlan.targets[1].nodes[1].title, "移动设备书签");

  const brokenResolved = { bar: { id: "1" }, other: null, mobile: null };
  const brokenPlan = buildRestoreTargets(snapshot, brokenResolved);
  assert.equal(brokenPlan.missingRoots.length, 2);
  assert.deepEqual(
    brokenPlan.missingRoots.map((r) => r.role),
    ["mobile", "other"]
  );
});

test("chrome:// and edge:// URL fallback works both directions and reports reason when both fail", async () => {
  assert.equal(getAlternateInternalUrl("chrome://newtab/"), "edge://newtab/");
  assert.equal(getAlternateInternalUrl("edge://settings/"), "chrome://settings/");
  assert.equal(getAlternateInternalUrl("https://example.com"), null);

  const createdUrls = [];
  const res1 = await createBookmarkWithFallback(
    async ({ url }) => {
      if (url.startsWith("chrome://")) {
        throw new Error("Invalid URL");
      }
      createdUrls.push(url);
    },
    "2",
    "New Tab",
    "chrome://newtab/"
  );
  assert.deepEqual(res1, { ok: true, converted: true, usedUrl: "edge://newtab/" });
  assert.deepEqual(createdUrls, ["edge://newtab/"]);

  const res2 = await createBookmarkWithFallback(
    async ({ url }) => {
      if (url.startsWith("edge://")) {
        throw new Error("Invalid URL");
      }
      createdUrls.push(url);
    },
    "1",
    "Favorites",
    "edge://favorites/"
  );
  assert.deepEqual(res2, { ok: true, converted: true, usedUrl: "chrome://favorites/" });

  const res3 = await createBookmarkWithFallback(
    async () => {
      throw new Error("Unsupported scheme");
    },
    "1",
    "Bad",
    "chrome://nonexistent/"
  );
  assert.deepEqual(res3, { ok: false, reason: "Unsupported scheme" });
});

test("detectBrowserName identifies Thorium, Edge, Chrome, and Firefox", () => {
  assert.equal(
    detectBrowserName({ brands: [{ brand: "Chromium", version: "130" }, { brand: "Microsoft Edge", version: "130" }] }),
    "Edge"
  );
  assert.equal(
    detectBrowserName({ brands: [{ brand: "Thorium", version: "130" }, { brand: "Google Chrome", version: "130" }] }),
    "Thorium"
  );
  assert.equal(
    detectBrowserName({ brands: [{ brand: "Google Chrome", version: "130" }] }),
    "Chrome"
  );
  assert.equal(
    detectBrowserName(null, "Mozilla/5.0 Chrome/130.0.0.0 Safari/537.36 Edg/130.0.0.0"),
    "Edge"
  );
  assert.equal(
    detectBrowserName(undefined, "Mozilla/5.0 (X11; Linux x86_64; rv:140.0) Gecko/20100101 Firefox/140.0"),
    "Firefox"
  );
  assert.equal(
    detectBrowserName(undefined, "", { name: "Firefox", version: "140.0" }),
    "Firefox"
  );
});

test("Firefox GUID roots map accurately without folderType and preserve menu & separators", () => {
  const firefoxTree = [
    {
      id: "root________",
      title: "",
      children: [
        {
          id: "menu________",
          title: "书签菜单",
          children: [
            { id: "m1", title: "Mozilla", url: "https://mozilla.org" },
            { id: "sep1", type: "separator", title: "", url: undefined },
            {
              id: "m2",
              title: "Docs",
              children: [{ id: "m3", title: "MDN", url: "https://developer.mozilla.org" }],
            },
          ],
        },
        {
          id: "toolbar_____",
          title: "书签工具栏",
          children: [
            { id: "t1", title: "Work", url: "https://work.example.com" },
            { id: "sep2", type: "separator" },
          ],
        },
        {
          id: "unfiled_____",
          title: "其他书签",
          children: [{ id: "u1", title: "Other", url: "https://other.example.com" }],
        },
        {
          id: "mobile______",
          title: "移动设备书签",
          children: [{ id: "mob1", title: "Phone", url: "https://m.example.com" }],
        },
      ],
    },
  ];

  const resolved = resolveBookmarkRoots(firefoxTree);
  assert.equal(resolved.bar.id, "toolbar_____");
  assert.equal(resolved.menu.id, "menu________");
  assert.equal(resolved.other.id, "unfiled_____");
  assert.equal(resolved.mobile.id, "mobile______");

  const menuDiag = resolved.diagnostics.find((d) => d.id === "menu________");
  assert.equal(menuDiag.status, "selected:menu");
  assert.equal(menuDiag.bookmarkCount, 2);
  assert.equal(menuDiag.folderCount, 1);

  const snapshot = chromeTreeToSnapshot(firefoxTree);
  assert.deepEqual(snapshot, {
    version: 1,
    roots: {
      bar: [{ type: "bookmark", title: "Work", url: "https://work.example.com" }, { type: "separator" }],
      other: [{ type: "bookmark", title: "Other", url: "https://other.example.com" }],
      mobile: [{ type: "bookmark", title: "Phone", url: "https://m.example.com" }],
      menu: [
        { type: "bookmark", title: "Mozilla", url: "https://mozilla.org" },
        { type: "separator" },
        {
          type: "folder",
          title: "Docs",
          children: [{ type: "bookmark", title: "MDN", url: "https://developer.mozilla.org" }],
        },
      ],
    },
  });

  assert.deepEqual(countSnapshot(snapshot), { bookmarkCount: 5, folderCount: 1 });
});

test("menu round-trip and cross-browser restore mapping between Firefox and Chrome", () => {
  const firefoxSnapshot = {
    version: 1,
    roots: {
      bar: [{ type: "bookmark", title: "Bar", url: "https://bar.example.com" }, { type: "separator" }],
      other: [{ type: "bookmark", title: "Other", url: "https://other.example.com" }],
      mobile: [{ type: "bookmark", title: "Mob", url: "https://mob.example.com" }],
      menu: [
        { type: "bookmark", title: "MenuItem", url: "https://menu.example.com" },
        { type: "separator" },
      ],
    },
  };

  const chromeRoots = { bar: { id: "1" }, other: { id: "2" }, mobile: { id: "3" }, menu: null };
  const toChromePlan = buildRestoreTargets(firefoxSnapshot, chromeRoots);
  assert.equal(toChromePlan.missingRoots.length, 0);
  assert.equal(toChromePlan.menuMergedIntoOther, true);
  assert.equal(toChromePlan.menuMergedCount, 1);
  const otherTarget = toChromePlan.targets.find((t) => t.role === "other");
  assert.equal(otherTarget.nodes.length, 2);
  assert.deepEqual(otherTarget.nodes[1], {
    type: "folder",
    title: "书签菜单",
    children: firefoxSnapshot.roots.menu,
  });

  const firefoxRoots = {
    bar: { id: "toolbar_____" },
    other: { id: "unfiled_____" },
    mobile: { id: "mobile______" },
    menu: { id: "menu________" },
  };
  const toFirefoxPlan = buildRestoreTargets(firefoxSnapshot, firefoxRoots);
  assert.equal(toFirefoxPlan.menuMergedIntoOther, false);
  const ffMenuTarget = toFirefoxPlan.targets.find((t) => t.role === "menu");
  assert.equal(ffMenuTarget.rootId, "menu________");
  assert.equal(ffMenuTarget.nodes.length, 2);

  const legacyChromeSnapshot = {
    version: 1,
    roots: {
      bar: [{ type: "bookmark", title: "ChromeBar", url: "https://c.example.com" }],
      other: [],
      mobile: [{ type: "bookmark", title: "ChromeMob", url: "https://cm.example.com" }],
    },
  };
  const chromeToFirefoxPlan = buildRestoreTargets(legacyChromeSnapshot, firefoxRoots);
  assert.equal(chromeToFirefoxPlan.missingRoots.length, 0);
  assert.equal(chromeToFirefoxPlan.targets.some((t) => t.role === "menu"), false);
});
