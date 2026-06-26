/**
 * bot/bot-delete.js — Telegram Bot Message Deleter
 * Deletes messages from a Telegram channel using the Bot API.
 *
 * The bot must be an admin of the channel with "Delete Messages" permission.
 *
 * How message IDs are obtained:
 *   - Automatically scans a range of recent message IDs (tries IDs 1 → MAX_SCAN_ID)
 *   - Or provide a specific ID range via CLI:  node bot/bot-delete.js 100 500
 *
 * Run:  npm run bot:delete
 * Run:  npm run bot:delete -- 1 1000    (delete IDs 1 to 1000)
 */

import TelegramBot from "node-telegram-bot-api";
import * as readline from "readline";
import * as dotenv from "dotenv";
import { sleep } from "../lib/format.js";

dotenv.config({ path: new URL("../.env", import.meta.url).pathname.replace(/^\/([A-Z]:)/, "$1") });

// ─── Configuration ────────────────────────────────────────────────────────────
const BOT_TOKEN   = process.env.BOT_TOKEN;
const CHANNEL     = process.env.BOT_CHANNEL || process.env.TG_CHANNEL;
const START_ID    = parseInt(process.argv[2] || "1", 10);
const END_ID      = parseInt(process.argv[3] || "0", 10);   // 0 = auto-detect
const BATCH_DELAY = 100; // ms between deletes to respect rate limits

async function prompt(question) {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  return new Promise((resolve) => rl.question(question, (ans) => { rl.close(); resolve(ans); }));
}

// ─── Try deleting a single message, returns true if deleted ──────────────────
async function tryDelete(bot, chatId, msgId) {
  try {
    await bot.deleteMessage(chatId, msgId);
    return true;
  } catch (err) {
    // "message to delete not found" is expected for gaps — silently skip
    if (/not found|message_id_invalid/i.test(err.message)) return false;
    // Rate limit
    const floodMatch = err.message?.match(/retry after (\d+)/i);
    if (floodMatch) {
      const wait = parseInt(floodMatch[1], 10);
      process.stdout.write(`\n⏳ Rate limit: sleeping ${wait}s …\n`);
      await sleep(wait * 1000);
      return tryDelete(bot, chatId, msgId); // retry
    }
    return false;
  }
}

// ─── Auto-detect the latest message ID ───────────────────────────────────────
async function detectLatestId(bot, chatId) {
  process.stdout.write("🔍 Auto-detecting latest message ID …");
  // Send a temp message to get the current message ID, then delete it immediately
  try {
    const msg = await bot.sendMessage(chatId, "🔍 Scanning…");
    await bot.deleteMessage(chatId, msg.message_id);
    process.stdout.write(` found ID ${msg.message_id}\n`);
    return msg.message_id;
  } catch {
    process.stdout.write(" failed. Using fallback range 1–5000\n");
    return 5000;
  }
}

// ─── Main ─────────────────────────────────────────────────────────────────────
async function main() {
  console.log("╔══════════════════════════════════════════════╗");
  console.log("║   Telegram Bot Message Deleter               ║");
  console.log("║   ⚠️  DESTRUCTIVE — Deletes messages         ║");
  console.log("║   Mode: Bot API                              ║");
  console.log("╚══════════════════════════════════════════════╝\n");

  if (!BOT_TOKEN) { console.error("❌  BOT_TOKEN must be set in .env"); process.exit(1); }
  if (!CHANNEL)   { console.error("❌  BOT_CHANNEL (or TG_CHANNEL) must be set in .env"); process.exit(1); }

  const bot = new TelegramBot(BOT_TOKEN);

  // Verify channel access
  let chat;
  try {
    chat = await bot.getChat(CHANNEL);
    console.log(`✅ Bot connected. Channel: ${chat.title || chat.username}`);
    console.log(`   Channel ID: ${chat.id}\n`);
  } catch (err) {
    console.error(`❌  Cannot access channel "${CHANNEL}": ${err.message}`);
    console.error("   Make sure the bot is admin with Delete Messages permission.");
    process.exit(1);
  }

  const chatId = chat.id;

  // Determine ID range
  const fromId = START_ID;
  const toId   = END_ID > 0 ? END_ID : await detectLatestId(bot, chatId);

  if (fromId > toId) {
    console.error(`❌  Invalid range: ${fromId} → ${toId}`);
    process.exit(1);
  }

  const totalIds = toId - fromId + 1;
  console.log(`📋 Will attempt to delete message IDs ${fromId} → ${toId} (${totalIds} IDs)\n`);
  console.log("   Note: gaps in IDs (service messages etc.) are silently skipped.\n");

  const confirm = await prompt(
    `⚠️  Delete messages ${fromId}–${toId} from "${chat.title || CHANNEL}"?\n` +
    `   This action is IRREVERSIBLE.\n\n` +
    `   Type "YES" to confirm: `
  );
  if (confirm.trim() !== "YES") { console.log("\n❌ Aborted."); return; }

  console.log("\n🗑️  Deleting …\n");

  let deleted = 0, skipped = 0;

  for (let id = fromId; id <= toId; id++) {
    const ok = await tryDelete(bot, chatId, id);
    if (ok) deleted++;
    else    skipped++;

    const done = id - fromId + 1;
    const pct  = (done / totalIds * 100).toFixed(1);
    process.stdout.write(`\r  Progress: ${done}/${totalIds} (${pct}%) — ✅ ${deleted} deleted, ⏭  ${skipped} not found`);

    await sleep(BATCH_DELAY);
  }

  console.log("\n\n╔══════════════════════════════════════════════╗");
  console.log("║                   Summary                    ║");
  console.log("╠══════════════════════════════════════════════╣");
  console.log(`║  📢 Channel   : ${String(chat.title || CHANNEL).slice(0, 27).padEnd(27)}║`);
  console.log(`║  🔢 ID Range  : ${String(`${fromId} → ${toId}`).padEnd(27)}║`);
  console.log(`║  ✅ Deleted   : ${String(deleted).padEnd(27)}║`);
  console.log(`║  ⏭  Not found: ${String(skipped).padEnd(27)}║`);
  console.log("╚══════════════════════════════════════════════╝\n");
}

main().catch((err) => { console.error("\n💥 Fatal error:", err.message); process.exit(1); });
