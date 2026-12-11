import { AudioSystem } from './audio.js';
import { MenuBackgroundRenderer, BattlefieldRenderer } from './renderer.js';
import { GameUI, loadSettings, saveSettings } from './ui.js';
import { InputManager } from './inputManager.js';
import { TouchControls } from './touchControls.js';
import { AimAssistController } from './aimAssist.js';

(() => {
  'use strict';

  const socket = io();
  const audio = new AudioSystem();
  const ui = new GameUI();
  const menuBg = new MenuBackgroundRenderer(document.getElementById('menuBgCanvas'));
  const renderer = new BattlefieldRenderer(document.getElementById('gameCanvas'));
  const inputManager = new InputManager();
  const aimAssist = new AimAssistController();

  let settings = loadSettings();
  let inMatch = false;
  let paused = false;
  let matchEnded = false;
  let localId = null;
  let mapObstacles = [];
  let lockedTargetId = null;
  let wasLocalAlive = true;
  let manualAimMovedFlag = false;
  let latestState = { players: [], bullets: [], medkits: [], remainingMs: 300000, paused: false };

  const mouse = {
    x: window.innerWidth / 2,
    y: window.innerHeight / 2
  };
  let lastPointerRaw = { x: null, y: null };
  let lastSentJson = '';
  let lastEmitAt = 0;

  function computeMouseAimAngle() {
    const me = latestState.players.find((p) => p.id === localId);
    if (!me || !me.alive) return inputManager.fallbackRotation;
    const worldCursor = renderer.screenToWorld(mouse.x, mouse.y);
    const angle = Math.atan2(worldCursor.y - me.y, worldCursor.x - me.x);
    return Number.isFinite(angle) ? angle : inputManager.fallbackRotation;
  }

  function emitInput(force = false) {
    if (!inMatch || paused || matchEnded) return;
    const now = performance.now();
    const payload = inputManager.getMergedPayload(computeMouseAimAngle());
    const me = latestState.players.find((p) => p.id === localId);

    const assist = aimAssist.update({
      enabled: settings.aimAssist !== false,
      isFiring: payload.shooting,
      manualAimAngle: payload.rotation,
      manualAimMoved: manualAimMovedFlag,
      me,
      players: latestState.players,
      obstacles: mapObstacles,
      now
    });
    manualAimMovedFlag = false;
    lockedTargetId = assist.lockedTargetId;
    payload.rotation = Math.round(assist.rotation * 1000) / 1000;

    const serialized = JSON.stringify(payload);
    if (force || serialized !== lastSentJson || now - lastEmitAt > 45) {
      socket.emit('playerInput', payload);
      lastSentJson = serialized;
      lastEmitAt = now;
    }
  }

  function handleGameplayAction(action) {
    if (action === 'togglePause') {
      if (inMatch && !matchEnded) setMatchPaused(!paused);
      return;
    }

    if (!inMatch || paused || matchEnded) return;

    if (action === 'reload') {
      socket.emit('reloadWeapon');
    } else if (action === 'switchRifle') {
      socket.emit('switchWeapon', 'rifle');
    } else if (action === 'switchPistol') {
      socket.emit('switchWeapon', 'pistol');
    } else if (action === 'switchMissile') {
      socket.emit('switchWeapon', 'missile');
    } else if (action === 'cycleWeapon') {
      const me = latestState.players.find((p) => p.id === localId);
      const order = ['rifle', 'pistol', 'missile'];
      const idx = me ? order.indexOf(me.activeWeapon) : 0;
      const next = order[(idx + 1) % order.length];
      socket.emit('switchWeapon', next);
    }
  }

  const touchControls = new TouchControls({
    inputManager,
    onAction: handleGameplayAction,
    onEmit: emitInput,
    onAimMoved: () => { manualAimMovedFlag = true; }
  });

  function clearAllInputs() {
    const hadActive = inputManager.hasAnyActive();
    inputManager.clearAll();
    aimAssist.clearLock();
    lockedTargetId = null;
    if (touchControls.joyKnob) {
      touchControls.joyKnob.style.transform = 'translate(0px, 0px)';
    }
    if (touchControls.fireKnob) {
      touchControls.fireKnob.style.transform = 'translate(0px, 0px)';
    }
    touchControls.firePad?.classList.remove('active');
    touchControls.sprintBtn?.classList.remove('active');
    if (hadActive) emitInput(true);
  }

  function syncSettingsControls() {
    ui.el.usernameInput.value = settings.username;
    ui.el.diffBtns.forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.difficulty === settings.difficulty);
    });

    ui.el.masterVolInput.value = String(settings.masterVolume);
    ui.el.masterVolVal.textContent = `${settings.masterVolume}%`;

    ui.el.musicVolInput.value = String(settings.musicVolume);
    ui.el.musicVolVal.textContent = `${settings.musicVolume}%`;

    ui.el.sfxVolInput.value = String(settings.sfxVolume);
    ui.el.sfxVolVal.textContent = `${settings.sfxVolume}%`;

    ui.el.sensitivityInput.value = String(settings.mouseSensitivity);
    ui.el.sensitivityVal.textContent = `${Number(settings.mouseSensitivity).toFixed(1)}x`;

    ui.el.graphicsSelect.value = settings.graphicsQuality;
    ui.el.touchControlsSelect.value = settings.touchControls || 'auto';
    if (ui.el.aimAssistSelect) {
      ui.el.aimAssistSelect.value = settings.aimAssist === false ? 'off' : 'on';
    }

    audio.setVolumes({
      master: settings.masterVolume / 100,
      music: settings.musicVolume / 100,
      sfx: settings.sfxVolume / 100
    });
    renderer.setGraphicsQuality(settings.graphicsQuality);
    touchControls.setMode(settings.touchControls || 'auto');
  }

  function updateSetting(key, value) {
    settings[key] = value;
    saveSettings(settings);
    syncSettingsControls();
  }

  syncSettingsControls();

  function toggleFullscreen() {
    if (!document.fullscreenElement) {
      document.documentElement.requestFullscreen().catch(() => {});
    } else {
      document.exitFullscreen().catch(() => {});
    }
  }

  function isTextEntryOrModalActive() {
    const el = document.activeElement;
    if (el) {
      const tag = el.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el.isContentEditable) {
        return true;
      }
    }
    return (
      !ui.el.settingsModal.classList.contains('hidden') ||
      !ui.el.controlsModal.classList.contains('hidden') ||
      !ui.el.remoteModal.classList.contains('hidden')
    );
  }

  function startSinglePlayerMatch() {
    audio.unlock();
    audio.startAmbience();

    const cleanName = (ui.el.usernameInput.value || 'GHOST_01').trim().slice(0, 16) || 'GHOST_01';
    updateSetting('username', cleanName);

    inMatch = true;
    paused = false;
    matchEnded = false;
    menuBg.active = false;
    clearAllInputs();
    ui.showGame();
    touchControls.refreshVisibility();
    renderer.resize();

    socket.emit('startMatch', {
      username: settings.username,
      difficulty: settings.difficulty
    });
  }

  function setMatchPaused(nextPaused) {
    if (!inMatch || matchEnded) return;
    paused = Boolean(nextPaused);
    socket.emit('setPaused', paused);
    if (paused) {
      clearAllInputs();
      ui.el.leaderboardOverlay.classList.add('hidden');
      ui.el.pauseOverlay.classList.remove('hidden');
    } else {
      ui.el.pauseOverlay.classList.add('hidden');
      ui.el.settingsModal.classList.add('hidden');
      ui.el.controlsModal.classList.add('hidden');
      ui.el.remoteModal.classList.add('hidden');
    }
  }

  function returnToMainMenu() {
    inMatch = false;
    paused = false;
    matchEnded = false;
    clearAllInputs();
    socket.emit('leaveMatch');
    audio.stopAmbience();
    menuBg.active = true;
    ui.showMenu();
  }

  // ==================== MENU & MODAL WIRING ====================
  ui.el.usernameInput.addEventListener('input', () => {
    settings.username = ui.el.usernameInput.value.slice(0, 16);
    saveSettings(settings);
  });

  ui.el.diffBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      updateSetting('difficulty', btn.dataset.difficulty);
    });
  });

  ui.el.playBtn.addEventListener('click', startSinglePlayerMatch);
  ui.el.playAgainBtn.addEventListener('click', startSinglePlayerMatch);
  ui.el.restartMatchBtn.addEventListener('click', startSinglePlayerMatch);

  ui.el.resumeBtn.addEventListener('click', () => setMatchPaused(false));
  ui.el.returnMenuBtn.addEventListener('click', returnToMainMenu);
  ui.el.resultsMenuBtn.addEventListener('click', returnToMainMenu);

  ui.el.menuFullscreenBtn.addEventListener('click', toggleFullscreen);
  ui.el.pauseFullscreenBtn.addEventListener('click', toggleFullscreen);
  ui.el.settingsFullscreenBtn.addEventListener('click', toggleFullscreen);

  const openSettings = () => ui.el.settingsModal.classList.remove('hidden');
  const closeSettings = () => ui.el.settingsModal.classList.add('hidden');
  const openControls = () => ui.el.controlsModal.classList.remove('hidden');
  const closeControls = () => ui.el.controlsModal.classList.add('hidden');
  const openRemote = () => {
    socket.emit('requestRemotePairing');
    ui.el.remoteModal.classList.remove('hidden');
  };
  const closeRemote = () => ui.el.remoteModal.classList.add('hidden');

  ui.el.openSettingsBtn.addEventListener('click', openSettings);
  ui.el.pauseSettingsBtn.addEventListener('click', openSettings);
  ui.el.closeSettingsBtn.addEventListener('click', closeSettings);
  ui.el.saveSettingsCloseBtn.addEventListener('click', closeSettings);

  ui.el.openControlsBtn.addEventListener('click', openControls);
  ui.el.pauseControlsBtn.addEventListener('click', openControls);
  ui.el.closeControlsBtn.addEventListener('click', closeControls);
  ui.el.closeControlsDoneBtn.addEventListener('click', closeControls);

  ui.el.openRemoteBtn.addEventListener('click', openRemote);
  ui.el.pauseRemoteBtn.addEventListener('click', openRemote);
  ui.el.closeRemoteBtn.addEventListener('click', closeRemote);
  ui.el.closeRemoteDoneBtn.addEventListener('click', closeRemote);

  ui.el.masterVolInput.addEventListener('input', (e) => updateSetting('masterVolume', Number(e.target.value)));
  ui.el.musicVolInput.addEventListener('input', (e) => updateSetting('musicVolume', Number(e.target.value)));
  ui.el.sfxVolInput.addEventListener('input', (e) => updateSetting('sfxVolume', Number(e.target.value)));
  ui.el.sensitivityInput.addEventListener('input', (e) => updateSetting('mouseSensitivity', Number(e.target.value)));
  ui.el.graphicsSelect.addEventListener('change', (e) => updateSetting('graphicsQuality', e.target.value));
  ui.el.touchControlsSelect.addEventListener('change', (e) => updateSetting('touchControls', e.target.value));
  ui.el.aimAssistSelect?.addEventListener('change', (e) => updateSetting('aimAssist', e.target.value === 'on'));

  ui.el.slot1Btn.addEventListener('click', () => handleGameplayAction('switchRifle'));
  ui.el.slot2Btn.addEventListener('click', () => handleGameplayAction('switchPistol'));
  ui.el.slot3Btn?.addEventListener('click', () => handleGameplayAction('switchMissile'));

  // ==================== KEYBOARD & MOUSE INPUT LISTENERS ====================
  function mapKeyboardMoveAction(event) {
    const k = event.key.toLowerCase();
    if (k === 'w' || event.key === 'ArrowUp') return 'up';
    if (k === 's' || event.key === 'ArrowDown') return 'down';
    if (k === 'a' || event.key === 'ArrowLeft') return 'left';
    if (k === 'd' || event.key === 'ArrowRight') return 'right';
    if (event.key === 'Shift') return 'sprint';
    if (k === 'j') return 'shoot';
    return null;
  }

  window.addEventListener('resize', () => {
    menuBg.resize();
    renderer.resize();
    touchControls.refreshVisibility();
  });

  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      if (!ui.el.settingsModal.classList.contains('hidden')) {
        e.preventDefault();
        closeSettings();
        return;
      }
      if (!ui.el.controlsModal.classList.contains('hidden')) {
        e.preventDefault();
        closeControls();
        return;
      }
      if (!ui.el.remoteModal.classList.contains('hidden')) {
        e.preventDefault();
        closeRemote();
        return;
      }
      if (inMatch && !matchEnded) {
        e.preventDefault();
        setMatchPaused(!paused);
      }
      return;
    }

    if (!inMatch || isTextEntryOrModalActive()) return;
    audio.unlock();

    // Prevent browser page scroll on gameplay keys while match has focus
    if (e.key === ' ' || e.key.startsWith('Arrow') || e.key === 'Tab') {
      e.preventDefault();
    }

    if (e.key === 'Tab') {
      if (!paused && !matchEnded) {
        ui.el.leaderboardOverlay.classList.remove('hidden');
      }
      return;
    }

    if (paused || matchEnded) return;

    const heldAction = mapKeyboardMoveAction(e);
    if (heldAction) {
      e.preventDefault();
      inputManager.setKeyboardKey(heldAction, true);
      emitInput();
      return;
    }

    const k = e.key.toLowerCase();
    if (k === 'r') {
      e.preventDefault();
      handleGameplayAction('reload');
    } else if (k === '1') {
      e.preventDefault();
      handleGameplayAction('switchRifle');
    } else if (k === '2') {
      e.preventDefault();
      handleGameplayAction('switchPistol');
    } else if (k === '3') {
      e.preventDefault();
      handleGameplayAction('switchMissile');
    }
  });

  window.addEventListener('keyup', (e) => {
    if (!inMatch) return;

    if (e.key === 'Tab') {
      e.preventDefault();
      ui.el.leaderboardOverlay.classList.add('hidden');
      return;
    }

    const heldAction = mapKeyboardMoveAction(e);
    if (heldAction) {
      if (!isTextEntryOrModalActive()) e.preventDefault();
      inputManager.setKeyboardKey(heldAction, false);
      emitInput(true);
    }
  });

  window.addEventListener('mousemove', (e) => {
    if (!inMatch) return;
    const sens = Number(settings.mouseSensitivity) || 1.0;

    if (lastPointerRaw.x === null || Math.abs(sens - 1.0) < 0.05) {
      mouse.x = Math.max(0, Math.min(window.innerWidth, e.clientX));
      mouse.y = Math.max(0, Math.min(window.innerHeight, e.clientY));
    } else {
      const dx = (e.clientX - lastPointerRaw.x) * sens;
      const dy = (e.clientY - lastPointerRaw.y) * sens;
      mouse.x = Math.max(0, Math.min(window.innerWidth, mouse.x + dx));
      mouse.y = Math.max(0, Math.min(window.innerHeight, mouse.y + dy));
    }
    lastPointerRaw = { x: e.clientX, y: e.clientY };

    inputManager.notifyMouseMoved();
    manualAimMovedFlag = true;
    emitInput();
  });

  renderer.canvas.addEventListener('mousedown', (e) => {
    if (!inMatch || paused || matchEnded || e.button !== 0) return;
    audio.unlock();
    e.preventDefault();
    inputManager.setMouseShoot(true);
    emitInput(true);
  });

  window.addEventListener('mouseup', (e) => {
    if (e.button === 0 && inputManager.sources.mouse.shoot) {
      inputManager.setMouseShoot(false);
      emitInput(true);
    }
  });

  renderer.canvas.addEventListener('contextmenu', (e) => e.preventDefault());

  window.addEventListener('blur', () => {
    clearAllInputs();
    ui.el.leaderboardOverlay.classList.add('hidden');
  });

  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      clearAllInputs();
      ui.el.leaderboardOverlay.classList.add('hidden');
    }
  });

  // ==================== SOCKET.IO & WIRELESS REMOTE EVENTS ====================
  socket.on('connect', () => {
    ui.el.menuConnectionState.textContent = 'UPLINK CONNECTED';
    socket.emit('requestRemotePairing');
  });

  socket.on('disconnect', () => {
    ui.el.menuConnectionState.textContent = 'UPLINK DISCONNECTED';
    clearAllInputs();
  });

  socket.on('remotePairingInfo', (info) => {
    if (!info) return;
    ui.el.remoteJoinCode.textContent = info.code || '------';
    ui.el.remoteLanUrl.textContent = info.lanUrl || '';
    if (info.qrDataUrl) {
      ui.el.remoteQrImg.src = info.qrDataUrl;
    }
    ui.el.remotePairStatus.textContent = info.connected ? 'PHONE PAIRED' : 'WAITING FOR PHONE';
    ui.el.remotePairStatus.classList.toggle('paired', Boolean(info.connected));
  });

  socket.on('remoteStatus', (status) => {
    if (!status) return;
    ui.el.remotePairStatus.textContent = status.connected ? `PHONE PAIRED (${status.code || ''})` : 'WAITING FOR PHONE';
    ui.el.remotePairStatus.classList.toggle('paired', Boolean(status.connected));
  });

  socket.on('remoteInput', (data) => {
    if (!data || typeof data !== 'object') return;
    const hasAim = Boolean(data.aimActive && typeof data.aimAngle === 'number');
    if (hasAim) manualAimMovedFlag = true;
    inputManager.setRemoteState({
      moveX: typeof data.moveX === 'number' ? data.moveX : 0,
      moveY: typeof data.moveY === 'number' ? data.moveY : 0,
      sprint: Boolean(data.sprint),
      shoot: Boolean(data.shooting),
      aimActive: hasAim,
      aimAngle: typeof data.aimAngle === 'number' ? data.aimAngle : null
    });
    emitInput();
  });

  socket.on('remoteAction', (actionName) => {
    handleGameplayAction(actionName);
  });

  socket.on('remoteInputReset', () => {
    inputManager.clearSource('remote');
    aimAssist.clearLock();
    lockedTargetId = null;
    emitInput(true);
  });

  socket.on('matchInit', (data) => {
    if (!data || !data.map) return;
    localId = data.playerId;
    mapObstacles = Array.isArray(data.map.obstacles) ? data.map.obstacles : [];
    wasLocalAlive = true;
    aimAssist.clearLock();
    lockedTargetId = null;
    latestState = { players: [], bullets: [], medkits: [], remainingMs: data.matchDurationMs, paused: false };
    renderer.initMap(data.map);
    ui.initMinimap(data.map);
  });

  socket.on('gameState', (state) => {
    if (!inMatch || !state) return;
    latestState = state;
    const me = (state.players || []).find((p) => p.id === localId);
    if (me) {
      if (wasLocalAlive && !me.alive) {
        clearAllInputs();
      }
      wasLocalAlive = me.alive;
    }
    ui.updateHUD(state, localId, settings.difficulty);
  });

  socket.on('medkitPickedUp', (evt) => {
    if (!inMatch || !evt) return;
    renderer.addHealEffect(evt.x, evt.y, evt.healed);
    audio.playHeal();
    const me = (latestState.players || []).find((p) => p.id === evt.playerId);
    if (me && typeof evt.health === 'number') {
      me.health = evt.health;
      ui.updateHUD(latestState, localId, settings.difficulty);
    }
  });

  socket.on('shotFired', (evt) => {
    if (!inMatch || !evt) return;
    renderer.addMuzzleFlash(evt.x, evt.y, evt.angle, evt.weaponId);
    renderer.triggerAttackAnim(evt.shooterId);

    const me = latestState.players.find((p) => p.id === localId);
    if (evt.shooterId === localId) {
      renderer.triggerLocalRecoil();
      renderer.triggerScreenShake(evt.weaponId === 'missile' ? 5.5 : evt.weaponId === 'rifle' ? 2.5 : 1.8);
      audio.playShot(evt.weaponId, 1.0);
    } else if (me) {
      const dist = Math.hypot(evt.x - me.x, evt.y - me.y);
      const scale = Math.max(0, 1 - dist / 1100);
      audio.playShot(evt.weaponId, scale * 0.75);
    }
  });

  socket.on('bulletImpact', (evt) => {
    if (!inMatch || !evt) return;
    renderer.addImpactParticles(evt.x, evt.y, evt.surface);
  });

  socket.on('explosion', (evt) => {
    if (!inMatch || !evt) return;
    renderer.addExplosion(evt.x, evt.y, evt.radius);
    const me = latestState.players.find((p) => p.id === localId);
    const dist = me ? Math.hypot(evt.x - me.x, evt.y - me.y) : 0;
    const scale = Math.max(0, 1 - dist / 1200);
    if (scale > 0.05) {
      renderer.triggerScreenShake(10 * scale);
      audio.playExplosion(scale);
    }
  });

  socket.on('playerHit', (evt) => {
    if (!inMatch || !evt) return;
    renderer.triggerHurtAnim(evt.victimId);

    if (evt.attackerId === localId) {
      renderer.triggerHitMarker();
      audio.playHitMarker();
    }
    if (evt.victimId === localId) {
      renderer.triggerScreenShake(6.5);
      audio.playDamageTaken();
    }
  });

  socket.on('reloadStart', (evt) => {
    if (inMatch && evt && evt.playerId === localId) {
      audio.playReload();
    }
  });

  socket.on('footstep', (evt) => {
    if (!inMatch || !evt) return;
    if (evt.playerId === localId) {
      audio.playFootstep(evt.sprinting, 0.9);
    } else {
      const me = latestState.players.find((p) => p.id === localId);
      if (me) {
        const dist = Math.hypot(evt.x - me.x, evt.y - me.y);
        const scale = Math.max(0, 1 - dist / 650);
        audio.playFootstep(evt.sprinting, scale * 0.45);
      }
    }
  });

  socket.on('killEvent', (evt) => {
    if (!inMatch || !evt) return;
    ui.pushKillFeed(evt.killerName, evt.victimName, evt.killerId === localId);
  });

  socket.on('matchEnded', (payload) => {
    if (!inMatch) return;
    matchEnded = true;
    clearAllInputs();
    ui.showResults(payload, localId);
  });

  // ==================== RENDER LOOP ====================
  let lastRaf = performance.now();

  function frame(now) {
    const dt = Math.min((now - lastRaf) / 1000, 0.05);
    lastRaf = now;

    if (!inMatch) {
      menuBg.draw(dt);
    } else {
      if (!paused && !matchEnded && inputManager.hasAnyActive()) {
        emitInput();
      }

      const me = latestState.players.find((p) => p.id === localId);
      const showCrosshair = Boolean(
        inMatch && !paused && !matchEnded && me && me.alive &&
        !touchControls.visible &&
        ui.el.settingsModal.classList.contains('hidden') &&
        ui.el.controlsModal.classList.contains('hidden') &&
        ui.el.remoteModal.classList.contains('hidden')
      );

      const showAimGuide = Boolean(
        inMatch && !paused && !matchEnded && me && me.alive &&
        (inputManager.lastAimSource === 'touch' || inputManager.lastAimSource === 'remote')
      );

      renderer.render({
        state: latestState,
        localId,
        mouseScreenX: mouse.x,
        mouseScreenY: mouse.y,
        dt,
        now: Date.now(),
        showCrosshair,
        showAimGuide,
        lockedTargetId
      });
    }

    requestAnimationFrame(frame);
  }

  requestAnimationFrame(frame);
})();
