/**
 * Rules the shop itself can hold.
 *
 * An agent's rule only counts for what goes through the agent. Where the shop has a setting for the same thing, the
 * setting is made too, and then the rule holds for everyone, also for someone who orders in the shop itself. TypeSafe
 * says whether a rule is one of these; code makes the setting, with the owning team's own rights, and reads it back.
 */
const SURE = 0.7
export const HOLDS = [{
  service: "catalogue", as: "catalogue-team",
  is: {
    q: "`rule` is a business rule of a shop. Does it say that a product that has run out cannot be ordered, or that no more can be ordered than there is in stock?",
    true: "It stops orders when nothing is left in stock.", false: "It is about something else, or it lets people order when nothing is left.",
  },
  async set(call) {
    const open = async () => {
      const all = []
      for (let offset = 0; offset < 1000; offset += 100) {
        const r = await call("GET", `/admin/products?limit=100&offset=${offset}&fields=id,variants.id,variants.manage_inventory,variants.allow_backorder`)
        if (!r.ok) throw new Error("the products could not be read.")
        all.push(...r.json.products)
        if (r.json.products.length < 100) break
      }
      return all.flatMap((p) => (p.variants ?? []).filter((v) => v.manage_inventory).map((v) => ({ product: p.id, variant: v.id, open: v.allow_backorder })))
    }
    const all = await open()
    for (const v of all.filter((x) => x.open)) {
      const r = await call("POST", `/admin/products/${v.product}/variants/${v.variant}`, { allow_backorder: false })
      if (!r.ok) throw new Error(r.status === 403 ? "the team of this service has no right to it in the shop." : "it was refused.")
    }
    if ((await open()).some((x) => x.open)) throw new Error("the setting was made, and the shop does not show it.")
    return `The shop holds this too: none of its ${all.length} counted products can be ordered when it has run out.`
  },
}]

/** Per rule: held by the agent, or by the shop as well. What the shop did not take is said, not hidden. */
export async function holdInShop({ service, rules, check, call, holds = HOLDS }) {
  const out = Object.fromEntries(rules.map((r) => [r.id, { by: "agent", said: "The agent holds this. It counts for what goes through the agent." }]))
  for (const h of holds.filter((x) => x.service === service)) for (const r of rules) {
    let p = null
    try { p = (await check({ state: { rule: r.rule }, questions: { is: h.is } })).is } catch { /* the agent holds it, then */ }
    if (typeof p !== "number" || p < SURE) continue
    try { out[r.id] = { by: "shop", said: await h.set((method, path, body) => call(h.as, method, path, body)) } }
    catch (error) { out[r.id] = { by: "agent", said: `The agent holds this. The shop has a setting for it, but it was not made: ${String(error.message).slice(0, 160)}` } }
  }
  return out
}
