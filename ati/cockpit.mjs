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
 * A change takes effect at once, so three things come with it: only an expert may make it, every change is kept
 * with who made it and what it was before, and one step back is always possible. Before a change is applied the
 * cockpit can show what it would have done to the requests of the last 30 days (replay).
 *
 * What is not here on purpose, because it is a floor and not a setting: code produces money, law and stock;
 * everything is recorded; a request TypeSafe could not check goes to a person.
 */
import { readFileSync, writeFileSync, existsSync } from "node:fs"

export const DEFAULTS = Object.freeze({ sure: 0.7, doubt: 0.3, does: 2 })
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
const round = (n) => Math.round(n * 100) / 100

/** Checks new settings. Returns { ok, settings } or { ok: false, why }. */
export function checked(input, base = DEFAULTS) {
  const next = { ...base }
  for (const key of ["sure", "doubt"]) if (input?.[key] !== undefined) { if (typeof input[key] !== "number" || !Number.isFinite(input[key])) return { ok: false, why: "A slider needs a number." }; next[key] = round(input[key]) }
  if (input?.does !== undefined) { if (![0, 1, 2].includes(input.does)) return { ok: false, why: "That stop does not exist." }; next.does = input.does }
  if (next.sure < 0.55 || next.sure > 0.95) return { ok: false, why: "\"Sure enough to go ahead\" lies between 0.55 and 0.95." }
  if (next.doubt < 0.05 || next.doubt > 0.45) return { ok: false, why: "\"Counts as no\" lies between 0.05 and 0.45." }
  return { ok: true, settings: next }
}

export function makeCockpit({ file = null, now = () => new Date(), log = () => {} } = {}) {
  let state = { settings: { ...DEFAULTS }, history: [] }
  try { if (file && existsSync(file)) { const read = JSON.parse(readFileSync(file, "utf8")); const ok = checked(read?.settings ?? {}); if (ok.ok) state = { settings: ok.settings, history: Array.isArray(read.history) ? read.history.slice(-200) : [] } } } catch { /* start from the defaults */ }
  const save = () => { if (file) { try { writeFileSync(file, JSON.stringify(state, null, 1)) } catch (error) { log(`The cockpit's settings could not be kept: ${String(error.message).slice(0, 100)}`) } } }
  const apply = (settings, person, what) => {
    const before = { ...state.settings }
    if (JSON.stringify(before) === JSON.stringify(settings)) return { status: 200, message: "Nothing changed: the sliders are where they were.", settings: before }
    state.settings = settings
    state.history.push({ at: now().toISOString(), by: person.name, what, before, after: { ...settings } })
    state.history = state.history.slice(-200)
    save()
    log(`Cockpit: ${person.name} ${what}. Before ${JSON.stringify(before)}, now ${JSON.stringify(settings)}.`)
    return { status: 200, message: "Applied. It holds for the next request.", settings: { ...settings } }
  }
  return {
    get: () => ({ ...state.settings }),
    bands: () => ({ low: state.settings.doubt, high: state.settings.sure }),
    history: () => state.history.slice(-20).reverse(),
    /** An expert moves the sliders. It holds at once. */
    set(input, person) {
      if (!person?.expert) return { status: 403, message: "Only an expert can change the cockpit. Others can look." }
      const next = checked(input, state.settings)
      if (!next.ok) return { status: 400, message: next.why }
      return apply(next.settings, person, "changed the cockpit")
    },
    /** One step back: the settings as they were before the last change. */
    undo(person) {
      if (!person?.expert) return { status: 403, message: "Only an expert can change the cockpit. Others can look." }
      const last = state.history.at(-1)
      if (!last) return { status: 409, message: "There is no earlier setting to go back to." }
      return apply({ ...last.before }, person, "went one step back")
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
  const run = (entry, s) => {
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

/** The cockpit's page. Whoever may read may look; only an expert's sliders move. */
export function cockpitPage({ settings, history = [], nonce = "", style = "", switcher = "" }) {
  const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c])
  const slider = (id, label, help, min, max, step, value, stops = null) => `<div class="item"><label for="${id}"><strong>${esc(label)}</strong></label>
<p class="sub" style="margin:.2rem 0 .5rem">${esc(help)}</p>
<input type="range" id="${id}" min="${min}" max="${max}" step="${step}" value="${value}" disabled style="width:100%">
<p class="small" id="${id}-says" aria-live="polite" style="margin:.35rem 0 0">${stops ? esc(stops[value]) : esc(Number(value).toFixed(2))}</p></div>`
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex">
<title>Cockpit · Harbour</title>
<style>${style}
input[type=range]{accent-color:#4fd1a1}input[type=range]:disabled{opacity:.55}</style></head>
<body><div class="page">
<header class="top"><div><span class="brand">Cockpit</span><span class="muted">How much the AI does by itself</span></div>
<div class="me"><span id="who" class="small soft">You are looking. Only an expert can move the sliders.</span></div></header>
${switcher}
<section class="card agent"><p class="label">Now</p><h1 id="now">${esc(DOES[settings.does])}</h1>
<p class="soft">TypeSafe lets a request go ahead from <strong id="now-sure">${settings.sure.toFixed(2)}</strong> and counts an answer below <strong id="now-doubt">${settings.doubt.toFixed(2)}</strong> as no. In between a person decides.</p></section>
<section class="card"><h2>The sliders</h2>
<p class="sub">A change holds for the next request. Look first at what it would have done.</p>
<p id="said" class="said" role="status" hidden></p>
<div class="items">
${slider("does", "Who handles a request", "From everything to a person, to the AI preparing changes within the rules.", 0, 2, 1, settings.does, DOES)}
${slider("sure", "Sure enough to go ahead", "How sure TypeSafe must be before a request goes ahead by itself. Higher: more goes to a person.", 0.55, 0.95, 0.05, settings.sure)}
${slider("doubt", "Counts as no", "Below this, TypeSafe's answer counts as no. Lower: more goes to a person.", 0.05, 0.45, 0.05, settings.doubt)}
</div>
<div class="go" style="margin-top:14px"><button class="btn plain" type="button" id="look" disabled>What would this have done?</button> <button class="btn" type="button" id="apply" disabled>Apply now</button> <button class="btn plain" type="button" id="undo" disabled>One step back</button></div>
<div id="replay" class="small" style="margin-top:12px"></div>
</section>
<div class="row">
<section class="card rules"><h2>Changes</h2><p class="sub">Every change, who made it, and what it was before.</p>
${history.length ? `<ul class="notes">${history.map((h) => `<li>${esc(String(h.at).slice(0, 16).replace("T", " "))} · ${esc(h.by)} ${esc(h.what)}: ${["does", "sure", "doubt"].filter((k) => h.before[k] !== h.after[k]).map((k) => `${k === "does" ? "who handles a request" : k === "sure" ? "sure enough" : "counts as no"} ${esc(h.before[k])} → ${esc(h.after[k])}`).join(", ")}</li>`).join("")}</ul>` : '<p class="muted">No change yet. These are the settings the system started with.</p>'}
</section>
<section class="card people"><h2>Not a setting</h2><p class="sub">These hold whatever the sliders say.</p>
<ul class="names">${FLOORS.map((f) => `<li>${esc(f)}</li>`).join("")}</ul>
<h3>Experts</h3><p class="tiny muted">Making someone an expert takes the team key. Signed in already? Your link stays the same.</p>
<label for="pname">Name</label><input id="pname" type="text" maxlength="40" autocomplete="off">
<label for="pkey">Team key</label><input id="pkey" type="password" autocomplete="off">
<div class="acts"><button id="padd" class="btn plain" type="button">Make this person an expert</button></div><p id="plink" class="small"></p>
<h3>Owner sign-in</h3><p class="tiny muted">With the team key you are signed in for every service and the cockpit, on this device. Use it on any device where you are not signed in.</p>
<label for="oname">Your name</label><input id="oname" type="text" maxlength="40" autocomplete="name">
<label for="okey">Team key</label><input id="okey" type="password" autocomplete="off">
<div class="acts"><button id="osign" class="btn" type="button">Sign in everywhere</button></div><p id="osaid" class="small"></p></section>
</div></div>
<script nonce="${esc(nonce)}">
(() => {
  const STORE = "harbour-desk-key", DOES = ${JSON.stringify(DOES)};
  const fromLink = /^#me=([A-Za-z0-9_-]{24,80})$/.exec(location.hash);
  if (fromLink) { try { localStorage.setItem(STORE, fromLink[1]); } catch {} history.replaceState(null, "", location.pathname); }
  let key = null; try { key = localStorage.getItem(STORE); } catch {}
  const $ = (id) => document.getElementById(id), said = $("said");
  const tell = (t) => { said.hidden = false; said.textContent = t; };
  const now = () => ({ does: Number($("does").value), sure: Number($("sure").value), doubt: Number($("doubt").value) });
  const post = (path, body) => fetch(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ key, ...body }) }).then(async (r) => ({ ok: r.ok, j: await r.json().catch(() => ({})) }));
  ["does", "sure", "doubt"].forEach((id) => $(id).addEventListener("input", () => { $(id + "-says").textContent = id === "does" ? DOES[Number($(id).value)] : Number($(id).value).toFixed(2); $("replay").textContent = ""; }));
  if (key) post("/ati/desk/me", {}).then(({ j }) => {
    if (!(j && j.person)) return;
    if (!j.person.expert) { $("who").textContent = "You are here as " + j.person.name + ". You can look; only an expert can move the sliders."; return; }
    $("who").textContent = "You are here as " + j.person.name + ", expert.";
    ["does", "sure", "doubt", "look", "apply", "undo"].forEach((id) => { $(id).disabled = false; });
  });
  const osign = document.getElementById("osign");
  // Every click shows at once that it was taken: the button says what is happening, a line says what is asked.
  const press = (b, doing) => { const was = b.textContent; b.disabled = true; b.textContent = doing; return () => { b.disabled = false; b.textContent = was; }; };
  const down = { ok: false, json: async () => ({ error: "The server did not answer. Try again." }) };
  // A box that cannot be missed: blue while busy, green when done, red when not.
  const note = (el, kind, text) => { el.className = "said " + kind; el.textContent = text; };
  if (osign) osign.addEventListener("click", async () => {
    const out = document.getElementById("osaid");
    if (!document.getElementById("oname").value.trim() || !document.getElementById("okey").value) { note(out, "no", "Type your name and the team key first."); return; }
    const free = press(osign, "Signing in…"); note(out, "busy", "Checking the team key…");
    const r = await fetch("/ati/desk/owner", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ key: document.getElementById("okey").value, name: document.getElementById("oname").value }) }).catch(() => down);
    const j = await r.json().catch(() => ({})); document.getElementById("okey").value = ""; free();
    if (r.ok && j.me) { try { localStorage.setItem(STORE, j.me); } catch {} }
    note(out, r.ok ? "ok" : "no", r.ok ? j.message + " Showing the page as it is now…" : (j.error || "That did not work."));
    if (r.ok) setTimeout(() => location.reload(), 1000);
  });
  $("padd").addEventListener("click", async () => {
    if (!$("pname").value.trim() || !$("pkey").value) { note($("plink"), "no", "Type the name and the team key first."); return; }
    const free = press($("padd"), "Adding…"); note($("plink"), "busy", "Checking the team key and adding the expert…");
    const r = await fetch("/ati/desk/people", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ key: $("pkey").value, name: $("pname").value, service: "cockpit", ...(key ? { me: key } : {}) }) }).catch(() => down);
    const j = await r.json().catch(() => ({})); $("pkey").value = ""; free();
    const own = j.link && /#me=([A-Za-z0-9_-]{24,80})$/.exec(j.link);
    if (own && key !== "cookie") { try { localStorage.setItem(STORE, own[1]); } catch {} }
    note($("plink"), r.ok ? "ok" : "no", r.ok ? (j.message || "Done.") + " Showing the cockpit as it is now…" : (j.error || "That did not work."));
    if (r.ok) setTimeout(() => location.reload(), 1200);
  });
  const busy = async (b, words, work) => { const was = b.textContent; b.disabled = true; b.textContent = words; try { await work(); } finally { b.disabled = false; b.textContent = was; } };
  $("look").addEventListener("click", () => busy($("look"), "Looking…", async () => {
    $("replay").textContent = "Trying these settings on the last 30 days of requests. Nothing changes.";
    const { ok, j } = await post("/ati/cockpit/replay", now()).catch(() => ({ ok: false, j: { error: "The server did not answer. Try again." } }));
    const out = $("replay"); out.textContent = "";
    if (!ok) { out.textContent = j.error || "That did not work."; return; }
    const head = document.createElement("p"); head.textContent = j.looked ? "Of the last " + j.looked + " requests in plain words, " + j.same + " would have gone the same way." : "There are no requests to look back at yet."; out.appendChild(head);
    (j.moved || []).forEach((m) => { const p = document.createElement("p"); p.textContent = m.count + " would have gone from \\"" + m.from + "\\" to \\"" + m.to + "\\". For example: " + m.examples.join(" · "); out.appendChild(p); });
  }));
  const change = (b, words, path, body) => busy(b, words, async () => {
    tell(words + " This holds at once for every new request.");
    const { ok, j } = await post(path, body).catch(() => ({ ok: false, j: { error: "The server did not answer. Nothing changed." } }));
    tell(ok ? j.message + " Showing the cockpit as it is now…" : (j.error || "That did not work."));
    if (ok) setTimeout(() => location.reload(), 1200);
  });
  $("apply").addEventListener("click", () => change($("apply"), "Applying…", "/ati/cockpit/set", now()));
  $("undo").addEventListener("click", () => change($("undo"), "Going back…", "/ati/cockpit/undo", {}));
})();
</script></body></html>`
}
