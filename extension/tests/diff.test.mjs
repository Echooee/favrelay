import test from "node:test";
import assert from "node:assert/strict";
import { diffSnapshots } from "../src/diff.js";

function snap(bar = [], other = [], mobile = []) {
  return { version: 1, roots: { bar, other, mobile } };
}

function bm(title, url) {
  return { type: "bookmark", title, url };
}

function folder(title, children = []) {
  return { type: "folder", title, children };
}

test("identical snapshots report no conflict and isIdentical=true", () => {
  const s = snap([bm("A", "https://a.example.com"), folder("Dev", [bm("Git", "https://git.example.com")])]);
  const res = diffSnapshots(s, s);
  assert.deepEqual(res, {
    addedCount: 0,
    deletedCount: 0,
    modifiedCount: 0,
    addedFolderCount: 0,
    deletedFolderCount: 0,
    hasConflict: false,
    isIdentical: true,
  });
});

test("pure addition of bookmarks and folders has hasConflict=false", () => {
  const server = snap([bm("A", "https://a.example.com")]);
  const local = snap([
    bm("NewTop", "https://newtop.example.com"),
    bm("A", "https://a.example.com"),
    folder("Tools", [bm("B", "https://b.example.com")]),
  ]);
  const res = diffSnapshots(server, local);
  assert.equal(res.addedCount, 2);
  assert.equal(res.deletedCount, 0);
  assert.equal(res.modifiedCount, 0);
  assert.equal(res.addedFolderCount, 1);
  assert.equal(res.deletedFolderCount, 0);
  assert.equal(res.hasConflict, false);
  assert.equal(res.isIdentical, false);
});

test("title change in same folder counts as modified and triggers conflict", () => {
  const server = snap([folder("Dev", [bm("Old Title", "https://example.com")])]);
  const local = snap([folder("Dev", [bm("New Title", "https://example.com")])]);
  const res = diffSnapshots(server, local);
  assert.equal(res.modifiedCount, 1);
  assert.equal(res.hasConflict, true);
});

test("same URL moved to another folder counts as modified", () => {
  const server = snap([folder("A", [bm("Docs", "https://docs.example.com")]), folder("B", [])]);
  const local = snap([folder("A", []), folder("B", [bm("Docs", "https://docs.example.com")])]);
  const res = diffSnapshots(server, local);
  assert.equal(res.modifiedCount, 1);
  assert.equal(res.hasConflict, true);
});

test("deletion and mixed changes are accurately counted", () => {
  const server = snap([
    bm("Keep", "https://keep.example.com"),
    bm("Del", "https://del.example.com"),
    bm("Rename", "https://rename.example.com"),
  ]);
  const local = snap([
    bm("Keep", "https://keep.example.com"),
    bm("Rename2", "https://rename.example.com"),
    bm("Add1", "https://add1.example.com"),
    bm("Add2", "https://add2.example.com"),
  ]);
  const res = diffSnapshots(server, local);
  assert.equal(res.addedCount, 2);
  assert.equal(res.deletedCount, 1);
  assert.equal(res.modifiedCount, 1);
  assert.equal(res.hasConflict, true);
});

test("deleting an empty folder triggers conflict", () => {
  const server = snap([folder("EmptyOld", [])]);
  const local = snap([]);
  const res = diffSnapshots(server, local);
  assert.equal(res.deletedFolderCount, 1);
  assert.equal(res.hasConflict, true);
});

test("separators are ignored in diff counts and isIdentical, and missing menu matches empty menu", () => {
  const legacyNoMenu = {
    version: 1,
    roots: {
      bar: [bm("A", "https://a.example.com")],
      other: [],
      mobile: [],
    },
  };
  const firefoxWithSeparators = {
    version: 1,
    roots: {
      bar: [{ type: "separator" }, bm("A", "https://a.example.com"), { type: "separator" }],
      other: [],
      mobile: [],
      menu: [{ type: "separator" }],
    },
  };
  const res = diffSnapshots(legacyNoMenu, firefoxWithSeparators);
  assert.deepEqual(res, {
    addedCount: 0,
    deletedCount: 0,
    modifiedCount: 0,
    addedFolderCount: 0,
    deletedFolderCount: 0,
    hasConflict: false,
    isIdentical: true,
  });
});
