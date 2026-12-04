(() => {
  "use strict";
  let telegram = window.Telegram?.WebApp;
  const main = document.querySelector("#main");
  const home = document.querySelector("#home");
  const brand = document.querySelector("#brand-name");
  const assignment = new URLSearchParams(location.search).get("assignment");
  const drafts = new Map();
  const lessons = new Map();
  function activityLabel({ kind, title }) {
    if (kind === "practice") return "Practice";
    if (kind === "discussion") return title;
  }
  let catalog;
  let view = 0;
  let clearGame;

  function element(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text) node.textContent = text;
    return node;
  }

  function button(text, className, action) {
    const node = element("button", className, text);
    node.type = "button";
    node.addEventListener("click", action);
    return node;
  }

  async function request(action, data = {}) {
    const response = await fetch("/api/homework", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action, ...data, assignment, initData: telegram?.initData,
        bookId: new URLSearchParams(location.search).get("book") || undefined })
    });
    const payload = await response.json();
    if (!response.ok) {
      if (payload.error === "sign-in") throw Object.assign(new Error("Open your invitation or sign in."), { signIn: true });
      if (action === "teacher-list" || action === "teacher-work") {
        if (response.status === 401 || response.status === 403) throw new Error("Open teacher reports from your Telegram teacher account.");
        if (response.status === 404) throw new Error("This homework could not be found.");
        throw new Error("Teacher reports are temporarily unavailable. Try again shortly.");
      }
      if (payload.error === "empty-work") throw new Error("Add an answer or play a game before submitting.");
      if (action === "submit" || action === "retry-submission") {
        if (response.status === 401) throw new Error("Reopen the lesson from Telegram before submitting.");
        if (response.status === 403) throw new Error("This link belongs to another Telegram account.");
        throw new Error("Homework submission is temporarily unavailable. Try again shortly.");
      }
      if (response.status === 400 && action === "check-part") throw new Error("Complete each item before checking.");
      if (response.status === 401) throw new Error("Reopen the chapter library from the bot chat.");
      if (response.status === 403) throw new Error("This link belongs to another Telegram account.");
      throw new Error(action === "catalog" ? "The chapter library is temporarily unavailable." : "The activity could not be loaded.");
    }
    return payload;
  }

  function showNotice(message) {
    main.replaceChildren(element("p", "notice", message));
    main.setAttribute("aria-busy", "false");
  }

  function locationView() {
    const params = new URLSearchParams(location.search);
    return {
      chapter: params.get("chapter"),
      lesson: params.get("lesson"),
      part: params.get("part"),
      tab: params.get("tab"),
      student: params.get("student"),
      work: params.get("work")
    };
  }

  function go(chapter, lesson, part, tab, report = {}) {
    if (!catalog) return;
    const url = new URL(location.href);
    for (const [key, value] of Object.entries({ chapter, lesson, part, tab, student: report.student, work: report.work })) {
      if (value) url.searchParams.set(key, value);
      else url.searchParams.delete(key);
    }
    if (url.href !== location.href) history.pushState(null, "", url);
    render();
  }

  function telegramBack() {
    const active = locationView();
    if (active.tab === "teacher" && active.work) go(active.chapter, null, null, "teacher");
    else go(active.part || active.tab ? active.chapter : null);
  }

  function tile(label, title, summary, detail, action) {
    const node = button("", "tile", action);
    if (label) node.append(element("span", "tile-label", label));
    const heading = element("span", "tile-title", title);
    heading.lang = "en";
    node.append(heading);
    if (summary) {
      const info = element("span", "tile-summary", summary);
      info.lang = "en";
      node.append(info);
    }
    if (detail) node.append(element("span", "tile-info", detail));
    return node;
  }

  function chapterLabel(chapter) {
    return chapter.number ? "Chapter " + chapter.number : "Chapter";
  }

  function renderCatalog() {
    const cover = document.querySelector("#book-cover").content.cloneNode(true);
    cover.querySelector(".cover-author").textContent = catalog.book.author;
    cover.querySelector(".cover-title").textContent = catalog.book.title;
    const subtitle = cover.querySelector(".cover-subtitle");
    subtitle.textContent = catalog.book.subtitle || "";
    subtitle.hidden = !catalog.book.subtitle;
    const heading = element("div", "section-heading");
    heading.append(element("h2", "", "Chapters"));
    main.replaceChildren(cover);
    if (catalog.browser) main.append(window.browserLibrary.controls(catalog));
    main.append(heading);
    if (!catalog.chapters.length) {
      main.append(element("p", "notice", "Chapter activities will appear here when published."));
      return;
    }
    const chapters = element("div", "tiles");
    for (const chapter of catalog.chapters) {
      const count = chapter.parts.filter((part) => !activityLabel(part)).length;
      const suffix = count === 1 ? "part" : "parts";
      const extra = chapter.parts.map(activityLabel).filter(Boolean);
      chapters.append(tile(chapterLabel(chapter), chapter.title, "", [count + " " + suffix, ...new Set(extra)].join(" · "), () => go(chapter.id)));
    }
    main.append(chapters);
  }

  function draft(lessonId, partId) {
    const key = ["homework", catalog.userId, catalog.book.id, lessonId, partId].join("/");
    if (!drafts.has(key)) {
      try { drafts.set(key, JSON.parse(localStorage.getItem(key)) || {}); }
      catch { drafts.set(key, {}); }
    }
    return {
      answers: drafts.get(key),
      save() {
        try { localStorage.setItem(key, JSON.stringify(drafts.get(key))); return true; }
        catch { return false; }
      }
    };
  }

  function renderChapter(chapter) {
    const heading = element("header", "page-head");
    const title = element("h1", "", chapter.title);
    title.lang = "en";
    heading.append(element("p", "muted", catalog.book.author + " · " + chapterLabel(chapter)), title);
    if (catalog.book.id === "Narnia" && chapter.number === 1) {
      heading.append(element("p", "intro", "Explore how Lucy notices the unexpected, choose precise adjectives and explain what the scene makes you imagine."));
    }
    const minutes = chapter.parts.reduce((total, part) => total + (part.minutes || 0), 0);
    if (minutes) heading.append(element("p", "muted", "About " + (Math.round(minutes / 5) * 5) + " minutes"));
    const sections = element("div", "tiles");
    chapter.parts.forEach((part, index) => {
      const progress = draft(part.lessonId, part.id).answers;
      const completed = progress.completed ? " · Complete" : "";
      const duration = part.minutes ? part.minutes + " min" : "";
      sections.append(tile(
        activityLabel(part) || "Part " + (index + 1), part.title, part.summary,
        duration + completed, () => go(chapter.id, part.lessonId, part.id)
      ));
    });
    main.replaceChildren(button("Lesson library", "back", () => go()), heading, sections);
    const actions = element("div", "actions");
    if (chapter.gameLesson) actions.append(button("Game", "secondary", () => go(chapter.id, null, null, "game")));
    actions.append(button("Submit homework", "primary", () => go(chapter.id, null, null, "submit")));
    if (catalog.canReview) actions.append(button("Teacher reports", "secondary", () => go(chapter.id, null, null, "teacher")));
    main.append(actions);
  }

  function wordCount(value) {
    return value.trim().split(/\s+/).filter(Boolean).length;
  }

  function taskField(task, answers, onSave) {
    if (task.kind === "radio") return radioField(task, answers, onSave);
    const row = element("div", "task");
    const label = element("label", "", task.label);
    const id = "response-" + task.id;
    label.htmlFor = id;
    row.append(label);
    if (task.prompt) {
      const details = element("p", "task-copy", task.prompt);
      details.id = id + "-prompt";
      row.append(details);
    }

    const input = task.kind === "choice" ? element("select") :
      task.kind === "gap" ? element("input") : element("textarea", task.kind);
    input.id = id;
    if (task.prompt) input.setAttribute("aria-describedby", id + "-prompt");
    if (task.kind === "choice") {
      input.append(element("option", "", "Choose an answer"));
      input.options[0].value = "";
      for (const option of task.choices) input.append(element("option", "", option));
    } else if (task.kind === "gap") {
      input.type = "text";
      input.maxLength = 120;
      input.autocomplete = "off";
    } else {
      input.rows = task.kind === "writing" ? 8 : 3;
      input.maxLength = 6000;
      input.spellcheck = true;
    }
    input.value = answers[task.id] || "";
    row.append(input);

    const counter = task.maxWords ? element("p", "muted counter") : null;
    const countWords = () => {
      if (counter) counter.textContent = wordCount(input.value) + " words · target " + task.minWords + "–" + task.maxWords;
    };
    if (counter) {
      row.append(counter);
      countWords();
    }
    const feedback = element("p", "feedback");
    if (task.checkable) {
      feedback.setAttribute("aria-live", "polite");
      row.append(feedback);
    }
    input.addEventListener(task.kind === "choice" ? "change" : "input", () => {
      answers[task.id] = input.value;
      countWords();
      feedback.textContent = "";
      onSave(task.checkable);
    });
    return { row, feedback };
  }

  function radioField(task, answers, onSave) {
    const row = element("div", "task");
    const options = element("fieldset", "options");
    const feedback = element("p", "feedback");
    feedback.setAttribute("aria-live", "polite");
    options.append(element("legend", "", task.label));
    for (const choice of task.choices) {
      const radio = element("input");
      radio.type = "radio";
      radio.name = task.id;
      radio.checked = answers[task.id] === choice;
      radio.addEventListener("change", () => {
        answers[task.id] = choice;
        feedback.textContent = "";
        onSave(true);
      });
      const label = element("label", "option");
      label.append(radio, element("span", "", choice));
      options.append(label);
    }
    row.append(options, feedback);
    return { row, feedback };
  }

  function sortField(task, answers, onSave) {
    const row = element("section", "task");
    row.append(element("h3", "", task.label), element("p", "task-copy", task.prompt));
    const previous = answers[task.id];
    const placements = previous && typeof previous === "object" && !Array.isArray(previous)
      ? previous : (answers[task.id] = {});
    const zones = element("div", "sort-zones");
    const groups = new Map();
    const feedback = element("p", "feedback");
    feedback.setAttribute("aria-live", "polite");
    let selected;
    let marks = new Map();

    function move(cardId, category) {
      if (!task.cards.some(({ id }) => id === cardId)) return;
      if (category) placements[cardId] = category;
      else delete placements[cardId];
      selected = undefined;
      marks = new Map();
      feedback.textContent = "";
      redraw(cardId);
      onSave(true);
    }

    function createZone(category) {
      const zone = element("div", category ? "sort-zone" : "sort-zone sort-bank");
      const target = button(category || "Card bank", "sort-target", () => selected && move(selected, category));
      const cards = element("div", "card-list");
      zone.append(target, cards);
      zone.addEventListener("dragover", (event) => {
        event.preventDefault();
        event.dataTransfer.dropEffect = "move";
        zone.classList.add("is-over");
      });
      zone.addEventListener("dragleave", (event) => {
        if (!zone.contains(event.relatedTarget)) zone.classList.remove("is-over");
      });
      zone.addEventListener("drop", (event) => {
        event.preventDefault();
        zone.classList.remove("is-over");
        move(event.dataTransfer.getData("text/plain"), category);
      });
      groups.set(category, cards);
      return zone;
    }

    function redraw(focusId) {
      for (const list of groups.values()) list.replaceChildren();
      for (const { id, text } of task.cards) {
        const mark = marks.get(id);
        const className = mark === undefined ? "sort-card" : "sort-card " + (mark ? "is-correct" : "is-incorrect");
        const card = button(text, className, () => {
          selected = selected === id ? undefined : id;
          redraw(id);
        });
        card.draggable = true;
        card.setAttribute("aria-pressed", String(id === selected));
        if (mark !== undefined) card.setAttribute("aria-label", text + (mark ? " Correct category." : " Try another category."));
        card.addEventListener("dragstart", (event) => {
          event.dataTransfer.effectAllowed = "move";
          event.dataTransfer.setData("text/plain", id);
        });
        (groups.get(placements[id]) || groups.get("")).append(card);
        if (id === focusId) card.focus();
      }
    }

    row.append(createZone(""));
    for (const category of task.categories) zones.append(createZone(category));
    row.append(zones, feedback);
    redraw();
    return {
      row,
      grade(result) {
        marks = new Map(result.cards.map(({ id, correct }) => [id, correct]));
        const count = result.cards.filter(({ correct }) => correct).length;
        feedback.textContent = count + " of " + result.cards.length + " cards correct.";
        redraw();
      }
    };
  }

  function passagePanel(part, vocabulary) {
    const words = part.glossary || vocabulary.filter((word) => word.part === part.vocabularyPart);
    if (!part.passage?.length && !words.length) return null;
    const panel = element("section", "panel");
    if (words.length) {
      const details = element("details");
      const glossary = element("ul", "glossary");
      for (const { word, meaning, example } of words) {
        const row = element("li");
        row.append(element("strong", "", word), document.createTextNode(" — " + meaning));
        if (example) row.append(element("small", "word-example", example));
        glossary.append(row);
      }
      details.append(element("summary", "", "Words in context"), glossary);
      panel.append(details);
    }
    if (part.passage?.length) {
      const details = element("details");
      const passage = element("div", "passage");
      for (const paragraph of part.passage) passage.append(element("p", "", paragraph));
      details.append(element("summary", "", "Read the passage"), passage);
      panel.append(details);
    }
    return panel;
  }

  function readingPanel(questions, answers, save) {
    const panel = element("section", "panel");
    const feedback = questions.map((item, index) => {
      const field = element("div", "task");
      const choices = element("fieldset", "options");
      choices.append(element("legend", "", item.question));
      item.options.forEach((option, optionIndex) => {
        const label = element("label", "option");
        const choice = element("input");
        choice.type = "radio";
        choice.name = "question-" + index;
        choice.checked = answers["q" + index] === optionIndex;
        choice.addEventListener("change", () => {
          answers["q" + index] = optionIndex;
          result.textContent = "";
          save(true);
        });
        label.append(choice, element("span", "", option));
        choices.append(label);
      });
      const result = element("p", "feedback");
      result.setAttribute("aria-live", "polite");
      field.append(choices, result);
      panel.append(field);
      return result;
    });
    panel.prepend(element("h2", "", "Reading checks"));
    return { panel, feedback };
  }

  function textFeedback(node, { correct, explanation }) {
    node.classList.toggle("correct", correct);
    node.textContent = (correct ? "Correct. " : "Try again. ") + explanation;
  }

  async function copyAnswers(chapter, part, answers, status) {
    const rows = part.tasks.filter((task) => {
      const answer = answers[task.id];
      return typeof answer === "string" ? answer.trim() : answer && Object.keys(answer).length;
    });
    if (!rows.length) {
      status.textContent = "Write an answer before copying.";
      return;
    }
    const text = [chapter.title, part.title, ...rows.map((task) => {
      const answer = task.kind === "sort"
        ? task.cards.filter(({ id }) => answers[task.id][id])
          .map(({ id, text }) => text + " — " + answers[task.id][id]).join("\n")
        : answers[task.id];
      return task.label + "\n" + answer;
    })].join("\n\n");
    try {
      await navigator.clipboard.writeText(text);
      status.textContent = "Answers copied.";
    } catch {
      const fallback = status.nextElementSibling?.classList.contains("copy-fallback")
        ? status.nextElementSibling : element("textarea", "copy-fallback");
      fallback.readOnly = true;
      fallback.value = text;
      fallback.setAttribute("aria-label", "Copyable answers");
      status.textContent = "Select and copy the answers from the field below.";
      status.after(fallback);
      fallback.focus();
      fallback.select();
    }
  }

  function chapterNavigation(chapter, index) {
    const details = element("details", "sidebar");
    details.open = matchMedia("(min-width: 701px)").matches;
    const nav = element("nav", "sidebar-nav");
    nav.setAttribute("aria-label", "Chapter sections");
    chapter.parts.forEach((item, itemIndex) => {
      const link = button(item.title, "sidebar-link", () => go(chapter.id, item.lessonId, item.id));
      if (index === itemIndex) link.setAttribute("aria-current", "page");
      nav.append(link);
    });
    details.append(element("summary", "", "Chapter sections"), nav);
    return details;
  }

  function chapterTabs(chapter, active) {
    const nav = element("nav", "chapter-tabs");
    nav.setAttribute("aria-label", "Chapter tabs");
    chapter.parts.forEach((part, index) => {
      const label = activityLabel(part) || "Part " + (index + 1);
      const tab = button(label, "chapter-tab", () => go(chapter.id, part.lessonId, part.id));
      if (part.id === active) tab.setAttribute("aria-current", "page");
      nav.append(tab);
    });
    const game = button("Game", "chapter-tab", () => go(chapter.id, null, null, "game"));
    if (active === "game") game.setAttribute("aria-current", "page");
    nav.append(game);
    return nav;
  }

  function mountChapterGame(work, chapter, vocabulary) {
    clearGame = window.mountVocabularyGame(work, vocabulary, draft(chapter.gameLesson, "word-game"),
      catalog.book.title + " · " + chapterLabel(chapter));
  }

  function showGame(chapter, lesson) {
    const title = element("header", "page-head");
    title.append(element("p", "muted", chapterLabel(chapter) + " · " + chapter.title),
      element("h1", "", "Vocabulary game"));
    const work = element("div");
    main.replaceChildren(button("Chapter overview", "back", () => go(chapter.id)), title,
      chapterTabs(chapter, "game"), work);
    mountChapterGame(work, chapter, lesson.vocabulary);
    const actions = element("div", "actions");
    actions.append(button("Submit homework", "primary", () => go(chapter.id, null, null, "submit")));
    work.append(actions);
  }

  function showTeacher(chapter, active) {
    if (!catalog.canReview) {
      showNotice("Open teacher reports from your Telegram teacher account.");
      return;
    }
    const heading = element("header", "page-head");
    heading.append(element("p", "muted", chapterLabel(chapter) + " · " + chapter.title),
      element("h1", "", "Teacher reports"));
    const entries = element("div");
    main.replaceChildren(button("Chapter overview", "back", () => go(chapter.id)), heading, entries);
    const openList = () => go(chapter.id, null, null, "teacher");
    const openWork = (student, work) => go(chapter.id, null, null, "teacher", { student, work });
    window.mountTeacherReview(entries, chapter, active, request, openWork, openList);
  }

  function showSubmission(chapter) {
    const heading = element("header", "page-head");
    heading.append(element("p", "muted", chapterLabel(chapter) + " · " + chapter.title),
      element("h1", "", "Your work"));
    const work = element("section", "panel");
    work.append(element("h2", "", "Send your homework"),
      element("p", "task-copy", "Send the saved answers and word game progress for this chapter to your teacher."));
    const models = chapter.parts.map((part) => ({ ...part, model: draft(part.lessonId, part.id) }));
    const game = chapter.gameLesson ? draft(chapter.gameLesson, "word-game").answers : {};

    const submission = draft(chapter.id, "homework-receipt");
    const actions = element("div", "actions");
    const status = element("p", "status");
    status.setAttribute("role", "status");
    const submit = button("Submit to teacher", "primary", () => send("submit"));
    const retry = button("Retry delivery", "secondary", () => send("retry-submission"));
    actions.append(submit, retry);
    work.append(actions, status);

    function displayReceipt(value) {
      retry.hidden = value?.delivery !== "pending";
      if (!value) {
        status.textContent = "Your homework will be sent to your teacher.";
        return;
      }
      if (value.delivery === "submitted") {
        status.textContent = "Homework submitted. Work ID " + value.id.slice(0, 12) + ".";
        return;
      }
      status.textContent = value.delivery === "delivered"
        ? "Homework sent to your teacher. Work ID " + value.id.slice(0, 12) + "."
        : "Homework saved. Delivery is pending. You can retry without creating a new copy.";
    }

    async function send(action) {
      submit.disabled = true;
      retry.disabled = true;
      status.textContent = action === "submit" ? "Submitting homework…" : "Retrying delivery…";
      try {
        const payload = action === "submit" ? {
          parts: models.map(({ lessonId, id, model }) => ({
            lessonId, partId: id, values: model.answers, checks: model.answers.checkAttempts || 0
          })),
          game: { known: game.known, stats: game.stats }
        } : { workId: submission.answers.latest?.id };
        const latest = await request(action, { ...payload, chapterId: chapter.id });
        submission.answers.latest = latest;
        submission.save();
        displayReceipt(latest);
      } catch (error) { status.textContent = error.message; }
      finally { submit.disabled = false; retry.disabled = false; }
    }

    displayReceipt(submission.answers.latest);
    const back = button("Chapter overview", "back", () => go(chapter.id));
    main.replaceChildren(back, heading, work);
  }

  function renderPart(chapter, part, lessonId, partIndex, allQuestions, vocabulary) {
    const heading = element("header", "page-head");
    heading.append(element("p", "muted", catalog.book.author + " · " + chapterLabel(chapter) + " · " + chapter.title),
      element("h1", "", part.title));
    if (part.intro) heading.append(element("p", "intro", part.intro));

    const work = element("div");
    const top = [button("Chapter overview", "back", () => go(chapter.id)), heading];
    if (chapter.gameLesson) {
      main.replaceChildren(...top, chapterTabs(chapter, part.id), work);
    } else {
      const layout = element("div", "lesson-layout");
      layout.append(chapterNavigation(chapter, partIndex), work);
      main.replaceChildren(...top, layout);
    }
    const games = part.kind === "practice" && chapter.gameLesson === lessonId && vocabulary.length
      ? element("section") : null;
    if (games) {
      const gamesHeading = element("h2", "", "Word games");
      gamesHeading.tabIndex = -1;
      games.append(gamesHeading);
      const shortcuts = element("div", "actions");
      shortcuts.append(button("Go to word games", "secondary", () => {
        gamesHeading.focus({ preventScroll: true });
        gamesHeading.scrollIntoView();
      }));
      work.append(shortcuts);
    }
    const context = passagePanel(part, vocabulary);
    if (context) work.append(context);

    const model = draft(lessonId, part.id);
    const questions = part.quiz === true ? allQuestions : (part.quiz || []).map((index) => allQuestions[index]).filter(Boolean);
    const activities = part.tasks || [];
    const tasks = activities.flatMap((item) => item.kind === "exercise" ? item.tasks : [item]);
    const checkedActivities = model.answers.checkedActivities ||= {};
    const previousCheck = model.answers.checked === true;
    const activeChecks = [];
    const status = element("p", "status", "Drafts are saved on this device.");
    status.setAttribute("role", "status");

    function saveDraft() {
      model.answers.checked = activeChecks.every((key) => checkedActivities[key] === true);
      model.answers.completed = model.answers.checked && tasks.filter((task) => !task.optional && !task.checkable)
        .every((task) => Boolean(model.answers[task.id]?.trim()));
      status.textContent = model.save() ? "Draft saved on this device." : "Draft saved for this visit only.";
    }

    function checkControls(key, reading, exercises, fields) {
      const readingQuestions = reading ? questions : [];
      const collect = () => ({
        partId: part.id, lessonId, scope: reading ? "reading" : "exercises",
        readingAnswers: readingQuestions.map((_, index) => model.answers["q" + index]),
        exerciseAnswers: Object.fromEntries(exercises.map(({ id }) => [id, model.answers[id]]))
      });
      const hasAnswers = ({ readingAnswers, exerciseAnswers }) =>
        readingAnswers.every(Number.isInteger) && exercises.every(({ kind, id, cards }) => kind === "sort"
          ? cards.every((card) => Boolean(exerciseAnswers[id]?.[card.id]))
          : Boolean(exerciseAnswers[id]?.trim()));

      activeChecks.push(key);
      if (!Object.hasOwn(checkedActivities, key)) {
        checkedActivities[key] = previousCheck && hasAnswers(collect());
      }

      const controls = element("div", "actions");
      const feedback = element("p", "status");
      feedback.setAttribute("role", "status");
      const check = button("Check answers", "primary", async () => {
        const input = collect();
        if (!hasAnswers(input)) {
          feedback.textContent = "Complete the items in this block before checking.";
          return;
        }

        const snapshot = JSON.stringify(input);
        check.disabled = true;
        feedback.textContent = "Checking…";
        try {
          const results = await request("check-part", input);
          model.answers.checkAttempts = (model.answers.checkAttempts || 0) + 1;
          if (snapshot !== JSON.stringify(collect())) {
            feedback.textContent = "Your answers changed. Check them again.";
            saveDraft();
            return;
          }
          if (reading) results.reading.forEach((result, index) => textFeedback(reading.feedback[index], result));
          for (const result of results.exercises) {
            const field = fields.get(result.id);
            if (field.grade) field.grade(result);
            else textFeedback(field.feedback, result);
          }
          feedback.textContent = "Answers checked.";
          checkedActivities[key] = true;
          saveDraft();
        } catch (error) { feedback.textContent = error.message; }
        finally { check.disabled = false; }
      });
      controls.append(check, feedback);
      return {
        controls,
        invalidate() {
          checkedActivities[key] = false;
          feedback.textContent = "";
        }
      };
    }

    if (questions.length) {
      const reading = readingPanel(questions, model.answers, () => {
        checks.invalidate();
        saveDraft();
      });
      const checks = checkControls("reading", reading, [], new Map());
      reading.panel.append(checks.controls);
      work.append(reading.panel);
    }

    function renderActivity(panel, key, items) {
      const fields = new Map();
      const lastCheckable = items.findLastIndex(({ checkable }) => checkable);
      const checks = lastCheckable < 0 ? null
        : checkControls(key, null, items.filter(({ checkable }) => checkable), fields);
      const onSave = (checkedField) => {
        if (checkedField) checks?.invalidate();
        saveDraft();
      };
      items.forEach((task, index) => {
        const field = task.kind === "sort" ? sortField(task, model.answers, onSave) : taskField(task, model.answers, onSave);
        fields.set(task.id, field);
        panel.append(field.row);
        if (index === lastCheckable) panel.append(checks.controls);
      });
      work.append(panel);
    }

    if (activities.some((activity) => activity.kind === "exercise")) {
      activities.forEach((activity, index) => {
        const panel = element("section", "panel exercise");
        panel.append(element("h2", "", (index + 1) + ". " + activity.label));
        if (activity.prompt) panel.append(element("p", "task-copy", activity.prompt));
        renderActivity(panel, "activity:" + activity.id, activity.tasks || [activity]);
      });
    } else if (tasks.length) {
      const panel = element("section", "panel");
      panel.append(element("h2", "", tasks.some(({ checkable }) => checkable) ? "Activities" : "Your response"));
      renderActivity(panel, "activities", tasks);
    }

    const actions = element("div", "actions");
    if (tasks.length) actions.append(button("Copy answers", "secondary", () => copyAnswers(chapter, { ...part, tasks }, model.answers, status)));
    const next = chapter.parts[partIndex + 1];
    if (next) actions.append(button(activityLabel(next) || (chapter.gameLesson ? "Next part" : "Next section"),
      "secondary", () => go(chapter.id, next.lessonId, next.id)));
    const submit = button("Submit homework", "secondary", () => go(chapter.id, null, null, "submit"));
    if (!games) actions.append(submit);
    work.append(actions, status);
    if (games) {
      work.append(games);
      mountChapterGame(games, chapter, vocabulary);
      const gameActions = element("div", "actions");
      gameActions.append(submit);
      games.append(gameActions);
    }
  }

  async function render() {
    const renderId = ++view;
    clearGame?.();
    clearGame = undefined;
    const active = locationView();
    const chapter = catalog.chapters.find(({ id }) => id === active.chapter);
    const partIndex = chapter?.parts.findIndex(({ id, lessonId }) => id === active.part && lessonId === active.lesson) ?? -1;
    const playing = active.tab === "game" && chapter?.gameLesson;
    telegram?.BackButton?.[chapter ? "show" : "hide"]();
    if (!chapter) {
      renderCatalog();
    } else if (active.tab === "teacher") {
      showTeacher(chapter, active);
    } else if (active.tab === "submit") {
      showSubmission(chapter);
    } else if (partIndex < 0 && !playing) {
      renderChapter(chapter);
    } else {
      showNotice("Loading the activity…");
      main.setAttribute("aria-busy", "true");
      const lessonId = playing ? chapter.gameLesson : chapter.parts[partIndex].lessonId;
      try {
        if (!lessons.has(lessonId)) lessons.set(lessonId, await request("lesson", { lessonId }));
        if (renderId !== view) return;
        const lesson = lessons.get(lessonId);
        if (playing) {
          showGame(chapter, lesson);
        } else {
          const section = lesson.parts.find((part) => part.id === chapter.parts[partIndex].id);
          if (!section) throw new Error("This part is temporarily unavailable.");
          renderPart(chapter, section, lessonId, partIndex, lesson.questions, lesson.vocabulary || []);
        }
      } catch (error) {
        if (renderId === view) {
          showNotice(error.message);
          main.prepend(button("Chapter overview", "back", () => go(chapter.id)));
        }
      }
    }
    main.setAttribute("aria-busy", "false");
    window.scrollTo({ top: 0, behavior: "instant" });
    main.tabIndex = -1;
    main.focus({ preventScroll: true });
  }

  async function start() {
    if (assignment && !telegram) {
      await new Promise((resolve) => {
        const sdk = document.createElement("script");
        sdk.src = "https://telegram.org/js/telegram-web-app.js";
        sdk.onload = resolve;
        sdk.onerror = resolve;
        document.head.append(sdk);
      });
      telegram = window.Telegram?.WebApp;
    }
    telegram?.ready();
    if (!telegram?.initData && window.browserLibrary.openLink(main, start)) return;
    home.addEventListener("click", () => go());
    telegram?.BackButton?.onClick(telegramBack);
    window.addEventListener("popstate", () => catalog && render());
    try {
      catalog = await request("catalog");
      brand.textContent = catalog.book.title + " Literature Lab";
      document.title = catalog.book.title + " Literature Lab";
      await render();
    } catch (error) {
      if (error.signIn && !telegram?.initData) window.browserLibrary.showAccess(main);
      else showNotice(error.message);
    }
  }

  start();
})();
