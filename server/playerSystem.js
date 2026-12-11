/**
 * Authoritative player and bot entity management, weapon switching,
 * reloading, damage resolution, and 5-second respawn lifecycle.
 */

const { createInitialLoadout, getWeaponSpec } = require('./weaponSystem');

const PLAYER_RADIUS = 18;
const MAX_HEALTH = 100;
const WALK_SPEED = 235;
const SPRINT_SPEED = 335;
const RESPAWN_DELAY_MS = 5000;
const SPAWN_PROTECTION_MS = 2000;

function createParticipant({ id, name, isBot, spawnPos, now }) {
  return {
    id,
    name: String(name || 'OPERATIVE').slice(0, 18),
    isBot: Boolean(isBot),
    x: spawnPos.x,
    y: spawnPos.y,
    vx: 0,
    vy: 0,
    rotation: 0,
    health: MAX_HEALTH,
    maxHealth: MAX_HEALTH,
    alive: true,
    deadAt: 0,
    respawnAt: 0,
    deathX: 0,
    deathY: 0,
    deathRotation: 0,
    eliminatedBy: null,
    spawnProtectedUntil: now + SPAWN_PROTECTION_MS,
    kills: 0,
    deaths: 0,
    shotsFired: 0,
    shotsHit: 0,
    activeWeapon: 'rifle',
    weapons: createInitialLoadout(),
    reloading: false,
    reloadWeapon: null,
    reloadEndTime: 0,
    lastShotTime: 0,
    wasShooting: false,
    sprinting: false,
    lastFootstepAt: 0,
    input: {
      up: false,
      down: false,
      left: false,
      right: false,
      moveX: 0,
      moveY: 0,
      sprint: false,
      shooting: false,
      pendingPress: false,
      rotation: 0
    }
  };
}

function switchWeapon(participant, weaponId) {
  if (!participant.alive) return false;
  if (weaponId !== 'rifle' && weaponId !== 'pistol' && weaponId !== 'missile') return false;
  if (participant.activeWeapon === weaponId) return false;

  participant.activeWeapon = weaponId;
  participant.reloading = false;
  participant.reloadWeapon = null;
  participant.reloadEndTime = 0;
  participant.lastShotTime = 0;
  participant.input.pendingPress = false;
  return true;
}

function startReload(participant, now) {
  if (!participant.alive || participant.reloading) return false;

  const weaponId = participant.activeWeapon;
  const spec = getWeaponSpec(weaponId);
  const state = participant.weapons[weaponId];
  if (!state || state.mag >= spec.magSize) {
    return false;
  }

  participant.reloading = true;
  participant.reloadWeapon = weaponId;
  participant.reloadEndTime = now + spec.reloadMs;
  participant.input.pendingPress = false;
  return true;
}

function updateReloadState(participant, now) {
  if (!participant.alive || !participant.reloading) return false;
  if (now < participant.reloadEndTime) return false;

  const weaponId = participant.reloadWeapon || participant.activeWeapon;
  const spec = getWeaponSpec(weaponId);
  const state = participant.weapons[weaponId];

  if (state) {
    // Unlimited reserve: always refill magazine to full capacity
    state.mag = spec.magSize;
  }

  participant.reloading = false;
  participant.reloadWeapon = null;
  participant.reloadEndTime = 0;
  return true;
}

function markEliminated(victim, attacker, now) {
  if (!victim.alive) return false;

  victim.alive = false;
  victim.health = 0;
  victim.vx = 0;
  victim.vy = 0;
  victim.sprinting = false;
  victim.reloading = false;
  victim.reloadWeapon = null;
  victim.reloadEndTime = 0;
  victim.input.up = false;
  victim.input.down = false;
  victim.input.left = false;
  victim.input.right = false;
  victim.input.moveX = 0;
  victim.input.moveY = 0;
  victim.input.sprint = false;
  victim.input.shooting = false;
  victim.input.pendingPress = false;
  victim.wasShooting = false;

  victim.deadAt = now;
  victim.respawnAt = now + RESPAWN_DELAY_MS;
  victim.deathX = victim.x;
  victim.deathY = victim.y;
  victim.deathRotation = victim.rotation;
  victim.eliminatedBy = attacker ? attacker.name : 'COMBAT';
  victim.deaths += 1;

  if (attacker && attacker.id !== victim.id) {
    attacker.kills += 1;
  }

  return true;
}

function respawnParticipant(participant, spawnPos, now) {
  participant.x = spawnPos.x;
  participant.y = spawnPos.y;
  participant.vx = 0;
  participant.vy = 0;
  participant.health = MAX_HEALTH;
  participant.alive = true;
  participant.deadAt = 0;
  participant.respawnAt = 0;
  participant.eliminatedBy = null;
  participant.spawnProtectedUntil = now + SPAWN_PROTECTION_MS;

  participant.activeWeapon = 'rifle';
  participant.weapons = createInitialLoadout();
  participant.reloading = false;
  participant.reloadWeapon = null;
  participant.reloadEndTime = 0;
  participant.lastShotTime = 0;
  participant.wasShooting = false;
  participant.sprinting = false;
  participant.input.up = false;
  participant.input.down = false;
  participant.input.left = false;
  participant.input.right = false;
  participant.input.moveX = 0;
  participant.input.moveY = 0;
  participant.input.sprint = false;
  participant.input.shooting = false;
  participant.input.pendingPress = false;
}

module.exports = {
  PLAYER_RADIUS,
  MAX_HEALTH,
  WALK_SPEED,
  SPRINT_SPEED,
  RESPAWN_DELAY_MS,
  SPAWN_PROTECTION_MS,
  createParticipant,
  switchWeapon,
  startReload,
  updateReloadState,
  markEliminated,
  respawnParticipant
};
