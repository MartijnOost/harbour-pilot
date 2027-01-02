/**
 * The way from the opportunity agent to the half of it that reads outside (Martijn's yes to 52 and 53, 31 Dec 2026).
 *
 * That half is a function of its own on AWS (lambdas/harbour-outside-reader). It has no login for the shop or for Harbour.
 * This file sends it general words and the sources on the card, and takes back short findings: what a page says, the
 * sentence it rests on, the web address and the day. Nothing else crosses here, in either direction:
 *
 *   out    words that code found to be general (`generalWords`): no number, no address, no name
 *   back   text in one form, cut to size, each with an address on the open web. A page is written by a stranger, so what
 *          comes back is shown to people and put to TypeSafe. It never goes into an instruction or a question to a model
 *
 * It asks the stop button before every call. Without an address or a key it is not connected, as on a guest copy.
 */
import { webAddress } from "./watch.mjs"

const clip = (v, n) => { const t = String(v ?? "").replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2066-\u2069]+/g, " ").replace(/\s+/g, " ").trim(); return t.length <= n ? t : `${t.slice(0, n - 1).trimEnd()}…` }
const isDay = (v) => /^\d{4}-\d{2}-\d{2}$/.test(String(v ?? "")) && !Number.isNaN(Date.parse(v))
/** Words with a capital that name no person and no company. */
const CAPITALS = new Set("A An The I EU EEA GDPR VAT AI PDF CSV QR SMS API Belgium Belgian Flanders Flemish Wallonia Brussels Dutch French German English Netherlands Europe European Union Commission".split(" "))

/** The words when they may go outside, or null. A name shows by its capital, so a capital that is not on the list holds them back. */
export function generalWords(text) {
  const t = typeof text === "string" ? text.replace(/\s+/g, " ").trim().replace(/[.?!]$/, "") : ""
  if (t.length < 10 || t.length > 300 || /[\d@<>{}\\]|:\/\/|www\.|harbour|transformaitive/i.test(t)) return null
  return (t.match(/[\p{L}]+/gu) ?? []).every((w) => w === w.toLowerCase() || CAPITALS.has(w)) ? t : null
}

/** A finding as people may see it, or null when it does not have the form. */
export function checkedFinding(f) {
  const url = webAddress(f?.url), says = clip(f?.says, 260), sentence = typeof f?.sentence === "string" ? f.sentence.replace(/\s+/g, " ").trim() : ""
  if (!url || says.length < 15 || sentence.length < 30 || sentence.length > 400 || sentence !== clip(sentence, 400)) return null
  return { url, site: new URL(url).hostname.replace(/^www\./, ""), says, sentence, ...(/^nl\b/i.test(f.language ?? "") ? { dutch: true } : {}), ...(isDay(f.published) ? { published: f.published } : {}), ...(isDay(f.read) ? { read: f.read } : {}) }
}

/**
 * @returns null when it is not connected, or
 *   look({ words, far, sources })   the findings of one matter, at most four. With `about: "people"`: what people write
 *                                   about a situation they are in, in place of what exists for it
 *   again({ url, sentence })        whether that sentence still stands on that page
 * Both throw: with `.stopped` while a person has stopped all agents, with `.limit` when today's searches are used up.
 */
export function makeOutside({ url, key, goOn = () => {}, fetchFn = fetch } = {}) {
  if (!url || !key) return null
  async function call(body) {
    goOn()
    const r = await fetchFn(url, { method: "POST", headers: { "content-type": "application/json", "x-ati-key": key }, body: JSON.stringify(body), redirect: "error", signal: AbortSignal.timeout(80000) })
    const json = await r.json().catch(() => null)
    if (r.status === 429) throw Object.assign(new Error("today's limit for reading outside is reached"), { limit: true })
    if (!r.ok || !json) throw new Error(`the half that reads outside answered ${r.status}`)
    return json
  }
  return {
    async look({ words, far, sources = [], about }) {
      const wanted = generalWords(words)
      if (!wanted) throw new Error("the words are not general enough to go outside")
      const j = await call({ action: "look", wanted, far, sources: sources.map(({ name, url, about }) => ({ name, url, about })), ...(about === "people" ? { about } : {}) })
      return (Array.isArray(j.findings) ? j.findings : []).slice(0, 4).map(checkedFinding).filter(Boolean)
    },
    again: async ({ url, sentence }) => (await call({ action: "again", url, quote: sentence })).holds === true,
  }
}
