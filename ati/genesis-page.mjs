/**
 * The pages of the Genesis agents (genesis.mjs; Martijn, 1 Jan 2027):
 *   /ati/genesis        each job with its two sides: how it can be read, with evidence, value and an interview plan, next to
 *                       the agents that try something for it now (problem.mjs)
 *   /ati/genesis/<id>   the monitor of one agent: its job, its conversations, what it changed, its borders, a step back and a
 *                       stop. It follows what happens by itself, and people can talk with the agent there
 *
 * Everybody signed in with a role may look and talk. The team that owns the pages customers see steers, steps back and stops.
 */
import { aboutJob, BORDERS, LIMITS, SIZES, sizeOf, valued } from "./genesis.mjs"
import { KNOWN, READ, VALUE } from "./problem.mjs"
import { KINDS, NO, YES, outcome, steps } from "./trajectory.mjs"

const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c])
const when = (at) => `${esc(String(at ?? "").slice(0, 16).replace("T", " "))} UTC`
const count = (n, one, many) => `${n} ${n === 1 ? one : many}`
const STATE = { works: ["green", "Works"], stopped: ["grey", "Stopped"] }
const pill = (kind, words) => `<span class="pill ${kind}">${esc(words)}</span>`
const DID = { started: ["grey", "Started"], variation: ["green", "Variation"], grew: ["green", "Grew"], stopped: ["amber", "Stopped"], surprise: ["amber", "Surprise"] }
const worth = (a) => { const l = a.talks.filter((t) => t.customer && t.marks); return `${l.filter(valued).length} of ${count(l.length, "customer", "customers")} did something with it` }
/** Who showed the most value first, and each variation right under the one it comes from. */
const families = (l) => { const by = [...l].sort((x, y) => y.earned - x.earned), of = (a) => [a, ...by.filter((b) => b.parent?.id === a.id).flatMap(of)]; return by.filter((a) => !l.some((b) => b.id === a.parent?.id)).flatMap(of) }
const family = (a) => (a.parent ? `<p class="small"><span class="muted">A variation of </span><a href="/ati/genesis/${esc(a.parent.id)}">${esc(a.parent.name)}</a><span class="muted">. Changed: </span>${esc(a.parent.changed)}</p>` : "")
const MADE_UP = "Found in what made-up customers said and did. It does not show that real customers have this job."

const CSS = `
.item{display:block}.item h3{margin-bottom:8px}.parts{margin:10px 0 12px;display:grid;grid-template-columns:minmax(7rem,11rem) 1fr;gap:6px 14px}.parts dt{color:#a3b0aa}.parts dd{margin:0;min-width:0;overflow-wrap:anywhere}.parts ul{margin:0}@media(max-width:640px){.parts{grid-template-columns:1fr}}
.sides{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,21rem),1fr));gap:18px;margin:14px 0}.box{border:1px solid #26302c;border-radius:10px;padding:12px 14px;background:#171c1a;margin:0 0 10px}.box p{margin:6px 0}.sides h4,.box h4{margin:0 0 8px}.item details{margin:10px 0}.item summary{min-height:32px;cursor:pointer}select{display:block;width:100%;min-height:44px;padding:8px 12px;border-radius:8px;border:1px solid #3b4a44;background:#0f1211;color:#e9eeeb}
#live{margin-bottom:14px}input[type=text]{display:block;width:100%;min-height:44px;padding:8px 12px;border-radius:8px;border:1px solid #3b4a44;background:#0f1211;color:#e9eeeb}.field{display:block;margin:12px 0 4px}.card+.card{margin-top:14px}
.say{margin:0 0 8px;padding:8px 12px;border-radius:10px;max-width:46rem;border:1px solid #26302c;white-space:pre-wrap;overflow-wrap:anywhere}.say.it{background:#18241f;border-color:#2f5e49}.steps{list-style:none;margin:8px 0;padding:0}.step{margin:0 0 6px 12px;padding:2px 0 2px 12px;border-left:2px solid #2f5e49;font-size:14px;color:#a3b0aa;overflow-wrap:anywhere}.step.bad{border-color:#c98a2b}.k{color:#a3b0aa;font-size:13px}.talk{border-top:1px solid #26302c;padding:14px 0}.talk:first-child{border:0;padding-top:0}.marks{display:flex;flex-wrap:wrap;gap:6px;margin:6px 0}.bar{height:8px;border-radius:4px;background:#222a27;overflow:hidden;margin:4px 0 8px}.bar i{display:block;height:100%;background:#4fd1a1}.needs{border-color:#8a6d2b}`

export const head = (title, sub, links) => `<header class="top"><div><span class="brand">${esc(title)}</span><span class="muted">${esc(sub)}</span></div>
<div class="me"><span id="who" class="small soft">Not signed in.</span> ${links.map(([to, w]) => `<a class="small" href="${to}">${w}</a>`).join(" ")}</div></header>`
/** `guest`: a page for somebody without a sign-in, so nobody is asked who they are. */
export const page = (title, style, body, nonce, script, { guest = false } = {}) => `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex">
<title>${esc(title)} · Harbour</title><style>${style}${CSS}</style></head>
<body><div class="page">${body}</div>
<script nonce="${esc(nonce)}">
(() => {
  const $ = (id) => document.getElementById(id);
  const post = async (path, body) => { const r = await fetch("${guest ? "/ati/" : "/ati/genesis/"}" + path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }).catch(() => null); return { ok: !!r && r.ok, j: r ? await r.json().catch(() => ({})) : { error: "The server did not answer. Look at the page again to see whether it was recorded." } }; };
  const tell = (said, kind, text) => { said.hidden = false; said.className = "said " + kind; said.textContent = text; };
${guest ? "" : `  // Who is here comes from the sign-in cookie, which only the server reads.
  fetch("/ati/desk/me", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" }).then((r) => r.ok ? r.json() : null).then((j) => { $("who").textContent = j && j.person ? "You are here as " + j.person.name + "." : "Not signed in."; }).catch(() => {});
`}  // A button that changes something: it says what happens, and then what came of it.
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

const held = (p) => (p >= YES ? ["green", "yes"] : p <= NO ? ["amber", "no"] : ["grey", "not clear"])
const field = (id, label, value = "", most = 300) => `<label class="field small" for="${id}">${label}</label><input type="text" id="${id}" maxlength="${most}" value="${esc(value)}">`
const button = (what, id, words, plain = true) => `<button class="btn${plain ? " plain" : ""}" type="button" data-do="${what}" data-id="${id}">${words}</button>`

function readingHtml(j, r, n) {
  const mine = (s) => j.evidence.filter((e) => e.readings?.[r.id] === s), item = (e) => `<li>${e.kind === "web" ? `${esc(e.says)} <a href="${esc(e.url)}" rel="noopener noreferrer">${esc(e.site)}</a>` : `“${esc(e.says)}” <span class="muted">A real person, told by ${esc(e.by)}</span>`}</li>`
  const t = r.trials, list = (title, l) => (l.length ? `<p class="small"><strong>${title}</strong></p><ul class="notes small">${l.map(item).join("")}</ul>` : "")
  return `<div class="box"><p><span class="muted small">Reading ${n}</span> ${pill(r.known > 1 ? "green" : "grey", KNOWN[r.known])}${j.turn.includes(r.id) ? ` ${pill("green", "Being tried")}` : ""}</p>
<p><strong>${esc(r.says)}</strong></p>${r.by || r.why ? `<p class="small muted">${r.by ? `Added by ${esc(r.by)}.` : esc(r.why)}</p>` : ""}
${r.value ? `<p class="marks">${Object.entries(VALUE).map(([k, w]) => pill(held(r.value.marks[k])[0], `${w}: ${held(r.value.marks[k])[1]}`)).join(" ")}</p>` : ""}
${list("For", mine(1))}${list("Against", mine(-1))}
<p class="small muted">${t.agents ? `${count(t.agents, "agent", "agents")} tried it: ${t.helped} of ${t.talks} ${t.talks === 1 ? "conversation" : "conversations"} helped. These are mostly made-up customers, so they prove nothing about the job.` : "No agent tried it yet."}</p></div>`
}
function planHtml(k, p) {
  if (!p) return "<p class=\"small muted\">The interview plan is being drafted.</p>"
  return `<details><summary><strong>Interview plan</strong> <span class="muted small">${p.by ? `as ${esc(p.by)} set it` : "drafted by AI, yours to change"}</span></summary>
<p class="small">“${esc(p.opening)}”</p><p class="small muted">Begin with ${count(p.number, "interview", "interviews")}. Ask about one time that really happened, step by step back to the first thought. Do not show a solution.</p>
${field(`p-topic-${k}`, "Topic", p.topic)}${field(`p-opening-${k}`, "Opening question", p.opening)}${field(`p-people-${k}`, "Who to talk to", p.people)}${field(`p-others-${k}`, "And who may show that it is no job", p.others)}${field(`p-number-${k}`, "How many interviews to begin with", p.number, 2)}
<label class="field small" for="p-listen-${k}">What to listen for: what pushed them, what attracted them, what worried them, which habit held them back</label><textarea id="p-listen-${k}" rows="4" maxlength="900">${esc(p.listen_for.join("\n"))}</textarea>
${field(`p-wrong-${k}`, "What would prove us wrong", p.wrong_if)}<div class="acts">${button("plan", k, "Keep my changes")}</div></details>`
}
function jobHtml(j, exists, g) {
  const k = esc(j.id), open = j.readings.filter((r) => r.open), gone = j.readings.filter((r) => !r.open), works = families(j.agents.filter((a) => a.state === "works")), stopped = j.agents.filter((a) => a.state !== "works").reverse()
  const one = (a) => agentHtml(a, g, open.findIndex((r) => r.id === a.reading) + 1)
  const fits_none = (e) => e.readings && !Object.keys(e.readings).length, loose = j.evidence.filter((e) => e.kind === "web" && fits_none(e)), other = j.evidence.filter((e) => e.kind !== "web" && (!e.readings || fits_none(e)))
  return `<article class="item" id="j-${k}"><div class="meta">${pill(j.known > 1 ? "green" : "amber", KNOWN[j.known])}<span class="muted">Today: ${j.used} calls, its share is ${j.share}</span></div>
<h3>${esc(j.readings[0].says)}</h3>
<dl class="parts"><dt>In the way</dt><dd>${esc(j.job.in_the_way)}</dd><dt>The customer's words</dt><dd>${j.job.words.length ? j.job.words.map((w) => `“${esc(w)}”`).join("<br>") : "None: it rests on what the customer did."}${j.job.made_up ? `<br><span class="muted">${MADE_UP}</span>` : ""}</dd>
<dt>What exists already</dt><dd>${exists.length ? `<ul class="notes">${exists.map((x) => `<li>${esc(x.how)} <a href="${esc(x.url)}" rel="noopener noreferrer">${esc(x.label)}</a></li>`).join("")}</ul>` : "The opportunity agent found nothing that does this."}</dd></dl>
<div class="sides"><section><h4>The problem: what are customers really after?</h4>
${open.map((r, i) => readingHtml(j, r, i + 1)).join("\n")}
<div class="box"><p><strong>There is no job here.</strong></p><p class="small muted">This one always stays on the list. ${j.known > 1 ? "Real people told about the problem, which speaks against it." : "No real person has told about the problem yet, so it may still be true."}</p></div>
${loose.length ? `<details><summary class="small">Found on the web, fits none of these: ${loose.length}</summary><p class="small muted">It may point to another job.</p><ul class="notes small">${loose.map((e) => `<li>${esc(e.says)} <a href="${esc(e.url)}" rel="noopener noreferrer">${esc(e.site)}</a></li>`).join("")}</ul></details>` : ""}
${gone.length ? `<details><summary class="small">Dropped readings: ${gone.length}</summary><ul class="notes small">${gone.map((r) => `<li>${esc(r.says)} <span class="muted">${esc(r.closed)}</span></li>`).join("")}</ul></details>` : ""}
${other.length ? `<p class="small"><strong>Told by real people, and not placed with a reading</strong></p><ul class="notes small">${other.map((e) => `<li>“${esc(e.says)}” <span class="muted">${e.readings ? "It fits none of these, so it may point to another one." : "TypeSafe places it within minutes."}</span></li>`).join("")}</ul>` : ""}
${planHtml(k, j.plan)}${j.plan ? `<p><a class="btn plain" href="/ati/genesis/talk/${k}">Talk with a real person about it</a></p>` : ""}</section>
<section><h4>The solutions: what is being tried now?</h4>
${works.length ? works.slice(0, 4).map(one).join("\n") + (works.length > 4 ? `<details><summary class="small">And ${count(works.length - 4, "more agent", "more agents")} at work</summary>${works.slice(4).map(one).join("\n")}</details>` : "") : '<p class="small muted">None yet. Ideas start by themselves, within minutes after there is a second reading.</p>'}
${stopped.length ? `<details><summary class="small">Tried and stopped: ${stopped.length}</summary>${stopped.slice(0, 12).map((a) => agentHtml(a, g)).join("\n")}</details>` : ""}
<p class="small muted">Before an idea may meet real customers, real people have to tell about the problem, and you have to say yes.</p></section></div>
<details><summary><strong>Tell what a real person said</strong></summary>
<label class="field small" for="e-of-${k}">About which reading</label><select id="e-of-${k}">${open.map((r) => `<option value="${esc(r.id)}">${esc(r.says)}</option>`).join("")}</select>
<label class="field small" for="e-side-${k}">It speaks</label><select id="e-side-${k}"><option value="for">for this reading</option><option value="against">against this reading</option></select>
<label class="field small" for="e-says-${k}">What did they do or say, the last time it happened? Your own experience counts too. Leave out names.</label><textarea id="e-says-${k}" rows="3" maxlength="500"></textarea>
<div class="acts">${button("tell", k, "Tell it", false)}</div></details>
<details><summary><strong>Add or drop a reading</strong></summary>${field(`n-when-${k}`, "When …", "", 200)}${field(`n-want-${k}`, "I want to …", "", 200)}${field(`n-so-${k}`, "So I can …", "", 200)}<div class="acts">${button("reading", k, "Add this reading")}</div>
${open.length > READ.least ? `<label class="field small" for="d-of-${k}">Drop</label><select id="d-of-${k}">${open.map((r) => `<option value="${esc(r.id)}">${esc(r.says)}</option>`).join("")}</select>${field(`d-why-${k}`, "Why", "", 300)}<div class="acts">${button("drop", k, "Drop this reading")}</div>` : `<p class="small muted">At least ${READ.least} readings stay open, so none can be dropped now.</p>`}</details>
<details><summary><strong>Close this job</strong></summary>${field(`c-why-${k}`, "Why", "", 300)}<div class="acts">${button("close", k, "Close this job")}</div></details>
<p id="said-${k}" class="said" role="status" hidden></p></article>`
}
function agentHtml(a, g, bets = 0) {
  const v = g.version(a), talked = a.talks.filter((t) => t.lines.length)
  return `<div class="box" id="a-${esc(a.id)}"><p>${pill(...STATE[a.state])} ${pill(sizeOf(a) ? "green" : "grey", SIZES[sizeOf(a)][0])} <span class="muted small">Version ${v.n}</span></p>
<p><strong><a href="/ati/genesis/${esc(a.id)}">${esc(a.name)}</a></strong></p><p>${esc(a.idea)}</p>${family(a)}${a.against ? `<p class="small"><span class="muted">Against the others: </span>${esc(a.against)}</p>` : ""}<p class="small"><span class="muted">It bets on${bets ? ` reading ${bets}` : ""}: </span>${esc(a.job_says)}</p>
<p class="small muted">${count(talked.length, "conversation", "conversations")} · ${worth(a)} · version ${v.n}: ${esc(g.went(a, v.n))} · ${a.spent.all} of ${a.most} calls used</p>${a.needs ? `<p>${pill("amber", "Needs you")} ${esc(a.needs.says)}</p>` : ""}${a.stopped ? `<p class="small">${a.stopped.by ? `Stopped by ${esc(a.stopped.by)}.` : "It stopped by itself."} ${esc(a.stopped.why)}</p>` : ""}</div>`
}

export function genesisPage(g, { style = "", nonce = "", works = true, on = true, exists = () => [] } = {}) {
  const jobs = Object.keys(g.jobs()).map(g.view), open = jobs.filter((j) => j.state === "open"), closed = jobs.filter((j) => j.state === "closed"), day = g.day(), working = g.needs().works
  const title = open.length ? `${count(open.length, "job is", "jobs are")} open, ${count(working, "agent works", "agents work")}` : "No job is open"
  return page("Genesis agents", style, `${head("Genesis agents", "Harbour · small helpers for one job of customers", [["/ati/control", "Control room"], ["/ati/customers", "Made-up customers"], ["/ati/cockpit", "The map"], ["/ati/signin?to=/ati/genesis", "Sign in or out"]])}
<section class="card agent"><p class="label">Problem and solution, side by side</p><h1>${title}</h1>
<p class="soft">Agents work on both sides of a job at the same time. On one side they keep asking what customers are really after. On the other, small agents try something and learn from every conversation. Each side changes the other, and you steer at any moment.</p>
${works ? on ? "" : "<p><strong>They do not work at the moment:</strong> the card “What we watch” does not count the made-up customers.</p>" : "<p>On this copy the Genesis agents do not work.</p>"}${g.broken() ? "<p><strong>The file with the Genesis agents cannot be read, so none of them works.</strong></p>" : ""}
<p class="small muted">Today: ${day.calls} of at most ${day.most} calls to the model for all of them together. Every open job gets the same share. TypeSafe answers four questions on what a job is worth to people; the answers are there to read, and steer nothing.</p></section>
<section class="card"><h2>What happened last</h2><p class="sub">An agent starts with ${LIMITS.start} calls to the model. Each conversation in which TypeSafe sees value, over all its steps, earns it ${LIMITS.earn} more. One that earns nothing stops. One that grew may make a variation of itself, with one thing changed.</p>${g.events().length ? `<ul class="notes">${g.events().map((e) => `<li>${pill(...DID[e.kind])} <span class="muted small">${when(e.at)}</span> <a href="/ati/genesis/${esc(e.id)}">${esc(e.name)}</a>: ${esc(e.says)}</li>`).join("")}</ul>` : '<p class="muted">Nothing yet.</p>'}</section>
${open.length ? open.map((j) => `<section class="card">${jobHtml(j, exists(j.id), g)}</section>`).join("\n") : '<section class="card"><p class="muted">The opportunity agent opens a job when it is sure enough that customers try to get it done.</p></section>'}
${closed.length ? `<section class="card"><h2>Closed jobs</h2>${closed.map((j) => { const k = esc(j.id); return `<div class="box"><p>${esc(j.readings[0].says)} <span class="muted">${esc(j.closed.by)}${j.closed.why ? `: ${esc(j.closed.why)}` : ""}</span></p>${j.agents.length ? `<p class="small muted">${count(j.agents.length, "agent was", "agents were")} tried: ${j.agents.map((a) => `<a href="/ati/genesis/${esc(a.id)}">${esc(a.name)}</a>`).join(", ")}</p>` : ""}<div class="acts">${button("open", k, "Open it again")}</div><p id="said-${k}" class="said" role="status" hidden></p></div>` }).join("\n")}</section>` : ""}`, nonce, `
  const DOING = { tell: "Telling…", reading: "Adding…", drop: "Dropping…", plan: "Keeping…", close: "Closing…", open: "Opening…" };
  const FIELDS = { tell: { reading: "e-of-", side: "e-side-", story: "e-says-" }, reading: { when: "n-when-", want: "n-want-", so: "n-so-" }, drop: { reading: "d-of-", reason: "d-why-" }, plan: { topic: "p-topic-", opening: "p-opening-", people: "p-people-", others: "p-others-", number: "p-number-", listen_for: "p-listen-", wrong_if: "p-wrong-" }, close: { reason: "c-why-" }, open: {} };
  document.addEventListener("click", async (e) => {
    const b = e.target.closest("button[data-do]"); if (!b) return;
    const id = b.dataset.id, what = b.dataset.do, body = { id };
    for (const [k, at] of Object.entries(FIELDS[what])) body[k] = $(at + id).value;
    if (await press(b, $("said-" + id), DOING[what], what, body)) setTimeout(() => location.reload(), 2500);
  });`)
}

// ---- The monitor -----------------------------------------------------------------------------------

const SAID = ["shown", "message", "answer", "recovery", "fallback"]
function talkHtml(t, a) {
  const rule = (k) => a.versions.flatMap((v) => v.thumbs).findLast((x) => x.id === k)?.rule ?? k
  return `<div class="talk"><p class="small muted">${when(t.at)} · ${t.customer ? `a made-up customer${aboutJob(a, t) ? "" : " who does not have this job"}` : esc(t.person)} · version ${t.version}${t.earned ? ` · earned ${LIMITS.earn} calls` : ""}</p>
<ol class="steps">${steps(t, a.versions.find((v) => v.n === t.version)?.hello).map((x) => `<li class="${SAID.includes(x.kind) ? `say${x.kind === "message" ? "" : " it"}` : x.kind === "failure" ? "step bad" : "step"}"><span class="k">${x.n}. ${esc(KINDS[x.kind])}</span> ${esc(x.text)}${x.kind === "fallback" ? `\n<span class="small muted">Its own answer was held: ${esc(t.lines.find((l) => l.held && l.text === x.text)?.held)}.</span>` : ""}</li>`).join("\n")}</ol>
<p class="small"><strong>How it ended:</strong> ${esc(outcome(t))}.</p>
${t.marks && t.lines.length ? `<p class="marks">${Object.entries(t.marks).map(([k, p]) => pill(held(p)[0], `${k === "helped" ? "Closer to the job" : k === "used" ? "The customer did something with it" : k === "path" ? "Each step followed" : rule(k)}: ${held(p)[1]}`)).join(" ")}</p>` : t.lines.length ? '<p class="small muted">Not looked at yet.</p>' : ""}</div>`
}
function changeHtml(a, v, i, g) {
  const was = a.versions[i - 1]
  const before = !was ? "" : was.hello !== v.hello ? was.hello : was.way !== v.way ? was.way : was.thumbs.filter((t) => !v.thumbs.some((x) => x.id === t.id)).map((t) => t.rule).join(" ")
  const after = !was ? "" : was.hello !== v.hello ? v.hello : was.way !== v.way ? v.way : v.thumbs.filter((t) => !was.thumbs.some((x) => x.id === t.id)).map((t) => t.rule).join(" ")
  return `<li><strong>Version ${v.n}</strong> <span class="muted">${when(v.at)} · ${v.by ? esc(v.by) : i ? "by itself, after its tests passed" : "drafted by AI"} · ${esc(g.went(a, v.n))}</span><br>${v.what ? `Changed ${esc(v.what)}. ${esc(v.why)}${v.from ? ` <span class="muted">It comes from ${v.from.step ? `step ${v.from.step} of a conversation: “${esc(v.from.text)}”` : "what people told it."}</span>` : ""}` : "As it was made."}${before || after ? `<br><span class="muted">Before: </span>${esc(before || "nothing")}<br><span class="muted">After: </span>${esc(after || "nothing")}` : ""}</li>`
}

/** What changes while you look: the page asks for it again and puts it in place. */
function liveHtml(a, g) {
  const v = g.version(a), looked = a.talks.filter((t) => t.marks && t.lines.length)
  const kept = (id) => { const l = looked.filter((t) => typeof t.marks[id] === "number"); return l.length ? `kept in ${l.filter((t) => t.marks[id] >= YES).length} of ${l.length}` : "no conversation yet" }
  const today = a.spent.on === new Date().toISOString().slice(0, 10) ? a.spent.today : 0
  return `<section class="card agent${a.needs ? " needs" : ""}"><p class="label">${esc(STATE[a.state][1])} · version ${v.n}</p><h1>${esc(a.name)}</h1><p class="soft">${esc(a.idea)}</p>
${a.needs ? `<p>${pill("amber", "Needs you")} ${esc(a.needs.says)}</p>` : ""}${a.stopped ? `<p><strong>${a.stopped.by ? `Stopped by ${esc(a.stopped.by)}` : "It stopped by itself"}</strong>, ${when(a.stopped.at)}. ${esc(a.stopped.why)}</p>` : ""}</section>
<section class="card"><h2>The reading it bets on</h2><p class="rule">${esc(a.job_says)}</p>
<dl class="parts"><dt>It rests on</dt><dd>${a.words.length ? a.words.map((w) => `“${esc(w)}”`).join("<br>") : "What a customer did."}${a.made_up ? `<br><span class="muted">${MADE_UP}</span>` : ""}</dd>${a.against ? `<dt>Against the others</dt><dd>${esc(a.against)}</dd>` : ""}<dt>More visits like</dt><dd>${esc(a.more_like)}</dd><dt>Fewer visits like</dt><dd>${esc(a.fewer_like)}</dd><dt>Started</dt><dd>By itself, ${when(a.made.at)}</dd>${a.told.length ? `<dt>What people told it</dt><dd>${a.told.map((t) => `“${esc(t.text)}” <span class="muted">${esc(t.by)}</span>`).join("<br>")}</dd>` : ""}</dl></section>
<section class="card"><h2>How it grows</h2><p>${pill(sizeOf(a) ? "green" : "grey", SIZES[sizeOf(a)][0])} ${worth(a)}.</p>
<p class="small muted">It started with ${LIMITS.start} calls. Each conversation with value earns it ${LIMITS.earn} more, up to ${LIMITS.all}: the customer came closer to the job, did something with what it gave, and its steps did not go astray. TypeSafe answers that. With ${SIZES[1][1]} such conversations it may make a variation of itself, with ${SIZES[2][1]} a second one.</p>
${a.parent ? `<dl class="parts"><dt>A variation of</dt><dd><a href="/ati/genesis/${esc(a.parent.id)}">${esc(a.parent.name)}</a>${g.find(a.parent.id) ? ` <span class="muted">· ${worth(g.find(a.parent.id))}</span>` : ""}</dd><dt>What changed</dt><dd>${esc(a.parent.changed)}</dd><dt>Why</dt><dd>${esc(a.parent.why)} <span class="muted">It comes from step ${a.parent.from.step} of a conversation: “${esc(a.parent.from.text)}”</span></dd><dt>It was wrong if</dt><dd>${esc(a.parent.wrong_if)}</dd></dl>` : ""}
${g.variations(a.id).length ? `<p><strong>Its variations</strong></p><ul class="notes">${g.variations(a.id).map((b) => `<li>${pill(...STATE[b.state])} <a href="/ati/genesis/${esc(b.id)}">${esc(b.name)}</a>: ${esc(b.parent.changed)} <span class="muted">· ${worth(b)}</span></li>`).join("")}</ul>` : ""}</section>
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
