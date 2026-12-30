/**
 * The workshop's page: a guest can click through the steps that are built, every click shows (CLAUDE.md), and the
 * page works for any service, because nothing on it names one. Every button of every step is pressed here.
 */
import { test } from "node:test"
import assert from "node:assert/strict"
import { workshopPage, makeWorkshops } from "./workshop.mjs"

const html = workshopPage({ nonce: "n" })
const script = /<script nonce="n">([\s\S]*?)<\/script>/.exec(html)[1]

/** A small browser: the elements the page makes, as a tree, and a server that answers when it is told to. */
function open({ workshops, runs, search = "", down = () => false }) {
  const node = (tag) => ({
    tag, attrs: {}, kids: [], textContent: "", append(...k) { this.kids.push(...k) }, replaceChildren(...k) { this.kids = k },
    setAttribute(k, v) { this.attrs[k] = v }, focus() {}, scrollIntoView() {},
  })
  const byId = Object.fromEntries(["seq", "where", "flash"].map((id) => [id, node(id)]))
  const all = (n) => (typeof n === "string" ? [] : [n, ...n.kids.flatMap(all)])
  const text = (n) => (typeof n === "string" ? n : [n.textContent, ...n.kids.map(text)].join(" "))
  const store = new Map(), waiting = [], calls = [], timers = []
  const world = {
    document: { getElementById: (id) => byId[id], createElement: node, querySelector: () => null, querySelectorAll: () => [] },
    location: { search, pathname: "/ati/workshop" }, history: { replaceState() {} }, URLSearchParams, setTimeout: (f) => { timers.push(f) },
    localStorage: { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: (k) => store.delete(k) },
    fetch: (path, init = {}) => new Promise((resolve, reject) => {
      const body = init.body ? JSON.parse(init.body) : {}
      calls.push([path, body])
      waiting.push(async () => {
        if (down(path)) return reject(new Error("down"))
        const [, , , id, act] = path.split("/")
        const [status, json] = id === "run" ? [200, runs.read(act)] : !id ? await workshops.start(body) : act ? await workshops.act(id, act, body) : workshops.view(id) ? [200, workshops.view(id)] : [404, { error: "No workshop under this link." }]
        resolve({ status, json: async () => structuredClone(json) })
      })
    }),
  }
  const tick = () => new Promise((r) => setImmediate(r))
  const settle = async () => { for (let i = 0; i < 8; i++) { while (waiting.length) await waiting.shift()(); await tick() } }
  const look = () => JSON.stringify([...all(byId.seq), byId.flash].map((n) => [n.textContent, n.attrs.class ?? n.className, n.attrs.checked, n.attrs.disabled, n.attrs["aria-pressed"]]))
  const act = async (how) => {
    const before = look(); how(); await tick(); const during = look(); await settle()
    return { before, during, after: look() }
  }
  const find = (tag, ok = () => true) => { const n = all(byId.seq).find((x) => x.tag === tag && ok(x)); assert.ok(n, `no ${tag} on: ${text(byId.seq).slice(-600)}`); return n }
  const button = (label) => find("button", (b) => text(b).includes(label))
  new Function(...Object.keys(world), script)(...Object.values(world))
  return {
    calls, settle, words: () => `${byId.flash.textContent} ${text(byId.seq)}`,
    /** Lets the timers of the page go off: it looks again how things stand. */
    later: async () => { for (const f of timers.splice(0)) f(); await settle() },
    submit: (typed) => { const box = all(byId.seq).find((n) => n.tag === "textarea") ?? find("input"); box.value = typed; return act(() => find("form").onsubmit({ preventDefault() {} })) },
    press: (label) => act(() => button(label).onclick()), can: (label) => !("disabled" in button(label).attrs),
    pick: (choice, answer) => act(() => find("input", (i) => i.attrs.name === `c-${choice}` && i.attrs.value === answer).onchange()),
    typed: () => find("textarea").value,
  }
}
const shows = (r, what) => { assert.notEqual(r.during, r.before, `${what}: nothing changed at the click`); assert.notEqual(r.after, r.during, `${what}: nothing changed when the answer came`) }

const service = { id: "lending", name: "Lending desk", about: "It knows which books are out." }
const late = { id: "late", title: "Late", tried: "We kept a book.", happened: "Nobody asked for it.", question: "Is there a fine?", today: "There is none.", answers: [{ label: "Yes", rule: "Late books cost a fine." }, { label: "No", rule: "Late books cost nothing." }] }
function make(over = {}) {
  const run = { id: "r1", service: "lending", name: "Lending desk", state: "running", started_at: "2026-12-26T09:00:00Z", parts: ["/x"], findings: [], events: [], stats: { calls: 1, seconds: 5 } }
  const runs = { run, read: () => ({ ...run, events: run.events.splice(0), next: 0 }) }
  const explorations = { begin: () => [200, { id: "r1" }], get: () => run, earlier: () => ({ ...run, id: "r0", state: "done" }) }
  const agent = {
    request: async (t) => { Object.assign(t, { steps: [{ does: "Looks at the book", ok: true, change: false }], checks: [{ when: "the words", rule: "late", p: 0.12 }] }, /return/.test(t.text) ? { outcome: "ready", said: "Marks Dune as returned.", waiting: {} } : /which/.test(t.text) ? { outcome: "asks", said: "Which Dune?" } : /fine/.test(t.text) ? { outcome: "stopped", said: "I won't do that.", rule: "late" } : { outcome: "answered", said: "Dune is out." }) },
    decide: async (t, yes) => { delete t.waiting; Object.assign(t, yes ? { outcome: "done", said: "Dune is back." } : { outcome: "left", said: "Nothing was done." }) },
  }
  const workshops = makeWorkshops({ services: [service, { id: "bikes", name: "Bike shed", about: "Bikes." }], explorations, agent, askers: { reader: { label: "A reader" }, clerk: { label: "A clerk" } }, suggest: async () => [{ as: "clerk", text: "Drop the fine" }], judge: async () => ({ source: "test", p: 0.9 }), mail: { start: async () => "asked", check: async ({ code }) => code === "K".repeat(12), results: async () => "sent" }, now: () => new Date("2026-12-26T09:00:00Z"), ...over })
  return { workshops, runs }
}
/** Clicks through to a step, as a guest does. */
async function to(page, n, h) {
  await page.settle(); await page.submit("guest@example.com"); await page.press("Next step")
  if (n < 3) return
  await page.press("Lending desk"); await page.submit("Is Dune out?"); await page.press("Next step")
  if (n < 4) return
  await page.press("Start the explorer"); Object.assign(h.runs.run, { state: "done", findings: [late] }); await page.later(); await page.press("Decide on these findings")
  if (n < 5) return
  await page.pick("late", "0"); await page.press("Next step")
  if (n < 6) return
  await page.press("Switch it on"); await page.submit("Is Dune out?"); await page.later(); await page.press("Next step")
}

test("the page names no service itself, and carries its nonce", () => {
  assert.doesNotMatch(html, /Catalogue|__NONCE__/)
  assert.match(html, /<script nonce="n">/)
})

test("steps 1 to 4 of any service: every click shows, and the findings come in while the guest watches", async () => {
  const h = make(), page = open(h)
  await page.settle()
  shows(await page.submit("guest@example.com"), "start")
  assert.match(page.words(), /A mail with your own link is on its way/)
  const on = await page.press("Next step"); assert.notEqual(on.during, on.before)
  shows(await page.press("Bike shed"), "pick"); shows(await page.press("Lending desk"), "pick another")
  shows(await page.submit("Is Dune out?"), "ask")
  assert.match(page.words(), /Nobody answered\. Lending desk has no agent/)
  await page.press("Next step")
  shows(await page.press("Start the explorer"), "explore")
  assert.match(page.words(), /At work on Lending desk/)
  h.runs.run.events.push({ kind: "say", text: "I look at a late book." }); await page.later()
  assert.match(page.words(), /I look at a late book/)
  h.runs.run.findings.push(late); await page.later()
  assert.match(page.words(), /What it found \(1\).*Nobody asked for it/)
  h.runs.run.state = "done"; await page.later()
  assert.match(page.words(), /Ready: 1 finding in 5 s/)
  shows(await page.press("Decide on these findings"), "found")
  shows(await page.pick("late", "open"), "leave open")
  assert.match(page.words(), /Choose at least one rule/)
  shows(await page.pick("late", "0"), "choose")
  assert.match(page.words(), /Your rule: .*Late books cost a fine/)
})

test("an earlier run says from when it is, and a run that found nothing can be done again", async () => {
  const h = make(), page = open(h)
  await to(page, 3, h)
  shows(await page.press("Show the run of 26 December 2026"), "earlier")
  assert.match(page.words(), /An earlier run, from 26 December 2026/)
  h.runs.run.state = "done"; await page.later()
  shows(await page.press("Go back and start again"), "again")
  assert.match(page.words(), /found nothing to decide on/)
  assert.ok(page.can("Start the explorer"))
})

test("steps 5 and 6: switched on, asked, a yes, a no, a mark, and back to change a rule", async () => {
  const h = make(), page = open(h)
  await to(page, 5, h)
  shows(await page.press("Switch it on"), "on")
  assert.equal(page.typed(), "Is Dune out?", "the question nobody answered is ready to ask again")
  shows(await page.submit("Is Dune out?"), "request")
  await page.later()
  assert.match(page.words(), /Answered\.\s+Dune is out\./)
  assert.match(page.words(), /TypeSafe on the words: .*0\.12/)
  shows(await page.press("Change a rule"), "off"); await page.press("Next step"); await page.press("Switch it on")
  await page.press("Next step"); await page.later()
  const idea = await page.press("Drop the fine"); assert.notEqual(idea.during, idea.before)
  assert.equal(page.typed(), "Drop the fine")
  await page.submit("Drop the fine"); await page.later()
  assert.match(page.words(), /Sent back by the agent\.\s+I won't do that/)
  shows(await page.press("This went wrong"), "mark"); assert.match(page.words(), /Marked as wrong/)
  await page.submit("return it"); await page.later()
  shows(await page.press("Yes, do it"), "yes"); await page.later(); assert.match(page.words(), /Dune is back/)
  await page.submit("return it"); await page.later()
  shows(await page.press("No"), "no"); await page.later(); assert.match(page.words(), /Nothing was done/)
  await page.submit("which"); await page.later(); assert.match(page.words(), /One word is enough/)
})

test("step 7: the results are on the page, and go by mail once the address is confirmed", async () => {
  const h = make(), page = open(h)
  await to(page, 6, h)
  await page.submit("Drop the fine"); await page.later(); await page.press("Next step")
  assert.match(page.words(), /Your rules .*Late books cost a fine/)
  shows(await page.press("Mail it to me"), "send, not confirmed")
  assert.match(page.words(), /Open the link in the mail/)
  const id = page.calls.find(([p]) => p.endsWith("/ask"))[0].split("/")[3]
  await h.workshops.act(id, "confirm", { key: "K".repeat(12) })
  shows(await page.press("Mail it to me"), "send")
  assert.match(page.words(), /Your results are in your mail/)
})

test("when the server does not answer, every click says so and nothing is taken for done", async () => {
  let off = true
  const h = make(), page = open({ ...h, down: () => off })
  const dark = async (how, what) => { off = true; const r = await how(); shows(r, what); assert.match(page.words(), /could not be reached|was not saved/, what); off = false }
  await page.settle(); await dark(() => page.submit("guest@example.com"), "start")
  await to(page, 2, h)
  await dark(() => page.press("Lending desk"), "pick"); await page.press("Lending desk")
  await dark(() => page.submit("Is Dune out?"), "ask"); await page.submit("Is Dune out?"); await page.press("Next step")
  await dark(() => page.press("Start the explorer"), "explore"); await page.press("Start the explorer")
  Object.assign(h.runs.run, { state: "done", findings: [late] }); await page.later()
  await dark(() => page.press("Decide on these findings"), "found"); await page.press("Decide on these findings")
  await dark(() => page.pick("late", "1"), "choose"); assert.doesNotMatch(page.words(), /Your rule:/)
  await page.pick("late", "0"); await page.press("Next step")
  await dark(() => page.press("Switch it on"), "on"); await page.press("Switch it on")
  await dark(() => page.submit("Is Dune out?"), "request"); await page.submit("Is Dune out?"); await page.later(); await page.press("Next step")
  await page.submit("return it"); await page.later()
  await dark(() => page.press("Yes, do it"), "yes"); await page.press("Yes, do it"); await page.later()
  await dark(() => page.press("This went wrong"), "mark"); await page.press("Next step")
  await dark(() => page.press("Mail it to me"), "send")
})

test("the link from the mail opens the workshop and confirms the address; an old link says the workshop is gone", async () => {
  const h = make({ id: () => "W".repeat(12) })
  await h.workshops.start({ email: "guest@example.com" })
  const page = open({ ...h, search: `?w=${"W".repeat(12)}&k=${"K".repeat(12)}` })
  await page.settle()
  assert.match(page.words(), /Your address is confirmed/)
  const old = open({ ...make(), search: `?w=${"X".repeat(12)}` })
  await old.settle()
  assert.match(old.words(), /no longer there/)
})
