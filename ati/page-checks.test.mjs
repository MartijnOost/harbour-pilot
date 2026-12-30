// The pages people use (page-checks.mjs): what is a fault for somebody who cannot see the page or has no mouse, which
// links are followed, and what becomes of a test on pages. All on made-up pages; nothing is asked of a real one.
import { test } from "node:test"
import assert from "node:assert/strict"
import { mkdtempSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { FAST_MS, faultsOf, linksOf, lookAt, pageTests, treeOf } from "./page-checks.mjs"
import { askGeneral } from "./general-questions.mjs"
import { serviceOf } from "./test-answers.mjs"
import { keptNow, readKept } from "./proposed-tests.mjs"

const page = (body, head = "<title>A page</title>") => `<!DOCTYPE html><html lang="en"><head>${head}</head><body>${body}</body></html>`
const NONE = { names: [], labels: [], nested: [], pictures: [], page: [] }

test("a good page has no faults, in every way a name can be given", () => {
  assert.deepEqual(faultsOf(page(`
    <a href="/a">Read on</a><a href="/b" aria-label="Basket"><svg><title>x</title></svg></a><a href="/c"><img src="c.png" alt="Cheese"></a>
    <button>Go &amp; buy</button><button title="Close"><svg/></button><span id="n">Menu</span><button aria-labelledby="n"></button>
    <button><span class="sr-only">Search</span></button><input type="submit"><input type="submit" value="Send">
    <label for="f">Name</label><input id="f"><label>Mail <input type="email"></label><input aria-label="City"><input type="hidden" name="x">
    <label for="s">Country</label><select id="s"><option>Belgium</option></select>
    <img src="line.png" alt=""><img src="dot.png" role="presentation">`)), NONE)
})

test("each fault is found and named by what a person can find it by", () => {
  const f = faultsOf(page(`<button type="button" id="radix-_R_1_"></button><a href="/empty"><svg></svg></a><input type="password" name="password"><label for="gone">x</label>
    <button type="button"><a href="/cart" data-testid="nav-cart-link">Cart</a></button><img src="/milk.png">`))
  assert.deepEqual(f.names, ["<button button>", '<a> "/empty"'])
  assert.deepEqual(f.labels, ['<input password> "password"'])
  assert.deepEqual(f.nested, ['<a> "nav-cart-link" inside <button button>'])
  assert.deepEqual(f.pictures, ['<img> "/milk.png"'])
  assert.deepEqual(faultsOf("<html><body><svg><title>icon</title></svg></body></html>").page, ["it does not say its language", "it has no title"])
})

test("what is there for nobody is left out, and a part that Next.js sends later counts", () => {
  const button = "<button></button>"
  for (const hidden of [`<div hidden>${button}</div>`, `<div style="display: none">${button}</div>`, `<div aria-hidden="true">${button}</div>`, `<template>${button}</template>`, `<!-- ${button} -->`, `<script>const a = "${button}"</script>`]) assert.deepEqual(faultsOf(page(hidden)), NONE, hidden)
  assert.equal(faultsOf(page(`<div hidden id="S:0">${button}</div>`)).names.length, 1)
  assert.equal(faultsOf(page('<a href="/x"><span aria-hidden="true">→</span></a>')).names.length, 1, "a name that is hidden from a screen reader is no name")
})

test("the page is read as it is sent: no closing tag, signs in a value, a tag that closes too much", () => {
  assert.deepEqual(faultsOf(page('<p>One<p>Two</div></section><button data-x="a > b">Go</button><br><input aria-label="x" disabled>')), NONE)
  assert.equal(treeOf("plain &#233;t&#xE9;").kids[0], "plain été")
  assert.deepEqual(treeOf("").kids, [])
})

test("links: only this site's own, each once, without what stands after the #", () => {
  assert.deepEqual(linksOf(page('<a href="/a#top">1</a><a href="/a">2</a><a href="b?x=1&amp;y=2">3</a><a href="https://other.example/">4</a><a href="mailto:x@example.com">5</a><a href="http://">6</a><a name="z">7</a>'), "https://shop.example/fr/"), ["https://shop.example/a", "https://shop.example/fr/b?x=1&y=2"])
})

/** A made-up site: { path: html, or a status }. */
const site = (pages, ms = 100) => { const asked = []; return { asked, get: async (url) => { const p = new URL(url).pathname; asked.push(p); const got = pages[p] ?? 404; return typeof got === "number" ? { status: got, html: "", ms } : { status: 200, html: got, ms } } } }
const S = "https://shop.example"
const testsOf = (s, extra = {}) => pageTests({ site: "shop", get: s.get, look: () => lookAt({ start: `${S}/fr`, get: s.get }), timed: [`${S}/fr`], ...extra })
const run = async (tests, id) => tests.find((t) => t.id === id).run()

test("it follows the links of one site once, stops at its limit, and only asks whether the others are there", async () => {
  const s = site({ "/fr": page('<a href="/fr/a">a</a><a href="/other">o</a>'), "/fr/a": page('<a href="/fr">home</a><a href="/fr/b">b</a>'), "/fr/b": page(""), "/other": page('<a href="/deeper">d</a>') })
  const got = await lookAt({ start: `${S}/fr`, get: s.get })
  assert.deepEqual([...got.pages.keys()], ["/fr", "/fr/a", "/fr/b"].map((p) => S + p))
  assert.deepEqual(s.asked.sort(), ["/fr", "/fr/a", "/fr/b", "/other"])
  const endless = { get: async (url) => ({ status: 200, html: page(`<a href="${url}/x">more</a>`), ms: 1 }) }
  assert.equal((await lookAt({ start: `${S}/fr`, get: endless.get, most: 7 })).pages.size, 7)
})

test("a broken link says where it stands; a page behind a sign-in, or a server that is busy, is no broken link", async () => {
  const s = site({ "/fr": page('<a href="/fr/help">Help</a><a href="/fr/mine">Mine</a><a href="/fr/busy">Busy</a>'), "/fr/mine": 401, "/fr/busy": 503 })
  assert.deepEqual(await run(testsOf(s), "pages-shop-links"), { ok: false, way: "error", got: "1 broken link: /fr/help answers 404, on /fr.", fails: [{ what: "/fr/help answers 404", wrong: "on /fr", key: "/fr/help answers 404" }] })
})

test("one kind of fault on all pages is one test, and the site is looked at once for all of them", async () => {
  const s = site({ "/fr": page('<button name="menu"></button><a href="/fr/a">a</a><a href="/fr/b">b</a>'), "/fr/a": page('<button name="menu"></button>'), "/fr/b": page('<button name="menu"></button>') })
  const tests = testsOf(s, { timed: [] })
  for (const t of tests) await t.run()
  assert.equal(s.asked.length, 3)
  assert.equal((await run(tests, "pages-shop-names")).got, '1 fault: <button> "menu", on /fr and /fr/a and 1 more page.')
  assert.equal((await run(tests, "pages-shop-labels")).ok, true)
})

test("speed is the middle one of three tries, so one slow answer is no finding", async () => {
  const slow = (times) => { let i = 0; return { get: async () => ({ status: 200, html: page(""), ms: times[i++ % times.length] }) } }
  assert.equal((await run(testsOf(slow([5000, 90, 100])), "pages-shop-speed")).ok, true)
  assert.equal((await run(testsOf(slow([FAST_MS, FAST_MS, FAST_MS])), "pages-shop-speed")).ok, true)
  assert.equal((await run(testsOf(slow([1500, 1200, 90])), "pages-shop-speed")).got, "1 slow page: /fr, 1.2 seconds.")
})

test("a site that is down says nothing about its pages, and holds back no other test", async () => {
  const s = site({ "/fr": 502 }), file = join(mkdtempSync(join(tmpdir(), "pages-")), "kept.json")
  const other = { id: "other", kind: "contract", question: "call", situation: "A.", action: "B.", result: "C.", run: async () => ({ ok: true, got: "Fine." }) }
  const got = await askGeneral({ admin: null, tokens: {}, channels: {}, now: "2026-12-30T12:00:00.000Z", file, tests: [...testsOf(s), other] })
  assert.deepEqual(got.stats.not_tried, testsOf(s).map((t) => t.id))
  assert.ok(got.checks.some((c) => c.id === "other" && c.status === "pass"))
})

test("a test on pages belongs to the team of the pages, which has a queue of its own", async () => {
  const s = site({ "/fr": page("<button></button>") }), file = join(mkdtempSync(join(tmpdir(), "pages-")), "kept.json")
  const go = (now) => askGeneral({ admin: null, tokens: {}, channels: {}, now, file, tests: testsOf(s) })
  await go("2026-12-30T12:00:00.000Z")
  const { checks, proposed } = await go("2026-12-30T13:00:00.000Z")
  assert.equal(proposed, 1)
  assert.deepEqual([...new Set(checks.filter((c) => c.id.startsWith("pages-")).map((c) => c.owner))], ["Harbour Fresh shop"])
  assert.deepEqual(readKept(file).queue.map((q) => [q.id, q.team, q.at]), [["pages-shop-names", "shop", "2026-12-30T13:00:00.000Z"]])
  const asked = keptNow(file).tests[0]
  assert.deepEqual([asked.id, asked.kind, asked.owner], ["pages-shop-names", "flow", "Harbour Fresh shop"])
  assert.equal(asked.parts.request, "<button>: on /fr")
  for (const which of ["shop", "ati"]) for (const t of pageTests({ site: which, look: async () => null, get: null, timed: ["x"] })) {
    assert.ok(serviceOf(t.owner), t.owner)
    for (const words of [t.situation, t.action, t.result, t.why]) assert.match(words, /^[A-Z0-9].*\.$/)
  }
})
