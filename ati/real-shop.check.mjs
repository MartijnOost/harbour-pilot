// The stand-in shop is fast, and it can be wrong. This holds it to the real shop: the same calls, as the same team,
// must be allowed or refused by both. Then the developer agent's own step is carried out on the real shop.
// Run with the real shop started on SHOP_API (the job "Real shop" does that): node ati/real-shop.check.mjs
import { standInShop } from "./standin-shop.mjs"
import { carryOut, checkPlan } from "./catalogue-change.mjs"

const api = process.env.SHOP_API ?? "http://localhost:9000"
const login = async (base, email, password) => (await (await fetch(`${base}/auth/user/emailpass`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email, password }) })).json()).token
const call = async (base, token, method, path, body) => (await fetch(base + path, { method, headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) })).status
const verdict = (status) => (status >= 200 && status < 300 ? "allowed" : status === 401 ? "not signed in" : status === 403 ? "refused" : `answered ${status}`)

const standIn = await standInShop()
let wrong = 0
const say = (ok, line) => { if (!ok) wrong++; console.log(`${ok ? "ok   " : "WRONG"} ${line}`) }
try {
  const real = { catalogue: await login(api, "catalogue@harbour.test", process.env.HARBOUR_PW_CATALOGUE), brand: await login(api, "marketing@fresh.harbour.test", process.env.HARBOUR_PW_FRESH) }
  const copy = { catalogue: "catalogue@harbour.test", brand: "marketing@fresh.harbour.test" }
  say(!!real.catalogue && !!real.brand, "the teams can sign in to the real shop")
  const products = (await (await fetch(`${api}/admin/products?limit=200&fields=id,title,material`, { headers: { authorization: `Bearer ${real.catalogue}` } })).json()).products ?? []
  say(products.length >= 10, `the real shop holds its products (${products.length})`)
  const id = { real: products[0]?.id, copy: standIn.db.products[0].id }
  const product = (where) => `/admin/products/${id[where]}`

  // The same call on both shops: who, what, and what a change may hold.
  const cases = [
    ["catalogue", "POST", product, { material: "paper" }, "a product's material"],
    ["catalogue", "POST", product, { weight: 500 }, "a product's weight"],
    ["catalogue", "POST", product, { status: "draft" }, "taking a product off sale"],
    ["catalogue", "POST", product, { title: "Other" }, "a product's name"],
    ["catalogue", "POST", product, { material: "paper", status: "draft" }, "a detail together with something else"],
    ["catalogue", "POST", product, {}, "a change that changes nothing"],
    ["catalogue", "POST", () => "/admin/products/batch", { delete: [] }, "many products at once"],
    ["catalogue", "DELETE", product, undefined, "removing a product"],
    ["brand", "POST", product, { material: "paper" }, "a product's material, as a brand team"],
    [null, "POST", product, { material: "paper" }, "a product's material, not signed in"],
  ]
  for (const [team, method, path, body, what] of cases) {
    const onReal = verdict(await call(api, team ? real[team] : null, method, path("real"), body))
    const onCopy = verdict(await call(standIn.url, team ? copy[team] : null, method, path("copy"), body))
    say(onReal === onCopy, `${what}: the real shop says "${onReal}", the stand-in "${onCopy}"`)
  }

  // The developer agent's own code for a step, against the real shop with the team's own rights.
  const names = products.map((p) => p.title)
  const steps = [{ move: "set_material", material: "paper", products: names.slice(0, 2) }, { move: "set_material", material: "plastic", products: names.slice(2) }]
  const plan = checkPlan({ steps }, { request: "Fill in the Material line.", data: { products: { readable: true, count: names.length, items: products.map((p) => ({ name: p.title })) } } })
  say(plan.ok, "the agent's steps hold against the real shop's products")
  await carryOut(plan.steps, { api, token: real.catalogue })
  const after = (await (await fetch(`${api}/admin/products?limit=200&fields=id,title,material`, { headers: { authorization: `Bearer ${real.catalogue}` } })).json()).products
  say(after.every((p) => p.material === (names.indexOf(p.title) < 2 ? "paper" : "plastic")), "after the agent's step every product has its material in the real shop")
  const again = await carryOut(plan.steps, { api, token: real.catalogue })
  say(JSON.stringify(again).includes("already") || !JSON.stringify(again).includes('"changed":1'), "a second run changes nothing")
} catch (error) {
  say(false, `the check itself stopped: ${String(error?.message ?? error).slice(0, 200)}`)
} finally { await standIn.close() }
console.log(wrong ? `\n${wrong} WRONG` : "\nThe stand-in and the real shop agree, and the agent's step works on the real shop.")
process.exit(wrong ? 1 : 0)
