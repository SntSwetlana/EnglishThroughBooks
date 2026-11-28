const { promisify } = require("node:util");
const { gunzip } = require("node:zlib");
const { get } = require("@vercel/blob");

const decompress = promisify(gunzip);
const MAX_LESSON_BYTES = 1024 * 1024;
const MAX_AUDIO_BYTES = 50_000_000;
const BOOK_ID_PATTERN = /^[A-Za-z0-9]+$/;
const LESSON_ID_PATTERN = /^[A-Za-z0-9_-]+$/;

function libraryPath(bookId, lessonId, extension) {
  if (!BOOK_ID_PATTERN.test(bookId || "") || !LESSON_ID_PATTERN.test(lessonId || "")) {
    throw new Error("Invalid library reference");
  }
  return `library/${bookId}/${lessonId}.${extension}`;
}

async function readPrivateBlob(pathname) {
  const token = process.env.BLOB_READ_WRITE_TOKEN;
  if (!token) throw new Error("Private lesson storage is unavailable");
  const result = await get(pathname, { access: "private", token });
  if (result?.statusCode !== 200) throw new Error("Private lesson file not found");
  return result;
}

async function getPrivateLesson(bookId, lessonId) {
  const result = await readPrivateBlob(libraryPath(bookId, lessonId, "json.gz"));
  if (result.blob.size > MAX_LESSON_BYTES) {
    await result.stream.cancel();
    throw new Error("Private lesson archive is too large");
  }
  const compressed = Buffer.from(await new Response(result.stream).arrayBuffer());
  const contents = await decompress(compressed, { maxOutputLength: MAX_LESSON_BYTES });
  return JSON.parse(contents.toString("utf8"));
}

async function getPrivateAudio(bookId, lessonId, audioKey) {
  if (!/^[a-f0-9]{64}$/.test(audioKey || "")) throw new Error("Invalid private audio reference");
  return readPrivateBlob(libraryPath(bookId, `${lessonId}-${audioKey}`, "mp3"));
}

module.exports = {
  BOOK_ID_PATTERN,
  LESSON_ID_PATTERN,
  MAX_LESSON_BYTES,
  MAX_AUDIO_BYTES,
  libraryPath,
  getPrivateLesson,
  getPrivateAudio
};
