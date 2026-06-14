const { Telegraf, Markup } = require("telegraf");
const fs = require("fs/promises");
const path = require("path");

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
const LEVELS = ["B2", "C1", "C2"];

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

function lessonKeyboard(bookId, lessonId, lesson) {
  const chapterTitle = getChapterTitle(lesson);

  return Markup.inlineKeyboard([
    [
      Markup.button.callback("📖 Text B2", `text:${bookId}:${lessonId}:B2`),
      Markup.button.callback("📖 Text C1", `text:${bookId}:${lessonId}:C1`),
      Markup.button.callback("📖 Text C2", `text:${bookId}:${lessonId}:C2`)
    ],
    [Markup.button.callback("🎧 Audio", `audio:${bookId}:${lessonId}`)],
    [
      Markup.button.callback("🟦 B2 Quizlet", `quizlet:${bookId}:${lessonId}:B2`),
      Markup.button.callback("🟪 C1 Quizlet", `quizlet:${bookId}:${lessonId}:C1`),
      Markup.button.callback("🟥 C2 Quizlet", `quizlet:${bookId}:${lessonId}:C2`)
    ],
    [Markup.button.callback("✅ Practice", `q:${bookId}:${lessonId}:0`)],
    [Markup.button.callback("⬅️ Chapters", `book:${bookId}`)]
  ]);
}

function questionKeyboard(bookId, lessonId, qIndex, question) {
  return Markup.inlineKeyboard(
    question.options.map((option, optionIndex) => [
      Markup.button.callback(option, `a:${bookId}:${lessonId}:${qIndex}:${optionIndex}`)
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

bot.start(async (ctx) => {
  const payload = ctx.startPayload;

  if (payload) {
    try {
      let bookId = DEFAULT_BOOK_ID;
      let lessonId = payload;

      if (payload.includes(":")) {
        const parts = payload.split(":");
        bookId = parts[0] || DEFAULT_BOOK_ID;
        lessonId = parts[1];
      }

      const lesson = await getLesson(bookId, lessonId);

      return ctx.reply(lessonHeader(lesson), {
        parse_mode: "HTML",
        reply_markup: lessonKeyboard(bookId, lessonId, lesson).reply_markup
      });
    } catch {
      // если payload битый — просто показываем меню книг
    }
  }

  await ctx.reply("📚 Choose a book:", booksMenu());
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
      reply_markup: lessonKeyboard(bookId, lessonId, lesson).reply_markup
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
        reply_markup: lessonKeyboard(bookId, lessonId, lesson).reply_markup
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
        reply_markup: lessonKeyboard(bookId, lessonId, lesson).reply_markup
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
      reply_markup: lessonKeyboard(bookId, lessonId, lesson).reply_markup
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
        reply_markup: lessonKeyboard(bookId, lessonId, lesson).reply_markup
      });
    }

    await ctx.editMessageText(
      `✅ <b>Question ${qIndex + 1}/${questions.length}</b>\n\n${escapeHtml(
        question.question
      )}`,
      {
        parse_mode: "HTML",
        reply_markup: questionKeyboard(bookId, lessonId, qIndex, question).reply_markup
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
        [Markup.button.callback("➡️ Next", `q:${bookId}:${lessonId}:${qIndex + 1}`)],
        [Markup.button.callback("⬅️ Lesson", `lesson:${bookId}:${lessonId}`)]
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

  try {
    await bot.handleUpdate(req.body);
    res.status(200).send("OK");
  } catch (error) {
    console.error(error);
    res.status(500).send("Error");
  }
};
