/**
 * Asked, but no product for it.
 *
 * A visitor's agent takes a request to the product it is about. Sometimes there is no such product:
 * the agent cannot tell which one is meant, the visitor says "none of these", or the product that is
 * meant has no agent yet. Those requests are the ones nobody would otherwise see, and they say what
 * people want that nothing answers today. So each one is kept here, for the team.
 *
 * Kept: the request (e-mail addresses taken out by the caller), whom the agent represented, what kind
 * of miss it was, and how the typed questions scored it. No address, no key, no IP. What a made-up customer
 * asked carries `made_up` and the `visit` it belongs to: it is no demand, so it is not in the team's list.
 */
import { appendFileSync, existsSync, readFileSync } from "node:fs"

export const KINDS = {
  unclear: "Not clear which product",
  none: "No product at all",
  "no-agent": "A product without an agent",
}

export function recordUnplaced(file, { kind, request, as, product = null, product_label = null, scores = {}, made_up = false, visit = null }, now = new Date()) {
  if (!KINDS[kind] || !request) return
  try { appendFileSync(file, JSON.stringify({ at: now.toISOString(), kind, request: String(request).slice(0, 300), as: String(as ?? "").slice(0, 80), product, product_label, scores, ...(made_up ? { made_up: true } : {}), ...(visit ? { visit } : {}) }) + "\n") } catch { /* a list that cannot be written must not stop the visitor */ }
}

/** What was asked and found no home, newest first. A request counts once: its latest entry says where it ended. */
export function unplacedAsked(file, limit = 50) {
  if (!existsSync(file)) return { total: 0, themes: [], recent: [] }
  const lines = readFileSync(file, "utf8").trim().split("\n").filter(Boolean).map((l) => { try { return JSON.parse(l) } catch { return null } }).filter((l) => l && !l.made_up)
  const latest = new Map()
  for (const l of lines) latest.set(`${l.as}|${l.request.toLowerCase()}`, l)
  const items = [...latest.values()]
  const themes = new Map()
  for (const l of items) {
    const theme = l.kind === "no-agent" && l.product_label ? `${l.product_label} (no agent yet)` : KINDS[l.kind]
    themes.set(theme, (themes.get(theme) ?? 0) + 1)
  }
  return {
    total: items.length,
    themes: [...themes.entries()].map(([theme, times]) => ({ theme, times })).sort((a, b) => b.times - a.times),
    recent: items.sort((a, b) => (a.at < b.at ? 1 : -1)).slice(0, limit).map(({ scores, ...shown }) => shown),
  }
}
