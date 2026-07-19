// Splendor rules engine (2 players). Pure state-in, state-out; no I/O.
const { CARDS, NOBLES } = require('./cards');

const COLORS = ['w', 'u', 'g', 'r', 'k'];
const GEMS = [...COLORS, 'gold'];
const GEM_WORDS = { w: 'diamond', u: 'sapphire', g: 'emerald', r: 'ruby', k: 'onyx', gold: 'gold' };
const WIN_POINTS = 15;
const TOKEN_LIMIT = 10;
const RESERVE_LIMIT = 3;

const cardById = new Map(CARDS.map(c => [c.id, c]));
const nobleById = new Map(NOBLES.map(n => [n.id, n]));

// Seeded RNG so games are reproducible in tests.
function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function shuffle(arr, rnd) {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

function emptyPlayer() {
  return {
    tokens: { w: 0, u: 0, g: 0, r: 0, k: 0, gold: 0 },
    cards: [],            // purchased card ids
    reserved: [],         // { id, hidden } — hidden = reserved blind from a deck
    nobles: [],           // noble ids
  };
}

function newGame(opts = {}) {
  const seed = opts.seed ?? Math.floor(Math.random() * 2 ** 31);
  const rnd = mulberry32(seed);
  const startSeat = opts.startSeat ?? (rnd() < 0.5 ? 0 : 1);
  const decks = { 1: [], 2: [], 3: [] };
  for (const c of CARDS) decks[c.tier].push(c.id);
  for (const t of [1, 2, 3]) shuffle(decks[t], rnd);
  const table = { 1: [], 2: [], 3: [] };
  for (const t of [1, 2, 3]) for (let i = 0; i < 4; i++) table[t].push(decks[t].pop());
  const nobles = shuffle(NOBLES.map(n => n.id), rnd).slice(0, 3); // players + 1
  return {
    seed,
    phase: 'playing',            // 'playing' | 'ended'
    bank: { w: 4, u: 4, g: 4, r: 4, k: 4, gold: 5 }, // 2-player counts
    decks,
    table,
    nobles,
    players: [emptyPlayer(), emptyPlayer()],
    names: opts.names || ['Player 1', 'Player 2'],
    turn: startSeat,
    startSeat,
    turnCount: 1,
    pending: null,               // {type:'discard',seat} | {type:'noble',seat,options:[ids]}
    finalRound: false,
    winner: null,                // 0 | 1 | 'tie'
    log: [],
  };
}

// ---------- derived values ----------

function totalTokens(p) {
  return GEMS.reduce((s, c) => s + p.tokens[c], 0);
}

function bonuses(p) {
  const b = { w: 0, u: 0, g: 0, r: 0, k: 0 };
  for (const id of p.cards) b[cardById.get(id).bonus]++;
  return b;
}

function points(p) {
  let pts = 0;
  for (const id of p.cards) pts += cardById.get(id).points;
  pts += p.nobles.length * 3;
  return pts;
}

// Cheapest legal payment (colored gems first, gold covers shortfall), or null.
function paymentFor(p, card) {
  const b = bonuses(p);
  const pay = { w: 0, u: 0, g: 0, r: 0, k: 0 };
  let gold = 0;
  for (const c of COLORS) {
    const need = Math.max(0, (card.cost[c] || 0) - b[c]);
    pay[c] = Math.min(need, p.tokens[c]);
    gold += need - pay[c];
  }
  if (gold > p.tokens.gold) return null;
  return { pay, gold };
}

function eligibleNobles(state, seat) {
  const b = bonuses(state.players[seat]);
  return state.nobles.filter(id => {
    const n = nobleById.get(id);
    return COLORS.every(c => b[c] >= (n.req[c] || 0));
  });
}

function canBuyAny(state, seat) {
  const p = state.players[seat];
  for (const t of [1, 2, 3]) for (const id of state.table[t]) {
    if (id && paymentFor(p, cardById.get(id))) return true;
  }
  return p.reserved.some(r => paymentFor(p, cardById.get(r.id)));
}

function canReserveAny(state, seat) {
  const p = state.players[seat];
  if (p.reserved.length >= RESERVE_LIMIT) return false;
  return [1, 2, 3].some(t => state.decks[t].length > 0 || state.table[t].some(Boolean));
}

function canTakeAny(state) {
  return COLORS.some(c => state.bank[c] > 0);
}

// ---------- logging ----------

function gemMark(c, n = 1) { return `{${c}}`.repeat(n); }

function cardLabel(card) {
  const pts = card.points > 0 ? ` ${card.points}pt` : '';
  return `a Tier ${card.tier} ${gemMark(card.bonus)} card${pts}`;
}

function log(state, seat, text) {
  state.log.push({ t: Date.now(), seat, text });
  if (state.log.length > 120) state.log.splice(0, state.log.length - 120);
}

// ---------- turn flow ----------

function afterAction(state, seat) {
  const p = state.players[seat];
  if (totalTokens(p) > TOKEN_LIMIT) {
    state.pending = { type: 'discard', seat, count: totalTokens(p) - TOKEN_LIMIT };
    return;
  }
  proceedNobles(state, seat);
}

function proceedNobles(state, seat) {
  const opts = eligibleNobles(state, seat);
  if (opts.length === 1) {
    awardNoble(state, seat, opts[0]);
    endTurn(state);
  } else if (opts.length > 1) {
    state.pending = { type: 'noble', seat, options: opts };
  } else {
    endTurn(state);
  }
}

function awardNoble(state, seat, nobleId) {
  state.nobles = state.nobles.filter(id => id !== nobleId);
  state.players[seat].nobles.push(nobleId);
  const n = nobleById.get(nobleId);
  log(state, seat, `${state.names[seat]} was visited by noble ${n.name} (+3pts)`);
}

function endTurn(state) {
  if (state.players.some(p => points(p) >= WIN_POINTS)) {
    if (!state.finalRound) {
      state.finalRound = true;
      log(state, null, `${WIN_POINTS} points reached — finishing the round`);
    }
  }
  const next = 1 - state.turn;
  if (state.finalRound && next === state.startSeat) {
    finishGame(state);
    return;
  }
  state.turn = next;
  state.turnCount++;
}

function finishGame(state) {
  state.phase = 'ended';
  const [a, b] = state.players.map(p => points(p));
  if (a !== b) state.winner = a > b ? 0 : 1;
  else if (state.players[0].cards.length !== state.players[1].cards.length) {
    // Tie-break: fewest development cards wins.
    state.winner = state.players[0].cards.length < state.players[1].cards.length ? 0 : 1;
  } else state.winner = 'tie';
  if (state.winner === 'tie') log(state, null, `It's a tie at ${a} points!`);
  else log(state, null, `${state.names[state.winner]} wins ${Math.max(a, b)}–${Math.min(a, b)}!`);
}

// ---------- actions ----------

function err(msg) { return { error: msg }; }

// action: {type:'take',gems} | {type:'reserve',tier,index|'deck'} |
//         {type:'buy',from:'table'|'reserve',tier,index} |
//         {type:'discard',gems} | {type:'noble',nobleId} | {type:'pass'}
function applyAction(state, seat, action) {
  if (state.phase !== 'playing') return err('The game is over');
  if (!action || typeof action !== 'object') return err('Bad action');
  const p = state.players[seat];

  if (state.pending) {
    if (state.pending.seat !== seat) return err('Waiting for your opponent');
    if (state.pending.type === 'discard') {
      if (action.type !== 'discard') return err('You must return gems down to 10 first');
      return doDiscard(state, seat, action);
    }
    if (state.pending.type === 'noble') {
      if (action.type !== 'noble') return err('Choose a noble first');
      return doNoble(state, seat, action);
    }
  }

  if (state.turn !== seat) return err('Not your turn');

  switch (action.type) {
    case 'take': return doTake(state, seat, action);
    case 'reserve': return doReserve(state, seat, action);
    case 'buy': return doBuy(state, seat, action);
    case 'pass': {
      if (canTakeAny(state) || canReserveAny(state, seat) || canBuyAny(state, seat)) {
        return err('You have a legal move — you cannot pass');
      }
      log(state, seat, `${state.names[seat]} passes`);
      afterAction(state, seat);
      return { ok: true };
    }
    default: return err('Unknown action');
  }
}

function doTake(state, seat, action) {
  const gems = action.gems || {};
  const colors = Object.keys(gems);
  if (colors.some(c => !COLORS.includes(c))) return err('You can only take gem tokens (not gold)');
  if (colors.length === 0) return err('Pick some gems first');
  const counts = colors.map(c => gems[c]);
  if (counts.some(n => n !== 1 && n !== 2)) return err('Invalid gem counts');

  const p = state.players[seat];
  if (counts.includes(2)) {
    // Two of a kind: exactly one color, pile must have 4+.
    if (colors.length !== 1) return err('Take 2 of one color OR up to 3 different colors');
    const c = colors[0];
    if (state.bank[c] < 4) return err(`Taking 2 requires at least 4 ${GEM_WORDS[c]} tokens in the supply`);
    state.bank[c] -= 2;
    p.tokens[c] += 2;
    log(state, seat, `${state.names[seat]} took ${gemMark(c, 2)}`);
  } else {
    // Distinct colors: must take 3 if 3+ piles are non-empty, otherwise all available.
    for (const c of colors) if (state.bank[c] < 1) return err(`No ${GEM_WORDS[c]} tokens left`);
    const available = COLORS.filter(c => state.bank[c] > 0).length;
    const required = Math.min(3, available);
    if (colors.length !== required) {
      return err(`You must take ${required} different gems (or 2 of one color)`);
    }
    for (const c of colors) { state.bank[c] -= 1; p.tokens[c] += 1; }
    log(state, seat, `${state.names[seat]} took ${colors.map(c => gemMark(c)).join('')}`);
  }
  afterAction(state, seat);
  return { ok: true };
}

function doReserve(state, seat, action) {
  const p = state.players[seat];
  if (p.reserved.length >= RESERVE_LIMIT) return err('You already have 3 reserved cards');
  const tier = action.tier;
  if (![1, 2, 3].includes(tier)) return err('Bad tier');

  let cardId, hidden;
  if (action.index === 'deck') {
    if (state.decks[tier].length === 0) return err('That deck is empty');
    cardId = state.decks[tier].pop();
    hidden = true;
  } else {
    const i = action.index;
    if (!(i >= 0 && i < 4) || !state.table[tier][i]) return err('No card there');
    cardId = state.table[tier][i];
    hidden = false;
    state.table[tier][i] = state.decks[tier].length ? state.decks[tier].pop() : null;
  }
  p.reserved.push({ id: cardId, hidden });

  let goldNote = '';
  if (state.bank.gold > 0) {
    state.bank.gold -= 1;
    p.tokens.gold += 1;
    goldNote = ` and took ${gemMark('gold')}`;
  }
  const what = hidden ? `a card from the Tier ${tier} deck` : cardLabel(cardById.get(cardId));
  log(state, seat, `${state.names[seat]} reserved ${what}${goldNote}`);
  afterAction(state, seat);
  return { ok: true };
}

function doBuy(state, seat, action) {
  const p = state.players[seat];
  let card;
  if (action.from === 'table') {
    const { tier, index: i } = action;
    if (![1, 2, 3].includes(tier) || !(i >= 0 && i < 4)) return err('Bad card');
    const cardId = state.table[tier][i];
    if (!cardId) return err('No card there');
    card = cardById.get(cardId);
    const payment = paymentFor(p, card);
    if (!payment) return err("You can't afford that card");
    state.table[tier][i] = state.decks[tier].length ? state.decks[tier].pop() : null;
    settle(state, p, card, payment);
  } else if (action.from === 'reserve') {
    const i = action.index;
    if (!(i >= 0 && i < p.reserved.length)) return err('Bad reserved card');
    card = cardById.get(p.reserved[i].id);
    const payment = paymentFor(p, card);
    if (!payment) return err("You can't afford that card");
    p.reserved.splice(i, 1);
    settle(state, p, card, payment);
  } else return err('Bad buy');

  log(state, seat, `${state.names[seat]} bought ${cardLabel(card)}${action.from === 'reserve' ? ' (from reserve)' : ''}`);
  afterAction(state, seat);
  return { ok: true };
}

function settle(state, p, card, payment) {
  for (const c of COLORS) {
    p.tokens[c] -= payment.pay[c];
    state.bank[c] += payment.pay[c];
  }
  p.tokens.gold -= payment.gold;
  state.bank.gold += payment.gold;
  p.cards.push(card.id);
}

function doDiscard(state, seat, action) {
  const p = state.players[seat];
  const gems = action.gems || {};
  const need = totalTokens(p) - TOKEN_LIMIT;
  let sum = 0;
  for (const c of Object.keys(gems)) {
    if (!GEMS.includes(c)) return err('Bad gem');
    const n = gems[c];
    if (!Number.isInteger(n) || n < 0) return err('Bad count');
    if (n > p.tokens[c]) return err(`You don't have that many ${GEM_WORDS[c]} tokens`);
    sum += n;
  }
  if (sum !== need) return err(`Return exactly ${need} token${need > 1 ? 's' : ''}`);
  const marks = [];
  for (const c of Object.keys(gems)) {
    p.tokens[c] -= gems[c];
    state.bank[c] += gems[c];
    if (gems[c] > 0) marks.push(gemMark(c, gems[c]));
  }
  log(state, seat, `${state.names[seat]} returned ${marks.join('')}`);
  state.pending = null;
  proceedNobles(state, seat);
  return { ok: true };
}

function doNoble(state, seat, action) {
  if (!state.pending.options.includes(action.nobleId)) return err('Pick one of the eligible nobles');
  state.pending = null;
  awardNoble(state, seat, action.nobleId);
  endTurn(state);
  return { ok: true };
}

// ---------- per-viewer sanitization ----------

function sanitize(state, viewerSeat) {
  const ended = state.phase === 'ended';
  return {
    phase: state.phase,
    bank: state.bank,
    deckCounts: { 1: state.decks[1].length, 2: state.decks[2].length, 3: state.decks[3].length },
    table: state.table,
    nobles: state.nobles,
    players: state.players.map((p, seat) => ({
      tokens: p.tokens,
      cards: p.cards,
      nobles: p.nobles,
      points: points(p),
      bonuses: bonuses(p),
      reserved: p.reserved.map(r =>
        (r.hidden && seat !== viewerSeat && !ended)
          ? { hidden: true, tier: cardById.get(r.id).tier }
          : { id: r.id, hidden: r.hidden }
      ),
    })),
    names: state.names,
    turn: state.turn,
    startSeat: state.startSeat,
    turnCount: state.turnCount,
    pending: state.pending,
    finalRound: state.finalRound,
    winner: state.winner,
    log: state.log.slice(-80),
    canPass: state.phase === 'playing' && !state.pending && viewerSeat === state.turn
      ? !(canTakeAny(state) || canReserveAny(state, viewerSeat) || canBuyAny(state, viewerSeat))
      : false,
  };
}

module.exports = {
  COLORS, GEMS, WIN_POINTS, TOKEN_LIMIT, RESERVE_LIMIT,
  cardById, nobleById,
  newGame, applyAction, sanitize,
  totalTokens, bonuses, points, paymentFor, eligibleNobles,
  canBuyAny, canReserveAny, canTakeAny,
};
