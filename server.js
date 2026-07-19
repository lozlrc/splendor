// Splendor server: static files + JSON API + SSE realtime. Zero dependencies.
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const game = require('./game');

const PORT = process.env.PORT || 7777;
const DATA_FILE = path.join(__dirname, 'data', 'rooms.json');
const ROOM_TTL_MS = 1000 * 60 * 60 * 48; // rooms idle 48h are dropped

const rooms = new Map(); // code -> room

// room = { code, created, lastActive, players:[{id,secret,name,seat}], game, chat:[], seen:Map }

function makeCode() {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code;
  do {
    code = Array.from({ length: 4 }, () => alphabet[crypto.randomInt(alphabet.length)]).join('');
  } while (rooms.has(code));
  return code;
}

function cleanName(raw, fallback) {
  const name = String(raw || '').replace(/[\x00-\x1f]/g, '').trim().slice(0, 20);
  return name || fallback;
}

// ---------- persistence ----------

let saveTimer = null;
function saveSoon() {
  if (saveTimer) return;
  saveTimer = setTimeout(() => {
    saveTimer = null;
    try {
      const dump = [...rooms.values()].map(r => ({
        code: r.code, created: r.created, lastActive: r.lastActive,
        players: r.players, game: r.game, chat: r.chat.slice(-100),
      }));
      fs.mkdirSync(path.dirname(DATA_FILE), { recursive: true });
      fs.writeFileSync(DATA_FILE, JSON.stringify(dump));
    } catch (e) { console.error('save failed:', e.message); }
  }, 300);
}

function loadRooms() {
  try {
    if (!fs.existsSync(DATA_FILE)) return;
    const dump = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
    for (const r of dump) {
      if (Date.now() - r.lastActive > ROOM_TTL_MS) continue;
      rooms.set(r.code, { ...r, seen: new Map() });
    }
    console.log(`restored ${rooms.size} room(s)`);
  } catch (e) { console.error('load failed:', e.message); }
}

setInterval(() => {
  for (const [code, r] of rooms) {
    if (Date.now() - r.lastActive > ROOM_TTL_MS) rooms.delete(code);
  }
  saveSoon();
}, 1000 * 60 * 30).unref();

// ---------- realtime (poll-based) ----------
// Clients poll /api/poll about once a second. We stamp each player's last poll
// time and derive presence from it. This deliberately avoids SSE/streaming:
// some proxies and tunnels (notably Cloudflare quick tunnels) buffer
// text/event-stream responses, so the stream headers arrive but no data ever
// reaches the client. Plain request/response polling works behind anything.
const PRESENCE_TTL_MS = 15000; // a player is "online" if they polled this recently

function presence(room) {
  const online = [false, false];
  const now = Date.now();
  for (const p of room.players) {
    if (now - (room.seen.get(p.id) || 0) < PRESENCE_TTL_MS) online[p.seat] = true;
  }
  return online;
}

function payloadFor(room, seat) {
  return {
    code: room.code,
    you: seat,
    names: room.players.map(p => p.name),
    presence: presence(room),
    waiting: !room.game,
    chat: room.chat.slice(-100),
    state: room.game ? game.sanitize(room.game, seat) : null,
  };
}

// ---------- api ----------

function auth(room, body) {
  if (!room) return null;
  return room.players.find(p => p.id === body.playerId && p.secret === body.secret) || null;
}

function startGame(room) {
  room.game = game.newGame({
    names: room.players.map(p => p.name),
    startSeat: room.nextStartSeat ?? undefined,
  });
  room.nextStartSeat = 1 - room.game.startSeat; // alternate first player on rematch
  room.game.log.push({ t: Date.now(), seat: null, text: `New game — ${room.game.names[room.game.startSeat]} goes first` });
}

const api = {
  create(body) {
    const room = {
      code: makeCode(), created: Date.now(), lastActive: Date.now(),
      players: [], game: null, chat: [], seen: new Map(),
    };
    const player = {
      id: crypto.randomUUID(), secret: crypto.randomBytes(16).toString('hex'),
      name: cleanName(body.name, 'Player 1'), seat: 0,
    };
    room.players.push(player);
    rooms.set(room.code, room);
    saveSoon();
    return { code: room.code, playerId: player.id, secret: player.secret, seat: 0 };
  },

  join(body) {
    const room = rooms.get(String(body.code || '').toUpperCase().trim());
    if (!room) return { error: 'Room not found — check the code' };
    if (room.players.length >= 2) return { error: 'This room already has 2 players' };
    const player = {
      id: crypto.randomUUID(), secret: crypto.randomBytes(16).toString('hex'),
      name: cleanName(body.name, 'Player 2'), seat: 1,
    };
    room.players.push(player);
    startGame(room);
    room.lastActive = Date.now();
    room.seen.set(player.id, Date.now());
    saveSoon();
    return { code: room.code, playerId: player.id, secret: player.secret, seat: 1 };
  },

  rejoin(body) {
    const room = rooms.get(String(body.code || '').toUpperCase().trim());
    const player = auth(room, body);
    if (!player) return { error: 'stale' };
    return { code: room.code, seat: player.seat, name: player.name };
  },

  // Heartbeat + state fetch in one. Clients call this ~1×/s; it refreshes the
  // caller's presence and returns the full state snapshot for their seat.
  poll(body) {
    const room = rooms.get(String(body.code || '').toUpperCase().trim());
    const player = auth(room, body);
    if (!player) return { error: 'Not in this room — rejoin from the home page' };
    room.seen.set(player.id, Date.now());
    return payloadFor(room, player.seat);
  },

  action(body) {
    const room = rooms.get(String(body.code || '').toUpperCase().trim());
    const player = auth(room, body);
    if (!player) return { error: 'Not in this room — rejoin from the home page' };
    room.lastActive = Date.now();
    const a = body.action || {};

    if (a.type === 'chat') {
      const text = String(a.text || '').replace(/[\x00-\x1f]/g, ' ').trim().slice(0, 300);
      if (text) {
        room.chat.push({ t: Date.now(), seat: player.seat, name: player.name, text });
        if (room.chat.length > 200) room.chat.splice(0, room.chat.length - 200);
        saveSoon();
      }
      return { ok: true };
    }

    if (a.type === 'rematch') {
      if (!room.game || room.game.phase !== 'ended') return { error: 'The game is still going' };
      startGame(room);
      saveSoon();
      return { ok: true };
    }

    if (!room.game) return { error: 'Waiting for your partner to join' };
    const result = game.applyAction(room.game, player.seat, a);
    if (result.ok) saveSoon();
    return result;
  },
};

// ---------- http ----------

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
};

const STATIC = {
  '/': path.join(__dirname, 'public', 'index.html'),
  '/index.html': path.join(__dirname, 'public', 'index.html'),
  '/app.js': path.join(__dirname, 'public', 'app.js'),
  '/style.css': path.join(__dirname, 'public', 'style.css'),
  '/cards.js': path.join(__dirname, 'cards.js'),
};

function readBody(req) {
  return new Promise((resolve, reject) => {
    let data = '';
    req.on('data', chunk => {
      data += chunk;
      if (data.length > 64 * 1024) { reject(new Error('too big')); req.destroy(); }
    });
    req.on('end', () => {
      try { resolve(data ? JSON.parse(data) : {}); } catch { reject(new Error('bad json')); }
    });
    req.on('error', reject);
  });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');

  if (req.method === 'GET' && url.pathname === '/healthz') {
    res.writeHead(200, { 'Content-Type': 'text/plain' });
    return res.end('ok');
  }

  // JSON API
  if (req.method === 'POST' && url.pathname.startsWith('/api/')) {
    const name = url.pathname.slice(5);
    const handler = api[name];
    if (!handler) {
      res.writeHead(404, { 'Content-Type': 'application/json' });
      return res.end('{"error":"no such endpoint"}');
    }
    let body;
    try { body = await readBody(req); } catch {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      return res.end('{"error":"bad request"}');
    }
    const result = handler(body) || {};
    res.writeHead(result.error ? 400 : 200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify(result));
  }

  // Static files
  if (req.method === 'GET') {
    const file = STATIC[url.pathname];
    if (file) {
      try {
        const content = fs.readFileSync(file);
        res.writeHead(200, {
          'Content-Type': MIME[path.extname(file)] || 'application/octet-stream',
          'Cache-Control': 'no-cache',
        });
        return res.end(content);
      } catch { /* fall through */ }
    }
  }

  res.writeHead(404, { 'Content-Type': 'text/plain' });
  res.end('not found');
});

loadRooms();
server.listen(PORT, '0.0.0.0', () => {
  console.log(`Splendor server running at http://localhost:${PORT}`);
});
