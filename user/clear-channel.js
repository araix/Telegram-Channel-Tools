/**
 * user/clear-channel.js — Telegram Channel Content Clearer
 * Deletes ALL messages from a Telegram channel using MTProto (GramJS).
 *
 * ⚠️  DESTRUCTIVE and IRREVERSIBLE. Use with caution.
 *
 * Run:  npm run clear
 */

import { TelegramClient } from "telegram";
import { StringSession } from "telegram/sessions/index.js";
import { Api } from "telegram/tl/index.js";
import { Logger } from "telegram/extensions/index.js";
import * as dotenv from "dotenv";
import { loadSession, saveSession, prompt } from "../lib/session.js";
import { sleep } from "../lib/format.js";

dotenv.config({ path: new URL("../.env", import.meta.url).pathname.replace(/^\/([A-Z]:)/, "$1") });

Logger.setLevel("error");

// ─── Configuration ────────────────────────────────────────────────────────────
const API_ID     = parseInt(process.env.TG_API_ID, 10);
const API_HASH   = process.env.TG_API_HASH;
const CHANNEL    = process.env.TG_CHANNEL;
const BATCH_SIZE = 100;

// ─── Main ─────────────────────────────────────────────────────────────────────
async function main() {
  console.log("╔══════════════════════════════════════════════╗");
  console.log("║   Telegram Channel Content Clearer           ║");
  console.log("║   ⚠️  DESTRUCTIVE — Deletes ALL messages     ║");
  console.log("║   Mode: User Account (MTProto / GramJS)      ║");
  console.log("╚══════════════════════════════════════════════╝\n");

  if (!API_ID || !API_HASH) { console.error("❌  TG_API_ID and TG_API_HASH must be set in .env"); process.exit(1); }
  if (!CHANNEL)             { console.error("❌  TG_CHANNEL must be set in .env"); process.exit(1); }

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

  // ── Scan all message IDs ─────────────────────────────────────────────────
  console.log("📋 Scanning messages …");
  const allMessageIds = [];
  let offsetId = 0;

  while (true) {
    const messages = await client.getMessages(entity, { limit: BATCH_SIZE, offsetId });
    if (!messages || messages.length === 0) break;
    for (const msg of messages) allMessageIds.push(msg.id);
    offsetId = messages[messages.length - 1].id;
    process.stdout.write(`\r  Found ${allMessageIds.length} messages …`);
    if (messages.length < BATCH_SIZE) break;
  }

  const total = allMessageIds.length;
  console.log(`\n\n📦 Total messages found: ${total}\n`);

  if (total === 0) { console.log("✅ Channel is already empty. Nothing to delete."); await client.disconnect(); return; }

  const confirm = await prompt(
    `⚠️  You are about to DELETE ALL ${total} messages from "${channelName}".\n` +
    `   This action is IRREVERSIBLE.\n\n` +
    `   Type "YES" to confirm: `
  );
  if (confirm.trim() !== "YES") { console.log("\n❌ Aborted. No messages were deleted."); await client.disconnect(); return; }

  console.log("\n🗑️  Deleting messages …\n");

  let deleted = 0, errors = 0;

  for (let i = 0; i < allMessageIds.length; i += BATCH_SIZE) {
    const batch = allMessageIds.slice(i, i + BATCH_SIZE);
    try {
      await client.invoke(new Api.channels.DeleteMessages({ channel: entity, id: batch }));
      deleted += batch.length;
    } catch (err) {
      if (err.message?.includes("FLOOD_WAIT")) {
        const waitSeconds = parseInt(err.message.match(/\d+/)?.[0] || "10", 10);
        console.log(`\n⏳ Flood wait: sleeping ${waitSeconds}s …`);
        await sleep(waitSeconds * 1000);
        try {
          await client.invoke(new Api.channels.DeleteMessages({ channel: entity, id: batch }));
          deleted += batch.length;
        } catch (retryErr) {
          console.error(`\n❌ Failed batch: ${retryErr.message}`);
          errors += batch.length;
        }
      } else {
        console.error(`\n❌ Failed batch: ${err.message}`);
        errors += batch.length;
      }
    }
    const pct = ((deleted + errors) / total * 100).toFixed(1);
    process.stdout.write(`\r  Progress: ${deleted + errors}/${total} (${pct}%) — ✅ ${deleted} deleted, ❌ ${errors} errors`);
    await sleep(500);
  }

  console.log("\n\n╔══════════════════════════════════════════════╗");
  console.log("║                   Summary                    ║");
  console.log("╠══════════════════════════════════════════════╣");
  console.log(`║  📢 Channel  : ${channelName.padEnd(29)}║`);
  console.log(`║  ✅ Deleted  : ${String(deleted).padEnd(29)}║`);
  console.log(`║  ❌ Errors   : ${String(errors).padEnd(29)}║`);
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
