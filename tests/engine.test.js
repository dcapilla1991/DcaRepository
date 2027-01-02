const test = require('node:test');
const assert = require('node:assert/strict');
const R = require('../js/engine.js');
const AI = require('../js/ai.js');

let uid = 1000;
// 'KS' = rey de picas, '10H', 'AD', '*' = comodín
const card = t => t === '*' ? { id: uid++, r: 0, s: -1 }
  : { id: uid++, r: { A: 1, J: 11, Q: 12, K: 13 }[t.slice(0, -1)] || +t.slice(0, -1), s: 'SHCD'.indexOf(t.slice(-1)) };
const cards = t => t.split(' ').map(card);
const type = t => R.analyze(cards(t))?.type ?? null;
const rng = seed => () => { seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 2 ** 32; };

// Mesa preparada: el jugador 0 ya ha robado y le toca jugar.
function table(hand, { melds = [], opened = true, min = 0 } = {}) {
  const s = R.newGame({ rivals: 1, min }, rng(1));
  Object.assign(s, { turn: 0, phase: 'play', turnNo: 5, nextMeld: 10 });
  s.players[0].hand = cards(hand);
  s.players[0].openedAt = opened ? 1 : 0;
  s.melds = melds.map((m, i) => ({ id: i + 1, owner: 1, cards: R.analyze(cards(m)).cards }));
  return s;
}
const ids = (s, ...idx) => idx.map(i => s.players[0].hand[i].id);

test('la baraja tiene 108 cartas con id único y 4 comodines', () => {
  const d = R.makeDeck();
  assert.equal(d.length, 108);
  assert.equal(new Set(d.map(c => c.id)).size, 108);
  assert.equal(d.filter(R.isJoker).length, 4);
});

test('tríos', () => {
  assert.equal(type('7S 7H 7D'), 'trio');
  assert.equal(type('7S 7H 7D 7C'), 'trio');
  assert.equal(type('7S 7H *'), 'trio');
  assert.equal(type('7S 7S 7D'), null);
  assert.equal(type('7S 7H'), null);
  assert.equal(type('7S 7H 7D 7C *'), null);
  assert.equal(type('7S * *'), null);
});

test('escaleras', () => {
  assert.equal(type('6H 4H 5H'), 'escalera');
  assert.equal(type('AS 2S 3S'), 'escalera');
  assert.equal(type('QS KS AS'), 'escalera');
  assert.equal(type('KS AS 2S'), null);
  assert.equal(type('4H 5H 6S'), null);
  assert.equal(type('4H * 6H'), 'escalera');
  assert.equal(type('4H * 7H'), null);
  assert.equal(type('4H 4H 5H'), null);
});

test('puntos y papel del comodín', () => {
  assert.equal(R.analyze(cards('AS 2S 3S')).pts, 6);
  assert.equal(R.analyze(cards('QS KS AS')).pts, 31);
  assert.deepEqual(R.analyze(cards('4H * 6H')).jokerAs, [{ r: 5, s: 1 }]);
  assert.deepEqual(R.analyze(cards('QS KS *')).jokerAs, [{ r: 1, s: 0 }]);
  assert.deepEqual(R.analyze(cards('KS AS *')).jokerAs, [{ r: 12, s: 0 }]);
  assert.equal(R.analyze(cards('7S 7H *')).jokerAs.length, 2);
});

test('el solucionador reparte varias combinaciones a la vez', () => {
  const { sets } = R.solver(cards('7S 7H 7D 8D 9D 10D')).exact();
  assert.equal(sets.length, 2);
  assert.equal(R.solver(cards('7S 7H 7D 2C')).exact(), null);
  assert.equal(R.solver(cards('7S 7H 7D 2C')).best().value, 21);
});

test('la apertura exige el mínimo, y suma varias combinaciones', () => {
  const s = table('KS KH KD 7C 8C 9C 2H 4D', { opened: false, min: 51 });
  assert.throws(() => R.apply(s, { t: 'meld', ids: ids(s, 0, 1, 2) }), /51/);
  R.apply(s, { t: 'meld', ids: ids(s, 0, 1, 2, 3, 4, 5) });
  assert.equal(s.melds.length, 2);
  assert.equal(s.players[0].hand.length, 2);
});

test('añadir a la mesa y recuperar el comodín', () => {
  const s = table('5H 8H 2C', { melds: ['4H * 6H'] });
  R.apply(s, { t: 'lay', id: ids(s, 0)[0], meld: 1 });
  assert.ok(s.players[0].hand.some(R.isJoker));
  assert.throws(() => R.apply(s, { t: 'lay', id: ids(s, 0)[0], meld: 1 }), /encaja/);
  const closed = table('5H 2C', { melds: ['4H * 6H'], opened: false });
  assert.throws(() => R.apply(closed, { t: 'lay', id: ids(closed, 0)[0], meld: 1 }), /Antes/);
});

test('no se puede soltar la carta recién cogida del descarte', () => {
  const s = table('5H 2C');
  s.phase = 'draw';
  R.apply(s, { t: 'draw', from: 'discard' });
  assert.throws(() => R.apply(s, { t: 'discard', id: s.locked }), /descarte/);
});

test('cerrar puntúa las manos; hacerlo de golpe es remigio y dobla', () => {
  for (const opened of [true, false]) {
    const s = table('7S 7H 7D 2C', { opened });
    s.players[1].hand = cards('KS AS * 4D');
    R.apply(s, { t: 'meld', ids: ids(s, 0, 1, 2) });
    R.apply(s, { t: 'discard', id: ids(s, 0)[0] });
    assert.equal(s.result.remigio, !opened);
    assert.deepEqual(s.result.points, [0, opened ? 50 : 100]);
    assert.deepEqual(s.history, [{ round: 1, points: s.result.points }]);
  }
});

test('la IA completa partidas legales sin perder cartas', () => {
  for (const level of ['easy', 'hard']) for (const min of [0, 30, 51]) for (const rivals of [1, 2, 3]) for (let seed = 0; seed < 4; seed++) {
    const rnd = rng(seed * 97 + rivals), s = R.newGame({ level, min, rivals }, rnd);
    let steps = 0;
    while (s.phase !== 'gameEnd') { // cada ronda deja una fila en el marcador
      if (s.phase === 'roundEnd') R.deal(s, rnd);
      R.apply(s, AI.think(s, rnd), rnd);
      const all = [...s.stock, ...s.discard, ...s.players.flatMap(p => p.hand), ...s.melds.flatMap(m => m.cards)];
      assert.equal(new Set(all.map(c => c.id)).size, 108);
      assert.equal(all.length, 108);
      assert.ok(s.melds.every(m => R.analyze(m.cards)));
      assert.ok(++steps < 20000, 'partida interminable');
    }
    s.players.forEach((p, i) => assert.equal(p.total, s.history.reduce((t, h) => t + h.points[i], 0)));
    assert.equal(s.history.length, s.round);
  }
});

test('en fácil el rival se despista; en difícil baja siempre que puede', () => {
  const play = (level, roll) => {
    const s = table('7S 7H 7D 2C KH', { opened: false });
    s.opts.level = level;
    return AI.think(s, () => roll).t;
  };
  assert.equal(play('easy', 0), 'discard');
  assert.equal(play('easy', 0.99), 'meld');
  assert.equal(play('hard', 0), 'meld');
});

test('el nivel fácil gana menos rondas que el difícil', () => {
  const rnd = rng(7), wins = [0, 0];
  for (let i = 0; i < 200; i++) {
    const s = R.newGame({ rivals: 1 }, rnd);
    while (s.phase === 'draw' || s.phase === 'play')
      R.apply(s, AI.think({ ...s, opts: { ...s.opts, level: s.turn ? 'easy' : 'hard' } }, rnd), rnd);
    if (s.result.winner >= 0) wins[s.result.winner]++;
  }
  assert.ok(wins[0] > wins[1] * 1.5, `difícil ${wins[0]}, fácil ${wins[1]}`);
});
