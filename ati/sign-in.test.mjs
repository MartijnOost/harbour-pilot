import { test } from "node:test"
import assert from "node:assert/strict"
import { makeSignIn, signInPage, ASKED, keepCookie, dropCookie } from "./sign-in.mjs"
import { makePeople } from "./people.mjs"

// A fixed clock that the test moves by hand, one for both parts.
const clock = () => { let at = Date.parse("2026-12-24T08:00:00Z"); return { now: () => new Date(at), on: (ms) => { at += ms } } }
const MIN = 60e3, DAY = 24 * 3600e3

function setUp(extra = {}) {
  const c = clock()
  const mails = []
  let people
  const signIn = makeSignIn({ now: c.now, knows: (n) => people.knows(n), mail: async (m) => { mails.push(m); return { sent: true } }, base: "https://control.example.test", ...extra })
  people = makePeople({ now: c.now, session: (key) => signIn.name(key) })
  const token = () => mails.at(-1).text.match(/#t=([A-Za-z0-9_-]+)/)[1]
  return { c, mails, people, signIn, token }
}

test("a named person gets a link by mail, and opening it signs that browser in for every service of that name", async () => {
  const { mails, people, signIn, token } = setUp()
  people.owner(["catalogue", "shop", "cockpit"], "Martijn")
  const asked = await signIn.ask("  martijn ")
  assert.deepEqual(asked, { status: 200, message: ASKED })
  assert.equal(mails.length, 1)
  assert.equal(mails[0].kind, "triage")
  assert.match(mails[0].text, /https:\/\/control\.example\.test\/ati\/signin#t=[A-Za-z0-9_-]{24,}/)
  const used = signIn.use(token())
  assert.equal(used.status, 200)
  assert.equal(people.who(used.key, "catalogue").name, "Martijn")
  assert.equal(people.who(used.key, "cockpit").service, "cockpit")
  assert.deepEqual(people.who(used.key).services.sort(), ["catalogue", "cockpit", "shop"])
})

test("a name nobody has is told so, and no mail goes out", async () => {
  const { mails, people, signIn } = setUp()
  people.add("catalogue", "Martijn")
  const r = await signIn.ask("Somebody Else")
  assert.equal(r.status, 404)
  assert.match(r.message, /Nobody is named “somebody else” here/)
  assert.equal(mails.length, 0)
  assert.equal((await signIn.ask("")).status, 400)
})

test("a link works once, and not after fifteen minutes", async () => {
  const { c, people, signIn, token } = setUp()
  people.add("catalogue", "Martijn")
  await signIn.ask("Martijn")
  const first = token()
  assert.equal(signIn.use(first).status, 200)
  assert.equal(signIn.use(first).status, 403)
  await signIn.ask("Martijn")
  c.on(16 * MIN)
  assert.equal(signIn.use(token()).status, 403)
  assert.equal(signIn.use("not a link").status, 403)
})

test("a sign-in lasts thirty days, ends at sign-out, and ends when the name is removed", async () => {
  const { c, people, signIn, token } = setUp()
  people.add("catalogue", "Martijn")
  await signIn.ask("Martijn")
  const a = signIn.use(token()).key
  c.on(29 * DAY)
  assert.equal(people.who(a, "catalogue").name, "Martijn")
  c.on(2 * DAY)
  assert.equal(people.who(a, "catalogue"), null)

  await signIn.ask("Martijn")
  const b = signIn.use(token()).key
  assert.equal(people.who(b).name, "Martijn")
  signIn.out(b)
  assert.equal(people.who(b), null)

  await signIn.ask("Martijn")
  const d = signIn.use(token()).key
  people.remove("catalogue", "Martijn")
  assert.equal(people.who(d), null)
})

test("a link asked for a name that was removed since does not sign anyone in", async () => {
  const { people, signIn, token } = setUp()
  people.add("catalogue", "Martijn")
  await signIn.ask("Martijn")
  people.remove("catalogue", "Martijn")
  assert.equal(signIn.use(token()).status, 403)
})

test("at most three mails an hour for one name, and a day has its limit; both are said", async () => {
  const { c, mails, people, signIn } = setUp({ perDay: 5 })
  people.add("catalogue", "Martijn")
  const first = []
  for (let i = 0; i < 5; i++) first.push((await signIn.ask("Martijn")).status)
  assert.deepEqual(first, [200, 200, 200, 429, 429])
  assert.match((await signIn.ask("Martijn")).message, /3 links were mailed for this name in the last hour/)
  assert.equal(mails.length, 3)
  c.on(61 * MIN)
  for (let i = 0; i < 2; i++) await signIn.ask("Martijn")
  assert.equal(mails.length, 5)
  assert.match((await signIn.ask("Martijn")).message, /Today's limit/)
})

test("a mail that could not be sent is said with the reason, and its link does not work", async () => {
  for (const [mail, words] of [[async () => { throw new Error("down") }, /No mail was sent: the mail service failed\./], [async () => ({ sent: false, why: "the mail service said 429" }), /No mail was sent: the mail service said 429\./], [async () => ({ sent: false, why: "no mail service is connected" }), /no mail service is connected/]]) {
    let token = null
    const { people, signIn } = setUp({ newKey: () => (token = "t".repeat(32)), mail })
    people.add("catalogue", "Martijn")
    const r = await signIn.ask("Martijn")
    assert.equal(r.status, 502)
    assert.match(r.message, words)
    assert.equal(signIn.use(token).status, 403)
  }
})

test("a person's own link still works next to a sign-in by mail", async () => {
  const { people, signIn, token } = setUp()
  const own = people.add("catalogue", "Evelien").key
  await signIn.ask("evelien")
  const byMail = signIn.use(token()).key
  assert.equal(people.who(own, "catalogue").name, "Evelien")
  assert.equal(people.who(byMail, "catalogue").name, "Evelien")
  assert.equal(people.who(byMail, "shop"), null)
})

test("the page's own script is sound, and the page holds no link token", () => {
  const html = signInPage({ nonce: "n", style: "" })
  const script = html.match(/<script nonce="n">([\s\S]*?)<\/script>/)[1]
  assert.doesNotThrow(() => new Function(script))
  assert.match(html, /Mail me a sign-in link/)
  assert.doesNotMatch(html, /#t=[A-Za-z0-9_-]{24}/)
})

// The page's own script, run with stand-ins for the browser. `click(id)` presses a button.
function pageWorld({ hash = "", search = "", stored = null, answer = () => ({ status: 200, body: {} }) } = {}) {
  const script = signInPage({ nonce: "n" }).match(/<script nonce="n">([\s\S]*?)<\/script>/)[1]
  const els = {}
  const el = () => { const on = {}; return { textContent: "", hidden: false, href: "", value: "", disabled: false, className: "", dataset: {}, on, addEventListener: (ev, fn) => { on[ev] = fn }, click() { on.click?.() }, focus() { this.focused = true } } }
  const store = new Map(stored ? [["harbour-desk-key", stored]] : [])
  const calls = []
  const waiting = []
  const world = {
    document: { getElementById: (id) => (els[id] ??= el()) },
    localStorage: { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: (k) => store.delete(k) },
    location: { hash, search, pathname: "/ati/signin" },
    history: { replaceState: (a, b, url) => { world.location.shown = url } },
    URLSearchParams,
    fetch: (path, init) => { const body = JSON.parse(init.body); calls.push([path, body]); return new Promise((r) => waiting.push(() => { const a = answer(path, body); r({ status: a.status, json: async () => a.body }) })) },
  }
  new Function(...Object.keys(world), script)(...Object.values(world))
  // The buttons carry the words the page gives them.
  els.send.textContent = "Mail me a sign-in link"; els.out.textContent = "Sign out"
  const settle = async () => { while (waiting.length) waiting.shift()(); await new Promise((r) => setTimeout(r, 5)) }
  const seen = () => JSON.stringify(Object.fromEntries(Object.entries(els).map(([id, e]) => [id, [e.textContent, e.hidden, e.disabled, e.className]])))
  return { els, store, calls, world, settle, seen }
}

test("the page signs in from the link, keeps no key where a script can read it, and takes the token out of the address", async () => {
  const p = pageWorld({ hash: "#t=" + "a".repeat(32), search: "?to=/ati/desk?service=catalogue", answer: () => ({ status: 200, body: { person: { name: "Martijn", role: "admin", admin: true }, until: "2027-01-23T08:00:00.000Z" } }) })
  assert.equal(p.els.head.textContent, "Signing in…")
  assert.match(p.els.said.textContent, /Checking the link/)
  await p.settle()
  assert.deepEqual(p.calls, [["/ati/signin/use", { token: "a".repeat(32) }]])
  assert.equal(p.store.get("harbour-desk-key"), "cookie", "a word that says to ask the server, not a key")
  assert.equal(p.world.location.shown, "/ati/signin?to=/ati/desk?service=catalogue")
  assert.equal(p.els.go.href, "/ati/desk?service=catalogue")
  assert.equal(p.els.head.textContent, "Signed in as Martijn")
  assert.equal(p.els.said.className, "said ok")
  assert.match(p.els.said.textContent, /until 2027-01-23/)
})

test("asking for a link changes the screen at once, and again when the answer is there", async () => {
  const p = pageWorld({ answer: () => ({ status: 200, body: { message: ASKED } }) })
  p.els.name.value = "Martijn"
  const before = p.seen()
  p.els.send.click()
  // At once: the button says what is happening and a box says what the server is asked.
  assert.notEqual(p.seen(), before)
  assert.equal(p.els.send.disabled, true)
  assert.equal(p.els.send.textContent, "Sending…")
  assert.equal(p.els.said.hidden, false)
  assert.equal(p.els.said.className, "said busy")
  assert.match(p.els.said.textContent, /Asking the server for a sign-in link for “Martijn”/)
  const during = p.seen()
  await p.settle()
  // Then: the form made way for what to do next.
  assert.notEqual(p.seen(), during)
  assert.equal(p.els.head.textContent, "Check the team's mailbox")
  assert.equal(p.els.ask.hidden, true)
  assert.equal(p.els.sent.hidden, false)
  assert.equal(p.els.said.className, "said ok")
  assert.equal(p.els.said.textContent, ASKED)
  assert.equal(p.els.send.disabled, false)
  // "Ask again" brings the form back.
  p.els.again.click()
  assert.equal(p.els.ask.hidden, false)
  assert.equal(p.els.sent.hidden, true)
})

test("a click that cannot go on says why, in red: no name, a refusal, no answer", async () => {
  const empty = pageWorld({ answer: () => ({ status: 404, body: {} }) })
  await empty.settle()
  const asked = empty.calls.length
  const before = empty.seen()
  empty.els.send.click()
  assert.notEqual(empty.seen(), before)
  assert.equal(empty.els.said.className, "said bad")
  assert.equal(empty.calls.length, asked)

  for (const [answer, words] of [[{ status: 429, body: { error: "Too many tries. Wait a few minutes." } }, /Too many tries/], [{ status: 404, body: { error: "Nobody is named “martijn” here." } }, /Nobody is named/], [{ status: 502, body: { error: "No mail was sent: the mail service said 429." } }, /No mail was sent/]]) {
    const p = pageWorld({ answer: () => answer })
    p.els.name.value = "Martijn"
    p.els.send.click()
    await p.settle()
    assert.equal(p.els.said.className, "said bad")
    assert.match(p.els.said.textContent, words)
    assert.equal(p.els.ask.hidden, false)
    assert.equal(p.els.send.textContent, "Mail me a sign-in link")
  }
})

test("signing out shows that it is happening and that it is done", async () => {
  const p = pageWorld({ stored: "k".repeat(32), answer: (path) => path === "/ati/desk/me" ? { status: 200, body: { person: { name: "martijn" } } } : { status: 200, body: { message: "Signed out." } } })
  await p.settle()
  assert.equal(p.els.head.textContent, "Signed in as martijn")
  const before = p.seen()
  p.els.out.click()
  assert.notEqual(p.seen(), before)
  assert.equal(p.els.out.textContent, "Signing out…")
  assert.equal(p.els.said.className, "said busy")
  await p.settle()
  assert.equal(p.store.has("harbour-desk-key"), false)
  assert.equal(p.els.head.textContent, "Sign in")
  assert.equal(p.els.said.className, "said ok")
  assert.match(p.els.said.textContent, /signed out/)
})

test("the cookie of a sign-in cannot be read by a script or used by another site", () => {
  for (const c of [keepCookie("k".repeat(32)), dropCookie]) for (const part of ["__Host-harbour=", "Path=/", "HttpOnly", "Secure", "SameSite=Lax"]) assert.ok(c.includes(part), `${part} in ${c}`)
  assert.match(keepCookie("k".repeat(32)), /Max-Age=2592000/)
})
