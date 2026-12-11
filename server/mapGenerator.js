/**
 * Generates the 3000x3000 tactical military battlefield with buildings, bunkers,
 * roads, containers, crates, sandbags, abandoned vehicles, trees, bushes, and spawns.
 */

const MAP_WIDTH = 3000;
const MAP_HEIGHT = 3000;

const MEDKIT_CONFIG = {
  healRatio: 0.25, // Restores 25% of maximum health (25 HP on 100 max HP)
  pickupRadius: 28
};

function createObstacle(id, type, x, y, w, h, extra = {}) {
  return {
    id,
    type,
    x,
    y,
    w,
    h,
    blocksBullets: extra.blocksBullets !== undefined ? extra.blocksBullets : true,
    blocksSight: extra.blocksSight !== undefined ? extra.blocksSight : true,
    variant: extra.variant || 0,
    angle: extra.angle || 0,
    label: extra.label || null
  };
}

/**
 * Adds a 4-wall military building with doorway openings on specified sides.
 */
function addBuilding(obstacles, prefix, x, y, w, h, doors = {}, wallThickness = 22) {
  const doorWidth = 96;
  const cx = x + w / 2;
  const cy = y + h / 2;

  // North wall
  if (doors.north) {
    const leftW = cx - doorWidth / 2 - x;
    const rightX = cx + doorWidth / 2;
    const rightW = x + w - rightX;
    if (leftW > 0) obstacles.push(createObstacle(`${prefix}_nw`, 'building_wall', x, y, leftW, wallThickness));
    if (rightW > 0) obstacles.push(createObstacle(`${prefix}_ne`, 'building_wall', rightX, y, rightW, wallThickness));
  } else {
    obstacles.push(createObstacle(`${prefix}_n`, 'building_wall', x, y, w, wallThickness));
  }

  // South wall
  if (doors.south) {
    const leftW = cx - doorWidth / 2 - x;
    const rightX = cx + doorWidth / 2;
    const rightW = x + w - rightX;
    if (leftW > 0) obstacles.push(createObstacle(`${prefix}_sw`, 'building_wall', x, y + h - wallThickness, leftW, wallThickness));
    if (rightW > 0) obstacles.push(createObstacle(`${prefix}_se`, 'building_wall', rightX, y + h - wallThickness, rightW, wallThickness));
  } else {
    obstacles.push(createObstacle(`${prefix}_s`, 'building_wall', x, y + h - wallThickness, w, wallThickness));
  }

  // West wall
  if (doors.west) {
    const topH = cy - doorWidth / 2 - (y + wallThickness);
    const botY = cy + doorWidth / 2;
    const botH = y + h - wallThickness - botY;
    if (topH > 0) obstacles.push(createObstacle(`${prefix}_wn`, 'building_wall', x, y + wallThickness, wallThickness, topH));
    if (botH > 0) obstacles.push(createObstacle(`${prefix}_ws`, 'building_wall', x, botY, wallThickness, botH));
  } else {
    obstacles.push(createObstacle(`${prefix}_w`, 'building_wall', x, y + wallThickness, wallThickness, h - wallThickness * 2));
  }

  // East wall
  if (doors.east) {
    const topH = cy - doorWidth / 2 - (y + wallThickness);
    const botY = cy + doorWidth / 2;
    const botH = y + h - wallThickness - botY;
    if (topH > 0) obstacles.push(createObstacle(`${prefix}_en`, 'building_wall', x + w - wallThickness, y + wallThickness, wallThickness, topH));
    if (botH > 0) obstacles.push(createObstacle(`${prefix}_es`, 'building_wall', x + w - wallThickness, botY, wallThickness, botH));
  } else {
    obstacles.push(createObstacle(`${prefix}_e`, 'building_wall', x + w - wallThickness, y + wallThickness, wallThickness, h - wallThickness * 2));
  }
}

function generateBattlefield() {
  const obstacles = [];
  const zones = [];
  const floors = [];
  const bushes = [];
  const trees = [];

  // Terrain roads, pathways, and dirt clearings
  zones.push(
    // Main E-W asphalt road
    { type: 'road', x: 0, y: 1410, w: MAP_WIDTH, h: 180 },
    // Main N-S asphalt road
    { type: 'road', x: 1410, y: 0, w: 180, h: MAP_HEIGHT },
    // Central military plaza
    { type: 'concrete_pad', x: 1220, y: 1220, w: 560, h: 560 },
    // NW Command Compound pad
    { type: 'concrete_pad', x: 380, y: 360, w: 620, h: 520 },
    // NE Container Depot pad
    { type: 'concrete_pad', x: 1960, y: 350, w: 680, h: 560 },
    // SW Military Barracks & Bunker dirt yard
    { type: 'dirt', x: 350, y: 1940, w: 720, h: 680 },
    // SE Motor Pool & Warehouse pad
    { type: 'concrete_pad', x: 1920, y: 1940, w: 740, h: 680 },
    // Connecting dirt pathways
    { type: 'pathway', x: 660, y: 880, w: 90, h: 530 },
    { type: 'pathway', x: 2240, y: 910, w: 90, h: 500 },
    { type: 'pathway', x: 690, y: 1590, w: 90, h: 350 },
    { type: 'pathway', x: 2220, y: 1590, w: 90, h: 350 },
    // Natural dirt patches
    { type: 'dirt', x: 1080, y: 420, w: 260, h: 220 },
    { type: 'dirt', x: 1680, y: 2320, w: 260, h: 240 },
    { type: 'dirt', x: 220, y: 1120, w: 240, h: 240 },
    { type: 'dirt', x: 2540, y: 1620, w: 260, h: 240 }
  );

  // Building floor slabs (rendered under walls)
  floors.push(
    { x: 460, y: 440, w: 380, h: 300, label: 'COMMAND HQ' },
    { x: 460, y: 2040, w: 340, h: 280, label: 'BARRACKS' },
    { x: 2060, y: 2060, w: 420, h: 320, label: 'ARMORY' },
    { x: 1320, y: 1320, w: 360, h: 360, label: 'CENTRAL BUNKER' },
    { x: 1380, y: 430, w: 240, h: 190, label: 'NORTH OUTPOST' }
  );

  // 1. Abandoned Military Buildings
  addBuilding(obstacles, 'hq', 460, 440, 380, 300, { east: true, south: true });
  // Interior partition in Command HQ
  obstacles.push(createObstacle('hq_div', 'building_wall', 640, 462, 20, 140));

  addBuilding(obstacles, 'barracks', 460, 2040, 340, 280, { north: true, east: true });
  obstacles.push(createObstacle('barracks_crate1', 'crate', 505, 2230, 48, 48));

  addBuilding(obstacles, 'armory', 2060, 2060, 420, 320, { west: true, north: true });
  obstacles.push(createObstacle('armory_div', 'building_wall', 2260, 2210, 20, 148));
  obstacles.push(createObstacle('armory_crate1', 'crate', 2380, 2110, 50, 50));

  addBuilding(obstacles, 'north_outpost', 1380, 430, 240, 190, { south: true, west: true, east: true }, 20);

  // 2. Central Military Bunker (heavy walls with 4 corner/side entrances)
  addBuilding(obstacles, 'bunker_center', 1320, 1320, 360, 360, { north: true, south: true, east: true, west: true }, 28);
  obstacles.push(createObstacle('bunker_core_crate', 'crate', 1474, 1474, 52, 52));

  // Secondary South Bunker
  addBuilding(obstacles, 'bunker_south', 1360, 2460, 280, 210, { north: true, east: true, west: true }, 26);

  // 3. Shipping Containers (NE Depot + choke points)
  obstacles.push(
    createObstacle('cont_1', 'container', 2020, 420, 170, 68, { variant: 0 }),
    createObstacle('cont_2', 'container', 2020, 560, 170, 68, { variant: 1 }),
    createObstacle('cont_3', 'container', 2310, 410, 68, 170, { variant: 2 }),
    createObstacle('cont_4', 'container', 2450, 640, 170, 68, { variant: 0 }),
    createObstacle('cont_5', 'container', 2060, 760, 170, 68, { variant: 2 }),
    createObstacle('cont_6', 'container', 1020, 1140, 160, 64, { variant: 1 }),
    createObstacle('cont_7', 'container', 1820, 1790, 160, 64, { variant: 0 })
  );

  // 4. Concrete Perimeter & Choke-Point Walls
  obstacles.push(
    createObstacle('cwall_1', 'concrete_wall', 920, 520, 24, 220),
    createObstacle('cwall_2', 'concrete_wall', 1040, 780, 210, 24),
    createObstacle('cwall_3', 'concrete_wall', 1760, 740, 190, 24),
    createObstacle('cwall_4', 'concrete_wall', 1120, 1780, 24, 210),
    createObstacle('cwall_5', 'concrete_wall', 1860, 1080, 24, 200),
    createObstacle('cwall_6', 'concrete_wall', 920, 2180, 220, 24),
    createObstacle('cwall_7', 'concrete_wall', 2480, 1180, 220, 24),
    createObstacle('cwall_8', 'concrete_wall', 300, 1660, 210, 24)
  );

  // 5. Sandbag Emplacements (tactical cover positions)
  obstacles.push(
    createObstacle('sb_1', 'sandbag', 1150, 1340, 28, 92),
    createObstacle('sb_2', 'sandbag', 1820, 1560, 28, 92),
    createObstacle('sb_3', 'sandbag', 1450, 1140, 96, 28),
    createObstacle('sb_4', 'sandbag', 1450, 1830, 96, 28),
    createObstacle('sb_5', 'sandbag', 820, 1350, 92, 28),
    createObstacle('sb_6', 'sandbag', 2080, 1620, 92, 28),
    createObstacle('sb_7', 'sandbag', 620, 960, 92, 28),
    createObstacle('sb_8', 'sandbag', 2260, 1900, 92, 28)
  );

  // 6. Wooden Crates (cover clusters)
  const cratePositions = [
    [400, 540, 48], [400, 600, 48], [890, 400, 50],
    [1220, 960, 50], [1730, 960, 50], [1220, 1980, 50], [1730, 1980, 50],
    [2210, 520, 46], [2210, 580, 46], [2580, 480, 50],
    [840, 2020, 48], [620, 2460, 52], [680, 2460, 52],
    [1970, 2140, 48], [1970, 2205, 48], [2540, 2260, 50],
    [1040, 1475, 48], [1910, 1475, 48]
  ];
  cratePositions.forEach(([x, y, s], idx) => {
    obstacles.push(createObstacle(`crate_${idx}`, 'crate', x, y, s, s));
  });

  // 7. Abandoned Military Vehicles
  obstacles.push(
    createObstacle('veh_1', 'vehicle', 1240, 1455, 116, 56, { variant: 0 }),
    createObstacle('veh_2', 'vehicle', 1650, 1480, 56, 118, { variant: 1 }),
    createObstacle('veh_3', 'vehicle', 720, 1440, 118, 56, { variant: 0 }),
    createObstacle('veh_4', 'vehicle', 2160, 1465, 120, 58, { variant: 1 }),
    createObstacle('veh_5', 'vehicle', 1465, 810, 58, 120, { variant: 0 }),
    createObstacle('veh_6', 'vehicle', 1465, 2140, 58, 120, { variant: 1 }),
    createObstacle('veh_7', 'vehicle', 2380, 2480, 120, 58, { variant: 0 })
  );

  // 8. Trees (solid trunk collider + overhead canopy)
  const treeCoords = [
    [210, 220, 58], [320, 180, 52], [180, 420, 62], [240, 760, 56],
    [200, 1020, 60], [260, 1840, 58], [200, 2260, 64], [280, 2680, 56],
    [680, 2740, 60], [1080, 2720, 54], [1880, 2760, 60], [2760, 2720, 62],
    [2780, 2280, 56], [2740, 1820, 64], [2780, 1280, 58], [2760, 860, 54],
    [2740, 280, 62], [2340, 180, 58], [1860, 200, 54], [1120, 210, 60],
    [820, 240, 52], [1040, 1020, 50], [1960, 1020, 50], [1040, 2000, 52],
    [1940, 1960, 52], [860, 1740, 54], [2160, 1220, 54]
  ];
  treeCoords.forEach(([cx, cy, canopyRadius], idx) => {
    const trunkSize = 26;
    obstacles.push(
      createObstacle(
        `tree_${idx}`,
        'tree_trunk',
        cx - trunkSize / 2,
        cy - trunkSize / 2,
        trunkSize,
        trunkSize,
        { blocksBullets: true, blocksSight: false }
      )
    );
    trees.push({ x: cx, y: cy, canopyRadius, variant: idx % 3 });
  });

  // 9. Bushes (concealment foliage, passable)
  const bushCoords = [
    [340, 320, 34], [960, 340, 38], [1280, 680, 36], [1740, 540, 34],
    [2620, 420, 38], [2620, 1020, 36], [2540, 1520, 40], [2580, 2080, 34],
    [1760, 2480, 36], [1180, 2480, 38], [360, 2480, 36], [340, 1920, 34],
    [420, 1260, 36], [1080, 1310, 30], [1920, 1690, 30]
  ];
  bushCoords.forEach(([x, y, radius], idx) => {
    bushes.push({ x, y, radius, variant: idx % 3 });
  });

  // Curated Spawn Locations (guaranteed unobstructed)
  const spawnPoints = [
    { x: 260, y: 290 },
    { x: 640, y: 240 },
    { x: 1180, y: 280 },
    { x: 1760, y: 260 },
    { x: 2560, y: 260 },
    { x: 2740, y: 640 },
    { x: 2640, y: 1490 },
    { x: 2680, y: 2460 },
    { x: 2140, y: 2720 },
    { x: 1500, y: 2810 },
    { x: 880, y: 2680 },
    { x: 320, y: 2640 },
    { x: 280, y: 1500 },
    { x: 320, y: 940 },
    { x: 960, y: 1620 },
    { x: 2040, y: 1360 },
    { x: 560, y: 580 },
    { x: 620, y: 2160 },
    { x: 2260, y: 2180 }
  ];

  // Tactical Patrol / Navigation Waypoints
  const waypoints = [
    { x: 340, y: 340, name: 'NW Woods' },
    { x: 650, y: 600, name: 'Command HQ' },
    { x: 1020, y: 540, name: 'NW Checkpoint' },
    { x: 1500, y: 520, name: 'North Outpost' },
    { x: 2150, y: 500, name: 'Container Yard' },
    { x: 2560, y: 540, name: 'NE Depot' },
    { x: 2580, y: 1080, name: 'East Flank' },
    { x: 2420, y: 1500, name: 'East Highway' },
    { x: 1980, y: 1500, name: 'East Plaza Approach' },
    { x: 1500, y: 1500, name: 'Central Bunker' },
    { x: 1020, y: 1500, name: 'West Plaza Approach' },
    { x: 560, y: 1500, name: 'West Highway' },
    { x: 650, y: 1120, name: 'West Trail' },
    { x: 620, y: 2180, name: 'Barracks' },
    { x: 460, y: 2560, name: 'SW Clearing' },
    { x: 1050, y: 2440, name: 'South West Road' },
    { x: 1500, y: 2280, name: 'South Highway' },
    { x: 1500, y: 2560, name: 'South Bunker' },
    { x: 2240, y: 2200, name: 'Armory' },
    { x: 2560, y: 2560, name: 'SE Motor Pool' },
    { x: 2260, y: 1800, name: 'SE Trail' },
    { x: 1500, y: 1020, name: 'North Plaza Approach' },
    { x: 1500, y: 1960, name: 'South Plaza Approach' }
  ];

  // Configurable Medkit Pickup Spawn Points (all placed in reachable, unobstructed areas)
  const medkitSpawns = [
    { x: 560, y: 650, label: 'Command HQ West' },
    { x: 1500, y: 520, label: 'North Outpost' },
    { x: 2450, y: 500, label: 'Container Yard' },
    { x: 1180, y: 1500, label: 'West Plaza Cover' },
    { x: 1820, y: 1500, label: 'East Plaza Cover' },
    { x: 1500, y: 1380, label: 'Central Bunker' },
    { x: 640, y: 2150, label: 'Barracks Interior' },
    { x: 1500, y: 2560, label: 'South Bunker' },
    { x: 2340, y: 2180, label: 'Armory Interior' },
    { x: 420, y: 1500, label: 'West Highway' }
  ];

  return {
    width: MAP_WIDTH,
    height: MAP_HEIGHT,
    obstacles,
    zones,
    floors,
    bushes,
    trees,
    spawnPoints,
    waypoints,
    medkitSpawns
  };
}

module.exports = {
  MAP_WIDTH,
  MAP_HEIGHT,
  MEDKIT_CONFIG,
  generateBattlefield
};
