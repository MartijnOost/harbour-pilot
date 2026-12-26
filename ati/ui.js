// Extra tabs on the ATI demo page. Loaded by the page from the ATI server; uses the page's own $, esc and ATI_URL.
// On a page with an element #own-agent and no tabs, only the visitor's own agent is drawn, into that element.
(() => {
  const AGENT_HOST = document.getElementById('own-agent');
  const STANDALONE = !document.querySelector('.tabs') && !!AGENT_HOST;
  const css = `
.onto h3{font:700 .95rem/1.3 var(--sans);margin:0 0 8px}
.onto .src{font:11px var(--mono);border-radius:4px;padding:1px 6px;margin-left:6px;white-space:nowrap}
.src.code{background:#e9e4f7;color:#3d2f7a}.onto a.where{font:11px var(--mono);margin-left:6px;white-space:nowrap}
.src.contract{background:#e3eef7;color:#1f4f7a}.src.observed{background:#dcefe3;color:#1d5a36}.src.team{background:#efe6f7;color:#4e3278}.src.you{background:#fdf1d6;color:#7a5a12}
.onto li{margin:5px 0;font-size:13px}.onto ul{margin:0;padding-left:18px}
.onto li span.seen{display:block;color:var(--mute);font-size:12px}
.onto .state{display:inline-block;font:11px var(--mono);letter-spacing:.06em;padding:2px 8px;border-radius:999px;border:1px solid var(--acc2);color:var(--acc2)}
.onto .state.ok{border-color:var(--ok);color:var(--ok)}
.onto .q{border:1px solid var(--line);border-left:4px solid var(--per);border-radius:8px;padding:10px 12px;font-size:13px;margin-top:10px;background:var(--card)}
.onto .q.done{border-left-color:var(--ok)}.onto .q.gap{border-left-color:var(--bad)}
.onto .q .why{display:block;color:var(--mute);font-size:12px;margin-top:3px}
.onto .q .row{margin-top:8px}
.onto .q .out{background:var(--soft);border-radius:6px;padding:8px 10px;margin-top:8px}
.onto .q .out b{font-weight:650}
.onto .chat{margin-top:8px;border-top:1px dashed var(--line);padding-top:8px}
.onto .msg{margin:6px 0;max-width:62ch}.onto .msg.ai{color:var(--ink)}.onto .msg.you{color:var(--mute);margin-left:2rem}
.onto .msg i{font-style:normal;font:11px var(--mono);color:var(--mute);margin-right:6px}
.onto .chat input,.onto .mode input{font:inherit;color:var(--ink);background:var(--bg);border:1px solid var(--line);border-radius:6px;padding:7px 9px;width:min(100%,34rem)}
.onto .prop{border:1px dashed var(--acc);border-radius:8px;padding:8px 10px;margin-top:8px}
.onto .ruleset{border-left:4px solid var(--ok)}.onto .ruleset .ask{display:flex;gap:8px;flex-wrap:wrap;margin-top:10px}
.onto .ruleset .ask input{font:inherit;color:var(--ink);background:var(--bg);border:1px solid var(--line);border-radius:6px;padding:7px 9px;flex:1 1 16rem;min-width:0}
.onto .ruleset .measure{font-size:13px;margin:8px 0 0}
.onto .mode{background:var(--soft);border-radius:8px;padding:8px 12px;font-size:13px;margin:14px 0 4px;display:flex;gap:10px;align-items:center;flex-wrap:wrap}`;
  document.head.appendChild(Object.assign(document.createElement('style'), { textContent: css }));
  if (typeof KINDS === 'object') KINDS.meaning = 'Meaning';

  const button = Object.assign(document.createElement('button'), { className: 'chip', id: 'tab-onto', textContent: 'Ontology' });
  button.setAttribute('aria-pressed', 'false');
  if (!STANDALONE) document.querySelector('.tabs').prepend(button); // the explorers' work comes first
  const section = Object.assign(document.createElement('section'), { className: 'health onto', id: 'onto', hidden: true });
  if (!STANDALONE) document.querySelector('footer').before(section);

  // What this visitor answered, kept in this browser only (the sandbox). The team's key, if given, too.
  const store = {
    get(k, fallback) { try { return JSON.parse(localStorage.getItem('harbour-' + k)) ?? fallback; } catch { return fallback; } },
    set(k, v) { try { localStorage.setItem('harbour-' + k, JSON.stringify(v)); } catch { /* stays in memory */ } },
  };
  let mine = store.get('answers', {});
  let key = store.get('team-key', '');
  let teamOk = false;
  const chats = {};
  let data = null;
  let rules = null; // the rules the API enforces as written, and what the team asked to change
  const ruleAsk = { text: '', busy: '', result: null };

  const src = (s) => `<span class="src ${s}">${{ contract: 'from the contract', observed: 'observed', code: 'from the code', team: 'from the team', you: 'your answer, in this browser only' }[s] ?? 'observed'}</span>`;
  // The shop's own code (under backend/) is in a private repository: the place is shown, not linked.
  const where = (x) => (x.file && x.line ? (x.file.startsWith('backend/') ? `<span class="where" title="${esc(x.file)}">${esc(x.file.split('/').pop())}:${x.line}</span>` : `<a class="where" href="https://github.com/MartijnOost/harbour-pilot/blob/main/${encodeURI(x.file)}#L${x.line}" target="_blank" rel="noopener">${esc(x.file.split('/').pop())}:${x.line}</a>`) : '');
  const list = (items, row) => (items?.length ? `<ul>${items.map(row).join('')}</ul>` : '<p class="reading">Nothing yet.</p>');
  const when = (iso) => new Date(iso).toLocaleString('en-GB', { timeZone: 'Europe/Amsterdam', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  const post = async (path, body) => {
    const r = await fetch(ATI_URL + path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw Object.assign(new Error(j.error || 'HTTP ' + r.status), { status: r.status, access: j.access });
    return j;
  };

  function outcome(a, who) {
    const gap = a.matches_today === false;
    return `<div class="out">${src(who)} <b>${esc(a.text)}</b>` +
      (a.statement && a.value !== 'wording' ? `<div>So the rule is: ${esc(a.statement)}</div>` : '') +
      (a.intent ? `<div>What it is for: ${esc(a.intent)}</div>` : '') +
      (a.matches_today === true ? '<div class="reading">The API already behaves this way. Confirmed as it is.</div>' : '') +
      (gap ? `<div style="margin-top:6px"><b style="color:var(--bad)">The API does not do this today.</b> ${a.ati ? `Sent to Promotions &amp; Pricing as a request: <b>${esc(a.ati.verdict === 'escalate' ? 'to the backlog' : a.ati.verdict)}</b>. ${esc(a.ati.reason ?? '')}` : ''}${who === 'team' ? ' The tester now checks it every run and keeps a GitHub issue open until the API enforces it.' : ' In this sandbox nothing is filed.'}</div>` : '') +
      '</div>';
  }

  function questionHtml(q) {
    const team = q.answered ? { ...q.answered, ati: q.answered.request ? { verdict: 'escalate', reason: '' } : null } : null;
    const own = mine[q.id];
    const shown = team ?? own;
    const chat = chats[q.id];
    let html = `<div class="q ${shown ? (shown.matches_today === false ? 'gap' : 'done') : ''}" data-q="${q.id}"><b>${esc(q.question)}</b><span class="why">${esc(q.about)}${q.why_it_matters ? ' · ' + esc(q.why_it_matters) : ''}</span>`;
    if (team) html += outcome(team, 'team');
    else if (own) html += outcome(own, 'you');
    if (!team || teamOk) {
      html += `<div class="row">${q.yes_no ? `<button class="btn" data-act="yes">Yes</button><button class="btn" data-act="no">No</button>` : ''}<button class="btn" data-act="talk">${chat ? 'Start over' : 'Talk it through'}</button>${own && !team ? '<button class="btn" data-act="clear">Clear my answer</button>' : ''}<span class="reading" data-busy></span></div>`;
    }
    if (chat) {
      html += '<div class="chat">' + chat.messages.map((m) => `<div class="msg ${m.who}"><i>${m.who === 'ai' ? 'AI' : 'you'}</i>${esc(m.text)}</div>`).join('');
      if (chat.proposal) html += `<div class="prop"><div><b>As the API should check it:</b> ${esc(chat.proposal.letter)}</div><div><b>What it is for:</b> ${esc(chat.proposal.intent)}</div><div class="row"><button class="btn pri" data-act="approve">Approve this wording</button><button class="btn" data-act="more">Not quite</button></div></div>`;
      if (!chat.proposal || chat.more) html += `<div class="row"><input type="text" maxlength="500" placeholder="Your answer" data-say aria-label="Your answer"><button class="btn" data-act="say">Send</button></div>`;
      html += '</div>';
    }
    return html + '</div>';
  }

  function view(o, isDraft) {
    return `<div class="hgrid">
      <div class="panel"><h3>Things</h3>${list(o.things, (t) => `<li><b>${esc(t.name)}</b>${src(t.source === 'contract' ? 'contract' : 'observed')}<span class="seen">${esc(t.is)}</span>${(t.key_facts ?? []).map((f) => `<span class="seen">· ${esc(f)}</span>`).join('')}</li>`)}</div>
      <div class="panel"><h3>How they relate</h3>${list(o.relations, (r) => `<li><b>${esc(r.from)}</b> → <b>${esc(r.to)}</b>${src(r.source === 'contract' ? 'contract' : 'observed')}<span class="seen">${esc(r.how)}</span></li>`)}</div>
      <div class="panel"><h3>Rules the API enforces</h3>${list(o.rules, (r) => `<li>${esc(r.statement)}${src(r.source === 'code' ? 'code' : 'observed')}${where(r)}<span class="seen">${esc(r.seen ?? '')}</span></li>`)}</div>
      <div class="panel"><h3>${isDraft ? 'Potential contradictions' : 'Known contradictions'}</h3>${list(o.tensions, (t) => `<li>${esc(t.statement)}<span class="seen">${esc(t.seen ?? '')}</span>${t.in_the_code ? `<span class="seen">${src('code')}${where(t)} ${esc(t.in_the_code)}</span>` : ''}</li>`)}</div>
    </div>`;
  }

  /** The rules that moved out of the code: what they say, how to ask for a change, and what is waiting. */
  function rulesHtml() {
    if (!rules?.rules?.length) return '';
    const c = rules.checks;
    const total = c ? c.on_confirmed_rules + c.on_built_in_rules : 0;
    const r = ruleAsk.result;
    let out = '';
    if (r?.proposal) {
      out = `<div class="prop">${r.understood ? `<div class="reading">Understood as: ${esc(r.understood)}</div>` : ''}
        <div>Proposed rule: <b>${esc(r.proposal.to.statement)}</b></div>
        <div class="reading">Now: ${esc(r.proposal.from.statement)}</div>
        <div class="reading" style="margin-top:6px">${r.mode === 'team'
          ? 'Recorded. A pull request follows within the hour. Merging it confirms the rule, and the API follows within five minutes.'
          : 'Sandbox: nothing is stored. Asked with the team key, this becomes a pull request for the team to merge.'}</div></div>`;
    } else if (r) {
      out = `<div class="prop">${r.understood ? `<div class="reading">Understood as: ${esc(r.understood)}</div>` : ''}<div>Nothing proposed. ${esc(r.why_not ?? '')}</div></div>`;
    }
    return `<div class="panel ruleset"><h3>Rules the API enforces as written</h3>
      <p class="reading">These rules have moved out of the code. Each is a line of data the team confirmed, and the API enforces it exactly.</p>
      ${list(rules.rules, (x) => `<li>${esc(x.statement)}${src('team')}</li>`)}
      ${total ? `<p class="measure">Since the API last started, <b>${c.on_confirmed_rules} of ${total}</b> rule checks ran on confirmed rules${c.share_on_confirmed_rules != null ? ` (${esc(String(c.share_on_confirmed_rules))}%)` : ''}. The rest still run on rules in the code.</p>` : ''}
      ${(rules.problems ?? []).length ? `<p class="measure">The API could not read every rule: ${esc(rules.problems.join(' '))}</p>` : ''}
      ${(rules.proposals ?? []).map((p) => `<p class="measure">Waiting for the team: <b>${esc(p.to.statement)}</b> <a href="https://github.com/MartijnOost/harbour-pilot/pulls?q=${encodeURIComponent('is:pr head:rule-change/' + p.rule_id)}" target="_blank" rel="noopener">the pull request</a></p>`).join('')}
      <p class="measure">Rules are decided, and changed, by two people of the team on the rules desk. <a href="${esc(ATI_URL)}/ati/public">All rules in force &rarr;</a></p>${out}</div>`;
  }

  async function askRule() {
    const input = section.querySelector('[data-rule-ask]');
    ruleAsk.text = input.value.trim();
    if (ruleAsk.text.length < 8) { ruleAsk.busy = 'Say which rule should change, and to what.'; ruleAsk.result = null; return paint(); }
    ruleAsk.busy = 'The AI is wording the rule…'; ruleAsk.result = null; paint();
    try {
      const r = await post('/ati/rules/propose', { request: ruleAsk.text, key: teamOk ? key : undefined });
      if (teamOk && r.mode !== 'team') { teamOk = false; key = ''; store.set('team-key', ''); ruleAsk.busy = 'That is not the team key. You are back in the sandbox.'; ruleAsk.result = r; return paint(); }
      ruleAsk.busy = ''; ruleAsk.result = r;
      if (r.mode === 'team' && r.proposal) { try { rules = await (await fetch(ATI_URL + '/ati/rules')).json(); } catch { /* keep what is shown */ } }
    } catch (e) { ruleAsk.busy = e.message; }
    paint();
  }

  function paint() {
    const { draft, confirmed, team_can_answer, in_force } = data;
    const intro = `<div class="intro" style="padding:0 0 14px"><p>The explorer's first deliverable: what this service's things are, how they relate, and which rules the API enforces. Two explorers draft it: one reads the published contract and probes the behaviour, the other reads the code behind the API. It is redone when any of the three changes. The explorer cannot know what the team meant, so intent goes to the team as a decision on the rules desk. <a href="https://github.com/MartijnOost/harbour-pilot/pulls" target="_blank" rel="noopener">The record on GitHub</a></p></div>`;
    if (!draft && !confirmed) { section.innerHTML = intro + rulesHtml() + '<p class="reading">The explorer has not drafted an ontology yet.</p>'; return; }
    let html = intro + rulesHtml();
    if (in_force?.length) html += `<div class="panel"><h3>In force: ${in_force.length} rule${in_force.length === 1 ? '' : 's'} the team confirmed</h3><p class="reading">ATI holds every change to these, also where the API would still accept it. The QA agent probes against them and the developer agent drafts fixes towards them.</p>${list(in_force, (r) => `<li>${esc(r.statement)}${src('team')}</li>`)}</div>`;
    if (confirmed) html += `<p><span class="state ok">confirmed by the team</span></p>${view(confirmed, false)}`;
    if (draft && (!confirmed || draft.based_on !== confirmed.based_on)) {
      const open = draft.questions.filter((q) => !q.answered).length;
      html += `<p style="margin-top:${confirmed ? 28 : 0}px"><span class="state">${confirmed ? 'new draft: contract or behaviour changed' : 'draft'}</span> <span class="reading">drafted ${esc(when(draft.drafted_at))} from the contract, ${esc(draft.sources?.observed ?? 'probes')}${draft.sources?.code ? ' and ' + esc(draft.sources.code) : ''}</span></p><p style="font-size:14px;max-width:80ch">${esc(draft.summary)}</p>${view(draft, true)}
      <p class="reading">Where the explorers cannot tell what the team meant, the question goes to the team as a decision on the rules desk.</p>`;
    }
    section.innerHTML = html;
  }

  async function load() {
    section.innerHTML = '<p class="reading">Loading…</p>';
    try {
      // The rules are extra: the tab still shows when they cannot be read.
      [data, rules] = await Promise.all([fetch(ATI_URL + '/ati/ontology').then((r) => r.json()), fetch(ATI_URL + '/ati/rules').then((r) => (r.ok ? r.json() : null)).catch(() => null)]);
      paint();
    }
    catch { section.innerHTML = '<p class="reading">Could not reach Promotions &amp; Pricing.</p>'; }
  }

  async function answer(q, body, busy) {
    busy.textContent = 'One moment…';
    try {
      const r = await post('/ati/ontology/answer', { question_id: q.id, key: teamOk ? key : undefined, ...body });
      if (r.mode === 'team') { delete chats[q.id]; await load(); return; }
      // A yes or a no now takes two named people, on the rules desk.
      if (r.mode === 'desk') { busy.textContent = ''; const a = Object.assign(document.createElement('a'), { href: r.desk, textContent: 'A yes or a no now takes two named people. Choose it on the rules desk.' }); busy.appendChild(a); return; }
      if (teamOk) { teamOk = false; key = ''; store.set('team-key', ''); busy.textContent = 'That is not the team key. You are back in the sandbox.'; setTimeout(paint, 2500); return; }
      mine[q.id] = { ...r.answer, ati: r.ati }; store.set('answers', mine); delete chats[q.id]; paint();
    } catch (e) { busy.textContent = e.message; }
  }

  async function talk(q, busy) {
    const chat = chats[q.id];
    busy.textContent = 'The AI is reading what was observed…';
    try {
      const r = await post('/ati/ontology/talk', { question_id: q.id, messages: chat.messages });
      chat.messages.push({ who: 'ai', text: r.say });
      chat.proposal = r.proposal; chat.more = false;
      paint();
    } catch (e) { busy.textContent = e.message; }
  }

  section.addEventListener('click', async (event) => {
    const act = event.target.dataset?.act;
    if (!act) return;
    if (act === 'key') {
      const value = section.querySelector('[data-key]').value.trim();
      const msg = section.querySelector('[data-keymsg]');
      // The key is checked by the server when the first answer is sent; here it is only remembered.
      if (value.length < 8) { msg.textContent = 'That does not look like the team key.'; return; }
      key = value; teamOk = true; store.set('team-key', key); paint(); return;
    }
    if (act === 'rule-ask') return askRule();
    const box = event.target.closest('.q');
    const q = data.draft.questions.find((x) => x.id === box.dataset.q);
    const busy = box.querySelector('[data-busy]') ?? box;
    if (act === 'yes' || act === 'no') return answer(q, { value: act }, busy);
    if (act === 'clear') { delete mine[q.id]; store.set('answers', mine); return paint(); }
    if (act === 'talk') { chats[q.id] = { messages: [], proposal: null }; paint(); return talk(q, section.querySelector(`.q[data-q="${q.id}"] [data-busy]`)); }
    if (act === 'more') { chats[q.id].more = true; return paint(); }
    if (act === 'approve') { const p = chats[q.id].proposal; return answer(q, { value: 'wording', letter: p.letter, intent: p.intent, matches_today: p.matches_today }, busy); }
    if (act === 'say') {
      const input = box.querySelector('[data-say]');
      const text = input.value.trim();
      if (!text) return;
      chats[q.id].messages.push({ who: 'you', text }); chats[q.id].proposal = null;
      paint();
      return talk(q, section.querySelector(`.q[data-q="${q.id}"] [data-busy]`));
    }
  });
  section.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && event.target.matches('[data-say]')) event.target.closest('.row').querySelector('[data-act="say"]').click();
    if (event.key === 'Enter' && event.target.matches('[data-rule-ask]')) askRule();
  });

  function show() {
    for (const id of ['tab-req', 'tab-health']) $(id).setAttribute('aria-pressed', 'false');
    button.setAttribute('aria-pressed', 'true');
    $('cases').hidden = true; document.querySelector('main').hidden = true; document.querySelector('section.contract').hidden = true; $('health').hidden = true;
    section.hidden = false;
    teamOk = !!key;
    load();
  }
  if (!STANDALONE) {
    button.onclick = show;
    for (const id of ['tab-req', 'tab-health']) $(id).addEventListener('click', () => { section.hidden = true; button.setAttribute('aria-pressed', 'false'); });
  }
  // A link from the mail carries the visitor's key, and what they typed before: #myagent=<key>&d=<id>.
  // Keep them in this browser and take them out of the address.
  const linkKey = /^#myagent=([A-Za-z0-9]{12})(?:&d=([A-Za-z0-9]{12}))?$/.exec(location.hash);
  if (linkKey) { store.set('agent-key', linkKey[1]); if (linkKey[2]) store.set('agent-draft-id', linkKey[2]); try { history.replaceState(null, '', location.pathname + location.search + '#myagent'); } catch { location.hash = '#myagent'; } }
  if (!STANDALONE && !['#health', '#requests', '#agents', '#dashboard', '#myagent'].includes(location.hash)) show();

  // ---- Two more tabs: the client agents, and the dashboarding agent ---------------------------------
  document.head.appendChild(Object.assign(document.createElement('style'), { textContent: `
.extra .who{display:flex;gap:8px;align-items:baseline;flex-wrap:wrap}.extra .who small{color:var(--mute);font-size:12px}
.extra .act{border-top:1px dashed var(--line);padding:7px 0;font-size:13px}.extra .act:first-of-type{border-top:0}
.extra .act time{font:11px var(--mono);color:var(--mute);margin-right:6px}
.extra .act span{display:block;color:var(--mute);font-size:12px;margin-top:2px}
.extra .act span.saw{color:var(--ink);border-left:3px solid var(--per);padding-left:8px;margin-top:4px}
.extra .syn{display:inline-block;font:11px var(--mono);letter-spacing:.06em;padding:2px 8px;border-radius:999px;border:1px solid var(--per);color:var(--per)}
.extra .ask{display:flex;gap:8px;flex-wrap:wrap;margin:10px 0 4px}
.extra .ask input{font:inherit;color:var(--ink);background:var(--bg);border:1px solid var(--line);border-radius:6px;padding:7px 9px;flex:1;min-width:14rem}
.extra .tiles{display:grid;grid-template-columns:repeat(auto-fit,minmax(9.5rem,1fr));gap:8px;margin:12px 0}
.extra .tile{border:1px solid var(--line);border-radius:8px;padding:10px 12px;background:var(--card)}
.extra .tile b{display:block;font-size:1.5rem;line-height:1.2}.extra .tile span{font-size:12px;color:var(--mute)}
.extra .bar{display:grid;grid-template-columns:minmax(6rem,11rem) 1fr 2.5rem;gap:8px;align-items:center;font-size:12px;margin:4px 0}
.extra .bar i{display:block;height:10px;border-radius:3px;background:var(--acc);min-width:2px}
.extra .bar em{font-style:normal;text-align:right;font-family:var(--mono)}
.extra .attn{border-left:4px solid var(--per);background:var(--soft);border-radius:6px;padding:8px 12px;font-size:13px;margin:10px 0}
.extra .attn li{margin:3px 0}.extra .attn ul{margin:0;padding-left:18px}
.extra li small{display:block;color:var(--mute);font-size:12px}.extra li{margin:5px 0;font-size:13px}.extra ul{margin:0;padding-left:18px}` }));
  const extras = [];
  const clock = (iso) => new Date(iso).toLocaleString('en-GB', { timeZone: 'Europe/Amsterdam', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  function addTab(id, label, open) {
    // Alone on a page, only the visitor's own agent is drawn, straight into its element.
    if (STANDALONE) { if (id === 'myagent') open(AGENT_HOST); return { chip: { click() {} }, panel: AGENT_HOST }; }
    const chip = Object.assign(document.createElement('button'), { className: 'chip', id: 'tab-' + id, textContent: label });
    chip.setAttribute('aria-pressed', 'false');
    document.querySelector('.tabs').appendChild(chip);
    const panel = Object.assign(document.createElement('section'), { className: 'health extra', id, hidden: true });
    document.querySelector('footer').before(panel);
    const tab = { chip, panel };
    extras.push(tab);
    chip.onclick = () => {
      for (const other of document.querySelectorAll('.tabs .chip')) other.setAttribute('aria-pressed', other === chip ? 'true' : 'false');
      $('cases').hidden = true; document.querySelector('main').hidden = true; document.querySelector('section.contract').hidden = true; $('health').hidden = true; section.hidden = true;
      for (const other of extras) other.panel.hidden = other !== tab;
      history.replaceState(null, '', '#' + id);
      open(panel);
    };
    return tab;
  }
  // Leaving for one of the first three tabs hides these two.
  if (!STANDALONE) for (const first of ['tab-req', 'tab-health', 'tab-onto']) $(first).addEventListener('click', () => { for (const tab of extras) { tab.panel.hidden = true; tab.chip.setAttribute('aria-pressed', 'false'); } });

  const agentsTab = addTab('agents', 'Agents', async (panel) => {
    const intro = `<div class="intro" style="padding:0 0 14px"><p>Three client agents keep this pilot busy, once an hour. Each represents someone, a customer or a team, and has a charter anyone can read: what it is for, and the limits that code holds for it. A model chooses what to do; code carries it out with the rights of the one represented. This follows the <a href="https://claint.be/" target="_blank" rel="noopener">Claint</a> pattern: the agent is a gatekeeper for the one it represents, not a sales bot. <span class="syn">synthetic, not real demand</span></p></div>`;
    panel.innerHTML = intro + '<p class="reading">Loading…</p>';
    try {
      const { agents, log } = await (await fetch(ATI_URL + '/ati/clients')).json();
      panel.innerHTML = intro + '<div class="hgrid">' + agents.map((a) => {
        const mine = log.filter((e) => e.agent === a.id).slice(0, 6);
        return `<div class="panel"><h2 class="who">${esc(a.name)}<small>${esc(a.represents)}</small></h2><p class="reading" style="margin:0 0 6px"><a href="${esc(a.charter_url)}" target="_blank" rel="noopener">Read ${esc(a.name)}'s charter</a></p>` +
          (mine.length ? mine.map((e) => `<div class="act"><time>${esc(clock(e.at))}</time>${esc(e.did)}${e.answer ? `<span>Answer: ${esc(e.answer)}</span>` : ''}${e.why ? `<span>Why: ${esc(e.why)}</span>` : ''}${e.error ? `<span>${esc(e.error)}</span>` : ''}${(e.noticed ?? []).map((n) => `<span class="saw">Noticed: ${esc(n)}</span>`).join('')}</div>`).join('') : '<p class="reading">Has not acted yet.</p>') + '</div>';
      }).join('') + '</div>';
    } catch { panel.innerHTML = intro + '<p class="reading">Could not reach Promotions &amp; Pricing.</p>'; }
  });

  let dashTeam = null, dashTeams = null;
  const dashTab = addTab('dashboard', 'Dashboard', async (panel) => {
    const intro = `<div class="intro" style="padding:0 0 14px"><p>A dashboarding agent makes this dashboard on the fly, for one team at a time. Code works out every number from what the pilot itself recorded; the agent decides what this team should look at now, and what needs attention. It cannot write a number itself. A team sees only what is its own. You can also ask it a question.</p></div>`;
    const draw = (body) => {
      panel.innerHTML = intro + `<div class="scen" style="padding:0">${(dashTeams ?? []).map((t) => `<button class="chip" data-team="${esc(t.id)}" aria-pressed="${t.id === dashTeam}">${esc(t.label)}</button>`).join('')}</div>
        <div class="ask"><input data-q maxlength="200" placeholder="Ask the dashboarding agent, for example: what is waiting for us?" aria-label="Question for the dashboarding agent"><button class="chip" data-ask>Ask</button></div>` + body;
    };
    const load = async (question) => {
      draw('<p class="reading">The dashboarding agent is looking at the numbers…</p>');
      try {
        const r = await fetch(ATI_URL + '/ati/dashboard', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ team: dashTeam, question }) });
        const v = await r.json();
        if (!r.ok) return draw(`<p class="reading">${esc(v.error ?? 'The dashboard could not be made.')}</p>`);
        const max = (points) => Math.max(1, ...points.map((p) => p.value));
        draw(`<div class="panel"><h2>${esc(v.title)}<small>made by ${esc(v.by)} · ${esc(clock(v.made_at))}${v.fresh ? '' : ' · unchanged since'}</small></h2>
          ${v.question ? `<p class="reading" style="margin:0 0 6px">Asked: ${esc(v.question)}</p>` : ''}${v.note ? `<p class="reading">${esc(v.note)}</p>` : ''}${v.cannot_answer ? `<p class="reading">${esc(v.cannot_answer)}</p>` : ''}
          ${v.reading ? `<p style="font-size:14px;max-width:70ch;margin:6px 0">${esc(v.reading)}</p>` : ''}
          ${v.attention.length ? `<div class="attn"><b>Needs attention</b><ul>${v.attention.map((a) => `<li>${esc(a)}</li>`).join('')}</ul></div>` : ''}
          <div class="tiles">${v.tiles.map((t) => `<div class="tile" title="${esc(t.about)}"><b>${esc(t.value)}${t.unit === '%' ? '%' : ''}</b><span>${esc(t.label)}${t.unit && t.unit !== '%' ? ' (' + esc(t.unit) + ')' : ''}</span></div>`).join('')}</div></div>
          <div class="hgrid">${v.charts.map((c) => `<div class="panel"><h3 style="font:700 .95rem/1.3 var(--sans);margin:0 0 8px">${esc(c.label)}</h3>${c.points.map((p) => `<div class="bar"><span>${esc(p.label)}</span><i style="width:${Math.round((p.value / max(c.points)) * 100)}%"></i><em>${esc(p.value)}</em></div>`).join('')}<p class="reading" style="margin:6px 0 0">${esc(c.about)}</p></div>`).join('')}
          ${v.lists.map((l) => `<div class="panel"><h3 style="font:700 .95rem/1.3 var(--sans);margin:0 0 8px">${esc(l.label)}</h3><ul>${l.items.map((i) => `<li>${esc(i.text)}${i.note ? `<small>${esc(i.note)}</small>` : ''}</li>`).join('')}</ul></div>`).join('')}</div>
          <p class="reading">Every number comes from ${esc(v.made_from)}. ${esc(v.numbers_in_catalogue)} numbers were available to choose from. Requests by the QA agent are never counted; requests by client agents are counted and labelled as synthetic.</p>`);
      } catch { draw('<p class="reading">Could not reach Promotions &amp; Pricing.</p>'); }
    };
    if (!panel.dataset.wired) {
      panel.dataset.wired = '1';
      panel.addEventListener('click', (event) => {
        const team = event.target.closest('[data-team]');
        if (team) { dashTeam = team.dataset.team; return load(''); }
        if (event.target.closest('[data-ask]')) { const q = panel.querySelector('[data-q]').value.trim(); if (q) load(q); }
      });
      panel.addEventListener('keydown', (event) => { if (event.key === 'Enter' && event.target.matches('[data-q]')) panel.querySelector('[data-ask]').click(); });
    }
    if (!dashTeams) {
      try { dashTeams = (await (await fetch(ATI_URL + '/ati/dashboard/teams')).json()).teams; dashTeam = dashTeams[0]?.id ?? null; }
      catch { panel.innerHTML = intro + '<p class="reading">Could not reach Promotions &amp; Pricing.</p>'; return; }
    }
    load('');
  });
  // ---- Your own agent: a visitor picks whom it represents and talks to it ----------------------------
  // Only there when the server offers it. Everything the agent did is shown under its answer.
  fetch(ATI_URL + '/ati/agent').then((r) => (r.ok ? r.json() : null)).catch(() => null).then((offer) => {
    if (!offer?.roles?.length) return;
    // A page that has the agent elsewhere links to it instead of drawing it as a tab.
    if (!STANDALONE && document.body.dataset.agentPage) {
      document.querySelector('.tabs').appendChild(Object.assign(document.createElement('a'), { className: 'chip', href: document.body.dataset.agentPage, textContent: 'Your own agent \u2192' }));
      return;
    }
    document.head.appendChild(Object.assign(document.createElement('style'), { textContent: `
.tabs{flex-wrap:wrap}
.mine .roles{display:flex;gap:8px;flex-wrap:wrap;margin:0 0 12px}
.mine .talk{border:1px solid var(--line);border-radius:8px;background:var(--card);padding:12px;min-height:6rem}
.mine .m{margin:8px 0;max-width:68ch;font-size:14px}.mine .m.you{margin-left:auto;text-align:right;color:var(--mute)}
.mine .m i{font-style:normal;font:11px var(--mono);color:var(--mute);display:block}
.mine details{margin-top:6px;font-size:13px;border-left:3px solid var(--line);padding-left:10px}
.mine summary{cursor:pointer;color:var(--mute)}
.mine .side{margin:8px 0}.mine .side b{font-weight:650}
.mine .side table{border-collapse:collapse;margin-top:4px}.mine .side td{padding:1px 10px 1px 0;font-size:12px;vertical-align:top}.mine .side td:last-child{font-family:var(--mono);text-align:right}
.mine .note{border:1px dashed var(--acc);border-radius:8px;padding:8px 10px;margin-top:6px}
.mine .ask{display:flex;gap:8px;flex-wrap:wrap;margin-top:10px}
.mine .ask input,.mine .ask textarea{font:inherit;color:var(--ink);background:var(--bg);border:1px solid var(--line);border-radius:6px;padding:8px 10px;flex:1 1 16rem;min-width:0}
.mine .ask textarea{resize:none;overflow:hidden;line-height:normal;white-space:nowrap}
.mine .who{border-left:3px solid var(--acc);padding:2px 0 2px 12px;margin:0 0 12px;font-size:14px;max-width:68ch}
.mine .who p{margin:0 0 6px}.mine .who .can{color:var(--mute)}
.mine .who .ask{margin:8px 0}
.mine .inbox{border:1px solid var(--line);border-radius:8px;background:var(--card);padding:10px 12px;margin:0 0 12px;font-size:14px;max-width:68ch}
.mine .inbox .h{border-top:1px solid var(--line);padding:8px 0 4px;margin-top:8px}.mine .inbox .h:first-of-type{border-top:0;margin-top:4px;padding-top:0}
.mine .inbox .st{font:11px var(--mono);color:var(--mute)}
.mine .picks{margin-top:8px;gap:6px}
.mine .gate{border:1px solid var(--line);border-radius:8px;background:var(--card);padding:14px;max-width:40rem}
.mine .gate p{margin:0 0 10px;font-size:14px}.mine .gate .hp{position:absolute;left:-9999px}` }));
    const VERDICT = { accept: 'can do this', questions: 'needs to know more', people: 'leaves it to people', refused: 'said no', escalate: 'cannot do this today' };
    const pct = (p) => (typeof p === 'number' ? Math.round(p * 100) + '%' : '–');
    let role = offer.roles[0], messages = [], busy = false;
    // With access by e-mail, a visitor needs the key from their mail before the agent answers.
    const byMail = offer.access === 'email';
    let agentKey = byMail ? store.get('agent-key', '') : '';
    let gateNote = '', left = null, askingMail = false;
    // "Your own role": the visitor types who they want to be; the server reads it and says how.
    const OWN = { id: 'typed', label: 'Your own role' };
    let own = null, ownNote = '', asked = null;
    // What this visitor's agents handed to another team, and what waits for the team they now play.
    let handovers = [];
    const offer_ = (u) => (u?.percentage != null ? `${u.percentage}% off for ${u.audience === 'Members' ? 'members' : 'everyone'}${u.period?.starts_at ? `, ${String(u.period.starts_at).slice(0, 10)} to ${String(u.period.ends_at).slice(0, 10)}` : ''}` : '');

    // The agent's words are shown as text. Only the address of a request's own trail on this service becomes a link.
    const withTrail = (text) => esc(text).replace(/https:\/\/[\w.-]+\/ati\/ref\/H-[0-9A-F]{6}(?![\w-])/g, (url) => `<a href="${url}" target="_blank" rel="noopener">${url}</a>`);

    // The tickets of a change request, once they are on the boards: each key a link to its ticket.
    const boards = (r) => {
      const on = (r.boards ?? []).filter((p) => /^[A-Z][A-Z0-9]{1,9}-\d{1,9}$/.test(p.ticket ?? '') && /^https:\/\/[\w.-]+\/browse\/[A-Z0-9-]+$/.test(p.url ?? ''));
      return on.length ? `<br><b>On the board${on.length > 1 ? 's' : ''}:</b> ${on.map((p) => `<a href="${esc(p.url)}" target="_blank" rel="noopener">${esc(p.ticket)}</a> (${esc(p.team)})${/^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/\d+$/.test(p.pull_request ?? '') ? `, with its <a href="${esc(p.pull_request)}" target="_blank" rel="noopener">draft pull request</a>` : ''}`).join(' and ')}.` : '';
    };

    // One of your own agent's two checks: its questions in plain words, how sure the check was of a yes, and what followed.
    const gate = (g, title, stopped) => (g?.questions ? `<div class="side"><b>${title}</b> <span class="reading">(${esc(g.source ?? '')})</span><table>${Object.entries(g.questions).map(([id, q]) => `<tr><td>${esc(q)}</td><td>${pct(g.answers?.[id])}</td></tr>`).join('')}</table>${g.mode !== 'on' ? 'This check only watches here. It stops nothing.' : g.would === 'held' ? `<b>${stopped}</b>` : g.would === 'caution' ? 'The check was not sure. It let this through.' : 'The check found nothing.'}</div>` : '');
    const stoppedBy = (g) => g?.mode === 'on' && g.would === 'held';

    function detail(r) {
      if (!r.request) return '';
      // "Asked" is only what went to a service or to the developer agent. What stayed here is said to be not sent.
      const sent = r.sent ?? (!!r.front_door || !!r.routed?.change_request);
      const parts = [`<div class="side"><b>${sent ? 'What I asked in your name' : 'What I wanted to ask (not sent)'}</b><br>${esc(r.request)}</div>`];
      if (r.added) parts.push(`<div class="side"><b>Held by code</b><br>The request had ${esc([...(r.added.numbers ?? []), ...(r.added.brands ?? [])].join(', '))} in it, which you did not say. Nothing was sent.</div>`);
      parts.push(gate(r.client_gate?.out, 'Check before sending', 'This check stopped it. Nothing was sent.'));
      if (r.lint) parts.push(`<div class="side"><b>Check on your side</b> <span class="reading">(${esc(r.lint.source)})</span><table>${Object.entries(r.lint.questions).map(([id, q]) => `<tr><td>${esc(q)}</td><td>${pct(r.lint.answers[id])}</td></tr>`).join('')}</table>${r.routed?.hold ? 'Code held it: nothing was sent.' : r.routed?.change_request ? 'Code sent it to the developer agent, as a change request.' : r.routed?.label ? (r.routed.front_door === false ? `It is for ${esc(r.routed.label)}, which has no agent yet. Nothing was sent.` : `Code sent it to: ${esc(r.routed.label)}.`) : ''}</div>`);
      // A change request: the developer agent works out which team has to change what. The trail shows it as it happens.
      if (r.routed?.change_request) parts.push(`<div class="note"><b>Change request ${esc(r.routed.ref ?? '')}</b><br>The developer agent reads the system as it is now and works out where the change has to happen: in the shop's data, in the shop front's code, or in both. Each team gets its own ticket. Nothing changes until that team says yes.${/^https:\/\/[\w.-]+\/ati\/ref\/H-[0-9A-F]{6}(\?k=[\w-]+)?$/.test(r.routed.trail ?? '') ? `<br><a href="${esc(r.routed.trail)}" target="_blank" rel="noopener">Follow it step by step</a> (it takes a few minutes to get onto the boards).` : ''}${boards(r)}</div>`);
      const f = r.front_door;
      if (f) {
        parts.push(`<div class="side"><b>Promotions &amp; Pricing's own check</b><br>Promotions &amp; Pricing ${esc(VERDICT[f.verdict] ?? f.verdict)}.${f.reason ? ' ' + esc(f.reason) : ''}${f.plan?.length ? `<br>${f.proposal ? 'It would take' : 'Plan'}: ${f.plan.map((c) => `<code>${esc(c.method)} ${esc(c.path)}</code>`).join(', ')}` : ''}${f.summary ? '<br>' + esc(f.summary) : ''}${f.needs_confirmation ? `<div class="row" style="margin-top:6px"><button class="btn pri" data-confirm="${esc(f.id)}">Confirm, and carry it out</button></div>` : ''}</div>`);
      }
      parts.push(gate(r.client_gate?.back, 'Check on the answer', 'This check stopped the answer. I did not pass it on.'));
      const n = r.feasibility;
      if (n) parts.push(`<div class="note"><b>Feasibility note for the team</b><br>${esc(n.summary)}<br>Way: ${esc(n.way_means)}.${n.size ? ' Size: ' + esc(n.size) + '.' : ''}<br>${esc(n.why)}${n.touches?.length ? '<br>Confirmed rules it touches: ' + n.touches.map(esc).join(', ') : ''}${n.needs?.length ? '<br>Needs first: ' + n.needs.map(esc).join('; ') : ''}<br><span class="reading">${esc(n.note)}</span>${r.ticket ? `<br>${r.ticket.created ? 'On the team\'s board as <b>' + esc(r.ticket.key) + '</b>.' : 'Not on a board: ' + esc(r.ticket.why)}` : ''}</div>`);
      if (r.handover) parts.push(`<div class="note"><b>Handed to ${esc(r.handover.to_label)}'s agent</b><br>${r.handover.state === 'waiting' ? `It prepared ${esc(offer_(r.handover.understood) || 'a plan')} and it waits in that team's inbox. Switch to ${esc(r.handover.to_label)} to confirm or decline it.` : `Its answer: ${esc(VERDICT[r.handover.verdict] ?? r.handover.verdict)}.${r.handover.reason ? ' ' + esc(r.handover.reason) : ''}`}</div>`);
      if (f?.proposal && r.ticket) parts.push(`<div class="note"><b>Proposal for the team</b><br>${r.ticket.created ? 'On the team\'s board as <b>' + esc(r.ticket.key) + '</b>.' : 'Not on a board: ' + esc(r.ticket.why)}</div>`);
      // Open where there is something to do or to know at once: a plan to confirm, a note, a proposal, or a check that stopped it.
      return `<details${f?.needs_confirmation || n || f?.proposal || r.routed?.change_request || r.added || stoppedBy(r.client_gate?.out) || stoppedBy(r.client_gate?.back) ? ' open' : ''}><summary>What happened</summary>${parts.join('')}</details>`;
    }

    const mine = addTab('myagent', 'Your agent', (panel) => {
      if (panel.dataset.ready) return;
      panel.dataset.ready = '1';
      panel.classList.add('mine');
      panel.innerHTML = `<div class="intro" style="padding:0 0 14px"><p>Here you get an agent of your own. Pick whom it represents, then tell it in your own words what you want. Your agent takes it to the service it is about, by name: today that is Promotions &amp; Pricing. Catalogue, Orders and Accounts have no agent yet.</p><p>There are two checks. On your side, typed questions decide which service the request is for and whether it is yours to ask. Then Promotions &amp; Pricing holds it to its team's rules, the same as for everyone. When something is another team's call, it goes to that team's agent and waits in that team's inbox for a person: switch role to see it from their side. No agent ever carries out a change by itself. When no service can do what you ask, your agent writes a feasibility note for the team: an AI assessment of this system, not a quote.</p></div>
<div data-chat><div class="roles" data-roles></div><div class="who" data-who></div><div class="inbox" data-inbox hidden></div><div data-room><div class="talk" data-talk></div>
<div class="ask"><textarea rows="1" autocomplete="off" data-1p-ignore data-lpignore="true" data-bwignore data-protonpass-ignore="true" data-form-type="other" spellcheck="true" data-say maxlength="500" placeholder="For example: give our members 10% off next weekend" aria-label="Your message to your agent"></textarea><button class="btn pri" data-send>Send</button><button class="btn" data-again>Start again</button></div><p data-seen style="margin:.45rem 0 0;font-size:.85rem;opacity:.8">What you ask here is shown with the other recent requests, without your name. Don’t type personal data or anything confidential.</p><p class="reading" data-busy></p></div><div class="gate" data-gate hidden></div><div data-asked></div></div>`;
      const el = (k) => panel.querySelector(`[data-${k}]`);
      // The agent is there to try at once. The e-mail address is asked for only when the visitor first sends.
      const gate = () => {
        const closed = offer.access === 'closed', need = closed || (byMail && !agentKey && askingMail);
        el('gate').hidden = !need; el('chat').hidden = closed;
        if (!need) return closed;
        if (closed) { el('gate').innerHTML = '<p>Your agent is not open to visitors yet.</p>'; return true; }
        if (!el('gate').dataset.drawn) {
          el('gate').dataset.drawn = '1';
          el('gate').innerHTML = `<p><b>To send this, first your e-mail address.</b> You get a mail with a link. Open it on this device, and what you typed is back here, ready to send. That keeps the agent for people, not for bots.</p>
<p>One link a day per address. It works for 24 hours and ${esc(String(offer.messages ?? 30))} messages. I may mail you once afterwards to ask how it went. <a href="/privacy">What happens with your address</a></p>
<div class="ask"><label class="hp">Website <input data-website tabindex="-1" autocomplete="off"></label><input data-email type="email" maxlength="254" autocomplete="email" placeholder="you@company.com" aria-label="Your e-mail address"><button class="btn pri" data-getlink>Mail me the link</button></div><p class="reading" data-gatenote role="status"></p>`;
          el('email').addEventListener('keydown', (event) => { if (event.key === 'Enter') ask(); });
        }
        el('gatenote').textContent = gateNote;
        return true;
      };
      const ask = async () => {
        const email = el('email').value.trim();
        if (!email || busy) return;
        busy = true; el('getlink').disabled = true; gateNote = 'Sending…'; gate();
        try { await post('/ati/agent/access', { email, website: el('website').value, draft: store.get('agent-draft', null) }); gateNote = 'Sent. Open the link in the mail on this device. If you already asked today, use the link in the mail you have.'; el('email').value = ''; }
        catch (e) { gateNote = e.message; }
        busy = false; el('getlink').disabled = false; gate();
      };
      const draw = () => {
        if (gate()) return;
        const picking = role.id === 'typed';
        const chips = [...offer.roles, ...(offer.own_role ? [OWN] : [])];
        el('roles').innerHTML = chips.map((x) => `<button class="chip" data-role="${esc(x.id)}" aria-pressed="${x.id === role.id}">${esc(x.label)}</button>`).join('');
        // Who this is: a description for a preset, or the typed role and how the system reads it.
        if (!picking) el('who').innerHTML = `<p>${esc(role.about ?? '')}</p><p class="can">${esc(role.can ?? '')}</p>`;
        else if (!own) {
          if (!el('who').querySelector('[data-ownrole]')) {
            el('who').innerHTML = `<p>Type who you want to be: a job, a team or a kind of party. Any role can be played. Typed questions read it, and you see how before you start.</p>
<div class="ask"><textarea rows="1" autocomplete="off" data-1p-ignore data-lpignore="true" data-bwignore data-protonpass-ignore="true" data-form-type="other" data-ownrole maxlength="60" placeholder="For example: store manager" aria-label="The role you want to play"></textarea><button class="btn pri" data-play>Play this role</button></div><p class="reading" data-ownnote role="status"></p>`;
            el('ownrole').addEventListener('keydown', (event) => { if (event.key === 'Enter') { event.preventDefault(); play(); } });
          }
          el('ownnote').textContent = ownNote;
        } else el('who').innerHTML = `<p><b>${esc(own.text)}</b> · closest to ${esc(own.nearest)} · looks with the rights of ${esc(own.borrows)}</p><p>${esc(own.feedback)}</p>${own.assessment ? `<details><summary>How the role was read</summary><div class="side"><span class="reading">(${esc(own.assessment.source)})</span><table>${Object.entries(own.assessment.questions).map(([id, q]) => `<tr><td>${esc(q)}</td><td>${pct(own.assessment.answers[id])}</td></tr>`).join('')}</table></div></details>` : ''}<div class="row" style="margin-top:6px"><button class="btn" data-otherrole>Play another role</button></div>`;
        const speaker = picking ? own : role;
        // The inbox of the team now played, and what this team handed to others.
        const mine = handovers.filter((h) => h.to === role.id), sent = handovers.filter((h) => h.from === role.label);
        el('inbox').hidden = !(mine.length || sent.length);
        el('inbox').innerHTML = (mine.length ? `<b>Inbox of ${esc(role.label)}</b>` + mine.map((h) => `<div class="h"><span class="st">from ${esc(h.from)}'s agent · ${esc(h.state)}</span><br>"${esc(h.request)}"${offer_(h.understood) ? `<br>Your agent prepared: ${esc(offer_(h.understood))}.` : ''}${h.state === 'waiting' ? `<div class="row" style="margin-top:6px"><button class="btn pri" data-yes="${esc(h.id)}">Confirm, and carry it out</button><button class="btn" data-no="${esc(h.id)}">Decline</button></div>` : h.outcome ? `<br>${esc(h.outcome)}` : ''}</div>`).join('') : '')
          + (sent.length ? `<b>Handed to another team</b>` + sent.map((h) => `<div class="h"><span class="st">to ${esc(h.to_label)}'s agent · ${esc(h.state === 'answered' ? 'answered, nothing waits' : h.state)}</span><br>"${esc(h.request)}"${h.outcome ? `<br>${esc(h.outcome)}` : ''}</div>`).join('') : '');
        el('room').hidden = !speaker;
        if (!speaker) return;
        el('say').placeholder = 'For example: ' + (speaker.example ?? 'which promotions are running right now?');
        el('talk').innerHTML = messages.length
          ? messages.map((m, n) => `<div class="m ${m.who}"><i>${m.who === 'you' ? 'You, as ' + esc(speaker.label) : 'Your agent'}</i>${m.who === 'you' ? esc(m.text) : withTrail(m.text)}${m.r ? detail(m.r) : ''}${m.done ? `<div class="side">${esc(m.done)}</div>` : ''}${m.r?.front_door?.with_person ? `<div class="side">A person on the team got a mail about this. ${m.outcome ? esc(m.outcome) : `<button data-outcome="${esc(m.r.front_door.id)}">What became of it?</button>`}</div>` : ''}${m.r?.choices && n === messages.length - 1 ? `<div class="row picks" role="group" aria-label="Which service is this for?">${m.r.choices.map((c) => `<button class="chip" data-pick="${esc(c.id)}" data-label="${esc(c.label)}">${esc(c.label)}${c.agent === false ? ' <span class="reading">(no agent yet)</span>' : ''}</button>`).join('')}</div>` : ''}</div>`).join('')
          : `<p class="reading" style="margin:0">Your agent represents: ${esc(speaker.label)}. Nothing has been said yet.</p>`;
        el('talk').lastElementChild?.scrollIntoView({ block: 'nearest' });
      };
      const loadInbox = async () => {
        if (byMail && !agentKey) return;
        try { handovers = (await post('/ati/agent/inbox', agentKey ? { key: agentKey } : {})).handovers ?? []; draw(); } catch { /* the inbox is an extra; the conversation goes on without it */ }
      };
      const decide = async (id, yes, button) => {
        button.disabled = true; button.textContent = yes ? 'Calling the API…' : 'Declining…';
        try { handovers = (await post('/ati/agent/inbox/decide', { id, yes, ...(agentKey ? { key: agentKey } : {}) })).handovers ?? []; }
        catch (e) { const h = handovers.find((x) => x.id === id); if (h) h.outcome = e.message; }
        draw();
      };
      // Without a key yet: keep what was typed in this browser, and ask for the address.
      const needKey = (draft) => {
        if (!byMail || agentKey) return false;
        store.set('agent-draft', draft); askingMail = true; gateNote = ''; draw();
        el('email')?.focus();
        return true;
      };
      const play = async () => {
        const text = el('ownrole').value.trim();
        if (!text || busy) return;
        if (needKey({ role: 'typed', own: text })) return;
        busy = true; el('play').disabled = true; ownNote = 'Reading the role…'; draw();
        try { const r = await post('/ati/agent/role', { role: text, ...(agentKey ? { key: agentKey } : {}) }); own = { ...r.role, assessment: r.assessment }; ownNote = ''; messages = []; }
        catch (e) {
          if (e.access === 'needed') { agentKey = ''; store.set('agent-key', ''); askingMail = true; gateNote = e.message; }
          else ownNote = e.message;
        }
        busy = false; draw(); const again = el('play'); if (again) again.disabled = false;
      };
      // For the team only (with the team's key in this browser): which roles visitors typed.
      const showAsked = async () => {
        if (!key || asked) return;
        try { asked = await post('/ati/agent/asked', { key }); } catch { return; }
        el('asked').innerHTML = `<details style="margin-top:14px"><summary>Roles visitors typed (team only): ${asked.total}</summary>${asked.roles.length ? `<table>${asked.roles.map((x) => `<tr><td>${esc(x.role)}</td><td>${x.times}×</td><td>${esc(x.reading)}</td><td>${esc(when(x.last))}</td></tr>`).join('')}</table>` : '<p class="reading">None yet.</p>'}</details>` + (asked.unplaced ? `<details style="margin-top:8px"><summary>Asked, but no service for it (team only): ${asked.unplaced.total}</summary>${asked.unplaced.total ? `<table>${asked.unplaced.themes.map((x) => `<tr><td><b>${esc(x.theme)}</b></td><td>${x.times}×</td></tr>`).join('')}</table><table>${asked.unplaced.recent.map((x) => `<tr><td>${esc(x.request)}</td><td>${esc(x.as)}</td><td>${esc(x.product_label ?? (x.kind === 'none' ? 'none' : 'unclear'))}</td><td>${esc(when(x.at))}</td></tr>`).join('')}</table>` : '<p class="reading">None yet.</p>'}</details>` : '') + (asked.recommendations ? `<details style="margin-top:8px"><summary>Recommendations by the assessing agent (team only): ${asked.recommendations.length}</summary>${asked.recommendations.length ? `<table>${asked.recommendations.map((x) => `<tr><td><b>${esc(x.title)}</b></td><td>${esc(x.ticket)}</td><td>${x.requests + (x.later ?? 0)} requests</td><td>${esc(when(x.at))}</td></tr>`).join('')}</table>` : '<p class="reading">None yet. One is written when three ask for the same thing.</p>'}</details>` : '');
      };
      // `pick` is set when the visitor chose the product themselves from the choices under an answer.
      const send = async (pick = null) => {
        const text = pick ? pick.label : el('say').value.trim();
        if (!text || busy) return;
        if (!pick && needKey({ role: role.id, text })) return;
        busy = true; el('send').disabled = true; if (!pick) el('say').value = '';
        // A choice is shown in the conversation but is not sent as something the visitor said.
        messages.push({ who: 'you', text: pick ? 'It is for: ' + pick.label : text, ...(pick ? { local: true } : {}) }); draw(); el('busy').textContent = 'Your agent is working…';
        try {
          // With a choice, the conversation is sent as it stood when the visitor last spoke: the agent's question about the product is not part of it.
          let said = messages.filter((m) => !m.local);
          if (pick) said = said.slice(0, said.map((m) => m.who).lastIndexOf('you') + 1);
          const r = await post('/ati/agent/talk', { role: role.id, messages: said.slice(-12).map((m) => ({ who: m.who, text: m.text })), ...(pick ? { product: pick.id } : {}), ...(agentKey ? { key: agentKey } : {}) });
          messages.push({ who: 'agent', text: r.say || '…', r });
          // A change request gets its tickets a little later: look again until they are on the boards, then show them.
          if (r.routed?.change_request && /^H-[0-9A-F]{6}$/.test(r.routed.ref ?? '')) {
            let tries = 0;
            const look = async () => {
              try {
                const t = await (await fetch(ATI_URL + '/ati/ref/' + r.routed.ref + (/\?k=[\w-]+$/.exec(r.routed.trail ?? '') ?? [''])[0])).json();
                const on = (t.parts ?? []).filter((p) => p.ticket);
                if (JSON.stringify(on) !== JSON.stringify(r.boards ?? [])) { r.boards = on; draw(); }
                // Done when the tickets are there, and the draft pull request of the one that gets one.
                if (!['reading', 'landed'].includes(t.state) && !on.some((p) => p.draft && !p.pull_request)) return;
              } catch { /* look again */ }
              if (++tries < 60) setTimeout(look, 5000);
            };
            setTimeout(look, 5000);
          }
          if (typeof r.messages_left === 'number') left = r.messages_left;
          if (r.handover) { handovers = [r.handover, ...handovers.filter((h) => h.id !== r.handover.id)]; }
        } catch (e) {
          // The link is not good any more: forget it and ask for the address again. What was typed is not lost.
          if (e.access === 'needed') { agentKey = ''; store.set('agent-key', ''); askingMail = true; gateNote = e.message; el('say').value = messages.pop()?.text ?? text; }
          // The server restarted and forgot the typed role: ask for it again, keep what was typed.
          else if (e.status === 409) { own = null; ownNote = e.message; el('say').value = messages.pop()?.text ?? text; }
          else messages.push({ who: 'agent', text: e.message });
        }
        busy = false; el('send').disabled = false; el('busy').textContent = left !== null && left <= 5 ? `${left} message${left === 1 ? '' : 's'} left on this link.` : ''; draw(); if (!el('chat').hidden) el('say').focus();
      };
      panel.addEventListener('click', async (event) => {
        const t = event.target;
        if (t.matches('[data-send]')) send();
        if (t.matches('[data-getlink]')) ask();
        if (t.matches('[data-again]')) { messages = []; draw(); }
        if (t.matches('[data-role]')) { role = t.dataset.role === 'typed' ? OWN : offer.roles.find((x) => x.id === t.dataset.role) ?? role; messages = []; el('who').innerHTML = ''; draw(); }
        if (t.matches('[data-play]')) play();
        const pickBtn = t.closest('[data-pick]');
        if (pickBtn) send({ id: pickBtn.dataset.pick, label: pickBtn.dataset.label });
        if (t.matches('[data-yes]')) decide(t.dataset.yes, true, t);
        if (t.matches('[data-no]')) decide(t.dataset.no, false, t);
        if (t.matches('[data-otherrole]')) { own = null; ownNote = ''; messages = []; el('who').innerHTML = ''; draw(); }
        if (t.matches('[data-outcome]')) {
          const m = messages.find((x) => x.r?.front_door?.id === t.dataset.outcome);
          try { const o = await (await fetch(ATI_URL + '/ati/outcome?id=' + encodeURIComponent(t.dataset.outcome))).json(); if (m) m.outcome = o.outcome || (o.state === 'waiting' ? 'It still waits for a person.' : 'Nothing is known about it.'); } catch { if (m) m.outcome = 'It could not be looked up just now.'; }
          draw();
        }
        if (t.matches('[data-confirm]')) {
          const m = messages.find((x) => x.r?.front_door?.id === t.dataset.confirm);
          t.disabled = true; t.textContent = 'Calling the API…';
          try { const done = await post('/ati/execute', { id: t.dataset.confirm }); if (m) { m.done = done.said || done.summary || 'Done.'; m.r.front_door.needs_confirmation = false; } }
          catch (e) { if (m) m.done = e.message; }
          draw();
        }
      });
      el('say').addEventListener('keydown', (event) => { if (event.key === 'Enter') { event.preventDefault(); send(); } });
      // Back from the link in the mail: what was typed before is put back, ready to send. From this browser when it
      // was typed here; otherwise from the server, which kept it under the id the link carries.
      const putBack = (draft) => {
        if (!draft || el('say').value || el('ownrole')?.value) return;
        if (draft.role === 'typed') { role = OWN; draw(); const input = el('ownrole'); if (input) input.value = String(draft.own ?? '').slice(0, 60); }
        else { role = offer.roles.find((x) => x.id === draft.role) ?? role; draw(); el('say').value = String(draft.text ?? '').slice(0, 500); }
      };
      const here = agentKey ? store.get('agent-draft', null) : null;
      const away = agentKey ? store.get('agent-draft-id', '') : '';
      store.set('agent-draft-id', '');
      if (here) { store.set('agent-draft', null); putBack(here); }
      if (away) post('/ati/agent/draft', { id: away }).then((r) => { if (!here) putBack(r.draft); }).catch(() => { /* nothing kept: the box stays empty */ });
      draw();
      loadInbox();
      showAsked();
    });
    if (location.hash === '#myagent') mine.chip.click();
  });
  if (location.hash === '#agents') agentsTab.chip.click();
  if (location.hash === '#dashboard') dashTab.chip.click();
})();
