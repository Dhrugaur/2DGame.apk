/**
 * Manages Main Menu, Settings persistence, In-Game HUD, Live Minimap,
 * Kill Feed, 5-second Respawn Overlay, TAB Leaderboard, ESC Pause Menu, and Results Screen.
 */

const SETTINGS_KEY = 'battlezone_settings_v2';

export function loadSettings() {
  const defaults = {
    username: 'GHOST_01',
    difficulty: 'normal',
    masterVolume: 75,
    musicVolume: 35,
    sfxVolume: 85,
    mouseSensitivity: 1.0,
    graphicsQuality: 'high',
    touchControls: 'auto',
    aimAssist: true
  };

  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (!raw) return defaults;
    return { ...defaults, ...JSON.parse(raw) };
  } catch {
    return defaults;
  }
}

export function saveSettings(settings) {
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
  } catch {
    // Ignore storage quota errors
  }
}

function segmentBlockedByObstacles(x1, y1, x2, y2, obstacles) {
  const dx = x2 - x1;
  const dy = y2 - y1;
  for (let i = 0; i < obstacles.length; i++) {
    const o = obstacles[i];
    if (!o.blocksSight) continue;
    let t0 = 0;
    let t1 = 1;
    const p = [-dx, dx, -dy, dy];
    const q = [x1 - o.x, o.x + o.w - x1, y1 - o.y, o.y + o.h - y1];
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
          if (r > t1) { hit = false; break; }
          if (r > t0) t0 = r;
        } else {
          if (r < t0) { hit = false; break; }
          if (r < t1) t1 = r;
        }
      }
    }
    if (hit && t0 <= t1) return true;
  }
  return false;
}

export class GameUI {
  constructor() {
    this.el = {
      mainMenu: document.getElementById('mainMenu'),
      gameScreen: document.getElementById('gameScreen'),
      usernameInput: document.getElementById('usernameInput'),
      diffBtns: Array.from(document.querySelectorAll('.diff-btn')),
      playBtn: document.getElementById('playBtn'),
      menuConnectionState: document.getElementById('menuConnectionState'),
      openSettingsBtn: document.getElementById('openSettingsBtn'),
      openControlsBtn: document.getElementById('openControlsBtn'),
      openRemoteBtn: document.getElementById('openRemoteBtn'),
      menuFullscreenBtn: document.getElementById('menuFullscreenBtn'),

      minimapCanvas: document.getElementById('minimapCanvas'),
      matchTimer: document.getElementById('matchTimer'),
      matchStatus: document.getElementById('matchStatus'),
      hudPlayerCount: document.getElementById('hudPlayerCount'),
      hudRank: document.getElementById('hudRank'),
      killFeed: document.getElementById('killFeed'),
      elimBanner: document.getElementById('elimBanner'),
      hudPlayerName: document.getElementById('hudPlayerName'),
      hudKD: document.getElementById('hudKD'),
      hudHealthNum: document.getElementById('hudHealthNum'),
      hudHealthFill: document.getElementById('hudHealthFill'),
      lowHealthVignette: document.getElementById('lowHealthVignette'),
      reloadIndicator: document.getElementById('reloadIndicator'),
      reloadFill: document.getElementById('reloadFill'),
      hudWeaponName: document.getElementById('hudWeaponName'),
      hudAmmoMag: document.getElementById('hudAmmoMag'),
      hudAmmoReserve: document.getElementById('hudAmmoReserve'),
      slot1Btn: document.getElementById('slot1Btn'),
      slot2Btn: document.getElementById('slot2Btn'),
      slot3Btn: document.getElementById('slot3Btn'),

      respawnOverlay: document.getElementById('respawnOverlay'),
      eliminatedByText: document.getElementById('eliminatedByText'),
      respawnCountdown: document.getElementById('respawnCountdown'),

      leaderboardOverlay: document.getElementById('leaderboardOverlay'),
      leaderboardBody: document.getElementById('leaderboardBody'),

      pauseOverlay: document.getElementById('pauseOverlay'),
      resumeBtn: document.getElementById('resumeBtn'),
      restartMatchBtn: document.getElementById('restartMatchBtn'),
      pauseSettingsBtn: document.getElementById('pauseSettingsBtn'),
      pauseControlsBtn: document.getElementById('pauseControlsBtn'),
      pauseRemoteBtn: document.getElementById('pauseRemoteBtn'),
      pauseFullscreenBtn: document.getElementById('pauseFullscreenBtn'),
      returnMenuBtn: document.getElementById('returnMenuBtn'),

      resultsOverlay: document.getElementById('resultsOverlay'),
      resultsWinnerTitle: document.getElementById('resultsWinnerTitle'),
      resultsWinnerSub: document.getElementById('resultsWinnerSub'),
      resRank: document.getElementById('resRank'),
      resKills: document.getElementById('resKills'),
      resDeaths: document.getElementById('resDeaths'),
      resAccuracy: document.getElementById('resAccuracy'),
      resultsTableBody: document.getElementById('resultsTableBody'),
      playAgainBtn: document.getElementById('playAgainBtn'),
      resultsMenuBtn: document.getElementById('resultsMenuBtn'),

      settingsModal: document.getElementById('settingsModal'),
      closeSettingsBtn: document.getElementById('closeSettingsBtn'),
      saveSettingsCloseBtn: document.getElementById('saveSettingsCloseBtn'),
      masterVolInput: document.getElementById('masterVolInput'),
      masterVolVal: document.getElementById('masterVolVal'),
      musicVolInput: document.getElementById('musicVolInput'),
      musicVolVal: document.getElementById('musicVolVal'),
      sfxVolInput: document.getElementById('sfxVolInput'),
      sfxVolVal: document.getElementById('sfxVolVal'),
      sensitivityInput: document.getElementById('sensitivityInput'),
      sensitivityVal: document.getElementById('sensitivityVal'),
      graphicsSelect: document.getElementById('graphicsSelect'),
      touchControlsSelect: document.getElementById('touchControlsSelect'),
      aimAssistSelect: document.getElementById('aimAssistSelect'),
      settingsFullscreenBtn: document.getElementById('settingsFullscreenBtn'),

      controlsModal: document.getElementById('controlsModal'),
      closeControlsBtn: document.getElementById('closeControlsBtn'),
      closeControlsDoneBtn: document.getElementById('closeControlsDoneBtn'),

      remoteModal: document.getElementById('remoteModal'),
      closeRemoteBtn: document.getElementById('closeRemoteBtn'),
      closeRemoteDoneBtn: document.getElementById('closeRemoteDoneBtn'),
      remoteQrImg: document.getElementById('remoteQrImg'),
      remotePairStatus: document.getElementById('remotePairStatus'),
      remoteJoinCode: document.getElementById('remoteJoinCode'),
      remoteLanUrl: document.getElementById('remoteLanUrl')
    };

    this.minimapCtx = this.el.minimapCanvas.getContext('2d');
    this.minimapBaseCanvas = null;
    this.map = null;
    this.killFeedItems = [];
    this.elimBannerUntil = 0;
  }

  showMenu() {
    this.el.mainMenu.classList.remove('hidden');
    this.el.gameScreen.classList.add('hidden');
    this.el.pauseOverlay.classList.add('hidden');
    this.el.respawnOverlay.classList.add('hidden');
    this.el.resultsOverlay.classList.add('hidden');
    this.el.leaderboardOverlay.classList.add('hidden');
    this.el.lowHealthVignette.style.opacity = '0';
  }

  showGame() {
    this.el.mainMenu.classList.add('hidden');
    this.el.gameScreen.classList.remove('hidden');
    this.el.pauseOverlay.classList.add('hidden');
    this.el.respawnOverlay.classList.add('hidden');
    this.el.resultsOverlay.classList.add('hidden');
    this.killFeedItems = [];
    this.renderKillFeed();
  }

  initMinimap(map) {
    this.map = map;
    const size = this.el.minimapCanvas.width;
    const off = document.createElement('canvas');
    off.width = size;
    off.height = size;
    const ctx = off.getContext('2d');
    const scale = size / map.width;

    ctx.fillStyle = '#141b13';
    ctx.fillRect(0, 0, size, size);

    for (const z of map.zones) {
      ctx.fillStyle = z.type === 'road' ? '#25292d' : z.type === 'concrete_pad' ? '#303438' : '#26231b';
      ctx.fillRect(z.x * scale, z.y * scale, z.w * scale, z.h * scale);
    }

    ctx.fillStyle = '#5f676d';
    for (const obs of map.obstacles) {
      if (obs.type === 'tree_trunk') continue;
      ctx.fillRect(obs.x * scale, obs.y * scale, Math.max(1.5, obs.w * scale), Math.max(1.5, obs.h * scale));
    }

    ctx.strokeStyle = '#687d52';
    ctx.lineWidth = 1.5;
    ctx.strokeRect(0.75, 0.75, size - 1.5, size - 1.5);

    this.minimapBaseCanvas = off;
  }

  updateMinimap(players, localId, medkits = []) {
    if (!this.map || !this.minimapBaseCanvas) return;
    const ctx = this.minimapCtx;
    const size = this.el.minimapCanvas.width;
    const scale = size / this.map.width;

    ctx.clearRect(0, 0, size, size);
    ctx.drawImage(this.minimapBaseCanvas, 0, 0);

    // Active medkit pickups on radar
    if (Array.isArray(medkits)) {
      ctx.fillStyle = '#52e07a';
      for (const m of medkits) {
        ctx.fillRect(m.x * scale - 1.5, m.y * scale - 1.5, 3, 3);
      }
    }

    const me = players.find((p) => p.id === localId);
    if (!me) return;

    // Draw only nearby visible opponents (within 850px and unobstructed sight)
    for (const p of players) {
      if (!p.alive || p.id === localId) continue;
      const dist = Math.hypot(p.x - me.x, p.y - me.y);
      if (dist > 850) continue;
      if (segmentBlockedByObstacles(me.x, me.y, p.x, p.y, this.map.obstacles)) continue;

      ctx.fillStyle = '#e04f3e';
      ctx.beginPath();
      ctx.arc(p.x * scale, p.y * scale, 3, 0, Math.PI * 2);
      ctx.fill();
    }

    // Draw local player arrow
    if (me.alive) {
      const mx = me.x * scale;
      const my = me.y * scale;
      ctx.save();
      ctx.translate(mx, my);
      ctx.rotate(me.rotation);
      ctx.fillStyle = '#f5b041';
      ctx.beginPath();
      ctx.moveTo(6, 0);
      ctx.lineTo(-4, -3.8);
      ctx.lineTo(-2, 0);
      ctx.lineTo(-4, 3.8);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }
  }

  pushKillFeed(killerName, victimName, isLocalKiller) {
    this.killFeedItems.unshift({
      text: `${killerName} [ELIM] ${victimName}`,
      expiresAt: performance.now() + 5000
    });
    if (this.killFeedItems.length > 5) this.killFeedItems.length = 5;
    this.renderKillFeed();

    if (isLocalKiller) {
      this.el.elimBanner.textContent = `ELIMINATED ${victimName.toUpperCase()}`;
      this.el.elimBanner.classList.remove('hidden');
      this.elimBannerUntil = performance.now() + 1800;
    }
  }

  renderKillFeed() {
    const now = performance.now();
    this.killFeedItems = this.killFeedItems.filter((item) => item.expiresAt > now);
    this.el.killFeed.innerHTML = '';
    for (const item of this.killFeedItems) {
      const div = document.createElement('div');
      div.className = 'kill-feed-row';
      div.textContent = item.text;
      this.el.killFeed.appendChild(div);
    }
  }

  buildSortedStandings(players) {
    const copy = players.slice();
    copy.sort((a, b) => {
      if (b.kills !== a.kills) return b.kills - a.kills;
      if (a.deaths !== b.deaths) return a.deaths - b.deaths;
      return a.name.localeCompare(b.name);
    });
    return copy;
  }

  updateHUD(state, localId, difficulty) {
    const now = performance.now();
    if (this.elimBannerUntil > 0 && now >= this.elimBannerUntil) {
      this.el.elimBanner.classList.add('hidden');
      this.elimBannerUntil = 0;
    }

    if (this.killFeedItems.length > 0 && this.killFeedItems[this.killFeedItems.length - 1].expiresAt <= now) {
      this.renderKillFeed();
    }

    // Match Timer
    const totalSec = Math.ceil((state.remainingMs || 0) / 1000);
    const mins = Math.floor(totalSec / 60);
    const secs = totalSec % 60;
    this.el.matchTimer.textContent = `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
    this.el.matchStatus.textContent = state.paused
      ? 'MATCH PAUSED'
      : `FREE FOR ALL // ${difficulty.toUpperCase()}`;

    const players = state.players || [];
    const standings = this.buildSortedStandings(players);
    const myRank = standings.findIndex((p) => p.id === localId) + 1;

    this.el.hudPlayerCount.textContent = `${players.length} OPERATIVES`;
    this.el.hudRank.textContent = myRank > 0 ? `RANK #${myRank}` : 'RANK --';

    const me = players.find((p) => p.id === localId);
    if (me) {
      this.el.hudPlayerName.textContent = me.name;
      this.el.hudKD.textContent = `K ${me.kills} / D ${me.deaths}`;

      const hp = Math.max(0, Math.min(me.maxHealth, me.health));
      this.el.hudHealthNum.textContent = String(hp);
      this.el.hudHealthFill.style.width = `${(hp / me.maxHealth) * 100}%`;
      this.el.hudHealthFill.classList.remove('mid', 'low');
      if (hp <= 25) this.el.hudHealthFill.classList.add('low');
      else if (hp <= 55) this.el.hudHealthFill.classList.add('mid');

      // Low-health red vignette
      if (me.alive && hp <= 35) {
        const intensity = Math.min(1, (36 - hp) / 30);
        this.el.lowHealthVignette.style.opacity = String(0.35 + intensity * 0.55);
      } else {
        this.el.lowHealthVignette.style.opacity = '0';
      }

      // Weapon & Ammo
      this.el.hudWeaponName.textContent = me.weaponName;
      this.el.hudAmmoMag.textContent = String(me.ammo);
      this.el.hudAmmoReserve.textContent = (me.unlimitedReserve || me.reserve < 0) ? '∞' : String(me.reserve);
      this.el.slot1Btn.classList.toggle('active', me.activeWeapon === 'rifle');
      this.el.slot2Btn.classList.toggle('active', me.activeWeapon === 'pistol');
      this.el.slot3Btn?.classList.toggle('active', me.activeWeapon === 'missile');

      if (me.reloading) {
        this.el.reloadIndicator.classList.remove('hidden');
        this.el.reloadFill.style.width = `${Math.round(me.reloadProgress * 100)}%`;
      } else {
        this.el.reloadIndicator.classList.add('hidden');
      }

      // 5-second Respawn Countdown
      if (!me.alive) {
        const secLeft = Math.max(1, Math.min(5, Math.ceil(me.respawnRemainingMs / 1000)));
        this.el.eliminatedByText.textContent = `ELIMINATED BY ${(me.eliminatedBy || 'ENEMY').toUpperCase()}`;
        this.el.respawnCountdown.textContent = `RESPAWNING IN ${secLeft}`;
        this.el.respawnOverlay.classList.remove('hidden');
      } else {
        this.el.respawnOverlay.classList.add('hidden');
      }
    }

    // Update TAB Leaderboard if visible
    if (!this.el.leaderboardOverlay.classList.contains('hidden')) {
      this.renderStandingsTable(this.el.leaderboardBody, standings, localId, false);
    }

    this.updateMinimap(players, localId, state.medkits);
  }

  renderStandingsTable(tbody, standings, localId, compact = false) {
    tbody.innerHTML = '';
    standings.forEach((p, idx) => {
      const rank = p.rank || idx + 1;
      const kd = p.kd !== undefined
        ? p.kd.toFixed(2)
        : (p.deaths > 0 ? p.kills / p.deaths : p.kills).toFixed(2);
      const tr = document.createElement('tr');
      if (p.id === localId) tr.classList.add('local-row');

      tr.innerHTML = `
        <td>${rank}</td>
        <td>${this.escapeHtml(p.name)}</td>
        <td><span class="type-badge ${p.isBot ? 'ai' : 'human'}">${p.isBot ? 'AI' : 'HUMAN'}</span></td>
        <td>${p.kills}</td>
        <td>${p.deaths}</td>
        <td>${kd}</td>
      `;
      tbody.appendChild(tr);
    });
  }

  showResults(payload, localId) {
    this.el.respawnOverlay.classList.add('hidden');
    this.el.pauseOverlay.classList.add('hidden');
    this.el.leaderboardOverlay.classList.add('hidden');

    const winner = payload.winner;
    const isHumanWinner = winner && winner.id === localId;
    this.el.resultsWinnerTitle.textContent = isHumanWinner ? 'VICTORY' : 'OPERATION COMPLETE';
    this.el.resultsWinnerSub.textContent = winner
      ? `MATCH WINNER: ${winner.name.toUpperCase()} (${winner.kills} KILLS)`
      : 'MATCH CONCLUDED';

    const stats = payload.humanStats || { rank: '-', kills: 0, deaths: 0, accuracy: 0 };
    this.el.resRank.textContent = `#${stats.rank}`;
    this.el.resKills.textContent = String(stats.kills);
    this.el.resDeaths.textContent = String(stats.deaths);
    this.el.resAccuracy.textContent = `${stats.accuracy}%`;

    this.renderStandingsTable(this.el.resultsTableBody, payload.standings || [], localId, true);
    this.el.resultsOverlay.classList.remove('hidden');
  }

  escapeHtml(text) {
    return String(text)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }
}
