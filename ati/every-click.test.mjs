/**
 * Every click shows (Martijn, 24 Dec 2026): a button that is pressed changes the screen at once and says what
 * is happening, and the screen changes again when the answer is there. Held here for every button of the rules
 * desks, the cockpit and the page with the tests (failing tests and proposed ones), by pressing it.
 */
import { test } from "node:test"
import assert from "node:assert/strict"
import { runPage } from "./page-harness.mjs"
import { deskRegister, deskView, deskPage, decisionPage } from "./desk.mjs"
import { cockpitPage, DEFAULTS } from "./cockpit.mjs"
import { rulesPage } from "./rule-register.mjs"
import { testsView, testsPage } from "./test-answers.mjs"
import { partsOf } from "./proposed-tests.mjs"

const KEY = "k".repeat(32)
const me = (path) => (path === "/ati/desk/me" ? { status: 200, body: { person: { name: "Anna", here: true, expert: true, services: ["cockpit"] } } } : null)
const shows = (r, what) => { assert.notEqual(r.during, r.before, `${what}: nothing changed at the click`); assert.notEqual(r.after, r.during, `${what}: nothing changed when the answer came`) }
const label = (page, id, words) => { page.$(id).textContent = words; return page.$(id) }

const register = deskRegister()
const question = { id: "q1", about: "Promotions that run together", question: "May promotions that run at the same time give more than one promotion may?", why_it_matters: "A member got 37% off.", yes_no: true, today: "yes", if_yes: "They may.", if_no: "They may not.", owner: "Promotions & Pricing" }
const view = (over = {}) => deskView({ register, confirmed: [], checks: null, questions: [], people: [], others: [], ...over })

test("the rules desk: asking for a change to a rule, signing out", async () => {
  const kept = { status: 200, body: { mode: "team", proposal: { to: { statement: "At most 25%." } } } }
  const answers = { kept: [kept, "said ok", /pull request follows/], visitor: [{ status: 200, body: { mode: "sandbox", proposal: { to: { statement: "At most 25%." } } } }, "said no", /Not kept/], none: [{ status: 200, body: { mode: "team", proposal: null, why_not: "No number was given." } }, "said no", /No number/], refused: [{ status: 429, body: { error: "Too many requests." } }, "said no", /Too many/], down: ["down", "said no", /did not answer/] }
  for (const [how, [answer, kind, words]] of Object.entries(answers)) {
    const page = runPage(deskPage(view(), { nonce: "n" }), { stored: "cookie", answer: (p) => me(p) ?? answer })
    await page.settle()
    const b = label(page, "rask", "Word this change")
    await page.press(b)
    assert.equal(page.$("rsaid").className, "said no", "nothing typed: it says what is missing")
    assert.equal(page.calls.filter(([p]) => p === "/ati/rules/propose").length, 0)
    page.$("rtext").value = "lower the highest discount to 25%"
    b.click()
    assert.deepEqual([b.disabled, b.textContent, page.$("rsaid").className], [true, "Wording it…", "said busy"])
    await page.settle()
    assert.deepEqual([b.disabled, b.textContent, page.$("rsaid").className], [false, "Word this change", kind], how)
    assert.match(page.$("rsaid").textContent, words)
  }

  const out = runPage(deskPage(view(), { nonce: "n" }), { stored: KEY, answer: (p) => me(p) ?? { status: 200, body: {} } })
  await out.settle()
  const o = label(out, "out", "Sign out")
  const before = out.seen()
  o.click()
  assert.equal(o.textContent, "Signing out…")
  assert.notEqual(out.seen(), before)
  await out.settle()
  assert.equal(out.store.has("harbour-desk-key"), false)
  assert.equal(out.world.location.reloads, 1)
})

test("a decision: choosing, approving, sending back and asking the rules agent", async () => {
  const item = view({ questions: [question], people: [{ name: "Anna" }] }).waiting[0]
  const html = decisionPage(item, { nonce: "n", people: [{ name: "Anna" }] })
  for (const [which, doing] of [["choose", "Choosing…"], ["approve", "Approving…"], ["back", "Sending back…"]]) {
    for (const ok of [true, false]) {
      const probe = runPage(html)
      const choose = probe.el("", { props: { textContent: "Choose this rule" } }); choose.setAttribute("data-choose", "yes")
      const page = runPage(html, { stored: KEY, all: { "[data-choose]": [choose] }, answer: (p) => me(p) ?? (p.startsWith("/ati/desk/consequences") ? { status: 200, body: {} } : ok ? { status: 200, body: {} } : { status: 409, body: { error: "A colleague has to review this." } }) })
      await page.settle()
      const b = which === "choose" ? choose : label(page, which, which === "approve" ? "Approve" : "Send back")
      // The button made for the other page object is wired by this page's script through querySelectorAll.
      const before = page.seen() + b.textContent + b.disabled
      b.click()
      assert.equal(b.textContent, doing, which)
      assert.equal(b.disabled, true)
      assert.match(page.$("said").textContent, /recording/)
      assert.notEqual(page.seen() + b.textContent + b.disabled, before)
      const during = page.seen() + b.textContent + b.disabled
      await page.settle()
      assert.notEqual(page.seen() + b.textContent + b.disabled, during, `${which}: nothing changed when the answer came`)
      if (ok) { assert.equal(page.world.location.reloads, 1); assert.match(page.$("said").textContent, /Recorded/) }
      else { assert.equal(b.disabled, false); assert.match(page.$("said").textContent, /colleague/) }
    }
  }
  // Not signed in: it says so.
  const anon = runPage(html)
  await anon.settle()
  const r = await anon.press(label(anon, "approve", "Approve"))
  assert.notEqual(r.during, r.before)
  assert.match(anon.$("said").textContent, /Sign in first/)

  // A question to the rules agent: the question and "working on it…" show at once, then the answer.
  const ask = runPage(html, { stored: KEY, answer: (p) => me(p) ?? (p === "/ati/desk/ask" ? { status: 200, body: { say: "It would change two rules." } } : { status: 200, body: {} }) })
  await ask.settle()
  const empty = await ask.press(label(ask, "send", "Ask"))
  assert.notEqual(empty.during, empty.before, "an empty question says so")
  ask.$("q").value = "What would this change?"
  shows(await ask.press(ask.$("send")), "ask the rules agent")
})

test("the cockpit: looking back, applying, one step back", async () => {
  const html = cockpitPage({ settings: { ...DEFAULTS }, history: [], nonce: "n" })
  const answers = { "/ati/cockpit/replay": { looked: 4, same: 3, moved: [] }, "/ati/cockpit/set": { message: "Set." }, "/ati/cockpit/undo": { message: "One step back." } }
  for (const [id, words, doing] of [["look", "Look first", "Looking…"], ["apply", "Apply", "Applying…"], ["undo", "One step back", "Going back…"], ["apply-qa", "Apply", "Applying…"]]) {
    for (const how of ["ok", "refused", "down"]) {
      const page = runPage(html, { stored: KEY, answer: (p) => me(p) ?? (how === "down" ? "down" : how === "ok" ? { status: 200, body: answers[p] } : { status: 403, body: { error: "That is not allowed." } }) })
      await page.settle()
      for (const [f, v] of [["does", "2"], ["sure", "0.7"], ["doubt", "0.3"], ["runs", "7"], ["thinks", "2"]]) page.$(f).value = v
      const b = label(page, id, words)
      const before = page.seen()
      const going = b.click()
      await new Promise((r) => setImmediate(r))
      assert.equal(b.textContent, doing, `${id}: the button does not say what is happening`)
      assert.equal(b.disabled, true)
      assert.notEqual(page.seen(), before)
      const during = page.seen()
      await page.settle(); await going
      assert.notEqual(page.seen(), during, `${id} (${how}): nothing changed when the answer came`)
      assert.equal(b.textContent, words, `${id} (${how}): the button did not come back`)
      assert.equal(b.disabled, false)
    }
  }
})

test("the card What we watch: adding, removing, looking back, applying, one step back", async () => {
  const html = cockpitPage({ settings: { ...DEFAULTS }, history: [], nonce: "n" })
  const fields = [["w-far", "2"], ["w-sure", "0.7"], ["w-times", "3"], ["w-start", "3"], ["w-quick", "7"], ["w-late", "7"]]
  const answers = { "/ati/cockpit/replay": { days: 30, looks: 1, lines: [{ label: "A new ticket", looks: 1, on: true, examples: ["PP-1"] }], rooms: [{ label: "Shop front", now: 3, then: 4 }] }, "/ati/cockpit/set": { message: "Set." }, "/ati/cockpit/undo": { message: "One step back." } }
  const open = async (how = "ok") => {
    const page = runPage(html, { stored: KEY, answer: (p) => me(p) ?? (how === "down" ? "down" : how === "ok" ? { status: 200, body: answers[p] } : { status: 403, body: { error: "That is not allowed." } }) })
    await page.settle()
    for (const [f, v] of fields) page.$(f).value = v
    return page
  }
  for (const [id, words, doing] of [["look-watch", "Look first", "Looking…"], ["apply-watch", "Apply", "Applying…"], ["undo-watch", "One step back", "Going back…"]]) {
    for (const how of ["ok", "refused", "down"]) {
      const page = await open(how)
      const b = label(page, id, words), before = page.seen(), going = b.click()
      await new Promise((r) => setImmediate(r))
      assert.deepEqual([b.textContent, b.disabled], [doing, true])
      assert.notEqual(page.seen(), before)
      const during = page.seen()
      await page.settle(); await going
      assert.notEqual(page.seen(), during, `${id} (${how}): nothing changed when the answer came`)
      assert.deepEqual([b.textContent, b.disabled], [words, false])
      if (id !== "look-watch") assert.equal(page.$("said-watch").className, how === "ok" ? "said ok" : "said no")
    }
  }
  // Adding and removing change the list on the screen and say that nothing is applied yet. What is applied then holds the list.
  const page = await open()
  const own = page.$("w-own"), sources = page.$("w-sources"), n = DEFAULTS.watch.sources.length
  page.$("w-own-add").click()
  assert.equal(page.$("said-own").className, "said no", "nothing typed: it says what is missing")
  page.$("w-own-new").value = "Packaging rules"
  page.$("w-own-add").click()
  assert.match(page.$("said-own").textContent, /Not applied yet/)
  assert.equal(own.children.length, 1)
  page.$("w-source-name").value = "A paper"; page.$("w-source-url").value = "paper.com"; page.$("w-source-about").value = "Trade news"
  page.$("w-source-add").click()
  assert.equal(page.$("said-source").className, "said no")
  page.$("w-source-url").value = "https://paper.com/news"
  page.$("w-source-add").click()
  const last = sources.children.at(-1).children.at(-1)
  assert.equal(last.getAttribute("aria-label"), "Remove A paper")
  sources.children.at(-1 - n).children.at(-1).click()
  assert.match(page.$("said-source").textContent, /Medusa is taken off the list\. Not applied yet/)
  assert.equal(page.calls.filter(([p]) => p.startsWith("/ati/cockpit")).length, 0, "nothing is sent before Apply")
  await page.press(page.$("apply-watch"))
  const sent = page.calls.find(([p]) => p === "/ati/cockpit/set")[1].watch
  assert.deepEqual([sent.subjects.own, sent.sources.length, sent.sources.at(-1).url, sent.room], [["Packaging rules"], n, "https://paper.com/news", { start: 3, quick: 7, late: 7 }])
})

test("a service's rules: confirming, setting aside, proposing", async () => {
  const rule = { id: "R-1", service: "catalogue", state: "proposed", statement: "Marketing supplies the pictures.", proposed_at: "2026-12-22T08:00:00.000Z" }
  const html = rulesPage({ service: "catalogue", label: "Catalogue and stock", rules: [rule], people: [{ name: "Anna" }], nonce: "n" })
  for (const [act, doing] of [["confirm", "Confirming…"], ["withdraw", "Setting aside…"], ["propose", "Proposing…"]]) {
    for (const how of ["ok", "refused", "down"]) {
      const holder = runPage(html)
      const text = holder.el("", { props: { value: "The pictures come from the shop itself." } })
      const page = runPage(html, { stored: KEY, one: { "button[data-do]": {}, 'textarea[data-for="R-1"]': text }, answer: (p) => me(p) ?? (how === "down" ? "down" : how === "ok" ? { status: 200, body: { message: "Done.", done: ["The ticket is Validated."] } } : { status: 409, body: { error: "A colleague has to do this." } }) })
      await page.settle()
      const b = page.el("", { props: { textContent: "Confirm this rule", dataset: { do: act, id: "R-1" } }, closest: { "button[data-do]": "self" } })
      const before = page.seen()
      const going = page.clickOn(b)
      await new Promise((r) => setImmediate(r))
      assert.equal(b.textContent, doing)
      assert.equal(b.disabled, true)
      assert.match(page.$("said").textContent, /One moment/)
      assert.notEqual(page.seen(), before)
      const during = page.seen()
      await page.settle(); await going
      assert.notEqual(page.seen(), during, `${act} (${how}): nothing changed when the answer came`)
      assert.equal(b.textContent, "Confirm this rule")
      if (how !== "ok") { assert.equal(b.disabled, false); assert.match(page.$("said").textContent, how === "down" ? /did not answer/ : /colleague/) }
    }
  }
})

/** Presses the three answers on the test `open` and "take this answer back" on the test `answered`, with a server that agrees, refuses and is down. */
async function pressAnswers(html, open, answered) {
  const WORDS = { right: "The test is right", wrong: "The test is wrong", later: "Right, but not now", back: "Take this answer back" }
  for (const say of Object.keys(WORDS)) {
    for (const how of ["ok", "refused", "down"]) {
      const page = runPage(html, { pathname: "/ati/tests", answer: (p) => me(p) ?? (how === "down" ? "down" : how === "ok" ? { status: 200, body: { message: "Recorded.", done: ["The test stays."] } } : { status: 403, body: { error: "Answering takes a role as team member." } }) })
      await page.settle()
      assert.equal(page.$("who").textContent, "You are here as Anna.")
      const id = say === "back" ? answered : open, said = page.$(`said-${id}`)
      assert.match(html, new RegExp(`<button class="btn[^"]*" type="button" data-say="${say}" data-id="${id}">${WORDS[say]}</button>`), `${say}: the page has no such button`)
      const b = page.el("", { props: { textContent: WORDS[say], dataset: { say, id } }, closest: { "button[data-say]": "self" } })
      const asked = () => page.calls.filter(([p]) => p.startsWith("/ati/tests/"))
      if (say === "wrong" || say === "later") {
        // Without its reason or its day it says what is missing, and asks the server nothing.
        const empty = page.seen()
        await page.clickOn(b)
        assert.notEqual(page.seen(), empty, `${say}: nothing changed at the click`)
        assert.equal(said.className, "said no")
        assert.match(said.textContent, say === "wrong" ? /why the test is wrong/ : /Choose the day/)
        assert.equal(asked().length, 0)
        page.$(`r-${id}`).value = "The shop means something else here."
        page.$(`u-${id}`).value = "2027-01-15"
      }
      const before = page.seen()
      const going = page.clickOn(b)
      await new Promise((r) => setImmediate(r))
      assert.equal(b.textContent, say === "back" ? "Taking it back…" : "Recording…", `${say}: the button does not say what is happening`)
      assert.equal(b.disabled, true)
      assert.equal(said.className, "said busy")
      assert.match(said.textContent, /Asking the server/)
      assert.notEqual(page.seen(), before, `${say}: nothing changed at the click`)
      const during = page.seen()
      await page.settle(); await going
      assert.notEqual(page.seen(), during, `${say} (${how}): nothing changed when the answer came`)
      assert.equal(b.textContent, WORDS[say], `${say} (${how}): the button did not come back`)
      assert.deepEqual(asked(), [say === "back" ? ["/ati/tests/back", { id }] : ["/ati/tests/answer", { id, said: say, reason: say === "right" ? "" : "The shop means something else here.", until: say === "right" ? "" : "2027-01-15" }]])
      if (how === "ok") {
        // What was recorded stays in view, with the way to the page as it is now. The answer cannot be given twice.
        assert.equal(said.className, "said ok")
        assert.deepEqual(said.children.map((c) => c.textContent), ["Recorded.", "", "Show the page as it is now"])
        assert.equal(b.disabled, true)
        said.children.at(-1).click()
        assert.equal(page.world.location.reloads, 1)
      } else {
        assert.equal(said.className, "said no")
        assert.match(said.textContent, how === "down" ? /did not answer, so nothing was recorded/ : /team member/)
        assert.equal(b.disabled, false, "it can be tried again")
      }
    }
  }
}
const NOW = new Date("2026-12-30T12:00:00Z")
const anna = (id, said, more = {}) => ({ id, said, by: "Anna", how: "signed in", at: "2026-12-29T09:00:00Z", ...more })

test("the tests: the three answers on a failing test, and taking an answer back", async () => {
  const check = { id: "rule-max", kind: "rule", owner: "Promotions & Pricing", title: "A promotion above 30% is refused", status: "fail", evidence: "Expected 400, the API answered 200", first_failed: "2026-12-20T08:00:00Z" }
  const html = testsPage(testsView({ health: { run_at: "2026-12-30T11:00:00Z", checks: [check, { ...check, id: "done" }] }, answers: { done: anna("done", "right") }, now: NOW }), { nonce: "n", now: NOW })
  await pressAnswers(html, "rule-max", "done")
})

test("the tests: the same three answers on a test the QA agent proposes, and taking back the answer that ended one", async () => {
  const proposed = (id, claim) => ({ id, kind: "rule", owner: "Promotions & Pricing", title: `Explored: ${claim}`, parts: partsOf({ claim, role: "fresh", body: { application_method: { type: "percentage", value: 45 } }, p: 0.85, open: true, last_status: 200, last_tried: "2026-12-30T11:00:00.000Z" }), sure: 0.85, found: "2026-12-29T08:00:00.000Z", open: true, asked_at: "2026-12-29T09:00:00.000Z" })
  const kept = { tests: [proposed("explore-0000000001", "A 45% discount breaks the 30% limit."), proposed("explore-0000000002", "A value of 0.6 means 60% off.")], last_run: null, per_week: 5 }
  const view = testsView({ health: { run_at: "2026-12-30T11:00:00Z", checks: [] }, answers: { "explore-0000000002": anna("explore-0000000002", "wrong", { reason: "A value of 0.6 gives 0.6% off, not 60%." }) }, now: NOW, kept })
  assert.deepEqual([view.proposed.map((t) => t.id), view.set_aside.map((t) => t.id)], [["explore-0000000001"], ["explore-0000000002"]])
  await pressAnswers(testsPage(view, { nonce: "n", now: NOW }), "explore-0000000001", "explore-0000000002")
})
