/**
 * Every click shows (Martijn, 24 Dec 2026): a button that is pressed changes the screen at once and says what
 * is happening, and the screen changes again when the answer is there. Held here for every button of the rules
 * desks and the cockpit, by pressing it.
 */
import { test } from "node:test"
import assert from "node:assert/strict"
import { runPage } from "./page-harness.mjs"
import { deskRegister, deskView, deskPage, decisionPage } from "./desk.mjs"
import { cockpitPage, DEFAULTS } from "./cockpit.mjs"
import { rulesPage } from "./rule-register.mjs"

const KEY = "k".repeat(32)
const me = (path) => (path === "/ati/desk/me" ? { status: 200, body: { person: { name: "Anna", here: true, expert: true, services: ["cockpit"] } } } : null)
const shows = (r, what) => { assert.notEqual(r.during, r.before, `${what}: nothing changed at the click`); assert.notEqual(r.after, r.during, `${what}: nothing changed when the answer came`) }
const label = (page, id, words) => { page.$(id).textContent = words; return page.$(id) }

const register = deskRegister()
const question = { id: "q1", about: "Promotions that run together", question: "May promotions that run at the same time give more than one promotion may?", why_it_matters: "A member got 37% off.", yes_no: true, today: "yes", if_yes: "They may.", if_no: "They may not.", owner: "Promotions & Pricing" }
const view = (over = {}) => deskView({ register, confirmed: [], checks: null, questions: [], people: [], others: [], ...over })

test("the rules desk: adding and removing a person, copying a link, signing out", async () => {
  for (const [id, words, doing, path] of [["add", "Add this person", "Adding…", "/ati/desk/people"], ["remove", "Remove", "Removing…", "/ati/desk/people/remove"]]) {
    const page = runPage(deskPage(view(), { nonce: "n" }), { stored: KEY, answer: (p) => me(p) ?? { status: 200, body: { message: "Done.", person: { name: "Bo" }, ...(id === "add" ? { link: "https://x.test/ati/desk#me=" + KEY } : {}) } } })
    await page.settle()
    const b = label(page, id, words)
    // Nothing typed: it says what is missing, and asks nothing.
    const empty = await page.press(b)
    assert.notEqual(empty.during, empty.before, `${id}: nothing said when the name is missing`)
    assert.equal(page.calls.filter(([p]) => p === path).length, 0)
    page.$("name").value = "Bo"; page.$("team").value = "the team key"
    const before = page.seen()
    b.click()
    assert.equal(b.disabled, true)
    assert.equal(b.textContent, doing)
    assert.match(page.$("said").textContent, /Asking the desk/)
    assert.notEqual(page.seen(), before)
    const during = page.seen()
    await page.settle()
    assert.notEqual(page.seen(), during)
    assert.equal(b.textContent, words)
    assert.equal(b.disabled, false)
    assert.equal(page.$("said").textContent, "Done.")
  }
  // A desk that does not answer: the button comes back and the reason is said.
  const dead = runPage(deskPage(view(), { nonce: "n" }), { answer: () => "down" })
  await dead.settle()
  const add = label(dead, "add", "Add this person")
  dead.$("name").value = "Bo"; dead.$("team").value = "the team key"
  shows(await dead.press(add), "add, no answer")
  assert.equal(add.disabled, false)
  assert.match(dead.$("said").textContent, /did not answer/)

  // Copying: said when it worked, and said when the browser would not.
  const copy = runPage(deskPage(view(), { nonce: "n" }))
  const c = label(copy, "copy", "Copy")
  const r = await copy.press(c)
  assert.notEqual(r.after, r.before)
  assert.match(c.textContent, /Not copied/)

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

test("the cockpit: looking back, applying, one step back, adding an expert, owner sign-in", async () => {
  const html = cockpitPage({ settings: { ...DEFAULTS }, history: [], nonce: "n" })
  const answers = { "/ati/cockpit/replay": { looked: 4, same: 3, moved: [] }, "/ati/cockpit/set": { message: "Set." }, "/ati/cockpit/undo": { message: "One step back." }, "/ati/desk/people": { message: "Bo is added." }, "/ati/desk/owner": { message: "Signed in.", me: KEY } }
  for (const [id, words, doing] of [["look", "Look first", "Looking…"], ["apply", "Apply", "Applying…"], ["undo", "One step back", "Going back…"], ["padd", "Make this person an expert", "Adding…"], ["osign", "Sign in everywhere", "Signing in…"]]) {
    for (const how of ["ok", "refused", "down"]) {
      const page = runPage(html, { stored: KEY, answer: (p) => me(p) ?? (how === "down" ? "down" : how === "ok" ? { status: 200, body: answers[p] } : { status: 403, body: { error: "That is not allowed." } }) })
      await page.settle()
      for (const [f, v] of [["does", "2"], ["sure", "0.7"], ["doubt", "0.3"], ["pname", "Bo"], ["pkey", "the team key"], ["oname", "Bo"], ["okey", "the team key"]]) page.$(f).value = v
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
  // Nothing typed for the two that need a name and the team key.
  const page = runPage(html)
  for (const [id, out] of [["padd", "plink"], ["osign", "osaid"]]) {
    await label(page, id, "x").click()
    assert.match(page.$(out).textContent, /first/)
    assert.equal(page.$(out).className, "said no")
  }
  assert.equal(page.calls.length, 0)
})

test("a service's rules: confirming, setting aside, proposing, adding a person, a new link, owner sign-in", async () => {
  const rule = { id: "R-1", service: "catalogue", state: "proposed", statement: "Marketing supplies the pictures.", proposed_at: "2026-12-22T08:00:00.000Z" }
  const html = rulesPage({ service: "catalogue", label: "Catalogue and stock", rules: [rule], people: [{ name: "Anna" }], nonce: "n", canName: true })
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
  for (const [id, words, doing] of [["padd", "Add this person", "Adding…"], ["pnew", "Give a new link", "Making a new link…"], ["osign", "Sign in everywhere", "Signing in…"]]) {
    for (const how of ["ok", "refused", "down"]) {
      const page = runPage(html, { stored: KEY, answer: (p) => me(p) ?? (how === "down" ? "down" : how === "ok" ? { status: 200, body: { message: "Done.", me: KEY } } : { status: 403, body: { error: "That is not the team key." } }) })
      await page.settle()
      for (const [f, v] of [["pname", "Bo"], ["pkey", "the team key"], ["oname", "Bo"], ["okey", "the team key"]]) page.$(f).value = v
      const b = label(page, id, words)
      const before = page.seen()
      const going = b.click()
      await new Promise((r) => setImmediate(r))
      assert.equal(b.textContent, doing, `${id}: the button does not say what is happening`)
      assert.notEqual(page.seen(), before)
      const during = page.seen()
      await page.settle(); await going
      assert.notEqual(page.seen(), during, `${id} (${how}): nothing changed when the answer came`)
      assert.equal(b.textContent, words)
      assert.equal(b.disabled, false)
    }
  }
})
