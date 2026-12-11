/**
 * Shared multi-source input router.
 * Tracks keyboard, mouse, touch, and remote controller inputs independently
 * so releasing one source never cancels held inputs from another source,
 * and preserves touch/remote aim angles instead of snapping back to mouse.
 */

export class InputManager {
  constructor() {
    this.sources = {
      keyboard: { up: false, down: false, left: false, right: false, sprint: false, shoot: false },
      mouse: { shoot: false },
      touch: { moveX: 0, moveY: 0, sprint: false, shoot: false, aimAngle: null, aimActive: false },
      remote: { moveX: 0, moveY: 0, sprint: false, shoot: false, aimAngle: null, aimActive: false }
    };
    this.lastAimSource = 'mouse';
    this.lastAimAngle = 0;
    this.fallbackRotation = 0;
    this.touchExplicitAimAt = 0;
    this.remoteExplicitAimAt = 0;
  }

  setKeyboardKey(action, pressed) {
    if (action in this.sources.keyboard) {
      this.sources.keyboard[action] = Boolean(pressed);
    }
  }

  setMouseShoot(pressed) {
    this.sources.mouse.shoot = Boolean(pressed);
    if (pressed) this.lastAimSource = 'mouse';
  }

  notifyMouseMoved() {
    this.lastAimSource = 'mouse';
  }

  setTouchState(partial) {
    Object.assign(this.sources.touch, partial);
    const now = performance.now();

    if (partial.aimActive && Number.isFinite(partial.aimAngle)) {
      this.lastAimAngle = partial.aimAngle;
      this.lastAimSource = 'touch';
      this.touchExplicitAimAt = now;
    } else if (
      partial.shoot ||
      Math.abs(this.sources.touch.moveX) > 0.15 ||
      Math.abs(this.sources.touch.moveY) > 0.15
    ) {
      if (!this.sources.mouse.shoot && !this.sources.keyboard.shoot) {
        this.lastAimSource = 'touch';
      }
      if (
        this.lastAimSource === 'touch' &&
        now - this.touchExplicitAimAt > 2500 &&
        (Math.abs(this.sources.touch.moveX) > 0.15 || Math.abs(this.sources.touch.moveY) > 0.15)
      ) {
        this.lastAimAngle = Math.atan2(this.sources.touch.moveY, this.sources.touch.moveX);
      }
    }
  }

  setRemoteState(partial) {
    Object.assign(this.sources.remote, partial);
    const now = performance.now();

    if (partial.aimActive && Number.isFinite(partial.aimAngle)) {
      this.lastAimAngle = partial.aimAngle;
      this.lastAimSource = 'remote';
      this.remoteExplicitAimAt = now;
    } else if (
      partial.shoot ||
      Math.abs(this.sources.remote.moveX) > 0.15 ||
      Math.abs(this.sources.remote.moveY) > 0.15
    ) {
      if (!this.sources.mouse.shoot && !this.sources.keyboard.shoot) {
        this.lastAimSource = 'remote';
      }
      if (
        this.lastAimSource === 'remote' &&
        now - this.remoteExplicitAimAt > 2500 &&
        (Math.abs(this.sources.remote.moveX) > 0.15 || Math.abs(this.sources.remote.moveY) > 0.15)
      ) {
        this.lastAimAngle = Math.atan2(this.sources.remote.moveY, this.sources.remote.moveX);
      }
    }
  }

  clearSource(sourceName) {
    if (sourceName === 'keyboard') {
      this.sources.keyboard = { up: false, down: false, left: false, right: false, sprint: false, shoot: false };
    } else if (sourceName === 'mouse') {
      this.sources.mouse = { shoot: false };
    } else if (sourceName === 'touch') {
      this.sources.touch = { moveX: 0, moveY: 0, sprint: false, shoot: false, aimAngle: null, aimActive: false };
    } else if (sourceName === 'remote') {
      this.sources.remote = { moveX: 0, moveY: 0, sprint: false, shoot: false, aimAngle: null, aimActive: false };
    }
  }

  clearAll() {
    this.clearSource('keyboard');
    this.clearSource('mouse');
    this.clearSource('touch');
    this.clearSource('remote');
  }

  hasAnyActive() {
    const kb = this.sources.keyboard;
    const tc = this.sources.touch;
    const rm = this.sources.remote;
    return Boolean(
      kb.up || kb.down || kb.left || kb.right || kb.sprint || kb.shoot ||
      this.sources.mouse.shoot ||
      Math.abs(tc.moveX) > 0.01 || Math.abs(tc.moveY) > 0.01 || tc.sprint || tc.shoot ||
      Math.abs(rm.moveX) > 0.01 || Math.abs(rm.moveY) > 0.01 || rm.sprint || rm.shoot
    );
  }

  getMergedPayload(mouseAimAngle) {
    const kb = this.sources.keyboard;
    const tc = this.sources.touch;
    const rm = this.sources.remote;

    let kx = (kb.right ? 1 : 0) - (kb.left ? 1 : 0);
    let ky = (kb.down ? 1 : 0) - (kb.up ? 1 : 0);
    const kLen = Math.hypot(kx, ky);
    if (kLen > 1) {
      kx /= kLen;
      ky /= kLen;
    }

    let moveX = kx + tc.moveX + rm.moveX;
    let moveY = ky + tc.moveY + rm.moveY;
    const mLen = Math.hypot(moveX, moveY);
    if (mLen > 1) {
      moveX /= mLen;
      moveY /= mLen;
    }

    if (tc.aimActive && Number.isFinite(tc.aimAngle)) {
      this.lastAimAngle = tc.aimAngle;
    } else if (rm.aimActive && Number.isFinite(rm.aimAngle)) {
      this.lastAimAngle = rm.aimAngle;
    } else if (this.lastAimSource === 'mouse' && Number.isFinite(mouseAimAngle)) {
      this.lastAimAngle = mouseAimAngle;
    }

    this.fallbackRotation = this.lastAimAngle;

    return {
      up: kb.up,
      down: kb.down,
      left: kb.left,
      right: kb.right,
      moveX: Math.round(moveX * 1000) / 1000,
      moveY: Math.round(moveY * 1000) / 1000,
      sprint: Boolean(kb.sprint || tc.sprint || rm.sprint),
      shooting: Boolean(kb.shoot || this.sources.mouse.shoot || tc.shoot || rm.shoot),
      rotation: Math.round(this.lastAimAngle * 1000) / 1000
    };
  }
}
