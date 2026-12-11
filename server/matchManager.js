/**
 * Manages a 5-minute Single-Player Free-For-All Deathmatch (1 human + 8 AI bots),
 * pause/resume, clean restart without duplicate loops/bots, and final match results.
 */

const { generateBattlefield } = require('./mapGenerator');
const { SpatialCollisionWorld, clamp } = require('./collision');
const { NavGrid } = require('./pathfinding');
const { createParticipant, switchWeapon, startReload } = require('./playerSystem');
const { BotController, normalizeDifficulty } = require('./botAI');
const { GameEngine } = require('./engine');
const { StrategicAIService } = require('./aiService');

const MATCH_DURATION_MS = 5 * 60 * 1000; // 5 minutes
const BOT_COUNT = 8;
const TICK_RATE = 60;
const TICK_INTERVAL_MS = 1000 / TICK_RATE;

function sanitizeInput(data) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return null;
  const out = {
    up: Boolean(data.up),
    down: Boolean(data.down),
    left: Boolean(data.left),
    right: Boolean(data.right),
    moveX: 0,
    moveY: 0,
    sprint: Boolean(data.sprint),
    shooting: Boolean(data.shooting),
    rotation: null
  };
  if (typeof data.moveX === 'number' && Number.isFinite(data.moveX)) {
    out.moveX = clamp(data.moveX, -1, 1);
  }
  if (typeof data.moveY === 'number' && Number.isFinite(data.moveY)) {
    out.moveY = clamp(data.moveY, -1, 1);
  }
  if (typeof data.rotation === 'number' && Number.isFinite(data.rotation)) {
    out.rotation = Math.atan2(Math.sin(data.rotation), Math.cos(data.rotation));
  }
  return out;
}

class MatchManager {
  constructor({ socket, humanName, difficulty = 'normal', aiService = null }) {
    this.socket = socket;
    this.humanId = socket.id;
    this.humanName = String(humanName || 'OPERATIVE').trim().slice(0, 16) || 'OPERATIVE';
    this.difficulty = normalizeDifficulty(difficulty);
    this.aiService = aiService || new StrategicAIService();

    this.map = generateBattlefield();
    this.collisionWorld = new SpatialCollisionWorld(this.map, 200);
    this.navGrid = new NavGrid(this.collisionWorld, 60, 22);
    this.botController = new BotController(this.map, this.collisionWorld, this.navGrid, this.difficulty);

    this.engine = new GameEngine({
      map: this.map,
      collisionWorld: this.collisionWorld,
      botController: this.botController,
      aiService: this.aiService,
      onEvent: (eventName, payload) => this.handleEngineEvent(eventName, payload)
    });

    this.loopTimer = null;
    this.lastTickTime = Date.now();
    this.elapsedMatchMs = 0;
    this.ended = false;
    this.destroyed = false;
  }

  handleEngineEvent(eventName, payload) {
    if (this.destroyed || this.ended) return;

    if (
      eventName === 'killEvent' ||
      eventName === 'shotFired' ||
      eventName === 'bulletImpact' ||
      eventName === 'explosion' ||
      eventName === 'playerHit' ||
      eventName === 'medkitPickedUp' ||
      eventName === 'reloadStart' ||
      eventName === 'footstep'
    ) {
      this.socket.emit(eventName, payload);
    }
  }

  start() {
    this.stop();
    this.destroyed = false;
    this.ended = false;
    this.elapsedMatchMs = 0;
    this.engine.participants.clear();
    this.engine.bullets.length = 0;
    this.engine.recentCombatEvents.length = 0;
    this.engine.resetPickups();
    this.botController.clear();
    this.aiService.resetMatchBudget();

    const now = Date.now();

    // Spawn Human Player
    const humanSpawn = this.engine.getValidSpawnPosition(this.humanId);
    const human = createParticipant({
      id: this.humanId,
      name: this.humanName,
      isBot: false,
      spawnPos: humanSpawn,
      now
    });
    this.engine.participants.set(this.humanId, human);

    // Spawn 8 AI Bots
    const botNames = this.botController.pickBotNames(BOT_COUNT);
    for (let i = 0; i < BOT_COUNT; i++) {
      const botId = `bot_${i + 1}`;
      const botSpawn = this.engine.getValidSpawnPosition(botId);
      const bot = createParticipant({
        id: botId,
        name: botNames[i],
        isBot: true,
        spawnPos: botSpawn,
        now
      });
      this.engine.participants.set(botId, bot);
      this.botController.registerBot(bot, i);
    }

    // Send authoritative map + match init payload (never include sensitive config/keys)
    this.socket.emit('matchInit', {
      playerId: this.humanId,
      playerName: this.humanName,
      difficulty: this.difficulty,
      matchDurationMs: MATCH_DURATION_MS,
      aiStrategicEnabled: this.aiService.isActive(),
      map: {
        width: this.map.width,
        height: this.map.height,
        zones: this.map.zones,
        floors: this.map.floors,
        obstacles: this.map.obstacles,
        bushes: this.map.bushes,
        trees: this.map.trees
      }
    });

    this.lastTickTime = Date.now();
    this.loopTimer = setInterval(() => this.tick(), TICK_INTERVAL_MS);
  }

  setPaused(paused) {
    if (this.destroyed || this.ended) return;
    this.engine.paused = Boolean(paused);
    if (this.engine.paused) {
      const human = this.engine.participants.get(this.humanId);
      if (human) {
        human.input.up = false;
        human.input.down = false;
        human.input.left = false;
        human.input.right = false;
        human.input.moveX = 0;
        human.input.moveY = 0;
        human.input.sprint = false;
        human.input.shooting = false;
        human.input.pendingPress = false;
      }
    }
    this.lastTickTime = Date.now();
  }

  handleInput(rawInput) {
    if (this.destroyed || this.ended || this.engine.paused) return;
    const human = this.engine.participants.get(this.humanId);
    if (!human || !human.alive) return;

    const clean = sanitizeInput(rawInput);
    if (!clean) return;

    const wasShootingInput = human.input.shooting;
    if (clean.shooting && !wasShootingInput) {
      human.input.pendingPress = true;
    }

    human.input.up = clean.up;
    human.input.down = clean.down;
    human.input.left = clean.left;
    human.input.right = clean.right;
    human.input.moveX = clean.moveX;
    human.input.moveY = clean.moveY;
    human.input.sprint = clean.sprint;
    human.input.shooting = clean.shooting;
    if (clean.rotation !== null) {
      human.rotation = clean.rotation;
      human.input.rotation = clean.rotation;
    }
  }

  handleSwitchWeapon(weaponId) {
    if (this.destroyed || this.ended || this.engine.paused) return;
    const human = this.engine.participants.get(this.humanId);
    if (human) {
      switchWeapon(human, weaponId);
    }
  }

  handleReload() {
    if (this.destroyed || this.ended || this.engine.paused) return;
    const human = this.engine.participants.get(this.humanId);
    if (human) {
      const started = startReload(human, Date.now());
      if (started) {
        this.socket.emit('reloadStart', {
          playerId: human.id,
          weaponId: human.activeWeapon
        });
      }
    }
  }

  buildLeaderboard() {
    const list = [];
    for (const p of this.engine.participants.values()) {
      const kd = p.deaths > 0 ? p.kills / p.deaths : p.kills;
      const accuracy = p.shotsFired > 0 ? Math.round((p.shotsHit / p.shotsFired) * 100) : 0;
      list.push({
        id: p.id,
        name: p.name,
        isBot: p.isBot,
        kills: p.kills,
        deaths: p.deaths,
        kd: Math.round(kd * 100) / 100,
        accuracy
      });
    }

    list.sort((a, b) => {
      if (b.kills !== a.kills) return b.kills - a.kills;
      if (a.deaths !== b.deaths) return a.deaths - b.deaths;
      return a.name.localeCompare(b.name);
    });

    return list.map((row, idx) => ({ rank: idx + 1, ...row }));
  }

  tick() {
    if (this.destroyed || this.ended) return;

    const now = Date.now();
    const dt = clamp((now - this.lastTickTime) / 1000, 0, 0.05);
    this.lastTickTime = now;

    if (!this.engine.paused) {
      this.elapsedMatchMs += dt * 1000;
      this.engine.step(dt, now);
    }

    const remainingMs = Math.max(0, MATCH_DURATION_MS - this.elapsedMatchMs);
    this.socket.emit('gameState', this.engine.getSnapshot(now, remainingMs));

    if (remainingMs <= 0) {
      this.endMatch();
    }
  }

  endMatch() {
    if (this.ended) return;
    this.ended = true;
    this.stopLoopOnly();

    const standings = this.buildLeaderboard();
    const winner = standings[0] || null;
    const humanStats = standings.find((s) => s.id === this.humanId) || {
      kills: 0,
      deaths: 0,
      accuracy: 0,
      rank: standings.length
    };

    this.socket.emit('matchEnded', {
      winner,
      humanStats,
      standings,
      difficulty: this.difficulty
    });
  }

  stopLoopOnly() {
    if (this.loopTimer) {
      clearInterval(this.loopTimer);
      this.loopTimer = null;
    }
  }

  stop() {
    this.stopLoopOnly();
  }

  destroy() {
    this.destroyed = true;
    this.stop();
    this.engine.participants.clear();
    this.engine.bullets.length = 0;
    this.botController.clear();
  }
}

module.exports = {
  MATCH_DURATION_MS,
  BOT_COUNT,
  MatchManager
};
