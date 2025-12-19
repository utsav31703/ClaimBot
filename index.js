import dotenv from "dotenv";
dotenv.config();

import fs from "fs";
import { exec } from "child_process";
import { TelegramClient } from "telegram";
import { StringSession } from "telegram/sessions/index.js";
import { NewMessage } from "telegram/events/index.js";
import { Telegraf } from "telegraf";
import input from "input";

// ===== ENVIRONMENT =====
const apiId = Number(process.env.API_ID);
const apiHash = process.env.API_HASH;
let session = new StringSession(process.env.SESSION || "");
const TARGET_CHAT = process.env.TARGET_CHAT;
const BOT_TOKEN = process.env.BOT_TOKEN;
const OWNER_ID = Number(process.env.OWNER_ID);

if (!apiId || !apiHash || !BOT_TOKEN || !OWNER_ID || !TARGET_CHAT)
  throw new Error("❌ Missing required environment variables.");

// ===== STATE =====
let claimEnabled = true;
let safeMode = false; // toggle to reduce speed if needed
let benchmark = {
  totalClaims: 0,
  totalTime: 0,
  floodWaits: 0,
  startTime: Date.now(),
};

// ===== LOGGING =====
function logToFile(message) {
  const file = "bot.log";
  const line = `[${new Date().toISOString()}] ${message}\n`;
  fs.appendFileSync(file, line);
  try {
    const logs = fs.readFileSync(file, "utf8").trim().split("\n");
    fs.writeFileSync(file, logs.slice(-10).join("\n") + "\n");
  } catch {}
  console.log(message);
}

// ===== OWNER CHECK =====
const onlyOwner = (ctx, next) => {
  if (ctx.from.id !== OWNER_ID) return ctx.reply("🚫 Unauthorized access.");
  return next();
};

// ===== MAIN FUNCTION =====
(async () => {
  logToFile("🚀 Starting Telegram Claim Bot...");

  let client;

  try {
    client = new TelegramClient(session, apiId, apiHash, {
      connectionRetries: 5,
    });
    await client.connect();
    logToFile("✅ Existing session is valid!");
  } catch (e) {
    logToFile("⚠️ Invalid or missing session. Starting login process...");
    client = new TelegramClient(new StringSession(""), apiId, apiHash, {
      connectionRetries: 5,
    });

    await client.start({
      phoneNumber: async () => await input.text("Enter your phone number: "),
      password: async () => await input.text("Enter your 2FA password (if any): "),
      phoneCode: async () => await input.text("Enter the code sent by Telegram: "),
      onError: (err) => console.log("❌ Error:", err),
    });

    console.log("✅ Logged in successfully!");
    console.log("🔑 Your SESSION string (copy this into .env):");
    console.log(client.session.save());
  }

  logToFile("✅ Logged in successfully!");
  logToFile("🗝️ Save this SESSION=" + client.session.save());
  logToFile(`⚡ Listening for orders in chat: ${TARGET_CHAT}`);

  // ===== CLAIM ENGINE =====
  const queue = [];
  let activeClaims = 0;
  const MAX_CONCURRENT = 5;
  const seen = new Set();
  const cap = 1000;

  async function processQueue() {
    if (activeClaims >= MAX_CONCURRENT || queue.length === 0) return;

    const jobs = queue.splice(0, MAX_CONCURRENT);
    activeClaims += jobs.length;

    await Promise.all(
      jobs.map(async ({ msg }) => {
        try {
          const markup = msg.replyMarkup;
          if (!markup?.rows) return;

          const claimButton = markup.rows
            .flatMap((r) => r.buttons)
            .find(
              (b) =>
                b.text?.toLowerCase().includes("claim") ||
                b.text?.includes("✅")
            );

          if (claimButton) {
            const start = Date.now();

            // ⏱ Random delay in safe mode
            if (safeMode)
              await new Promise((r) =>
                setTimeout(r, 150 + Math.random() * 200)
              );

            await msg.click(claimButton);
            const elapsed = Date.now() - start;

            benchmark.totalClaims++;
            benchmark.totalTime += elapsed;
            seen.add(msg.id);
            if (seen.size > cap) seen.delete(seen.keys().next().value);

            logToFile(
              `✅ Claimed in ${elapsed} ms | ${new Date().toLocaleTimeString()}`
            );
          }
        } catch (err) {
          const errMsg = String(err);
          if (errMsg.includes("FLOOD_WAIT")) {
            benchmark.floodWaits++;
            const waitSec = parseInt(errMsg.match(/\d+/)?.[0] || "3");
            logToFile(`⏱️ Flood wait ${waitSec}s — requeueing`);
            queue.push({ msg });
          } else {
            logToFile(`⚠️ Claim error: ${errMsg}`);
          }
        }
      })
    );

    activeClaims -= jobs.length;
    if (queue.length > 0) queueMicrotask(processQueue);
  }

  // ===== EVENT HANDLER =====
  client.addEventHandler(
    async (event) => {
      try {
        if (!claimEnabled) return;
        const msg = event.message;
        if (!msg?.message || seen.has(msg.id)) return;

        const text = msg.message.toLowerCase();
        if (!text.includes("order coming") && !/id:\s*\d+/.test(text)) return;

        seen.add(msg.id);
        queue.push({ msg });
        processQueue();

        if (queue.length > 500) queue.splice(0, 100);
      } catch (err) {
        logToFile(`⚠️ Event error: ${err.message}`);
      }
    },
    new NewMessage({ chats: [TARGET_CHAT] })
  );

  // ===== TELEGRAM CONTROL BOT =====
  const bot = new Telegraf(BOT_TOKEN);

  // Lowercase normalization
  bot.use((ctx, next) => {
    if (ctx.message?.text) ctx.message.text = ctx.message.text.toLowerCase();
    return next();
  });

  // 🔹 /start
  bot.start(onlyOwner, (ctx) => {
    ctx.reply(
      `🤖 *Claim Bot Controller*\n\n` +
        `🟢 /on — Enable auto-claim\n` +
        `🔴 /off — Disable auto-claim\n` +
        `💤 /safemode — Toggle safe mode\n` +
        `📊 /stats — View performance\n` +
        `ℹ️ /status — Show status\n` +
        `🏓 /ping — Check bot health\n` +
        `📄 /logfile — Show last logs\n` +
        `♻️ /restart — Restart bot\n` +
        `❓ /help — Show command list`,
      { parse_mode: "Markdown" }
    );
  });

  // 🔹 /help
  bot.command("help", onlyOwner, (ctx) => {
    ctx.reply(
      `🧾 *Commands*\n\n` +
        `🟢 /on — Turn ON auto-claim\n` +
        `🔴 /off — Turn OFF auto-claim\n` +
        `💤 /safemode — Toggle Safe Mode\n` +
        `📊 /stats — Claim performance\n` +
        `ℹ️ /status — ON/OFF & mode\n` +
        `🏓 /ping — Bot heartbeat\n` +
        `📄 /logfile — Show logs\n` +
        `♻️ /restart — Restart PM2 bot`,
      { parse_mode: "Markdown" }
    );
  });

  // 🔹 /on
  bot.command("on", onlyOwner, (ctx) => {
    if (claimEnabled) return ctx.reply("✅ Already ON.");
    claimEnabled = true;
    ctx.reply("🟢 Auto-Claim Enabled!");
  });

  // 🔹 /off
  bot.command("off", onlyOwner, (ctx) => {
    if (!claimEnabled) return ctx.reply("⚠️ Already OFF.");
    claimEnabled = false;
    ctx.reply("🔴 Auto-Claim Disabled.");
  });

  // 🔹 /safemode
  bot.command("safemode", onlyOwner, (ctx) => {
    safeMode = !safeMode;
    ctx.reply(
      safeMode
        ? "🛡️ Safe Mode Enabled — slower but safer."
        : "⚡ Fast Mode Enabled — maximum speed."
    );
  });

  // 🔹 /status
  bot.command("status", onlyOwner, (ctx) => {
    ctx.reply(
      `📊 *Status*\n` +
        `Auto-Claim: ${claimEnabled ? "🟢 ON" : "🔴 OFF"}\n` +
        `Mode: ${safeMode ? "🛡️ Safe" : "⚡ Fast"}\n` +
        `Claims: ${benchmark.totalClaims}\n` +
        `Flood Waits: ${benchmark.floodWaits}`,
      { parse_mode: "Markdown" }
    );
  });

  // 🔹 /stats
  bot.command("stats", onlyOwner, (ctx) => {
    const avg =
      benchmark.totalClaims > 0
        ? (benchmark.totalTime / benchmark.totalClaims).toFixed(2)
        : 0;
    const uptime = ((Date.now() - benchmark.startTime) / 60000).toFixed(1);

    ctx.reply(
      `📈 *Claim Bot Stats*\n\n` +
        `✅ Total Claims: ${benchmark.totalClaims}\n` +
        `⚡ Avg Claim Time: ${avg} ms\n` +
        `🚫 Flood Waits: ${benchmark.floodWaits}\n` +
        `⏱ Uptime: ${uptime} min\n` +
        `Mode: ${safeMode ? "🛡️ Safe" : "⚡ Fast"}`,
      { parse_mode: "Markdown" }
    );
  });

  // 🔹 /ping
  bot.command("ping", onlyOwner, (ctx) =>
    ctx.reply("🏓 Pong! Bot is alive & connected.")
  );

  // 🔹 /logfile
  bot.command("logfile", onlyOwner, (ctx) => {
    try {
      const content = fs.readFileSync("bot.log", "utf8");
      ctx.reply(`📝 Recent logs:\n\n${content.slice(-4000)}`);
    } catch {
      ctx.reply("⚠️ Could not read bot.log");
    }
  });

  // 🔹 /restart
  bot.command("restart", onlyOwner, (ctx) => {
    exec("pm2 restart claim-bot", (err, stdout, stderr) => {
      ctx.reply(err ? `❌ Error: ${stderr}` : "♻️ Restarting Claim Bot...");
    });
  });

  // ===== LAUNCH CONTROL BOT =====
  await bot.launch({ dropPendingUpdates: true });
  logToFile("🎮 Control Bot running and ready!");

  try {
    await bot.telegram.sendMessage(
      OWNER_ID,
      "✅ Claim Bot + Controller are live and ready!"
    );
  } catch (e) {
    logToFile(`⚠️ Cannot message owner: ${e.message}`);
  }

  // ===== SAFE EXIT =====
  for (const s of ["SIGINT", "SIGTERM"])
    process.on(s, async () => {
      logToFile("🛑 Shutting down gracefully...");
      await bot.stop();
      await client.disconnect();
      process.exit(0);
    });
})();
