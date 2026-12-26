/**
 * The rules of a service, and how one comes into force.
 *
 * A team's decision is a rule. It does not live in a comment on some ticket: it is proposed here, gets a ticket
 * of its own on the team's board (label "rule"), and comes into force when a named person of the service
 * confirms it at the rules desk. The ticket follows the desk, never the other way round: after the yes the
 * relay moves it to Validated; a rule's ticket that someone put on Validated by hand goes back to In Review.
 *
 * A rule can replace an earlier one. The earlier rule stays in the register as "replaced", with what replaced
 * it, so the history of a decision can be read in one place.
 *
 *   ticket   opens a ticket: ({ product, summary, description, labels, relates }) => { key } or null
 *   follow   lets a rule's ticket follow the desk: (key, confirmed) => { status, moved } or null
 */
import { readFileSync, writeFileSync, existsSync } from "node:fs"
import { createHash } from "node:crypto"

const clip = (v, n) => String(v ?? "").replace(/\s+/g, " ").trim().slice(0, n)
const same = (a, b) => clip(a, 600).toLowerCase().replace(/[^a-z0-9]+/g, " ").trim() === clip(b, 600).toLowerCase().replace(/[^a-z0-9]+/g, " ").trim()
const BROWSE = "https://transformaitive.atlassian.net/browse/"

export function makeRuleRegister({ file = null, services = {}, ticket = null, follow = null, base = "", now = () => new Date(), log = () => {} } = {}) {
  let rules = []
  try { if (file && existsSync(file)) rules = JSON.parse(readFileSync(file, "utf8")) } catch { rules = [] }
  if (!Array.isArray(rules)) rules = []
  const save = () => { if (file) { try { writeFileSync(file, JSON.stringify(rules, null, 1)) } catch (error) { log(`The rules could not be kept: ${clip(error.message, 100)}`) } } }
  const at = () => now().toISOString()
  const labelOf = (service) => services[service] ?? service
  const deskOf = (rule) => `${base}/ati/desk?service=${rule.service}#${rule.id}`
  const shown = (r) => ({ ...r, desk: deskOf(r), ...(r.ticket ? { ticket_url: BROWSE + r.ticket } : {}) })
  const confirmedListeners = []
  let touches = () => []

  /** Opens the rule's ticket, once. A ticket that could not be opened is tried again on the next look. */
  async function open(rule) {
    if (rule.ticket || !ticket) return
    const earlier = rule.replaces ? rules.find((x) => x.id === rule.replaces) : null
    const description = [
      `A rule of ${labelOf(rule.service)}, proposed ${rule.proposed_by ? `by ${rule.proposed_by}` : "at the rules desk"}.`, "",
      `The rule: ${rule.statement}`,
      ...(earlier ? ["", `It replaces: ${earlier.statement}${earlier.ticket ? ` (${BROWSE}${earlier.ticket})` : ""}`] : []),
      ...(rule.why ? ["", `Why: ${rule.why}`] : []),
      ...(rule.from?.key ? ["", `Where it was decided: ${BROWSE}${rule.from.key}${rule.from.ref ? ` (request ${rule.from.ref})` : ""}`] : []),
      "", `It is not in force yet. A named person of ${labelOf(rule.service)} confirms it at the rules desk: ${deskOf(rule)}`,
      "This ticket follows the desk: it moves to Validated after that yes. Moving it by hand changes nothing.",
    ].join("\n")
    const sent = await Promise.resolve(ticket({
      product: rule.service, summary: `Rule: ${clip(rule.statement, 90)}`, description, labels: ["rule", "needs-person"],
      relates: [rule.from?.key, earlier?.ticket].filter(Boolean),
    })).catch(() => null)
    if (sent?.key) { rule.ticket = sent.key; save(); log(`Rule ${rule.id}: its ticket is ${sent.key}.`) }
    else log(`Rule ${rule.id}: its ticket could not be opened; tried again later.`)
  }

  return {
    get: (id) => { const r = rules.find((x) => x.id === id); return r ? shown(r) : null },
    all: (service) => rules.filter((r) => !service || r.service === service).map(shown),
    inForce: (service) => rules.filter((r) => r.service === service && r.state === "in force").map(shown),
    /** Called with (rule, replaced) each time a rule comes into force. */
    onConfirmed: (fn) => { confirmedListeners.push(fn) },
    /** Says which requests a rule touches when it comes into force: (rule, replaced) => [{ ref, key, team }]. */
    touchedBy: (fn) => { touches = fn },

    /**
     * Proposes a rule. The same rule proposed twice is one rule. Resolves to the rule, or null when nothing
     * can be proposed (no service, no words).
     */
    async propose({ service, statement, why = "", by = "", from = null, replaces = null, details = null } = {}) {
      const text = clip(statement, 400)
      if (!services[service] || text.length < 8) return null
      const had = rules.find((r) => r.service === service && ["proposed", "in force"].includes(r.state) && same(r.statement, text))
      if (had) { await open(had); return shown(had) }
      const earlier = replaces ? rules.find((r) => r.id === replaces && r.service === service && r.state === "in force") : null
      // One change waits per rule: a newer proposal for the same rule takes the place of the one that still waited.
      for (const r of rules) if (earlier && r.state === "proposed" && r.replaces === earlier.id) { r.state = "withdrawn"; r.withdrawn_at = at() }
      const id = "R-" + createHash("sha256").update(`${service}\n${text}\n${at()}`).digest("hex").slice(0, 6).toUpperCase()
      const rule = {
        id, service, statement: text, state: "proposed", proposed_at: at(), ...(by ? { proposed_by: clip(by, 60) } : {}), ...(why ? { why: clip(why, 400) } : {}),
        ...(from?.key ? { from: { key: clip(from.key, 20), ...(from.ref ? { ref: clip(from.ref, 12) } : {}) } } : {}),
        ...(earlier ? { replaces: earlier.id } : {}), ...(Array.isArray(details) ? { details: details.map((d) => clip(d, 40)).slice(0, 20) } : {}),
      }
      rules.push(rule); save()
      log(`Rule ${id} proposed for ${labelOf(service)}: ${clip(text, 140)}`)
      await open(rule)
      return shown(rule)
    },

    /** A named person of the rule's service confirms it. Only then is it in force. Resolves to { status, message, rule }. */
    async confirm(id, person) {
      const rule = rules.find((r) => r.id === id)
      if (!rule) return { status: 404, message: "No rule waits under this address." }
      if (!person || person.service !== rule.service) return { status: 403, message: `Only a named person of ${labelOf(rule.service)} can confirm this rule. Open your own link first.` }
      if (rule.state === "in force") return { status: 409, message: `This rule is in force already, confirmed by ${rule.confirmed_by}.` }
      if (rule.state !== "proposed") return { status: 409, message: "This proposal is not open any more." }
      const both = !!rule.proposed_by && same(rule.proposed_by, person.name)
      if (both && person.both === false) return { status: 403, message: "You proposed this rule yourself. A colleague has to confirm it." }
      const replaced = rule.replaces ? rules.find((r) => r.id === rule.replaces && r.state === "in force") ?? null : null
      rule.state = "in force"; rule.confirmed_by = person.name; rule.confirmed_at = at(); if (both) rule.one_person = true
      if (replaced) { replaced.state = "replaced"; replaced.replaced_by = rule.id; replaced.replaced_at = at() }
      save()
      log(`Rule ${rule.id} is in force, confirmed by a named person of ${labelOf(rule.service)}${replaced ? `; it replaces ${replaced.id}` : ""}.`)
      // What the person sees straight after the yes: what was done, and what now follows.
      const done = [`The rule is in force since now, confirmed by ${person.name}${both ? ", who also proposed it" : ""}.`]
      if (replaced) done.push(`It replaces: "${replaced.statement}"${replaced.ticket ? ` (${replaced.ticket})` : ""}. That rule stays readable as replaced.`)
      let moved = null
      if (rule.ticket && follow) {
        moved = await Promise.resolve(follow(rule.ticket, true)).catch(() => null)
        rule.ticket_follows = !!moved; save()
      }
      done.push(!rule.ticket ? "Its ticket is not there yet; it is opened on the next look." : moved ? `Its ticket ${rule.ticket} is on ${moved.status ?? "Validated"}.` : `Its ticket ${rule.ticket} could not be moved yet; that is tried again within five minutes.`)
      let touched = []
      try { touched = touches(shown(rule), replaced ? shown(replaced) : null) ?? [] } catch { touched = [] }
      done.push(touched.length
        ? `The developer agent now works ${touched.length === 1 ? "this request" : "these requests"} out again with the rule, and writes on the ticket what it can prepare: ${touched.map((t) => `${t.ref}${t.key ? ` (${t.key})` : ""}`).join(", ")}. That takes a few minutes.`
        : "No open request rests on this rule. The developer agent reads it from now on for every request.")
      // The work that follows runs on its own: the person does not wait for it.
      const settled = (async () => { for (const fn of confirmedListeners) await Promise.resolve(fn(shown(rule), replaced ? shown(replaced) : null)).catch((error) => log(`After rule ${rule.id}: ${clip(error?.message ?? error, 120)}`)) })()
      return { status: 200, message: replaced ? "Confirmed. The rule is in force and replaces the earlier one." : "Confirmed. The rule is in force.", rule: shown(rule), done, touched, settled }
    },

    /** A named person sets a proposal aside. */
    withdraw(id, person) {
      const rule = rules.find((r) => r.id === id)
      if (!rule || rule.state !== "proposed") return { status: 409, message: "Nothing waits here." }
      if (!person || person.service !== rule.service) return { status: 403, message: `Only a named person of ${labelOf(rule.service)} can set this aside.` }
      rule.state = "withdrawn"; rule.withdrawn_at = at(); rule.withdrawn_by = person.name; save()
      return { status: 200, message: "Set aside. Nothing changes.", rule: shown(rule) }
    },

    /**
     * The regular look: tickets that could not be opened are tried again, and every rule's ticket is held to
     * the desk. Returns the tickets that were moved back because someone set them by hand.
     */
    async watch() {
      const back = []
      for (const rule of rules) {
        if (["proposed", "in force"].includes(rule.state)) await open(rule)
        if (!rule.ticket || !follow) continue
        if (rule.state === "proposed" || (rule.state === "in force" && !rule.ticket_follows)) {
          const got = await Promise.resolve(follow(rule.ticket, rule.state === "in force")).catch(() => null)
          if (rule.state === "in force" && got) { rule.ticket_follows = true; save() }
          if (rule.state === "proposed" && got?.moved) { back.push(rule.ticket); log(`Rule ${rule.id}: ${rule.ticket} was set to ${got.was ?? "Validated"} by hand; it is back in review. The yes is given at the desk.`) }
        }
      }
      return back
    },
  }
}

/** One rules desk for every service: the links that switch between them, with the one that is open marked. */
export const DESK_HOME = "promotions-pricing"
export function deskSwitch(services, current) {
  const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c])
  return `<nav class="services" aria-label="Services" style="display:flex;flex-wrap:wrap;gap:.5rem;margin:.6rem 0 1rem">${Object.entries(services).map(([id, label]) => `<a href="/ati/desk${id === DESK_HOME ? "" : `?service=${esc(id)}`}"${id === current ? ' aria-current="page"' : ""} style="padding:.35rem .8rem;border-radius:999px;text-decoration:none;border:1px solid ${id === current ? "#4fd1a1" : "#39424c"};${id === current ? "background:#1b2b25;color:#8ff0c8;font-weight:600" : "color:#c8d0d8"}">${esc(label)}</a>`).join("")}<span style="margin-left:auto"><a href="/ati/control" style="padding:.35rem .5rem;color:#c8d0d8;text-decoration:underline">Control room</a><a href="/ati/cockpit" style="padding:.35rem .5rem;color:#c8d0d8;text-decoration:underline">Cockpit</a><a href="/ati/signin${current ? `?to=/ati/desk${current === DESK_HOME ? "" : `?service=${esc(current)}`}` : ""}" style="padding:.35rem .5rem;color:#c8d0d8;text-decoration:underline">Sign in or out</a></span></nav>`
}

/**
 * The rules desk for one service: what waits for a yes, the rules in force, what was replaced, and the people.
 * It is the same desk as for every other service: same parts, same look (the desk's own style is passed in).
 */
export function rulesPage({ service, label, rules, people = [], nonce = "", canName = false, services = null, style = "" }) {
  const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c])
  const day = (t) => (t ? String(t).slice(0, 10) : "")
  const byId = Object.fromEntries(rules.map((r) => [r.id, r]))
  const ticket = (r) => (r.ticket ? `<a href="${esc(r.ticket_url)}" rel="noopener">${esc(r.ticket)}</a>` : "its ticket follows")
  const waiting = rules.filter((r) => r.state === "proposed")
  const inForce = rules.filter((r) => r.state === "in force")
  const earlier = rules.filter((r) => r.state === "replaced")
  const n = waiting.length
  const head = n === 0 ? "Nothing waits" : n === 1 ? "1 rule waits for a yes" : `${n} rules wait for a yes`
  const lead = n === 0 ? "Every rule that was proposed has its answer." : `The oldest is from ${day(waiting[0].proposed_at)}: "${waiting[0].statement}"`
  const items = waiting.map((r) => `<article class="item" id="${esc(r.id)}">
<div class="meta"><span class="pill amber">${r.replaces ? "Change to a rule" : "New rule"}</span><span class="muted">Proposed ${esc(day(r.proposed_at))}${r.proposed_by ? ` by ${esc(r.proposed_by)}` : ""} · ${ticket(r)}${r.from?.key ? ` · decided on <a href="https://transformaitive.atlassian.net/browse/${esc(r.from.key)}" rel="noopener">${esc(r.from.key)}</a>` : ""}</span></div>
<div class="rule"><p>${esc(r.statement)}</p></div>
${r.replaces && byId[r.replaces] ? `<p><span class="muted">It replaces: </span>${esc(byId[r.replaces].statement)}</p>` : ""}
${r.why ? `<p><span class="muted">Why: </span>${esc(r.why)}</p>` : ""}
<div class="go"><button class="btn" type="button" data-do="confirm" data-id="${esc(r.id)}">Confirm this rule</button> <button class="btn plain" type="button" data-do="withdraw" data-id="${esc(r.id)}">Set aside</button></div>
</article>`).join("\n")
  const rows = inForce.map((r) => `<tr id="${esc(r.id)}">
<th scope="row">${esc(r.statement)}<details><summary class="small">Change this rule</summary><label for="t-${esc(r.id)}">The rule as it should be, in one plain sentence</label><textarea id="t-${esc(r.id)}" rows="2" maxlength="400" data-for="${esc(r.id)}"></textarea><label for="w-${esc(r.id)}">Why (optional)</label><input id="w-${esc(r.id)}" type="text" maxlength="300" data-why="${esc(r.id)}"><div class="acts"><button class="btn plain" type="button" data-do="propose" data-id="${esc(r.id)}">Propose the change</button></div><p class="tiny muted">The change gets its own ticket and waits for a yes here. Until then this rule holds.</p></details></th>
<td>${ticket(r)}</td>
<td>${esc(day(r.confirmed_at))}, ${esc(r.confirmed_by)}${r.one_person ? " (proposed and confirmed by the same person)" : ""}</td>
<td>${r.shop === "follows" ? '<span class="pill green">The shop</span>' : r.shop === "differs" ? '<span class="pill amber">The shop differs</span>' : '<span class="muted">Nothing yet</span>'}</td>
</tr>`).join("\n")
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex">
<title>Rules desk · ${esc(label)} · Harbour</title>
<style>${style}
textarea{width:100%;box-sizing:border-box;font:inherit;padding:8px;border-radius:8px;border:1px solid #c9d1dc}details{margin-top:8px;font-weight:400}summary{cursor:pointer}</style>
</head>
<body>
<div class="page">
<header class="top">
<div><span class="brand">Rules desk</span><span class="muted">Overview · ${esc(label)}</span></div>
<div class="me"><span id="who" class="small soft">Not signed in. Choose “Sign in or out” above.</span></div>
</header>
${services ? deskSwitch(services, service) : ""}

<section class="card agent">
<p class="label">Today</p>
<h1>${head}</h1>
<p class="soft">${esc(lead)}</p>
</section>

<section class="card">
<h2>Waiting for a yes</h2>
<p class="sub">A decision of the team becomes a rule when a named person confirms it here. Each one has its own ticket, which follows this desk. Until the yes nothing changes.</p>
<p id="said" class="said" role="status" hidden></p>
${n ? `<div class="items">\n${items}\n</div>` : '<p class="muted">Nothing waits.</p>'}
</section>

<div class="row">
<section class="card rules">
<h2>Rules in force for ${esc(label)}</h2>
<p class="sub">${inForce.length} ${inForce.length === 1 ? "rule" : "rules"}.${earlier.length ? ` ${earlier.length} earlier ${earlier.length === 1 ? "rule was" : "rules were"} replaced.` : ""}</p>
${inForce.length ? `<div class="scroll">
<table>
<thead><tr><th scope="col" style="width:52%">Rule</th><th scope="col" style="width:12%">Ticket</th><th scope="col" style="width:20%">Confirmed</th><th scope="col" style="width:16%">Held by</th></tr></thead>
<tbody>
${rows}
</tbody>
</table>
</div>` : '<p class="muted">No rule is in force yet.</p>'}
<ul class="notes">
<li>Held by: what in the system refuses or reports a breach of the rule. "Nothing yet" means the rule is written down and confirmed, and nothing enforces it.</li>
${earlier.map((r) => `<li>Replaced on ${esc(day(r.replaced_at))}: "${esc(r.statement)}"${byId[r.replaced_by] ? `, by "${esc(byId[r.replaced_by].statement)}"` : ""}.</li>`).join("")}
</ul>
<h3>A new rule</h3>
<label for="t-new">The rule, in one plain sentence</label>
<textarea id="t-new" rows="2" maxlength="400" data-for=""></textarea>
<div class="acts"><button class="btn plain" type="button" data-do="propose" data-id="">Propose the rule</button></div>
</section>

<section class="card people">
<h2>People of ${esc(label)}</h2>
<p class="sub">A rule is confirmed by a named person. That is why the desk knows people by name.</p>
${people.length ? `<ul class="names">${people.map((p) => `<li>${esc(p.name)}</li>`).join("")}</ul>` : '<p class="muted">Nobody is named yet.</p>'}
${canName ? `<h3>Add a person</h3>
<label for="pname">Name of the person</label>
<input id="pname" type="text" maxlength="40" autocomplete="off">
<label for="pkey">Team key</label>
<input id="pkey" type="password" autocomplete="off">
<div class="acts"><button id="padd" class="btn" type="button">Add this person</button> <button id="pnew" class="btn plain" type="button">Give a new link</button></div>
<p id="plink" class="small"></p>
<p class="tiny muted" style="margin-top:10px">The name is shown on this page. Adding a person takes the team's key. The person's own link is shown once, here.</p>
<h3>Owner sign-in</h3><p class="tiny muted">With the team key you are signed in for every service and the cockpit, on this device. Use it on any device where you are not signed in.</p>
<label for="oname">Your name</label><input id="oname" type="text" maxlength="40" autocomplete="name">
<label for="okey">Team key</label><input id="okey" type="password" autocomplete="off">
<div class="acts"><button id="osign" class="btn" type="button">Sign in everywhere</button></div><p id="osaid" class="small"></p>` : '<p class="small muted">No team key is set on this server, so nobody can be added here.</p>'}
</section>
</div>
</div>
<script nonce="${esc(nonce)}">
(() => {
  const STORE = "harbour-desk-key";
  const fromLink = /^#me=([A-Za-z0-9_-]{24,80})$/.exec(location.hash);
  if (fromLink) { try { localStorage.setItem(STORE, fromLink[1]); } catch {} history.replaceState(null, "", location.pathname + location.search); }
  let key = null; try { key = localStorage.getItem(STORE); } catch {}
  const said = document.getElementById("said"); const tell = (t) => { said.hidden = false; said.textContent = t; said.scrollIntoView({ block: "center" }); };
  const signedOut = () => { key = null; document.getElementById("who").textContent = "Not signed in."; tell("You are not signed in, so you cannot confirm yet. Choose 'Sign in or out' at the top for a sign-in link by mail, or open your own link."); };
  if (!key && document.querySelector("button[data-do]")) signedOut();
  if (key) fetch("/ati/desk/me", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ key, service: ${JSON.stringify(service)} }) }).then((r) => r.ok ? r.json() : null).then((j) => {
    if (!(j && j.person)) return signedOut();
    document.getElementById("who").textContent = "You are here as " + j.person.name + ".";
    if (!j.person.here && document.querySelector("button[data-do]")) tell("You are signed in as " + j.person.name + ", but not named for ${esc(label)} yet. Under People, type your name and the team key and choose 'Add this person'. Your link stays the same.");
  });
  document.addEventListener("click", async (e) => {
    const b = e.target.closest("button[data-do]"); if (!b) return;
    if (!key) { tell("Sign in first (“Sign in or out” at the top): only a named person can do this."); return; }
    const body = { key, id: b.dataset.id, service: ${JSON.stringify(service)} };
    if (b.dataset.do === "propose") {
      body.statement = (document.querySelector('textarea[data-for="' + b.dataset.id + '"]') || {}).value || "";
      body.why = (document.querySelector('input[data-why="' + b.dataset.id + '"]') || {}).value || "";
      if (body.statement.trim().length < 8) { tell("Write the rule as one plain sentence first."); return; }
    }
    const was = b.textContent;
    b.disabled = true; b.setAttribute("aria-busy", "true");
    b.textContent = { confirm: "Confirming…", withdraw: "Setting aside…", propose: "Proposing…" }[b.dataset.do];
    tell("One moment: this is being done.");
    const r = await fetch("/ati/desk/rules/" + b.dataset.do, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }).catch(() => ({ ok: false, json: async () => ({ error: "The desk did not answer. Nothing was done. Try again." }) }));
    const j = await r.json().catch(() => ({}));
    b.removeAttribute("aria-busy"); b.textContent = was;
    if (!r.ok) { tell(j.error || "That did not work."); b.disabled = false; return; }
    // What was done stays on the page until the person asks for the desk as it is now.
    said.hidden = false; said.textContent = "";
    const head = document.createElement("strong"); head.textContent = j.message || "Done."; said.appendChild(head);
    const list = document.createElement("ul");
    (j.done || []).forEach((line) => { const li = document.createElement("li"); li.textContent = line; list.appendChild(li); });
    if (list.children.length) said.appendChild(list);
    const again = document.createElement("button"); again.type = "button"; again.className = "btn plain"; again.textContent = "Show the desk as it is now"; again.addEventListener("click", () => location.reload()); said.appendChild(again);
    const item = b.closest("article"); if (item) item.querySelectorAll("button").forEach((x) => { x.disabled = true; });
    said.scrollIntoView({ block: "center" });
  });
  const osign = document.getElementById("osign");
  // Every click shows at once that it was taken: the button says what is happening, a line says what is asked.
  const press = (b, doing) => { const was = b.textContent; b.disabled = true; b.textContent = doing; return () => { b.disabled = false; b.textContent = was; }; };
  const down = { ok: false, json: async () => ({ error: "The server did not answer. Try again." }) };
  // A box that cannot be missed: blue while busy, green when done, red when not.
  const note = (el, kind, text) => { el.className = "said " + kind; el.textContent = text; };
  if (osign) osign.addEventListener("click", async () => {
    const out = document.getElementById("osaid");
    if (!document.getElementById("oname").value.trim() || !document.getElementById("okey").value) { note(out, "no", "Type your name and the team key first."); return; }
    const free = press(osign, "Signing in…"); note(out, "busy", "Checking the team key…");
    const r = await fetch("/ati/desk/owner", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ key: document.getElementById("okey").value, name: document.getElementById("oname").value }) }).catch(() => down);
    const j = await r.json().catch(() => ({})); document.getElementById("okey").value = ""; free();
    if (r.ok && j.me) { try { localStorage.setItem(STORE, j.me); } catch {} }
    note(out, r.ok ? "ok" : "no", r.ok ? j.message + " Showing the page as it is now…" : (j.error || "That did not work."));
    if (r.ok) setTimeout(() => location.reload(), 1000);
  });
  const add = document.getElementById("padd"), renew = document.getElementById("pnew");
  const person = async (again) => {
    const out0 = document.getElementById("plink");
    if (!document.getElementById("pname").value.trim() || !document.getElementById("pkey").value) { note(out0, "no", "Type the name and the team key first."); return; }
    const free = press(again ? renew : add, again ? "Making a new link…" : "Adding…"); note(out0, "busy", "Checking the team key…");
    const body = { key: document.getElementById("pkey").value, name: document.getElementById("pname").value, service: ${JSON.stringify(service)}, ...(key && !again ? { me: key } : {}) };
    const post = (path) => fetch(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }).catch(() => down);
    // A new link for someone who is named already: the old link stops working, the name stays.
    if (again) await post("/ati/desk/people/remove");
    const r = await post("/ati/desk/people");
    const j = await r.json().catch(() => ({}));
    document.getElementById("pkey").value = ""; free();
    const out = document.getElementById("plink"); note(out, r.ok ? "ok" : "no", (j.message || j.error || "That did not work.") + " ");
    if (j.link) {
      // Signed in at once in this browser. The link is only needed on another device or browser.
      const own = /#me=([A-Za-z0-9_-]{24,80})$/.exec(j.link);
      if (key === "cookie") { // signed in with an account: this browser stays who it is, and the link is for the other person
        out.textContent = (j.person ? j.person.name : "This person") + " is added. Their own link, shown only now: ";
        const a = document.createElement("a"); a.href = j.link; a.textContent = "copy this link"; out.appendChild(a); return;
      }
      if (own) { try { localStorage.setItem(STORE, own[1]); } catch {} key = own[1]; }
      out.textContent = "You are signed in here as " + (j.person ? j.person.name : "this person") + ", and stay signed in in this browser. For another device, keep this link (shown only now): ";
      const a = document.createElement("a"); a.href = j.link; a.textContent = "your own link"; out.appendChild(a);
      document.getElementById("who").textContent = "You are here as " + (j.person ? j.person.name : "this person") + ".";
      said.hidden = true;
    } else if (r.ok) { out.textContent = (j.message || "Done.") + " Your link stays the same."; setTimeout(() => location.reload(), 1200); }
  };
  if (add) add.addEventListener("click", () => person(false));
  if (renew) renew.addEventListener("click", () => person(true));
  // Opening one's own link on this same page changes only the part after #: sign in without a reload being needed.
  window.addEventListener("hashchange", () => { if (/^#me=/.test(location.hash)) location.reload(); });
})();
</script></body></html>`
}
