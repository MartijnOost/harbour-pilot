import { test } from "node:test"
import assert from "node:assert/strict"
import { makeSignIn, signInPage, ASKED } from "./sign-in.mjs"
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

test("the answer is the same for a name nobody has, and no mail goes out", async () => {
  const { mails, people, signIn } = setUp()
  people.add("catalogue", "Martijn")
  assert.deepEqual(await signIn.ask("Somebody Else"), { status: 200, message: ASKED })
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

test("at most three mails an hour for one name, and a day has its limit", async () => {
  const { c, mails, people, signIn } = setUp({ perDay: 5 })
  people.add("catalogue", "Martijn")
  for (let i = 0; i < 5; i++) assert.equal((await signIn.ask("Martijn")).message, ASKED)
  assert.equal(mails.length, 3)
  c.on(61 * MIN)
  for (let i = 0; i < 5; i++) await signIn.ask("Martijn")
  assert.equal(mails.length, 5)
})

test("a mail that could not be sent still gets the same answer", async () => {
  const { people, signIn } = setUp({ mail: async () => { throw new Error("down") } })
  people.add("catalogue", "Martijn")
  assert.deepEqual(await signIn.ask("Martijn"), { status: 200, message: ASKED })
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

test("the page signs in from the link, keeps the key in the browser, and takes the token out of the address", async () => {
  const html = signInPage({ nonce: "n" })
  const script = html.match(/<script nonce="n">([\s\S]*?)<\/script>/)[1]
  const el = () => ({ textContent: "", hidden: false, href: "", value: "", disabled: false, addEventListener() {} })
  const els = {}
  const store = new Map()
  const calls = []
  const world = {
    document: { getElementById: (id) => (els[id] ??= el()) },
    localStorage: { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: (k) => store.delete(k) },
    location: { hash: "#t=" + "a".repeat(32), search: "?to=/ati/desk?service=catalogue", pathname: "/ati/signin" },
    history: { replaceState: (a, b, url) => { world.location.shown = url } },
    URLSearchParams,
    fetch: async (path, init) => { calls.push([path, JSON.parse(init.body)]); return { status: 200, json: async () => ({ me: "k".repeat(32), person: { name: "martijn" }, until: "2027-01-23T08:00:00.000Z" }) } },
  }
  new Function(...Object.keys(world), script)(...Object.values(world))
  await new Promise((r) => setTimeout(r, 10))
  assert.deepEqual(calls, [["/ati/signin/use", { token: "a".repeat(32) }]])
  assert.equal(store.get("harbour-desk-key"), "k".repeat(32))
  assert.equal(world.location.shown, "/ati/signin?to=/ati/desk?service=catalogue")
  assert.equal(els.go.href, "/ati/desk?service=catalogue")
  assert.equal(els.head.textContent, "Signed in as martijn")
  assert.match(els.said.textContent, /until 2027-01-23/)
})
