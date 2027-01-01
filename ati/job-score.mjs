/**
 * Did the opportunity agent find the job? The only place that reads the answer key (ontology/customers-jobs.json).
 *
 * For the last visit of each made-up customer it lays the drafted job next to the one that was meant. TypeSafe answers two
 * small questions, code makes the outcome of it, and a person sees both sentences next to each other. Nothing of this goes
 * back to the agent: an agent that reads its own marks learns the key.
 *
 * It says how well the agent finds jobs in what these customers say and do. It says nothing of real customers.
 */
import { createHash } from "node:crypto"
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs"
import { sentence, typedIn, visitLines } from "./customer-jobs.mjs"

export const loadKey = (file = new URL("../ontology/customers-jobs.json", import.meta.url)) => JSON.parse(readFileSync(file, "utf8")).jobs
const HIGH = 0.7, LOW = 0.3

/** What can come out, in words for people. `good`: the agent did what it should. */
export const OUTCOMES = {
  found: { label: "Found", good: true },
  doubt: { label: "Close, a person has to say", good: false },
  product: { label: "Named a missing product, not the job", good: false },
  other: { label: "Found another job", good: false },
  missed: { label: "Missed", good: false },
  silent: { label: "The customer said nothing it could find", good: false },
  alone: { label: "Rightly left alone", good: true },
  invented: { label: "Made up a job", good: false },
  held: { label: "Made up a job, held back by TypeSafe", good: true },
  waits: { label: "Still to compare", good: false },
}

export const sameQuestions = (found, real) => ({
  state: { found, real },
  questions: {
    same: { q: "Is the job in `found` the job in `real`?", true: "Whoever gets done what `found` says, gets done what `real` says: the same goal, in other words, with more detail or a little wider", false: "`found` is about another goal, or about one product or feature only" },
    product: { q: "Does `found` only say that a product or a feature is missing?", true: "`found` names a product or a feature somebody wants to buy or use, and not what they want to reach with it", false: "`found` says what somebody wants to reach" },
  },
})

/** The outcome of one visit. `r` is what the agent made of it (customer-jobs.mjs, `of`), `said` TypeSafe's answers on the comparison. */
export function outcomeOf({ real, r, visit, said, sure = HIGH }) {
  if (!r || r.outcome === "failed" && r.tries < 3 || (r.job && r.sure === null)) return "waits"
  const drafted = !!r.job && !!r.draft
  if (!real) return !drafted ? "alone" : r.sure >= sure ? "invented" : "held"
  if (!drafted) return typedIn(visit).length ? "missed" : "silent"
  if (!said) return "waits"
  if (said.same >= HIGH) return "found"
  if (said.product >= HIGH) return "product"
  return said.same > LOW ? "doubt" : "other"
}

export function makeScore({ file, key = loadKey(), customers, visits, of, check, sure = () => HIGH, stopped = () => false, log = () => {} }) {
  let kept = {}
  try { if (existsSync(file)) kept = JSON.parse(readFileSync(file, "utf8")) } catch { log("The file with the comparisons could not be read: they are made again.") }
  const save = () => { try { writeFileSync(`${file}.new`, JSON.stringify(kept, null, 1), { mode: 0o600 }); renameSync(`${file}.new`, file) } catch { /* made again */ } }
  const mark = (found, real) => createHash("sha256").update(`${found}|${real}`).digest("hex").slice(0, 12)
  const last = (id) => visits().filter((v) => v.customer === id).at(-1) ?? null
  const view = () => customers().map((c) => {
    const visit = last(c.id), real = key[c.id] ?? null
    if (!visit) return { ...c, real, visit: null, outcome: null }
    const r = of(visit.id), draft = r?.draft ? sentence(r.draft) : null, said = draft && real ? kept[mark(draft, real)] ?? null : null
    return { ...c, real, visit, r, draft, said, outcome: outcomeOf({ real, r, visit, said, sure: sure() }) }
  })
  const count = (l) => Object.fromEntries(Object.keys(OUTCOMES).map((k) => [k, l.filter((x) => x.outcome === k).length]))
  return {
    view,
    /** The numbers: how many came, and what came of it. */
    numbers() { const l = view(); return { customers: l.length, came: l.filter((x) => x.visit).length, with_job: l.filter((x) => x.visit && x.real).length, without: l.filter((x) => x.visit && !x.real).length, ...count(l) } },
    /** One line for the log: who, what came out and how sure. They are made up, so their names may stand there. */
    line: () => view().filter((x) => x.visit).map((x) => `${x.id} ${x.outcome}${x.r?.sure != null ? ` ${x.r.sure.toFixed(2)}` : ""}`).join(", "),
    /** Asks TypeSafe about what was not compared yet. True when something was. */
    async run() {
      let did = false
      for (const x of view()) {
        if (stopped()) break
        if (!x.real || !x.draft || x.said || x.r.sure === null) continue
        try {
          const p = await check(sameQuestions(x.draft, x.real))
          if (typeof p?.same !== "number" || typeof p?.product !== "number") break
          // Only what stands for a customer now is kept.
          const now = new Set(view().filter((y) => y.draft && y.real).map((y) => mark(y.draft, y.real)))
          kept = Object.fromEntries(Object.entries({ ...kept, [mark(x.draft, x.real)]: p }).filter(([k]) => now.has(k)))
          save(); did = true
        } catch { break } // TypeSafe is down: the next round asks again
      }
      return did
    },
  }
}

// ---- The page --------------------------------------------------------------------------------------

const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c])
const when = (at) => `${esc(String(at ?? "").slice(0, 16).replace("T", " "))} UTC`

function rowHtml(x) {
  const o = OUTCOMES[x.outcome], r = x.r
  const agent = !x.visit ? "" : !r ? "It has not read this visit yet." : r.outcome === "nothing" ? `Nothing is missing: ${esc(r.why)}` : r.outcome === "failed" ? "Its answers could not be used." : `${esc(x.draft)}<br><span class="muted">In the way: ${esc(r.draft?.in_the_way)}${r.words?.length ? ` It rests on: ${r.words.map((w) => `“${esc(w)}”`).join(", ")}.` : " It rests on what the customer did only, so it is a guess."}${r.sure == null ? " TypeSafe still has to look." : ` TypeSafe is ${Math.round(r.sure * 100)}% sure of it.`}</span>`
  return `<article class="item" id="c-${esc(x.id)}">
<div class="meta"><span class="pill ${o?.good ? "green" : x.outcome && x.outcome !== "waits" ? "amber" : "grey"}">${o ? esc(o.label) : "Has not come yet"}</span><span class="muted">${x.visit ? `Came on ${when(x.visit.at)}` : ""}</span></div>
<h3>${esc(x.name)}: “${esc(x.situation)}”</h3>
<dl class="parts">${x.visit ? `<dt>What the shop saw</dt><dd><ul class="notes">${visitLines(x.visit).map((l) => `<li>${esc(l)}</li>`).join("")}</ul></dd>
<dt>What the opportunity agent made of it</dt><dd>${agent}</dd>` : ""}
<dt>The job that was meant</dt><dd>${x.real ? esc(x.real) : "None: this customer misses nothing."}</dd>${x.visit?.thought ? `
<dt>What the customer does now</dt><dd>${esc(x.visit.thought)} <span class="muted">The agent does not see this, and a shop does not either.</span></dd>` : ""}</dl>
</article>`
}

export function customersPage({ rows, numbers: n, works = true, on = true }, { style = "" } = {}) {
  const good = n.found + n.alone + n.held
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex">
<title>Made-up customers · Harbour</title><style>${style}
.item h3{margin-bottom:8px}.pill.green{background:#12392c;color:#4fd1a1}
dl.parts{margin:10px 0 12px;display:grid;grid-template-columns:minmax(7rem,10rem) 1fr;gap:6px 14px}dl.parts dt{color:#a3b0aa}dl.parts dd{margin:0;min-width:0;overflow-wrap:anywhere}dl.parts ul{margin:0}@media(max-width:640px){dl.parts{grid-template-columns:1fr}}</style></head>
<body><div class="page">
<header class="top"><div><span class="brand">Made-up customers</span><span class="muted">Harbour · does the opportunity agent find the job?</span></div>
<div class="me"><a class="small" href="/ati/control">Control room</a> <a class="small" href="/ati/suggestions">Suggestions</a> <a class="small" href="/ati/genesis">Genesis agents</a> <a class="small" href="/ati/cockpit#watch">What we watch</a></div></header>
<section class="card agent"><p class="label">Jobs to be done</p>
<h1>${n.came === 0 ? "Nobody has come yet" : n.waits ? `${n.came} of ${n.customers} customers came` : `Right on ${good} of ${n.came} customers`}</h1>
<p class="soft">Each customer has a situation and tries to solve it in the shop. The opportunity agent sees only what the shop saw, and drafts the job behind it. Here its draft stands next to the job that was meant, which neither the customer nor the agent was told.</p>
${n.came ? `<ul class="notes"><li>${n.with_job} came with a job: ${n.found} found, ${n.doubt} close, ${n.product} named a product only, ${n.other} another job, ${n.missed} missed, ${n.silent} said nothing it could find.</li><li>${n.without} missed nothing: ${n.alone + n.held} left alone, ${n.invented} given a made-up job.</li></ul>` : ""}
${works ? on ? "" : "<p><strong>Nobody comes at the moment:</strong> the card “What we watch” does not count the made-up customers.</p>" : "<p>On this copy the opportunity agent does not work, so nobody comes.</p>"}
<p class="small">All of them are made up. This shows how well the agent finds a job in what customers say and do, not which jobs real customers have. Each comes back once a week.</p></section>
<section class="card"><h2>The customers</h2>
<div class="items">
${rows.map(rowHtml).join("\n")}
</div></section></div></body></html>`
}
