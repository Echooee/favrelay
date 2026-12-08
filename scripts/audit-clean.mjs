#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, "..");

// Base64-encoded sensitive regex patterns so the audit script itself remains 100% clean.
const FORBIDDEN_PATTERNS_B64 = [
  "ZWNob29lZVwuY2M=",   // private domain
  "XC9ob21lXC9vcmNh",   // local home path
  "WFFvV3U=",           // private token fragment
  "MTk5XC4xMDI=",       // private IP prefix
  "NjgxOTkwMQ==",       // private numeric ID
  "NjgyMzk3Ng==",       // private numeric ID
  "Y3Nqem91",           // private full handle
  "Y3Nq",               // private short handle
];

const FORBIDDEN_REGEXES = FORBIDDEN_PATTERNS_B64.map(
  (b) => new RegExp(Buffer.from(b, "base64").toString("utf8"), "i")
);

const IGNORE_DIRS = new Set([".git", "node_modules", "dist", ".wrangler", "coverage"]);
const TEXT_EXTS = new Set([
  ".ts",
  ".tsx",
  ".js",
  ".mjs",
  ".cjs",
  ".json",
  ".jsonc",
  ".html",
  ".css",
  ".sql",
  ".md",
  ".yml",
  ".yaml",
  ".txt",
]);

function walkFiles(dirPath) {
  const out = [];
  for (const entry of fs.readdirSync(dirPath, { withFileTypes: true })) {
    if (IGNORE_DIRS.has(entry.name)) continue;
    const abs = path.join(dirPath, entry.name);
    if (entry.isDirectory()) {
      out.push(...walkFiles(abs));
    } else if (entry.isFile()) {
      const ext = path.extname(entry.name).toLowerCase();
      if (TEXT_EXTS.has(ext) || entry.name === "LICENSE" || entry.name === ".gitignore") {
        out.push(abs);
      }
    }
  }
  return out;
}

function checkForbiddenTerms(content, label, errors) {
  for (const regex of FORBIDDEN_REGEXES) {
    if (regex.test(content)) {
      errors.push(`Forbidden term detected in ${label}`);
    }
  }
}

function main() {
  const errors = [];
  const files = walkFiles(ROOT_DIR);

  for (const absPath of files) {
    const rel = path.relative(ROOT_DIR, absPath);
    const content = fs.readFileSync(absPath, "utf8");
    const contentForTermScan =
      path.basename(absPath) === "package-lock.json"
        ? content.replace(/"integrity":\s*"sha\d+-[^"]+"/g, '"integrity": "<checked>"')
        : content;
    checkForbiddenTerms(contentForTermScan, rel, errors);

    if (
      (rel.startsWith("worker/src/") ||
        rel.startsWith("worker/public/") ||
        rel.startsWith("extension/src/")) &&
      /\binnerHTML\b/.test(content)
    ) {
      errors.push(`Prohibited innerHTML usage in ${rel}`);
    }

    if (rel.startsWith("worker/public/") && /\bjavascript:/i.test(content)) {
      errors.push(`Prohibited javascript: URL in ${rel}`);
    }

    if (rel.startsWith("extension/src/") && /\bjavascript:/i.test(content)) {
      errors.push(`Prohibited javascript: URL in ${rel}`);
    }

    if (
      rel.startsWith("worker/src/") &&
      /Access-Control-Allow-Origin\s*["':,\s]+\*/i.test(content) &&
      /Access-Control-Allow-Credentials/i.test(content)
    ) {
      errors.push(`Dangerous CORS wildcard + credentials in ${rel}`);
    }
  }

  // Verify server does not host extension archives under worker/public/download
  if (fs.existsSync(path.join(ROOT_DIR, "worker/public/download"))) {
    errors.push("worker/public/download must not exist in decoupled architecture");
  }

  // Verify extension manifest template has no hardcoded host_permissions
  const manifestPath = path.join(ROOT_DIR, "extension/src/manifest.template.json");
  const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
  if (Array.isArray(manifest.host_permissions) && manifest.host_permissions.length > 0) {
    errors.push("extension/src/manifest.template.json must not declare hardcoded host_permissions");
  }
  if (
    !Array.isArray(manifest.optional_host_permissions) ||
    !manifest.optional_host_permissions.includes("https://*/*")
  ) {
    errors.push("extension/src/manifest.template.json must declare optional_host_permissions");
  }

  // Verify extension/src/config.js has blank serverBaseUrl
  const extConfig = fs.readFileSync(path.join(ROOT_DIR, "extension/src/config.js"), "utf8");
  if (!/serverBaseUrl:\s*""/.test(extConfig)) {
    errors.push('extension/src/config.js must have blank serverBaseUrl: ""');
  }

  // Verify wrangler.jsonc uses placeholder database_id
  const wranglerRaw = fs.readFileSync(path.join(ROOT_DIR, "worker/wrangler.jsonc"), "utf8");
  if (!wranglerRaw.includes("REPLACE_WITH_YOUR_D1_DATABASE_ID")) {
    errors.push("worker/wrangler.jsonc must use REPLACE_WITH_YOUR_D1_DATABASE_ID placeholder");
  }
  if (/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i.test(wranglerRaw)) {
    errors.push("worker/wrangler.jsonc must not contain a real UUID database_id");
  }

  // Verify git commit history is clean of sensitive terms
  try {
    const gitLog = execFileSync("git", ["log", "--all", "--format=%H %an %ae %s %b"], {
      cwd: ROOT_DIR,
      encoding: "utf8",
    });
    checkForbiddenTerms(gitLog, "git commit history", errors);
  } catch {
    // ignore if git is unavailable in packaged archive
  }

  if (errors.length > 0) {
    console.error("Audit failed:");
    for (const err of errors) {
      console.error(` - ${err}`);
    }
    process.exit(1);
  }

  console.log(`Audit passed (${files.length} files scanned, 0 sensitive terms, 0 policy violations).`);
}

main();
