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

// ---------- procedural artwork ----------
// Original generated art in the spirit of the tabletop game: each card gets a
// deterministic landscape painting keyed to its id, tinted by its bonus gem;
// nobles get regal portrait tiles. No external images — everything is SVG.

function mulberry32(a) {
  return () => {
    a |= 0; a = a + 0x6D2B79F5 | 0;
    let t = Math.imul(a ^ a >>> 15, 1 | a);
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
}

const ART_PAL = {
  w: { sky: ['#e3ebf5', '#9db3cf'], glow: '#ffffff', ridges: ['#c6d4e6', '#96abc7', '#61799a', '#3c516f'], lit: '#ffe9a8' },
  u: { sky: ['#2b3f7c', '#101a3c'], glow: '#e6eeff', ridges: ['#3d5595', '#2c4075', '#1c2c56', '#101c3c'], lit: '#ffd97a' },
  g: { sky: ['#d8edc4', '#88bd80'], glow: '#fff7d6', ridges: ['#6aa970', '#4d8b59', '#346843', '#21492f'], lit: '#ffe9a8' },
  r: { sky: ['#f7d09b', '#cf6a48'], glow: '#ffedb8', ridges: ['#c16b4c', '#97513d', '#69362d', '#41211e'], lit: '#ffdf96' },
  k: { sky: ['#3d3d50', '#141420'], glow: '#c3cbe0', ridges: ['#34343f', '#282833', '#1c1c26', '#101018'], lit: '#ffca5f' },
};

const artCache = new Map();

function cardArt(card) {
  const key = 'c' + card.id;
  if (artCache.has(key)) return artCache.get(key);
  const P = ART_PAL[card.bonus];
  const r = mulberry32(card.id * 2654435761 + card.tier * 101);
  const W = 200, H = 270;
  let s = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}">`;
  s += `<defs><linearGradient id="sky" x1="0" y1="0" x2="0" y2="1">` +
    `<stop offset="0" stop-color="${P.sky[0]}"/><stop offset="1" stop-color="${P.sky[1]}"/></linearGradient>` +
    `<radialGradient id="vg" cx="0.5" cy="0.42" r="0.75">` +
    `<stop offset="0.62" stop-color="black" stop-opacity="0"/><stop offset="1" stop-color="black" stop-opacity="0.4"/></radialGradient></defs>`;
  s += `<rect width="${W}" height="${H}" fill="url(#sky)"/>`;

  // sun / moon with halo
  const sx = 30 + r() * 140, sy = 32 + r() * 48, sr = 13 + r() * 9;
  s += `<circle cx="${sx.toFixed(0)}" cy="${sy.toFixed(0)}" r="${(sr * 2.3).toFixed(0)}" fill="${P.glow}" opacity="0.15"/>`;
  s += `<circle cx="${sx.toFixed(0)}" cy="${sy.toFixed(0)}" r="${sr.toFixed(0)}" fill="${P.glow}" opacity="0.92"/>`;

  // mountain ridge layers (tier 3 scenes get an extra range)
  const layers = card.tier === 3 ? 4 : 3;
  for (let i = 0; i < layers; i++) {
    const baseY = (layers === 4 ? 92 : 104) + i * (layers === 4 ? 34 : 40);
    const amp = 26 - i * 5;
    const n = 5 + Math.floor(r() * 3);
    let pts = `0,${H} `;
    for (let j = 0; j <= n; j++) {
      pts += `${Math.round(W / n * j)},${Math.round(baseY + (r() - 0.5) * 2 * amp)} `;
    }
    pts += `${W},${H}`;
    s += `<polygon points="${pts}" fill="${P.ridges[i]}"/>`;
  }

  // foreground structure by tier
  const dark = P.ridges[layers - 1], lit = P.lit;
  const pick = r() < 0.5;
  if (card.tier === 1) {
    if (pick) { // terraced fields
      for (let b = 0; b < 4; b++) {
        const y = 192 + b * 20;
        s += `<path d="M0,${y} Q100,${y - 13} 200,${y} L200,${y + 22} L0,${y + 22} Z" fill="${P.ridges[2]}" opacity="${(0.45 + b * 0.14).toFixed(2)}"/>`;
      }
    } else { // mine entrance
      const mx = Math.round(60 + r() * 80);
      s += `<ellipse cx="${mx}" cy="236" rx="58" ry="40" fill="${P.ridges[2]}"/>`;
      s += `<path d="M${mx - 15},270 L${mx - 15},240 Q${mx},224 ${mx + 15},240 L${mx + 15},270 Z" fill="#0b0a10"/>`;
      s += `<rect x="${mx - 18}" y="236" width="36" height="4" fill="#6b4a2c"/>`;
      s += `<rect x="${mx - 17}" y="240" width="4" height="30" fill="#6b4a2c"/><rect x="${mx + 13}" y="240" width="4" height="30" fill="#6b4a2c"/>`;
    }
  } else if (card.tier === 2) {
    if (pick) { // watchtower
      const tx = Math.round(46 + r() * 108);
      s += `<rect x="${tx - 10}" y="176" width="20" height="94" fill="${dark}"/>`;
      s += `<polygon points="${tx - 14},176 ${tx + 14},176 ${tx},152" fill="${dark}"/>`;
      s += `<rect x="${tx - 4}" y="192" width="8" height="10" fill="${lit}" opacity="0.9"/>`;
      s += `<rect x="${tx - 4}" y="216" width="8" height="10" fill="${lit}" opacity="0.75"/>`;
    } else { // hamlet
      const hx = Math.round(40 + r() * 90);
      for (let hI = 0; hI < 3; hI++) {
        const x = hx + hI * 34, hw = 26, hh = 24 + Math.round(r() * 10), y = 270 - hh - Math.round(r() * 16);
        s += `<rect x="${x}" y="${y}" width="${hw}" height="${hh}" fill="${dark}"/>`;
        s += `<polygon points="${x - 3},${y} ${x + hw + 3},${y} ${x + hw / 2},${y - 14}" fill="${dark}"/>`;
        s += `<rect x="${x + hw / 2 - 3}" y="${y + 8}" width="6" height="7" fill="${lit}" opacity="0.85"/>`;
      }
    }
  } else { // tier 3: castle / citadel
    const cx = Math.round(64 + r() * 72);
    s += `<rect x="${cx - 46}" y="216" width="92" height="54" fill="${dark}"/>`;
    for (let bI = 0; bI < 6; bI++) s += `<rect x="${cx - 46 + bI * 16}" y="210" width="9" height="8" fill="${dark}"/>`;
    s += `<rect x="${cx - 52}" y="188" width="20" height="82" fill="${dark}"/><polygon points="${cx - 56},188 ${cx - 28},188 ${cx - 42},166 " fill="${dark}"/>`;
    s += `<rect x="${cx + 32}" y="188" width="20" height="82" fill="${dark}"/><polygon points="${cx + 28},188 ${cx + 56},188 ${cx + 42},166" fill="${dark}"/>`;
    s += `<rect x="${cx - 11}" y="172" width="22" height="98" fill="${dark}"/><polygon points="${cx - 15},172 ${cx + 15},172 ${cx},146" fill="${dark}"/>`;
    s += `<rect x="${cx - 4}" y="188" width="8" height="11" fill="${lit}" opacity="0.9"/>`;
    s += `<rect x="${cx - 46}" y="196" width="7" height="9" fill="${lit}" opacity="0.8"/><rect x="${cx + 39}" y="196" width="7" height="9" fill="${lit}" opacity="0.8"/>`;
    s += `<rect x="${cx - 24}" y="228" width="7" height="9" fill="${lit}" opacity="0.7"/><rect x="${cx + 17}" y="228" width="7" height="9" fill="${lit}" opacity="0.7"/>`;
  }

  // faint sparkles
  const nSpark = 3 + Math.floor(r() * 3);
  for (let i = 0; i < nSpark; i++) {
    const x = Math.round(10 + r() * 180), y = Math.round(14 + r() * 150), d = 1.2 + r() * 1.6;
    s += `<path d="M${x},${(y - d).toFixed(1)} L${(x + d / 2).toFixed(1)},${y} L${x},${(y + d).toFixed(1)} L${(x - d / 2).toFixed(1)},${y} Z" fill="#ffffff" opacity="${(0.35 + r() * 0.45).toFixed(2)}"/>`;
  }

  s += `<rect width="${W}" height="${H}" fill="url(#vg)"/></svg>`;
  const uri = 'data:image/svg+xml,' + encodeURIComponent(s);
  artCache.set(key, uri);
  return uri;
}

// regal portrait tiles for nobles (faceless busts, varied robes + headwear)
const ROBES = ['#7a2434', '#233c74', '#3c2a5e', '#1d5a48', '#6e3a1c', '#41214f', '#14466b', '#5e1f2a', '#2c5030', '#503a14'];

function nobleArt(id) {
  const key = 'n' + id;
  if (artCache.has(key)) return artCache.get(key);
  const v = (parseInt(String(id).replace(/\D/g, ''), 10) || 1);
  const r = mulberry32(v * 977 + 13);
  const robe = ROBES[(v - 1) % ROBES.length];
  const skin = ['#e8c9a6', '#d9b48c', '#c99f78'][v % 3];
  const gold = '#d9b45c';
  let s = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">`;
  s += `<defs><linearGradient id="bg" x1="0" y1="0" x2="0" y2="1">` +
    `<stop offset="0" stop-color="#443657"/><stop offset="1" stop-color="#251d36"/></linearGradient></defs>`;
  s += `<rect width="100" height="100" fill="url(#bg)"/>`;
  s += `<rect width="100" height="100" fill="${robe}" opacity="0.16"/>`;
  s += `<circle cx="50" cy="46" r="33" fill="#ffffff" opacity="0.10"/>`;
  // bust
  s += `<path d="M16,100 C22,66 78,66 84,100 Z" fill="${robe}"/>`;
  s += `<path d="M16,100 C22,66 78,66 84,100" fill="none" stroke="${gold}" stroke-width="1.6" opacity="0.85"/>`;
  s += `<ellipse cx="50" cy="72" rx="15" ry="7.5" fill="#efe4cd"/>`;
  s += `<rect x="44" y="56" width="12" height="12" rx="4" fill="${skin}"/>`;
  s += `<circle cx="50" cy="46" r="15" fill="${skin}"/>`;
  // headwear by variant
  const hw = v % 5;
  if (hw === 0) { // crown
    s += `<path d="M35,38 L37,26 L44,34 L50,23 L56,34 L63,26 L65,38 Z" fill="${gold}"/>` +
      `<rect x="35" y="36" width="30" height="5" rx="2" fill="${gold}"/>` +
      `<circle cx="43" cy="39" r="1.6" fill="#c0303c"/><circle cx="50" cy="39" r="1.6" fill="#2f62c0"/><circle cx="57" cy="39" r="1.6" fill="#1d9a6c"/>`;
  } else if (hw === 1) { // hood
    s += `<path d="M33,52 A17,19 0 1 1 67,52 L62,44 A13,14 0 0 0 38,44 Z" fill="${robe}" stroke="${gold}" stroke-width="1" />`;
  } else if (hw === 2) { // turban
    s += `<ellipse cx="50" cy="34" rx="17" ry="10.5" fill="#efe4cd"/>` +
      `<path d="M33,34 Q50,26 67,34" stroke="#c9b790" stroke-width="1.5" fill="none"/>` +
      `<circle cx="50" cy="30" r="2.6" fill="#c0303c"/>`;
  } else if (hw === 3) { // tiara + veil
    s += `<path d="M38,33 Q50,24 62,33" stroke="${gold}" stroke-width="3" fill="none"/>` +
      `<circle cx="50" cy="27.5" r="2" fill="#e6eeff"/>` +
      `<path d="M35,36 Q28,58 33,74 L40,70 Q36,52 39,38 Z" fill="#efe4cd" opacity="0.85"/>`;
  } else { // wide hat
    s += `<ellipse cx="50" cy="33" rx="21" ry="5.5" fill="${robe}" stroke="${gold}" stroke-width="1"/>` +
      `<path d="M39,33 A11,12 0 0 1 61,33 Z" fill="${robe}"/>`;
  }
  // gold frame
  s += `<rect x="1.5" y="1.5" width="97" height="97" rx="9" fill="none" stroke="${gold}" stroke-width="2.4" opacity="0.9"/>`;
  s += `<rect x="4.5" y="4.5" width="91" height="91" rx="7" fill="none" stroke="#ffffff" stroke-width="0.7" opacity="0.25"/>`;
  s += `</svg>`;
  const uri = 'data:image/svg+xml,' + encodeURIComponent(s);
  artCache.set(key, uri);
  return uri;
}

// faceted gem icons (inline SVG, viewBox scales to container)
const GEM_SVGS = {
  w: `<polygon points="12,2 21,8.5 12,22 3,8.5" fill="#e9eff8" stroke="#8fa3c0" stroke-width="0.7"/>` +
     `<polygon points="12,2 16.5,8.5 12,11.5 7.5,8.5" fill="#ffffff"/>` +
     `<polygon points="3,8.5 7.5,8.5 12,11.5 12,22" fill="#c9d6e8"/>` +
     `<polygon points="21,8.5 16.5,8.5 12,11.5 12,22" fill="#a4b8d2"/>`,
  u: `<rect x="3" y="3" width="18" height="18" rx="5" fill="#12308c"/>` +
     `<polygon points="4.5,4.5 19.5,4.5 12,12" fill="#4f7bf0"/>` +
     `<polygon points="4.5,19.5 4.5,4.5 12,12" fill="#2f62e6"/>` +
     `<polygon points="19.5,4.5 19.5,19.5 12,12" fill="#1a3fae"/>` +
     `<rect x="8.4" y="8.4" width="7.2" height="7.2" rx="2" fill="#6b95ff"/>` +
     `<ellipse cx="8.6" cy="7.4" rx="3.2" ry="2" fill="#ffffff" opacity="0.55"/>`,
  g: `<polygon points="7,3 17,3 21,7 21,17 17,21 7,21 3,17 3,7" fill="#0b7a54" stroke="#0a5c40" stroke-width="0.7"/>` +
     `<polygon points="8.4,4.9 15.6,4.9 19.1,8.4 19.1,15.6 15.6,19.1 8.4,19.1 4.9,15.6 4.9,8.4" fill="#12a874"/>` +
     `<rect x="7.8" y="7.8" width="8.4" height="8.4" rx="1.6" fill="#38c890"/>` +
     `<ellipse cx="9" cy="7.6" rx="3" ry="1.9" fill="#ffffff" opacity="0.5"/>`,
  r: `<rect x="3" y="3" width="18" height="18" rx="6" fill="#8c1122"/>` +
     `<polygon points="4.5,4.5 19.5,4.5 12,12" fill="#f0526a"/>` +
     `<polygon points="4.5,19.5 4.5,4.5 12,12" fill="#d43350"/>` +
     `<polygon points="19.5,4.5 19.5,19.5 12,12" fill="#b01f38"/>` +
     `<rect x="8.4" y="8.4" width="7.2" height="7.2" rx="2.4" fill="#ff7d8e"/>` +
     `<ellipse cx="8.6" cy="7.4" rx="3.2" ry="2" fill="#ffffff" opacity="0.5"/>`,
  k: `<rect x="3.5" y="3.5" width="17" height="17" rx="6.5" fill="#14161d" stroke="#3c4356" stroke-width="1"/>` +
     `<path d="M6,9 Q12,4.5 18,9 L18,7.5 Q12,3.5 6,7.5 Z" fill="#ffffff" opacity="0.3"/>` +
     `<ellipse cx="9.4" cy="8.6" rx="3.4" ry="2.2" fill="#ffffff" opacity="0.28"/>`,
  gold: `<circle cx="12" cy="12" r="10" fill="#c99a35" stroke="#8a6d2f" stroke-width="1.2"/>` +
     `<circle cx="12" cy="12" r="7.6" fill="#f2cf6e"/>` +
     `<path d="M12,6.8 L13.5,10.4 L17.4,10.7 L14.4,13.2 L15.3,17 L12,14.9 L8.7,17 L9.6,13.2 L6.6,10.7 L10.5,10.4 Z" fill="#a87a1f"/>` +
     `<ellipse cx="9" cy="8" rx="3.4" ry="2" fill="#ffffff" opacity="0.45"/>`,
};

function gemSVG(c) {
  return `<svg viewBox="0 0 24 24" aria-hidden="true">${GEM_SVGS[c] || ''}</svg>`;
}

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
  return `<div class="${cls}" data-noble="${id}" style="background-image:url('${nobleArt(id)}')" title="${esc(n.name)} — visits when your bonus cards meet the cost">
    <span class="npts">3</span><span class="reqs">${reqs}</span></div>`;
}

function renderNobles(st) {
  $('noblesRow').innerHTML = st.nobles.map(id => nobleEl(id)).join('')
    || '<div class="msg" style="color:var(--text-dim);align-self:center">No nobles remain</div>';
}

function cardEl(card, extra = '') {
  const costs = COLORS.filter(c => card.cost[c])
    .map(c => `<span class="cost ${c}">${card.cost[c]}</span>`).join('');
  return `<div class="card t${card.tier} ${extra}" data-card="${card.id}" style="background-image:url('${cardArt(card)}')">
    <span class="strip"></span>
    <span class="pts">${card.points || ''}</span>
    <span class="bonus">${gemSVG(card.bonus)}</span>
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
    return `<div class="chip stacked ${c} ${n === 0 ? 'dim' : ''} ${canClick ? 'clickable' : ''} ${selCount ? 'sel' : ''}"
      data-bank="${c}" title="${GEM_NAMES[c]}${c === 'gold' ? ' — gained by reserving cards' : ''}">${gemSVG(c)}<span class="tokcnt">${n}</span>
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
      data-ptoken="${c}" title="${GEM_NAMES[c]}">${gemSVG(c)}<span class="tokcnt">${p.tokens[c] - back}</span>
      ${back ? `<span class="badge">↩${back}</span>` : ''}</div>`;
  }).join('');

  const bonusesHtml = COLORS.map(c =>
    `<span class="sq ${c} ${p.bonuses[c] ? '' : 'zero'}" title="${GEM_NAMES[c]} bonus (discount)">${p.bonuses[c]}</span>`
  ).join('');

  const reserved = p.reserved.map((r, i) => {
    if (r.id === undefined) {
      // Reserved blind from a deck — secret to the opponent, as in real Splendor.
      return `<span class="minicard back t${r.tier}" title="A card reserved blind from the Tier ${r.tier} deck — secret until it's bought"></span>`;
    }
    const c = cardById.get(r.id);
    if (isMe) {
      return `<span class="minicard" data-res="${i}" title="Your reserved Tier ${c.tier} ${GEM_NAMES[c.bonus]} card — click to buy">
        <span class="mpts">${c.points || ''}</span><span class="sq ${c.bonus}"></span></span>`;
    }
    // Opponent's face-up reserve: public information — let the viewer inspect its cost.
    return `<span class="minicard" data-inspect="${c.id}" title="${esc(latest.names[seat] || 'Opponent')}'s reserved Tier ${c.tier} ${GEM_NAMES[c.bonus]} card — click to see its cost">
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
    ? `<span class="selchips">${sel.map((c, i) => `<span class="chip ${c}" data-unsel="${i}">${gemSVG(c)}</span>`).join('')}</span>`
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

// Read-only look at the opponent's face-up reserved card: its cost after her
// bonuses, and whether her current tokens already cover it. All public info.
function showInspectModal(card, opp, oppName) {
  if (!card || !opp) return;
  const name = esc(oppName || 'Your opponent');

  const net = {};
  let anyCost = false;
  for (const c of COLORS) {
    net[c] = Math.max(0, (card.cost[c] || 0) - (opp.bonuses[c] || 0));
    if (net[c] > 0) anyCost = true;
  }
  const netBits = COLORS.filter(c => net[c] > 0)
    .map(c => `<span class="cost ${c}">${net[c]}</span>`).join(' ');

  const pay = paymentFor(opp, card); // non-null => she can afford it now
  let status;
  if (pay) {
    status = `<div class="payrow" style="color:var(--danger);font-weight:650">⚠️ ${name} can already afford this — she can buy it on her turn.</div>`;
  } else {
    const short = COLORS.filter(c => net[c] > (opp.tokens[c] || 0))
      .map(c => `<span class="cost ${c}">${net[c] - (opp.tokens[c] || 0)}</span>`).join(' ');
    const gold = opp.tokens.gold || 0;
    status = `<div class="payrow">${name} still needs ${short} to afford it${gold ? ` &nbsp;(she holds ${gold} gold ★ that can fill in)` : ''}.</div>`;
  }

  openModal(`<div class="modal" data-kind="inspect">
    <h3>${name}'s reserved card</h3>
    ${cardEl(card, 'bigcard')}
    <div class="payrow">${anyCost ? `Cost after her bonuses: ${netBits}` : `Free for her — her bonuses already cover it`}</div>
    ${status}
    <div class="btns"><button id="mCancel" class="ghost">Close</button></div>
    <p class="hint" style="margin:0">Face-up reserves are public in Splendor; cards reserved blind from a deck stay hidden.</p>
  </div>`);
  openCardCtx = null;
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

    const inspect = e.target.closest('[data-inspect]');
    if (inspect) {
      const oppSeat = 1 - latest.you;
      return showInspectModal(cardById.get(+inspect.dataset.inspect), st.players[oppSeat], latest.names[oppSeat]);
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
