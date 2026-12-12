const { browserSession } = require("../lib/browser-access");
const { assignedBook, isLinkAdmin, telegramUser } = require("../lib/book-access");
const { getPrivateBook, getHomeworkIndex, getPrivateLesson, LESSON_ID_PATTERN } = require("../lib/library");
const { submitHomework, retryHomework, listChapterHomework, getChapterHomework } = require("../lib/homework-submissions");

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
    if (entry.web?.hasVocabulary && !chapter.gameLesson) chapter.gameLesson = entry.id;
    chapters.set(info.id, chapter);
  }
  return {
    book: { id: bookId, title: book.title, author: book.authorName, subtitle: book.subtitle },
    chapters: Array.from(chapters.values()).sort((a, b) => (a.number || Infinity) - (b.number || Infinity))
  };
}

function studentTask({ solution, explanation, tasks, ...task }) {
  return {
    ...task, checkable: solution !== undefined,
    ...(Array.isArray(tasks) ? { tasks: tasks.map(studentTask) } : {})
  };
}

function responseTasks(part) {
  return (part.tasks || []).flatMap((task) => task.kind === "exercise" ? task.tasks : [task]);
}

function studentLesson(lesson) {
  const questions = (lesson.questions || []).map(({ question, options }) => ({ question, options }));
  const parts = lesson.web?.parts || [{
    id: "reading", title: "Reading and homework", intro: lesson.text, tasks: [], quiz: questions.length > 0
  }];

  return {
    title: lesson.title,
    parts: parts.map((part) => ({
      ...part,
      tasks: (part.tasks || []).map(studentTask)
    })),
    questions,
    vocabulary: lesson.web?.vocabulary || []
  };
}

function gradeReading(questions, answers) {
  if (!Array.isArray(answers) || answers.length !== questions.length ||
      answers.some((choice, index) => !Number.isInteger(choice) ||
        choice < 0 || choice >= questions[index].options.length)) return null;

  return questions.map(({ answer, explanation }, index) => ({
    correct: answers[index] === answer, explanation
  }));
}

function selectedQuestions(lesson, part) {
  const questions = lesson.questions || [];
  if (part.quiz === true) return questions;
  return (part.quiz || []).map((index) => questions[index]).filter(Boolean);
}

function normalizeAnswer(value) {
  return typeof value === "string"
    ? value.normalize("NFKC").trim().toLowerCase().replace(/[.!?,;:]+$/, "").trim()
    : "";
}

function gradeExercise(task, answer) {
  if (task.kind === "sort") {
    const cards = task.cards.map(({ id }) => ({
      id, correct: typeof answer?.[id] === "string" && answer[id] === task.solution[id],
      entered: Boolean(answer?.[id])
    }));
    if (cards.some((card) => !card.entered)) return null;
    return { id: task.id, cards: cards.map(({ id, correct }) => ({ id, correct })) };
  }

  const value = normalizeAnswer(answer);
  if (!value) return null;
  const expected = Array.isArray(task.solution) ? task.solution : [task.solution];
  const correct = expected.some((solution) => normalizeAnswer(solution) === value);
  const explanation = task.explanation || (correct ? "That category fits." : "Try a different category.");
  return { id: task.id, correct, explanation };
}

function gradePart(lesson, partId, readingAnswers, exerciseAnswers, scope) {
  const part = lesson.web?.parts.find(({ id }) => id === partId) ||
    (!lesson.web && partId === "reading" ? { quiz: true, tasks: [] } : null);
  if (!part) return null;

  const questions = scope === "exercises" ? [] : selectedQuestions(lesson, part);
  const reading = gradeReading(questions, readingAnswers);
  if (!reading || (scope === "reading" && !questions.length)) return null;

  let tasks = scope === "reading" ? [] : responseTasks(part).filter(({ solution }) => solution !== undefined);
  if (scope === "exercises") {
    if (!exerciseAnswers || typeof exerciseAnswers !== "object" || Array.isArray(exerciseAnswers)) return null;
    const ids = Object.keys(exerciseAnswers);
    tasks = tasks.filter(({ id }) => Object.hasOwn(exerciseAnswers, id));
    if (!ids.length || ids.length !== tasks.length) return null;
  }
  const exercises = tasks.map((task) => gradeExercise(task, exerciseAnswers?.[task.id]));
  if (exercises.some((result) => result === null)) return null;
  return { reading, exercises };
}

function nonnegativeCount(value) {
  return Number.isSafeInteger(value) && value >= 0 ? Math.min(value, 1_000_000) : 0;
}

function submittedText(value) {
  return typeof value === "string" ? value.trim().slice(0, 6000) : "";
}

function partWork(meta, lesson, supplied) {
  const part = lesson.web?.parts.find(({ id }) => id === meta.id) ||
    { title: meta.title, tasks: [], quiz: true };
  const answers = supplied?.values || {};
  const rows = [];
  const score = { correct: 0, incorrect: 0, unanswered: 0, checks: nonnegativeCount(supplied?.checks) };

  function addAnswer(label, answer, correct) {
    const status = correct === null ? "" : !answer ? "unanswered" : correct ? "correct" : "incorrect";
    if (status) score[status]++;
    rows.push({ label, answer, status });
  }

  selectedQuestions(lesson, part).forEach((question, index) => {
    const choice = answers["q" + index];
    const selected = Number.isInteger(choice) ? question.options[choice] : null;
    addAnswer(question.question, selected || "", choice === question.answer);
  });
  for (const task of responseTasks(part)) {
    const value = Object.hasOwn(answers, task.id) ? answers[task.id] : undefined;
    if (task.kind === "sort") {
      for (const card of task.cards) {
        const category = value && Object.hasOwn(value, card.id) ? submittedText(value[card.id]) : "";
        const selected = task.categories.includes(category) ? category : "";
        addAnswer(task.label + " — " + card.text, selected, selected === task.solution[card.id]);
      }
      continue;
    }

    const answer = submittedText(value);
    const correct = task.solution === undefined ? null : Boolean(gradeExercise(task, answer)?.correct);
    addAnswer(task.label, answer, correct);
  }
  return { title: part.title, score, rows };
}

function gameWork(game, vocabulary) {
  const modes = [["learn", "Learn"], ["match", "Match"], ["blast", "Blast"]].map(([key, name]) => {
    const correct = nonnegativeCount(game?.stats?.[key]?.correct);
    const incorrect = nonnegativeCount(game?.stats?.[key]?.incorrect);
    return { name, correct, incorrect, attempts: correct + incorrect };
  });
  const total = modes.reduce((sum, mode) => ({
    correct: sum.correct + mode.correct, incorrect: sum.incorrect + mode.incorrect,
    attempts: sum.attempts + mode.attempts
  }), { correct: 0, incorrect: 0, attempts: 0 });
  const known = new Set(Array.isArray(game?.known) ? game.known : []);
  return { modes, total, known: vocabulary.filter(({ id }) => known.has(id)).length };
}

function studentReceipt({ id, savedAt, delivery }) {
  return { id, savedAt, delivery };
}

async function submission(bookId, student, body, res) {
  const { action, chapterId, parts: supplied, game, workId } = body;
  if (typeof chapterId !== "string" || !LESSON_ID_PATTERN.test(chapterId)) {
    return res.status(400).json({ error: "request" });
  }

  const scope = { bookId, chapterId, userId: student.id };
  if (action === "retry-submission") {
    const last = await retryHomework(scope, workId);
    return last ? res.status(200).json(studentReceipt(last)) : res.status(404).json({ error: "submission" });
  }

  if (!Array.isArray(supplied) || supplied.length > 100 || JSON.stringify(body).length > 300_000) {
    return res.status(400).json({ error: "request" });
  }
  const { entries } = await getHomeworkIndex(bookId);
  const catalog = makeCatalog(bookId, entries);
  const chapter = catalog.chapters.find(({ id }) => id === chapterId);
  if (!chapter) return res.status(404).json({ error: "chapter" });

  const lessonIds = [...new Set(chapter.parts.map(({ lessonId }) => lessonId))];
  const lessons = new Map(await Promise.all(lessonIds.map(async (id) => [id, await getPrivateLesson(bookId, id)])));
  const parts = chapter.parts.map((part) => partWork(part, lessons.get(part.lessonId),
    supplied.find((candidate) => candidate?.lessonId === part.lessonId && candidate?.partId === part.id)));
  const gameResult = gameWork(game, lessons.get(chapter.gameLesson)?.web?.vocabulary || []);
  if (!parts.some(({ rows }) => rows.some(({ answer }) => answer)) && !gameResult.total.attempts && !gameResult.known) {
    return res.status(400).json({ error: "empty-work" });
  }

  const result = await submitHomework(scope, {
    student, chapterId, chapterTitle: chapter.title, bookTitle: catalog.book.title,
    parts, game: gameResult
  });
  return res.status(200).json(studentReceipt(result));
}

module.exports = async function homework(req, res) {
  res.setHeader("Cache-Control", "private, no-store");
  res.setHeader("X-Content-Type-Options", "nosniff");
  if (req.method !== "POST") return res.status(405).json({ error: "method" });

  const { initData, assignment, action, lessonId, partId, answers, readingAnswers, exerciseAnswers } = req.body || {};
  const browser = !initData && browserSession(req);
  let student = browser && { id: browser.id, name: browser.name };
  let assignmentToken;
  if (!browser) {
    for (const token of [process.env.BOT_TOKEN, process.env.BOOKS_BOT_TOKEN]) {
      if (!token) continue;
      student = telegramUser(initData, token);
      if (student) {
        assignmentToken = token;
        break;
      }
    }
  }
  if (!student) return res.status(401).json({ error: initData ? "telegram" : "sign-in" });
  const userId = student.id;
  const teacher = browser ? browser.role === "teacher" : isLinkAdmin(userId);
  const bookId = browser
    ? (teacher ? req.body.bookId || "Narnia" : browser.bookId)
    : assignedBook(assignment, userId, undefined, assignmentToken);
  if (typeof bookId !== "string" || !getPrivateBook(bookId)) {
    return res.status(403).json({ error: "assignment" });
  }

  if (action === "teacher-list" || action === "teacher-work") {
    if (!teacher) return res.status(403).json({ error: "teacher" });
    const { chapterId, cursor, studentId, workId } = req.body;
    if (typeof chapterId !== "string" || !LESSON_ID_PATTERN.test(chapterId) ||
        (cursor !== undefined && cursor !== null && (typeof cursor !== "string" || cursor.length > 4096))) {
      return res.status(400).json({ error: "request" });
    }

    try {
      if (action === "teacher-list") return res.status(200).json(await listChapterHomework(bookId, chapterId, cursor));
      const report = await getChapterHomework(bookId, chapterId, studentId, workId);
      return report ? res.status(200).json(report) : res.status(404).json({ error: "submission" });
    } catch {
      return res.status(503).json({ error: "teacher-unavailable" });
    }
  }

  if (action === "submit" || action === "retry-submission") {
    try {
      return await submission(bookId, student, req.body, res);
    } catch {
      return res.status(503).json({ error: "submission-unavailable" });
    }
  }

  if (action === "catalog") {
    try {
      const { entries } = await getHomeworkIndex(bookId);
      return res.status(200).json({ ...makeCatalog(bookId, entries), userId: String(userId), canReview: teacher, browser: Boolean(browser) });
    } catch {
      return res.status(503).json({ error: "unavailable" });
    }
  }

  if ((!["lesson", "check", "check-part"].includes(action)) ||
      typeof lessonId !== "string" || !LESSON_ID_PATTERN.test(lessonId)) {
    return res.status(400).json({ error: "request" });
  }

  try {
    const lesson = await getPrivateLesson(bookId, lessonId);
    if (action === "lesson") return res.status(200).json(studentLesson(lesson));

    if (action === "check-part") {
      const { scope } = req.body;
      if (scope !== undefined && scope !== "reading" && scope !== "exercises") {
        return res.status(400).json({ error: "request" });
      }
      const results = gradePart(lesson, partId, readingAnswers, exerciseAnswers, scope);
      return results ? res.status(200).json(results) : res.status(400).json({ error: "answers" });
    }

    const results = gradeReading(lesson.questions || [], answers);
    if (!results) return res.status(400).json({ error: "answers" });
    return res.status(200).json({ results });
  } catch {
    return res.status(404).json({ error: "lesson" });
  }
};
