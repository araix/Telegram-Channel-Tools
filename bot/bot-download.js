/**
 * bot/bot-download.js — Telegram Bot File Downloader
 * Downloads media files that are sent/forwarded to the bot.
 *
 * How it works:
 *   The bot polls for new updates (messages sent to it directly, or forwarded
 *   from your channel). Any photo, video, document, or animation received is
 *   automatically downloaded to the DOWNLOAD_DIR folder.
 *
 * ⚠️  Bots CANNOT read arbitrary channel history. This script works by:
 *     1. Listening for files forwarded TO the bot (from any chat/channel)
 *     2. Downloading them to disk automatically
 *
 * Usage:
 *   1. Start this script: npm run bot:download
 *   2. Open Telegram → find your bot
 *   3. Forward messages from your channel to the bot
 *   4. Files are saved to ./downloads/bot/
 *
 * Run:  npm run bot:download
 * Stop: Press Ctrl+C
 */

import TelegramBot from "node-telegram-bot-api";
import * as fs from "fs";
import * as path from "path";
import * as https from "https";
import * as dotenv from "dotenv";
import { ensureDir } from "../lib/session.js";
import { formatBytes } from "../lib/format.js";

dotenv.config({ path: new URL("../.env", import.meta.url).pathname.replace(/^\/([A-Z]:)/, "$1") });

// ─── Configuration ────────────────────────────────────────────────────────────
const BOT_TOKEN    = process.env.BOT_TOKEN;
const DOWNLOAD_DIR = path.join(process.env.DOWNLOAD_DIR || "./downloads", "bot");

// ─── Download a file from Telegram servers ────────────────────────────────────
async function downloadFromTelegram(bot, fileId, destPath) {
  const fileInfo = await bot.getFile(fileId);
  const fileUrl  = `https://api.telegram.org/file/bot${BOT_TOKEN}/${fileInfo.file_path}`;

  return new Promise((resolve, reject) => {
    const file = fs.createWriteStream(destPath);
    https.get(fileUrl, (res) => {
      res.pipe(file);
      file.on("finish", () => { file.close(); resolve(); });
    }).on("error", (err) => {
      fs.unlink(destPath, () => {});
      reject(err);
    });
  });
}

// ─── Extract the best available file from a message ──────────────────────────
function extractMedia(msg) {
  // Photo — pick the highest resolution
  if (msg.photo?.length) {
    const photo = msg.photo[msg.photo.length - 1]; // last = largest
    return { fileId: photo.file_id, type: "photo", ext: ".jpg", size: photo.file_size || 0 };
  }
  if (msg.video) {
    const ext = msg.video.mime_type?.includes("webm") ? ".webm" : ".mp4";
    return { fileId: msg.video.file_id, type: "video", ext, size: msg.video.file_size || 0 };
  }
  if (msg.animation) {
    return { fileId: msg.animation.file_id, type: "animation", ext: ".gif", size: msg.animation.file_size || 0 };
  }
  if (msg.document) {
    const name = msg.document.file_name || `doc_${msg.document.file_id}`;
    const ext  = path.extname(name) || "";
    return { fileId: msg.document.file_id, type: "document", ext, size: msg.document.file_size || 0, name };
  }
  if (msg.audio) {
    const ext = msg.audio.mime_type?.includes("mpeg") ? ".mp3" : ".ogg";
    return { fileId: msg.audio.file_id, type: "audio", ext, size: msg.audio.file_size || 0 };
  }
  return null;
}

// ─── Build a unique filename ──────────────────────────────────────────────────
function buildFilename(msg, media) {
  const ts  = msg.forward_date || msg.date || Math.floor(Date.now() / 1000);
  const id  = msg.message_id || Date.now();
  if (media.name) return `${ts}_${id}_${media.name}`;
  const icons = { photo: "photo", video: "video", animation: "anim", document: "doc", audio: "audio" };
  return `${ts}_${id}_${icons[media.type] || "file"}${media.ext}`;
}

// ─── Main ─────────────────────────────────────────────────────────────────────
async function main() {
  console.log("╔══════════════════════════════════════════════╗");
  console.log("║   Telegram Bot File Downloader               ║");
  console.log("║   Mode: Bot API (polling)                    ║");
  console.log("╚══════════════════════════════════════════════╝\n");

  if (!BOT_TOKEN) { console.error("❌  BOT_TOKEN must be set in .env"); process.exit(1); }

  ensureDir(DOWNLOAD_DIR);
  console.log(`📁 Saving files to: ${path.resolve(DOWNLOAD_DIR)}\n`);

  const bot = new TelegramBot(BOT_TOKEN, { polling: true });

  // Get bot info
  const me = await bot.getMe();
  console.log(`✅ Bot started: @${me.username}`);
  console.log(`\n📌 Instructions:`);
  console.log(`   • Forward messages/media from your channel to @${me.username}`);
  console.log(`   • Files are auto-downloaded to: ${path.resolve(DOWNLOAD_DIR)}`);
  console.log(`   • Press Ctrl+C to stop\n`);
  console.log("─".repeat(50));

  let totalDownloaded = 0;

  bot.on("message", async (msg) => {
    const from = msg.chat?.username || msg.chat?.first_name || `ID:${msg.chat?.id}`;
    const media = extractMedia(msg);

    if (!media) {
      // Non-media message — just acknowledge
      if (msg.text && !msg.text.startsWith("/")) {
        console.log(`\n💬 Text from ${from}: "${msg.text.slice(0, 60)}"`);
        await bot.sendMessage(msg.chat.id, "ℹ️ Send or forward media files (photos, videos, documents) to download them.");
      }
      return;
    }

    const filename = buildFilename(msg, media);
    const destPath = path.join(DOWNLOAD_DIR, filename);

    if (fs.existsSync(destPath)) {
      console.log(`\n⏭  Already exists: ${filename}`);
      await bot.sendMessage(msg.chat.id, `⏭ Already downloaded: ${filename}`);
      return;
    }

    const sizeStr  = media.size > 0 ? ` (${formatBytes(media.size)})` : "";
    const icon     = { photo: "🖼️ ", video: "🎬", animation: "📄", document: "📄", audio: "🎵" }[media.type] || "📄";
    process.stdout.write(`\n${icon} Downloading: ${filename}${sizeStr} …`);

    try {
      await downloadFromTelegram(bot, media.fileId, destPath);
      const actualSize = fs.statSync(destPath).size;
      totalDownloaded++;
      process.stdout.write(` ✅ (${formatBytes(actualSize)})\n`);
      await bot.sendMessage(msg.chat.id, `✅ Downloaded: ${filename} (${formatBytes(actualSize)})\nTotal this session: ${totalDownloaded}`);
    } catch (err) {
      process.stdout.write(` ❌ ${err.message}\n`);
      await bot.sendMessage(msg.chat.id, `❌ Failed: ${err.message}`);
    }
  });

  // Handle /start command
  bot.onText(/\/start/, async (msg) => {
    await bot.sendMessage(msg.chat.id,
      `👋 Hello! I'm a file downloader bot.\n\n` +
      `📌 *How to use:*\n` +
      `1. Forward any media from your channel to me\n` +
      `2. I'll download it to your server\n\n` +
      `📁 Files are saved to:\n\`${path.resolve(DOWNLOAD_DIR)}\``,
      { parse_mode: "Markdown" }
    );
  });

  // Handle /stats command
  bot.onText(/\/stats/, async (msg) => {
    const files = fs.existsSync(DOWNLOAD_DIR) ? fs.readdirSync(DOWNLOAD_DIR).length : 0;
    await bot.sendMessage(msg.chat.id,
      `📊 *Session Stats*\n` +
      `• Downloaded this session: ${totalDownloaded}\n` +
      `• Total files in folder: ${files}\n` +
      `• Save path: \`${path.resolve(DOWNLOAD_DIR)}\``,
      { parse_mode: "Markdown" }
    );
  });

  bot.on("polling_error", (err) => console.error("\n⚠️  Polling error:", err.message));

  // Graceful shutdown
  process.on("SIGINT", async () => {
    console.log(`\n\n🛑 Stopping… Total downloaded this session: ${totalDownloaded}`);
    await bot.stopPolling();
    process.exit(0);
  });
}

main().catch((err) => { console.error("\n💥 Fatal error:", err.message); process.exit(1); });
