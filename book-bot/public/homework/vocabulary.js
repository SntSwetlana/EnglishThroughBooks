(() => {
  "use strict";

  function node(tag, text, className) {
    const element = document.createElement(tag);
    if (text) element.textContent = text;
    if (className) element.className = className;
    return element;
  }

  window.renderHomeworkGlossary = (words, title) => {
    const details = node("details");
    const list = node("ul", "", "glossary");
    const hasTranslation = words.some(({ translation }) => Boolean(translation));
    const key = "homework-glossary-language";
    let language = "en";
    try { if (localStorage.getItem(key) === "ru") language = "ru"; } catch {}

    function renderWords() {
      list.replaceChildren(...words.map(({ word, meaning, translation, example }) => {
        const row = node("li");
        const translated = hasTranslation && language === "ru" && translation;
        const definition = node("span", translated || meaning);
        definition.lang = translated ? "ru" : "en";
        row.append(node("strong", word), document.createTextNode(" — "), definition);
        if (example) row.append(node("small", example, "word-example"));
        return row;
      }));
    }

    details.append(node("summary", title));
    if (hasTranslation) {
      const label = node("label", "Definition language");
      const select = node("select");
      for (const [value, text] of [["en", "English"], ["ru", "Русский"]]) {
        const option = node("option", text);
        option.value = value;
        option.lang = value;
        select.append(option);
      }
      select.value = language;
      select.addEventListener("change", () => {
        language = select.value;
        try { localStorage.setItem(key, language); } catch {}
        renderWords();
      });
      label.append(select);
      const controls = node("div", "", "deck-controls");
      controls.append(label);
      details.append(controls);
    }
    details.append(list);
    renderWords();
    return details;
  };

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
    const dictionary = node("div");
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
      const wasOpen = dictionary.firstElementChild?.open;
      const glossary = window.renderHomeworkGlossary(words, "Word list (" + words.length + ")");
      glossary.open = Boolean(wasOpen);
      dictionary.replaceChildren(glossary);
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
