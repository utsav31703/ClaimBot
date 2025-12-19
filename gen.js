import { TelegramClient } from "telegram";
import { StringSession } from "telegram/sessions/index.js";
import input from "input";

const apiId = 20755007;
const apiHash = "d8cac14157a1694bd0c64c23a81dd9d6";

const client = new TelegramClient(new StringSession(""), apiId, apiHash, {
  connectionRetries: 5,
});

(async () => {
  console.log("📱 Starting session generator...");
  await client.start({
    phoneNumber: async () => await input.text("Enter your phone number: "),
    password: async () => await input.text("Enter your 2FA password (if any): "),
    phoneCode: async () => await input.text("Enter the code sent by Telegram: "),
    onError: (err) => console.log("❌ Error:", err),
  });

  console.log("✅ Logged in successfully!");
  console.log("🔑 Your SESSION string (copy this into .env):");
  console.log(client.session.save());
  process.exit(0);
})();
