const { promisify } = require("node:util");
const { gunzip } = require("node:zlib");
const { get } = require("@vercel/blob");
const catalog = require("./book-catalog.json");

const decompress = promisify(gunzip);
const MAX_LESSON_BYTES = 1024 * 1024;
const MAX_AUDIO_BYTES = 50_000_000;
const LESSON_ID_PATTERN = /^[A-Za-z0-9_-]+$/;
const CONTENT_HASH_PATTERN = /^[a-f0-9]{64}$/;

function getPrivateBook(bookId) {
  return Object.hasOwn(catalog, bookId) ? catalog[bookId] : undefined;
}

function bookDirectory(bookId) {
  const book = getPrivateBook(bookId);
  if (!book) throw new Error("Unknown private book");
  return `library/${book.genre}/${book.author}/${book.project}`;
}

async function readPrivateBlob(pathname, options = {}) {
  const token = process.env.BLOB_READ_WRITE_TOKEN;
  if (!token) throw new Error("Private lesson storage is unavailable");
  const result = await get(pathname, { ...options, access: "private", token });
  return result?.statusCode === 200 ? result : null;
}

async function readArchive(result) {
  if (result.blob.size > MAX_LESSON_BYTES) {
    await result.stream.cancel();
    throw new Error("Private lesson archive is too large");
  }
  const compressed = Buffer.from(await new Response(result.stream).arrayBuffer());
  const contents = await decompress(compressed, { maxOutputLength: MAX_LESSON_BYTES });
  return JSON.parse(contents.toString("utf8"));
}

async function getHomeworkIndex(bookId) {
  const path = `${bookDirectory(bookId)}/index.json.gz`;
  const result = await readPrivateBlob(path, { useCache: false });
  if (!result) return { entries: [], etag: null };

  return { entries: await readArchive(result), etag: result.blob.etag };
}

function versionedPath(bookId, lessonId, revision, extension) {
  if (!LESSON_ID_PATTERN.test(lessonId || "") || !CONTENT_HASH_PATTERN.test(revision || "")) {
    throw new Error("Invalid homework reference");
  }
  return `${bookDirectory(bookId)}/${lessonId}/${revision}.${extension}`;
}

async function getPrivateLesson(bookId, lessonId) {
  const { entries } = await getHomeworkIndex(bookId);
  const entry = entries.find(({ id }) => id === lessonId);
  if (!entry) throw new Error("Homework not found");

  const result = await readPrivateBlob(versionedPath(bookId, lessonId, entry.revision, "json.gz"));
  if (!result) throw new Error("Homework archive not found");
  return readArchive(result);
}

async function getPrivateAudio(bookId, lessonId, audioKey) {
  const result = await readPrivateBlob(versionedPath(bookId, lessonId, audioKey, "mp3"));
  if (!result) throw new Error("Private audio not found");
  return result;
}

module.exports = {
  LESSON_ID_PATTERN,
  MAX_LESSON_BYTES,
  MAX_AUDIO_BYTES,
  bookDirectory,
  versionedPath,
  getPrivateBook,
  getHomeworkIndex,
  getPrivateLesson,
  getPrivateAudio
};
