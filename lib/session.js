/**
 * lib/session.js
 * Shared helpers for MTProto session management and CLI prompts.
 */

import * as fs from "fs";
import * as readline from "readline";
import * as path from "path";

// Session file lives at project root regardless of where the script is
const SESSION_FILE = new URL("../.session", import.meta.url).pathname.replace(/^\/([A-Z]:)/, "$1");

export function loadSession() {
  try { return fs.readFileSync(SESSION_FILE, "utf8").trim(); }
  catch { return ""; }
}

export function saveSession(s) {
  fs.writeFileSync(SESSION_FILE, s, "utf8");
}

export async function prompt(question) {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  return new Promise((resolve) => rl.question(question, (ans) => { rl.close(); resolve(ans); }));
}

export function ensureDir(dir) {
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
}
