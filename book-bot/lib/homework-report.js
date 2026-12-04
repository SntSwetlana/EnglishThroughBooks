const STATUSES = {
  correct: ["✓", "Correct"],
  incorrect: ["✗", "Incorrect"],
  unanswered: ["–", "Unanswered"]
};

const HTML_ENTITIES = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (character) => HTML_ENTITIES[character]);
}

function mark(status) {
  if (!Object.hasOwn(STATUSES, status)) return "";
  const [symbol, label] = STATUSES[status];
  return '<span class="mark ' + status + '"><span aria-hidden="true">' + symbol + '</span> ' + label + '</span>';
}

function scoreTiles(score) {
  return '<div class="scores">' + Object.keys(STATUSES).map((status) =>
    '<div class="score ' + status + '">' + mark(status) + '<strong>' + escapeHtml(score[status]) + '</strong></div>'
  ).join("") + '</div>';
}

function renderPart(part) {
  const rows = part.rows.map(({ label, answer, status }) =>
    '<article><div class="question"><h3>' + escapeHtml(label) + '</h3>' + mark(status) + '</div>' +
    '<p class="answer">' + escapeHtml(answer || "No response") + '</p></article>'
  ).join("");
  return '<section><h2>' + escapeHtml(part.title) + '</h2>' + scoreTiles(part.score) +
    '<p class="checks">Checks on this device: ' + escapeHtml(part.score.checks) + '</p>' + rows + '</section>';
}

function renderGame(game) {
  const rows = [...game.modes, { name: "Total", ...game.total }].map(({ name, correct, incorrect, attempts }) =>
    '<tr><th scope="row">' + escapeHtml(name) + '</th><td>' + escapeHtml(correct) + '</td><td>' +
    escapeHtml(incorrect) + '</td><td>' + escapeHtml(attempts) + '</td></tr>'
  ).join("");
  return '<section><h2>Lexi Orbit results</h2><p class="checks">Words marked known: ' + escapeHtml(game.known) +
    '</p><table><thead><tr><th scope="col">Mode</th><th scope="col">' + mark("correct") +
    '</th><th scope="col">' + mark("incorrect") + '</th><th scope="col">Attempts</th></tr></thead><tbody>' +
    rows + '</tbody></table></section>';
}

function homeworkReportHtml(record, score) {
  const date = new Intl.DateTimeFormat("en-GB", {
    dateStyle: "medium", timeStyle: "short", timeZone: "Europe/Moscow"
  }).format(new Date(record.savedAt));
  const metadata = [
    ["Student", record.student.name], ["Student ID", record.student.id],
    ["Submitted (Moscow time)", date], ["Work ID", record.id.slice(0, 12)]
  ].map(([label, value]) => '<div><dt>' + label + '</dt><dd>' + escapeHtml(value) + '</dd></div>').join("");
  return '<!doctype html><html lang="en"><head><meta charset="utf-8">' +
    '<meta name="viewport" content="width=device-width, initial-scale=1">' +
    '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'">' +
    '<title>' + escapeHtml(record.chapterTitle) + ' · ' + escapeHtml(record.student.name) + '</title><style>' + STYLES +
    '</style></head><body><main><header><p>' + escapeHtml(record.bookTitle) + '</p><h1>' +
    escapeHtml(record.chapterTitle) + '</h1><dl>' + metadata + '</dl>' + scoreTiles(score) +
    '<p class="checks">Checks on this device: ' + escapeHtml(score.checks) + '</p></header>' +
    record.parts.map(renderPart).join("") + renderGame(record.game) + '</main></body></html>';
}

const STYLES = `
:root { color-scheme: light; font-family: system-ui, Arial, sans-serif; color: #21342c; background: #f3f4ee; }
* { box-sizing: border-box; }
body { margin: 0; }
main { max-width: 52rem; margin: auto; padding: clamp(1rem, 5vw, 3rem); overflow-wrap: anywhere; }
header { border-bottom: 3px solid #365840; padding-bottom: 1.15rem; }
header > p { margin: 0 0 .35rem; color: #385847; }
h1, h2 { font-family: Georgia, serif; font-weight: normal; }
h1 { margin: .45rem 0 1rem; font-size: clamp(1.85rem, 5vw, 2.75rem); line-height: 1.1; }
dl { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(12rem, 100%), 1fr)); gap: .75rem; margin: 0; }
dt { color: #455e50; font-size: .83rem; }
dd { margin: .12rem 0 0; font-weight: 650; }
section { margin-block: 1.8rem; }
h2 { margin: 0 0 .7rem; font-size: 1.6rem; }
.scores { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: .6rem; margin-block: .9rem .65rem; }
.score { min-width: 0; border-radius: .65rem; background: #e9ede6; padding: .5rem .65rem; }
.score.correct { background: #e7f3e9; }
.score.incorrect { background: #f8ece9; }
.score strong { display: block; font-size: 1.45rem; line-height: 1.4; font-variant-numeric: tabular-nums; }
.mark { display: inline-flex; gap: .3rem; align-items: center; color: #4e6459; font-size: .85rem; font-weight: 700; }
.mark.correct { color: #205e49; }
.mark.incorrect { color: #8a3d38; }
.mark span { display: inline-grid; place-items: center; flex: 0 0 1.4rem; width: 1.4rem; height: 1.4rem; border-radius: 50%; background: #e1e7de; }
.mark.correct span { background: #d5eade; }
.mark.incorrect span { background: #f0d8d3; }
.checks { margin: .65rem 0; color: #3c5847; font-size: .85rem; }
article { background: #fff; border: 1px solid #d6dfd4; border-radius: .7rem; padding: .9rem 1rem; margin-bottom: .6rem; }
.question { display: flex; justify-content: space-between; align-items: flex-start; gap: .6rem; }
.question .mark { flex-shrink: 0; }
h3 { margin: 0; font-size: 1rem; line-height: 1.45; }
.answer { border-left: 3px solid #8ca894; padding-inline-start: .7rem; margin: .55rem 0 0; white-space: pre-wrap; line-height: 1.55; }
table { width: 100%; border-collapse: collapse; background: #fff; }
th, td { padding: .55rem .65rem; text-align: left; border-bottom: 1px solid #d6dfd4; font-variant-numeric: tabular-nums; }
thead { background: #eef4ef; }
tbody tr:last-child { font-weight: 700; }
@media (max-width: 460px) {
  .scores { gap: .4rem; }
  .score, th, td { padding-inline: .35rem; }
  .mark { font-size: .74rem; }
  .question { flex-direction: column; }
}
@media print {
  :root { background: #fff; }
  main { padding: 0; }
  h2, h3 { break-after: avoid; }
}
`;

module.exports = { homeworkReportHtml };
