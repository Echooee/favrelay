/**
 * Pure utilities for role-based root mapping (Chrome/Edge folderType + Firefox GUIDs),
 * converting BookmarkTreeNode trees to/from canonical snapshots, counting items,
 * URL scheme fallback, and planning restores.
 */

const ROLE_LABELS = {
  bar: "书签栏",
  other: "其他",
  mobile: "移动",
  menu: "书签菜单",
};

const STANDARD_IDS = {
  bar: "1",
  other: "2",
  mobile: "3",
};

const FOLDER_TYPE_TO_ROLE = {
  "bookmarks-bar": "bar",
  other: "other",
  mobile: "mobile",
};

const FIREFOX_GUID_TO_ROLE = {
  "toolbar_____": "bar",
  "menu________": "menu",
  "unfiled_____": "other",
  "mobile______": "mobile",
};

const POSITIONAL_ROLES = ["bar", "other", "mobile"];

function convertNodes(nodes) {
  if (!Array.isArray(nodes)) return [];
  const result = [];
  for (const node of nodes) {
    if (!node || typeof node !== "object") continue;
    if (node.type === "separator") {
      result.push({ type: "separator" });
      continue;
    }
    if (typeof node.url === "string" && node.url.length > 0) {
      result.push({
        type: "bookmark",
        title: String(node.title || ""),
        url: node.url,
      });
    } else {
      result.push({
        type: "folder",
        title: String(node.title || ""),
        children: convertNodes(node.children),
      });
    }
  }
  return result;
}

function countRawNodes(nodes, acc = { bookmarkCount: 0, folderCount: 0 }) {
  if (!Array.isArray(nodes)) return acc;
  for (const node of nodes) {
    if (!node || typeof node !== "object") continue;
    if (node.type === "separator") continue;
    if (typeof node.url === "string" && node.url.length > 0) {
      acc.bookmarkCount += 1;
    } else {
      acc.folderCount += 1;
      countRawNodes(node.children, acc);
    }
  }
  return acc;
}

function pickPreferredCandidate(candidates, role) {
  if (!candidates.length) return null;
  if (candidates.length === 1) return candidates[0];

  const standardId = STANDARD_IDS[role];
  const scored = candidates.map((node, index) => ({
    node,
    syncRank: node.syncing === true ? 0 : 1,
    idRank: node.id === standardId ? 0 : 1,
    index,
  }));

  scored.sort((a, b) => {
    if (a.syncRank !== b.syncRank) return a.syncRank - b.syncRank;
    if (a.idRank !== b.idRank) return a.idRank - b.idRank;
    return a.index - b.index;
  });

  return scored[0].node;
}

export function resolveBookmarkRoots(tree) {
  const rootChildren = Array.isArray(tree) && Array.isArray(tree[0]?.children) ? tree[0].children : [];
  const candidatesByRole = {
    bar: [],
    other: [],
    mobile: [],
    menu: [],
  };
  const assignedRoles = new Map();
  const ignoreReasons = new Map();

  let positionalIndex = 0;

  for (const rootNode of rootChildren) {
    if (!rootNode || typeof rootNode !== "object") continue;

    if (rootNode.folderType === "managed") {
      ignoreReasons.set(rootNode, "managed");
      continue;
    }
    if (rootNode.unmodifiable) {
      ignoreReasons.set(rootNode, `unmodifiable(${rootNode.unmodifiable})`);
      continue;
    }

    let role = null;
    if (typeof rootNode.folderType === "string" && rootNode.folderType.length > 0) {
      role = FOLDER_TYPE_TO_ROLE[rootNode.folderType] || null;
      if (!role) {
        ignoreReasons.set(rootNode, `unknown-folderType(${rootNode.folderType})`);
        continue;
      }
    } else if (typeof rootNode.id === "string" && FIREFOX_GUID_TO_ROLE[rootNode.id]) {
      role = FIREFOX_GUID_TO_ROLE[rootNode.id];
    } else {
      role = POSITIONAL_ROLES[positionalIndex] || null;
      positionalIndex += 1;
      if (!role) {
        ignoreReasons.set(rootNode, "extra-root");
        continue;
      }
    }

    candidatesByRole[role].push(rootNode);
    assignedRoles.set(rootNode, role);
  }

  const bar = pickPreferredCandidate(candidatesByRole.bar, "bar");
  const other = pickPreferredCandidate(candidatesByRole.other, "other");
  const mobile = pickPreferredCandidate(candidatesByRole.mobile, "mobile");
  const menu = pickPreferredCandidate(candidatesByRole.menu, "menu");

  const selectedNodes = new Set([bar, other, mobile, menu].filter(Boolean));
  const diagnostics = rootChildren
    .filter((node) => node && typeof node === "object")
    .map((node) => {
      const counts = countRawNodes(node.children);
      const candidateRole = assignedRoles.get(node) || null;
      const isSelected = selectedNodes.has(node);
      let status = "ignored";
      if (isSelected) {
        status = `selected:${candidateRole}`;
      } else if (candidateRole) {
        status = `duplicate:${candidateRole}`;
      } else if (ignoreReasons.has(node)) {
        status = `ignored:${ignoreReasons.get(node)}`;
      }
      return {
        id: String(node.id ?? ""),
        folderType: node.folderType || null,
        title: String(node.title || ""),
        unmodifiable: node.unmodifiable || null,
        syncing: typeof node.syncing === "boolean" ? node.syncing : null,
        bookmarkCount: counts.bookmarkCount,
        folderCount: counts.folderCount,
        role: isSelected ? candidateRole : null,
        roleLabel: isSelected ? ROLE_LABELS[candidateRole] : null,
        status,
      };
    });

  return { bar, other, mobile, menu, diagnostics };
}

export function chromeTreeToSnapshot(tree) {
  const resolved = resolveBookmarkRoots(tree);
  const roots = {
    bar: resolved.bar ? convertNodes(resolved.bar.children) : [],
    other: resolved.other ? convertNodes(resolved.other.children) : [],
    mobile: resolved.mobile ? convertNodes(resolved.mobile.children) : [],
  };
  if (resolved.menu) {
    roots.menu = convertNodes(resolved.menu.children);
  }
  return {
    version: 1,
    roots,
  };
}

function countNodes(nodes, acc) {
  if (!Array.isArray(nodes)) return;
  for (const node of nodes) {
    if (!node) continue;
    if (node.type === "separator") continue;
    if (node.type === "bookmark") {
      acc.bookmarkCount += 1;
    } else if (node.type === "folder") {
      acc.folderCount += 1;
      countNodes(node.children, acc);
    }
  }
}

export function countSnapshot(snapshot) {
  const acc = { bookmarkCount: 0, folderCount: 0 };
  const roots = snapshot?.roots || {};
  countNodes(roots.bar, acc);
  countNodes(roots.other, acc);
  countNodes(roots.mobile, acc);
  countNodes(roots.menu, acc);
  return acc;
}

export function getAlternateInternalUrl(url) {
  if (typeof url !== "string") return null;
  if (/^chrome:\/\//i.test(url)) {
    return `edge://${url.slice("chrome://".length)}`;
  }
  if (/^edge:\/\//i.test(url)) {
    return `chrome://${url.slice("edge://".length)}`;
  }
  return null;
}

export async function createBookmarkWithFallback(createFn, parentId, title, url, options = {}) {
  const tryAlternateScheme = options.tryAlternateScheme !== false;
  try {
    await createFn({ parentId, title: String(title || ""), url });
    return { ok: true, converted: false, usedUrl: url };
  } catch (primaryErr) {
    const altUrl = tryAlternateScheme ? getAlternateInternalUrl(url) : null;
    if (altUrl) {
      try {
        await createFn({ parentId, title: String(title || ""), url: altUrl });
        return { ok: true, converted: true, usedUrl: altUrl };
      } catch (altErr) {
        return {
          ok: false,
          reason: altErr?.message || primaryErr?.message || "浏览器拒绝写入该 URL",
        };
      }
    }
    return {
      ok: false,
      reason: primaryErr?.message || "浏览器拒绝写入该 URL",
    };
  }
}

function countSubtree(nodes) {
  const acc = { bookmarkCount: 0, folderCount: 0 };
  countNodes(nodes, acc);
  return acc;
}

export function buildRestoreTargets(snapshot, resolvedRoots) {
  const roots = snapshot?.roots || {};
  const barNodes = Array.isArray(roots.bar) ? roots.bar : [];
  const otherNodes = Array.isArray(roots.other) ? [...roots.other] : [];
  const mobileNodes = Array.isArray(roots.mobile) ? roots.mobile : [];
  const menuNodes = Array.isArray(roots.menu) ? roots.menu : [];

  const missingRoots = [];
  const targets = [];
  let mobileMergedIntoOther = false;
  let mobileMergedCount = 0;
  let menuMergedIntoOther = false;
  let menuMergedCount = 0;

  if (resolvedRoots.bar) {
    targets.push({ role: "bar", label: ROLE_LABELS.bar, rootId: resolvedRoots.bar.id, nodes: barNodes });
  } else if (barNodes.length > 0) {
    const acc = countSubtree(barNodes);
    missingRoots.push({ role: "bar", label: ROLE_LABELS.bar, bookmarkCount: acc.bookmarkCount, folderCount: acc.folderCount });
  }

  const hasMobileRoot = Boolean(resolvedRoots.mobile);
  if (!hasMobileRoot && mobileNodes.length > 0) {
    const mobileAcc = countSubtree(mobileNodes);
    if (resolvedRoots.other) {
      mobileMergedIntoOther = true;
      mobileMergedCount = mobileAcc.bookmarkCount;
      otherNodes.push({
        type: "folder",
        title: "移动设备书签",
        children: mobileNodes,
      });
    } else {
      missingRoots.push({
        role: "mobile",
        label: "移动设备书签",
        bookmarkCount: mobileAcc.bookmarkCount,
        folderCount: mobileAcc.folderCount,
      });
    }
  }

  const hasMenuRoot = Boolean(resolvedRoots.menu);
  if (!hasMenuRoot && menuNodes.length > 0) {
    const menuAcc = countSubtree(menuNodes);
    if (resolvedRoots.other) {
      menuMergedIntoOther = true;
      menuMergedCount = menuAcc.bookmarkCount;
      otherNodes.push({
        type: "folder",
        title: "书签菜单",
        children: menuNodes,
      });
    } else {
      missingRoots.push({
        role: "menu",
        label: ROLE_LABELS.menu,
        bookmarkCount: menuAcc.bookmarkCount,
        folderCount: menuAcc.folderCount,
      });
    }
  }

  if (resolvedRoots.other) {
    targets.push({ role: "other", label: ROLE_LABELS.other, rootId: resolvedRoots.other.id, nodes: otherNodes });
  } else if (Array.isArray(roots.other) && roots.other.length > 0) {
    const acc = countSubtree(roots.other);
    missingRoots.push({ role: "other", label: ROLE_LABELS.other, bookmarkCount: acc.bookmarkCount, folderCount: acc.folderCount });
  }

  if (hasMobileRoot) {
    targets.push({ role: "mobile", label: ROLE_LABELS.mobile, rootId: resolvedRoots.mobile.id, nodes: mobileNodes });
  }

  if (hasMenuRoot && menuNodes.length > 0) {
    targets.push({ role: "menu", label: ROLE_LABELS.menu, rootId: resolvedRoots.menu.id, nodes: menuNodes });
  }

  return {
    targets,
    missingRoots,
    mobileMergedIntoOther,
    mobileMergedCount,
    menuMergedIntoOther,
    menuMergedCount,
  };
}
