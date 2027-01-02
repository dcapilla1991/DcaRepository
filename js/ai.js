/* Rival automático. Solo mira su propia mano y lo que está a la vista de todos. */
(function (root) {
  'use strict';
  const R = root.Remigio || require('./engine.js');

  // Distancia entre dos cartas del mismo palo; el as cuenta por abajo y por arriba.
  const gap = (a, b) => {
    const d = Math.abs(a.r - b.r);
    return a.r === 1 || b.r === 1 ? Math.min(d, 13 - d) : d;
  };
  // Cuánto prometen dos cartas juntas de cara a una combinación futura.
  function link(a, b) {
    if (a.r === b.r) return a.s === b.s ? 0 : 5;
    if (a.s !== b.s) return 0;
    return [0, 5, 3][gap(a, b)] || 0;
  }

  // En fácil, probabilidad de que el rival no vea una jugada buena que tiene delante.
  const MISS = 0.5;

  /* Siguiente jugada para el jugador en turno. */
  function think(s, rnd = Math.random) {
    const p = s.players[s.turn], hand = p.hand, hard = s.opts.level !== 'easy';
    const misses = () => !hard && rnd() < MISS;
    const spot = card => s.melds.find(m => R.fit(m, card));

    if (s.phase === 'draw') {
      const top = s.discard[s.discard.length - 1];
      const useful = top && (R.isJoker(top) || (p.openedAt && spot(top)) ||
        R.solver([...hand, top]).best().sets.flat().some(c => c.id === top.id) &&
        R.solver([...hand, top]).best().value > R.solver(hand).best().value);
      return { t: 'draw', from: useful && !misses() ? 'discard' : 'stock' };
    }

    const solved = R.solver(hand), passes = misses(); // si se despista, descarta sin bajar ni añadir
    if (!passes) for (const plan of [solved.best(), R.solver(hand, 'pts').best()])
      if (plan.sets.length && (p.openedAt || plan.pts >= s.opts.min))
        return { t: 'meld', ids: plan.sets.flat().map(c => c.id) };

    if (!passes && p.openedAt) {
      for (const card of hand) {
        if (R.isJoker(card) && hand.length > 2) continue; // el comodín se guarda salvo para cerrar
        const meld = spot(card);
        if (meld) return { t: 'lay', id: card.id, meld: meld.id };
      }
    }

    const next = s.players[(s.turn + 1) % s.players.length];
    const full = (1 << hand.length) - 1;
    let pick = null;
    hand.forEach((c, i) => {
      if (hand.length > 1 && (c.id === s.locked || (R.isJoker(c) && hand.some(o => !R.isJoker(o) && o.id !== s.locked)))) return;
      const rest = solved.best(full ^ (1 << i));
      let score = rest.value + R.handPts(c); // puntos colocados + puntos que me quito
      if (hard) {
        const kept = new Set(rest.sets.flat().map(o => o.id));
        for (const o of hand) if (o !== c && !R.isJoker(o) && !kept.has(o.id)) score -= link(c, o) * 1.4;
        if (spot(c)) score -= next.openedAt ? 8 : 3;               // se la regalo a quien pueda añadirla
        for (const o of next.taken) if (link(c, o)) score -= 3;    // el siguiente colecciona esto
      }
      if (!pick || score > pick.score) pick = { id: c.id, score };
    });
    return { t: 'discard', id: pick.id };
  }

  root.RemigioAI = { think };
  if (typeof module !== 'undefined') module.exports = root.RemigioAI;
})(globalThis);
