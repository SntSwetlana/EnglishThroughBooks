const books = require("../lib/book-catalog.json");
const { HOMEWORK_URL } = require("../lib/book-access");
const {
  browserSession, setSession, clearSession, configureTeacher,
  signInTeacher, makeInvitation, redeemInvitation
} = require("../lib/browser-access");

const teacher = { id: Number.MAX_SAFE_INTEGER, name: "Teacher", role: "teacher" };

module.exports = async function browserAccess(req, res) {
  res.setHeader("Cache-Control", "private, no-store");
  if (req.method !== "POST") return res.status(405).json({ error: "method" });
  if (!/^application\/json(?:\s*;|$)/i.test(req.headers?.["content-type"] || "")) {
    return res.status(415).json({ error: "content-type" });
  }
  if (!/^[a-f0-9]{64}$/.test(process.env.BROWSER_ACCESS_SECRET || "")) {
    return res.status(503).json({ error: "unavailable" });
  }

  const { action, password, code, name, bookId } = req.body || {};
  try {
    if (action === "setup") {
      if (!(await configureTeacher(password, code))) return res.status(403).json({ error: "setup" });
      setSession(res, teacher);
    } else if (action === "login") {
      const result = await signInTeacher(req, password);
      if (result !== "ok") return res.status(result === "limit" ? 429 : 401).json({ error: result });
      setSession(res, teacher);
    } else if (action === "redeem") {
      const student = await redeemInvitation(code, browserSession(req));
      if (!student) return res.status(403).json({ error: "invitation" });
      setSession(res, student);
    } else if (action === "logout") {
      clearSession(res);
    } else if (action === "invite" || action === "books") {
      if (browserSession(req)?.role !== "teacher") return res.status(403).json({ error: "teacher" });
      if (action === "books") return res.status(200).json({
        books: Object.entries(books).map(([id, book]) => ({ id, title: book.title }))
      });
      const invite = await makeInvitation(bookId, name);
      if (!invite) return res.status(400).json({ error: "request" });
      const url = new URL(HOMEWORK_URL);
      url.hash = "invite=" + invite.code;
      return res.status(201).json({ url: url.href });
    } else {
      return res.status(400).json({ error: "request" });
    }
    return res.status(200).json({ ok: true });
  } catch {
    return res.status(503).json({ error: "unavailable" });
  }
};
