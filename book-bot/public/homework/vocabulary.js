(() => {
  "use strict";

  function node(tag, text, className) {
    const element = document.createElement(tag);
    if (text) element.textContent = text;
    if (className) element.className = className;
    return element;
  }

  const modes = new Set(["learn", "match", "blast"]);
  function resultCount(value) { return Number.isSafeInteger(value) && value >= 0 ? value : 0; }

  window.mountVocabularyGame = (container, vocabulary, model, deckTitle) => {
    if (!vocabulary?.length) {
      container.append(node("p", "No vocabulary is available for this chapter yet.", "notice"));
      return () => {};
    }

    const panel = node("section", "", "panel");
    const controls = node("div", "", "deck-controls");
    const label = node("label", "Words to practise");
    const scope = node("select");
    const parts = [...new Set(vocabulary.map(({ part }) => Number(part))
      .filter((part) => Number.isSafeInteger(part) && part > 0))].sort((a, b) => a - b);
    for (const [value, name] of [["all", "Whole chapter"], ...parts.map((part) => [String(part), "Part " + part])]) {
      const option = node("option", name);
      option.value = value;
      scope.append(option);
    }
    scope.value = model.answers.scope || "all";
    if (!scope.value) scope.value = "all";
    label.append(scope);
    const count = node("p", "", "muted deck-count");
    const dictionary = node("details");
    const summary = node("summary", "Word list");
    const list = node("ul", "", "glossary");
    dictionary.append(summary, list);
    controls.append(label, count);

    const frame = node("iframe", "", "game-frame");
    frame.title = "Lexi Orbit vocabulary game";
    frame.setAttribute("sandbox", "allow-scripts");
    const known = new Set(Array.isArray(model.answers.known) ? model.answers.known : []);
    let words = [];
    let revision = 0;
    let ready = false;
    let definitionLanguage;
    try { definitionLanguage = localStorage.getItem("lexi-definition-language-v1"); } catch {}

    function countWords() {
      count.textContent = words.filter(({ id }) => known.has(id)).length + " of " + words.length + " words known";
    }

    function tellGame(data) {
      frame.contentWindow?.postMessage(data, "*");
    }

    function sendDeck() {
      if (!ready) return;
      tellGame({
        type: "lexi-deck", revision: ++revision, definitionLanguage,
        title: scope.value === "all" ? deckTitle : deckTitle + " · Part " + scope.value,
        pairs: words.map(({ word, meaning }) => [word, meaning]),
        cardDefinitions: words.map(({ definition, translation, ru, en, meaning }) =>
          Object.fromEntries([meaning, translation, definition, ru, en]
            .filter(value => typeof value === "string" && value.trim())
            .map(value => [/\p{Script=Cyrillic}/u.test(value) ? "ru" : "en", value]))),
        known: words.flatMap(({ id }, index) => known.has(id) ? [index] : []),
        record: Number.isSafeInteger(model.answers.record) ? model.answers.record : 0,
        visible: !document.hidden
      });
    }

    function setWords() {
      words = vocabulary.filter(({ part }) => scope.value === "all" || Number(part) === Number(scope.value));
      summary.textContent = "Word list (" + words.length + ")";
      list.replaceChildren(...words.map(({ word, meaning, example }) => {
        const item = node("li");
        item.append(node("strong", word), document.createTextNode(" — " + meaning));
        if (example) item.append(node("span", example, "word-example"));
        return item;
      }));
      countWords();
      sendDeck();
    }

    function onMessage(event) {
      if (event.source !== frame.contentWindow || event.origin !== "null") return;
      const data = event.data;
      if (data?.type === "lexi-ready") {
        ready = true;
        sendDeck();
      } else if (data?.revision === revision) {
        if (data.type === "lexi-definition-language" && (data.language === "en" || data.language === "ru")) {
          definitionLanguage = data.language;
          try { localStorage.setItem("lexi-definition-language-v1", definitionLanguage); } catch {}
        } else if (data.type === "lexi-known" && Number.isInteger(data.index) && words[data.index]) {
          known.add(words[data.index].id);
          model.answers.known = Array.from(known);
          model.save();
          countWords();
        } else if (data.type === "lexi-attempt" && modes.has(data.mode) && typeof data.correct === "boolean") {
          const stats = model.answers.stats || (model.answers.stats = {});
          const previous = stats[data.mode] || {};
          stats[data.mode] = {
            correct: resultCount(previous.correct) + Number(data.correct),
            incorrect: resultCount(previous.incorrect) + Number(!data.correct)
          };
          model.save();
        } else if (data.type === "lexi-record" && Number.isSafeInteger(data.score) &&
            data.score > (model.answers.record || 0)) {
          model.answers.record = data.score;
          model.save();
        }
      }
    }

    function updateVisibility() {
      if (ready) tellGame({ type: "lexi-visibility", visible: !document.hidden });
    }

    window.addEventListener("message", onMessage);
    document.addEventListener("visibilitychange", updateVisibility);
    scope.addEventListener("change", () => {
      model.answers.scope = scope.value;
      model.save();
      setWords();
    });
    setWords();
    panel.append(node("h2", "Lexi Orbit"), controls, dictionary);
    frame.src = "/vocabulary/lexi-orbit.html?embedded=1&v=4";
    container.append(panel, frame);

    return () => {
      window.removeEventListener("message", onMessage);
      document.removeEventListener("visibilitychange", updateVisibility);
    };
  };
})();
