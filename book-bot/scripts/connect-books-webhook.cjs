"use strict";

const webhookUrl = "https://english-through-books.vercel.app/api/bot";
const expectedUsername = "englishthroughbooks_bot";

async function connect() {
  if (process.env.VERCEL_ENV !== "production") return;

  const { BOOKS_BOT_TOKEN: token, BOOKS_WEBHOOK_SECRET: secret } = process.env;
  if (!token || !secret || token === process.env.BOT_TOKEN || secret === process.env.TELEGRAM_WEBHOOK_SECRET) {
    throw new Error("Separate books bot credentials are required.");
  }

  async function telegram(method, body) {
    try {
      const response = await fetch("https://api.telegram.org/bot" + token + "/" + method, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body || {}),
        signal: AbortSignal.timeout(10000)
      });
      const value = await response.json();
      if (response.ok && value.ok) return value.result;
      throw new Error("Telegram HTTP status " + response.status);
    } catch {
      throw new Error("Telegram " + method + " did not succeed.");
    }
  }

  const identity = await telegram("getMe");
  if (identity?.username?.toLowerCase() !== expectedUsername) {
    throw new Error("BOOKS_BOT_TOKEN belongs to a different bot.");
  }

  await telegram("setWebhook", { url: webhookUrl, secret_token: secret });
  const webhook = await telegram("getWebhookInfo");
  if (webhook.url !== webhookUrl) throw new Error("Webhook URL was not confirmed.");
  console.log("EnglishThroughBooks_bot webhook confirmed.");
}

connect().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
