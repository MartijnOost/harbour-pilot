/**
 * The cockpit: where an expert sets how much the AI does by itself.
 *
 * The first settings are three sliders:
 *   sure    how sure TypeSafe must be before a request goes ahead (a number: 0.55 to 0.95)
 *   doubt   below which answer TypeSafe counts as "no" (a number: 0.05 to 0.45); between the two a person decides
 *   does    who handles a request to an agent, in three stops:
 *           0  everything goes to a person
 *           1  the AI answers questions; a change goes to a person
 *           2  the AI answers questions and prepares changes within the rules (as it was before the cockpit)
 *
 * Two for the QA agent: how often a day it runs its tests, and how often new ones are thought up (how-often.mjs).
 * And a card of its own for what the opportunity agent watches, with the room in each team's queue (watch.mjs). It has
 * its own list of changes and its own step back.
 *
 * Both can be stricter along one line of the map, for the teams or for partners and customers (`lines`; Martijn, 31 Dec
 * 2026): never looser than for the part itself. The strictest of the two holds, also when the part changes later.
 *
 * On top is the map (map.mjs): a click on a part or a line brings its card beside it.
 *
 * A change takes effect at once, so three things come with it: only an expert may make it, every change is kept
 * with who made it and what it was before, and one step back is always possible. Before a change is applied the
 * cockpit can show what it would have done to the requests of the last 30 days (replay).
 *
 * What is not here on purpose, because it is a floor and not a setting: code produces money, law and stock;
 * everything is recorded; a request TypeSafe could not check goes to a person.
 */
import { readFileSync, writeFileSync, existsSync } from "node:fs"
import { OFTEN, RUNS, THINKS, costSays, runsSay, thinksSay } from "./how-often.mjs"
import { MAP, MAP_STYLE, inList, lineOf, mapCard, mapScript } from "./map.mjs"
import { WATCH, WATCH_STYLE, checkedWatch, watchCard, watchChanges, watchScript } from "./watch.mjs"

/** A line without settings of its own: null follows the part. */
export const LINES = Object.freeze(Object.fromEntries(MAP.asks.map((a) => [a.id, Object.freeze({ does: null, sure: null })])))
export const DEFAULTS = Object.freeze({ sure: 0.7, doubt: 0.3, does: 2, ...OFTEN, watch: WATCH, lines: LINES })
export const DOES = [
  "Everything goes to a person.",
  "The AI answers questions. A change goes to a person.",
  "The AI answers questions and prepares changes within the rules.",
]
export const FLOORS = [
  "Where a result must be exact, such as money, law and stock, code produces it, not AI.",
  "Every request and every decision is recorded.",
  "A request TypeSafe could not check goes to a person.",
]
/** What holds for a request that came along one line: the strictest of the part and the line. */
export function forLine(settings, id) {
  const own = settings.lines?.[id] ?? {}
  return { does: Math.min(settings.does, own.does ?? 2), sure: Math.max(settings.sure, own.sure ?? 0), doubt: settings.doubt }
}
const round = (n) => Math.round(n * 100) / 100

/** Checks new settings. Returns { ok, settings } or { ok: false, why }. */
export function checked(input, base = DEFAULTS) {
  const next = { ...base }
  for (const key of ["sure", "doubt"]) if (input?.[key] !== undefined) { if (typeof input[key] !== "number" || !Number.isFinite(input[key])) return { ok: false, why: "A slider needs a number." }; next[key] = round(input[key]) }
  if (input?.does !== undefined) { if (![0, 1, 2].includes(input.does)) return { ok: false, why: "That stop does not exist." }; next.does = input.does }
  for (const [key, stops] of [["runs", RUNS], ["thinks", THINKS]]) if (input?.[key] !== undefined) { if (!stops.includes(input[key])) return { ok: false, why: `That many times a day does not exist. Choose ${stops.join(", ")}.` }; next[key] = input[key] }
  if (input?.watch !== undefined) { const w = checkedWatch(input.watch, next.watch ?? WATCH); if (!w.ok) return w; next.watch = w.watch }
  if (next.sure < 0.55 || next.sure > 0.95) return { ok: false, why: "\"Sure enough to go ahead\" lies between 0.55 and 0.95." }
  if (next.doubt < 0.05 || next.doubt > 0.45) return { ok: false, why: "\"Counts as no\" lies between 0.05 and 0.45." }
  if (input?.lines !== undefined) { const l = checkedLines(input.lines, next); if (!l.ok) return l; next.lines = l.lines }
  return { ok: true, settings: next }
}

/** A line can be stricter than the part, never looser. What was kept may have become looser since: the part then holds. The same as the part is no setting of its own: it follows. */
function checkedLines(input, part, reading = false) {
  const no = (why) => ({ ok: false, why })
  if (!input || typeof input !== "object" || Array.isArray(input)) return no("These settings cannot be read.")
  const lines = Object.fromEntries(Object.keys(LINES).map((id) => [id, { ...LINES[id], ...part.lines?.[id] }]))
  for (const [id, own] of Object.entries(input)) {
    if (!Object.hasOwn(LINES, id) || !own || typeof own !== "object") return no("That line is not on the map.")
    if (own.does !== undefined) {
      if (own.does !== null && ![0, 1, 2].includes(own.does)) return no("That stop does not exist.")
      if (own.does > part.does && !reading) return no("A line can be stricter than the part it goes to, never looser.")
      lines[id].does = own.does === part.does ? null : own.does
    }
    if (own.sure !== undefined) {
      if (own.sure !== null && (typeof own.sure !== "number" || !Number.isFinite(own.sure) || own.sure > 0.95)) return no("\"Sure enough to go ahead\" is at most 0.95.")
      const sure = own.sure === null ? null : round(own.sure)
      if (sure !== null && sure < part.sure && !reading) return no("A line can be stricter than the part it goes to, never looser.")
      lines[id].sure = sure === part.sure ? null : sure
    }
  }
  return { ok: true, lines }
}

/** The settings of the sliders, without the card "What we watch". */
const SLIDERS = ["does", "sure", "doubt", "runs", "thinks", "lines"]
/** What a slider was in a change that is kept: one that came later was as it started. */
const kept = (settings, k) => settings?.[k] ?? OFTEN[k] ?? (k === "lines" ? LINES : undefined)
const differs = (h, k) => JSON.stringify(kept(h.before, k)) !== JSON.stringify(kept(h.after, k))
const only = (settings, keys) => Object.fromEntries(keys.filter((k) => settings?.[k] !== undefined).map((k) => [k, settings[k]]))
/** What a change in the list was about: the sliders, the card, or both. A setting that was not there yet did not change. */
const slid = (h) => SLIDERS.some((k) => differs(h, k))
const watched = (h) => JSON.stringify(h.before.watch ?? WATCH) !== JSON.stringify(h.after.watch ?? WATCH)

export function makeCockpit({ file = null, now = () => new Date(), log = () => {} } = {}) {
  let state = { settings: { ...DEFAULTS }, history: [] }
  try { if (file && existsSync(file)) { const read = JSON.parse(readFileSync(file, "utf8")); const { watch, lines, ...sliders } = read?.settings ?? {}; const all = checked({ ...sliders, ...(watch === undefined ? {} : { watch }) }); const ok = all.ok ? all : checked(sliders); const own = ok.ok && lines !== undefined ? checkedLines(lines, ok.settings, true) : null; if (own?.ok) ok.settings.lines = own.lines; if (ok.ok) state = { settings: ok.settings, history: Array.isArray(read.history) ? read.history.slice(-200) : [] } } } catch { /* start from the defaults */ }
  const save = () => { if (file) { try { writeFileSync(file, JSON.stringify(state, null, 1)) } catch (error) { log(`The cockpit's settings could not be kept: ${String(error.message).slice(0, 100)}`) } } }
  const apply = (settings, person, what) => {
    const before = { ...state.settings }
    if (JSON.stringify(before) === JSON.stringify(settings)) return { status: 200, message: "Nothing changed: these are the settings it has already.", settings: before }
    state.settings = settings
    state.history.push({ at: now().toISOString(), by: person.name, what, before, after: { ...settings } })
    state.history = state.history.slice(-200)
    save()
    log(`Cockpit: ${person.name} ${what}. Before ${JSON.stringify(before)}, now ${JSON.stringify(settings)}.`)
    return { status: 200, message: ["does", "sure", "doubt", "lines"].some((k) => JSON.stringify(before[k]) !== JSON.stringify(settings[k])) ? "Applied. It holds for the next request."
      : ["runs", "thinks"].some((k) => before[k] !== settings[k]) ? "Applied. It holds from the QA agent's next round, within the hour."
        : "Applied. The opportunity agent and the room in the queues follow it from their next round. What is only for looking outside waits until that is built.", settings: { ...settings } }
  }
  return {
    get: () => ({ ...state.settings }),
    bands: () => ({ low: state.settings.doubt, high: state.settings.sure }),
    /** What holds for a request of this requester. */
    along: (requester) => { const s = forLine(state.settings, lineOf(requester)); return { does: s.does, bands: { low: s.doubt, high: s.sure } } },
    history: () => state.history.filter(slid).slice(-20).reverse(),
    /** The changes to the card "What we watch". */
    watchHistory: () => state.history.filter(watched).slice(-20).reverse(),
    /** An expert moves the sliders. It holds at once. */
    set(input, person) {
      if (!person?.expert) return { status: 403, message: "Only an expert can change the cockpit. Others can look." }
      const next = checked(input, state.settings)
      if (!next.ok) return { status: 400, message: next.why }
      return apply(next.settings, person, "changed the cockpit")
    },
    /** One step back: the settings as they were before the last change of the sliders, or of the card when `card` is "watch". */
    undo(person, card = null) {
      if (!person?.expert) return { status: 403, message: "Only an expert can change the cockpit. Others can look." }
      const last = state.history.findLast(card === "watch" ? watched : slid)
      if (!last) return { status: 409, message: "There is no earlier setting to go back to." }
      if (card === "watch") return apply({ ...state.settings, watch: last.before.watch ?? WATCH }, person, "went one step back")
      // A change from before a setting was there says nothing about it: that one stays.
      return apply({ ...state.settings, ...only(last.before, SLIDERS) }, person, "went one step back")
    },
  }
}

/**
 * What a request to an agent may do under the "does" slider. `changes` says whether the decided request would
 * change something. Returns null when the decision stands, or the decision that takes its place.
 */
export function heldBy(does, decision, changes) {
  if (does >= 2 || !decision || decision.verdict !== "accept") return null
  if (does === 0) return { verdict: "people", reason: "The cockpit is set so that everything goes to a person." }
  if (changes) return { verdict: "people", reason: "The cockpit is set so that a change goes to a person." }
  return null
}

/**
 * Replay: what other settings would have done to requests that really came in. Each entry carries what TypeSafe
 * answered at the time, so nothing is asked again. Returns { looked, same, moved: [{ from, to, count, examples }] }.
 */
export function replay(entries, settings, { decide, contract, current = DEFAULTS, changes = () => false }) {
  const run = (entry, all) => {
    const s = forLine(all, lineOf(entry.requester))
    let d = decide({ text: entry.request.text, agent: null, answers: entry.judge.answers, requester: entry.requester, contract, bands: { low: s.doubt, high: s.sure } })
    d = heldBy(s.does, d, changes(entry.judge.answers, { low: s.doubt, high: s.sure })) ?? d
    return d.verdict
  }
  const WORDS = { accept: "goes ahead", people: "to a person", refused: "refused", questions: "a question back", escalate: "to the backlog" }
  const moved = new Map()
  let looked = 0, same = 0
  for (const entry of entries) {
    if (!entry?.request?.text || !entry?.judge?.answers || entry.judge.unreachable) continue
    looked++
    let was, becomes
    try { was = run(entry, current); becomes = run(entry, settings) } catch { looked--; continue }
    if (was === becomes) { same++; continue }
    const key = `${was}>${becomes}`
    const at = moved.get(key) ?? { from: WORDS[was] ?? was, to: WORDS[becomes] ?? becomes, count: 0, examples: [] }
    at.count++
    if (at.examples.length < 3) at.examples.push(String(entry.request.text).replace(/\s+/g, " ").slice(0, 140))
    moved.set(key, at)
  }
  return { looked, same, moved: [...moved.values()].sort((a, b) => b.count - a.count) }
}

const NAMES = { does: "who handles a request", sure: "sure enough", doubt: "counts as no", runs: "test runs a day", thinks: "new tests thought up, times a day" }

/** What a change did to the lines, in words. */
const lineChanges = (h) => MAP.asks.flatMap((a) => ["does", "sure"].flatMap((k) => {
  const [was, is] = [kept(h.before, "lines")[a.id]?.[k] ?? "as the part", kept(h.after, "lines")[a.id]?.[k] ?? "as the part"]
  return was === is ? [] : [`${a.who}, ${NAMES[k]} ${was} → ${is}`]
}))

/** The cockpit's page. Whoever may read may look; only an expert's sliders move. */
export function cockpitPage({ settings, history = [], watchHistory = [], queues = [], map = null, nonce = "", style = "", switcher = "", copy = false }) {
  const stricterLines = MAP.asks.filter((a) => settings.lines?.[a.id] && (forLine(settings, a.id).does !== settings.does || forLine(settings, a.id).sure !== settings.sure))
  const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c])
  const slider = (id, label, help, min, max, step, value, stops = null) => `<div class="item"><label for="${id}"><strong>${esc(label)}</strong></label>
<p class="sub" style="margin:.2rem 0 .5rem">${esc(help)}</p>
<input type="range" id="${id}" min="${min}" max="${max}" step="${step}" value="${value}" disabled style="width:100%">
<p class="small" id="${id}-says" aria-live="polite" style="margin:.35rem 0 0">${stops ? esc(stops[value]) : esc(Number(value).toFixed(2))}</p></div>`
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex">
<title>Cockpit · Harbour</title>
<style>${style}
input[type=range]{accent-color:#4fd1a1}input[type=range]:disabled{opacity:.55}${WATCH_STYLE}${map ? MAP_STYLE : ""}</style></head>
<body><div class="page">
<header class="top"><div><span class="brand">Cockpit</span><span class="muted">How much the AI does by itself</span></div>
<div class="me"><span id="who" class="small soft">You are looking. Only an expert can move the sliders.</span></div></header>
${switcher}
<section class="card agent"><p class="label">Now</p><h1 id="now">${esc(DOES[settings.does])}</h1>
<p class="soft">TypeSafe lets a request go ahead from <strong id="now-sure">${settings.sure.toFixed(2)}</strong> and counts an answer below <strong id="now-doubt">${settings.doubt.toFixed(2)}</strong> as no. In between a person decides.</p>${stricterLines.map((a) => `<p class="soft">${esc(a.who)}: ${esc(DOES[forLine(settings, a.id).does])} From <strong>${forLine(settings, a.id).sure.toFixed(2)}</strong>.</p>`).join("")}</section>
${map ? mapCard(map, settings, (id) => forLine(settings, id), DOES) : ""}
${inList("sliders", `<section class="card" id="sliders"><h2>The sliders</h2>
<p class="sub">A change holds for the next request. Look first at what it would have done.</p>
<p id="said" class="said" role="status" hidden></p>
<div class="items">
${slider("does", "Who handles a request", "From everything to a person, to the AI preparing changes within the rules.", 0, 2, 1, settings.does, DOES)}
${slider("sure", "Sure enough to go ahead", "How sure TypeSafe must be before a request goes ahead by itself. Higher: more goes to a person.", 0.55, 0.95, 0.05, settings.sure)}
${slider("doubt", "Counts as no", "Below this, TypeSafe's answer counts as no. Lower: more goes to a person.", 0.05, 0.45, 0.05, settings.doubt)}
</div>
<div class="go" style="margin-top:14px"><button class="btn plain" type="button" id="look" disabled>What would this have done?</button> <button class="btn" type="button" id="apply" disabled>Apply now</button> <button class="btn plain" type="button" id="undo" disabled>One step back</button></div>
<div id="replay" class="small" style="margin-top:12px"></div>
</section>`)}
${inList("qa", `<section class="card" id="qa"><h2>How often the QA agent works</h2>
<p class="sub">Fewer runs find a fault later. After a change of the system the tests always run.${copy ? " This copy stands idle most days, so here they run at most once a day, whatever the slider says." : ""}</p>
<p id="said-qa" class="said" role="status" hidden></p>
<div class="items">
${slider("runs", "Run the tests", "All checks on the shop, its rules and its pages.", 0, RUNS.length - 1, 1, RUNS.indexOf(settings.runs), RUNS.map(runsSay))}
${slider("thinks", "Think up new tests", "The AI model writes new tests from the team's rules. What fails comes to you as a proposed test, when there is room in your team's queue.", 0, THINKS.length - 1, 1, THINKS.indexOf(settings.thinks), THINKS.map(thinksSay))}
</div>
<p class="small" id="cost" aria-live="polite" style="margin-top:12px">${esc(costSays(settings))}</p>
<div class="go" style="margin-top:14px"><button class="btn" type="button" id="apply-qa" disabled>Apply now</button></div>
</section>`)}
${inList("watch", watchCard({ watch: settings.watch, queues, changes: watchHistory.length ? `<ul class="notes">${watchHistory.map((h) => `<li>${esc(String(h.at).slice(0, 16).replace("T", " "))} · ${esc(h.by)} ${esc(h.what)}: ${esc(watchChanges(h.before.watch, h.after.watch).join("; "))}</li>`).join("")}</ul>` : "" }))}
<div class="row">
<section class="card rules"><h2>Changes to the sliders</h2><p class="sub">Every change, who made it, and what it was before.</p>
${history.length ? `<ul class="notes">${history.map((h) => `<li>${esc(String(h.at).slice(0, 16).replace("T", " "))} · ${esc(h.by)} ${esc(h.what)}: ${[...Object.keys(NAMES).filter((k) => differs(h, k)).map((k) => `${NAMES[k]} ${esc(kept(h.before, k))} → ${esc(kept(h.after, k))}`), ...lineChanges(h).map(esc)].join(", ")}</li>`).join("")}</ul>` : '<p class="muted">No change yet. These are the settings the system started with.</p>'}
</section>
<section class="card people"><h2>Not a setting</h2><p class="sub">These hold whatever the sliders say.</p>
<ul class="names">${FLOORS.map((f) => `<li>${esc(f)}</li>`).join("")}</ul>
<p class="tiny muted">An expert is an admin, or someone an admin gave the cockpit under <a href="/ati/people">People and roles</a>.</p></section>
</div></div>
<script nonce="${esc(nonce)}">
(() => {
  const STORE = "harbour-desk-key", DOES = ${JSON.stringify(DOES)};
  const QA = ${JSON.stringify({ runs: RUNS, thinks: THINKS, say: { runs: RUNS.map(runsSay), thinks: THINKS.map(thinksSay) }, cost: RUNS.map((runs) => THINKS.map((thinks) => costSays({ runs, thinks }))) })};
  let key = null; try { key = localStorage.getItem(STORE); } catch {}
  const $ = (id) => document.getElementById(id), said = $("said"), saidQa = $("said-qa");
  const tell = (t, box = said) => { box.hidden = false; box.textContent = t; };
  const now = () => ({ does: Number($("does").value), sure: Number($("sure").value), doubt: Number($("doubt").value) });
  const post = (path, body) => fetch(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ key, ...body }) }).then(async (r) => ({ ok: r.ok, j: await r.json().catch(() => ({})) }));
  ["does", "sure", "doubt"].forEach((id) => $(id).addEventListener("input", () => { $(id + "-says").textContent = id === "does" ? DOES[Number($(id).value)] : Number($(id).value).toFixed(2); $("replay").textContent = ""; }));
  const qa = () => ({ runs: QA.runs[Number($("runs").value)], thinks: QA.thinks[Number($("thinks").value)] });
  ["runs", "thinks"].forEach((id) => $(id).addEventListener("input", () => { $(id + "-says").textContent = QA.say[id][Number($(id).value)]; $("cost").textContent = QA.cost[Number($("runs").value)][Number($("thinks").value)]; }));
${watchScript(settings.watch)}
  if (key) post("/ati/desk/me", {}).then(({ j }) => {
    if (!(j && j.person)) return;
    if (!j.person.expert) { $("who").textContent = "You are here as " + j.person.name + ". You can look; only an expert can move the sliders."; return; }
    $("who").textContent = "You are here as " + j.person.name + ", expert.";
    ["does", "sure", "doubt", "look", "apply", "undo", "runs", "thinks", "apply-qa"].forEach((id) => { $(id).disabled = false; });${map ? "\n    linesOn();" : ""}
    watchOn();
  });
  const busy = async (b, words, work) => { const was = b.textContent; b.disabled = true; b.textContent = words; try { await work(); } finally { b.disabled = false; b.textContent = was; } };
  const lookBack = (b, out, settings) => busy(b, "Looking…", async () => {
    out.textContent = "Trying these settings on the last 30 days of requests. Nothing changes.";
    const { ok, j } = await post("/ati/cockpit/replay", settings).catch(() => ({ ok: false, j: { error: "The server did not answer. Try again." } }));
    out.textContent = "";
    if (!ok) { out.textContent = j.error || "That did not work."; return; }
    const head = document.createElement("p"); head.textContent = j.looked ? "Of the last " + j.looked + " requests in plain words, " + j.same + " would have gone the same way." : "There are no requests to look back at yet."; out.appendChild(head);
    (j.moved || []).forEach((m) => { const p = document.createElement("p"); p.textContent = m.count + " would have gone from \\"" + m.from + "\\" to \\"" + m.to + "\\". For example: " + m.examples.join(" · "); out.appendChild(p); });
  });
  $("look").addEventListener("click", () => lookBack($("look"), $("replay"), now()));
  const change = (b, words, path, body, box = said, when = " This holds at once for every new request.") => busy(b, words, async () => {
    tell(words + when, box);
    const { ok, j } = await post(path, body).catch(() => ({ ok: false, j: { error: "The server did not answer. Nothing changed." } }));
    tell(ok ? j.message + " Showing the cockpit as it is now…" : (j.error || "That did not work."), box);
    if (ok) setTimeout(() => location.reload(), 1200);
  });
  $("apply").addEventListener("click", () => change($("apply"), "Applying…", "/ati/cockpit/set", now()));
  $("apply-qa").addEventListener("click", () => change($("apply-qa"), "Applying…", "/ati/cockpit/set", qa(), saidQa, " The QA agent follows it from its next round."));
  $("undo").addEventListener("click", () => change($("undo"), "Going back…", "/ati/cockpit/undo", {}, said, " The last change is taken back."));
${map ? mapScript(map, DOES) : ""}
})();
</script></body></html>`
}
