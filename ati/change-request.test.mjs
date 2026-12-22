import { test } from "node:test"
import assert from "node:assert/strict"
import { writeFileSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { tmpdir } from "node:os"
import { makeChangeRequests, checkLanding, partTicket, landText, ground, draftCode, draftKind, kindBranch, titleOf, LAND, DRAFT, VERIFY, ASK, READ, SAME, KIND, CHANGED, deployedHere } from "./change-request.mjs"
import { carryOut, MOVES } from "./catalogue-change.mjs"
import { look } from "./system-picture.mjs"
import { REPO } from "./code-explorer.mjs"
import { standInShop } from "./standin-shop.mjs"
import { makeTriage } from "./triage.mjs"
import { turn, NODES, LINT } from "./visitor-agent.mjs"

const AISLES = {
  Dairy: ["Organic whole milk 1L", "Free-range eggs, 10 pack", "Greek yoghurt 500g"],
  Bakery: ["Sourdough loaf"],
  Produce: ["Fairtrade bananas 1kg", "Vine tomatoes 500g"],
  Pantry: ["Ground coffee 250g", "Spaghetti 500g", "Extra virgin olive oil 500ml", "Dark chocolate 72% 100g"],
}
const R1 = "On the home page of our shop, please show the products grouped by aisle (Dairy, Bakery, Produce and so on), instead of the empty page it shows now."
const R2 = 'Remove the Medusa links from the footer of our shop, and make the tab title "Harbour Fresh" instead of "Medusa Store".'
const R3 = "Remove the clothing categories (Shirts, Merch, Sweatshirts, Pants) from our shop and use the aisles as categories instead."
const AS = "Harbour Fresh marketing team"
const COLLECTIONS = "backend/apps/storefront/src/lib/data/collections.ts"
// A piece of the real file that a draft can change. Taken from the file itself, so the tests hold whatever it says today.
const FIND = (() => { const t = readFileSync(join(REPO, COLLECTIONS), "utf8"); const at = t.indexOf("export const listCollections"); return t.slice(at, t.indexOf("\n", at)) })()

// What a model would answer for request 1, having read the picture: the data has a part, and so has the code.
const LANDED = {
  understood: "Show the products on the home page, grouped by aisle.",
  today: "The home page shows one row of products per collection. The shop holds no collections, so the page is empty. The shop front keeps the list of collections with no end date.",
  data: { needed: true, why: "The home page groups by collection and the shop holds none. The products already carry their aisle as subtitle.", steps: Object.entries(AISLES).map(([title, products]) => ({ move: "collection", title, products })), decide_first: "" },
  code: { needed: true, why: "The shop front keeps the list of collections with no end date, so new collections stay unseen.", what: "Let the shop front ask for the collections again after a short time.", files: ["lib/data/collections.ts"] },
  first: "data",
}
const DRAFTED = { changes: [{ file: "lib/data/collections.ts", edits: [{ find: FIND, replace: `// Asked again after a minute.\n${FIND}` }] }], explanation: "The list of collections is asked for again after a minute.", also_affects: "The footer shows new collections within a minute too.", still_needed: "" }

/** A stand-in for everything around the change requests: the shop, the board, the mail, and the model's answers. */
async function world({ land = LANDED, drafted = DRAFTED, kind = null, board = "up" } = {}) {
  const shop = await standInShop()
  const w = { shop, tickets: [], mails: [], asked: [], board, n: { CAT: 0, SHOP: 0 }, at: new Date("2026-12-19T20:40:00Z") }
  const triage = makeTriage({ base: "https://ati.example", mail: async (m) => { w.mails.push(m); return { sent: true } } })
  w.triage = triage
  const keys = new Map()
  w.changes = makeChangeRequests({
    base: "https://ati.example", now: () => w.at,
    look: () => look({ api: shop.url, key: "pk_test" }),
    // A list of answers is given in turn; the last one is repeated.
    model: async (system, user) => { w.asked.push({ system, user }); const given = system === LAND ? land : system === KIND ? kind : drafted; const n = w.asked.filter((a) => a.system === system).length; const reply = Array.isArray(given) ? given[Math.min(n, given.length) - 1] : given; if (reply instanceof Error) throw reply; return system === KIND ? kindText(reply) : JSON.stringify(reply) },
    ticket: async (t) => {
      if (w.board !== "up") return { created: false, why: "The ticket board did not answer." }
      w.tickets.push(t)
      const project = t.product === "catalogue" ? "CAT" : "SHOP"
      const mark = `${project}#${t.theme}`
      if (keys.has(mark)) return { created: true, key: keys.get(mark), times: 2 } // the board keeps one ticket per request and team: this one is a comment
      keys.set(mark, `${project}-${++w.n[project]}`)
      return { created: true, key: keys.get(mark), times: 1, linked: w.links === false ? [] : t.relates ?? [] }
    },
    open: (prepared) => triage.openPrepared(prepared),
    carry: (steps) => carryOut(steps, { api: shop.url, token: "catalogue@harbour.test" }),
    liveMoves: () => w.live ?? MOVES,
  })
  w.close = () => shop.close()
  return w
}

test("the agent gets the system as it is, not notes about it: what the page reads, how long it is kept, what the shop holds", async () => {
  const shop = await standInShop()
  try {
    const seen = await look({ api: shop.url, key: "pk_test" })
    const text = landText({ request: R1, as: AS, seen, grounding: ground(R1, seen) })
    assert.ok(text.length < 19500, `the question to the model is ${text.length} characters`)
    assert.match(text, /\/: app\/\[countryCode\]\/\(main\)\/page\.tsx; .*shows FeaturedProducts .*reads collections \(kept: [^)]+\)/)
    assert.match(text, /collections: listCollections in lib\/data\/collections\.ts line \d+, kept: (no end date, asks again only after updateLocale|60 seconds)/, "how long it is kept is read from the code as it is today")
    assert.match(text, /\ncollections: 0\./)
    assert.match(text, /products: 10\. Every one: collection none\. Grouped by subtitle: Dairy 3, Bakery 1, Produce 2, Pantry 4\./)
    assert.match(text, /product-categories: 4\. Every one: .*products 0/)
    assert.match(text, /"Dairy": in what the shop holds: subtitle of 3 items in products\./)
    assert.match(text, /seed-harbour\.ts line \d+: \["Organic whole milk 1L"/)
    assert.match(text, /"move":"collection"/)
    // The second request is about words: the lookup finds them in the pages.
    const words = landText({ request: R2, as: AS, seen, grounding: ground(R2, seen) })
    assert.match(words, /"Medusa Store": in what the shop holds: nowhere\. In the code:/)
    assert.match(words, /lib\/util\/site\.ts line \d+/)
  } finally { await shop.close() }
})

test("where it lands is held by code: only files the shop front has, and steps that hold against the shop", async () => {
  const shop = await standInShop()
  try {
    const seen = await look({ api: shop.url, key: "pk_test" })
    const landed = checkLanding({ ...LANDED, code: { ...LANDED.code, files: ["lib/data/collections.ts", COLLECTIONS, "lib/data/no-such-file.ts", "../../../etc/passwd", "backend/apps/backend/src/scripts/seed-harbour.ts", "modules/layout/templates/footer/index.tsx", "lib/data/products.ts", "lib/data/regions.ts", "lib/data/categories.ts"] } }, { request: R1, seen })
    assert.deepEqual(landed.parts.map((p) => `${p.service}/${p.way}`), ["catalogue/data", "shop/code"])
    assert.deepEqual(landed.parts[1].files, [COLLECTIONS, "backend/apps/storefront/src/modules/layout/templates/footer/index.tsx", "backend/apps/storefront/src/lib/data/products.ts", "backend/apps/storefront/src/lib/data/regions.ts"])
    assert.equal(landed.parts[0].steps.length, 4)
    // A product the shop does not sell: no steps, and the reason is kept for the ticket.
    const wrong = checkLanding({ ...LANDED, data: { ...LANDED.data, steps: [{ move: "collection", title: "Dairy", products: ["Oat milk 1L"] }] } }, { request: R1, seen })
    assert.equal(wrong.parts[0].steps, undefined); assert.match(wrong.parts[0].no_steps, /does not sell "Oat milk 1L"/)
    // The team has to decide first.
    const undecided = checkLanding({ ...LANDED, data: { needed: true, why: "x", steps: [], decide_first: "Which products belong in which aisle." } }, { request: R1, seen })
    assert.equal(undecided.parts[0].no_steps, "Which products belong in which aisle.")
    // The part to do first comes first.
    assert.deepEqual(checkLanding({ ...LANDED, first: "code" }, { request: R1, seen }).parts.map((p) => p.way), ["code", "data"])
    assert.equal(checkLanding({ ...LANDED, first: "whatever" }, { request: R1, seen }).first, "either")
    const none = checkLanding({ data: { needed: false }, code: { needed: "yes" }, why_not: "The page already does this. See https://example.com/x or mail someone@example.com." }, { request: R1, seen })
    assert.deepEqual(none.parts, []); assert.equal(none.why_not, "The page already does this. See [link removed] or mail [address removed].")
    // A path of the code is no address.
    assert.match(checkLanding({ ...LANDED, code: { ...LANDED.code, why: "It is read in `@lib/data/collections.ts`." } }, { request: R1, seen }).parts[1].why, /@lib\/data\/collections\.ts/)
  } finally { await shop.close() }
})

test("a draft is kept only when all of it applies to the code as it is", async () => {
  const landing = { today: "t", parts: [{ way: "code", what: "w", files: [COLLECTIONS] }] }
  const part = landing.parts[0]
  const model = (reply) => async (system, user) => { assert.equal(system, DRAFT); assert.match(user, /FILE lib\/data\/collections\.ts\n"use server"/); return JSON.stringify(reply) }
  const good = await draftCode({ request: R1, as: AS, landing, part, model: model(DRAFTED) })
  assert.deepEqual(good.changes.map((c) => c.file), [COLLECTIONS])
  assert.equal((await draftCode({ request: R1, as: AS, landing, part, model: model({ changes: [{ file: "lib/data/collections.ts", edits: [{ find: "not in the file", replace: "x" }] }] }) })).why_not, "The drafted change did not apply to the code as it is.")
  assert.equal((await draftCode({ request: R1, as: AS, landing, part, model: model({ changes: [{ file: "lib/data/products.ts", edits: [{ find: "a", replace: "b" }] }] }) })).changes, undefined, "a file that was not given")
  assert.equal((await draftCode({ request: R1, as: AS, landing, part, model: model({ changes: [], why_not: "It cannot be done safely here." }) })).why_not, "It cannot be done safely here.")
  assert.match((await draftCode({ request: R1, as: AS, landing, part: { ...part, files: [] }, model: model(DRAFTED) })).why_not, /could not name a file/)
})

test("a request that needs two teams: two tickets that name each other, the data first", async () => {
  const w = await world()
  try {
    const taken = w.changes.take({ request: R1, as: AS, role: "fresh-marketing", product: "shop" })
    assert.equal(taken.queued, true); assert.match(taken.ref, /^H-[0-9A-F]{6}$/)
    await taken.done
    assert.equal(w.asked.length, 2, "the model is asked twice: where it lands, and the draft")
    assert.deepEqual(w.tickets.map((t) => t.product), ["catalogue", "shop"])
    const [cat, shop] = w.tickets
    // The ticket for the team that owns the data.
    assert.match(cat.description, /^Harbour Fresh marketing team asked: On the home page of our shop/)
    assert.match(cat.description, new RegExp(`Reference: ${taken.ref}\\. The whole trail: https://ati\\.example/ati/ref/${taken.ref}`))
    assert.match(cat.description, /Why this is with Catalogue and stock: The home page groups by collection and the shop holds none\./)
    assert.match(cat.description, /- Make the collection "Dairy" and put 3 products in it: Organic whole milk 1L; Free-range eggs, 10 pack; Greek yoghurt 500g\./)
    assert.match(cat.description, /A person on the team says yes or no/)
    assert.match(cat.description, /set up in backend\/apps\/backend\/src\/scripts\/seed-harbour\.ts\. This change is made in the running shop, not in that file/)
    assert.match(cat.description, /This request has a second part, for Shop front\. Its ticket follows: The shop front keeps the list of collections with no end date/)
    assert.match(cat.description, /This part comes first\. The request is met when both are done\./)
    assert.equal(cat.relates, undefined); assert.equal(cat.count, false); assert.match(cat.theme, /^req-h[0-9a-f]{6}$/)
    // The ticket for the team that owns the pages.
    assert.match(shop.description, /Why this is with Shop front: The shop front keeps the list of collections/)
    assert.match(shop.description, /Suggested change, drafted by the developer agent:\nThe list of collections is asked for again after a minute\.\nFile: backend\/apps\/storefront\/src\/lib\/data\/collections\.ts\nReplace:/)
    assert.match(shop.description, /With:\n\/\/ Asked again after a minute\.\nexport const listCollections/)
    assert.match(shop.description, /This request has a second part, for Catalogue and stock, on that board as CAT-1:/)
    assert.match(shop.description, /The part of Catalogue and stock comes first\./)
    assert.deepEqual(shop.relates, ["CAT-1"]); assert.equal(shop.theme, cat.theme)
    assert.ok(shop.description.length <= 5800 && cat.description.length <= 5800)
    // The draft pull request waits for its ticket, and names both.
    const prs = w.changes.forPullRequests()
    assert.equal(prs.length, 1)
    assert.equal(prs[0].ticket, "SHOP-1"); assert.equal(prs[0].other_ticket, "CAT-1"); assert.equal(prs[0].other_team, "Catalogue and stock"); assert.equal(prs[0].request, true)
    assert.equal(prs[0].finding_id, cat.theme); assert.deepEqual(prs[0].changes.map((c) => c.file), [COLLECTIONS])
    // A person of Catalogue and stock gets the mail, with the same steps and three choices.
    assert.equal(w.mails.length, 1)
    assert.match(w.mails[0].subject, new RegExp(`^\\[${taken.ref}\\] A change waits for your yes: On the home page`))
    assert.match(w.mails[0].text, /The prepared change:\n- Make the collection "Dairy" and put 3 products in it/)
    assert.match(w.mails[0].text, /It is on your board as CAT-1\./)
    assert.match(w.mails[0].text, /Make the change \(advised\):\nhttps:\/\/ati\.example\/ati\/triage\/[\w-]+\?do=do-it/)
    assert.equal(w.shop.db.collections.length, 0, "nothing changed in the shop yet")
    // The trail, for the one who asked.
    const trail = w.changes.trail(taken.ref)
    assert.deepEqual(trail.steps.map((s) => s.what), [
      "The developer agent read the system as it is now",
      "It worked out where the change has to happen: the data (Catalogue and stock) and the code (Shop front)",
      "It prepared 4 steps for the data",
      "It drafted the change for the code, in 1 file",
      "On the board of Catalogue and stock as CAT-1",
      "On the board of Shop front as SHOP-1",
      "A person of Catalogue and stock got a mail with the prepared change",
    ])
    assert.equal(trail.steps[0].reason, "24 pages of the shop front and the code behind them, and what the shop holds: no collections, no locales, 4 product categories, 10 products, 1 region.")
    assert.deepEqual(trail.parts, [{ team: "Catalogue and stock", way: "data", ticket: "CAT-1", url: "https://transformaitive.atlassian.net/browse/CAT-1" }, { team: "Shop front", way: "code", ticket: "SHOP-1", url: "https://transformaitive.atlassian.net/browse/SHOP-1", draft: true }])
    assert.equal(w.changes.trail("H-000000"), null)
  } finally { await w.close() }
})

test("after a person's yes the system makes the change with the team's own rights, and both tickets hear it", async () => {
  const w = await world()
  try {
    const taken = w.changes.take({ request: R1, as: AS, product: "shop" })
    await taken.done
    const key = /triage\/([\w-]+)\?do=do-it/.exec(w.mails[0].text)[1]
    const acts = { "do-it": (item, text) => w.changes.decided(item.ref, "do-it", text), "will-not": (item, text) => w.changes.decided(item.ref, "will-not", text), ask: (item, text) => w.changes.decided(item.ref, "ask", text) }
    const before = w.tickets.length
    const result = await w.triage.choose(key, "do-it", "Yes, make this change.", acts)
    assert.equal(result.status, 200)
    assert.match(result.message, /^The change was made\. Made the collection "Dairy" and put 3 products in it\./)
    assert.deepEqual(w.shop.db.collections.map((c) => c.title), ["Dairy", "Bakery", "Produce", "Pantry"])
    assert.ok(w.shop.db.calls.every((c) => !/^(POST|DELETE) \/admin\/products/.test(c)), "no product was changed")
    assert.equal(w.triage.byRef(taken.ref).state, "changed")
    const [onCat, onShop] = w.tickets.slice(before)
    assert.equal(onCat.product, "catalogue"); assert.match(onCat.description, /^A person on the team said yes: "Yes, make this change\."\nThe system made the change, with the team's own rights:\n- Made the collection "Dairy"/)
    assert.equal(onShop.product, "shop"); assert.match(onShop.description, /^The data part of this request is done \(CAT-1\):/)
    assert.equal(w.changes.trail(taken.ref).parts[0].decided, "do-it")
    // The choice is made once.
    assert.equal((await w.triage.choose(key, "do-it", "Again.", acts)).status, 409)
    assert.equal(w.shop.db.collections.length, 4)
    // Two presses at the same moment: the second one waits for nothing and makes nothing.
    const other = await world()
    try {
      const t2 = other.changes.take({ request: R1, as: AS, product: "shop" })
      await t2.done
      const both = await Promise.all([other.changes.decided(t2.ref, "do-it", "Yes."), other.changes.decided(t2.ref, "do-it", "Yes.")])
      assert.deepEqual(both.map((b) => b.failed ?? "made").sort(), ["busy", "made"])
      assert.equal(other.shop.db.collections.length, 4)
      assert.equal(other.shop.db.calls.filter((c) => c === "POST /admin/collections").length, 4)
    } finally { await other.close() }
  } finally { await w.close() }
})

test("the shop changed while the request waited: nothing is made, and the choice stays open", async () => {
  const w = await world({ land: { ...LANDED, data: { ...LANDED.data, steps: [{ move: "remove_category", name: "Shirts" }, ...LANDED.data.steps] } } })
  try {
    const taken = w.changes.take({ request: `${R1} Remove the category Shirts too.`, as: AS, product: "shop" })
    await taken.done
    const key = /triage\/([\w-]+)\?do=do-it/.exec(w.mails[0].text)[1]
    const acts = { "do-it": (item, text) => w.changes.decided(item.ref, "do-it", text), "will-not": (item, text) => w.changes.decided(item.ref, "will-not", text) }
    w.shop.db.products[0].category_ids.push("pcat_1") // someone put a product in Shirts in the meantime
    const held = await w.triage.choose(key, "do-it", "Yes, make this change.", acts)
    assert.equal(held.again, true)
    assert.match(held.message, /^Nothing was changed\. The shop is no longer as it was when this was prepared: The category "Shirts" holds 1 product/)
    assert.equal(w.shop.db.collections.length, 0); assert.equal(w.shop.db.categories.length, 4)
    assert.equal(w.triage.byRef(taken.ref).state, "waiting")
    // The person says no, with the reason. Both teams hear it.
    const before = w.tickets.length
    const no = await w.triage.choose(key, "will-not", "Shirts is in use again.", acts)
    assert.equal(no.message, "Catalogue and stock will not make this change: Shirts is in use again.")
    assert.equal(w.triage.byRef(taken.ref).state, "not changed")
    assert.match(w.tickets[before].description, /^A person on the team said no: "Shirts is in use again\."\nNothing was changed in the shop\./)
    assert.match(w.tickets[before + 1].description, /^Catalogue and stock will not make the data change of this request \(CAT-1\)/)
  } finally { await w.close() }
})

test("a name that was not copied exactly gets one more try, told what did not hold", async () => {
  const sloppy = { ...LANDED, data: { ...LANDED.data, steps: [{ move: "collection", title: "Dairy", products: ["Organic whole milk", "Free-range eggs 10 pack"] }] } }
  const offDraft = { changes: [{ file: "lib/data/collections.ts", edits: [{ find: 'next,\n  cache: "force-cache",', replace: "x" }] }] }
  const w = await world({ land: [sloppy, LANDED], drafted: [offDraft, DRAFTED] })
  try {
    const taken = w.changes.take({ request: R1, as: AS, product: "shop" })
    await taken.done
    assert.deepEqual(w.asked.map((a) => (a.system === LAND ? "land" : "draft")), ["land", "land", "draft", "draft"])
    assert.match(w.asked[1].user, /^YOUR EARLIER STEPS FOR THE DATA DID NOT HOLD AGAINST THE SHOP\. The shop does not sell "Organic whole milk"\. The shop does not sell "Free-range eggs 10 pack"\. Write every product title/)
    assert.match(w.asked[1].user, /\n\nREQUEST \(from Harbour Fresh marketing team\)\n/)
    assert.match(w.asked[3].user, /^YOUR EARLIER DRAFT DID NOT APPLY TO THE FILES\. The change for lib\/data\/collections\.ts did not apply\./)
    assert.equal(w.changes.find(taken.ref).parts[0].steps.length, 4); assert.equal(w.changes.find(taken.ref).parts[0].gave, undefined)
    assert.equal(w.changes.forPullRequests().length, 1)
    // A second answer that does not hold either is not asked for a third time: the ticket says what did not hold.
    const stuck = await world({ land: sloppy, drafted: offDraft })
    try {
      const t2 = stuck.changes.take({ request: R1, as: AS, product: "shop" })
      await t2.done
      assert.equal(stuck.asked.length, 4)
      assert.match(stuck.tickets[0].description, /The developer agent prepared no steps:\nThe shop does not sell "Organic whole milk"\./)
      assert.match(stuck.tickets[1].description, /has no suggested change:\nThe drafted change did not apply to the code as it is\./)
      assert.equal(stuck.mails.length, 0); assert.deepEqual(stuck.changes.forPullRequests(), [])
    } finally { await stuck.close() }
  } finally { await w.close() }
})

test("the agent can ask to read the code of a part before it says where the change lands", async () => {
  const wants = { read_first: ["modules/home/components/featured-products/index.tsx", "backend/apps/storefront/src/modules/home/components/featured-products/product-rail/index.tsx", "modules/layout/templates/footer/index.tsx", "lib/no-such-file.ts", "../../../../etc/passwd"] }
  const w = await world({ land: [wants, { ...LANDED, read_first: ["lib/data/products.ts"] }] })
  try {
    const taken = w.changes.take({ request: R1, as: AS, product: "shop" })
    await taken.done
    assert.deepEqual(w.asked.map((a) => (a.system === LAND ? "land" : "draft")), ["land", "land", "draft"], "it is given the files once; asking again is not answered")
    const second = w.asked[1].user
    assert.ok(second.length < 19500, `the second question is ${second.length} characters`)
    assert.match(second, /THE FILES YOU ASKED TO READ, AS THEY ARE NOW\. Answer in full now, and leave "read_first" empty\.\nFILE modules\/home\/components\/featured-products\/index\.tsx\nimport \{ HttpTypes \}/)
    assert.match(second, /FILE modules\/home\/components\/featured-products\/product-rail\/index\.tsx\n[\s\S]*collection_id: collection\.id/)
    assert.match(second, /FILE modules\/layout\/templates\/footer\/index\.tsx: too long to show here \(\d+ characters\)\./, "a file that does not fit is named, not cut")
    assert.doesNotMatch(second, /no-such-file|passwd/)
    // The picture narrows to the pages that use those files; what the shop holds and how it reads stay.
    assert.match(second, /Only the \d+ of 24 pages that use the files named below are listed\.\n\/: app\/\[countryCode\]\/\(main\)\/page\.tsx/)
    assert.doesNotMatch(second, /\n\/terms: /); assert.match(second, /products: 10\. Every one: collection none\./); assert.match(second, /collections: listCollections in lib\/data\/collections\.ts/)
    const trail = w.changes.trail(taken.ref)
    assert.deepEqual(trail.steps.slice(0, 3).map((s) => s.what), ["The developer agent read the system as it is now", "It read the code behind the part the request is about", "It worked out where the change has to happen: the data (Catalogue and stock) and the code (Shop front)"])
    assert.equal(trail.steps[1].reason, "modules/home/components/featured-products/index.tsx, modules/home/components/featured-products/product-rail/index.tsx, modules/layout/templates/footer/index.tsx")
    assert.deepEqual(w.tickets.map((t) => t.product), ["catalogue", "shop"])
  } finally { await w.close() }
})

test("an answer that cannot be read is asked for once more", async () => {
  const shop = await standInShop()
  try {
    let n = 0
    const changes = makeChangeRequests({ look: () => look({ api: shop.url, key: "pk" }), ticket: async (t) => ({ created: true, key: `${t.product === "catalogue" ? "CAT" : "SHOP"}-1` }), open: async () => ({ mail: { sent: true } }),
      // The first answer to each question is cut off half-way; the second is whole. The steps use "name" where "title" was asked.
      model: async (system) => { n++; const whole = JSON.stringify(system === LAND ? { ...LANDED, code: { ...LANDED.code, files: ["./src/lib/data/collections.ts"] }, data: { ...LANDED.data, steps: LANDED.data.steps.map(({ title, ...step }) => ({ ...step, name: title })) } } : DRAFTED); return n % 2 ? whole.slice(0, whole.length / 2) : whole } })
    const taken = changes.take({ request: R1, as: AS, product: "shop" })
    await taken.done
    assert.equal(n, 4)
    assert.deepEqual(changes.find(taken.ref).parts.map((p) => [p.way, p.key, p.steps?.length ?? p.proposal?.changes.length]), [["data", "CAT-1", 4], ["code", "SHOP-1", 1]])
  } finally { await shop.close() }
})

test("the draft pull request follows its ticket at once, and its link goes on the ticket", async () => {
  const shop = await standInShop()
  try {
    const tickets = [], asked = []
    let looks = 0
    const changes = makeChangeRequests({ look: () => look({ api: shop.url, key: "pk" }), model: async (system) => JSON.stringify(system === LAND ? LANDED : DRAFTED), open: async () => ({ mail: { sent: true } }), wait: async () => {},
      ticket: async (t) => { tickets.push(t); return { created: true, key: `${t.product === "catalogue" ? "CAT" : "SHOP"}-9`, linked: t.relates ?? [] } },
      start: async () => { asked.push("start"); return { started: true } },
      // The pull request is there at the third look.
      pulls: async (branch) => { asked.push(branch); return ++looks < 3 ? null : "https://github.com/MartijnOost/harbour-pilot/pull/81" } })
    const taken = changes.take({ request: R1, as: AS, product: "shop" })
    await taken.done
    const r = changes.find(taken.ref)
    await r.following
    const branch = `agent-fix/req-${taken.ref.toLowerCase().replace("-", "")}`
    assert.deepEqual(asked, ["start", branch, branch, branch], "the job is started once, after the ticket is on the board")
    assert.equal(tickets.length, 3)
    assert.equal(tickets[2].product, "shop")
    assert.equal(tickets[2].description, "The draft pull request for this ticket: https://github.com/MartijnOost/harbour-pilot/pull/81\nIt is a draft: the team reviews, tests and merges it, or closes it. It can be merged once this ticket is Validated.")
    const trail = changes.trail(taken.ref)
    assert.deepEqual(trail.steps.slice(-2).map((s) => s.what), ["The draft pull request is being opened", "The draft pull request is open, and its link is on the ticket"])
    assert.equal(trail.parts[1].pull_request, "https://github.com/MartijnOost/harbour-pilot/pull/81")
    // Looking again finds nothing more to do.
    assert.equal(await changes.retry(), 0); assert.equal(tickets.length, 3)
    // An address that is not a pull request on GitHub is not taken for one; without a start the job's own round is named.
    const odd = makeChangeRequests({ look: () => look({ api: shop.url, key: "pk" }), model: async (system) => JSON.stringify(system === LAND ? LANDED : DRAFTED), wait: async () => {}, ticket: async (t) => ({ created: true, key: `${t.product === "catalogue" ? "CAT" : "SHOP"}-9`, linked: t.relates ?? [] }), pulls: async () => "https://evil.example/pull/1" })
    const t2 = odd.take({ request: R1, as: AS, product: "shop" }); await t2.done; await odd.find(t2.ref).following
    assert.equal(odd.trail(t2.ref).parts[1].pull_request, undefined)
    assert.equal(odd.trail(t2.ref).steps.at(-1).what, "The draft pull request is opened on the next round, within about ten minutes")
  } finally { await shop.close() }
})

test("the backlog comes first: without a ticket no mail goes out and no pull request is opened", async () => {
  const w = await world({ board: "down" })
  try {
    const taken = w.changes.take({ request: R1, as: AS, product: "shop" })
    await taken.done
    assert.equal(w.tickets.length, 0); assert.equal(w.mails.length, 0); assert.deepEqual(w.changes.forPullRequests(), [])
    assert.equal(w.changes.trail(taken.ref).steps.at(-1).what, "The board of Catalogue and stock did not take it yet")
    assert.equal(w.changes.find(taken.ref).state, "landed")
    // Later the board answers again. Nothing is worked out twice: the tickets are written, in order, and the mail follows.
    w.board = "up"
    // Two runs at once (the timer, and a start that was still busy) write each ticket once.
    assert.deepEqual((await Promise.all([w.changes.retry(), w.changes.retry()])).sort(), [0, 1])
    assert.equal(w.asked.length, 2)
    assert.deepEqual(w.tickets.map((t) => t.product), ["catalogue", "shop"]); assert.deepEqual(w.tickets[1].relates, ["CAT-1"])
    assert.equal(w.mails.length, 1); assert.equal(w.changes.forPullRequests().length, 1)
    assert.equal(await w.changes.retry(), 0)
  } finally { await w.close() }
})

test("a board that does not link the tickets itself: the first ticket gets a line that names the second", async () => {
  const w = await world()
  try {
    w.links = false
    await w.changes.take({ request: R1, as: AS, product: "shop" }).done
    assert.equal(w.tickets.length, 3)
    assert.equal(w.tickets[2].product, "catalogue")
    assert.equal(w.tickets[2].description, "The second part of this request, for Shop front, is on that board as SHOP-1.")
  } finally { await w.close() }
})

test("a request about data only: one ticket for Catalogue and stock, no pull request", async () => {
  const steps = [...["Shirts", "Merch", "Sweatshirts", "Pants"].map((name) => ({ move: "remove_category", name })), ...Object.entries(AISLES).map(([name, products]) => ({ move: "category", name, products }))]
  const w = await world({ land: { understood: "u", today: "The shop holds four categories without products.", data: { needed: true, why: "The categories are the shop's data.", steps }, code: { needed: false }, first: "data" } })
  try {
    const taken = w.changes.take({ request: R3, as: AS, product: "catalogue" })
    await taken.done
    assert.equal(w.asked.length, 1, "no draft is asked for")
    assert.deepEqual(w.tickets.map((t) => t.product), ["catalogue"])
    assert.doesNotMatch(w.tickets[0].description, /second part/)
    assert.match(w.tickets[0].description, /- Remove the category "Shirts"\. It holds no products\./)
    assert.deepEqual(w.changes.forPullRequests(), [])
    const key = /triage\/([\w-]+)\?do=do-it/.exec(w.mails[0].text)[1]
    await w.triage.choose(key, "do-it", "Yes, make this change.", { "do-it": (item, text) => w.changes.decided(item.ref, "do-it", text) })
    assert.deepEqual(w.shop.db.categories.map((c) => c.name).sort(), ["Bakery", "Dairy", "Pantry", "Produce"])
  } finally { await w.close() }
})

test("a request about the pages only: one ticket for Shop front, nobody is mailed", async () => {
  const footer = "backend/apps/storefront/src/modules/layout/components/medusa-cta/index.tsx"
  const w = await world({
    land: { understood: "u", today: "The footer links to Medusa.", data: { needed: false }, code: { needed: true, why: "These are words on the pages.", what: "Take the Medusa links out.", files: ["modules/layout/components/medusa-cta/index.tsx"] }, first: "either" },
    drafted: { changes: [{ file: "modules/layout/components/medusa-cta/index.tsx", edits: [{ find: "this text is not in the file", replace: "" }] }], why_not: "" },
  })
  try {
    const taken = w.changes.take({ request: R2, as: AS, product: "shop" })
    await taken.done
    assert.deepEqual(w.tickets.map((t) => t.product), ["shop"]); assert.equal(w.mails.length, 0)
    assert.match(w.asked[1].user, new RegExp(`FILE ${footer.replace("backend/apps/storefront/src/", "")}`))
    assert.equal(w.asked.length, 3, "a draft that did not apply is asked for once more")
    // The draft did not apply, so the ticket says so and there is no pull request.
    assert.match(w.tickets[0].description, /The developer agent has no suggested change:\nThe drafted change did not apply to the code as it is\.\n\nThere is no pull request for this ticket\./)
    assert.deepEqual(w.changes.forPullRequests(), [])
    assert.equal(w.changes.trail(taken.ref).steps[2].what, "It drafted no change for the code")
  } finally { await w.close() }
})

test("when the agent cannot work it out, the request is still on record, on the board it was asked of", async () => {
  const w = await world({ land: new Error("the model did not answer") })
  try {
    const taken = w.changes.take({ request: R1, as: AS, product: "catalogue" })
    await taken.done
    assert.deepEqual(w.tickets.map((t) => t.product), ["catalogue"]); assert.equal(w.mails.length, 0)
    assert.match(w.tickets[0].description, /has no change to suggest:\nThe developer agent could not work this out just now \(the model did not answer\)\./)
    const nothing = await world({ land: { data: { needed: false }, code: { needed: false }, why_not: "The home page already groups by collection." } })
    try {
      await nothing.changes.take({ request: R1, as: AS, product: "orders" }).done
      assert.deepEqual(nothing.tickets.map((t) => t.product), ["shop"], "a service without a board of its own: the shop front's")
      assert.match(nothing.tickets[0].description, /The home page already groups by collection\./)
    } finally { await nothing.close() }
  } finally { await w.close() }
})

test("asked twice in a row is one request, and a day has a limit", async () => {
  const w = await world()
  try {
    const one = w.changes.take({ request: R1, as: AS, product: "shop" })
    const two = w.changes.take({ request: R1, as: AS, product: "shop" })
    assert.equal(two.ref, one.ref); assert.equal(two.again, true)
    await one.done
    assert.equal(w.tickets.length, 2)
    assert.equal(w.changes.take({ request: "  ", as: AS }).queued, false)
    for (let i = 0; i < 11; i++) w.changes.take({ request: `Change number ${i}`, as: AS, product: "shop" })
    const over = w.changes.take({ request: "One more change", as: AS, product: "shop" })
    assert.deepEqual(over, { queued: false, why: "Today's limit for change requests is reached." })
    assert.deepEqual(w.changes.summary().requests, 12)
  } finally { await w.close() }
})

test("what is kept survives a restart, and a restart in the middle of the work is picked up again", async () => {
  const file = join(tmpdir(), `change-requests-${process.pid}.json`)
  writeFileSync(file, JSON.stringify({ requests: [{ ref: "H-AB12CD", at: "2026-12-19T20:00:00.000Z", as: AS, role: "fresh-marketing", request: R1, product: "shop", state: "reading", steps: [], parts: [] }] }))
  const shop = await standInShop()
  try {
    const tickets = []
    const changes = makeChangeRequests({ file, now: () => new Date("2026-12-19T20:10:00Z"), look: () => look({ api: shop.url, key: "pk" }), model: async (system) => JSON.stringify(system === LAND ? LANDED : DRAFTED), ticket: async (t) => { tickets.push(t); return { created: true, key: `${t.product === "catalogue" ? "CAT" : "SHOP"}-5` } }, open: async () => ({ mail: { sent: false, why: "no mail service is connected" } }) })
    assert.equal(changes.trail("H-AB12CD").state, "reading")
    assert.equal(await changes.retry(), 1)
    assert.equal(changes.trail("H-AB12CD").state, "on the board")
    assert.equal(changes.trail("H-AB12CD").steps.at(-1).reason, "No mail went out (no mail service is connected).")
    const again = makeChangeRequests({ file, now: () => new Date("2026-12-19T20:20:00Z"), model: async () => { throw new Error("not asked again") }, ticket: async () => { throw new Error("not written again") } })
    assert.equal(again.forPullRequests()[0].ticket, "SHOP-5")
    assert.equal(await again.retry(), 0)
  } finally { await shop.close() }
})

test("the ticket for one team's part reads as plain words, and its theme is one the board accepts", () => {
  const landing = { today: "The page is empty.", first: "either" }
  const none = partTicket({ ref: "H-7K3Q9A", request: "x", as: "a", landing: { why_not: "no" }, part: { service: "shop", way: "none", why: "Nothing has to change." } })
  assert.match(none.theme, /^[a-z0-9][a-z0-9-]{0,29}$/); assert.equal(none.theme, "req-h7k3q9a")
  assert.deepEqual(none.labels, ["change-request", "developer-agent"]); assert.equal(none.relates, undefined)
  assert.match(none.description, /^a asked: x\nReference: H-7K3Q9A\n\nThe developer agent read the system and has no change to suggest:\nNothing has to change\./)
  const noSteps = partTicket({ ref: "H-7K3Q9A", request: "x", as: "a", landing, part: { service: "catalogue", way: "data", why: "w", no_steps: "The shop does not sell \"Oat milk\"." }, other: { service: "shop", way: "code", why: "c", key: "SHOP-2" } })
  assert.match(noSteps.description, /The developer agent prepared no steps:\nThe shop does not sell "Oat milk"\.\n\nNothing waits for a yes\./)
  assert.match(noSteps.description, /The two parts can be done in either order\./)
  assert.deepEqual(noSteps.relates, ["SHOP-2"])
  const many = partTicket({ ref: "H-7K3Q9A", request: "x", as: "a", landing, part: { service: "shop", way: "code", why: "w", what: "wh", proposal: { explanation: "e", changes: [{ file: "a.tsx", edits: Array.from({ length: 4 }, (_, i) => ({ find: `f${i}`, replace: `r${i}` })) }, { file: "b.tsx", edits: [{ find: "f9", replace: "r9" }] }] } } })
  assert.match(many.description, /File: a\.tsx\nReplace:\nf0\nWith:\nr0/); assert.match(many.description, /File: b\.tsx\n\(and 1 more edit: see the draft pull request\)/)
  assert.match(many.description, /A draft pull request with this change is opened right after this ticket and names it\. Its link follows here as a comment\./)
})

test("only a Harbour team's request for a change becomes a change request", async () => {
  assert.deepEqual(NODES.filter((n) => n.board).map((n) => n.id), ["catalogue", "shop"])
  assert.ok(LINT.asks_change)
  const fx = (name, obj) => { const p = join(tmpdir(), `cr-${process.pid}-${name}`); writeFileSync(p, JSON.stringify(obj)); return p }
  process.env.VISITOR_AGENT_FIXTURE = fx("a.json", { say: "", request: "Show the products on the shop's home page, grouped by aisle." })
  const scores = { about_promotions: 0.05, about_catalogue: 0.1, about_orders: 0.02, about_accounts: 0.02, about_shop: 0.95, new_capability: 0.3, for_someone_else: 0.02 }
  const messages = [{ who: "you", text: "Show the products on the shop's home page, grouped by aisle." }]
  const queued = [], kept = []
  const deps = { reference: "r1", changeRequest: (r) => { queued.push(r); return { queued: true, ref: "H-7K3Q9A", trail: "https://ati.example/ati/ref/H-7K3Q9A" } }, unplaced: (e) => kept.push(e), frontDoor: async () => { throw new Error("not asked") } }
  const team = { id: "fresh-marketing", label: AS }
  try {
    process.env.VISITOR_LINT_FIXTURE = fx("l.json", { ...scores, asks_change: 0.95 })
    const out = await turn({ role: team, messages }, deps)
    assert.deepEqual(out.routed, { to: "shop", label: "Shop front", front_door: false, change_request: true, ref: "H-7K3Q9A", trail: "https://ati.example/ati/ref/H-7K3Q9A" })
    assert.deepEqual(queued, [{ request: "Show the products on the shop's home page, grouped by aisle.", as: AS, product: "shop" }]); assert.equal(kept.length, 0)
    assert.match(out.say, /I gave it to the developer agent \(reference H-7K3Q9A\)\..*Nothing changes until that team says yes\. Follow it here: https:\/\/ati\.example\/ati\/ref\/H-7K3Q9A$/)
    // The same for a request the typed questions place with Catalogue and stock.
    process.env.VISITOR_LINT_FIXTURE = fx("l2.json", { ...scores, about_shop: 0.2, about_catalogue: 0.95, asks_change: 0.9 })
    assert.equal((await turn({ role: team, messages }, deps)).routed.change_request, true); assert.equal(queued[1].product, "catalogue")
    // The shop front and the catalogue both stand out: the visitor is not asked to choose, the developer agent works it out.
    process.env.VISITOR_LINT_FIXTURE = fx("l2b.json", { ...scores, about_shop: 0.9, about_catalogue: 0.85, asks_change: 0.9 })
    const both = await turn({ role: team, messages }, deps)
    assert.equal(both.routed.change_request, true); assert.equal(both.choices, undefined); assert.equal(queued[2].product, "shop")
    // With a service that has an agent in the tie, the visitor still chooses.
    process.env.VISITOR_LINT_FIXTURE = fx("l2c.json", { ...scores, about_shop: 0.9, about_promotions: 0.85, asks_change: 0.9 })
    assert.equal((await turn({ role: team, messages }, deps)).routed.hold, "unclear")
    queued.pop(); kept.length = 0
    // A question about the shop is no change request: it is noted, as before.
    process.env.VISITOR_LINT_FIXTURE = fx("l3.json", { ...scores, asks_change: 0.2 })
    const question = await turn({ role: team, messages }, deps)
    assert.equal(question.routed.change_request, undefined); assert.equal(queued.length, 2); assert.equal(kept.length, 1)
    // Not for a typed role, not for a requester that only proposes, not in a QA run, and not when today's limit is reached.
    process.env.VISITOR_LINT_FIXTURE = fx("l4.json", { ...scores, asks_change: 0.95 })
    assert.equal((await turn({ role: { ...team, label: "store manager", typed: true, proposes: true }, messages }, deps)).routed.change_request, undefined)
    assert.equal((await turn({ role: { id: "purchasing", label: "Purchasing team", proposes: true }, messages }, deps)).routed.change_request, undefined)
    assert.equal((await turn({ role: team, messages }, { ...deps, tickets: false })).routed.change_request, undefined)
    assert.equal((await turn({ role: team, messages }, { ...deps, changeRequest: () => ({ queued: false }) })).routed.change_request, undefined)
    assert.equal(queued.length, 2)
  } finally { delete process.env.VISITOR_AGENT_FIXTURE; delete process.env.VISITOR_LINT_FIXTURE }
})

test("a ticket's title says what is asked, and is never cut in the middle of a word", () => {
  assert.equal(titleOf("On behalf of the Harbour Fresh marketing team: please make the home page of our shop show products grouped by aisle (Dairy, Bakery, Produce and so on), instead of the empty page it shows now."), "Change request: Make the home page of our shop show products grouped by aisle (Dairy, Bakery, Produce and so on), instead of…")
  assert.equal(titleOf("Remove the Medusa links from the footer."), "Change request: Remove the Medusa links from the footer.")
  assert.equal(titleOf("  "), "Change request: A change")
  assert.ok(titleOf("word ".repeat(100)).length <= 127)
  assert.equal(partTicket({ ref: "H-7K3Q9A", request: "On behalf of us: please remove the footer", as: "a", landing: {}, part: { service: "shop", way: "none", why: "x" } }).summary, "Change request: Remove the footer")
})

test("the job that opens the draft is started once, once more after two minutes without a draft, and not again when it is looked for again", async () => {
  const shop = await standInShop()
  try {
    let starts = 0
    const changes = makeChangeRequests({ look: () => look({ api: shop.url, key: "pk" }), model: async (system) => JSON.stringify(system === LAND ? LANDED : DRAFTED), wait: async () => {},
      ticket: async (t) => ({ created: true, key: `${t.product === "catalogue" ? "CAT" : "SHOP"}-9`, linked: t.relates ?? [] }), start: async () => { starts++; return { started: true } }, pulls: async () => null })
    const taken = changes.take({ request: R1, as: AS, product: "shop" }); await taken.done; await changes.find(taken.ref).following
    assert.equal(starts, 2, "once, and once more when no draft came")
    await changes.retry(); await new Promise((r) => setTimeout(r, 20))
    assert.equal(starts, 2)
  } finally { await shop.close() }
})

test("the review: In Review when the draft is open, the check on the draft, and Done after the deploy, each once", async () => {
  const shop = await standInShop()
  try {
    const tickets = [], moves = [], reviews = [], asks = []
    let pr = { found: true, open: true, merged: false }, deployed = false, verdict = { done: true, found: "The home page shows Dairy, Bakery and Produce." }
    const changes = makeChangeRequests({ look: () => look({ api: shop.url, key: "pk" }), open: async () => ({ mail: { sent: true } }), wait: async () => {},
      model: async (system) => { asks.push(system === VERIFY ? "verify" : "other"); return JSON.stringify(system === LAND ? LANDED : system === VERIFY ? verdict : DRAFTED) },
      ticket: async (t) => { tickets.push(t); return { created: true, key: `${t.product === "catalogue" ? "CAT" : "SHOP"}-9`, linked: t.relates ?? [] } },
      start: async () => ({ started: true }), pulls: async () => "https://github.com/MartijnOost/harbour-shop/pull/5",
      move: async (key, to) => { moves.push(`${key} ${to}`); return { moved: true } },
      review: async (branch, key) => { reviews.push(key); return pr },
      deployed: async (sha) => deployed && sha === "def456" })
    const taken = changes.take({ request: R1, as: AS, product: "shop" })
    await taken.done
    await changes.find(taken.ref).following
    assert.deepEqual(moves, ["SHOP-9 In Review"], "in review as soon as the draft is open")
    // Open and not merged: the check is kept up to date, nothing else happens.
    assert.equal(await changes.watch(), 1)
    assert.deepEqual(reviews, ["SHOP-9"]); assert.deepEqual(moves, ["SHOP-9 In Review"]); assert.ok(!asks.includes("verify"))
    // Merged, not yet deployed: no check of the shop yet.
    pr = { found: true, open: false, merged: true, merged_sha: "def456" }
    await changes.watch()
    assert.ok(!asks.includes("verify"))
    assert.equal(changes.trail(taken.ref).steps.at(-1).what, "The draft pull request is merged")
    // Deployed: the agent checks the shop, says so on the ticket, and the ticket is done.
    deployed = true
    const before = tickets.length
    await changes.watch()
    assert.equal(asks.filter((a) => a === "verify").length, 1)
    assert.deepEqual(moves, ["SHOP-9 In Review", "SHOP-9 Done"])
    assert.equal(tickets.length, before + 1)
    assert.match(tickets.at(-1).description, /^Checked after the deploy: the shop does what was asked\.\nWhat the agent saw: The home page shows Dairy, Bakery and Produce\./)
    // Looking again does nothing more: no second check, no second move, no second comment.
    assert.equal(await changes.watch(), 0)
    assert.equal(asks.filter((a) => a === "verify").length, 1); assert.equal(moves.length, 2); assert.equal(tickets.length, before + 1)
  } finally { await shop.close() }
})

test("after the deploy, a shop that does not do it yet sends the ticket back to In Progress", async () => {
  const shop = await standInShop()
  try {
    const tickets = [], moves = []
    const changes = makeChangeRequests({ look: () => look({ api: shop.url, key: "pk" }), open: async () => ({ mail: { sent: true } }), wait: async () => {},
      model: async (system) => JSON.stringify(system === LAND ? LANDED : system === VERIFY ? { done: false, found: "The home page is still empty." } : DRAFTED),
      ticket: async (t) => { tickets.push(t); return { created: true, key: `${t.product === "catalogue" ? "CAT" : "SHOP"}-9`, linked: t.relates ?? [] } },
      start: async () => ({ started: true }), pulls: async () => "https://github.com/MartijnOost/harbour-shop/pull/5",
      move: async (key, to) => { moves.push(to); return { moved: true } },
      review: async () => ({ found: true, open: false, merged: true, merged_sha: "def456" }), deployed: async () => true })
    const taken = changes.take({ request: R1, as: AS, product: "shop" })
    await taken.done
    await changes.find(taken.ref).following
    await changes.watch()
    assert.deepEqual(moves, ["In Review", "In Progress"])
    assert.match(tickets.at(-1).description, /does not do what was asked yet\. The ticket goes back to In Progress\.\nWhat the agent saw: The home page is still empty\./)
  } finally { await shop.close() }
})

test("a draft closed without a merge is left alone, and a commit counts as deployed only when the shop holds it", async () => {
  const shop = await standInShop()
  try {
    const moves = []
    const changes = makeChangeRequests({ look: () => look({ api: shop.url, key: "pk" }), open: async () => ({ mail: { sent: true } }), wait: async () => {},
      model: async (system) => JSON.stringify(system === LAND ? LANDED : DRAFTED), ticket: async (t) => ({ created: true, key: `${t.product === "catalogue" ? "CAT" : "SHOP"}-9`, linked: [] }),
      start: async () => ({ started: true }), pulls: async () => "https://github.com/MartijnOost/harbour-shop/pull/5",
      move: async (key, to) => { moves.push(to); return { moved: true } }, review: async () => ({ found: true, open: false, merged: false }) })
    const taken = changes.take({ request: R1, as: AS, product: "shop" })
    await taken.done
    await changes.find(taken.ref).following
    await changes.watch()
    assert.equal(changes.trail(taken.ref).steps.at(-1).what, "The draft pull request was closed without a merge")
    assert.equal(await changes.watch(), 0); assert.deepEqual(moves, ["In Review"])
  } finally { await shop.close() }
  assert.equal(deployedHere("not a commit"), false)
  assert.equal(deployedHere("0".repeat(40)), false)
})

test("stuck on a part, the agent asks its team on the ticket, reads the answer, and works it out again with it", async () => {
  const shop = await standInShop()
  try {
    const tickets = [], opened = [], asks = []
    let t = new Date("2026-12-20T20:00:00Z"), lands = 0, answers = []
    const STUCK = { ...LANDED, data: { needed: true, why: "The products hold no aisle grouping.", steps: [], decide_first: "" }, code: { needed: false } }
    const DATA_ONLY = { ...LANDED, code: { needed: false } }
    const changes = makeChangeRequests({ look: () => look({ api: shop.url, key: "pk" }), wait: async () => {}, now: () => t,
      model: async (system, user) => {
        asks.push(system === LAND ? "land" : system === ASK ? "ask" : system === READ ? "read" : "other")
        if (system === LAND) return JSON.stringify(++lands === 1 ? STUCK : DATA_ONLY)
        if (system === ASK) return JSON.stringify({ question: "Which aisle does each product belong to?", options: ["Use the subtitle of each product as its aisle.", "You make the change by hand.", "You will not make it."], recommended: 1, why: "The subtitles already name the aisles." })
        if (system === READ) { assert.match(user, /Use the subtitle/); return JSON.stringify({ decision: "again", said: "Use each product's subtitle as its aisle.", reply: "Thank you, I prepare it with the subtitles." }) }
        return JSON.stringify(DRAFTED)
      },
      ticket: async (x) => { tickets.push(x); return { created: true, key: "CAT-9", linked: [] } },
      open: async (prepared) => { opened.push(prepared); return { mail: { sent: true } } },
      comments: async (key, since) => answers.filter((a) => a.at > since) })
    const taken = changes.take({ request: R1, as: AS, product: "shop" })
    await taken.done
    const r = changes.find(taken.ref)
    const asked = tickets.at(-1).description
    assert.match(asked, /^Developer agent: Which aisle does each product belong to\?\n1\. Use the subtitle of each product as its aisle\.\n2\. You make the change by hand\.\n3\. You will not make it\.\nI recommend 1: The subtitles already name the aisles\./)
    assert.equal(opened.length, 0, "nothing waits for a yes yet")
    // No answer yet: nothing happens. After a day: one reminder, not two.
    assert.equal(await changes.listen(), 1); assert.equal(tickets.length, 2)
    t = new Date("2026-12-21T21:00:00Z")
    await changes.listen(); await changes.listen()
    assert.equal(tickets.length, 3); assert.match(tickets.at(-1).description, /^Developer agent: a reminder of my question above\./)
    // The team answers: the agent works it out again, and the prepared change goes to a person for a yes.
    answers = [{ at: "2026-12-21T21:30:00Z", who: "Anna", text: "Use the subtitles, option 1." }]
    t = new Date("2026-12-21T21:35:00Z")
    await changes.listen()
    assert.equal(lands, 2)
    assert.equal(opened.length, 1, "the prepared change went to a person")
    assert.equal(r.parts[0].key, "CAT-9", "the part keeps its ticket")
    assert.ok(r.parts[0].steps?.length)
    assert.ok(tickets.some((x) => /^Developer agent: Thank you\. I work the change out again with what you said/.test(x.description)))
    assert.ok(tickets.some((x) => /^Developer agent: With what you said, I prepared 4 steps\./.test(x.description)), "it says what it prepared")
    const whats = r.steps.map((s) => s.what)
    assert.ok(whats.indexOf("Catalogue and stock answered on CAT-9") < whats.indexOf("The developer agent works it out again, with what the team said"))
    assert.ok(whats.indexOf("The developer agent works it out again, with what the team said") < whats.lastIndexOf("It prepared 4 steps for the data"))
    // Nothing more is open: looking again does nothing.
    assert.equal(await changes.listen(), 0)
  } finally { await shop.close() }
})

test("an answer the agent cannot read keeps the question open; by hand closes it without working it out again", async () => {
  const shop = await standInShop()
  try {
    const tickets = []
    let lands = 0, decision = "unclear"
    const changes = makeChangeRequests({ look: () => look({ api: shop.url, key: "pk" }), wait: async () => {}, now: () => new Date("2026-12-20T20:00:00Z"),
      model: async (system) => system === LAND ? (lands++, JSON.stringify({ ...LANDED, data: { needed: true, why: "x", steps: [] }, code: { needed: false } })) : system === ASK ? "not json" : JSON.stringify({ decision, said: "They ask what an aisle is.", reply: "An aisle is a group of products, like Dairy." }),
      ticket: async (x) => { tickets.push(x); return { created: true, key: "CAT-9", linked: [] } },
      comments: async () => [{ at: "2026-12-20T20:30:00Z", who: "Bo", text: "What do you mean by aisle?" }] })
    const taken = changes.take({ request: R1, as: AS, product: "shop" })
    await taken.done
    assert.match(tickets.at(-1).description, /^Developer agent: I could not prepare this part\. How do you want to go on\?/, "a plain question when the model gives none")
    await changes.listen()
    assert.ok(changes.find(taken.ref).parts[0].question.open)
    assert.match(tickets.at(-1).description, /^Developer agent: An aisle is a group of products/)
    decision = "by_hand"
    await changes.listen()
    assert.equal(changes.find(taken.ref).parts[0].question.open, false)
    assert.equal(lands, 1, "not worked out again")
    assert.equal(tickets.at(-1).description, "Developer agent: Understood: you make this change by hand. I do nothing more on this part.", "the model's own words promise nothing here")
    assert.equal(changes.trail(taken.ref).steps.at(-1).what, "Catalogue and stock answered on CAT-9")
  } finally { await shop.close() }
})

test("an answer the model could not read is read again the next time, not skipped", async () => {
  const shop = await standInShop()
  try {
    const tickets = []
    let fail = true, reads = 0
    const changes = makeChangeRequests({ look: () => look({ api: shop.url, key: "pk" }), wait: async () => {}, now: () => new Date("2026-12-20T20:00:00Z"),
      model: async (system) => {
        if (system === LAND) return JSON.stringify({ ...LANDED, data: { needed: true, why: "x", steps: [] }, code: { needed: false } })
        if (system === ASK) return JSON.stringify({ question: "Which?", options: ["A", "B"], recommended: 1, why: "y" })
        reads++
        if (fail) throw new Error("the model did not answer")
        return JSON.stringify({ decision: "by_hand", said: "They do it by hand.", reply: "Understood." })
      },
      ticket: async (x) => { tickets.push(x); return { created: true, key: "CAT-9", linked: [] } },
      comments: async (key, since) => [{ at: "2026-12-20T20:30:00Z", who: "Bo", text: "We do it by hand." }].filter((c) => c.at > since) })
    const taken = changes.take({ request: R1, as: AS, product: "shop" })
    await taken.done
    await changes.listen()
    assert.ok(changes.find(taken.ref).parts[0].question.open)
    fail = false
    await changes.listen()
    assert.equal(reads >= 2, true)
    assert.equal(changes.find(taken.ref).parts[0].question.open, false)
    assert.match(tickets.at(-1).description, /^Developer agent: Understood: you make this change by hand\. I do nothing more on this part\./)
  } finally { await shop.close() }
})

test("worked out again and still stuck: a second question, never a second question and a goodbye at once; after round two, a plain goodbye", async () => {
  const shop = await standInShop()
  try {
    const tickets = []
    let answers = [], t = new Date("2026-12-20T20:00:00Z")
    const changes = makeChangeRequests({ look: () => look({ api: shop.url, key: "pk" }), wait: async () => {}, now: () => t,
      model: async (system) => system === LAND ? JSON.stringify({ ...LANDED, data: { needed: true, why: "x", steps: [] }, code: { needed: false } })
        : system === ASK ? JSON.stringify({ question: "Where is the data?", options: ["Tell me", "By hand"], recommended: 1, why: "y" })
        : JSON.stringify({ decision: "again", said: "They send a sheet later." }),
      ticket: async (x) => { tickets.push(x); return { created: true, key: "CAT-9", linked: [] } },
      comments: async (key, since) => answers.filter((c) => c.at > since) })
    const taken = changes.take({ request: R1, as: AS, product: "shop" })
    await taken.done
    answers = [{ at: "2026-12-20T20:30:00Z", who: "Bo", text: "A sheet follows later." }]
    t = new Date("2026-12-20T20:35:00Z")
    const before = tickets.length
    await changes.listen()
    const after1 = tickets.slice(before).map((x) => x.description.split("\n")[0])
    assert.deepEqual(after1.filter((d) => /^Developer agent: Where is the data\?/.test(d)).length, 1, "one second question")
    assert.ok(!after1.some((d) => /It stays with you/.test(d)), "no goodbye in the same breath")
    answers.push({ at: "2026-12-20T20:40:00Z", who: "Bo", text: "Still the sheet, later." })
    t = new Date("2026-12-20T20:45:00Z")
    await changes.listen()
    assert.match(tickets.at(-1).description, /^Developer agent: I worked it out again with what you said, but I still cannot prepare this part\. .*It stays with you, to do by hand\.$/s)
    assert.equal(changes.find(taken.ref).parts[0].question.rounds, 2)
    assert.equal(await changes.listen(), 0, "no third question")
  } finally { await shop.close() }
})

test("both parts stuck: only the team whose part comes first is asked; the other waits, is linked as blocked, and is asked once the first is clear", async () => {
  const shop = await standInShop()
  try {
    const tickets = [], links = []
    let answers = [], t = new Date("2026-12-20T20:00:00Z"), lands = 0
    const BOTH = { ...LANDED, data: { needed: true, why: "x", steps: [] }, code: { needed: true, why: "y", what: "Show allergens.", files: ["lib/data/collections.ts"] }, first: "data" }
    const changes = makeChangeRequests({ look: () => look({ api: shop.url, key: "pk" }), wait: async () => {}, now: () => t,
      model: async (system, user) => {
        if (system === LAND) { lands++; return JSON.stringify(BOTH) }
        if (system === ASK) return JSON.stringify({ question: /THE TEAM: Catalogue/.test(user) ? "Where is the data?" : "How should the page show it?", options: ["One", "Two"], recommended: 1, why: "z" })
        if (system === READ) return JSON.stringify({ decision: "by_hand", said: "They enter it by hand." })
        return JSON.stringify({ changes: [], explanation: "", why_not: "There is no data to show yet." })
      },
      ticket: async (x) => { tickets.push(x); return { created: true, key: x.product === "catalogue" ? "CAT-9" : "SHOP-9", linked: [] } },
      comments: async (key, since) => answers.filter((c) => c.key === key && c.at > since),
      link: async (blocker, blocked) => { links.push(`${blocker} blocks ${blocked}`); return { linked: true } } })
    const taken = changes.take({ request: R1, as: AS, product: "shop" })
    await taken.done
    const r = changes.find(taken.ref)
    const cat = r.parts.find((p) => p.way === "data"), shopPart = r.parts.find((p) => p.way === "code")
    assert.ok(cat.question?.open, "the first team is asked")
    assert.equal(shopPart.question, undefined, "the second team is not asked yet")
    assert.deepEqual(links, ["CAT-9 blocks SHOP-9"])
    assert.ok(tickets.some((x) => x.product !== "catalogue" && /^Developer agent: This part waits for the answer on CAT-9/.test(x.description ?? "")))
    // Looking again does not say it twice.
    await changes.listen()
    assert.equal(tickets.filter((x) => /This part waits for the answer/.test(x.description ?? "")).length, 1)
    // The first team decides: by hand. Now the second team is asked, once.
    answers = [{ key: "CAT-9", at: "2026-12-20T20:30:00Z", who: "Bo", text: "We enter it by hand." }]
    t = new Date("2026-12-20T20:35:00Z")
    await changes.listen()
    assert.equal(cat.question.open, false)
    assert.ok(shopPart.question?.open, "the second team's turn")
    assert.equal(tickets.filter((x) => /How should the page show it\?/.test(x.description ?? "")).length, 1)
    assert.equal(links.length, 1)
  } finally { await shop.close() }
})

test("a ticket that is done on the board: the agent stops asking and reminding there", async () => {
  const shop = await standInShop()
  try {
    const tickets = []
    let status = "Backlog", t = new Date("2026-12-20T20:00:00Z")
    const changes = makeChangeRequests({ look: () => look({ api: shop.url, key: "pk" }), wait: async () => {}, now: () => t,
      model: async (system) => system === LAND ? JSON.stringify({ ...LANDED, data: { needed: true, why: "x", steps: [] }, code: { needed: false } })
        : JSON.stringify({ question: "Where is the data?", options: ["One", "Two"], recommended: 1, why: "z" }),
      ticket: async (x) => { tickets.push(x); return { created: true, key: "CAT-9", linked: [] } },
      comments: async () => ({ comments: [], status }) })
    const taken = changes.take({ request: R1, as: AS, product: "shop" })
    await taken.done
    status = "Done"
    t = new Date("2026-12-22T20:00:00Z")
    const before = tickets.length
    await changes.listen()
    assert.equal(tickets.length, before, "no reminder on a done ticket")
    assert.equal(changes.find(taken.ref).parts[0].question.open, false)
    assert.equal(changes.trail(taken.ref).steps.at(-1).what, "CAT-9 is Done on the board")
    assert.equal(await changes.listen(), 0)
  } finally { await shop.close() }
})

test("the same change asked again joins the one on the boards: no second ticket or draft, its teams hear of it there", async () => {
  const shop = await standInShop()
  try {
    const tickets = [], sameAsks = []
    let lands = 0, twin = null
    const changes = makeChangeRequests({ look: () => look({ api: shop.url, key: "pk" }), open: async () => ({ mail: { sent: true } }), wait: async () => {},
      model: async (system, user) => {
        if (system === SAME) { sameAsks.push(user); return JSON.stringify({ same: twin, why: "Both ask for pictures on the products." }) }
        if (system === LAND) { lands++; return JSON.stringify(LANDED) }
        return JSON.stringify(DRAFTED)
      },
      ticket: async (x) => { tickets.push(x); return { created: true, key: `${x.product === "catalogue" ? "CAT" : "SHOP"}-${tickets.length}`, linked: x.relates ?? [] } } })
    const first = changes.take({ request: R1, as: AS, product: "shop" })
    await first.done
    assert.equal(sameAsks.length, 0, "nothing on the boards yet: nothing to compare with")
    const made = tickets.length
    // Something else: compared, not the same, so worked out as usual.
    twin = null
    const other = changes.take({ request: "Please show the opening hours in the footer.", as: AS, product: "shop" })
    await other.done
    assert.equal(lands, 2)
    // The same change in other words: it joins the first.
    twin = first.ref.toLowerCase()
    const before = tickets.length
    const again = changes.take({ request: "Group the products in the shop by aisle please.", as: "Purchasing team", product: "shop" })
    await again.done
    assert.equal(lands, 2, "not worked out again")
    const added = tickets.slice(before)
    assert.ok(added.length >= 1 && added.every((x) => /^Developer agent: The same change was asked again, by Purchasing team \(reference H-/.test(x.description)), "only comments on the first request's tickets")
    const trail = changes.trail(again.ref)
    assert.equal(trail.joined, first.ref)
    assert.equal(trail.state, "joined")
    assert.deepEqual(trail.parts.map((p) => p.ticket), changes.trail(first.ref).parts.map((p) => p.ticket))
    assert.equal(changes.trail(first.ref).steps.at(-1).what.startsWith(`Asked again as ${again.ref}`) || changes.trail(first.ref).steps.some((s) => s.what === `Asked again as ${again.ref}, by Purchasing team`), true)
    assert.ok(made > 0)
  } finally { await shop.close() }
})

test("a request whose tickets are all done on the boards is not joined: compared again without it", async () => {
  const shop = await standInShop()
  try {
    const tickets = [], picks = []
    let first = null, lands = 0
    const done = new Set()
    const changes = makeChangeRequests({ look: () => look({ api: shop.url, key: "pk" }), open: async () => ({ mail: { sent: true } }), wait: async () => {},
      model: async (system, user) => {
        if (system === SAME) { picks.push(user); return JSON.stringify({ same: user.includes(first) ? first : null, why: "Same." }) }
        if (system === LAND) { lands++; return JSON.stringify(LANDED) }
        return JSON.stringify(DRAFTED)
      },
      ticket: async (x) => { tickets.push(x); return { created: true, key: `${x.product === "catalogue" ? "CAT" : "SHOP"}-${tickets.length}`, linked: x.relates ?? [] } },
      comments: async (key) => ({ comments: [], status: done.has(key) ? "Done" : "Backlog" }) })
    const a = changes.take({ request: R1, as: AS, product: "shop" }); await a.done
    first = a.ref
    for (const p of changes.find(a.ref).parts) if (p.key) done.add(p.key)
    const before = tickets.length
    const b = changes.take({ request: "Group the products by aisle.", as: AS, product: "shop" }); await b.done
    assert.equal(changes.trail(b.ref).joined, undefined, "not joined to a request that is done")
    assert.equal(lands, 2, "worked out as a new request")
    assert.ok(tickets.slice(before).every((x) => !/asked again/.test(x.description ?? "")), "no comment on done tickets")
    assert.ok(changes.find(a.ref).parts.every((p) => !p.key || p.closed))
  } finally { await shop.close() }
})

// ---- A missing kind of step ------------------------------------------------------------------------

const ORIGIN = "Show on every product page which country the product comes from. All of them come from the Netherlands."
const MOVES_END = (() => { const t = readFileSync(new URL("./catalogue-change.mjs", import.meta.url), "utf8"); const at = t.indexOf('  { move: "remove_category"'); return t.slice(at, t.indexOf("\n", at)) })()
const NEEDS_ORIGIN = {
  understood: "Show the country of origin on every product page.",
  today: "The product page shows a product's country of origin when it is set. No product has one.",
  data: { needed: true, why: "No product has a country of origin.", steps: [], missing: "Set the country of origin of named products." },
  code: { needed: false }, first: "data",
}
const TEST_TEXT = `import { test } from "node:test"\nimport assert from "node:assert/strict"\nimport { checkPlan, carryOut } from "./catalogue-change.mjs"\n\ntest("a country of origin is set", async () => {\n  const calls = []\n  const fetchFn = async (url, init) => { calls.push([init.method, url]); return { ok: true, json: async () => ({ products: [] }) } }\n  assert.ok(Array.isArray(calls))\n})\n`
/** An answer for a kind of step as the model writes it: a JSON head, then the edits and the test between marker lines. */
const kindText = ({ changes = [], test = "", ...head }) => [JSON.stringify(head), ...changes.flatMap((c) => c.edits.flatMap((e) => [`===FIND ${c.file}===`, e.find, "===REPLACE===", e.replace, "===END==="])), ...(test ? ["===TEST===", test, "===END==="] : [])].join("\n")
const KIND_DRAFT = {
  same_as: "", move: "origin_country",
  changes: [
    { file: "ati/catalogue-change.mjs", edits: [{ find: MOVES_END, replace: `${MOVES_END}\n  { move: "origin_country", country: "", products: [], does: "Sets the country of origin of the named products." },` }] },
    { file: "ati/catalogue-contract.json", edits: [{ find: '"/admin/products": [', replace: '"/admin/products/{id}": [\n   "post"\n  ],\n  "/admin/products": [' }] },
  ],
  test: TEST_TEXT, explanation: "A step that sets the country of origin of named products.", widens: "The agent can prepare a change to a product's country of origin.",
}

test("the agent names a missing kind of step instead of bending one it has", () => {
  const seen = { data: { products: { readable: true, count: 1, items: [{ name: "Sourdough loaf" }] } } }
  const landed = checkLanding(NEEDS_ORIGIN, { request: ORIGIN, seen })
  assert.equal(landed.parts[0].missing, "Set the country of origin of named products.")
  assert.equal(landed.parts[0].steps, undefined)
  assert.match(LAND, /"missing"/)
})

test("a drafted kind of step must apply to the files as they are, change the contract only as valid JSON, and come with a test that reaches no network", async () => {
  const ask = (answers) => { let n = 0; return async () => kindText(answers[Math.min(n++, answers.length - 1)]) }
  const good = await draftKind({ need: "Set the country of origin.", request: ORIGIN, model: ask([KIND_DRAFT]) })
  assert.equal(good.move, "origin_country"); assert.equal(good.test_file, "ati/kind-origin-country.test.mjs"); assert.equal(good.changes.length, 2)
  assert.match((await draftKind({ need: "x", request: ORIGIN, model: ask([{ ...KIND_DRAFT, move: "collection" }]) })).why_not, /no new kind/)
  const notApplying = { ...KIND_DRAFT, changes: [{ file: "ati/catalogue-change.mjs", edits: [{ find: "text that is not there", replace: "y" }] }] }
  assert.match((await draftKind({ need: "x", request: ORIGIN, model: ask([notApplying]) })).why_not, /did not apply/)
  // The second try is told why, and may succeed.
  assert.equal((await draftKind({ need: "x", request: ORIGIN, model: ask([notApplying, KIND_DRAFT]) })).move, "origin_country")
  const badJson = { ...KIND_DRAFT, changes: [KIND_DRAFT.changes[0], { file: "ati/catalogue-contract.json", edits: [{ find: '"/admin/products": [', replace: '"/admin/products": [[' }] }] }
  assert.match((await draftKind({ need: "x", request: ORIGIN, model: ask([badJson]) })).why_not, /valid JSON/)
  assert.match((await draftKind({ need: "x", request: ORIGIN, model: ask([{ ...KIND_DRAFT, test: "import { test } from 'node:test'\n".repeat(10) }]) })).why_not, /must import from \.\/catalogue-change\.mjs/)
  // A stand-in shop address, single quotes: fine.
  assert.equal((await draftKind({ need: "x", request: ORIGIN, model: ask([{ ...KIND_DRAFT, test: TEST_TEXT.replace('"./catalogue-change.mjs"', "'./catalogue-change.mjs'") + "\nconst api = 'http://shop.test'\n" }]) })).move, "origin_country")
  assert.match((await draftKind({ need: "x", request: ORIGIN, model: ask([{ ...KIND_DRAFT, changes: [{ file: "ati/server.mjs", edits: [{ find: "a", replace: "b" }] }] }]) })).why_not, /did not apply/)
  assert.equal((await draftKind({ need: "x", request: ORIGIN, open: [{ id: "K-1A2B3C", need: "Set the origin." }], model: ask([{ same_as: "K-1A2B3C" }]) })).same_as, "K-1A2B3C")
})

test("a missing kind of step: drafted once for the platform, said on the ticket with a real link, joined by the same need, and the part is worked out again once it is live", async () => {
  const lands = [NEEDS_ORIGIN, NEEDS_ORIGIN], kinds = [KIND_DRAFT]
  const w = await world({ land: lands, kind: kinds, drafted: { same: false, why: "Another change." } })
  try {
    const first = w.changes.take({ request: ORIGIN, as: AS }); await first.done
    const r = w.changes.find(first.ref)
    const part = r.parts.find((p) => p.way === "data")
    assert.equal(part.key, "CAT-1"); assert.match(part.kind, /^K-[0-9A-F]{6}$/)
    const drafted = w.changes.forKinds()
    assert.equal(drafted.length, 1); assert.equal(drafted[0].branch, kindBranch(part.kind)); assert.deepEqual(drafted[0].tickets, ["CAT-1"])
    assert.equal(drafted[0].test_file, "ati/kind-origin-country.test.mjs"); assert.equal(drafted[0].move, "origin_country")
    const said = w.tickets.filter((t) => t.count === false).map((t) => t.description).join("\n")
    assert.match(said, /I have no step to set the country of origin of named products\./)
    assert.ok(said.includes(`https://github.com/MartijnOost/harbour-pilot/pulls?q=${encodeURIComponent(`is:pr head:${drafted[0].branch}`)}`))
    assert.ok(!w.asked.some((a) => a.system === ASK), "the team is not asked for what code lacks")
    assert.ok(r.steps.some((s) => /missing kind of step/.test(s.what)))

    // The same need from another request joins the open proposal: no second draft.
    kinds.push({ same_as: part.kind })
    w.at = new Date(w.at.getTime() + 20 * 60e3)
    const other = w.changes.take({ request: "Please put the country of origin on the product pages: the Netherlands for all.", as: "Purchasing" }); await other.done
    assert.equal(w.changes.kinds().length, 1, "joined, not drafted again")
    assert.deepEqual(w.changes.kinds()[0].asked_by, [first.ref, other.ref])
    assert.equal(w.changes.find(other.ref).parts.find((p) => p.way === "data").kind, part.kind)

    // Not live yet: nothing is worked out again.
    assert.equal(await w.changes.revisit(), 0)
    // Live: each waiting request is worked out again, once, and now prepares steps.
    lands.push({ ...NEEDS_ORIGIN, data: { needed: true, why: "x", steps: [{ move: "collection", title: "Dairy", products: AISLES.Dairy }] } })
    w.live = [...MOVES, { move: "origin_country" }]
    assert.equal(await w.changes.revisit(), 2)
    const again = w.changes.find(first.ref).parts.find((p) => p.way === "data")
    assert.equal(again.key, "CAT-1", "the same ticket"); assert.equal(again.steps.length, 1)
    assert.equal(w.changes.kinds()[0].state, "live")
    assert.equal(await w.changes.revisit(), 0, "once")
    assert.match(w.tickets.filter((t) => t.count === false).at(-1).description, /missing kind of step is live/)
  } finally { await w.close() }
})

test("a draft of a kind of step that failed for a passing reason is tried again later, and the ticket hears of it only once there is something to say", async () => {
  const kinds = [new Error("the model did not answer"), KIND_DRAFT]
  const w = await world({ land: NEEDS_ORIGIN, kind: kinds, drafted: { same: false } })
  try {
    const first = w.changes.take({ request: ORIGIN, as: AS }); await first.done
    const part = w.changes.find(first.ref).parts.find((p) => p.way === "data")
    assert.equal(part.kind, undefined); assert.equal(part.kind_tries, 1)
    assert.ok(!w.tickets.some((t) => t.count === false && /Developer agent/.test(t.description)), "nothing said on the ticket yet")
    w.at = new Date(w.at.getTime() + 10 * 60e3)
    await w.changes.retry()
    assert.match(part.kind, /^K-/)
    assert.equal(w.changes.forKinds().length, 1)
  } finally { await w.close() }
})

test("a pull request in the shop's repository that is not the agent's own: the relay is asked to set its check, and a change is logged once", async () => {
  const lines = [], answers = [
    { checked: [{ number: 8, key: "SHOP-18", status: "In Review", check: "pending" }, { number: 9, key: null, status: null, check: "pending" }] },
    { checked: [{ number: 8, key: "SHOP-18", status: "In Review", check: "pending" }, { number: 9, key: null, status: null, check: "pending" }] },
    { checked: [{ number: 8, key: "SHOP-18", status: "Validated", check: "success" }] },
    null,
  ]
  let asked = 0
  const changes = makeChangeRequests({ model: async () => "{}", ticket: async () => null, others: async () => answers[asked++], log: (l) => lines.push(l) })
  await changes.watch()
  assert.deepEqual(lines, ['Pull request #8 in the shop\'s repository (SHOP-18, In Review): the check "Ticket validated" is pending.', 'Pull request #9 in the shop\'s repository, whose title names no ticket: the check "Ticket validated" is pending.'])
  await changes.watch()
  assert.equal(lines.length, 2, "nothing new, nothing said")
  await changes.watch()
  assert.equal(lines.at(-1), 'Pull request #8 in the shop\'s repository (SHOP-18, Validated): the check "Ticket validated" is success.')
  await changes.watch() // the relay did not answer: nothing breaks
  assert.equal(asked, 4); assert.equal(lines.length, 3)
})

test("a drafted kind of step says which call the shop's own rules refuse the team today", async () => {
  const draft = { ...KIND_DRAFT, changes: [KIND_DRAFT.changes[0], { file: "ati/catalogue-contract.json", edits: [{ find: '"/admin/products": [', replace: '"/admin/price-lists": [\n   "post"\n  ],\n  "/admin/products": [' }] }] }
  const got = await draftKind({ need: "Set a price.", request: ORIGIN, model: async () => kindText(draft) })
  assert.ok(got.needs_rights.includes("POST /admin/price-lists"), "a call outside the team's rights in the shop is named")
  assert.ok(!got.needs_rights.some((c) => c.startsWith("GET /admin/products")), "a call the shop allows is not")
})

// ---- A decision can be changed ---------------------------------------------------------------------

/** A request whose data part is stuck, asked of its team, with the comments a test gives it. */
async function decided({ first, later, lands }) {
  const shop = await standInShop()
  const tickets = [], seen = { lands: [], changed: [] }, thread = [{ at: "2026-12-20T20:30:00Z", who: "Bo", text: first.text }]
  let n = 0
  const changes = makeChangeRequests({ look: () => look({ api: shop.url, key: "pk" }), wait: async () => {}, now: () => new Date("2026-12-20T20:00:00Z"),
    model: async (system, user) => {
      if (system === LAND) { seen.lands.push(user); return JSON.stringify(lands[Math.min(n++, lands.length - 1)]) }
      if (system === ASK) return JSON.stringify({ question: "How do the products get their pictures?", options: ["Tell me where they are.", "You add them by hand."], recommended: 2, why: "y" })
      if (system === READ) return JSON.stringify(first.read)
      if (system === CHANGED) { seen.changed.push(user); return JSON.stringify(later.read) }
      return JSON.stringify({ same: null, why: "x" })
    },
    ticket: async (x) => { tickets.push(x); return { created: true, key: "CAT-9", linked: [] } },
    comments: async (key, since) => thread.filter((c) => c.at > since) })
  const taken = changes.take({ request: R1, as: AS, product: "shop" })
  await taken.done
  await changes.listen()
  return { shop, changes, tickets, seen, thread, ref: taken.ref, part: () => changes.find(taken.ref).parts.find((p) => p.way === "data"), said: () => tickets.filter((t) => t.count === false).map((t) => t.description) }
}
const NO_STEPS = { ...LANDED, data: { needed: true, why: "x", steps: [] }, code: { needed: false } }
const WITH_STEPS = { ...LANDED, code: { needed: false } }

test("a team changes its decision in a later comment: the agent says what changed, and works it out again with what they say now", async () => {
  const w = await decided({ first: { text: "Marketing adds them by hand.", read: { decision: "by_hand", said: "Marketing adds the pictures by hand." } }, later: { read: { decision: "again", said: "Marketing has no pictures. Use the aisle of each product." } }, lands: [NO_STEPS, WITH_STEPS] })
  try {
    assert.equal(w.part().question.answered.decision, "by_hand")
    const before = w.said().length
    // Nothing new on the ticket: nothing is read by the model, nothing is said.
    await w.changes.listen()
    assert.equal(w.seen.changed.length, 0); assert.equal(w.said().length, before)
    // A person writes again.
    w.thread.push({ at: "2026-12-20T21:00:00Z", who: "Anna", text: "Change of plan: marketing has no pictures. Use the aisle of each product." })
    await w.changes.listen()
    assert.match(w.seen.changed[0], /WHAT THE TEAM DECIDED THEN\nThey make the change by hand: Marketing adds the pictures by hand\./)
    assert.match(w.seen.changed[0], /Anna: Change of plan/); assert.doesNotMatch(w.seen.changed[0], /Bo: Marketing adds them/, "only what was written since")
    const r = w.changes.find(w.ref), whats = r.steps.map((x) => x.what)
    const step = r.steps.find((x) => x.what === "Catalogue and stock changed its earlier decision on CAT-9")
    assert.equal(step.reason, "Before: Marketing adds the pictures by hand. Now: Marketing has no pictures. Use the aisle of each product.")
    assert.ok(whats.includes("The developer agent works it out again, with what the team says now"))
    // The model is told what the team says now, and that it replaces the earlier answer.
    assert.match(w.seen.lands.at(-1), /Marketing has no pictures\. Use the aisle of each product\. \(This replaces what they said before: Marketing adds the pictures by hand\.\)/)
    assert.equal(r.said.filter((x) => x.key === "CAT-9").length, 1, "one statement from this ticket, the latest")
    assert.equal(w.part().steps.length, 4); assert.deepEqual([w.part().question.answered.decision, w.part().question.answered.changed], ["again", true])
    const said = w.said().slice(before)
    assert.match(said[0], /^Developer agent: Understood, that changes the earlier decision\. I work the change out again with what you say now/)
    assert.match(said.at(-1), /^Developer agent: With what you said, I prepared 4 steps\./)
    // Read once: looking again reads nothing new.
    await w.changes.listen(); assert.equal(w.seen.changed.length, 1)
  } finally { await w.shop.close() }
})

test("a later comment that changes nothing gets no reply and no step", async () => {
  const w = await decided({ first: { text: "We do it by hand.", read: { decision: "by_hand", said: "They do it by hand." } }, later: { read: { decision: "same", said: "" } }, lands: [NO_STEPS] })
  try {
    const before = w.said().length, steps = w.changes.find(w.ref).steps.length
    w.thread.push({ at: "2026-12-20T21:00:00Z", who: "Anna", text: "Thanks, noted for the sprint." })
    await w.changes.listen()
    assert.equal(w.seen.changed.length, 1); assert.equal(w.said().length, before); assert.equal(w.changes.find(w.ref).steps.length, steps)
    assert.equal(w.part().question.answered.decision, "by_hand")
    // The same decision in other words changes nothing either.
    w.thread.push({ at: "2026-12-20T22:00:00Z", who: "Bo", text: "As said: by hand." })
    await w.changes.listen()
    assert.equal(w.said().length, before)
  } finally { await w.shop.close() }
})

test("steps that waited for a yes are withdrawn when the team now makes the change by hand", async () => {
  const w = await decided({ first: { text: "Use the aisle of each product.", read: { decision: "again", said: "Use each product's aisle." } }, later: { read: { decision: "by_hand", said: "They add them by hand after all." } }, lands: [NO_STEPS, WITH_STEPS] })
  try {
    assert.equal(w.part().steps.length, 4, "prepared after the first answer")
    w.thread.push({ at: "2026-12-20T21:00:00Z", who: "Bo", text: "On second thought we do this by hand." })
    await w.changes.listen()
    assert.equal(w.part().steps, undefined)
    assert.match(w.said().at(-1), /^Developer agent: Understood, that changes the earlier decision\. You make this change by hand\. The steps I had prepared are withdrawn: a yes in the earlier mail no longer does anything\. I do nothing more on this part\.$/)
    const yes = await w.changes.decided(w.ref, "do-it", "Yes, make this change.")
    assert.equal(yes.failed, "not known", "a yes from the earlier mail changes nothing")
  } finally { await w.shop.close() }
})
