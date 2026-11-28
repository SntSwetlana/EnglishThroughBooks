(() => {
  "use strict";

  function node(tag, text, className) {
    const element = document.createElement(tag);
    if (text) element.textContent = text;
    if (className) element.className = className;
    return element;
  }

  function action(text, run, className = "secondary") {
    const button = node("button", text, className);
    button.type = "button";
    button.addEventListener("click", run);
    return button;
  }

  function dateLabel(value) {
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? "" : new Intl.DateTimeFormat("en-GB", {
      dateStyle: "medium", timeStyle: "short"
    }).format(date);
  }

  function mark(status) {
    const badges = {
      correct: ["✓", "Correct"],
      incorrect: ["✗", "Incorrect"],
      unanswered: ["–", "Unanswered"]
    };
    if (!Object.hasOwn(badges, status)) return null;
    const [symbol, label] = badges[status];
    const badge = node("span", "", "answer-mark " + status);
    const icon = node("span", symbol, "mark-symbol");
    icon.setAttribute("aria-hidden", "true");
    badge.append(icon, node("span", label));
    return badge;
  }

  function scoreTiles(score) {
    const tiles = node("div", "", "teacher-scores");
    for (const status of ["correct", "incorrect", "unanswered"]) {
      const tile = node("div", "", "teacher-score " + status);
      tile.append(mark(status), node("strong", String(score[status] || 0)));
      tiles.append(tile);
    }
    return tiles;
  }

  function scoreTotals(parts) {
    const result = { correct: 0, incorrect: 0, unanswered: 0, checks: 0 };
    for (const part of parts) {
      const score = part.score || part;
      for (const key of Object.keys(result)) result[key] += score[key] || 0;
    }
    return result;
  }

  function renderPart(part) {
    const section = node("section", "", "panel teacher-part");
    section.append(node("h2", part.title), scoreTiles(part.score),
      node("p", "Checks on this device: " + part.score.checks, "muted teacher-checks"));
    const list = node("div", "", "teacher-answers");

    for (const { label, answer, status } of part.rows) {
      const row = node("article", "", "teacher-answer");
      const heading = node("div", "", "teacher-answer-head");
      heading.append(node("h3", label));
      const badge = mark(status);
      if (badge) heading.append(badge);
      row.append(heading, node("p", answer || "No response", answer ? "teacher-answer-text" : "teacher-answer-empty"));
      list.append(row);
    }
    section.append(list);
    return section;
  }

  const modes = { learn: "Learn", match: "Match", blast: "Blast" };
  function resultCount(value) { return Number.isSafeInteger(value) && value >= 0 ? value : 0; }

  function gameResultsTable(stats = {}) {
    const table = node("table", "", "results-table");
    const header = node("tr");
    for (const label of ["Mode", "Correct", "Incorrect", "Attempts"]) {
      const column = node("th", label);
      column.scope = "col";
      header.append(column);
    }
    const head = node("thead");
    head.append(header);
    const body = node("tbody");
    let totalCorrect = 0;
    let totalIncorrect = 0;
    function append(name, correct, incorrect) {
      const row = node("tr");
      const label = node("th", name);
      label.scope = "row";
      row.append(label, ...[correct, incorrect, correct + incorrect].map((value) => node("td", String(value))));
      body.append(row);
    }

    for (const [key, name] of Object.entries(modes)) {
      const correct = resultCount(stats[key]?.correct);
      const incorrect = resultCount(stats[key]?.incorrect);
      totalCorrect += correct;
      totalIncorrect += incorrect;
      append(name, correct, incorrect);
    }
    append("Total", totalCorrect, totalIncorrect);
    table.append(head, body);
    return table;
  }

  function renderGame(game) {
    const section = node("section", "", "panel teacher-game");
    section.append(node("h2", "Lexi Orbit"),
      node("p", "Words marked known: " + game.known, "muted teacher-checks"));
    const stats = Object.fromEntries(game.modes.map((mode) => [mode.name.toLowerCase(), mode]));
    const table = gameResultsTable(stats);
    const columns = table.tHead.rows[0].cells;
    columns[1].replaceChildren(mark("correct"));
    columns[2].replaceChildren(mark("incorrect"));
    section.append(table);
    return section;
  }

  async function renderList(container, chapter, request, openWork) {
    const panel = node("section", "", "panel");
    panel.append(node("h2", "Submitted homework"));
    const list = node("div", "", "teacher-cards");
    const status = node("p", "", "status");
    status.setAttribute("role", "status");
    const more = action("Load more", () => load());
    const controls = node("div", "", "actions");
    controls.append(more);
    panel.append(list, status, controls);
    container.append(panel);

    let cursor;
    const loaded = new Map();
    async function load() {
      more.disabled = true;
      more.hidden = true;
      status.textContent = "Loading reports…";
      try {
        const page = await request("teacher-list", { chapterId: chapter.id, cursor });
        for (const report of page.submissions) loaded.set(report.student.id + "/" + report.id, report);
        cursor = page.cursor;
        list.replaceChildren();
        for (const report of [...loaded.values()].sort((a, b) => b.savedAt.localeCompare(a.savedAt))) {
          const card = node("article", "", "teacher-card");
          const data = node("div");
          data.append(node("h3", report.student.name), node("p", dateLabel(report.savedAt), "muted"),
            node("p", "Work ID " + report.id.slice(0, 12), "muted"));
          const scores = scoreTiles(scoreTotals(report.parts));
          card.append(data, scores, action("Open report", () => openWork(report.student.id, report.id)));
          list.append(card);
        }
        status.textContent = loaded.size ? "" : "No homework has been submitted for this chapter yet.";
        more.textContent = "Load more";
        more.hidden = !cursor;
      } catch (error) {
        status.textContent = error.message;
        more.textContent = "Try again";
        more.hidden = false;
      } finally { more.disabled = false; }
    }

    await load();
  }

  window.mountTeacherReview = async (container, chapter, route, request, openWork, openList) => {
    if (!route.work) {
      await renderList(container, chapter, request, openWork);
      return;
    }

    const status = node("p", "Loading the teacher report…", "notice");
    status.setAttribute("role", "status");
    container.append(status);
    try {
      const report = await request("teacher-work", {
        chapterId: chapter.id, studentId: Number(route.student), workId: route.work
      });
      const banner = node("section", "", "panel teacher-banner");
      banner.append(node("p", report.bookTitle + " · " + report.chapterTitle, "muted"),
        node("h2", report.student.name, "teacher-name"),
        node("p", dateLabel(report.savedAt) + " · Work ID " + report.id.slice(0, 12), "muted"),
        scoreTiles(scoreTotals(report.parts)));
      container.replaceChildren(action("All teacher reports", openList, "back"), banner,
        ...report.parts.map(renderPart), renderGame(report.game));
    } catch (error) {
      status.textContent = error.message;
      container.prepend(action("All teacher reports", openList, "back"));
    }
  };
})();
