(() => {
  'use strict';

  const socket = io();
  const statusEl = document.getElementById('pairStatus');
  const codeInput = document.getElementById('codeInput');
  const pairBtn = document.getElementById('pairBtn');
  const pauseBtn = document.getElementById('pauseBtn');

  const joyZone = document.getElementById('remoteJoyZone');
  const joyKnob = document.getElementById('remoteJoyKnob');
  const firePad = document.getElementById('remoteFirePad');
  const aimKnob = document.getElementById('remoteAimKnob');
  const sprintBtn = document.getElementById('remoteSprintBtn');
  const reloadBtn = document.getElementById('remoteReloadBtn');
  const rifleBtn = document.getElementById('remoteRifleBtn');
  const pistolBtn = document.getElementById('remotePistolBtn');
  const missileBtn = document.getElementById('remoteMissileBtn');

  let paired = false;
  let joyPointerId = null;
  let joyOrigin = { x: 0, y: 0 };
  const joyRadius = 46;

  let firePointerId = null;
  let fireOrigin = { x: 0, y: 0 };
  const aimRadius = 42;
  let lastAimAngle = 0;

  let sprintPointerId = null;

  const state = {
    moveX: 0,
    moveY: 0,
    sprint: false,
    shooting: false,
    aimActive: false,
    aimAngle: 0
  };

  let lastEmitAt = 0;

  function setStatus(text, cls = '') {
    statusEl.textContent = text;
    statusEl.className = `status-pill ${cls}`.trim();
  }

  function emitState(force = false) {
    if (!paired) return;
    const now = performance.now();
    if (!force && now - lastEmitAt < 30) return;
    lastEmitAt = now;
    socket.emit('remoteInput', state);
  }

  function resetInputs() {
    joyPointerId = null;
    firePointerId = null;
    sprintPointerId = null;
    joyKnob.style.transform = 'translate(0px, 0px)';
    if (aimKnob) aimKnob.style.transform = 'translate(0px, 0px)';
    firePad.classList.remove('active');
    sprintBtn.classList.remove('active');
    state.moveX = 0;
    state.moveY = 0;
    state.sprint = false;
    state.shooting = false;
    state.aimActive = false;
    state.aimAngle = lastAimAngle;
    emitState(true);
  }

  function attemptPair() {
    const code = (codeInput.value || '').trim().toUpperCase();
    if (!code) {
      setStatus('ENTER CODE', 'error');
      return;
    }
    setStatus('PAIRING...');
    socket.emit('remotePair', { code });
  }

  const params = new URLSearchParams(window.location.search);
  const urlCode = params.get('code');
  if (urlCode) {
    codeInput.value = urlCode.trim().toUpperCase().slice(0, 6);
  }

  pairBtn.addEventListener('click', attemptPair);
  codeInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') attemptPair();
  });

  socket.on('connect', () => {
    if (codeInput.value.trim().length >= 4) {
      attemptPair();
    } else {
      setStatus('READY TO PAIR');
    }
  });

  socket.on('remotePaired', (res) => {
    if (res && res.ok) {
      paired = true;
      setStatus(`PAIRED: ${res.code}`, 'paired');
    } else {
      paired = false;
      setStatus((res && res.error) || 'PAIR FAILED', 'error');
    }
  });

  socket.on('remoteUnpaired', (info) => {
    paired = false;
    resetInputs();
    setStatus((info && info.reason) || 'UNPAIRED', 'error');
  });

  socket.on('disconnect', () => {
    paired = false;
    resetInputs();
    setStatus('DISCONNECTED', 'error');
  });

  setInterval(() => {
    if (paired && socket.connected) {
      socket.emit('remoteHeartbeat');
    }
  }, 1000);

  document.addEventListener('touchmove', (e) => {
    if (e.target !== codeInput) e.preventDefault();
  }, { passive: false });

  // Left Virtual Movement Stick
  joyZone.addEventListener('pointerdown', (e) => {
    if (joyPointerId !== null) return;
    e.preventDefault();
    joyPointerId = e.pointerId;
    try { joyZone.setPointerCapture(e.pointerId); } catch {}
    const rect = joyZone.getBoundingClientRect();
    joyOrigin = { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
    updateJoy(e.clientX, e.clientY);
  });

  joyZone.addEventListener('pointermove', (e) => {
    if (e.pointerId !== joyPointerId) return;
    e.preventDefault();
    updateJoy(e.clientX, e.clientY);
  });

  function updateJoy(cx, cy) {
    const dx = cx - joyOrigin.x;
    const dy = cy - joyOrigin.y;
    const dist = Math.hypot(dx, dy);
    const clamped = Math.min(dist, joyRadius);
    const ang = Math.atan2(dy, dx);
    joyKnob.style.transform = `translate(${(Math.cos(ang) * clamped).toFixed(1)}px, ${(Math.sin(ang) * clamped).toFixed(1)}px)`;

    const norm = clamped / joyRadius;
    if (norm < 0.12) {
      state.moveX = 0;
      state.moveY = 0;
    } else {
      state.moveX = Math.cos(ang) * norm;
      state.moveY = Math.sin(ang) * norm;
    }
    emitState();
  }

  const releaseJoy = (e) => {
    if (e.pointerId !== joyPointerId) return;
    joyPointerId = null;
    joyKnob.style.transform = 'translate(0px, 0px)';
    state.moveX = 0;
    state.moveY = 0;
    emitState(true);
  };
  joyZone.addEventListener('pointerup', releaseJoy);
  joyZone.addEventListener('pointercancel', releaseJoy);
  joyZone.addEventListener('lostpointercapture', releaseJoy);

  // Right Twin-Stick Aim & Fire Control
  function updateAimFire(cx, cy, force = false) {
    const dx = cx - fireOrigin.x;
    const dy = cy - fireOrigin.y;
    const dist = Math.hypot(dx, dy);
    const clamped = Math.min(dist, aimRadius);
    const ang = Math.atan2(dy, dx);

    if (aimKnob) {
      aimKnob.style.transform = `translate(${(Math.cos(ang) * clamped).toFixed(1)}px, ${(Math.sin(ang) * clamped).toFixed(1)}px)`;
    }

    if (dist > 6) {
      lastAimAngle = ang;
      state.aimAngle = ang;
      state.aimActive = true;
    } else {
      state.aimAngle = lastAimAngle;
      state.aimActive = true;
    }
    state.shooting = true;
    emitState(force);
  }

  firePad.addEventListener('pointerdown', (e) => {
    if (firePointerId !== null) return;
    e.preventDefault();
    firePointerId = e.pointerId;
    try { firePad.setPointerCapture(e.pointerId); } catch {}
    const rect = firePad.getBoundingClientRect();
    fireOrigin = { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
    firePad.classList.add('active');
    updateAimFire(e.clientX, e.clientY, true);
  });

  firePad.addEventListener('pointermove', (e) => {
    if (e.pointerId !== firePointerId) return;
    e.preventDefault();
    updateAimFire(e.clientX, e.clientY, false);
  });

  const releaseFire = (e) => {
    if (e.pointerId !== firePointerId) return;
    firePointerId = null;
    firePad.classList.remove('active');
    if (aimKnob) aimKnob.style.transform = 'translate(0px, 0px)';
    state.shooting = false;
    state.aimActive = false;
    state.aimAngle = lastAimAngle;
    emitState(true);
  };
  firePad.addEventListener('pointerup', releaseFire);
  firePad.addEventListener('pointercancel', releaseFire);
  firePad.addEventListener('lostpointercapture', releaseFire);

  // Sprint Hold
  sprintBtn.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    sprintPointerId = e.pointerId;
    try { sprintBtn.setPointerCapture(e.pointerId); } catch {}
    sprintBtn.classList.add('active');
    state.sprint = true;
    emitState(true);
  });

  const releaseSprint = (e) => {
    if (e.pointerId !== sprintPointerId) return;
    sprintPointerId = null;
    sprintBtn.classList.remove('active');
    state.sprint = false;
    emitState(true);
  };
  sprintBtn.addEventListener('pointerup', releaseSprint);
  sprintBtn.addEventListener('pointercancel', releaseSprint);
  sprintBtn.addEventListener('lostpointercapture', releaseSprint);

  // Single-press Actions
  reloadBtn.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    if (paired) socket.emit('remoteAction', 'reload');
  });
  rifleBtn.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    if (paired) socket.emit('remoteAction', 'switchRifle');
  });
  pistolBtn.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    if (paired) socket.emit('remoteAction', 'switchPistol');
  });
  missileBtn.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    if (paired) socket.emit('remoteAction', 'switchMissile');
  });
  pauseBtn.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    if (paired) socket.emit('remoteAction', 'togglePause');
  });

  window.addEventListener('blur', resetInputs);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) resetInputs();
  });
})();
