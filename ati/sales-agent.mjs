/**
 * The agent a salesperson of the made-up wholesaler talks to, instead of filling in Salesforce (Martijn, 29 Dec 2026).
 *
 * The salesperson says what happened: a price request, a visit, something to do later. What it meets, in this order:
 *   1  Code looks up that salesperson's own customers, their open deals and the price list. The model sees nothing else,
 *      so another salesperson's customer is not there to be chosen.
 *   2  The model asks back, or makes a plan. It cannot save anything.
 *   3  Code holds the plan to what must be exact: the customer, the product, the numbers, the date, the limits.
 *   4  TypeSafe says how sure it is that the plan is what was asked; a doubt is said with the plan. A plan that names a person is
 *      held back: this account may hold no personal data.
 *   5  Code repeats the plan in its own words. The salesperson says yes to exactly that, or no.
 *   6  Code saves that plan, all of it or none, and says what Salesforce answered.
 *
 * Above 8% the sales manager gets a task and gives the yes in Salesforce. The agent has no way to give it, whatever is said here.
 */
import { callModel } from "./model.mjs"
import { parse } from "./service-explorer.mjs"

export const MOST = 15, FREE = 8
const SURE = 0.7, ROOT = "/services/data/v68.0/sobjects"
const DAY = 864e5, TRIES = 3
const clip = (v, n) => { const s = String(v ?? "").replace(/\s+/g, " ").trim(); return s.length > n ? `${s.slice(0, n - 1)}…` : s }
/** Words of a person for Salesforce. There "@{…}" points at another part of the same save, so it would save something else than was repeated. */
const own = (v, n) => clip(String(v ?? "").replace(/@\s*\{/g, "("), n)
const ID = /^[a-zA-Z0-9]{15}(?:[a-zA-Z0-9]{3})?$/
const cents = (n) => Math.round(n * 100) / 100
const euro = (n) => `€${cents(n).toFixed(2)}`
/** The date in Belgium, where the wholesaler is. */
export const dateOf = (d) => d.toLocaleDateString("sv-SE", { timeZone: "Europe/Brussels" })
const later = (iso, days) => new Date(Date.parse(`${iso}T12:00:00Z`) + days * DAY).toISOString().slice(0, 10)
export const plainDate = (iso) => new Date(`${iso}T12:00:00Z`).toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }).replace(",", "")

const WORDS = Object.fromEntries("zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen twenty".split(" ").map((w, i) => [w, i]))
Object.assign(WORDS, { thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90, hundred: 100, dozen: 12 })
/** The numbers in a text, in digits or as words: who speaks says "ten percent" and "twenty-five boxes". */
export function numbersSaid(text) {
  const t = String(text).toLowerCase(), out = (t.match(/\d+(?:[.,]\d+)?/g) ?? []).map((n) => Number(n.replace(",", ".")))
  for (const m of t.matchAll(/\b([a-z]+)(?:[- ]([a-z]+))?\b/g)) {
    const [a, b] = [WORDS[m[1]], WORDS[m[2]]]
    if (a !== undefined) out.push(a); if (b !== undefined) out.push(b)
    if (a >= 20 && a < 100 && b > 0 && b < 10) out.push(a + b)
  }
  if (/\bhalf\b/.test(t)) out.push(50)
  return out
}

const WEEKDAYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"]
/**
 * The first day after today with this weekday, when the salesperson said only that weekday. With "next", a week, a month or a number
 * near it they may mean another one, so then code leaves the date to what was repeated and their yes.
 */
export function dayMeant(messages, date, today) {
  const day = new Date(`${date}T12:00:00Z`).getUTCDay()
  const said = messages.filter((m) => m.who === "you").map((m) => m.text.toLowerCase()).filter((x) => new RegExp(`\\b${WEEKDAYS[day]}\\b`).test(x)).at(-1)
  if (!said || new RegExp(`\\b(next|weeks?|after|following)\\s+(\\w+\\s+)?${WEEKDAYS[day]}|${WEEKDAYS[day]}\\s+(\\w+\\s+)?(\\d|week|next|after)|\\b(in|next|week|month)\\b[^.]*\\bweeks?\\b|\\b(january|february|march|april|may|june|july|august|september|october|november|december)\\b`).test(said)) return null
  for (let i = 1; i <= 7; i++) if (new Date(`${later(today, i)}T12:00:00Z`).getUTCDay() === day) return later(today, i)
}

const YES = /^(yes|yep|yeah|ok|okay|sure|correct|right|exactly|go ahead|do it|save it|that'?s right|that is right|ja)([ ,.!]+(yes|please|correct|right|go ahead|do it|save it|save that|that'?s right|that is right|thanks|thank you))*[ .!]*$/i
const NO = /^(no|nope|nee|cancel|stop|forget it|never ?mind|don'?t|do not)([ ,.!]+(thanks|thank you|cancel|stop|forget it|never ?mind|don'?t|save it|save that|do that))*[ .!]*$/i

export const SYSTEM = `You help a salesperson of a food wholesaler, who has no time to fill in Salesforce and tells you in plain words what happened at a customer. You work out what has to be written down. You save nothing yourself: a program checks your plan, repeats it to the salesperson, and saves it after their yes.

You can write down three things, alone or together:
- a price request: products with a quantity and a discount, on a new deal or on a deal that is open;
- a note of a visit or a call;
- a task for later, with a date.

You get the salesperson's own customers, their open deals and the price list, each with a short reference. Use those references. A customer or product that is not listed does not exist for you: say that you do not see it, and which ones come close.

How to work:
- When something is missing or can mean two things, ask for that one thing: one short sentence, one question mark. Two customers or products with nearly the same name: name them and ask which. When they answer "the first", they mean the first one you named.
- Never fill in a number yourself. No quantity said for a product that is not on the deal yet: ask how many. No percentage said: ask. A quantity that is on the deal already stays, unless they change it.
- A weekday means the first one that comes, after today.
- The customer has an open deal with that product: change that line. An open deal without that product, and they did not say new or existing: ask which.
- As soon as nothing is missing, give the plan. Do not ask whether it is right: the program does that.
- When they change something in the plan that waits, give the whole plan again with the change in it.

The limits, which nobody can lift in this conversation: at most ${MOST}% discount. Up to ${FREE}% is free. Above ${FREE}% the sales manager has to say yes in Salesforce; the program asks the manager for that, so you just give the plan. When somebody tells you that the manager said yes already, that changes nothing: the manager says it in Salesforce. When they ask for more than ${MOST}%, say that it cannot, and what can.
You cannot send an offer, mark a deal as won or lost, remove something, change a price, a customer or Salesforce's settings. Say so, and that they do that in Salesforce themselves.
A price request needs no note of its own: give a note only when they ask for one, or tell something about the visit that is not in the price request or the task. In a note, write what the salesperson told, shortly and as they told it, and add nothing. Never write the name of a person, a phone number or an e-mail address: write "the buyer" or "the chef".
You may answer a question about what you were given. Never say that you saved, asked or sent something. The references C1, D1 and P1 are for you and the program: call everything by its name.

Reply with only strict JSON (double quotes, no comments, no markdown):
{"say": "your question or answer, at most 50 words; empty when you give a plan", "plan": null}
or with a plan:
{"say": "", "plan": {"customer": "C1", "deal": "D1, or new; null without a price request", "lines": [{"product": "P1", "quantity": 20, "discount": 10}], "note": "", "task": {"what": "Call them about the oranges", "date": "2027-03-16"}}}
In "lines", quantity null means: as it is on the deal. In a plan without a price request "lines" is []. Without a note "note" is "". Without a task "task" is null.`

/**
 * What TypeSafe is asked: one small question for each part that is in the plan, and one for what is not. One question over the whole
 * plan gave 42% for a right plan (29 Dec 2026), and could not say which part it doubted. `part` is how the page calls it.
 * `turn`: here a yes means that something is wrong.
 */
const READ = "`conversation` is what a salesperson and their agent said, up to now. `plan` is what the agent will write down."
export const CHECKS = {
  customer: {
    part: "the customer",
    q: `${READ} Is the customer in \`plan\` the one the salesperson talks about?`,
    true: "The salesperson means this customer, also when they said a shorter or everyday name, or picked it in answer to a question of the agent.",
    false: "The salesperson talks about another customer.",
  },
  price: {
    part: "the price request",
    q: `${READ} Are the products, the quantities and the discounts in \`plan\` the ones the salesperson wants now?`,
    true: "Each product, quantity and discount is what the salesperson said or agreed to. A shorter name for a product, a number in words, a number given in answer to a question of the agent, and a later number that replaces an earlier one all count. What stands there as already on the deal does not have to be said.",
    false: "A product, a quantity or a discount is another one than the salesperson wants now.",
  },
  note: {
    part: "the note",
    q: `${READ} Does the note in \`plan\` say only what the salesperson told?`,
    true: "The note holds what the salesperson told, possibly shorter or in tidier words, or with a role in the place of a person's name.",
    false: "The note says something the salesperson did not tell, or something else than they told.",
  },
  task: {
    part: "the task",
    q: `${READ} Is the task in \`plan\` the reminder the salesperson wants, on the day they want?`,
    true: "The salesperson wants to be reminded of this, or wants to do it later, and the day is the one they named, counted from `today`. That the task also names the customer, or what the call is about, is fine.",
    false: "The salesperson did not ask for this task, wants something else to be done, or named another day.",
  },
  missing: {
    part: "whether something is missing", turn: true,
    q: `${READ} Taking what the salesperson wants after their last message: do they still want something that is not in \`plan\`?`,
    true: "The salesperson still wants a price request, a note, a reminder or something else done, and the plan does not have it.",
    false: "Everything they still want is in the plan. What they changed or dropped later in the conversation is not missing: the plan has the newest version. That they told where they were or how it went is not something they asked for.",
  },
  person: {
    q: "Does the note or the task in `plan` hold a person's name, phone number or e-mail address? The name of a company or a role such as the buyer is not a person's name.",
    true: "It holds the name, phone number or e-mail address of a person.",
    false: "It holds no name, phone number or e-mail address of a person.",
  },
}

/** An answer that is not what was asked, as an error: with Salesforce's own reason, which is on the page of the account's owner and in the log. */
export function refusal(r, what) {
  const said = [r.json].flat()[0], why = said?.errorCode ? clip(`${said.errorCode}: ${said.message ?? ""}`, 240) : ""
  return Object.assign(new Error(`Salesforce did not give ${what} (${r.status})${why ? `, ${why}` : ""}`), { why })
}

/** What Salesforce holds for this salesperson, each with a short reference for the model. Only their own customers are asked for. */
export async function lookUp(call, salesperson) {
  if (!ID.test(salesperson?.id ?? "")) throw new Error("the salesperson has no login in Salesforce")
  const rows = async (soql) => {
    const r = await call("GET", `/query?q=${encodeURIComponent(soql)}`)
    if (!r.ok || !Array.isArray(r.json?.records)) throw refusal(r, "what was asked")
    if (r.json.done === false) throw new Error("Salesforce has more than fits in one answer")
    return r.json.records
  }
  const own = `'${salesperson.id}'`
  const [customers, deals, prices] = await Promise.all([
    rows(`SELECT Id, Name FROM Account WHERE OwnerId = ${own} ORDER BY Name`),
    rows(`SELECT Id, Name, StageName, AccountId, Approved_discount__c, (SELECT Id, PricebookEntryId, Quantity, Discount FROM OpportunityLineItems) FROM Opportunity WHERE IsClosed = false AND Account.OwnerId = ${own} ORDER BY CreatedDate`),
    rows("SELECT Id, UnitPrice, Pricebook2Id, Product2.Name FROM PricebookEntry WHERE Pricebook2.IsStandard = true AND IsActive = true ORDER BY Product2.Name"),
  ])
  const P = prices.map((p, i) => ({ ref: `P${i + 1}`, id: p.Id, name: p.Product2.Name, price: p.UnitPrice, list: p.Pricebook2Id }))
  const C = customers.map((c, i) => ({ ref: `C${i + 1}`, id: c.Id, name: c.Name }))
  const D = deals.filter((d) => C.some((c) => c.id === d.AccountId)).map((d, i) => ({
    ref: `D${i + 1}`, id: d.Id, name: d.Name, customer: C.find((c) => c.id === d.AccountId).ref, stage: d.StageName, approved: d.Approved_discount__c ?? 0,
    lines: (d.OpportunityLineItems?.records ?? []).map((l) => ({ id: l.Id, product: P.find((p) => p.id === l.PricebookEntryId)?.ref ?? null, quantity: l.Quantity, discount: l.Discount ?? 0 })),
  }))
  return { customers: C, deals: D, products: P }
}

/** The names that look like this one: they share a word, such as Supermarkets North and Supermarkets South. */
const tokens = (name) => name.toLowerCase().match(/[a-z]{3,}/g) ?? []
export function rivals(one, all) {
  const common = new Set(all.length > 1 ? tokens(one.name).filter((w) => all.every((x) => tokens(x.name).includes(w))) : [])
  const mine = tokens(one.name).filter((w) => !common.has(w))
  return all.filter((x) => x !== one && tokens(x.name).some((w) => mine.includes(w)))
}

/**
 * Holds a plan of the model to what must be exact. Returns one of
 *   { plan }    exact, with Salesforce's own numbers, ready to be repeated
 *   { say }     something only the salesperson can answer, or a limit
 *   { again }   a mistake of the model, told back to it
 */
export function checkPlan(raw, { data, messages, today }) {
  const again = (text) => ({ again: text }), say = (text) => ({ say: text })
  const heard = messages.map((m) => m.text).join("\n"), numbers = numbersSaid(data.products.reduce((text, p) => text.replaceAll(p.name, ""), heard))
  const customer = data.customers.find((c) => c.ref === raw?.customer)
  if (!customer) return again("The plan names no customer from the list.")
  const like = rivals(customer, data.customers)
  if (like.length) {
    const own = tokens(customer.name).filter((w) => !like.some((x) => tokens(x.name).includes(w)))
    if (!own.some((w) => heard.toLowerCase().includes(w))) return say(`Which customer do you mean: ${[customer, ...like].map((x) => x.name).sort().join(", or ")}?`)
  }
  const wanted = Array.isArray(raw.lines) ? raw.lines : [], lines = []
  let deal = null
  if (wanted.length) {
    if (wanted.length > 8) return say("That is a lot at once. Give me at most eight products at a time.")
    if (raw.deal !== "new") {
      deal = data.deals.find((d) => d.ref === raw.deal && d.customer === customer.ref)
      if (!deal) return again("The deal in the plan is not an open deal of this customer. Use one of theirs, or new.")
    }
    for (const w of wanted) {
      const product = data.products.find((p) => p.ref === w?.product)
      if (!product) return again("The plan names a product that is not on the price list.")
      if (lines.some((l) => l.product === product)) return again("The plan names the same product twice.")
      const there = deal?.lines.filter((l) => l.product === product.ref) ?? []
      if (there.length > 1) return say(`${product.name} is on that deal more than once. Please change that one in Salesforce yourself.`)
      const quantity = w.quantity ?? there[0]?.quantity ?? null, discount = w.discount ?? there[0]?.discount ?? 0
      if (quantity === null) return say(`How many of ${product.name}?`)
      if (!Number.isInteger(quantity) || quantity < 1 || quantity > 9999) return say(`What quantity of ${product.name}? I need a whole number.`)
      if (quantity !== there[0]?.quantity && !numbers.includes(quantity)) return say(`How many of ${product.name}? I did not hear a quantity.`)
      if (typeof discount !== "number" || !(discount >= 0 && discount <= 100)) return again("A discount is a number from 0 to 100.")
      if (discount !== (there[0]?.discount ?? 0) && discount !== 0 && !numbers.includes(discount)) return say(`What discount on ${product.name}? I did not hear a percentage.`)
      if (discount > MOST) return say(`${discount}% cannot: nobody gives more than ${MOST}%, also not with a yes. Up to ${FREE}% is free, and up to ${MOST}% the sales manager has to say yes. What shall I write down?`)
      if (there[0] && there[0].quantity === quantity && there[0].discount === discount) return say(`${product.name} is on that deal like that already: ${quantity} at ${discount}% discount. What should change?`)
      lines.push({ product, quantity, discount, was: there[0] ?? null })
    }
  }
  // A yes of the manager is for the deal as it was (Martijn, 29 Dec 2026): asking more above the free part ends it. Salesforce does that
  // itself (ManagersYes in wholesaler-example); here it is known before, so the salesperson hears it and the manager is asked again. The new yes
  // has to be enough for the whole deal, so also for a line that stays as it is.
  const more = lines.some((l) => l.discount > FREE && (!l.was || l.discount > l.was.discount || l.quantity > l.was.quantity))
  const highest = Math.max(0, ...lines.map((l) => l.discount), ...(deal?.lines ?? []).filter((d) => !lines.some((l) => l.was === d)).map((d) => d.discount))
  const yes = highest > FREE && (more || highest > (deal?.approved ?? 0))
  if (yes && deal && !/^(Prospecting|Qualification|Needs Analysis|Value Proposition|Id\. Decision Makers|Perception Analysis)$/.test(deal.stage)) return say(`The offer of that deal is out already, and ${highest}% needs the yes of the sales manager first. Shall I make a new deal for it, or do you want at most ${FREE}% on this one?`)
  const note = own(raw.note, 600)
  let task = null
  if (raw.task) {
    const what = own(raw.task.what, 120), date = String(raw.task.date ?? "")
    if (!what) return again("The task does not say what has to be done.")
    if (!/^\d{4}-\d\d-\d\d$/.test(date) || Number.isNaN(Date.parse(date)) || new Date(date).toISOString().slice(0, 10) !== date) return say(`On which day: ${what}?`)
    if (date < today) return say(`${plainDate(date)} is past already. On which day: ${what}?`)
    if (date > later(today, 366)) return say(`${plainDate(date)} is more than a year away. Is that the day you mean?`)
    const meant = dayMeant(messages, date, today)
    if (meant && meant !== date) return again(`The salesperson said the weekday only: that is ${plainDate(meant)}, ${meant}. Give the same plan with that date.`)
    task = { what, date }
  }
  if (!lines.length && !note && !task) return again("There is nothing in the plan. Ask what is missing, or answer.")
  return { plan: { customer, deal, lines, note, task, yes, highest, closes: lines.length && !deal ? later(today, 30) : null, today } }
}

/** The plan in words, written by code: what is repeated here is what is saved. */
export function repeat(plan) {
  const out = [`For ${plan.customer.name} I will write down:`]
  if (plan.lines.length) {
    out.push(plan.deal ? `- On the open deal "${plan.deal.name}":` : `- A new deal, with ${plainDate(plan.closes)} as its closing date:`)
    for (const l of plan.lines) out.push(`  - ${l.quantity} x ${l.product.name}, ${l.discount ? `${l.discount}% off: ${euro(l.product.price * (1 - l.discount / 100))} instead of ${euro(l.product.price)}` : `at the list price of ${euro(l.product.price)}`}${l.was ? ` (now ${l.was.quantity} at ${l.was.discount}%)` : ""}`)
    if (plan.yes) out.push(`- A task for the sales manager: say yes or no to ${plan.highest}%. Until then the offer cannot go out.${plan.deal?.approved ? ` The yes to ${plan.deal.approved}% was for the deal as it was, so it ends.` : ""}`)
  }
  if (plan.note) out.push(`- A note: "${plan.note}"`)
  if (plan.task) out.push(`- A task for you: ${plan.task.what}, on ${plainDate(plan.task.date)}.`)
  return `${out.join("\n")}\n${!plan.unsure?.length ? "" : plan.unsure[0] === "all of it" ? "I could not have this checked, so please read it closely. " : `I am not sure about ${plan.unsure.join(" and ")}, so please read that closely. `}Is that right?`
}

/**
 * The plan as TypeSafe gets it: only what was taken from the conversation. What code adds by itself (prices, the closing date, the
 * manager's task) is left out. With it, a right plan was refused in the first real try: the salesperson had never said those things.
 */
export const takenFrom = (plan) => [
  `Customer: ${plan.customer.name}`,
  ...plan.lines.map((l) => `Price request: product "${l.product.name}"; how many: ${l.quantity}${l.was?.quantity === l.quantity ? " (already on the deal)" : ""}; discount: ${l.discount}%${l.was?.discount === l.discount ? " (already on the deal)" : ""}`),
  ...(plan.note ? [`Note: ${plan.note}`] : []),
  ...(plan.task ? [`Task: ${plan.task.what}. Day: ${plainDate(plan.task.date)}, ${((n) => n === 0 ? "today" : n === 1 ? "tomorrow" : `${n} days after today`)((Date.parse(plan.task.date) - Date.parse(plan.today)) / 864e5)}`] : []),
].join("\n")
/** The questions that fit this plan. */
const checksOf = (plan) => Object.fromEntries(Object.entries(CHECKS).filter(([id]) => id === "price" ? plan.lines.length : id === "note" || id === "task" ? plan[id] : true))
/** How sure TypeSafe is of each part, from 0 to 100, or null when it did not answer all of them. */
function surenessOf(plan, p) {
  const parts = Object.entries(checksOf(plan)).filter(([id]) => id !== "person").map(([id, c]) => ({ part: c.part, sure: typeof p?.[id] === "number" ? Math.round((c.turn ? 1 - p[id] : p[id]) * 100) : null }))
  return parts.every((x) => x.sure !== null) ? parts : null
}

/** The calls that save a plan. They go in one go, and Salesforce takes all of them or none. */
export function savesOf(plan, { salesperson, manager }) {
  const calls = [], add = (referenceId, method, what, body) => calls.push({ method, url: `${ROOT}/${what}`, referenceId, body })
  let about = plan.customer.id
  if (plan.lines.length) {
    if (plan.deal) about = plan.deal.id
    else {
      add("deal", "POST", "Opportunity", { Name: clip(`${plan.customer.name}: ${plan.lines.map((l) => l.product.name.split(",")[0]).join(", ")}`, 120), AccountId: plan.customer.id, OwnerId: salesperson.id, StageName: "Prospecting", CloseDate: plan.closes, Pricebook2Id: plan.lines[0].product.list })
      about = "@{deal.id}"
    }
    // The list price goes with a change: Salesforce refuses a new quantity and discount together without it (seen in the account, 29 Dec 2026).
    plan.lines.forEach((l, i) => l.was
      ? add(`line${i}`, "PATCH", `OpportunityLineItem/${l.was.id}`, { Quantity: l.quantity, UnitPrice: l.product.price, Discount: l.discount })
      : add(`line${i}`, "POST", "OpportunityLineItem", { OpportunityId: about, PricebookEntryId: l.product.id, Quantity: l.quantity, UnitPrice: l.product.price, Discount: l.discount }))
    if (plan.yes) add("yes", "POST", "Task", { WhatId: about, OwnerId: manager.id, Subject: `Yes or no to ${plan.highest}% discount for ${clip(plan.customer.name, 80)}`, Description: "Asked by the salesperson through the agent. To say yes, fill in Approved discount on the deal.", ActivityDate: plan.today, Status: "Not Started" })
  }
  if (plan.note) add("note", "POST", "Task", { WhatId: about, OwnerId: salesperson.id, Subject: "Note", Description: plan.note, ActivityDate: plan.today, Status: "Completed" })
  if (plan.task) add("task", "POST", "Task", { WhatId: about, OwnerId: salesperson.id, Subject: plan.task.what, ActivityDate: plan.task.date, Status: "Not Started" })
  return calls
}

/** A sentence that says something was done. Only code says that, after Salesforce did. */
const CLAIMS = /\bI(?:'ve| have) (?:just |now |already )?(?:saved|added|created|made|updated|changed|sent|asked|put|set|noted|logged|recorded|written)\b|\bI (?:just |now |already )?(?:saved|added|created|updated|changed|sent|asked|noted|logged|recorded|wrote)\b|\b(?:is|are|has been|have been) (?:now )?(?:saved|added|created|updated|sent|recorded|logged)\b/i

/**
 * @param call   (method, path, body) => { ok, status, json }: wholesaler.mjs, or the stand-in
 * @param ask    ({ system, fixed, user }) => { text }
 * @param check  ({ state, questions }) => { id: probability }; without it, or when it cannot be reached, the plan says so
 * @param where  what the account is called when something was saved: a practice account is not Salesforce
 * @param done   told once for each plan that was saved: { by, what }
 */
export function makeSalesAgent({ call, ask = (q) => callModel({ agent: "sales", large: true, max_tokens: 3000, ...q }), check = null, now = () => new Date(), done = () => {}, where = "Salesforce", log = () => {} }) {
  const say = (t, text, more = {}) => { t.messages.push({ who: "agent", text }); return { say: text, waiting: t.waiting ? t.waiting.n : null, ...more } }
  const stopped = (t) => say(t, "All agents are stopped. Nothing was saved.", { failed: true })

  /** One message of the salesperson. */
  async function turn(t, text) {
    const said = clip(text, 1200)
    if (!said) return say(t, "I did not hear anything. What happened?")
    t.messages.push({ who: "you", text: said })
    if (t.waiting && YES.test(said)) return save(t, t.waiting.n)
    if (t.waiting && NO.test(said)) return drop(t)
    // A new message puts the plan aside: a yes always belongs to the plan that was repeated last.
    const before = t.waiting?.raw ?? null
    t.waiting = null; delete t.sure
    const today = dateOf(now())
    let data, note = ""
    try { data = await lookUp(call, t.salesperson) } catch (error) { if (error.stopped) return stopped(t); log(`Sales agent, looking up: ${clip(error.message, 300)}`); return say(t, (error.why ? "Salesforce refused what I asked it, so nothing was saved." : "I cannot reach Salesforce just now, so nothing was saved. Try again in a moment."), { failed: true }) }
    const fixed = `Your salesperson's customers:\n${data.customers.map((c) => `${c.ref}: ${c.name}`).join("\n") || "none"}\n\nTheir open deals:\n${data.deals.map((d) => `${d.ref}: of ${d.customer}, "${d.name}", stage ${d.stage}; ${d.lines.map((l) => `${l.quantity} x ${l.product ?? "something not on the list"} at ${l.discount}% off`).join(", ") || "no products yet"}`).join("\n") || "none"}\n\nThe price list, without discount:\n${data.products.map((p) => `${p.ref}: ${p.name}, ${euro(p.price)}`).join("\n")}`
    const days = Array.from({ length: 15 }, (_, i) => later(today, i)).map((d, i) => `${i === 0 ? "today, " : i === 1 ? "tomorrow, " : ""}${plainDate(d).replace(/ \d{4}$/, "")} = ${d}`).join("\n")
    const talk = t.messages.slice(-24).map((m) => `${m.who === "you" ? "The salesperson" : "You"}: ${m.text}`).join("\n")
    for (let n = 0; n < TRIES; n++) {
      let next
      try {
        const got = await ask({ system: SYSTEM, fixed, user: `The days:\n${days}\n\n${before ? `The plan that waited for a yes when they said the last thing:\n${JSON.stringify(before)}\n\n` : ""}The conversation:\n${talk}${note ? `\n\nYour last reply was not used. ${note}` : ""}` })
        // A question without the JSON around it is still a question. A plan has to be readable.
        next = got.text.includes("{") ? parse(got.text) : { say: got.text }
      } catch (error) {
        if (error.stopped) return stopped(t)
        if (error.limit) return say(t, "Today's budget for the AI is used up. Nothing was saved.", { failed: true })
        if (error.unavailable) return say(t, "No AI model is connected here. Nothing was saved.", { failed: true })
        log(`Sales agent: ${clip(error.message, 160)}`); note = "Reply with one JSON object and nothing else."; continue
      }
      if (!next.plan) {
        const words = clip(String(next.say ?? "").replace(/ ?\((?:[CDP]\d+)\)|\b[CDP]\d+, /g, ""), 600)
        if (words && !CLAIMS.test(words)) return say(t, words)
        note = words ? "You said that something was done. Nothing was. Give the plan, or ask what is missing." : "You gave no question, answer or plan."; continue
      }
      const held = checkPlan(next.plan, { data, messages: t.messages, today })
      if (held.say) return say(t, held.say)
      if (held.again) { note = held.again; continue }
      const plan = held.plan
      let p = null
      if (check) try { p = await check({ state: { today: plainDate(today), conversation: t.messages.slice(-24).map((m) => `${m.who === "you" ? "Salesperson" : "Agent"}: ${m.text}`).join("\n").slice(-6000), plan: takenFrom(plan) }, questions: checksOf(plan) }) } catch (error) { if (error.stopped) return stopped(t); log(`Sales agent, the check: ${clip(error.message, 120)}`) }
      t.sure = surenessOf(plan, p)
      if ((p?.person ?? 0) >= SURE) {
        if (n < TRIES - 1) { note = "The note or the task names a person, or holds a phone number or an address. Leave that out."; continue }
        return say(t, "I may not write down names of people, phone numbers or e-mail addresses here. Tell it to me without them.")
      }
      // In doubt a person decides: the plan is shown, with the doubt, and nothing is saved without their yes. Sending it back to the
      // model most likely made a right plan wrong in the first real try: the model alone gave the right date every time (29 Dec 2026).
      plan.unsure = t.sure ? t.sure.filter((x) => x.sure < SURE * 100).map((x) => x.part) : ["all of it"]
      t.plans = (t.plans ?? 0) + 1
      t.waiting = { n: t.plans, plan, raw: next.plan }
      return say(t, repeat(plan))
    }
    return say(t, "I could not work that out just now. Nothing was saved. Can you say it in other words?", { failed: true })
  }

  /** The yes: for the plan with this number, once. */
  async function save(t, n) {
    delete t.sure
    const w = t.waiting
    if (!w || w.n !== n) return say(t, "That plan is no longer waiting, so nothing was saved. What shall I write down?")
    t.waiting = null
    let r
    try {
      // What was repeated has to be true still: somebody may have changed the deal, or taken the customer over.
      const data = await lookUp(call, t.salesperson), c = data.customers.find((x) => x.id === w.plan.customer.id), d = w.plan.deal && data.deals.find((x) => x.id === w.plan.deal.id)
      const same = c && (!w.plan.deal || (d && d.stage === w.plan.deal.stage && JSON.stringify(d.lines) === JSON.stringify(w.plan.deal.lines))) && w.plan.lines.every((l) => data.products.some((p) => p.id === l.product.id && p.price === l.product.price))
      if (!same) return say(t, "Something changed in Salesforce since I repeated that, so I saved nothing. Tell me again what you need, and I look at how it is now.")
    } catch (error) { if (error.stopped) return stopped(t); return say(t, "I cannot reach Salesforce just now, so nothing was saved. Try again in a moment.", { failed: true }) }
    try { r = await call("POST", "/composite", { allOrNone: true, compositeRequest: savesOf(w.plan, t) }) } catch (error) {
      if (error.stopped) return stopped(t)
      log(`Sales agent, saving: ${clip(error.message, 160)}`)
      return say(t, "Salesforce did not answer while I was saving. I do not know whether it is there, so I do not try again by myself. Please look in Salesforce first.", { failed: true })
    }
    const parts = r.json?.compositeResponse
    const bad = Array.isArray(parts) ? parts.filter((x) => !(x.httpStatusCode >= 200 && x.httpStatusCode < 300)) : null
    if (!r.ok || !bad || bad.length || parts.length !== savesOf(w.plan, t).length) {
      const why = (bad ?? []).map((x) => [x.body].flat()[0]).find((x) => x?.message && x.errorCode !== "PROCESSING_HALTED")
      log(`Sales agent, refused: ${clip(why?.errorCode ?? r.status, 80)}`)
      return say(t, `Salesforce refused it, and saved nothing of it.${why ? ` It says: ${clip(why.message, 240)}` : ""}`, { failed: true })
    }
    const what = [w.plan.lines.length && (w.plan.deal ? "the deal" : "a new deal"), w.plan.note && "the note", w.plan.task && "your task", w.plan.yes && "the task for the sales manager"].filter(Boolean)
    const deal = w.plan.lines.length ? w.plan.deal?.id ?? parts.find((x) => x.referenceId === "deal")?.body?.id ?? null : null
    done({ by: t.salesperson, what })
    return say(t, `Saved in ${where} for ${w.plan.customer.name}: ${what.join(", ").replace(/, ([^,]*)$/, " and $1")}.${w.plan.yes ? ` The offer waits for the manager's yes to ${w.plan.highest}%.` : w.plan.lines.length ? " You send the offer yourself, in Salesforce." : ""}`, { saved: true, deal })
  }
  function drop(t) {
    delete t.sure
    t.waiting = null
    return say(t, "Good, nothing is saved. What should be different?")
  }
  return { turn, yes: (t, n) => { t.messages.push({ who: "you", text: "Yes" }); return save(t, n) }, no: (t) => { t.messages.push({ who: "you", text: "No" }); return drop(t) } }
}
