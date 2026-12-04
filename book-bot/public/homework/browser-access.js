(() => {
  "use strict";

  function node(tag, label, className) {
    const element = document.createElement(tag);
    if (label) element.textContent = label;
    if (className) element.className = className;
    return element;
  }

  function button(label, run, style = "secondary") {
    const control = node("button", label, style);
    control.type = "button";
    control.addEventListener("click", run);
    return control;
  }

  async function access(action, data = {}) {
    const response = await fetch("/api/browser-access", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...data, action })
    });
    const result = await response.json();
    if (response.ok) return result;
    const messages = {
      invalid: "That password did not match.",
      limit: "Too many attempts. Try again in a few minutes.",
      setup: "This setup link is no longer available.",
      invitation: "This invitation has expired or has already been opened in another browser.",
      teacher: "Sign in as the teacher to continue."
    };
    throw new Error(messages[result.error] || "The library is temporarily unavailable. Try again shortly.");
  }

  function screen(container, title, copy) {
    const panel = node("section", "", "panel browser-panel");
    panel.append(node("h1", title), node("p", copy, "task-copy"));
    container.replaceChildren(panel);
    container.setAttribute("aria-busy", "false");
    return panel;
  }

  function field(label, type, maxLength) {
    const row = node("label", label);
    const input = node("input");
    input.type = type;
    input.required = true;
    input.maxLength = maxLength;
    row.append(input);
    return { row, input };
  }

  function statusLine() {
    const status = node("p", "", "status");
    status.setAttribute("role", "status");
    return status;
  }

  function returnToLibrary() {
    location.replace(location.pathname);
  }

  function signIn(container, setupCode) {
    const setup = Boolean(setupCode);
    const panel = screen(container, setup ? "Set up teacher access" : "Teacher sign-in", setup
      ? "Choose a password with at least 12 characters. You can use it from any browser."
      : "Use your teacher password. Students join through their personal invitation.");
    const form = node("form", "", "browser-form");
    const { row, input } = field("Teacher password", "password", 256);
    input.minLength = 12;
    input.autocomplete = setup ? "new-password" : "current-password";
    const submit = node("button", setup ? "Set password" : "Sign in", "primary");
    submit.type = "submit";
    const status = statusLine();
    form.append(row, submit, status);
    panel.append(form);
    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      submit.disabled = true;
      status.textContent = "";
      try {
        await access(setup ? "setup" : "login", { password: input.value, code: setupCode });
        returnToLibrary();
      } catch (error) { status.textContent = error.message; }
      finally { submit.disabled = false; }
    });
  }

  function showAccess(container) {
    const panel = screen(container, "Open your book",
      "Open the full personal invitation sent by your teacher. If you did not receive one, ask your teacher for a student link.");
    panel.append(button("Teacher sign-in", () => signIn(container)));
  }

  function openLink(container, onActivated) {
    const fragment = new URLSearchParams(location.hash.slice(1));
    const invite = fragment.get("invite");
    const setup = fragment.get("setup");
    if (setup) {
      // Remove the setup credential from the address while the form remains open.
      history.replaceState(null, "", location.pathname + location.search);
      signIn(container, setup);
      return true;
    }
    if (!invite) return false;

    const panel = screen(container, "Open your book",
      "Activate your student invitation in the browser you will use for your lessons.");
    const status = statusLine();
    const open = button("Activate invitation", async () => {
      open.disabled = true;
      status.textContent = "";
      try {
        await access("redeem", { code: invite });
        history.replaceState(null, "", location.pathname);
        await onActivated();
      } catch (error) {
        status.textContent = error.message;
        open.disabled = false;
      }
    }, "primary");
    panel.append(open, status);
    return true;
  }

  function controls(catalog) {
    const bar = node("section", "", "panel browser-panel");
    const actions = node("div", "", "actions");
    const logout = button("Sign out", async () => {
      logout.disabled = true;
      try { await access("logout"); returnToLibrary(); }
      catch (error) { status.textContent = error.message; logout.disabled = false; }
    });
    const status = statusLine();
    actions.append(logout);
    bar.append(actions, status);
    if (!catalog.canReview) return bar;

    const details = node("details");
    details.append(node("summary", "Create a student invitation"));
    const form = node("form", "", "browser-form");
    const { row, input } = field("Student name", "text", 100);
    const submit = node("button", "Create invitation", "primary");
    submit.type = "submit";
    const result = node("input");
    result.type = "text";
    result.readOnly = true;
    result.hidden = true;
    result.setAttribute("aria-label", "Student invitation");
    const copy = button("Copy invitation", async () => {
      try { await navigator.clipboard.writeText(result.value); status.textContent = "Invitation copied."; }
      catch { result.select(); }
    });
    copy.hidden = true;
    form.append(row, submit, result, copy);
    details.append(form);
    bar.prepend(details);
    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      submit.disabled = true;
      status.textContent = "";
      result.hidden = true;
      copy.hidden = true;
      try {
        const created = await access("invite", { name: input.value, bookId: catalog.book.id });
        result.value = created.url;
        result.hidden = false;
        copy.hidden = false;
        status.textContent = "Invitation ready. It can be activated in one browser within seven days.";
      } catch (error) { status.textContent = error.message; }
      finally { submit.disabled = false; }
    });

    access("books").then(({ books }) => {
      if (books.length < 2) return;
      const label = node("label", "Book");
      const select = node("select");
      for (const { id, title } of books) {
        const option = node("option", title);
        option.value = id;
        select.append(option);
      }
      select.value = catalog.book.id;
      label.append(select);
      actions.prepend(label);
      select.addEventListener("change", () => {
        const url = new URL(location.pathname, location.origin);
        url.searchParams.set("book", select.value);
        location.assign(url);
      });
    }).catch((error) => { status.textContent = error.message; });
    return bar;
  }

  window.browserLibrary = { openLink, showAccess, controls };
})();
