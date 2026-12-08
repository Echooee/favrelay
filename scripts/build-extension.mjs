#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, "..");
const SRC_DIR = path.join(ROOT_DIR, "extension", "src");
const DIST_DIR = path.join(ROOT_DIR, "dist");

function parseArgs(argv) {
  let defaultServerUrl = "";
  let geckoId = "favrelay@favrelay.dev";
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--default-server-url" && argv[i + 1] !== undefined) {
      defaultServerUrl = String(argv[i + 1]).trim();
      i += 1;
    } else if (arg === "--gecko-id" && argv[i + 1] !== undefined) {
      geckoId = String(argv[i + 1]).trim();
      i += 1;
    } else if (arg === "--help" || arg === "-h") {
      console.log(
        "Usage: node scripts/build-extension.mjs [--default-server-url <url>] [--gecko-id <id>]"
      );
      process.exit(0);
    }
  }
  if (defaultServerUrl) {
    const parsed = new URL(defaultServerUrl);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      throw new Error("--default-server-url must start with http:// or https://");
    }
    defaultServerUrl = `${parsed.origin}${parsed.pathname.replace(/\/+$/, "")}`;
  }
  if (!geckoId || !/^[A-Za-z0-9._@-]+$/.test(geckoId)) {
    throw new Error("Invalid --gecko-id");
  }
  return { defaultServerUrl, geckoId };
}

function collectFiles(dirPath, basePrefix = "") {
  const entries = fs.readdirSync(dirPath, { withFileTypes: true });
  entries.sort((a, b) => a.name.localeCompare(b.name));
  const files = [];
  for (const entry of entries) {
    const abs = path.join(dirPath, entry.name);
    const rel = basePrefix ? `${basePrefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) {
      files.push(...collectFiles(abs, rel));
    } else if (entry.isFile()) {
      files.push({ rel, data: fs.readFileSync(abs) });
    }
  }
  return files;
}

/**
 * Create a standard deterministic PKZIP buffer using Node's built-in zlib.
 */
function buildZipBuffer(entries) {
  const localParts = [];
  const centralParts = [];
  let offset = 0;

  // Deterministic DOS timestamp (2026-01-01 00:00:00)
  const dosTime = 0;
  const dosDate = ((2026 - 1980) << 9) | (1 << 5) | 1;

  for (const entry of entries) {
    const nameBuf = Buffer.from(entry.name.replace(/\\/g, "/"), "utf8");
    const rawData = Buffer.isBuffer(entry.data) ? entry.data : Buffer.from(entry.data, "utf8");
    const crc = zlib.crc32(rawData) >>> 0;
    const compressed = zlib.deflateRawSync(rawData, { level: 9 });
    const useDeflate = compressed.length < rawData.length;
    const method = useDeflate ? 8 : 0;
    const payload = useDeflate ? compressed : rawData;

    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0);
    localHeader.writeUInt16LE(20, 4); // version needed
    localHeader.writeUInt16LE(0x0800, 6); // UTF-8 filename flag
    localHeader.writeUInt16LE(method, 8);
    localHeader.writeUInt16LE(dosTime, 10);
    localHeader.writeUInt16LE(dosDate, 12);
    localHeader.writeUInt32LE(crc, 14);
    localHeader.writeUInt32LE(payload.length, 18);
    localHeader.writeUInt32LE(rawData.length, 22);
    localHeader.writeUInt16LE(nameBuf.length, 26);
    localHeader.writeUInt16LE(0, 28); // extra length

    localParts.push(localHeader, nameBuf, payload);

    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(0x02014b50, 0);
    centralHeader.writeUInt16LE(20, 4); // version made by
    centralHeader.writeUInt16LE(20, 6); // version needed
    centralHeader.writeUInt16LE(0x0800, 8); // UTF-8
    centralHeader.writeUInt16LE(method, 10);
    centralHeader.writeUInt16LE(dosTime, 12);
    centralHeader.writeUInt16LE(dosDate, 14);
    centralHeader.writeUInt32LE(crc, 16);
    centralHeader.writeUInt32LE(payload.length, 20);
    centralHeader.writeUInt32LE(rawData.length, 24);
    centralHeader.writeUInt16LE(nameBuf.length, 28);
    centralHeader.writeUInt16LE(0, 30); // extra len
    centralHeader.writeUInt16LE(0, 32); // comment len
    centralHeader.writeUInt16LE(0, 34); // disk start
    centralHeader.writeUInt16LE(0, 36); // internal attrs
    centralHeader.writeUInt32LE(0, 38); // external attrs
    centralHeader.writeUInt32LE(offset, 42);

    centralParts.push(centralHeader, nameBuf);
    offset += localHeader.length + nameBuf.length + payload.length;
  }

  const centralDirBuf = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralDirBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, centralDirBuf, eocd]);
}

function main() {
  const { defaultServerUrl, geckoId } = parseArgs(process.argv.slice(2));
  const templateRaw = fs.readFileSync(path.join(SRC_DIR, "manifest.template.json"), "utf8");
  const baseManifest = JSON.parse(templateRaw);

  const sourceFiles = collectFiles(SRC_DIR).filter(
    (f) => f.rel !== "manifest.template.json" && f.rel !== "config.js"
  );

  const configContent = `export const CONFIG = {\n  serverBaseUrl: ${JSON.stringify(defaultServerUrl)},\n};\n`;

  const chromiumManifest = structuredClone(baseManifest);
  const firefoxManifest = structuredClone(baseManifest);
  firefoxManifest.background = {
    scripts: ["background.js"],
    type: "module",
  };
  firefoxManifest.browser_specific_settings = {
    gecko: {
      id: geckoId,
      strict_min_version: "128.0",
    },
  };

  const sharedEntries = [
    ...sourceFiles.map((f) => ({ name: f.rel, data: f.data })),
    { name: "config.js", data: Buffer.from(configContent, "utf8") },
  ];

  const chromiumEntries = [
    ...sharedEntries,
    { name: "manifest.json", data: Buffer.from(`${JSON.stringify(chromiumManifest, null, 2)}\n`, "utf8") },
  ].sort((a, b) => a.name.localeCompare(b.name));

  const firefoxEntries = [
    ...sharedEntries,
    { name: "manifest.json", data: Buffer.from(`${JSON.stringify(firefoxManifest, null, 2)}\n`, "utf8") },
  ].sort((a, b) => a.name.localeCompare(b.name));

  fs.mkdirSync(DIST_DIR, { recursive: true });
  const chromiumZipPath = path.join(DIST_DIR, "favrelay-chromium.zip");
  const firefoxXpiPath = path.join(DIST_DIR, "favrelay-firefox.xpi");

  fs.writeFileSync(chromiumZipPath, buildZipBuffer(chromiumEntries));
  fs.writeFileSync(firefoxXpiPath, buildZipBuffer(firefoxEntries));

  console.log(`Built ${path.relative(ROOT_DIR, chromiumZipPath)}`);
  console.log(`Built ${path.relative(ROOT_DIR, firefoxXpiPath)}`);
}

main();
