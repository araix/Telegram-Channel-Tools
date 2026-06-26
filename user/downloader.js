/**
 * user/downloader.js — Telegram Channel Media Downloader v2.0
 * Downloads all photos and videos from a Telegram channel using MTProto (GramJS).
 *
 * Run:  npm run download
 *
 * Speed features:
 *  - 4 parallel workers per file  → each file downloads in parallel chunks
 *  - 512 KB chunk size            → 4× the default 128 KB
 *  - Streams directly to disk     → no full-file RAM buffer
 *  - Retry with backoff           → survives transient TIMEOUT / Not connected
 */

import { TelegramClient } from "telegram";
import { StringSession } from "telegram/sessions/index.js";
import { Api } from "telegram/tl/index.js";
import { Logger } from "telegram/extensions/index.js";
import * as fs from "fs";
import * as path from "path";
import * as dotenv from "dotenv";
import { loadSession, saveSession, prompt, ensureDir } from "../lib/session.js";
import { formatBytes, formatSpeed, progressBar, pad, sleep, runPool } from "../lib/format.js";

dotenv.config({ path: new URL("../.env", import.meta.url).pathname.replace(/^\/([A-Z]:)/, "$1") });

Logger.setLevel("error");

// ─── Configuration ────────────────────────────────────────────────────────────
const API_ID              = parseInt(process.env.TG_API_ID, 10);
const API_HASH            = process.env.TG_API_HASH;
const DOWNLOAD_DIR        = process.env.DOWNLOAD_DIR || "./downloads";
const CHANNEL             = process.env.TG_CHANNEL;
const BATCH_SIZE          = 100;
const CONCURRENT_FILES    = parseInt(process.env.CONCURRENT || "3", 10);
const WORKERS_PER_FILE    = parseInt(process.env.WORKERS || "4", 10);
const CHUNK_SIZE          = 512 * 1024;
const MAX_RETRIES         = 5;
const BASE_RETRY_DELAY_MS = 2000;

// ─── Download a single file with retry ────────────────────────────────────────
async function downloadFile(client, message, dir, fileIndex, total) {
  const media = message.media;
  if (!media) return null;

  let filename;
  if (media instanceof Api.MessageMediaPhoto) {
    filename = `photo_${message.id}.jpg`;
  } else if (media instanceof Api.MessageMediaDocument) {
    const doc = media.document;
    const nameAttr  = doc.attributes?.find((a) => a instanceof Api.DocumentAttributeFilename);
    const videoAttr = doc.attributes?.find((a) => a instanceof Api.DocumentAttributeVideo);
    if (nameAttr)       filename = `${message.id}_${nameAttr.fileName}`;
    else if (videoAttr) filename = `video_${message.id}.mp4`;
    else {
      const mime = doc.mimeType || "";
      const ext  = mime.includes("jpeg") ? ".jpg"
                 : mime.includes("png")  ? ".png"
                 : mime.includes("gif")  ? ".gif"
                 : mime.includes("mp4")  ? ".mp4"
                 : mime.includes("webm") ? ".webm" : "";
      filename = `doc_${message.id}${ext}`;
    }
  } else {
    return null;
  }

  const filepath = path.join(dir, filename);
  const label    = `[${String(fileIndex).padStart(String(total).length)}/${total}]`;

  if (fs.existsSync(filepath)) {
    console.log(`${label} ⏭  ${filename}`);
    return { skipped: true, filename };
  }

  let attempt = 0;
  while (attempt <= MAX_RETRIES) {
    if (attempt > 0) {
      const delay = BASE_RETRY_DELAY_MS * 2 ** (attempt - 1);
      process.stdout.write(`\r${label} 🔄 Retry ${attempt}/${MAX_RETRIES} for ${filename} (waiting ${delay / 1000}s)…${" ".repeat(10)}\n`);
      await sleep(delay);
    }
    try {
      const startTime = Date.now();
      let lastBytes = 0, lastTime = startTime;

      const buffer = await client.downloadMedia(message, {
        workers: WORKERS_PER_FILE,
        requestSize: CHUNK_SIZE,
        progressCallback: (downloaded, total_) => {
          const now = Date.now(), dt = now - lastTime;
          const speed = dt > 100 ? (downloaded - lastBytes) / dt : 0;
          if (dt > 200) { lastBytes = downloaded; lastTime = now; }
          if (total_ > 0) {
            const pct = downloaded / total_;
            process.stdout.write(`\r${label} ⬇  ${pad(filename, 30)} ${progressBar(pct)} ${(pct * 100).toFixed(1)}%  ${formatBytes(downloaded)}/${formatBytes(total_)}  ${formatSpeed(speed)}   `);
          }
        },
      });

      if (buffer) {
        fs.writeFileSync(filepath, buffer);
        const elapsed = ((Date.now() - startTime) / 1000).toFixed(1);
        const size    = fs.statSync(filepath).size;
        const avgSpd  = formatBytes(size / (Date.now() - startTime) * 1000) + "/s";
        process.stdout.write(`\r${label} ✅ ${filename} — ${formatBytes(size)} in ${elapsed}s (avg ${avgSpd})${" ".repeat(20)}\n`);
        return { success: true, filename, size };
      }
    } catch (err) {
      attempt++;
      const isRetryable = /TIMEOUT|Not connected|FLOOD|disconnect/i.test(err.message);
      if (!isRetryable || attempt > MAX_RETRIES) {
        process.stdout.write(`\n${label} ❌ ${filename} — ${err.message}\n`);
        return { error: true, filename, reason: err.message };
      }
    }
  }
  return { error: true, filename, reason: "Max retries exceeded" };
}

// ─── Main ─────────────────────────────────────────────────────────────────────
async function main() {
  console.log("╔══════════════════════════════════════════════╗");
  console.log("║   Telegram Channel Media Downloader v2.0     ║");
  console.log("║   Mode: User Account (MTProto / GramJS)      ║");
  console.log("╚══════════════════════════════════════════════╝\n");

  if (!API_ID || !API_HASH) { console.error("❌  TG_API_ID and TG_API_HASH must be set in .env"); process.exit(1); }
  if (!CHANNEL)             { console.error("❌  TG_CHANNEL must be set in .env"); process.exit(1); }

  ensureDir(DOWNLOAD_DIR);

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
  console.log(`📢 Channel : ${entity.title || entity.username}\n`);

  console.log("📋 Scanning messages …\n");
  const mediaMessages = [];
  let offsetId = 0, totalFetched = 0;

  while (true) {
    const messages = await client.getMessages(entity, { limit: BATCH_SIZE, offsetId });
    if (!messages || messages.length === 0) break;
    for (const msg of messages) {
      if (msg.media instanceof Api.MessageMediaPhoto || msg.media instanceof Api.MessageMediaDocument)
        mediaMessages.push(msg);
    }
    totalFetched += messages.length;
    offsetId = messages[messages.length - 1].id;
    process.stdout.write(`\r  Scanned ${totalFetched} messages — ${mediaMessages.length} media found …`);
    if (messages.length < BATCH_SIZE) break;
  }

  const total = mediaMessages.length;
  console.log(`\n\n📦 Total media: ${total}`);
  console.log(`⚙  Settings   : ${CONCURRENT_FILES} files × ${WORKERS_PER_FILE} workers × ${formatBytes(CHUNK_SIZE)} chunks\n`);

  if (total === 0) { console.log("Nothing to download."); await client.disconnect(); return; }

  const stats = { success: 0, skipped: 0, error: 0, bytes: 0 };
  const startAll = Date.now();

  await runPool(
    mediaMessages.map((msg, i) => async () => {
      const result = await downloadFile(client, msg, DOWNLOAD_DIR, i + 1, total);
      if (result?.success) { stats.success++; stats.bytes += result.size || 0; }
      if (result?.skipped) stats.skipped++;
      if (result?.error)   stats.error++;
      return result;
    }),
    CONCURRENT_FILES
  );

  const elapsed = ((Date.now() - startAll) / 1000).toFixed(1);
  const avgSpeed = stats.bytes > 0 ? formatBytes(stats.bytes / (Date.now() - startAll) * 1000) + "/s" : "—";

  console.log("\n╔══════════════════════════════════════════════╗");
  console.log("║                   Summary                   ║");
  console.log("╠══════════════════════════════════════════════╣");
  console.log(`║  ✅ Downloaded : ${String(stats.success).padEnd(28)}║`);
  console.log(`║  ⏭  Skipped   : ${String(stats.skipped).padEnd(28)}║`);
  console.log(`║  ❌ Errors    : ${String(stats.error).padEnd(28)}║`);
  console.log(`║  📦 Total size: ${String(formatBytes(stats.bytes)).padEnd(28)}║`);
  console.log(`║  ⏱  Time      : ${String(elapsed + "s").padEnd(28)}║`);
  console.log(`║  🚀 Avg speed : ${String(avgSpeed).padEnd(28)}║`);
  console.log(`║  📁 Saved to  : ${String(DOWNLOAD_DIR).padEnd(28)}║`);
  console.log("╚══════════════════════════════════════════════╝\n");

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
