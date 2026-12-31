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
 *
 * A test the QA agent thought up itself is a proposed test (proposed-tests.mjs): it is no check until a person
 * answered. The same three answers, the same people, on the same page. "Right" and "not now" make it count from
 * the next run; "wrong" ends it.
 */
import { readFileSync, writeFileSync, renameSync, existsSync } from "node:fs"
import { fileURLToPath } from "node:url"
import { setApart } from "./wavers.mjs"
import { NOT_CHECKED } from "./room.mjs"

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
  && (a.accepts === undefined || (Array.isArray(a.accepts) && a.accepts.every((d) => typeof d === "string")))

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
 * What an answer "wrong" on a contract check holds for: exactly the differences it names (`accepts`), which are the
 * ones the person saw. A form of difference ("every empty field") is not taken: when the shop leaves a field empty,
 * our copy of the contract is corrected, so the contract keeps saying what the shop does.
 */
const accepted = (answer, d) => (answer.accepts ?? []).includes(d)
const limited = (answer) => Array.isArray(answer.accepts)
const named = (check) => Array.isArray(check.differences) && check.differences.length > 0

/** What a test the QA agent thought up itself is, by a person's answer: "proposed" until there is one, then "counts" or "not a test". */
export const standingOf = (answer) => (!valid(answer) || !answer.said ? "proposed" : answer.said === "wrong" ? "not a test" : "counts")
/**
 * The proposed tests that are in front of people now: the system still does it, their turn has come, and nobody
 * answered. `known` are the ids of the report's checks. A test that was a check before (`check`) is no proposed test:
 * when it fails it is in the report, as a failing check.
 */
export const inFront = (kept, answers = {}, known = new Set()) => (kept?.tests ?? []).filter((k) => !known.has(k.id) && !k.check && k.open && k.asked_at && standingOf(answers[k.id]) === "proposed")

/** Where a check stands: "holds", "waiting" (for a person's answer), "to fix", "parked", "set aside", or "wavers" (wavers.mjs): nobody is asked. "not checked": it could not be tried (room.mjs), so it does not hold and nobody is asked. */
export function stateOf(check, answer, now = new Date()) {
  if (check?.status === NOT_CHECKED) return NOT_CHECKED
  if (check?.status !== "fail") return "holds"
  if (!valid(answer) || !answer.said) return setApart(check, now) ? "wavers" : "waiting"
  if (answer.said === "right") return "to fix"
  if (answer.said === "later") return day(now) < answer.until ? "parked" : "waiting"
  // "Wrong" holds for what the person saw. A check that names its differences is set aside only while the answer names
  // every one of them; an answer given on differences does not hold for a check that now fails in another way.
  if (named(check)) return check.differences.every((d) => accepted(answer, d)) ? "set aside" : "waiting"
  return limited(answer) ? "waiting" : "set aside"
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
const holds = (check) => stateOf(check) === "holds"
/** The failing checks by where they stand. Only what is "to fix" is a finding: a person called that test right. */
export function standing(checks = [], answers = {}, now = new Date()) {
  const out = { waiting: [], "to fix": [], parked: [], "set aside": [], wavers: [], [NOT_CHECKED]: [] }
  for (const c of checks) { const s = stateOf(c, answers[c.id], now); if (s !== "holds") out[s].push(c) }
  return out
}
/** How many failing checks stand where: for the QA agent's report, which is open to anyone. Numbers only. */
export function countsOf(checks = [], answers = {}, now = new Date()) {
  const s = standing(checks, answers, now)
  return { waiting: s.waiting.length, to_fix: s["to fix"].length, parked: s.parked.length, set_aside: s["set aside"].length, wavers: s.wavers.length, not_checked: s[NOT_CHECKED].length }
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
      if (check.status === NOT_CHECKED) return wrong(409, "This test could not be tried in the last run, so there is nothing to answer.")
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
      // A proposed test is no check yet: the answer says whether it becomes one.
      if (check.proposed === true) return {
        status: 200, message: `Recorded: ${ANSWERS[said].toLowerCase()}.`,
        done: {
          right: ["The test counts from the QA agent's next run.", "What it found is then a finding to fix."],
          wrong: ["The test is dropped: it is not tried again and not proposed again.", "Your reason is kept with it."],
          later: [`The test counts from the QA agent's next run, and is parked until ${until}.`, "On that day it is asked again."],
        }[said],
      }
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

/** The test an answer is about: a check of the QA agent's last report, or a proposed test that is in front of people. */
export function askedTest(id, health, view) {
  const check = (health?.checks ?? []).find((c) => c.id === id)
  if (check) return check
  const t = (view?.proposed ?? []).find((x) => x.id === id)
  return t ? { id: t.id, kind: t.kind, owner: t.owner, title: t.title, status: "fail", proposed: true } : null
}

/**
 * What the page shows: every failing check with where it stands, what holds, and the tests the QA agent proposes.
 * For who signed in. `kept` is what the QA agent thought up itself (keptNow in proposed-tests.mjs).
 */
export function testsView({ health = null, answers = {}, history = [], now = new Date(), names = true, kept = null } = {}) {
  const checks = Array.isArray(health?.checks) ? health.checks : []
  // Where the page is read without a sign-in (a guest copy), it says that a person answered, not who (as the log of acts does).
  const by_ = (name) => names ? name : "A named person"
  // What a proposed test is stays with people who are signed in. A page that is read without a sign-in says how many there are.
  const own = new Map((names ? kept?.tests ?? [] : []).map((k) => [k.id, k]))
  const thoughtUp = new Set((kept?.tests ?? []).map((k) => k.id))
  const daysSince = (at) => (at && !Number.isNaN(Date.parse(at)) ? Math.max(0, Math.floor((now - new Date(at)) / DAY)) : null)
  const shown = (c) => {
    const a = valid(answers[c.id]) && answers[c.id].said ? answers[c.id] : null
    const asked = again(c, valid(answers[c.id]) ? { ...answers[c.id], by: by_(answers[c.id].by) } : answers[c.id], now)
    return {
      // Of a finding the report keeps the words of, people who are signed in read them here.
      id: c.id, kind: c.kind, owner: c.owner, title: c.withheld && own.get(c.id)?.title ? own.get(c.id).title : c.title, seen: clip(c.withheld && own.get(c.id)?.evidence ? own.get(c.id).evidence : c.evidence, 700), since: c.first_failed ?? null,
      ...(c.wavers ? { wavers_since: c.wavers_since ?? null } : {}),
      days: daysSince(c.first_failed),
      state: stateOf(c, answers[c.id], now),
      // The question in its five parts, for a test the QA agent thought up itself.
      ...(own.get(c.id)?.parts ? { parts: own.get(c.id).parts } : {}),
      ...(a ? { answer: { said: a.said, by: by_(a.by), how: names ? a.how : String(a.how).replace(/entered by .+ with a pull request/, "entered with a pull request"), at: a.at, ...(a.reason ? { reason: a.reason } : {}), ...(a.until ? { until: a.until } : {}), ...(limited(a) ? { holds_for: a.accepts } : {}) } } : {}),
      ...(asked ? { again: asked } : {}),
    }
  }
  const known = new Set(checks.map((c) => c.id))
  // What the QA agent thought up itself and its last report does not hold: a proposed test, or one that just got its answer.
  const beside = [...own.values()].filter((k) => !known.has(k.id) && !k.check)
  const as = (k) => ({ id: k.id, kind: k.kind, owner: k.owner, title: k.title, status: "fail", evidence: null, first_failed: null })
  const front = inFront(kept, answers, known)
  const proposed = (names ? front : []).map((k) => ({ ...shown(as(k)), state: "proposed", since: k.asked_at, days: daysSince(k.asked_at), sure: k.sure })).sort((a, b) => b.sure - a.sure || String(a.since).localeCompare(String(b.since)))
  const chosen = beside.filter((k) => k.open && standingOf(answers[k.id]) === "counts").map((k) => ({ ...shown(as(k)), not_in_report: true, note: "It counts from the QA agent's next run." }))
  const ended = beside.filter((k) => standingOf(answers[k.id]) === "not a test").map((k) => ({ ...shown(as(k)), not_in_report: true, note: "A proposed test that a person called wrong is not tried again." }))
  const failing = [...checks.filter((c) => c.status === "fail").map(shown), ...chosen, ...ended]
  const by = (state) => failing.filter((f) => f.state === state)
  const waiting = by("waiting").sort((a, b) => (b.days ?? 0) - (a.days ?? 0))
  const open = [...waiting, ...proposed]
  return {
    run_at: health?.run_at ?? null, checks: checks.length, holds: checks.filter(holds).length,
    waiting, proposed, proposed_hidden: front.length - proposed.length, to_fix: by("to fix"), parked: by("parked"), set_aside: by("set aside"), wavers: by("wavers"),
    // Proposed tests that are not shown yet: the system did it once so far, or its team has no room for one more (team-queue.mjs).
    in_turn: (kept?.tests ?? []).filter((k) => !known.has(k.id) && !k.check && k.open && !k.asked_at && standingOf(answers[k.id]) === "proposed").length,
    oldest_days: open.length ? Math.max(...open.map((t) => t.days ?? 0)) : null,
    // How many faults, planted on purpose, the QA agent's own tests notice (planted-faults.mjs). Numbers only.
    own_score: health?.own_score ?? null,
    holding: checks.filter(holds).map((c) => ({ title: c.title, owner: c.owner })),
    // What could not be tried in the last run, and why. Nobody is asked about it.
    not_checked: checks.filter((c) => c.status === NOT_CHECKED).map((c) => ({ title: c.title, owner: c.owner, why: clip(c.evidence, 700) })),
    explored: names ? kept?.last_run ?? null : null,
    // An answer keeps the title of its test. Of a test the QA agent thought up, that title is its request: not for a page that is read without a sign-in.
    history: history.map((h) => ({ at: h.at, by: by_(h.by), id: h.id, title: !names && thoughtUp.has(h.id) ? "A test the QA agent proposed" : h.title, did: names ? h.did : String(h.did ?? "").replace(/, by .+$/, "") })),
  }
}

/**
 * The numbers the control room shows. What waits for an answer: failing checks and proposed tests together. Where the
 * other failing checks stand counts the checks of the report only, so it adds up with "x of y checks hold".
 */
export function testsCount(view) {
  const inReport = (list = []) => list.filter((t) => !t.not_in_report).length
  return { waiting: (view?.waiting?.length ?? 0) + (view?.proposed?.length ?? 0) + (view?.proposed_hidden ?? 0), oldest_days: view?.oldest_days ?? null, to_fix: inReport(view?.to_fix), parked: inReport(view?.parked), set_aside: inReport(view?.set_aside), wavers: inReport(view?.wavers), not_checked: view?.not_checked?.length ?? 0 }
}

const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c])
const when = (at) => `${esc(String(at ?? "").slice(0, 16).replace("T", " "))} UTC`
const ABOUT = { contract: "the contract", rule: "a rule", flow: "what a user does", meaning: "what the team means" }
const PILL = { waiting: ["amber", "Waits for an answer"], proposed: ["amber", "Proposed test"], "to fix": ["line", "To fix"], parked: ["grey", "Parked"], "set aside": ["grey", "Set aside"], wavers: ["grey", "Wavers"] }
const SAID = { right: "the test is right", wrong: "the test is wrong", later: "right, but not now" }
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`

function itemHtml(t, { tomorrow, lastDay }) {
  const id = esc(t.id)
  const [colour, word] = PILL[t.state]
  const about = [esc(t.owner), ABOUT[t.kind] ? `about ${ABOUT[t.kind]}` : "", t.state === "wavers" ? `wavers since ${esc(String(t.wavers_since ?? "").slice(0, 10))}` : t.since ? `${t.state === "proposed" ? "proposed on" : "fails since"} ${esc(String(t.since).slice(0, 10))}${t.days ? `, ${plural(t.days, "day", "days")}` : ""}` : ""].filter(Boolean).join(" · ")
  // A test the QA agent thought up itself is a question in five parts: the situation, one action, what must follow, what happened, and why.
  const parts = t.parts ? `<dl class="parts">
<dt>Situation</dt><dd>${esc(t.parts.situation)}</dd>
<dt>Action</dt><dd>${esc(t.parts.action)}<pre tabindex="0">${esc(t.parts.request)}</pre>${t.parts.stands_for?.length ? `<span class="tiny muted">${t.parts.stands_for.map(esc).join(" ")}</span>` : ""}</dd>
<dt>Must follow</dt><dd>${esc(t.parts.must_follow)}</dd>
<dt>What happened</dt><dd>${esc(t.parts.happened)}</dd>
<dt>Why this must hold</dt><dd>${esc(t.parts.why)}</dd>
</dl>` : ""
  const answered = t.answer && t.state !== "waiting"
    ? `<div class="answered"><p><strong>${esc(t.answer.by)}: ${SAID[t.answer.said]}.</strong> <span class="muted">${when(t.answer.at)}, ${esc(t.answer.how)}.</span></p>${t.answer.until ? `<p>Parked until ${esc(t.answer.until)}.</p>` : ""}${t.answer.reason ? `<p><span class="muted">Reason: </span>${esc(t.answer.reason)}</p>` : ""}${t.answer.holds_for?.length ? `<details><summary class="small">What this answer holds for</summary><ul class="notes">${t.answer.holds_for.map((d) => `<li>${esc(d)}</li>`).join("")}</ul><p class="tiny muted">A difference that is not in this list is a new question.</p></details>` : ""}</div>
<div class="acts"><button class="btn plain" type="button" data-say="back" data-id="${id}">Take this answer back</button></div>`
    : `${t.again ? `<p><span class="muted">Asked again: </span>${esc(t.again)}</p>` : ""}<label for="r-${id}">Your reason (needed when the test is wrong)</label><textarea id="r-${id}" rows="2" maxlength="300"></textarea>
<label for="u-${id}">Parked until (only for “not now”)</label><input id="u-${id}" type="date" min="${tomorrow}" max="${lastDay}">
<div class="acts"><button class="btn" type="button" data-say="right" data-id="${id}">The test is right</button> <button class="btn plain" type="button" data-say="wrong" data-id="${id}">The test is wrong</button> <button class="btn plain" type="button" data-say="later" data-id="${id}">Right, but not now</button></div>`
  return `<article class="item" id="t-${id}">
<div class="meta"><span class="pill ${colour}">${word}</span><span class="muted">${about}</span></div>
<h3>${esc(t.title)}</h3>
${parts || (t.seen ? `<p><span class="muted">What the QA agent saw: </span>${esc(t.seen)}</p>` : "")}
${t.note ? `<p class="muted">${esc(t.note)}</p>` : ""}
${answered}
<p id="said-${id}" class="said" role="status" hidden></p>
</article>`
}

export function testsPage(view, { style = "", nonce = "", now = new Date() } = {}) {
  const hidden = view.proposed_hidden ?? 0
  const n = view.waiting.length + (view.proposed?.length ?? 0) + hidden
  const turn = view.in_turn ?? 0
  const tried = view.explored?.tried ?? []
  const days = { tomorrow: day(now.getTime() + DAY), lastDay: day(now.getTime() + 365 * DAY) }
  const part = (title, sub, list, none) => `<section class="card" style="margin-top:14px"><h2>${title}</h2><p class="sub">${sub}</p>
${list.length ? `<div class="items">\n${list.map((t) => itemHtml(t, days)).join("\n")}\n</div>` : `<p class="muted">${none}</p>`}
</section>`
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex">
<title>Tests · Harbour</title><style>${style}
input[type=date]{display:block;min-height:44px;padding:8px 12px;border-radius:8px;border:1px solid #3b4a44;background:#0f1211;color:#e9eeeb;color-scheme:dark}details{margin-top:14px}summary{cursor:pointer}.item h3{margin-bottom:8px}.said ul{margin:6px 0 8px;padding-left:18px}
dl.parts{margin:10px 0 12px;display:grid;grid-template-columns:minmax(7rem,11rem) 1fr;gap:6px 14px}dl.parts dt{color:#9aa8a1}dl.parts dd{margin:0;min-width:0}dl.parts pre{margin:6px 0;padding:10px 12px;border-radius:8px;border:1px solid #3b4a44;background:#0f1211;color:#e9eeeb;overflow:auto;max-height:18rem;font-size:.85rem;white-space:pre}@media(max-width:640px){dl.parts{grid-template-columns:1fr}}</style></head>
<body><div class="page">
<header class="top"><div><span class="brand">Tests</span><span class="muted">Harbour · what the QA agent found, and what the team says of it</span></div>
<div class="me"><span id="who" class="small soft">Not signed in.</span> <a class="small" href="/ati/control">Control room</a> <a class="small" href="/ati/desk">Rules desk</a> <a class="small" href="/ati/suggestions">Suggestions</a> <a class="small" href="/ati/signin?to=/ati/tests">Sign in or out</a></div></header>
<section class="card agent"><p class="label">Test first</p>
<h1>${n === 0 ? "No test waits for an answer" : n === 1 ? "1 test waits for an answer" : `${n} tests wait for an answer`}</h1>
<p class="soft">${view.run_at ? `The QA agent's last run, ${when(view.run_at)}: ${esc(view.holds)} of ${esc(view.checks)} checks hold${view.not_checked?.length ? `, and ${view.not_checked.length} could not be checked` : ""}.` : "The QA agent has not run on this server yet."} A test that fails is a question first. One named person of the team that owns the part says whether the test is right. Only then it is a finding. A test the QA agent thought up itself counts only after that answer.</p></section>
${part("Waiting for an answer", "Each of these fails today. <strong>The test is right:</strong> it stays, and what it found is to be fixed. <strong>The test is wrong:</strong> it is set aside with your reason, and the test is changed or dropped. <strong>Right, but not now:</strong> it is parked until the day you choose, and asked again on that day.", view.waiting, "Nothing waits.")}
${part("Proposed tests", `The QA agent made these itself, and each went the same way on two runs in a row. Some are a request the rules should refuse, which the shop accepted. Some come from one of your rules and a general question, such as what happens exactly at the limit. Others come from the shop's contract: every call in it, and wrong input. And some are about the pages: whether everybody can use them, whether the links work, and how fast they are. A proposed test is not one of the checks until one of you answers. <strong>The test is right:</strong> it counts from the next run, and what it found is to be fixed. <strong>The test is wrong:</strong> it is dropped with your reason, not tried again and not proposed again. <strong>Right, but not now:</strong> it counts, and is parked until the day you choose. A proposed test the shop does right at a later run leaves this page by itself.${turn ? ` <strong>${turn} more ${turn === 1 ? "waits its turn" : "wait their turn"}.</strong> A proposed test is shown once the shop did the same on two runs in a row, and once its team has room for one more. The room follows how fast the team answers: see “What we watch” in the <a href="/ati/cockpit#watch">cockpit</a>.` : ""}`, view.proposed ?? [], hidden ? `${plural(hidden, "proposed test waits", "proposed tests wait")} for an answer. What a proposed test is shows only to people who are signed in, and this page is read without a sign-in.` : "Nothing is proposed.")}
${part("To fix", "A person said these tests are right. They stay here until the system does what they say. The developer agent drafts a ticket for a finding about a rule of Promotions &amp; Pricing.", view.to_fix, "Nothing.")}
${part("Parked", "Right, but not now. Each is asked again on its day.", view.parked, "Nothing.")}
${part("Wavering", "Each of these failed and also held within a few runs, so nobody is asked about it: that says more about the test or a busy server than about a rule. You may answer it all the same. One that goes on for a week is asked after all. A request the shop must refuse and did not is never put here.", view.wavers ?? [], "Nothing.")}
${view.not_checked?.length ? `<section class="card" style="margin-top:14px"><h2>Not checked</h2><p class="sub">The QA agent could not try these in its last run, because its trial promotion did not fit next to the promotions that run or are planned. Nothing is wrong and nobody is asked. It tries them again at every run.</p>
${[...new Set(view.not_checked.map((c) => c.why))].map((why) => `<p>${esc(why)}</p><ul class="notes">${view.not_checked.filter((c) => c.why === why).map((c) => `<li>${esc(c.title)} <span class="muted">· ${esc(c.owner)}</span></li>`).join("")}</ul>`).join("\n")}
</section>` : ""}
${part("Set aside", "A person said these tests are wrong. They do not count as failing. The reason is kept, so the same point is not raised again.", view.set_aside, "Nothing.")}
<section class="card" style="margin-top:14px"><h2>${plural(view.holds, "check holds", "checks hold")}</h2>
${view.holding.length ? `<details><summary>Show them</summary><ul class="notes">${view.holding.map((c) => `<li>${esc(c.title)} <span class="muted">· ${esc(c.owner)}</span></li>`).join("")}</ul></details>` : ""}
${tried.length || view.explored?.reply_starts ? `<details><summary>What the QA agent tried in its last run</summary><p class="sub">Requests it thought up and sent as a draft${view.explored.at ? `, ${when(view.explored.at)}` : ""}. Most are refused, as they should be.</p><ul class="notes">${tried.map((x) => `<li>${esc(x.claim)} <span class="muted">· as ${esc(x.as)} · answer ${esc(x.api)} · ${esc(x.became ?? "")}${x.became && x.became !== "refused by the shop" && typeof x.sure === "number" ? ` (${Math.round(x.sure * 100)}% that it breaks a rule)` : ""}</span></li>`).join("")}</ul>${view.explored.reply_starts ? `<p class="small"><span class="muted">The model's reply could not be read in full. It starts: </span>${esc(view.explored.reply_starts)}</p>` : ""}</details>` : ""}
${view.history.length ? `<details><summary>The last answers</summary><ul class="notes">${view.history.map((h) => `<li>${when(h.at)} · ${esc(h.by)}: ${esc(String(h.did ?? "").toLowerCase())} · ${esc(h.title || h.id)}</li>`).join("")}</ul></details>` : ""}
${view.own_score ? `<details><summary>How good these tests are</summary><p class="sub">Faults were planted on purpose in a stand-in for the shop's rules, one at a time. The tests noticed ${esc(view.own_score.caught)} of the ${esc(view.own_score.faults)} faults (measured ${esc(view.own_score.measured_on)}). It says how good the tests are at faults somebody thought of. It is no proof that nothing else can go wrong.</p></details>` : ""}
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
