/**
 * The control room: the front page of the side of Harbour where the system is run, apart from the site that
 * sells it. One page that says where things stand and leads on: the rules desk, the cockpit, what the QA agent
 * found, and the latest requests with their trails. Looking takes a sign-in with a role; changing takes the role for it.
 */
import { stopHtml, STOP_SCRIPT } from "./stop.mjs"

const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c])
const WORDS = { accept: "went ahead", people: "to a person", refused: "refused", questions: "a question back", escalate: "to the backlog" }

/** What the front page shows, from what the server already keeps. */
export function controlView({ services, rules = [], settings, does = [], health = null, tests = null, requests = [], visitors = null, stop = { stopped: false, history: [] }, acts = [], copied = false, explorer = null, suggestions = null, genesis = null }) {
  return {
    desks: Object.entries(services).map(([id, label]) => ({ id, label, waiting: rules.filter((r) => r.service === id && r.state === "proposed").length, in_force: rules.filter((r) => r.service === id && r.state === "in force").length })),
    cockpit: { says: does[settings.does] ?? "", sure: settings.sure, doubt: settings.doubt },
    qa: health?.summary ? { passed: health.summary.passed, checks: health.summary.checks, run_at: health.run_at ?? null } : null,
    // Test first: how many failing checks wait for a person's answer, and where the others stand (test-answers.mjs).
    tests: tests && { waiting: tests.waiting ?? 0, oldest_days: tests.oldest_days ?? null, to_fix: tests.to_fix ?? 0, parked: tests.parked ?? 0, set_aside: tests.set_aside ?? 0, wavers: tests.wavers ?? 0, not_checked: tests.not_checked ?? 0 },
    requests: requests.filter((e) => e?.ref && e?.request?.text).slice(-8).reverse().map((e) => ({ ref: e.ref, at: e.at, by: e.requester?.label ?? "", text: String(e.request.text).replace(/\s+/g, " ").slice(0, 110), went: WORDS[e.verdict] ?? e.verdict })),
    visitors,
    explorer: explorer && { runs: explorer.length, findings: explorer.reduce((n, r) => n + r.findings, 0), working: explorer.some((r) => r.state === "running") },
    // What the opportunity agent asks (suggestions.mjs). Numbers only.
    suggestions,
    // The Genesis agents (genesis.mjs): how many jobs and agents wait for a person. Numbers only.
    genesis,
    stop,
    acts,
    copied,
  }
}

const when = (at) => esc(String(at ?? "").slice(0, 16).replace("T", " "))
const table = (rows) => (rows.length ? `<ul class="notes">${rows.map((r) => `<li>${r}</li>`).join("")}</ul>` : '<p class="muted">None yet.</p>')
const actHtml = (a) => `<li>${when(a.at)} · <b>${esc(a.agent)}</b> ${esc(a.did)}${a.ok ? "" : " (failed)"}${a.for ? ` · for ${esc(a.for)}` : ""}${a.access ? ` · with the access of ${esc(a.access)}` : ""}${a.yes ? ` · yes from ${esc(a.yes)}` : ""}${a.ref ? ` · ${/^H-[0-9A-F]{6}$/.test(a.ref) ? `<a href="/ati/ref/${esc(a.ref)}">${esc(a.ref)}</a>` : esc(a.ref)}` : ""}</li>`
/** What visitors typed that fits no role or service, and the recommendations written about that until the opportunity agent came. */
const visitorsHtml = ({ total = 0, roles = [], unplaced, recommendations: advice = [] }) => `<section class="card" style="margin-top:14px"><h2>What visitors asked for</h2>
<details><summary>Roles visitors typed: ${esc(total)}</summary>${table(roles.map((x) => `${esc(x.role)} · ${esc(x.times)}× · ${esc(x.reading)} · ${when(x.last)}`))}</details>
<details><summary>Asked, but no service for it: ${esc(unplaced?.total ?? 0)}</summary>${table((unplaced?.recent ?? []).map((x) => `“${esc(x.request)}” · ${esc(x.as)} · ${when(x.at)}`))}</details>${advice.length ? `
<details><summary>Recommendations until 31 December 2026: ${esc(advice.length)}</summary>${table(advice.map((x) => `${esc(x.title)} · ${esc(x.ticket)} · ${when(x.at)}`))}</details>` : ""}
<p class="small">What comes of it now is under <a href="/ati/suggestions">Suggestions</a>.</p></section>`

export function controlPage(view, { style = "", nonce = "", home = "promotions-pricing" } = {}) {
  const waiting = view.desks.reduce((n, d) => n + d.waiting, 0)
  const asked = view.tests?.waiting ?? 0
  const count = (n, one, many) => `${n} ${n === 1 ? one : many}`
  // A test that waits longer than a week is said on the first card: a question nobody answers is no test first.
  const testsNow = asked ? ` ${count(asked, "test waits", "tests wait")} for an answer${view.tests.oldest_days > 7 ? `, the oldest for ${view.tests.oldest_days} days` : ""}.` : ""
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex">
<title>Control room · Harbour</title><style>${style}
.tiles{display:grid;grid-template-columns:repeat(auto-fit,minmax(15rem,1fr));gap:14px}.tiles a.card{display:block;text-decoration:none;color:inherit}.tiles a.card:hover{border-color:#4fd1a1}</style></head>
<body><div class="page">
<header class="top"><div><span class="brand">Control room</span><span class="muted">Harbour · where the system is run</span></div>
<div class="me"><span id="who" class="small soft">You can look. Changing something takes a role for it.</span> <a id="people" class="small" href="/ati/people" hidden>People and roles</a> <a class="small" href="/ati/signin">Sign in or out</a></div></header>
${view.stop.stopped ? stopHtml(view.stop) : ""}<section class="card agent"><p class="label">Now</p>
<h1>${waiting === 0 ? "Nothing waits for a decision" : waiting === 1 ? "1 rule waits for a yes" : `${waiting} rules wait for a yes`}</h1>
<p class="soft">${esc(view.cockpit.says)}${view.qa ? ` The QA agent's last run: ${esc(view.qa.passed)} of ${esc(view.qa.checks)} checks hold.` : ""}${esc(testsNow)}</p></section>
${view.stop.stopped ? "" : stopHtml(view.stop)}<div class="tiles">
${view.desks.map((d) => `<a class="card" href="/ati/desk${d.id === home ? "" : `?service=${esc(d.id)}`}"><p class="label">Rules desk</p><h2>${esc(d.label)}</h2><p class="sub">${d.id === home ? "Decisions, rules and their examples." : `${d.waiting} waiting for a yes · ${d.in_force} in force`}</p></a>`).join("\n")}
<a class="card" href="/ati/cockpit"><p class="label">Cockpit</p><h2>How much the AI does by itself</h2><p class="sub">Goes ahead from ${view.cockpit.sure.toFixed(2)}, counts as no below ${view.cockpit.doubt.toFixed(2)}.</p></a>
<a class="card" href="/ati/tests"><p class="label">QA agent</p><h2>${view.qa ? (asked ? `${count(asked, "test waits", "tests wait")} for an answer` : "No test waits for an answer") : "Tests"}</h2><p class="sub">${view.qa ? `${esc(view.qa.passed)} of ${esc(view.qa.checks)} checks hold${view.qa.run_at ? `, last run ${esc(String(view.qa.run_at).slice(0, 16).replace("T", " "))} UTC` : ""}.${view.tests ? ` Of the others: ${esc(view.tests.to_fix)} to fix, ${esc(view.tests.parked)} parked, ${esc(view.tests.set_aside)} set aside${view.tests.wavers ? `, ${esc(view.tests.wavers)} wavering` : ""}${view.tests.not_checked ? `, ${esc(view.tests.not_checked)} not checked` : ""}.` : ""}` : "Not run yet on this server."}</p></a>
${view.suggestions ? `<a class="card" href="/ati/suggestions"><p class="label">Opportunity agent</p><h2>${view.suggestions.waiting ? `${count(view.suggestions.waiting, "question waits", "questions wait")} for an answer` : "No question waits for an answer"}</h2><p class="sub">What the system already has, before anyone builds.${view.suggestions.in_turn ? ` ${esc(view.suggestions.in_turn)} more ${view.suggestions.in_turn === 1 ? "waits its" : "wait their"} turn.` : ""}</p></a>
` : ""}${view.genesis ? `<a class="card" href="/ati/genesis"><p class="label">Genesis agents</p><h2>${view.genesis.make ? `${count(view.genesis.make, "job waits", "jobs wait")} for your yes` : view.genesis.look ? `${count(view.genesis.look, "agent needs", "agents need")} you` : view.genesis.works ? `${count(view.genesis.works, "agent works", "agents work")}` : "None works"}</h2><p class="sub">Small helpers for one job of customers, made by people and AI.${view.genesis.make && view.genesis.look ? ` ${count(view.genesis.look, "agent needs", "agents need")} you.` : ""}</p></a>
` : ""}${view.explorer ? `<a class="card" href="/ati/wholesaler"><p class="label">Another company</p><h2>Talk to Salesforce</h2><p class="sub">A salesperson of a made-up wholesaler tells an agent what happened. On a practice account, or in the real one for its owner.</p></a>` : ""}${view.explorer ? `<a class="card" href="/ati/explore"><p class="label">Explorer</p><h2>Two other systems</h2><p class="sub">${view.explorer.working ? "At work now." : view.explorer.runs ? `${view.explorer.findings} ${view.explorer.findings === 1 ? "finding" : "findings"} in ${view.explorer.runs} ${view.explorer.runs === 1 ? "run" : "runs"}.` : "A made-up lender and a made-up courier company. Not run yet."}</p></a>\n` : ""}</div>
<section class="card" style="margin-top:14px"><h2>Latest requests</h2><p class="sub">What was asked in plain words and where it went. Each has its own trail.</p>
${view.requests.length ? `<ul class="notes">${view.requests.map((r) => `<li><a href="/ati/ref/${esc(r.ref)}">${esc(r.ref)}</a> · ${esc(String(r.at).slice(0, 16).replace("T", " "))} · ${esc(r.by)}: “${esc(r.text)}” — ${esc(r.went)}</li>`).join("")}</ul>` : '<p class="muted">No requests yet.</p>'}
</section>
<section class="card" style="margin-top:14px"><h2>What was done</h2><p class="sub">Each act names who did it, for whom, with whose access, and who said yes. ${view.copied ? "A copy is kept on AWS, where this server cannot change it." : "These lines are kept on this server only: the log on AWS did not take them."}</p>
${view.acts.length ? `<ul class="notes">${view.acts.map(actHtml).join("")}</ul>` : '<p class="muted">Nothing yet.</p>'}
</section>
${view.visitors ? visitorsHtml(view.visitors) : ""}</div>
<script nonce="${esc(nonce)}">
(() => { ${STOP_SCRIPT}
  let key = null; try { key = localStorage.getItem("harbour-desk-key"); } catch {}
  if (key) fetch("/ati/desk/me", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ key }) }).then((r) => r.ok ? r.json() : null).then((j) => { if (j && j.person) { document.getElementById("who").textContent = "You are here as " + j.person.name + (j.person.expert ? ", expert." : "."); document.getElementById("people").hidden = !j.person.admin; stopButton(j.person); } }); })();
</script></body></html>`
}
