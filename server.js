// Web host for DAVX Virtual Previs: serves the built app (./public) and relays Phone Camera messages
// between the app (desktop browser) and a phone that scanned its QR code. One room per random code.
// Deploy: copy this file as server.js beside package.json and the built app in ./public (see web/README.md).
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { WebSocketServer } = require('ws');

const PORT = Number(process.env.PORT) || 8080;
const ROOT = path.join(__dirname, 'public');
const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml', '.glb': 'model/gltf-binary', '.wasm': 'application/wasm', '.txt': 'text/plain; charset=utf-8', '.ico': 'image/x-icon',
};
const ROOM = /^[a-z0-9]{8,32}$/;

const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  if (url.pathname === '/relay-ok') return res.writeHead(200, { 'Content-Type': 'text/plain', 'Cache-Control': 'no-store' }).end('davx-relay');
  let rel = decodeURIComponent(url.pathname);
  if (rel.endsWith('/')) rel += 'index.html';
  const file = path.normalize(path.join(ROOT, rel));
  if (!file.startsWith(ROOT)) return res.writeHead(403).end();
  fs.stat(file, (err, st) => {
    if (err || !st.isFile()) return res.writeHead(404, { 'Content-Type': 'text/plain' }).end('Not found');
    const ext = path.extname(file).toLowerCase();
    // hashed build files can be cached for good; pages and the phone page must stay fresh
    const cache = /\/assets\//.test(file.replace(/\\/g, '/')) ? 'public, max-age=31536000, immutable' : 'no-cache';
    res.writeHead(200, { 'Content-Type': TYPES[ext] || 'application/octet-stream', 'Cache-Control': cache, 'Content-Length': st.size });
    fs.createReadStream(file).pipe(res);
  });
});

/** room -> { hosts, phones } */
const rooms = new Map();
const room = (id) => {
  if (!rooms.has(id)) rooms.set(id, { hosts: new Set(), phones: new Set() });
  return rooms.get(id);
};
const send = (set, data) => {
  for (const s of set) if (s.readyState === 1) s.send(data);
};
const tellHosts = (r) => send(r.hosts, JSON.stringify({ type: 'status', running: true, urls: [], token: '', phones: r.phones.size }));
const cleanup = (id) => {
  const r = rooms.get(id);
  if (r && !r.hosts.size && !r.phones.size) rooms.delete(id);
};

const hostWss = new WebSocketServer({ noServer: true, maxPayload: 2 * 1024 * 1024 });
const phoneWss = new WebSocketServer({ noServer: true, maxPayload: 64 * 1024 });

hostWss.on('connection', (socket, id) => {
  const r = room(id);
  r.hosts.add(socket);
  tellHosts(r);
  socket.on('message', (data) => send(r.phones, data.toString()));
  socket.on('close', () => {
    r.hosts.delete(socket);
    cleanup(id);
  });
});
phoneWss.on('connection', (socket, id) => {
  const r = room(id);
  r.phones.add(socket);
  tellHosts(r);
  socket.on('message', (data, binary) => !binary && data.length < 20000 && send(r.hosts, data.toString()));
  socket.on('close', () => {
    r.phones.delete(socket);
    tellHosts(r);
    cleanup(id);
  });
});

server.on('upgrade', (req, socket, head) => {
  const url = new URL(req.url, 'http://x');
  const id = url.searchParams.get(url.pathname === '/host' ? 'room' : 't') || '';
  const wss = url.pathname === '/host' ? hostWss : url.pathname === '/phone' ? phoneWss : null;
  if (!wss || !ROOM.test(id)) return socket.destroy();
  wss.handleUpgrade(req, socket, head, (ws) => wss.emit('connection', ws, id));
});

// keep idle connections alive through the host's proxy
setInterval(() => {
  for (const wss of [hostWss, phoneWss]) for (const s of wss.clients) if (s.readyState === 1) s.ping();
}, 25000);

server.listen(PORT, () => console.log(`DAVX web host on :${PORT}`));
