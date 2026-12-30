/**
 * The pages people use: can everybody use them, do the links work, are they fast enough (Martijn, 30 Dec 2026: the
 * fifth step of the QA agent).
 *
 * It only reads. It opens the shop front's pages as a visitor's browser asks for them, starting at the first page and
 * following the links, and the two pages of the control room that anyone may open. It reads the page as the server
 * sends it. What must hold comes from general rules for pages, never from what a page does today:
 * - accessibility: WCAG 2.2, levels A and AA, the points that show in the page itself;
 * - links: every link on a page leads to a page;
 * - speed: the server has sent the page within the time that web.dev calls good for the first answer of a server.
 *
 * The limit: there is no browser on the server. Contrast, the size of a button and what only appears after a click are
 * not seen here. A person, or a look with a browser, has to find those.
 *
 * A test holds one kind of fault on all pages, so a person answers once for one cause. What becomes of it is the same as
 * for the tests from the rules (askGeneral in general-questions.mjs), with the team that owns the pages as its owner.
 */
export const MOST_PAGES = 60 // pages of the shop front looked at in one run
export const FAST_MS = 800 // web.dev/articles/ttfb: 0.8 seconds or less is good
const AT_ONCE = 4

const VOID = new Set("area base br col embed hr img input link meta param source track wbr".split(" "))
const RAW = new Set(["script", "style", "template", "noscript"])
const ENTITIES = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " }
const plain = (text) => text.replace(/&(?:#(\d+)|#x([0-9a-f]+)|([a-z]+));/gi, (all, d, x, n) => (d || x ? String.fromCodePoint(Math.min(0x10ffff, d ? Number(d) : parseInt(x, 16))) : ENTITIES[n.toLowerCase()] ?? all))

/** The page as a tree: { tag, attrs, kids, up }, and a string for text. Enough for what is asked here; no browser. */
export function treeOf(html) {
  const root = { tag: "", attrs: {}, kids: [], up: null }
  let at = root, i = 0
  const token = /<!--[\s\S]*?-->|<!doctype[^>]*>|<\/([a-z][\w:-]*)\s*>|<([a-z][\w:-]*)((?:\s+|\/|[^\s"'>/=]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'>]+))?)*)>/gi
  for (let m; (m = token.exec(html));) {
    if (m.index > i) at.kids.push(plain(html.slice(i, m.index)))
    i = token.lastIndex
    if (m[1]) {
      const tag = m[1].toLowerCase()
      let open = at
      while (open.up && open.tag !== tag) open = open.up
      if (open.up) at = open.up
    } else if (m[2]) {
      const tag = m[2].toLowerCase(), attrs = {}
      for (const a of m[3].matchAll(/([^\s"'>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+)))?/g)) attrs[a[1].toLowerCase()] ??= plain(a[2] ?? a[3] ?? a[4] ?? "")
      const node = { tag, attrs, kids: [], up: at }
      at.kids.push(node)
      if (RAW.has(tag)) {
        const end = html.toLowerCase().indexOf(`</${tag}`, i)
        i = token.lastIndex = end < 0 ? html.length : html.indexOf(">", end) + 1 || html.length
      } else if (!VOID.has(tag) && !/\/\s*$/.test(m[3])) at = node
    }
  }
  if (i < html.length) at.kids.push(plain(html.slice(i)))
  return root
}
const nodes = (n, out = []) => { for (const k of n.kids) if (typeof k !== "string") { out.push(k); nodes(k, out) } return out }
/** Not there for anybody. A part that Next.js sends later (`<div hidden id="S:0">`) is put in its place by the page, so it counts. */
const gone = (n) => ("hidden" in n.attrs && !/^S:\d+$/.test(n.attrs.id ?? "")) || /(^|;)\s*display\s*:\s*none/i.test(n.attrs.style ?? "") || n.tag === "template"
const under = (n, test) => { for (let x = n; x; x = x.up) if (test(x)) return true; return false }
const seen = (n) => !under(n, (x) => gone(x) || x.attrs["aria-hidden"] === "true" || "inert" in x.attrs)

function nameOf(n, byId, deep = 0) {
  if (deep > 20) return ""
  const by = (n.attrs["aria-labelledby"] ?? "").split(/\s+/).map((id) => byId.get(id)).filter(Boolean).map((x) => textOf(x, byId, deep + 1)).join(" ").trim()
  return by || (n.attrs["aria-label"] ?? "").trim() || textOf(n, byId, deep + 1).trim() || (n.attrs.title ?? "").trim()
}
function textOf(n, byId, deep = 0) {
  return n.kids.map((k) => {
    if (typeof k === "string") return k
    if (gone(k) || k.attrs["aria-hidden"] === "true" || RAW.has(k.tag)) return ""
    if (k.tag === "img") return k.attrs.alt ?? ""
    return (k.attrs["aria-label"] ?? "") || textOf(k, byId, deep + 1)
  }).join(" ")
}
const isButton = (n) => n.tag === "button" || n.attrs.role === "button" || (n.tag === "input" && ["button", "submit", "reset", "image"].includes(n.attrs.type))
const isLink = (n) => n.tag === "a" && "href" in n.attrs
const isField = (n) => ["select", "textarea"].includes(n.tag) || (n.tag === "input" && !["hidden", "button", "submit", "reset", "image"].includes(n.attrs.type ?? "text"))
const clip = (t, n = 60) => { const s = String(t).replace(/\s+/g, " ").trim(); return s.length > n ? `${s.slice(0, n - 1)}…` : s }
/** What a person can find an element by: its test name, its own name for the form, or what it links to. */
const found = (n) => { const a = n.attrs, by = a["data-testid"] ?? a.name ?? a.href ?? a.src ?? (/^(radix|headlessui|_)|:/.test(a.id ?? "") ? null : a.id); return `<${n.tag}${a.type ? ` ${a.type}` : ""}>${by ? ` "${clip(by)}"` : ""}` }

/** What is wrong with a page for somebody who cannot see it or does not use a mouse: { point: [what, …] }, each once. */
export function faultsOf(html) {
  const tree = treeOf(html), all = nodes(tree), byId = new Map(all.filter((n) => n.attrs.id).map((n) => [n.attrs.id, n]))
  const out = { names: [], labels: [], nested: [], pictures: [], page: [] }, add = (k, w) => { if (!out[k].includes(w)) out[k].push(w) }
  for (const n of all.filter(seen)) {
    if (isButton(n) || isLink(n)) {
      if (!(n.tag === "input" ? (nameOf(n, byId) || n.attrs.value || n.attrs.alt || (["submit", "reset"].includes(n.attrs.type) ? n.attrs.type : "")) : nameOf(n, byId))) add("names", found(n))
      const outer = n.up && (() => { for (let x = n.up; x; x = x.up) if (isButton(x) || isLink(x)) return x })()
      if (outer) add("nested", `${found(n)} inside ${found(outer)}`)
    }
    if (isField(n)) {
      const label = all.some((l) => l.tag === "label" && n.attrs.id && l.attrs.for === n.attrs.id && nameOf(l, byId)) || under(n.up, (x) => x.tag === "label" && !!nameOf(x, byId))
      if (!label && !nameOf({ ...n, kids: [] }, byId)) add("labels", found(n))
    }
    if (n.tag === "img" && !("alt" in n.attrs) && !["presentation", "none"].includes(n.attrs.role) && !nameOf(n, byId)) add("pictures", found(n))
  }
  if (!all.find((n) => n.tag === "html")?.attrs.lang?.trim()) add("page", "it does not say its language")
  if (!all.some((n) => n.tag === "title" && n.up?.tag !== "svg" && textOf(n, byId).trim())) add("page", "it has no title")
  return out
}

/** The addresses a page links to within its own site, each once, without what stands after the #. */
export function linksOf(html, base) {
  const out = new Set(), from = new URL(base)
  for (const n of nodes(treeOf(html)).filter(isLink)) {
    let to
    try { to = new URL(n.attrs.href, from) } catch { continue }
    if (to.origin !== from.origin || !/^https?:$/.test(to.protocol)) continue
    to.hash = ""
    out.add(to.href)
  }
  return [...out]
}

/** Asks for a page as a browser does. The control room gives a program data and a person a page, by this. */
export async function getPage(url, timeout = 30000) {
  const began = performance.now()
  const r = await fetch(url, { headers: { accept: "text/html,application/xhtml+xml" }, signal: AbortSignal.timeout(timeout) })
  const html = await r.text()
  return { status: r.status, html, ms: Math.round(performance.now() - began) }
}

const silent = (r) => !r || r.status === 0 || [408, 429, 502, 503, 504].includes(r.status)
async function each(list, fn) {
  const out = [], next = list.entries()
  await Promise.all(Array.from({ length: AT_ONCE }, async () => { for (const [i, x] of next) out[i] = await fn(x) }))
  return out
}

/**
 * Looks at a site: from `start` along the links that begin with `within`, at most `most` pages, `extra` always. Of an
 * address it finds and does not open as a page, it only asks whether it is there. Resolves to { pages, links, left }:
 * `left` is how many it did not look at.
 */
export async function lookAt({ start, within = start, extra = [], most = MOST_PAGES, get }) {
  const pages = new Map(), from = new Map(), todo = [start, ...extra]
  const known = new Set(todo)
  while (todo.length && pages.size < most) {
    const now = todo.splice(0, Math.min(AT_ONCE * 2, most - pages.size))
    await each(now, async (url) => { pages.set(url, await get(url).catch(() => ({ status: 0, html: "" }))) })
    for (const url of now) {
      const r = pages.get(url)
      if (r.status !== 200) continue
      for (const to of linksOf(r.html, url)) {
        if (!from.has(to)) from.set(to, url)
        if (to.startsWith(within) && !known.has(to)) { known.add(to); todo.push(to) }
      }
    }
  }
  const rest = [...from.keys()].filter((u) => !pages.has(u)), links = new Map()
  await each(rest.slice(0, most), async (url) => { links.set(url, (await get(url).catch(() => ({ status: 0 }))).status) })
  for (const [url, r] of pages) links.set(url, r.status)
  return { pages, links, from, left: Math.max(0, rest.length - most) }
}

const pathOf = (url) => { const u = new URL(url); return u.pathname + u.search }
const POINTS = [
  { point: "names", id: "names", action: "A person who hears the page instead of seeing it goes over every button and link.", result: "Each one has a name that says what it does.", why: "Without a name a screen reader only says \"button\" (WCAG 2.2, 4.1.2 and 2.4.4)." },
  { point: "labels", id: "labels", action: "A person who hears the page instead of seeing it goes over every field to fill in.", result: "Each one says what belongs in it.", why: "Without a label nobody hears whether a field asks for a name or a password (WCAG 2.2, 1.3.1 and 4.1.2)." },
  { point: "nested", id: "nested", action: "A person who uses the keyboard goes from one button or link to the next.", result: "No button or link holds another one.", why: "With one inside the other it is not clear which of the two answers (WCAG 2.2, 4.1.2)." },
  { point: "pictures", id: "pictures", action: "A person who hears the page instead of seeing it comes to a picture.", result: "Each picture has a text, or says that it is only decoration.", why: "Without it a screen reader reads out the name of the file (WCAG 2.2, 1.1.1)." },
  { point: "page", id: "page", action: "A person opens a page with a screen reader.", result: "Each page has a title and says its language.", why: "The title says where you are, and the language how the words sound (WCAG 2.2, 2.4.2 and 3.1.1)." },
]
const SITES = {
  shop: { owner: "Harbour Fresh shop", name: "the shop front", situation: "A visitor is on the shop front." },
  ati: { owner: "Promotions & Pricing: ATI", name: "the open pages of the control room", situation: "A visitor is on a page of the control room that anyone may open." },
}

/** Groups what was found by fault (`key`: the fault without its pages, which differ when a product comes or goes), with the pages it is on, in the same order on every run. */
function group(rows) {
  const by = new Map()
  for (const [what, page] of rows) by.set(what, [...(by.get(what) ?? []), page])
  return [...by].sort(([a], [b]) => a.localeCompare(b)).map(([what, on]) => { const p = [...new Set(on)].sort(); return { what, wrong: `on ${p.slice(0, 2).join(" and ")}${p.length > 2 ? ` and ${p.length - 2} more ${p.length === 3 ? "page" : "pages"}` : ""}`, key: what } })
}
const result = (fails, all, unit) => (fails.length
  ? { ok: false, way: "error", got: `${fails.length} ${fails.length === 1 ? unit[0] : unit[1]}: ${fails.slice(0, 5).map((f) => `${f.what}, ${f.wrong}`).join("; ")}${fails.length > 5 ? `; and ${fails.length - 5} more` : ""}.`, fails }
  : { ok: true, got: `Looked at ${all}.`, fails })

/**
 * The tests of one site as askGeneral takes them. `look` resolves to what lookAt gives, and is asked once for all of
 * them. `get(url)` resolves to { status, html, ms }.
 */
export function pageTests({ site, look, get, timed = [] }) {
  const s = SITES[site]
  let once
  const looked = async () => {
    once ??= look().catch(() => null)
    const got = await once
    // A site that is down says nothing about its pages: not even its first page answered.
    return got && ![...got.pages.values()].every(silent) ? got : null
  }
  const down = { ok: null, got: `${s.name[0].toUpperCase()}${s.name.slice(1)} did not answer.` }
  const own = (id, action, must, why, run) => ({
    id: `pages-${site}-${id}`, kind: "flow", question: "pages", owner: s.owner, apart: true, situation: s.situation, action, result: must, why, run,
    parts: (got, now) => ({
      situation: s.situation, action, request: (got.fails ?? []).slice(0, 40).map((f) => `${f.what}: ${f.wrong}`).join("\n"), stands_for: [], must_follow: must,
      happened: `${got.got} Looked at last on ${String(now).slice(0, 16).replace("T", " ")} UTC. The QA agent only read.`, why,
    }),
  })
  return [
    ...POINTS.map((p) => own(p.id, p.action, p.result, `${p.why} The QA agent made this test from the general rules for pages that everybody can use.`, async () => {
      const got = await looked()
      if (!got) return down
      const rows = []
      for (const [url, r] of got.pages) if (r.status === 200) for (const what of faultsOf(r.html)[p.point]) rows.push([what, pathOf(url)])
      return result(group(rows), `${got.pages.size} pages`, ["fault", "faults"])
    })),
    own("links", "They follow every link on the pages.", "Each link leads to a page.", "A link that leads nowhere is a visitor who does not get further. The QA agent made this test from the general rules for pages.", async () => {
      const got = await looked()
      if (!got) return down
      const rows = []
      // An address nobody links to is the first page: that it answers is a check of its own. A page that asks for a sign-in is there.
      for (const [url, status] of got.links) if (got.from.has(url) && !silent({ status }) && status >= 400 && ![401, 403].includes(status)) rows.push([`${pathOf(url)} answers ${status}`, pathOf(got.from.get(url))])
      return result(group(rows), `${got.links.size} links`, ["broken link", "broken links"])
    }),
    ...(timed.length ? [own("speed", `They open ${timed.length === 1 ? "a page" : `one of ${timed.length} pages`}.`, `The server has sent the page within ${FAST_MS / 1000} seconds, in the middle one of three tries.`, "A page that comes late is a visitor who leaves; 0.8 seconds is what web.dev calls good for a server. The QA agent made this test from the general rules for pages. It measures the server, not the way to the visitor.", async () => {
      const fails = []
      for (const url of timed) {
        const tries = []
        for (let i = 0; i < 3; i++) { const r = await get(url).catch(() => null); if (silent(r)) return down; tries.push(r.ms) }
        const ms = tries.sort((a, b) => a - b)[1]
        if (ms > FAST_MS) fails.push({ what: pathOf(url), wrong: `${(ms / 1000).toFixed(1)} seconds`, key: `${pathOf(url)} is slow` })
      }
      return result(fails, `${timed.length} pages, three times each`, ["slow page", "slow pages"])
    })] : []),
  ]
}
