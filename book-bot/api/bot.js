const { Telegraf, Markup } = require("telegraf");
const fs = require("fs/promises");
const path = require("path");
const { createHmac, timingSafeEqual } = require("node:crypto");
const { Readable } = require("node:stream");
const {
  LESSON_ID_PATTERN, getPrivateBook, getHomeworkIndex, getPrivateLesson, getPrivateAudio
} = require("../lib/library");

const bot = new Telegraf(process.env.BOT_TOKEN);

const BOOKS = {
  theHG: {
    title: "The Hunger Games",
    lessonsDir: path.join(__dirname, "..", "data", "theHG", "1", "lessons")
  },
  HP1: {
    title: "Harry Potter and the Philosopher's Stone",
    lessonsDir: path.join(__dirname, "..", "data", "HarryPotter01", "001", "lessons")
  }
};

const DEFAULT_BOOK_ID = "theHG";
const LINK_PATTERN = /^b_([A-Za-z0-9]{1,44})_([A-Za-z0-9_-]{16})$/;
const LINK_PREFIX = "b_";
const CALLBACK_PREFIX = "p:";
const TELEGRAM_WEBHOOK_HEADER = "x-telegram-bot-api-secret-token";
const LINK_UNAVAILABLE = "This book link is unavailable for your account.";
const HOMEWORK_PER_PAGE = 10;
const PRIVATE_CHAT = "private";

function personalSignature(userId, purpose, value) {
  return createHmac("sha256", process.env.BOT_TOKEN)
    .update(JSON.stringify(["book-bot", purpose, String(userId), value]))
    .digest()
    .subarray(0, 12)
    .toString("base64url");
}

function signatureMatches(expected, received) {
  const signature = Buffer.from(received);
  const reference = Buffer.from(expected);
  return signature.length === reference.length && timingSafeEqual(signature, reference);
}

function lessonButton(ctx, label, callbackData) {
  if (!ctx.state.personalBookAccess) {
    return Markup.button.callback(label, callbackData);
  }

  const signature = personalSignature(ctx.from.id, "button", callbackData);
  return Markup.button.callback(label, `${CALLBACK_PREFIX}${callbackData}:${signature}`);
}

function getLessonsDir(bookId = DEFAULT_BOOK_ID) {
  return BOOKS[bookId]?.lessonsDir || BOOKS[DEFAULT_BOOK_ID].lessonsDir;
}

async function readJson(filePath) {
  const data = await fs.readFile(filePath, "utf8");
  return JSON.parse(data);
}

async function getLessonsIndex(bookId = DEFAULT_BOOK_ID) {
  return readJson(path.join(getLessonsDir(bookId), "index.json"));
}

async function getLesson(bookId = DEFAULT_BOOK_ID, id) {
  if (!LESSON_ID_PATTERN.test(id || "")) {
    throw new Error("Invalid lesson reference");
  }
  if (!Object.hasOwn(BOOKS, bookId)) return getPrivateLesson(bookId, id);

  return readJson(path.join(getLessonsDir(bookId), `${id}.json`));
}

function escapeHtml(text = "") {
  return String(text)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function escapeRegExp(text = "") {
  return String(text).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function getLevelQuizlet(lesson, level = "C1") {
  return lesson?.levels?.[level]?.quizlet || [];
}

function boldQuizletPhrases(text, quizlet) {
  if (!text) return "📖 Text will be added soon.";

  let markedText = escapeHtml(text);

  for (const item of quizlet) {
    const phrase = item[2] || item[0];
    const cleanPhrase = phrase?.trim();

    if (!cleanPhrase) continue;

    const escapedPhrase = escapeHtml(cleanPhrase);
    const regex = new RegExp(escapeRegExp(escapedPhrase), "gi");

    markedText = markedText.replace(regex, (match) => `<b>${match}</b>`);
  }

  return markedText;
}

function getChapterTitle(lesson) {
  return lesson.chapter || "Unknown chapter";
}

function booksMenu() {
  return Markup.inlineKeyboard(
    Object.entries(BOOKS).map(([bookId, book]) => [
      Markup.button.callback(`📚 ${book.title}`, `book:${bookId}`)
    ])
  );
}

async function getChapters(bookId = DEFAULT_BOOK_ID) {
  const lessonsIndex = await getLessonsIndex(bookId);
  const chapters = {};

  for (const [lessonId, lessonMeta] of Object.entries(lessonsIndex)) {
    const chapterTitle = getChapterTitle(lessonMeta);

    if (!chapters[chapterTitle]) {
      chapters[chapterTitle] = [];
    }

    chapters[chapterTitle].push([lessonId, lessonMeta]);
  }

  return chapters;
}

async function chapterMenu(bookId = DEFAULT_BOOK_ID) {
  const chapters = await getChapters(bookId);
  const chapterTitles = Object.keys(chapters);

  return Markup.inlineKeyboard([
    ...chapterTitles.map((chapterTitle, index) => [
      Markup.button.callback(`📖 ${chapterTitle}`, `chapter:${bookId}:${index}`)
    ]),
    [Markup.button.callback("⬅️ Books", "books")]
  ]);
}
async function chapterPartsMenu(bookId = DEFAULT_BOOK_ID, chapterTitle) {
  const chapters = await getChapters(bookId);
  const parts = chapters[chapterTitle] || [];

  return Markup.inlineKeyboard([
    ...parts.map(([lessonId, lessonMeta]) => [
      Markup.button.callback(`📄 ${lessonMeta.part}`, `lesson:${bookId}:${lessonId}`)
    ]),
    [Markup.button.callback("⬅️ Back to chapters", `book:${bookId}`)],
    [Markup.button.callback("⬅️ Books", "books")]
  ]);
}

function lessonKeyboard(ctx, bookId, lessonId) {
  return Markup.inlineKeyboard([
    [
      lessonButton(ctx, "📖 Text B2", `text:${bookId}:${lessonId}:B2`),
      lessonButton(ctx, "📖 Text C1", `text:${bookId}:${lessonId}:C1`),
      lessonButton(ctx, "📖 Text C2", `text:${bookId}:${lessonId}:C2`)
    ],
    [lessonButton(ctx, "🎧 Audio", `audio:${bookId}:${lessonId}`)],
    [
      lessonButton(ctx, "🟦 B2 Quizlet", `quizlet:${bookId}:${lessonId}:B2`),
      lessonButton(ctx, "🟪 C1 Quizlet", `quizlet:${bookId}:${lessonId}:C1`),
      lessonButton(ctx, "🟥 C2 Quizlet", `quizlet:${bookId}:${lessonId}:C2`)
    ],
    [lessonButton(ctx, "✅ Practice", `q:${bookId}:${lessonId}:0`)],
    [ctx.state.personalBookAccess
      ? lessonButton(ctx, "⬅️ Homework", `homework:${bookId}:0`)
      : Markup.button.callback("⬅️ Chapters", `book:${bookId}`)]
  ]);
}

function questionKeyboard(ctx, bookId, lessonId, qIndex, question) {
  return Markup.inlineKeyboard(
    question.options.map((option, optionIndex) => [
      lessonButton(ctx, option, `a:${bookId}:${lessonId}:${qIndex}:${optionIndex}`)
    ])
  );
}

function lessonHeader(lesson) {
  return (
    `📖 <b>${escapeHtml(lesson.title)}</b>\n` +
    `${escapeHtml(lesson.chapter)} • ${escapeHtml(lesson.part)}\n` +
    `Level: ${escapeHtml(lesson.level || "B2/C1/C2")}`
  );
}

function sendLesson(ctx, bookId, lessonId, lesson) {
  return ctx.reply(lessonHeader(lesson), {
    parse_mode: "HTML",
    reply_markup: lessonKeyboard(ctx, bookId, lessonId).reply_markup
  });
}

async function showHomework(ctx, bookId, requestedPage, edit = false) {
  const book = getPrivateBook(bookId);
  const { entries } = await getHomeworkIndex(bookId);
  const lastPage = Math.max(0, Math.ceil(entries.length / HOMEWORK_PER_PAGE) - 1);
  const page = Math.min(requestedPage, lastPage);
  const offset = page * HOMEWORK_PER_PAGE;
  const rows = entries.slice(offset, offset + HOMEWORK_PER_PAGE).map(({ id, title }) => [
    lessonButton(ctx, `📄 ${Array.from(title).slice(0, 72).join("")}`, `lesson:${bookId}:${id}`)
  ]);
  const navigation = [];
  if (page > 0) navigation.push(lessonButton(ctx, "⬅️ Previous", `homework:${bookId}:${page - 1}`));
  if (page < lastPage) navigation.push(lessonButton(ctx, "Next ➡️", `homework:${bookId}:${page + 1}`));
  if (navigation.length) rows.push(navigation);

  const message = `📚 <b>${escapeHtml(book.title)}</b>\n${escapeHtml(book.authorName)}\n\n` +
    (entries.length ? "Homework" : "Homework will appear here when it is published.");
  const options = { parse_mode: "HTML", reply_markup: Markup.inlineKeyboard(rows).reply_markup };
  return edit ? ctx.editMessageText(message, options) : ctx.reply(message, options);
}

bot.start(async (ctx) => {
  const payload = ctx.startPayload;

  if (payload?.startsWith(LINK_PREFIX)) {
    const link = LINK_PATTERN.exec(payload);
    if (!link || !process.env.TELEGRAM_WEBHOOK_SECRET || ctx.chat.type !== PRIVATE_CHAT) {
      return ctx.reply(LINK_UNAVAILABLE);
    }

    const [, bookId, signature] = link;
    const expected = personalSignature(ctx.from.id, "book", bookId);
    if (!getPrivateBook(bookId) || !signatureMatches(expected, signature)) {
      return ctx.reply(LINK_UNAVAILABLE);
    }

    ctx.state.personalBookAccess = true;
    try {
      return await showHomework(ctx, bookId, 0);
    } catch {
      return ctx.reply("Homework is temporarily unavailable.");
    }
  }

  if (payload) {
    const separator = payload.indexOf(":");
    const bookId = separator === -1 ? DEFAULT_BOOK_ID : payload.slice(0, separator) || DEFAULT_BOOK_ID;
    const lessonId = separator === -1 ? payload : payload.slice(separator + 1);

    if (Object.hasOwn(BOOKS, bookId)) {
      try {
        const lesson = await getLesson(bookId, lessonId);
        return sendLesson(ctx, bookId, lessonId, lesson);
      } catch {
        // Older lesson links fall back to the book menu.
      }
    }
  }

  return ctx.reply("📚 Choose a book:", booksMenu());
});

bot.command("myid", (ctx) => {
  if (ctx.chat.type === PRIVATE_CHAT) {
    return ctx.reply(`Telegram ID: ${ctx.from.id}`);
  }
});

bot.command("booklink", (ctx) => {
  const adminId = process.env.LESSON_LINK_ADMIN_ID?.trim();
  if (ctx.chat.type !== PRIVATE_CHAT || String(ctx.from.id) !== adminId) return;

  if (!process.env.TELEGRAM_WEBHOOK_SECRET) {
    return ctx.reply("Personal book links require a verified Telegram webhook.");
  }

  const [studentId, bookId, extra] = ctx.payload.trim().split(/\s+/);
  if (extra || !/^[1-9]\d{0,15}$/.test(studentId) || !/^[A-Za-z0-9]{1,44}$/.test(bookId || "")) {
    return ctx.reply("Usage: /booklink <Telegram ID> <book ID>");
  }
  if (!getPrivateBook(bookId)) return ctx.reply("Book not found in the private library.");

  const signature = personalSignature(studentId, "book", bookId);
  const payload = `${LINK_PREFIX}${bookId}_${signature}`;
  return ctx.reply(`https://t.me/${ctx.botInfo.username}?start=${payload}`, {
    disable_web_page_preview: true
  });
});

bot.on("callback_query", async (ctx, next) => {
  const callback = ctx.callbackQuery;
  const data = callback.data;
  if (!data) return next();

  if (data.startsWith(CALLBACK_PREFIX)) {
    const end = data.lastIndexOf(":");
    const action = data.slice(CALLBACK_PREFIX.length, end);
    const signature = data.slice(end + 1);
    const expected = personalSignature(ctx.from.id, "button", action);

    if (!process.env.TELEGRAM_WEBHOOK_SECRET || ctx.chat?.type !== PRIVATE_CHAT ||
        end < CALLBACK_PREFIX.length ||
        !signatureMatches(expected, signature)) {
      return ctx.answerCbQuery(LINK_UNAVAILABLE, { show_alert: true });
    }

    ctx.state.personalBookAccess = true;
    callback.data = action;
    return next();
  }

  const [, bookId] = data.split(":", 2);
  if (bookId && !Object.hasOwn(BOOKS, bookId)) {
    return ctx.answerCbQuery(LINK_UNAVAILABLE, { show_alert: true });
  }

  return next();
});

bot.action(/^homework:([^:]+):(\d+)$/, async (ctx) => {
  const [, bookId, page] = ctx.match;
  if (!ctx.state.personalBookAccess || !getPrivateBook(bookId)) {
    return ctx.answerCbQuery(LINK_UNAVAILABLE, { show_alert: true });
  }

  await ctx.answerCbQuery();
  try {
    return await showHomework(ctx, bookId, Number(page), true);
  } catch {
    return ctx.reply("Homework is temporarily unavailable.");
  }
});

bot.action("books", async (ctx) => {
  await ctx.answerCbQuery();

  await ctx.editMessageText("📚 Choose a book:", {
    reply_markup: booksMenu().reply_markup
  });
});

bot.action(/^book:([^:]+)$/, async (ctx) => {
  await ctx.answerCbQuery();

  const bookId = ctx.match[1];
  const book = BOOKS[bookId];

  if (!book) {
    return ctx.editMessageText("Book not found.", {
      reply_markup: booksMenu().reply_markup
    });
  }

  await ctx.editMessageText(`📚 ${escapeHtml(book.title)}\n\nChoose a chapter:`, {
    parse_mode: "HTML",
    reply_markup: (await chapterMenu(bookId)).reply_markup
  });
});

bot.action("chapters", async (ctx) => {
  await ctx.answerCbQuery();

  await ctx.editMessageText("📚 Choose a chapter:", {
    reply_markup: (await chapterMenu(DEFAULT_BOOK_ID)).reply_markup
  });
});

bot.action(/^chapter:([^:]+):(\d+)$/, async (ctx) => {
  await ctx.answerCbQuery();

  const bookId = ctx.match[1];
  const chapterIndex = Number(ctx.match[2]);

  try {
    const chapters = await getChapters(bookId);
    const chapterTitle = Object.keys(chapters)[chapterIndex];

    if (!chapterTitle) {
      return ctx.editMessageText("Chapter not found.");
    }

    await ctx.editMessageText(`📖 ${escapeHtml(chapterTitle)}\n\nChoose a part:`, {
      parse_mode: "HTML",
      reply_markup: (await chapterPartsMenu(bookId, chapterTitle)).reply_markup
    });
  } catch (error) {
    console.error(error);
    await ctx.editMessageText("Chapter not found.");
  }
});

bot.action(/^lesson:([^:]+):(.+)$/, async (ctx) => {
  await ctx.answerCbQuery();

  const bookId = ctx.match[1];
  const lessonId = ctx.match[2];

  try {
    const lesson = await getLesson(bookId, lessonId);

    await ctx.editMessageText(lessonHeader(lesson), {
      parse_mode: "HTML",
      reply_markup: lessonKeyboard(ctx, bookId, lessonId).reply_markup
    });
  } catch (error) {
    console.error(error);
    await ctx.editMessageText("Lesson not found.");
  }
});

bot.action(/^text:([^:]+):([^:]+):(B2|C1|C2)$/, async (ctx) => {
  await ctx.answerCbQuery();

  const bookId = ctx.match[1];
  const lessonId = ctx.match[2];
  const level = ctx.match[3];

  try {
    const lesson = await getLesson(bookId, lessonId);
    const quizlet = getLevelQuizlet(lesson, level);
    const markedText = boldQuizletPhrases(lesson.text, quizlet);

    await ctx.editMessageText(
      `📖 <b>${escapeHtml(level)} text focus</b>\n\n${markedText}`,
      {
        parse_mode: "HTML",
        reply_markup: lessonKeyboard(ctx, bookId, lessonId).reply_markup
      }
    );
  } catch (error) {
    console.error(error);
    await ctx.editMessageText("Lesson not found.");
  }
});

bot.action(/^audio:([^:]+):([^:]+)$/, async (ctx) => {
  await ctx.answerCbQuery();

  const bookId = ctx.match[1];
  const lessonId = ctx.match[2];

  try {
    const lesson = await getLesson(bookId, lessonId);

    if (!Object.hasOwn(BOOKS, bookId)) {
      if (!lesson.audio?.key) return ctx.reply("Audio not found.");
      const audio = await getPrivateAudio(bookId, lessonId, lesson.audio.key);
      return await ctx.replyWithAudio({
        source: Readable.fromWeb(audio.stream),
        filename: `${lessonId}.mp3`
      }, { title: lesson.audio.title || lesson.title });
    }

    if (!lesson.audio?.url) {
      return ctx.reply("Audio not found.");
    }

    await ctx.reply(
      `🎧 <a href="${escapeHtml(lesson.audio.url)}">${escapeHtml(
        lesson.audio.title || "Listen to audio"
      )}</a>`,
      {
        parse_mode: "HTML",
        disable_web_page_preview: false
      }
    );
  } catch (error) {
    console.error(error);
    await ctx.reply("Audio not found.");
  }
});

bot.action(/^quizlet:([^:]+):([^:]+):(B2|C1|C2)$/, async (ctx) => {
  await ctx.answerCbQuery();

  const bookId = ctx.match[1];
  const lessonId = ctx.match[2];
  const level = ctx.match[3];

  try {
    const lesson = await getLesson(bookId, lessonId);
    const quizlet = getLevelQuizlet(lesson, level);

    if (!quizlet.length) {
      return ctx.editMessageText(`🧩 No ${level} Quizlet yet.`, {
        parse_mode: "HTML",
        reply_markup: lessonKeyboard(ctx, bookId, lessonId).reply_markup
      });
    }

    const text =
      `🧩 <b>${escapeHtml(level)} Quizlet</b>\n\n` +
      quizlet
        .map(
          ([en, ru]) =>
            `• <b>${escapeHtml(en.trim())}</b>\n  ${escapeHtml(ru.trim())}`
        )
        .join("\n\n");

    await ctx.editMessageText(text, {
      parse_mode: "HTML",
      reply_markup: lessonKeyboard(ctx, bookId, lessonId).reply_markup
    });
  } catch (error) {
    console.error(error);
    await ctx.editMessageText("Lesson not found.");
  }
});

bot.action(/^q:([^:]+):([^:]+):(\d+)$/, async (ctx) => {
  await ctx.answerCbQuery();

  const bookId = ctx.match[1];
  const lessonId = ctx.match[2];
  const qIndex = Number(ctx.match[3]);

  try {
    const lesson = await getLesson(bookId, lessonId);
    const questions = lesson.questions || [];
    const question = questions[qIndex];

    if (!question) {
      return ctx.editMessageText("🏁 <b>Practice finished!</b>\n\nGreat work.", {
        parse_mode: "HTML",
        reply_markup: lessonKeyboard(ctx, bookId, lessonId).reply_markup
      });
    }

    await ctx.editMessageText(
      `✅ <b>Question ${qIndex + 1}/${questions.length}</b>\n\n${escapeHtml(
        question.question
      )}`,
      {
        parse_mode: "HTML",
        reply_markup: questionKeyboard(ctx, bookId, lessonId, qIndex, question).reply_markup
      }
    );
  } catch (error) {
    console.error(error);
    await ctx.editMessageText("Lesson not found.");
  }
});

bot.action(/^a:([^:]+):([^:]+):(\d+):(\d+)$/, async (ctx) => {
  await ctx.answerCbQuery();

  const bookId = ctx.match[1];
  const lessonId = ctx.match[2];
  const qIndex = Number(ctx.match[3]);
  const optionIndex = Number(ctx.match[4]);

  try {
    const lesson = await getLesson(bookId, lessonId);
    const question = lesson.questions?.[qIndex];

    if (!question) {
      return ctx.editMessageText("Question not found.");
    }

    const isCorrect = optionIndex === question.answer;

    const resultText = isCorrect
      ? `✅ <b>Correct!</b>\n\n💡 ${escapeHtml(question.explanation)}`
      : `❌ <b>Not quite.</b>\n\nCorrect answer: <b>${escapeHtml(
          question.options[question.answer]
        )}</b>\n\n💡 ${escapeHtml(question.explanation)}`;

    await ctx.editMessageText(resultText, {
      parse_mode: "HTML",
      reply_markup: Markup.inlineKeyboard([
        [lessonButton(ctx, "➡️ Next", `q:${bookId}:${lessonId}:${qIndex + 1}`)],
        [lessonButton(ctx, "⬅️ Lesson", `lesson:${bookId}:${lessonId}`)]
      ]).reply_markup
    });
  } catch (error) {
    console.error(error);
    await ctx.editMessageText("Lesson not found.");
  }
});

module.exports = async function handler(req, res) {
  if (req.method !== "POST") {
    return res.status(200).send("Bot is running.");
  }

  const webhookSecret = process.env.TELEGRAM_WEBHOOK_SECRET;
  const receivedSecret = req.headers?.[TELEGRAM_WEBHOOK_HEADER];
  if (webhookSecret && (typeof receivedSecret !== "string" ||
      !signatureMatches(webhookSecret, receivedSecret))) {
    return res.status(403).send("Forbidden");
  }

  try {
    await bot.handleUpdate(req.body);
    res.status(200).send("OK");
  } catch (error) {
    console.error(error);
    res.status(500).send("Error");
  }
};
