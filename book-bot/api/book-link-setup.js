const { createHmac, timingSafeEqual } = require("node:crypto");

const webhookHosts = new Set([
  "english-through-books.vercel.app",
  "english-through-books-sntswetlanas-projects.vercel.app",
  "english-through-books-git-main-sntswetlanas-projects.vercel.app",
  "english-through-books-1tf5pbxsc-sntswetlanas-projects.vercel.app"
]);
const defaultWebhook = "https://english-through-books.vercel.app/api/bot";

function authorized(req) {
  const [expires, expected] = (process.env.BOOK_LINK_SETUP_KEY || "").split(":");
  const actual = req.headers?.["x-book-link-setup-key"];
  if (process.env.VERCEL_ENV !== "preview" || !(Date.now() < Number(expires)) ||
      !/^[a-f0-9]{64}$/.test(expected || "") || !/^[a-f0-9]{64}$/.test(actual || "")) return false;
  return timingSafeEqual(Buffer.from(expected), Buffer.from(actual));
}

async function telegram(method, body) {
  const res = await fetch(`https://api.telegram.org/bot${process.env.BOT_TOKEN}/${method}`, {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify(body || {}), signal: AbortSignal.timeout(7500)
  });
  const data = await res.json();
  if (!data.ok) throw new Error(`Telegram rejected ${method} (${data.error_code || res.status})`);
  return data.result;
}

module.exports = async function handler(req, res) {
  res.setHeader("Cache-Control", "private, no-store");
  if (req.method !== "POST" || !authorized(req)) return res.status(404).json({ ok: false });

  const { mode, studentId, webhookSecret } = req.body || {};
  if (mode !== "inspect" && (mode !== "enable" || !/^[1-9]\d{0,15}$/.test(studentId || "") ||
      !/^[a-f0-9]{64}$/.test(webhookSecret || ""))) {
    return res.status(400).json({ ok: false });
  }
  try {
    const [me, hook] = await Promise.all([telegram("getMe"), telegram("getWebhookInfo")]);
    const previous = new URL(hook.url || defaultWebhook);
    if (previous.protocol !== "https:" || !webhookHosts.has(previous.hostname) ||
        previous.pathname !== "/api/bot" || previous.search || previous.hash ||
        previous.username || previous.password || previous.port || hook.has_custom_certificate) {
      return res.status(409).json({ ok: false, reason: "The existing webhook needs manual review." });
    }

    if (mode === "inspect") {
      return res.status(200).json({ ok: true, username: me.username, webhook: hook.url || null });
    }

    await telegram("setWebhook", {
      url: defaultWebhook,
      secret_token: webhookSecret,
      drop_pending_updates: false,
      ...(hook.max_connections ? { max_connections: hook.max_connections } : {}),
      ...(Array.isArray(hook.allowed_updates) ? { allowed_updates: hook.allowed_updates } : {})
    });
    const after = await telegram("getWebhookInfo");
    if (after.url !== defaultWebhook) return res.status(502).json({ ok: false, reason: "Webhook address did not verify." });

    const signature = createHmac("sha256", process.env.BOT_TOKEN)
      .update(JSON.stringify(["book-bot", "book", String(studentId), "Narnia"]))
      .digest().subarray(0, 12).toString("base64url");
    return res.status(200).json({ ok: true, link: `https://t.me/${me.username}?start=b_Narnia_${signature}` });
  } catch {
    return res.status(502).json({ ok: false, reason: "Telegram setup could not be verified." });
  }
};