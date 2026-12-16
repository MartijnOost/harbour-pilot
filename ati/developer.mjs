/**
 * The developer agent: drafts a fix for one open finding and stops there.
 *
 * It reads the finding (what the QA agent or an explorer saw), the rules the team confirmed,
 * and the code behind the interface, and proposes the smallest change that makes the API do
 * what the rule says. The proposal is text only. A workflow on GitHub turns it into a pull
 * request; a person on the team reviews and merges. Nothing reaches the running API before that.
 *
 * It drafts at most one proposal per run, and again only when the code changed.
 */
import { createHash } from "node:crypto"
import { readFileSync, writeFileSync, existsSync } from "node:fs"
import { join } from "node:path"
import { files, REPO } from "./code-explorer.mjs"

const AGENT_URL = process.env.AGENT_URL
const KEY = process.env.JEV_KEY
const OUT = new URL("./proposals.json", import.meta.url)
const OWNER = "Promotions & Pricing"
const MAX_OPEN = 3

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

export async function develop({ findings, rules, now }) {
  const sources = files().map((p) => ({ path: p, text: readFileSync(join(REPO, p), "utf8") })).filter((f) => f.text.length < 30000)
  const based_on = createHash("sha1").update(JSON.stringify(sources)).digest("hex").slice(0, 12)
  let state = proposals()
  // The code changed: earlier proposals were written against other code.
  if (state.based_on !== based_on) state = { based_on, proposals: [], tried: {} }
  // A finding that holds again needs no proposal any more.
  const open = findings.filter((f) => f.status === "fail" && f.owner === OWNER && ["rule", "meaning"].includes(f.kind))
  state.proposals = state.proposals.filter((p) => open.some((f) => f.id === p.finding_id))
  const next = open.find((f) => !state.tried[f.id])
  const stats = { open: open.length, proposed: state.proposals.length, drafted: null, error: null }
  const save = () => writeFileSync(OUT, JSON.stringify(state, null, 1))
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
      state.declined = { ...(state.declined ?? {}), [next.id]: String(d.why_not ?? "The proposed change did not apply to the code.").slice(0, 300) }
    }
    stats.proposed = state.proposals.length
    save()
    return stats
  } catch (error) {
    save()
    return { ...stats, error: String(error.message ?? error).slice(0, 160) }
  }
}
