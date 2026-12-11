/**
 * Phone & touchscreen controls:
 * - Left virtual analog joystick for 360-degree movement
 * - Right twin-stick aim+fire stick with visual thumb knob
 * - Reload, sprint, weapon cycle (Rifle/Pistol/Missile), and pause
 */

export function isTouchCapableDevice() {
  return (
    window.matchMedia('(pointer: coarse)').matches ||
    navigator.maxTouchPoints > 0 ||
    'ontouchstart' in window
  );
}

export class TouchControls {
  constructor({ inputManager, onAction, onEmit, onAimMoved }) {
    this.input = inputManager;
    this.onAction = onAction;
    this.onEmit = onEmit;
    this.onAimMoved = onAimMoved || (() => {});

    this.root = document.getElementById('touchControlsLayer');
    this.joyZone = document.getElementById('touchJoystickZone');
    this.joyKnob = document.getElementById('touchJoystickKnob');
    this.firePad = document.getElementById('touchFirePad');
    this.fireKnob = document.getElementById('touchFireKnob');
    this.reloadBtn = document.getElementById('touchReloadBtn');
    this.sprintBtn = document.getElementById('touchSprintBtn');
    this.weaponBtn = document.getElementById('touchWeaponBtn');
    this.pauseBtn = document.getElementById('touchPauseBtn');

    this.joyPointerId = null;
    this.joyOrigin = { x: 0, y: 0 };
    this.joyRadius = 46;

    this.firePointerId = null;
    this.fireOrigin = { x: 0, y: 0 };
    this.fireRadius = 34;
    this.sprintPointerId = null;

    this.mode = 'auto';
    this.visible = false;

    this.bindEvents();
  }

  setMode(mode) {
    this.mode = ['auto', 'show', 'hide'].includes(mode) ? mode : 'auto';
    this.refreshVisibility();
  }

  refreshVisibility() {
    if (!this.root) return;
    const shouldShow =
      this.mode === 'show' || (this.mode === 'auto' && isTouchCapableDevice());
    this.visible = shouldShow;
    this.root.classList.toggle('hidden', !shouldShow);
    if (!shouldShow) {
      this.resetAll();
    }
  }

  resetAll() {
    this.joyPointerId = null;
    this.firePointerId = null;
    this.sprintPointerId = null;
    if (this.joyKnob) {
      this.joyKnob.style.transform = 'translate(0px, 0px)';
    }
    if (this.fireKnob) {
      this.fireKnob.style.transform = 'translate(0px, 0px)';
    }
    this.firePad?.classList.remove('active');
    this.sprintBtn?.classList.remove('active');
    this.input.clearSource('touch');
    this.onEmit(true);
  }

  updateJoystick(clientX, clientY) {
    const dx = clientX - this.joyOrigin.x;
    const dy = clientY - this.joyOrigin.y;
    const dist = Math.hypot(dx, dy);
    const clampedDist = Math.min(dist, this.joyRadius);
    const angle = Math.atan2(dy, dx);

    const knobX = Math.cos(angle) * clampedDist;
    const knobY = Math.sin(angle) * clampedDist;
    this.joyKnob.style.transform = `translate(${knobX.toFixed(1)}px, ${knobY.toFixed(1)}px)`;

    const norm = clampedDist / this.joyRadius;
    if (norm < 0.12) {
      this.input.setTouchState({ moveX: 0, moveY: 0 });
    } else {
      this.input.setTouchState({
        moveX: Math.cos(angle) * norm,
        moveY: Math.sin(angle) * norm
      });
    }
    this.onEmit();
  }

  updateFireAim(clientX, clientY) {
    const dx = clientX - this.fireOrigin.x;
    const dy = clientY - this.fireOrigin.y;
    const dist = Math.hypot(dx, dy);
    const clamped = Math.min(dist, this.fireRadius);
    const angle = Math.atan2(dy, dx);

    if (this.fireKnob) {
      this.fireKnob.style.transform = `translate(${(Math.cos(angle) * clamped).toFixed(1)}px, ${(Math.sin(angle) * clamped).toFixed(1)}px)`;
    }

    if (dist > 6) {
      this.input.setTouchState({
        shoot: true,
        aimActive: true,
        aimAngle: angle
      });
      this.onAimMoved();
    } else {
      this.input.setTouchState({ shoot: true });
    }
    this.onEmit(true);
  }

  bindEvents() {
    if (!this.root) return;

    this.root.addEventListener('touchstart', (e) => e.preventDefault(), { passive: false });
    this.root.addEventListener('touchmove', (e) => e.preventDefault(), { passive: false });

    // Left Virtual Joystick
    this.joyZone.addEventListener('pointerdown', (e) => {
      if (this.joyPointerId !== null) return;
      e.preventDefault();
      this.joyPointerId = e.pointerId;
      try { this.joyZone.setPointerCapture(e.pointerId); } catch {}
      const rect = this.joyZone.getBoundingClientRect();
      this.joyOrigin = { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
      this.updateJoystick(e.clientX, e.clientY);
    });

    this.joyZone.addEventListener('pointermove', (e) => {
      if (e.pointerId !== this.joyPointerId) return;
      e.preventDefault();
      this.updateJoystick(e.clientX, e.clientY);
    });

    const releaseJoy = (e) => {
      if (e.pointerId !== this.joyPointerId) return;
      this.joyPointerId = null;
      this.joyKnob.style.transform = 'translate(0px, 0px)';
      this.input.setTouchState({ moveX: 0, moveY: 0 });
      this.onEmit(true);
    };
    this.joyZone.addEventListener('pointerup', releaseJoy);
    this.joyZone.addEventListener('pointercancel', releaseJoy);
    this.joyZone.addEventListener('lostpointercapture', releaseJoy);

    // Right Twin-Stick Fire + Aim Pad
    this.firePad.addEventListener('pointerdown', (e) => {
      if (this.firePointerId !== null) return;
      e.preventDefault();
      this.firePointerId = e.pointerId;
      try { this.firePad.setPointerCapture(e.pointerId); } catch {}
      const rect = this.firePad.getBoundingClientRect();
      this.fireOrigin = { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
      this.firePad.classList.add('active');
      this.updateFireAim(e.clientX, e.clientY);
    });

    this.firePad.addEventListener('pointermove', (e) => {
      if (e.pointerId !== this.firePointerId) return;
      e.preventDefault();
      this.updateFireAim(e.clientX, e.clientY);
    });

    const releaseFire = (e) => {
      if (e.pointerId !== this.firePointerId) return;
      this.firePointerId = null;
      this.firePad.classList.remove('active');
      if (this.fireKnob) {
        this.fireKnob.style.transform = 'translate(0px, 0px)';
      }
      this.input.setTouchState({ shoot: false, aimActive: false, aimAngle: null });
      this.onEmit(true);
    };
    this.firePad.addEventListener('pointerup', releaseFire);
    this.firePad.addEventListener('pointercancel', releaseFire);
    this.firePad.addEventListener('lostpointercapture', releaseFire);

    // Sprint Hold Button
    this.sprintBtn.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      this.sprintPointerId = e.pointerId;
      try { this.sprintBtn.setPointerCapture(e.pointerId); } catch {}
      this.sprintBtn.classList.add('active');
      this.input.setTouchState({ sprint: true });
      this.onEmit(true);
    });

    const releaseSprint = (e) => {
      if (e.pointerId !== this.sprintPointerId) return;
      this.sprintPointerId = null;
      this.sprintBtn.classList.remove('active');
      this.input.setTouchState({ sprint: false });
      this.onEmit(true);
    };
    this.sprintBtn.addEventListener('pointerup', releaseSprint);
    this.sprintBtn.addEventListener('pointercancel', releaseSprint);
    this.sprintBtn.addEventListener('lostpointercapture', releaseSprint);

    // Single-press Action Buttons
    this.reloadBtn.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      this.onAction('reload');
    });

    this.weaponBtn.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      this.onAction('cycleWeapon');
    });

    this.pauseBtn.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      this.onAction('togglePause');
    });
  }
}
