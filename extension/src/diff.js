/**
 * Pure diff logic comparing a server snapshot with a local snapshot.
 */

const ROOTS = ["bar", "other", "mobile", "menu"];

function flattenSnapshot(snapshot) {
  const bookmarks = [];
  const folderCounts = new Map();
  const roots = snapshot?.roots || {};

  function walk(nodes, pathSegments) {
    if (!Array.isArray(nodes)) return;
    const folderKey = pathSegments.join("\u0000");
    for (const node of nodes) {
      if (!node || node.type === "separator") continue;
      if (node.type === "bookmark") {
        bookmarks.push({
          folderKey,
          title: String(node.title || ""),
          url: String(node.url || ""),
        });
      } else if (node.type === "folder") {
        const nextSegments = [...pathSegments, String(node.title || "")];
        const nextKey = nextSegments.join("\u0000");
        folderCounts.set(nextKey, (folderCounts.get(nextKey) || 0) + 1);
        walk(node.children, nextSegments);
      }
    }
  }

  for (const root of ROOTS) {
    walk(roots[root], [root]);
  }
  return { bookmarks, folderCounts };
}

function normalizeNodesForOrder(nodes) {
  if (!Array.isArray(nodes)) return [];
  const out = [];
  for (const node of nodes) {
    if (!node || node.type === "separator") continue;
    if (node.type === "bookmark") {
      out.push({
        type: "bookmark",
        title: String(node.title || ""),
        url: String(node.url || ""),
      });
    } else if (node.type === "folder") {
      out.push({
        type: "folder",
        title: String(node.title || ""),
        children: normalizeNodesForOrder(node.children),
      });
    }
  }
  return out;
}

function normalizeSnapshotForOrder(snapshot) {
  const roots = snapshot?.roots || {};
  return {
    version: snapshot?.version ?? 1,
    roots: {
      bar: normalizeNodesForOrder(roots.bar),
      other: normalizeNodesForOrder(roots.other),
      mobile: normalizeNodesForOrder(roots.mobile),
      menu: normalizeNodesForOrder(roots.menu),
    },
  };
}

function pushToMap(map, key, item) {
  let list = map.get(key);
  if (!list) {
    list = [];
    map.set(key, list);
  }
  list.push(item);
}

export function diffSnapshots(serverSnapshot, localSnapshot) {
  const srv = flattenSnapshot(serverSnapshot);
  const loc = flattenSnapshot(localSnapshot);

  const srvMatched = new Array(srv.bookmarks.length).fill(false);
  const locMatched = new Array(loc.bookmarks.length).fill(false);

  const locExactMap = new Map();
  loc.bookmarks.forEach((b, idx) => {
    pushToMap(locExactMap, `${b.folderKey}\u0001${b.url}\u0001${b.title}`, idx);
  });
  srv.bookmarks.forEach((b, sIdx) => {
    const queue = locExactMap.get(`${b.folderKey}\u0001${b.url}\u0001${b.title}`);
    if (queue && queue.length > 0) {
      const lIdx = queue.shift();
      srvMatched[sIdx] = true;
      locMatched[lIdx] = true;
    }
  });

  let modifiedCount = 0;

  const locPosUrlMap = new Map();
  loc.bookmarks.forEach((b, idx) => {
    if (!locMatched[idx]) {
      pushToMap(locPosUrlMap, `${b.folderKey}\u0001${b.url}`, idx);
    }
  });
  srv.bookmarks.forEach((b, sIdx) => {
    if (srvMatched[sIdx]) return;
    const queue = locPosUrlMap.get(`${b.folderKey}\u0001${b.url}`);
    if (queue && queue.length > 0) {
      const lIdx = queue.shift();
      srvMatched[sIdx] = true;
      locMatched[lIdx] = true;
      modifiedCount += 1;
    }
  });

  const locUrlMap = new Map();
  loc.bookmarks.forEach((b, idx) => {
    if (!locMatched[idx]) {
      pushToMap(locUrlMap, b.url, idx);
    }
  });
  srv.bookmarks.forEach((b, sIdx) => {
    if (srvMatched[sIdx]) return;
    const queue = locUrlMap.get(b.url);
    if (queue && queue.length > 0) {
      const lIdx = queue.shift();
      srvMatched[sIdx] = true;
      locMatched[lIdx] = true;
      modifiedCount += 1;
    }
  });

  let deletedCount = 0;
  for (let i = 0; i < srv.bookmarks.length; i += 1) {
    if (!srvMatched[i]) deletedCount += 1;
  }

  let addedCount = 0;
  for (let i = 0; i < loc.bookmarks.length; i += 1) {
    if (!locMatched[i]) addedCount += 1;
  }

  let addedFolderCount = 0;
  let deletedFolderCount = 0;
  const allFolderKeys = new Set([...srv.folderCounts.keys(), ...loc.folderCounts.keys()]);
  for (const key of allFolderKeys) {
    const sCnt = srv.folderCounts.get(key) || 0;
    const lCnt = loc.folderCounts.get(key) || 0;
    if (lCnt > sCnt) addedFolderCount += lCnt - sCnt;
    if (sCnt > lCnt) deletedFolderCount += sCnt - lCnt;
  }

  const hasConflict = deletedCount > 0 || modifiedCount > 0 || deletedFolderCount > 0;
  const isIdentical =
    !hasConflict &&
    addedCount === 0 &&
    addedFolderCount === 0 &&
    JSON.stringify(normalizeSnapshotForOrder(serverSnapshot)) ===
      JSON.stringify(normalizeSnapshotForOrder(localSnapshot));

  return {
    addedCount,
    deletedCount,
    modifiedCount,
    addedFolderCount,
    deletedFolderCount,
    hasConflict,
    isIdentical,
  };
}
