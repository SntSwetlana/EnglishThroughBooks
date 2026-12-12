const { Composer, Telegraf, Markup } = require("telegraf");
const fs = require("fs/promises");
const path = require("path");
const { Readable } = require("node:stream");
const privateBooks = require("../lib/book-catalog.json");
const { makeInvitation } = require("../lib/browser-access");
const {
  LESSON_ID_PATTERN, getPrivateBook, getHomeworkIndex, getPrivateLesson, getPrivateAudio
} = require("../lib/library");
const {
  HOMEWORK_URL, BOOK_LINK_PREFIX, constantTimeMatch, personalSignature, makeBookAssignment, assignedBook, isLinkAdmin
} = require("../lib/book-access");

const commands = new Composer();

const BOOKS = {
  theHG: {
    title: "The Hunger Games",
    authorName: "Suzanne Collins",
    lessonsDir: path.join(__dirname, "..", "data", "theHG", "1", "lessons")
  },
  HP1: {
    title: "Harry Potter and the Philosopher's Stone",
    authorName: "J. K. Rowling",
    lessonsDir: path.join(__dirname, "..", "data", "HarryPotter01", "001", "lessons")
  }
};

const MINI_APP_BOOKS = {
  ...privateBooks,
  Durrell: {
    title: "My Family and Other Animals",
    authorName: "Gerald Durrell",
    url: "https://homeworks-lac.vercel.app/"
  }
};

const BOOK_COMMANDS = {
  hunger_games: "theHG",
  harry_potter: "HP1",
  narnia: "Narnia",
  lord_of_the_flies: "LordOfTheFlies",
  durrell: "Durrell"
};

const DEFAULT_BOOK_ID = "theHG";
const BOOKS_BOT_USERNAME = "EnglishThroughBooks_bot";
const REVIEW_LINK_PATTERN = /^review_([A-Za-z0-9]{1,44})$/;
const CALLBACK_PREFIX = "p:";
const TELEGRAM_WEBHOOK_HEADER = "x-telegram-bot-api-secret-token";
const LINK_UNAVAILABLE = "This book link is unavailable for your account.";
const HOMEWORK_PER_PAGE = 10;
const PRIVATE_CHAT = "private";
const BOOK_ID_PATTERN = /^[A-Za-z0-9]{1,44}$/;
const STUDENT_ID_PATTERN = /^(?:Telegram ID:\s*)?([1-9]\d{0,15})$/i;
const BOOK_LINK_PROMPT_INTRO = "Reply to this message with the student's Telegram ID. They can find it with /myid.";
const PROMPT_SUFFIX = "\nBook code: ";

function assignableBook(bookId) {
  if (Object.hasOwn(MINI_APP_BOOKS, bookId)) return MINI_APP_BOOKS[bookId];
  return Object.hasOwn(BOOKS, bookId) ? BOOKS[bookId] : undefined;
}

function canIssueBookLinks(ctx) {
  return ctx.chat?.type === PRIVATE_CHAT && isLinkAdmin(ctx.from.id);
}

function parseStudentId(text) {
  return STUDENT_ID_PATTERN.exec(text.trim())?.[1];
}

function sendBookLink(ctx, studentId, bookId) {
  if (!ctx.state.verifiedWebhook) {
    return ctx.reply("Personal book links require a verified Telegram webhook.");
  }
  const assignment = makeBookAssignment(studentId, bookId, ctx.state.botToken);
  return ctx.reply("https://t.me/" + ctx.botInfo.username + "?start=" + assignment, {
    link_preview_options: { is_disabled: true }
  });
}

function lessonButton(ctx, label, callbackData) {
  if (!ctx.state.personalBookAccess) {
    return Markup.button.callback(label, callbackData);
  }

  const signature = personalSignature(ctx.from.id, "button", callbackData, ctx.state.botToken);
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

function studentBooksCatalog() {
  const formatBooks = (books) => Object.values(books).map((book) =>
    "• " + escapeHtml(book.subtitle || book.title) + " — " + escapeHtml(book.authorName)
  ).join("\n");

  return {
    text: [
      "📚 <b>English Through Books</b>",
      "<b>Open in this bot</b>\n" + formatBooks(BOOKS),
      "<b>Available with a personal link</b>\n" + formatBooks(MINI_APP_BOOKS),
      "Ask your teacher for a personal link to open the assigned book."
    ].join("\n\n"),
    options: { parse_mode: "HTML", ...booksMenu() }
  };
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

async function chapterMenu(ctx, bookId = DEFAULT_BOOK_ID) {
  const chapters = await getChapters(bookId);
  const rows = Object.keys(chapters).map((title, index) => [
    lessonButton(ctx, title, "chapter:" + bookId + ":" + index)
  ]);
  if (!ctx.state.personalBookAccess) rows.push([Markup.button.callback("⬅️ Books", "books")]);
  return Markup.inlineKeyboard(rows);
}

async function chapterPartsMenu(ctx, bookId, chapterTitle) {
  const chapters = await getChapters(bookId);
  const parts = chapters[chapterTitle] || [];
  const rows = parts.map(([lessonId, lesson]) => [
    lessonButton(ctx, lesson.part, "lesson:" + bookId + ":" + lessonId)
  ]);
  rows.push([lessonButton(ctx, "⬅️ Back to chapters", "book:" + bookId)]);
  if (!ctx.state.personalBookAccess) rows.push([Markup.button.callback("⬅️ Books", "books")]);
  return Markup.inlineKeyboard(rows);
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
      lessonButton(ctx, "🟦 B2 Quizlet", `v:${bookId}:${lessonId}:B2`),
      lessonButton(ctx, "🟪 C1 Quizlet", `v:${bookId}:${lessonId}:C1`),
      lessonButton(ctx, "🟥 C2 Quizlet", `v:${bookId}:${lessonId}:C2`)
    ],
    [lessonButton(ctx, "✅ Practice", `q:${bookId}:${lessonId}:0`)],
    [getPrivateBook(bookId)
      ? lessonButton(ctx, "⬅️ Homework", `homework:${bookId}:0`)
      : lessonButton(ctx, "⬅️ Chapters", `book:${bookId}`)]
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

function homeworkButton(bookId, assignment, label) {
  const book = MINI_APP_BOOKS[bookId];
  const url = new URL(book.url || HOMEWORK_URL);
  if (!book.url) url.searchParams.set("assignment", assignment);
  return Markup.button.webApp(label, url.href);
}

function openHomework(ctx, bookId, assignment) {
  const book = MINI_APP_BOOKS[bookId];
  const label = bookId === "Durrell" ? "Durrell · Homework" : "Open chapter library";
  return ctx.reply("📚 " + book.title,
    Markup.inlineKeyboard([[homeworkButton(bookId, assignment, label)]]));
}

function isBooksBot(ctx) {
  return ctx.botInfo.username.toLowerCase() === BOOKS_BOT_USERNAME.toLowerCase();
}

function showHomeworkHome(ctx) {
  if (ctx.chat?.type !== PRIVATE_CHAT) return;

  if (canIssueBookLinks(ctx)) {
    const rows = Object.entries(MINI_APP_BOOKS).map(([bookId, book]) => {
      const label = (bookId === "Durrell" ? "Durrell" : book.title) + " · Homework";
      return [homeworkButton(bookId, makeBookAssignment(ctx.from.id, bookId, ctx.state.botToken), label)];
    });
    return ctx.reply("HomeWorks\n\nOpen assignments and teacher reports. For a Narnia browser invitation, use /narniaweb followed by the student's name.",
      Markup.inlineKeyboard(rows));
  }

  return ctx.reply("HomeWorks\n\nOpen the homework link your teacher sent you. Keep that link to return to earlier chapters and your saved drafts.");
}

commands.start(async (ctx) => {
  const payload = ctx.startPayload;
  const review = REVIEW_LINK_PATTERN.exec(payload || "");
  if (review || payload?.startsWith(BOOK_LINK_PREFIX)) {
    if (!ctx.state.verifiedWebhook || ctx.chat.type !== PRIVATE_CHAT) {
      return ctx.reply(LINK_UNAVAILABLE);
    }
    if (review) {
      const [, bookId] = review;
      if (!isLinkAdmin(ctx.from.id) || !Object.hasOwn(MINI_APP_BOOKS, bookId)) return ctx.reply(LINK_UNAVAILABLE);
      return openHomework(ctx, bookId, makeBookAssignment(ctx.from.id, bookId, ctx.state.botToken));
    }

    const bookId = assignedBook(payload, ctx.from.id, assignableBook, ctx.state.botToken);
    if (!bookId) return ctx.reply(LINK_UNAVAILABLE);
    if (Object.hasOwn(MINI_APP_BOOKS, bookId)) return openHomework(ctx, bookId, payload);

    ctx.state.personalBookAccess = true;
    return ctx.reply(BOOKS[bookId].title + "\n\nChoose a chapter:", await chapterMenu(ctx, bookId));
  }

  if (!isBooksBot(ctx)) return showHomeworkHome(ctx);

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

  const { text, options } = studentBooksCatalog();
  return ctx.reply(text, options);
});

commands.command("myid", (ctx) => {
  if (ctx.chat.type === PRIVATE_CHAT) {
    return ctx.reply(`Telegram ID: ${ctx.from.id}`);
  }
});

commands.command("homework", (ctx) => {
  if (!isBooksBot(ctx)) return showHomeworkHome(ctx);
});

commands.command("books", (ctx) => {
  if (ctx.chat.type !== PRIVATE_CHAT) return;
  if (!isBooksBot(ctx)) {
    return ctx.reply("The book catalogue is in @" + BOOKS_BOT_USERNAME + ".",
      Markup.inlineKeyboard([[Markup.button.url("Open English Through Books", "https://t.me/" + BOOKS_BOT_USERNAME)]]));
  }
  if (!canIssueBookLinks(ctx)) {
    const { text, options } = studentBooksCatalog();
    return ctx.reply(text, options);
  }

  const rows = Object.entries({ ...MINI_APP_BOOKS, ...BOOKS }).map(([bookId, book]) => [
    Markup.button.callback(book.subtitle || book.title, "issue:" + bookId)
  ]);
  return ctx.reply("Choose a book to create a personal access link.", Markup.inlineKeyboard(rows));
});

commands.command("booklink", (ctx) => {
  if (!canIssueBookLinks(ctx)) return;
  const fields = ctx.payload.trim().split(/\s+/);
  const bookId = fields.pop();
  const studentId = parseStudentId(fields.join(" "));
  if (!studentId || !BOOK_ID_PATTERN.test(bookId)) {
    return ctx.reply("Use /books to choose a book, or enter /booklink <Telegram ID> <book ID>.");
  }
  if (!assignableBook(bookId)) return ctx.reply("Book not found. Use /books to see the available books.");
  return sendBookLink(ctx, studentId, bookId);
});

commands.command("narniaweb", async (ctx) => {
  if (!canIssueBookLinks(ctx) || !ctx.state.verifiedWebhook) return;

  try {
    const url = await makeInvitation("Narnia", ctx.payload);
    if (!url) return ctx.reply("Use /narniaweb <student name> (up to 100 characters).");
    return ctx.reply(url + "\n\nCopy and send the full link to your student. They can activate it in one browser within seven days.", {
      entities: [{ type: "url", offset: 0, length: url.length }],
      link_preview_options: { is_disabled: true },
      reply_markup: { inline_keyboard: [[{ text: "Copy student link", copy_text: { text: url } }]] }
    });
  } catch {
    return ctx.reply("Browser invitations are temporarily unavailable. Try again shortly.");
  }
});

function bookLinkPrompt(bookId, book) {
  return BOOK_LINK_PROMPT_INTRO + " Send the digits or paste the full /myid reply.\n\n" +
    (book.subtitle || book.title) + PROMPT_SUFFIX + bookId;
}

for (const [command, bookId] of Object.entries(BOOK_COMMANDS)) {
  commands.command(command, async (ctx) => {
    if (ctx.chat.type !== PRIVATE_CHAT) return;

    const book = assignableBook(bookId);
    if (canIssueBookLinks(ctx)) {
      if (!ctx.state.verifiedWebhook) return ctx.reply(LINK_UNAVAILABLE);
      return ctx.reply(bookLinkPrompt(bookId, book), Markup.forceReply());
    }

    if (Object.hasOwn(MINI_APP_BOOKS, bookId)) {
      const title = book.subtitle || book.title;
      return ctx.reply("Open the personal link your teacher sent for " + title +
        ". Ask your teacher for a link if you need one.");
    }

    return ctx.reply(book.title + "\n\nChoose a chapter:", await chapterMenu(ctx, bookId));
  });
}

commands.action(/^issue:([A-Za-z0-9]{1,44})$/, async (ctx) => {
  const bookId = ctx.match[1];
  const book = assignableBook(bookId);
  if (!canIssueBookLinks(ctx) || !book || !ctx.state.verifiedWebhook) {
    return ctx.answerCbQuery(LINK_UNAVAILABLE, { show_alert: true });
  }
  await ctx.answerCbQuery();
  return ctx.reply(bookLinkPrompt(bookId, book), Markup.forceReply());
});

commands.on("text", (ctx) => {
  if (!canIssueBookLinks(ctx)) return;
  const prompt = ctx.message.reply_to_message;
  if (prompt?.from?.id !== ctx.botInfo.id || typeof prompt.text !== "string") return;

  const bookId = prompt.text.split(PROMPT_SUFFIX).at(-1);
  const book = assignableBook(bookId);
  if (!book || !prompt.text.startsWith(BOOK_LINK_PROMPT_INTRO)) return;

  const studentId = parseStudentId(ctx.message.text);
  if (!studentId) {
    return ctx.reply("Reply with the numeric Telegram ID (123456789) or the full /myid reply (Telegram ID: 123456789).");
  }
  return sendBookLink(ctx, studentId, bookId);
});

commands.on("callback_query", async (ctx, next) => {
  const callback = ctx.callbackQuery;
  const data = callback.data;
  if (!data) return next();

  if (data.startsWith(CALLBACK_PREFIX)) {
    const end = data.lastIndexOf(":");
    const action = data.slice(CALLBACK_PREFIX.length, end);
    const signature = data.slice(end + 1);
    const expected = personalSignature(ctx.from.id, "button", action, ctx.state.botToken);

    if (!ctx.state.verifiedWebhook || ctx.chat?.type !== PRIVATE_CHAT ||
        end < CALLBACK_PREFIX.length ||
        !constantTimeMatch(expected, signature)) {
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

commands.action(/^homework:([^:]+):(\d+)$/, async (ctx) => {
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

commands.action("books", async (ctx) => {
  await ctx.answerCbQuery();

  const { text, options } = studentBooksCatalog();
  return ctx.editMessageText(text, options);
});

commands.action(/^book:([^:]+)$/, async (ctx) => {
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
    reply_markup: (await chapterMenu(ctx, bookId)).reply_markup
  });
});

commands.action("chapters", async (ctx) => {
  await ctx.answerCbQuery();

  await ctx.editMessageText("📚 Choose a chapter:", {
    reply_markup: (await chapterMenu(ctx)).reply_markup
  });
});

commands.action(/^chapter:([^:]+):(\d+)$/, async (ctx) => {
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
      reply_markup: (await chapterPartsMenu(ctx, bookId, chapterTitle)).reply_markup
    });
  } catch (error) {
    console.error(error);
    await ctx.editMessageText("Chapter not found.");
  }
});

commands.action(/^lesson:([^:]+):(.+)$/, async (ctx) => {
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

commands.action(/^text:([^:]+):([^:]+):(B2|C1|C2)$/, async (ctx) => {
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

commands.action(/^audio:([^:]+):([^:]+)$/, async (ctx) => {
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

commands.action(/^(?:quizlet|v):([^:]+):([^:]+):(B2|C1|C2)$/, async (ctx) => {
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

commands.action(/^q:([^:]+):([^:]+):(\d+)$/, async (ctx) => {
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

commands.action(/^a:([^:]+):([^:]+):(\d+):(\d+)$/, async (ctx) => {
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

function createBot(token) {
  if (!token) return null;
  const bot = new Telegraf(token);
  bot.use((ctx, next) => {
    ctx.state.botToken = token;
    ctx.state.verifiedWebhook = true;
    return next();
  });
  bot.use(commands.middleware());
  return bot;
}

const webhookBots = [
  { bot: createBot(process.env.BOT_TOKEN), secret: process.env.TELEGRAM_WEBHOOK_SECRET },
  { bot: createBot(process.env.BOOKS_BOT_TOKEN), secret: process.env.BOOKS_WEBHOOK_SECRET }
];

module.exports = async function handler(req, res) {
  if (req.method !== "POST") {
    return res.status(200).send("Bot is running.");
  }

  const receivedSecret = req.headers?.[TELEGRAM_WEBHOOK_HEADER];
  const matches = webhookBots.filter(({ bot, secret }) => bot && secret && constantTimeMatch(secret, receivedSecret));
  if (matches.length !== 1) {
    return res.status(403).send("Forbidden");
  }

  try {
    await matches[0].bot.handleUpdate(req.body);
    res.status(200).send("OK");
  } catch (error) {
    console.error(error);
    res.status(500).send("Error");
  }
};
