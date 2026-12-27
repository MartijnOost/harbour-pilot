/**
 * Doubt goes to a person, and the person only has to choose.
 *
 * When the judge is not sure about a request, the request waits for a person in the team that owns the
 * service. That person gets a mail with what was asked, why it is in doubt, and what the AI advises,
 * already drafted. There are three things to do with it, and no more:
 *
 *   send on      The request goes back into the service, reworded. It passes every check again.
 *   answer       The one who asked gets a message: a refusal or a question.
 *   ticket       It goes to the team's backlog.
 *
 * Each choice in the mail is a link to a page that shows the draft. Nothing happens until the person
 * presses the button there, so a mail scanner that opens a link changes nothing.
 *
 * The model drafts, and code holds what must be exact: a reworded request may hold no number that the
 * original did not hold. The link carries a key of its own. Whoever has the mail can act on it once.
 */
import { randomBytes } from "node:crypto"
import { judgeCalls, weighCalls } from "./translate.mjs"
import { readFileSync, writeFileSync, existsSync } from "node:fs"
import { callModel } from "./model.mjs"

const clip = (v, n) => String(v ?? "").replace(/\s+/g, " ").trim().slice(0, n)
const KEEP = 500

export const LABELS = {
  "send-on": "Send it on, reworded", answer: "Answer the one who asked", ticket: "Make it a ticket",
  "will-add": "We will add it", "will-not": "We will not", ask: "Ask them something",
  "do-it": "Make the change",
}
export const HELP = {
  "send-on": "It goes back into the service and passes every check again.", answer: "This goes to the one who asked.", ticket: "This goes to the team's backlog.",
  "will-add": "The one who asked hears that it will be added.", "will-not": "The one who asked hears that it will not, with this reason.", ask: "This question goes to the one who asked.",
  "do-it": "The prepared change is made in the shop at once, with your team's own rights. This line goes on the ticket.",
}
const FORMAT = `Then advise one of them in "advice" and say why in one short sentence.

Reply with only strict JSON (double quotes, no comments, no markdown):
{"texts": {"<choice>": "the draft for that choice"}, "advice": "<choice>", "why": "..."}`

/**
 * The kinds of mail a person gets, each with its own choices. A model picks none of them: it drafts
 * the text for each choice that code knows how to carry out, and advises one.
 */
export const KINDS = {
  doubt: {
    actions: ["send-on", "answer", "ticket"],
    why: "Why it is with you",
    system: `A request to a product team's service could not be decided: the check was not sure. A person on the team will choose what happens. You prepare that choice. You decide nothing.

You get \`request\`, \`asked_by\` and \`doubt\` (why the check was not sure).

Draft a text for each of the three choices, in plain words:
- "send-on": the request as it could go back into the service, clear enough to be checked. Keep what was asked. Add no number, name, product or date that the request does not hold. If you cannot make it clearer, repeat it.
- "answer": a short message to the one who asked: a question when something is missing, otherwise a plain no with the reason from \`doubt\`.
- "ticket": one sentence for the team's backlog saying what is asked for.
${FORMAT}`,
  },
  catalogue: {
    actions: ["will-add", "will-not", "ask"],
    why: "Why it is with you",
    system: `Someone asked that a shop start selling a product. The team that decides what the shop sells will choose what happens. You prepare that choice. You decide nothing.

You get \`request\`, \`asked_by\` and \`doubt\` (why this came to the team).

Draft a text for each of the three choices, in plain words, as a short message to the one who asked, one or two sentences. Promise nothing: no date, and no later message. Add no number or name that the request does not hold.
- "will-add": that the team will add it.
- "will-not": that the team will not, in one neutral sentence. Give no reason of your own.
- "ask": the one question the team would most likely need answered first.

Also give "product": the name of the product they want sold, in the request's own words. Leave it empty when the request names none.

Reply with only strict JSON (double quotes, no comments, no markdown):
{"texts": {"<choice>": "the draft for that choice"}, "product": "..."}`,
  },
}
// A change to the shop's data that an agent prepared and code checked (catalogue-change.mjs). No model drafts
// anything here: the choices are fixed, and a yes carries out exactly the steps the mail shows.
KINDS.change = { actions: ["do-it", "will-not", "ask"], why: "Why it is with you" }
export const SYSTEM = KINDS.doubt.system

const numbers = (t) => new Set(String(t).match(/\d+(?:[.,]\d+)?/g) ?? [])

/** The model's drafts, with what must be exact held by code. A draft that does not hold is left empty for the person to write. */
export function checkDrafts(reply, { request, kind = "doubt" }) {
  const actions = KINDS[kind].actions
  const had = numbers(request)
  const clean = (text, n) => { const t = clip(text, n); return /https?:\/\/|\bwww\.|@/i.test(t) ? "" : t }
  const texts = {}
  let held
  for (const a of actions) {
    const t = clean(reply?.texts?.[a], a === "ticket" ? 200 : 500)
    const added = [...numbers(t)].filter((x) => !had.has(x))
    // What goes back into the service, or to the asker in the team's name, holds no number the request did not hold.
    if (added.length && a !== "ticket") { held = `A draft held a number the request did not (${added.join(", ")}), so it was left out.`; texts[a] = "" } else texts[a] = t
  }
  if (kind === "catalogue") {
    // Whether the shop sells it is the team's call, so no model advises here. Code says what a plain yes means:
    // the request names a product, so yes is "we will add it". Without a name, the team asks first.
    const product = productIn(reply?.product, request)
    const advice = product && texts["will-add"] ? "will-add" : texts.ask ? "ask" : null
    const why = advice === "will-add" ? "The request names the product, so a plain yes means the team will add it." : advice ? "The request does not name the product clearly." : ""
    return { texts, advice, why, ...(product ? { product } : {}), ...(held ? { held } : {}) }
  }
  return { texts, advice: actions.includes(reply?.advice) ? reply.advice : null, why: clean(reply?.why, 240), ...(held ? { held } : {}) }
}

/** The product's name, only when every word of it stands in the request itself. Otherwise none. */
export function productIn(name, request) {
  const n = clip(name, 60)
  if (!/^[\p{L}][\p{L}\p{N} '-]{1,59}$/u.test(n)) return ""
  const said = new Set(String(request).toLowerCase().match(/[\p{L}\p{N}'-]+/gu) ?? [])
  const words = n.toLowerCase().split(" ")
  if (words.length > 5 || !words.every((w) => said.has(w))) return ""
  return n[0].toUpperCase() + n.slice(1)
}

/** What a choice does, in one line under its button. */
const helpFor = (item, a) => item.kind === "change" && a !== "do-it" ? (a === "ask" ? "This question goes on the ticket, for the one who asked." : "Nothing changes in the shop. This line goes on the ticket.") : a === "will-add" && item.drafts?.product ? `The one who asked hears that it will be added, and a draft product "${item.drafts.product}" is put in the shop's admin. A draft is not for sale.` : HELP[a]

async function askModel(user, system = SYSTEM) {
  if (process.env.TRIAGE_FIXTURE) return readFileSync(process.env.TRIAGE_FIXTURE, "utf8")
  return (await callModel({ agent: "triage", large: true, system, user: JSON.stringify(user), room: 6000, max_tokens: 1500, timeout: 30000 })).text
}

/** Sends the mail through the mail service, when one is connected. Never throws. */
export async function sendMail(mail) {
  if (!process.env.TRIAGE_MAIL_URL) return { sent: false, why: "no mail service is connected" }
  try {
    const response = await fetch(process.env.TRIAGE_MAIL_URL, {
      method: "POST",
      headers: { "content-type": "application/json", "x-ati-key": process.env.JEV_KEY ?? "" },
      body: JSON.stringify(mail),
      signal: AbortSignal.timeout(15000),
    })
    return response.ok ? { sent: true } : { sent: false, why: `the mail service said ${response.status}` }
  } catch { return { sent: false, why: "the mail service did not answer" } }
}

const REPLY_DOMAIN = () => process.env.TRIAGE_REPLY_DOMAIN ?? ""

// ---- A reply by mail ---------------------------------------------------------------------------

export const REPLY_SYSTEM = `A person answered a mail by replying to it. The mail offered a few choices. You say which choice the reply means. You decide nothing yourself.

You get \`reply\` (the person's own words), \`choices\` (each with what it does) and \`drafts\` (a prepared text per choice).

- If the reply clearly means one choice, name it in "choice". For "text", start from the draft for that choice and put in what the reply adds or changes: a reason, a question, a number, a condition. Where the reply and the draft differ, the reply wins; never pass on something from the draft that the reply has changed. When the reply holds the question or the reason to pass on, use it instead of the draft's. Take the draft as it is only when the reply adds nothing to it.
- If you cannot tell which choice is meant, or the reply means none of them, give "unclear". A thank-you, "noted" or an automatic message chooses nothing: that is "unclear" too.
- Add no number, name or date that is in neither the reply nor the draft.

Reply with only strict JSON (double quotes, no comments, no markdown):
{"choice": "<a choice>" | "unclear", "text": "..."}`

export const REPLY_CHECKS = {
  misreads: {
    q: "Does `reading` say something else than `reply` means?",
    true: "`reading` picks a choice that `reply` does not ask for, or its text says something the reply and the draft do not",
    false: "`reading` is what `reply` means: the choice the person asked for, with their words or the prepared draft",
  },
}

const YES = /^(yes|yes please|ok|okay|ja|oui|do it|go ahead|agreed|fine)[\s.!]*$/i

/**
 * What a reply by mail means: one of the item's choices with the text that goes out, or nothing.
 * A plain yes is the advice. Anything else is read by a model, held by code and checked by the judge.
 * Returns { action, text } or { unclear: why }.
 */
export async function readReply(item, words, { model = askModel, judge = judgeCalls } = {}) {
  const actions = KINDS[item.kind].actions.filter((a) => !(a === "send-on" && item.sent_on))
  const d = item.drafts
  const reply = clip(words, 1000)
  if (!reply) return { unclear: "the reply was empty" }
  if (YES.test(reply)) return d.advice && actions.includes(d.advice) && d.texts?.[d.advice] ? { action: d.advice, text: d.texts[d.advice] } : { unclear: "a plain yes, and there was no advice to say yes to" }
  let read
  try {
    read = JSON.parse(String(await model({ reply, choices: Object.fromEntries(actions.map((a) => [a, `${LABELS[a]}. ${helpFor(item, a)}`])), drafts: d.texts ?? {} }, REPLY_SYSTEM)).replace(/^[^{]*/, "").replace(/[^}]*$/, ""))
  } catch { return { unclear: "the reply could not be read just now" } }
  if (!actions.includes(read?.choice)) return { unclear: "it was not clear which choice the reply means" }
  const text = clip(read.text, 500)
  if (!text || /https?:\/\/|\bwww\.|@/i.test(text)) return { unclear: "no text to send came out of the reply" }
  const had = numbers(`${reply} ${d.texts?.[read.choice] ?? ""} ${item.request}`)
  if ([...numbers(text)].some((n) => !had.has(n))) return { unclear: "the reading held a number that the reply did not" }
  try {
    const judged = await judge({ reply, reading: `${LABELS[read.choice]}: ${text}` }, REPLY_CHECKS, "`reply` is what a person answered to a mail that offered a few choices. `reading` is the choice and the text that were read from it.")
    if (!judged?.answers || !weighCalls(judged.answers, REPLY_CHECKS).ok) return { unclear: judged?.answers ? "the check was not sure the reply was read right" : "the reading could not be checked" }
  } catch { return { unclear: "the reading could not be checked" } }
  return { action: read.choice, text }
}

/** When it came in, as a person reads it. */
const when = (iso) => new Date(iso).toLocaleString("en-GB", { timeZone: "Europe/Amsterdam", day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" })

export function mailFor(item, base) {
  const actions = KINDS[item.kind].actions
  const link = (action) => `${base}/ati/triage/${item.key}?do=${action}`
  const d = item.drafts
  const lines = [
    `Reference ${item.ref} · ${when(item.at)} · ${item.service}`,
    "",
    `${item.asked_by} asked:`,
    `"${item.request}"`,
    "",
    `${KINDS[item.kind].why}: ${item.doubt}`,
    "",
    ...(item.change?.lines?.length ? ["The prepared change:", ...item.change.lines.map((l) => `- ${l}`), ...(item.change.ticket ? [`It is on your board as ${item.change.ticket}.`] : []), ""] : []),
    d.advice ? `Advice: ${LABELS[d.advice].toLowerCase()}. ${d.why}` : "No advice could be drafted. The choices are below.",
    "",
    ...actions.flatMap((a) => [`${LABELS[a]}${a === d.advice ? " (advised)" : ""}:`, link(a), ""]),
    ...(d.product ? [`"${LABELS["will-add"]}" also puts a draft product "${d.product}" in the shop's admin. A draft is not for sale.`, ""] : []),
    "Nothing happens until you press the button on the page that opens.",
    ...(REPLY_DOMAIN() ? ["", "Or reply to this mail in your own words.", ...(d.advice && d.texts?.[d.advice] ? [`If you reply with only "yes", this happens: ${LABELS[d.advice].toLowerCase()}, with this text: "${d.texts[d.advice]}"`] : [`There is no advice, so a reply with only "yes" does nothing. Say in your reply what should happen.`])] : []),
    `The whole trail: ${base}/ati/ref/${item.ref}`,
  ]
  return { kind: "triage", subject: clip(`[${item.ref}] ${item.kind === "change" ? "A change waits for your yes" : "A request waits for you"}: ${item.request}`, 110), text: lines.join("\n"), ...(REPLY_DOMAIN() ? { reply_to: `reply+${item.key}@${REPLY_DOMAIN()}` } : {}) }
}

/** Which answers wait for a person: doubt about a request in plain words, from a person or an outside agent. */
export function needsPerson(body) {
  return body?.verdict === "people" && !body.proposal && !!clip(body?.request?.text, 1) && !["tester", "agent", "sandbox", "team"].includes(body.source)
}

export function makeTriage({ file, base = process.env.ATI_PUBLIC_URL ?? "", model = askModel, mail = sendMail, now = () => new Date(), stopped = () => false } = {}) {
  let items = []
  try { if (file && existsSync(file)) items = JSON.parse(readFileSync(file, "utf8")) } catch { items = [] }
  const save = () => { if (file) try { writeFileSync(file, JSON.stringify(items.slice(-KEEP))) } catch { /* the list is not worth an answer */ } }
  const shown = ({ key, ...rest }) => rest
  // Other places that show the same question (Teams). They hear that it opened and what became of it; what goes
  // wrong there never holds up the question itself.
  const listeners = []
  const tell = async (what, item) => { for (const l of listeners) try { await l[what]?.(item) } catch (error) { console.warn(`triage: ${what} was not passed on: ${error.message}`) } }
  const working = new Set()

  return {
    listen: (listener) => { listeners.push(listener) },
    /** A request in doubt starts to wait. Drafts and the mail follow; the one who asked does not wait for them. */
    async open(body, { service = "Promotions & Pricing", role, kind = "doubt", doubt = null }) {
      // `doubt`: why it is with this team, in words for the team. Without it: what the one who asked was told.
      const item = { id: body.id, ref: body.ref ?? "H-000000", kind, key: randomBytes(18).toString("base64url"), at: now().toISOString(), state: "waiting", role, asked_by: clip(body.requester?.label, 80), service, request: clip(body.request.text, 500), doubt: clip(doubt ?? body.reason, 300), drafts: { texts: {}, advice: null, why: "" } }
      items.push(item); save()
      try { item.drafts = checkDrafts(JSON.parse(String(await model({ request: item.request, asked_by: item.asked_by, doubt: item.doubt }, KINDS[kind].system)).replace(/^[^{]*/, "").replace(/[^}]*$/, "")), item) } catch { /* no drafts: the person writes */ }
      item.mail = await mail(mailFor(item, base))
      save()
      await tell("opened", item)
      return shown(item)
    },
    /**
     * A change that was prepared and checked starts to wait for a person of the team that owns the data.
     * `change` holds the steps and the same steps in plain words; the choices and their texts are fixed.
     */
    async openPrepared({ id, ref, role = null, asked_by, service, request, doubt, change, texts }) {
      const item = {
        id, ref, kind: "change", key: randomBytes(18).toString("base64url"), at: now().toISOString(), state: "waiting", role,
        asked_by: clip(asked_by, 80), service, request: clip(request, 500), doubt: clip(doubt, 300), change,
        drafts: { texts: { "do-it": clip(texts?.["do-it"], 500), "will-not": clip(texts?.["will-not"], 500), ask: "" }, advice: "do-it", why: "The steps were checked against the shop as it is now. A plain yes makes exactly this change." },
      }
      items.push(item); save()
      item.mail = await mail(mailFor(item, base))
      save()
      await tell("opened", item)
      return shown(item)
    },
    find: (key) => items.find((i) => i.key === key) ?? null,
    /** For a channel that proves in its own way who answers. The id gives no right by itself. */
    byId: (id) => (typeof id === "string" && items.find((i) => i.id === id)) || null,
    /** For the one who asked: what became of a request that went to a person. */
    /** When each item came in and where it stands, and nothing else: no keys, no words. */
    all: () => items.map(({ at, state }) => ({ at, state })),
    byRef: (ref) => { const i = items.find((x) => x.ref === ref); return i ? { kind: i.kind, state: i.state, at: i.at, ...(i.outcome ? { outcome: i.outcome } : {}), ...(i.chosen ? { chosen_at: i.chosen.at } : {}) } : null },
    outcome: (id) => { const i = items.find((x) => x.id === id); return i ? { state: i.state, ...(i.outcome ? { outcome: i.outcome } : {}) } : null },
    waiting: () => items.filter((i) => i.state === "waiting").length,
    /**
     * The person chose. `act` does the work for each choice and returns what happened, in one sentence.
     * A request that comes back in doubt after it was sent on stays with the person: two choices are left.
     */
    async choose(key, action, text, act, who = null) {
      const item = items.find((i) => i.key === key)
      if (!item) return { status: 404, message: "Nothing waits under this link." }
      if (item.state !== "waiting") return { status: 409, message: `This was already handled: ${item.outcome ?? item.state}` }
      if (!KINDS[item.kind].actions.includes(action)) return { status: 400, message: "Choose one of the three." }
      const words = clip(text, 500)
      if (!words) return { status: 400, message: "Write what should go out first." }
      if (action === "send-on" && item.sent_on) return { status: 409, message: "It was sent on once and came back in doubt. Answer the one who asked, or make it a ticket." }
      // The agents carry the choice out. While they are stopped it stays open.
      if (stopped()) return { status: 503, message: "Nothing was done: all agents are stopped at the moment. This stays open; choose again when they work." }
      // Two people can answer at the same moment, one by mail and one in Teams: the second waits for nothing.
      if (working.has(key)) return { status: 409, message: "Someone is answering this right now. Look again in a moment." }
      working.add(key)
      let done
      try { done = await act[action](item, words, who) } finally { working.delete(key) }
      if (action === "send-on" && done.again) { item.sent_on = true; item.doubt = clip(done.again, 300); save(); return { status: 200, again: true, message: `It came back in doubt: ${item.doubt} Answer the one who asked, or make it a ticket.` } }
      // A change that could not be carried out to the end stays open: the person can try again, or say no.
      if (action === "do-it" && done.failed) { item.tried = { at: now().toISOString(), failed: clip(done.failed, 300) }; save(); return { status: 200, again: true, message: clip(done.message, 600) } }
      item.state = { "send-on": "sent on", answer: "answered", ticket: "ticket", "will-add": "will be added", "will-not": item.kind === "change" ? "not changed" : "will not be added", ask: "asked back", "do-it": "changed" }[action]
      item.outcome = clip(done.message, 400); item.chosen = { action, at: now().toISOString(), followed_advice: action === item.drafts.advice, ...(who?.via ? { by: clip(who.by, 80), via: who.via } : {}) }
      save()
      tell("closed", item)
      return { status: 200, message: item.outcome }
    },
    /** How the triage does, without a request or a key in it. */
    summary() {
      const done = items.filter((i) => i.chosen)
      return { waiting: this.waiting(), handled: done.length, followed_advice: done.filter((i) => i.chosen.followed_advice).length, by_choice: Object.fromEntries(Object.keys(LABELS).map((a) => [a, done.filter((i) => i.chosen.action === a).length])) }
    },
  }
}

const esc = (t) => String(t ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c])

/** The page a link in the mail opens: the request, the doubt, and one draft per choice, each with its own button. */
/** What a button says while its choice is being carried out. */
const BUSY = { "do-it": "Making the change…", "will-add": "Adding the draft product…", "will-not": "Saving your answer…", ask: "Sending your question…", answer: "Sending your answer…", "send-on": "Sending it on…", ticket: "Writing the ticket…" }
const STYLE = `body{font:16px/1.5 system-ui,sans-serif;max-width:40rem;margin:2rem auto;padding:0 1rem;color:#1c2321}h1{font-size:1.25rem}blockquote{margin:0;padding:.75rem 1rem;background:#f1f4f2;border-left:3px solid #2e7d5b}
form{border:1px solid #d5dbd7;border-radius:8px;padding:1rem;margin:1rem 0}form.advised{border:2px solid #2e7d5b}textarea{width:100%;min-height:5rem;font:inherit;box-sizing:border-box;border:1px solid #c3ccc7;border-radius:6px;padding:.5rem;margin-top:.5rem}
button{font:inherit;font-weight:600;padding:.65rem 1.25rem;border-radius:8px;margin-top:.75rem;cursor:pointer;display:inline-flex;align-items:center;gap:.5rem;border:2px solid #2e7d5b;background:#fff;color:#1f6146;box-shadow:0 1px 2px rgba(0,0,0,.12);transition:background .15s,box-shadow .15s,transform .05s}
button:hover{background:#e8f3ed;box-shadow:0 2px 6px rgba(0,0,0,.15)}button:active{transform:translateY(1px);box-shadow:none}button:focus-visible{outline:3px solid #8fd3b4;outline-offset:2px}
form.advised button{background:#2e7d5b;color:#fff}form.advised button:hover{background:#246649}
button:disabled{cursor:default;opacity:.55;box-shadow:none;transform:none}button.busy{opacity:1}
.spin{width:1em;height:1em;border:2px solid currentColor;border-right-color:transparent;border-radius:50%;animation:spin .8s linear infinite;display:none}button.busy .spin{display:inline-block}
@keyframes spin{to{transform:rotate(360deg)}}@media (prefers-reduced-motion:reduce){.spin{animation-duration:2.4s}}
.note{color:#5b6660;font-size:.9rem}.msg{background:#fdf1d6;padding:.75rem 1rem;border-radius:8px}.working{display:none;margin-top:.5rem}form.sent .working{display:block}`
// While a choice is carried out, its button shows that it works, and no button can be pressed twice.
const BUSY_SCRIPT = `document.querySelectorAll("form").forEach((f) => f.addEventListener("submit", (e) => {
  if (document.body.dataset.sent) { e.preventDefault(); return }
  document.body.dataset.sent = "1"; f.classList.add("sent")
  document.querySelectorAll("button").forEach((b) => { b.disabled = true })
  const b = f.querySelector("button"); b.classList.add("busy"); b.setAttribute("aria-busy", "true"); b.querySelector(".label").textContent = b.dataset.busy
}))`

export function page(item, { open = null, message = "", nonce = "" } = {}) {
  const head = `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${item?.kind === "change" ? "A change waits for your yes" : "A request waits for you"}</title><style>${STYLE}</style>`
  if (!item) return `${head}<h1>Nothing waits under this link.</h1>`
  const said = message ? `<p class="msg">${esc(message)}</p>` : ""
  if (item.state !== "waiting") return `${head}<h1>This request was handled.</h1>${said}<p>${esc(item.outcome ?? item.state)}</p>`
  const d = item.drafts
  const forms = KINDS[item.kind].actions.filter((a) => !(a === "send-on" && item.sent_on)).map((a) => {
    const draft = d.texts?.[a] || (["send-on", "ticket"].includes(a) ? item.request : "")
    return `<form method="post" class="${a === d.advice ? "advised" : ""}"${a === open ? ' id="open"' : ""}><b>${esc(LABELS[a])}</b>${a === d.advice ? ` <span class="note">advised: ${esc(d.why)}</span>` : ""}<input type="hidden" name="do" value="${a}"><textarea name="text" required>${esc(draft)}</textarea><div class="note">${esc(helpFor(item, a))}</div><button data-busy="${esc(BUSY[a] ?? "Working…")}"><span class="spin" aria-hidden="true"></span><span class="label">${esc(LABELS[a])}</span></button><div class="note working" role="status">This can take up to half a minute. Keep this page open.</div></form>`
  }).join("")
  // A prepared change: the steps a yes carries out, exactly as they will be made.
  const change = item.change?.lines?.length ? `<p><b>The prepared change${item.change.ticket ? `, on your board as ${esc(item.change.ticket)}` : ""}:</b></p><ul>${item.change.lines.map((l) => `<li>${esc(l)}</li>`).join("")}</ul>` : ""
  return `${head}<h1>${item.kind === "change" ? "A change waits for your yes" : "A request waits for you"}</h1>${said}<p class="note">Reference ${esc(item.ref)} · ${esc(when(item.at))}</p><p>${esc(item.asked_by)} asked${item.kind === "change" ? "" : ` ${esc(item.service)}`}:</p><blockquote>${esc(item.request)}</blockquote><p><b>${KINDS[item.kind].why}:</b> ${esc(item.doubt)}</p>${change}${d.held ? `<p class="note">${esc(d.held)}</p>` : ""}${forms}${nonce ? `<script nonce="${esc(nonce)}">${BUSY_SCRIPT}</script>` : ""}`
}

const DECIDED = { accept: "It can be done", questions: "More was needed, so a question went back", refused: "It was refused", people: "It went to a person", escalate: "The service cannot do this yet" }
const STATE = { waiting: "It waits for a person", "sent on": "A person sent it on", answered: "A person answered", ticket: "A person made it a ticket", "will be added": "The team will add it", "will not be added": "The team will not add it", "asked back": "The team asked a question back", changed: "A person on the team said yes, and the change was made", "not changed": "A person on the team said no" }

/** The trail of one request, as a page a person can read. Null gives the page for a reference nobody knows. */
export function trailPage(t) {
  const head = `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${t ? esc(t.ref) : "Reference"} · Harbour</title><style>body{font:16px/1.5 system-ui,sans-serif;max-width:40rem;margin:2rem auto;padding:0 1rem;color:#1c2321}h1{font-size:1.25rem;margin-bottom:.25rem}blockquote{margin:1rem 0;padding:.75rem 1rem;background:#f1f4f2;border-left:3px solid #2e7d5b}.note{color:#5b6660;font-size:.9rem}ol{list-style:none;padding:0;margin:1.5rem 0}li{border-left:2px solid #d5dbd7;padding:0 0 1.25rem 1rem;position:relative}li:before{content:"";position:absolute;left:-6px;top:.45rem;width:10px;height:10px;border-radius:50%;background:#2e7d5b}li:last-child{border-left-color:transparent}li b{display:block}.open{background:#fdf1d6;padding:.75rem 1rem;border-radius:8px}footer{border-top:1px solid #d5dbd7;margin-top:2rem;padding:1.25rem 0 2rem;color:#5b6660;font-size:.86rem}footer a{color:inherit}.ai{color:#2e7d5b}</style>`
  if (!t) return `${head}<h1>No request has this reference.</h1><p class="note">A reference looks like H-7K3Q9A.</p>`
  const steps = [{ at: t.asked_at, what: "Asked", more: t.asked_by ? `by ${t.asked_by}` : "" }]
  for (const s of t.steps ?? []) {
    const decided = /^decided: (\w+)$/.exec(s.what)
    steps.push({ at: s.at, what: decided ? DECIDED[decided[1]] ?? s.what : s.what === "awaiting confirmation" ? "Prepared. It waits for the confirmation of the one who asked" : s.what === "confirmed and executed" ? `Confirmed${s.confirmed ? ` by ${s.confirmed}` : ""}, and the system carried it out` : s.what === "executed" ? "The system carried it out" : s.what, more: [s.reason, s.agent ? `Done by: ${s.agent}${s.access ? `, with the access of ${s.access}` : ""}.` : ""].filter(Boolean).join(" ") })
  }
  if (t.person && t.person.state !== "waiting") steps.push({ at: t.person.chosen_at ?? t.person.at, what: STATE[t.person.state] ?? t.person.state, more: t.person.outcome ?? "" })
  const open = t.person?.state === "waiting" ? `<p class="open">It waits for a person since ${esc(when(t.person.at))}.</p>` : ""
  // A ticket's key becomes a link to the ticket on its board. Only keys of this request's own tickets, after everything was escaped.
  const tickets = (t.parts ?? []).filter((p) => /^[A-Z][A-Z0-9]{1,9}-\d{1,9}$/.test(p.ticket ?? "") && /^https:\/\/[\w.-]+\/browse\/[A-Z0-9-]+$/.test(p.url ?? ""))
  const drafts = (t.parts ?? []).map((p) => p.pull_request).filter((u) => /^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/\d+$/.test(u ?? ""))
  const linked = (text) => drafts.reduce((html, u) => html.split(u).join(`<a href="${u}">${u}</a>`), tickets.reduce((html, p) => html.replace(new RegExp(`\\b${p.ticket}\\b`, "g"), `<a href="${p.url}">${p.ticket}</a>`), esc(text)))
  return `${head}<p class="note">Harbour · the trail of one request</p><h1>${esc(t.ref)}</h1><blockquote>${esc(t.request ?? "A typed request from another agent")}</blockquote>${open}<ol>${steps.map((s) => `<li><b>${linked(s.what)}</b><span class="note">${esc(when(s.at))}</span>${s.more ? `<div>${linked(s.more)}</div>` : ""}</li>`).join("")}</ol><p class="note">Times are Amsterdam time. This page shows what was asked and what happened to it.</p><footer>transform<span class="ai">AI</span>tive is a trade name of East Consulting BV · BE 0466.098.064 · Amsterdam · Brussels · <a href="https://transformaitive.com/privacy">Privacy</a></footer>`
}
