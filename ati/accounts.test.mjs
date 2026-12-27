/** Signing in with a Microsoft account, the roles, and what each role may do. Every statement here is signed. */
import { test } from "node:test"
import assert from "node:assert/strict"
import { generateKeyPairSync, sign } from "node:crypto"
import { existsSync, mkdtempSync, readFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { makeMicrosoft, safeTo } from "./microsoft.mjs"
import { makeAccounts, makeWho, fingerprint } from "./accounts.mjs"
import { makeSignIn, signInPage } from "./sign-in.mjs"
import { makePeople } from "./people.mjs"
import { makeChoices } from "./desk-choices.mjs"
import { makeRuleRegister } from "./rule-register.mjs"
import { peoplePage } from "./people-page.mjs"
import { runPage } from "./page-harness.mjs"

const T = "11111111-2222-3333-4444-555555555555", APP = "99999999-2222-3333-4444-555555555555", BASE = "https://control.example.test"
const OID = { boss: "aaaaaaaa-0000-0000-0000-000000000001", anna: "aaaaaaaa-0000-0000-0000-000000000002", bo: "aaaaaaaa-0000-0000-0000-000000000003", cas: "aaaaaaaa-0000-0000-0000-000000000004" }
const SERVICES = { "promotions-pricing": "Promotions and Pricing", catalogue: "Catalogue and stock", orders: "Orders" }
const ALL = [...Object.keys(SERVICES), "cockpit"]
/** What a role can be given for: the services and the cockpit, as on the server. */
const ROLES_FOR = { ...SERVICES, cockpit: "Cockpit" }
const pair = generateKeyPairSync("rsa", { modulusLength: 2048 }), other = generateKeyPairSync("rsa", { modulusLength: 2048 })
const jwk = (p, kid) => ({ ...p.publicKey.export({ format: "jwk" }), kid })
const clock = () => { let at = Date.parse("2026-12-26T09:00:00Z"); return { now: () => new Date(at), on: (ms) => { at += ms } } }
const b64 = (v) => Buffer.from(JSON.stringify(v)).toString("base64url")
function statement(claims, { by = pair, kid = "k1", alg = "RS256" } = {}) {
  const text = `${b64({ alg, kid, typ: "JWT" })}.${b64(claims)}`
  return `${text}.${sign("RSA-SHA256", Buffer.from(text), by.privateKey).toString("base64url")}`
}
function world({ keys = async () => ({ ok: true, json: async () => ({ keys: [jwk(pair, "k1")] }) }), ...over } = {}) {
  const c = clock(), logs = []
  const ms = makeMicrosoft({ tenant: T, app: APP, addresses: [BASE], base: BASE, now: c.now, fetch: keys, log: (l) => logs.push(l), ...over })
  const begin = (to) => { const s = ms.start(to); const q = new URL(s.location).searchParams; return { state: q.get("state"), nonce: q.get("nonce"), cookie: s.cookie.split(";")[0], q, s } }
  const claims = (nonce, more = {}) => { const at = Math.floor(c.now().getTime() / 1000); return { iss: `https://login.microsoftonline.com/${T}/v2.0`, tid: T, aud: APP, iat: at, nbf: at, exp: at + 3600, nonce, oid: OID.anna, name: "Anna Example", ...more } }
  const answer = (state, token, more = {}) => new URLSearchParams({ state, ...(token ? { id_token: token } : {}), ...more })
  return { c, ms, logs, begin, claims, answer }
}

test("Microsoft: the way there and back signs a person in, once, and goes on to the page they came from", async () => {
  const w = world()
  const b = w.begin("/ati/desk?service=catalogue")
  assert.equal(b.q.get("redirect_uri"), `${BASE}/ati/signin/microsoft`)
  assert.equal(b.q.get("response_type"), "id_token")
  assert.equal(b.q.get("response_mode"), "form_post")
  assert.match(b.s.cookie, /HttpOnly; Secure; SameSite=None/)
  const form = w.answer(b.state, statement(w.claims(b.nonce)))
  const got = await w.ms.back(form, `x=1; ${b.cookie}`)
  assert.deepEqual(got, { person: { account: `${T}.${OID.anna}`, name: "Anna Example" }, to: "/ati/desk?service=catalogue" })
  assert.deepEqual(await w.ms.back(form, b.cookie), { no: "expired", to: null }, "the same answer a second time is worth nothing")
})

test("Microsoft: every statement that is not exactly ours is refused", async () => {
  const bad = {
    "signed by someone else": (w, n) => statement(w.claims(n), { by: other }),
    "signed with a key nobody knows": (w, n) => statement(w.claims(n), { by: other, kid: "k9" }),
    "no signature asked for": (w, n) => statement(w.claims(n), { alg: "none" }),
    "a shared-key signature": (w, n) => statement(w.claims(n), { alg: "HS256" }),
    "another organisation": (w, n) => statement(w.claims(n, { tid: APP })),
    "another issuer": (w, n) => statement(w.claims(n, { iss: "https://example.test/v2.0" })),
    "another application": (w, n) => statement(w.claims(n, { aud: T })),
    "another nonce": (w) => statement(w.claims("something else")),
    "no nonce": (w) => statement(w.claims(undefined)),
    "too old": (w, n) => statement(w.claims(n, { exp: Math.floor(w.c.now().getTime() / 1000) - 600 })),
    "not valid yet": (w, n) => statement(w.claims(n, { nbf: Math.floor(w.c.now().getTime() / 1000) + 600 })),
    "no end": (w, n) => statement(w.claims(n, { exp: undefined })),
    "no account number": (w, n) => statement(w.claims(n, { oid: undefined })),
    "changed after signing": (w, n) => { const [h, , s] = statement(w.claims(n)).split("."); return `${h}.${b64(w.claims(n, { oid: OID.boss }))}.${s}` },
    "nothing": () => null,
    "rubbish": () => "a.b.c",
  }
  for (const [what, make] of Object.entries(bad)) {
    const w = world(), b = w.begin()
    const got = await w.ms.back(w.answer(b.state, make(w, b.nonce)), b.cookie)
    assert.equal(got.no, "refused", what)
    assert.equal(w.logs.length, 1, what)
  }
})

test("Microsoft: an answer started in another browser, too late, stopped, or not checkable signs nobody in", async () => {
  const w = world()
  let b = w.begin()
  const good = () => w.answer(b.state, statement(w.claims(b.nonce)))
  assert.equal((await w.ms.back(good(), "")).no, "expired")
  assert.equal((await w.ms.back(good(), w.begin().cookie)).no, "expired")
  w.c.on(11 * 60e3)
  assert.equal((await w.ms.back(good(), b.cookie)).no, "expired")
  b = w.begin()
  assert.equal((await w.ms.back(w.answer(b.state, null, { error: "access_denied", error_description: "AADSTS65004: declined" }), b.cookie)).no, "cancelled")
  b = w.begin()
  assert.equal((await w.ms.back(w.answer(b.state, null, { error: "server_error", error_description: "AADSTS50011: x" }), b.cookie)).no, "refused")
  assert.match(w.logs.at(-1), /server_error AADSTS50011/)
  const down = world({ keys: async () => { throw new Error("down") } })
  b = down.begin()
  assert.equal((await down.ms.back(down.answer(b.state, statement(down.claims(b.nonce))), b.cookie)).no, "unreachable")
})

test("Microsoft: only on a registered address, and it leads on only to a page of this server", () => {
  assert.equal(world({ base: "https://control.guest.example.test" }).ms.on, false)
  assert.equal(world().ms.on, true)
  for (const to of ["https://example.test/", "//example.test", "/ati/../x\\y", "/other", "/ati/desk#x", "javascript:1", null]) assert.equal(safeTo(to), null, String(to))
  assert.equal(safeTo("/ati/desk?service=catalogue"), "/ati/desk?service=catalogue")
  const real = JSON.parse(readFileSync(new URL("../ontology/sign-in.json", import.meta.url), "utf8")).microsoft
  assert.equal(makeMicrosoft({ ...real, base: "https://control.harbour.transformaitive.nl" }).on, true)
  assert.match(readFileSync(new URL("../ontology/super-admin.sha256", import.meta.url), "utf8").trim(), /^[0-9a-f]{64}$/)
})

function house() {
  const c = clock()
  let people, accounts
  const mails = []
  const file = join(mkdtempSync(join(tmpdir(), "accounts-")), "accounts.json")
  const signIn = makeSignIn({ now: c.now, knows: (n) => people.knows(n) || !!accounts.byName(n)?.role, open: () => accounts.mail(), proper: (n) => accounts.byName(n)?.name ?? people.proper(n), mail: async (m) => { mails.push(m); return { sent: true } } })
  people = makePeople({ now: c.now, session: (k) => signIn.name(k) })
  accounts = makeAccounts({ file, superAdmin: fingerprint(`${T}.${OID.boss}`), services: ROLES_FOR, now: c.now })
  const who = makeWho({ people, signIn, accounts, all: ALL })
  const enter = (oid, name) => { const a = accounts.seen({ account: `${T}.${OID[oid]}`, name }); return { id: a.id, key: signIn.account(a).key } }
  const byMail = async (name) => { const r = await signIn.ask(name); return r.status === 200 ? signIn.use(mails.at(-1).text.match(/#t=([\w-]+)/)[1]) : r }
  return { c, people, accounts, signIn, who, enter, byMail, file }
}

test("roles: the super admin is one account; everyone else starts with nothing", () => {
  const h = house()
  const boss = h.enter("boss", "Boss"), anna = h.enter("anna", "Anna")
  const b = h.who(boss.key)
  assert.deepEqual([b.role, b.admin, b.super, b.both], ["super", true, true, true])
  for (const s of ALL) assert.equal(h.who(boss.key, s).service, s)
  const a = h.who(anna.key)
  assert.deepEqual([a.role, a.admin, a.services, a.service], [null, false, [], null])
  for (const s of ALL) assert.equal(h.who(anna.key, s), null)
  assert.equal(h.who("nobody"), null)
  assert.equal(h.who(null), null)
  // The file holds no account number, only fingerprints.
  assert.ok(existsSync(h.file))
  for (const o of Object.values(OID)) assert.equal(readFileSync(h.file, "utf8").includes(o), false)
})

test("roles: who may give what, and it counts at the next click", () => {
  const h = house()
  const boss = h.enter("boss", "Boss"), anna = h.enter("anna", "Anna"), bo = h.enter("bo", "Bo"), cas = h.enter("cas", "Cas")
  const by = (p) => h.who(p.key)
  assert.equal(h.accounts.give(by(anna), anna.id, { role: "admin" }).status, 403, "nobody gives themselves a role")
  assert.equal(h.accounts.give(null, anna.id, { role: "reader" }).status, 403)
  assert.equal(h.accounts.give(by(boss), anna.id, { role: "admin" }).status, 200)
  assert.equal(h.who(anna.key).admin, true)
  // An admin gives the roles below, and touches no admin and not the super admin.
  assert.equal(h.accounts.give(by(anna), bo.id, { role: "admin" }).status, 403)
  assert.equal(h.accounts.give(by(anna), bo.id, { role: "super" }).status, 400)
  assert.equal(h.accounts.give(by(anna), bo.id, { role: "member" }).status, 400, "a team member needs a service")
  assert.equal(h.accounts.give(by(anna), bo.id, { role: "member", services: ["catalogue", "cockpit", "constructor"] }).status, 200)
  assert.deepEqual(h.who(bo.key).services, ["catalogue", "cockpit"])
  assert.equal(h.who(bo.key, "orders"), null)
  assert.equal(h.accounts.give(by(anna), boss.id, { role: null }).status, 403)
  assert.equal(h.accounts.give(by(boss), boss.id, { role: "reader" }).status, 403)
  assert.equal(h.accounts.give(by(anna), anna.id, { role: null }).status, 403, "an admin is changed by the super admin only")
  assert.equal(h.accounts.give(by(anna), cas.id, { role: "reader" }).status, 200)
  assert.equal(h.accounts.give(by(cas), bo.id, { role: null }).status, 403)
  assert.equal(h.accounts.give(by(boss), anna.id, { role: null }).status, 200)
  assert.equal(h.who(anna.key).admin, false)
  assert.equal(h.accounts.give(by(boss), "x", { role: "reader" }).status, 404)
  assert.deepEqual(h.accounts.log()[0], { at: "2026-12-26T09:00:00.000Z", by: "Boss", what: "Anna: no role any more" })
  // Kept over a restart, and the switch too.
  h.accounts.setMail(by(boss), false)
  const again = makeAccounts({ file: h.file, services: ROLES_FOR, now: h.c.now })
  assert.equal(again.get(cas.id).role, "reader")
  assert.equal(again.mail(), false)
})

test("a name is given once, and an account with the name of a named person does not get that person's rights", () => {
  const h = house()
  h.people.add(ALL, "Martijn")
  const copy = h.enter("anna", "Martijn"), second = h.enter("bo", "martijn")
  assert.deepEqual(h.who(copy.key).services, [])
  assert.equal(h.who(copy.key).admin, false)
  assert.equal(h.who(second.key).name, "martijn (2)")
})

test("by mail: at most admin, for a name with a role, and gone at once when the mail link is switched off", async () => {
  const h = house()
  const boss = h.enter("boss", "Boss"), anna = h.enter("anna", "Anna Example")
  assert.equal((await h.byMail("anna example")).status, 404, "without a role there is no mail")
  h.accounts.give(h.who(boss.key), anna.id, { role: "member", services: ["orders"] })
  const a = await h.byMail("anna example")
  assert.equal(a.name, "Anna Example", "the name as it is written, not as it was typed")
  assert.deepEqual(h.who(a.key).services, ["orders"])
  const m = await h.byMail("boss")
  assert.deepEqual([h.who(m.key).role, h.who(m.key).super], ["admin", false])
  assert.equal(h.accounts.setMail(h.who(m.key), false).status, 403)
  assert.equal(h.accounts.setMail(h.who(boss.key), false).status, 200)
  assert.equal(h.who(m.key), null)
  assert.equal(h.who(boss.key).super, true)
  assert.equal((await h.byMail("boss")).status, 403)
})

test("someone named for the mail link: named for everything is an admin, and never the super admin", async () => {
  const h = house()
  h.people.add(ALL, "Martijn"); h.people.add("catalogue", "Evelien")
  const m = await h.byMail("martijn"), e = await h.byMail("evelien")
  assert.deepEqual([m.name, h.who(m.key).role, h.who(m.key).super], ["Martijn", "admin", false])
  assert.deepEqual([h.who(e.key).role, h.who(e.key).both, h.who(e.key).services], ["member", false, ["catalogue"]])
})

test("naming someone who signs in by mail: who may, and who may not", async () => {
  const h = house()
  const boss = h.who(h.enter("boss", "Boss").key), anna = h.enter("anna", "Anna")
  h.accounts.give(boss, anna.id, { role: "admin" })
  const admin = h.who(anna.key), name = (by, name, services, remove = false) => h.accounts.named(by, { people: h.people, name, services, remove }).status
  assert.equal(name(null, "Guest", ["orders"]), 403)
  assert.equal(name(admin, "Guest", ["orders", "constructor"]), 200)
  assert.deepEqual(h.people.services("guest"), ["orders"])
  assert.equal(h.accounts.log()[0].what, "Guest: signs in by mail for Orders")
  assert.equal(name(admin, "Guest", []), 400)
  assert.equal(name(admin, "anna", ["orders"]), 409, "the name of an account cannot be taken")
  // Named for everything is an admin: also in two steps, only the super admin does that, or undoes it.
  assert.equal(name(admin, "Second", Object.keys(ROLES_FOR)), 403)
  assert.equal(name(admin, "Guest", Object.keys(ROLES_FOR).filter((s) => s !== "orders")), 403)
  assert.equal(name(boss, "Second", Object.keys(ROLES_FOR)), 200)
  assert.equal(name(admin, "Second", [], true), 403)
  assert.equal(name(boss, "Second", [], true), 200)
  const g = await h.byMail("guest")
  assert.equal(name(h.who(g.key), "Friend", ["orders"]), 403)
  assert.equal(name(admin, "Guest", [], true), 200)
  assert.equal(h.who(g.key), null, "removed: nobody from the next click")
})

test("the super admin looks as another role, loses the rights with it, and comes back", () => {
  const h = house()
  const boss = h.enter("boss", "Boss"), bo = h.enter("bo", "Bo")
  h.signIn.setAs(boss.key, { role: "member", services: ["catalogue"] })
  const as = h.who(boss.key)
  assert.deepEqual([as.role, as.admin, as.super, as.both, as.real, as.services], ["member", false, false, false, "super", ["catalogue"]])
  assert.equal(h.accounts.give(as, bo.id, { role: "reader" }).status, 403)
  h.signIn.setAs(boss.key, null)
  assert.equal(h.who(boss.key).super, true)
  // The same mark on somebody else's sign-in gives nothing.
  h.signIn.setAs(bo.key, { role: "admin" })
  assert.equal(h.who(bo.key).admin, false)
})

test("a rule: an admin may do both and the record says so; a team member may not", async () => {
  const q = { id: "q1", if_yes: "They may.", if_no: "They may not." }
  const admin = { name: "Boss", service: "catalogue", both: true }, member = { name: "Bo", service: "catalogue", both: false }
  const choices = makeChoices({ now: clock().now })
  choices.choose(q, "yes", member)
  assert.equal(choices.review("q1", "approve", "", member).status, 403)
  assert.equal(choices.review("q1", "approve", "", admin).status, 200)
  assert.equal(choices.done("q1", admin).one_person, undefined)
  const own = makeChoices({ now: clock().now })
  own.choose(q, "yes", admin)
  assert.equal(own.review("q1", "approve", "", admin).status, 200)
  assert.equal(own.done("q1", admin).one_person, true)

  const rules = makeRuleRegister({ services: SERVICES, now: clock().now })
  const mine = await rules.propose({ service: "catalogue", statement: "A product has a picture before it is sold.", by: "Bo" })
  assert.equal((await rules.confirm(mine.id, member)).status, 403)
  const both = await rules.propose({ service: "catalogue", statement: "A product has a country before it is sold.", by: "Boss" })
  const done = await rules.confirm(both.id, admin)
  assert.equal(done.rule.one_person, true)
  assert.match(done.done[0], /who also proposed it/)
  assert.equal((await rules.confirm(mine.id, admin)).rule.one_person, undefined)
})

test("the sign-in page: Microsoft first where it works, by mail where it is on, and going there shows", async () => {
  const both = signInPage({ nonce: "n", microsoft: true, services: SERVICES })
  assert.ok(both.indexOf("Sign in with Microsoft") < both.indexOf("Mail me a sign-in link"))
  assert.doesNotMatch(signInPage({ nonce: "n", microsoft: false }), /id="ms"/)
  assert.doesNotMatch(signInPage({ nonce: "n", microsoft: true, mail: false }), /id="send"/)
  const page = runPage(both, { search: "?to=/ati/people", answer: () => ({ status: 404, body: {} }) })
  await page.settle()
  assert.equal(page.$("ms").href, "/ati/signin/microsoft/start?to=%2Fati%2Fpeople")
  const r = await page.press(page.$("ms"))
  assert.notEqual(r.during, r.before)
  assert.match(page.$("said").textContent, /Opening Microsoft/)
  // Coming back: signed in, or the reason why not.
  const ok = runPage(both, { hash: "#in", answer: () => ({ status: 200, body: { person: { name: "Boss", role: "super", super: true, admin: true } } }) })
  await ok.settle()
  assert.equal(ok.$("head").textContent, "Signed in as Boss")
  assert.equal(ok.store.get("harbour-desk-key"), "cookie")
  assert.equal(ok.$("looking").hidden, false)
  assert.match(ok.$("said").textContent, /Microsoft confirmed/)
  for (const how of ["ok", "refused", "down"]) {
    const p = runPage(both, { stored: "cookie", answer: (path) => (path === "/ati/desk/me" ? { status: 200, body: { person: { name: "Boss", role: "super", super: true, admin: true } } } : how === "down" ? "down" : how === "ok" ? { status: 200, body: { message: "You now see Harbour as this role, on this browser." } } : { status: 403, body: { error: "Only the super admin can look as another role." } }) })
    await p.settle()
    p.$("as").value = "reader"; p.$("look").textContent = "Look"
    const s = await p.press(p.$("look"))
    assert.notEqual(s.during, s.before); assert.notEqual(s.after, s.during)
    assert.equal(p.$("said").className, how === "ok" ? "said ok" : "said bad")
  }
  const no = runPage(both, { hash: "#no=cancelled", answer: () => ({ status: 404, body: {} }) })
  await no.settle()
  assert.match(no.$("said").textContent, /stopped at Microsoft/)
  assert.equal(no.$("said").className, "said bad")
  const none = runPage(both, { stored: "cookie", answer: () => ({ status: 200, body: { person: { name: "Cas", role: null } } }) })
  await none.settle()
  assert.match(none.$("state").textContent, /no role yet/)
})

test("the people page: only for an admin, names are text, and every button shows what happens", async () => {
  const people = [{ id: "a".repeat(64), name: "<b>Bo</b>", role: null, services: [], since: "2026-12-26T09:00:00.000Z" }, { id: "b".repeat(64), name: "Ada", role: "admin", services: [], since: "2026-12-26T09:00:00.000Z" }]
  for (const me of [null, { name: "Cas", role: "reader", admin: false }]) assert.doesNotMatch(peoplePage({ me, people, services: SERVICES }, { nonce: "n" }), /Ada|data-save/)
  const boss = { name: "Boss", admin: true, super: true }, admin = { name: "Ada", admin: true, super: false }
  assert.doesNotMatch(peoplePage({ me: boss, people, services: SERVICES }, { nonce: "n" }), /<b>Bo/)
  assert.equal((peoplePage({ me: boss, people, services: SERVICES }, { nonce: "n" }).match(/data-save>/g) ?? []).length, 2)
  const low = peoplePage({ me: admin, people, services: SERVICES }, { nonce: "n" })
  assert.equal((low.match(/data-save>/g) ?? []).length, 1, "an admin does not change an admin")
  assert.doesNotMatch(low, /value="admin"|id="mail"/)
  const html = peoplePage({ me: boss, people, services: SERVICES }, { nonce: "n" })
  for (const which of ["save", "mail"]) for (const how of ["ok", "refused", "down"]) {
    const maker = runPage(html)
    const role = maker.el("", { props: { value: "member" } }), save = maker.el("", { props: { textContent: "Save" } }), said = maker.el()
    const services = maker.el("", { props: { querySelectorAll: () => [{ checked: true, value: "catalogue" }, { checked: false, value: "orders" }] } })
    const box = maker.el("", { props: { querySelector: (s) => ({ "[data-role]": role, "[data-services]": services, "[data-save]": save, "[data-said]": said })[s] } })
    box.setAttribute("data-person", "a".repeat(64))
    const page = runPage(html, { all: { "[data-person]": [box] }, answer: () => (how === "down" ? "down" : how === "ok" ? { status: 200, body: { message: "Bo is now team member." } } : { status: 403, body: { error: "Only the super admin can do this." } }) })
    page.$("mail").textContent = "Switch it off"; page.$("mail").setAttribute("data-on", "no")
    const [b, out, doing, was] = which === "save" ? [save, said, "Saving…", "Save"] : [page.$("mail"), page.$("mailsaid"), "Changing…", "Switch it off"]
    b.click()
    assert.deepEqual([b.textContent, b.disabled, out.className], [doing, true, "said busy"])
    await page.settle()
    assert.deepEqual([b.textContent, b.disabled, out.className], [was, false, how === "ok" ? "said ok" : "said no"])
    assert.deepEqual(page.calls[0], which === "save" ? ["/ati/people/role", { id: "a".repeat(64), role: "member", services: ["catalogue"] }] : ["/ati/people/mail", { on: false }])
  }
})

test("the people page: adding and removing someone who signs in by mail shows what happens", async () => {
  const html = peoplePage({ me: { name: "Boss", admin: true, super: true }, byMail: [{ name: "<i>Eve</i>", services: ["catalogue"], since: "2026-12-26T09:00:00.000Z" }], services: ROLES_FOR }, { nonce: "n" })
  assert.doesNotMatch(html, /<i>Eve/)
  assert.match(html, /Team member for Catalogue and stock/)
  const answers = { ok: { status: 200, body: { message: "Done." } }, refused: { status: 403, body: { error: "Only an admin can do this." } }, down: "down" }
  for (const how of ["ok", "refused", "down"]) {
    const maker = runPage(html)
    const gone = maker.el("", { props: { textContent: "Remove" } }), said = maker.el()
    const box = maker.el("", { props: { querySelector: (s) => ({ "[data-unname]": gone, "[data-said]": said })[s] } })
    box.setAttribute("data-named", "Eve")
    const page = runPage(html, { all: { "[data-named]": [box] }, answer: () => answers[how] })
    page.$("newadd").textContent = "Add this person"
    page.$("newfor").querySelectorAll = () => [{ checked: true, value: "orders" }, { checked: false, value: "catalogue" }]
    page.$("newadd").click()
    assert.deepEqual([page.$("newsaid").className, page.calls.length], ["said no", 0], "without a name it says so and asks nothing")
    page.$("newname").value = "Guest"
    for (const [b, out, doing, was] of [[page.$("newadd"), page.$("newsaid"), "Adding…", "Add this person"], [gone, said, "Removing…", "Remove"]]) {
      b.click()
      assert.deepEqual([b.textContent, b.disabled, out.className], [doing, true, "said busy"])
      await page.settle()
      assert.deepEqual([b.textContent, b.disabled, out.className], [was, false, how === "ok" ? "said ok" : "said no"])
    }
    assert.deepEqual(page.calls, [["/ati/people/name", { name: "Guest", services: ["orders"] }], ["/ati/people/unname", { name: "Eve" }]])
  }
})
