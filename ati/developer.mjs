/**
 * The developer agent: drafts a fix for one open finding and stops there.
 *
 * It reads the finding (what the QA agent or an explorer saw), the rules the team confirmed,
 * and the code behind the interface, and proposes the smallest change that makes the API do
 * what the rule says. The proposal is text only.
 *
 * The backlog comes first. Every finding it looked at becomes a ticket on the owning team's board,
 * with the suggested change in it (or why it has none). Only a proposal that has its ticket is
 * turned into a pull request, by a workflow on GitHub: a draft that names the ticket, as the ticket
 * names the pull request. So each change is on record twice, and the team prioritises, reviews and
 * tests it like any other work. A person on the team merges. Nothing reaches the running API before that.
 *
 * It also takes change requests: a Harbour team asks for a change to a service that has no agent but
 * has a board (the shop front). Then it picks the one file the change belongs in, drafts the change,
 * and only then is the ticket written, with the request and the draft in it. The draft pull request
 * follows the same way.
 *
 * It drafts at most one proposal per run, and again only when the code changed.
 */
import { createHash } from "node:crypto"
import { readFileSync, writeFileSync, existsSync } from "node:fs"
import { join, relative } from "node:path"
import { readdirSync, statSync } from "node:fs"
import { files, REPO } from "./code-explorer.mjs"

const AGENT_URL = process.env.AGENT_URL
const KEY = process.env.JEV_KEY
const OUT = new URL("./proposals.json", import.meta.url)
const OWNER = "Promotions & Pricing"
const MAX_OPEN = 3
const MAX_TICKETS = 2 // per run: the board has a daily limit, shared with visitors' requests
const PULLS = "https://github.com/MartijnOost/harbour-pilot/pulls"

const SYSTEM = `You are a developer on the team that owns this API. You get one finding (something the API does that it should not), the rules the team confirmed, and the code behind the API.

Propose the smallest change to the code that makes the API do what the finding says it should. Change one file only. Do not refactor, rename, reformat or fix anything else. Keep the style of the code around it. If the finding cannot be fixed safely in this code, say so and propose nothing.

Reply with only strict JSON (double quotes, no comments, no markdown):
{
 "file": "the file to change, exactly as given, or empty when you propose nothing",
 "edits": [{ "find": "text that occurs exactly once in that file, copied exactly, including spaces and line breaks", "replace": "what to put in its place" }],
 "explanation": "for the team, in plain language: what changes and why, at most 3 sentences. If this would be better kept out of code, as a rule the team confirms as data or as a judgement an agent makes, add one more sentence that says so",
 "also_affects": "what else behaves differently after this change, in one plain sentence, or empty",
 "why_not": "only when you propose nothing: why"
}
At most 4 edits.`

export function proposals() {
  try { return existsSync(OUT) ? JSON.parse(readFileSync(OUT, "utf8")) : { based_on: null, proposals: [], tried: {} } } catch { return { based_on: null, proposals: [], tried: {} } }
}

/** Applies edits to a text; every "find" must occur exactly once. Returns null when one does not. */
export function apply(text, edits) {
  let out = text
  for (const e of edits) {
    if (typeof e?.find !== "string" || typeof e?.replace !== "string" || !e.find) return null
    if (out.split(e.find).length !== 2) return null
    out = out.replace(e.find, () => e.replace)
  }
  return out === text ? null : out
}

/** A reason, cut at the end of a sentence rather than mid-word. */
export function sentences(text, n = 600) {
  const t = String(text ?? "").replace(/\s+/g, " ").trim()
  if (t.length <= n) return t
  const cut = t.slice(0, n)
  const end = Math.max(cut.lastIndexOf(". "), cut.lastIndexOf("! "), cut.lastIndexOf("? "))
  return end > n * 0.4 ? cut.slice(0, end + 1) : `${cut.slice(0, n - 1).replace(/\s+\S*$/, "")}…`
}
const slug = (id) => String(id).toLowerCase().replace(/[^a-z0-9-]/g, "-")
const short = (text) => createHash("sha1").update(String(text)).digest("hex").slice(0, 8)
/** The branch a proposal gets. The workflow that opens the pull request uses the same name. */
export const branchOf = (id) => `agent-fix/${slug(id).slice(0, 60)}`
/** One ticket per finding: the board keeps one ticket per theme, and a later draft becomes a comment on it. */
export const themeOf = (id) => `fix-${slug(id).replace(/^-+|-+$/g, "").slice(0, 17).replace(/-+$/, "")}-${short(id)}`

/** The ticket for a finding: what was seen, and the suggested change or why there is none. */
export function findingTicket({ id, title, seen, proposal, why_not }) {
  const cut = (text, n) => String(text ?? "").replace(/\s+\n/g, "\n").slice(0, n)
  const lines = [`The QA agent or an explorer found: ${title}`, "", "What was seen:", cut(seen, 600) || "(no evidence recorded)", ""]
  if (proposal) {
    lines.push("Suggested change, drafted by the developer agent:", cut(proposal.explanation, 600) || "(no explanation given)", `File: ${proposal.file}`)
    for (const e of proposal.edits) lines.push("Replace:", cut(e.find, 500), "With:", cut(e.replace, 500))
    if (proposal.also_affects) lines.push("", `Also affects: ${cut(proposal.also_affects, 300)}`)
    lines.push("", `A draft pull request with this change follows within the hour and names this ticket: ${PULLS}?q=${encodeURIComponent(`is:pr head:${branchOf(id)}`)}`,
      "It is a suggestion. The team decides when this is done, changes or replaces the draft, and reviews and tests it like any other work.")
  } else {
    lines.push("The developer agent has no suggested change:", cut(why_not, 600) || "It found no safe change in this code.", "", "There is no pull request for this ticket.")
  }
  return { summary: `Finding: ${title}`.slice(0, 120), description: lines.join("\n").slice(0, 5800), labels: ["finding", "developer-agent"], product: "promotions-pricing", theme: themeOf(id), count: false }
}

// What a change request may touch: the shop's own pages, and the script that sets up its data.
const SHOP = "backend/apps/storefront/src"
const SHOP_DATA = "backend/apps/backend/src/scripts/seed-harbour.ts"
const REQUEST_DAYS = 14

/** The files a change request for the shop front may change, relative to the repository. */
export function shopFiles(repo = REPO) {
  const out = []
  const walk = (dir) => {
    for (const name of readdirSync(dir)) {
      const path = join(dir, name)
      if (statSync(path).isDirectory()) { if (!/^(types|styles)$/.test(name)) walk(path) }
      else if (/\.(ts|tsx)$/.test(name) && !/\.(test|spec|d)\.tsx?$/.test(name)) out.push(relative(repo, path))
    }
  }
  if (existsSync(join(repo, SHOP))) walk(join(repo, SHOP))
  if (existsSync(join(repo, SHOP_DATA))) out.push(SHOP_DATA)
  return out.sort()
}

const PICK = `You are a developer on the team that owns a shop front (Next.js pages on Medusa). Someone at Harbour asked for a change. You get the request and the list of files. Name the one file the change belongs in. If it needs more than one file, name the one that does the most and say what else is needed. If the shop front should not or cannot do this, name no file.

Reply with only strict JSON: {"file": "a path exactly as listed, or empty", "also_needed": "other changes still needed, in one plain sentence, or empty", "why_not": "only when you name no file: why"}`

const DRAFT = `You are a developer on the team that owns a shop front. Someone at Harbour asked for a change. You get the request and one file.

Propose the smallest change to this file that does what was asked. Change this file only. Do not refactor, rename, reformat or fix anything else. Keep the style of the code around it. If it cannot be done safely in this file, say so and propose nothing.

Reply with only strict JSON (double quotes, no comments, no markdown):
{
 "edits": [{ "find": "text that occurs exactly once in the file, copied exactly, including spaces and line breaks", "replace": "what to put in its place" }],
 "explanation": "for the team, in plain language: what changes and why, at most 3 sentences",
 "also_affects": "what else behaves differently after this change, in one plain sentence, or empty",
 "why_not": "only when you propose nothing: why"
}
At most 4 edits.`

async function ask(system, user, fixture) {
  if (process.env[fixture]) return readFileSync(process.env[fixture], "utf8")
  if (!AGENT_URL) throw new Error("no model to draft with")
  const response = await fetch(AGENT_URL, {
    method: "POST",
    headers: { "content-type": "application/json", ...(KEY ? { "x-ati-key": KEY } : {}) },
    body: JSON.stringify({ tier: "talk", system, user: JSON.stringify(user).slice(0, 19500), max_tokens: 6000 }),
    signal: AbortSignal.timeout(80000),
  })
  const json = await response.json().catch(() => ({}))
  if (!response.ok) throw new Error(json.error ?? `HTTP ${response.status}`)
  return json.text
}
const parsed = (text) => JSON.parse(String(text).slice(String(text).indexOf("{"), String(text).lastIndexOf("}") + 1))

/** The ticket for a change request: what was asked, by whom, and the draft or why there is none. */
export function requestTicket({ reference, request, as, product, product_label, proposal, also_needed, why_not }) {
  const cut = (text, n) => String(text ?? "").slice(0, n)
  const lines = [`${as} asked ${product_label}: ${cut(request, 500)}`, `Reference: ${reference}`, ""]
  if (proposal) {
    lines.push("Suggested change, drafted by the developer agent:", cut(proposal.explanation, 600) || "(no explanation given)", `File: ${proposal.file}`)
    for (const e of proposal.edits) lines.push("Replace:", cut(e.find, 500), "With:", cut(e.replace, 500))
    if (proposal.also_affects) lines.push("", `Also affects: ${cut(proposal.also_affects, 300)}`)
    if (also_needed) lines.push("", `Still needed besides this file: ${cut(also_needed, 300)}`)
    lines.push("", `A draft pull request with this change follows within the hour and names this ticket: ${PULLS}?q=${encodeURIComponent(`is:pr head:${branchOf(`req-${reference}`)}`)}`,
      "It is a suggestion. The team decides when this is done, changes or replaces the draft, and reviews and tests it like any other work.")
  } else {
    lines.push("The developer agent has no suggested change:", cut(why_not, 600) || "It found no safe change.", "", "There is no pull request for this ticket.")
  }
  return { summary: `Change request: ${cut(request, 100)}`.slice(0, 120), description: lines.join("\n").slice(0, 5800), labels: ["change-request", "developer-agent"], product, count: false, theme: `req-${String(reference).toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 20)}` }
}

/**
 * A change request: pick the file, draft the change, then write the ticket with both.
 * Returns { ticket, drafted } or { ticket: null, why }. When the board does not answer, the ticket is
 * tried again on the developer agent's next run.
 */
export async function changeRequest({ reference, request, as, product, product_label, now, ticket = null, repo = REPO }) {
  const id = `req-${reference}`
  let proposal = null, also_needed = "", why_not = ""
  try {
    const list = shopFiles(repo)
    const pick = parsed(await ask(PICK, { request, files: list.map((f) => f.replace(`${SHOP}/`, "")) }, "DEVELOPER_PICK_FIXTURE"))
    const name = String(pick.file ?? "")
    const file = name ? list.find((f) => f === name || f === `${SHOP}/${name}`) : null
    also_needed = String(pick.also_needed ?? "").slice(0, 300)
    if (!file) why_not = sentences(pick.why_not || "It found no file for this change.")
    else {
      const text = readFileSync(join(repo, file), "utf8")
      if (text.length > 30000) why_not = "The file is too long to draft a change in safely."
      else {
        const d = parsed(await ask(DRAFT, { request, file, text }, "DEVELOPER_FIXTURE"))
        const edits = (Array.isArray(d.edits) ? d.edits : []).slice(0, 4).map((e) => ({ find: String(e?.find ?? ""), replace: String(e?.replace ?? "").slice(0, 2000) }))
        if (edits.length && apply(text, edits)) proposal = { finding_id: id, finding: `Change request: ${String(request).slice(0, 90)}`, seen: `${as} asked: ${String(request).slice(0, 500)}`, file, edits, explanation: String(d.explanation ?? "").slice(0, 600), also_affects: String(d.also_affects ?? "").slice(0, 300), drafted_at: now, request: true }
        else why_not = sentences(d.why_not || "The drafted change did not apply to the code.")
      }
    }
  } catch (error) { why_not = `The developer agent could not draft a change (${String(error.message ?? error).slice(0, 100)}).` }
  const t = requestTicket({ reference, request, as, product, product_label, proposal, also_needed, why_not })
  const made = await Promise.resolve((ticket ?? board)(t)).catch(() => ({ created: false }))
  const state = proposals()
  state.requests = (state.requests ?? []).filter((r) => r.id !== id)
  state.requests.push({ id, at: now, ticket: t, key: made?.created ? made.key : null, proposal })
  writeFileSync(OUT, JSON.stringify(state, null, 1))
  return { ticket: made?.created ? made.key : null, drafted: !!proposal, ...(made?.created ? {} : { why: made?.why ?? "The ticket board did not answer." }) }
}

/** What the workflow turns into draft pull requests: drafts with a ticket, for findings and for change requests. */
export function forPullRequests(state = proposals()) {
  return [...(state.proposals ?? []), ...(state.requests ?? []).filter((r) => r.key && r.proposal).map((r) => ({ ...r.proposal, ticket: r.key }))]
}

const board = async (ticket) => (await import("./visitor-agent.mjs")).openTicket(ticket)

export async function develop({ findings, rules, now, ticket = board }) {
  const sources = files().map((p) => ({ path: p, text: readFileSync(join(REPO, p), "utf8") })).filter((f) => f.text.length < 30000)
  const based_on = createHash("sha1").update(JSON.stringify(sources)).digest("hex").slice(0, 12)
  let state = proposals()
  // The code changed: earlier proposals were written against other code.
  // The tickets stay: a finding keeps its ticket when it gets a new draft.
  if (state.based_on !== based_on) state = { based_on, proposals: [], tried: {}, tickets: state.tickets ?? {}, requests: state.requests ?? [] }
  state.tickets ??= {}
  // A finding that holds again needs no proposal any more.
  const open = findings.filter((f) => f.status === "fail" && f.owner === OWNER && ["rule", "meaning"].includes(f.kind))
  state.proposals = state.proposals.filter((p) => open.some((f) => f.id === p.finding_id))
  for (const id of Object.keys(state.tickets)) if (!open.some((f) => f.id === id)) delete state.tickets[id]
  const next = open.find((f) => !state.tried[f.id])
  const stats = { open: open.length, proposed: state.proposals.length, drafted: null, error: null, tickets: 0, no_ticket: null }
  const save = () => writeFileSync(OUT, JSON.stringify(state, null, 1))
  // The backlog first: every proposal, and every finding the agent had no change for, gets its ticket.
  // What was already written to the board in the same words is not written again.
  const file = async () => {
    const wanted = [
      ...state.proposals.map((p) => ({ id: p.finding_id, title: p.finding, seen: p.seen, proposal: p })),
      ...open.filter((f) => state.declined?.[f.id] && !state.proposals.some((p) => p.finding_id === f.id)).map((f) => ({ id: f.id, title: f.title, seen: f.evidence, why_not: state.declined[f.id] })),
    ]
    let written = 0
    for (const w of wanted) {
      const t = findingTicket(w)
      const mark = short(t.description)
      if (state.tickets[w.id]?.mark !== mark && written < MAX_TICKETS) {
        written++
        const r = await Promise.resolve(ticket(t)).catch(() => ({ created: false, why: "The ticket board did not answer." }))
        if (r?.created && r.key) { state.tickets[w.id] = { key: r.key, mark }; stats.tickets++ } else stats.no_ticket = String(r?.why ?? "The ticket board did not answer.").slice(0, 120)
      }
      // A proposal without a ticket stays here: no pull request is opened for it.
      if (w.proposal) w.proposal.ticket = state.tickets[w.id]?.key ?? null
    }
  }
  await file()
  // Change requests whose ticket the board did not take yet are tried again; old ones are let go.
  state.requests = (state.requests ?? []).filter((r) => !(Date.parse(now) - Date.parse(r.at) > REQUEST_DAYS * 86400e3))
  for (const r of state.requests.filter((r) => !r.key).slice(0, MAX_TICKETS)) {
    const made = await Promise.resolve(ticket(r.ticket)).catch(() => null)
    if (made?.created && made.key) { r.key = made.key; stats.tickets++ }
  }
  if (!next || state.proposals.length >= MAX_OPEN) { save(); return stats }
  if (!AGENT_URL && !process.env.DEVELOPER_FIXTURE) { save(); return { ...stats, error: "no model to draft with" } }
  try {
    let text
    if (process.env.DEVELOPER_FIXTURE) text = readFileSync(process.env.DEVELOPER_FIXTURE, "utf8")
    else {
      const response = await fetch(AGENT_URL, {
        method: "POST",
        headers: { "content-type": "application/json", ...(KEY ? { "x-ati-key": KEY } : {}) },
        body: JSON.stringify({
          tier: "talk", // the stronger model, with its own daily limit
          system: SYSTEM,
          user: JSON.stringify({ finding: { title: next.title, seen: next.evidence }, rules_the_team_confirmed: rules, code: sources.map((f) => ({ file: f.path, text: f.text })) }).slice(0, 19500),
          max_tokens: 6000,
        }),
        signal: AbortSignal.timeout(80000),
      })
      const json = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(json.error ?? `HTTP ${response.status}`)
      text = json.text
    }
    const d = JSON.parse(text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1))
    state.tried[next.id] = now
    const source = sources.find((f) => f.path === d.file)
    const edits = (Array.isArray(d.edits) ? d.edits : []).slice(0, 4).map((e) => ({ find: String(e?.find ?? ""), replace: String(e?.replace ?? "").slice(0, 2000) }))
    // Only a change that really applies to the code as it is now is kept.
    if (source && edits.length && apply(source.text, edits)) {
      state.proposals.push({
        finding_id: next.id, finding: next.title, seen: String(next.evidence ?? "").slice(0, 600),
        file: source.path, edits,
        explanation: String(d.explanation ?? "").slice(0, 600), also_affects: String(d.also_affects ?? "").slice(0, 300),
        drafted_at: now, based_on,
      })
      stats.drafted = next.id
    } else {
      stats.drafted = `nothing for ${next.id}`
      state.declined = { ...(state.declined ?? {}), [next.id]: sentences(d.why_not ?? "The proposed change did not apply to the code.") }
    }
    stats.proposed = state.proposals.length
    await file()
    save()
    return stats
  } catch (error) {
    save()
    return { ...stats, error: String(error.message ?? error).slice(0, 160) }
  }
}
