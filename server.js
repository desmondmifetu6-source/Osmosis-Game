// =====================================================================
// FILE: server.js (The Multiplayer Brain)
// =====================================================================
const express = require('express');
const http = require('http');
const path = require('path');
const fs = require('fs');
const zlib = require('zlib');
const { Server } = require('socket.io');

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
  cors: {
    origin: '*'
  },
  pingTimeout: 25000,
  pingInterval: 10000
});

// Server build / start timestamp for real-time version checking
const SERVER_START_TIME = Date.now();

// Security: Explicitly block internal source files, raw dumps, scripts, and tooling from public static serving
const BLOCKED_ROOT_FILES = new Set([
  '/server.js',
  '/package.json',
  '/package-lock.json',
  '/extract_pdf.html'
]);
const BLOCKED_EXTENSIONS = /\.(md|txt|pdf|zip|bak|py|sh|ps1|env|log)$/i;
const BLOCKED_PREFIXES = [
  '/.git', '/.vscode', '/.venv', '/node_modules', '/dist', '/scripts',
  '/split_sections', '/pdf-images', '/cropped diagrams', '/section a-b images',
  '/c-d didagrams', '/e-d diagrams', '/f-j diagrams', '/k_diagrams',
  '/l-m diagrams', '/n-o diagrams', '/p_diagrams', '/new_diagrams', '/final_diagrams',
  '/ab_', '/cd_', '/ef_', '/ghij_', '/detected_', '/k_candidates', '/r_',
  '/diagram_scan_', '/batch_', '/Screenshot_', '/dictionary'
];

app.use((req, res, next) => {
  let reqPath = req.path;
  try { reqPath = decodeURIComponent(req.path); } catch (_) { return res.status(400).send('Bad Request'); }
  const lower = reqPath.toLowerCase();

  if (lower.includes('..') || lower.includes('\0')) {
    return res.status(400).send('Bad Request');
  }
  if (BLOCKED_ROOT_FILES.has(lower)) return res.status(404).send('Not Found');
  if (lower !== '/robots.txt' && BLOCKED_EXTENSIONS.test(lower)) return res.status(404).send('Not Found');
  if (BLOCKED_PREFIXES.some((p) => lower.startsWith(p.toLowerCase()))) {
    return res.status(404).send('Not Found');
  }
  // Block root JSON dumps (allow manifest.json and micro_animations/*.json)
  if (lower.endsWith('.json') && lower !== '/manifest.json' && !lower.startsWith('/micro_animations/')) {
    return res.status(404).send('Not Found');
  }
  return next();
});

// Lazy in-memory gzip cache for the 12MB dictionary (~80% smaller mobile downloads!)
const gzipCache = new Map();
function sendGzippedAsset(fileName, contentType, cacheControl) {
  return (req, res, next) => {
    const absPath = path.join(__dirname, fileName);
    const acceptsGzip = (req.headers['accept-encoding'] || '').includes('gzip');
    if (!acceptsGzip) return next();

    fs.stat(absPath, (err, stat) => {
      if (err || !stat.isFile()) return next();
      const cached = gzipCache.get(fileName);
      if (cached && cached.mtimeMs === stat.mtimeMs) {
        res.setHeader('Content-Type', contentType);
        res.setHeader('Content-Encoding', 'gzip');
        res.setHeader('Vary', 'Accept-Encoding');
        res.setHeader('Cache-Control', cacheControl);
        res.setHeader('Content-Length', cached.buf.length);
        return res.end(cached.buf);
      }
      fs.readFile(absPath, (readErr, raw) => {
        if (readErr) return next();
        zlib.gzip(raw, { level: 6 }, (gzErr, buf) => {
          if (gzErr) return next();
          gzipCache.set(fileName, { mtimeMs: stat.mtimeMs, buf });
          res.setHeader('Content-Type', contentType);
          res.setHeader('Content-Encoding', 'gzip');
          res.setHeader('Vary', 'Accept-Encoding');
          res.setHeader('Cache-Control', cacheControl);
          res.setHeader('Content-Length', buf.length);
          res.end(buf);
        });
      });
    });
  };
}

app.get('/core_dictionary.js', sendGzippedAsset('core_dictionary.js', 'application/javascript; charset=utf-8', 'public, max-age=3600'));
app.get('/core_shared_state.js', sendGzippedAsset('core_shared_state.js', 'application/javascript; charset=utf-8', 'no-cache, no-store, must-revalidate'));
app.get('/favicon.ico', (_req, res) => {
  res.setHeader('Cache-Control', 'public, max-age=86400');
  res.type('image/svg+xml');
  res.sendFile(path.join(__dirname, 'assets', 'osmosis-favicon.svg'));
});

// Security headers (minimal & non-breaking)
app.use((_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  next();
});

// Serve safe game files from the current directory
app.use(express.static(__dirname, {
  dotfiles: 'ignore',
  setHeaders: (res, filePath) => {
    if (filePath.endsWith('.html') || filePath.endsWith('.js') || filePath.endsWith('.css')) {
      res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
    }
  }
}));

app.get('/health', (_req, res) => {
  res.json({ ok: true, rooms: Object.keys(rooms).length });
});

// Safe read-only check so clients/diagnostics can confirm a room exists without leaking player info
app.get('/api/room/:code', (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const code = cleanRoomId(req.params.code);
  const room = rooms[code];
  if (!room) return res.json({ exists: false, roomId: code });
  return res.json({
    exists: true,
    roomId: code,
    status: room.status,
    playerCount: room.players.length
  });
});

app.get('/api/version', (_req, res) => {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
  res.json({ version: SERVER_START_TIME });
});

// Room Data Storage (in-memory)
const rooms = {};
const disconnectTimers = new Map(); // key: `${roomId}:${playerKey}` -> timeoutId
const WAITING_GRACE_MS = 10 * 60 * 1000; // 10 min so mobile hosts switching to WhatsApp never lose their room
const PLAYING_GRACE_MS = 5 * 60 * 1000;  // 5 min for slow mobile connections & page transitions
const ROOM_IDLE_TTL_MS = 30 * 60 * 1000; // Clean up abandoned rooms after 30 min
const MAX_PLAYERS = 10;
const MAX_ROOMS = 200;
const MAX_SCORE = 25000;
const MAX_SCORE_DELTA = 2500;
const MAX_WORDS = 100;

function cleanRoomId(raw) {
  return String(raw || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8);
}

function cleanName(raw, fallback = 'Player') {
  const s = String(raw || '').trim().slice(0, 30);
  return s || fallback;
}

function cleanClientId(raw) {
  return String(raw || '').trim().slice(0, 64);
}

function getPlayerKey(player) {
  return player.clientId || player.name || player.id;
}

function clearGraceTimer(roomId, playerKey) {
  const key = `${roomId}:${playerKey}`;
  if (disconnectTimers.has(key)) {
    clearTimeout(disconnectTimers.get(key));
    disconnectTimers.delete(key);
  }
}

function findPlayer(room, socketId, clientId, username) {
  if (!room) return null;
  if (clientId) {
    const byClient = room.players.find((p) => p.clientId && p.clientId === clientId);
    if (byClient) return byClient;
  }
  const bySocket = room.players.find((p) => p.id === socketId);
  if (bySocket) return bySocket;
  // Legacy fallback only for clients without a clientId
  if (!clientId && username) {
    return room.players.find((p) => !p.clientId && p.name === username) || null;
  }
  return null;
}

function mergeWords(player, words) {
  if (!Array.isArray(words) || words.length === 0) return;
  const cleaned = [];
  const seen = new Set();
  for (const w of words) {
    const s = String(w || '').trim().slice(0, 80);
    if (s && !seen.has(s.toLowerCase())) {
      seen.add(s.toLowerCase());
      cleaned.push(s);
    }
    if (cleaned.length >= MAX_WORDS) break;
  }
  if (cleaned.length > 0) player.words = cleaned;
}

function mergeMeanings(player, meanings) {
  if (!meanings || typeof meanings !== 'object' || Array.isArray(meanings)) return;
  if (!player.meanings || typeof player.meanings !== 'object') player.meanings = {};
  const keys = Object.keys(meanings).slice(0, MAX_WORDS);
  for (const k of keys) {
    const val = meanings[k];
    if (typeof val === 'string' && val.trim() && !val.startsWith('Error:')) {
      player.meanings[String(k).slice(0, 80)] = val.slice(0, 1200);
    }
  }
}

function sanitizeRoomPlayers(room) {
  return room.players.map((p) => ({
    id: p.id,
    clientId: p.clientId || '',
    name: p.name,
    avatar: p.avatar || '🎓',
    score: Number(p.score) || 0,
    time: Number(p.time) || 0,
    currentStage: Number(p.currentStage) || 0,
    isFinished: Boolean(p.isFinished),
    connected: Boolean(p.connected),
    isHost: Boolean(p.clientId ? p.clientId === room.hostClientId : p.isHost),
    words: Array.isArray(p.words) ? p.words : [],
    meanings: p.meanings && typeof p.meanings === 'object' ? p.meanings : {}
  }));
}

io.on('connection', (socket) => {
  console.log('A player connected:', socket.id);
  socket.emit('server_info', { version: SERVER_START_TIME });

  // 1. HOST: Create a Room
  socket.on('create_room', (data) => {
    const roomId = cleanRoomId(data?.roomId);
    const username = cleanName(data?.username, 'Host');
    const clientId = cleanClientId(data?.clientId);
    const avatar = String(data?.avatar || '🤓').slice(0, 8);
    if (!roomId) {
      socket.emit('error_message', 'Invalid room code. Please refresh and try again.');
      return;
    }

    const existing = rooms[roomId];
    if (!existing && Object.keys(rooms).length >= MAX_ROOMS) {
      socket.emit('error_message', 'Server is busy right now. Please try again in a moment.');
      return;
    }
    if (existing && clientId && existing.hostClientId === clientId) {
      // Idempotent reconnect by the same host
      existing.lastActiveAt = Date.now();
      const hostPlayer = findPlayer(existing, socket.id, clientId, username);
      if (hostPlayer) {
        clearGraceTimer(roomId, getPlayerKey(hostPlayer));
        hostPlayer.id = socket.id;
        hostPlayer.name = username;
        hostPlayer.avatar = avatar;
        hostPlayer.connected = true;
      }
      socket.join(roomId);
      const players = sanitizeRoomPlayers(existing);
      socket.emit('room_created', { roomId, status: existing.status, players });
      io.to(roomId).emit('leaderboard_update', { roomId, status: existing.status, players });
      return;
    }

    if (existing && clientId && existing.hostClientId !== clientId) {
      socket.emit('error_message', 'That room code is already in use. Please try again.');
      return;
    }

    const hostPlayer = {
      id: socket.id,
      clientId,
      name: username,
      avatar,
      score: 0,
      time: 0,
      currentStage: 0,
      isFinished: false,
      connected: true,
      isHost: true,
      words: [],
      meanings: {}
    };

    rooms[roomId] = {
      hostClientId: clientId,
      players: [hostPlayer],
      status: 'waiting',
      createdAt: Date.now(),
      lastActiveAt: Date.now()
    };

    socket.join(roomId);
    const players = sanitizeRoomPlayers(rooms[roomId]);
    socket.emit('room_created', { roomId, status: 'waiting', players });
    console.log(`[ROOM CREATED] ID: ${roomId} | Host: ${username} | Client: ${clientId || socket.id}`);
  });

  // 2. GUEST / RECONNECT: Join a Room
  socket.on('join_room', (data) => {
    const roomId = cleanRoomId(data?.roomId);
    const username = cleanName(data?.username, 'Guest');
    const clientId = cleanClientId(data?.clientId);
    const avatar = String(data?.avatar || '🤓').slice(0, 8);
    console.log(`[JOIN ATTEMPT] ID: ${roomId} | User: ${username} | Client: ${clientId || socket.id}`);

    const room = rooms[roomId];
    if (!room) {
      console.warn(`[JOIN FAILED] Room "${roomId}" not found. Active rooms: ${Object.keys(rooms).length}`);
      socket.emit('error_message', `Room "${roomId || 'EMPTY'}" was not found. Make sure both players are on the same site, the host sees "Connected", and the host keeps their room open.`);
      return;
    }
    room.lastActiveAt = Date.now();

    let player = findPlayer(room, socket.id, clientId, username);
    const isNewPlayer = !player;

    if (isNewPlayer) {
      if (room.players.length >= MAX_PLAYERS) {
        socket.emit('error_message', `Room is full. Maximum ${MAX_PLAYERS} players allowed.`);
        return;
      }
      player = {
        id: socket.id,
        clientId,
        name: username,
        avatar,
        score: 0,
        time: 0,
        currentStage: room.status === 'playing' ? 1 : 0,
        isFinished: false,
        connected: true,
        isHost: false,
        words: [],
        meanings: {}
      };
      room.players.push(player);
    } else {
      clearGraceTimer(roomId, getPlayerKey(player));
      player.id = socket.id;
      player.name = username;
      player.avatar = avatar || player.avatar;
      player.connected = true;
      if (clientId && !player.clientId) player.clientId = clientId;
    }

    socket.join(roomId);
    const players = sanitizeRoomPlayers(room);

    socket.emit('room_joined', { roomId, status: room.status, players });

    if (isNewPlayer || room.status === 'waiting') {
      io.to(roomId).emit('player_joined', {
        roomId,
        status: room.status,
        players,
        message: `${username} joined the room.`
      });
    }

    io.to(roomId).emit('leaderboard_update', {
      roomId,
      status: room.status,
      players
    });

    console.log(`[JOIN SUCCESS] ID: ${roomId} | User: ${username} | Reconnect: ${!isNewPlayer}`);
  });

  // 3. BATTLE: Update Score, Stage, Words & Meanings
  socket.on('update_score', (data) => {
    const roomId = cleanRoomId(data?.roomId);
    const room = rooms[roomId];
    if (!room) return;

    const clientId = cleanClientId(data?.clientId);
    const username = cleanName(data?.username, '');
    let player = findPlayer(room, socket.id, clientId, username);

    // If a player somehow rejoined after a server restart or missed join, gracefully add them
    if (!player && username && room.players.length < MAX_PLAYERS) {
      player = {
        id: socket.id,
        clientId,
        name: username,
        avatar: String(data?.avatar || '🤓').slice(0, 8),
        score: 0,
        time: 0,
        currentStage: 1,
        isFinished: false,
        connected: true,
        isHost: false,
        words: [],
        meanings: {}
      };
      room.players.push(player);
      socket.join(roomId);
    }

    if (!player) return;

    room.lastActiveAt = Date.now();
    clearGraceTimer(roomId, getPlayerKey(player));
    player.id = socket.id;
    player.connected = true;
    if (username) player.name = username;
    if (data?.avatar) player.avatar = String(data.avatar).slice(0, 8);
    if (data.score !== undefined && Number.isFinite(Number(data.score))) {
      const nextScore = Math.max(0, Math.min(MAX_SCORE, Math.round(Number(data.score))));
      const prevScore = Number(player.score) || 0;
      if (nextScore <= prevScore || (nextScore - prevScore) <= MAX_SCORE_DELTA) {
        player.score = nextScore;
      }
    }
    if (data.time !== undefined && Number.isFinite(Number(data.time))) {
      player.time = Math.max(0, Number(data.time));
    }
    if (data.currentStage !== undefined && Number.isFinite(Number(data.currentStage))) {
      player.currentStage = Math.max(player.currentStage || 0, Number(data.currentStage));
    }
    if (data.isFinished !== undefined) {
      player.isFinished = Boolean(player.isFinished || data.isFinished);
    }
    mergeWords(player, data.words);
    mergeMeanings(player, data.meanings);

    socket.join(roomId);
    io.to(roomId).emit('leaderboard_update', {
      roomId,
      status: room.status,
      players: sanitizeRoomPlayers(room)
    });
  });

  // 4. REQUEST SNAPSHOT: Explicitly fetch latest room leaderboard
  socket.on('request_leaderboard', (data) => {
    const roomId = cleanRoomId(typeof data === 'string' ? data : data?.roomId);
    const room = rooms[roomId];
    if (!room) {
      socket.emit('leaderboard_missing', { roomId });
      return;
    }
    socket.join(roomId);
    socket.emit('leaderboard_update', {
      roomId,
      status: room.status,
      players: sanitizeRoomPlayers(room)
    });
  });

  // 5. START GAME: Host starts for everyone
  socket.on('start_game', (payload) => {
    const roomId = cleanRoomId(typeof payload === 'string' ? payload : payload?.roomId);
    const clientId = typeof payload === 'object' ? cleanClientId(payload?.clientId) : '';
    const room = rooms[roomId];
    if (!room) {
      socket.emit('error_message', 'Room no longer exists. Please create a new room.');
      return;
    }
    if (clientId && room.hostClientId && clientId !== room.hostClientId) {
      socket.emit('error_message', 'Only the host can start the match.');
      return;
    }
    if (room.players.length < 2) {
      socket.emit('error_message', 'Wait for at least one competitor to join before starting.');
      return;
    }
    room.status = 'playing';
    room.startedAt = Date.now();
    const players = sanitizeRoomPlayers(room);
    io.to(roomId).emit('game_started', { roomId, players });
    console.log(`[GAME STARTED] Room: ${roomId} | Players: ${players.length}`);
  });

  // 6. EXPLICIT LEAVE: Player intentionally exits multiplayer
  socket.on('leave_room', (data) => {
    const roomId = cleanRoomId(data?.roomId);
    const room = rooms[roomId];
    if (!room) return;
    const clientId = cleanClientId(data?.clientId);
    const username = cleanName(data?.username, '');
    const player = findPlayer(room, socket.id, clientId, username);
    if (!player) return;

    const idx = room.players.indexOf(player);
    if (idx !== -1) {
      const [removed] = room.players.splice(idx, 1);
      clearGraceTimer(roomId, getPlayerKey(removed));
      socket.leave(roomId);

      if (room.players.length === 0) {
        delete rooms[roomId];
      } else {
        // Reassign host if the host left while waiting
        if (removed.clientId && removed.clientId === room.hostClientId) {
          room.hostClientId = room.players[0].clientId || '';
          room.players[0].isHost = true;
        }
        const players = sanitizeRoomPlayers(room);
        io.to(roomId).emit('player_left', {
          roomId,
          status: room.status,
          players,
          message: `${removed.name} left the room.`
        });
        io.to(roomId).emit('leaderboard_update', {
          roomId,
          status: room.status,
          players
        });
      }
    }
  });

  socket.on('disconnect', () => {
    console.log(`[DISCONNECT] Socket: ${socket.id}`);

    for (const roomId of Object.keys(rooms)) {
      const room = rooms[roomId];
      const player = room.players.find((p) => p.id === socket.id);
      if (!player) continue;

      player.connected = false;
      const pKey = getPlayerKey(player);
      clearGraceTimer(roomId, pKey);

      const graceMs = room.status === 'playing' ? PLAYING_GRACE_MS : WAITING_GRACE_MS;

      // Grace window preserves rooms & scores during MPA HTML page transitions
      const timer = setTimeout(() => {
        disconnectTimers.delete(`${roomId}:${pKey}`);
        const activeRoom = rooms[roomId];
        if (!activeRoom) return;
        const idx = activeRoom.players.findIndex((p) => getPlayerKey(p) === pKey && !p.connected);
        if (idx === -1) return;

        // During or after gameplay, keep finished players in the results leaderboard!
        if (activeRoom.players[idx].isFinished) return;

        const [removedPlayer] = activeRoom.players.splice(idx, 1);
        console.log(`[GRACE EXPIRED] Removed player: ${removedPlayer.name} from Room: ${roomId}`);

        if (activeRoom.players.length === 0) {
          delete rooms[roomId];
          console.log(`[ROOM DELETED] Room ${roomId} is empty.`);
        } else {
          if (removedPlayer.clientId && removedPlayer.clientId === activeRoom.hostClientId) {
            activeRoom.hostClientId = activeRoom.players[0].clientId || '';
            activeRoom.players[0].isHost = true;
          }
          const players = sanitizeRoomPlayers(activeRoom);
          io.to(roomId).emit('player_left', {
            roomId,
            status: activeRoom.status,
            players,
            message: `${removedPlayer.name} disconnected.`
          });
          io.to(roomId).emit('leaderboard_update', {
            roomId,
            status: activeRoom.status,
            players
          });
        }
      }, graceMs);

      disconnectTimers.set(`${roomId}:${pKey}`, timer);
    }
  });
});

// Periodic cleanup of abandoned rooms so RAM stays clean
setInterval(() => {
  const now = Date.now();
  for (const roomId of Object.keys(rooms)) {
    const room = rooms[roomId];
    const anyConnected = room.players.some((p) => p.connected);
    const lastActive = room.lastActiveAt || room.createdAt || now;
    if (!anyConnected && now - lastActive > ROOM_IDLE_TTL_MS) {
      for (const p of room.players) clearGraceTimer(roomId, getPlayerKey(p));
      delete rooms[roomId];
      console.log(`[TTL CLEANUP] Deleted idle room: ${roomId}`);
    }
  }
}, 5 * 60 * 1000).unref();

const PORT = process.env.PORT || 3000;
server.listen(PORT, '0.0.0.0', () => {
  console.log(`
  ==========================================
  OSMOSIS STEM MULTIPLAYER IS LIVE
  Local:   http://localhost:${PORT}
  Network: http://0.0.0.0:${PORT}
  ==========================================
  `);
});
