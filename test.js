// Engine tests: structural checks, rule unit cases, and fuzzed full games.
// Run: node test.js
const { CARDS, NOBLES } = require('./cards');
const G = require('./game');

let passed = 0, failed = 0;
function check(name, cond) {
  if (cond) { passed++; }
  else { failed++; console.error('FAIL:', name); }
}
function expectErr(name, res) { check(name + ' (rejected)', res && res.error); }
function expectOk(name, res) {
  if (res && res.error) console.error('  error was:', res.error);
  check(name + ' (accepted)', res && res.ok);
}

// ---------- structure ----------
check('90 cards', CARDS.length === 90);
check('10 nobles', NOBLES.length === 10);
check('tier counts', [40, 30, 20].every((n, i) => CARDS.filter(c => c.tier === i + 1).length === n));
for (const color of G.COLORS) {
  check(`color ${color} 8/6/4`, [8, 6, 4].every((n, i) =>
    CARDS.filter(c => c.tier === i + 1 && c.bonus === color).length === n));
}
check('all nobles 3pts', NOBLES.every(n => n.points === 3));

// ---------- helpers ----------
function fresh(seed, startSeat = 0) {
  return G.newGame({ seed, startSeat, names: ['A', 'B'] });
}
function give(p, gems) { for (const c of Object.keys(gems)) p.tokens[c] = gems[c]; }

// ---------- take rules ----------
{
  const s = fresh(1);
  expectOk('take 3 distinct', G.applyAction(s, 0, { type: 'take', gems: { w: 1, u: 1, g: 1 } }));
  check('bank decremented', s.bank.w === 3 && s.bank.u === 3 && s.bank.g === 3);
  check('player has 3 tokens', G.totalTokens(s.players[0]) === 3);
  check('turn advanced', s.turn === 1);

  expectErr('take 2 distinct when 3 available', G.applyAction(s, 1, { type: 'take', gems: { w: 1, u: 1 } }));
  expectErr('take gold directly', G.applyAction(s, 1, { type: 'take', gems: { gold: 1 } }));
  expectOk('take 2 same with 4 in bank', G.applyAction(s, 1, { type: 'take', gems: { r: 2 } }));
  check('bank r now 2', s.bank.r === 2);
  expectErr('take 2 same with <4 in bank', G.applyAction(s, 0, { type: 'take', gems: { r: 2 } }));
  expectErr('take 2 same + another color', G.applyAction(s, 0, { type: 'take', gems: { r: 2, w: 1 } }));
  expectErr('not your turn', G.applyAction(s, 1, { type: 'take', gems: { w: 1, u: 1, g: 1 } }));
}
{
  // Forced fewer than 3 when only 2 colors remain.
  const s = fresh(2);
  s.bank.w = 0; s.bank.u = 0; s.bank.g = 0;
  expectErr('must take all available when <3 colors', G.applyAction(s, 0, { type: 'take', gems: { r: 1 } }));
  expectOk('take 2 when only 2 colors left', G.applyAction(s, 0, { type: 'take', gems: { r: 1, k: 1 } }));
}

// ---------- reserve rules ----------
{
  const s = fresh(3);
  expectOk('reserve from table', G.applyAction(s, 0, { type: 'reserve', tier: 1, index: 0 }));
  const p = s.players[0];
  check('got gold with reserve', p.tokens.gold === 1);
  check('reserved not hidden', p.reserved.length === 1 && p.reserved[0].hidden === false);
  check('table refilled', s.table[1].filter(Boolean).length === 4);

  expectOk('reserve from deck', G.applyAction(s, 1, { type: 'reserve', tier: 2, index: 'deck' }));
  check('deck reserve hidden', s.players[1].reserved[0].hidden === true);

  // Fill seat 0 to the 3-reserve cap.
  expectOk('reserve #2', G.applyAction(s, 0, { type: 'reserve', tier: 1, index: 0 }));
  expectOk('opp move', G.applyAction(s, 1, { type: 'take', gems: { w: 1, u: 1, g: 1 } }));
  expectOk('reserve #3', G.applyAction(s, 0, { type: 'reserve', tier: 1, index: 0 }));
  expectOk('opp move 2', G.applyAction(s, 1, { type: 'take', gems: { w: 1, u: 1, g: 1 } }));
  expectErr('reserve #4 blocked', G.applyAction(s, 0, { type: 'reserve', tier: 1, index: 0 }));

  // Hidden reserve is masked for the opponent, visible to owner.
  const mine = G.sanitize(s, 1).players[1].reserved[0];
  const theirs = G.sanitize(s, 0).players[1].reserved[0];
  check('owner sees hidden reserve', mine.id && !('tier' in mine));
  check('opponent sees only tier', theirs.hidden === true && theirs.tier === 2 && !theirs.id);
}

// ---------- buy + payment ----------
{
  const s = fresh(4);
  // Make a known cheap card: find a table slot in tier 1 and check payment math with gold.
  const id = s.table[1][0];
  const card = G.cardById.get(id);
  const p = s.players[0];
  // Give exact cost minus one token, plus one gold.
  const cost = { w: 0, u: 0, g: 0, r: 0, k: 0, ...card.cost };
  const colorsNeeded = Object.keys(card.cost);
  const short = colorsNeeded[0];
  give(p, { ...cost, [short]: cost[short] - 1, gold: 1 });
  const pay = G.paymentFor(p, card);
  check('payment uses 1 gold', pay && pay.gold === 1);
  expectOk('buy with gold substitution', G.applyAction(s, 0, { type: 'buy', from: 'table', tier: 1, index: 0 }));
  check('card owned', p.cards.includes(id));
  check('tokens spent to zero', G.totalTokens(p) === 0);
  // Player's gold was injected by the test (not taken from the bank), so paying it in leaves 6.
  check('bank got gold back', s.bank.gold === 6);
  check('slot refilled', Boolean(s.table[1][0]) && s.table[1][0] !== id);
}
{
  // Bonuses reduce cost.
  const s = fresh(5);
  const p = s.players[0];
  // Give player three w-bonus cards directly.
  const wCards = CARDS.filter(c => c.bonus === 'w').slice(0, 3).map(c => c.id);
  p.cards.push(...wCards);
  const target = CARDS.find(c => (c.cost.w || 0) === 3 && Object.keys(c.cost).length === 1);
  check('found 3w-cost card', Boolean(target));
  // Place it on the table.
  s.table[1][0] = target.id;
  const pay = G.paymentFor(p, target);
  check('fully discounted card is free', pay && pay.gold === 0 && Object.values(pay.pay).every(v => v === 0));
  expectOk('buy discounted card with no tokens', G.applyAction(s, 0, { type: 'buy', from: 'table', tier: 1, index: 0 }));
}
{
  // Buy from reserve.
  const s = fresh(6);
  const p = s.players[0];
  const id = s.decks[1][s.decks[1].length - 1];
  expectOk('reserve from deck', G.applyAction(s, 0, { type: 'reserve', tier: 1, index: 'deck' }));
  expectOk('opp move', G.applyAction(s, 1, { type: 'take', gems: { w: 1, u: 1, g: 1 } }));
  const card = G.cardById.get(id);
  give(p, { w: 0, u: 0, g: 0, r: 0, k: 0, gold: 0, ...card.cost, gold: p.tokens.gold });
  // Ensure affordable even without gold by giving full cost.
  const res = G.applyAction(s, 0, { type: 'buy', from: 'reserve', index: 0 });
  expectOk('buy reserved card', res);
  check('reserve emptied', p.reserved.length === 0);
  check('owned', p.cards.includes(id));
}

// ---------- token limit / discard ----------
{
  const s = fresh(7);
  const p = s.players[0];
  give(p, { w: 3, u: 3, g: 2, r: 0, k: 0, gold: 0 }); // 8 tokens
  expectOk('take to 11', G.applyAction(s, 0, { type: 'take', gems: { r: 1, k: 1, g: 1 } }));
  check('discard pending', s.pending && s.pending.type === 'discard' && s.pending.seat === 0);
  check('turn not advanced during pending', s.turn === 0);
  expectErr('opponent cannot act during pending', G.applyAction(s, 1, { type: 'take', gems: { w: 1, u: 1, g: 1 } }));
  expectErr('wrong discard count', G.applyAction(s, 0, { type: 'discard', gems: { w: 2 } }));
  expectOk('discard 1', G.applyAction(s, 0, { type: 'discard', gems: { w: 1 } }));
  check('back to 10', G.totalTokens(p) === 10);
  check('turn advanced after discard', s.turn === 1 && !s.pending);
}
{
  // Reserve gold can push over the limit too.
  const s = fresh(8);
  const p = s.players[0];
  give(p, { w: 2, u: 2, g: 2, r: 2, k: 2, gold: 0 }); // 10 tokens
  expectOk('reserve at 10 tokens', G.applyAction(s, 0, { type: 'reserve', tier: 1, index: 0 }));
  check('discard pending after reserve gold', s.pending && s.pending.type === 'discard');
  expectOk('discard gold allowed', G.applyAction(s, 0, { type: 'discard', gems: { gold: 1 } }));
}

// ---------- nobles ----------
{
  const s = fresh(9);
  const p = s.players[0];
  // Force known nobles and give matching bonuses via direct cards.
  s.nobles = ['n1', 'n3', 'n4']; // n1: 4g+4r, n3: 4u+4w, n4: 4k+4w
  const g4 = CARDS.filter(c => c.bonus === 'g').slice(0, 4).map(c => c.id);
  const r3 = CARDS.filter(c => c.bonus === 'r').slice(0, 3).map(c => c.id);
  p.cards.push(...g4, ...r3);
  // Buying a 4th red card should trigger n1 automatically.
  const red = CARDS.filter(c => c.bonus === 'r')[3];
  s.table[1][0] = red.id;
  give(p, { ...{ w: 0, u: 0, g: 0, r: 0, k: 0, gold: 0 }, ...Object.fromEntries(Object.entries(red.cost)) , gold: 4});
  expectOk('buy triggering noble', G.applyAction(s, 0, { type: 'buy', from: 'table', tier: 1, index: 0 }));
  check('noble auto-awarded', p.nobles.includes('n1'));
  check('noble removed from pool', !s.nobles.includes('n1'));
  check('noble worth 3', G.points(p) >= 3);
}
{
  // Two nobles at once -> player must choose.
  const s = fresh(10);
  const p = s.players[0];
  s.nobles = ['n3', 'n4', 'n1']; // n3: 4u+4w, n4: 4k+4w
  const u4 = CARDS.filter(c => c.bonus === 'u').slice(0, 4).map(c => c.id);
  const k4 = CARDS.filter(c => c.bonus === 'k').slice(0, 4).map(c => c.id);
  const w3 = CARDS.filter(c => c.bonus === 'w').slice(0, 3).map(c => c.id);
  p.cards.push(...u4, ...k4, ...w3);
  const white = CARDS.filter(c => c.bonus === 'w')[3];
  s.table[1][0] = white.id;
  give(p, { w: 0, u: 0, g: 0, r: 0, k: 0, gold: 4 });
  expectOk('buy triggering two nobles', G.applyAction(s, 0, { type: 'buy', from: 'table', tier: 1, index: 0 }));
  check('noble choice pending', s.pending && s.pending.type === 'noble' && s.pending.options.length === 2);
  expectErr('cannot pick ineligible noble', G.applyAction(s, 0, { type: 'noble', nobleId: 'n1' }));
  expectOk('pick noble', G.applyAction(s, 0, { type: 'noble', nobleId: 'n4' }));
  check('only one noble gained', p.nobles.length === 1);
  check('other noble stays', s.nobles.includes('n3'));
}

// ---------- endgame ----------
{
  // Non-starting player reaches 15 -> game ends immediately (equal turns done).
  const s = fresh(11, 0);
  const p1 = s.players[1];
  const big = CARDS.filter(c => c.points === 4).slice(0, 4); // 16 pts held
  p1.cards.push(...big.map(c => c.id).slice(0, 3)); // 12 pts
  const last = big[3];
  s.turn = 1;
  s.table[3][0] = last.id;
  give(p1, { w: 0, u: 0, g: 0, r: 0, k: 0, gold: 10 });
  expectOk('p1 buys to 16', G.applyAction(s, 1, { type: 'buy', from: 'table', tier: 3, index: 0 }));
  check('game ended (round complete)', s.phase === 'ended');
  check('winner is seat 1', s.winner === 1);
}
{
  // Starting player reaches 15 -> opponent gets one final turn.
  const s = fresh(12, 0);
  const p0 = s.players[0];
  const big = CARDS.filter(c => c.points === 4);
  p0.cards.push(...big.slice(0, 3).map(c => c.id));
  s.table[3][0] = big[3].id;
  give(p0, { w: 0, u: 0, g: 0, r: 0, k: 0, gold: 10 });
  expectOk('p0 buys to 16', G.applyAction(s, 0, { type: 'buy', from: 'table', tier: 3, index: 0 }));
  check('game continues for final turn', s.phase === 'playing' && s.finalRound && s.turn === 1);
  expectOk('p1 final turn', G.applyAction(s, 1, { type: 'take', gems: { w: 1, u: 1, g: 1 } }));
  check('game ended after final turn', s.phase === 'ended');
  check('winner seat 0', s.winner === 0);
}
{
  // Tie-break: same points, fewer cards wins.
  const s = fresh(13, 0);
  const four = CARDS.filter(c => c.points === 4);
  const two = CARDS.filter(c => c.points === 2);
  s.players[0].cards.push(...four.slice(0, 4).map(c => c.id));           // 16 pts, 4 cards
  s.players[1].cards.push(...four.slice(4, 8).map(c => c.id).concat(two.slice(0, 2).map(c => c.id))); // 16+4=20? no
  // Simpler: directly finish and compare — p0 16pts/4cards, p1 16pts/8cards
  s.players[1].cards = two.slice(0, 8).map(c => c.id); // 16 pts, 8 cards
  s.turn = 1; s.finalRound = true; s.startSeat = 0;
  expectOk('p1 last take', G.applyAction(s, 1, { type: 'take', gems: { w: 1, u: 1, g: 1 } }));
  check('tie broken by fewest cards', s.phase === 'ended' && s.winner === 0);
}

// ---------- fuzz: full random games with invariants ----------
// Seeded policy RNG so failures are reproducible.
let rnd = null;
function lcg(seed) { let x = seed >>> 0; return () => (x = (x * 1664525 + 1013904223) >>> 0) / 2 ** 32; }

function legalMoves(s, seat) {
  const moves = [];
  const p = s.players[seat];
  if (s.pending) {
    if (s.pending.type === 'discard') {
      const over = G.totalTokens(p) - 10;
      // Build one valid random discard set.
      const gems = { w: 0, u: 0, g: 0, r: 0, k: 0, gold: 0 };
      let left = over;
      const pool = [];
      for (const c of G.GEMS) for (let i = 0; i < p.tokens[c]; i++) pool.push(c);
      while (left > 0) {
        const i = Math.floor(rnd() * pool.length);
        gems[pool[i]]++; pool.splice(i, 1); left--;
      }
      return [{ type: 'discard', gems }];
    }
    if (s.pending.type === 'noble') {
      return s.pending.options.map(id => ({ type: 'noble', nobleId: id }));
    }
  }
  // buys
  for (const t of [1, 2, 3]) s.table[t].forEach((id, i) => {
    if (id && G.paymentFor(p, G.cardById.get(id))) moves.push({ type: 'buy', from: 'table', tier: t, index: i, _buy: true });
  });
  p.reserved.forEach((r, i) => {
    if (G.paymentFor(p, G.cardById.get(r.id))) moves.push({ type: 'buy', from: 'reserve', index: i, _buy: true });
  });
  // takes
  const avail = G.COLORS.filter(c => s.bank[c] > 0);
  const need = Math.min(3, avail.length);
  if (need > 0) {
    for (let tries = 0; tries < 3; tries++) {
      const pick = [...avail].sort(() => rnd() - 0.5).slice(0, need);
      moves.push({ type: 'take', gems: Object.fromEntries(pick.map(c => [c, 1])) });
    }
  }
  for (const c of G.COLORS) if (s.bank[c] >= 4) moves.push({ type: 'take', gems: { [c]: 2 } });
  // reserves
  if (p.reserved.length < 3) {
    for (const t of [1, 2, 3]) {
      if (s.decks[t].length) moves.push({ type: 'reserve', tier: t, index: 'deck' });
      s.table[t].forEach((id, i) => { if (id) moves.push({ type: 'reserve', tier: t, index: i }); });
    }
  }
  if (moves.length === 0) moves.push({ type: 'pass' });
  return moves;
}

function checkInvariants(s, tag) {
  for (const c of G.COLORS) {
    const total = s.bank[c] + s.players[0].tokens[c] + s.players[1].tokens[c];
    if (total !== 4) throw new Error(`${tag}: ${c} tokens leaked (${total})`);
  }
  const gold = s.bank.gold + s.players[0].tokens.gold + s.players[1].tokens.gold;
  if (gold !== 5) throw new Error(`${tag}: gold leaked (${gold})`);
  for (const c of G.GEMS) {
    if (s.bank[c] < 0 || s.players.some(p => p.tokens[c] < 0)) throw new Error(`${tag}: negative tokens`);
  }
  const cardCount = [1, 2, 3].reduce((n, t) => n + s.decks[t].length + s.table[t].filter(Boolean).length, 0)
    + s.players.reduce((n, p) => n + p.cards.length + p.reserved.length, 0);
  if (cardCount !== 90) throw new Error(`${tag}: card count ${cardCount}`);
  for (const p of s.players) {
    if (p.reserved.length > 3) throw new Error(`${tag}: reserve overflow`);
    if (!s.pending && G.totalTokens(p) > 10) throw new Error(`${tag}: token limit breached`);
  }
  const nobleCount = s.nobles.length + s.players[0].nobles.length + s.players[1].nobles.length;
  if (nobleCount !== 3) throw new Error(`${tag}: noble count ${nobleCount}`);
}

let fuzzFailed = 0, totalTurns = 0, endedGames = 0, nobleGames = 0;
for (let seed = 100; seed < 400; seed++) {
  const s = fresh(seed, seed % 2);
  rnd = lcg(seed * 7 + 1);
  let steps = 0;
  try {
    while (s.phase === 'playing' && steps < 2000) {
      const seat = s.pending ? s.pending.seat : s.turn;
      const moves = legalMoves(s, seat);
      // Greedy-ish policy: buy when possible so games finish.
      const buys = moves.filter(m => m._buy);
      const pick = (buys.length && rnd() < 0.9)
        ? buys[Math.floor(rnd() * buys.length)]
        : moves[Math.floor(rnd() * moves.length)];
      delete pick._buy;
      const res = G.applyAction(s, seat, pick);
      if (res.error) throw new Error(`legal move rejected: ${JSON.stringify(pick)} -> ${res.error}`);
      checkInvariants(s, `seed ${seed} step ${steps}`);
      steps++;
    }
    if (s.phase !== 'ended') throw new Error(`seed ${seed}: game did not finish in 2000 steps`);
    if (s.winner === null) throw new Error(`seed ${seed}: no winner set`);
    const winPts = s.winner === 'tie' ? G.points(s.players[0]) : G.points(s.players[s.winner]);
    if (winPts < 15) throw new Error(`seed ${seed}: winner has ${winPts} < 15 pts`);
    endedGames++;
    totalTurns += s.turnCount;
    if (s.players.some(p => p.nobles.length > 0)) nobleGames++;
  } catch (e) {
    fuzzFailed++;
    console.error('FUZZ FAIL:', e.message);
    if (fuzzFailed > 5) break;
  }
}
check('fuzz: 300 games clean', fuzzFailed === 0);
console.log(`fuzz: ${endedGames} games completed, avg ${(totalTurns / endedGames).toFixed(1)} turns, ${nobleGames} games saw a noble visit`);

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
