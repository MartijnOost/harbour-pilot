// The stand-in shop is fast, and it can be wrong. This holds it to the real shop: the same calls, as the same team,
// must be allowed or refused by both. Then the developer agent's own step is carried out on the real shop.
// Run with the real shop started on SHOP_API (the job "Real shop" does that): node ati/real-shop.check.mjs
import { standInShop } from "./standin-shop.mjs"
import { carryOut, checkPlan } from "./catalogue-change.mjs"
import { loadExamples, tryExamples } from "./rule-examples.mjs"
import { readFileSync } from "node:fs"
import { makeContractCheck } from "./contract-check.mjs"
import { removeTrial } from "./trials.mjs"
import { generalTests, tryGeneral } from "./general-questions.mjs"
import { promotionShop } from "./standin-promotions.mjs"
import { maxPercentage } from "./rules-in-force.mjs"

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

  // The examples of the rules at the desk: each one is carried out on the real shop.
  const admin = async (token, method, path, body) => { const r = await fetch(api + path, { method, headers: { "content-type": "application/json", authorization: `Bearer ${token}` }, ...(body ? { body: JSON.stringify(body) } : {}) }); return { status: r.status, json: await r.json().catch(() => ({})) } }
  const tokens = { fresh: real.brand, market: await login(api, "marketing@market.harbour.test", process.env.HARBOUR_PW_MARKET), platform: await login(api, "promotions@harbour.test", process.env.HARBOUR_PW_PLATFORM) }
  const channel = async (token) => (await admin(token, "GET", "/admin/users/me")).json.user?.metadata?.sales_channel_id
  const channels = { fresh: await channel(tokens.fresh), market: await channel(tokens.market) }
  // Our copy of the contract, held to the real shop: every list the QA agent checks answers as the contract says, also
  // with promotions of the shapes the teams make. On 30 Dec 2026 three such checks had failed for weeks, because the
  // shop leaves a field empty where nothing applies and our copy called it filled.
  const { check } = makeContractCheck(JSON.parse(readFileSync(new URL("./harbour-contract.openapi.json", import.meta.url), "utf8")))
  const members = (await admin(tokens.platform, "GET", "/admin/customer-groups?name=Members&fields=id")).json?.customer_groups?.[0]?.id
  const one = (await admin(tokens.platform, "GET", "/admin/products?limit=1&fields=id")).json?.products?.[0]?.id
  const day = (n) => new Date(Date.now() + n * 864e5).toISOString()
  const stamp = Date.now().toString(36).toUpperCase().padStart(8, "0").slice(-8)
  // Far ahead and two days each, one after the other: they meet no other promotion and keep to every rule.
  const trial = (n, over = {}, method = {}) => ({
    code: `TESTER-${stamp}-${n}`, type: "standard", status: "active", is_automatic: true,
    campaign: { name: "Contract probe", campaign_identifier: `tester-${Date.now()}-${n}`, starts_at: day(200 + n * 5), ends_at: day(202 + n * 5) },
    application_method: { type: "percentage", value: 5, target_type: "items", allocation: "across", ...method },
    rules: [{ attribute: "sales_channel_id", operator: "in", values: [channels.fresh] }], ...over,
  })
  const shapes = [
    ["plain", trial(1)],
    ["for members", trial(2, { rules: [{ attribute: "customer.groups.id", operator: "in", values: [members] }, { attribute: "sales_channel_id", operator: "in", values: [channels.fresh] }] })],
    ["on one product", trial(3, {}, { target_rules: [{ attribute: "items.product.id", operator: "in", values: [one] }] })],
    ["with a budget", trial(4, { campaign: { ...trial(4).campaign, budget: { type: "usage", limit: 100 } } })],
  ]
  const made = []
  try {
    for (const [shape, body] of shapes) {
      const r = await admin(tokens.fresh, "POST", "/admin/promotions", body)
      if (r.json?.promotion) made.push(r.json.promotion)
      say(!!r.json?.promotion, `a trial promotion ${shape} is made in the real shop${r.json?.promotion ? "" : ` (answered ${r.status})`}`)
    }
    for (const path of ["/admin/promotions", "/admin/campaigns", "/admin/customer-groups", "/admin/price-lists", "/admin/products"]) {
      const seen = new Set()
      for (const query of ["?limit=5", "?limit=5&order=-created_at", "?limit=50"]) {
        const got = check("GET", path, await admin(tokens.platform, "GET", path + query))
        for (const d of got.ok ? [] : got.differences ?? [got.evidence]) seen.add(d)
      }
      say(seen.size === 0, `the list ${path} answers as our copy of the contract says${seen.size ? `. But: ${[...seen].sort().slice(0, 8).join("; ")}${seen.size > 8 ? `; and ${seen.size - 8} more` : ""}` : ""}`)
    }
  } finally {
    for (const p of made) say(await removeTrial(admin, tokens.platform, p, { tries: 3, pause: 2000 }), `the trial promotion ${p.code} is removed again`)
  }

  for (const e of await tryExamples(loadExamples(), { admin, tokens, channels })) {
    say(e.ok === true, `rule "${e.rule}", example "${e.id}": ${e.situation} ${e.action} Must: ${e.result} ${e.ok === true ? "" : `But: ${e.got}`}`)
  }

  // The tests the QA agent makes itself from the rules' own settings (general-questions.mjs). Each is tried on the real
  // shop and on the stand-in for the shop's promotions: both must give a clear answer, and the same one, word for word.
  // A test may fail here on both: whether it counts is a person's answer, not this job's. What this job holds is that
  // the unit tests, which run on the stand-in, say of every test what the real shop would say.
  const max = maxPercentage()
  const promotionsCopy = promotionShop({ max })
  const outcome = (got) => (got.ok === true ? "it holds" : got.ok === false ? `it fails (${got.way === "past" ? "the shop did what must be refused" : "the shop refused what must be done"}): ${got.got}` : `no clear answer: ${got.got}`)
  let hold = 0
  const general = generalTests({ max, now: new Date() })
  for (const t of general) {
    const onReal = await tryGeneral(t, { admin, tokens, channels, again: { tries: 3, pause: 2000 } })
    const onCopy = await tryGeneral(t, { ...promotionsCopy, again: { tries: 2, pause: 1 } })
    if (onReal.ok === true) hold++
    const same = onReal.ok !== null && JSON.stringify(onReal) === JSON.stringify(onCopy)
    say(same, `general test "${t.id}": on the real shop ${outcome(onReal)}${same ? "" : `. On the stand-in ${outcome(onCopy)}`}`)
  }
  say(promotionsCopy.promotions.length + promotionsCopy.campaigns.length === 0, "the general tests left nothing behind on the stand-in")
  const leftBehind = ((await admin(tokens.platform, "GET", "/admin/promotions?limit=200&fields=id,code")).json?.promotions ?? []).filter((p) => /^TESTER-/.test(p.code ?? ""))
  say(leftBehind.length === 0, `the general tests left nothing behind in the real shop${leftBehind.length ? ` (${leftBehind.map((p) => p.code).join(", ")})` : ""}`)
  console.log(`     ${hold} of ${general.length} general tests hold on the real shop.`)
} catch (error) {
  say(false, `the check itself stopped: ${String(error?.message ?? error).slice(0, 200)}`)
} finally { await standIn.close() }
console.log(wrong ? `\n${wrong} WRONG` : "\nThe stand-in and the real shop agree, and the agent's step works on the real shop.")
process.exit(wrong ? 1 : 0)
