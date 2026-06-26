/**
 * user/upload.js — Telegram Channel Media Uploader v1.0
 * Uploads all photos and videos from a local folder to a Telegram channel
 * using MTProto (GramJS). No file-size limit.
 *
 * Run:  npm run upload
 * Run:  npm run upload -- ./my-folder    (custom folder)
 */

import { TelegramClient } from "telegram";
import { StringSession } from "telegram/sessions/index.js";
import { Logger } from "telegram/extensions/index.js";
import * as fs from "fs";
import * as path from "path";
import * as dotenv from "dotenv";
import { loadSession, saveSession, prompt } from "../lib/session.js";
import { formatBytes, formatSpeed, progressBar, pad, sleep, runPool } from "../lib/format.js";

dotenv.config({ path: new URL("../.env", import.meta.url).pathname.replace(/^\/([A-Z]:)/, "$1") });

Logger.setLevel("error");

// ─── Configuration ────────────────────────────────────────────────────────────
const API_ID           = parseInt(process.env.TG_API_ID, 10);
const API_HASH         = process.env.TG_API_HASH;
const CHANNEL          = process.env.TG_CHANNEL;
const CONCURRENT_FILES = parseInt(process.env.CONCURRENT || "3", 10);
const WORKERS_PER_FILE = parseInt(process.env.WORKERS || "4", 10);
const CHUNK_SIZE       = 512 * 1024;
const MAX_RETRIES      = 5;
const BASE_RETRY_DELAY = 2000;
const CAPTION_TEMPLATE = process.env.UPLOAD_CAPTION || "";
const UPLOAD_DIR       = process.argv[2] || process.env.UPLOAD_DIR || "./upload";
const MANIFEST_FILE    = path.join(UPLOAD_DIR, ".uploaded_manifest.json");

// ─── Supported extensions ──────────────────────────────────────────────────────
const IMAGE_EXTENSIONS  = new Set([".jpg", ".jpeg", ".png", ".webp", ".bmp", ".tiff"]);
const VIDEO_EXTENSIONS  = new Set([".mp4", ".mkv", ".avi", ".mov", ".webm", ".flv", ".wmv", ".m4v"]);
const GIF_EXTENSIONS    = new Set([".gif"]);
const ALL_MEDIA_EXTENSIONS = new Set([...IMAGE_EXTENSIONS, ...VIDEO_EXTENSIONS, ...GIF_EXTENSIONS]);

function loadManifest() {
  try { return new Set(JSON.parse(fs.readFileSync(MANIFEST_FILE, "utf8"))); }
  catch { return new Set(); }
}
function saveManifest(m) { fs.writeFileSync(MANIFEST_FILE, JSON.stringify([...m], null, 2), "utf8"); }

function scanFolder(dir) {
  if (!fs.existsSync(dir)) { console.error(`❌  Upload folder does not exist: ${dir}`); process.exit(1); }
  const files = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const ext = path.extname(entry.name).toLowerCase();
    if (ALL_MEDIA_EXTENSIONS.has(ext)) {
      const fullPath = path.join(dir, entry.name);
      files.push({ name: entry.name, path: fullPath, ext, size: fs.statSync(fullPath).size });
    }
  }
  return files.sort((a, b) => a.name.localeCompare(b.name));
}

function getMediaType(ext) {
  if (IMAGE_EXTENSIONS.has(ext)) return "photo";
  if (VIDEO_EXTENSIONS.has(ext)) return "video";
  if (GIF_EXTENSIONS.has(ext))   return "gif";
  return "document";
}

function buildCaption(filename) {
  if (!CAPTION_TEMPLATE) return undefined;
  return CAPTION_TEMPLATE.replace(/\{filename\}/gi, filename);
}

async function uploadFile(client, entity, file, fileIndex, total) {
  const label   = `[${String(fileIndex).padStart(String(total).length)}/${total}]`;
  const type    = getMediaType(file.ext);
  const caption = buildCaption(file.name);
  let attempt   = 0;

  while (attempt <= MAX_RETRIES) {
    if (attempt > 0) {
      const delay = BASE_RETRY_DELAY * 2 ** (attempt - 1);
      process.stdout.write(`\r${label} 🔄 Retry ${attempt}/${MAX_RETRIES} for ${file.name} (waiting ${delay / 1000}s)…${" ".repeat(10)}\n`);
      await sleep(delay);
    }
    try {
      const startTime = Date.now();
      let lastBytes = 0, lastTime = startTime;

      const sendOptions = {
        file: file.path, caption, workers: WORKERS_PER_FILE, requestSize: CHUNK_SIZE,
        progressCallback: (uploaded) => {
          const now = Date.now(), dt = now - lastTime;
          const speed = dt > 100 ? (uploaded - lastBytes) / dt : 0;
          if (dt > 200) { lastBytes = uploaded; lastTime = now; }
          const pct = file.size > 0 ? uploaded / file.size : 0;
          process.stdout.write(`\r${label} ⬆  ${pad(file.name, 30)} ${progressBar(pct)} ${(pct * 100).toFixed(1)}%  ${formatBytes(uploaded)}/${formatBytes(file.size)}  ${formatSpeed(speed)}   `);
        },
      };

      if (type === "photo")        sendOptions.forceDocument = false;
      else if (type === "video")   sendOptions.supportsStreaming = true;
      else if (type === "gif")     sendOptions.forceDocument = false;

      await client.sendFile(entity, sendOptions);

      const elapsed = ((Date.now() - startTime) / 1000).toFixed(1);
      const avgSpd  = formatBytes(file.size / (Date.now() - startTime) * 1000) + "/s";
      const icon    = type === "photo" ? "🖼️ " : type === "video" ? "🎬" : "📄";
      process.stdout.write(`\r${label} ✅ ${icon} ${file.name} — ${formatBytes(file.size)} in ${elapsed}s (avg ${avgSpd})${" ".repeat(20)}\n`);
      return { success: true, filename: file.name, size: file.size };

    } catch (err) {
      attempt++;
      if (err.message?.includes("FLOOD_WAIT")) {
        const waitSeconds = parseInt(err.message.match(/\d+/)?.[0] || "30", 10);
        process.stdout.write(`\n${label} ⏳ Flood wait: sleeping ${waitSeconds}s …\n`);
        await sleep(waitSeconds * 1000);
        continue;
      }
      const isRetryable = /TIMEOUT|Not connected|FLOOD|disconnect|ECONNRESET/i.test(err.message);
      if (!isRetryable || attempt > MAX_RETRIES) {
        process.stdout.write(`\n${label} ❌ ${file.name} — ${err.message}\n`);
        return { error: true, filename: file.name, reason: err.message };
      }
    }
  }
  return { error: true, filename: file.name, reason: "Max retries exceeded" };
}

// ─── Main ─────────────────────────────────────────────────────────────────────
async function main() {
  console.log("╔══════════════════════════════════════════════╗");
  console.log("║   Telegram Channel Media Uploader v1.0       ║");
  console.log("║   Mode: User Account (MTProto / GramJS)      ║");
  console.log("╚══════════════════════════════════════════════╝\n");

  if (!API_ID || !API_HASH) { console.error("❌  TG_API_ID and TG_API_HASH must be set in .env"); process.exit(1); }
  if (!CHANNEL)             { console.error("❌  TG_CHANNEL must be set in .env"); process.exit(1); }

  console.log(`📂 Scanning folder: ${path.resolve(UPLOAD_DIR)} …\n`);
  const allFiles = scanFolder(UPLOAD_DIR);

  if (allFiles.length === 0) {
    console.log(`❌ No media files found in ${UPLOAD_DIR}`);
    console.log(`   Supported: ${[...ALL_MEDIA_EXTENSIONS].join(", ")}`);
    process.exit(0);
  }

  const manifest     = loadManifest();
  const pendingFiles = allFiles.filter((f) => !manifest.has(f.name));
  const skippedCount = allFiles.length - pendingFiles.length;

  const imageCount = allFiles.filter((f) => IMAGE_EXTENSIONS.has(f.ext)).length;
  const videoCount = allFiles.filter((f) => VIDEO_EXTENSIONS.has(f.ext)).length;
  const gifCount   = allFiles.filter((f) => GIF_EXTENSIONS.has(f.ext)).length;
  const totalSize  = allFiles.reduce((s, f) => s + f.size, 0);

  console.log(`  📦 Found: ${allFiles.length} files (${formatBytes(totalSize)})`);
  console.log(`     🖼️  Images : ${imageCount}`);
  console.log(`     🎬 Videos : ${videoCount}`);
  if (gifCount > 0) console.log(`     📄 GIFs   : ${gifCount}`);
  if (skippedCount > 0) console.log(`     ⏭  Already uploaded: ${skippedCount}`);
  console.log(`     📤 To upload: ${pendingFiles.length}\n`);

  if (pendingFiles.length === 0) { console.log("✅ All files have already been uploaded."); process.exit(0); }

  const client = new TelegramClient(new StringSession(loadSession()), API_ID, API_HASH, {
    connectionRetries: 10, retryDelay: 2000, autoReconnect: true, useWSS: false,
  });

  await client.start({
    phoneNumber: async () => prompt("📱 Phone number (with country code): "),
    password:    async () => prompt("🔐 2FA Password (leave blank if none): "),
    phoneCode:   async () => prompt("📨 OTP code sent to your Telegram: "),
    onError:     (err)  => console.error("Auth error:", err.message),
  });
  saveSession(client.session.save());
  console.log("✅ Logged in. Session saved.\n");

  console.log(`🔍 Resolving channel: ${CHANNEL} …`);
  let entity;
  try { entity = await client.getEntity(CHANNEL); }
  catch (err) { console.error(`❌  Could not resolve "${CHANNEL}": ${err.message}`); await client.disconnect(); process.exit(1); }
  const channelName = entity.title || entity.username || CHANNEL;
  console.log(`📢 Channel: ${channelName}\n`);

  const confirm = await prompt(
    `📤 About to upload ${pendingFiles.length} files to "${channelName}".\n` +
    `   Total size: ${formatBytes(pendingFiles.reduce((s, f) => s + f.size, 0))}\n\n` +
    `   Type "YES" to confirm: `
  );
  if (confirm.trim() !== "YES") { console.log("\n❌ Aborted. No files were uploaded."); await client.disconnect(); return; }

  console.log(`\n⚙  Settings: ${CONCURRENT_FILES} files × ${WORKERS_PER_FILE} workers × ${formatBytes(CHUNK_SIZE)} chunks\n`);

  const stats  = { success: 0, skipped: skippedCount, error: 0, bytes: 0 };
  const errors = [];
  const startAll = Date.now();
  const total    = pendingFiles.length;

  await runPool(
    pendingFiles.map((file, i) => async () => {
      const result = await uploadFile(client, entity, file, i + 1, total);
      if (result?.success) { stats.success++; stats.bytes += result.size || 0; manifest.add(result.filename); saveManifest(manifest); }
      if (result?.error)   { stats.error++; errors.push({ file: result.filename, reason: result.reason }); }
      return result;
    }),
    CONCURRENT_FILES
  );

  const elapsed  = ((Date.now() - startAll) / 1000).toFixed(1);
  const avgSpeed = stats.bytes > 0 ? formatBytes(stats.bytes / (Date.now() - startAll) * 1000) + "/s" : "—";

  console.log("\n╔══════════════════════════════════════════════╗");
  console.log("║                   Summary                    ║");
  console.log("╠══════════════════════════════════════════════╣");
  console.log(`║  📢 Channel   : ${channelName.slice(0, 27).padEnd(27)}║`);
  console.log(`║  ✅ Uploaded  : ${String(stats.success).padEnd(27)}║`);
  console.log(`║  ⏭  Skipped  : ${String(stats.skipped).padEnd(27)}║`);
  console.log(`║  ❌ Errors    : ${String(stats.error).padEnd(27)}║`);
  console.log(`║  📦 Total size: ${String(formatBytes(stats.bytes)).padEnd(27)}║`);
  console.log(`║  ⏱  Time      : ${String(elapsed + "s").padEnd(27)}║`);
  console.log(`║  🚀 Avg speed : ${String(avgSpeed).padEnd(27)}║`);
  console.log(`║  📂 From      : ${String(UPLOAD_DIR).slice(0, 27).padEnd(27)}║`);
  console.log("╚══════════════════════════════════════════════╝\n");

  if (errors.length > 0) {
    console.log("❌ Failed files:");
    for (const e of errors) console.log(`   • ${e.file}: ${e.reason}`);
  }
  // Disconnect and give the update loop a moment to wind down gracefully.
  // GramJS internally throws TIMEOUT when the socket closes mid-poll — those
  // are harmless and we suppress them here so the exit is clean.
  await client.disconnect();
  await sleep(500); // let the update loop notice the disconnect
}

process.on("uncaughtException", (err) => {
  // Suppress the post-disconnect TIMEOUT noise from GramJS's _updateLoop.
  if (/TIMEOUT|connection closed|disconnected/i.test(err.message)) return;
  console.error("\n💥 Fatal error:", err.message);
  process.exit(1);
});

main()
  .then(() => process.exit(0))
  .catch((err) => { console.error("\n💥 Fatal error:", err.message); process.exit(1); });
