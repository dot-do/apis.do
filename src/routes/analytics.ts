/**
 * Analytics Routes
 *
 * API call events, governance rules, and insights
 */

import { Hono } from 'hono'
import type { GovernanceRule } from '../types/index.js'

interface Env {
  DB: D1Database
  CACHE: KVNamespace
  ANALYTICS: AnalyticsEngineDataset
}

interface Variables {
  userId?: string
}

type AnalyticsEnv = { Bindings: Env; Variables: Variables }

const analytics = new Hono<AnalyticsEnv>()

// =============================================================================
// Event Ingestion
// =============================================================================

/**
 * POST /analytics/events
 * Record an API call event
 */
analytics.post('/events', async (c) => {
  const body = await c.req.json<{
    apiId: string
    keyId?: string
    userId?: string
    method: string
    path: string
    statusCode: number
    latencyMs: number
    bodySize?: number
    responseSize?: number
    ip?: string
    userAgent?: string
    country?: string
    meteredUsage?: Record<string, number>
  }>()

  const now = new Date().toISOString()

  // Write to Analytics Engine (high-volume, columnar storage)
  c.env.ANALYTICS.writeDataPoint({
    blobs: [
      body.apiId,
      body.keyId || '',
      body.userId || '',
      body.method,
      body.path,
      body.ip || '',
      body.userAgent || '',
      body.country || '',
    ],
    doubles: [
      body.statusCode,
      body.latencyMs,
      body.bodySize || 0,
      body.responseSize || 0,
    ],
    indexes: [body.apiId],
  })

  // Check governance rules
  await checkGovernanceRules(c.env.DB, body)

  return c.json({
    api: { name: 'apis.do', version: '0.1.0' },
    data: { recorded: true, timestamp: now },
  })
})

// =============================================================================
// Analytics Queries
// =============================================================================

/**
 * GET /analytics/summary
 * Get summary analytics for an API
 */
analytics.get('/summary', async (c) => {
  const apiId = c.req.query('apiId')
  const period = c.req.query('period') || '24h' // 1h, 24h, 7d, 30d

  if (!apiId) {
    return c.json({ error: { code: 'MISSING_API_ID', message: 'apiId query parameter required' } }, 400)
  }

  // For now, return mock data. In production, query Analytics Engine.
  // Analytics Engine requires SQL API which has specific syntax.
  const summary = {
    apiId,
    period,
    requests: {
      total: 0,
      successful: 0,
      failed: 0,
      errorRate: 0,
    },
    latency: {
      p50: 0,
      p95: 0,
      p99: 0,
      avg: 0,
    },
    topEndpoints: [] as { path: string; method: string; count: number }[],
    topErrors: [] as { statusCode: number; count: number; path: string }[],
    topUsers: [] as { userId: string; count: number }[],
  }

  return c.json({
    api: { name: 'apis.do', version: '0.1.0' },
    data: summary,
    meta: {
      note: 'Analytics Engine integration pending. This returns placeholder data.',
    },
  })
})

/**
 * GET /analytics/timeseries
 * Get time series data for an API
 */
analytics.get('/timeseries', async (c) => {
  const apiId = c.req.query('apiId')
  const metric = c.req.query('metric') || 'requests' // requests, latency, errors
  const period = c.req.query('period') || '24h'
  const interval = c.req.query('interval') || 'hour' // minute, hour, day

  if (!apiId) {
    return c.json({ error: { code: 'MISSING_API_ID', message: 'apiId query parameter required' } }, 400)
  }

  // Return empty series for now
  return c.json({
    api: { name: 'apis.do', version: '0.1.0' },
    data: {
      apiId,
      metric,
      period,
      interval,
      series: [] as { timestamp: string; value: number }[],
    },
    meta: {
      note: 'Analytics Engine integration pending.',
    },
  })
})

// =============================================================================
// Governance Rules
// =============================================================================

/**
 * GET /analytics/rules
 * List governance rules for an API
 */
analytics.get('/rules', async (c) => {
  const apiId = c.req.query('apiId')

  if (!apiId) {
    return c.json({ error: { code: 'MISSING_API_ID', message: 'apiId query parameter required' } }, 400)
  }

  const result = await c.env.DB
    .prepare(`SELECT * FROM governance_rules WHERE api_id = ? ORDER BY created_at DESC`)
    .bind(apiId)
    .all()

  const rules = result.results?.map(parseRuleRow) || []

  return c.json({
    api: { name: 'apis.do', version: '0.1.0' },
    data: rules,
  })
})

/**
 * POST /analytics/rules
 * Create a governance rule
 */
analytics.post('/rules', async (c) => {
  const body = await c.req.json<Omit<GovernanceRule, 'id' | 'createdAt'>>()

  const id = `rule_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`
  const now = new Date().toISOString()

  await c.env.DB
    .prepare(`
      INSERT INTO governance_rules (id, api_id, name, description, enabled, trigger_config, action_config, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `)
    .bind(
      id,
      body.apiId,
      body.name,
      body.description || null,
      body.enabled ? 1 : 0,
      JSON.stringify(body.trigger),
      JSON.stringify(body.action),
      now
    )
    .run()

  return c.json({
    api: { name: 'apis.do', version: '0.1.0' },
    data: { id, ...body, createdAt: now },
  }, 201)
})

/**
 * PUT /analytics/rules/:id
 * Update a governance rule
 */
analytics.put('/rules/:id', async (c) => {
  const ruleId = c.req.param('id')
  const body = await c.req.json<Partial<Omit<GovernanceRule, 'id' | 'createdAt'>>>()

  const existing = await c.env.DB
    .prepare(`SELECT * FROM governance_rules WHERE id = ?`)
    .bind(ruleId)
    .first()

  if (!existing) {
    return c.json({ error: { code: 'NOT_FOUND', message: 'Rule not found' } }, 404)
  }

  await c.env.DB
    .prepare(`
      UPDATE governance_rules
      SET name = ?, description = ?, enabled = ?, trigger_config = ?, action_config = ?
      WHERE id = ?
    `)
    .bind(
      body.name ?? existing.name,
      body.description ?? existing.description,
      body.enabled !== undefined ? (body.enabled ? 1 : 0) : existing.enabled,
      body.trigger ? JSON.stringify(body.trigger) : existing.trigger_config,
      body.action ? JSON.stringify(body.action) : existing.action_config,
      ruleId
    )
    .run()

  return c.json({
    api: { name: 'apis.do', version: '0.1.0' },
    data: { updated: true, id: ruleId },
  })
})

/**
 * DELETE /analytics/rules/:id
 * Delete a governance rule
 */
analytics.delete('/rules/:id', async (c) => {
  const ruleId = c.req.param('id')

  const result = await c.env.DB
    .prepare(`DELETE FROM governance_rules WHERE id = ?`)
    .bind(ruleId)
    .run()

  if (result.meta.changes === 0) {
    return c.json({ error: { code: 'NOT_FOUND', message: 'Rule not found' } }, 404)
  }

  return c.json({
    api: { name: 'apis.do', version: '0.1.0' },
    data: { deleted: true, id: ruleId },
  })
})

// =============================================================================
// Helpers
// =============================================================================

function parseRuleRow(row: Record<string, unknown>): GovernanceRule {
  return {
    id: row.id as string,
    apiId: row.api_id as string,
    name: row.name as string,
    description: row.description as string | undefined,
    enabled: row.enabled === 1,
    trigger: JSON.parse(row.trigger_config as string),
    action: JSON.parse(row.action_config as string),
    createdAt: row.created_at as string,
  }
}

async function checkGovernanceRules(
  db: D1Database,
  event: {
    apiId: string
    method: string
    path: string
    statusCode: number
    latencyMs: number
    keyId?: string
    userId?: string
  }
): Promise<void> {
  // Get enabled rules for this API
  const result = await db
    .prepare(`SELECT * FROM governance_rules WHERE api_id = ? AND enabled = 1`)
    .bind(event.apiId)
    .all()

  for (const row of result.results || []) {
    const rule = parseRuleRow(row)

    // Check if trigger conditions match
    const triggerMatches = evaluateTrigger(rule.trigger, event)

    if (triggerMatches) {
      // Execute action
      await executeAction(rule.action, rule, event)
    }
  }
}

function evaluateTrigger(
  trigger: GovernanceRule['trigger'],
  event: Record<string, unknown>
): boolean {
  // Simple condition evaluation
  for (const condition of trigger.conditions) {
    const value = event[condition.field]

    switch (condition.operator) {
      case 'eq':
        if (value !== condition.value) return false
        break
      case 'ne':
        if (value === condition.value) return false
        break
      case 'gt':
        if (typeof value !== 'number' || value <= (condition.value as number)) return false
        break
      case 'gte':
        if (typeof value !== 'number' || value < (condition.value as number)) return false
        break
      case 'lt':
        if (typeof value !== 'number' || value >= (condition.value as number)) return false
        break
      case 'lte':
        if (typeof value !== 'number' || value > (condition.value as number)) return false
        break
      case 'in':
        if (!Array.isArray(condition.value) || !condition.value.includes(value)) return false
        break
      case 'contains':
        if (typeof value !== 'string' || !value.includes(condition.value as string)) return false
        break
      case 'matches':
        if (typeof value !== 'string' || !new RegExp(condition.value as string).test(value)) return false
        break
    }
  }

  return true
}

async function executeAction(
  action: GovernanceRule['action'],
  rule: GovernanceRule,
  event: Record<string, unknown>
): Promise<void> {
  switch (action.type) {
    case 'alert':
      // Log alert (in production, send to alerting service)
      console.log(`[GOVERNANCE] Alert: Rule "${rule.name}" triggered`, { ruleId: rule.id, event })
      break

    case 'webhook':
      // Call webhook
      if (action.config?.url) {
        try {
          await fetch(action.config.url as string, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ rule, event, triggeredAt: new Date().toISOString() }),
          })
        } catch (e) {
          console.error(`[GOVERNANCE] Webhook failed for rule "${rule.name}"`, e)
        }
      }
      break

    case 'tag':
      // Add tag to the user/key (would require additional storage)
      console.log(`[GOVERNANCE] Tag: Rule "${rule.name}" would tag`, { tag: action.config?.tag, event })
      break

    case 'block':
    case 'throttle':
      // These would need to be implemented at the edge (middleware)
      console.log(`[GOVERNANCE] ${action.type}: Rule "${rule.name}" triggered`, { ruleId: rule.id })
      break
  }
}

export { analytics }
