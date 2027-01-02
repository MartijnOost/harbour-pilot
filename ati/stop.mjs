/**
 * One stop button for every agent (27 Dec 2026).
 *
 * A person presses it in the control room and no agent does anything any more, until a person starts them again.
 * It is held in the few places every agent has to pass, not in each agent apart:
 *   the language model   `callModel` (model.mjs) asks nothing.
 *   the shop             no agent signs in, and a plan that is being carried out stops before its next call.
 *   the boards, GitHub   the relay is asked for nothing; the drafts for the job on GitHub are not handed out.
 *   the server's door    everything a caller may ask of an agent is answered with "stopped". What is let through
 *                        while stopped is a list (`PEOPLE`), so a new address is closed until somebody adds it there.
 *   the QA agent         does not start, and one that runs ends without a report.
 * What people do themselves goes on: signing in, giving roles, confirming a rule, answering a failing test, the cockpit.
 * So does the shop.
 *
 * The state is a file, so it holds after a restart and in the QA agent, which is a process of its own. A file that
 * cannot be read counts as stopped. A guest copy, where nobody signs in, follows the button of the first Harbour.
 */
import { readFileSync, writeFileSync, renameSync, existsSync } from "node:fs"
import { fileURLToPath } from "node:url"

export const STOPPED = "All agents of Harbour are stopped at the moment, by a person. Nothing was checked, prepared or changed. Try again later."
const KEEP = 100
const clip = (v, n) => String(v ?? "").replace(/\s+/g, " ").trim().slice(0, n)
export const stopFile = () => process.env.STOP_FILE || fileURLToPath(new URL("./stop.json", import.meta.url))

function read(file) {
  if (!existsSync(file)) return { stopped: false, history: [] }
  try {
    const s = JSON.parse(readFileSync(file, "utf8"))
    if (typeof s?.stopped !== "boolean") throw new Error("no state in it")
    return { ...s, history: Array.isArray(s.history) ? s.history : [] }
  } catch { return { stopped: true, by: null, at: null, why: "The file that says whether the agents are stopped could not be read.", history: [] } }
}
/** Whether every agent is stopped, for any process on this server. */
export const isStopped = (file = stopFile()) => read(file).stopped
export const stoppedError = () => Object.assign(new Error("all agents are stopped"), { stopped: true })
/** For a place every agent passes: throws while they are stopped. */
export const goOn = (stopped = isStopped) => { if (stopped()) throw stoppedError() }

/** Everybody with a role that does something may stop. Starting again is for those who set how much the AI does. */
export const mayStop = (person) => !!person && (person.admin === true || person.role === "member")
export const mayStart = (person) => !!person && (person.admin === true || (person.services ?? []).includes("cockpit"))

/** What people do themselves, and what only looks. Every other address that takes something in is closed while stopped. */
const PEOPLE = [
  /^\/ati\/stop$/, /^\/ati\/signin(\/|$)/, /^\/ati\/people\//, /^\/ati\/cockpit\//, /^\/ati\/desk\/(me|choose)$/, /^\/ati\/desk\/rules\//,
  /^\/ati\/tests\//, // a person's answer on a failing test: no agent does anything for it
  /^\/ati\/suggestions\//, // the same: a ticket that follows from it waits until the agents start
  /^\/ati\/genesis\/(tell|reading|drop|plan|close|open|told|back|stop|start)$/, // what people say about the Genesis agents; talking with one (say) is closed
  /^\/ati\/talk\/take-back$/, // somebody removes what they told; the conversation itself (talk) is closed
  /^\/ati\/triage\//, /^\/ati\/teams\/messages$/, // both end in triage.choose, which says itself that nothing is done
  /^\/ati\/mcp$/, // answers in its own form
  /^\/ati\/agent\/(access|draft|inbox)$/, /^\/ati\/dashboard$/, /^\/ati\/spec-fetch$/,
]
/** Whether a call is closed while the agents are stopped. */
export const closed = (method, path) => (method === "POST" ? !PEOPLE.some((p) => p.test(path)) : method === "GET" && path.startsWith("/ati/desk/consequences/"))

/** A guest copy follows the Harbour it is a copy of: ati.guest.example follows ati.example. Any other follows nobody. */
export const followedBy = (base) => (/^https:\/\/ati\.guest\./.test(base ?? "") ? `${base.replace("://ati.guest.", "://ati.").replace(/\/+$/, "")}/ati/stop` : null)

export function makeStop({ file = stopFile(), follow = null, now = () => new Date(), log = () => {}, fetchFn = fetch } = {}) {
  let state = read(file)
  let waiting = []
  let unheard = false
  const keep = (next) => {
    const was = state.stopped
    state = next // it holds in this process at once, also when it cannot be written
    let kept = true
    try { writeFileSync(`${file}.new`, JSON.stringify(next, null, 1)); renameSync(`${file}.new`, file) } catch (error) { kept = false; log(`The stop button's state could not be kept: ${clip(error.message, 100)}`) }
    if (was && !next.stopped) { const go = waiting; waiting = []; for (const f of go) f() }
    return kept
  }
  const change = (stopped, by, why) => {
    const at = now().toISOString()
    return keep({ stopped, by, at, why, history: [...state.history, { at, by, did: stopped ? "stopped" : "started", ...(why ? { why } : {}) }].slice(-KEEP) })
  }
  const api = {
    on: () => state.stopped,
    /** For the control room: who, when and why, and the last changes. */
    view: () => ({ stopped: state.stopped, by: state.by ?? null, at: state.at ?? null, why: state.why || null, history: state.history.slice(-5).reverse(), follows: !!follow }),
    /** For anyone: whether they are stopped and since when. */
    shown: () => ({ stopped: state.stopped, since: state.stopped ? state.at ?? null : null }),
    set(stopped, person, why = "") {
      if (follow) return { status: 409, message: "This copy follows the button of the first Harbour. Use that one." }
      if (typeof stopped !== "boolean") return { status: 400, message: "Say whether the agents stop or start." }
      if (!(stopped ? mayStop(person) : mayStart(person))) return { status: 403, message: stopped ? "Stopping the agents takes a role as admin or team member. Sign in first." : "Only an admin or an expert of the cockpit can start the agents again." }
      if (stopped === state.stopped) return { status: 200, message: stopped ? "They were stopped already." : "They were working already." }
      const kept = change(stopped, person.name, clip(why, 200))
      log(`All agents ${stopped ? "stopped" : "started"} by a named person.`)
      if (!kept) return { status: 500, message: stopped ? "The agents of this server are stopped, but it could not be kept: the QA agent does not know it, and after a restart they work again." : "The agents of this server work again, but it could not be kept: the QA agent stays stopped, and after a restart they all are." }
      return { status: 200, message: stopped ? "All agents are stopped." : "All agents work again." }
    },
    /** Settles when the agents may work: at once, or when somebody starts them. */
    running: () => (state.stopped ? new Promise((resolve) => waiting.push(resolve)) : Promise.resolve()),
    /** Does something now, or when somebody starts the agents: for what a server does once after its start. */
    whenRunning: (fn) => { if (state.stopped) waiting.push(fn); else fn() },
    /** Looks at the Harbour this copy follows. When that does not answer, it stays as it was. */
    async look() {
      if (!follow) return
      try {
        const r = await fetchFn(follow, { signal: AbortSignal.timeout(8000) })
        const theirs = r.ok ? await r.json() : null
        if (typeof theirs?.stopped !== "boolean") throw new Error(`it answered ${r.status}`)
        unheard = false
        if (theirs.stopped !== state.stopped) { change(theirs.stopped, "the first Harbour", ""); log(`All agents ${theirs.stopped ? "stopped" : "started"}, as on the first Harbour.`) }
      } catch (error) { if (!unheard) log(`The first Harbour's stop button could not be read: ${clip(error.message, 100)}`); unheard = true }
    },
  }
  return api
}

const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c])
const when = (at) => `${esc(String(at ?? "").slice(0, 16).replace("T", " "))} UTC`

/** The button and what it does, for the control room. The script shows it to who may press it. */
export function stopHtml(s) {
  return `<section class="card" id="stopcard" data-stopped="${s.stopped ? "yes" : "no"}" style="margin:0 0 14px;${s.stopped ? "border-color:#b4533f" : ""}"><p class="label">All agents</p>
<h2>${s.stopped ? "Stopped" : "Working"}</h2>
<p class="sub">${s.stopped ? `${s.by ? `By ${esc(s.by)}, ${when(s.at)}.` : ""}${s.why ? (s.by ? ` Reason: “${esc(s.why)}”.` : ` ${esc(s.why)}`) : ""} No agent asks a model, signs in to the shop or writes a ticket. The shop and the rules desk go on.` : "One button stops every agent: the answers to requests, prepared changes, the developer agent, the QA agent and the simulated clients. The shop goes on."}${s.follows ? " This copy follows the first Harbour." : " The guest copy follows within half a minute."}</p>
<div class="go" id="stopgo" hidden>${s.stopped ? "" : '<input id="stopwhy" type="text" maxlength="200" placeholder="Why (may stay empty)" aria-label="Why" style="flex:1;min-width:12rem"> '}<button id="stop" class="btn${s.stopped ? "" : " plain"}" type="button">${s.stopped ? "Start all agents" : "Stop all agents"}</button></div>
<p id="stopsaid" class="said" role="status" hidden></p>
${s.history?.length ? `<details><summary>The last times</summary><ul class="notes">${s.history.map((h) => `<li>${when(h.at)} · ${esc(h.by)}: ${esc(h.did)}${h.why ? `. ${esc(h.why)}` : ""}</li>`).join("")}</ul></details>` : ""}</section>`
}
/** The button's script: `person` is who is signed in. It is put inside the page's own script. */
export const STOP_SCRIPT = `const stopButton = (person) => {
  const $ = (id) => document.getElementById(id), stopped = $("stopcard").getAttribute("data-stopped") === "yes", b = $("stop"), said = $("stopsaid");
  $("stopgo").hidden = !(stopped ? person.may_start : person.may_stop);
  b.addEventListener("click", async () => {
    const say = (kind, text) => { said.hidden = false; said.className = "said " + kind; said.textContent = text; };
    const was = b.textContent; b.disabled = true; b.textContent = stopped ? "Starting…" : "Stopping…"; say("busy", stopped ? "Asking the server to start every agent…" : "Asking the server to stop every agent…");
    const r = await fetch("/ati/stop", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ stop: !stopped, why: stopped ? "" : $("stopwhy").value }) }).catch(() => null);
    const j = r ? await r.json().catch(() => ({})) : { error: "The server did not answer. Look at this page again to see whether it worked." };
    b.disabled = false; b.textContent = was;
    say(r && r.ok ? "ok" : "no", r && r.ok ? j.message + " Showing the page as it is now…" : j.error || "That did not work.");
    if (r && r.ok) setTimeout(() => location.reload(), 1200);
  });
};`
