/* Motor del Remigio: reglas puras, sin DOM. El estado es JSON plano.
   Carta: { id, r, s } con r = 1..13 (0 = comodín) y s = 0..3 (picas, corazones, tréboles, diamantes). */
(function (root) {
  'use strict';

  const HAND = 10;
  const DEFAULTS = { rivals: 2, min: 0, limit: 100, level: 'easy' };
  const NAMES = ['Tú', 'Carmen', 'Paco', 'Lola'];

  const SUITS = ['picas', 'corazones', 'tréboles', 'diamantes'];
  const WORD = { 1: 'as', 11: 'jota', 12: 'reina', 13: 'rey' };

  const isJoker = c => c.r === 0;
  const nameOf = c => (isJoker(c) ? 'comodín' : `${WORD[c.r] || c.r} de ${SUITS[c.s]}`);
  const rankPts = r => (r === 1 || r === 14 ? 11 : Math.min(r, 10));
  const handPts = c => (isJoker(c) ? 25 : rankPts(c.r));
  const sum = (list, f) => list.reduce((t, x) => t + f(x), 0);

  function makeDeck() {
    const deck = [];
    for (let d = 0; d < 2; d++) {
      for (let s = 0; s < 4; s++) for (let r = 1; r <= 13; r++) deck.push({ id: deck.length, r, s });
      deck.push({ id: deck.length, r: 0, s: -1 }, { id: deck.length + 1, r: 0, s: -1 });
    }
    return deck;
  }

  function shuffle(list, rnd = Math.random) {
    for (let i = list.length - 1; i > 0; i--) {
      const j = Math.floor(rnd() * (i + 1));
      [list[i], list[j]] = [list[j], list[i]];
    }
    return list;
  }

  /* ¿Forman estas cartas UNA combinación? Devuelve null o
     { type: 'trio'|'escalera', cards: ordenadas, jokerAs: cartas que puede representar el comodín, pts } */
  function analyze(cards) {
    const n = cards.length;
    if (n < 3 || n > 13) return null;
    const nat = cards.filter(c => !isJoker(c));
    const joker = cards.find(isJoker);
    if (n - nat.length > 1) return null;

    if (n <= 4 && nat.every(c => c.r === nat[0].r)) {
      const suits = new Set(nat.map(c => c.s));
      if (suits.size !== nat.length) return null;
      const jokerAs = joker ? [0, 1, 2, 3].filter(s => !suits.has(s)).map(s => ({ r: nat[0].r, s })) : [];
      return { type: 'trio', cards: joker ? [...nat, joker] : nat, jokerAs, pts: n * rankPts(nat[0].r) };
    }

    if (!nat.every(c => c.s === nat[0].s)) return null;
    for (const ace of [1, 14]) { // el as vale por abajo (A-2-3) o por arriba (Q-K-A)
      const rank = c => (c.r === 1 ? ace : c.r);
      const run = nat.slice().sort((a, b) => rank(a) - rank(b));
      const ranks = run.map(rank);
      if (new Set(ranks).size !== ranks.length) return null;
      let lo = ranks[0], hi = ranks[ranks.length - 1], hole = 0;
      const span = hi - lo + 1;
      if (joker && span === nat.length) hole = hi < 14 ? ++hi : --lo;
      else if (joker && span === nat.length + 1) hole = ranks.find((r, i) => ranks[i + 1] !== r + 1) + 1;
      else if (span !== nat.length) continue;
      if (joker) run.splice(hole - lo, 0, joker);
      let pts = 0;
      for (let r = lo; r <= hi; r++) pts += r === 1 ? 1 : rankPts(r);
      return { type: 'escalera', cards: run, jokerAs: joker ? [{ r: hole === 14 ? 1 : hole, s: nat[0].s }] : [], pts };
    }
    return null;
  }

  /* Busca el mejor reparto de cartas (máx. ~12) en combinaciones disjuntas.
     best(mask): máximo de puntos de mano colocados, pudiendo sobrar cartas.
     exact(mask): igual, pero sin que sobre ninguna (null si es imposible). */
  function solver(cards, weigh = 'hand') {
    const n = cards.length, full = (1 << n) - 1;
    const pick = mask => cards.filter((_, i) => mask >> i & 1);
    const byLow = cards.map(() => []);
    for (let m = 7; m <= full; m++) {
      const sub = pick(m), info = analyze(sub);
      if (!info) continue;
      const w = (weigh === 'hand' ? sum(sub, handPts) : info.pts) + sub.length ** 2 / 1000; // desempate: combinaciones largas
      byLow[31 - Math.clz32(m & -m)].push({ m, w });
    }
    const search = loose => {
      const memo = new Map([[0, { w: 0, sets: [] }]]);
      return function go(mask) {
        if (memo.has(mask)) return memo.get(mask);
        const low = 31 - Math.clz32(mask & -mask);
        let top = loose ? go(mask & (mask - 1)) : null;
        for (const { m, w } of byLow[low]) {
          if ((m & mask) !== m) continue;
          const rest = go(mask ^ m);
          if (rest && (!top || rest.w + w > top.w)) top = { w: rest.w + w, sets: [m, ...rest.sets] };
        }
        memo.set(mask, top);
        return top;
      };
    };
    const wrap = f => (mask = full) => {
      const res = f(mask);
      return res && { value: Math.floor(res.w), sets: res.sets.map(m => pick(m)), pts: sum(res.sets, m => analyze(pick(m)).pts) };
    };
    return { best: wrap(search(true)), exact: wrap(search(false)) };
  }

  /* Qué pasa si se añade una carta a una combinación de la mesa: 'swap' recupera el comodín. */
  function fit(meld, card) {
    const info = analyze(meld.cards);
    if (info.jokerAs.some(c => c.r === card.r && c.s === card.s))
      return { kind: 'swap', cards: analyze(meld.cards.map(c => (isJoker(c) ? card : c))).cards };
    const grown = analyze([...meld.cards, card]);
    return grown && { kind: 'lay', cards: grown.cards };
  }

  function newGame(opts = {}, rnd = Math.random) {
    opts = { ...DEFAULTS, ...opts };
    const s = {
      opts, round: 0, history: [], starter: Math.floor(rnd() * (opts.rivals + 1)),
      players: NAMES.slice(0, opts.rivals + 1).map(name => ({ name, total: 0 })),
    };
    return deal(s, rnd);
  }

  function deal(s, rnd = Math.random) {
    const deck = shuffle(makeDeck(), rnd);
    s.round++;
    for (const p of s.players) Object.assign(p, { hand: deck.splice(0, HAND), openedAt: 0, taken: [], last: '' });
    s.discard = deck.splice(0, 1);
    s.stock = deck;
    s.melds = [];
    s.nextMeld = 1;
    s.turn = s.starter;
    s.starter = (s.starter + 1) % s.players.length;
    s.turnNo = 1;
    s.phase = 'draw'; // draw → play → … → roundEnd | gameEnd
    s.locked = null;  // carta cogida del descarte este turno
    s.drawn = null;
    s.result = null;
    s.log = [];       // jugadas de la ronda, para la interfaz
    return s;
  }

  function endRound(s, winner) {
    // Remigio: cerrar bajándolo todo en un solo turno. Los demás pagan doble.
    const remigio = winner >= 0 && s.players[winner].openedAt === s.turnNo;
    const points = s.players.map((p, i) => (i === winner ? 0 : sum(p.hand, handPts) * (remigio ? 2 : 1)));
    s.players.forEach((p, i) => { p.total += points[i]; });
    s.result = { winner, remigio, points };
    (s.history ||= []).push({ round: s.round, points });
    s.phase = 'roundEnd';
    if (s.players.some(p => p.total >= s.opts.limit)) {
      const low = Math.min(...s.players.map(p => p.total));
      s.phase = 'gameEnd';
      s.result.champions = s.players.flatMap((p, i) => (p.total === low ? [i] : []));
    }
  }

  const fail = msg => { throw new Error(msg); };

  /* Aplica una jugada del jugador en turno (modifica el estado). Lanza Error si no es legal.
     { t:'draw', from:'stock'|'discard' } · { t:'meld', ids } · { t:'lay', id, meld } · { t:'discard', id } */
  function apply(s, a, rnd = Math.random) {
    const p = s.players[s.turn];
    const take = id => p.hand.find(c => c.id === id) || fail('Esa carta no está en la mano.');
    const drop = ids => { p.hand = p.hand.filter(c => !ids.includes(c.id)); };

    if (a.t === 'draw') {
      if (s.phase !== 'draw') fail('Ya has robado en este turno.');
      let card;
      if (a.from === 'discard') {
        card = s.discard.pop() || fail('No hay descarte.');
        s.locked = card.id;
        p.taken.push(card);
      } else {
        card = s.stock.pop() || fail('No quedan cartas.');
      }
      s.drawn = card.id;
      p.hand.push(card);
      s.phase = 'play';
      return s;
    }

    if (s.phase !== 'play') fail(s.phase === 'draw' ? 'Primero roba una carta.' : 'La ronda ha terminado.');

    if (a.t === 'meld') {
      if (new Set(a.ids).size !== a.ids.length) fail('Hay cartas repetidas.');
      const cards = a.ids.map(take);
      const plan = cards.length > 2 && solver(cards, 'pts').exact();
      if (!plan) fail('Esas cartas no forman tríos ni escaleras.');
      if (!p.openedAt && plan.pts < s.opts.min) fail(`Para abrir necesitas ${s.opts.min} puntos y ahí hay ${plan.pts}.`);
      for (const set of plan.sets) s.melds.push({ id: s.nextMeld++, owner: s.turn, cards: analyze(set).cards });
      p.openedAt ||= s.turnNo;
      drop(a.ids);
    } else if (a.t === 'lay') {
      const card = take(a.id), meld = s.melds.find(m => m.id === a.meld) || fail('Esa combinación no existe.');
      if (!p.openedAt) fail('Antes de añadir cartas tienes que bajar una combinación tuya.');
      const f = fit(meld, card) || fail('Esa carta no encaja ahí.');
      drop([a.id]);
      if (f.kind === 'swap') p.hand.push(meld.cards.find(isJoker));
      meld.cards = f.cards;
    } else if (a.t === 'discard') {
      const card = take(a.id);
      if (a.id === s.locked && p.hand.length > 1) fail('No puedes soltar la carta que acabas de coger del descarte.');
      drop([a.id]);
      s.discard.push(card);
    } else fail('Jugada desconocida.');

    if (!p.hand.length) { endRound(s, s.turn); return s; }

    if (a.t === 'discard') {
      if (!s.stock.length) { // se baraja el descarte salvo la carta de arriba
        s.stock = shuffle(s.discard.splice(0, s.discard.length - 1), rnd);
        if (!s.stock.length) { endRound(s, -1); return s; }
      }
      s.turn = (s.turn + 1) % s.players.length;
      s.turnNo++;
      s.phase = 'draw';
      s.locked = s.drawn = null;
    }
    return s;
  }

  /* Como apply, pero además anota la jugada en palabras para que la vean todos. */
  function play(s, a, rnd) {
    const seat = s.turn, n = s.turnNo, p = s.players[seat], before = p.hand, top = s.discard[s.discard.length - 1];
    apply(s, a, rnd);
    const c = id => nameOf(before.find(x => x.id === id));
    const text = a.t === 'draw' ? (a.from === 'discard' ? `coge ${nameOf(top)} del descarte` : 'roba del mazo')
      : a.t === 'meld' ? `baja ${a.ids.map(c).join(', ')}`
        : a.t === 'discard' ? `suelta ${c(a.id)}`
          : p.hand.length === before.length ? `cambia ${c(a.id)} por un comodín` : `añade ${c(a.id)}`;
    p.last = a.t === 'meld' ? `baja ${a.ids.length} cartas` : text;
    (s.log ||= []).push({ n, seat, t: a.t, text });
    return s;
  }

  const api = { HAND, DEFAULTS, isJoker, handPts, nameOf, makeDeck, shuffle, analyze, solver, fit, newGame, deal, apply, play };
  root.Remigio = api;
  if (typeof module !== 'undefined') module.exports = api;
})(globalThis);
