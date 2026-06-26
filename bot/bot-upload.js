/**
 * bot/bot-upload.js — Telegram Bot Media Uploader
 * Uploads files from a local folder to a Telegram channel using the Bot API.
 *
 * ⚠️  Bot API limit: 50 MB per file. Files larger than this will be skipped.
 *     For unlimited file sizes, use:  npm run upload  (user account script)
 *
 * Prerequisites:
 *   1. Create a bot via @BotFather → get BOT_TOKEN
 *   2. Add the bot as an ADMIN of the channel (with "Post Messages" permission)
 *   3. Set BOT_TOKEN and BOT_CHANNEL in .env
 *
 * Run:  npm run bot:upload
 * Run:  npm run bot:upload -- ./my-folder
 */

import TelegramBot from "node-telegram-bot-api";
import * as fs from "fs";
import * as path from "path";
import * as dotenv from "dotenv";
import { sleep, formatBytes } from "../lib/format.js";

dotenv.config({ path: new URL("../.env", import.meta.url).pathname.replace(/^\/([A-Z]:)/, "$1") });

// ─── Configuration ────────────────────────────────────────────────────────────
const BOT_TOKEN  = process.env.BOT_TOKEN;
const CHANNEL    = process.env.BOT_CHANNEL || process.env.TG_CHANNEL;
const UPLOAD_DIR = process.argv[2] || process.env.UPLOAD_DIR || "./upload";
const BOT_FILE_LIMIT = 50 * 1024 * 1024; // 50 MB Bot API limit
const MANIFEST_FILE  = path.join(UPLOAD_DIR, ".bot_uploaded_manifest.json");

// ─── Supported extensions ──────────────────────────────────────────────────────
const IMAGE_EXTENSIONS = new Set([".jpg", ".jpeg", ".png", ".webp"]);
const VIDEO_EXTENSIONS = new Set([".mp4", ".mov", ".avi", ".mkv", ".webm"]);
const GIF_EXTENSIONS   = new Set([".gif"]);
const ALL_MEDIA_EXTENSIONS = new Set([...IMAGE_EXTENSIONS, ...VIDEO_EXTENSIONS, ...GIF_EXTENSIONS]);

function loadManifest() {
  try { return new Set(JSON.parse(fs.readFileSync(MANIFEST_FILE, "utf8"))); }
  catch { return new Set(); }
}
function saveManifest(m) { fs.writeFileSync(MANIFEST_FILE, JSON.stringify([...m], null, 2), "utf8"); }

function scanFolder(dir) {
  if (!fs.existsSync(dir)) { console.error(`❌  Folder not found: ${dir}`); process.exit(1); }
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

async function uploadFile(bot, file, index, total) {
  const label = `[${String(index).padStart(String(total).length)}/${total}]`;

  if (file.size > BOT_FILE_LIMIT) {
    console.log(`${label} ⚠️  SKIP ${file.name} — ${formatBytes(file.size)} exceeds 50 MB bot limit`);
    return { skipped: true, filename: file.name };
  }

  const ext = file.ext;
  try {
    process.stdout.write(`\r${label} ⬆  Uploading ${file.name} (${formatBytes(file.size)}) …`);
    const startTime = Date.now();

    if (IMAGE_EXTENSIONS.has(ext)) {
      await bot.sendPhoto(CHANNEL, file.path);
    } else if (VIDEO_EXTENSIONS.has(ext)) {
      await bot.sendVideo(CHANNEL, file.path, { supports_streaming: true });
    } else if (GIF_EXTENSIONS.has(ext)) {
      await bot.sendAnimation(CHANNEL, file.path);
    } else {
      await bot.sendDocument(CHANNEL, file.path);
    }

    const elapsed = ((Date.now() - startTime) / 1000).toFixed(1);
    const icon    = IMAGE_EXTENSIONS.has(ext) ? "🖼️ " : VIDEO_EXTENSIONS.has(ext) ? "🎬" : "📄";
    process.stdout.write(`\r${label} ✅ ${icon} ${file.name} — ${formatBytes(file.size)} in ${elapsed}s${" ".repeat(20)}\n`);
    return { success: true, filename: file.name, size: file.size };

  } catch (err) {
    // Handle Telegram flood waits
    const floodMatch = err.message?.match(/retry after (\d+)/i);
    if (floodMatch) {
      const wait = parseInt(floodMatch[1], 10);
      process.stdout.write(`\n${label} ⏳ Rate limit: sleeping ${wait}s …\n`);
      await sleep(wait * 1000);
      return uploadFile(bot, file, index, total); // retry once after wait
    }
    process.stdout.write(`\n${label} ❌ ${file.name} — ${err.message}\n`);
    return { error: true, filename: file.name, reason: err.message };
  }
}

// ─── Main ─────────────────────────────────────────────────────────────────────
async function main() {
  console.log("╔══════════════════════════════════════════════╗");
  console.log("║   Telegram Bot Media Uploader                ║");
  console.log("║   Mode: Bot API (max 50 MB per file)         ║");
  console.log("╚══════════════════════════════════════════════╝\n");

  if (!BOT_TOKEN) { console.error("❌  BOT_TOKEN must be set in .env"); process.exit(1); }
  if (!CHANNEL)   { console.error("❌  BOT_CHANNEL (or TG_CHANNEL) must be set in .env"); process.exit(1); }

  console.log(`📂 Scanning folder: ${path.resolve(UPLOAD_DIR)} …\n`);
  const allFiles = scanFolder(UPLOAD_DIR);

  if (allFiles.length === 0) {
    console.log(`❌ No media files found in ${UPLOAD_DIR}`);
    process.exit(0);
  }

  const manifest     = loadManifest();
  const pendingFiles = allFiles.filter((f) => !manifest.has(f.name));
  const skippedCount = allFiles.length - pendingFiles.length;
  const totalSize    = allFiles.reduce((s, f) => s + f.size, 0);

  const overLimit = pendingFiles.filter((f) => f.size > BOT_FILE_LIMIT);

  console.log(`  📦 Found: ${allFiles.length} files (${formatBytes(totalSize)})`);
  console.log(`     🖼️  Images   : ${allFiles.filter(f => IMAGE_EXTENSIONS.has(f.ext)).length}`);
  console.log(`     🎬 Videos   : ${allFiles.filter(f => VIDEO_EXTENSIONS.has(f.ext)).length}`);
  if (skippedCount > 0)  console.log(`     ⏭  Already uploaded: ${skippedCount}`);
  if (overLimit.length)  console.log(`     ⚠️  Over 50MB (will skip): ${overLimit.length}`);
  console.log(`     📤 To upload: ${pendingFiles.length}\n`);

  if (pendingFiles.length === 0) { console.log("✅ All files have already been uploaded."); process.exit(0); }

  const bot = new TelegramBot(BOT_TOKEN);

  // Verify bot can reach the channel
  try {
    const chat = await bot.getChat(CHANNEL);
    console.log(`✅ Bot connected. Posting to: ${chat.title || chat.username}\n`);
  } catch (err) {
    console.error(`❌  Cannot access channel "${CHANNEL}": ${err.message}`);
    console.error("   Make sure the bot is added as an admin with Post Messages permission.");
    process.exit(1);
  }

  const stats  = { success: 0, skipped: skippedCount, error: 0, bytes: 0 };
  const errors = [];

  // Bot API is sequential to avoid rate limits
  for (let i = 0; i < pendingFiles.length; i++) {
    const file   = pendingFiles[i];
    const result = await uploadFile(bot, file, i + 1, pendingFiles.length);
    if (result?.success) { stats.success++; stats.bytes += result.size || 0; manifest.add(result.filename); saveManifest(manifest); }
    if (result?.skipped) stats.skipped++;
    if (result?.error)   { stats.error++; errors.push({ file: result.filename, reason: result.reason }); }
    // Small delay between uploads to respect rate limits
    await sleep(300);
  }

  console.log("\n╔══════════════════════════════════════════════╗");
  console.log("║                   Summary                    ║");
  console.log("╠══════════════════════════════════════════════╣");
  console.log(`║  ✅ Uploaded  : ${String(stats.success).padEnd(27)}║`);
  console.log(`║  ⏭  Skipped  : ${String(stats.skipped).padEnd(27)}║`);
  console.log(`║  ❌ Errors    : ${String(stats.error).padEnd(27)}║`);
  console.log(`║  📦 Total size: ${String(formatBytes(stats.bytes)).padEnd(27)}║`);
  console.log(`║  📂 From      : ${String(UPLOAD_DIR).slice(0, 27).padEnd(27)}║`);
  console.log("╚══════════════════════════════════════════════╝\n");

  if (errors.length > 0) {
    console.log("❌ Failed files:");
    for (const e of errors) console.log(`   • ${e.file}: ${e.reason}`);
  }
}

main().catch((err) => { console.error("\n💥 Fatal error:", err.message); process.exit(1); });
