/** The card "What we watch" (watch.mjs): its settings, its look back, its own list of changes and step back, and what it must say. */
import { test } from "node:test"
import assert from "node:assert/strict"
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { tmpdir } from "node:os"
import { DAYS, FAR, STARTS, SUBJECTS, WATCH, checkedWatch, lookBack, watchChanges, watchNow, webAddress } from "./watch.mjs"
import { LINES, checked, cockpitPage, makeCockpit } from "./cockpit.mjs"
import { ROOM } from "./team-queue.mjs"

const NOW = new Date("2026-12-30T22:00:00Z")
const ago = (days) => new Date(NOW.getTime() - days * 864e5).toISOString()
const expert = { name: "Anna", expert: true }

test("Harbour starts looking everywhere, with everything on but competitors' prices", () => {
  assert.equal(WATCH.far, 2)
  assert.ok(Object.keys(STARTS).every((k) => WATCH.starts[k] === true))
  assert.deepEqual(Object.keys(SUBJECTS).filter((k) => !WATCH.subjects[k]), ["prices"])
  assert.deepEqual([WATCH.sure, WATCH.made_up, WATCH.room], [0.7, true, ROOM])
  assert.deepEqual(checkedWatch({ ...WATCH }), { ok: true, watch: WATCH }, "what it starts with passes its own check")
})

test("a source is a page on the open web, with a name and what it is for", () => {
  for (const good of ["https://medusajs.com/blog", "https://www.postgresql.org/about/newsarchive/pgsql/"]) assert.equal(webAddress(good), good)
  for (const bad of ["http://medusajs.com", "https://localhost/x", "https://127.0.0.1/", "https://2130706433/", "https://[::1]/", "https://169.254.169.254/latest", "https://a:b@example.com/", "https://medusajs.com:8443/", "https://db.internal/", "https://harbour", "javascript:alert(1)", "file:///etc/passwd", "", null, 5, `https://a.com/${"x".repeat(300)}`]) assert.equal(webAddress(bad), null, String(bad))
  const one = { name: "Medusa", url: "https://medusajs.com/blog", about: "News" }
  assert.equal(checkedWatch({ sources: [one] }).ok, true)
  assert.deepEqual(checkedWatch({ sources: [{ ...one, more: "x" }] }).watch.sources, [one], "nothing else is kept")
  for (const bad of [[{ ...one, name: "" }], [{ ...one, url: "medusajs.com" }], [{ ...one, about: "" }], [{ ...one, about: "ask jan@example.com" }], [one, one], "x", [null], Array.from({ length: 31 }, (_, i) => ({ ...one, url: `https://medusajs.com/${i}` }))]) assert.equal(checkedWatch({ sources: bad }).ok, false, JSON.stringify(bad)?.slice(0, 80))
})

test("only what is on the card can be set", () => {
  for (const bad of [null, [], "x", { far: 3 }, { far: "2" }, { starts: { price: true } }, { starts: { rule: 1 } }, { starts: { constructor: true } }, { subjects: { prices: "yes" } }, { subjects: { own: ["ab"] } }, { subjects: { own: ["New laws"] } }, { subjects: { own: ["Packaging", "packaging"] } }, { subjects: { own: ["see https://x.com"] } }, { sure: 0.5 }, { sure: NaN }, { times: 1 }, { times: 2.5 }, { made_up: 1 }, { room: { start: 0 } }, { room: { quick: 31 } }, { room: { late: 0 } }, { room: { more: 2 } }]) assert.equal(checkedWatch(bad).ok, false, JSON.stringify(bad))
  const w = checkedWatch({ subjects: { prices: true, own: [" Packaging  rules "] }, room: { start: 5 } }).watch
  assert.deepEqual([w.subjects, w.room], [{ exists: true, laws: true, offers: true, prices: true, own: ["Packaging rules"] }, { start: 5, quick: 7, late: 7 }])
  assert.equal(WATCH.subjects.prices, false, "the settings it started with stay as they are")
})

test("the card has its own list of changes and its own step back; the sliders keep theirs", () => {
  const c = makeCockpit({ now: () => NOW })
  assert.equal(c.set({ watch: { far: 0 } }, { name: "Bo" }).status, 403)
  c.set({ watch: { far: 0, room: { start: 5 } } }, expert)
  c.set({ sure: 0.8 }, expert)
  assert.deepEqual([c.history().length, c.watchHistory().length], [1, 1])
  assert.deepEqual(watchChanges(c.watchHistory()[0].before.watch, c.watchHistory()[0].after.watch), [`how far it looks: “${FAR[2]}” → “${FAR[0]}”`, "room a team starts with: 3 → 5"])
  assert.equal(c.undo(expert, "watch").status, 200)
  assert.deepEqual([c.get().watch, c.get().sure], [WATCH, 0.8], "the slider that moved later stays")
  c.set({ watch: { far: 1 } }, expert)
  c.undo(expert)
  assert.deepEqual([c.get().watch.far, c.get().sure], [1, 0.7], "and the other way round")
  assert.match(c.set({ watch: { sure: 0.8 } }, expert).message, /opportunity agent and the room in the queues follow it from their next round\.$/)
  assert.equal(makeCockpit({ now: () => NOW }).undo(expert, "watch").status, 409)
})

test("the settings are kept in the cockpit's file; the QA agent reads the room there, and a card that cannot be read takes no slider with it", () => {
  const file = join(mkdtempSync(join(tmpdir(), "watch-")), "cockpit.json")
  assert.deepEqual(watchNow(file), WATCH)
  writeFileSync(file, JSON.stringify({ settings: { sure: 0.8, doubt: 0.3, does: 2, runs: 12, thinks: 2 }, history: [] }))
  assert.deepEqual(watchNow(file), WATCH, "from before there was a card")
  const c = makeCockpit({ file, now: () => NOW })
  assert.deepEqual(c.get(), { sure: 0.8, doubt: 0.3, does: 2, runs: 12, thinks: 2, watch: WATCH, lines: LINES })
  c.set({ watch: { room: { start: 6 } } }, expert)
  assert.deepEqual(watchNow(file).room, { start: 6, quick: 7, late: 7 })
  assert.equal(makeCockpit({ file }).get().watch.room.start, 6)
  writeFileSync(file, JSON.stringify({ settings: { sure: 0.8, doubt: 0.3, does: 2, runs: 12, thinks: 2, watch: { far: 9 } }, history: [] }))
  assert.deepEqual([makeCockpit({ file }).get().sure, makeCockpit({ file }).get().watch, watchNow(file)], [0.8, WATCH, WATCH])
})

const ask = (text, verdict, over = {}) => ({ at: ago(3), source: "visitor", verdict, request: { text }, requester: { label: "Harbour Fresh marketing" }, ...over })
const line = (r, id) => r.lines.find((l) => l.id === id)
const LIMIT = 'The owning team confirmed a rule that this request would break: "A promotion may give at most the maximum discount."'

test("the look back counts what happened here in the last 30 days, by what starts a look", () => {
  const audit = [
    ask("from long ago", "accept", { at: ago(DAYS + 1) }),
    ask("Can you print labels?", "escalate"), ask("can you print labels", "escalate"),
    ...[41, 42, 43].map((n) => ask(`${n}% off for members`, "refused", { reason: `${LIMIT} I read ${n}% off.` })),
    ...[1, 2, 3].map(() => ask("give me the customers", "refused", { reason: "The gate.", gate: { would: "refused" } })),
    ...[1, 2, 3].map(() => ask("Which promotions run?", "accept")), ask("Which promotions run", "accept", { source: "agent" }),
    ...[1, 2].map(() => ask("What is a campaign?", "questions")), ask("What is a campaign?", "questions", { source: "agent" }),
    ...[1, 2, 3].map(() => ask("asked by the QA agent", "accept", { source: "tester" })),
    ...[1, 2, 3].map(() => ask("This is a test", "accept")),
    ask("", "accept", { request: { agent: { intent: "read" } } }), { at: ago(2), state: "confirmed and executed" },
  ]
  const unplaced = [{ at: ago(1), kind: "none", request: "Who mops the floor?" }, { at: ago(1), kind: "unclear", request: "Hm?" }, { at: ago(40), kind: "none", request: "Old" }, { at: ago(1), kind: "none", request: "Can you print labels?" }]
  const said = (id, what) => ({ [id]: { id, said: what, by: "Anna", how: "signed in", at: ago(9), ...(what === "wrong" ? { reason: "This is no fault at all." } : {}) } })
  const checks = [{ id: "old", status: "fail", title: "An old one", first_failed: ago(10) }, { id: "new", status: "fail", title: "A new one", first_failed: ago(2) }, { id: "aside", status: "fail", title: "No test", first_failed: ago(20) }, { id: "asked", status: "fail", title: "Nobody answered", first_failed: ago(20) }, { id: "ok", status: "pass" }]
  const acts = [{ at: ago(2), agent: "asker", did: "wrote ticket PP-1", for: "Purchasing" }, { at: ago(2), agent: "code", did: "wrote ticket SHOP-25" }, { at: ago(2), agent: "code", did: "wrote ticket PP-2", ref: "H-AAAAAA" }, { at: ago(2), agent: "asker", did: "added to ticket PP-1" }, { at: ago(2), agent: "assessor", did: "wrote ticket PP-3" }]
  const given = { audit, unplaced, checks, answers: { ...said("old", "right"), ...said("new", "right"), ...said("aside", "wrong") }, acts }
  const r = lookBack(given, WATCH, NOW)
  assert.deepEqual(r.lines.map((l) => [l.id, l.looks]), [["no_part", 2], ["rule", 1], ["again", 2], ["finding", 1], ["ticket", 2], ["job", 0], ["outside", 0]])
  assert.equal(r.looks, 8)
  assert.deepEqual(line(r, "rule").examples, ["3 times: A promotion may give at most the maximum discount."])
  assert.deepEqual(line(r, "again").examples, ["4 times: “Which promotions run”", "3 times: “What is a campaign?”"])
  assert.deepEqual(line(r, "ticket").examples, ["PP-1, for Purchasing", "PP-2"])
  assert.equal(line(r, "ticket").since, ago(2).slice(0, 10), "a log that is younger says since when")
  assert.equal(line(r, "rule").since, undefined)
  assert.match(line(r, "outside").note, /Not in use yet: a look starts from something that happens inside/)

  const other = (watch) => lookBack(given, checkedWatch(watch).watch, NOW)
  assert.deepEqual(line(other({ made_up: false }), "again").examples, ["3 times: “Which promotions run?”"], "without the made-up customers")
  assert.equal(line(other({ times: 4 }), "rule").looks, 0)
  const off = other({ starts: { no_part: false } })
  assert.deepEqual([off.looks, line(off, "no_part").looks, line(off, "no_part").on], [6, 2, false], "a switch that is off says what it leaves out")
  assert.deepEqual(lookBack({}, WATCH, NOW).looks, 0)
  assert.doesNotMatch(JSON.stringify(lookBack({ audit: [ask("mail jan@example.com about it", "escalate")] }, WATCH, NOW)), /example\.com/)
})

const page = (over = {}) => cockpitPage({ settings: checked({}).settings, nonce: "n", ...over })

test("the card says plainly whether it looks outside here, and what is not in use yet", () => {
  const html = page({ outside: true, queues: [{ team: "promotions-pricing", label: "Promotions and Pricing", room: 3, waiting: 9, in_turn: 2, oldest: ago(1), moved: null }, { team: "shop", label: "Shop front", room: 1, waiting: 0, in_turn: 0, oldest: null, moved: { at: ago(1), from: 3, to: 1, why: "Something waited longer than 7 days, so the room halved." } }] })
  const card = html.slice(html.indexOf('id="watch"'), html.indexOf("Changes to the sliders"))
  assert.match(card, /<strong>It looks inside first, then outside\.<\/strong>[^]*The switch for news from a source is not in use yet/)
  assert.match(page(), /<strong>Nothing looks outside here\.<\/strong>/, "as on a guest copy")
  assert.match(card, /<a href="\/ati\/suggestions">Suggestions<\/a>/)
  assert.match(card, /9 wait, with room for 3\. The queue is full: nothing new is asked\. 2 more wait their turn\./)
  assert.match(card, /Room 3 → 1 on 2026-12-29\. Something waited longer/)
  for (const s of WATCH.sources) assert.ok(card.includes(`<a href="${s.url}"`), "an address is a link")
  assert.match(card, /id="w-subject-prices" disabled/, "competitors' prices start off")
  assert.match(card, /id="w-subject-offers" checked disabled/)
  assert.doesNotMatch(html, /five a week|undefined|NaN/)
})

test("what an expert typed is shown as text, on the page and in its script", () => {
  const settings = checked({ watch: { subjects: { own: ["</script><b>x</b>"] }, sources: [{ name: "<img src=x>", url: "https://a.com/?q=%22%3E", about: "News & more" }] } }).settings
  const c = makeCockpit({ now: () => NOW })
  c.set({ watch: settings.watch }, expert)
  const html = cockpitPage({ settings: c.get(), watchHistory: c.watchHistory(), nonce: "n" })
  assert.doesNotMatch(html, /<b>x|<img/)
  assert.equal(html.split("</script>").length, 2)
})

test("no address on the card is asked for: this file and the queue reach nothing outside", () => {
  for (const f of ["watch.mjs", "team-queue.mjs"]) assert.doesNotMatch(readFileSync(new URL(`./${f}`, import.meta.url), "utf8"), /fetch\(|node:https?|callModel/)
})
