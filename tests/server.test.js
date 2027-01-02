const test = require('node:test');
const assert = require('node:assert/strict');
const { createServer } = require('../server.js');
const R = require('../js/engine.js');
const AI = require('../js/ai.js');

async function up(t) {
  const server = createServer({ botDelay: 0 });
  await new Promise(ok => server.listen(0, '127.0.0.1', ok));
  t.after(() => { server.close(); server.closeAllConnections(); });
  const base = `http://127.0.0.1:${server.address().port}`;
  const post = async (path, body) => {
    const r = await fetch(base + path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    return { status: r.status, ...(await r.json()) };
  };
  return { base, post };
}
async function table(post, opts = {}) {
  const a = await post('/api/rooms', { name: 'Ana', ...opts });
  const b = await post(`/api/rooms/${a.code}/join`, { name: 'Luis' });
  const more = await Promise.all((opts.more || []).map(name => post(`/api/rooms/${a.code}/join`, { name })));
  const act = (who, action) => post(`/api/rooms/${a.code}/act`, { token: who.token, action });
  a.view = (await act(a, { t: 'start' })).view;
  return { a, b, more, act, code: a.code };
}
// Abre el canal de avisos y guarda la última vista recibida.
async function listen(base, who, t) {
  const stop = new AbortController(), box = { view: null, raw: '' };
  t.after(() => stop.abort());
  const res = await fetch(`${base}/api/rooms/${who.code}/events?token=${who.token}`, { signal: stop.signal });
  assert.equal(res.status, 200);
  (async () => {
    let buf = '';
    for await (const part of res.body.pipeThrough(new TextDecoderStream())) {
      buf += part;
      for (let i; (i = buf.indexOf('\n\n')) >= 0; buf = buf.slice(i + 2)) if (buf.startsWith('data: ')) { box.raw = buf.slice(6, i); box.view = JSON.parse(box.raw); }
    }
  })().catch(() => {});
  box.stop = () => stop.abort();
  box.until = async f => { for (let i = 0; i < 400; i++) { if (box.view && f(box.view)) return box.view; await new Promise(ok => setTimeout(ok, 5)); } assert.fail('no llegó la vista esperada'); };
  return box;
}

test('crear, esperar, entrar y sala completa', async t => {
  const { post } = await up(t);
  const a = await post('/api/rooms', { name: 'Ana' });
  assert.match(a.code, /^[A-Z]{5}$/);
  assert.equal(a.view.waiting, true);
  assert.equal((await post(`/api/rooms/${a.code}/check`, { token: a.token })).status, 200); // comprobar no ocupa sitio
  assert.equal((await post(`/api/rooms/${a.code}/check`, {})).status, 403);
  const b = await post(`/api/rooms/${a.code.toLowerCase()}/join`, { name: '<b>Ana</b>' });
  assert.deepEqual(b.view.people.map(p => p.name), ['Ana', 'bAna/b']);
  const c = await post(`/api/rooms/${a.code}/join`, { name: 'Ana' }), d = await post(`/api/rooms/${a.code}/join`, { name: 'Eva' });
  assert.equal(c.view.people[2].name, 'Ana 2');
  assert.equal(d.view.free, 0);
  assert.match((await post(`/api/rooms/${a.code}/join`, {})).error, /completa/);
  await post(`/api/rooms/${a.code}/leave`, { token: d.token }); // irse antes de empezar libera el sitio
  const act = (who, action) => post(`/api/rooms/${a.code}/act`, { token: who.token, action });
  assert.equal((await act(b, { t: 'start' })).status, 403);
  const go = await act(a, { t: 'start' });
  assert.equal(go.view.s.players.length, 3);
  assert.match((await post(`/api/rooms/${a.code}/join`, {})).error, /empezado/);
  assert.equal((await post('/api/rooms/ZZZZZ/join', {})).status, 404);
});

test('nadie recibe las cartas del otro ni el mazo', async t => {
  const { base, post } = await up(t);
  const { a, b, act } = await table(post);
  const ea = await listen(base, a, t), eb = await listen(base, b, t);
  let va = await ea.until(v => v.s), vb = await eb.until(v => v.s);
  const first = va.s.turn === 0 ? a : b;
  await act(first, { t: 'draw', from: 'stock' });
  va = await ea.until(v => v.s.phase === 'play'); vb = await eb.until(v => v.s.phase === 'play');
  for (const v of [va, vb]) {
    assert.ok(v.s.players[0].hand.every(c => c.id >= 0));
    assert.ok(v.s.players[1].hand.every(c => c === 0));
    assert.ok(v.s.stock.every(c => c === 0));
    assert.equal(v.s.discard.length, 1);
  }
  const waiting = first === a ? vb : va; // quien espera tampoco sabe qué se ha robado
  assert.equal(waiting.s.drawn, null);
  const mine = new Set(va.s.players[0].hand.map(c => c.id));
  assert.ok(vb.s.players[0].hand.every(c => !mine.has(c.id)));
});

test('rechaza jugadas fuera de turno, falsas o con ficha ajena', async t => {
  const { base, post } = await up(t);
  const { a, b, act, code } = await table(post);
  const [on, off] = a.view.s.turn === 0 ? [a, b] : [b, a];
  assert.equal((await act(off, { t: 'draw', from: 'stock' })).status, 409);
  assert.equal((await act({ token: 'x' }, { t: 'draw' })).status, 403);
  for (const bad of [null, 'draw', { t: 'meld' }, { t: 'zzz' }, { t: 'undo' }, { t: 'ready' }]) assert.ok((await act(on, bad)).status >= 400);
  const v = (await act(on, { t: 'draw', from: 'stock' })).view;
  const id = v.s.players[0].hand[0].id;
  assert.equal((await act(on, { t: 'meld', ids: [id, id, id] })).error, 'Hay cartas repetidas.');
  assert.equal((await act(on, { t: 'discard', id: 9999 })).status, 409);
  assert.equal((await fetch(`${base}/api/rooms/${code}/events?token=no`)).status, 403);
  for (const p of ['/server.js', '/package.json', '/../server.js', '/js/../server.js', '/js/%2e%2e/server.js']) assert.equal((await fetch(base + p)).status, 404, p);
});

test('partidas completas entre dos personas, con y sin rivales automáticos', async t => {
  const { base, post } = await up(t);
  await Promise.all([0, 1, 2].map(async bots => {
    const { a, b, act } = await table(post, { bots, min: bots * 30 === 60 ? 51 : bots * 30 });
    const ends = [await listen(base, a, t), await listen(base, b, t)], who = [a, b];
    await ends[0].until(v => v.s); await ends[1].until(v => v.s);
    let undone = false;
    for (let i = 0; i < 6000; i++) {
      const v = ends[0].view;
      if (v.s.phase === 'gameEnd') break;
      if (v.s.phase === 'roundEnd') {
        await act(a, { t: 'ready' });
        const half = await ends[1].until(x => x.ready[1]);
        assert.equal(half.s.phase, 'roundEnd'); // con una sola persona lista no se reparte
        await act(b, { t: 'ready' });
        await ends[0].until(x => x.s.round === v.s.round + 1); await ends[1].until(x => x.s.round === v.s.round + 1);
        continue;
      }
      if (v.s.turn > 1 || (bots && v.s.turn === 1 && ends[1].view.s.turn !== 0)) { await new Promise(ok => setTimeout(ok, 1)); continue; }
      const seat = v.s.turn, view = (await ends[seat].until(x => x.v >= v.v)).s;
      if (view.turn !== 0) continue;
      const a1 = AI.think(view);
      let r = await act(who[seat], a1);
      assert.equal(r.status, 200, r.error);
      if (!undone && a1.t === 'meld' && !r.view.s.phase.endsWith('End')) {
        undone = true;
        const back = await act(who[seat], { t: 'undo' });
        assert.equal(back.view.s.players[0].hand.length, view.players[0].hand.length);
        r = await act(who[seat], a1);
      }
      await Promise.all(ends.map(e => e.until(x => x.v >= r.view.v)));
    }
    const [x, y] = [ends[0].view.s, (await ends[1].until(v => v.s.phase === 'gameEnd')).s];
    assert.equal(x.phase, 'gameEnd');
    assert.equal(x.players[0].total, y.players.at(-1).total);
    assert.deepEqual(x.players.map(p => p.name).sort(), y.players.map(p => p.name).sort());
  }));
});

test('avisa de desconexiones, deja volver y cierra la sala', async t => {
  const { base, post } = await up(t);
  const { a, b, code } = await table(post);
  const ea = await listen(base, a, t), eb = await listen(base, b, t);
  await ea.until(v => v.online?.[1]);
  eb.stop();
  await ea.until(v => !v.online[1]);
  await listen(base, b, t);
  await ea.until(v => v.online[1]);
  await post(`/api/rooms/${code}/leave`, { token: b.token });
  await ea.until(v => v.closed);
  assert.equal((await post(`/api/rooms/${code}/join`, {})).status, 404);
});

test('partidas completas entre tres y cuatro personas', async t => {
  const { base, post } = await up(t);
  await Promise.all([{ more: ['Eva'] }, { more: ['Eva'], bots: 1 }, { more: ['Eva', 'Leo'] }].map(async opts => {
    const { a, b, more, act } = await table(post, opts), who = [a, b, ...more], n = who.length;
    const ends = await Promise.all(who.map(x => listen(base, x, t)));
    let v = await ends[0].until(x => x.s);
    assert.equal(v.s.players.length, n + (opts.bots || 0));
    for (let i = 0; i < 6000 && v.s.phase !== 'gameEnd'; i++) {
      if (v.s.phase === 'roundEnd') {
        for (const x of who) assert.equal((await act(x, { t: 'ready' })).status, 200);
        v = await ends[0].until(x => x.s.round === v.s.round + 1);
      } else if (v.s.turn >= n) {
        v = await ends[0].until(x => x.v > v.v);
      } else {
        const seat = v.s.turn, mine = await ends[seat].until(x => x.v >= v.v);
        assert.equal(mine.s.turn, 0);
        assert.ok(mine.s.players.slice(1).every(p => p.hand.every(c => c === 0)));
        const r = await act(who[seat], AI.think(mine.s));
        assert.equal(r.status, 200, r.error);
        v = await ends[0].until(x => x.v >= r.view.v);
      }
    }
    assert.equal(v.s.phase, 'gameEnd');
  }));
});
