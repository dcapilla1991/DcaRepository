/* Servidor de Remigio: sirve la web y las partidas entre móviles. Sin dependencias.
   Manda el servidor: guarda el estado, valida cada jugada y a cada jugador le envía solo lo que puede ver.
   Las salas viven en memoria: se pierden si el proceso se reinicia y exigen una única instancia. */
'use strict';
const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const R = require('./js/engine.js');
const AI = require('./js/ai.js');

const FILES = {
  '/': ['index.html', 'text/html'], '/index.html': ['index.html', 'text/html'], '/css/style.css': ['css/style.css', 'text/css'],
  ...Object.fromEntries(['engine', 'ai', 'ui'].map(f => [`/js/${f}.js`, [`js/${f}.js`, 'text/javascript']])),
};
const LETTERS = 'ABCDEFGHJKMNPQRSTUVWXYZ'; // sin I, L ni O, que se confunden
const SEATS = 4, MAX_ROOMS = 500, HOUR = 3600e3;
const BOTS = [{ name: 'Paco', face: 2 }, { name: 'Lola', face: 3 }];
const rnd = () => crypto.randomInt(2 ** 32) / 2 ** 32;

class Refused extends Error { constructor(status, msg) { super(msg); this.status = status; } }
const refuse = (status, msg) => { throw new Refused(status, msg); };

const cleanName = v => String(v ?? '').replace(/[<>&"'`\p{C}]/gu, '').trim().slice(0, 14);
const oneOf = (v, list, base) => (list.includes(v) ? v : base);

/* Lo que ve un jugador: él siempre es el asiento 0; las manos ajenas y el mazo son solo un número de cartas. */
function viewFor(room, seat) {
  const base = { v: room.v, code: room.code };
  if (!room.s) { // sala de espera
    return {
      ...base, waiting: true, host: seat === 0, seat, free: SEATS - room.bots - room.seats.length,
      people: room.seats.map(x => ({ name: x.name, online: x.streams.size > 0 })),
    };
  }
  const humans = room.seats.length;
  const s = room.s, n = s.players.length, over = s.phase === 'roundEnd' || s.phase === 'gameEnd';
  const turnTo = i => (i - seat + n) % n, rotate = list => list.map((_, i) => list[(i + seat) % n]);
  const blank = list => list.map(() => 0);
  return {
    ...base,
    online: rotate(s.players.map((_, i) => i >= humans || room.seats[i].streams.size > 0)),
    ready: rotate(s.players.map((_, i) => i >= humans || room.seats[i].ready)),
    canUndo: s.turn === seat && room.undo.length > 0,
    s: {
      opts: s.opts, round: s.round, turnNo: s.turnNo, phase: s.phase, turn: turnTo(s.turn),
      players: rotate(s.players).map((p, i) => ({
        name: p.name, face: p.face, total: p.total, openedAt: p.openedAt, taken: p.taken, last: p.last,
        hand: i === 0 || over ? p.hand : blank(p.hand),
      })),
      stock: blank(s.stock),
      discard: s.discard.slice(-1),
      melds: s.melds.map(m => ({ ...m, owner: turnTo(m.owner) })),
      locked: s.turn === seat ? s.locked : null,
      drawn: s.turn === seat ? s.drawn : null,
      log: s.log.map(l => ({ ...l, seat: turnTo(l.seat) })),
      history: s.history.map(h => ({ round: h.round, points: rotate(h.points) })),
      result: s.result && {
        ...s.result, winner: s.result.winner < 0 ? -1 : turnTo(s.result.winner), points: rotate(s.result.points),
        ...(s.result.champions && { champions: s.result.champions.map(turnTo) }),
      },
    },
  };
}

function createServer({ botDelay = 900 } = {}) {
  const rooms = new Map();

  const send = room => {
    room.v++;
    room.touched = Date.now();
    room.seats.forEach((seat, i) => {
      if (!seat.streams.size) return;
      const msg = `data: ${JSON.stringify(viewFor(room, i))}\n\n`;
      for (const res of seat.streams) res.write(msg);
    });
  };

  function begin(room) {
    const humans = room.seats.length;
    room.s = R.newGame({ ...room.opts, rivals: humans + room.bots - 1 }, rnd);
    room.s.players.forEach((p, i) => {
      const who = i < humans ? { name: room.seats[i].name, face: 0 } : BOTS[i - humans];
      Object.assign(p, who);
    });
    room.undo = [];
    botTurn(room);
  }

  function botTurn(room) {
    clearTimeout(room.timer);
    if (room.s.turn < room.seats.length || !['draw', 'play'].includes(room.s.phase)) return;
    room.timer = setTimeout(() => {
      R.play(room.s, AI.think(room.s, rnd), rnd);
      send(room);
      botTurn(room);
    }, botDelay);
    room.timer.unref();
  }

  function newSeat(name) { return { name, token: crypto.randomBytes(18).toString('base64url'), streams: new Set(), ready: false }; }
  const ticket = (room, seat) => ({ code: room.code, token: room.seats[seat].token, view: viewFor(room, seat) });

  function create(body) {
    if (rooms.size >= MAX_ROOMS) refuse(503, 'Hay demasiadas partidas abiertas. Prueba más tarde.');
    let code;
    do code = Array.from({ length: 5 }, () => LETTERS[crypto.randomInt(LETTERS.length)]).join(''); while (rooms.has(code));
    const room = {
      code, v: 1, s: null, undo: [], timer: 0, touched: Date.now(), seats: [newSeat(cleanName(body.name) || 'Anfitrión')],
      bots: oneOf(body.bots, [0, 1, 2], 0),
      opts: {
        min: oneOf(body.min, [0, 30, 51], 0),
        limit: oneOf(body.limit, [100, 200, 300], 100), level: oneOf(body.level, ['easy', 'hard'], 'easy'),
      },
    };
    rooms.set(code, room);
    return ticket(room, 0);
  }

  function join(room, body) {
    if (room.s) refuse(409, 'Esa partida ya ha empezado.');
    if (room.seats.length + room.bots >= SEATS) refuse(409, 'Esa partida ya está completa: caben cuatro jugadores.');
    const base = cleanName(body.name) || 'Invitado';
    let name = base;
    for (let n = 2; room.seats.some(x => x.name === name); n++) name = `${base} ${n}`;
    room.seats.push(newSeat(name));
    send(room);
    return ticket(room, room.seats.length - 1);
  }

  function act(room, seat, a) {
    if (!a || typeof a !== 'object') refuse(400, 'Jugada desconocida.');
    if (a.t === 'start') { // empieza quien creó la partida, cuando ya están todos
      if (room.s) refuse(409, 'La partida ya ha empezado.');
      if (seat !== 0) refuse(403, 'Solo puede empezar quien creó la partida.');
      if (room.seats.length < 2) refuse(409, 'Todavía no ha entrado nadie más.');
      begin(room);
      return send(room);
    }
    const s = room.s || refuse(409, 'La partida todavía no ha empezado.');
    if (a.t === 'ready') { // la ronda siguiente empieza cuando todas las personas han visto el resultado
      if (!s.phase.endsWith('End')) refuse(409, 'La ronda sigue en juego.');
      room.seats[seat].ready = true;
      if (room.seats.every(x => x.ready)) {
        room.seats.forEach(x => { x.ready = false; });
        if (s.phase === 'gameEnd') begin(room);
        else { R.deal(s, rnd); botTurn(room); }
      }
      return send(room);
    }
    if (s.turn !== seat) refuse(409, 'Espera a tu turno.');
    if (a.t === 'undo') {
      if (!room.undo.length) refuse(409, 'No hay nada que deshacer en este turno.');
      room.s = JSON.parse(room.undo.pop());
      return send(room);
    }
    const copy = JSON.stringify(s);
    try { R.play(s, a, rnd); } catch (e) {
      room.s = JSON.parse(copy);
      refuse(409, e.constructor === Error ? e.message : 'Jugada desconocida.');
    }
    if (a.t === 'meld' || a.t === 'lay') room.undo.push(copy); else room.undo = [];
    if (s.phase.endsWith('End')) room.undo = [];
    botTurn(room);
    send(room);
  }

  // Antes de empezar, un invitado puede irse sin deshacer la sala; después, la partida se cierra para todos.
  function quit(room, seat) {
    if (room.s || seat === 0) return close(room);
    const [gone] = room.seats.splice(seat, 1);
    for (const res of gone.streams) res.end('data: {"closed":true}\n\n');
    send(room);
  }

  function close(room) {
    clearTimeout(room.timer);
    rooms.delete(room.code);
    for (const seat of room.seats) for (const res of seat.streams) res.end('data: {"closed":true}\n\n');
  }

  function stream(room, seat, req, res) {
    res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', 'x-accel-buffering': 'no' });
    res.write('retry: 1500\n\n');
    const { streams } = room.seats[seat];
    if (streams.size >= 4) streams.values().next().value.end();
    streams.add(res);
    const beat = setInterval(() => res.write(': sigo aquí\n\n'), 20e3);
    beat.unref();
    res.on('close', () => { clearInterval(beat); streams.delete(res); if (rooms.has(room.code)) send(room); });
    send(room);
  }

  const readBody = req => new Promise((ok, no) => {
    if (!/^application\/json/.test(req.headers['content-type'] || '')) return no(new Refused(415, 'Se esperaba JSON.'));
    let text = '';
    req.setEncoding('utf8');
    req.on('data', d => { text += d; if (text.length > 4096) { no(new Refused(413, 'Petición demasiado grande.')); req.destroy(); } });
    req.on('error', no);
    req.on('end', () => {
      try { const v = JSON.parse(text); ok(v && typeof v === 'object' ? v : {}); } catch { no(new Refused(400, 'JSON no válido.')); }
    });
  });

  async function handle(req, res) {
    const url = new URL(req.url, 'http://x');
    const json = (status, data) => {
      res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
      res.end(JSON.stringify(data));
    };
    try {
      const file = FILES[url.pathname];
      if (file && (req.method === 'GET' || req.method === 'HEAD')) {
        const body = await fs.promises.readFile(path.join(__dirname, file[0]));
        res.writeHead(200, { 'content-type': `${file[1]}; charset=utf-8`, 'cache-control': 'no-cache', 'x-content-type-options': 'nosniff', 'referrer-policy': 'same-origin' });
        return res.end(req.method === 'HEAD' ? undefined : body);
      }
      if (url.pathname === '/api/remigio' && req.method === 'GET') return json(200, { remigio: 1, lan: lanHost() });
      const [, code, verb] = url.pathname.match(/^\/api\/rooms(?:\/([A-Za-z]{5})\/(join|act|check|leave|events))?$/) || refuse(404, 'No existe.');
      const room = code && (rooms.get(code.toUpperCase()) || refuse(404, 'No hay ninguna partida con ese código.'));
      const seatOf = token => {
        const i = room.seats.findIndex(x => x.token === token);
        return i < 0 ? refuse(403, 'No estás en esa partida.') : i;
      };
      if (verb === 'events') {
        if (req.method !== 'GET') refuse(405, 'Método no permitido.');
        return stream(room, seatOf(url.searchParams.get('token')), req, res);
      }
      if (req.method !== 'POST') refuse(405, 'Método no permitido.');
      const body = await readBody(req);
      if (!verb) return json(201, create(body));
      if (verb === 'join') return json(200, join(room, body));
      const seat = seatOf(body.token);
      if (verb === 'check') return json(200, {});
      if (verb === 'leave') { quit(room, seat); return json(200, {}); }
      act(room, seat, body.action);
      json(200, { view: viewFor(room, seat) });
    } catch (e) {
      if (!(e instanceof Refused)) console.error(e);
      if (res.headersSent) return res.end();
      json(e.status || 500, { error: e instanceof Refused ? e.message : 'Error del servidor.' });
    }
  }

  const sweep = setInterval(() => {
    for (const room of rooms.values()) {
      const idle = Date.now() - room.touched;
      if (idle > 12 * HOUR || (idle > HOUR && room.seats.every(x => !x.streams.size))) close(room);
    }
  }, 10 * 60e3);
  sweep.unref();

  const server = http.createServer(handle);
  server.on('close', () => { clearInterval(sweep); for (const room of [...rooms.values()]) close(room); });
  return server;
}

// Dirección de este ordenador en la red local, para invitar desde otro móvil.
function lanHost() {
  const all = Object.values(os.networkInterfaces()).flat().filter(a => a.family === 'IPv4' && !a.internal).map(a => a.address);
  return all.find(a => a.startsWith('192.168.')) || all.find(a => /^(10|172\.(1[6-9]|2\d|3[01]))\./.test(a)) || all[0] || null;
}

module.exports = { createServer, viewFor };

if (require.main === module) {
  const port = process.env.PORT || 8080;
  createServer().listen(port, () => {
    console.log(`Remigio en http://localhost:${port}`);
    if (lanHost()) console.log(`Desde un móvil en la misma wifi: http://${lanHost()}:${port}`);
  });
}
