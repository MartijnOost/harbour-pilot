/**
 * The rules agent, first part.
 *
 * For one decision it works out what each of the two draft rules would change in the system as a whole,
 * and it answers questions about them. It reads what the desk holds: the decision, the rules in force and
 * the other open decisions. It names no favourite and decides nothing: people choose and review.
 *
 * AI writes the sentences. Code keeps them in bounds: a fixed number of short points, no number the desk
 * does not hold, and a link to another decision only when that decision is really open.
 */
import { readFileSync, writeFileSync, existsSync } from "node:fs"
import { createHash } from "node:crypto"

const clip = (v, n) => String(v ?? "").replace(/\s+/g, " ").trim().slice(0, n)
const TOUCHES = ["rules in force", "running promotions", "other teams", "open decisions", "customers", "the shop's code", "nothing changes"]

export const CONSEQUENCES = `You are the rules agent of a retailer's system. A team must choose between two draft rules. You get the decision, the rules in force for this service, the other open decisions, and the other services of the system. Work out what each draft rule would change in the system as a whole: for running promotions, for the rules in force, for other teams, for customers, for the other open decisions.

Use only what you are given. Where you cannot tell, say so in a point ("Not known from what the desk holds: ..."). Use no number that is not in what you are given. Name no favourite and give no advice: both lists are equally factual. Plain business language, no jargon.

Reply with only strict JSON:
{"if_yes": [{"point": "one plain sentence, at most 28 words", "touches": "one of: ${TOUCHES.join(" | ")}"}],
 "if_no": [the same],
 "related": [{"id": "the id of another open decision that asks the same thing or depends on this one", "why": "one plain sentence, at most 20 words"}]}
At most 4 points per rule, the most important first. At most 3 related decisions; none is fine.`

export const ANSWER = `You are the rules agent of a retailer's system. A person is deciding between two draft rules, or reviewing a colleague's choice, and asks you a question. You get the decision, what you worked out earlier, the rules in force, the other open decisions, and the conversation so far.

Answer the question from what you are given, in plain business language, in at most 80 words. Where you cannot tell, say what is not known and who would know. Use no number that is not in what you are given. Name no favourite, give no advice on which rule to choose, and decide nothing: the people choose.

Reply with only strict JSON: {"say": "your answer"}`

const json = (text) => JSON.parse(String(text).slice(String(text).indexOf("{"), String(text).lastIndexOf("}") + 1))
/** Every number in the sentence must be in what the agent was given. */
const numbersHeld = (sentence, given) => (sentence.match(/\d+(?:[.,]\d+)?/g) ?? []).every((n) => given.includes(n))

/** What the agent is given about one decision. `item` is one of the desk's waiting items; `view` is the desk's view. */
export function about(item, view) {
  return {
    service: view.service?.label ?? "",
    decision: { name: item.name, question: item.question, why_it_matters: item.why, system_today: item.today, from: item.from, draft_rule_if_yes: item.if_yes, draft_rule_if_no: item.if_no },
    rules_in_force: (view.rules ?? []).map((r) => ({ name: r.name, rule: r.rule, setting: r.setting || undefined, times_checked: r.checked ?? undefined })),
    other_open_decisions: (view.waiting ?? []).filter((w) => w.id !== item.id).map((w) => ({ id: w.id, name: w.name, question: w.question })),
    other_services: view.other_services ?? [],
  }
}

/**
 * `model(system, user, max_tokens)` resolves to the model's text, or throws { limit: true } when today's limit is reached.
 */
export function makeRulesAgent({ file, model, now = () => new Date() } = {}) {
  let kept = {}
  try { if (file && existsSync(file)) kept = JSON.parse(readFileSync(file, "utf8")) } catch { kept = {} }
  if (!kept || typeof kept !== "object" || Array.isArray(kept)) kept = {}
  const working = new Map()

  const points = (list, given) => (Array.isArray(list) ? list : [])
    .map((p) => ({ point: clip(p?.point, 220), touches: TOUCHES.includes(p?.touches) ? p.touches : "" }))
    .filter((p) => p.point.length > 8 && numbersHeld(p.point, given))
    .slice(0, 4)

  return {
    /** What was worked out earlier for this decision as it stands now, or null. */
    held(item, view) {
      const given = JSON.stringify(about(item, view).decision)
      const k = kept[item.id]
      return k && k.based_on === createHash("sha1").update(given).digest("hex").slice(0, 12) ? k : null
    },

    /** Works out what each draft rule would change. Kept until the decision itself changes. Resolves to [status, body]. */
    async consequences(item, view) {
      const had = this.held(item, view)
      if (had) return [200, had]
      if (!model) return [503, { error: "The rules agent is not connected here." }]
      if (working.has(item.id)) return working.get(item.id)
      const run = (async () => {
        const context = about(item, view)
        const given = JSON.stringify(context)
        try {
          const reply = json(await model(CONSEQUENCES, given, 3000))
          const open = new Map(context.other_open_decisions.map((d) => [d.id, d.name]))
          const result = {
            based_on: createHash("sha1").update(JSON.stringify(context.decision)).digest("hex").slice(0, 12),
            at: now().toISOString(),
            if_yes: points(reply.if_yes, given), if_no: points(reply.if_no, given),
            related: (Array.isArray(reply.related) ? reply.related : []).filter((r) => open.has(String(r?.id))).slice(0, 3)
              .map((r) => ({ id: String(r.id), name: open.get(String(r.id)), why: clip(r.why, 160) })).filter((r) => numbersHeld(r.why, given)),
          }
          if (!result.if_yes.length || !result.if_no.length) return [502, { error: "The rules agent gave nothing usable. Try again." }]
          kept = { ...kept, [item.id]: result }
          try { if (file) writeFileSync(file, JSON.stringify(kept, null, 1)) } catch { /* worked out again next time */ }
          return [200, result]
        } catch (error) {
          return error?.limit ? [429, { error: "Today's limit for the rules agent is reached. The two rules can still be chosen." }] : [502, { error: "The rules agent did not answer. Try again." }]
        }
      })().finally(() => working.delete(item.id))
      working.set(item.id, run)
      return run
    },

    /** Answers one question about the decision. Nothing of the conversation is kept. Resolves to [status, body]. */
    async answer(item, view, question, messages = []) {
      const asked = clip(question, 500)
      if (asked.length < 3) return [400, { error: "Type your question first." }]
      if (!model) return [503, { error: "The rules agent is not connected here." }]
      const context = { ...about(item, view), worked_out_earlier: this.held(item, view) ?? undefined,
        conversation: (Array.isArray(messages) ? messages : []).slice(-6).map((m) => ({ who: m?.who === "agent" ? "you" : "person", said: clip(m?.text, 500) })), question: asked }
      const given = JSON.stringify(context)
      try {
        const say = clip(json(await model(ANSWER, given, 1500)).say, 700)
        if (!say) return [502, { error: "The rules agent gave no answer. Try again." }]
        if (!numbersHeld(say, given)) return [200, { say: "I cannot answer that with figures the desk holds. Ask it another way, or ask the team that owns the figures.", held_back: true }]
        return [200, { say }]
      } catch (error) {
        return error?.limit ? [429, { error: "Today's limit for the rules agent is reached." }] : [502, { error: "The rules agent did not answer. Try again." }]
      }
    },
  }
}
