/**
 * Spatial grid collision detection, circle-vs-AABB resolution,
 * segment-vs-AABB bullet intersection, and line-of-sight raycasting.
 */

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

function distancePointToSegment(px, py, x1, y1, x2, y2) {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const lenSq = dx * dx + dy * dy;

  if (lenSq === 0) {
    return Math.hypot(px - x1, py - y1);
  }

  const t = clamp(((px - x1) * dx + (py - y1) * dy) / lenSq, 0, 1);
  const projX = x1 + t * dx;
  const projY = y1 + t * dy;
  return Math.hypot(px - projX, py - projY);
}

/**
 * Liang-Barsky line segment vs AABB intersection test.
 * Returns { hit: true, t, x, y } for earliest impact along [0, 1], or null.
 */
function segmentIntersectsRect(x1, y1, x2, y2, rect) {
  const dx = x2 - x1;
  const dy = y2 - y1;

  let t0 = 0;
  let t1 = 1;

  const p = [-dx, dx, -dy, dy];
  const q = [
    x1 - rect.x,
    rect.x + rect.w - x1,
    y1 - rect.y,
    rect.y + rect.h - y1
  ];

  for (let i = 0; i < 4; i++) {
    if (p[i] === 0) {
      if (q[i] < 0) return null;
    } else {
      const r = q[i] / p[i];
      if (p[i] < 0) {
        if (r > t1) return null;
        if (r > t0) t0 = r;
      } else {
        if (r < t0) return null;
        if (r < t1) t1 = r;
      }
    }
  }

  if (t0 > t1) return null;

  return {
    hit: true,
    t: t0,
    x: x1 + t0 * dx,
    y: y1 + t0 * dy
  };
}

class SpatialCollisionWorld {
  constructor(map, cellSize = 200) {
    this.map = map;
    this.width = map.width;
    this.height = map.height;
    this.cellSize = cellSize;
    this.cols = Math.ceil(this.width / cellSize);
    this.rows = Math.ceil(this.height / cellSize);
    this.grid = new Array(this.cols * this.rows);

    for (let i = 0; i < this.grid.length; i++) {
      this.grid[i] = [];
    }

    for (const obs of map.obstacles) {
      this.insertObstacle(obs);
    }
  }

  insertObstacle(obs) {
    const minCol = clamp(Math.floor(obs.x / this.cellSize), 0, this.cols - 1);
    const maxCol = clamp(Math.floor((obs.x + obs.w) / this.cellSize), 0, this.cols - 1);
    const minRow = clamp(Math.floor(obs.y / this.cellSize), 0, this.rows - 1);
    const maxRow = clamp(Math.floor((obs.y + obs.h) / this.cellSize), 0, this.rows - 1);

    for (let r = minRow; r <= maxRow; r++) {
      for (let c = minCol; c <= maxCol; c++) {
        this.grid[r * this.cols + c].push(obs);
      }
    }
  }

  /**
   * Returns deduplicated obstacles overlapping the bounding rectangle.
   */
  queryObstacles(minX, minY, maxX, maxY) {
    const minCol = clamp(Math.floor(minX / this.cellSize), 0, this.cols - 1);
    const maxCol = clamp(Math.floor(maxX / this.cellSize), 0, this.cols - 1);
    const minRow = clamp(Math.floor(minY / this.cellSize), 0, this.rows - 1);
    const maxRow = clamp(Math.floor(maxY / this.cellSize), 0, this.rows - 1);

    const results = [];
    const seen = new Set();

    for (let r = minRow; r <= maxRow; r++) {
      for (let c = minCol; c <= maxCol; c++) {
        const cell = this.grid[r * this.cols + c];
        for (let i = 0; i < cell.length; i++) {
          const obs = cell[i];
          if (!seen.has(obs.id)) {
            seen.add(obs.id);
            results.push(obs);
          }
        }
      }
    }

    return results;
  }

  /**
   * Resolves circle position against map boundaries and nearby solid obstacles.
   * Performs 2 relaxation passes for smooth corner sliding.
   */
  resolveCirclePosition(x, y, radius) {
    let px = clamp(x, radius, this.width - radius);
    let py = clamp(y, radius, this.height - radius);

    const nearby = this.queryObstacles(
      px - radius - 16,
      py - radius - 16,
      px + radius + 16,
      py + radius + 16
    );

    for (let pass = 0; pass < 2; pass++) {
      for (let i = 0; i < nearby.length; i++) {
        const obs = nearby[i];
        const closestX = clamp(px, obs.x, obs.x + obs.w);
        const closestY = clamp(py, obs.y, obs.y + obs.h);

        const dx = px - closestX;
        const dy = py - closestY;
        const distSq = dx * dx + dy * dy;

        if (distSq < radius * radius) {
          const dist = Math.sqrt(distSq);
          if (dist > 0.0001) {
            const overlap = radius - dist;
            px += (dx / dist) * overlap;
            py += (dy / dist) * overlap;
          } else {
            // Center lies inside rectangle: push out toward nearest edge
            const leftPen = px - obs.x;
            const rightPen = obs.x + obs.w - px;
            const topPen = py - obs.y;
            const bottomPen = obs.y + obs.h - py;
            const minPen = Math.min(leftPen, rightPen, topPen, bottomPen);

            if (minPen === leftPen) px = obs.x - radius;
            else if (minPen === rightPen) px = obs.x + obs.w + radius;
            else if (minPen === topPen) py = obs.y - radius;
            else py = obs.y + obs.h + radius;
          }
        }
      }

      px = clamp(px, radius, this.width - radius);
      py = clamp(py, radius, this.height - radius);
    }

    return { x: px, y: py };
  }

  /**
   * Checks if a point with given radius overlaps any solid obstacle.
   */
  isBlocked(x, y, radius) {
    if (x < radius || x > this.width - radius || y < radius || y > this.height - radius) {
      return true;
    }

    const nearby = this.queryObstacles(x - radius, y - radius, x + radius, y + radius);
    for (let i = 0; i < nearby.length; i++) {
      const obs = nearby[i];
      const closestX = clamp(x, obs.x, obs.x + obs.w);
      const closestY = clamp(y, obs.y, obs.y + obs.h);
      const dx = x - closestX;
      const dy = y - closestY;
      if (dx * dx + dy * dy < radius * radius) {
        return true;
      }
    }
    return false;
  }

  /**
   * Finds nearest obstacle hit along segment (x1, y1)->(x2, y2).
   * @param {boolean} sightOnly - When true, ignores obstacles with blocksSight=false.
   */
  raycastObstacles(x1, y1, x2, y2, sightOnly = false) {
    const minX = Math.min(x1, x2);
    const maxX = Math.max(x1, x2);
    const minY = Math.min(y1, y2);
    const maxY = Math.max(y1, y2);

    const candidates = this.queryObstacles(minX, minY, maxX, maxY);
    let earliest = null;

    for (let i = 0; i < candidates.length; i++) {
      const obs = candidates[i];
      if (sightOnly && !obs.blocksSight) continue;
      if (!sightOnly && !obs.blocksBullets) continue;

      const hit = segmentIntersectsRect(x1, y1, x2, y2, obs);
      if (hit && (!earliest || hit.t < earliest.t)) {
        earliest = { ...hit, obstacle: obs };
      }
    }

    return earliest;
  }

  /**
   * Returns true if target (x2, y2) is visible from (x1, y1) without solid sight blockers.
   */
  hasLineOfSight(x1, y1, x2, y2) {
    return this.raycastObstacles(x1, y1, x2, y2, true) === null;
  }
}

module.exports = {
  clamp,
  distancePointToSegment,
  segmentIntersectsRect,
  SpatialCollisionWorld
};
