/**
 * Finite-State Machine AI controller with A* pathfinding, line-of-sight awareness,
 * difficulty scaling, cover usage, reloading, and optional OpenAI strategic guidance.
 */

const { clamp } = require('./collision');
const { switchWeapon, startReload } = require('./playerSystem');
const { getWeaponSpec } = require('./weaponSystem');

const BOT_NAMES = [
  'Ghost',
  'Viper',
  'Falcon',
  'Reaper',
  'Shadow',
  'Hunter',
  'Raven',
  'Blaze',
  'Spectre',
  'Talon',
  'Nomad',
  'Vortex'
];

const AI_STATES = {
  PATROL: 'PATROL',
  SEARCH: 'SEARCH',
  ENGAGE: 'ENGAGE',
  TAKE_COVER: 'TAKE_COVER',
  RETREAT: 'RETREAT',
  RELOAD: 'RELOAD',
  RESPAWN: 'RESPAWN'
};

const DIFFICULTY_PROFILES = {
  easy: {
    reactionMinMs: 900,
    reactionMaxMs: 1200,
    aimSpreadMin: 0.22,
    aimSpreadMax: 0.30,
    aimLerpSpeed: 3.4,
    leadFactor: 0,
    sightRange: 480,
    coverProb: 0.15,
    aggressionBase: 0.35,
    burstMinMs: 260,
    burstMaxMs: 420,
    burstPauseMs: 900,
    fireIntervalMult: 2.0,
    spreadMult: 2.6,
    damageMult: 0.6
  },
  normal: {
    reactionMinMs: 420,
    reactionMaxMs: 580,
    aimSpreadMin: 0.09,
    aimSpreadMax: 0.14,
    aimLerpSpeed: 7.0,
    leadFactor: 0.45,
    sightRange: 660,
    coverProb: 0.55,
    aggressionBase: 0.6,
    burstMinMs: 420,
    burstMaxMs: 680,
    burstPauseMs: 520,
    fireIntervalMult: 1.35,
    spreadMult: 1.45,
    damageMult: 0.85
  },
  hard: {
    reactionMinMs: 140,
    reactionMaxMs: 240,
    aimSpreadMin: 0.02,
    aimSpreadMax: 0.045,
    aimLerpSpeed: 13.5,
    leadFactor: 0.95,
    sightRange: 850,
    coverProb: 0.85,
    aggressionBase: 0.88,
    burstMinMs: 680,
    burstMaxMs: 1120,
    burstPauseMs: 210,
    fireIntervalMult: 1.0,
    spreadMult: 0.95,
    damageMult: 1.0
  }
};

function normalizeDifficulty(difficulty) {
  const key = String(difficulty || 'normal').toLowerCase().trim();
  if (key === 'moderate') return 'normal';
  if (key === 'difficult') return 'hard';
  return DIFFICULTY_PROFILES[key] ? key : 'normal';
}

function normalizeAngle(angle) {
  return Math.atan2(Math.sin(angle), Math.cos(angle));
}

function lerpAngle(current, target, maxStep) {
  const diff = normalizeAngle(target - current);
  if (Math.abs(diff) <= maxStep) return target;
  return normalizeAngle(current + Math.sign(diff) * maxStep);
}

function shuffleArray(list) {
  const copy = list.slice();
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

class BotController {
  constructor(map, collisionWorld, navGrid, difficulty = 'normal') {
    this.map = map;
    this.world = collisionWorld;
    this.nav = navGrid;
    this.difficultyKey = normalizeDifficulty(difficulty);
    this.profile = DIFFICULTY_PROFILES[this.difficultyKey];
    this.brains = new Map();
  }

  pickBotNames(count = 8) {
    // Keep iconic names prioritized, shuffled for variety
    const core = shuffleArray(BOT_NAMES.slice(0, 8));
    if (count <= 8) return core.slice(0, count);
    const extra = shuffleArray(BOT_NAMES.slice(8));
    return core.concat(extra).slice(0, count);
  }

  registerBot(bot, index) {
    const p = this.profile;
    const reactionMs = p.reactionMinMs + Math.random() * (p.reactionMaxMs - p.reactionMinMs);
    const aimSpread = p.aimSpreadMin + Math.random() * (p.aimSpreadMax - p.aimSpreadMin);

    this.brains.set(bot.id, {
      state: AI_STATES.PATROL,
      reactionMs,
      aimSpread,
      aimBias: (Math.random() < 0.5 ? -1 : 1) * aimSpread * (0.45 + Math.random() * 0.55),
      aggression: clamp(p.aggressionBase + (Math.random() - 0.5) * 0.14, 0.25, 0.96),
      strafeSign: Math.random() < 0.5 ? 1 : -1,
      nextStrafeSwitchAt: 0,
      nextThinkAt: index * 25, // stagger initial thinking across ticks
      nextPathAt: index * 60,
      path: [],
      pathIndex: 0,
      patrolTarget: null,
      targetId: null,
      targetDetectedAt: 0,
      lastKnownTargetPos: null,
      lastSeenTargetAt: 0,
      coverTarget: null,
      burstEndAt: 0,
      burstCooldownUntil: 0,
      lastDamageAt: 0,
      lastAttackerId: null,
      aiDirective: null // Optional high-level guidance from OpenAI service
    });
  }

  rollAimBias(brain) {
    const sign = Math.random() < 0.5 ? -1 : 1;
    const minFactor = this.difficultyKey === 'easy' ? 0.55 : this.difficultyKey === 'normal' ? 0.35 : 0.15;
    brain.aimBias = sign * brain.aimSpread * (minFactor + Math.random() * (1 - minFactor));
  }

  shouldShootBurst(bot, brain, now, desiredAimAngle) {
    const reacted = now - brain.targetDetectedAt >= brain.reactionMs;
    const angleError = Math.abs(normalizeAngle(desiredAimAngle - bot.rotation));
    if (!reacted || angleError >= 0.32) return false;

    if (now <= brain.burstEndAt) {
      return true;
    }

    if (now >= brain.burstCooldownUntil) {
      this.rollAimBias(brain);
      const burstLen =
        this.profile.burstMinMs +
        Math.random() * (this.profile.burstMaxMs - this.profile.burstMinMs);
      brain.burstEndAt = now + burstLen;
      brain.burstCooldownUntil = brain.burstEndAt + this.profile.burstPauseMs;
      return true;
    }

    return false;
  }

  clear() {
    this.brains.clear();
  }

  onBotDamaged(bot, attacker, now) {
    const brain = this.brains.get(bot.id);
    if (!brain || !bot.alive) return;

    brain.lastDamageAt = now;
    if (attacker && attacker.alive && attacker.id !== bot.id) {
      brain.lastAttackerId = attacker.id;
      brain.lastKnownTargetPos = { x: attacker.x, y: attacker.y };
      brain.lastSeenTargetAt = now;
      if (!brain.targetId) {
        brain.targetId = attacker.id;
        brain.targetDetectedAt = now;
      }
    }
  }

  applyStrategicDirective(botId, directive, now) {
    const brain = this.brains.get(botId);
    if (!brain || !directive) return;
    brain.aiDirective = {
      ...directive,
      expiresAt: now + 13000
    };
  }

  getBotSnapshotForAI(bot, participants) {
    const brain = this.brains.get(bot.id);
    if (!brain || !bot.alive) return null;

    const visibleEnemies = [];
    for (const other of participants.values()) {
      if (!other.alive || other.id === bot.id) continue;
      const dist = Math.hypot(other.x - bot.x, other.y - bot.y);
      if (dist <= this.profile.sightRange && this.world.hasLineOfSight(bot.x, bot.y, other.x, other.y)) {
        visibleEnemies.push({
          id: other.id,
          name: other.name,
          distance: Math.round(dist),
          health: other.health
        });
      }
    }

    const nearbyObstacles = this.world
      .queryObstacles(bot.x - 240, bot.y - 240, bot.x + 240, bot.y + 240)
      .slice(0, 6)
      .map((o) => ({ type: o.type, x: Math.round(o.x), y: Math.round(o.y) }));

    const weaponState = bot.weapons[bot.activeWeapon];

    return {
      botId: bot.id,
      name: bot.name,
      health: bot.health,
      ammo: weaponState ? weaponState.mag : 0,
      reserve: weaponState && weaponState.unlimited ? -1 : (weaponState ? weaponState.reserve : 0),
      state: brain.state,
      position: { x: Math.round(bot.x), y: Math.round(bot.y) },
      visibleEnemies,
      nearbyObstacles
    };
  }

  findVisibleEnemies(bot, participants) {
    const visible = [];
    const range = this.profile.sightRange;

    for (const other of participants.values()) {
      if (!other.alive || other.id === bot.id) continue;
      const dx = other.x - bot.x;
      const dy = other.y - bot.y;
      const dist = Math.hypot(dx, dy);
      if (dist > range) continue;

      if (this.world.hasLineOfSight(bot.x, bot.y, other.x, other.y)) {
        visible.push({ entity: other, dist });
      }
    }

    visible.sort((a, b) => a.dist - b.dist);
    return visible;
  }

  findNearestCoverPoint(bot, threatX, threatY) {
    const obstacles = this.world.queryObstacles(bot.x - 420, bot.y - 420, bot.x + 420, bot.y + 420);
    let bestPoint = null;
    let bestScore = Infinity;

    for (const obs of obstacles) {
      if (obs.w < 24 && obs.h < 24) continue;
      const cx = obs.x + obs.w / 2;
      const cy = obs.y + obs.h / 2;

      const awayDx = cx - threatX;
      const awayDy = cy - threatY;
      const len = Math.hypot(awayDx, awayDy) || 1;

      const offset = Math.max(obs.w, obs.h) / 2 + 34;
      const candX = clamp(cx + (awayDx / len) * offset, 40, this.map.width - 40);
      const candY = clamp(cy + (awayDy / len) * offset, 40, this.map.height - 40);

      if (this.world.isBlocked(candX, candY, 20)) continue;
      // Verify obstacle actually breaks sight from threat
      if (this.world.hasLineOfSight(candX, candY, threatX, threatY)) continue;

      const travelDist = Math.hypot(candX - bot.x, candY - bot.y);
      if (travelDist < bestScore) {
        bestScore = travelDist;
        bestPoint = { x: candX, y: candY };
      }
    }

    return bestPoint;
  }

  pickRandomWaypoint(avoidX, avoidY, minDist = 350) {
    const candidates = this.map.waypoints.filter(
      (wp) => Math.hypot(wp.x - avoidX, wp.y - avoidY) >= minDist
    );
    const pool = candidates.length > 0 ? candidates : this.map.waypoints;
    return pool[Math.floor(Math.random() * pool.length)];
  }

  pickRetreatPoint(bot, threatX, threatY) {
    const cover = this.findNearestCoverPoint(bot, threatX, threatY);
    if (cover) return cover;

    let bestWp = this.map.waypoints[0];
    let bestScore = -Infinity;
    for (const wp of this.map.waypoints) {
      const distFromThreat = Math.hypot(wp.x - threatX, wp.y - threatY);
      const distFromBot = Math.hypot(wp.x - bot.x, wp.y - bot.y);
      const score = distFromThreat - distFromBot * 0.35;
      if (score > bestScore) {
        bestScore = score;
        bestWp = wp;
      }
    }
    return bestWp;
  }

  followPath(bot, brain, targetX, targetY, now, sprint = false) {
    const distToGoal = Math.hypot(targetX - bot.x, targetY - bot.y);
    if (distToGoal < 28) {
      bot.input.up = false;
      bot.input.down = false;
      bot.input.left = false;
      bot.input.right = false;
      bot.input.sprint = false;
      return true;
    }

    // Direct steering if unobstructed straight line and relatively close
    if (distToGoal < 240 && this.world.hasLineOfSight(bot.x, bot.y, targetX, targetY) && !this.world.isBlocked((bot.x + targetX) / 2, (bot.y + targetY) / 2, 18)) {
      this.steerToward(bot, targetX, targetY, sprint);
      return false;
    }

    if (now >= brain.nextPathAt || brain.path.length === 0 || brain.pathIndex >= brain.path.length) {
      brain.path = this.nav.findPath(bot.x, bot.y, targetX, targetY);
      brain.pathIndex = 0;
      brain.nextPathAt = now + 550 + Math.random() * 250;
    }

    if (brain.path.length > 0 && brain.pathIndex < brain.path.length) {
      const node = brain.path[brain.pathIndex];
      if (Math.hypot(node.x - bot.x, node.y - bot.y) < 36) {
        brain.pathIndex++;
      }
      const activeNode = brain.path[Math.min(brain.pathIndex, brain.path.length - 1)];
      this.steerToward(bot, activeNode.x, activeNode.y, sprint);
    } else {
      this.steerToward(bot, targetX, targetY, sprint);
    }

    return false;
  }

  steerToward(bot, tx, ty, sprint = false) {
    const dx = tx - bot.x;
    const dy = ty - bot.y;
    const threshold = 10;

    bot.input.right = dx > threshold;
    bot.input.left = dx < -threshold;
    bot.input.down = dy > threshold;
    bot.input.up = dy < -threshold;
    bot.input.sprint = sprint;
  }

  updateBot(bot, participants, now, dt) {
    const brain = this.brains.get(bot.id);
    if (!brain) return;

    if (!bot.alive) {
      brain.state = AI_STATES.RESPAWN;
      bot.input.shooting = false;
      bot.input.up = false;
      bot.input.down = false;
      bot.input.left = false;
      bot.input.right = false;
      bot.input.sprint = false;
      return;
    }

    // Expire old OpenAI directive
    if (brain.aiDirective && now >= brain.aiDirective.expiresAt) {
      brain.aiDirective = null;
    }

    // Weapon / ammo management (unlimited reserve)
    const activeState = bot.weapons[bot.activeWeapon];
    if (activeState && activeState.mag === 0 && !bot.reloading) {
      startReload(bot, now);
    }

    // Periodically evaluate perception and FSM transitions (~10 Hz per bot)
    if (now >= brain.nextThinkAt) {
      brain.nextThinkAt = now + 90 + Math.random() * 45;
      const visible = this.findVisibleEnemies(bot, participants);
      const primaryEnemy = visible.length > 0 ? visible[0] : null;

      if (primaryEnemy) {
        if (brain.targetId !== primaryEnemy.entity.id) {
          brain.targetId = primaryEnemy.entity.id;
          brain.targetDetectedAt = now;
        }
        brain.lastKnownTargetPos = { x: primaryEnemy.entity.x, y: primaryEnemy.entity.y };
        brain.lastSeenTargetAt = now;
      }

      const recentlyHit = now - brain.lastDamageAt < 2200;
      const lowHealth = bot.health <= 32;
      const directive = brain.aiDirective;

      if (bot.reloading) {
        brain.state = AI_STATES.RELOAD;
        if (!brain.coverTarget && brain.lastKnownTargetPos) {
          brain.coverTarget = this.findNearestCoverPoint(
            bot,
            brain.lastKnownTargetPos.x,
            brain.lastKnownTargetPos.y
          );
        }
      } else if (lowHealth && (primaryEnemy || recentlyHit)) {
        brain.state = AI_STATES.RETREAT;
        const threat = primaryEnemy ? primaryEnemy.entity : brain.lastKnownTargetPos;
        if (threat && (!brain.coverTarget || Math.hypot(brain.coverTarget.x - bot.x, brain.coverTarget.y - bot.y) < 35)) {
          brain.coverTarget = this.pickRetreatPoint(bot, threat.x, threat.y);
        }
      } else if (
        directive &&
        directive.action === AI_STATES.TAKE_COVER &&
        primaryEnemy &&
        Math.random() < this.profile.coverProb
      ) {
        brain.state = AI_STATES.TAKE_COVER;
        brain.coverTarget = this.findNearestCoverPoint(bot, primaryEnemy.entity.x, primaryEnemy.entity.y);
      } else if (
        recentlyHit &&
        bot.health <= 58 &&
        Math.random() < this.profile.coverProb * 0.45 &&
        brain.lastKnownTargetPos
      ) {
        brain.state = AI_STATES.TAKE_COVER;
        if (!brain.coverTarget) {
          brain.coverTarget = this.findNearestCoverPoint(
            bot,
            brain.lastKnownTargetPos.x,
            brain.lastKnownTargetPos.y
          );
        }
      } else if (primaryEnemy) {
        brain.state = AI_STATES.ENGAGE;
        brain.coverTarget = null;
      } else if (brain.lastKnownTargetPos && now - brain.lastSeenTargetAt < 6500) {
        brain.state = AI_STATES.SEARCH;
      } else {
        brain.state = AI_STATES.PATROL;
        brain.targetId = null;
        brain.lastKnownTargetPos = null;
        brain.coverTarget = null;

        // Honor OpenAI patrol waypoint suggestion if provided
        if (
          directive &&
          typeof directive.waypointIndex === 'number' &&
          this.map.waypoints[directive.waypointIndex]
        ) {
          brain.patrolTarget = this.map.waypoints[directive.waypointIndex];
        } else if (
          !brain.patrolTarget ||
          Math.hypot(brain.patrolTarget.x - bot.x, brain.patrolTarget.y - bot.y) < 60
        ) {
          brain.patrolTarget = this.pickRandomWaypoint(bot.x, bot.y, 450);
        }
      }
    }

    // Execute active FSM state every tick for smooth movement & aiming
    let desiredAimAngle = bot.rotation;
    bot.input.shooting = false;

    const targetEntity = brain.targetId ? participants.get(brain.targetId) : null;
    const hasLiveTarget =
      targetEntity &&
      targetEntity.alive &&
      this.world.hasLineOfSight(bot.x, bot.y, targetEntity.x, targetEntity.y);

    if (brain.state === AI_STATES.ENGAGE && hasLiveTarget) {
      const dx = targetEntity.x - bot.x;
      const dy = targetEntity.y - bot.y;
      const dist = Math.hypot(dx, dy);

      // Lead target proportionally to difficulty profile
      const spec = getWeaponSpec(bot.activeWeapon);
      const leadT = clamp(dist / spec.bulletSpeed, 0, 0.28) * this.profile.leadFactor;
      const aimX = targetEntity.x + targetEntity.vx * leadT;
      const aimY = targetEntity.y + targetEntity.vy * leadT;

      desiredAimAngle = Math.atan2(aimY - bot.y, aimX - bot.x);

      // Strafe naturally while fighting and keep comfortable engagement distance
      if (now >= brain.nextStrafeSwitchAt) {
        brain.strafeSign = Math.random() < 0.5 ? 1 : -1;
        brain.nextStrafeSwitchAt = now + 700 + Math.random() * 900;
      }

      const strafeAngle = desiredAimAngle + (Math.PI / 2) * brain.strafeSign;
      let moveDx = Math.cos(strafeAngle) * 0.8;
      let moveDy = Math.sin(strafeAngle) * 0.8;

      if (dist > 340) {
        moveDx += (dx / dist) * 0.85;
        moveDy += (dy / dist) * 0.85;
      } else if (dist < 170) {
        moveDx -= (dx / dist) * 0.9;
        moveDy -= (dy / dist) * 0.9;
      }

      bot.input.right = moveDx > 0.25;
      bot.input.left = moveDx < -0.25;
      bot.input.down = moveDy > 0.25;
      bot.input.up = moveDy < -0.25;
      bot.input.sprint = false;

      // Reaction delay + realistic burst firing
      bot.input.shooting = this.shouldShootBurst(bot, brain, now, desiredAimAngle);
    } else if (brain.state === AI_STATES.RELOAD) {
      if (brain.coverTarget) {
        this.followPath(bot, brain, brain.coverTarget.x, brain.coverTarget.y, now, true);
      } else if (brain.lastKnownTargetPos) {
        const awayX = clamp(bot.x + (bot.x - brain.lastKnownTargetPos.x), 60, this.map.width - 60);
        const awayY = clamp(bot.y + (bot.y - brain.lastKnownTargetPos.y), 60, this.map.height - 60);
        this.steerToward(bot, awayX, awayY, true);
      }
      if (bot.vx !== 0 || bot.vy !== 0) {
        desiredAimAngle = Math.atan2(bot.vy, bot.vx);
      }
    } else if (brain.state === AI_STATES.TAKE_COVER || brain.state === AI_STATES.RETREAT) {
      if (brain.coverTarget) {
        const arrived = this.followPath(bot, brain, brain.coverTarget.x, brain.coverTarget.y, now, true);
        if (arrived && brain.state === AI_STATES.TAKE_COVER && !bot.reloading) {
          const weaponState = bot.weapons[bot.activeWeapon];
          if (weaponState && weaponState.mag < getWeaponSpec(bot.activeWeapon).magSize * 0.5) {
            startReload(bot, now);
          }
          brain.coverTarget = null;
        }
      } else {
        const wp = this.pickRandomWaypoint(bot.x, bot.y, 400);
        brain.coverTarget = wp;
      }

      if (hasLiveTarget && brain.state === AI_STATES.TAKE_COVER) {
        desiredAimAngle = Math.atan2(targetEntity.y - bot.y, targetEntity.x - bot.x);
        bot.input.shooting = this.shouldShootBurst(bot, brain, now, desiredAimAngle);
      } else if (bot.vx !== 0 || bot.vy !== 0) {
        desiredAimAngle = Math.atan2(bot.vy, bot.vx);
      }
    } else if (brain.state === AI_STATES.SEARCH && brain.lastKnownTargetPos) {
      const arrived = this.followPath(
        bot,
        brain,
        brain.lastKnownTargetPos.x,
        brain.lastKnownTargetPos.y,
        now,
        true
      );
      if (arrived) {
        // Sweep around while searching
        desiredAimAngle = normalizeAngle(bot.rotation + Math.sin(now * 0.004) * 0.08);
        if (now - brain.lastSeenTargetAt > 3000) {
          brain.lastKnownTargetPos = null;
          brain.state = AI_STATES.PATROL;
        }
      } else {
        desiredAimAngle = Math.atan2(
          brain.lastKnownTargetPos.y - bot.y,
          brain.lastKnownTargetPos.x - bot.x
        );
      }
    } else {
      // PATROL
      if (!brain.patrolTarget) {
        brain.patrolTarget = this.pickRandomWaypoint(bot.x, bot.y, 400);
      }
      const arrived = this.followPath(bot, brain, brain.patrolTarget.x, brain.patrolTarget.y, now, false);
      if (arrived) {
        brain.patrolTarget = this.pickRandomWaypoint(bot.x, bot.y, 450);
      }
      if (bot.vx !== 0 || bot.vy !== 0) {
        desiredAimAngle = Math.atan2(bot.vy, bot.vx);
      }
    }

    // Apply persistent per-burst aim error + subtle human sway when engaging
    if (brain.state === AI_STATES.ENGAGE || (brain.state === AI_STATES.TAKE_COVER && hasLiveTarget)) {
      const sway = Math.sin(now * 0.004 + bot.x * 0.01) * brain.aimSpread * 0.35;
      desiredAimAngle = normalizeAngle(desiredAimAngle + brain.aimBias + sway);
    }

    bot.rotation = lerpAngle(bot.rotation, desiredAimAngle, this.profile.aimLerpSpeed * dt);
    bot.input.rotation = bot.rotation;
  }
}

module.exports = {
  AI_STATES,
  DIFFICULTY_PROFILES,
  normalizeDifficulty,
  BotController
};
