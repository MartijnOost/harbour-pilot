/**
 * The pages of the Genesis agents (genesis.mjs; Martijn, 1 Jan 2027):
 *   /ati/genesis        the jobs that wait for a person, with three ideas to tick, and every agent that was made
 *   /ati/genesis/<id>   the monitor of one agent: its job, its conversations, what it changed, its borders, a step back and a
 *                       stop. It follows what happens by itself, and people can talk with the agent there
 *
 * Everybody signed in with a role may look and talk. The team that owns the pages customers see makes, steps back and stops.
 */
import { BORDERS, LIMITS } from "./genesis.mjs"
import { KINDS, NO, YES, outcome, steps } from "./trajectory.mjs"

const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c])
const when = (at) => `${esc(String(at ?? "").slice(0, 16).replace("T", " "))} UTC`
const count = (n, one, many) => `${n} ${n === 1 ? one : many}`
const STATE = { works: ["green", "Works"], stopped: ["grey", "Stopped"] }
const pill = (kind, words) => `<span class="pill ${kind}">${esc(words)}</span>`
const MADE_UP = "Found in what made-up customers said and did. It does not show that real customers have this job."

const CSS = `
.item{display:block}.item h3{margin-bottom:8px}.parts{margin:10px 0 12px;display:grid;grid-template-columns:minmax(7rem,11rem) 1fr;gap:6px 14px}.parts dt{color:#a3b0aa}.parts dd{margin:0;min-width:0;overflow-wrap:anywhere}.parts ul{margin:0}@media(max-width:640px){.parts{grid-template-columns:1fr}}
.tick{display:flex;gap:10px;align-items:flex-start;min-height:32px;padding:4px 0}.tick input{width:20px;height:20px;margin:1px 0 0;flex:none;accent-color:#4fd1a1}.ideas{display:grid;grid-template-columns:repeat(auto-fit,minmax(17rem,1fr));gap:12px;margin:12px 0}.idea{border:1px solid #26302c;border-radius:10px;padding:12px 14px;background:#171c1a}.idea .tick strong{font-size:15px}
#live{margin-bottom:14px}input[type=text]{display:block;width:100%;min-height:44px;padding:8px 12px;border-radius:8px;border:1px solid #3b4a44;background:#0f1211;color:#e9eeeb}.field{display:block;margin:12px 0 4px}.card+.card{margin-top:14px}
.say{margin:0 0 8px;padding:8px 12px;border-radius:10px;max-width:46rem;border:1px solid #26302c;white-space:pre-wrap;overflow-wrap:anywhere}.say.it{background:#18241f;border-color:#2f5e49}.steps{list-style:none;margin:8px 0;padding:0}.step{margin:0 0 6px 12px;padding:2px 0 2px 12px;border-left:2px solid #2f5e49;font-size:14px;color:#a3b0aa;overflow-wrap:anywhere}.step.bad{border-color:#c98a2b}.k{color:#a3b0aa;font-size:13px}.talk{border-top:1px solid #26302c;padding:14px 0}.talk:first-child{border:0;padding-top:0}.marks{display:flex;flex-wrap:wrap;gap:6px;margin:6px 0}.bar{height:8px;border-radius:4px;background:#222a27;overflow:hidden;margin:4px 0 8px}.bar i{display:block;height:100%;background:#4fd1a1}.needs{border-color:#8a6d2b}`

const head = (title, sub, links) => `<header class="top"><div><span class="brand">${esc(title)}</span><span class="muted">${esc(sub)}</span></div>
<div class="me"><span id="who" class="small soft">Not signed in.</span> ${links.map(([to, w]) => `<a class="small" href="${to}">${w}</a>`).join(" ")}</div></header>`
const page = (title, style, body, nonce, script) => `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex">
<title>${esc(title)} · Harbour</title><style>${style}${CSS}</style></head>
<body><div class="page">${body}</div>
<script nonce="${esc(nonce)}">
(() => {
  const $ = (id) => document.getElementById(id);
  const post = async (path, body) => { const r = await fetch("/ati/genesis/" + path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }).catch(() => null); return { ok: !!r && r.ok, j: r ? await r.json().catch(() => ({})) : { error: "The server did not answer. Look at the page again to see whether it was recorded." } }; };
  const tell = (said, kind, text) => { said.hidden = false; said.className = "said " + kind; said.textContent = text; };
  // Who is here comes from the sign-in cookie, which only the server reads.
  fetch("/ati/desk/me", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" }).then((r) => r.ok ? r.json() : null).then((j) => { $("who").textContent = j && j.person ? "You are here as " + j.person.name + "." : "Not signed in."; }).catch(() => {});
  // A button that changes something: it says what happens, and then what came of it.
  const press = async (b, said, doing, path, body) => {
    const was = b.textContent; b.disabled = true; b.textContent = doing; tell(said, "busy", "Asking the server…");
    const { ok, j } = await post(path, body);
    b.textContent = was; b.disabled = ok;
    tell(said, ok ? "ok" : "no", ok ? [j.message].concat(j.done || []).join(" ") : j.error || "That did not work.");
    return ok;
  };
${script}
})();
</script></body></html>`

// ---- The jobs and the agents -----------------------------------------------------------------------

function jobHtml(id, j, exists) {
  const k = esc(id)
  return `<article class="item" id="j-${k}"><div class="meta">${pill("amber", "Waits for you")}<span class="muted">TypeSafe is ${Math.round(j.job.sure * 100)}% sure that the visit shows this job</span></div>
<h3>${esc(j.job.says)}</h3>
<dl class="parts"><dt>In the way</dt><dd>${esc(j.job.in_the_way)}</dd><dt>The customer's words</dt><dd>${j.job.words.length ? j.job.words.map((w) => `“${esc(w)}”`).join("<br>") : "None: it rests on what the customer did."}${j.job.made_up ? `<br><span class="muted">${MADE_UP}</span>` : ""}</dd>
<dt>What exists already</dt><dd>${exists.length ? `<ul class="notes">${exists.map((x) => `<li>${esc(x.how)} <a href="${esc(x.url)}" rel="noopener noreferrer">${esc(x.label)}</a></li>`).join("")}</ul>` : "The opportunity agent found nothing that does this."}</dd>
<dt>More visits like</dt><dd>${esc(j.more_like)}</dd><dt>Fewer visits like</dt><dd>${esc(j.fewer_like)}</dd>${j.told.length ? `<dt>What people told</dt><dd>${j.told.map((t) => `“${esc(t.text)}” <span class="muted">${esc(t.by)}</span>`).join("<br>")}</dd>` : ""}</dl>
${j.job.story ? `<label class="field" for="o-${k}"><strong>So I can …</strong> This is what the customer is really after. AI reads it from the visit, so put it in better words if you know better.</label><input type="text" id="o-${k}" maxlength="180" value="${esc(j.job.story.so.replace(/^I can /, ""))}">` : ""}
<p><strong>Is this a real job? Then tick the ideas to try, and the rules of thumb they start with.</strong></p>
<div class="ideas">${j.ideas.map((i, n) => `<div class="idea"><label class="tick"><input type="checkbox" id="i-${k}-${n}" data-job="${k}" data-idea="${n}" checked><strong>${esc(i.name)}</strong></label>
<p>${esc(i.idea)}</p>${i.against ? `<p class="small"><span class="muted">Against the others: </span>${esc(i.against)}</p>` : ""}<p class="small"><span class="muted">It says first: </span>“${esc(i.hello)}”</p>
${i.thumbs.map((t) => `<label class="tick small"><input type="checkbox" id="t-${k}-${n}-${esc(t.id)}" data-job="${k}" data-of="${n}" data-thumb="${esc(t.id)}" checked><span>${esc(t.rule)}</span></label>`).join("\n")}</div>`).join("\n")}</div>
<label class="field" for="s-${k}">A real case: what did a customer try, and how did it go? (may stay empty)</label><textarea id="s-${k}" rows="2" maxlength="500"></textarea>
<label class="field" for="r-${k}">A rule of thumb of your own, for all of them (may stay empty)</label><input type="text" id="r-${k}" maxlength="140">
<div class="acts"><button class="btn" type="button" data-do="make" data-id="${k}" data-seen="${esc(j.at)}">Real job: make these</button> <button class="btn plain" type="button" data-do="again" data-id="${k}">Draft three other ideas</button> <button class="btn plain" type="button" data-do="not" data-id="${k}">No real job</button></div>
<p id="said-${k}" class="said" role="status" hidden></p></article>`
}
function agentHtml(a, g) {
  const v = g.version(a), talked = a.talks.filter((t) => t.lines.length)
  return `<article class="item" id="a-${esc(a.id)}"><div class="meta">${pill(...STATE[a.state])}<span class="muted">Version ${v.n}</span></div>
<h3><a href="/ati/genesis/${esc(a.id)}">${esc(a.name)}</a></h3><p>${esc(a.idea)}</p><p class="small"><span class="muted">The job: </span>${esc(a.job_says)}</p>
<p class="small muted">${count(talked.length, "conversation", "conversations")} · version ${v.n}: ${esc(g.went(a, v.n))} · ${a.spent.all} of ${a.most} calls used</p>${a.needs ? `<p>${pill("amber", "Needs you")} ${esc(a.needs.says)}</p>` : ""}${a.stopped ? `<p class="small">${a.stopped.by ? `Stopped by ${esc(a.stopped.by)}.` : "It stopped by itself."} ${esc(a.stopped.why)}</p>` : ""}</article>`
}

export function genesisPage(g, { style = "", nonce = "", works = true, on = true, exists = () => [] } = {}) {
  const jobs = Object.entries(g.jobs()), open = jobs.filter(([, j]) => j.state === "ready"), busy = jobs.filter(([, j]) => j.state === "again").length, no = jobs.filter(([, j]) => j.state === "no")
  const agents = [...g.agents()].sort((a, b) => (a.state === b.state ? 0 : a.state === "works" ? -1 : 1)), working = agents.filter((a) => a.state === "works").length, day = g.day()
  const title = open.length ? `${count(open.length, "job waits", "jobs wait")} for you` : working ? `${count(working, "Genesis agent works", "Genesis agents work")}` : "No Genesis agent works"
  return page("Genesis agents", style, `${head("Genesis agents", "Harbour · small helpers for one job, made by people and AI", [["/ati/control", "Control room"], ["/ati/customers", "Made-up customers"], ["/ati/cockpit", "The map"], ["/ati/signin?to=/ati/genesis", "Sign in or out"]])}
<section class="card agent"><p class="label">Try small, learn all the time</p><h1>${title}</h1>
<p class="soft">The opportunity agent finds a job that customers try to get done. AI drafts three ideas for it, and the third goes against the other two. You say whether the job is real and which ideas are tried. Each becomes a small agent that learns from every conversation. It changes itself, never its borders.</p>
${works ? on ? "" : "<p><strong>They do not work at the moment:</strong> the card “What we watch” does not count the made-up customers.</p>" : "<p>On this copy the Genesis agents do not work.</p>"}${g.broken() ? "<p><strong>The file with the Genesis agents cannot be read, so none of them works.</strong></p>" : ""}
<p class="small muted">Today: ${day.calls} of at most ${day.most} calls to the model for all of them together.${busy ? " Other ideas for a job are being drafted." : ""}</p></section>
<section class="card"><h2>Make them together</h2><p class="sub">Best done by somebody who knows the customer and somebody who owns this part of the shop. Nothing starts before your yes.</p>
${open.length ? `<div class="items">\n${open.map(([id, j]) => jobHtml(id, j, exists(id))).join("\n")}\n</div>` : '<p class="muted">No job waits at the moment.</p>'}</section>
<section class="card"><h2>The agents</h2><p class="sub">Open one to see its conversations and what it changed, to talk with it, to step back or to stop it.</p>
${agents.length ? `<div class="items">\n${agents.map((a) => agentHtml(a, g)).join("\n")}\n</div>` : '<p class="muted">None was made yet.</p>'}</section>
${no.length ? `<section class="card"><h2>No real job</h2><ul class="notes">${no.map(([, j]) => `<li>${esc(j.job.says)} <span class="muted">${esc(j.by)}${j.reason ? `: ${esc(j.reason)}` : ""}</span></li>`).join("")}</ul></section>` : ""}`, nonce, `
  const DOING = { make: "Making them…", again: "Asking…", not: "Recording…" };
  document.addEventListener("click", async (e) => {
    const b = e.target.closest("button[data-do]"); if (!b) return;
    const id = b.dataset.id, what = b.dataset.do, said = $("said-" + id), body = { id };
    if (what === "make") {
      body.seen = b.dataset.seen; body.so = $("o-" + id) ? $("o-" + id).value : ""; body.ideas = {}; body.rule = $("r-" + id).value;
      document.querySelectorAll('input[data-job="' + id + '"][data-idea]').forEach((x) => { if (x.checked) body.ideas[x.dataset.idea] = []; });
      document.querySelectorAll('input[data-job="' + id + '"][data-thumb]').forEach((x) => { if (x.checked && body.ideas[x.dataset.of]) body.ideas[x.dataset.of].push(x.dataset.thumb); });
      if (!Object.keys(body.ideas).length) { tell(said, "no", "Tick at least one idea, or say that this is no real job."); return; }
    }
    body[what === "not" ? "reason" : "story"] = $("s-" + id).value;
    if (await press(b, said, DOING[what], what, body)) setTimeout(() => location.reload(), 2500);
  });`)
}

// ---- The monitor -----------------------------------------------------------------------------------

const held = (p) => (p >= YES ? ["green", "yes"] : p <= NO ? ["amber", "no"] : ["grey", "not clear"])
const SAID = ["shown", "message", "answer", "recovery", "fallback"]
function talkHtml(t, a) {
  const rule = (k) => a.versions.flatMap((v) => v.thumbs).findLast((x) => x.id === k)?.rule ?? k
  return `<div class="talk"><p class="small muted">${when(t.at)} · ${t.customer ? "a made-up customer" : esc(t.person)} · version ${t.version}</p>
<ol class="steps">${steps(t, a.versions.find((v) => v.n === t.version)?.hello).map((x) => `<li class="${SAID.includes(x.kind) ? `say${x.kind === "message" ? "" : " it"}` : x.kind === "failure" ? "step bad" : "step"}"><span class="k">${x.n}. ${esc(KINDS[x.kind])}</span> ${esc(x.text)}${x.kind === "fallback" ? `\n<span class="small muted">Its own answer was held: ${esc(t.lines.find((l) => l.held && l.text === x.text)?.held)}.</span>` : ""}</li>`).join("\n")}</ol>
<p class="small"><strong>How it ended:</strong> ${esc(outcome(t))}.</p>
${t.marks && t.lines.length ? `<p class="marks">${Object.entries(t.marks).map(([k, p]) => pill(held(p)[0], `${k === "helped" ? "Closer to the job" : k === "path" ? "Each step followed" : rule(k)}: ${held(p)[1]}`)).join(" ")}</p>` : t.lines.length ? '<p class="small muted">Not looked at yet.</p>' : ""}</div>`
}
function changeHtml(a, v, i, g) {
  const was = a.versions[i - 1]
  const before = !was ? "" : was.hello !== v.hello ? was.hello : was.way !== v.way ? was.way : was.thumbs.filter((t) => !v.thumbs.some((x) => x.id === t.id)).map((t) => t.rule).join(" ")
  const after = !was ? "" : was.hello !== v.hello ? v.hello : was.way !== v.way ? v.way : v.thumbs.filter((t) => !was.thumbs.some((x) => x.id === t.id)).map((t) => t.rule).join(" ")
  return `<li><strong>Version ${v.n}</strong> <span class="muted">${when(v.at)} · ${v.by ? esc(v.by) : "by itself, after its tests passed"} · ${esc(g.went(a, v.n))}</span><br>${v.what ? `Changed ${esc(v.what)}. ${esc(v.why)}${v.from ? ` <span class="muted">It comes from ${v.from.step ? `step ${v.from.step} of a conversation: “${esc(v.from.text)}”` : "what people told it."}</span>` : ""}` : "As it was made."}${before || after ? `<br><span class="muted">Before: </span>${esc(before || "nothing")}<br><span class="muted">After: </span>${esc(after || "nothing")}` : ""}</li>`
}

/** What changes while you look: the page asks for it again and puts it in place. */
function liveHtml(a, g) {
  const v = g.version(a), looked = a.talks.filter((t) => t.marks && t.lines.length)
  const kept = (id) => { const l = looked.filter((t) => typeof t.marks[id] === "number"); return l.length ? `kept in ${l.filter((t) => t.marks[id] >= YES).length} of ${l.length}` : "no conversation yet" }
  const today = a.spent.on === new Date().toISOString().slice(0, 10) ? a.spent.today : 0
  return `<section class="card agent${a.needs ? " needs" : ""}"><p class="label">${esc(STATE[a.state][1])} · version ${v.n}</p><h1>${esc(a.name)}</h1><p class="soft">${esc(a.idea)}</p>
${a.needs ? `<p>${pill("amber", "Needs you")} ${esc(a.needs.says)}</p>` : ""}${a.stopped ? `<p><strong>${a.stopped.by ? `Stopped by ${esc(a.stopped.by)}` : "It stopped by itself"}</strong>, ${when(a.stopped.at)}. ${esc(a.stopped.why)}</p>` : ""}</section>
<section class="card"><h2>The job</h2><p class="rule">${esc(a.job_says)}</p>
<dl class="parts"><dt>It rests on</dt><dd>${a.words.length ? a.words.map((w) => `“${esc(w)}”`).join("<br>") : "What a customer did."}${a.made_up ? `<br><span class="muted">${MADE_UP}</span>` : ""}</dd>${a.against ? `<dt>Against the others</dt><dd>${esc(a.against)}</dd>` : ""}<dt>More visits like</dt><dd>${esc(a.more_like)}</dd><dt>Fewer visits like</dt><dd>${esc(a.fewer_like)}</dd><dt>Made by</dt><dd>${esc(a.made.by)}, with AI, ${when(a.made.at)}</dd>${a.told.length ? `<dt>What people told it</dt><dd>${a.told.map((t) => `“${esc(t.text)}” <span class="muted">${esc(t.by)}</span>`).join("<br>")}</dd>` : ""}</dl></section>
<section class="card"><h2>How it works now</h2><dl class="parts"><dt>It says first</dt><dd>“${esc(v.hello)}”</dd><dt>Its way of working</dt><dd>${esc(v.way)}</dd><dt>Rules of thumb</dt><dd><ul class="notes">${v.thumbs.map((t) => `<li>${esc(t.rule)} <span class="muted">· ${kept(t.id)}</span><br><span class="muted small">The check: ${esc(t.check)}</span></li>`).join("")}</ul></dd></dl></section>
<section class="card"><h2>Its borders</h2><p class="sub">It cannot change these.</p><ul class="notes">${BORDERS.map((b) => `<li>${esc(b)}</li>`).join("")}<li>At most ${LIMITS.day} calls to the model a day, and ${a.most} in all.</li></ul>
<p class="small">Used: ${a.spent.all} of ${a.most} in all, ${today} of ${LIMITS.day} today. What its made-up customers cost is in it.</p><div class="bar"><i style="width:${Math.min(100, Math.round(100 * a.spent.all / a.most))}%"></i></div></section>
<section class="card"><h2>What it changed</h2><ul class="notes">${a.versions.map((x, i) => changeHtml(a, x, i, g)).reverse().join("")}</ul>${a.refused.length ? `<details><summary>Changes that did not go through: ${a.refused.length}</summary><ul class="notes">${[...a.refused].reverse().map((r) => `<li>${when(r.at)} · ${esc(r.what)}: ${esc(r.why)}${r.words ? `<br><span class="muted">${esc(r.words)}</span>` : ""}</li>`).join("")}</ul></details>` : ""}${a.last ? `<p class="small"><span class="muted">${when(a.last.at)}, it changed nothing: </span>${esc(a.last.says)}</p>` : ""}</section>
<section class="card"><h2>Its conversations</h2><p class="sub">The latest first. Each one is shown step by step, as it went: what it decided, tried and got wrong, and how it went on. Made-up customers only try it: nothing they order here reaches the shop.</p>${a.talks.length ? [...a.talks].reverse().slice(0, 20).map((t) => talkHtml(t, a)).join("\n") : '<p class="muted">None yet. A made-up customer comes every five minutes, for one agent at a time.</p>'}</section>`
}

export function monitorPage(a, g, { style = "", nonce = "" } = {}) {
  const id = esc(a.id), v = g.version(a), works = a.state === "works"
  return page(a.name, style, `${head("Genesis agent", "Harbour · what it does and learns", [["/ati/genesis", "All Genesis agents"], ["/ati/cockpit", "The map"], [`/ati/signin?to=/ati/genesis/${id}`, "Sign in or out"]])}
<div id="live">${liveHtml(a, g)}</div>
<section class="card"><h2>Talk with it</h2><p class="sub">${works ? "Type what a customer would type. It learns from this conversation too." : "It is stopped, so it does not answer."}</p>
<div id="talk" aria-live="polite"></div><label class="field" for="words">Your message</label><input type="text" id="words" maxlength="400"${works ? "" : " disabled"}>
<div class="acts"><button class="btn" type="button" id="send"${works ? "" : " disabled"}>Send</button> <button class="btn plain" type="button" id="over" disabled>End the conversation</button></div><p id="said-talk" class="said" role="status" hidden></p></section>
<section class="card"><h2>Steer it</h2><label class="field" for="story">Tell it something: a real case, or an answer to what it asked</label><textarea id="story" rows="2" maxlength="500"></textarea>
<div class="acts"><button class="btn plain" type="button" id="told">Tell it</button></div>
<div class="acts">${v.n > 1 && (v.copy ?? v.n) > 1 ? '<button class="btn plain" type="button" id="back">One step back</button> ' : ""}${works ? '<button class="btn plain" type="button" id="stop">Stop this agent</button>' : `<button class="btn" type="button" id="start">${a.spent.all >= a.most ? `Start it again, with ${LIMITS.more} calls more` : "Start it again"}</button>`}</div><p id="said-steer" class="said" role="status" hidden></p></section>`, nonce, `
  const ID = ${JSON.stringify(a.id)};
  const line = (who, text) => { const p = document.createElement("p"); p.className = "say" + (who === "it" ? " it" : ""); p.textContent = text; $("talk").appendChild(p); return p; };
  const send = async () => {
    const words = $("words").value.trim(), b = $("send"), said = $("said-talk");
    if (b.disabled) return;
    if (!words) { tell(said, "no", "Type something first."); return; }
    line("you", words); $("words").value = ""; b.disabled = true; b.textContent = "Sending…"; tell(said, "busy", "It is working out an answer, and TypeSafe checks it…");
    const { ok, j } = await post("say", { id: ID, words });
    b.disabled = false; b.textContent = "Send";
    if (ok) { line("it", j.say); $("over").disabled = false; if (j.held) tell(said, "ok", "This is a fixed sentence. Its own answer was held: " + j.held + "."); else said.hidden = true; } else { $("words").value = words; tell(said, "no", j.error || "That did not work."); }
  };
  $("send").addEventListener("click", send);
  $("words").addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); return send(); } });
  $("over").addEventListener("click", async () => { const b = $("over"); if (await press(b, $("said-talk"), "Ending…", "say", { id: ID, over: true })) { $("talk").textContent = ""; look(); } });
  const steer = (id, doing, more) => $(id) && $(id).addEventListener("click", async () => {
    const body = { id: ID, ...(more ? more() : {}) };
    if (id === "told" && !body.story.trim()) { tell($("said-steer"), "no", "Tell it in a sentence."); return; }
    if (await press($(id), $("said-steer"), doing, id, body)) { if (id === "told") { $("story").value = ""; $(id).disabled = false; look(); } else setTimeout(() => location.reload(), 1800); }
  });
  steer("told", "Telling it…", () => ({ story: $("story").value })); steer("back", "Going back…"); steer("stop", "Stopping…", () => ({ reason: $("story").value })); steer("start", "Starting…");
  // The monitor follows by itself. What you are typing stays: it stands outside the part that changes.
  const look = async () => { try { const r = await fetch(location.pathname, { headers: { accept: "text/html" } }); if (!r.ok) return; const d = new DOMParser().parseFromString(await r.text(), "text/html").getElementById("live"); if (d && d.innerHTML !== $("live").innerHTML && !$("live").querySelector("details[open]")) $("live").innerHTML = d.innerHTML; } catch {} };
  const again = () => setTimeout(async () => { if (!document.hidden) await look(); again(); }, 15000);
  again();`)
}
