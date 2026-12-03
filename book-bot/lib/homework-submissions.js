const { createHash } = require("node:crypto");
const { get, list, put, BlobPreconditionFailedError } = require("@vercel/blob");
const { HOMEWORK_URL, makeBookAssignment } = require("./book-access");

const DOWNLOAD_TYPE = "text/plain;charset=UTF-8";
const ID_PATTERN = /^[a-f0-9]{64}$/;
const DELIVERY_LIMIT = 30_000;

function chapterPrefix(bookId, chapterId) {
  return "homework-submissions/" + bookId + "/" + chapterId + "/";
}

function objectPath({ bookId, chapterId, userId }, id) {
  return chapterPrefix(bookId, chapterId) + userId + "/" + id + ".json";
}

function storageOptions() {
  const token = process.env.BLOB_READ_WRITE_TOKEN;
  if (!token) throw new Error("Homework storage is unavailable");
  return { access: "private", token };
}

async function read(path) {
  const blob = await get(path, { ...storageOptions(), useCache: false });
  if (blob?.statusCode !== 200) return null;
  return { record: await new Response(blob.stream).json(), etag: blob.blob.etag };
}

async function write(path, record, etag) {
  return put(path, JSON.stringify(record), {
    ...storageOptions(),
    contentType: "application/json",
    addRandomSuffix: false,
    allowOverwrite: Boolean(etag),
    ...(etag ? { ifMatch: etag } : {})
  });
}

function formatScore({ correct, incorrect }) {
  return correct + " correct, " + incorrect + " incorrect";
}

function homeworkText(record) {
  const lines = [
    record.bookTitle + " — " + record.chapterTitle,
    "Student: " + record.student.name + " (" + record.student.id + ")",
    "Submitted: " + record.savedAt,
    "Work ID: " + record.id.slice(0, 12)
  ];
  for (const part of record.parts) {
    const { correct, incorrect, unanswered, checks } = part.score;
    lines.push("", part.title,
      "Current answers: " + formatScore({ correct, incorrect }) + ", " + unanswered + " unanswered",
      "Checks on this device: " + checks);
    for (const row of part.rows) {
      lines.push("", row.label, (row.status ? "[" + row.status + "] " : "") + (row.answer || "—"));
    }
  }
  lines.push("", "Lexi Orbit results", "Words marked known: " + record.game.known);
  for (const { name, correct, incorrect, attempts } of record.game.modes) {
    lines.push(name + ": " + formatScore({ correct, incorrect }) + " · " + attempts + " attempts");
  }
  lines.push("Total: " + formatScore(record.game.total) + " · " + record.game.total.attempts + " attempts");
  return lines.join("\n");
}

async function sendToTeacher(record, { bookId }) {
  const teacher = process.env.LESSON_LINK_ADMIN_ID?.trim();
  const token = process.env.BOT_TOKEN;
  if (!/^[1-9]\d{0,15}$/.test(teacher || "") || !token) return null;
  const score = record.parts.reduce((sum, part) => ({
    correct: sum.correct + part.score.correct,
    incorrect: sum.incorrect + part.score.incorrect,
    unanswered: sum.unanswered + part.score.unanswered,
    checks: sum.checks + part.score.checks
  }), { correct: 0, incorrect: 0, unanswered: 0, checks: 0 });
  const caption = [
    record.bookTitle + " — " + record.chapterTitle,
    "Homework from " + record.student.name + " (" + record.student.id + ")",
    "Exercises: " + formatScore(score) + ", " + score.unanswered + " unanswered · " + score.checks + " checks",
    "Lexi Orbit: " + formatScore(record.game.total) + " · " + record.game.total.attempts + " attempts",
    "Work ID: " + record.id.slice(0, 12)
  ].join("\n").slice(0, 1000);

  const body = new FormData();
  body.set("chat_id", teacher);
  body.set("caption", caption);
  const review = new URL(HOMEWORK_URL);
  review.search = new URLSearchParams({
    assignment: makeBookAssignment(teacher, bookId),
    chapter: record.chapterId,
    tab: "teacher",
    student: String(record.student.id),
    work: record.id
  }).toString();
  body.set("reply_markup", JSON.stringify({
    inline_keyboard: [[{ text: "Open teacher report", web_app: { url: review.href } }]]
  }));
  body.set("document", new Blob([homeworkText(record)], { type: DOWNLOAD_TYPE }),
    "homework-" + record.chapterId + "-" + record.id.slice(0, 12) + ".txt");
  const response = await fetch("https://api.telegram.org/bot" + token + "/sendDocument", {
    method: "POST", body, signal: AbortSignal.timeout(10_000)
  });
  const reply = await response.json();
  if (reply.ok === false) return null;
  if (!response.ok || !reply.ok || !Number.isSafeInteger(reply.result?.message_id)) {
    throw new Error("Teacher delivery could not be confirmed");
  }
  return reply.result.message_id;
}

function receipt(record) {
  return {
    id: record.id, savedAt: record.savedAt,
    delivery: ["delivered", "submitted"].includes(record.delivery.state) ? record.delivery.state : "pending",
    parts: record.parts.map(({ title, score }) => ({ title, ...score })),
    game: record.game
  };
}

async function deliver(path, existing, scope) {
  const { record, etag } = existing;
  if (record.delivery.state === "submitted" || record.delivery.state === "delivered" ||
      (record.delivery.state === "sending" && record.delivery.until > Date.now())) return receipt(record);

  const claimed = { ...record, delivery: { state: "sending", until: Date.now() + DELIVERY_LIMIT } };
  let claim;
  try {
    claim = await write(path, claimed, etag);
  } catch (error) {
    if (!(error instanceof BlobPreconditionFailedError)) throw error;
    const current = await read(path);
    return receipt(current?.record || record);
  }

  try {
    const messageId = await sendToTeacher(record, scope);
    const finished = { ...record, delivery: messageId === null
      ? { state: "pending" } : { state: "delivered", messageId } };
    await write(path, finished, claim.etag);
    return receipt(finished);
  } catch {
    const current = await read(path);
    if (current?.record.delivery.state === "delivered") return receipt(current.record);
    // A temporary lease prevents a concurrent retry from immediately sending the same work.
    return receipt(claimed);
  }
}

async function submitHomework(scope, work) {
  const id = createHash("sha256").update(JSON.stringify(work)).digest("hex");
  const path = objectPath(scope, id);
  let existing = await read(path);
  if (!existing) {
    const record = { ...work, id, savedAt: new Date().toISOString(),
      delivery: { state: scope.browser ? "submitted" : "pending" } };
    try {
      const blob = await write(path, record);
      existing = { record, etag: blob.etag };
    } catch (error) {
      existing = await read(path);
      if (!existing) throw error;
    }
  }
  return deliver(path, existing, scope);
}

async function retryHomework(scope, id) {
  if (typeof id !== "string" || !ID_PATTERN.test(id)) return null;
  const path = objectPath(scope, id);
  const existing = await read(path);
  return existing ? deliver(path, existing, scope) : null;
}

async function listChapterHomework(bookId, chapterId, cursor) {
  const prefix = chapterPrefix(bookId, chapterId);
  const { token } = storageOptions();
  const page = await list({ token, prefix, limit: 20, ...(cursor ? { cursor } : {}) });
  const records = await Promise.all(page.blobs
    .filter(({ pathname }) => pathname.startsWith(prefix) && /^[1-9]\d{0,15}\/[a-f0-9]{64}\.json$/.test(pathname.slice(prefix.length)))
    .map(({ pathname }) => read(pathname)));
  const submissions = records.filter(Boolean).map(({ record }) => ({
    ...receipt(record),
    student: record.student
  })).sort((a, b) => b.savedAt.localeCompare(a.savedAt));
  return { submissions, cursor: page.hasMore ? page.cursor : null };
}

async function getChapterHomework(bookId, chapterId, userId, id) {
  if (!Number.isSafeInteger(userId) || userId <= 0 || typeof id !== "string" || !ID_PATTERN.test(id)) return null;
  const saved = await read(objectPath({ bookId, chapterId, userId }, id));
  if (!saved) return null;
  const { record } = saved;
  return {
    ...receipt(record), bookTitle: record.bookTitle, chapterTitle: record.chapterTitle,
    student: record.student, parts: record.parts
  };
}

module.exports = { submitHomework, retryHomework, listChapterHomework, getChapterHomework };
