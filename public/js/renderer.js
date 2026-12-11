/**
 * Layered Canvas 2D renderer:
 * - Animated tactical radar background for Main Menu
 * - Offscreen pre-rendered 3000x3000 battlefield ground texture & shadows
 * - Detailed military obstacles (buildings, concrete walls, bunkers, containers, crates, sandbags, vehicles)
 * - Detailed top-down soldier sprites with walk/run/shoot/death animations
 * - Bullet trails, muzzle flashes, impact particles, overhead foliage, and dynamic crosshair
 */

export class MenuBackgroundRenderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.active = true;
    this.sweepAngle = 0;
    this.particles = Array.from({ length: 42 }, () => ({
      x: Math.random(),
      y: Math.random(),
      r: 1 + Math.random() * 1.8,
      vx: (Math.random() - 0.5) * 0.015,
      vy: -0.01 - Math.random() * 0.02,
      alpha: 0.15 + Math.random() * 0.35
    }));
    this.resize();
  }

  resize() {
    if (!this.canvas) return;
    this.canvas.width = window.innerWidth;
    this.canvas.height = window.innerHeight;
  }

  draw(dt) {
    if (!this.active || !this.canvas) return;
    const ctx = this.ctx;
    const w = this.canvas.width;
    const h = this.canvas.height;

    ctx.fillStyle = '#0c1013';
    ctx.fillRect(0, 0, w, h);

    // Subtle tactical grid
    ctx.strokeStyle = 'rgba(104, 125, 82, 0.1)';
    ctx.lineWidth = 1;
    const step = 48;
    ctx.beginPath();
    for (let x = 0; x < w; x += step) {
      ctx.moveTo(x, 0);
      ctx.lineTo(x, h);
    }
    for (let y = 0; y < h; y += step) {
      ctx.moveTo(0, y);
      ctx.lineTo(w, y);
    }
    ctx.stroke();

    // Tactical radar rings + sweep
    const cx = w * 0.5;
    const cy = h * 0.48;
    const maxR = Math.min(w, h) * 0.44;
    ctx.strokeStyle = 'rgba(133, 161, 103, 0.12)';
    [0.35, 0.65, 0.95].forEach((mult) => {
      ctx.beginPath();
      ctx.arc(cx, cy, maxR * mult, 0, Math.PI * 2);
      ctx.stroke();
    });

    this.sweepAngle = (this.sweepAngle + dt * 0.45) % (Math.PI * 2);
    const grad = ctx.createRadialGradient(cx, cy, 10, cx, cy, maxR);
    grad.addColorStop(0, 'rgba(232, 106, 36, 0.16)');
    grad.addColorStop(1, 'rgba(104, 125, 82, 0.0)');

    ctx.save();
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.arc(cx, cy, maxR, this.sweepAngle - 0.35, this.sweepAngle);
    ctx.closePath();
    ctx.fillStyle = grad;
    ctx.fill();
    ctx.restore();

    // Drifting embers / dust motes
    for (const pt of this.particles) {
      pt.x = (pt.x + pt.vx * dt + 1) % 1;
      pt.y = (pt.y + pt.vy * dt + 1) % 1;
      ctx.fillStyle = `rgba(232, 106, 36, ${pt.alpha})`;
      ctx.beginPath();
      ctx.arc(pt.x * w, pt.y * h, pt.r, 0, Math.PI * 2);
      ctx.fill();
    }
  }
}

export class BattlefieldRenderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.terrainCanvas = null;
    this.map = null;
    this.graphicsQuality = 'high';

    this.camera = { x: 1500, y: 1500, shake: 0 };
    this.muzzleFlashes = [];
    this.particles = [];
    this.explosions = [];
    this.healEffects = [];
    this.animState = new Map();
    this.hitMarkerUntil = 0;
    this.recoilVisual = 0;
  }

  setGraphicsQuality(quality) {
    if (['low', 'medium', 'high'].includes(quality)) {
      const changed = this.graphicsQuality !== quality;
      this.graphicsQuality = quality;
      if (changed && this.map) {
        this.buildTerrainCache(this.map);
      }
    }
  }

  resize() {
    this.canvas.width = window.innerWidth;
    this.canvas.height = window.innerHeight;
  }

  initMap(map) {
    this.map = map;
    this.muzzleFlashes = [];
    this.particles = [];
    this.explosions = [];
    this.healEffects = [];
    this.animState.clear();
    this.buildTerrainCache(map);
  }

  buildTerrainCache(map) {
    const off = document.createElement('canvas');
    off.width = map.width;
    off.height = map.height;
    const ctx = off.getContext('2d');

    // 1. Base olive-earth grass texture
    ctx.fillStyle = '#33402a';
    ctx.fillRect(0, 0, map.width, map.height);

    // Deterministic seeded grass/soil variation
    let seed = 1337;
    const rand = () => {
      seed = (seed * 16807) % 2147483647;
      return (seed - 1) / 2147483646;
    };

    const patchCount = this.graphicsQuality === 'low' ? 180 : 650;
    for (let i = 0; i < patchCount; i++) {
      const px = rand() * map.width;
      const py = rand() * map.height;
      const pr = 16 + rand() * 52;
      ctx.fillStyle = rand() > 0.5 ? 'rgba(42, 54, 34, 0.45)' : 'rgba(65, 79, 50, 0.35)';
      ctx.beginPath();
      ctx.arc(px, py, pr, 0, Math.PI * 2);
      ctx.fill();
    }

    // 2. Terrain Zones (dirt, pathways, concrete pads, asphalt roads)
    for (const z of map.zones) {
      if (z.type === 'dirt' || z.type === 'pathway') {
        ctx.fillStyle = z.type === 'dirt' ? '#4c4333' : '#584e3c';
        ctx.fillRect(z.x, z.y, z.w, z.h);
        ctx.strokeStyle = 'rgba(35, 30, 22, 0.45)';
        ctx.lineWidth = 4;
        ctx.strokeRect(z.x, z.y, z.w, z.h);
      } else if (z.type === 'concrete_pad') {
        ctx.fillStyle = '#474c50';
        ctx.fillRect(z.x, z.y, z.w, z.h);
        ctx.strokeStyle = 'rgba(28, 32, 35, 0.45)';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        for (let gx = z.x + 60; gx < z.x + z.w; gx += 60) {
          ctx.moveTo(gx, z.y);
          ctx.lineTo(gx, z.y + z.h);
        }
        for (let gy = z.y + 60; gy < z.y + z.h; gy += 60) {
          ctx.moveTo(z.x, gy);
          ctx.lineTo(z.x + z.w, gy);
        }
        ctx.stroke();
      } else if (z.type === 'road') {
        // Gravel shoulder + dark asphalt
        ctx.fillStyle = '#48453d';
        ctx.fillRect(z.x, z.y, z.w, z.h);
        ctx.fillStyle = '#2d3136';
        if (z.w > z.h) {
          ctx.fillRect(z.x, z.y + 14, z.w, z.h - 28);
          ctx.strokeStyle = 'rgba(218, 178, 86, 0.55)';
          ctx.lineWidth = 4;
          ctx.setLineDash([34, 28]);
          ctx.beginPath();
          ctx.moveTo(z.x, z.y + z.h / 2);
          ctx.lineTo(z.x + z.w, z.y + z.h / 2);
          ctx.stroke();
          ctx.setLineDash([]);
        } else {
          ctx.fillRect(z.x + 14, z.y, z.w - 28, z.h);
          ctx.strokeStyle = 'rgba(218, 178, 86, 0.55)';
          ctx.lineWidth = 4;
          ctx.setLineDash([34, 28]);
          ctx.beginPath();
          ctx.moveTo(z.x + z.w / 2, z.y);
          ctx.lineTo(z.x + z.w / 2, z.y + z.h);
          ctx.stroke();
          ctx.setLineDash([]);
        }
      }
    }

    // 3. Building Interiors & Sector Stencils
    for (const fl of map.floors) {
      ctx.fillStyle = '#383d42';
      ctx.fillRect(fl.x, fl.y, fl.w, fl.h);
      ctx.strokeStyle = 'rgba(20, 23, 26, 0.5)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (let x = fl.x + 40; x < fl.x + fl.w; x += 40) {
        ctx.moveTo(x, fl.y);
        ctx.lineTo(x, fl.y + fl.h);
      }
      for (let y = fl.y + 40; y < fl.y + fl.h; y += 40) {
        ctx.moveTo(fl.x, y);
        ctx.lineTo(fl.x + fl.w, y);
      }
      ctx.stroke();

      if (fl.label) {
        ctx.fillStyle = 'rgba(220, 226, 230, 0.14)';
        ctx.font = 'bold 20px Consolas, monospace';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(fl.label, fl.x + fl.w / 2, fl.y + fl.h / 2);
      }
    }

    // 4. Static Ground Shadows for Solid Obstacles
    if (this.graphicsQuality !== 'low') {
      ctx.fillStyle = 'rgba(8, 10, 10, 0.36)';
      for (const obs of map.obstacles) {
        ctx.fillRect(obs.x + 8, obs.y + 10, obs.w, obs.h);
      }
    }

    // Map border danger boundary
    ctx.strokeStyle = '#964720';
    ctx.lineWidth = 10;
    ctx.strokeRect(5, 5, map.width - 10, map.height - 10);

    this.terrainCanvas = off;
  }

  addMuzzleFlash(x, y, angle, weaponId) {
    this.muzzleFlashes.push({
      x,
      y,
      angle,
      weaponId,
      life: 0.06,
      maxLife: 0.06
    });
  }

  addImpactParticles(x, y, surface) {
    const count = this.graphicsQuality === 'low' ? 3 : 7;
    const color =
      surface === 'crate'
        ? '#c79a5b'
        : surface === 'shield'
          ? '#7ec8ff'
          : '#d9d3c3';

    for (let i = 0; i < count; i++) {
      const ang = Math.random() * Math.PI * 2;
      const spd = 45 + Math.random() * 140;
      this.particles.push({
        x,
        y,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd,
        r: 1.5 + Math.random() * 2.5,
        color,
        life: 0.18 + Math.random() * 0.16,
        maxLife: 0.34
      });
    }
  }

  addExplosion(x, y, radius = 120) {
    this.explosions.push({
      x,
      y,
      radius,
      life: 0.45,
      maxLife: 0.45
    });

    const count = this.graphicsQuality === 'low' ? 10 : 22;
    for (let i = 0; i < count; i++) {
      const ang = Math.random() * Math.PI * 2;
      const spd = 70 + Math.random() * 240;
      const isSmoke = i % 3 === 0;
      this.particles.push({
        x,
        y,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd,
        r: isSmoke ? 4 + Math.random() * 5 : 2.5 + Math.random() * 4,
        color: isSmoke ? '#585a5e' : (Math.random() > 0.4 ? '#ff7c24' : '#ffd24c'),
        life: (isSmoke ? 0.48 : 0.28) + Math.random() * 0.18,
        maxLife: 0.65
      });
    }
  }

  addHealEffect(x, y, amount = 25) {
    this.healEffects.push({
      x,
      y,
      amount,
      life: 0.75,
      maxLife: 0.75
    });

    const count = this.graphicsQuality === 'low' ? 5 : 10;
    for (let i = 0; i < count; i++) {
      const ang = (i / count) * Math.PI * 2;
      const spd = 30 + Math.random() * 55;
      this.particles.push({
        x,
        y,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd - 24,
        r: 2 + Math.random() * 2,
        color: '#52e07a',
        life: 0.38 + Math.random() * 0.2,
        maxLife: 0.58
      });
    }
  }

  drawMedkits(ctx, medkits, viewLeft, viewTop, viewRight, viewBottom, now) {
    if (!Array.isArray(medkits) || medkits.length === 0) return;
    const pulse = 0.5 + 0.5 * Math.sin(now * 0.005);

    for (let i = 0; i < medkits.length; i++) {
      const m = medkits[i];
      if (m.x + 28 < viewLeft || m.x - 28 > viewRight || m.y + 28 < viewTop || m.y - 28 > viewBottom) {
        continue;
      }

      ctx.save();
      ctx.translate(m.x, m.y);

      // Subtle tactical pickup ring
      ctx.strokeStyle = `rgba(92, 214, 125, ${0.25 + pulse * 0.28})`;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(0, 0, 18 + pulse * 3, 0, Math.PI * 2);
      ctx.stroke();

      // Shadow
      if (this.graphicsQuality !== 'low') {
        ctx.fillStyle = 'rgba(0, 0, 0, 0.38)';
        ctx.fillRect(-11, -7, 26, 20);
      }

      // Olive-white medical case
      ctx.fillStyle = '#dde3e6';
      ctx.fillRect(-13, -10, 26, 20);
      ctx.strokeStyle = '#334036';
      ctx.lineWidth = 2;
      ctx.strokeRect(-13, -10, 26, 20);

      // Top carry handle
      ctx.fillStyle = '#3b483d';
      ctx.fillRect(-5, -13, 10, 3);

      // Medical red cross emblem
      ctx.fillStyle = '#d63636';
      ctx.fillRect(-2.5, -6, 5, 12);
      ctx.fillRect(-6, -2.5, 12, 5);

      ctx.restore();
    }
  }

  drawLockIndicator(ctx, target, now) {
    const anim = this.animState.get(target.id);
    const tx = anim ? anim.x : target.x;
    const ty = anim ? anim.y : target.y;
    const r = 27 + Math.sin(now * 0.012) * 2;
    const arm = 7;

    ctx.save();
    ctx.translate(tx, ty);
    ctx.strokeStyle = '#ff8c2e';
    ctx.lineWidth = 2;

    // Tactical corner lock brackets
    ctx.beginPath();
    ctx.moveTo(-r, -r + arm); ctx.lineTo(-r, -r); ctx.lineTo(-r + arm, -r);
    ctx.moveTo(r - arm, -r); ctx.lineTo(r, -r); ctx.lineTo(r, -r + arm);
    ctx.moveTo(-r, r - arm); ctx.lineTo(-r, r); ctx.lineTo(-r + arm, r);
    ctx.moveTo(r - arm, r); ctx.lineTo(r, r); ctx.lineTo(r, r - arm);
    ctx.stroke();

    // Small top diamond lock marker
    ctx.fillStyle = '#ff8c2e';
    ctx.beginPath();
    ctx.moveTo(0, -r - 7);
    ctx.lineTo(4, -r - 3);
    ctx.lineTo(0, -r + 1);
    ctx.lineTo(-4, -r - 3);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }

  triggerScreenShake(amount) {
    this.camera.shake = Math.min(14, Math.max(this.camera.shake, amount));
  }

  triggerHitMarker() {
    this.hitMarkerUntil = performance.now() + 140;
  }

  triggerLocalRecoil() {
    this.recoilVisual = Math.min(8, this.recoilVisual + 4.5);
  }

  /**
   * PROCEDURAL_SPRITE_PLACEHOLDER: Triggers one-shot attack recoil/muzzle animation
   * only when the authoritative server confirms a shotFired event.
   */
  triggerAttackAnim(participantId) {
    const anim = this.animState.get(participantId);
    if (!anim) return;
    anim.attackTimer = 0.14;
    anim.recoil = Math.min(7, anim.recoil + 4.5);
    anim.state = 'attack';
  }

  /**
   * PROCEDURAL_SPRITE_PLACEHOLDER: Triggers one-shot hurt flash/stagger
   * only when the authoritative server confirms playerHit damage.
   */
  triggerHurtAnim(participantId) {
    const anim = this.animState.get(participantId);
    if (!anim) return;
    anim.hurtTimer = 0.22;
  }

  drawObstacle(ctx, obs) {
    if (obs.type === 'building_wall' || obs.type === 'concrete_wall') {
      ctx.fillStyle = obs.type === 'building_wall' ? '#5d6369' : '#6b7075';
      ctx.fillRect(obs.x, obs.y, obs.w, obs.h);
      ctx.fillStyle = 'rgba(255, 255, 255, 0.12)';
      ctx.fillRect(obs.x, obs.y, obs.w, Math.min(4, obs.h));
      ctx.strokeStyle = '#25292d';
      ctx.lineWidth = 2;
      ctx.strokeRect(obs.x, obs.y, obs.w, obs.h);
      return;
    }

    if (obs.type === 'container') {
      const palettes = [
        ['#3c5442', '#26382b'],
        ['#7a3e2b', '#4d2417'],
        ['#35485c', '#202d3b']
      ];
      const [base, dark] = palettes[obs.variant % palettes.length];
      ctx.fillStyle = base;
      ctx.fillRect(obs.x, obs.y, obs.w, obs.h);

      // Corrugated steel ribs
      ctx.strokeStyle = dark;
      ctx.lineWidth = 2;
      if (obs.w > obs.h) {
        for (let rx = obs.x + 12; rx < obs.x + obs.w - 6; rx += 14) {
          ctx.beginPath();
          ctx.moveTo(rx, obs.y + 3);
          ctx.lineTo(rx, obs.y + obs.h - 3);
          ctx.stroke();
        }
      } else {
        for (let ry = obs.y + 12; ry < obs.y + obs.h - 6; ry += 14) {
          ctx.beginPath();
          ctx.moveTo(obs.x + 3, ry);
          ctx.lineTo(obs.x + obs.w - 3, ry);
          ctx.stroke();
        }
      }
      ctx.strokeStyle = '#181c20';
      ctx.lineWidth = 2.5;
      ctx.strokeRect(obs.x, obs.y, obs.w, obs.h);
      return;
    }

    if (obs.type === 'crate') {
      ctx.fillStyle = '#8b6337';
      ctx.fillRect(obs.x, obs.y, obs.w, obs.h);
      ctx.strokeStyle = '#4e351a';
      ctx.lineWidth = 2;
      ctx.strokeRect(obs.x, obs.y, obs.w, obs.h);
      ctx.strokeRect(obs.x + 5, obs.y + 5, obs.w - 10, obs.h - 10);
      ctx.beginPath();
      ctx.moveTo(obs.x + 5, obs.y + 5);
      ctx.lineTo(obs.x + obs.w - 5, obs.y + obs.h - 5);
      ctx.moveTo(obs.x + obs.w - 5, obs.y + 5);
      ctx.lineTo(obs.x + 5, obs.y + obs.h - 5);
      ctx.stroke();
      return;
    }

    if (obs.type === 'sandbag') {
      ctx.fillStyle = '#9c8b65';
      ctx.strokeStyle = '#4f442d';
      ctx.lineWidth = 1.5;
      const horizontal = obs.w > obs.h;
      const count = horizontal ? Math.max(2, Math.floor(obs.w / 24)) : Math.max(2, Math.floor(obs.h / 24));
      for (let i = 0; i < count; i++) {
        const bx = horizontal ? obs.x + i * (obs.w / count) : obs.x;
        const by = horizontal ? obs.y : obs.y + i * (obs.h / count);
        const bw = horizontal ? obs.w / count : obs.w;
        const bh = horizontal ? obs.h : obs.h / count;
        ctx.fillRect(bx + 1, by + 1, bw - 2, bh - 2);
        ctx.strokeRect(bx + 1, by + 1, bw - 2, bh - 2);
      }
      return;
    }

    if (obs.type === 'vehicle') {
      ctx.save();
      const horizontal = obs.w > obs.h;
      const cx = obs.x + obs.w / 2;
      const cy = obs.y + obs.h / 2;
      ctx.translate(cx, cy);
      if (!horizontal) ctx.rotate(Math.PI / 2);

      const len = Math.max(obs.w, obs.h);
      const wid = Math.min(obs.w, obs.h);

      // Tires
      ctx.fillStyle = '#17191b';
      const wheelW = 20;
      const wheelH = 8;
      ctx.fillRect(-len * 0.36, -wid * 0.5 - 3, wheelW, wheelH);
      ctx.fillRect(len * 0.18, -wid * 0.5 - 3, wheelW, wheelH);
      ctx.fillRect(-len * 0.36, wid * 0.5 - 5, wheelW, wheelH);
      ctx.fillRect(len * 0.18, wid * 0.5 - 5, wheelW, wheelH);

      // Chassis body
      ctx.fillStyle = obs.variant === 0 ? '#4d573e' : '#575246';
      ctx.fillRect(-len / 2, -wid / 2 + 2, len, wid - 4);
      ctx.strokeStyle = '#1f241c';
      ctx.lineWidth = 2;
      ctx.strokeRect(-len / 2, -wid / 2 + 2, len, wid - 4);

      // Cargo bed & cab windshield
      ctx.fillStyle = '#33392a';
      ctx.fillRect(-len * 0.44, -wid * 0.36, len * 0.42, wid * 0.72);
      ctx.fillStyle = '#25343d';
      ctx.fillRect(len * 0.08, -wid * 0.36, len * 0.16, wid * 0.72);

      // Hood stripes
      ctx.fillStyle = 'rgba(255, 255, 255, 0.12)';
      ctx.fillRect(len * 0.28, -wid * 0.28, len * 0.16, wid * 0.56);
      ctx.restore();
      return;
    }

    if (obs.type === 'tree_trunk') {
      const cx = obs.x + obs.w / 2;
      const cy = obs.y + obs.h / 2;
      ctx.fillStyle = '#533c26';
      ctx.beginPath();
      ctx.arc(cx, cy, obs.w / 2, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#2e2014';
      ctx.lineWidth = 2;
      ctx.stroke();
    }
  }

  drawSoldier(ctx, p, isLocal, dt, now) {
    // PROCEDURAL_SPRITE_PLACEHOLDER: Replace procedural Canvas layers with sprite sheets
    // for states: idle, walk, sprint, attack, reload, hurt, defeat.
    let anim = this.animState.get(p.id);
    if (!anim) {
      anim = {
        x: p.x,
        y: p.y,
        rotation: p.rotation,
        state: 'idle',
        idleClock: Math.random() * Math.PI * 2,
        stride: 0,
        recoil: 0,
        attackTimer: 0,
        hurtTimer: 0,
        defeatProgress: 0,
        wasAlive: p.alive
      };
      this.animState.set(p.id, anim);
    }

    // Smooth interpolation (snap on respawn jump)
    const jumpDist = Math.hypot(p.x - anim.x, p.y - anim.y);
    if (jumpDist > 160) {
      anim.x = p.x;
      anim.y = p.y;
    } else {
      const posFactor = 1 - Math.exp(-24 * dt);
      anim.x += (p.x - anim.x) * posFactor;
      anim.y += (p.y - anim.y) * posFactor;
    }

    // Preserve facing direction cleanly; freeze facing rotation once defeated
    if (p.alive) {
      let rDiff = p.rotation - anim.rotation;
      while (rDiff > Math.PI) rDiff -= Math.PI * 2;
      while (rDiff < -Math.PI) rDiff += Math.PI * 2;
      anim.rotation += rDiff * (1 - Math.exp(-26 * dt));
    }

    const speed = Math.hypot(p.vx || 0, p.vy || 0);
    anim.idleClock += dt;
    anim.recoil = Math.max(0, anim.recoil - dt * 28);
    anim.attackTimer = Math.max(0, anim.attackTimer - dt);
    anim.hurtTimer = Math.max(0, anim.hurtTimer - dt);

    // State transitions driven strictly by authoritative gameplay state
    if (!p.alive) {
      if (anim.wasAlive) {
        anim.defeatProgress = 0;
        anim.attackTimer = 0;
        anim.hurtTimer = 0;
        anim.state = 'defeat';
      }
      anim.wasAlive = false;
      anim.defeatProgress = Math.min(1, anim.defeatProgress + dt / 0.6);

      const t = anim.defeatProgress;
      const alpha = 1 - t * 0.65;
      const tilt = t * 0.45;
      const settleScale = 1 - t * 0.08;

      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.translate(anim.x, anim.y);
      ctx.rotate(anim.rotation + tilt);
      ctx.scale(settleScale, settleScale);

      // Temporary dust ring during early defeat frame
      if (t < 0.7) {
        ctx.strokeStyle = `rgba(180, 170, 150, ${(1 - t / 0.7) * 0.45})`;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(0, 0, 14 + t * 22, 0, Math.PI * 2);
        ctx.stroke();
      }

      ctx.fillStyle = 'rgba(0,0,0,0.3)';
      ctx.beginPath();
      ctx.ellipse(0, 2, 22, 13, 0, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = isLocal ? '#3f4f35' : '#41464b';
      ctx.fillRect(-16, -10, 28, 20);
      ctx.fillStyle = '#2d332a';
      ctx.beginPath();
      ctx.arc(8, 0, 8, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
      return;
    }

    // Alive state transition & looping clocks (never restart active loop on same state)
    if (!anim.wasAlive) {
      anim.wasAlive = true;
      anim.defeatProgress = 0;
      anim.state = 'idle';
    }

    const baseMovementState = speed > 15 ? (p.sprinting ? 'sprint' : 'walk') : 'idle';
    if (anim.attackTimer > 0) {
      anim.state = 'attack';
    } else if (p.reloading) {
      anim.state = 'reload';
    } else if (anim.hurtTimer > 0) {
      anim.state = 'hurt';
    } else {
      anim.state = baseMovementState;
    }

    if (baseMovementState === 'sprint') {
      anim.stride += dt * 15;
    } else if (baseMovementState === 'walk') {
      anim.stride += dt * 9.5;
    }

    const legSwing =
      baseMovementState === 'sprint'
        ? Math.sin(anim.stride) * 8.5
        : baseMovementState === 'walk'
          ? Math.sin(anim.stride) * 5.5
          : 0;
    const idleBreath = baseMovementState === 'idle' ? Math.sin(anim.idleClock * 2.5) * 0.7 : 0;
    const sprintLean = baseMovementState === 'sprint' ? 2.5 : 0;
    const torsoTwist = baseMovementState !== 'idle' ? Math.sin(anim.stride) * 0.05 : Math.sin(anim.idleClock * 1.4) * 0.025;
    const reloadTilt = p.reloading ? Math.sin((p.reloadProgress || 0) * Math.PI) * -0.35 : 0;
    const hurtFlashRatio = anim.hurtTimer > 0 ? anim.hurtTimer / 0.22 : 0;

    // Tactical Military Palette (subtle realistic distinction, no neon body colors)
    const uniformColor = isLocal ? '#4d6140' : '#4a4f54';
    const vestColor = isLocal ? '#6e6449' : '#32363a';
    const helmetColor = isLocal ? '#5a6e4a' : '#3d4347';
    const helmetRim = isLocal ? '#849e6b' : '#5e666e';
    const armColor = isLocal ? '#586d49' : '#53585e';

    ctx.save();
    ctx.translate(anim.x, anim.y);

    // Ground shadow
    if (this.graphicsQuality !== 'low') {
      ctx.fillStyle = 'rgba(0, 0, 0, 0.38)';
      ctx.beginPath();
      ctx.arc(3, 5, 19, 0, Math.PI * 2);
      ctx.fill();
    }

    // Hurt stagger pulse (temporary visual feedback effect)
    if (hurtFlashRatio > 0) {
      ctx.strokeStyle = `rgba(225, 58, 58, ${hurtFlashRatio * 0.85})`;
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(0, 0, 22 + (1 - hurtFlashRatio) * 5, 0, Math.PI * 2);
      ctx.stroke();
    }

    // Spawn protection tactical shimmer
    if (p.spawnProtected) {
      ctx.strokeStyle = 'rgba(130, 195, 255, 0.65)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(0, 0, 25, 0, Math.PI * 2);
      ctx.stroke();
    }

    // Rotate character body & weapon
    ctx.save();
    ctx.rotate(anim.rotation);

    // Animated Boots / Legs
    ctx.fillStyle = '#222528';
    ctx.fillRect(-6 + legSwing, -13, 12, 6);
    ctx.fillRect(-6 - legSwing, 7, 12, 6);

    // Shoulders & Torso (Tactical Uniform with breathing/stride twist)
    ctx.save();
    ctx.translate(sprintLean - hurtFlashRatio * 2.5, 0);
    ctx.rotate(torsoTwist);

    ctx.fillStyle = uniformColor;
    ctx.beginPath();
    ctx.ellipse(0, 0, 13 + idleBreath * 0.6, 16 + idleBreath * 0.4, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#1e2226';
    ctx.lineWidth = 1.5;
    ctx.stroke();

    // Tactical Vest
    ctx.fillStyle = vestColor;
    ctx.fillRect(-9, -11, 17, 22);
    ctx.strokeStyle = '#202326';
    ctx.strokeRect(-9, -11, 17, 22);

    // Subtle friendly shoulder chevron for local player
    if (isLocal) {
      ctx.fillStyle = '#d98236';
      ctx.fillRect(-7, -14, 5, 3);
      ctx.fillRect(-7, 11, 5, 3);
    }

    // Weapon + Arms (with attack recoil & reload tilt animation)
    const kick = isLocal ? Math.max(this.recoilVisual * 0.5, anim.recoil) : anim.recoil;
    ctx.save();
    ctx.translate(-kick, 0);
    ctx.rotate(reloadTilt + (baseMovementState === 'sprint' && anim.attackTimer <= 0 ? 0.22 : 0));

    // Left & Right Arms reaching toward weapon (left arm pulls in during reload)
    const leftHandX = p.reloading ? 11 : 19;
    const leftHandY = p.reloading ? 5 : 2;
    ctx.strokeStyle = armColor;
    ctx.lineWidth = 5.5;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(2, -12);
    ctx.lineTo(15, -3);
    ctx.moveTo(2, 12);
    ctx.lineTo(leftHandX, leftHandY);
    ctx.stroke();

    // Weapon sprite (Rifle vs Pistol vs Missile Launcher)
    if (p.activeWeapon === 'pistol') {
      ctx.fillStyle = '#23272b';
      ctx.fillRect(14, -2.5, 14, 5);
      ctx.strokeStyle = '#0e1012';
      ctx.lineWidth = 1;
      ctx.strokeRect(14, -2.5, 14, 5);
    } else if (p.activeWeapon === 'missile') {
      // Shoulder-mounted AT4 Missile Launcher
      ctx.fillStyle = '#3f4f32';
      ctx.fillRect(-6, -4.5, 42, 9);
      ctx.strokeStyle = '#181e14';
      ctx.lineWidth = 1.5;
      ctx.strokeRect(-6, -4.5, 42, 9);
      // Flared exhaust cone & front shroud
      ctx.fillStyle = '#24282b';
      ctx.fillRect(-10, -5.5, 5, 11);
      ctx.fillStyle = '#c95c20';
      ctx.fillRect(32, -5, 5, 10);
    } else {
      // M4A1 Carbine
      ctx.fillStyle = '#1d2124';
      ctx.fillRect(8, -3, 12, 6); // receiver
      ctx.fillStyle = '#2d3338';
      ctx.fillRect(19, -2.5, 9, 5); // handguard
      ctx.fillStyle = '#15181b';
      ctx.fillRect(28, -1.5, 8, 3); // barrel
      ctx.fillStyle = '#3c3832';
      ctx.fillRect(13, 3, 5, 4); // angled mag peek
    }

    ctx.restore();
    ctx.restore(); // end torso twist

    // Military Helmet (Head)
    ctx.fillStyle = helmetColor;
    ctx.beginPath();
    ctx.arc(1 + sprintLean * 0.6, 0, 10.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = hurtFlashRatio > 0 ? '#ff6b6b' : helmetRim;
    ctx.lineWidth = 1.8;
    ctx.stroke();

    // Helmet tactical goggle band & NVG shroud
    ctx.strokeStyle = '#222629';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(1 + sprintLean * 0.6, 0, 8.5, -Math.PI * 0.55, Math.PI * 0.55);
    ctx.stroke();
    ctx.fillStyle = '#2a2e33';
    ctx.fillRect(7 + sprintLean * 0.6, -3, 4, 6);

    ctx.restore(); // end rotation

    // Name Tag & Small Health Bar above character
    if (isLocal || p.health < p.maxHealth || p.reloading) {
      const bw = 38;
      const bh = 4;
      const hpRatio = Math.max(0, Math.min(1, p.health / p.maxHealth));
      ctx.fillStyle = 'rgba(10, 12, 14, 0.85)';
      ctx.fillRect(-bw / 2 - 1, -30, bw + 2, bh + 2);
      ctx.fillStyle = hpRatio > 0.5 ? '#85a167' : hpRatio > 0.25 ? '#e86a24' : '#d93b3b';
      ctx.fillRect(-bw / 2, -29, bw * hpRatio, bh);
    }

    ctx.font = 'bold 11px Consolas, monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'bottom';
    ctx.fillStyle = 'rgba(8, 10, 12, 0.85)';
    ctx.fillText(p.name, 1, -33);
    ctx.fillStyle = isLocal ? '#f0a65b' : '#d4dae0';
    ctx.fillText(p.name, 0, -34);

    ctx.restore();
  }

  drawOverheadFoliage(ctx, viewLeft, viewTop, viewRight, viewBottom, localX, localY) {
    // Bushes
    for (const b of this.map.bushes) {
      if (
        b.x + b.radius < viewLeft ||
        b.x - b.radius > viewRight ||
        b.y + b.radius < viewTop ||
        b.y - b.radius > viewBottom
      ) {
        continue;
      }

      const distToMe = Math.hypot(b.x - localX, b.y - localY);
      ctx.save();
      ctx.globalAlpha = distToMe < b.radius + 20 ? 0.55 : 0.88;
      ctx.fillStyle = '#2b4022';
      for (let i = 0; i < 5; i++) {
        const ang = (i / 5) * Math.PI * 2 + b.variant;
        ctx.beginPath();
        ctx.arc(
          b.x + Math.cos(ang) * (b.radius * 0.35),
          b.y + Math.sin(ang) * (b.radius * 0.35),
          b.radius * 0.58,
          0,
          Math.PI * 2
        );
        ctx.fill();
      }
      ctx.fillStyle = '#3b562e';
      ctx.beginPath();
      ctx.arc(b.x, b.y, b.radius * 0.55, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    // Tree Canopies
    for (const t of this.map.trees) {
      const r = t.canopyRadius;
      if (
        t.x + r < viewLeft ||
        t.x - r > viewRight ||
        t.y + r < viewTop ||
        t.y - r > viewBottom
      ) {
        continue;
      }

      const distToMe = Math.hypot(t.x - localX, t.y - localY);
      ctx.save();
      ctx.globalAlpha = distToMe < r + 15 ? 0.45 : 0.9;

      // Canopy shadow
      if (this.graphicsQuality !== 'low') {
        ctx.fillStyle = 'rgba(0, 0, 0, 0.25)';
        ctx.beginPath();
        ctx.arc(t.x + 12, t.y + 14, r * 0.92, 0, Math.PI * 2);
        ctx.fill();
      }

      // Outer leaf clusters
      ctx.fillStyle = '#253b1e';
      for (let i = 0; i < 6; i++) {
        const ang = (i / 6) * Math.PI * 2 + t.variant * 0.5;
        ctx.beginPath();
        ctx.arc(t.x + Math.cos(ang) * (r * 0.38), t.y + Math.sin(ang) * (r * 0.38), r * 0.56, 0, Math.PI * 2);
        ctx.fill();
      }

      // Inner sunlit crown
      ctx.fillStyle = '#345229';
      ctx.beginPath();
      ctx.arc(t.x - 4, t.y - 4, r * 0.62, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  }

  drawCrosshair(ctx, mouseX, mouseY, player) {
    const moving = player && player.alive && Math.hypot(player.vx || 0, player.vy || 0) > 20;
    const spreadGap = 6 + (moving ? 5 : 0) + this.recoilVisual * 1.4;
    const tickLen = 8;

    ctx.save();
    ctx.translate(mouseX, mouseY);

    ctx.strokeStyle = '#e86a24';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(-spreadGap - tickLen, 0);
    ctx.lineTo(-spreadGap, 0);
    ctx.moveTo(spreadGap, 0);
    ctx.lineTo(spreadGap + tickLen, 0);
    ctx.moveTo(0, -spreadGap - tickLen);
    ctx.lineTo(0, -spreadGap);
    ctx.moveTo(0, spreadGap);
    ctx.lineTo(0, spreadGap + tickLen);
    ctx.stroke();

    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.arc(0, 0, 1.8, 0, Math.PI * 2);
    ctx.fill();

    // Hit marker X flash
    if (performance.now() < this.hitMarkerUntil) {
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(-10, -10);
      ctx.lineTo(-4, -4);
      ctx.moveTo(10, -10);
      ctx.lineTo(4, -4);
      ctx.moveTo(-10, 10);
      ctx.lineTo(-4, 4);
      ctx.moveTo(10, 10);
      ctx.lineTo(4, 4);
      ctx.stroke();
    }

    ctx.restore();
  }

  render({ state, localId, mouseScreenX, mouseScreenY, dt, now, showCrosshair, showAimGuide, lockedTargetId }) {
    if (!this.map || !this.terrainCanvas) return;
    const ctx = this.ctx;
    const vw = this.canvas.width;
    const vh = this.canvas.height;

    const players = state.players || [];
    const localPlayer = players.find((p) => p.id === localId) || players[0];

    // Smooth camera tracking clamped to battlefield boundaries
    if (localPlayer) {
      const halfW = vw / 2;
      const halfH = vh / 2;
      const minCamX = Math.min(halfW, this.map.width / 2);
      const maxCamX = Math.max(halfW, this.map.width - halfW);
      const minCamY = Math.min(halfH, this.map.height / 2);
      const maxCamY = Math.max(halfH, this.map.height - halfH);

      const targetX = Math.max(minCamX, Math.min(maxCamX, localPlayer.x));
      const targetY = Math.max(minCamY, Math.min(maxCamY, localPlayer.y));
      const camFactor = 1 - Math.exp(-14 * dt);
      this.camera.x = Math.max(minCamX, Math.min(maxCamX, this.camera.x + (targetX - this.camera.x) * camFactor));
      this.camera.y = Math.max(minCamY, Math.min(maxCamY, this.camera.y + (targetY - this.camera.y) * camFactor));
    }

    this.camera.shake = Math.max(0, this.camera.shake - dt * 36);
    this.recoilVisual = Math.max(0, this.recoilVisual - dt * 26);

    const shakeX = (Math.random() - 0.5) * this.camera.shake;
    const shakeY = (Math.random() - 0.5) * this.camera.shake;

    const camLeft = this.camera.x - vw / 2 + shakeX;
    const camTop = this.camera.y - vh / 2 + shakeY;

    ctx.fillStyle = '#0b0d0f';
    ctx.fillRect(0, 0, vw, vh);

    ctx.save();
    ctx.translate(-camLeft, -camTop);

    // Layer 1: Cached terrain & ground shadows
    const sx = Math.max(0, Math.floor(camLeft));
    const sy = Math.max(0, Math.floor(camTop));
    const sw = Math.min(this.map.width - sx, Math.ceil(vw + 4));
    const sh = Math.min(this.map.height - sy, Math.ceil(vh + 4));
    if (sw > 0 && sh > 0) {
      ctx.drawImage(this.terrainCanvas, sx, sy, sw, sh, sx, sy, sw, sh);
    }

    const viewLeft = camLeft - 80;
    const viewTop = camTop - 80;
    const viewRight = camLeft + vw + 80;
    const viewBottom = camTop + vh + 80;

    // Layer 2: Solid Obstacles (viewport culled)
    for (const obs of this.map.obstacles) {
      if (
        obs.x + obs.w < viewLeft ||
        obs.x > viewRight ||
        obs.y + obs.h < viewTop ||
        obs.y > viewBottom
      ) {
        continue;
      }
      this.drawObstacle(ctx, obs);
    }

    // Layer 2.5: Medkit Pickups
    this.drawMedkits(ctx, state.medkits, viewLeft, viewTop, viewRight, viewBottom, now);

    // Layer 3: Bullet Trails & Projectiles (including Missile Rockets)
    for (const b of state.bullets || []) {
      const dx = b.x - b.prevX;
      const dy = b.y - b.prevY;
      const len = Math.hypot(dx, dy) || 1;
      const angle = Math.atan2(dy, dx);

      if (b.weaponId === 'missile') {
        // Rocket exhaust smoke + flame
        ctx.save();
        ctx.translate(b.x, b.y);
        ctx.rotate(angle);
        ctx.fillStyle = 'rgba(200, 200, 200, 0.35)';
        ctx.beginPath();
        ctx.arc(-18, (Math.random() - 0.5) * 3, 5, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#ff7b1c';
        ctx.beginPath();
        ctx.moveTo(-6, -3.5);
        ctx.lineTo(-16, 0);
        ctx.lineTo(-6, 3.5);
        ctx.closePath();
        ctx.fill();
        ctx.fillStyle = '#4f5c41';
        ctx.fillRect(-6, -3.5, 15, 7);
        ctx.fillStyle = '#e86a24';
        ctx.fillRect(7, -2.5, 4, 5);
        ctx.restore();
      } else {
        const tailLen = Math.min(34, Math.max(16, len * 1.4));
        const tx = b.x - (dx / len) * tailLen;
        const ty = b.y - (dy / len) * tailLen;

        ctx.strokeStyle = 'rgba(255, 200, 80, 0.55)';
        ctx.lineWidth = b.weaponId === 'rifle' ? 2.6 : 2;
        ctx.beginPath();
        ctx.moveTo(tx, ty);
        ctx.lineTo(b.x, b.y);
        ctx.stroke();

        ctx.fillStyle = '#fff3b0';
        ctx.beginPath();
        ctx.arc(b.x, b.y, b.weaponId === 'rifle' ? 3 : 2.5, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // Tactical Laser Aim Guide for Touch / Phone Wireless Controller
    if (showAimGuide && localPlayer && localPlayer.alive) {
      const localAnim = this.animState.get(localId);
      const aimX = localAnim ? localAnim.x : localPlayer.x;
      const aimY = localAnim ? localAnim.y : localPlayer.y;
      const aimAngle = localAnim ? localAnim.rotation : localPlayer.rotation;
      ctx.save();
      ctx.strokeStyle = 'rgba(232, 106, 36, 0.55)';
      ctx.lineWidth = 1.6;
      ctx.setLineDash([7, 6]);
      ctx.beginPath();
      ctx.moveTo(aimX + Math.cos(aimAngle) * 30, aimY + Math.sin(aimAngle) * 30);
      ctx.lineTo(aimX + Math.cos(aimAngle) * 210, aimY + Math.sin(aimAngle) * 210);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.restore();
    }

    // Layer 4: Dead bodies first, then alive soldiers
    for (const p of players) {
      if (!p.alive) this.drawSoldier(ctx, p, p.id === localId, dt, now);
    }
    for (const p of players) {
      if (p.alive) this.drawSoldier(ctx, p, p.id === localId, dt, now);
    }

    // Aim-assist target lock indicator
    if (lockedTargetId) {
      const lockedEnemy = players.find((p) => p.id === lockedTargetId && p.alive);
      if (lockedEnemy) {
        this.drawLockIndicator(ctx, lockedEnemy, now);
      }
    }

    // Layer 5: Muzzle flashes, explosions, heal effects & impact sparks
    for (let i = this.muzzleFlashes.length - 1; i >= 0; i--) {
      const mf = this.muzzleFlashes[i];
      mf.life -= dt;
      if (mf.life <= 0) {
        this.muzzleFlashes.splice(i, 1);
        continue;
      }
      ctx.save();
      ctx.translate(mf.x, mf.y);
      ctx.rotate(mf.angle);
      ctx.fillStyle = 'rgba(255, 214, 92, 0.9)';
      ctx.beginPath();
      ctx.moveTo(0, -4);
      ctx.lineTo(mf.weaponId === 'rifle' ? 18 : 13, 0);
      ctx.lineTo(0, 4);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }

    for (let i = this.explosions.length - 1; i >= 0; i--) {
      const ex = this.explosions[i];
      ex.life -= dt;
      if (ex.life <= 0) {
        this.explosions.splice(i, 1);
        continue;
      }
      const p = 1 - ex.life / ex.maxLife;
      const alpha = Math.max(0, 1 - p);

      ctx.save();
      ctx.globalAlpha = alpha * 0.65;
      ctx.fillStyle = '#ff6d1a';
      ctx.beginPath();
      ctx.arc(ex.x, ex.y, ex.radius * (0.25 + p * 0.75), 0, Math.PI * 2);
      ctx.fill();

      ctx.globalAlpha = alpha;
      ctx.strokeStyle = '#ffcf56';
      ctx.lineWidth = 4 * (1 - p) + 1;
      ctx.beginPath();
      ctx.arc(ex.x, ex.y, ex.radius * (0.3 + p * 0.7), 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }

    for (let i = this.healEffects.length - 1; i >= 0; i--) {
      const he = this.healEffects[i];
      he.life -= dt;
      if (he.life <= 0) {
        this.healEffects.splice(i, 1);
        continue;
      }
      const prog = 1 - he.life / he.maxLife;
      const alpha = Math.max(0, 1 - prog);
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.strokeStyle = '#52e07a';
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.arc(he.x, he.y, 18 + prog * 24, 0, Math.PI * 2);
      ctx.stroke();

      ctx.font = 'bold 13px Consolas, monospace';
      ctx.textAlign = 'center';
      ctx.fillStyle = '#7bff9f';
      ctx.fillText(`+${he.amount} HP`, he.x, he.y - 26 - prog * 20);
      ctx.restore();
    }

    for (let i = this.particles.length - 1; i >= 0; i--) {
      const pt = this.particles[i];
      pt.life -= dt;
      if (pt.life <= 0) {
        this.particles.splice(i, 1);
        continue;
      }
      pt.x += pt.vx * dt;
      pt.y += pt.vy * dt;
      pt.vx *= 0.92;
      pt.vy *= 0.92;

      ctx.save();
      ctx.globalAlpha = Math.max(0, pt.life / pt.maxLife);
      ctx.fillStyle = pt.color;
      ctx.beginPath();
      ctx.arc(pt.x, pt.y, pt.r, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    // Layer 6: Overhead Foliage (bushes & tree canopies)
    this.drawOverheadFoliage(
      ctx,
      viewLeft,
      viewTop,
      viewRight,
      viewBottom,
      localPlayer ? localPlayer.x : -9999,
      localPlayer ? localPlayer.y : -9999
    );

    ctx.restore();

    // Screen-space tactical crosshair
    if (showCrosshair) {
      this.drawCrosshair(ctx, mouseScreenX, mouseScreenY, localPlayer);
    }
  }

  screenToWorld(screenX, screenY) {
    const camLeft = this.camera.x - this.canvas.width / 2;
    const camTop = this.camera.y - this.canvas.height / 2;
    return {
      x: camLeft + screenX,
      y: camTop + screenY
    };
  }
}
