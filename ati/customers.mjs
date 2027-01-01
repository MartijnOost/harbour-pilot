/**
 * Made-up customers with a situation (Martijn, 1 Jan 2027). Each has something going on in their life, and comes to the
 * shop with it. They look, put things in a basket, ask in plain words where visitors ask, order or leave. What they said
 * and did is kept, marked as made-up, and is all the opportunity agent gets to see (customer-jobs.mjs).
 *
 *   the model   plays the customer. It gets the situation (ontology/customers.json) and what the shop shows, never the job
 *               behind the customer: a customer who is told the job says it out loud
 *   code        carries out what the customer chooses in the real shop, and holds the limits: how much money, how many
 *               steps, how many questions
 *
 * One visit at a time, in the server. A customer comes once, again after a week, and at once when the situation changed.
 * While the card "What we watch" does not count the made-up customers, nobody comes. What a customer thinks when leaving
 * is kept for people and never handed on: a shop does not see it either.
 */
import { createHash } from "node:crypto"
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs"
import { plain } from "./reading.mjs"

export const LIMITS = { spends: 40, lines: 8, each: 12, steps: 7, asks: 3 }
export const WHO = "A customer of the shop (made up)" // how the others see who asks: a shop does not know more either
const AGAIN = 7 * 864e5, RETRY = 30 * 6e4, TRIES = 3, KEEP = 200
const clip = (v, n) => String(v ?? "").replace(/\s+/g, " ").trim().slice(0, n)
const round = (n) => Math.round(n * 100) / 100
const hash = (v) => createHash("sha256").update(String(v)).digest("hex")

export const loadCustomers = (file = new URL("../ontology/customers.json", import.meta.url)) => JSON.parse(readFileSync(file, "utf8")).customers

export const PLAY = `You play one person who visits the web shop of a food retailer. "situation" is what is going on in this person's life, in their own words. Be this person. You are not testing the shop, not helping it and not analysing yourself: you want to get on with your day.

You get what the shop shows, your basket, and what happened so far in this visit. Choose the next thing this person does, one of these:
{"do": "basket", "items": [{"title": "a title exactly as the shop shows it", "quantity": 1}]}   the whole basket as you want it now
{"do": "ask", "words": "..."}   type something to the shop, in the box where visitors ask things in plain words. At most 50 words, the way this person would type
{"do": "pick", "choice": "..."}   only when the last answer gave choices: one of them, exactly as written
{"do": "order"}   order what is in the basket, and the visit is over
{"do": "leave", "thought": "what you do now instead, one sentence"}   stop here, with or without a basket

How a person does this:
- When the shop shows what you came for, you take it, order and go. You do not ask for more for the sake of asking.
- When the shop does not show how to get done what you came for, you do what this person would do: ask, make do with something else, or leave. Most people ask once, in a few words, and give up after an answer that does not help.
- You say as much about your life as this person would tell a shop, and no more. You never explain the deeper reason behind it.
- You know only what the shop shows and what you were told. You never make up a product or an answer.

Reply with only one strict JSON object, nothing else.`

const lineOf = (e) => {
  if (e.did === "basket") return `You put in your basket: ${e.items.map((i) => `${i.quantity} × ${i.title}`).join(", ") || "nothing"}. Together €${e.total.toFixed(2)}.${e.note ? ` ${e.note}` : ""}`
  if (e.did === "ask") return `You typed: "${e.words}" The answer: "${e.answer}"${e.choices ? ` Choices: ${e.choices.join(" | ")}` : ""}`
  if (e.did === "pick") return `You picked "${e.choice}". The answer: "${e.answer}"`
  return e.note
}

/**
 *   shop    { look() → { products: [{ title, kind, price }], offers, sells(items) … }: see `shopFor` in clients.mjs
 *   ask     the model: (system, user) to its text
 *   door    where visitors ask: ({ messages, product, visit }) to { say, choices? }; throws when there is no agent to talk to
 */
export function makeCustomers({ file, list = loadCustomers(), shop, ask, door, on = () => true, stopped = () => false, act = () => {}, log = () => {}, now = () => new Date() }) {
  let state = { turns: {}, visits: [] }, unreadable = false, busy = false
  if (existsSync(file)) try { state = { ...state, ...JSON.parse(readFileSync(file, "utf8")) } } catch { unreadable = true; log("The file with the made-up customers' visits could not be read: nobody comes until that is repaired.") }
  const save = () => { try { writeFileSync(`${file}.new`, JSON.stringify(state, null, 1), { mode: 0o600 }); renameSync(`${file}.new`, file) } catch (error) { log(`A made-up customer's visit could not be kept: ${clip(error.message, 100)}`) } }
  const print = (c) => hash(`${c.situation}|${c.spends ?? ""}`).slice(0, 10)
  const turn = (id, more) => { state.turns[id] = { ...state.turns[id], ...more }; save() }

  /** Who comes now: who never came or has another situation first, then who came longest ago. */
  function due() {
    const t = now().getTime()
    return list.filter((c) => {
      const was = state.turns[c.id], since = t - Date.parse(was?.at ?? 0)
      if (!was || was.print !== print(c)) return true
      if (was.done) return since >= AGAIN
      return since >= (was.tries >= TRIES ? AGAIN / 7 : RETRY)
    }).sort((a, b) => Date.parse(state.turns[a.id]?.at ?? 0) - Date.parse(state.turns[b.id]?.at ?? 0))
  }

  /** `over`: a try with a helper (genesis.mjs). It has its own door and its own count, and its order never reaches the shop. */
  async function visit(c, over = null) {
    const at = now().toISOString(), id = `v-${hash(`${c.id}|${at}`).slice(0, 8)}`, most = c.spends ?? LIMITS.spends
    const { products, offers } = await shop.look()
    const did = [], talk = []
    let basket = [], thought = null, ended = null, asks = 0
    const total = () => round(basket.reduce((n, i) => n + i.quantity * products.find((p) => p.title === i.title).price, 0))
    for (let step = 0; step < LIMITS.steps && !ended; step++) {
      const user = JSON.stringify({
        situation: c.situation, the_shop_shows: products.map((p) => ({ title: p.title, kind: p.kind, price_in_euro: p.price })), offers_it_shows: offers, ...(over ? { a_helper_in_the_shop_says: over.hello } : {}),
        you_spend_at_most_in_euro: most, your_basket: basket, this_visit_so_far: did.map(lineOf),
        ...(asks >= LIMITS.asks ? { note: "You asked enough. Order or leave." } : step === LIMITS.steps - 1 ? { note: "Your time is up. Order or leave." } : {}),
      })
      over?.count()
      const text = await ask(PLAY, user)
      let r = null
      try { r = JSON.parse(text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1)) } catch { /* said below */ }
      const choices = did.at(-1)?.choices
      if (r?.do === "basket" && Array.isArray(r.items)) {
        const wanted = r.items.map((i) => ({ title: i?.title, quantity: Math.min(Math.floor(Number(i?.quantity)), LIMITS.each) })).filter((i) => products.some((p) => p.title === i.title) && i.quantity >= 1)
        const next = [...new Map(wanted.map((i) => [i.title, i])).values()].slice(0, LIMITS.lines), was = basket
        basket = next
        // The money is held here, whatever the model chose: what does not fit is not put in.
        let over = false
        while (basket.length && total() > most) { basket = basket.slice(0, -1); over = true }
        did.push({ did: "basket", items: basket, total: total(), ...(over ? { note: "The rest was more than you can spend." } : was.length || next.length ? {} : { note: "The shop has nothing by that name." }) })
      } else if (r?.do === "ask" && clip(r.words, 2) && asks < LIMITS.asks) {
        asks++
        const words = clip(plain(r.words), 400)
        talk.push({ who: "you", text: words })
        const a = await (over?.door ?? door)({ messages: [...talk], visit: id })
        talk.push({ who: "agent", text: a.say })
        did.push({ did: "ask", words, answer: clip(a.say, 500), ...(a.choices?.length ? { choices: a.choices.map((x) => x.label) } : {}), ids: a.choices })
      } else if (r?.do === "pick" && choices?.includes(r.choice)) {
        const a = await (over?.door ?? door)({ messages: talk.slice(0, -1), product: did.at(-1).ids.find((x) => x.label === r.choice).id, visit: id })
        talk.push({ who: "agent", text: a.say })
        did.push({ did: "pick", choice: r.choice, answer: clip(a.say, 500) })
      } else if (r?.do === "order" && basket.length) {
        const o = over ? { ok: true } : await shop.order(basket, { id: c.id, name: c.name.split(",")[0] })
        if (o.ok) { did.push({ did: "order", items: basket, total: total() }); if (!over) act({ visit: id, lines: basket.length }); ended = "ordered" }
        else did.push({ did: "note", note: `The order did not go through: ${clip(o.why, 120)}.` })
      } else if (r?.do === "leave") { thought = clip(r.thought, 240); ended = "left" }
      else did.push({ did: "note", note: "That was not possible. Choose one of the things you can do." })
    }
    return {
      id, customer: c.id, at, made_up: true, situation: c.situation, shelf: products.map((p) => p.title),
      did: did.filter((d) => d.did !== "note" || d.note.startsWith("The order")).map(({ ids, ...d }) => d), ended: ended ?? "left", basket, ...(thought ? { thought } : {}),
    }
  }

  return {
    due: () => due().map((c) => c.id),
    visits: () => state.visits,
    list: () => list,
    /** What the opportunity agent may see: what the shop could see. Not who it was, not the situation, not the thought on leaving. */
    traces: () => (on() ? state.visits : []).map(({ id, at, made_up, shelf, did, ended, basket }) => ({ id, at, made_up, shelf, did, ended, basket })),
    /** A customer tries a helper. What they do there is not kept here: the opportunity agent reads no visit to a helper. */
    tryOut: (id, over) => visit(list.find((c) => c.id === id), over),
    /** One customer comes, when one is due. Resolves to the visit, or null. */
    async round() {
      if (busy || unreadable || stopped() || !on()) return null
      const [c] = due()
      if (!c) return null
      busy = true
      const was = state.turns[c.id], same = was?.print === print(c)
      // Written down before it starts: a restart halfway does not let the same customer order again at once.
      turn(c.id, { at: now().toISOString(), print: print(c), done: false, tries: (same && !was.done && was.tries < TRIES ? was.tries : 0) + 1 })
      try {
        const v = await visit(c)
        state.visits = [...state.visits, v].slice(-KEEP)
        turn(c.id, { done: true, tries: 0 })
        return v
      } catch (error) {
        // No model, today's limit or the stop button is not the customer's fault, and counts as no try.
        if (error?.stopped || error?.limit || error?.unavailable) turn(c.id, { tries: 0 })
        else log(`A made-up customer could not finish the visit: ${clip(error?.message ?? error, 120)}`)
        return null
      } finally { busy = false }
    },
  }
}
