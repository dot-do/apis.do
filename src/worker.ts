/**
 * apis.do Worker
 *
 * Managed API Platform - Build, deploy, and manage APIs
 */

import { Hono } from 'hono'
import { cors } from 'hono/cors'
import { createRegistry, type ApiRegistry } from './registry/index.js'
import type { ApiMetadata, ApiFilter, RegisterApiRequest } from './types/index.js'
import { keys, billing, analytics } from './routes/index.js'

// =============================================================================
// Types
// =============================================================================

interface Env {
  DB: D1Database
  CACHE: KVNamespace
  ANALYTICS: AnalyticsEngineDataset
  API_REGISTRY: DurableObjectNamespace
  ENVIRONMENT: string
}

interface Variables {
  registry: ApiRegistry
  userId?: string
}

type AppEnv = { Bindings: Env; Variables: Variables }

// =============================================================================
// App
// =============================================================================

const app = new Hono<AppEnv>()

// Middleware
app.use('*', cors())

// Initialize registry
app.use('*', async (c, next) => {
  c.set('registry', createRegistry(c.env.DB))
  await next()
})

// =============================================================================
// Routes
// =============================================================================

// Root - Platform info
app.get('/', (c) => {
  return c.json({
    api: {
      name: 'apis.do',
      version: '0.1.0',
      description: 'Managed API Platform - Build, deploy, and manage APIs',
    },
    data: {
      endpoints: {
        // Registry
        list: 'GET /apis',
        search: 'GET /apis/search?q=...',
        get: 'GET /apis/:id',
        register: 'POST /apis',
        update: 'PUT /apis/:id',
        delete: 'DELETE /apis/:id',
        publish: 'POST /apis/:id/publish',
        sync: 'POST /apis/:id/sync',

        // Keys
        verifyKey: 'POST /keys/verify',
        createKey: 'POST /keys',
        listKeys: 'GET /keys',
        revokeKey: 'DELETE /keys/:id',

        // Billing
        listPlans: 'GET /billing/plans?apiId=...',
        createPlan: 'POST /billing/plans',
        subscribe: 'POST /billing/subscriptions',
        listSubscriptions: 'GET /billing/subscriptions',
        cancelSubscription: 'DELETE /billing/subscriptions/:id',
        recordUsage: 'POST /billing/usage',
        getUsage: 'GET /billing/usage?apiId=...',
        addCredits: 'POST /billing/credits',

        // Analytics
        recordEvent: 'POST /analytics/events',
        getSummary: 'GET /analytics/summary?apiId=...',
        getTimeseries: 'GET /analytics/timeseries?apiId=...',
        listRules: 'GET /analytics/rules?apiId=...',
        createRule: 'POST /analytics/rules',
      },
      docs: 'https://apis.do/docs',
    },
    links: {
      self: 'https://apis.do',
      docs: 'https://apis.do/docs',
      github: 'https://github.com/dot-do/apis.do',
    },
  })
})

// List APIs
app.get('/apis', async (c) => {
  const registry = c.get('registry')
  const filter: ApiFilter = {
    q: c.req.query('q'),
    category: c.req.query('category'),
    tags: c.req.query('tags')?.split(','),
    protocol: c.req.query('protocol') as ApiFilter['protocol'],
    visibility: c.req.query('visibility') as ApiFilter['visibility'],
    status: c.req.query('status') as ApiFilter['status'],
    limit: parseInt(c.req.query('limit') || '20'),
    offset: parseInt(c.req.query('offset') || '0'),
    sort: (c.req.query('sort') || 'name') as ApiFilter['sort'],
    order: (c.req.query('order') || 'asc') as ApiFilter['order'],
  }

  const result = await registry.list(filter)

  return c.json({
    api: { name: 'apis.do', version: '0.1.0' },
    data: result.apis,
    meta: {
      total: result.total,
      limit: result.limit,
      offset: result.offset,
      hasMore: result.hasMore,
    },
    links: {
      self: c.req.url,
      next: result.hasMore
        ? `${new URL(c.req.url).pathname}?offset=${result.offset + result.limit}&limit=${result.limit}`
        : undefined,
    },
  })
})

// Search APIs
app.get('/apis/search', async (c) => {
  const registry = c.get('registry')
  const query = c.req.query('q') || ''
  const filter: Partial<ApiFilter> = {
    limit: parseInt(c.req.query('limit') || '20'),
    offset: parseInt(c.req.query('offset') || '0'),
  }

  const result = await registry.search(query, filter)

  return c.json({
    api: { name: 'apis.do', version: '0.1.0' },
    data: result.apis,
    meta: {
      query,
      total: result.total,
      limit: result.limit,
      offset: result.offset,
    },
  })
})

// Get API by ID or slug
app.get('/apis/:id', async (c) => {
  const registry = c.get('registry')
  const id = c.req.param('id')

  const api = await registry.get(id)
  if (!api) {
    return c.json({ error: { code: 'NOT_FOUND', message: `API ${id} not found` } }, 404)
  }

  return c.json({
    api: { name: 'apis.do', version: '0.1.0' },
    data: api,
    links: {
      self: `https://apis.do/apis/${api.id}`,
      baseUrl: api.baseUrl,
      docs: api.docsUrl,
      spec: api.specUrl,
    },
  })
})

// Register new API
app.post('/apis', async (c) => {
  const registry = c.get('registry')
  const userId = c.get('userId') || 'anonymous'

  let body: RegisterApiRequest
  try {
    body = await c.req.json()
  } catch {
    return c.json({ error: { code: 'INVALID_JSON', message: 'Invalid JSON body' } }, 400)
  }

  try {
    const api = await registry.register(body, userId)

    return c.json({
      api: { name: 'apis.do', version: '0.1.0' },
      data: api,
      links: {
        self: `https://apis.do/apis/${api.id}`,
      },
    }, 201)
  } catch (error) {
    const err = error as Error
    return c.json({ error: { code: 'REGISTRATION_FAILED', message: err.message } }, 400)
  }
})

// Update API
app.put('/apis/:id', async (c) => {
  const registry = c.get('registry')
  const id = c.req.param('id')

  let body: Partial<ApiMetadata>
  try {
    body = await c.req.json()
  } catch {
    return c.json({ error: { code: 'INVALID_JSON', message: 'Invalid JSON body' } }, 400)
  }

  try {
    const api = await registry.update(id, body)

    return c.json({
      api: { name: 'apis.do', version: '0.1.0' },
      data: api,
    })
  } catch (error) {
    const err = error as Error
    if (err.message.includes('not found')) {
      return c.json({ error: { code: 'NOT_FOUND', message: err.message } }, 404)
    }
    return c.json({ error: { code: 'UPDATE_FAILED', message: err.message } }, 400)
  }
})

// Delete API
app.delete('/apis/:id', async (c) => {
  const registry = c.get('registry')
  const id = c.req.param('id')

  await registry.delete(id)

  return c.json({
    api: { name: 'apis.do', version: '0.1.0' },
    data: { deleted: true, id },
  })
})

// Publish API
app.post('/apis/:id/publish', async (c) => {
  const registry = c.get('registry')
  const id = c.req.param('id')

  try {
    const api = await registry.publish(id)

    return c.json({
      api: { name: 'apis.do', version: '0.1.0' },
      data: api,
    })
  } catch (error) {
    const err = error as Error
    return c.json({ error: { code: 'PUBLISH_FAILED', message: err.message } }, 400)
  }
})

// Deprecate API
app.post('/apis/:id/deprecate', async (c) => {
  const registry = c.get('registry')
  const id = c.req.param('id')
  const body = await c.req.json<{ reason?: string }>().catch(() => ({ reason: undefined }))

  try {
    const api = await registry.deprecate(id, body.reason)

    return c.json({
      api: { name: 'apis.do', version: '0.1.0' },
      data: api,
    })
  } catch (error) {
    const err = error as Error
    return c.json({ error: { code: 'DEPRECATE_FAILED', message: err.message } }, 400)
  }
})

// Sync API metadata from endpoint
app.post('/apis/:id/sync', async (c) => {
  const registry = c.get('registry')
  const id = c.req.param('id')

  try {
    const api = await registry.syncFromEndpoint(id)

    return c.json({
      api: { name: 'apis.do', version: '0.1.0' },
      data: api,
      meta: { synced: true, syncedAt: new Date().toISOString() },
    })
  } catch (error) {
    const err = error as Error
    return c.json({ error: { code: 'SYNC_FAILED', message: err.message } }, 400)
  }
})

// =============================================================================
// Categories & Tags
// =============================================================================

app.get('/categories', async (c) => {
  // Static categories for now, could be dynamic from DB
  const categories = [
    { slug: 'ai', name: 'AI & Machine Learning', count: 0 },
    { slug: 'data', name: 'Data & Analytics', count: 0 },
    { slug: 'auth', name: 'Authentication & Identity', count: 0 },
    { slug: 'payments', name: 'Payments & Finance', count: 0 },
    { slug: 'communication', name: 'Communication', count: 0 },
    { slug: 'storage', name: 'Storage & Files', count: 0 },
    { slug: 'search', name: 'Search', count: 0 },
    { slug: 'utility', name: 'Utility', count: 0 },
  ]

  return c.json({
    api: { name: 'apis.do', version: '0.1.0' },
    data: categories,
  })
})

app.get('/tags', async (c) => {
  // Could aggregate from all APIs
  const tags = [
    'rest', 'mcp', 'rpc', 'graphql', 'websocket',
    'free', 'paid', 'beta', 'stable',
    'cloudflare', 'workers', 'durable-objects',
  ]

  return c.json({
    api: { name: 'apis.do', version: '0.1.0' },
    data: tags,
  })
})

// =============================================================================
// API Key Management
// =============================================================================

app.route('/keys', keys)

// =============================================================================
// Billing & Monetization
// =============================================================================

app.route('/billing', billing)

// =============================================================================
// Analytics & Governance
// =============================================================================

app.route('/analytics', analytics)

// =============================================================================
// Health & Status
// =============================================================================

app.get('/health', (c) => {
  return c.json({
    status: 'ok',
    timestamp: new Date().toISOString(),
    version: '0.1.0',
  })
})

// =============================================================================
// Export
// =============================================================================

export default app

// Durable Object placeholder (for future use)
export class ApiRegistryDO {
  constructor(
    _state: DurableObjectState,
    _env: Env
  ) {}

  async fetch(_request: Request): Promise<Response> {
    return new Response('ApiRegistryDO', { status: 200 })
  }
}
