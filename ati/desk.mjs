/**
 * The rules desk: where the people of a service see what waits for them and which rules are in force.
 *
 * This first part only reads. It puts together what the system already knows:
 *
 *   waiting   the questions the QA agent and the explorer put to the team that nobody has answered
 *   rules     the rules the shop enforces for this service, worded for people
 *             (ontology/promotions-pricing.desk.json), with where each rule is kept (as data, or in the
 *             shop's code) and how often the shop checked it; and after them what the team confirmed in
 *             answer to a question, which the wrap holds every request against
 *   people    the named people of the service (people.mjs)
 *
 * Nothing here decides or changes a rule. Choosing a rule on the desk, a colleague's review, conflicts
 * between rules and questions to a rules agent are not built yet, and the page says so.
 */
import { readFileSync, existsSync } from "node:fs"

const REGISTER = new URL("../ontology/promotions-pricing.desk.json", import.meta.url)
const clip = (v, n) => String(v ?? "").replace(/\s+/g, " ").trim().slice(0, n)

/** How the rules are worded for people. A file that cannot be read gives a desk without wording, not an error. */
export function deskRegister(file = REGISTER) {
  let data = null
  try { if (existsSync(file)) data = JSON.parse(readFileSync(file, "utf8")) } catch { data = null }
  const rules = (Array.isArray(data?.rules) ? data.rules : [])
    .filter((r) => typeof r?.id === "string" && clip(r?.name, 1) && clip(r?.rule, 1))
    .map((r) => ({
      id: r.id, name: clip(r.name, 60), rule: clip(r.rule, 300),
      ...(clip(r.setting?.label, 1) ? { setting: { label: clip(r.setting.label, 60), ...(Number.isFinite(r.setting.value) ? { value: r.setting.value, unit: String(r.setting.unit ?? "").slice(0, 12) } : {}) } } : {}),
    }))
  return { service: { id: clip(data?.service?.id, 40) || "promotions-pricing", label: clip(data?.service?.label, 60) || "Promotions & Pricing" }, rules }
}

const shown = (setting) => (setting ? (setting.value === undefined ? setting.label : `${setting.label}: ${setting.value}${setting.unit ?? ""}`) : "")

/**
 * What the desk shows, as data. Everything it needs is handed in, so it can be tested without a server.
 *   register    from deskRegister()
 *   confirmed   the rules kept as data (rules-in-force.mjs)
 *   checks      how often the shop checked each rule since it started (GET /store/harbour/rules), or null
 *   questions   the questions put to the team, each with `answered` once it has an answer (ontology.mjs)
 *   held        what the team confirmed and the wrap holds requests against: { statement, from } (teamRules())
 *   people      the named people of the service, by name
 *   others      the labels of the services that are not on the desk
 */
export function deskView({ register, confirmed = [], checks = null, questions = [], held = [], people = [], others = [], choices = {}, answered = () => null, examples = {}, health = null }) {
  const counted = checks?.by_rule && typeof checks.by_rule === "object" ? checks.by_rule : null
  const times = (id) => (counted ? (Number(counted[id]?.confirmed) || 0) + (Number(counted[id]?.built_in) || 0) : null)
  const asData = (id) => confirmed.find((r) => r.id === id) ?? null
  // The examples that hold a rule, each with what the QA agent found on its last run (true, false, or null: not tried yet).
  const examplesOf = (id) => (examples[id] ?? []).map((e) => {
    const found = (health?.checks ?? []).find((c) => c.id === `example-${id}-${e.id}`)
    return { situation: clip(e.situation, 200), action: clip(e.action, 200), result: clip(e.result, 200), held: found ? found.status === "pass" : null, ...(found?.status === "fail" && found.evidence ? { got: clip(found.evidence, 240) } : {}), ...(found?.last_run ? { tried: found.last_run } : {}) }
  })
  const rules = register.rules.map((r) => {
    const data = asData(r.id)
    // A rule kept as data takes its value from the confirmed rule, never from the wording file.
    const setting = r.setting && data && r.setting.value !== undefined ? { ...r.setting, value: data.enforce.value } : r.setting
    return { id: r.id, name: r.name, rule: r.rule, setting: shown(setting), kept_as: data ? "data" : "code", checked: times(r.id), ...(examplesOf(r.id).length ? { examples: examplesOf(r.id) } : {}) }
  })
  // A rule the shop checks or keeps as data that nobody worded yet still shows, under its own id.
  const known = new Set(rules.map((r) => r.id))
  for (const id of [...confirmed.map((r) => r.id), ...Object.keys(counted ?? {})]) {
    if (known.has(id)) continue
    known.add(id)
    const data = asData(id)
    rules.push({ id, name: clip(id, 60), rule: data ? clip(data.statement, 300) : "Not worded for people yet.", setting: "", kept_as: data ? "data" : "code", checked: times(id), unworded: true })
  }

  // What the team confirmed in answer to a question. The shop's code does not check these; the wrap does, on every request.
  // A rule kept as data is in that list too, and already has its row above.
  let answer = 0
  for (const h of held) {
    const statement = clip(h?.statement, 400)
    if (!statement || confirmed.some((r) => r.statement === statement) || rules.some((r) => r.rule === statement)) continue
    const asked = questions.find((q) => q?.answered?.statement && (statement === q.answered.statement || statement.startsWith(`${q.answered.statement} (meant: `)))
    rules.push({ id: `answer-${++answer}`, name: clip(asked?.about, 60) || "Answer of the team", rule: statement, setting: "", kept_as: "answer", checked: null })
  }

  const open = questions.filter((q) => q && !q.answered && clip(q.question, 1)).map((q) => {
    const c = choices[q.id]
    return {
      kind: c?.state === "in review" ? "review" : "decision", id: String(q.id ?? ""), name: clip(q.about, 80) || "A question for the team", question: clip(q.question, 400), why: clip(q.why_it_matters, 400),
      today: ["yes", "no"].includes(q.today) ? q.today : "unknown", from: q.from === "a QA finding" ? "a QA finding" : "the explorer",
      ...(q.since ? { since: q.since } : {}),
      // The two rules the question can become. Only a yes-or-no question can be chosen on the desk.
      ...(q.yes_no && q.if_yes && q.if_no ? { if_yes: clip(q.if_yes, 400), if_no: clip(q.if_no, 400) } : {}),
      ...(c?.state === "in review" ? { chosen: { value: c.value, statement: c.statement, by: c.chosen_by, at: c.chosen_at } } : {}),
      ...(answered(q.id) ? { answered_by: (({ rule_name, rule_statement, value, statement, why }) => ({ rule_name, rule_statement, value, statement, why }))(answered(q.id)) } : {}),
      ...(c?.state === "sent back" ? { sent_back: { statement: c.statement, by: c.reviewed_by, at: c.reviewed_at, remark: c.remark, chosen_by: c.chosen_by } } : {}),
    }
  })
  // Oldest first where the day is known; the others keep the order they came in.
  const dated = open.filter((w) => w.since).sort((a, b) => a.since.localeCompare(b.since))
  const waiting = [...dated, ...open.filter((w) => !w.since)]

  const total = counted ? (Number(checks.on_confirmed_rules) || 0) + (Number(checks.on_built_in_rules) || 0) : null
  return {
    service: register.service,
    waiting,
    rules,
    checks: counted ? { since: checks.since ?? null, total, on_data: Number(checks.on_confirmed_rules) || 0, share_on_data: checks.share_on_confirmed_rules ?? null } : null,
    people: people.map((p) => ({ name: p.name })),
    other_services: others,
  }
}

// ---- The page ---------------------------------------------------------------------------------

const esc = (t) => String(t ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c])
const day = (iso) => new Date(`${iso}T12:00:00Z`).toLocaleDateString("en-GB", { timeZone: "Europe/Amsterdam", day: "numeric", month: "long" })
const moment = (iso) => new Date(iso).toLocaleString("en-GB", { timeZone: "Europe/Amsterdam", day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" })
const count = (n) => Number(n).toLocaleString("en-GB")

export const STYLE = `
*{box-sizing:border-box}
body{margin:0;background:#0f1211;color:#e9eeeb;font:14px/1.5 Inter,system-ui,-apple-system,"Segoe UI",sans-serif}
.page{max-width:1400px;margin:0 auto;padding:20px 24px 40px}
h1,h2,h3,p,ul{margin:0}
a{color:#6fcf9f}a:hover{color:#9be3bd}
:focus-visible{outline:2px solid #6fcf9f;outline-offset:2px}
button,input{font:inherit}
button{cursor:pointer}
.top{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:12px;margin-bottom:20px;min-height:44px}
.brand{font-size:18px;font-weight:600;margin-right:12px}
.muted{color:#a3b0aa}.soft{color:#c4cec9}.small{font-size:13px}.tiny{font-size:12px}
.me{display:flex;flex-wrap:wrap;align-items:center;gap:10px}
.card{background:#171c1a;border:1px solid #26302c;border-radius:12px;padding:18px 20px}
.agent{border-color:#2f5e49;margin-bottom:20px}
.agent .label{font-size:12px;color:#9be3bd;margin-bottom:6px}
h1{font-size:22px;line-height:1.25;font-weight:600;margin-bottom:4px}
h2{font-size:18px;line-height:1.3;font-weight:600;margin-bottom:4px}
h3{font-size:15px;line-height:1.35;font-weight:600;margin-bottom:6px}
.sub{color:#c4cec9;margin-bottom:14px}
.items{display:flex;flex-wrap:wrap;gap:12px}
.item{flex:1 1 440px;min-width:0;display:flex;flex-direction:column;padding:14px 16px;border-radius:10px;border:1px solid #26302c;background:#0f1211}
.item p{margin-bottom:6px}
.meta{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:8px;margin-bottom:8px;font-size:12px}
.pill{display:inline-block;padding:2px 8px;border-radius:999px;font-size:12px;font-weight:600}
.amber{background:#3a2f14;color:#f0cf8a}.green{background:#1f3a2e;color:#9be3bd}.grey{background:#222a27;color:#c4cec9}.line{box-shadow:inset 0 0 0 1px #3b4a44;color:#e9eeeb}
.rule{margin:2px 0 8px;padding:10px 12px;border-radius:8px;background:#18241f;border:1px solid #2f5e49}.rule p{margin:0}.green-t{color:#9be3bd}
textarea{display:block;width:100%;min-height:70px;padding:8px 12px;border-radius:8px;border:1px solid #3b4a44;background:#0f1211;color:#e9eeeb;font:inherit}
.two{display:flex;flex-wrap:wrap;gap:12px;margin-top:14px}.two .rule{flex:1 1 320px;margin:0;display:flex;flex-direction:column;gap:8px}.two .rule p.big{font-size:17px;line-height:1.4;font-weight:500}.two .btn{align-self:flex-start;margin-top:auto}
.cons{margin:2px 0 10px;padding-left:18px;font-size:14px;line-height:1.45}.cons li{margin:3px 0}.today-line{margin:6px 0 2px;font-size:13.5px;color:#cfd8d3}.today-line.same{color:#9be3bd}.today-line.change{color:#f0c987}
.answered{margin-top:14px;padding:10px 12px;border-radius:8px;border:1px solid #2f5e49;background:#142019}
.plainrule{background:#151917;border-color:#26302c;margin-top:10px}.agent{margin-top:14px}.askrow{display:flex;gap:8px}.askrow input{flex:1;min-width:0}
.turn{margin:8px 0 0;font-size:14px;line-height:1.45}.turn.you{color:#cfd8d3}.turn b{font-weight:600}
.item .go{margin-top:auto;padding-top:6px;text-align:right}
.btn{display:inline-flex;align-items:center;min-height:44px;padding:8px 16px;border-radius:8px;border:1px solid #6fcf9f;background:transparent;color:#9be3bd;font-weight:600;text-decoration:none}
.btn.plain{border-color:#3b4a44;color:#e9eeeb;font-weight:400}
.row{display:flex;flex-wrap:wrap;align-items:flex-start;gap:20px;margin-top:20px}
.rules{flex:3 1 620px;min-width:0}.people{flex:1 1 300px;min-width:0}
.scroll{overflow-x:auto;scrollbar-width:thin;scrollbar-color:#3b4a44 transparent}
table{width:100%;min-width:620px;border-collapse:separate;border-spacing:0}
th,td{padding:12px 12px 12px 0;vertical-align:top;text-align:left;border-bottom:1px solid #26302c;font-weight:400}
thead th{padding-top:0;padding-bottom:8px;border-bottom-color:#3b4a44;font-size:12px;font-weight:500;color:#a3b0aa}
th:last-child,td:last-child{padding-right:0;text-align:right}
tbody tr:last-child th,tbody tr:last-child td{border-bottom:0}
strong{font-weight:600}
.notes{margin-top:16px;padding-left:18px;font-size:13px;color:#a3b0aa}
.notes li{margin-bottom:4px}
.names{list-style:none;padding:0;margin:0 0 14px;display:flex;flex-wrap:wrap;gap:6px}
.names li{padding:4px 12px;border-radius:999px;background:#222a27;color:#e9eeeb}
.people h3{font-size:13px;margin:0 0 4px;padding-top:14px;border-top:1px solid #26302c}
label{display:block;font-size:12px;color:#a3b0aa;margin:10px 0 6px}
input[type=text],input[type=password]{display:block;width:100%;min-height:44px;padding:8px 12px;border-radius:8px;border:1px solid #3b4a44;background:#0f1211;color:#e9eeeb}
.acts{display:flex;flex-wrap:wrap;gap:8px;margin-top:12px}
.said{margin-top:12px;padding:8px 12px;border-radius:8px;font-size:13px}
.said.ok{background:#1f3a2e;color:#9be3bd}.said.busy{background:#22303a;color:#bcd7ea}.said.no{background:#4a1f1b;color:#ffb4a8}
.link{margin-top:12px;padding:12px;border-radius:8px;background:#18241f;border:1px solid #2f5e49}
.foot{margin-top:20px;font-size:13px;color:#a3b0aa}
[hidden]{display:none!important}
`

// What the page does in the browser: it finds out who is looking, and lets the holder of the team's key add or
// remove a named person. It builds no markup from what it is told: every text goes in as text.
// Who the text speaks to: the reviewer, the person who chose, or someone not signed in. Shared by both pages.
const REVIEW_TEXT = `
  const others = (el) => { try { return JSON.parse(el.getAttribute('data-reviewers') || '[]'); } catch { return []; } };
  const list = (names) => names.length < 2 ? names.join('') : names.slice(0, -1).join(', ') + ' or ' + names[names.length - 1];
  const reviewText = (el, me, both) => {
    const by = el.getAttribute('data-by'), when = el.getAttribute('data-when'), on = when ? ' on ' + when : '';
    if (me && both && me.toLowerCase() === by.toLowerCase()) return me + ', you chose this rule' + on + '. As an admin you may also approve it yourself; the record then says that one person did both.';
    if (me && me.toLowerCase() === by.toLowerCase()) { const r = others(el);
      return me + ', you chose this rule' + on + '. ' + (r.length ? 'It now waits for a review by ' + list(r) + '.' : 'No colleague is named yet who can review it.') + ' You cannot approve your own choice.'; }
    if (me) return me + ', ' + by + ' chose this rule' + on + '. Please review it: approve it, or send it back to ' + by + ' with a remark.';
    return by + ' chose this rule' + on + ". It waits for a colleague's review. Open your own link to review it.";
  };
`

const SCRIPT = `
(() => {
  const STORE = 'harbour-desk-key';
  const $ = (id) => document.getElementById(id);
  const post = (path, body) => fetch(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
    .then(async (r) => ({ status: r.status, body: await r.json().catch(() => ({})) }));
  const keep = { get: () => { try { return localStorage.getItem(STORE); } catch { return null; } }, set: (v) => { try { localStorage.setItem(STORE, v); } catch {} }, drop: () => { try { localStorage.removeItem(STORE); } catch {} } };

  // A person's own link carries their key after the # sign, where no server and no log sees it.
  const fromLink = /^#me=([A-Za-z0-9_-]{24,80})$/.exec(location.hash);
  if (fromLink) { keep.set(fromLink[1]); try { history.replaceState(null, '', location.pathname); } catch { location.hash = ''; } }

${REVIEW_TEXT}
  const signedOut = (text) => { $('who').textContent = text; $('out').hidden = true; };
  const key = keep.get();
  if (!key) signedOut('Not signed in. Choose “Sign in or out” above.');
  else post('/ati/desk/me', { key }).then(({ status, body }) => {
    if (status !== 200 || !body.person) { if (status === 404) keep.drop(); return signedOut(status === 404 ? 'Your link no longer works. Ask a colleague who holds the team key for a new one.' : 'Could not check who you are just now.'); }
    $('who').textContent = 'Signed in as ' + body.person.name;
    $('out').hidden = false;
    for (const el of document.querySelectorAll('[data-for]')) el.textContent = el.getAttribute('data-for');
    for (const el of document.querySelectorAll('[data-by]')) el.textContent = reviewText(el, body.person.name, body.person.both).replace(' Open your own link to review it.', '');
  }).catch(() => signedOut('Could not check who you are just now.'));
  // Every click shows at once that it was taken: the button says what is happening.
  $('out').addEventListener('click', () => { $('out').disabled = true; $('out').textContent = 'Signing out…'; $('who').textContent = 'Ending the sign-in of this browser…';
    const done = () => { keep.drop(); location.reload(); }; post('/ati/signin/out', { key }).then(done, done); });

  const said = (text, ok) => { const el = $('said'); el.textContent = text; el.className = 'said ' + (ok ? 'ok' : 'no'); el.hidden = false; };
  const change = (path, b, doing) => {
    const name = $('name').value.trim(), team = $('team').value;
    $('link').hidden = true;
    if (!name) return said('Give the name first.', false);
    if (!team) return said('Give the team key first.', false);
    const was = b.textContent; b.disabled = true; b.textContent = doing;
    const free = () => { b.disabled = false; b.textContent = was; };
    said('Asking the desk: ' + doing.toLowerCase() + ' “' + name + '”', true);
    post(path, { name, key: team }).then(({ status, body }) => {
      free();
      if (status !== 200) return said(body.error || 'That did not work.', false);
      said(body.message, true);
      $('name').value = '';
      const list = $('names');
      $('nobody').hidden = true;
      if (body.link) {
        const li = document.createElement('li'); li.textContent = body.person.name; list.appendChild(li);
        $('link-for').textContent = 'This is the own link of ' + body.person.name + '. It is shown once: copy it now, and open it on the device where ' + body.person.name + ' works.';
        $('link-value').value = body.link;
        $('link').hidden = false;
      } else {
        for (const li of [...list.children]) if (li.textContent.toLowerCase() === body.person.name.toLowerCase()) li.remove();
        if (!list.children.length) $('nobody').hidden = false;
      }
    }).catch(() => { free(); said('The desk did not answer. Try again.', false); });
  };
  if (!$('add')) return;
  $('add').addEventListener('click', () => change('/ati/desk/people', $('add'), 'Adding…'));
  $('remove').addEventListener('click', () => change('/ati/desk/people/remove', $('remove'), 'Removing…'));
  $('copy').addEventListener('click', () => { const v = $('link-value'); v.select(); $('copy').textContent = 'Copying…';
    (navigator.clipboard ? navigator.clipboard.writeText(v.value) : Promise.reject()).then(() => { $('copy').textContent = 'Copied'; }).catch(() => { $('copy').textContent = 'Not copied: it is selected, copy it by hand'; }); });
})();
`

/**
 * The desk as a page. `answerUrl` is where the team answers a question today; without it the items carry no link.
 * `canName` says whether this server has a team key, so that people can be added at all.
 */
export function deskPage(view, { answerUrl = "", canName = true, nonce = "", services = "" } = {}) {
  const n = view.waiting.length
  const head = n === 0 ? "Nothing waits" : n === 1 ? "1 decision waits" : `${n} decisions wait`
  const oldest = view.waiting.find((w) => w.since)
  const lead = n === 0 ? "Every question the QA agent and the explorer put to the team has an answer."
    : oldest ? `The oldest is from ${day(oldest.since)}: "${oldest.name}".` : "Each one came from the QA agent or the explorer."

  const items = view.waiting.map((w) => `<article class="item">
<div class="meta"><span class="pill amber">${w.kind === "review" ? "Review" : "Decision needed"}</span><span class="muted">From ${esc(w.from)}${w.since ? ` · open since ${esc(day(w.since))}` : ""}</span></div>
<h3>${esc(w.name)}</h3>
<p>${esc(w.question)}</p>
${w.why ? `<p><span class="muted">Why it matters: </span>${esc(w.why)}</p>` : ""}
<p><span class="muted">Today: </span>${w.today === "unknown" ? "what the shop does gives no clear answer." : `the shop acts as if the answer is ${w.today}.`}</p>
${w.chosen ? `<div class="rule"><p class="tiny green-t" data-by="${esc(w.chosen.by)}" data-when="" data-reviewers="${esc(JSON.stringify(view.people.map((p) => p.name).filter((n) => n.toLowerCase() !== w.chosen.by.toLowerCase())))}">${esc(w.chosen.by)} chose this rule. It waits for a colleague's review.</p><p>${esc(w.chosen.statement)}</p></div>` : ""}
${w.answered_by && !w.chosen ? `<p class="green-t small">Already answered by the rule in force "${esc(w.answered_by.rule_name)}". The draft rule if the answer is ${esc(w.answered_by.value)} matches it.</p>` : ""}
${w.sent_back ? `<p><span class="muted">Sent back by ${esc(w.sent_back.by)}: </span>${esc(w.sent_back.remark)}</p>` : ""}
${w.if_yes ? `<div class="go"><a class="btn" href="/ati/desk/decision/${encodeURIComponent(w.id)}" aria-label="Open: ${esc(w.name)}">Open</a></div>` : answerUrl ? `<div class="go"><a class="btn" href="${esc(answerUrl)}" aria-label="Answer on the Harbour page: ${esc(w.name)}">Answer on the Harbour page</a></div>` : ""}
</article>`).join("\n")

  const data = view.rules.filter((r) => r.kept_as === "data").length
  const answers = view.rules.filter((r) => r.kept_as === "answer").length
  const code = view.rules.length - data - answers
  const be = (k) => (k === 1 ? "is" : "are")
  const KEPT = { data: ["green", "Data"], code: ["grey", "Code"], answer: ["line", "Answer"] }
  const rows = view.rules.map((r) => `<tr>
<th scope="row"><strong>${esc(r.name)}.</strong> ${esc(r.rule)}${r.examples ? `<details class="examples"><summary class="small">${r.examples.every((e) => e.held === true) ? `Held by ${r.examples.length} examples, all true on the shop` : r.examples.some((e) => e.held === false) ? `<span class="pill amber">Broken</span> ${r.examples.filter((e) => e.held === false).length} of ${r.examples.length} examples are not true on the shop` : `${r.examples.length} examples, not all tried on the shop yet`}</summary><ol class="small" style="font-weight:400">${r.examples.map((e) => `<li>${e.held === true ? "✓" : e.held === false ? "✗" : "…"} ${esc(e.situation)} ${esc(e.action)} <strong>${esc(e.result)}</strong>${e.got ? ` <span class="muted">On the shop: ${esc(e.got)}</span>` : ""}</li>`).join("")}</ol></details>` : ""}</th>
<td>${r.setting ? esc(r.setting) : '<span class="muted">None</span>'}</td>
<td><span class="pill ${KEPT[r.kept_as][0]}">${KEPT[r.kept_as][1]}</span></td>
<td>${r.kept_as === "answer" ? '<span class="muted">Not counted</span>' : r.checked === null ? '<span class="muted">Not known</span>' : count(r.checked)}</td>
</tr>`).join("\n")
  const c = view.checks
  const checkedNote = c ? `Times checked: since the shop was last started${c.since ? `, on ${esc(moment(c.since))}` : ""}.${c.total ? ` ${count(c.on_data)} of ${count(c.total)} checks ran on rules kept as data${c.share_on_data === null ? "" : ` (${esc(c.share_on_data)}%)`}.` : ""}` : "Times checked: the shop did not answer just now, so the counts are not shown."

  const label = esc(view.service.label)
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex">
<title>Rules desk · ${label} · Harbour</title>
<style>${STYLE}</style>
</head>
<body>
<div class="page">
<header class="top">
<div><span class="brand">Rules desk</span><span class="muted">Overview · ${label}</span></div>
<div class="me"><span id="who" class="small soft">Not signed in. Choose “Sign in or out” above.</span><button id="out" class="btn plain" hidden>Sign out</button></div>
</header>
${services}

<section class="card agent">
<p class="label">Today</p>
<h1>${head} <span data-for="for you">for the team</span></h1>
<p class="soft">${esc(lead)}</p>
</section>

<section class="card">
<h2>Waiting <span data-for="for you">for the team</span></h2>
<p class="sub">A decision becomes a rule when one named person chooses it and a colleague approves it. Until then the shop keeps doing what it does today.</p>
${n ? `<div class="items">\n${items}\n</div>` : '<p class="muted">Nothing waits.</p>'}
</section>

<div class="row">
<section class="card rules">
<h2>Rules in force for ${label}</h2>
<p class="sub">${view.rules.length} ${view.rules.length === 1 ? "rule" : "rules"}. ${data} ${be(data)} kept as data, ${code} ${be(code)} still in the shop's code${answers ? `, ${answers} ${be(answers)} an answer of the team` : ""}.</p>
<div class="scroll">
<table>
<thead><tr><th scope="col" style="width:54%">Rule</th><th scope="col" style="width:22%">Setting</th><th scope="col" style="width:10%">Kept as</th><th scope="col" style="width:14%">Times checked</th></tr></thead>
<tbody>
${rows}
</tbody>
</table>
</div>
<ul class="notes">
<li>Kept as data: the team changes the rule without a change to the code. Kept as code: a change needs a developer.</li>
${answers ? "<li>Kept as an answer: the team confirmed it in answer to a question. The wrap holds every request against it; the shop's own code does not check it.</li>" : ""}
<li>${checkedNote}</li>
<li>The shop enforces these rules. The names and the wording here are written for people, and are kept apart from the code.</li>
${view.other_services.length ? `<li>Harbour's other services are not on the desk yet: ${esc(view.other_services.join("; "))}.</li>` : ""}
</ul>
</section>

<section class="card people">
<h2>People of ${label}</h2>
<p class="sub">A rule will take two people: one who chooses it, and a colleague who reviews it. That is why the desk knows people by name.</p>
<p id="nobody" class="muted"${view.people.length ? " hidden" : ""}>Nobody is named yet.</p>
<ul id="names" class="names">${view.people.map((p) => `<li>${esc(p.name)}</li>`).join("")}</ul>
${canName ? `<h3>Add or remove a person</h3>
<label for="name">Name of the person</label>
<input id="name" type="text" maxlength="40" autocomplete="off">
<label for="team">Team key</label>
<input id="team" type="password" autocomplete="off">
<div class="acts"><button id="add" class="btn" type="button">Add this person</button><button id="remove" class="btn plain" type="button">Remove this person</button></div>
<p class="tiny muted" style="margin-top:10px">The name is shown on this page. Adding or removing a person takes the team's key. No address and no password is kept.</p>` : `<p class="small muted">No team key is set on this server, so nobody can be added here.</p>`}
<p id="said" class="said" role="status" hidden></p>
<div id="link" class="link" hidden>
<p id="link-for" class="small"></p>
<label for="link-value">The link</label>
<input id="link-value" type="text" readonly>
<div class="acts"><button id="copy" class="btn plain" type="button">Copy the link</button></div>
</div>
</section>
</div>

<p class="foot">A rule is chosen here by one named person and approved by a second. On each decision a rules agent shows what each rule would change and answers questions. Conflicts between rules and rules proposed by the agent are not built yet.</p>
</div>
<script${nonce ? ` nonce="${esc(nonce)}"` : ""}>${SCRIPT}</script>
</body>
</html>`
}


// ---- One decision -----------------------------------------------------------------------------

const DECIDE = `
(() => {
  const STORE = 'harbour-desk-key';
  const $ = (id) => document.getElementById(id);
  let key = null; try { key = localStorage.getItem(STORE); } catch {}
  const post = (path, body) => fetch(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
    .then(async (r) => ({ status: r.status, body: await r.json().catch(() => ({})) }));
  const said = (text, ok) => { const el = $('said'); el.textContent = text; el.className = 'said ' + (ok ? 'ok' : 'no'); el.hidden = false; };
  const id = document.body.getAttribute('data-id');
${REVIEW_TEXT}
  const asked = $('asked');
  const speak = (me, both) => { if (!asked) return; asked.textContent = reviewText(asked, me, both);
    $('review').hidden = !me || !both && me.toLowerCase() === asked.getAttribute('data-by').toLowerCase(); };
  const act = (path, body, b, doing) => { if (!key) return said('Sign in first (“Sign in or out” at the top). Only a named person can do this.', false);
    const was = b.textContent; b.disabled = true; b.textContent = doing;
    const free = () => { b.disabled = false; b.textContent = was; };
    said('One moment: the desk is recording this.', true);
    post(path, { key, id, ...body }).then(({ status, body: r }) => { if (status === 200) { said('Recorded. Showing the decision as it is now…', true); location.reload(); } else { free(); said(r.error || 'That did not work.', false); } }).catch(() => { free(); said('The desk did not answer. Try again.', false); }); };
  if (!key) $('who').textContent = 'Not signed in. Choose “Sign in or out” above.';
  else post('/ati/desk/me', { key }).then(({ status, body }) => { const me = status === 200 && body.person ? body.person.name : '';
    $('who').textContent = me ? 'Signed in as ' + me : 'Your link no longer works.'; speak(me, status === 200 && body.person && body.person.both); }).catch(() => {});

  // The rules agent: what each draft rule would change, and questions to it.
  const line = (ul, text, cls) => { const li = document.createElement('li'); li.textContent = text; if (cls) li.className = cls; ul.appendChild(li); return li; };
  const lists = document.querySelectorAll('[data-cons]');
  const fill = (text, cls) => { for (const ul of lists) { ul.textContent = ''; line(ul, text, cls); } };
  if (lists.length) fetch('/ati/desk/consequences/' + encodeURIComponent(id)).then(async (r) => ({ status: r.status, body: await r.json().catch(() => ({})) })).then(({ status, body }) => {
    if (status !== 200) return fill(body.error || 'The rules agent did not answer.', 'muted');
    for (const ul of lists) { ul.textContent = ''; for (const p of body['if_' + ul.getAttribute('data-cons')] || []) line(ul, typeof p === 'string' ? p : p.point); }
    const rel = $('related'); if (rel && (body.related || []).length) { rel.hidden = false; const ul = rel.querySelector('ul');
      for (const r of body.related) { const li = document.createElement('li'); const a = document.createElement('a'); a.href = '/ati/desk/decision/' + encodeURIComponent(r.id); a.textContent = r.name; li.appendChild(a); li.appendChild(document.createTextNode(': ' + r.why)); ul.appendChild(li); } }
  }).catch(() => fill('The rules agent did not answer.', 'muted'));
  const talk = [];
  const say = (who, text) => { const p = document.createElement('p'); p.className = 'turn ' + who; const b = document.createElement('b'); b.textContent = who === 'agent' ? 'Rules agent: ' : 'You: '; p.appendChild(b); p.appendChild(document.createTextNode(text)); $('talk').appendChild(p); p.scrollIntoView({ block: 'nearest' }); return p; };
  const ask = () => { const q = $('q').value.trim(); if (q.length < 3) { $('q').placeholder = 'Type your question first.'; return $('q').focus(); } $('q').value = ''; $('send').disabled = true; say('you', q);
    const wait = say('agent', 'working on it…');
    post('/ati/desk/ask', { id, question: q, messages: talk.slice(-6) }).then(({ status, body }) => { const text = status === 200 ? body.say : (body.error || 'The rules agent did not answer.');
      wait.lastChild.textContent = text; if (status === 200) talk.push({ who: 'person', text: q }, { who: 'agent', text }); })
      .catch(() => { wait.lastChild.textContent = 'The rules agent did not answer. Try again.'; }).finally(() => { $('send').disabled = false; }); };
  if ($('send')) { $('send').addEventListener('click', ask); $('q').addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); ask(); } }); }
  for (const b of document.querySelectorAll('[data-choose]')) b.addEventListener('click', () => act('/ati/desk/choose', { value: b.getAttribute('data-choose') }, b, 'Choosing…'));
  if ($('approve')) $('approve').addEventListener('click', () => act('/ati/desk/review', { do: 'approve' }, $('approve'), 'Approving…'));
  if ($('back')) $('back').addEventListener('click', () => act('/ati/desk/review', { do: 'back', remark: $('remark').value }, $('back'), 'Sending back…'));
})();
`

const stamp = (iso) => (iso ? moment(iso) : "")

/** One decision as a page: the question, the two rules it can become, and where it stands. `item` is one of view.waiting, or null. */
export function decisionPage(item, { done = null, nonce = "", people = [], read = "" } = {}) {
  const head = (title) => `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex">
<title>${esc(title)} · Rules desk · Harbour</title>
<style>${STYLE}</style>
</head>`
  const top = `<header class="top"><div><span class="brand">Rules desk</span><a class="btn plain" href="/ati/desk">Overview</a></div><div class="me"><span id="who" class="small soft"></span></div></header>`
  if (!item) {
    return `${head("Decision")}<body><div class="page">${top}<section class="card"><h1>${done ? "This rule is in force" : "No decision waits under this address"}</h1>${done ? `<div class="rule"><p>${esc(done.statement)}</p></div><p class="soft">Chosen by ${esc(done.chosen_by)}${done.chosen_at ? ` on ${esc(stamp(done.chosen_at))}` : ""}. Approved by ${esc(done.reviewed_by)}${done.reviewed_at ? ` on ${esc(stamp(done.reviewed_at))}` : ""}.${done.one_person ? " One person did both." : ""}</p>` : ""}</section></div></body></html>`
  }
  // What the shop does today is known, so code says it, not the rules agent.
  const now = (value) => item.today === "unknown" ? `<p class="today-line">What the shop does today gives no clear answer.</p>`
    : item.today === value ? `<p class="today-line same">The shop already does this. Choosing it changes nothing in the shop.</p>`
    : `<p class="today-line change">The shop does not do this yet. Choosing it makes this a change for the team.</p>`
  const matches = (value) => item.answered_by?.value === value ? `<p class="tiny green-t">Matches the rule in force "${esc(item.answered_by.rule_name)}"</p>` : ""
  const rule = (value, text) => `<div class="rule"><p class="tiny green-t">Draft rule · if the answer is ${value}${item.today === value ? " · what the shop does today" : ""}</p><p class="big">${esc(text)}</p>${matches(value)}${now(value)}<p class="tiny muted" style="margin-top:4px">What this rule would change</p><ul class="cons" data-cons="${value}"><li class="muted">The rules agent is working this out…</li></ul><button class="btn" type="button" data-choose="${value}">Choose this rule</button></div>`
  const other = item.chosen ? (item.chosen.value === "yes" ? "no" : "yes") : ""
  const body = item.chosen
    ? `<div class="rule"><p class="tiny green-t">In review</p><p class="big" style="font-size:17px;font-weight:500">${esc(item.chosen.statement)}</p>${now(item.chosen.value)}<p class="tiny muted" style="margin-top:4px">What this rule would change</p><ul class="cons" data-cons="${item.chosen.value}"><li class="muted">The rules agent is working this out…</li></ul></div>
<div class="rule plainrule"><p class="tiny muted">The draft rule that was not chosen</p><p>${esc(other === "yes" ? item.if_yes : item.if_no)}</p>${now(other)}<p class="tiny muted" style="margin-top:4px">What this rule would change</p><ul class="cons" data-cons="${other}"><li class="muted">The rules agent is working this out…</li></ul></div>
<p id="asked" class="sub" style="margin-top:14px" data-by="${esc(item.chosen.by)}" data-when="${esc(stamp(item.chosen.at))}" data-reviewers="${esc(JSON.stringify(people.map((p) => p.name).filter((n) => n.toLowerCase() !== item.chosen.by.toLowerCase())))}">${esc(item.chosen.by)} chose this rule on ${esc(stamp(item.chosen.at))}. It waits for a colleague's review. Open your own link to review it.</p>
<div id="review" hidden>
<div class="acts"><button id="approve" class="btn" type="button">Approve this rule</button></div>
<label for="remark">Or send it back to ${esc(item.chosen.by)}, with a remark</label>
<textarea id="remark" maxlength="300"></textarea>
<div class="acts"><button id="back" class="btn plain" type="button">Send back to ${esc(item.chosen.by)}</button></div>
</div>`
    : `${item.sent_back ? `<p class="said no" style="margin-top:14px">Sent back by ${esc(item.sent_back.by)} on ${esc(stamp(item.sent_back.at))}: ${esc(item.sent_back.remark)} (${esc(item.sent_back.chosen_by)} had chosen: ${esc(item.sent_back.statement)})</p>` : ""}
${item.answered_by ? `<div class="answered"><p><b>Already answered by a rule in force.</b> The rule "${esc(item.answered_by.rule_name)}" reads: ${esc(item.answered_by.rule_statement)}</p><p class="small" style="margin-top:4px"><span class="muted">The rules agent: </span>${esc(item.answered_by.why)}</p><p class="small muted" style="margin-top:4px">A named person still chooses, and a colleague reviews.</p></div>` : ""}
<div class="two">${rule("yes", item.if_yes)}${rule("no", item.if_no)}</div>
<p class="small muted" style="margin-top:12px">Your choice goes to a colleague for review. It is in force only after that.</p>`
  return `${head(item.name)}
<body data-id="${esc(item.id)}">
<div class="page">
${top}
<section class="card">
<div class="meta"><span class="pill amber">${item.chosen ? "Review" : "Decision needed"}</span><span class="muted">From ${esc(item.from)}${item.since ? ` · open since ${esc(day(item.since))}` : ""}</span></div>
<h1>${esc(item.name)}</h1>
<p>${esc(item.question)}</p>
${item.why ? `<p style="margin-top:6px"><span class="muted">Why it matters: </span>${esc(item.why)}</p>` : ""}
<p style="margin-top:6px"><span class="muted">Today: </span>${item.today === "unknown" ? "what the shop does gives no clear answer." : `the shop acts as if the answer is ${item.today}.`}</p>
${body}
<p id="said" class="said" role="status" hidden></p>
</section>
<section class="card agent">
<h2>Rules agent</h2>
<p class="sub">It keeps the whole system in view: the rules in force, the other open decisions, and what happened in the system. It names no favourite: you choose.</p>
${read ? `<p class="small muted" style="margin-top:4px">${esc(read)}</p>` : ""}
<div id="related" hidden><p class="tiny muted" style="margin-top:10px">Other open decisions that touch this one</p><ul class="cons"></ul></div>
<div id="talk" aria-live="polite"></div>
<label for="q">Ask the rules agent about this decision</label>
<div class="askrow"><input id="q" type="text" maxlength="500" autocomplete="off" placeholder="For example: what happens to promotions that already run?"><button id="send" class="btn" type="button">Send</button></div>
</section>
<p class="foot">The sentences of the rules agent are written by AI and can be wrong: check what matters before you choose. Your questions and its answers are not kept. Conflicts between rules and rules proposed by the agent are not built yet.</p>
</div>
<script${nonce ? ` nonce="${esc(nonce)}"` : ""}>${DECIDE}</script>
</body>
</html>`
}
