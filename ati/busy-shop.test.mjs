/**
 * A shop that is busy says nothing about a request.
 *
 * Since 30 Dec 2026 the shop makes and changes promotions and campaigns one call at a time. A call that waited too
 * long for its turn is answered 409, "Other changes to promotions are still being made. Try again in a moment."
 * That is no refusal: the QA agent asks again, and where it still gets no answer it leaves everything as it was.
 */
import { test } from "node:test"
import assert from "node:assert/strict"
import { mkdtempSync, readFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { BUSY, patient, removeTrial, removeLeftOver } from "./trials.mjs"
import { answerOf, record, readKept } from "./proposed-tests.mjs"
import { explore } from "./explorer.mjs"
import { promotionShop } from "./standin-promotions.mjs"

const NOW = "2026-12-30T12:00:00.000Z"
const hour = (n) => new Date(Date.parse(NOW) + n * 36e5).toISOString()
const tmp = () => join(mkdtempSync(join(tmpdir(), "busy-")), "kept.json")
const FAST = { tries: 3, pause: 1 }
const WEEK = { starts_at: "2027-07-01T00:00:00.000Z", ends_at: "2027-07-08T00:00:00.000Z" }
let n = 0
const promotion = (shop, value = 10) => ({ code: `TESTER-BUSY0000-${++n}`, status: "active", campaign: { campaign_identifier: `tester-0000000000000-${n}`, ...WEEK }, application_method: { type: "percentage", value }, rules: [{ attribute: "sales_channel_id", operator: "in", values: [shop.channels.fresh] }] })
/** Answers the next `times` calls that match with `status`, and passes every other call on to the shop. */
const sometimes = (shop, matches, status, times) => async (token, method, path, body) => (times > 0 && matches(method, path) && times-- ? { status, json: { type: "conflict", message: "Other changes to promotions are still being made. Try again in a moment." } } : shop.admin(token, method, path, body))

test("a 409 says nothing about the request, as a shop that is down or does not know the sender", () => {
  assert.deepEqual(BUSY, [408, 409, 429])
  for (const status of [401, 408, 409, 429, 500, 502, 503, 0, undefined]) assert.equal(answerOf(status), "unknown", String(status))
  for (const status of [400, 403, 404, 422]) assert.equal(answerOf(status), "refused", String(status))
  for (const status of [200, 201]) assert.equal(answerOf(status), "accepted", String(status))
  // What was known of a proposed test stays as it was.
  const probe = { id: "explore-1", open: true, seen: 2, since: NOW, last_status: 200, last_tried: NOW }
  assert.deepEqual(record({ ...probe }, 409, hour(1)), probe)
})

test("a call to a busy shop is made again, and the last answer counts", async () => {
  const shop = promotionShop({ now: NOW, busy: 2 })
  const made = await patient(shop.admin, FAST)(shop.tokens.fresh, "POST", "/admin/promotions", promotion(shop))
  assert.equal(made.status, 200)
  assert.equal(shop.calls.length, 3)
  // Still busy after the last try: that answer is passed on, and nothing was made.
  const busy = promotionShop({ now: NOW, busy: 1000 })
  const none = await patient(busy.admin, FAST)(busy.tokens.fresh, "POST", "/admin/promotions", promotion(busy))
  assert.deepEqual([none.status, busy.calls.length, busy.promotions.length], [409, 3, 0])
  // Any other answer is an answer: a refusal is not asked again.
  const refused = await patient(busy.admin, FAST)(busy.tokens.fresh, "POST", "/admin/promotions", promotion(busy, 45))
  assert.deepEqual([refused.status, refused.json.type, busy.calls.length], [400, "not_allowed", 4])
})

test("removing a trial promotion asks a busy shop again, so its campaign does not stay behind", async () => {
  const shop = promotionShop({ now: NOW })
  const made = (await shop.admin(shop.tokens.fresh, "POST", "/admin/promotions", promotion(shop))).json.promotion
  // Removing a campaign has to wait its turn in the shop: the first two tries find it busy.
  const admin = sometimes(shop, (method, path) => method === "DELETE" && path.startsWith("/admin/campaigns/"), 409, 2)
  assert.equal(await removeTrial(admin, shop.tokens.platform, made, { tries: 4, pause: 1 }), true)
  assert.deepEqual([shop.promotions.length, shop.campaigns.length], [0, 0])
  // A shop that stays busy: it says so, and the next run begins by removing what is left.
  const again = (await shop.admin(shop.tokens.fresh, "POST", "/admin/promotions", promotion(shop))).json.promotion
  const always = sometimes(shop, (method, path) => method === "DELETE" && path.startsWith("/admin/campaigns/"), 409, 1000)
  assert.equal(await removeTrial(always, shop.tokens.platform, again, { tries: 2, pause: 1 }), false)
  assert.deepEqual([shop.promotions.length, shop.campaigns.length], [0, 1])
  assert.deepEqual(await removeLeftOver(shop.admin, shop.tokens.platform, { tries: 2, pause: 1 }), [])
  assert.equal(shop.campaigns.length, 0)
})

test("the stand-in is busy where the shop is: on what has to wait its turn, not on a promotion's own limit", async () => {
  const shop = promotionShop({ now: NOW, busy: 1000 })
  const answers = []
  for (const [as, method, path, body] of [
    ["fresh", "POST", "/admin/promotions", promotion(shop)],
    ["fresh", "POST", "/admin/promotions", promotion(shop, 45)],
    ["platform", "POST", "/admin/promotions/promo_1", { status: "draft" }],
    ["platform", "POST", "/admin/campaigns/camp_1", { ends_at: WEEK.ends_at }],
    ["platform", "DELETE", "/admin/campaigns/camp_1"],
    ["platform", "DELETE", "/admin/promotions/promo_1"],
    ["platform", "GET", "/admin/promotions?limit=200&offset=0"],
  ]) answers.push((await shop.admin(shop.tokens[as], method, path, body)).status)
  assert.deepEqual(answers, [409, 400, 409, 409, 409, 200, 200])
})

test("the explorer: a new request a busy shop gave no answer to is not kept and not counted as refused, and a proposed test does not leave", async () => {
  const file = tmp()
  let status = 200
  const admin = async () => (status === 200 ? { status, json: { promotion: { id: "promo_x" } } } : { status, json: { message: "Other changes to promotions are still being made. Try again in a moment." } })
  const thinksUp = (claim, value) => async () => JSON.stringify([{ claim, role: "fresh", body: { application_method: { type: "percentage", value } } }])
  const run = (now, model) => explore({ admin, remove: async () => {}, tokens: { fresh: "f", market: "m", partner: "p" }, ids: { freshChannel: "sc_f", marketChannel: "sc_m", members: "cg" }, iso: () => NOW, tried: [], now, file, model, judge: async () => 0.9 })
  const found = await run(NOW, thinksUp("A discount of 45% on items breaks the 30% limit.", 45))
  assert.deepEqual([found.stats.accepted, found.in_turn], [1, 1])
  status = 409
  const busy = await run(hour(1), thinksUp("A discount of 46% on items breaks the 30% limit.", 46))
  assert.deepEqual([busy.stats.no_answer, busy.stats.refused, busy.stats.accepted, busy.in_turn], [1, 0, 0, 1])
  const kept = readKept(file)
  assert.deepEqual(kept.probes.map((p) => [p.open, p.seen, p.last_status]), [[true, 1, 200]])
  assert.deepEqual(kept.closed, [])
})

test("the QA agent's own script asks a busy shop again, and removes with the call that is made once", () => {
  const tester = readFileSync(new URL("./tester.mjs", import.meta.url), "utf8")
  assert.match(tester, /^const admin = patient\(adminOnce\)$/m)
  assert.match(tester, /const remove = \(p\) => removeTrial\(adminOnce, platform, p\)/)
  assert.match(tester, /removeLeftOver\(adminOnce, platform\)/)
  // The tests from the rules' own settings ask again themselves (tryGeneral), so they get the call that is made once too.
  assert.match(tester, /const trying = \{ admin: adminOnce,/)
  assert.match(tester, /askGeneral\(\{\s+\.\.\.trying,/)
  assert.match(tester, /thoughtUp\(\{ \.\.\.trying,/)
})
