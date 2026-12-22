const http = require("http");
const fs = require("fs");
const path = require("path");
const WebSocket = require("ws");

const PORT = process.env.PORT || 8080;
const PUBLIC = path.join(__dirname, "public");
const rooms = new Map();

const mime = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8"
};

const server = http.createServer((req, res) => {
  const pathname = decodeURIComponent(new URL(req.url, "http://localhost").pathname);
  const requested = pathname === "/" ? "index.html" : pathname.replace(/^\/+/, "");
  const full = path.resolve(PUBLIC, requested);
  if (!full.startsWith(PUBLIC + path.sep) && full !== path.join(PUBLIC, "index.html")) {
    res.writeHead(403); return res.end("Forbidden");
  }
  fs.readFile(full, (err, data) => {
    if (err) { res.writeHead(404); return res.end("Not found"); }
    res.writeHead(200, { "Content-Type": mime[path.extname(full)] || "application/octet-stream",
      "Cache-Control": "no-store" });
    res.end(data);
  });
});

const wss = new WebSocket.Server({ server, path: "/signal" });
wss.on("connection", (ws) => {
  let room = null;
  let role = null;

  ws.on("message", (raw) => {
    let msg;
    try { msg = JSON.parse(raw.toString()); } catch { return; }

    if (msg.type === "join") {
      const code = String(msg.room || "").replace(/[^A-Za-z0-9]/g, "").slice(0, 12);
      if (code.length < 4 || !["sender", "viewer"].includes(msg.role)) {
        ws.send(JSON.stringify({ type: "error", message: "Código ou função inválidos." }));
        return;
      }
      room = code;
      role = msg.role;
      if (!rooms.has(room)) rooms.set(room, new Set());
      const members = rooms.get(room);
      const sameRole = [...members].filter(x => x.readyState === WebSocket.OPEN && x._relayRole === role);
      if (sameRole.length >= 1) {
        ws.send(JSON.stringify({ type: "error", message: "Já existe um aparelho com essa função nesta sala." }));
        return;
      }
      ws._relayRole = role;
      members.add(ws);
      ws.send(JSON.stringify({ type: "joined", role, count: members.size }));
      for (const peer of members) {
        if (peer !== ws && peer.readyState === WebSocket.OPEN) {
          peer.send(JSON.stringify({ type: "peer-joined", role }));
        }
      }
      return;
    }

    if (!room || !rooms.has(room)) return;
    // Only forward WebRTC signaling messages, never media, through this server.
    if (!["offer", "answer", "candidate", "hangup"].includes(msg.type)) return;
    for (const peer of rooms.get(room)) {
      if (peer !== ws && peer.readyState === WebSocket.OPEN) {
        peer.send(JSON.stringify({ ...msg, from: role }));
      }
    }
  });

  ws.on("close", () => {
    if (!room || !rooms.has(room)) return;
    const members = rooms.get(room);
    members.delete(ws);
    for (const peer of members) {
      if (peer.readyState === WebSocket.OPEN) peer.send(JSON.stringify({ type: "peer-left" }));
    }
    if (members.size === 0) rooms.delete(room);
  });
});

server.listen(PORT, () => console.log(`PC Screen Relay listening on port ${PORT}`));
