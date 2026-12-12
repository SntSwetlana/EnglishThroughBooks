"use strict";

async function identify(name) {
  const token = process.env[name];
  if (!token) {
    console.info(name + " is unavailable during the build.");
    return;
  }
  try {
    const response = await fetch("https://api.telegram.org/bot" + token + "/getMe", {
      signal: AbortSignal.timeout(6000)
    });
    const data = await response.json();
    if (response.ok && data.ok && Number.isSafeInteger(data.result?.id) &&
        /^[A-Za-z0-9_]+$/.test(data.result?.username || "")) {
      console.info("Telegram public identity: " + data.result.username + " " + data.result.id);
    } else {
      console.info(name + " could not be verified.");
    }
  } catch {
    console.info(name + " identity lookup failed.");
  }
}

if (process.env.VERCEL_ENV === "production") {
  Promise.all(["BOT_TOKEN", "BOOKS_BOT_TOKEN"].map(identify));
}
