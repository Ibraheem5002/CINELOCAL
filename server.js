const http = require('http');
const os = require('os');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { WebSocketServer } = require('ws');

const PORT = Number(process.env.PORT || 3000);
const PUBLIC_DIR = path.join(__dirname, 'public');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.json': 'application/json; charset=utf-8'
};

function getLocalIp() {
  for (const entries of Object.values(os.networkInterfaces())) {
    for (const entry of entries || []) {
      if (entry.family === 'IPv4' && !entry.internal && !entry.address.startsWith('169.254.')) {
        return entry.address;
      }
    }
  }
  return null;
}

const server = http.createServer((req, res) => {
  const urlPath = (req.url || '/').split('?')[0];

  if (urlPath === '/api/network') {
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
    return res.end(JSON.stringify({ ip: getLocalIp(), port: PORT }));
  }

  // Viewer route: /watch/ABC123 -> serves index.html
  if (urlPath.startsWith('/watch/')) {
    const indexPath = path.join(PUBLIC_DIR, 'index.html');
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
    return fs.createReadStream(indexPath).pipe(res);
  }

  const safePath = urlPath === '/' ? 'index.html' : urlPath.replace(/^\/+/, '');
  const fullPath = path.join(PUBLIC_DIR, safePath);

  if (!fullPath.startsWith(PUBLIC_DIR) || !fs.existsSync(fullPath) || !fs.statSync(fullPath).isFile()) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    return res.end('Not found');
  }

  const ext = path.extname(fullPath).toLowerCase();
  res.writeHead(200, {
    'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
    'Cache-Control': 'no-store'
  });
  fs.createReadStream(fullPath).pipe(res);
});

const wss = new WebSocketServer({ server });

// rooms: Map<roomId, { host: WebSocket, viewers: Map<viewerId, WebSocket>, meta: object|null }>
const rooms = new Map();

function generateRoomId() {
  return crypto.randomBytes(3).toString('hex').toUpperCase(); // e.g., A9F3X2
}

function sendJson(ws, payload) {
  if (ws && ws.readyState === 1) {
    ws.send(JSON.stringify(payload));
  }
}

wss.on('connection', (ws) => {
  ws.role = null;
  ws.roomId = null;
  ws.viewerId = null;

  ws.on('message', (raw) => {
    let msg;
    try {
      msg = JSON.parse(raw.toString());
    } catch {
      return;
    }

    if (msg.type === 'create-room') {
      const roomId = generateRoomId();
      rooms.set(roomId, { host: ws, viewers: new Map(), meta: null });
      ws.role = 'host';
      ws.roomId = roomId;
      sendJson(ws, { type: 'room-created', roomId });
      return;
    }

    if (msg.type === 'host-meta' && ws.role === 'host') {
      const room = rooms.get(ws.roomId);
      if (!room) return;
      room.meta = msg.meta;
      for (const viewerWs of room.viewers.values()) {
        sendJson(viewerWs, { type: 'host-meta', meta: room.meta });
      }
      return;
    }

    if (msg.type === 'join-room') {
      const room = rooms.get(String(msg.roomId || '').toUpperCase());
      if (!room) {
        sendJson(ws, { type: 'room-error', message: 'This stream has ended or does not exist.' });
        return;
      }
      const viewerId = crypto.randomBytes(4).toString('hex');
      ws.role = 'viewer';
      ws.roomId = String(msg.roomId).toUpperCase();
      ws.viewerId = viewerId;
      room.viewers.set(viewerId, ws);

      sendJson(ws, { type: 'joined', viewerId, meta: room.meta });
      sendJson(room.host, { type: 'viewer-joined', viewerId });
      return;
    }

    if (msg.type === 'signal') {
      const room = rooms.get(ws.roomId);
      if (!room) return;
      if (ws.role === 'host' && msg.targetId) {
        const viewerWs = room.viewers.get(msg.targetId);
        sendJson(viewerWs, { type: 'signal', fromId: 'host', data: msg.data });
      } else if (ws.role === 'viewer') {
        sendJson(room.host, { type: 'signal', fromId: ws.viewerId, data: msg.data });
      }
      return;
    }

    if (msg.type === 'stop-room' && ws.role === 'host') {
      closeRoom(ws.roomId);
    }
  });

  ws.on('close', () => {
    if (!ws.roomId) return;
    if (ws.role === 'host') {
      closeRoom(ws.roomId);
    } else if (ws.role === 'viewer') {
      const room = rooms.get(ws.roomId);
      if (room) {
        room.viewers.delete(ws.viewerId);
        sendJson(room.host, { type: 'viewer-left', viewerId: ws.viewerId });
      }
    }
  });
});

function closeRoom(roomId) {
  const room = rooms.get(roomId);
  if (!room) return;
  for (const viewerWs of room.viewers.values()) {
    sendJson(viewerWs, { type: 'room-closed' });
  }
  rooms.delete(roomId);
}

server.listen(PORT, '0.0.0.0', () => {
  const ip = getLocalIp();
  console.log(`\nCINELOCAL P2P Signaling Server running:`);
  console.log(`  Laptop: http://localhost:${PORT}`);
  if (ip) console.log(`  Wi-Fi:  http://${ip}:${PORT}`);
  console.log('');
});