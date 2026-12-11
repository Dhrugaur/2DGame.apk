/**
 * Configurable nearby-enemy Aim Assist system.
 * Uses existing map obstacle collision geometry to ensure unobstructed shots,
 * keeps camera and movement independent, and allows manual aim override.
 */

export const AIM_ASSIST_CONFIG = {
  range: 620,              // Maximum lock-on distance in world pixels
  coneRad: Math.PI / 4,    // 45 deg half-angle (90 deg cone around current aim)
  manualOverrideRad: 0.26, // ~15 deg manual aim divergence releases lock
  overrideCooldownMs: 280  // Brief grace window after manual override
};

export function normalizeAngle(angle) {
  return Math.atan2(Math.sin(angle), Math.cos(angle));
}

export function isShotBlockedByObstacles(x1, y1, x2, y2, obstacles) {
  if (!Array.isArray(obstacles) || obstacles.length === 0) return false;
  const dx = x2 - x1;
  const dy = y2 - y1;

  for (let i = 0; i < obstacles.length; i++) {
    const obs = obstacles[i];
    if (obs.blocksBullets === false) continue;

    let t0 = 0;
    let t1 = 1;
    const p = [-dx, dx, -dy, dy];
    const q = [x1 - obs.x, obs.x + obs.w - x1, y1 - obs.y, obs.y + obs.h - y1];
    let hit = true;

    for (let k = 0; k < 4; k++) {
      if (p[k] === 0) {
        if (q[k] < 0) {
          hit = false;
          break;
        }
      } else {
        const r = q[k] / p[k];
        if (p[k] < 0) {
          if (r > t1) {
            hit = false;
            break;
          }
          if (r > t0) t0 = r;
        } else {
          if (r < t0) {
            hit = false;
            break;
          }
          if (r < t1) t1 = r;
        }
      }
    }

    if (hit && t0 <= t1) {
      return true;
    }
  }

  return false;
}

export class AimAssistController {
  constructor(config = {}) {
    this.config = { ...AIM_ASSIST_CONFIG, ...config };
    this.lockedTargetId = null;
    this.overrideUntil = 0;
    this.lastManualAngle = null;
  }

  clearLock() {
    this.lockedTargetId = null;
  }

  update({
    enabled,
    isFiring,
    manualAimAngle,
    manualAimMoved,
    me,
    players,
    obstacles,
    now = performance.now()
  }) {
    if (!enabled || !isFiring || !me || !me.alive) {
      this.lockedTargetId = null;
      this.lastManualAngle = manualAimAngle;
      return { lockedTargetId: null, rotation: manualAimAngle };
    }

    const obsList = obstacles || [];

    // Allow manual aim movement to break/override an active lock
    if (this.lockedTargetId && manualAimMoved && this.lastManualAngle !== null) {
      const target = players.find((p) => p.id === this.lockedTargetId);
      if (target && target.alive) {
        const lockAngle = Math.atan2(target.y - me.y, target.x - me.x);
        const manualDelta = Math.abs(normalizeAngle(manualAimAngle - this.lastManualAngle));
        const offTarget = Math.abs(normalizeAngle(manualAimAngle - lockAngle));
        if (manualDelta > 0.015 && offTarget > this.config.manualOverrideRad) {
          this.lockedTargetId = null;
          this.overrideUntil = now + this.config.overrideCooldownMs;
        }
      }
    }
    this.lastManualAngle = manualAimAngle;

    // 1. Keep existing locked target while alive, unobstructed, and in range
    if (this.lockedTargetId) {
      const current = players.find((p) => p.id === this.lockedTargetId);
      if (current && current.alive) {
        const dist = Math.hypot(current.x - me.x, current.y - me.y);
        if (dist <= this.config.range && !isShotBlockedByObstacles(me.x, me.y, current.x, current.y, obsList)) {
          return {
            lockedTargetId: current.id,
            rotation: Math.atan2(current.y - me.y, current.x - me.x)
          };
        }
      }
      this.lockedTargetId = null;
    }

    if (now < this.overrideUntil) {
      return { lockedTargetId: null, rotation: manualAimAngle };
    }

    // 2. Acquire best eligible enemy within range, aim cone, and line-of-fire
    let bestTarget = null;
    let bestScore = Infinity;

    for (let i = 0; i < players.length; i++) {
      const enemy = players[i];
      if (!enemy.alive || enemy.id === me.id) continue;

      const dx = enemy.x - me.x;
      const dy = enemy.y - me.y;
      const dist = Math.hypot(dx, dy);
      if (dist > this.config.range) continue;

      const angleToEnemy = Math.atan2(dy, dx);
      const angleDiff = Math.abs(normalizeAngle(angleToEnemy - manualAimAngle));
      if (angleDiff > this.config.coneRad) continue;

      if (isShotBlockedByObstacles(me.x, me.y, enemy.x, enemy.y, obsList)) continue;

      const score = angleDiff * 240 + dist * 0.35;
      if (score < bestScore) {
        bestScore = score;
        bestTarget = enemy;
      }
    }

    if (bestTarget) {
      this.lockedTargetId = bestTarget.id;
      return {
        lockedTargetId: bestTarget.id,
        rotation: Math.atan2(bestTarget.y - me.y, bestTarget.x - me.x)
      };
    }

    return { lockedTargetId: null, rotation: manualAimAngle };
  }
}
