/**
 * Grid-based A* pathfinding for tactical AI navigation around buildings, walls, and props.
 */

const { clamp } = require('./collision');

class MinHeap {
  constructor() {
    this.items = [];
  }

  get size() {
    return this.items.length;
  }

  push(node) {
    this.items.push(node);
    this.bubbleUp(this.items.length - 1);
  }

  pop() {
    const top = this.items[0];
    const end = this.items.pop();
    if (this.items.length > 0) {
      this.items[0] = end;
      this.sinkDown(0);
    }
    return top;
  }

  bubbleUp(idx) {
    const item = this.items[idx];
    while (idx > 0) {
      const parentIdx = (idx - 1) >> 1;
      const parent = this.items[parentIdx];
      if (item.f >= parent.f) break;
      this.items[parentIdx] = item;
      this.items[idx] = parent;
      idx = parentIdx;
    }
  }

  sinkDown(idx) {
    const length = this.items.length;
    const item = this.items[idx];
    while (true) {
      const leftIdx = (idx << 1) + 1;
      const rightIdx = leftIdx + 1;
      let swapIdx = -1;

      if (leftIdx < length && this.items[leftIdx].f < item.f) {
        swapIdx = leftIdx;
      }
      if (
        rightIdx < length &&
        this.items[rightIdx].f < (swapIdx === -1 ? item.f : this.items[leftIdx].f)
      ) {
        swapIdx = rightIdx;
      }
      if (swapIdx === -1) break;

      this.items[idx] = this.items[swapIdx];
      this.items[swapIdx] = item;
      idx = swapIdx;
    }
  }
}

class NavGrid {
  constructor(collisionWorld, cellSize = 60, agentRadius = 22) {
    this.world = collisionWorld;
    this.cellSize = cellSize;
    this.cols = Math.floor(collisionWorld.width / cellSize);
    this.rows = Math.floor(collisionWorld.height / cellSize);
    this.walkable = new Uint8Array(this.cols * this.rows);

    for (let r = 0; r < this.rows; r++) {
      for (let c = 0; c < this.cols; c++) {
        const cx = (c + 0.5) * cellSize;
        const cy = (r + 0.5) * cellSize;
        this.walkable[r * this.cols + c] = collisionWorld.isBlocked(cx, cy, agentRadius) ? 0 : 1;
      }
    }
  }

  toCell(x, y) {
    return {
      col: clamp(Math.floor(x / this.cellSize), 0, this.cols - 1),
      row: clamp(Math.floor(y / this.cellSize), 0, this.rows - 1)
    };
  }

  toWorld(col, row) {
    return {
      x: (col + 0.5) * this.cellSize,
      y: (row + 0.5) * this.cellSize
    };
  }

  isCellWalkable(col, row) {
    if (col < 0 || col >= this.cols || row < 0 || row >= this.rows) return false;
    return this.walkable[row * this.cols + col] === 1;
  }

  findNearestWalkableCell(col, row) {
    if (this.isCellWalkable(col, row)) return { col, row };

    for (let radius = 1; radius <= 5; radius++) {
      for (let dr = -radius; dr <= radius; dr++) {
        for (let dc = -radius; dc <= radius; dc++) {
          if (Math.abs(dr) !== radius && Math.abs(dc) !== radius) continue;
          const nc = col + dc;
          const nr = row + dr;
          if (this.isCellWalkable(nc, nr)) {
            return { col: nc, row: nr };
          }
        }
      }
    }
    return null;
  }

  /**
   * Computes an obstacle-avoiding world path from (startX, startY) to (goalX, goalY).
   */
  findPath(startX, startY, goalX, goalY, maxExpansions = 650) {
    const startRaw = this.toCell(startX, startY);
    const goalRaw = this.toCell(goalX, goalY);

    const start = this.findNearestWalkableCell(startRaw.col, startRaw.row);
    const goal = this.findNearestWalkableCell(goalRaw.col, goalRaw.row);
    if (!start || !goal) return [{ x: goalX, y: goalY }];

    if (start.col === goal.col && start.row === goal.row) {
      return [{ x: goalX, y: goalY }];
    }

    const total = this.cols * this.rows;
    const gScore = new Float32Array(total);
    gScore.fill(Infinity);
    const cameFrom = new Int32Array(total);
    cameFrom.fill(-1);
    const closed = new Uint8Array(total);

    const startIdx = start.row * this.cols + start.col;
    const goalIdx = goal.row * this.cols + goal.col;

    gScore[startIdx] = 0;
    const open = new MinHeap();
    open.push({
      idx: startIdx,
      col: start.col,
      row: start.row,
      f: Math.hypot(goal.col - start.col, goal.row - start.row)
    });

    const dirs = [
      [1, 0, 1], [-1, 0, 1], [0, 1, 1], [0, -1, 1],
      [1, 1, 1.414], [1, -1, 1.414], [-1, 1, 1.414], [-1, -1, 1.414]
    ];

    let expansions = 0;
    let bestIdx = startIdx;
    let bestH = Infinity;

    while (open.size > 0 && expansions < maxExpansions) {
      const current = open.pop();
      if (closed[current.idx]) continue;
      closed[current.idx] = 1;
      expansions++;

      if (current.idx === goalIdx) {
        bestIdx = goalIdx;
        break;
      }

      const curH = Math.hypot(goal.col - current.col, goal.row - current.row);
      if (curH < bestH) {
        bestH = curH;
        bestIdx = current.idx;
      }

      for (let d = 0; d < dirs.length; d++) {
        const [dc, dr, cost] = dirs[d];
        const nc = current.col + dc;
        const nr = current.row + dr;
        if (!this.isCellWalkable(nc, nr)) continue;

        // Prevent corner-cutting around solid walls
        if (dc !== 0 && dr !== 0) {
          if (!this.isCellWalkable(current.col + dc, current.row) || !this.isCellWalkable(current.col, current.row + dr)) {
            continue;
          }
        }

        const nIdx = nr * this.cols + nc;
        if (closed[nIdx]) continue;

        const tentativeG = gScore[current.idx] + cost;
        if (tentativeG < gScore[nIdx]) {
          cameFrom[nIdx] = current.idx;
          gScore[nIdx] = tentativeG;
          const h = Math.hypot(goal.col - nc, goal.row - nr);
          open.push({ idx: nIdx, col: nc, row: nr, f: tentativeG + h });
        }
      }
    }

    const rawPoints = [];
    let trace = bestIdx;
    while (trace !== -1 && trace !== startIdx) {
      const c = trace % this.cols;
      const r = Math.floor(trace / this.cols);
      rawPoints.push(this.toWorld(c, r));
      trace = cameFrom[trace];
    }
    rawPoints.reverse();

    if (bestIdx === goalIdx && !this.world.isBlocked(goalX, goalY, 18)) {
      if (rawPoints.length > 0) {
        rawPoints[rawPoints.length - 1] = { x: goalX, y: goalY };
      } else {
        rawPoints.push({ x: goalX, y: goalY });
      }
    }

    // Simplify collinear points for smoother movement
    if (rawPoints.length <= 2) return rawPoints;
    const simplified = [rawPoints[0]];
    for (let i = 1; i < rawPoints.length - 1; i++) {
      const prev = simplified[simplified.length - 1];
      const curr = rawPoints[i];
      const next = rawPoints[i + 1];
      const dx1 = Math.sign(curr.x - prev.x);
      const dy1 = Math.sign(curr.y - prev.y);
      const dx2 = Math.sign(next.x - curr.x);
      const dy2 = Math.sign(next.y - curr.y);
      if (dx1 !== dx2 || dy1 !== dy2) {
        simplified.push(curr);
      }
    }
    simplified.push(rawPoints[rawPoints.length - 1]);
    return simplified;
  }
}

module.exports = {
  NavGrid
};
