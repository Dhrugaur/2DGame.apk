/**
 * Authoritative weapon definitions and unlimited-reserve ammo helpers.
 * Supports Rifle [1], Pistol [2], and Missile Launcher [3].
 */

const WEAPONS = {
  rifle: {
    id: 'rifle',
    slot: 1,
    name: 'M4A1 CARBINE',
    shortName: 'RIFLE',
    automatic: true,
    damage: 22,
    fireRateMs: 120,
    magSize: 30,
    unlimitedReserve: true,
    reloadMs: 1100,
    bulletSpeed: 1080,
    spreadRad: 0.04,
    range: 1450,
    barrelLength: 34,
    recoilKick: 4.5,
    isExplosive: false,
    splashRadius: 0
  },
  pistol: {
    id: 'pistol',
    slot: 2,
    name: 'G19 TACTICAL',
    shortName: 'PISTOL',
    automatic: false,
    damage: 24,
    fireRateMs: 240,
    magSize: 15,
    unlimitedReserve: true,
    reloadMs: 800,
    bulletSpeed: 940,
    spreadRad: 0.024,
    range: 1050,
    barrelLength: 27,
    recoilKick: 3.0,
    isExplosive: false,
    splashRadius: 0
  },
  missile: {
    id: 'missile',
    slot: 3,
    name: 'AT4 MISSILE',
    shortName: 'MISSILE',
    automatic: true,
    damage: 70,
    fireRateMs: 900,
    magSize: 4,
    unlimitedReserve: true,
    reloadMs: 1350,
    bulletSpeed: 580,
    spreadRad: 0.015,
    range: 1400,
    barrelLength: 36,
    recoilKick: 8.0,
    isExplosive: true,
    splashRadius: 120
  }
};

function createInitialLoadout() {
  return {
    rifle: {
      mag: WEAPONS.rifle.magSize,
      unlimited: true
    },
    pistol: {
      mag: WEAPONS.pistol.magSize,
      unlimited: true
    },
    missile: {
      mag: WEAPONS.missile.magSize,
      unlimited: true
    }
  };
}

function getWeaponSpec(weaponId) {
  return WEAPONS[weaponId] || WEAPONS.rifle;
}

module.exports = {
  WEAPONS,
  createInitialLoadout,
  getWeaponSpec
};
