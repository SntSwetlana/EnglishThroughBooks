const fs = require("node:fs/promises");
const { createHash } = require("node:crypto");
const { promisify } = require("node:util");
const { gzip } = require("node:zlib");
const { put } = require("@vercel/blob");
const { libraryPath, MAX_LESSON_BYTES, MAX_AUDIO_BYTES } = require("../lib/library");

const compress = promisify(gzip);

async function uploadLesson() {
  const [bookId, lessonId, file, audioFile, extra] = process.argv.slice(2);
  if (!bookId || !lessonId || !file || extra) {
    throw new Error("Usage: npm run upload:lesson -- <book> <lesson> <lesson.json> [audio.mp3]");
  }

  const pathname = libraryPath(bookId, lessonId, "json.gz");
  if (bookId === "HP1" || bookId === "theHG") {
    throw new Error("Use a book ID reserved for the private library.");
  }
  if ((await fs.stat(file)).size > MAX_LESSON_BYTES) throw new Error("Lesson JSON is too large.");

  const contents = await fs.readFile(file);
  const lesson = JSON.parse(contents.toString("utf8"));
  if (!lesson || !["title", "chapter", "part"].every((field) => (
    typeof lesson[field] === "string" && lesson[field].trim()
  ))) {
    throw new Error("Lesson JSON must have a title, chapter and part.");
  }
  if (lesson.audio?.url) throw new Error("Supply private audio as an MP3 file.");
  if (!process.env.BLOB_READ_WRITE_TOKEN) throw new Error("Set BLOB_READ_WRITE_TOKEN first.");

  const options = { access: "private", addRandomSuffix: false };
  let audio;
  if (audioFile) {
    if (!/\.mp3$/i.test(audioFile) || (await fs.stat(audioFile)).size > MAX_AUDIO_BYTES) {
      throw new Error("Audio must be an MP3 of up to 50 MB.");
    }
    audio = await fs.readFile(audioFile);
    const audioKey = createHash("sha256").update(audio).digest("hex");
    lesson.audio = { title: lesson.audio?.title || lesson.title, key: audioKey };
  } else {
    delete lesson.audio;
  }

  const archive = await compress(JSON.stringify(lesson));
  if (archive.length > MAX_LESSON_BYTES) throw new Error("Lesson archive is too large.");
  if (audio) {
    await put(libraryPath(bookId, `${lessonId}-${lesson.audio.key}`, "mp3"), audio, {
      ...options, contentType: "audio/mpeg", allowOverwrite: true
    });
  }
  await put(pathname, archive, {
    ...options, contentType: "application/gzip", allowOverwrite: true, cacheControlMaxAge: 60
  });
  console.log(`Uploaded ${bookId}/${lessonId} to the private library.`);
}

uploadLesson().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
