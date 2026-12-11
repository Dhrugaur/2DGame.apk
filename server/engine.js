/**
 * Authoritative 60 TPS simulation engine: processes movement, collision,
 * weapon firing, reloading, bullet-wall & bullet-player hits, AI ticks, and respawns.
 */

const { clamp, distancePointToSegment } = require('./collision');
const { getWeaponSpec } = require('./weaponSystem');
const { MEDKIT_CONFIG } = require('./mapGenerator');
const {
  PLAYER_RADIUS,
  WALK_SPEED,
  SPRINT_SPEED,
  updateReloadState,
  markEliminated,
  respawnParticipant
} = require('./playerSystem');

class GameEngine {
  constructor({ map, collisionWorld, botController, aiService, onEvent, medkitHealRatio, medkitPickupRadius }) {
    this.map = map;
    this.world = collisionWorld;
    this.botController = botController;
    this.aiService = aiService;
    this.onEvent = onEvent || (() => {});

    this.medkitHealRatio =
      typeof medkitHealRatio === 'number' && Number.isFinite(medkitHealRatio)
        ? clamp(medkitHealRatio, 0.05, 1)
        : MEDKIT_CONFIG.healRatio;
    this.medkitPickupRadius =
      typeof medkitPickupRadius === 'number' && Number.isFinite(medkitPickupRadius)
        ? Math.max(12, medkitPickupRadius)
        : MEDKIT_CONFIG.pickupRadius;

    this.participants = new Map();
    this.bullets = [];
    this.medkits = [];
    this.recentCombatEvents = [];
    this.nextBulletId = 1;
    this.paused = false;

    this.resetPickups();
  }

  resetPickups() {
    const spawns = Array.isArray(this.map.medkitSpawns) ? this.map.medkitSpawns : [];
    this.medkits = spawns.map((sp, idx) => ({
      id: `medkit_${idx + 1}`,
      x: sp.x,
      y: sp.y,
      label: sp.label || '',
      active: true
    }));
  }

  getValidSpawnPosition(excludeId = null) {
    const spawns = this.map.spawnPoints;
    let best = spawns[Math.floor(Math.random() * spawns.length)];
    let bestMinDist = -1;

    for (let i = 0; i < spawns.length; i++) {
      const candidate = spawns[Math.floor(Math.random() * spawns.length)];
      if (this.world.isBlocked(candidate.x, candidate.y, PLAYER_RADIUS + 4)) continue;

      let minDist = Infinity;
      for (const [id, other] of this.participants.entries()) {
        if (id === excludeId || !other.alive) continue;
        const d = Math.hypot(candidate.x - other.x, candidate.y - other.y);
        if (d < minDist) minDist = d;
      }

      if (minDist > bestMinDist) {
        bestMinDist = minDist;
        best = candidate;
      }
      if (minDist >= 480) return { x: best.x, y: best.y };
    }

    return { x: best.x, y: best.y };
  }

  tryFireWeapon(shooter, now) {
    if (!shooter.alive || shooter.reloading) {
      shooter.input.pendingPress = false;
      return;
    }

    const weaponId = shooter.activeWeapon;
    const spec = getWeaponSpec(weaponId);
    const ammoState = shooter.weapons[weaponId];

    // Enforce semi-auto for single-shot weapons (once per press, catching fast taps via pendingPress)
    if (!spec.automatic && !shooter.isBot) {
      const freshPress = shooter.input.pendingPress || (!shooter.wasShooting && shooter.input.shooting);
      if (!freshPress) {
        return;
      }
    }

    const botProfile = shooter.isBot && this.botController ? this.botController.profile : null;
    const effectiveFireRate = botProfile ? spec.fireRateMs * botProfile.fireIntervalMult : spec.fireRateMs;
    const effectiveSpread = botProfile ? spec.spreadRad * botProfile.spreadMult : spec.spreadRad;
    const effectiveDamage = botProfile ? Math.max(1, Math.round(spec.damage * botProfile.damageMult)) : spec.damage;

    if (now - shooter.lastShotTime < effectiveFireRate) {
      if (!spec.automatic && !shooter.isBot) {
        shooter.input.pendingPress = false;
      }
      return;
    }

    shooter.input.pendingPress = false;

    if (!ammoState || ammoState.mag <= 0) {
      if (ammoState && (ammoState.unlimited || ammoState.reserve > 0)) {
        shooter.reloading = true;
        shooter.reloadWeapon = weaponId;
        shooter.reloadEndTime = now + spec.reloadMs;
        this.onEvent('reloadStart', { playerId: shooter.id, weaponId });
      }
      return;
    }

    ammoState.mag -= 1;
    // Frame-rate consistent fire timing (preserve sub-tick cadence during sustained auto fire)
    if (shooter.lastShotTime === 0 || now - shooter.lastShotTime >= effectiveFireRate * 2) {
      shooter.lastShotTime = now;
    } else {
      shooter.lastShotTime += effectiveFireRate;
    }
    shooter.shotsFired += 1;

    const spread = (Math.random() - 0.5) * 2 * effectiveSpread;
    const angle = shooter.rotation + spread;
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);

    const startX = shooter.x + cos * spec.barrelLength;
    const startY = shooter.y + sin * spec.barrelLength;

    // Prevent spawning bullets through an adjacent wall
    const barrelBlocked = this.world.raycastObstacles(shooter.x, shooter.y, startX, startY, false);
    const spawnX = barrelBlocked ? barrelBlocked.x : startX;
    const spawnY = barrelBlocked ? barrelBlocked.y : startY;

    if (barrelBlocked) {
      if (spec.isExplosive) {
        this.detonateMissile(
          { ownerId: shooter.id, weaponId, damage: effectiveDamage, splashRadius: spec.splashRadius },
          barrelBlocked.x,
          barrelBlocked.y,
          null,
          now
        );
      } else {
        this.onEvent('bulletImpact', {
          x: barrelBlocked.x,
          y: barrelBlocked.y,
          surface: barrelBlocked.obstacle.type
        });
      }
    } else {
      this.bullets.push({
        id: this.nextBulletId++,
        ownerId: shooter.id,
        weaponId,
        damage: effectiveDamage,
        isExplosive: Boolean(spec.isExplosive),
        splashRadius: spec.splashRadius || 0,
        x: spawnX,
        y: spawnY,
        prevX: shooter.x,
        prevY: shooter.y,
        vx: cos * spec.bulletSpeed,
        vy: sin * spec.bulletSpeed,
        traveled: 0,
        maxRange: spec.range
      });
    }

    this.onEvent('shotFired', {
      shooterId: shooter.id,
      weaponId,
      x: spawnX,
      y: spawnY,
      angle
    });
  }

  applyDamage(target, attacker, damage, weaponId, now) {
    if (!target.alive) return;

    if (now < target.spawnProtectedUntil) {
      this.onEvent('bulletImpact', {
        x: target.x,
        y: target.y,
        surface: 'shield'
      });
      return;
    }

    target.health = Math.max(0, target.health - damage);

    if (target.isBot) {
      this.botController.onBotDamaged(target, attacker, now);
    }

    this.onEvent('playerHit', {
      attackerId: attacker ? attacker.id : null,
      victimId: target.id,
      damage,
      remainingHealth: target.health,
      x: target.x,
      y: target.y
    });

    if (target.health <= 0) {
      const eliminated = markEliminated(target, attacker, now);
      if (eliminated) {
        const eventSummary = `${attacker ? attacker.name : 'UNKNOWN'} eliminated ${target.name}`;
        this.recentCombatEvents.unshift(eventSummary);
        if (this.recentCombatEvents.length > 10) this.recentCombatEvents.length = 10;

        this.onEvent('killEvent', {
          killerId: attacker ? attacker.id : null,
          killerName: attacker ? attacker.name : 'COMBAT',
          victimId: target.id,
          victimName: target.name,
          weaponId,
          timestamp: now
        });
      }
    }
  }

  detonateMissile(bullet, ex, ey, directTarget, now) {
    const attacker = this.participants.get(bullet.ownerId) || null;
    const radius = bullet.splashRadius || 120;

    this.onEvent('explosion', {
      x: Math.round(ex),
      y: Math.round(ey),
      radius
    });

    for (const target of this.participants.values()) {
      if (!target.alive || target.id === bullet.ownerId) continue;

      const dist = Math.hypot(target.x - ex, target.y - ey);
      if (dist > radius) continue;

      if (target !== directTarget && !this.world.hasLineOfSight(ex, ey, target.x, target.y)) {
        continue;
      }

      const falloff = target === directTarget ? 1 : Math.max(0.35, 1 - dist / radius);
      const splashDamage = Math.max(1, Math.round(bullet.damage * falloff));
      this.applyDamage(target, attacker, splashDamage, bullet.weaponId, now);
    }
  }

  triggerStrategicAI(now) {
    if (!this.aiService || !this.aiService.canRequestNow(now)) return;

    const snapshots = [];
    for (const p of this.participants.values()) {
      if (p.isBot && p.alive) {
        const snap = this.botController.getBotSnapshotForAI(p, this.participants);
        if (snap) snapshots.push(snap);
      }
    }

    if (snapshots.length === 0) return;

    this.aiService
      .requestBatchStrategy({
        botSnapshots: snapshots,
        waypoints: this.map.waypoints,
        recentEvents: this.recentCombatEvents,
        now
      })
      .then((decisions) => {
        if (!Array.isArray(decisions)) return;
        const applyTime = Date.now();
        for (const d of decisions) {
          this.botController.applyStrategicDirective(d.botId, d, applyTime);
        }
      })
      .catch(() => {
        // Silent fallback to local AI
      });
  }

  step(dt, now) {
    if (this.paused) return;

    // Periodic optional OpenAI strategic guidance (non-blocking)
    this.triggerStrategicAI(now);

    // 1. Update respawns, reloads, bot brains, movement, and firing
    for (const p of this.participants.values()) {
      if (!p.alive) {
        if (now >= p.respawnAt) {
          const spawnPos = this.getValidSpawnPosition(p.id);
          respawnParticipant(p, spawnPos, now);
          this.onEvent('playerRespawned', { id: p.id, name: p.name, x: spawnPos.x, y: spawnPos.y });
        }
        continue;
      }

      if (updateReloadState(p, now)) {
        this.onEvent('reloadComplete', { playerId: p.id, weaponId: p.activeWeapon });
      }

      if (p.isBot) {
        this.botController.updateBot(p, this.participants, now, dt);
      }

      let mx = 0;
      let my = 0;
      if (
        typeof p.input.moveX === 'number' &&
        typeof p.input.moveY === 'number' &&
        (Math.abs(p.input.moveX) > 0.01 || Math.abs(p.input.moveY) > 0.01)
      ) {
        mx = p.input.moveX;
        my = p.input.moveY;
      } else {
        mx = (p.input.right ? 1 : 0) - (p.input.left ? 1 : 0);
        my = (p.input.down ? 1 : 0) - (p.input.up ? 1 : 0);
      }

      const len = Math.hypot(mx, my);
      if (len > 0.01) {
        if (len > 1 || (p.input.moveX === 0 && p.input.moveY === 0)) {
          mx /= len;
          my /= len;
        }

        const isSprinting = Boolean(p.input.sprint) && !p.input.shooting && !p.reloading;
        p.sprinting = isSprinting;
        const speed = isSprinting ? SPRINT_SPEED : WALK_SPEED;

        const targetX = p.x + mx * speed * dt;
        const targetY = p.y + my * speed * dt;
        const resolved = this.world.resolveCirclePosition(targetX, targetY, PLAYER_RADIUS);

        p.vx = (resolved.x - p.x) / Math.max(dt, 0.001);
        p.vy = (resolved.y - p.y) / Math.max(dt, 0.001);
        p.x = resolved.x;
        p.y = resolved.y;

        const footstepGap = isSprinting ? 260 : 370;
        if (now - p.lastFootstepAt >= footstepGap) {
          p.lastFootstepAt = now;
          this.onEvent('footstep', { playerId: p.id, x: p.x, y: p.y, sprinting: isSprinting });
        }
      } else {
        p.vx = 0;
        p.vy = 0;
        p.sprinting = false;
      }

      if (p.input.shooting || p.input.pendingPress) {
        this.tryFireWeapon(p, now);
      }
      p.wasShooting = Boolean(p.input.shooting);

      // Medkit pickup check (human player only; leaves pickup intact at full health)
      if (!p.isBot && p.alive && p.health < p.maxHealth) {
        const pickupDistLimit = PLAYER_RADIUS + this.medkitPickupRadius;
        for (let mIdx = 0; mIdx < this.medkits.length; mIdx++) {
          const medkit = this.medkits[mIdx];
          if (!medkit.active) continue;
          if (Math.hypot(p.x - medkit.x, p.y - medkit.y) <= pickupDistLimit) {
            medkit.active = false;
            const prevHealth = p.health;
            const healAmount = Math.max(1, Math.round(p.maxHealth * this.medkitHealRatio));
            p.health = Math.min(p.maxHealth, p.health + healAmount);
            this.onEvent('medkitPickedUp', {
              id: medkit.id,
              playerId: p.id,
              x: medkit.x,
              y: medkit.y,
              healed: p.health - prevHealth,
              health: p.health
            });
            break;
          }
        }
      }
    }

    // 2. Advance bullets and check wall impacts + participant hits
    const hitRadius = PLAYER_RADIUS + 4;

    for (let i = this.bullets.length - 1; i >= 0; i--) {
      const b = this.bullets[i];
      b.prevX = b.x;
      b.prevY = b.y;

      const stepX = b.vx * dt;
      const stepY = b.vy * dt;
      const nextX = b.x + stepX;
      const nextY = b.y + stepY;
      b.traveled += Math.hypot(stepX, stepY);

      // Check obstacle hit along segment
      const wallHit = this.world.raycastObstacles(b.prevX, b.prevY, nextX, nextY, false);
      const maxX = wallHit ? wallHit.x : nextX;
      const maxY = wallHit ? wallHit.y : nextY;

      // Find closest alive participant hit before wall impact
      let closestTarget = null;
      let closestDistAlong = Infinity;

      for (const target of this.participants.values()) {
        if (!target.alive || target.id === b.ownerId) continue;

        const perpDist = distancePointToSegment(target.x, target.y, b.prevX, b.prevY, maxX, maxY);
        if (perpDist <= hitRadius) {
          const distFromPrev = Math.hypot(target.x - b.prevX, target.y - b.prevY);
          if (distFromPrev < closestDistAlong) {
            closestDistAlong = distFromPrev;
            closestTarget = target;
          }
        }
      }

      if (closestTarget) {
        this.bullets.splice(i, 1);

        const attacker = this.participants.get(b.ownerId) || null;
        if (attacker) {
          attacker.shotsHit += 1;
        }

        if (b.isExplosive) {
          this.detonateMissile(b, closestTarget.x, closestTarget.y, closestTarget, now);
        } else {
          this.applyDamage(closestTarget, attacker, b.damage, b.weaponId, now);
        }
        continue;
      }

      if (wallHit) {
        this.bullets.splice(i, 1);
        if (b.isExplosive) {
          this.detonateMissile(b, wallHit.x, wallHit.y, null, now);
        } else {
          this.onEvent('bulletImpact', {
            x: wallHit.x,
            y: wallHit.y,
            surface: wallHit.obstacle.type
          });
        }
        continue;
      }

      b.x = nextX;
      b.y = nextY;

      if (
        b.x < 0 ||
        b.x > this.map.width ||
        b.y < 0 ||
        b.y > this.map.height ||
        b.traveled >= b.maxRange
      ) {
        this.bullets.splice(i, 1);
        if (b.isExplosive) {
          this.detonateMissile(b, clamp(b.x, 0, this.map.width), clamp(b.y, 0, this.map.height), null, now);
        }
      }
    }
  }

  getSnapshot(now, remainingMs) {
    const players = [];
    for (const p of this.participants.values()) {
      const weaponState = p.weapons[p.activeWeapon] || { mag: 0, unlimited: true };
      const spec = getWeaponSpec(p.activeWeapon);

      players.push({
        id: p.id,
        name: p.name,
        isBot: p.isBot,
        x: Math.round(p.x * 10) / 10,
        y: Math.round(p.y * 10) / 10,
        vx: Math.round(p.vx),
        vy: Math.round(p.vy),
        rotation: Math.round(p.rotation * 1000) / 1000,
        health: p.health,
        maxHealth: p.maxHealth,
        alive: p.alive,
        deadAt: p.deadAt,
        respawnRemainingMs: p.alive ? 0 : Math.max(0, p.respawnAt - now),
        eliminatedBy: p.eliminatedBy,
        spawnProtected: p.alive && now < p.spawnProtectedUntil,
        sprinting: p.sprinting,
        kills: p.kills,
        deaths: p.deaths,
        activeWeapon: p.activeWeapon,
        weaponName: spec.name,
        ammo: weaponState.mag,
        magSize: spec.magSize,
        reserve: weaponState.unlimited ? -1 : (weaponState.reserve || 0),
        unlimitedReserve: Boolean(weaponState.unlimited),
        reloading: p.reloading,
        reloadProgress: p.reloading
          ? clamp(1 - (p.reloadEndTime - now) / spec.reloadMs, 0, 1)
          : 0
      });
    }

    const bullets = this.bullets.map((b) => ({
      id: b.id,
      x: Math.round(b.x * 10) / 10,
      y: Math.round(b.y * 10) / 10,
      prevX: Math.round(b.prevX * 10) / 10,
      prevY: Math.round(b.prevY * 10) / 10,
      weaponId: b.weaponId,
      ownerId: b.ownerId
    }));

    return {
      players,
      bullets,
      medkits: this.medkits
        .filter((m) => m.active)
        .map((m) => ({ id: m.id, x: m.x, y: m.y })),
      remainingMs: Math.max(0, remainingMs),
      paused: this.paused,
      timestamp: now
    };
  }
}

module.exports = {
  GameEngine
};
