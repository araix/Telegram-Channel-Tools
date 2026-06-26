# 📡 Telegram Channel Tools

A set of Node.js scripts to manage Telegram channels, supporting both **User Accounts (MTProto API - no size limits)** and **Telegram Bots (Bot API)**. This suite allows you to download, upload, and delete channel content efficiently.

---

## 📁 Project Structure

The project has been reorganized into two modes of operation:

```
telegram-bot/
├── lib/                     # Shared utilities (session, formatting)
├── user/                    # User Account scripts (MTProto API - no size limits)
│   ├── downloader.js        # Download all media from a channel
│   ├── upload.js            # Upload all media from a folder
│   └── clear-channel.js     # Delete all messages from a channel
└── bot/                     # Bot API scripts (Bot API - token needed)
    ├── bot-download.js      # Save media forwarded to the bot
    ├── bot-upload.js        # Upload media via bot (max 50MB per file)
    └── bot-delete.js        # Delete messages in a range of IDs
```

---

## ✨ Features

### 👤 User Account Scripts (MTProto)
*No file size limits. Bypasses history limitations.*

* **📥 Media Downloader (`user/downloader.js` / `npm run download`)**
  - Downloads all **photos** and **videos** directly from the channel history.
  - **Parallel downloads** — multiple files + multiple chunk workers per file.
  - **512 KB chunk size** for faster throughput.
  - **Auto-resume** — tracks downloads and skips already downloaded files.
  - **Auto-reconnection** & retry with exponential backoff.
  - **Live progress bar** showing download speed and percentage.

* **📤 Media Uploader (`user/upload.js` / `npm run upload`)**
  - Uploads all **photos**, **videos**, and **GIFs** from a local folder.
  - Supports all major media extensions (`.jpg`, `.png`, `.webp`, `.mp4`, `.gif`, etc.).
  - Configurable concurrent uploads with safety confirmation (typing `YES` to start).
  - Keeps an **upload manifest** to skip already uploaded files on resume/re-run.
  - Handles rate limits and flood waits automatically.
  - Custom caption template with `{filename}` placeholder.

* **🗑️ Channel Clearer (`user/clear-channel.js` / `npm run clear`)**
  - Deletes **all messages** (text and media) from a channel.
  - Batch deletes messages (100 at a time) using high-speed API calls.
  - Safety confirmation prompt (`YES`) to avoid accidental deletion.
  - Real-time progress and error tracking.

---

### 🤖 Telegram Bot Scripts (Bot API)
*Uses standard Bot Tokens. Ideal for simple setups or lightweight bots.*

* **📥 Bot Media Downloader (`bot/bot-download.js` / `npm run bot:download`)**
  - Listens for media files forwarded/sent to the bot and downloads them to `./downloads/bot/`.
  - *Note: Since bots cannot read historical channel messages, you must forward the messages from your channel to the bot in a DM.*
  - Supports download of photos, videos, animations, and general documents.

* **📤 Bot Media Uploader (`bot/bot-upload.js` / `npm run bot:upload`)**
  - Uploads photos, videos, and files from a local directory using a bot token.
  - Handles rate limits and skips files exceeding the **50 MB Bot API file size limit**.
  - Maintains a `.bot_uploaded_manifest.json` file in the source folder to prevent duplicate uploads.

* **🗑️ Bot Message Deleter (`bot/bot-delete.js` / `npm run bot:delete`)**
  - Deletes messages in the channel by scanning IDs (default: IDs 1 to auto-detected max ID, or specific custom range).
  - The bot must be added to the channel/group as an admin with the "Delete Messages" permission.

---

## 📋 Prerequisites

- **Node.js** v18 or later
- **Telegram API credentials** (for User Account scripts) — get them from [my.telegram.org/apps](https://my.telegram.org/apps)
- **Bot Token** (for Bot scripts) — create a bot via [@BotFather](https://t.me/BotFather) and get a token.

---

## 🚀 Setup

### 1. Install dependencies

```bash
npm install
```

### 2. Configure Environment Variables

Create your `.env` file:
```bash
cp .env.example .env
```

Open `.env` and fill in the parameters:
```env
# User Account credentials (from https://my.telegram.org/apps)
TG_API_ID=your_api_id
TG_API_HASH=your_api_hash
TG_CHANNEL=@your_channel_or_invite_link

# Bot credentials (from @BotFather)
BOT_TOKEN=your_bot_token
BOT_CHANNEL=-100xxxxxxxxxx # Numeric chat ID of private channel/group or @username

# Settings
DOWNLOAD_DIR=./downloads
UPLOAD_DIR=./upload
CONCURRENT=3
WORKERS=4
```

*Note: For **private groups/channels** without a username, you must get the numeric chat ID (e.g., `-1001234567890`). You can get this by forwarding a message from the channel to [@getidsbot](https://t.me/getidsbot) or querying `https://api.telegram.org/bot<BOT_TOKEN>/getUpdates` after the bot has been added.*

---

## 📖 Usage Reference

All commands can be run via npm scripts:

| Command | Action | API / Account |
|---|---|---|
| `npm run download` | Download channel media | User Account |
| `npm run upload` | Upload folder to channel | User Account |
| `npm run clear` | Delete all channel messages | User Account |
| `npm run bot:download` | Listen and download sent/forwarded files | Bot API |
| `npm run bot:upload` | Upload folder to channel (max 50MB/file) | Bot API |
| `npm run bot:delete` | Delete messages by ID range | Bot API |

### Example CLI usage:
```bash
# Upload a custom directory via Bot
npm run bot:upload -- ./my-custom-folder

# Delete bot channel message range (from ID 1 to 500)
npm run bot:delete -- 1 500
```

---

## 🛡️ Safety & Reliability

- **Graceful Shutdowns:** All user scripts have fatal error handling to exit cleanly.
- **Session Caching:** Your login session for the user scripts is saved locally in `.session`. Keep this secure and never commit it to git.
- **Rate-limit Friendly:** Respects Telegram's API flood limits with automated delay backoffs.

---

## 📜 License

MIT
