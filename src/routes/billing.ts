/**
 * Billing & Monetization Routes
 *
 * Plans, subscriptions, meters, and usage tracking (Moesif-inspired)
 */

import { Hono } from 'hono'
import type { Plan, BillingMeter } from '../types/index.js'

interface Env {
  DB: D1Database
  CACHE: KVNamespace
  ANALYTICS: AnalyticsEngineDataset
}

interface Variables {
  userId?: string
}

type BillingEnv = { Bindings: Env; Variables: Variables }

const billing = new Hono<BillingEnv>()

// =============================================================================
// Plans
// =============================================================================

/**
 * GET /billing/plans
 * List plans for an API
 */
billing.get('/plans', async (c) => {
  const apiId = c.req.query('apiId')

  if (!apiId) {
    return c.json({ error: { code: 'MISSING_API_ID', message: 'apiId query parameter required' } }, 400)
  }

  const result = await c.env.DB
    .prepare(`SELECT * FROM plans WHERE api_id = ? ORDER BY sort_order ASC, price ASC`)
    .bind(apiId)
    .all()

  const plans = result.results?.map(parsePlanRow) || []

  return c.json({
    api: { name: 'apis.do', version: '0.1.0' },
    data: plans,
  })
})

/**
 * POST /billing/plans
 * Create a new plan
 */
billing.post('/plans', async (c) => {
  const body = await c.req.json<Omit<Plan, 'id' | 'createdAt'>>()

  const id = `plan_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`
  const now = new Date().toISOString()

  await c.env.DB
    .prepare(`
      INSERT INTO plans (id, api_id, name, slug, description, type, price, currency, interval_period, included_usage, overage, rate_limit, features, highlighted, sort_order, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `)
    .bind(
      id,
      body.apiId,
      body.name,
      body.slug,
      body.description || null,
      body.type,
      body.price ?? null,
      body.currency || 'usd',
      body.interval || null,
      body.includedUsage ? JSON.stringify(body.includedUsage) : null,
      body.overage ? JSON.stringify(body.overage) : null,
      body.rateLimit ? JSON.stringify(body.rateLimit) : null,
      JSON.stringify(body.features || []),
      body.highlighted ? 1 : 0,
      body.sortOrder || 0,
      now
    )
    .run()

  return c.json({
    api: { name: 'apis.do', version: '0.1.0' },
    data: { id, ...body, createdAt: now },
  }, 201)
})

/**
 * GET /billing/plans/:id
 * Get a specific plan
 */
billing.get('/plans/:id', async (c) => {
  const planId = c.req.param('id')

  const result = await c.env.DB
    .prepare(`SELECT * FROM plans WHERE id = ?`)
    .bind(planId)
    .first()

  if (!result) {
    return c.json({ error: { code: 'NOT_FOUND', message: 'Plan not found' } }, 404)
  }

  return c.json({
    api: { name: 'apis.do', version: '0.1.0' },
    data: parsePlanRow(result),
  })
})

// =============================================================================
// Subscriptions
// =============================================================================

/**
 * POST /billing/subscriptions
 * Subscribe to a plan
 */
billing.post('/subscriptions', async (c) => {
  const userId = c.get('userId') || 'anonymous'
  const body = await c.req.json<{
    apiId: string
    planId: string
  }>()

  // Verify plan exists
  const plan = await c.env.DB
    .prepare(`SELECT * FROM plans WHERE id = ? AND api_id = ?`)
    .bind(body.planId, body.apiId)
    .first()

  if (!plan) {
    return c.json({ error: { code: 'PLAN_NOT_FOUND', message: 'Plan not found' } }, 404)
  }

  // Check for existing subscription
  const existing = await c.env.DB
    .prepare(`SELECT * FROM subscriptions WHERE api_id = ? AND subscriber_id = ? AND status = 'active'`)
    .bind(body.apiId, userId)
    .first()

  if (existing) {
    return c.json({ error: { code: 'ALREADY_SUBSCRIBED', message: 'Already subscribed to this API' } }, 400)
  }

  const id = `sub_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`
  const now = new Date()
  const periodEnd = new Date(now)
  periodEnd.setMonth(periodEnd.getMonth() + 1)

  await c.env.DB
    .prepare(`
      INSERT INTO subscriptions (id, api_id, plan_id, subscriber_id, subscriber_type, status, current_period_start, current_period_end, usage, credits, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `)
    .bind(
      id,
      body.apiId,
      body.planId,
      userId,
      'user',
      'active',
      now.toISOString(),
      periodEnd.toISOString(),
      '{}',
      0,
      now.toISOString()
    )
    .run()

  return c.json({
    api: { name: 'apis.do', version: '0.1.0' },
    data: {
      id,
      apiId: body.apiId,
      planId: body.planId,
      subscriberId: userId,
      status: 'active',
      currentPeriodStart: now.toISOString(),
      currentPeriodEnd: periodEnd.toISOString(),
      createdAt: now.toISOString(),
    },
  }, 201)
})

/**
 * GET /billing/subscriptions
 * List user's subscriptions
 */
billing.get('/subscriptions', async (c) => {
  const userId = c.get('userId') || 'anonymous'
  const apiId = c.req.query('apiId')

  let query = `SELECT s.*, p.name as plan_name, p.type as plan_type FROM subscriptions s JOIN plans p ON s.plan_id = p.id WHERE s.subscriber_id = ?`
  const params: unknown[] = [userId]

  if (apiId) {
    query += ` AND s.api_id = ?`
    params.push(apiId)
  }

  const result = await c.env.DB.prepare(query).bind(...params).all()

  const subscriptions = result.results?.map((r) => ({
    id: r.id,
    apiId: r.api_id,
    planId: r.plan_id,
    planName: r.plan_name,
    planType: r.plan_type,
    status: r.status,
    currentPeriodStart: r.current_period_start,
    currentPeriodEnd: r.current_period_end,
    usage: JSON.parse(r.usage as string || '{}'),
    credits: r.credits,
    createdAt: r.created_at,
  })) || []

  return c.json({
    api: { name: 'apis.do', version: '0.1.0' },
    data: subscriptions,
  })
})

/**
 * DELETE /billing/subscriptions/:id
 * Cancel a subscription
 */
billing.delete('/subscriptions/:id', async (c) => {
  const userId = c.get('userId') || 'anonymous'
  const subId = c.req.param('id')
  const now = new Date().toISOString()

  const result = await c.env.DB
    .prepare(`UPDATE subscriptions SET status = 'canceled', canceled_at = ? WHERE id = ? AND subscriber_id = ?`)
    .bind(now, subId, userId)
    .run()

  if (result.meta.changes === 0) {
    return c.json({ error: { code: 'NOT_FOUND', message: 'Subscription not found' } }, 404)
  }

  return c.json({
    api: { name: 'apis.do', version: '0.1.0' },
    data: { canceled: true, id: subId },
  })
})

// =============================================================================
// Billing Meters
// =============================================================================

/**
 * GET /billing/meters
 * List meters for an API
 */
billing.get('/meters', async (c) => {
  const apiId = c.req.query('apiId')

  if (!apiId) {
    return c.json({ error: { code: 'MISSING_API_ID', message: 'apiId query parameter required' } }, 400)
  }

  const result = await c.env.DB
    .prepare(`SELECT * FROM billing_meters WHERE api_id = ?`)
    .bind(apiId)
    .all()

  const meters = result.results?.map(parseMeterRow) || []

  return c.json({
    api: { name: 'apis.do', version: '0.1.0' },
    data: meters,
  })
})

/**
 * POST /billing/meters
 * Create a billing meter
 */
billing.post('/meters', async (c) => {
  const body = await c.req.json<Omit<BillingMeter, 'id' | 'createdAt'>>()

  const id = `meter_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`
  const now = new Date().toISOString()

  await c.env.DB
    .prepare(`
      INSERT INTO billing_meters (id, api_id, name, slug, description, event, aggregation, value_field, filters, reset_period, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `)
    .bind(
      id,
      body.apiId,
      body.name,
      body.slug,
      body.description || null,
      body.event,
      body.aggregation,
      body.valueField || null,
      body.filters ? JSON.stringify(body.filters) : null,
      body.resetPeriod || 'month',
      now
    )
    .run()

  return c.json({
    api: { name: 'apis.do', version: '0.1.0' },
    data: { id, ...body, createdAt: now },
  }, 201)
})

// =============================================================================
// Usage Tracking
// =============================================================================

/**
 * POST /billing/usage
 * Record usage event
 */
billing.post('/usage', async (c) => {
  const body = await c.req.json<{
    apiId: string
    meterId: string
    subscriberId: string
    value: number
    timestamp?: string
  }>()

  const now = new Date().toISOString()

  // Update subscription usage
  const sub = await c.env.DB
    .prepare(`SELECT * FROM subscriptions WHERE api_id = ? AND subscriber_id = ? AND status = 'active'`)
    .bind(body.apiId, body.subscriberId)
    .first()

  if (sub) {
    const usage = JSON.parse(sub.usage as string || '{}')
    usage[body.meterId] = (usage[body.meterId] || 0) + body.value

    await c.env.DB
      .prepare(`UPDATE subscriptions SET usage = ? WHERE id = ?`)
      .bind(JSON.stringify(usage), sub.id)
      .run()
  }

  // Write to Analytics Engine for detailed tracking
  c.env.ANALYTICS.writeDataPoint({
    blobs: [body.apiId, body.meterId, body.subscriberId],
    doubles: [body.value],
    indexes: [body.meterId],
  })

  return c.json({
    api: { name: 'apis.do', version: '0.1.0' },
    data: { recorded: true, timestamp: body.timestamp || now },
  })
})

/**
 * GET /billing/usage
 * Get usage for a subscription
 */
billing.get('/usage', async (c) => {
  const userId = c.get('userId') || 'anonymous'
  const apiId = c.req.query('apiId')

  if (!apiId) {
    return c.json({ error: { code: 'MISSING_API_ID', message: 'apiId query parameter required' } }, 400)
  }

  const sub = await c.env.DB
    .prepare(`SELECT * FROM subscriptions WHERE api_id = ? AND subscriber_id = ? AND status = 'active'`)
    .bind(apiId, userId)
    .first()

  if (!sub) {
    return c.json({ error: { code: 'NOT_SUBSCRIBED', message: 'No active subscription' } }, 404)
  }

  // Get plan limits
  const plan = await c.env.DB
    .prepare(`SELECT * FROM plans WHERE id = ?`)
    .bind(sub.plan_id)
    .first()

  const usage = JSON.parse(sub.usage as string || '{}')
  const includedUsage = plan?.included_usage ? JSON.parse(plan.included_usage as string) : {}

  // Calculate remaining for each meter
  const usageWithLimits = Object.keys({ ...usage, ...includedUsage }).reduce((acc, meterId) => {
    const used = usage[meterId] || 0
    const limit = includedUsage[meterId]
    acc[meterId] = {
      used,
      limit: limit ?? null,
      remaining: limit !== undefined ? Math.max(0, limit - used) : null,
      percentUsed: limit ? Math.min(100, (used / limit) * 100) : null,
    }
    return acc
  }, {} as Record<string, { used: number; limit: number | null; remaining: number | null; percentUsed: number | null }>)

  return c.json({
    api: { name: 'apis.do', version: '0.1.0' },
    data: {
      subscriptionId: sub.id,
      planId: sub.plan_id,
      periodStart: sub.current_period_start,
      periodEnd: sub.current_period_end,
      usage: usageWithLimits,
      credits: sub.credits,
    },
  })
})

// =============================================================================
// Credits
// =============================================================================

/**
 * POST /billing/credits
 * Add credits to a subscription
 */
billing.post('/credits', async (c) => {
  const body = await c.req.json<{
    subscriptionId: string
    amount: number
    reason?: string
  }>()

  const result = await c.env.DB
    .prepare(`UPDATE subscriptions SET credits = credits + ? WHERE id = ?`)
    .bind(body.amount, body.subscriptionId)
    .run()

  if (result.meta.changes === 0) {
    return c.json({ error: { code: 'NOT_FOUND', message: 'Subscription not found' } }, 404)
  }

  // Get updated credits
  const sub = await c.env.DB
    .prepare(`SELECT credits FROM subscriptions WHERE id = ?`)
    .bind(body.subscriptionId)
    .first()

  return c.json({
    api: { name: 'apis.do', version: '0.1.0' },
    data: {
      subscriptionId: body.subscriptionId,
      added: body.amount,
      reason: body.reason,
      newBalance: sub?.credits || 0,
    },
  })
})

// =============================================================================
// Helpers
// =============================================================================

function parsePlanRow(row: Record<string, unknown>): Plan {
  return {
    id: row.id as string,
    apiId: row.api_id as string,
    name: row.name as string,
    slug: row.slug as string,
    description: row.description as string | undefined,
    type: row.type as Plan['type'],
    price: row.price as number | undefined,
    currency: row.currency as string,
    interval: row.interval_period as Plan['interval'],
    includedUsage: row.included_usage ? JSON.parse(row.included_usage as string) : undefined,
    overage: row.overage ? JSON.parse(row.overage as string) : undefined,
    rateLimit: row.rate_limit ? JSON.parse(row.rate_limit as string) : undefined,
    features: JSON.parse(row.features as string || '[]'),
    highlighted: row.highlighted === 1,
    sortOrder: row.sort_order as number,
    createdAt: row.created_at as string,
  }
}

function parseMeterRow(row: Record<string, unknown>): BillingMeter {
  return {
    id: row.id as string,
    apiId: row.api_id as string,
    name: row.name as string,
    slug: row.slug as string,
    description: row.description as string | undefined,
    event: row.event as string,
    aggregation: row.aggregation as BillingMeter['aggregation'],
    valueField: row.value_field as string | undefined,
    filters: row.filters ? JSON.parse(row.filters as string) : undefined,
    resetPeriod: row.reset_period as BillingMeter['resetPeriod'],
    createdAt: row.created_at as string,
  }
}

export { billing }
