/**
 * The page where an agent talks with a real person about a job, or sits next to somebody who does (interviews.mjs).
 * What is typed stays on this page and in the server's memory until the person agreed to the summary or threw it away.
 */
import { head, page } from "./genesis-page.mjs"
import { HELLO, TALK } from "./interviews.mjs"
import { LINKS } from "./talk-links.mjs"

const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c])

/** What both pages do with a conversation. `say(body)` sends it to the page's own address. */
const BEGIN = `  let talk = null, mode = null;
  const line = (who, text) => { const p = document.createElement("p"); p.className = who === "why" ? "small muted" : "say" + (who === "it" ? " it" : ""); p.textContent = text; $("talk").appendChild(p); return p; };
  const go = async (b, said, doing, words, body) => {
    const was = b.textContent; b.disabled = true; b.textContent = doing; tell(said, "busy", words);
    const r = await say(talk ? { talk, ...body } : body);
    b.disabled = false; b.textContent = was;
    if (!r.ok) tell(said, "no", r.j.error || "That did not work.");
    return r;
  };
`
const GO_ON = `  $("send").addEventListener("click", async () => {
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
  $("keep").addEventListener("click", async () => { const { ok, j } = await go($("keep"), $("said-sum"), "Keeping…", "Keeping the summary…", { what: "keep", words: $("told").value, agreed: mode === "alone" || $("agree").checked }); if (ok) { done(j.message); if ($("kept")) $("kept").hidden = false; } });
  $("drop").addEventListener("click", async () => { const { ok, j } = await go($("drop"), $("said-sum"), "Throwing away…", "Throwing it away…", { what: "drop" }); if (ok) done(j.message); });`
const LINKING = `
  const link = (b, doing, body, done) => b && b.addEventListener("click", async () => {
    const was = b.textContent, said = $("said-link"); b.disabled = true; b.textContent = doing; tell(said, "busy", "Asking the server…");
    const { ok, j } = await post("link", body);
    b.textContent = was; b.disabled = false; tell(said, ok ? "ok" : "no", ok ? j.message : j.error || "That did not work.");
    if (ok) done(j, b);
  });
  link($("make"), "Making it…", { what: "make", id: JOB }, (j) => { $("url").value = j.url; $("new-link").hidden = false; });
  document.querySelectorAll("[data-link]").forEach((b) => link(b, "Taking it back…", { what: "withdraw", link: b.dataset.link }, () => { b.disabled = true; b.textContent = "Taken back"; }));
  $("copy") && $("copy").addEventListener("click", async () => {
    const done = await navigator.clipboard.writeText($("url").value).then(() => true, () => false);
    if (!done) $("url").select();
    tell($("said-link"), done ? "ok" : "no", done ? "Copied. Send it to one person." : "The browser did not allow copying. The link is selected, so copy it yourself.");
  });`

const STATE = { new: "not used yet", started: "started, nothing kept yet", kept: "a summary is kept", over: "ran out" }
const day = (at) => new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", timeZone: "Europe/Brussels" }).format(new Date(at))
function linksHtml(v) {
  if (!v) return ""
  return `<section class="card" id="links"><h2>Send a link to somebody</h2><p class="sub">They talk with the agent alone, without a sign-in. One link is for one person, and there are ${LINKS.people} in all. You send it yourself.</p>
${v.open ? `<div class="acts"><button class="btn" type="button" id="make"${v.left ? "" : " disabled"}>Make a link</button></div><p class="small muted">${v.left} of ${LINKS.people} left. A link works for ${LINKS.days} days.</p>
<div id="new-link" hidden><label class="field" for="url">The link, shown only now</label><input type="text" id="url" readonly><div class="acts"><button class="btn plain" type="button" id="copy">Copy the link</button></div></div>` : `<p><strong>Closed for now.</strong> It opens when ${v.waits.map(esc).join(", and ")}.</p>`}
${v.links.length ? `<ul class="notes">${v.links.map((l) => `<li>Link ${l.n}, made on ${day(l.made)}: ${STATE[l.state]}${l.state === "kept" || l.state === "over" ? "" : ` <button class="btn plain" type="button" data-link="${esc(l.id)}">Take it back</button>`}</li>`).join("")}</ul>` : ""}
<p id="said-link" class="said" role="status" hidden></p></section>`
}

export function interviewPage(job, { style = "", nonce = "", links = null } = {}) {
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
<div class="acts"><button class="btn" type="button" id="keep">This is right, keep it</button> <button class="btn plain" type="button" id="drop">Throw it away</button></div><p id="said-sum" class="said" role="status" hidden></p></section>
${linksHtml(links)}`, nonce, `
  const JOB = ${JSON.stringify(job.id)};
  const say = (body) => post("interview", body);
${BEGIN}  const start = (how) => $(how).addEventListener("click", async () => {
    const { ok, j } = await go($(how), $("said-start"), "Starting…", "Starting the conversation…", { what: "start", id: JOB, mode: how });
    if (!ok) return;
    talk = j.talk; mode = how; $("choose").hidden = true; $("talking").hidden = false; $("ready").hidden = how !== "beside";
    $("said-start").hidden = true; $("asked").hidden = how !== "beside";
    $("label").textContent = how === "alone" ? "Your answer, in any language. Leave out names" : "What they said, in short notes. Leave out names";
    j.lines.forEach((x) => line("it", x));
  });
  start("alone"); start("beside");
${GO_ON}${LINKING}`)
}

/** The page behind a link, for somebody without a sign-in. What the link is stands after the #, so no server log holds it. */
export function guestPage({ style = "", nonce = "", privacy = "" } = {}) {
  return page("Tell us about one time it happened", style, `<header class="top"><div><span class="brand">Harbour</span><span class="muted">a made-up food shop, by transformAItive</span></div></header>
<section class="card agent"><h1 id="topic">One moment…</h1><p id="said-start" class="said busy" role="status">Looking up your link…</p>
<div id="choose" hidden><p>${esc(HELLO)}</p>
<ul class="notes"><li>The conversation itself is not kept. Only the summary you agree to is kept, without a name, for at most ${LINKS.kept} days. With this same link you can remove it sooner.</li><li>Please leave out names, and anything you don't want to share.</li></ul>
<p><label><input type="checkbox" id="yes"> I agree that what I type goes to Harbour's server and to AI models on AWS and at TypeSafe, also when it says something about health.</label></p>
${privacy ? `<p class="small"><a href="${esc(privacy)}" target="_blank" rel="noopener">How we handle what you tell us</a></p>` : ""}
<div class="acts"><button class="btn" type="button" id="start">Start</button></div></div></section>
<div id="talking" hidden><section class="card"><h2>The conversation</h2><div id="talk" aria-live="polite"></div>
<label class="field" for="words">Your answer, in any language</label><textarea id="words" rows="4" maxlength="${TALK.words}"></textarea>
<div class="acts"><button class="btn" type="button" id="send">Send</button> <button class="btn plain" type="button" id="end">That is all, show the summary</button></div><p id="said-talk" class="said" role="status" hidden></p></section></div>
<section class="card" id="sum" style="margin-top:14px" hidden><h2>Is this what happened?</h2><p class="sub">Change what is not right. This text is all that is kept.</p>
<label class="field" for="told">The summary</label><textarea id="told" rows="8" maxlength="${TALK.kept}"></textarea>
<div class="acts"><button class="btn" type="button" id="keep">I agree, keep this</button> <button class="btn plain" type="button" id="drop">Throw it away</button></div><p id="said-sum" class="said" role="status" hidden></p></section>
<section class="card" id="kept" style="margin-top:14px" hidden><h2>Changed your mind?</h2><p>Keep this link. With it you can remove your summary at any moment.</p><div class="acts"><button class="btn plain" type="button" id="back">Remove my summary</button></div><p id="said-back" class="said" role="status" hidden></p></section>`, nonce, `
  const KEY = location.hash.slice(1);
  const say = (body) => post("talk", { key: KEY, ...body });
${BEGIN}
  mode = "alone";
  say({ what: "look" }).then(({ ok, j }) => {
    if (!ok) { $("topic").textContent = "This link does not open"; tell($("said-start"), "no", j.error || "That did not work."); return; }
    if (j.state === "kept") { $("topic").textContent = "Thank you for telling us"; tell($("said-start"), "ok", "Your summary is kept, without your name."); $("kept").hidden = false; return; }
    $("topic").textContent = j.topic; $("said-start").hidden = true; $("choose").hidden = false;
  });
  $("start").addEventListener("click", async () => {
    const { ok, j } = await go($("start"), $("said-start"), "Starting…", "Starting the conversation…", { what: "start", agreed: $("yes").checked });
    if (!ok) return;
    talk = j.talk; $("choose").hidden = true; $("talking").hidden = false; $("said-start").hidden = true;
    j.lines.slice(1).forEach((x) => line("it", x));
  });
${GO_ON}
  $("back").addEventListener("click", async () => {
    const b = $("back"), was = b.textContent; b.disabled = true; b.textContent = "Removing…"; tell($("said-back"), "busy", "Removing your summary…");
    const { ok, j } = await post("talk/take-back", { key: KEY });
    b.textContent = was; b.disabled = ok; tell($("said-back"), ok ? "ok" : "no", ok ? j.message : j.error || "That did not work.");
  });`, { guest: true })
}
