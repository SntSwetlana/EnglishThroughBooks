const fs = require("node:fs/promises");
const { createHash } = require("node:crypto");
const { promisify } = require("node:util");
const { gzip } = require("node:zlib");
const { BlobPreconditionFailedError, put } = require("@vercel/blob");
const {
  LESSON_ID_PATTERN, MAX_LESSON_BYTES, MAX_AUDIO_BYTES, bookDirectory,
  getHomeworkIndex, versionedPath
} = require("../lib/library");

const compress = promisify(gzip);
const PRIVATE_UPLOAD = { access: "private", addRandomSuffix: false };

function validateButtons(bookId, lessonId, questions) {
  const longestAnswer = questions.reduce((length, question, index) => (
    Math.max(length, `a:${bookId}:${lessonId}:${index}:${question.options.length - 1}`.length)
  ), 0);
  const longestButton = Math.max(
    longestAnswer,
    `q:${bookId}:${lessonId}:${questions.length}`.length,
    `quizlet:${bookId}:${lessonId}:C2`.length
  );

  if (longestButton + 19 > 64) {
    throw new Error("Use a shorter homework ID for the Telegram buttons.");
  }
}

async function publishEntry(bookId, entry) {
  const indexPath = `${bookDirectory(bookId)}/index.json.gz`;

  for (let attempt = 0; attempt < 4; attempt++) {
    const { entries, etag } = await getHomeworkIndex(bookId);
    const next = entries.filter(({ id }) => id !== entry.id);
    next.push(entry);
    next.sort((first, second) => first.id.localeCompare(second.id, "en", { numeric: true }));

    const json = JSON.stringify(next);
    if (Buffer.byteLength(json) > MAX_LESSON_BYTES) throw new Error("Homework index is too large.");
    const archive = await compress(json);
    if (archive.length > MAX_LESSON_BYTES) throw new Error("Homework index archive is too large.");
    try {
      await put(indexPath, archive, {
        ...PRIVATE_UPLOAD,
        contentType: "application/gzip",
        allowOverwrite: Boolean(etag),
        ...(etag ? { ifMatch: etag } : {})
      });
      return;
    } catch (error) {
      const anotherWriterCreatedIndex = !etag && (await getHomeworkIndex(bookId)).etag;
      if (!anotherWriterCreatedIndex && !(error instanceof BlobPreconditionFailedError)) {
        throw error;
      }
    }
  }

  throw new Error("The homework list changed during upload. Retry the upload.");
}

async function uploadLesson() {
  const [bookId, lessonId, file, audioFile, extra] = process.argv.slice(2);
  if (!bookId || !lessonId || !file || extra) {
    throw new Error("Usage: npm run upload:lesson -- <book> <lesson> <lesson.json> [audio.mp3]");
  }

  bookDirectory(bookId);
  if (!LESSON_ID_PATTERN.test(lessonId)) throw new Error("Invalid homework ID.");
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

  validateButtons(bookId, lessonId, lesson.questions || []);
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

  const json = JSON.stringify(lesson);
  if (Buffer.byteLength(json) > MAX_LESSON_BYTES) throw new Error("Lesson archive is too large.");
  const archive = await compress(json);
  if (archive.length > MAX_LESSON_BYTES) throw new Error("Lesson archive is too large.");
  const revision = createHash("sha256").update(json).digest("hex");
  if (audio) {
    await put(versionedPath(bookId, lessonId, lesson.audio.key, "mp3"), audio, {
      ...PRIVATE_UPLOAD, contentType: "audio/mpeg", allowOverwrite: true
    });
  }
  await put(versionedPath(bookId, lessonId, revision, "json.gz"), archive, {
    ...PRIVATE_UPLOAD, contentType: "application/gzip", allowOverwrite: true
  });
  const entry = { id: lessonId, title: lesson.title, revision };
  if (lesson.web) {
    const { chapterNumber, chapterTitle, parts, vocabulary } = lesson.web;
    entry.web = {
      chapterNumber,
      chapterTitle,
      hasVocabulary: Array.isArray(vocabulary) && vocabulary.length > 0,
      parts: parts.map(({ id, title, summary, minutes, kind }) => ({
        id, title, summary, minutes, ...(["practice", "discussion"].includes(kind) ? { kind } : {})
      }))
    };
  }
  await publishEntry(bookId, entry);
  console.log(`Uploaded ${bookId}/${lessonId} to the private library.`);
}

uploadLesson().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
