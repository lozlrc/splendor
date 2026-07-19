/* Splendor client. Talks to the server via JSON POSTs; polls /api/poll for state. */
(() => {
'use strict';

const { CARDS, NOBLES } = window.SPLENDOR_DATA;
const cardById = new Map(CARDS.map(c => [c.id, c]));
const nobleById = new Map(NOBLES.map(n => [n.id, n]));
const COLORS = ['w', 'u', 'g', 'r', 'k'];
const GEMS = [...COLORS, 'gold'];
const GEM_NAMES = { w: 'diamond', u: 'sapphire', g: 'emerald', r: 'ruby', k: 'onyx', gold: 'gold (joker)' };
const GEM_PLURAL = { w: 'diamonds', u: 'sapphires', g: 'emeralds', r: 'rubies', k: 'onyxes' };

// ---------- tiny helpers ----------
const $ = id => document.getElementById(id);
const esc = s => String(s).replace(/[&<>"']/g, m => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]));
function el(html) { const t = document.createElement('template'); t.innerHTML = html.trim(); return t.content.firstChild; }

let session = null;     // { code, playerId, secret, name }
let latest = null;      // last SSE payload
let sel = [];           // token take selection, e.g. ['w','u'] or ['r','r']
let discardSel = {};    // gem -> count during forced discard
let pollGen = 0;        // bumped to cancel an in-flight polling loop
let soundOn = localStorage.getItem('splendor.sound') !== 'off';
let prevTurnKey = null;
let flashTimer = null;
let openCardCtx = null; // tracks an open card dialog so we can close it if the board changes

function storageKey(code) { return 'splendor.' + code; }

// sessionStorage first (per-tab, so two tabs can hold two seats), localStorage as
// the fallback that survives closing the tab.
function saveSession(s) {
  const v = JSON.stringify(s);
  try { sessionStorage.setItem(storageKey(s.code), v); } catch { /* private mode */ }
  try { localStorage.setItem(storageKey(s.code), v); } catch { /* private mode */ }
}
function loadSession(code) {
  const k = storageKey(code);
  const v = sessionStorage.getItem(k) || localStorage.getItem(k);
  return v ? JSON.parse(v) : null;
}
function dropSession(code) {
  sessionStorage.removeItem(storageKey(code));
  localStorage.removeItem(storageKey(code));
}

function toast(msg, info) {
  const t = $('toast');
  t.textContent = msg;
  t.className = info ? 'info' : '';
  clearTimeout(toast._t);
  toast._t = setTimeout(() => t.classList.add('hidden'), 3200);
}

async function post(path, body) {
  try {
    const res = await fetch(path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    return await res.json();
  } catch {
    return { error: 'Network hiccup — try again' };
  }
}

function act(action) {
  return post('/api/action', { ...creds(), action }).then(r => {
    if (r.error) toast(r.error);
    return r;
  });
}

function creds() {
  return { code: session.code, playerId: session.playerId, secret: session.secret };
}

// ---------- sounds ----------
function beep(notes) {
  if (!soundOn) return;
  try {
    const ctx = beep.ctx || (beep.ctx = new (window.AudioContext || window.webkitAudioContext)());
    let t = ctx.currentTime;
    for (const [freq, dur] of notes) {
      const o = ctx.createOscillator(), g = ctx.createGain();
      o.type = 'sine'; o.frequency.value = freq;
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(0.12, t + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      o.connect(g).connect(ctx.destination);
      o.start(t); o.stop(t + dur + 0.05);
      t += dur * 0.7;
    }
  } catch { /* no audio, no problem */ }
}
const chimeTurn = () => beep([[659, 0.18], [880, 0.25]]);
const chimeWin = () => beep([[523, 0.16], [659, 0.16], [784, 0.16], [1047, 0.4]]);

function flashTitle(text) {
  clearInterval(flashTimer);
  if (document.hasFocus()) return;
  let on = false;
  flashTimer = setInterval(() => {
    document.title = (on = !on) ? text : 'Splendor 💎';
  }, 900);
}
window.addEventListener('focus', () => { clearInterval(flashTimer); document.title = 'Splendor 💎'; });

// ---------- screens ----------
function show(screen) {
  for (const id of ['home', 'wait', 'game']) $(id).classList.toggle('hidden', id !== screen);
  $('roomInfo').classList.toggle('hidden', screen === 'home');
  $('leaveBtn').classList.toggle('hidden', screen === 'home');
  $('connPill').classList.toggle('hidden', screen === 'home'); // meaningless before a room
}

function inviteURL() {
  return location.origin + '/?room=' + session.code;
}

function copyInvite() {
  navigator.clipboard?.writeText(inviteURL())
    .then(() => toast('Invite link copied — send it to your partner 💌', true))
    .catch(() => toast(inviteURL(), true));
}

// ---------- connection ----------
// We poll instead of streaming: SSE gets buffered to death by some tunnels/proxies
// (Cloudflare quick tunnels never flush it), whereas plain POSTs work everywhere.
// A generation counter lets a new connect() (or leaving) cancel the old loop, and
// each tick waits for its response before scheduling the next — so slow networks
// just poll slower instead of piling up overlapping requests.
const POLL_MS = 1000;
let lastPayload = '';   // skip re-rendering when the server state hasn't changed

async function pollOnce() {
  const r = await post('/api/poll', creds());
  if (r.error) {
    $('connPill').textContent = 'reconnecting…';
    $('connPill').className = 'pill off';
    return;
  }
  $('connPill').textContent = 'live';
  $('connPill').className = 'pill on';
  const s = JSON.stringify(r);
  if (s === lastPayload) return; // identical snapshot — leave the DOM alone
  lastPayload = s;
  latest = r;
  render();
}

function connect() {
  const gen = ++pollGen;
  lastPayload = '';
  const tick = async () => {
    if (gen !== pollGen) return;
    await pollOnce();
    if (gen !== pollGen) return;
    setTimeout(tick, POLL_MS);
  };
  tick();
}

// ---------- rendering ----------
function myTurn(st) {
  if (st.pending) return st.pending.seat === latest.you;
  return st.turn === latest.you;
}

function inDiscard(st) {
  return st.pending && st.pending.type === 'discard' && st.pending.seat === latest.you;
}

function paymentFor(pl, card) {
  const pay = {}; let gold = 0;
  for (const c of COLORS) {
    const need = Math.max(0, (card.cost[c] || 0) - (pl.bonuses[c] || 0));
    pay[c] = Math.min(need, pl.tokens[c]);
    gold += need - pay[c];
  }
  if (gold > pl.tokens.gold) return null;
  return { pay, gold };
}

function render() {
  if (!latest) return;
  $('roomCodeLabel').textContent = latest.code;

  if (latest.waiting) {
    show('wait');
    $('waitCode').textContent = latest.code;
    $('inviteLink').value = inviteURL();
    document.title = 'Splendor 💎';
    return;
  }

  const st = latest.state;
  show('game');

  // Turn change chime / title flash
  const key = st.turnCount + ':' + st.turn + ':' + st.phase;
  if (prevTurnKey !== null && key !== prevTurnKey) {
    if (st.phase === 'ended') { chimeWin(); flashTitle('🏁 Game over!'); }
    else if (myTurn(st)) { chimeTurn(); flashTitle('💎 Your turn!'); }
  }
  if (prevTurnKey === null && myTurn(st) && st.phase === 'playing') flashTitle('💎 Your turn!');
  prevTurnKey = key;

  // If a table-card dialog is open but that slot changed under us, close it.
  if (openCardCtx && openCardCtx.kind === 'table') {
    if (st.table[openCardCtx.tier][openCardCtx.index] !== openCardCtx.cardId) {
      closeModal();
      toast('That card just changed — take another look', true);
    }
  }

  renderNobles(st);
  renderCards(st);
  renderBank(st);
  renderPanel($('oppPanel'), st, 1 - latest.you);
  renderPanel($('myPanel'), st, latest.you);
  renderTray(st);
  renderFeed(st);
  renderEnd(st);
  renderNoblePrompt(st);
}

function nobleEl(id, cls = 'noble') {
  const n = nobleById.get(id);
  const reqs = Object.entries(n.req)
    .map(([c, v]) => `<span class="sq ${c}">${v}</span>`).join('');
  return `<div class="${cls}" data-noble="${id}" title="${esc(n.name)} — visits when your bonus cards meet the cost">
    <span class="crown">👑</span><span class="npts">3</span><span class="reqs">${reqs}</span></div>`;
}

function renderNobles(st) {
  $('noblesRow').innerHTML = st.nobles.map(id => nobleEl(id)).join('')
    || '<div class="msg" style="color:var(--text-dim);align-self:center">No nobles remain</div>';
}

function cardEl(card, extra = '') {
  const costs = COLORS.filter(c => card.cost[c])
    .map(c => `<span class="cost ${c}">${card.cost[c]}</span>`).join('');
  return `<div class="card t${card.tier} ${extra}" data-card="${card.id}">
    <span class="pts">${card.points || ''}</span>
    <span class="bonus"><span class="sq ${card.bonus}"></span></span>
    <span class="costs">${costs}</span>
  </div>`;
}

function renderCards(st) {
  const me = st.players[latest.you];
  const mine = st.phase === 'playing' && !st.pending && st.turn === latest.you;
  let html = '';
  for (const tier of [3, 2, 1]) {
    const n = st.deckCounts[tier];
    html += `<div class="tierRow">
      <div class="deckpile t${tier} ${n ? '' : 'empty'}" data-deck="${tier}" title="${n ? 'Reserve the top card, sight unseen' : 'Deck empty'}">
        <span class="dots">${'<i></i>'.repeat(tier)}</span>
        <span class="cnt">${n}</span><span class="lbl">TIER ${tier}</span>
      </div>`;
    st.table[tier].forEach((id, i) => {
      if (!id) { html += `<div class="card empty"></div>`; return; }
      const card = cardById.get(id);
      const afford = mine && paymentFor(me, card);
      html += cardEl(card, afford ? 'affordable' : '').replace('data-card', `data-slot="${tier}:${i}" data-card`);
    });
    html += `</div>`;
  }
  $('cardRows').innerHTML = html;
}

function renderBank(st) {
  const takeMode = st.phase === 'playing' && !st.pending && st.turn === latest.you;
  $('bankRow').innerHTML = GEMS.map(c => {
    const n = st.bank[c];
    const canClick = takeMode && c !== 'gold' && n > 0;
    const selCount = sel.filter(x => x === c).length;
    return `<div class="chip ${c} ${n === 0 ? 'dim' : ''} ${canClick ? 'clickable' : ''} ${selCount ? 'sel' : ''}"
      data-bank="${c}" title="${GEM_NAMES[c]}${c === 'gold' ? ' — gained by reserving cards' : ''}">${n}
      ${selCount ? `<span class="badge">−${selCount}</span>` : ''}</div>`;
  }).join('');
}

function renderPanel(root, st, seat) {
  const p = st.players[seat];
  const isMe = seat === latest.you;
  const active = st.phase === 'playing' && (st.pending ? st.pending.seat === seat : st.turn === seat);
  const online = latest.presence[seat];
  const discardMode = isMe && inDiscard(st);

  const tokens = GEMS.map(c => {
    const back = discardSel[c] || 0;
    const clickable = discardMode && p.tokens[c] - back > 0;
    return `<div class="chip ${c} ${p.tokens[c] === 0 ? 'dim' : ''} ${clickable ? 'clickable' : ''} ${back ? 'sel' : ''}"
      data-ptoken="${c}" title="${GEM_NAMES[c]}">${p.tokens[c] - back}
      ${back ? `<span class="badge">↩${back}</span>` : ''}</div>`;
  }).join('');

  const bonusesHtml = COLORS.map(c =>
    `<span class="sq ${c} ${p.bonuses[c] ? '' : 'zero'}" title="${GEM_NAMES[c]} bonus (discount)">${p.bonuses[c]}</span>`
  ).join('');

  const reserved = p.reserved.map((r, i) => {
    if (r.id === undefined) {
      return `<span class="minicard back t${r.tier}" title="A hidden card reserved from the Tier ${r.tier} deck"></span>`;
    }
    const c = cardById.get(r.id);
    const label = `${r.hidden ? '(secret) ' : ''}Tier ${c.tier} ${GEM_NAMES[c.bonus]} card`;
    return `<span class="minicard" data-res="${isMe ? i : ''}" title="${label}${isMe ? ' — click to buy' : ''}">
      <span class="mpts">${c.points || ''}</span><span class="sq ${c.bonus}"></span></span>`;
  }).join('');

  const nobleHtml = p.nobles.map(id => nobleEl(id, 'noble mini')).join('');

  root.className = `playerPanel ${isMe ? 'me' : ''} ${active ? 'active' : ''}`;
  root.innerHTML = `
    <span class="pname"><span class="dot ${online ? 'on' : ''}" title="${online ? 'online' : 'away'}"></span>${esc(latest.names[seat] || '…')}${isMe ? ' (you)' : ''}</span>
    <span class="ppoints" title="prestige points">${p.points}</span>
    <span class="pgroup"><span class="lbl">Bonuses</span>${bonusesHtml}</span>
    <span class="pgroup"><span class="lbl">Gems</span>${tokens}</span>
    ${reserved ? `<span class="pgroup"><span class="lbl">Reserved</span>${reserved}</span>` : ''}
    ${nobleHtml ? `<span class="pgroup">${nobleHtml}</span>` : ''}`;
}

function renderTray(st) {
  const tray = $('tray');
  const me = st.players[latest.you];

  if (st.phase === 'ended') {
    tray.className = '';
    tray.innerHTML = `<span class="msg">Game over — see results above.</span>`;
    return;
  }

  if (inDiscard(st)) {
    const total = GEMS.reduce((s, c) => s + me.tokens[c], 0);
    const chosen = GEMS.reduce((s, c) => s + (discardSel[c] || 0), 0);
    const need = total - 10;
    tray.className = 'attention';
    tray.innerHTML = `
      <span class="msg">🎒 Over the 10-token limit! Click your gems below to return <b>${need}</b> (${chosen}/${need} chosen)</span>
      <button id="confirmDiscard" class="primary small" ${chosen === need ? '' : 'disabled'}>Return gems</button>
      <button id="clearDiscard" class="ghost small">Reset</button>`;
    return;
  }

  if (st.pending && st.pending.type === 'noble' && st.pending.seat === latest.you) {
    tray.className = 'attention';
    tray.innerHTML = `<span class="msg">👑 Two nobles want to visit — choose one!</span>`;
    return;
  }

  if (!myTurn(st)) {
    tray.className = '';
    const who = esc(latest.names[st.turn] || 'your partner');
    const pendNote = st.pending ? ' (resolving their move…)' : '';
    tray.innerHTML = `<span class="msg">Waiting for <b>${who}</b>${pendNote} ${st.finalRound ? '· final round!' : ''}</span>`;
    return;
  }

  // My turn, free action
  tray.className = 'attention';
  const selchips = sel.length
    ? `<span class="selchips">${sel.map((c, i) => `<span class="chip ${c}" data-unsel="${i}">1</span>`).join('')}</span>`
    : '';
  const avail = COLORS.filter(c => st.bank[c] > 0).length;
  const needDistinct = Math.min(3, avail);
  const isDouble = sel.length === 2 && sel[0] === sel[1];
  const ready = isDouble || (sel.length === needDistinct && sel.length > 0);
  let hint;
  if (sel.length === 0) hint = `<b>Your turn!</b> Take gems, or click a card to buy / reserve ${st.finalRound ? '· final round!' : ''}`;
  else if (isDouble) hint = `Taking 2 ${GEM_PLURAL[sel[0]]}`;
  else hint = `Pick ${needDistinct} different gems (${sel.length}/${needDistinct}) — or click the same gem twice for a pair`;
  tray.innerHTML = `
    <span class="msg">${hint}</span>${selchips}
    ${sel.length ? `<button id="takeBtn" class="primary small" ${ready ? '' : 'disabled'}>Take</button>
    <button id="clearSel" class="ghost small">Clear</button>` : ''}
    ${st.canPass ? '<button id="passBtn" class="ghost small">Pass (no legal moves)</button>' : ''}`;
}

function renderFeed(st) {
  const feed = $('feed');
  const nearBottom = feed.scrollHeight - feed.scrollTop - feed.clientHeight < 60;
  const items = [];
  for (const l of st.log) items.push({ t: l.t, html: logHtml(l) });
  for (const c of latest.chat) items.push({ t: c.t, html: chatHtml(c) });
  items.sort((a, b) => a.t - b.t);
  feed.innerHTML = items.map(i => i.html).join('');
  if (nearBottom) feed.scrollTop = feed.scrollHeight;
}

function gemMarks(text) {
  return esc(text).replace(/\{(w|u|g|r|k|gold)\}/g, '<span class="gemdot $1" title="$1"></span>');
}

function logHtml(l) {
  return `<div class="feeditem ${l.seat === null ? 'sys' : ''}">${gemMarks(l.text)}</div>`;
}

function chatHtml(c) {
  const mine = c.seat === latest.you;
  return `<div class="feeditem chat ${mine ? 'mine' : ''}"><span class="who s${c.seat}">${esc(c.name)}:</span> ${esc(c.text)}</div>`;
}

function renderEnd(st) {
  const ov = $('endOverlay');
  if (st.phase !== 'ended') { ov.classList.add('hidden'); ov.innerHTML = ''; renderEnd.done = false; return; }
  const [a, b] = [st.players[0].points, st.players[1].points];
  const meWon = st.winner === latest.you;
  const title = st.winner === 'tie' ? "It's a tie! 💛" : meWon ? 'You win! 🎉' : `${esc(latest.names[st.winner])} wins!`;
  const sub = st.winner === 'tie'
    ? `${a} points each — a perfectly matched pair`
    : `<b>${esc(latest.names[st.winner])}</b> ${Math.max(a, b)} · ${esc(latest.names[1 - (st.winner === 0 ? 0 : 1)])} ${Math.min(a, b)}`;
  ov.innerHTML = `<div class="endbox">
    <h1>${title}</h1>
    <div class="scores">${sub}<br><span style="font-size:.85rem">cards bought: ${st.players[0].cards.length} vs ${st.players[1].cards.length}</span></div>
    <button id="rematchBtn" class="primary">Rematch ♻️</button>
  </div>`;
  ov.classList.remove('hidden');
  if (!renderEnd.done) {
    renderEnd.done = true;
    if (meWon || st.winner === 'tie') confettiHearts();
  }
}

function confettiHearts() {
  const emo = ['💎', '❤️', '💛', '💚', '💙', '🤍', '🖤'];
  for (let i = 0; i < 40; i++) {
    const h = el(`<div class="heart">${emo[i % emo.length]}</div>`);
    h.style.left = Math.random() * 100 + 'vw';
    h.style.animationDuration = 2.5 + Math.random() * 2.5 + 's';
    h.style.animationDelay = Math.random() * 1.2 + 's';
    document.body.appendChild(h);
    setTimeout(() => h.remove(), 7000);
  }
}

function renderNoblePrompt(st) {
  const existing = document.querySelector('.modal[data-kind="noble"]');
  const active = st.pending && st.pending.type === 'noble' && st.pending.seat === latest.you;
  if (!active) { if (existing) closeModal(); return; }
  if (existing) return;
  openModal(`<div class="modal" data-kind="noble">
    <h3>👑 Choose your noble visitor</h3>
    <p style="margin:0;color:var(--text-dim)">Each is worth 3 prestige — the other may visit later.</p>
    <div class="noblechoices">${st.pending.options.map(id => nobleEl(id, 'noble choice')).join('')}</div>
  </div>`);
}

// ---------- modals ----------
function openModal(html) {
  const root = $('modalRoot');
  root.innerHTML = html;
  root.classList.remove('hidden');
}
function closeModal() {
  $('modalRoot').classList.add('hidden');
  $('modalRoot').innerHTML = '';
  openCardCtx = null;
}

function payRowHtml(payment) {
  if (!payment) return '<span>Not affordable yet</span>';
  const bits = COLORS.filter(c => payment.pay[c]).map(c => `<span class="cost ${c}">${payment.pay[c]}</span>`);
  if (payment.gold) bits.push(`<span class="cost gold">${payment.gold}</span>`);
  if (!bits.length) return '<span>Free! (covered by your bonuses)</span>';
  return `<span>You’ll pay:</span> ${bits.join(' ')}`;
}

function showCardModal(card, ctx) {
  // ctx: {kind:'table', tier, index} | {kind:'deck', tier} | {kind:'reserve', index}
  const st = latest.state;
  const me = st.players[latest.you];
  const isMyFreeTurn = st.phase === 'playing' && !st.pending && st.turn === latest.you;
  const payment = card ? paymentFor(me, card) : null;
  const canBuy = isMyFreeTurn && card && payment;
  const canReserve = isMyFreeTurn && ctx.kind !== 'reserve' && me.reserved.length < 3;
  const goldNote = st.bank.gold > 0 ? ' + take 1 gold ★' : ' (no gold left)';

  const visual = card
    ? cardEl(card, 'bigcard')
    : `<div class="deckpile t${ctx.tier} bigcard" style="cursor:default"><span class="dots">${'<i></i>'.repeat(ctx.tier)}</span><span class="cnt">?</span><span class="lbl">TIER ${ctx.tier}</span></div>`;

  const title = ctx.kind === 'deck' ? `Reserve from the Tier ${ctx.tier} deck?`
    : ctx.kind === 'reserve' ? 'Buy your reserved card?'
    : `Tier ${card.tier} ${GEM_NAMES[card.bonus]} card`;

  openModal(`<div class="modal" data-kind="card">
    <h3>${title}</h3>
    ${visual}
    ${card ? `<div class="payrow">${payRowHtml(payment)}</div>` : '<div class="payrow">You’ll see it once it’s yours — only you can peek.</div>'}
    <div class="btns">
      ${card && ctx.kind !== 'deck' ? `<button id="mBuy" class="primary" ${canBuy ? '' : 'disabled'}>Buy</button>` : ''}
      ${ctx.kind === 'table' || ctx.kind === 'deck' ? `<button id="mReserve" class="ghost" ${canReserve ? '' : 'disabled'} title="Reserve${goldNote}">Reserve${goldNote}</button>` : ''}
      <button id="mCancel" class="ghost">Cancel</button>
    </div>
    ${!isMyFreeTurn ? '<p class="hint" style="margin:0">It’s not your turn — just window shopping 🪟</p>' : ''}
  </div>`);

  openCardCtx = ctx.kind === 'table' ? { ...ctx, cardId: card.id } : null;

  const buy = $('mBuy'), res = $('mReserve');
  if (buy) buy.onclick = () => {
    closeModal();
    if (ctx.kind === 'reserve') act({ type: 'buy', from: 'reserve', index: ctx.index });
    else act({ type: 'buy', from: 'table', tier: ctx.tier, index: ctx.index });
  };
  if (res) res.onclick = () => {
    closeModal();
    act({ type: 'reserve', tier: ctx.tier, index: ctx.kind === 'deck' ? 'deck' : ctx.index });
  };
  $('mCancel').onclick = closeModal;
}

// ---------- event wiring ----------
function wire() {
  $('createBtn').onclick = async () => {
    const name = $('createName').value.trim();
    const r = await post('/api/create', { name });
    if (r.error) return toast(r.error);
    session = { code: r.code, playerId: r.playerId, secret: r.secret, name };
    saveSession(session);
    history.replaceState(null, '', '/?room=' + r.code);
    connect();
  };

  $('joinBtn').onclick = async () => {
    const name = $('joinName').value.trim();
    const code = $('joinCode').value.trim().toUpperCase();
    if (!code) return toast('Enter the room code from your partner');
    const r = await post('/api/join', { name, code });
    if (r.error) return toast(r.error);
    session = { code: r.code, playerId: r.playerId, secret: r.secret, name };
    saveSession(session);
    history.replaceState(null, '', '/?room=' + r.code);
    connect();
  };

  $('copyLinkBtn').onclick = copyInvite;
  $('copyLinkBtn2').onclick = copyInvite;

  $('leaveBtn').onclick = () => { location.href = '/'; };

  $('helpBtn').onclick = () => $('helpModal').showModal();

  $('soundBtn').onclick = () => {
    soundOn = !soundOn;
    localStorage.setItem('splendor.sound', soundOn ? 'on' : 'off');
    $('soundBtn').textContent = soundOn ? '🔔' : '🔕';
    if (soundOn) chimeTurn();
  };
  $('soundBtn').textContent = soundOn ? '🔔' : '🔕';

  $('chatForm').onsubmit = e => {
    e.preventDefault();
    const text = $('chatInput').value.trim();
    if (!text) return;
    $('chatInput').value = '';
    act({ type: 'chat', text });
  };
  $('quickEmoji').onclick = e => {
    const b = e.target.closest('button[data-e]');
    if (b) act({ type: 'chat', text: b.dataset.e });
  };

  // Delegated clicks for the whole game screen
  $('game').addEventListener('click', e => {
    const st = latest && latest.state;
    if (!st) return;

    const bankChip = e.target.closest('[data-bank]');
    if (bankChip) return onBankClick(st, bankChip.dataset.bank);

    const unsel = e.target.closest('[data-unsel]');
    if (unsel) { sel.splice(+unsel.dataset.unsel, 1); return render(); }

    const ptoken = e.target.closest('[data-ptoken]');
    if (ptoken && inDiscard(st) && ptoken.closest('#myPanel')) return onDiscardClick(st, ptoken.dataset.ptoken);

    const slot = e.target.closest('[data-slot]');
    if (slot) {
      const [tier, index] = slot.dataset.slot.split(':').map(Number);
      const card = cardById.get(+slot.dataset.card);
      return showCardModal(card, { kind: 'table', tier, index });
    }

    const deck = e.target.closest('[data-deck]');
    if (deck && !deck.classList.contains('empty') && !deck.classList.contains('bigcard')) {
      return showCardModal(null, { kind: 'deck', tier: +deck.dataset.deck });
    }

    const res = e.target.closest('[data-res]');
    if (res && res.dataset.res !== '') {
      const i = +res.dataset.res;
      const mine = st.players[latest.you].reserved[i];
      return showCardModal(cardById.get(mine.id), { kind: 'reserve', index: i });
    }

    if (e.target.id === 'takeBtn') return onTake(st);
    if (e.target.id === 'clearSel') { sel = []; return render(); }
    if (e.target.id === 'passBtn') return act({ type: 'pass' });
    if (e.target.id === 'confirmDiscard') return onConfirmDiscard(st);
    if (e.target.id === 'clearDiscard') { discardSel = {}; return render(); }
    if (e.target.id === 'rematchBtn') return act({ type: 'rematch' });
  });

  $('modalRoot').addEventListener('click', e => {
    if (e.target.id === 'modalRoot') {
      const st = latest && latest.state;
      // Never let the noble prompt be dismissed by accident
      if (st && st.pending && st.pending.type === 'noble' && st.pending.seat === latest.you) return;
      closeModal();
    }
    const noble = e.target.closest('.noble.choice');
    if (noble) { closeModal(); act({ type: 'noble', nobleId: noble.dataset.noble }); }
  });
}

function onBankClick(st, c) {
  if (st.phase !== 'playing' || st.pending || st.turn !== latest.you) return;
  if (c === 'gold') return toast('Gold is only gained by reserving a card');
  const count = sel.filter(x => x === c).length;
  if (count === 1 && sel.length === 1) {
    if (st.bank[c] < 4) return toast(`Taking 2 needs at least 4 ${GEM_NAMES[c]} tokens in the supply`);
    sel.push(c); // double up
  } else if (count >= 1) {
    sel = sel.filter(x => x !== c); // deselect
  } else {
    if (sel.length === 2 && sel[0] === sel[1]) sel = []; // leaving pair mode
    if (sel.length >= 3) return;
    if (st.bank[c] < 1) return;
    sel.push(c);
  }
  render();
}

function onTake(st) {
  const gems = {};
  for (const c of sel) gems[c] = (gems[c] || 0) + 1;
  act({ type: 'take', gems }).then(r => { if (r.ok) sel = []; render(); });
}

function onDiscardClick(st, c) {
  const me = st.players[latest.you];
  const total = GEMS.reduce((s, x) => s + me.tokens[x], 0);
  const need = total - 10;
  const chosen = GEMS.reduce((s, x) => s + (discardSel[x] || 0), 0);
  if (chosen >= need) return;
  if ((discardSel[c] || 0) >= me.tokens[c]) return;
  discardSel[c] = (discardSel[c] || 0) + 1;
  render();
}

function onConfirmDiscard() {
  act({ type: 'discard', gems: discardSel }).then(r => { if (r.ok) discardSel = {}; render(); });
}

// ---------- boot ----------
async function boot() {
  wire();
  const code = new URLSearchParams(location.search).get('room');
  if (code) {
    const stored = loadSession(code.toUpperCase());
    if (stored) {
      session = stored;
      const r = await post('/api/rejoin', creds());
      if (!r.error) { saveSession(session); connect(); return; }
      dropSession(code.toUpperCase());
      session = null;
    }
    // No valid session: pre-fill the join form
    $('joinCode').value = code.toUpperCase();
    $('joinName').focus();
    toast('Enter your name and hit Join! 💎', true);
  }
  show('home');
}

boot();
})();
