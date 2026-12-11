/**
 * Procedural Web Audio API sound engine for shots, reloads, footsteps,
 * hit markers, damage impacts, and subtle tactical ambience.
 */

export class AudioSystem {
  constructor() {
    this.ctx = null;
    this.masterGain = null;
    this.sfxGain = null;
    this.musicGain = null;
    this.noiseBuffer = null;
    this.musicOsc = null;
    this.musicPlaying = false;

    this.volumes = {
      master: 0.75,
      music: 0.35,
      sfx: 0.85
    };
  }

  unlock() {
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return;

      this.ctx = new AudioCtx();
      this.masterGain = this.ctx.createGain();
      this.sfxGain = this.ctx.createGain();
      this.musicGain = this.ctx.createGain();

      this.sfxGain.connect(this.masterGain);
      this.musicGain.connect(this.masterGain);
      this.masterGain.connect(this.ctx.destination);

      this.createNoiseBuffer();
      this.applyVolumes();
    }

    if (this.ctx && this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
  }

  createNoiseBuffer() {
    if (!this.ctx) return;
    const sampleRate = this.ctx.sampleRate;
    const length = sampleRate * 0.5;
    const buffer = this.ctx.createBuffer(1, length, sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < length; i++) {
      data[i] = Math.random() * 2 - 1;
    }
    this.noiseBuffer = buffer;
  }

  setVolumes({ master, music, sfx }) {
    if (typeof master === 'number') this.volumes.master = master;
    if (typeof music === 'number') this.volumes.music = music;
    if (typeof sfx === 'number') this.volumes.sfx = sfx;
    this.applyVolumes();
  }

  applyVolumes() {
    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    this.masterGain.gain.setTargetAtTime(this.volumes.master, now, 0.02);
    this.sfxGain.gain.setTargetAtTime(this.volumes.sfx, now, 0.02);
    this.musicGain.gain.setTargetAtTime(this.volumes.music * 0.14, now, 0.05);
  }

  startAmbience() {
    this.unlock();
    if (!this.ctx || this.musicPlaying) return;

    try {
      const osc = this.ctx.createOscillator();
      const filter = this.ctx.createBiquadFilter();
      osc.type = 'sawtooth';
      osc.frequency.value = 54;
      filter.type = 'lowpass';
      filter.frequency.value = 135;

      osc.connect(filter);
      filter.connect(this.musicGain);
      osc.start();

      this.musicOsc = osc;
      this.musicPlaying = true;
    } catch {
      // Ignore audio startup failures in restricted environments
    }
  }

  stopAmbience() {
    if (this.musicOsc) {
      try {
        this.musicOsc.stop();
        this.musicOsc.disconnect();
      } catch {}
      this.musicOsc = null;
      this.musicPlaying = false;
    }
  }

  playShot(weaponId = 'rifle', distanceScale = 1) {
    if (!this.ctx || this.ctx.state !== 'running' || distanceScale <= 0.03) return;
    const now = this.ctx.currentTime;

    // Noise burst crack (deeper rocket whoosh for missile)
    const noise = this.ctx.createBufferSource();
    noise.buffer = this.noiseBuffer;

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(
      weaponId === 'missile' ? 420 : weaponId === 'pistol' ? 1400 : 1100,
      now
    );
    filter.Q.value = weaponId === 'missile' ? 0.5 : 0.8;

    const dur = weaponId === 'missile' ? 0.24 : weaponId === 'pistol' ? 0.09 : 0.12;
    const gain = this.ctx.createGain();
    const peak = (weaponId === 'missile' ? 0.36 : weaponId === 'pistol' ? 0.24 : 0.3) * distanceScale;
    gain.gain.setValueAtTime(peak, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + dur);

    noise.connect(filter);
    filter.connect(gain);
    gain.connect(this.sfxGain);
    noise.start(now);
    noise.stop(now + dur + 0.02);

    // Low punch oscillator
    const osc = this.ctx.createOscillator();
    const oscGain = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(weaponId === 'missile' ? 95 : weaponId === 'pistol' ? 190 : 145, now);
    osc.frequency.exponentialRampToValueAtTime(32, now + (weaponId === 'missile' ? 0.18 : 0.07));

    oscGain.gain.setValueAtTime((weaponId === 'missile' ? 0.28 : 0.22) * distanceScale, now);
    oscGain.gain.exponentialRampToValueAtTime(0.001, now + (weaponId === 'missile' ? 0.19 : 0.08));

    osc.connect(oscGain);
    oscGain.connect(this.sfxGain);
    osc.start(now);
    osc.stop(now + 0.2);
  }

  playExplosion(distanceScale = 1) {
    if (!this.ctx || this.ctx.state !== 'running' || distanceScale <= 0.03) return;
    const now = this.ctx.currentTime;

    const noise = this.ctx.createBufferSource();
    noise.buffer = this.noiseBuffer;

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(520, now);
    filter.frequency.exponentialRampToValueAtTime(90, now + 0.38);

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.42 * distanceScale, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.4);

    noise.connect(filter);
    filter.connect(gain);
    gain.connect(this.sfxGain);
    noise.start(now);
    noise.stop(now + 0.42);
  }

  playHeal() {
    if (!this.ctx || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime;
    [520, 780].forEach((freq, idx) => {
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, now + idx * 0.08);
      gain.gain.setValueAtTime(0.14, now + idx * 0.08);
      gain.gain.exponentialRampToValueAtTime(0.001, now + idx * 0.08 + 0.14);
      osc.connect(gain);
      gain.connect(this.sfxGain);
      osc.start(now + idx * 0.08);
      osc.stop(now + idx * 0.08 + 0.15);
    });
  }

  playReload() {
    if (!this.ctx || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime;

    [0, 0.35].forEach((offset, idx) => {
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'square';
      osc.frequency.setValueAtTime(idx === 0 ? 420 : 620, now + offset);
      osc.frequency.exponentialRampToValueAtTime(idx === 0 ? 220 : 880, now + offset + 0.05);

      gain.gain.setValueAtTime(0.1, now + offset);
      gain.gain.exponentialRampToValueAtTime(0.001, now + offset + 0.06);

      osc.connect(gain);
      gain.connect(this.sfxGain);
      osc.start(now + offset);
      osc.stop(now + offset + 0.07);
    });
  }

  playFootstep(sprinting = false, distanceScale = 1) {
    if (!this.ctx || this.ctx.state !== 'running' || distanceScale <= 0.04) return;
    const now = this.ctx.currentTime;

    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(sprinting ? 105 : 85, now);
    osc.frequency.exponentialRampToValueAtTime(36, now + 0.05);

    gain.gain.setValueAtTime((sprinting ? 0.1 : 0.065) * distanceScale, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.055);

    osc.connect(gain);
    gain.connect(this.sfxGain);
    osc.start(now);
    osc.stop(now + 0.06);
  }

  playHitMarker() {
    if (!this.ctx || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime;

    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(1650, now);
    osc.frequency.exponentialRampToValueAtTime(900, now + 0.045);

    gain.gain.setValueAtTime(0.18, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.05);

    osc.connect(gain);
    gain.connect(this.sfxGain);
    osc.start(now);
    osc.stop(now + 0.055);
  }

  playDamageTaken() {
    if (!this.ctx || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime;

    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(115, now);
    osc.frequency.exponentialRampToValueAtTime(40, now + 0.14);

    gain.gain.setValueAtTime(0.24, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.15);

    osc.connect(gain);
    gain.connect(this.sfxGain);
    osc.start(now);
    osc.stop(now + 0.16);
  }
}
