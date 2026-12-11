/**
 * Optional OpenAI Strategic AI Service using the official OpenAI Node.js SDK
 * and Responses API with Strict Structured Outputs.
 *
 * Designed as a non-blocking, rate-limited, budgeted strategic layer on top of
 * local tactical bot AI. Always falls back silently to local AI when disabled,
 * unconfigured, rate-limited, offline, or on API error.
 */

const OpenAI = require('openai');

const VALID_ACTIONS = new Set([
  'PATROL',
  'SEARCH',
  'ENGAGE',
  'TAKE_COVER',
  'RETREAT',
  'RELOAD'
]);

const STRATEGY_SCHEMA = {
  type: 'object',
  properties: {
    decisions: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          botId: { type: 'string' },
          action: {
            type: 'string',
            enum: ['PATROL', 'SEARCH', 'ENGAGE', 'TAKE_COVER', 'RETREAT', 'RELOAD']
          },
          targetId: { type: ['string', 'null'] },
          waypointIndex: { type: ['integer', 'null'] }
        },
        required: ['botId', 'action', 'targetId', 'waypointIndex'],
        additionalProperties: false
      }
    }
  },
  required: ['decisions'],
  additionalProperties: false
};

class StrategicAIService {
  constructor(options = {}) {
    const apiKey = options.apiKey !== undefined ? options.apiKey : (process.env.OPENAI_API_KEY || '').trim();
    this.enabled = options.enabled !== undefined
      ? Boolean(options.enabled)
      : String(process.env.AI_ENABLED || 'false').toLowerCase() === 'true';

    this.model = options.model || (process.env.OPENAI_MODEL || '').trim() || 'gpt-4o-mini';
    this.decisionIntervalMs = Math.max(
      8000,
      Number(options.decisionIntervalMs || process.env.AI_DECISION_INTERVAL_MS) || 12000
    );
    this.requestTimeoutMs = Math.max(
      2000,
      Number(options.requestTimeoutMs || process.env.AI_REQUEST_TIMEOUT_MS) || 6000
    );
    this.maxRequestsPerMatch = Math.max(
      1,
      Number(options.maxRequestsPerMatch || process.env.AI_MAX_REQUESTS_PER_MATCH) || 30
    );

    this.client = options.clientOverride || (this.enabled && apiKey ? new OpenAI({ apiKey, timeout: this.requestTimeoutMs }) : null);
    this.inFlight = false;
    this.requestsUsed = 0;
    this.lastRequestAt = 0;
    this.backoffUntil = 0;
    this.cache = new Map();
  }

  resetMatchBudget() {
    this.requestsUsed = 0;
    this.lastRequestAt = 0;
    this.backoffUntil = 0;
    this.inFlight = false;
    this.cache.clear();
  }

  isActive() {
    return Boolean(this.enabled && this.client);
  }

  canRequestNow(now) {
    if (!this.isActive()) return false;
    if (this.inFlight) return false;
    if (this.requestsUsed >= this.maxRequestsPerMatch) return false;
    if (now < this.backoffUntil) return false;
    if (now - this.lastRequestAt < this.decisionIntervalMs) return false;
    return true;
  }

  buildCacheKey(botSnapshots) {
    return botSnapshots
      .map((b) => {
        const hpBucket = Math.floor(b.health / 25);
        const ammoBucket = b.ammo > 10 ? 2 : b.ammo > 0 ? 1 : 0;
        const enemyCount = b.visibleEnemies.length;
        return `${b.botId}:${hpBucket}:${ammoBucket}:${enemyCount}:${b.state}`;
      })
      .join('|');
  }

  /**
   * Validates raw structured decisions returned by OpenAI against known bots,
   * visible targets, and valid map waypoint bounds.
   */
  validateDecisions(rawObject, botSnapshots, waypointCount) {
    if (!rawObject || typeof rawObject !== 'object' || !Array.isArray(rawObject.decisions)) {
      return [];
    }

    const botMap = new Map(botSnapshots.map((b) => [b.botId, b]));
    const validated = [];

    for (const item of rawObject.decisions) {
      if (!item || typeof item !== 'object') continue;
      if (typeof item.botId !== 'string' || !botMap.has(item.botId)) continue;
      if (typeof item.action !== 'string' || !VALID_ACTIONS.has(item.action)) continue;

      const snapshot = botMap.get(item.botId);
      let safeTargetId = null;
      if (typeof item.targetId === 'string') {
        const isVisibleEnemy = snapshot.visibleEnemies.some((e) => e.id === item.targetId);
        if (isVisibleEnemy) {
          safeTargetId = item.targetId;
        }
      }

      let safeWaypointIndex = null;
      if (Number.isInteger(item.waypointIndex) && item.waypointIndex >= 0 && item.waypointIndex < waypointCount) {
        safeWaypointIndex = item.waypointIndex;
      }

      validated.push({
        botId: item.botId,
        action: item.action,
        targetId: safeTargetId,
        waypointIndex: safeWaypointIndex
      });
    }

    return validated;
  }

  /**
   * Requests batched high-level tactical decisions for active bots.
   * Non-blocking and safe: returns [] on any failure or disabled state.
   */
  async requestBatchStrategy({ botSnapshots, waypoints, recentEvents, now }) {
    if (!Array.isArray(botSnapshots) || botSnapshots.length === 0) return [];

    const cacheKey = this.buildCacheKey(botSnapshots);
    const cached = this.cache.get(cacheKey);
    if (cached && now - cached.timestamp < this.decisionIntervalMs) {
      return cached.decisions;
    }

    if (!this.canRequestNow(now)) {
      return [];
    }

    this.inFlight = true;
    this.lastRequestAt = now;
    this.requestsUsed += 1;

    const controller = new AbortController();
    const timeoutHandle = setTimeout(() => controller.abort(), this.requestTimeoutMs);

    try {
      const compactWaypoints = waypoints.map((wp, idx) => ({
        index: idx,
        name: wp.name,
        x: wp.x,
        y: wp.y
      }));

      const promptPayload = {
        bots: botSnapshots,
        availableDestinations: compactWaypoints,
        recentCombatEvents: (recentEvents || []).slice(0, 6)
      };

      const response = await this.client.responses.create(
        {
          model: this.model,
          instructions:
            'You are a tactical squad strategist for 2D top-down combat bots. ' +
            'For each bot in the input list, choose the best high-level action ' +
            '(PATROL, SEARCH, ENGAGE, TAKE_COVER, RETREAT, RELOAD), an optional visible targetId, ' +
            'and an optional destination waypointIndex. Prioritize survival when health or ammo is low.',
          input: JSON.stringify(promptPayload),
          max_output_tokens: 450,
          text: {
            format: {
              type: 'json_schema',
              name: 'battlezone_bot_strategy',
              strict: true,
              schema: STRATEGY_SCHEMA
            }
          }
        },
        {
          signal: controller.signal,
          timeout: this.requestTimeoutMs
        }
      );

      const rawText = response && typeof response.output_text === 'string' ? response.output_text : '';
      if (!rawText) return [];

      const parsed = JSON.parse(rawText);
      const valid = this.validateDecisions(parsed, botSnapshots, waypoints.length);

      this.cache.set(cacheKey, { timestamp: now, decisions: valid });
      if (this.cache.size > 24) {
        const oldestKey = this.cache.keys().next().value;
        this.cache.delete(oldestKey);
      }

      return valid;
    } catch (err) {
      const status = err && (err.status || (err.response && err.response.status));
      if (status === 429) {
        // Back off for 30s if OpenAI rate-limits
        this.backoffUntil = Date.now() + 30000;
      } else {
        this.backoffUntil = Date.now() + 15000;
      }
      return [];
    } finally {
      clearTimeout(timeoutHandle);
      this.inFlight = false;
    }
  }
}

module.exports = {
  VALID_ACTIONS,
  STRATEGY_SCHEMA,
  StrategicAIService
};
