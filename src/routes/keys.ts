/**
 * API Key Management Routes
 *
 * Unified key verification and management (Unkey-inspired)
 */

import { Hono } from 'hono'
import type { ApiKey, VerifyKeyRequest, VerifyKeyResponse } from '../types/index.js'

interface Env {
  DB: D1Database
  CACHE: KVNamespace
}

interface Variables {
  userId?: string
}

type KeyEnv = { Bindings: Env; Variables: Variables }

const keys = new Hono<KeyEnv>()

// =============================================================================
// Key Verification (Critical Path - must be fast)
// =============================================================================

/**
 * POST /keys/verify
 *
 * Unified key verification endpoint. Returns validity, permissions, rate limits.
 * Designed for edge verification with minimal latency.
 */
keys.post('/verify', async (c) => {
  const body = await c.req.json<VerifyKeyRequest>()
  const { key, apiId, requiredPermissions } = body

  if (!key) {
    return c.json<VerifyKeyResponse>({
      valid: false,
      error: { code: 'INVALID', message: 'Key is required' },
    }, 400)
  }

  // Hash the key for comparison
  const keyHash = await hashKey(key)

  // Look up in cache first
  const cacheKey = `key:${keyHash}`
  const cached = await c.env.CACHE.get(cacheKey, 'json') as ApiKey | null

  let keyData: ApiKey | null = cached

  if (!keyData) {
    // Fall back to D1
    const result = await c.env.DB
      .prepare(`SELECT * FROM api_keys WHERE key_hash = ? AND (api_id = ? OR ? IS NULL)`)
      .bind(keyHash, apiId || null, apiId || null)
      .first<{
        id: string
        api_id: string
        key_hash: string
        prefix: string
        name: string | null
        owner_id: string
        permissions: string
        roles: string
        rate_limit: string | null
        remaining: number | null
        refill_rate: number | null
        refill_interval: number | null
        meta: string | null
        expires_at: string | null
        revoked_at: string | null
        last_used_at: string | null
        created_at: string
      }>()

    if (result) {
      keyData = {
        id: result.id,
        apiId: result.api_id,
        keyHash: result.key_hash,
        prefix: result.prefix,
        name: result.name || undefined,
        ownerId: result.owner_id,
        permissions: JSON.parse(result.permissions || '[]'),
        roles: JSON.parse(result.roles || '[]'),
        rateLimit: result.rate_limit ? JSON.parse(result.rate_limit) : undefined,
        remaining: result.remaining ?? undefined,
        refillRate: result.refill_rate ?? undefined,
        refillInterval: result.refill_interval ?? undefined,
        meta: result.meta ? JSON.parse(result.meta) : undefined,
        expiresAt: result.expires_at || undefined,
        revokedAt: result.revoked_at || undefined,
        lastUsedAt: result.last_used_at || undefined,
        createdAt: result.created_at,
      }

      // Cache for 60 seconds
      await c.env.CACHE.put(cacheKey, JSON.stringify(keyData), { expirationTtl: 60 })
    }
  }

  // Key not found
  if (!keyData) {
    return c.json<VerifyKeyResponse>({
      valid: false,
      error: { code: 'NOT_FOUND', message: 'Key not found' },
    }, 404)
  }

  // Check if revoked
  if (keyData.revokedAt) {
    return c.json<VerifyKeyResponse>({
      valid: false,
      keyId: keyData.id,
      error: { code: 'REVOKED', message: 'Key has been revoked' },
    }, 403)
  }

  // Check if expired
  if (keyData.expiresAt && new Date(keyData.expiresAt) < new Date()) {
    return c.json<VerifyKeyResponse>({
      valid: false,
      keyId: keyData.id,
      error: { code: 'EXPIRED', message: 'Key has expired' },
    }, 403)
  }

  // Check remaining uses
  if (keyData.remaining !== undefined && keyData.remaining <= 0) {
    return c.json<VerifyKeyResponse>({
      valid: false,
      keyId: keyData.id,
      remaining: 0,
      error: { code: 'RATE_LIMITED', message: 'No remaining uses' },
    }, 429)
  }

  // Check required permissions
  if (requiredPermissions && requiredPermissions.length > 0) {
    const hasPermissions = requiredPermissions.every((p) => keyData!.permissions.includes(p))
    if (!hasPermissions) {
      return c.json<VerifyKeyResponse>({
        valid: false,
        keyId: keyData.id,
        permissions: keyData.permissions,
        error: { code: 'INSUFFICIENT_PERMISSIONS', message: 'Missing required permissions' },
      }, 403)
    }
  }

  // Decrement remaining uses if applicable
  let newRemaining = keyData.remaining
  if (newRemaining !== undefined) {
    newRemaining--
    await c.env.DB
      .prepare(`UPDATE api_keys SET remaining = ?, last_used_at = ? WHERE id = ?`)
      .bind(newRemaining, new Date().toISOString(), keyData.id)
      .run()

    // Invalidate cache
    await c.env.CACHE.delete(cacheKey)
  } else {
    // Just update last_used_at
    await c.env.DB
      .prepare(`UPDATE api_keys SET last_used_at = ? WHERE id = ?`)
      .bind(new Date().toISOString(), keyData.id)
      .run()
  }

  return c.json<VerifyKeyResponse>({
    valid: true,
    keyId: keyData.id,
    ownerId: keyData.ownerId,
    permissions: keyData.permissions,
    meta: keyData.meta,
    remaining: newRemaining,
    rateLimit: keyData.rateLimit ? {
      remaining: keyData.rateLimit.requests, // Simplified - would need rate limit state
      reset: Math.floor(Date.now() / 1000) + (keyData.rateLimit.window || 3600),
    } : undefined,
  })
})

// =============================================================================
// Key Management
// =============================================================================

/**
 * POST /keys
 * Create a new API key
 */
keys.post('/', async (c) => {
  const userId = c.get('userId') || 'anonymous'
  const body = await c.req.json<{
    apiId: string
    name?: string
    permissions?: string[]
    roles?: string[]
    rateLimit?: { requests: number; window: number }
    remaining?: number
    expiresAt?: string
    meta?: Record<string, unknown>
  }>()

  const id = `key_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`
  const rawKey = generateKey(body.apiId)
  const keyHash = await hashKey(rawKey)
  const prefix = rawKey.split('_').slice(0, 2).join('_')
  const now = new Date().toISOString()

  await c.env.DB
    .prepare(`
      INSERT INTO api_keys (id, api_id, key_hash, prefix, name, owner_id, permissions, roles, rate_limit, remaining, expires_at, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `)
    .bind(
      id,
      body.apiId,
      keyHash,
      prefix,
      body.name || null,
      userId,
      JSON.stringify(body.permissions || []),
      JSON.stringify(body.roles || []),
      body.rateLimit ? JSON.stringify(body.rateLimit) : null,
      body.remaining ?? null,
      body.expiresAt || null,
      now
    )
    .run()

  return c.json({
    api: { name: 'apis.do', version: '0.1.0' },
    data: {
      id,
      key: rawKey, // Only returned on creation!
      apiId: body.apiId,
      prefix,
      name: body.name,
      permissions: body.permissions || [],
      createdAt: now,
    },
  }, 201)
})

/**
 * GET /keys
 * List keys for an API (authenticated user's keys only)
 */
keys.get('/', async (c) => {
  const userId = c.get('userId') || 'anonymous'
  const apiId = c.req.query('apiId')

  let query = `SELECT id, api_id, prefix, name, permissions, roles, remaining, expires_at, revoked_at, last_used_at, created_at FROM api_keys WHERE owner_id = ?`
  const params: unknown[] = [userId]

  if (apiId) {
    query += ` AND api_id = ?`
    params.push(apiId)
  }

  query += ` ORDER BY created_at DESC`

  const result = await c.env.DB.prepare(query).bind(...params).all()

  const keys = result.results?.map((r) => ({
    id: r.id,
    apiId: r.api_id,
    prefix: r.prefix,
    name: r.name,
    permissions: JSON.parse(r.permissions as string || '[]'),
    roles: JSON.parse(r.roles as string || '[]'),
    remaining: r.remaining,
    expiresAt: r.expires_at,
    revokedAt: r.revoked_at,
    lastUsedAt: r.last_used_at,
    createdAt: r.created_at,
  })) || []

  return c.json({
    api: { name: 'apis.do', version: '0.1.0' },
    data: keys,
  })
})

/**
 * DELETE /keys/:id
 * Revoke a key (soft delete)
 */
keys.delete('/:id', async (c) => {
  const userId = c.get('userId') || 'anonymous'
  const keyId = c.req.param('id')
  const now = new Date().toISOString()

  const result = await c.env.DB
    .prepare(`UPDATE api_keys SET revoked_at = ? WHERE id = ? AND owner_id = ?`)
    .bind(now, keyId, userId)
    .run()

  if (result.meta.changes === 0) {
    return c.json({ error: { code: 'NOT_FOUND', message: 'Key not found or not owned by you' } }, 404)
  }

  return c.json({
    api: { name: 'apis.do', version: '0.1.0' },
    data: { revoked: true, id: keyId },
  })
})

// =============================================================================
// Helpers
// =============================================================================

function generateKey(apiId: string): string {
  const prefix = apiId.replace(/[^a-z0-9]/gi, '').slice(0, 8).toLowerCase()
  const random = crypto.randomUUID().replace(/-/g, '')
  return `${prefix}_${random}`
}

async function hashKey(key: string): Promise<string> {
  const encoder = new TextEncoder()
  const data = encoder.encode(key)
  const hashBuffer = await crypto.subtle.digest('SHA-256', data)
  const hashArray = Array.from(new Uint8Array(hashBuffer))
  return hashArray.map((b) => b.toString(16).padStart(2, '0')).join('')
}

export { keys }
