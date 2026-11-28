const { assignedBook, telegramUserId } = require("../lib/book-access");
const { getPrivateBook, getHomeworkIndex, getPrivateLesson, LESSON_ID_PATTERN } = require("../lib/library");

function chapterInfo(entry) {
  const fallbackNumber = Number(/^chapter(\d+)/i.exec(entry.id)?.[1]) || null;
  const number = entry.web?.chapterNumber || fallbackNumber;
  return {
    id: number ? "chapter" + number : entry.id,
    number,
    title: entry.web?.chapterTitle || entry.title
  };
}

function makeCatalog(bookId, entries) {
  const book = getPrivateBook(bookId);
  const chapters = new Map();
  for (const entry of entries) {
    const info = chapterInfo(entry);
    const chapter = chapters.get(info.id) || { ...info, parts: [] };
    const parts = entry.web?.parts || [{ id: "reading", title: entry.title }];
    chapter.parts.push(...parts.map((part) => ({ ...part, lessonId: entry.id })));
    chapters.set(info.id, chapter);
  }
  return {
    book: { id: bookId, title: book.title, author: book.authorName, subtitle: book.subtitle },
    chapters: Array.from(chapters.values()).sort((a, b) => (a.number || Infinity) - (b.number || Infinity))
  };
}

function studentLesson(lesson) {
  const questions = (lesson.questions || []).map(({ question, options }) => ({ question, options }));
  const parts = lesson.web?.parts || [{
    id: "reading", title: "Reading and homework", intro: lesson.text, tasks: [], quiz: questions.length > 0
  }];

  return { title: lesson.title, parts, questions };
}

function grade(lesson, answers) {
  const questions = lesson.questions || [];
  if (!Array.isArray(answers) || !questions.length || answers.length !== questions.length) return null;
  if (answers.some((choice, index) => !Number.isInteger(choice) ||
      choice < 0 || choice >= questions[index].options.length)) return null;

  return questions.map(({ answer, explanation }, index) => ({
    correct: answers[index] === answer, explanation
  }));
}

module.exports = async function homework(req, res) {
  res.setHeader("Cache-Control", "private, no-store");
  res.setHeader("X-Content-Type-Options", "nosniff");
  if (req.method !== "POST") return res.status(405).json({ error: "method" });

  const { initData, assignment, action, lessonId, answers } = req.body || {};
  const userId = telegramUserId(initData);
  if (!userId) return res.status(401).json({ error: "telegram" });
  const bookId = assignedBook(assignment, userId);
  if (!bookId) return res.status(403).json({ error: "assignment" });

  if (action === "catalog") {
    try {
      const { entries } = await getHomeworkIndex(bookId);
      return res.status(200).json({ ...makeCatalog(bookId, entries), userId: String(userId) });
    } catch {
      return res.status(503).json({ error: "unavailable" });
    }
  }

  if ((action !== "lesson" && action !== "check") ||
      typeof lessonId !== "string" || !LESSON_ID_PATTERN.test(lessonId)) {
    return res.status(400).json({ error: "request" });
  }

  try {
    const lesson = await getPrivateLesson(bookId, lessonId);
    if (action === "lesson") return res.status(200).json(studentLesson(lesson));

    const results = grade(lesson, answers);
    if (!results) return res.status(400).json({ error: "answers" });
    return res.status(200).json({ results });
  } catch {
    return res.status(404).json({ error: "lesson" });
  }
};
