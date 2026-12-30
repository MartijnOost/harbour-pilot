/**
 * Test first (Martijn, 30 Dec 2026): a test that fails is a question to a person before it is a finding.
 *
 * The QA agent shows the test failing. One named person of the team that owns the part answers:
 *   right   The test is right. It stays, and what it found is to be fixed.
 *   wrong   The test is wrong. It is set aside with the person's reason, which is kept as an example of what is
 *           not a finding. The test itself is changed or dropped after that.
 *   later   Right, but not now. It is parked until a day and asked again on that day.
 * Until that answer the test waits: it is no finding, and the developer agent does not get it.
 *
 * An answer holds for the test it was given on. On a contract check, "wrong" holds for the differences the person
 * saw (contract-check.mjs); a difference that was not there then is a new question. An answer can be taken back,
 * and every answer keeps what it was before.
 *
 * Answers are kept in a file on the server, written by the server alone. Answers a person gave elsewhere are in
 * ontology/test-answers.json, each with who, when and how it got there. The later of the two counts.
 *
 * The QA agent's report is open to anyone (/ati/health). It says for a failing check where it stands and nothing
 * of who answered or why: names and reasons are on the page /ati/tests, which takes a sign-in with a role.
 */
import { readFileSync, writeFileSync, renameSync, existsSync } from "node:fs"
import { fileURLToPath } from "node:url"

export const ANSWERS = { right: "The test is right", wrong: "The test is wrong", later: "Right, but not now" }
const KEEP = 300 // lines of what was answered, the newest
const MOST = 60 // differences an answer holds for
const DAY = 864e5
const clip = (v, n) => String(v ?? "").replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, n)
const day = (t) => new Date(t).toISOString().slice(0, 10)
const isDay = (v) => /^\d{4}-\d{2}-\d{2}$/.test(String(v ?? "")) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`)) && day(`${v}T00:00:00Z`) === v

export const answersFile = () => process.env.TEST_ANSWERS_FILE || fileURLToPath(new URL("./test-answers.json", import.meta.url))
const GIVEN = new URL("../ontology/test-answers.json", import.meta.url)

/** Whose people answer for a check: the service that owns the part it tests. */
const OWNERS = [[/^Promotions & Pricing\b/, "promotions-pricing"], [/\bshop$/i, "shop"]]
export const serviceOf = (owner) => OWNERS.find(([p]) => p.test(String(owner ?? "")))?.[1] ?? null
/** A team member of the owning service, or an admin. A reader looks. `person` is what `who` in server.mjs answers. */
export const mayAnswer = (person, owner) => !!person && (person.admin === true || (person.role === "member" && !!serviceOf(owner) && (person.services ?? []).includes(serviceOf(owner))))

/** An answer as it is kept: who said what, when, and how it got here. `said: null` is an answer that was taken back. */
export const valid = (a) => !!a && typeof a === "object" && typeof a.id === "string" && !!a.id && (a.said === null || Object.hasOwn(ANSWERS, a.said))
  && typeof a.by === "string" && !!a.by.trim() && typeof a.how === "string" && !!a.how.trim() && !Number.isNaN(Date.parse(a.at))
  && (a.said !== "later" || isDay(a.until)) && (a.said !== "wrong" || clip(a.reason, 300).length >= 10)
  && [a.accepts, a.accepts_like].every((list) => list === undefined || (Array.isArray(list) && list.every((d) => typeof d === "string")))

function read(file) {
  if (!existsSync(file)) return { answers: {}, history: [] }
  try {
    const s = JSON.parse(readFileSync(file, "utf8"))
    return { answers: s?.answers && typeof s.answers === "object" ? s.answers : {}, history: Array.isArray(s?.history) ? s.history : [] }
  } catch { return { answers: {}, history: [], unreadable: true } } // every failing test waits for an answer again: nothing is hidden
}
/** The answers a person gave outside the page, from the repository. */
export function givenAnswers(file = GIVEN) {
  try { return (JSON.parse(readFileSync(file, "utf8")).answers ?? []).filter(valid) } catch { return [] }
}
/** The answer that counts for each check: the latest, whether it was given on the page or outside it. */
export function inForce({ kept = {}, given = [] } = {}) {
  const out = {}
  for (const a of [...given, ...Object.values(kept)]) if (valid(a) && (!out[a.id] || Date.parse(a.at) >= Date.parse(out[a.id].at))) out[a.id] = a
  return out
}
/** For the QA agent, which is a process of its own: the answers that count now, by check. It reads only. */
export const answersNow = ({ file = answersFile(), given = givenAnswers() } = {}) => inForce({ kept: read(file).answers, given })

/**
 * What an answer "wrong" on a contract check holds for: the differences it names (`accepts`), and, only in an answer
 * from the repository, every difference of a form (`accepts_like`, where * stands for anything). The page never
 * writes a form: a person there answers for what is on the screen.
 */
const like = (form, text) => new RegExp(`^${form.split("*").map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join(".*")}$`).test(text)
const accepted = (answer, d) => (answer.accepts ?? []).includes(d) || (answer.accepts_like ?? []).some((form) => like(form, d))
const limited = (answer) => !!(answer.accepts || answer.accepts_like)
const within = (check, answer) => Array.isArray(check.differences) && check.differences.length > 0 && check.differences.every((d) => accepted(answer, d))

/** Where a check stands: "holds", "waiting" (for a person's answer), "to fix", "parked" or "set aside". */
export function stateOf(check, answer, now = new Date()) {
  if (check?.status !== "fail") return "holds"
  if (!valid(answer) || !answer.said) return "waiting"
  if (answer.said === "right") return "to fix"
  if (answer.said === "later") return day(now) < answer.until ? "parked" : "waiting"
  return limited(answer) && !within(check, answer) ? "waiting" : "set aside"
}
/** Why a check that had its answer waits for one again, in a sentence. Null when it does not. */
export function again(check, answer, now = new Date()) {
  if (check?.status !== "fail" || !valid(answer) || !answer.said || stateOf(check, answer, now) !== "waiting") return null
  if (answer.said === "later") return `${answer.by} parked it until ${answer.until}. That day has come, so it is asked again.`
  const fresh = (check.differences ?? []).filter((d) => !accepted(answer, d))
  return fresh.length
    ? `${answer.by} said the test was wrong for what it showed then. It now shows something that was not there: ${fresh.slice(0, 3).join("; ")}${fresh.length > 3 ? `; and ${fresh.length - 3} more` : ""}.`
    : `${answer.by} said the test was wrong for what it showed then. It now fails in another way.`
}
/** The failing checks by where they stand. Only what is "to fix" is a finding: a person called that test right. */
export function standing(checks = [], answers = {}, now = new Date()) {
  const out = { waiting: [], "to fix": [], parked: [], "set aside": [] }
  for (const c of checks) { const s = stateOf(c, answers[c.id], now); if (s !== "holds") out[s].push(c) }
  return out
}
/** How many failing checks stand where: for the QA agent's report, which is open to anyone. Numbers only. */
export function countsOf(checks = [], answers = {}, now = new Date()) {
  const s = standing(checks, answers, now)
  return { waiting: s.waiting.length, to_fix: s["to fix"].length, parked: s.parked.length, set_aside: s["set aside"].length }
}

export function makeTestAnswers({ file = answersFile(), given = givenAnswers(), now = () => new Date(), log = () => {} } = {}) {
  let state = read(file)
  if (state.unreadable) log("The file with the answers on failing tests could not be read: every failing test waits for an answer again.")
  const current = () => inForce({ kept: state.answers, given })
  const wrong = (status, message) => ({ status, message })
  /** Keeps an answer with what it was before. One level back: the lines of history hold the rest. */
  function keep(id, entry, did) {
    const { before: _, ...was } = current()[id] ?? {}
    const next = { answers: { ...state.answers, [id]: { ...entry, id, ...(was.id ? { before: was } : {}) } }, history: [...state.history, { at: entry.at, by: entry.by, id, title: entry.title, did }].slice(-KEEP) }
    try { writeFileSync(`${file}.new`, JSON.stringify(next, null, 1)); renameSync(`${file}.new`, file) } catch (error) { log(`An answer on a failing test could not be kept: ${clip(error.message, 100)}`); return false }
    state = next
    return true
  }
  return {
    /** The answers that count now, by check. */
    all: current,
    /** What was answered, the newest first. */
    history: (n = 20) => state.history.slice(-n).reverse(),
    /** A person's answer on a failing check. Resolves to { status, message, done }. */
    answer(check, { said, reason, until } = {}, person) {
      // Who asks comes first: somebody who is not signed in learns nothing here, also not which tests there are.
      if (!person) return wrong(403, "Only a named person can answer. Sign in first.")
      if (!check?.id) return wrong(404, "The QA agent's last report has no test of this name. Look at the page as it is now.")
      if (check.status !== "fail") return wrong(409, "This test holds now, so there is nothing to answer. Look at the page as it is now.")
      if (!mayAnswer(person, check.owner)) return wrong(403, `Answering takes a role as team member for ${clip(check.owner, 60)}, or as admin. An admin gives it under “People and roles”.`)
      if (!Object.hasOwn(ANSWERS, said)) return wrong(400, "Choose one of the three answers.")
      const why = clip(reason, 300)
      if (said === "wrong" && why.length < 10) return wrong(400, "Say in a sentence why the test is wrong. It is kept as an example of what is not a finding.")
      const today = day(now())
      if (said === "later" && !(isDay(until) && until > today && until <= day(now().getTime() + 366 * DAY))) return wrong(400, "Choose the day until which it is parked: after today, and at most a year ahead.")
      const holdsFor = said === "wrong" && Array.isArray(check.differences) && check.differences.length ? check.differences.slice(0, MOST) : null
      const entry = { said, by: person.name, how: "signed in", at: now().toISOString(), ...(why ? { reason: why } : {}), ...(said === "later" ? { until } : {}), ...(holdsFor ? { accepts: holdsFor } : {}), title: clip(check.title, 200), owner: clip(check.owner, 60) }
      if (!keep(check.id, entry, ANSWERS[said])) return wrong(500, "Your answer could not be kept on this server, so nothing changed.")
      return {
        status: 200, message: `Recorded: ${ANSWERS[said].toLowerCase()}.`,
        done: {
          right: ["The test stays.", "From the QA agent's next run it counts as a finding to fix."],
          wrong: ["The test is set aside: it does not count as failing any more.", "Your reason is kept with it.", ...(holdsFor ? ["This holds for the differences it shows now. A difference that is new is a new question."] : [])],
          later: [`The test is parked until ${until}. On that day it is asked again.`],
        }[said],
      }
    },
    /** Takes the answer on a check back: when it still fails, it waits for an answer again. `check` is the check in the last report, when it is still there. */
    back(id, person, check = null) {
      if (!person) return wrong(403, "Only a named person can take an answer back. Sign in first.")
      const a = current()[id]
      if (!a?.said) return wrong(404, "There is no answer on this test to take back.")
      const owner = check?.owner ?? a.owner
      if (!mayAnswer(person, owner)) return wrong(403, `Taking an answer back takes a role as team member for ${clip(owner, 60) || "the team that owns it"}, or as admin.`)
      if (!keep(id, { said: null, by: person.name, how: "signed in", at: now().toISOString(), title: clip(check?.title ?? a.title, 200), owner: clip(owner, 60) }, `took back: ${ANSWERS[a.said].toLowerCase()}, by ${a.by}`)) return wrong(500, "It could not be kept on this server, so nothing changed.")
      return { status: 200, message: "The answer is taken back.", done: ["When the test still fails, it waits for an answer again."] }
    },
  }
}

/** What the page shows: every failing check with where it stands, and what holds. For who signed in. */
export function testsView({ health = null, answers = {}, history = [], now = new Date(), names = true } = {}) {
  const checks = Array.isArray(health?.checks) ? health.checks : []
  // Where the page is read without a sign-in (a guest copy), it says that a person answered, not who (as the log of acts does).
  const by_ = (name) => names ? name : "A named person"
  const failing = checks.filter((c) => c.status === "fail").map((c) => {
    const a = valid(answers[c.id]) && answers[c.id].said ? answers[c.id] : null
    const asked = again(c, valid(answers[c.id]) ? { ...answers[c.id], by: by_(answers[c.id].by) } : answers[c.id], now)
    return {
      id: c.id, kind: c.kind, owner: c.owner, title: c.title, seen: clip(c.evidence, 700), since: c.first_failed ?? null,
      days: c.first_failed && !Number.isNaN(Date.parse(c.first_failed)) ? Math.max(0, Math.floor((now - new Date(c.first_failed)) / DAY)) : null,
      state: stateOf(c, answers[c.id], now),
      ...(a ? { answer: { said: a.said, by: by_(a.by), how: names ? a.how : String(a.how).replace(/entered by .+ with a pull request/, "entered with a pull request"), at: a.at, ...(a.reason ? { reason: a.reason } : {}), ...(a.until ? { until: a.until } : {}), ...(limited(a) ? { holds_for: [...(a.accepts_like ?? []).map((form) => `Every difference of this form: ${form}`), ...(a.accepts ?? [])] } : {}) } } : {}),
      ...(asked ? { again: asked } : {}),
    }
  })
  const by = (state) => failing.filter((f) => f.state === state)
  const waiting = by("waiting").sort((a, b) => (b.days ?? 0) - (a.days ?? 0))
  return {
    run_at: health?.run_at ?? null, checks: checks.length, holds: checks.length - failing.length,
    waiting, to_fix: by("to fix"), parked: by("parked"), set_aside: by("set aside"),
    oldest_days: waiting.length ? waiting[0].days : null,
    holding: checks.filter((c) => c.status !== "fail").map((c) => ({ title: c.title, owner: c.owner })),
    history: history.map((h) => ({ at: h.at, by: by_(h.by), id: h.id, title: h.title, did: names ? h.did : String(h.did ?? "").replace(/, by .+$/, "") })),
  }
}

const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c])
const when = (at) => `${esc(String(at ?? "").slice(0, 16).replace("T", " "))} UTC`
const ABOUT = { contract: "the contract", rule: "a rule", flow: "what a user does", meaning: "what the team means" }
const PILL = { waiting: ["amber", "Waits for an answer"], "to fix": ["line", "To fix"], parked: ["grey", "Parked"], "set aside": ["grey", "Set aside"] }
const SAID = { right: "the test is right", wrong: "the test is wrong", later: "right, but not now" }
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`

function itemHtml(t, { tomorrow, lastDay }) {
  const id = esc(t.id)
  const [colour, word] = PILL[t.state]
  const about = [esc(t.owner), ABOUT[t.kind] ? `about ${ABOUT[t.kind]}` : "", t.since ? `fails since ${esc(String(t.since).slice(0, 10))}${t.days ? `, ${plural(t.days, "day", "days")}` : ""}` : ""].filter(Boolean).join(" · ")
  const answered = t.answer && t.state !== "waiting"
    ? `<div class="answered"><p><strong>${esc(t.answer.by)}: ${SAID[t.answer.said]}.</strong> <span class="muted">${when(t.answer.at)}, ${esc(t.answer.how)}.</span></p>${t.answer.until ? `<p>Parked until ${esc(t.answer.until)}.</p>` : ""}${t.answer.reason ? `<p><span class="muted">Reason: </span>${esc(t.answer.reason)}</p>` : ""}${t.answer.holds_for?.length ? `<details><summary class="small">What this answer holds for</summary><ul class="notes">${t.answer.holds_for.map((d) => `<li>${esc(d)}</li>`).join("")}</ul><p class="tiny muted">A difference that is not in this list is a new question.</p></details>` : ""}</div>
<div class="acts"><button class="btn plain" type="button" data-say="back" data-id="${id}">Take this answer back</button></div>`
    : `${t.again ? `<p><span class="muted">Asked again: </span>${esc(t.again)}</p>` : ""}<label for="r-${id}">Your reason (needed when the test is wrong)</label><textarea id="r-${id}" rows="2" maxlength="300"></textarea>
<label for="u-${id}">Parked until (only for “not now”)</label><input id="u-${id}" type="date" min="${tomorrow}" max="${lastDay}">
<div class="acts"><button class="btn" type="button" data-say="right" data-id="${id}">The test is right</button> <button class="btn plain" type="button" data-say="wrong" data-id="${id}">The test is wrong</button> <button class="btn plain" type="button" data-say="later" data-id="${id}">Right, but not now</button></div>`
  return `<article class="item" id="t-${id}">
<div class="meta"><span class="pill ${colour}">${word}</span><span class="muted">${about}</span></div>
<h3>${esc(t.title)}</h3>
${t.seen ? `<p><span class="muted">What the QA agent saw: </span>${esc(t.seen)}</p>` : ""}
${answered}
<p id="said-${id}" class="said" role="status" hidden></p>
</article>`
}

export function testsPage(view, { style = "", nonce = "", now = new Date() } = {}) {
  const n = view.waiting.length
  const days = { tomorrow: day(now.getTime() + DAY), lastDay: day(now.getTime() + 365 * DAY) }
  const part = (title, sub, list, none) => `<section class="card" style="margin-top:14px"><h2>${title}</h2><p class="sub">${sub}</p>
${list.length ? `<div class="items">\n${list.map((t) => itemHtml(t, days)).join("\n")}\n</div>` : `<p class="muted">${none}</p>`}
</section>`
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex">
<title>Tests · Harbour</title><style>${style}
input[type=date]{display:block;min-height:44px;padding:8px 12px;border-radius:8px;border:1px solid #3b4a44;background:#0f1211;color:#e9eeeb;color-scheme:dark}details{margin-top:14px}summary{cursor:pointer}.item h3{margin-bottom:8px}.said ul{margin:6px 0 8px;padding-left:18px}</style></head>
<body><div class="page">
<header class="top"><div><span class="brand">Tests</span><span class="muted">Harbour · what the QA agent found, and what the team says of it</span></div>
<div class="me"><span id="who" class="small soft">Not signed in.</span> <a class="small" href="/ati/control">Control room</a> <a class="small" href="/ati/desk">Rules desk</a> <a class="small" href="/ati/signin?to=/ati/tests">Sign in or out</a></div></header>
<section class="card agent"><p class="label">Test first</p>
<h1>${n === 0 ? "No test waits for an answer" : n === 1 ? "1 test waits for an answer" : `${n} tests wait for an answer`}</h1>
<p class="soft">${view.run_at ? `The QA agent's last run, ${when(view.run_at)}: ${esc(view.holds)} of ${esc(view.checks)} checks hold.` : "The QA agent has not run on this server yet."} A test that fails is a question first. One named person of the team that owns the part says whether the test is right. Only then it is a finding.</p></section>
${part("Waiting for an answer", "Each of these fails today. <strong>The test is right:</strong> it stays, and what it found is to be fixed. <strong>The test is wrong:</strong> it is set aside with your reason, and the test is changed or dropped. <strong>Right, but not now:</strong> it is parked until the day you choose, and asked again on that day.", view.waiting, "Nothing waits.")}
${part("To fix", "A person said these tests are right. They stay here until the system does what they say. The developer agent drafts a ticket for a finding about a rule of Promotions &amp; Pricing.", view.to_fix, "Nothing.")}
${part("Parked", "Right, but not now. Each is asked again on its day.", view.parked, "Nothing.")}
${part("Set aside", "A person said these tests are wrong. They do not count as failing. The reason is kept, so the same point is not raised again.", view.set_aside, "Nothing.")}
<section class="card" style="margin-top:14px"><h2>${plural(view.holds, "check holds", "checks hold")}</h2>
${view.holding.length ? `<details><summary>Show them</summary><ul class="notes">${view.holding.map((c) => `<li>${esc(c.title)} <span class="muted">· ${esc(c.owner)}</span></li>`).join("")}</ul></details>` : ""}
${view.history.length ? `<details><summary>The last answers</summary><ul class="notes">${view.history.map((h) => `<li>${when(h.at)} · ${esc(h.by)}: ${esc(String(h.did ?? "").toLowerCase())} · ${esc(h.title || h.id)}</li>`).join("")}</ul></details>` : ""}
</section></div>
<script nonce="${esc(nonce)}">
(() => {
  // Who is here comes from the sign-in cookie, which only the server reads.
  const who = document.getElementById("who");
  fetch("/ati/desk/me", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" }).then((r) => r.ok ? r.json() : null).then((j) => { who.textContent = j && j.person ? "You are here as " + j.person.name + "." : "Not signed in."; }).catch(() => {});
  document.addEventListener("click", async (e) => {
    const b = e.target.closest("button[data-say]"); if (!b) return;
    const id = b.dataset.id, say = b.dataset.say, said = document.getElementById("said-" + id);
    const tell = (kind, text) => { said.hidden = false; said.className = "said " + kind; said.textContent = text; };
    const body = { id };
    if (say !== "back") {
      body.said = say;
      body.reason = (document.getElementById("r-" + id) || {}).value || "";
      body.until = (document.getElementById("u-" + id) || {}).value || "";
      if (say === "wrong" && body.reason.trim().length < 10) { tell("no", "Say in a sentence why the test is wrong first."); return; }
      if (say === "later" && !body.until) { tell("no", "Choose the day until which it is parked first."); return; }
    }
    const was = b.textContent;
    b.disabled = true; b.setAttribute("aria-busy", "true");
    b.textContent = say === "back" ? "Taking it back…" : "Recording…";
    tell("busy", say === "back" ? "Asking the server to take this answer back…" : "Asking the server to record your answer…");
    const r = await fetch("/ati/tests/" + (say === "back" ? "back" : "answer"), { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }).catch(() => null);
    const j = r ? await r.json().catch(() => ({})) : { error: "The server did not answer, so nothing was recorded. Try again." };
    b.removeAttribute("aria-busy"); b.textContent = was;
    if (!r || !r.ok) { tell("no", j.error || "That did not work."); b.disabled = false; return; }
    // What was recorded stays in view, and the form makes way for it, until the person asks for the page as it is now.
    said.hidden = false; said.className = "said ok"; said.textContent = "";
    const head = document.createElement("strong"); head.textContent = j.message || "Recorded."; said.appendChild(head);
    const list = document.createElement("ul");
    (j.done || []).forEach((line) => { const li = document.createElement("li"); li.textContent = line; list.appendChild(li); });
    if (list.children.length) said.appendChild(list);
    const again = document.createElement("button"); again.type = "button"; again.className = "btn plain"; again.textContent = "Show the page as it is now"; again.addEventListener("click", () => location.reload()); said.appendChild(again);
    const item = b.closest("article"); if (item) item.querySelectorAll("button[data-say], textarea, input").forEach((x) => { x.disabled = true; });
  });
})();
</script></body></html>`
}
