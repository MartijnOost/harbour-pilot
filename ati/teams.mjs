/**
 * The question to a person, in Microsoft Teams.
 *
 * What goes to a team by mail (triage.mjs) also goes to a Teams channel or chat: the same request, the same
 * doubt, the same advice and the same choices. A person presses a button on the card, or answers in their own
 * words. Both end in the one place where a choice is carried out (`triage.choose`), with every check in it.
 *
 *   @Harbour here    this channel or chat gets the questions from now on
 *   @Harbour stop    it no longer does
 *   @Harbour yes     under a question: do what is advised. Other words are read like a reply by mail.
 *
 * Only Teams itself gets in: every message carries a token signed by Microsoft for this bot, and it must come
 * from our own organisation (TEAMS_TENANT_ID). There is no way to switch that off. A card holds no key: it
 * names the question, and the signed message says who answered.
 *
 * Off unless TEAMS_APP_ID, TEAMS_TENANT_ID and TEAMS_APP_SECRET are all set.
 */
import { createPublicKey, verify as verifySignature } from "node:crypto"
import { readFileSync, writeFileSync, existsSync } from "node:fs"
import { KINDS, LABELS, readReply } from "./triage.mjs"

const METADATA = "https://login.botframework.com/v1/.well-known/openidconfiguration"
const ISSUER = "https://api.botframework.com"
const SKEW = 5 * 60
const DAY = 24 * 60 * 60e3
const KEEP = 500
const CARD = "application/vnd.microsoft.card.adaptive"
const clip = (v, n) => String(v ?? "").replace(/\s+/g, " ").trim().slice(0, n)

// ---- Who is speaking ---------------------------------------------------------------------------

const part = (text) => JSON.parse(Buffer.from(text, "base64url").toString("utf8"))

/** Says whether a message really comes from Teams, for this bot. Resolves to null, or to why not. */
export function makeCheck({ appId, tenant, fetch: get = fetch, now = () => new Date() }) {
  let keys = null
  async function keyFor(kid) {
    const age = keys ? now().getTime() - keys.at : Infinity
    // A new key may appear between two daily looks: an unknown one is looked up again, at most once a minute.
    if (age > DAY || (!keys.list.some((k) => k.kid === kid) && age > 60e3)) {
      const read = async (url) => { const r = await get(url, { signal: AbortSignal.timeout(8000) }); if (!r.ok) throw new Error(`keys: ${r.status}`); return r.json() }
      const { jwks_uri } = await read(METADATA)
      if (!/^https:\/\/login\.botframework\.com\//.test(jwks_uri ?? "")) throw new Error("keys: an address that is not Microsoft's")
      keys = { at: now().getTime(), list: (await read(jwks_uri)).keys ?? [] }
    }
    return keys.list.find((k) => k.kid === kid) ?? null
  }
  return async (authorization, activity) => {
    try {
      const [, token] = /^Bearer ([\w-]+\.[\w-]+\.[\w-]+)$/.exec(authorization ?? "") ?? []
      if (!token) return "no token"
      const [head, body, signature] = token.split(".")
      const header = part(head), claims = part(body)
      if (header.alg !== "RS256") return "another kind of signature"
      const key = await keyFor(header.kid)
      if (!key) return "an unknown key"
      if (!(key.endorsements ?? []).includes("msteams")) return "a key that is not for Teams"
      if (!verifySignature("RSA-SHA256", Buffer.from(`${head}.${body}`), createPublicKey({ key: { kty: key.kty, n: key.n, e: key.e }, format: "jwk" }), Buffer.from(signature, "base64url"))) return "a wrong signature"
      const at = now().getTime() / 1000
      if (claims.iss !== ISSUER) return "another issuer"
      if (claims.aud !== appId) return "meant for another bot"
      if (!(typeof claims.exp === "number" && claims.exp + SKEW > at) || (claims.nbf !== undefined && !(claims.nbf - SKEW < at))) return "out of date"
      const service = claims.serviceurl ?? claims.serviceUrl
      if (!service || service !== activity?.serviceUrl || !/^https:\/\//.test(service)) return "another service address"
      if (activity.channelId !== "msteams") return "not from Teams"
      if ((activity.channelData?.tenant?.id ?? activity.conversation?.tenantId) !== tenant) return "another organisation"
      return null
    } catch (error) { return `could not be checked (${clip(error?.message, 80)})` }
  }
}

// ---- What it looks like ------------------------------------------------------------------------

// Words of others go in a TextRun: Teams shows them as they are, and makes no link or mark-up of them.
const said = (text, more = {}) => ({ type: "RichTextBlock", inlines: [{ type: "TextRun", text: String(text || " "), ...more }] })
const button = (item, action, title, more = {}) => ({ type: "Action.Execute", verb: action, title, data: { id: item.id, do: action }, ...more, fallback: { type: "Action.Submit", title, data: { id: item.id, do: action } } })

const when = (iso) => new Date(iso).toLocaleString("en-GB", { timeZone: "Europe/Amsterdam", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })
/** Who decided and when. By mail no name is known, so the card says how. Only people of the place see the card; the public trail holds no name. */
const decided = ({ by, via, at }) => `${via === "teams" && by ? `Chosen by ${by}` : "Answered outside Teams"}, ${when(at)}`

/** The card for one question: open with its choices, busy, or closed with what became of it. */
export function cardFor(item, { base = "", note = "", busy = false } = {}) {
  const d = item.drafts ?? {}
  const waiting = item.state === "waiting"
  const actions = KINDS[item.kind].actions.filter((a) => !(a === "send-on" && item.sent_on))
  const advised = d.advice && actions.includes(d.advice) && d.texts?.[d.advice] ? d.advice : null
  const body = [
    said(waiting ? (item.kind === "change" ? "A change waits for your yes" : "A request waits for you") : "Handled", { weight: "Bolder", size: "Medium" }),
    said(`${item.ref} · ${item.service}`, { isSubtle: true, size: "Small" }),
    said(`${item.asked_by} asked: "${item.request}"`),
    ...(waiting ? [said(`${KINDS[item.kind].why}: ${item.doubt}`)] : []),
    ...(item.change?.lines?.length ? [said("The prepared change:", { weight: "Bolder" }), ...item.change.lines.map((l) => said(`• ${l}`))] : []),
    ...(waiting && advised ? [said(`Advice: ${LABELS[advised].toLowerCase()}. ${d.why ?? ""}`), said(`"${d.texts[advised]}"`, { italic: true })] : []),
    ...(waiting && !advised ? [said("There is no advice. Choose, and write what should go out.")] : []),
    ...(note ? [said(note, { weight: "Bolder", color: busy ? "Accent" : waiting ? "Attention" : "Good" })] : []),
    ...(!waiting && item.chosen?.at ? [said(decided(item.chosen), { isSubtle: true, size: "Small" })] : []),
  ]
  const trail = { type: "Action.OpenUrl", title: "The whole trail", url: `${base}/ati/ref/${item.ref}` }
  const write = (a) => ({
    type: "Action.ShowCard", title: `${LABELS[a]}…`,
    card: { type: "AdaptiveCard", body: [{ type: "Input.Text", id: "text", label: "What goes out", isMultiline: true, maxLength: 500, isRequired: true, errorMessage: "Write what should go out first.", value: d.texts?.[a] ?? "" }], actions: [button(item, a, LABELS[a])] },
  })
  return {
    $schema: "http://adaptivecards.io/schemas/adaptive-card.json", type: "AdaptiveCard", version: "1.5",
    fallbackText: `${item.ref}: ${item.asked_by} asked "${item.request}"`,
    body,
    actions: waiting && !busy ? [...(advised ? [button(item, advised, `Yes: ${LABELS[advised].toLowerCase()}`, { style: "positive" })] : []), ...actions.filter((a) => a !== advised).map(write), trail] : [trail],
  }
}

/** The person's own words: without the mention of the bot, and without mark-up. */
export const wordsOf = (text) => clip(String(text ?? "").replace(/<at\b[^>]*>[^<]*<\/at>/gi, " ").replace(/<[^>]*>/g, " ").replace(/&nbsp;/g, " ").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, "&"), 1000)

const HELP = `I bring the questions that need a person. Say "here" and this place gets them, "stop" and it no longer does. Under a question, press a button or answer in your own words. A plain "yes" does what is advised.`

// ---- The bot -----------------------------------------------------------------------------------

export function makeTeams({ file, triage, acts, appId = "", tenant = "", secret = "", base = "", fetch: get = fetch, read = readReply, now = () => new Date(), log = (line) => console.warn(line) }) {
  const on = !!(appId && tenant && secret)
  let state = { places: [], posts: [] }
  try { if (file && existsSync(file)) state = { ...state, ...JSON.parse(readFileSync(file, "utf8")) } } catch { /* start anew */ }
  const save = () => { state.posts = state.posts.slice(-KEEP); if (file) try { writeFileSync(file, JSON.stringify(state)) } catch (error) { log(`teams: not kept: ${error.message}`) } }
  const check = makeCheck({ appId, tenant, fetch: get, now })
  // How it goes, for GET /ati/teams: counts and Microsoft's own code, never a name, a place, an address or a word of a message.
  const went = { received: 0, refused: 0, sent: 0, not_sent: 0, last_trouble: null }
  const trouble = (what) => { went.last_trouble = { at: now().toISOString(), what: clip(what, 160) } }
  const seen = new Set()
  const room = (id) => String(id ?? "").split(";messageid=")[0]
  const thread = (id) => String(id ?? "").split(";messageid=")[1] ?? null
  const placeOf = (activity) => state.places.find((p) => p.conversation === room(activity.conversation?.id)) ?? null

  let token = null
  async function bearer() {
    if (token && token.until > now().getTime()) return token.value
    const r = await get(`https://login.microsoftonline.com/${encodeURIComponent(tenant)}/oauth2/v2.0/token`, {
      method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, signal: AbortSignal.timeout(10000),
      body: new URLSearchParams({ grant_type: "client_credentials", client_id: appId, client_secret: secret, scope: "https://api.botframework.com/.default" }).toString(),
    })
    // Microsoft's own error code says what is wrong (an expired secret, an unknown app). The secret is in no message.
    if (!r.ok) {
      const j = await r.json().catch(() => ({}))
      const code = /\bAADSTS\d+\b/.exec(j.error_description ?? "")?.[0]
      throw new Error(`Microsoft gave no token (${[r.status, j.error && clip(j.error, 60), code].filter(Boolean).join(", ")})`)
    }
    const j = await r.json()
    token = { value: j.access_token, until: now().getTime() + Math.max(0, (j.expires_in ?? 0) - 300) * 1000 }
    return token.value
  }
  async function call(...args) {
    try { const made = await send(...args); went.sent++; return made }
    catch (error) { went.not_sent++; trouble(/^(Teams said|Microsoft gave no token)/.test(error.message) ? error.message : `Microsoft could not be reached (${error.name})`); throw error }
  }
  async function send(service, method, path, body) {
    const r = await get(`${service.replace(/\/$/, "")}/v3/conversations${path}`, { method, headers: { authorization: `Bearer ${await bearer()}`, "content-type": "application/json" }, body: JSON.stringify(body), signal: AbortSignal.timeout(10000) })
    if (!r.ok) {
      const code = await r.json().then((j) => j?.error?.code).catch(() => null)
      throw new Error(`Teams said ${r.status}${/^\w{1,60}$/.test(code ?? "") ? `, ${code}` : ""}`)
    }
    return r.json().catch(() => ({}))
  }
  const withCard = (card, item) => ({ type: "message", summary: clip(`${item.ref}: ${item.request}`, 120), attachments: [{ contentType: CARD, content: card }] })
  const answer = (activity, text) => call(activity.serviceUrl, "POST", `/${encodeURIComponent(activity.conversation.id)}/activities/${encodeURIComponent(activity.id)}`, { type: "message", textFormat: "plain", text, replyToId: activity.id })

  /** Puts a question in every place that asked for them. One place that fails does not stop the others. */
  async function opened(item) {
    if (!on) return
    for (const place of state.places) {
      try {
        const message = withCard(cardFor(item, { base }), item)
        const made = place.kind === "channel"
          ? await call(place.service, "POST", "", { isGroup: true, channelData: { channel: { id: place.conversation }, tenant: { id: tenant } }, tenantId: tenant, bot: { id: `28:${appId}` }, activity: message })
          : await call(place.service, "POST", `/${encodeURIComponent(place.conversation)}/activities`, message)
        const activity = made.activityId ?? thread(made.id) ?? made.id
        state.posts.push({ item: item.id, conversation: place.conversation, sent_to: place.kind === "channel" && made.id ? made.id : place.conversation, service: place.service, activity })
        save()
      } catch (error) { log(`teams: ${item.ref} did not reach ${place.kind}: ${error.message}`) }
    }
  }
  /** The card says what became of the question, in every place it stands, whichever way it was answered. */
  async function shown(item, note = "") {
    if (!on) return
    for (const post of state.posts.filter((p) => p.item === item.id)) {
      try { await call(post.service, "PUT", `/${encodeURIComponent(post.sent_to)}/activities/${encodeURIComponent(post.activity)}`, { ...withCard(cardFor(item, { base, note: note || item.outcome || "" }), item), id: post.activity }) }
      catch (error) { log(`teams: the card of ${item.ref} still shows the old state: ${error.message}`) }
    }
  }

  const by = (activity) => ({ by: clip(activity.from?.name, 80) || "someone in Teams", via: "teams" })
  async function carryOut(item, action, text, activity) {
    const result = await triage.choose(item.key, action, text, acts, by(activity)).catch((error) => { log(`teams: ${item.ref}: ${error.message}`); return { status: 500, message: "Something went wrong here. Nothing is lost: the question is still open." } })
    // Closed: the listener below has the card say so. Still open: the card gets its buttons back, and says why.
    if (result.status !== 200 || result.again) await shown(item, item.state === "waiting" ? `Not done. ${result.message}` : "")
    return result
  }

  /** The question a message is about: the one it stands under, the one it names, or the only one that waits here. */
  function about(activity, words) {
    const here = state.posts.filter((p) => p.conversation === room(activity.conversation?.id))
    const root = thread(activity.conversation?.id) ?? activity.replyToId
    const under = root && here.find((p) => p.activity === root)
    if (under) return { item: triage.byId(under.item) }
    const items = here.map((p) => triage.byId(p.item)).filter(Boolean)
    const ref = /\bH-[0-9A-Z]{6}\b/i.exec(words)?.[0].toUpperCase()
    if (ref) return { item: items.find((i) => i.ref === ref) ?? null }
    const waiting = items.filter((i) => i.state === "waiting")
    return waiting.length === 1 ? { item: waiting[0] } : { item: null, many: waiting.length }
  }

  async function heard(activity) {
    const words = wordsOf(activity.text)
    const place = placeOf(activity)
    if (/^(here|hier|ici)[\s.!]*$/i.test(words)) {
      if (!place) {
        const kind = activity.conversation?.conversationType === "channel" ? "channel" : "chat"
        state.places.push({ conversation: room(activity.conversation.id), kind, service: activity.serviceUrl, by: by(activity).by, at: now().toISOString() }); save()
      }
      return answer(activity, `${place ? "This place already gets the questions." : "Done. Questions that need a person come here from now on. They still go by mail too."} Under a question, press a button or answer in your own words. Say "stop" to end it.`)
    }
    if (/^stop[\s.!]*$/i.test(words)) {
      state.places = state.places.filter((p) => p !== place); save()
      return answer(activity, place ? "Done. No more questions come here. They still go by mail." : "This place got no questions, so nothing changed.")
    }
    if (!place || !words) return answer(activity, HELP)
    const { item, many } = about(activity, words)
    if (!item) return answer(activity, many ? `${many} questions wait here. Answer under the one you mean, or name its reference (H-…).` : `No question waits here. ${HELP}`)
    if (item.state !== "waiting") return answer(activity, `This was already handled: ${item.outcome ?? item.state}`)
    const meant = await read(item, words.replace(new RegExp(item.ref, "i"), "").trim())
    if (meant.unclear) return answer(activity, `Nothing was done, because ${meant.unclear}. Answer again, or press a button.`)
    const result = await carryOut(item, meant.action, meant.text, activity)
    return answer(activity, result.status === 200 && !result.again ? `Done. ${result.message}` : `Not done. ${result.message}`)
  }

  /** A press on a button. The answer goes back at once; the work is done after it, and then the card changes again. */
  function pressed(activity, data) {
    const item = placeOf(activity) ? triage.byId(data?.id) : null
    const action = item && KINDS[item.kind].actions.includes(data?.do) ? data.do : null
    const card = (content) => ({ status: 200, body: { statusCode: 200, type: CARD, value: content } })
    if (!action) return { status: 200, body: { statusCode: 200, type: "application/vnd.microsoft.activity.message", value: "This question is not known here any more. Nothing was done." } }
    if (item.state !== "waiting") return card(cardFor(item, { base, note: item.outcome ?? item.state }))
    const text = typeof data.text === "string" ? data.text : item.drafts?.texts?.[action]
    if (!clip(text, 1)) return card(cardFor(item, { base, note: "Not done. Write what should go out first." }))
    return { ...card(cardFor(item, { base, busy: true, note: `${by(activity).by} chose "${LABELS[action].toLowerCase()}". Working on it…` })), after: () => carryOut(item, action, text, activity) }
  }

  triage.listen?.({ opened, closed: (item) => shown(item) })

  return {
    on,
    /**
     * One message from Teams. Returns { status, body, after }: the answer, and the work to do once it is sent.
     * Teams sends a message again when it hears nothing in time, so the work never holds up the answer.
     */
    async receive(authorization, activity) {
      if (!on) return { status: 404, body: { error: "Teams is not connected here." } }
      const wrong = await check(authorization, activity)
      if (wrong) { went.refused++; trouble(`a message was refused: ${wrong.replace(/ \((?!keys: \d+\)).*$/, "")}`); log(`teams: a message was refused: ${wrong}`); return { status: 403, body: { error: "Not allowed" } } }
      went.received++
      if (activity.type === "invoke") return activity.name === "adaptiveCard/action" ? pressed(activity, activity.value?.action?.data) : { status: 501, body: {} }
      const id = `${activity.conversation?.id}|${activity.id}`
      if (seen.has(id)) return { status: 200, body: {} }
      seen.add(id); if (seen.size > 1000) seen.delete(seen.values().next().value)
      if (activity.type !== "message") return { status: 200, body: {} }
      // An older Teams sends a button as a message with a value.
      if (activity.value?.do) { const p = pressed(activity, activity.value); return { status: 200, body: {}, after: p.after ?? (() => answer(activity, "Nothing was done. Look at the question again: it may be handled already.")) } }
      return { status: 200, body: {}, after: () => heard(activity) }
    },
    /** How it stands, without a name, a place or a word in it. */
    summary: () => ({ on, places: state.places.length, questions_sent: new Set(state.posts.map((p) => p.item)).size, since_start: { ...went } }),
  }
}
