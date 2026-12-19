/**
 * The explorer's first deliverable: a light ontology of a team's product.
 *
 * Drafted from two sources only: the published contract and the observed
 * behaviour of the API. The explorer cannot know what the team meant, so
 * anything about intent is written as a question to the team.
 *
 * The draft is redone whenever the contract or the behaviour changes. It only
 * becomes the reference once the owning team has confirmed it (merged into
 * ontology/promotions-pricing.json in the repository).
 */
import { createHash } from "node:crypto"
import { readFileSync, writeFileSync, existsSync } from "node:fs"
import { confirmedRules } from "./rules-in-force.mjs"

const AGENT_URL = process.env.AGENT_URL
const KEY = process.env.JEV_KEY
const DRAFT = new URL("./ontology-draft.json", import.meta.url)
const CONFIRMED = new URL("../ontology/promotions-pricing.json", import.meta.url)
const ANSWERS = new URL("./ontology-answers.json", import.meta.url)
const STANDING = new URL("../ontology/promotions-pricing.questions.json", import.meta.url)
const VERSION = 3 // of the instructions below; a new version means a new draft
const THINGS = { AdminPromotion: "Promotion", AdminApplicationMethod: "Application method", AdminPromotionRule: "Promotion rule", AdminCampaign: "Campaign", AdminCustomerGroup: "Customer group", AdminPriceList: "Price list" }

const SYSTEM = `You are an explorer agent. Your first deliverable for a product team is a light ontology of their product: what its things are, how they relate, and which rules the API enforces.

You have up to three sources: "contract" (what the published API contract declares), "observed" (what the API did when it was probed, with the API's own words) and "code" (what a code explorer read in the code behind the API, with file and line). The three can disagree, and where they do, that is worth reporting. You do not know what the team intended. Where the behaviour suggests an intent, or where two behaviours seem at odds, do not decide: put it as a question to the team.

Write for the people on the team: plain language, short sentences, their own terms. No field paths, no jargon.

Reply with only strict JSON (double quotes, no comments, no markdown) in this shape:
{
 "summary": "two sentences on what this product is and does",
 "things": [{ "name": "", "is": "one sentence", "key_facts": ["at most 4 short facts"], "source": "contract" }],
 "relations": [{ "from": "", "to": "", "how": "one short phrase", "source": "contract or observed" }],
 "rules": [{ "statement": "what the API enforces, as one plain sentence", "source": "observed or code", "seen": "what was tried and what the API answered, or what the code states", "file": "for source code: the file, exactly as given", "line": 0 }],
 "tensions": [{ "statement": "something the API allows that sits oddly next to a rule above", "seen": "what was tried and what the API answered", "in_the_code": "when the code explains why: what it states, in plain words, else empty", "file": "", "line": 0 }],
 "questions": [{ "about": "", "question": "a question only the team can answer, phrased so that yes or no answers it whenever that is possible", "yes_no": true, "today": "yes, no or unknown: the answer the API's behaviour amounts to today", "if_yes": "the rule in one plain sentence if the team says yes", "if_no": "the rule in one plain sentence if the team says no", "why_it_matters": "one sentence" }]
}
For a question that cannot be put as yes or no, set "yes_no" to false and leave "if_yes" and "if_no" empty.
At most 7 things, 8 relations, 12 rules, 6 tensions, 8 questions.`

/** What the contract declares about the main things, read by code. */
function fromContract(spec) {
  const schemas = spec.components?.schemas ?? {}
  const name = (ref) => THINGS[ref?.split("/").pop()] ?? null
  return Object.entries(THINGS).filter(([id]) => schemas[id]).map(([id, label]) => ({
    thing: label,
    fields: Object.entries(schemas[id].properties ?? {})
      .filter(([field]) => !["id", "created_at", "updated_at", "deleted_at", "metadata"].includes(field))
      .slice(0, 16)
      .map(([field, s]) => {
        const item = s.items ?? s
        const points = name(item.$ref) ?? name(item.allOf?.[0]?.$ref) ?? name(item.oneOf?.[0]?.$ref)
        return { field, ...(points ? { is_a: points, many: !!s.items } : { type: s.type ?? "object" }), ...(s.enum ? { one_of: s.enum } : {}), ...((schemas[id].required ?? []).includes(field) ? { required: true } : {}) }
      }),
  }))
}

function parse(text) {
  const body = text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1)
  const d = JSON.parse(body)
  const list = (v, max) => (Array.isArray(v) ? v.filter((x) => x && typeof x === "object").slice(0, max) : [])
  return {
    summary: String(d.summary ?? "").slice(0, 500),
    things: list(d.things, 7),
    relations: list(d.relations, 8),
    rules: list(d.rules, 12),
    tensions: list(d.tensions, 6),
    questions: list(d.questions, 8).map((q) => ({
      id: createHash("sha1").update(String(q.question ?? "")).digest("hex").slice(0, 8),
      about: String(q.about ?? ""), question: String(q.question ?? ""), why_it_matters: String(q.why_it_matters ?? ""),
      yes_no: q.yes_no !== false && !!(q.if_yes && q.if_no),
      today: ["yes", "no"].includes(q.today) ? q.today : "unknown",
      if_yes: String(q.if_yes ?? ""), if_no: String(q.if_no ?? ""),
      answer: "",
    })),
  }
}

/** Reads the confirmed ontology, if the team has confirmed one. */
export function confirmed() {
  try { return existsSync(CONFIRMED) ? JSON.parse(readFileSync(CONFIRMED, "utf8")) : null } catch { return null }
}

/** Drafts the ontology again when the contract or the behaviour changed since the last draft. */
export async function draftOntology({ spec, observations, code, now }) {
  const things = fromContract(spec)
  // The fingerprint ignores wording and codes that differ on every run: only what was tried and how the API reacted counts.
  // Probes the explorer invents change every hour; they only count here once the API accepted one.
  const behaviour = observations.filter((o) => !o.explored || o.api < 300).map((o) => [o.tried, o.as, o.api]).sort()
  const based_on = createHash("sha1").update(JSON.stringify([VERSION, things, behaviour, code?.based_on ?? null])).digest("hex").slice(0, 12)
  const previous = existsSync(DRAFT) ? JSON.parse(readFileSync(DRAFT, "utf8")) : null
  if (previous?.based_on === based_on) return { redrafted: false, based_on }
  if (!AGENT_URL && !process.env.ONTOLOGY_FIXTURE) return { redrafted: false, based_on, error: "no model to draft with" }
  try {
    let text
    if (process.env.ONTOLOGY_FIXTURE) text = readFileSync(process.env.ONTOLOGY_FIXTURE, "utf8")
    else {
      const response = await fetch(AGENT_URL, {
        method: "POST",
        headers: { "content-type": "application/json", ...(KEY ? { "x-ati-key": KEY } : {}) },
        body: JSON.stringify({ system: SYSTEM, user: JSON.stringify({ product: "Promotions & Pricing API of Harbour Group, a food retailer with three store brands", contract: things, observed: observations, code: code ? { rules: code.rules, allowed: code.allowed, hints: code.hints } : "not read" }).slice(0, 19500), max_tokens: 8000 }),
        signal: AbortSignal.timeout(80000),
      })
      const json = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(json.error ?? `HTTP ${response.status}`)
      text = json.text
    }
    const parsed = parse(text)
    const places = new Set([...(code?.rules ?? []), ...(code?.allowed ?? []), ...(code?.hints ?? [])].map((x) => `${x.file}:${x.line}`))
    for (const item of [...parsed.rules, ...parsed.tensions]) {
      if (!places.has(`${item.file}:${item.line}`)) { delete item.file; delete item.line; if (item.source === "code") item.source = "observed" }
    }
    const draft = {
      product: "Promotions & Pricing",
      status: "draft",
      drafted_at: now,
      based_on,
      sources: { contract: "The published API contract (a cut of the Medusa Admin API)", observed: `${observations.length} probes of the running API`, code: code ? `${code.files.length} files of the code behind the API` : null },
      ...parsed,
    }
    writeFileSync(DRAFT, JSON.stringify(draft, null, 1))
    return { redrafted: true, based_on }
  } catch (error) {
    return { redrafted: false, based_on, error: String(error.message ?? error).slice(0, 160) }
  }
}

/** The team's answers so far, by question id. */
export function answers() {
  try { return existsSync(ANSWERS) ? JSON.parse(readFileSync(ANSWERS, "utf8")) : {} } catch { return {} }
}
export function saveAnswer(id, answer) {
  const all = answers()
  all[id] = answer
  writeFileSync(ANSWERS, JSON.stringify(all, null, 1))
}

/**
 * The rules in force: what the team confirmed, either by merging the ontology or by answering a question.
 * ATI, the QA agent and the developer agent hold to these. Answers are kept by what they state, so they
 * stay in force when the draft is written again.
 */
export function teamRules() {
  const out = []
  const add = (statement, from) => { if (statement && !out.some((r) => r.statement === statement)) out.push({ statement, from }) }
  for (const r of confirmedRules()) add(r.statement, "confirmed rule, enforced by the API as written")
  for (const r of confirmed()?.rules ?? []) add(r.statement, "confirmed ontology")
  for (const a of Object.values(answers())) add(a?.intent ? `${a.statement} (meant: ${a.intent})` : a?.statement, "team answer")
  return out.slice(0, 12)
}

/** Questions kept in the repository (ontology/promotions-pricing.questions.json), in the same shape as the explorer's. */
export function standingQuestions(file = STANDING) {
  try {
    if (!existsSync(file)) return []
    return (JSON.parse(readFileSync(file, "utf8")).questions ?? []).filter((q) => q?.question && q.if_yes && q.if_no).map((q) => ({
      id: createHash("sha1").update(String(q.question)).digest("hex").slice(0, 8),
      about: String(q.about ?? ""), question: String(q.question), why_it_matters: String(q.why_it_matters ?? ""),
      yes_no: true, today: ["yes", "no"].includes(q.today) ? q.today : "unknown",
      if_yes: String(q.if_yes), if_no: String(q.if_no), answer: "", from: "a QA finding",
      // The day the question was first put to the team, for the rules desk.
      ...(/^\d{4}-\d{2}-\d{2}$/.test(q.since ?? "") ? { since: q.since } : {}),
    }))
  } catch { return [] }
}

/** The latest draft, with the team's answers filled in. */
export function currentDraft() {
  try {
    if (!existsSync(DRAFT)) return null
    const draft = JSON.parse(readFileSync(DRAFT, "utf8"))
    const given = answers()
    // Questions the QA agent's findings put to the team come first, and stay when the draft is written again.
    const standing = standingQuestions()
    draft.questions = [...standing, ...(draft.questions ?? []).filter((q) => !standing.some((x) => x.id === q.id))]
    draft.questions = (draft.questions ?? []).map((q) => (given[q.id] ? { ...q, answer: given[q.id].text, answered: given[q.id] } : q))
    return draft
  } catch { return null }
}

/** What an answer amounts to: the rule it states, and whether the API already behaves that way. */
export function effectOf(question, { value, letter, intent, matches_today }) {
  if (value === "yes" || value === "no") {
    return {
      statement: value === "yes" ? question.if_yes : question.if_no,
      matches_today: question.today === "unknown" ? null : question.today === value,
    }
  }
  return { statement: letter ?? "", intent: intent ?? "", matches_today: typeof matches_today === "boolean" ? matches_today : null }
}

/** Answers that say the API should behave differently from today are findings of the kind "meaning". */
export function meaningFindings(now) {
  const draft = currentDraft()
  return (draft?.questions ?? []).filter((q) => q.answered && q.answered.matches_today === false).map((q) => ({
    id: `meaning-${q.id}`,
    kind: "meaning",
    owner: "Promotions & Pricing",
    title: `What the team means is not what the API does: ${q.answered.statement}`.slice(0, 170),
    status: "fail",
    evidence: `Asked: "${q.question}" The team answered: ${q.answered.text}. Today the API behaves otherwise. ${q.why_it_matters}`.slice(0, 600),
    first_failed: q.answered.at,
    last_run: now,
  }))
}
