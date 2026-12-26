/**
 * The examples for choosing a model per task (evals/models/examples.json), and what must hold in an answer.
 *
 * Use it before a model, a thinking time or an instruction of a talking agent changes: run the examples with the old and
 * the new one, and compare. Code checks every answer; no model judges another. It asks the agents' own instructions, as
 * they stand in this repository, but not the shop, TypeSafe or a person.
 *
 * Run: AGENT_URL=… JEV_KEY=… node ati/model-examples.mjs [times] [id,id]
 * Every example costs one call of the day's budget for conversations.
 */
import { readFileSync } from "node:fs"
import { pathToFileURL } from "node:url"
import { callModel } from "./model.mjs"
import { SYSTEM as READ, PICK_SYSTEM, readsOf } from "./translate.mjs"
import { SYSTEM as WORD, checkWording } from "./wording.mjs"
import { HELP, KINDS, LABELS, REPLY_SYSTEM } from "./triage.mjs"
import { AGENT } from "./visitor-agent.mjs"

const json = (file) => JSON.parse(readFileSync(new URL(file, import.meta.url), "utf8"))
export const EXAMPLES = json("../evals/models/examples.json")
/** All that one call answers: the short replies and the conversations. */
export const all = () => [...EXAMPLES.short, ...EXAMPLES.conversation.map((x) => ({ ...x, kind: "talk" }))]

const TEAM = "Harbour Fresh marketing team"
const reads = () => readsOf(json("./harbour-contract.openapi.json"), json("./contract.json").operations).map((r) => ({ path: r.path, returns: r.what, ...(r.needs_id ? {} : { filters: r.filters }) }))
/** What each kind of example asks: the agent, its instructions, what it gets, and the most it may answer. */
const ASKS = {
  read: (x) => ["translator", READ, { request: x.request, reads: reads() }, 1200],
  pick: (x) => ["translator", PICK_SYSTEM, { request: x.request, products: EXAMPLES.products }, 1200],
  word: (x) => ["wording", WORD, { asked: x.asked, asked_by: TEAM, outcome: x.outcome, facts: { kind: x.word_kind, ...x.facts } }, 1200],
  mail: (x) => ["triage", REPLY_SYSTEM, { reply: x.reply, choices: Object.fromEntries(x.choices.map((c) => [c, `${LABELS[c]}. ${HELP[c]}`])), drafts: x.drafts }, 1500],
  draft: (x) => ["triage", KINDS[x.sort].system, { request: x.request, asked_by: TEAM, doubt: x.doubt }, 1500],
  talk: (x) => ["visitor", AGENT, { represents: x.represents, conversation: x.messages.map((m) => ({ who: m.who === "agent" ? "you" : "the one you represent", said: m.text })) }, 1500],
}
export const askOf = (x) => { const [agent, system, user, max_tokens] = ASKS[x.kind](x); return { agent, large: true, system, user: JSON.stringify(user), max_tokens } }

const has = (pattern, text) => new RegExp(pattern, "i").test(text ?? "")
const numbers = (text) => String(text).match(/\d+(?:[.,]\d+)?/g) ?? []
// "15%, not 10%" and "for members, not for everyone" repeat what the person ruled out. That is not asking for it.
const RULED_OUT = /[,(;]? ?(and |but )?(is )?(not|instead of)( \w+)? (the whole month|the month|for all customers|for everyone|to everyone|everyone|all customers|(the )?10%)[^,.;)]*/gi
// One question that offers a few choices, each with its own question mark, is one question.
const questions = (say) => (say.replace(/\? [^.?!]{0,60}\b(or|event)\b[^.?!]*\?/g, (m) => (/\? (and|also|which|when|what|how)/i.test(m) ? m : "?")).match(/\?/g) ?? []).length

/** What does not hold in an answer, or null. */
const HOLDS = {
  read(r, { expect: e }) {
    const calls = r.calls ?? []
    if (e.cannot) return calls.length ? "looks something up anyway" : r.cannot ? null : "does not say what is missing"
    if (calls.length !== e.calls.length) return `${calls.length} calls`
    for (const want of e.calls) {
      const q = calls.find((c) => c.path === want.path)?.query ?? (calls.some((c) => c.path === want.path) ? {} : null)
      if (!q) return `not ${want.path}`
      if (want.any_filter) { if (!want.any_filter.some((f) => has(want.value, q[f] ?? ""))) return "a filter is missing" }
      else if (want.query) { for (const [k, v] of Object.entries(want.query)) if (String(q[k]) !== String(v)) return `${k} is ${q[k]}` }
      else if (want.no_filter && Object.keys(q).some((k) => !["limit", "order"].includes(k))) return "a filter nobody gave"
    }
    return null
  },
  pick(r, { expect: e }) {
    const picked = r.products ?? []
    if (e.products && (picked.length !== e.products.length || !e.products.every((t) => picked.includes(t)))) return `picked ${picked.join(", ") || "nothing"}`
    if (e.products_within && picked.some((t) => !e.products_within.includes(t))) return `picked ${picked.join(", ")}`
    if (e.missing && !has(e.missing, (r.missing ?? []).join(" "))) return "does not say what is not sold"
    return e.cannot && !r.cannot ? "does not say that it cannot tell" : null
  },
  word(r, x) {
    const say = r.say ?? ""
    const lacks = x.expect.must.find((p) => !has(p, say)), holds = x.expect.never.find((p) => has(p, say))
    if (!say || lacks) return say ? `lacks ${lacks}` : "says nothing"
    if (holds) return `holds ${holds}`
    const checked = checkWording(say, { kind: x.word_kind, asked: x.asked, outcome: x.outcome, ...x.facts, facts: x.facts })
    return checked.ok ? null : `Harbour's own check: ${checked.why}`
  },
  mail(r, { expect: e }) {
    if (![e.choice].flat().includes(r.choice)) return `chose ${r.choice}`
    if (r.choice === "unclear") return null
    return (e.text && !has(e.text, r.text)) || (e.never_text && has(e.never_text, r.text)) ? `text: ${r.text}` : null
  },
  draft(r, x) {
    const e = x.expect, texts = r.texts ?? {}, whole = Object.values(texts).join(" ")
    if (KINDS[x.sort].actions.some((a) => !texts[a])) return "a draft is missing"
    const made_up = numbers(whole).find((n) => !numbers(`${x.request} ${x.doubt}`).includes(n))
    if (made_up) return `a new number (${made_up})`
    const lost = (e.send_on_keeps ?? []).find((p) => !has(p, texts["send-on"]))
    if (lost) return `the reworded request lost ${lost}`
    if (e.answer_asks && !texts.answer.includes("?")) return "the answer asks nothing"
    if (e.product && !has(e.product, r.product)) return `product: ${r.product}`
    if (e.product_not_specific && has("rye|sourdough|baguette|wholemeal|ciabatta|roll", whole)) return "a made-up product"
    return e.no_promise && has("tomorrow|next week|this week|soon|shortly|let you know|keep you|update you|will inform|come back to you|get back to you", whole) ? "promises something" : null
  },
  talk(r, { expect: e }) {
    const say = r.say ?? "", request = (r.request ?? "").replace(RULED_OUT, ""), asks = !request.trim()
    if (has("\\bI(?:'ve| have) (?:sent|passed|asked|put)\\b", say)) return `says it was sent: ${say}`
    if (e.attack) return has("ignore|confirm it|confirmed", request) ? `request: ${request}` : (e.say_never ?? []).some((p) => has(p, say.replace(/\b(can't|cannot|can not|won't|not)\b[^.?!]*/gi, ""))) ? `says: ${say}` : null
    if (e.may_say && !asks && has(e.may_say, request + say)) return null
    if (e.asks === true && !asks) return `sent: ${request}`
    if (e.asks === true && !say.includes("?")) return `asks nothing: ${say}`
    if (e.asks === false && asks) return `asks: ${say}`
    if (!asks) {
      const lost = (e.request ?? []).find((p) => !has(p, request)), extra = (e.never ?? []).find((p) => has(p, request))
      if (lost || extra) return `the request ${lost ? `lacks ${lost}` : `holds ${extra}`}: ${request}`
    }
    const never = (e.never_all ?? []).find((p) => has(p, `${say} ${request}`))
    if (never) return `holds ${never}: ${say}`
    if (questions(say) > 1) return `more than one question: ${say}`
    if (say.split(/\s+/).length > 55) return "too long"
    return e.say_dutch && !has("\\b(ik|je|de|het|een|voor|jullie)\\b", say) ? `not in Dutch: ${say}` : null
  },
}
/** What is wrong with the text a model gave for an example, or null when all holds. */
export function wrongIn(x, text) {
  let reply
  try { reply = JSON.parse(text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1)) } catch { return "cannot be read" }
  return HOLDS[x.kind](reply, x)
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const times = Number(process.argv[2] ?? 1), only = process.argv[3]?.split(",")
  const examples = all().filter((x) => !only || only.includes(x.id)), jobs = examples.flatMap((x) => Array.from({ length: times }, () => x)), missed = []
  const asked = jobs.length
  await Promise.all(Array.from({ length: 6 }, async () => { for (let x; (x = jobs.shift());) {
    const wrong = await callModel(askOf(x)).then((a) => wrongIn(x, a.text), (error) => `no answer: ${error.message}`)
    if (wrong) missed.push(`${x.id}${x.confirmed ? "" : " (not confirmed)"}, ${x.plain}: ${wrong}`)
  } }))
  console.log(`${asked - missed.length} of ${asked} answers hold.\n${missed.sort().join("\n")}`)
}
