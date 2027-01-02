/**
 * The page where an agent talks with a real person about a job, or sits next to somebody who does (interviews.mjs).
 * What is typed stays on this page and in the server's memory until the person agreed to the summary or threw it away.
 */
import { head, page } from "./genesis-page.mjs"
import { TALK } from "./interviews.mjs"

const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c])

export function interviewPage(job, { style = "", nonce = "" } = {}) {
  const p = job.plan
  return page("Talk with a real person", style, `${head("Talk with a real person", "Harbour · one time that really happened", [["/ati/genesis", "All Genesis agents"], [`/ati/signin?to=/ati/genesis/talk/${esc(job.id)}`, "Sign in or out"]])}
<section class="card agent"><p class="label">About</p><h1>${esc(p?.topic ?? "The interview plan is still being drafted")}</h1>
<p class="soft">It is about one time that really happened, in about ten minutes and at most ${TALK.questions} questions. At the end there is a summary. Only that is kept, once the person agrees to it, and without a name. The conversation itself is not kept.</p></section>
<div id="choose" class="sides"><section class="card"><h2>The agent asks</h2><p class="sub">You answer, about something that happened to you. The agent says that it is AI and offers no solution.</p><div class="acts"><button class="btn" type="button" id="alone"${p ? "" : " disabled"}>Start, and ask me</button></div></section>
<section class="card" style="margin-top:0"><h2>You ask, the agent sits next to you</h2><p class="sub">You talk with somebody and type short notes of what they say. The agent suggests the next question.</p><div class="acts"><button class="btn" type="button" id="beside"${p ? "" : " disabled"}>Start, and sit next to me</button></div></section></div>
<p id="said-start" class="said" role="status" hidden></p>
<div id="talking" hidden>
<section class="card" id="ready" hidden><h2>Before you begin</h2>${p ? `<dl class="parts"><dt>Who to talk to</dt><dd>${esc(p.people)}</dd><dt>And who may show that it is no job</dt><dd>${esc(p.others)}</dd><dt>Listen for</dt><dd><ul class="notes">${p.listen_for.map((x) => `<li>${esc(x)}</li>`).join("")}</ul></dd><dt>It would prove us wrong</dt><dd>${esc(p.wrong_if)}</dd></dl>` : ""}<p class="small muted">Tell them that an AI agent helps you, and that only a summary they agree to is kept.</p></section>
<section class="card"><h2 id="title">The conversation</h2><div id="talk" aria-live="polite"></div>
<label class="field" for="words" id="label">Your answer</label><textarea id="words" rows="4" maxlength="${TALK.words}"></textarea>
<div class="acts"><button class="btn" type="button" id="send">Send</button> <button class="btn plain" type="button" id="end">That is all, show the summary</button></div><p id="said-talk" class="said" role="status" hidden></p></section></div>
<section class="card" id="sum" style="margin-top:14px" hidden><h2>Is this what happened?</h2><p class="sub">Change what is not right. This text is all that is kept.</p>
<label class="field" for="told">The summary</label><textarea id="told" rows="8" maxlength="${TALK.kept}"></textarea>
<p id="asked" hidden><label><input type="checkbox" id="agree"> I read it to the person, and they agree that it is kept.</label></p>
<div class="acts"><button class="btn" type="button" id="keep">This is right, keep it</button> <button class="btn plain" type="button" id="drop">Throw it away</button></div><p id="said-sum" class="said" role="status" hidden></p></section>`, nonce, `
  const JOB = ${JSON.stringify(job.id)};
  let talk = null, mode = null;
  const line = (who, text) => { const p = document.createElement("p"); p.className = who === "why" ? "small muted" : "say" + (who === "it" ? " it" : ""); p.textContent = text; $("talk").appendChild(p); return p; };
  const go = async (b, said, doing, words, body) => {
    const was = b.textContent; b.disabled = true; b.textContent = doing; tell(said, "busy", words);
    const r = await post("interview", talk ? { talk, ...body } : body);
    b.disabled = false; b.textContent = was;
    if (!r.ok) tell(said, "no", r.j.error || "That did not work.");
    return r;
  };
  const start = (how) => $(how).addEventListener("click", async () => {
    const { ok, j } = await go($(how), $("said-start"), "Starting…", "Starting the conversation…", { what: "start", id: JOB, mode: how });
    if (!ok) return;
    talk = j.talk; mode = how; $("choose").hidden = true; $("talking").hidden = false; $("ready").hidden = how !== "beside";
    $("said-start").hidden = true; $("asked").hidden = how !== "beside";
    $("label").textContent = how === "alone" ? "Your answer, in any language. Leave out names" : "What they said, in short notes. Leave out names";
    j.lines.forEach((x) => line("it", x));
  });
  start("alone"); start("beside");
  $("send").addEventListener("click", async () => {
    const words = $("words").value.trim();
    if (!words) { tell($("said-talk"), "no", "Type something first."); return; }
    const mine = line("you", words); $("words").value = "";
    const { ok, j } = await go($("send"), $("said-talk"), "Sending…", "It thinks of the next question, and TypeSafe checks it…", { what: "say", words });
    if (!ok) { mine.remove(); $("words").value = words; return; }
    if (j.say) line(mode === "beside" ? "why" : "it", j.say);
    if (j.ask) line("it", j.ask);
    if (j.message) tell($("said-talk"), "ok", j.message); else $("said-talk").hidden = true;
  });
  $("end").addEventListener("click", async () => {
    const words = $("words").value.trim();
    const { ok, j } = await go($("end"), $("said-talk"), "Writing…", "It writes down what was told, and TypeSafe checks that nothing was added…", { what: "end", words });
    if (!ok) return;
    if (words) { line("you", words); $("words").value = ""; }
    $("said-talk").hidden = true; $("told").value = j.told; $("sum").hidden = false; tell($("said-sum"), j.sure ? "ok" : "no", j.message);
  });
  const done = (text) => { talk = null; $("talk").textContent = ""; $("told").value = ""; $("talking").hidden = true; $("keep").disabled = true; $("drop").disabled = true; $("told").disabled = true; tell($("said-sum"), "ok", text); };
  $("keep").addEventListener("click", async () => { const { ok, j } = await go($("keep"), $("said-sum"), "Keeping…", "Keeping the summary…", { what: "keep", words: $("told").value, agreed: mode === "alone" || $("agree").checked }); if (ok) done(j.message); });
  $("drop").addEventListener("click", async () => { const { ok, j } = await go($("drop"), $("said-sum"), "Throwing away…", "Throwing it away…", { what: "drop" }); if (ok) done(j.message); });`)
}
