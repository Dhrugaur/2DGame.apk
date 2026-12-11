/**
 * Same-Wi-Fi LAN wireless phone controller pairing service.
 * Allows one paired phone controller per active laptop session with join codes,
 * QR code generation, heartbeat timeout, and automatic input release on disconnect.
 */

const os = require('os');
const QRCode = require('qrcode');

const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const HEARTBEAT_TIMEOUT_MS = 3500;
const VALID_REMOTE_ACTIONS = new Set(['reload', 'switchRifle', 'switchPistol', 'switchMissile', 'togglePause']);

function getLocalLanIp() {
  const interfaces = os.networkInterfaces();
  const candidates = [];

  for (const name of Object.keys(interfaces)) {
    for (const info of interfaces[name] || []) {
      if (info.family !== 'IPv4' || info.internal) continue;
      candidates.push(info.address);
    }
  }

  // Prefer common private LAN ranges (192.168.x.x, 10.x.x.x, 172.16-31.x.x)
  const preferred =
    candidates.find((ip) => ip.startsWith('192.168.')) ||
    candidates.find((ip) => ip.startsWith('10.')) ||
    candidates.find((ip) => /^172\.(1[6-9]|2\d|3[0-1])\./.test(ip));

  return preferred || candidates[0] || '127.0.0.1';
}

function normalizeRemoteIp(rawIp) {
  if (!rawIp) return '';
  const ip = String(rawIp).trim();
  if (ip.startsWith('::ffff:')) return ip.slice(7);
  return ip;
}

function isLocalNetworkIp(rawIp) {
  const ip = normalizeRemoteIp(rawIp);
  if (!ip) return true;
  if (ip === '127.0.0.1' || ip === '::1') return true;
  if (ip.startsWith('192.168.') || ip.startsWith('10.')) return true;
  if (/^172\.(1[6-9]|2\d|3[0-1])\./.test(ip)) return true;
  if (ip.toLowerCase().startsWith('fe80:') || ip.toLowerCase().startsWith('fc') || ip.toLowerCase().startsWith('fd')) {
    return true;
  }
  return false;
}

function clamp(v, min, max) {
  return Math.max(min, Math.min(max, v));
}

class RemoteControllerHub {
  constructor(io, port) {
    this.io = io;
    this.port = port;
    this.sessionsByHostId = new Map();
    this.hostIdByCode = new Map();
    this.hostIdByPhoneId = new Map();

    this.watchdogTimer = setInterval(() => this.checkHeartbeats(), 500);
  }

  generateJoinCode() {
    for (let attempt = 0; attempt < 25; attempt++) {
      let code = '';
      for (let i = 0; i < 6; i++) {
        code += CODE_CHARS[Math.floor(Math.random() * CODE_CHARS.length)];
      }
      if (!this.hostIdByCode.has(code)) return code;
    }
    return String(Date.now()).slice(-6);
  }

  async registerHostSession(hostSocket) {
    if (this.sessionsByHostId.has(hostSocket.id)) {
      const existing = this.sessionsByHostId.get(hostSocket.id);
      hostSocket.emit('remotePairingInfo', {
        code: existing.code,
        lanUrl: existing.lanUrl,
        qrDataUrl: existing.qrDataUrl,
        lanIp: existing.lanIp,
        port: this.port,
        connected: Boolean(existing.phoneSocketId)
      });
      return;
    }

    const code = this.generateJoinCode();
    const lanIp = getLocalLanIp();
    const lanUrl = `http://${lanIp}:${this.port}/controller?code=${code}`;

    let qrDataUrl = '';
    try {
      qrDataUrl = await QRCode.toDataURL(lanUrl, {
        width: 180,
        margin: 1,
        color: { dark: '#0b0d0f', light: '#e6eaee' }
      });
    } catch {
      qrDataUrl = '';
    }

    const session = {
      hostSocket,
      code,
      lanIp,
      lanUrl,
      qrDataUrl,
      phoneSocketId: null,
      lastHeartbeatAt: 0
    };

    this.sessionsByHostId.set(hostSocket.id, session);
    this.hostIdByCode.set(code, hostSocket.id);

    hostSocket.emit('remotePairingInfo', {
      code,
      lanUrl,
      qrDataUrl,
      lanIp,
      port: this.port,
      connected: false
    });
  }

  attemptPair(phoneSocket, rawCode) {
    const clientIp = phoneSocket.handshake && phoneSocket.handshake.address;
    if (!isLocalNetworkIp(clientIp)) {
      phoneSocket.emit('remotePaired', {
        ok: false,
        error: 'Remote controller is restricted to the local network.'
      });
      return;
    }

    const code = String(rawCode || '').trim().toUpperCase();
    const hostId = this.hostIdByCode.get(code);
    const session = hostId ? this.sessionsByHostId.get(hostId) : null;

    if (!session) {
      phoneSocket.emit('remotePaired', { ok: false, error: 'Invalid or expired join code.' });
      return;
    }

    // Enforce one paired controller per session
    if (session.phoneSocketId && session.phoneSocketId !== phoneSocket.id) {
      phoneSocket.emit('remotePaired', {
        ok: false,
        error: 'A controller is already paired to this session.'
      });
      return;
    }

    // Unpair from any previous session this phone held
    if (this.hostIdByPhoneId.has(phoneSocket.id)) {
      this.unpairPhone(phoneSocket.id, 'reassigned');
    }

    session.phoneSocketId = phoneSocket.id;
    session.lastHeartbeatAt = Date.now();
    this.hostIdByPhoneId.set(phoneSocket.id, hostId);

    phoneSocket.emit('remotePaired', { ok: true, code });
    session.hostSocket.emit('remoteStatus', { connected: true, code });
  }

  handlePhoneInput(phoneSocket, rawInput) {
    const hostId = this.hostIdByPhoneId.get(phoneSocket.id);
    const session = hostId ? this.sessionsByHostId.get(hostId) : null;
    if (!session || session.phoneSocketId !== phoneSocket.id) return;
    if (!rawInput || typeof rawInput !== 'object' || Array.isArray(rawInput)) return;

    session.lastHeartbeatAt = Date.now();

    let moveX = typeof rawInput.moveX === 'number' && Number.isFinite(rawInput.moveX)
      ? clamp(rawInput.moveX, -1, 1)
      : 0;
    let moveY = typeof rawInput.moveY === 'number' && Number.isFinite(rawInput.moveY)
      ? clamp(rawInput.moveY, -1, 1)
      : 0;
    const len = Math.hypot(moveX, moveY);
    if (len > 1) {
      moveX /= len;
      moveY /= len;
    }

    const aimAngle =
      typeof rawInput.aimAngle === 'number' && Number.isFinite(rawInput.aimAngle)
        ? Math.atan2(Math.sin(rawInput.aimAngle), Math.cos(rawInput.aimAngle))
        : null;

    session.hostSocket.emit('remoteInput', {
      moveX: Math.round(moveX * 1000) / 1000,
      moveY: Math.round(moveY * 1000) / 1000,
      sprint: Boolean(rawInput.sprint),
      shooting: Boolean(rawInput.shooting),
      aimActive: Boolean(rawInput.aimActive && aimAngle !== null),
      aimAngle
    });
  }

  handlePhoneAction(phoneSocket, actionName) {
    const hostId = this.hostIdByPhoneId.get(phoneSocket.id);
    const session = hostId ? this.sessionsByHostId.get(hostId) : null;
    if (!session || session.phoneSocketId !== phoneSocket.id) return;
    if (typeof actionName !== 'string' || !VALID_REMOTE_ACTIONS.has(actionName)) return;

    session.lastHeartbeatAt = Date.now();
    session.hostSocket.emit('remoteAction', actionName);
  }

  handlePhoneHeartbeat(phoneSocket) {
    const hostId = this.hostIdByPhoneId.get(phoneSocket.id);
    const session = hostId ? this.sessionsByHostId.get(hostId) : null;
    if (!session || session.phoneSocketId !== phoneSocket.id) return;
    session.lastHeartbeatAt = Date.now();
    phoneSocket.emit('remoteHeartbeatAck', { t: session.lastHeartbeatAt });
  }

  unpairPhone(phoneSocketId, reason = 'disconnected') {
    const hostId = this.hostIdByPhoneId.get(phoneSocketId);
    this.hostIdByPhoneId.delete(phoneSocketId);
    if (!hostId) return;

    const session = this.sessionsByHostId.get(hostId);
    if (!session || session.phoneSocketId !== phoneSocketId) return;

    session.phoneSocketId = null;
    session.lastHeartbeatAt = 0;
    session.hostSocket.emit('remoteInputReset', { reason });
    session.hostSocket.emit('remoteStatus', { connected: false, code: session.code, reason });
  }

  removeHostSession(hostSocketId) {
    const session = this.sessionsByHostId.get(hostSocketId);
    if (!session) return;

    if (session.phoneSocketId) {
      const phoneSock = this.io.sockets.sockets.get(session.phoneSocketId);
      if (phoneSock) {
        phoneSock.emit('remoteUnpaired', { reason: 'Host session closed' });
      }
      this.hostIdByPhoneId.delete(session.phoneSocketId);
    }

    this.hostIdByCode.delete(session.code);
    this.sessionsByHostId.delete(hostSocketId);
  }

  checkHeartbeats() {
    const now = Date.now();
    for (const session of this.sessionsByHostId.values()) {
      if (!session.phoneSocketId) continue;
      if (now - session.lastHeartbeatAt > HEARTBEAT_TIMEOUT_MS) {
        const timedOutPhoneId = session.phoneSocketId;
        const phoneSock = this.io.sockets.sockets.get(timedOutPhoneId);
        if (phoneSock) {
          phoneSock.emit('remoteUnpaired', { reason: 'Heartbeat timeout' });
        }
        this.unpairPhone(timedOutPhoneId, 'heartbeat_timeout');
      }
    }
  }

  destroy() {
    clearInterval(this.watchdogTimer);
    this.sessionsByHostId.clear();
    this.hostIdByCode.clear();
    this.hostIdByPhoneId.clear();
  }
}

module.exports = {
  HEARTBEAT_TIMEOUT_MS,
  getLocalLanIp,
  isLocalNetworkIp,
  RemoteControllerHub
};
