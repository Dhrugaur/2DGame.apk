require('dotenv').config();

const path = require('path');
const http = require('http');
const express = require('express');
const { Server } = require('socket.io');

const { MatchManager } = require('./server/matchManager');
const { StrategicAIService } = require('./server/aiService');
const { RemoteControllerHub, isLocalNetworkIp, getLocalLanIp } = require('./server/remoteController');

const PORT = Number(process.env.PORT) || 3000;

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
  pingInterval: 10000,
  pingTimeout: 5000
});

// Serve static frontend files
app.use(express.static(path.join(__dirname, 'public')));

// Phone wireless controller route (scoped to local network)
app.get('/controller', (req, res) => {
  const remoteIp = req.ip || (req.socket && req.socket.remoteAddress) || '';
  if (!isLocalNetworkIp(remoteIp)) {
    res.status(403).send('Wireless controller is only available on the local network.');
    return;
  }
  res.sendFile(path.join(__dirname, 'public', 'controller.html'));
});

// Shared strategic AI service configuration (read from env, never exposed to client)
const aiService = new StrategicAIService();
const remoteHub = new RemoteControllerHub(io, PORT);

// Active single-player match instances keyed by socket.id
const activeMatches = new Map();

function cleanupSocketMatch(socketId) {
  const existing = activeMatches.get(socketId);
  if (existing) {
    existing.destroy();
    activeMatches.delete(socketId);
  }
}

io.on('connection', (socket) => {
  console.log(`[+] Client connected: ${socket.id}`);

  // Laptop client requests pairing code & QR code for wireless phone controller
  socket.on('requestRemotePairing', () => {
    remoteHub.registerHostSession(socket);
  });

  // Phone controller pairing & input events
  socket.on('remotePair', (data) => {
    const code = data && typeof data === 'object' ? data.code : data;
    remoteHub.attemptPair(socket, code);
  });

  socket.on('remoteInput', (data) => {
    remoteHub.handlePhoneInput(socket, data);
  });

  socket.on('remoteAction', (actionName) => {
    remoteHub.handlePhoneAction(socket, actionName);
  });

  socket.on('remoteHeartbeat', () => {
    remoteHub.handlePhoneHeartbeat(socket);
  });

  // Start or restart a single-player match with 8 AI bots
  socket.on('startMatch', (rawConfig) => {
    try {
      const cfg = rawConfig && typeof rawConfig === 'object' ? rawConfig : {};
      cleanupSocketMatch(socket.id);

      const match = new MatchManager({
        socket,
        humanName: cfg.username,
        difficulty: cfg.difficulty,
        aiService
      });

      activeMatches.set(socket.id, match);
      match.start();
      console.log(
        `[Match] Started for ${match.humanName} (${socket.id}) | Difficulty: ${match.difficulty} | OpenAI Strategy: ${aiService.isActive()}`
      );
    } catch (err) {
      console.error('[!] Error starting match:', err.message);
    }
  });

  socket.on('playerInput', (rawInput) => {
    const match = activeMatches.get(socket.id);
    if (match) match.handleInput(rawInput);
  });

  socket.on('switchWeapon', (weaponId) => {
    const match = activeMatches.get(socket.id);
    if (match) match.handleSwitchWeapon(weaponId);
  });

  socket.on('reloadWeapon', () => {
    const match = activeMatches.get(socket.id);
    if (match) match.handleReload();
  });

  socket.on('setPaused', (paused) => {
    const match = activeMatches.get(socket.id);
    if (match) match.setPaused(Boolean(paused));
  });

  socket.on('leaveMatch', () => {
    cleanupSocketMatch(socket.id);
  });

  socket.on('disconnect', (reason) => {
    cleanupSocketMatch(socket.id);
    remoteHub.unpairPhone(socket.id, reason);
    remoteHub.removeHostSession(socket.id);
    console.log(`[-] Client disconnected: ${socket.id} (${reason})`);
  });

  socket.on('error', (err) => {
    console.error(`[!] Socket error (${socket.id}):`, err.message);
  });
});

function shutdown() {
  remoteHub.destroy();
  for (const match of activeMatches.values()) {
    match.destroy();
  }
  activeMatches.clear();

  io.close(() => {
    server.close(() => {
      process.exit(0);
    });
  });
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

server.listen(PORT, '0.0.0.0', () => {
  const lanIp = getLocalLanIp();
  console.log(
    `BattleZone server running at http://localhost:${PORT} (LAN: http://${lanIp}:${PORT}) | Strategic OpenAI AI: ${aiService.isActive() ? 'ENABLED' : 'LOCAL FALLBACK'}`
  );
});
