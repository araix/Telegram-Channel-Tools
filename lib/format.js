/**
 * lib/format.js
 * Shared formatting helpers: bytes, speed, progress bar, sleep.
 */

export function formatBytes(bytes) {
  if (!bytes || bytes === 0) return "0 B";
  const k = 1024;
  const sizes = ["B", "KB", "MB", "GB"];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return `${(bytes / k ** i).toFixed(2)} ${sizes[i]}`;
}

export function formatSpeed(bytesPerMs) {
  return formatBytes(bytesPerMs * 1000) + "/s";
}

export function progressBar(pct, width = 28) {
  const filled = Math.round(width * pct);
  return "[" + "█".repeat(filled) + "░".repeat(width - filled) + "]";
}

export function pad(str, len) { return String(str).slice(0, len).padEnd(len); }

export function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }

export async function runPool(tasks, limit) {
  const results = [];
  const active  = new Set();
  for (const task of tasks) {
    const p = task().then((r) => { active.delete(p); return r; });
    active.add(p);
    results.push(p);
    if (active.size >= limit) await Promise.race(active);
  }
  return Promise.all(results);
}
