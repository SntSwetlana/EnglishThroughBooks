const { createHmac, timingSafeEqual } = require("node:crypto");
const { getPrivateBook } = require("./library");

const HOMEWORK_URL = "https://english-through-books.vercel.app/homework/";
const BOOK_LINK_PREFIX = "b_";
const BOOK_LINK_PATTERN = /^b_([A-Za-z0-9]{1,44})_([A-Za-z0-9_-]{16})$/;
const MAX_AUTH_AGE = 24 * 60 * 60;

function constantTimeMatch(expected, received) {
  if (typeof expected !== "string" || typeof received !== "string") return false;
  const reference = Buffer.from(expected);
  const signature = Buffer.from(received);
  return signature.length === reference.length && timingSafeEqual(signature, reference);
}

function personalSignature(userId, purpose, value, token = process.env.BOT_TOKEN) {
  return createHmac("sha256", token)
    .update(JSON.stringify(["book-bot", purpose, String(userId), value]))
    .digest()
    .subarray(0, 12)
    .toString("base64url");
}

function makeBookAssignment(userId, bookId, token) {
  return BOOK_LINK_PREFIX + bookId + "_" + personalSignature(userId, "book", bookId, token);
}

function assignedBook(assignment, userId, findBook = getPrivateBook, token) {
  const match = typeof assignment === "string" && BOOK_LINK_PATTERN.exec(assignment);
  if (!match || !findBook(match[1])) return null;
  return constantTimeMatch(makeBookAssignment(userId, match[1], token), assignment) ? match[1] : null;
}

function isLinkAdmin(userId) {
  return String(userId) === process.env.LESSON_LINK_ADMIN_ID?.trim();
}

function telegramUser(initData, token = process.env.BOT_TOKEN) {
  if (!token || typeof initData !== "string" || initData.length > 12_000) return null;

  const fields = new URLSearchParams(initData);
  if (new Set(fields.keys()).size !== Array.from(fields.keys()).length) return null;
  const hash = fields.get("hash");
  const authDate = fields.get("auth_date");
  if (!/^[a-f0-9]{64}$/.test(hash || "") || !/^\d+$/.test(authDate || "")) return null;

  const age = Math.floor(Date.now() / 1000) - Number(authDate);
  if (age < -60 || age > MAX_AUTH_AGE) return null;

  fields.delete("hash");
  fields.sort();
  const dataCheck = Array.from(fields, ([key, value]) => key + "=" + value).join("\n");
  const key = createHmac("sha256", "WebAppData").update(token).digest();
  const expected = createHmac("sha256", key).update(dataCheck).digest("hex");
  if (!constantTimeMatch(expected, hash)) return null;

  try {
    const { id, is_bot, first_name, last_name } = JSON.parse(fields.get("user"));
    if (!Number.isSafeInteger(id) || id <= 0 || is_bot) return null;
    const name = [first_name, last_name].filter((value) => typeof value === "string")
      .join(" ").replace(/\s+/g, " ").trim().slice(0, 120);
    return { id, name: name || "Student" };
  } catch {
    return null;
  }
}

function telegramUserId(initData) {
  return telegramUser(initData)?.id ?? null;
}

module.exports = {
  HOMEWORK_URL, BOOK_LINK_PREFIX, constantTimeMatch, personalSignature, makeBookAssignment,
  assignedBook, isLinkAdmin, telegramUser, telegramUserId
};
