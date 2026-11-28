(() => {
  "use strict";
  const telegram = window.Telegram?.WebApp;
  const main = document.querySelector("#main");
  const home = document.querySelector("#home");
  const brand = document.querySelector("#brand-name");
  const assignment = new URLSearchParams(location.search).get("assignment");
  const drafts = new Map();
  const lessons = new Map();
  let catalog;
  let view = 0;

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
      body: JSON.stringify({ action, ...data, assignment, initData: telegram.initData })
    });
    const payload = await response.json();
    if (!response.ok) {
      if (response.status === 401) throw new Error("Откройте оглавление заново из чата с ботом.");
      if (response.status === 403) throw new Error("Эта ссылка принадлежит другому Telegram-аккаунту.");
      throw new Error(action === "catalog" ? "Оглавление временно недоступно." : "Не удалось загрузить задание.");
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
      part: params.get("part")
    };
  }

  function go(chapter, lesson, part) {
    if (!catalog) return;
    const url = new URL(location.href);
    for (const [key, value] of Object.entries({ chapter, lesson, part })) {
      if (value) url.searchParams.set(key, value);
      else url.searchParams.delete(key);
    }
    if (url.href !== location.href) history.pushState(null, "", url);
    render();
  }

  function telegramBack() {
    const active = locationView();
    go(active.part ? active.chapter : null);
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
    return chapter.number ? "Глава " + chapter.number : "Глава";
  }

  function renderCatalog() {
    const cover = document.querySelector("#book-cover").content.cloneNode(true);
    cover.querySelector(".cover-author").textContent = catalog.book.author;
    cover.querySelector(".cover-title").textContent = catalog.book.title;
    const subtitle = cover.querySelector(".cover-subtitle");
    subtitle.textContent = catalog.book.subtitle || "";
    subtitle.hidden = !catalog.book.subtitle;
    const heading = element("div", "section-heading");
    heading.append(element("h2", "", "Главы"));
    main.replaceChildren(cover, heading);
    if (!catalog.chapters.length) {
      main.append(element("p", "notice", "Задания появятся здесь после публикации."));
      return;
    }
    const chapters = element("div", "tiles");
    for (const chapter of catalog.chapters) {
      const count = chapter.parts.length;
      const suffix = count === 1 ? "часть" : count > 1 && count < 5 ? "части" : "частей";
      chapters.append(tile(chapterLabel(chapter), chapter.title, "", count + " " + suffix, () => go(chapter.id)));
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
    heading.append(element("p", "tile-label", chapterLabel(chapter)), title);
    const sections = element("div", "tiles");
    chapter.parts.forEach((part, index) => {
      const progress = draft(part.lessonId, part.id).answers;
      const completed = progress.completed ? " · Готово" : "";
      const duration = part.minutes ? part.minutes + " мин" : "";
      sections.append(tile(
        "Часть " + (index + 1), part.title, part.summary,
        duration + completed, () => go(chapter.id, part.lessonId, part.id)
      ));
    });
    main.replaceChildren(button("К оглавлению", "back", () => go()), heading, sections);
  }

  function wordCount(value) {
    return value.trim().split(/\s+/).filter(Boolean).length;
  }

  function taskField(task, answers, onSave) {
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

    const input = task.kind === "choice" ? element("select") : element("textarea", task.kind);
    input.id = id;
    if (task.prompt) input.setAttribute("aria-describedby", id + "-prompt");
    if (task.kind === "choice") {
      input.append(element("option", "", "Choose a category"));
      input.options[0].value = "";
      for (const option of task.choices) input.append(element("option", "", option));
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
    input.addEventListener(task.kind === "choice" ? "change" : "input", () => {
      answers[task.id] = input.value;
      countWords();
      onSave();
    });
    return row;
  }

  function quizPanel(questions, lessonId, answers, save) {
    const panel = element("section", "panel");
    const feedback = [];
    questions.forEach((item, index) => {
      const task = element("div", "task");
      const choices = element("fieldset", "options");
      choices.append(element("legend", "", (index + 1) + ". " + item.question));
      item.options.forEach((option, optionIndex) => {
        const label = element("label", "option");
        const choice = element("input");
        choice.type = "radio";
        choice.name = "question-" + index;
        choice.checked = String(answers["q" + index]) === String(optionIndex);
        choice.addEventListener("change", () => {
          answers["q" + index] = optionIndex;
          answers.completed = false;
          feedback[index].textContent = "";
          save();
        });
        label.append(choice, element("span", "", option));
        choices.append(label);
      });
      feedback[index] = element("p", "feedback");
      feedback[index].setAttribute("aria-live", "polite");
      task.append(choices, feedback[index]);
      panel.append(task);
    });

    const status = element("p", "status");
    status.setAttribute("role", "status");
    const check = button("Проверить ответы", "primary", async () => {
      const selected = questions.map((_, index) => answers["q" + index]);
      if (selected.some((choice) => !Number.isInteger(choice))) {
        status.textContent = "Выберите ответ на каждый вопрос.";
        return;
      }
      check.disabled = true;
      status.textContent = "Проверяем…";
      try {
        const { results } = await request("check", { lessonId, answers: selected });
        if (selected.some((choice, index) => choice !== answers["q" + index])) {
          status.textContent = "Ответы изменились. Проверьте их ещё раз.";
          return;
        }
        results.forEach((result, index) => {
          feedback[index].classList.toggle("correct", result.correct);
          feedback[index].textContent = (result.correct ? "Correct. " : "Try again. ") + result.explanation;
        });
        answers.completed = true;
        save();
        status.textContent = results.filter((result) => result.correct).length + " из " + results.length + " верно.";
      } catch (error) { status.textContent = error.message; }
      finally { check.disabled = false; }
    });
    const actions = element("div", "actions");
    actions.append(check, status);
    panel.append(actions);
    return panel;
  }

  async function copyAnswers(chapter, part, answers, status) {
    const rows = part.tasks.filter((task) => answers[task.id]?.trim());
    if (!rows.length) {
      status.textContent = "Сначала заполните хотя бы один ответ.";
      return;
    }
    const text = [chapter.title, part.title, ...rows.map((task) => task.label + "\n" + answers[task.id])].join("\n\n");
    try {
      await navigator.clipboard.writeText(text);
      status.textContent = "Ответы скопированы.";
    } catch {
      const fallback = status.nextElementSibling?.classList.contains("copy-fallback")
        ? status.nextElementSibling : element("textarea", "copy-fallback");
      fallback.readOnly = true;
      fallback.value = text;
      fallback.setAttribute("aria-label", "Текст для копирования");
      status.textContent = "Выделите и скопируйте ответы из поля ниже.";
      status.after(fallback);
      fallback.focus();
      fallback.select();
    }
  }

  function renderPart(chapter, part, lessonId, partIndex, questions) {
    const heading = element("header", "page-head");
    const title = element("h1", "", part.title);
    title.lang = "en";
    heading.append(element("p", "tile-label", chapterLabel(chapter) + " · Часть " + (partIndex + 1)), title);
    if (part.intro) {
      const intro = element("p", "intro", part.intro);
      intro.lang = "en";
      heading.append(intro);
    }
    main.replaceChildren(button("К частям главы", "back", () => go(chapter.id)), heading);

    const model = draft(lessonId, part.id);
    if (part.tasks?.length) {
      const panel = element("section", "panel");
      panel.lang = "en";
      const status = element("p", "status", "Черновик сохраняется на этом устройстве.");
      status.setAttribute("role", "status");
      const onSave = () => {
        model.answers.completed = part.tasks.filter((task) => !task.optional)
          .every((task) => Boolean(model.answers[task.id]?.trim()));
        status.textContent = model.save() ? "Черновик сохранён на этом устройстве." : "Черновик доступен, пока открыта страница.";
      };
      for (const task of part.tasks) panel.append(taskField(task, model.answers, onSave));
      const actions = element("div", "actions");
      actions.append(button("Скопировать ответы", "secondary", () => copyAnswers(chapter, part, model.answers, status)));
      main.append(panel, actions, status);
    }
    if (part.quiz && questions.length) main.append(quizPanel(questions, lessonId, model.answers, model.save));

    const next = chapter.parts[partIndex + 1];
    if (next) {
      const actions = element("div", "actions");
      actions.append(button("Следующая часть", "secondary", () => go(chapter.id, next.lessonId, next.id)));
      main.append(actions);
    }
  }

  async function render() {
    const renderId = ++view;
    const active = locationView();
    const chapter = catalog.chapters.find(({ id }) => id === active.chapter);
    const partIndex = chapter?.parts.findIndex(({ id, lessonId }) => id === active.part && lessonId === active.lesson) ?? -1;
    telegram.BackButton?.[chapter ? "show" : "hide"]();
    if (!chapter) {
      renderCatalog();
    } else if (partIndex < 0) {
      renderChapter(chapter);
    } else {
      showNotice("Загружаем задание…");
      main.setAttribute("aria-busy", "true");
      const { lessonId, id } = chapter.parts[partIndex];
      try {
        if (!lessons.has(lessonId)) lessons.set(lessonId, await request("lesson", { lessonId }));
        if (renderId !== view) return;
        const lesson = lessons.get(lessonId);
        const section = lesson.parts.find((part) => part.id === id);
        if (!section) throw new Error("Эта часть пока недоступна.");
        renderPart(chapter, section, lessonId, partIndex, lesson.questions);
      } catch (error) {
        if (renderId === view) {
          showNotice(error.message);
          main.prepend(button("К частям главы", "back", () => go(chapter.id)));
        }
      }
    }
    main.setAttribute("aria-busy", "false");
    window.scrollTo({ top: 0, behavior: "instant" });
    main.tabIndex = -1;
    main.focus({ preventScroll: true });
  }

  async function start() {
    telegram?.ready();
    if (!telegram?.initData || !assignment) {
      showNotice("Откройте оглавление через персональную ссылку в Telegram.");
      return;
    }
    home.addEventListener("click", () => go());
    telegram.BackButton?.onClick(telegramBack);
    window.addEventListener("popstate", () => catalog && render());
    try {
      catalog = await request("catalog");
      brand.textContent = catalog.book.title;
      document.title = catalog.book.title + " · Домашние работы";
      await render();
    } catch (error) { showNotice(error.message); }
  }

  start();
})();
