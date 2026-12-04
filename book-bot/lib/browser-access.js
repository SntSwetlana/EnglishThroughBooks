const { createHmac, randomBytes, scrypt, timingSafeEqual } = require("node:crypto");
const { promisify } = require("node:util");
const { get, put, BlobPreconditionFailedError } = require("@vercel/blob");
const { getPrivateBook } = require("./library");
const { HOMEWORK_URL } = require("./book-access");

const derivePassword = promisify(scrypt);
const DAY = 86_400;
const COOKIE = "__Host-narnia_session";
const PROFILE = "browser-access/teacher.json";
const CODE = /^[a-f0-9]{64}$/;

function now() { return Math.floor(Date.now() / 1000); }

function mac(purpose, data) {
  const key = process.env.BROWSER_ACCESS_SECRET;
  if (!CODE.test(key || "")) return null;
  return createHmac("sha256", Buffer.from(key, "hex")).update(purpose + "\0" + data).digest("hex");
}

function sameHex(first, second) {
  return typeof first === "string" && typeof second === "string" &&
    CODE.test(first) && CODE.test(second) && timingSafeEqual(Buffer.from(first, "hex"), Buffer.from(second, "hex"));
}

async function read(path) {
  const result = await get(path, { access: "private", useCache: false });
  if (result?.statusCode !== 200) return null;
  return { data: await new Response(result.stream).json(), etag: result.blob.etag };
}

function write(path, data, etag) {
  return put(path, JSON.stringify(data), {
    access: "private", contentType: "application/json", addRandomSuffix: false,
    allowOverwrite: Boolean(etag), ...(etag ? { ifMatch: etag } : {})
  });
}

function browserSession(req) {
  const header = req.headers?.cookie || "";
  const cookie = header.split(";").map((part) => part.trim()).find((part) => part.startsWith(COOKIE + "="));
  const [encoded, signature, extra] = (cookie?.slice(COOKIE.length + 1) || "").split(".");
  if (!encoded || encoded.length > 2000 || extra !== undefined ||
      !sameHex(mac("session", encoded), signature)) return null;

  try {
    const session = JSON.parse(Buffer.from(encoded, "base64url").toString("utf8"));
    return session.exp > now() && Number.isSafeInteger(session.id) &&
      (session.role === "teacher" ||
        (session.role === "student" && getPrivateBook(session.bookId))) ? session : null;
  } catch {
    return null;
  }
}

function setSession(res, profile) {
  const duration = (profile.role === "teacher" ? 30 : 180) * DAY;
  const encoded = Buffer.from(JSON.stringify({ ...profile, exp: now() + duration })).toString("base64url");
  const signature = mac("session", encoded);
  if (!signature) throw new Error("Browser sessions are unavailable");
  res.setHeader("Set-Cookie", COOKIE + "=" + encoded + "." + signature +
    "; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=" + duration);
}

function clearSession(res) {
  res.setHeader("Set-Cookie", COOKIE + "=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0");
}

function validPassword(password) {
  return typeof password === "string" && password.length >= 12 && password.length <= 256;
}

async function configureTeacher(password, code) {
  const [expires, token] = (process.env.BROWSER_TEACHER_SETUP || "").split(":");
  if (!validPassword(password) || !(Number(expires) > now()) || !sameHex(token, code)) return false;
  if (await read(PROFILE)) return false;
  const salt = randomBytes(16).toString("hex");
  const hash = Buffer.from(await derivePassword(password, salt, 32)).toString("hex");
  try {
    await write(PROFILE, { salt, hash });
    return true;
  } catch (error) {
    if (await read(PROFILE)) return false;
    throw error;
  }
}

async function allowLogin(req) {
  const header = req.headers?.["x-vercel-forwarded-for"];
  const address = typeof header === "string" ? header.split(",")[0].trim() : "shared";
  const path = "browser-access/login/" + mac("login-window", Math.floor(now() / 900) + ":" + address) + ".json";
  for (let attempt = 0; attempt < 4; attempt++) {
    const state = await read(path);
    const count = state?.data.count || 0;
    if (count >= 8) return false;
    try {
      await write(path, { count: count + 1 }, state?.etag);
      return true;
    } catch (error) {
      if (!(error instanceof BlobPreconditionFailedError) && (state || !(await read(path)))) throw error;
    }
  }
  return false;
}

async function signInTeacher(req, password) {
  if (!validPassword(password)) return "invalid";
  if (!(await allowLogin(req))) return "limit";
  const profile = await read(PROFILE);
  if (!profile) return "invalid";
  const hash = Buffer.from(await derivePassword(password, profile.data.salt, 32)).toString("hex");
  return sameHex(profile.data.hash, hash) ? "ok" : "invalid";
}

async function makeInvitation(bookId, name) {
  if (typeof bookId !== "string" || !getPrivateBook(bookId) || typeof name !== "string") return null;
  const cleanName = name.trim().replace(/\s+/g, " ");
  if (!cleanName || cleanName.length > 100) return null;
  if (!CODE.test(process.env.BROWSER_ACCESS_SECRET || "")) throw new Error("Browser invitations are unavailable");
  const code = randomBytes(32).toString("hex");
  // Browser IDs use the safe-integer range above the Telegram user ID range.
  const id = Number((1n << 52n) | (BigInt("0x" + randomBytes(7).toString("hex")) & ((1n << 52n) - 1n)));
  const expires = now() + 7 * DAY;
  await write("browser-access/invites/" + mac("invite", code) + ".json", {
    id, name: cleanName, bookId, expires, used: false
  });
  const url = new URL(HOMEWORK_URL);
  url.hash = "invite=" + code;
  return url.href;
}

async function redeemInvitation(code, session) {
  if (typeof code !== "string" || !CODE.test(code)) return null;
  const path = "browser-access/invites/" + mac("invite", code) + ".json";
  const invite = await read(path);
  if (!invite || invite.data.expires <= now()) return null;

  const { id, name, bookId, used } = invite.data;
  if (used && (session?.role !== "student" || session.id !== id)) return null;
  if (!used) {
    try {
      await write(path, { ...invite.data, used: true }, invite.etag);
    } catch (error) {
      if (error instanceof BlobPreconditionFailedError) return null;
      throw error;
    }
  }
  return { id, name, bookId, role: "student" };
}

module.exports = {
  browserSession, setSession, clearSession, configureTeacher, signInTeacher,
  makeInvitation, redeemInvitation
};
