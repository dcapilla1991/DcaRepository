/* Interfaz: pinta el estado del motor y convierte toques y arrastres en jugadas. */
{
  const R = Remigio, AI = RemigioAI, KEY = 'remigio.v1', ME = 0;
  const DELAY = { slow: 1500, normal: 750, fast: 280 }, GLIDE = { slow: 380, normal: 260, fast: 150 };
  const $ = id => document.getElementById(id);
  const calm = matchMedia('(prefers-reduced-motion: reduce)'), narrow = matchMedia('(max-width: 640px)');

  let net = null; // partida entre varios móviles: { code, token, v, live, lobby, online, ready, es }
  let s, undo = [], sel = new Set(), note = null, sortBy = 0, timer = 0;

  /* ---------- Preferencias y estadísticas (se guardan aparte de la partida) ---------- */
  const load = (key, base) => { try { return { ...base, ...JSON.parse(localStorage.getItem(key)) }; } catch { return { ...base }; } };
  const store = (key, value) => { try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* sin almacenamiento */ } };
  const NO_STATS = { rounds: 0, closed: 0, remigios: 0, games: 0, wins: 0, ties: 0, streak: 0, best: 0 };
  const prefs = load('remigio.prefs', { speed: 'normal', sound: 'on' });
  let stats = load('remigio.stats', NO_STATS);

  function record() { // se llama una sola vez, al cerrarse la ronda
    const { winner, remigio, champions } = s.result;
    stats.rounds++;
    if (winner === ME) { stats.closed++; if (remigio) stats.remigios++; }
    if (champions) {
      stats.games++;
      if (!champions.includes(ME)) stats.streak = 0;
      else if (champions.length > 1) stats.ties++; // un empate ni suma ni corta la racha
      else { stats.wins++; stats.best = Math.max(stats.best, ++stats.streak); }
    }
    store('remigio.stats', stats);
  }

  /* ---------- Sonido sintetizado ---------- */
  let audio;
  function wake() { // los navegadores solo dejan sonar tras un gesto
    if (prefs.sound !== 'on') return;
    try { audio ||= new AudioContext(); if (audio.state === 'suspended') audio.resume().catch(() => {}); } catch { /* sin audio */ }
  }
  function slide(at = 0, pitch = 2400) { // roce de carta: ruido filtrado muy corto
    const len = .07, buf = audio.createBuffer(1, audio.sampleRate * len, audio.sampleRate), d = buf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / d.length) ** 2;
    const src = audio.createBufferSource(), band = audio.createBiquadFilter(), vol = audio.createGain();
    src.buffer = buf; band.type = 'bandpass'; band.frequency.value = pitch; vol.gain.value = .5;
    src.connect(band).connect(vol).connect(audio.destination);
    src.start(audio.currentTime + at);
  }
  function tone(freq, at = 0, len = .25, level = .12) {
    const osc = audio.createOscillator(), vol = audio.createGain(), t = audio.currentTime + at;
    osc.type = 'triangle'; osc.frequency.value = freq;
    vol.gain.setValueAtTime(level, t); vol.gain.exponentialRampToValueAtTime(.001, t + len);
    osc.connect(vol).connect(audio.destination);
    osc.start(t); osc.stop(t + len);
  }
  const SOUNDS = {
    draw: () => slide(0, 3200),
    discard: () => slide(0, 1600),
    lay: () => slide(),
    meld: () => [0, .07, .14].forEach(t => slide(t)),
    turn: () => tone(660, .08, .18, .07),
    error: () => tone(170, 0, .16),
    win: () => [523, 659, 784, 1047].forEach((f, i) => tone(f, i * .11, .4)),
    lose: () => [392, 330, 262].forEach((f, i) => tone(f, i * .16, .4)),
  };
  function play(name) { if (prefs.sound === 'on' && audio?.state === 'running') SOUNDS[name](); }
  addEventListener('pointerdown', wake, true);
  addEventListener('keydown', wake, true);

  /* ---------- Dibujo de cartas ---------- */
  const SUIT = [
    'M16 2c4 6 12 10 12 17a6 6 0 0 1-10 4.5L20 30h-8l2-6.5A6 6 0 0 1 4 19C4 12 12 8 16 2z',
    'M16 29C8 22 3 17 3 11a6.5 6.5 0 0 1 13-2 6.5 6.5 0 0 1 13 2c0 6-5 11-13 18z',
    'M16 2a6.5 6.5 0 0 1 5.5 10A6.5 6.5 0 1 1 18 22.5L20 30h-8l2-7.5A6.5 6.5 0 1 1 10.5 12 6.5 6.5 0 0 1 16 2z',
    'M16 2l11 14-11 14L5 16z'];
  const RANK = ['', 'A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'];
  const pip = (n, cls = '') => `<svg class="${cls}" viewBox="0 0 32 32" aria-hidden="true"><path fill="currentColor" d="${SUIT[n]}"/></svg>`;
  const { nameOf } = R;

  const HATS = {
    11: '<path d="M14 24q17-15 34 0l-2 7H16z" fill="#1c4fa8"/><path d="M45 23q10-9 5-19-9 6-11 17z" fill="#ffc53d"/>',
    12: '<path d="M16 28q-7 22 0 32h30q7-10 0-32z" fill="#7a3b16"/><path d="M17 26l-2-13 9 6 7-11 7 11 9-6-2 13z" fill="#ffc53d"/><circle cx="31" cy="8" r="3" fill="#c8142f"/>',
    13: '<path d="M15 27l-3-19 11 9 8-14 8 14 11-9-3 19z" fill="#ffc53d"/><path d="M15 27h32v-5H15z" fill="#c8142f"/>',
  };
  const BEARD = '<path d="M19 40q0 21 12 23 12-2 12-23-6 5-12 5t-12-5z" fill="#7a3b16"/>';
  const figure = (r, red) => `<svg class="art f" viewBox="0 0 62 82" aria-hidden="true">
    ${r === 12 ? HATS[12] : ''}<path d="M4 82q1-25 27-25t27 25z" fill="${red ? '#c8142f' : '#1c4fa8'}"/><path d="M23 57h16l-8 25z" fill="#ffc53d"/>
    <path d="M19 27h24v16q0 14-12 14T19 43z" fill="#f2b98c"/><path d="M31 27h12v16q0 14-12 14z" fill="#e09f72"/>
    ${r === 13 ? BEARD : ''}${r === 12 ? HATS[12].slice(HATS[12].indexOf('/>') + 2) : HATS[r]}
    <circle cx="26" cy="37" r="2" fill="#241017"/><circle cx="36" cy="37" r="2" fill="#241017"/><path d="M27 48q4 3 8 0" stroke="#241017" stroke-width="2" fill="none" stroke-linecap="round"/></svg>`;
  const JESTER = `<svg class="art f" viewBox="0 0 62 82" aria-hidden="true"><path d="M8 82l5-22 9 7 9-10 9 10 9-7 5 22z" fill="#ffc53d"/>
    <path d="M18 34h26v10q0 15-13 15T18 44z" fill="#f2b98c"/><path d="M31 34h13v10q0 15-13 15z" fill="#e09f72"/>
    <path d="M31 36H15Q14 20 4 22 8 6 31 14z" fill="#c8142f"/><path d="M31 36h16q1-16 11-14Q54 6 31 14z" fill="#1c4fa8"/>
    <circle cx="5" cy="24" r="4" fill="#ffc53d"/><circle cx="57" cy="24" r="4" fill="#ffc53d"/>
    <circle cx="26" cy="42" r="2" fill="#241017"/><circle cx="37" cy="42" r="2" fill="#241017"/><path d="M24 49q7 7 14 0" stroke="#241017" stroke-width="2.5" fill="none" stroke-linecap="round"/></svg>`;
  const BACK = `<svg viewBox="0 0 50 70" preserveAspectRatio="none" aria-hidden="true"><defs><pattern id="tile" width="25" height="23.33" patternUnits="userSpaceOnUse">
    <path fill="#1c4fa8" d="M0 0h25v23.33H0z"/><path fill="#fff6e3" d="M12.5 1Q14 10 24 11.7 14 13 12.5 22.3 11 13 1 11.7 11 10 12.5 1z"/><circle cx="12.5" cy="11.7" r="3" fill="#ffc53d"/>
    <path fill="#7fb0ee" d="M0 0h6L0 6zM25 0v6l-6-6zM0 23.33v-6l6 6zM25 23.33h-6l6-6z"/></pattern></defs><path fill="url(#tile)" d="M0 0h50v70H0z"/></svg>`;

  function face(c) {
    if (R.isJoker(c)) return `<span class="idx x">★</span>${JESTER}`;
    return `<span class="idx ${c.r === 10 ? 'x' : ''}">${RANK[c.r]}${pip(c.s)}</span>${c.r > 10 ? figure(c.r, c.s % 2) : pip(c.s, 'art')}`;
  }
  const cls = c => `card ${c.s % 2 === 1 ? 'r' : ''}`;
  const plain = c => `<span class="${cls(c)}" data-c="${c.id}">${face(c)}</span>`;

  const SKIN = ['', '#f2b98c', '#d99a6c', '#f5c7a0'];
  const portrait = (i, name) => (i === 0 ? `<svg viewBox="0 0 46 46" aria-hidden="true"><circle cx="23" cy="23" r="23" fill="#ffc53d"/><text x="23" y="32" text-anchor="middle" font-family="Abril Fatface,Georgia,serif" font-size="26" fill="#241017">${[...name][0].toUpperCase()}</text></svg>` : `<svg viewBox="0 0 46 46" aria-hidden="true"><circle cx="23" cy="23" r="23" fill="${['', '#1c4fa8', '#ffc53d', '#e8647a'][i]}"/>
    ${['', '<path d="M10 40V20q0-14 13-14t13 14v20z" fill="#2a1410"/>', '', '<path d="M7 27Q3 6 23 5t16 22q-4 9-9 7H16q-6 2-9-7z" fill="#b5531c"/>'][i]}
    <path d="M9 46q1-12 14-12t14 12z" fill="${['', '#c8142f', '#4a0819', '#fff6e3'][i]}"/><path d="M15 17h16v9q0 10-8 10t-8-10z" fill="${SKIN[i]}"/>
    ${['', '<path d="M14 20q1-9 9-9t9 9q-8 1-10-4-3 4-8 4z" fill="#2a1410"/><circle cx="33" cy="13" r="4" fill="#c8142f"/>', '<path d="M12 17q11-14 22 0l3 2H11z" fill="#4a4a55"/><path d="M17 28q6-4 12 0-6 3-12 0z" fill="#5b4a42"/>', '<path d="M14 21q1-11 9-11t9 11q-9-6-18 0z" fill="#b5531c"/>'][i]}
    <circle cx="20" cy="23" r="1.4" fill="#241017"/><circle cx="26" cy="23" r="1.4" fill="#241017"/>${i === 2 ? '' : '<path d="M20 30q3 2.5 6 0" stroke="#241017" stroke-width="1.5" fill="none"/>'}</svg>`);

  /* ---------- Pintado ---------- */
  const mine = () => s.players[ME].hand;
  const myTurn = () => s.turn === ME && (s.phase === 'draw' || s.phase === 'play');
  const chosen = () => mine().filter(c => sel.has(c.id));

  function prompt() {
    if (s.phase === 'roundEnd' || s.phase === 'gameEnd') return 'Fin de la ronda.';
    if (s.turn !== ME) return net?.live && !net.online[s.turn] ? `${s.players[s.turn].name} se ha desconectado. Esperando a que vuelva…` : `Juega ${s.players[s.turn].name}…`;
    if (s.phase === 'draw') return 'Tu turno: roba del mazo o del descarte.';
    if (!s.players[ME].openedAt && s.opts.min) return `Baja al menos ${s.opts.min} puntos para abrir, o descarta.`;
    return 'Baja combinaciones o descarta una carta.';
  }

  function render() {
    const old = new Map([...document.querySelectorAll('main [data-c]')].map(e => [e.dataset.c, e.getBoundingClientRect()]));
    const focus = document.activeElement?.dataset?.c;
    const mark = chosen(), acting = myTurn() && s.phase === 'play', draw = myTurn() && s.phase === 'draw';
    const plan = mark.length > 2 && R.solver(mark, 'pts').exact();

    $('round').innerHTML = `<span>Ronda ${s.round}</span><b class="sep"> · </b><span>Tú: ${s.players[ME].total} de ${s.opts.limit}</span>`;
    $('rivals').className = s.players.length > 3 ? 'many' : '';
    $('rivals').innerHTML = s.players.slice(1).map((p, i) => `<div class="rival ${s.turn === i + 1 ? 'on' : ''}" data-seat="${i + 1}">${portrait(p.face ?? i + 1, p.name)}
      <b>${p.name}</b><span class="fan" aria-hidden="true">${'<i></i>'.repeat(p.hand.length)}</span><span class="pt">${p.total} pts</span>
      <span class="last"><span class="pts">${p.hand.length} ${p.hand.length === 1 ? 'carta' : 'cartas'}<span class="tot"> · ${p.total} pts</span></span><span class="move">${p.last ? `<b class="sep"> · </b>${p.last}` : ''}</span></span></div>`).join('');

    const top = s.discard[s.discard.length - 1];
    $('piles').innerHTML = `<button type="button" class="pile ${draw ? 'go' : ''}" id="stock" aria-label="Mazo, ${s.stock.length} cartas"><span class="card back">${BACK}</span><small>${s.stock.length}</small></button>
      <button type="button" class="pile ${draw || (acting && mark.length === 1) ? 'go' : ''}" id="discard" aria-label="Descarte: ${top ? nameOf(top) : 'vacío'}">${top ? plain(top) : '<span class="hole"></span>'}</button>`;

    const open = s.players[ME].openedAt;
    $('melds').innerHTML = s.melds.map(m => `<button type="button" class="meld ${acting && open && mark.length && mark.some(c => R.fit(m, c)) ? 'go' : ''}" data-meld="${m.id}" aria-label="Combinación de ${s.players[m.owner].name}: ${m.cards.map(nameOf).join(', ')}">${m.cards.map(plain).join('')}</button>`).join('')
      || '<p class="empty">Aquí irán los tríos y las escaleras que se bajen.</p>';

    const hand = mine(), split = narrow.matches && hand.length > 6 ? Math.ceil(hand.length / 2) : hand.length;
    $('hand').innerHTML = [hand.slice(0, split), hand.slice(split)].filter(r => r.length).map(row => `<div class="fila" style="--n:${row.length}${row.length === 1 ? ';grid-template-columns:var(--w);width:auto' : ''}">${row.map(c =>
      `<button type="button" class="${cls(c)} ${sel.has(c.id) ? 'sel' : ''} ${c.id === s.drawn && s.turn === ME ? 'new' : ''}" data-c="${c.id}" aria-pressed="${sel.has(c.id)}" aria-label="${nameOf(c)}">${face(c)}</button>`).join('')}</div>`).join('');

    $('status').textContent = note?.text || prompt();
    $('status').className = note?.bad ? 'bad' : '';
    $('btn-meld').textContent = plan ? `Bajar · ${plan.pts}` : 'Bajar';
    $('btn-meld').classList.toggle('off', !(acting && plan));
    $('btn-discard').classList.toggle('off', !(acting && mark.length === 1));
    $('btn-undo').classList.toggle('off', !undo.length);
    $('btn-hint').classList.toggle('off', !myTurn());
    $('btn-sort').textContent = sortBy % 2 ? 'Por número' : 'Por palo';
    if (focus) document.querySelector(`#hand [data-c="${focus}"]`)?.focus();
    fly(old);
  }

  // Cada carta viaja desde donde estaba (o desde el mazo o la mano del rival) hasta su sitio nuevo.
  function fly(old) {
    if (calm.matches || !old.size) return;
    for (const el of document.querySelectorAll('main [data-c]')) {
      const to = el.getBoundingClientRect();
      const from = old.get(el.dataset.c) || (el.closest('#hand') ? $('stock') : document.querySelector(`[data-seat="${lastSeat}"]`))?.getBoundingClientRect();
      if (!from) continue;
      const dx = from.left - to.left, dy = from.top - to.top;
      if (Math.abs(dx) + Math.abs(dy) < 4) continue;
      el.animate([{ transform: `translate(${dx}px,${dy}px)` }, { transform: 'none' }], { duration: GLIDE[prefs.speed], easing: 'cubic-bezier(.2,.8,.3,1)' });
    }
  }
  let lastSeat = 1;

  // El foco inicial va a un botón del final: se vuelve arriba para leer desde el título.
  const show = id => { $(id).showModal(); $(id).scrollTop = 0; };

  /* ---------- Partida ---------- */
  const pack = () => ({ s, undo, sortBy });
  function save() { if (!net?.live) try { localStorage.setItem(KEY, JSON.stringify(pack())); } catch { /* sin almacenamiento se juega igual */ } }
  const say = (text, bad) => { note = text ? { text, bad } : null; };

  const ended = () => s.phase === 'roundEnd' || s.phase === 'gameEnd';

  /* Hace una jugada. Contra la máquina se aplica aquí; entre móviles la decide el servidor. */
  function act(a) {
    if (net?.live) return send(a);
    const seat = s.turn, copy = JSON.stringify(s);
    try { R.play(s, a); } catch (e) { play('error'); say(e.message, true); render(); return false; }
    lastSeat = seat || 1;
    if (seat === ME) undo = a.t === 'meld' || a.t === 'lay' ? [...undo, copy] : [];
    sel.clear();
    say('');
    if (ended()) { record(); play(s.result.winner === ME ? 'win' : 'lose'); }
    else { play(a.t); if (seat !== ME && s.turn === ME) play('turn'); }
    settle();
    return true;
  }

  function settle() {
    clearTimeout(timer);
    if (s.phase === 'roundEnd' || s.phase === 'gameEnd') { undo = []; timer = setTimeout(showEnd, 700); }
    else if (s.turn !== ME && !net?.live) timer = setTimeout(rivalPlays, DELAY[prefs.speed]);
    save();
    render();
  }

  function rivalPlays() {
    if (document.querySelector('dialog[open]')) { timer = setTimeout(rivalPlays, 400); return; } // pausa con un diálogo abierto
    act(AI.think(s));
  }

  function start(opts) {
    s = R.newGame(opts);
    undo = []; sel.clear(); say('');
    sortHand();
    settle();
  }

  function sortHand() {
    const high = c => (c.r === 1 ? 14 : c.r || 99);
    mine().sort(sortBy % 2 ? (a, b) => (a.s < 0) - (b.s < 0) || a.s - b.s || high(a) - high(b) : (a, b) => high(a) - high(b) || a.s - b.s);
  }

  function showEnd() {
    const { winner, remigio, points, champions } = s.result, over = s.phase === 'gameEnd';
    $('end-title').textContent = over
      ? (champions.length > 1 ? 'Partida empatada' : champions[0] === ME ? '¡Ganas la partida!' : `${who(champions[0])} gana la partida`)
      : winner < 0 ? 'Ronda sin cierre' : winner === ME ? (remigio ? '¡Remigio!' : '¡Has cerrado!') : `${who(winner)} cierra${remigio ? ' con remigio' : ''}`;
    $('end-text').textContent = (remigio ? 'Remigio: los demás pagan el doble. ' : '') +
      (over ? 'Gana quien menos puntos suma.' : winner < 0 ? 'Se agotaron las cartas y cada uno suma su mano.' : `La partida acaba cuando alguien llega a ${s.opts.limit}.`);
    $('end-rows').innerHTML = s.players.map((p, i) => ({ p, i })).sort((a, b) => a.p.total - b.p.total).map(({ p, i }) =>
      `<div class="score"><b>${who(i)}</b><span>+${points[i]}</span><span class="big">${p.total}</span>${p.hand.length ? `<div class="cards">${p.hand.map(c => `<span class="${cls(c)}">${face(c)}</span>`).join('')}</div>` : ''}</div>`).join('');
    const waits = net?.live && net.ready[ME];
    $('btn-next').textContent = waits ? 'Esperando a los demás…' : over ? (net?.live ? 'Revancha' : 'Jugar otra partida') : 'Siguiente ronda';
    $('btn-next').disabled = Boolean(waits);
    $('btn-quit').hidden = !net?.live;
    if (!$('dlg-end').open) show('dlg-end'); // ya puede estar abierto: solo cambia el botón
  }

  /* ---------- Acciones del jugador ---------- */
  const canPlay = () => {
    if (s.turn !== ME) say('Espera a tu turno.', true);
    else if (s.phase === 'draw') say('Primero roba una carta.', true);
    else if (s.phase === 'play') return true;
    play('error');
    render();
    return false;
  };
  const warn = text => { play('error'); say(text, true); render(); };

  function drawFrom(from) {
    if (s.turn !== ME) return warn('Espera a tu turno.');
    act({ t: 'draw', from });
  }
  function discard(id) {
    if (!canPlay()) return;
    if (id === undefined) {
      if (sel.size !== 1) return warn('Marca una sola carta para descartarla.');
      [id] = sel;
    }
    act({ t: 'discard', id });
  }
  async function layOn(meldId, ids) {
    if (!canPlay()) return;
    if (!ids.length) return warn('Marca antes las cartas que quieres añadir.');
    // Se prueban en cualquier orden: con un 9 en la mesa, 10 y J entran aunque se marcaran al revés.
    let left = ids, moved = true;
    while (left.length && moved && s.phase === 'play') {
      const meld = s.melds.find(m => m.id === meldId);
      const id = s.players[ME].openedAt ? left.find(x => R.fit(meld, mine().find(c => c.id === x))) : left[0];
      moved = await act({ t: 'lay', id: id ?? left[0], meld: meldId });
      left = left.filter(x => x !== id);
    }
  }

  $('btn-meld').onclick = () => {
    if (!canPlay()) return;
    if (sel.size < 3) return warn('Marca al menos tres cartas que formen un trío o una escalera.');
    act({ t: 'meld', ids: [...sel] });
  };
  $('btn-discard').onclick = () => discard();
  $('btn-undo').onclick = () => {
    if (!undo.length) return warn('No hay nada que deshacer en este turno.');
    if (net?.live) return send({ t: 'undo' });
    s = JSON.parse(undo.pop());
    sel.clear(); say('');
    settle();
  };
  $('btn-hint').onclick = () => {
    if (!myTurn()) return warn('Espera a tu turno.');
    const a = AI.think({ ...s, opts: { ...s.opts, level: 'hard' } }), c = id => nameOf(mine().find(x => x.id === id));
    sel = new Set(a.ids || (a.id === undefined ? [] : [a.id]));
    say(a.t === 'draw' ? (a.from === 'stock' ? 'Pista: roba del mazo.' : 'Pista: coge la carta del descarte.')
      : a.t === 'meld' ? 'Pista: baja las cartas marcadas.'
        : a.t === 'lay' ? `Pista: añade ${c(a.id)} a la combinación donde encaja.` : `Pista: descarta ${c(a.id)}.`);
    render();
  };
  $('btn-sort').onclick = () => { sortBy = (sortBy + 1) % 2; sortHand(); save(); render(); };

  $('piles').onclick = e => {
    const pile = e.target.closest('.pile');
    if (!pile) return;
    if (pile.id === 'stock') return drawFrom('stock');
    if (s.turn === ME && s.phase === 'play') return discard();
    drawFrom('discard');
  };
  $('melds').onclick = e => {
    const m = e.target.closest('.meld');
    if (m) layOn(+m.dataset.meld, chosen().map(c => c.id));
  };

  /* Tocar marca; arrastrar reordena, descarta o añade a una combinación. */
  let drag = null;
  const toggle = id => { sel.has(id) ? sel.delete(id) : sel.add(id); say(''); render(); };
  $('hand').addEventListener('click', e => { if (e.detail === 0) { const el = e.target.closest('[data-c]'); if (el) toggle(+el.dataset.c); } }); // teclado
  $('hand').addEventListener('pointerdown', e => {
    const el = e.target.closest('[data-c]');
    if (el && e.isPrimary && !e.button) drag = { id: +el.dataset.c, x: e.clientX, y: e.clientY, on: false };
  });
  addEventListener('pointermove', e => {
    if (!drag || !e.isPrimary) return;
    const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
    if (!drag.on && Math.hypot(dx, dy) < 8) return;
    drag.on = true;
    const el = document.querySelector(`#hand [data-c="${drag.id}"]`); // se busca cada vez: un rival puede haber repintado
    if (el) { el.classList.add('drag'); el.style.translate = `${dx}px ${dy}px`; }
  });
  addEventListener('pointercancel', () => { if (drag) { drag = null; render(); } });
  addEventListener('pointerup', e => {
    if (!drag || !e.isPrimary) return;
    const { id, on } = drag;
    drag = null;
    if (!on) return toggle(id);
    const at = document.elementsFromPoint(e.clientX, e.clientY), hit = q => at.map(x => x.closest(q)).find(Boolean);
    const meld = hit('.meld');
    if (meld) return layOn(+meld.dataset.meld, [id]);
    if (hit('#discard')) return discard(id);
    if (hit('#hand')) {
      const others = [...document.querySelectorAll('#hand [data-c]')].filter(x => +x.dataset.c !== id);
      const rows = others.map(x => ({ id: +x.dataset.c, b: x.getBoundingClientRect() }));
      const row = rows.filter(o => e.clientY >= o.b.top - 6 && e.clientY <= o.b.bottom + 6);
      const line = row.length ? row : rows;
      const next = line.find(o => e.clientX < o.b.left + 14);
      const hand = mine(), card = hand.find(c => c.id === id), rest = hand.filter(c => c !== card);
      const pos = next ? rest.findIndex(c => c.id === next.id) : line.length ? rest.findIndex(c => c.id === line[line.length - 1].id) + 1 : 0;
      rest.splice(pos, 0, card);
      s.players[ME].hand = rest;
      save();
    }
    render();
  });

  /* ---------- Diálogos ---------- */
  $('btn-rules').onclick = () => show('dlg-rules');
  $('btn-menu').onclick = () => {
    for (const k of ['speed', 'sound']) $('form-prefs').elements[k].value = prefs[k];
    show('dlg-menu');
  };
  $('form-prefs').onsubmit = e => e.preventDefault();
  $('form-prefs').onchange = e => {
    prefs[e.target.name] = e.target.value;
    store('remigio.prefs', prefs);
    wake();
    if (e.target.value === 'on') setTimeout(play, 80, 'meld'); // muestra de cómo suena
  };
  const who = i => (i === ME ? 'Tú' : s.players[i].name);
  $('btn-log').onclick = () => {
    const turns = new Map();
    for (const { n, seat, text } of s.log || []) turns.has(n) ? turns.get(n).moves.push(text) : turns.set(n, { seat, moves: [text] });
    $('log').innerHTML = [...turns.values()].reverse().map(t => `<li><b class="${t.seat === ME ? 'me' : ''}">${who(t.seat)}:</b> ${t.moves.join('; ')}.</li>`).join('') || '<li>Todavía no ha jugado nadie en esta ronda.</li>';
    show('dlg-log');
  };
  function showStats() {
    const pct = (a, b) => (b ? `${Math.round(a / b * 100)} %` : '–');
    $('stats').innerHTML = [[stats.games, 'partidas jugadas'], [stats.wins, 'ganadas'], [pct(stats.wins, stats.games), 'de victorias'],
      [stats.streak, 'racha actual'], [stats.best, 'mejor racha'], [stats.ties, 'empates'],
      [stats.rounds, 'rondas jugadas'], [stats.closed, 'cerradas por ti'], [stats.remigios, 'remigios tuyos']].map(([n, t]) => `<div><b>${n}</b><span>${t}</span></div>`).join('');
    const rows = s.history || [];
    $('history').innerHTML = rows.length ? `<table><thead><tr><th>Ronda</th>${s.players.map((_, i) => `<th>${who(i)}</th>`).join('')}</tr></thead>
      <tbody>${rows.map(h => `<tr><td>${h.round}</td>${h.points.map(p => `<td>${p}</td>`).join('')}</tr>`).join('')}</tbody>
      <tfoot><tr><td>Total</td>${s.players.map(p => `<td>${p.total}</td>`).join('')}</tr></tfoot></table>` : '<p>Aparecerá al terminar la primera ronda.</p>';
    $('btn-reset').textContent = 'Borrar estadísticas';
  }
  $('btn-stats').onclick = () => { showStats(); show('dlg-stats'); };
  $('btn-reset').onclick = () => { // pide confirmación en el propio botón
    if ($('btn-reset').textContent !== '¿Seguro? Borrar') { $('btn-reset').textContent = '¿Seguro? Borrar'; return; }
    stats = { ...NO_STATS };
    store('remigio.stats', stats);
    showStats();
  };
  $('btn-new').onclick = () => {
    if (net) return openOnline();
    for (const k of ['rivals', 'level', 'min', 'limit']) $('form-new').elements[k].value = s.opts[k];
    show('dlg-new');
  };
  for (const b of document.querySelectorAll('[data-close]')) b.onclick = () => b.closest('dialog').close();
  $('form-new').onsubmit = e => {
    e.preventDefault();
    const f = new FormData(e.target);
    $('dlg-new').close();
    start({ rivals: +f.get('rivals'), min: +f.get('min'), limit: +f.get('limit'), level: f.get('level') });
  };
  $('dlg-end').oncancel = e => e.preventDefault();
  $('btn-next').onclick = () => {
    if (net?.live) return send({ t: 'ready' });
    $('dlg-end').close();
    if (s.phase === 'gameEnd') return start(s.opts);
    R.deal(s);
    sortHand();
    settle();
  };
  narrow.addEventListener('change', render);

  /* ---------- Partida entre varios móviles ---------- */
  const ROOM = 'remigio.sala';
  const keep = value => { try { value ? localStorage.setItem(ROOM, JSON.stringify(value)) : localStorage.removeItem(ROOM); } catch { /* sin almacenamiento no se podrá volver tras recargar */ } };
  const clean = name => String(name).replace(/[<>&"'`]/g, '') || 'Jugador';

  async function call(path, body) {
    let r, data;
    try {
      r = await fetch(path, body && { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
      data = await r.json();
    } catch { throw Object.assign(new Error('No hay conexión con el servidor. Inténtalo otra vez.'), { status: 0 }); }
    if (!r.ok) throw Object.assign(new Error(data.error || 'Error del servidor.'), { status: r.status });
    return data;
  }

  async function send(action) {
    const room = net;
    if (room.busy) return false;
    room.busy = true;
    try {
      const { view } = await call(`api/rooms/${room.code}/act`, { token: room.token, action });
      if (net !== room) return false;
      sel.clear();
      receive(view);
      return true;
    } catch (e) {
      if (net === room) warn(e.message);
      return false;
    } finally { room.busy = false; }
  }

  function connect() {
    const room = net;
    room.es?.close();
    room.es = new EventSource(`api/rooms/${room.code}/events?token=${encodeURIComponent(room.token)}`);
    room.es.onopen = () => { room.lost = false; };
    room.es.onmessage = e => {
      if (net !== room) return;
      const view = JSON.parse(e.data);
      if (view.closed) return leave('Alguien ha salido y la partida se ha cerrado.');
      receive(view);
    };
    room.es.onerror = async () => {
      if (net !== room) return;
      room.lost = true;
      if (room.live) { say('Sin conexión. Reintentando…', true); render(); }
      if (room.es.readyState !== EventSource.CLOSED) return; // el navegador reintenta solo
      try { await call(`api/rooms/${room.code}/check`, { token: room.token }); } catch (err) {
        if (net === room && err.status === 404) return leave('La partida ya no existe en el servidor.');
      }
      setTimeout(() => { if (net === room) connect(); }, 2500);
    };
  }
  // Al volver de otra aplicación, el móvil puede haber cortado el canal sin avisar.
  document.addEventListener('visibilitychange', () => { if (net && !document.hidden) connect(); });

  function receive(view) {
    if (view.v < net.v) return;
    if (view.waiting) {
      Object.assign(net, { v: view.v, lobby: view });
      if ($('dlg-online').open) openOnline();
      return;
    }
    const first = !net.live, before = first ? null : s, same = view.v === net.v;
    Object.assign(net, { v: view.v, live: true, online: view.online, ready: view.ready });
    if (same && !first) { say(''); render(); return; }
    clearTimeout(timer);
    s = view.s;
    for (const p of s.players) p.name = clean(p.name);
    undo = view.canUndo ? [0] : [];
    say('');
    if (!before || before.round !== s.round || before.phase.endsWith('End') && !ended()) { sel.clear(); sortHand(); }
    else { // se respeta el orden que cada cual da a su mano; lo nuevo, al final
      const at = new Map(before.players[ME].hand.map((c, i) => [c.id, i]));
      mine().sort((a, b) => (at.get(a.id) ?? 99) - (at.get(b.id) ?? 99));
      sel = new Set(chosen().map(c => c.id));
    }
    const last = s.log[s.log.length - 1];
    lastSeat = last?.seat || 1;
    if (before) {
      if (ended() && !before.phase.endsWith('End')) play(s.result.winner === ME ? 'win' : 'lose');
      else if (!ended()) {
        if (last && s.log.length > before.log.length) play(last.t);
        if (s.turn === ME && before.turn !== ME) play('turn');
      }
    }
    if (first) { $('dlg-online').close(); $('dlg-new').close(); $('dlg-menu').close(); $('dlg-end').close(); }
    if (ended()) { if ($('dlg-end').open) showEnd(); else timer = setTimeout(showEnd, 700); }
    else if ($('dlg-end').open) $('dlg-end').close();
    render();
  }

  // Deja la sala y recupera la partida contra la máquina que estuviera guardada.
  function leave(reason) {
    const room = net;
    net = null;
    room.es?.close();
    keep(null);
    if (!reason) call(`api/rooms/${room.code}/leave`, { token: room.token }).catch(() => {});
    for (const d of document.querySelectorAll('dialog[open]')) d.close();
    if (room.live) { clearTimeout(timer); sel.clear(); say(''); bootSolo(); }
    if (reason) { openOnline(); note2(reason); }
  }

  const note2 = text => { $('on-note').textContent = text; };
  async function openOnline(code = '') {
    note2('');
    $('on-form').hidden = Boolean(net);
    $('on-room').hidden = !net;
    $('on-none').hidden = true;
    if (net) {
      $('online-title').textContent = net.live ? 'Partida en curso' : 'Sala de espera';
      $('on-code').textContent = net.code;
      $('on-invite').hidden = Boolean(net.live);
      $('on-link').textContent = net.link;
      const { people = [], host, seat, free } = net.lobby || {};
      $('on-people').innerHTML = people.map((p, i) => `<li>${clean(p.name)}${i === seat ? ' (tú)' : p.online ? '' : ' (sin conexión)'}</li>`).join('');
      $('btn-start').hidden = !host || people.length < 2;
      $('on-wait').textContent = !net.lobby ? 'Conectando…' : people.length < 2 ? 'Esperando a que entre alguien…'
        : !host ? `Empezará cuando ${clean(people[0].name)} pulse «Empezar».`
          : free ? 'Pulsa «Empezar» cuando estéis todos. Después ya no podrá entrar nadie más.' : 'Ya no cabe nadie más. Pulsa «Empezar».';
      if (!$('dlg-online').open) show('dlg-online');
      return;
    }
    $('online-title').textContent = 'Jugar con otras personas';
    $('on-name').value ||= prefs.name || '';
    if (code) $('on-input').value = code;
    $('on-create').hidden = Boolean(code);
    if (!$('dlg-online').open) show('dlg-online');
    try { if (!(await call('api/remigio')).remigio) throw 0; } catch {
      if (net) return;
      $('on-form').hidden = true;
      $('on-none').hidden = false;
    }
  }

  async function enter(path, body) {
    const name = $('on-name').value.trim();
    if (!name) { note2('Escribe tu nombre para que los demás te reconozcan.'); $('on-name').focus(); return; }
    prefs.name = name;
    store('remigio.prefs', prefs);
    note2('Conectando…');
    try {
      const { code, token, view } = await call(path, { name, ...body });
      net = { code, token, v: 0, live: false };
      net.link = await invite(code);
      keep({ code, token, link: net.link });
      history.replaceState(null, '', location.pathname + location.search);
      connect();
      receive(view);
      if (view.waiting) openOnline();
    } catch (e) { note2(e.message); }
  }
  async function invite(code) {
    let { origin } = location;
    if (/^(localhost|127\.|\[::1\])/.test(location.hostname)) { // «localhost» no sirve desde otro móvil
      const { lan } = await call('api/remigio');
      if (lan) origin = `${location.protocol}//${lan}${location.port ? ':' + location.port : ''}`;
    }
    return `${origin}${location.pathname}#sala-${code}`;
  }

  function resumeOnline() {
    const code = location.hash.match(/^#sala-([A-Za-z]{5})$/)?.[1].toUpperCase();
    const saved = load(ROOM, {});
    if (saved.token && (!code || code === saved.code)) {
      net = { ...saved, v: 0, live: false };
      connect();
      openOnline();
    } else if (code) openOnline(code);
  }
  addEventListener('hashchange', () => { if (!net) resumeOnline(); });

  for (const id of ['btn-online', 'btn-online-2']) $(id).onclick = () => { $('dlg-new').close(); $('dlg-menu').close(); openOnline(); };
  $('on-form').onsubmit = e => {
    e.preventDefault();
    const code = $('on-input').value.trim().toUpperCase();
    if (!/^[A-Z]{5}$/.test(code)) { note2('El código tiene cinco letras.'); $('on-input').focus(); return; }
    enter(`api/rooms/${code}/join`, {});
  };
  $('btn-create').onclick = () => {
    const f = new FormData($('on-form'));
    enter('api/rooms', { bots: +f.get('bots'), min: +f.get('omin'), limit: +f.get('olimit'), level: f.get('olevel') });
  };
  $('btn-start').onclick = async () => {
    const room = net;
    note2('');
    try {
      const { view } = await call(`api/rooms/${room.code}/act`, { token: room.token, action: { t: 'start' } });
      if (net === room) receive(view);
    } catch (e) { note2(e.message); }
  };
  $('btn-share').onclick = async () => {
    try {
      if (navigator.share) return await navigator.share({ title: 'Remigio', text: `Juega conmigo al Remigio. Código: ${net.code}`, url: net.link });
      await navigator.clipboard.writeText(net.link);
      note2('Enlace copiado.');
    } catch (e) {
      if (e?.name === 'AbortError') return;
      getSelection().selectAllChildren($('on-link')); // sin https no hay portapapeles: queda marcado
      note2(document.execCommand?.('copy') ? 'Enlace copiado.' : 'Mantén pulsado el enlace para copiarlo.');
    }
  };
  for (const id of ['btn-leave', 'btn-quit']) $(id).onclick = () => leave();

  /* ---------- Arranque: se retoma la partida guardada ---------- */
  function boot(data) {
    bootSolo(data);
    resumeOnline();
  }
  function bootSolo(data) {
    try { data = data?.s ? data : JSON.parse(localStorage.getItem(KEY)); } catch { data = null; }
    if (data?.s?.players) {
      ({ s, undo = [], sortBy = 0 } = data);
      settle();
    } else start();
  }
  const hot = window.claude?.hot; // solo existe al publicarlo como artefacto de Claude
  hot?.snapshot?.(pack);
  if (hot?.ready) hot.ready(boot); else boot(hot?.data);
}
