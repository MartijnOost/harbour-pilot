/**
 * Changing a confirmed rule by asking for it in plain language.
 *
 * A team member says what should change ("lower the highest discount to 25%"). A model works
 * out which rule is meant and words it again. Code then checks everything that must be exact:
 * the rule exists, the value is one the API can enforce, the statement states that value, and
 * the value is a number the team member actually wrote. Nothing is guessed.
 *
 * The result is a proposal, nothing more. A workflow on GitHub turns it into a pull request
 * on ontology/promotions-pricing.rules.json. A person on the team merges it, and only then
 * does the API enforce the new value.
 */
import { readFileSync, writeFileSync, existsSync } from "node:fs"
import { createHash } from "node:crypto"
import { confirmedRules } from "./rules-in-force.mjs"

const OUT = new URL("./rule-proposals.json", import.meta.url)

const SYSTEM = `You help a product team change one of the rules their API enforces. You get the rules as they are now (each with an id, a statement in plain language and the value the API enforces) and what a team member asks for, in their own words.

Work out which rule they mean and what the new value is. Then word the rule again as one plain sentence that states the new value. Keep the team's own terms and stay close to the current statement. Change nothing they did not ask for. Never guess a number: use only a number the team member wrote.

Reply with only strict JSON (double quotes, no comments, no markdown):
{"rule_id": "the id of the rule to change, exactly as given, or empty when you propose nothing", "value": 0, "statement": "the rule as one plain sentence that states the new value", "understood": "what you took the request to mean, one plain sentence", "why_not": "only when you propose nothing: why, in one plain sentence"}
Propose nothing when no number was given, when the request is about something that is not in the list of rules, or when it asks for something one value cannot express.`

const clip = (v, n) => String(v ?? "").replace(/\s+/g, " ").trim().slice(0, n)

/** The numbers a person wrote, with a comma or a point as decimal sign. */
export function numbersIn(text) {
  return (String(text).match(/\d+(?:[.,]\d+)?/g) ?? []).map((n) => Number(n.replace(",", ".")))
}

/**
 * Checks a worded change against what must be exact. Returns { proposal } or { why_not }.
 * `reply` is what the model answered; `request` is what the team member wrote.
 */
export function checkChange(reply, request, rules) {
  const understood = clip(reply?.understood, 300)
  const no = (why_not) => ({ proposal: null, understood, why_not })
  if (!reply?.rule_id) return no(clip(reply?.why_not, 300) || "No rule to change was found in this request.")
  const rule = rules.find((r) => r.id === reply.rule_id)
  if (!rule) return no("That rule is not one the API enforces from the confirmed rules yet.")
  const value = reply.value
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0 || value > 100) return no("The new value must be a number above 0 and at most 100.")
  if (!numbersIn(request).includes(value)) return no(`The value ${value} is not a number you wrote. Say the number you want, for example "to 25%".`)
  const statement = clip(reply.statement, 200)
  if (!statement) return no("The rule could not be worded.")
  if (!statement.includes(String(value))) return no("The wording does not state the new value. Try again.")
  const others = numbersIn(statement).filter((n) => n !== value)
  if (others.length) return no("The wording mentions another number than the one you asked for. Try again.")
  if (value === rule.enforce.value) return no(`The rule already says ${value}.`)
  return {
    understood,
    why_not: "",
    proposal: {
      rule_id: rule.id,
      from: { statement: rule.statement, value: rule.enforce.value },
      to: { statement, value },
    },
  }
}

/** Asks the model to word the change, then checks it. Throws { limit: true } when today's model budget is used up. */
export async function wordRuleChange(request, rules = confirmedRules()) {
  const asked = clip(request, 400)
  if (asked.length < 8) return { proposal: null, understood: "", why_not: "Say which rule should change, and to what." }
  if (!rules.length) return { proposal: null, understood: "", why_not: "No rule has been confirmed as data yet, so there is nothing to change this way." }
  let text
  if (process.env.RULE_CHANGE_FIXTURE) text = readFileSync(process.env.RULE_CHANGE_FIXTURE, "utf8")
  else {
    if (!process.env.AGENT_URL) throw Object.assign(new Error("no model"), { unavailable: true })
    const response = await fetch(process.env.AGENT_URL, {
      method: "POST",
      headers: { "content-type": "application/json", "x-ati-key": process.env.JEV_KEY ?? "" },
      body: JSON.stringify({
        tier: "talk",
        system: SYSTEM,
        user: JSON.stringify({ rules_now: rules.map((r) => ({ id: r.id, statement: r.statement, value: r.enforce.value })), team_member_asks: asked }),
        max_tokens: 1000,
      }),
      signal: AbortSignal.timeout(60000),
    })
    const json = await response.json().catch(() => ({}))
    if (!response.ok) throw Object.assign(new Error(json.error ?? `HTTP ${response.status}`), { limit: json.error === "limit" })
    text = json.text
  }
  let reply
  try { reply = JSON.parse(text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1)) } catch { throw Object.assign(new Error("unreadable"), { unreadable: true }) }
  return { asked, ...checkChange(reply, asked, rules) }
}

function stored() {
  try { return existsSync(OUT) ? JSON.parse(readFileSync(OUT, "utf8")).proposals ?? [] : [] } catch { return [] }
}

/** Keeps a proposal the team asked for: one open proposal per rule, the latest counts. */
export function saveRuleProposal({ asked, understood, proposal }, now) {
  const entry = {
    id: createHash("sha1").update(JSON.stringify([proposal.rule_id, proposal.to])).digest("hex").slice(0, 8),
    ...proposal, asked, understood, asked_at: now,
  }
  writeFileSync(OUT, JSON.stringify({ proposals: [...stored().filter((p) => p.rule_id !== proposal.rule_id), entry].slice(-5) }, null, 1))
  return entry
}

/** Proposals still waiting: one that the rules file already matches has been merged and is dropped. */
export function openRuleProposals(rules = confirmedRules()) {
  const all = stored()
  const open = all.filter((p) => {
    const rule = rules.find((r) => r.id === p.rule_id)
    return rule && !(rule.enforce.value === p.to.value && rule.statement === p.to.statement)
  })
  if (open.length !== all.length) { try { writeFileSync(OUT, JSON.stringify({ proposals: open }, null, 1)) } catch { /* read-only: nothing to tidy */ } }
  return open
}
