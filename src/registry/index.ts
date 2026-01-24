/**
 * API Registry
 *
 * Manages API metadata, discovery, and lifecycle.
 */

import type {
  ApiMetadata,
  ApiFilter,
  ApiListResponse,
  RegisterApiRequest,
} from '../types/index.js'
import { RegisterApiRequestSchema, ApiFilterSchema } from '../types/index.js'

// =============================================================================
// Registry Interface
// =============================================================================

export interface ApiRegistry {
  // CRUD
  register(request: RegisterApiRequest, ownerId: string): Promise<ApiMetadata>
  get(idOrSlug: string): Promise<ApiMetadata | null>
  update(id: string, updates: Partial<ApiMetadata>): Promise<ApiMetadata>
  delete(id: string): Promise<void>

  // Lifecycle
  publish(id: string): Promise<ApiMetadata>
  deprecate(id: string, reason?: string): Promise<ApiMetadata>
  archive(id: string): Promise<ApiMetadata>

  // Discovery
  list(filter?: Partial<ApiFilter>): Promise<ApiListResponse>
  search(query: string, filter?: Partial<ApiFilter>): Promise<ApiListResponse>
  getByOwner(ownerId: string, filter?: Partial<ApiFilter>): Promise<ApiListResponse>
  getByCategory(category: string, filter?: Partial<ApiFilter>): Promise<ApiListResponse>
  getByTag(tag: string, filter?: Partial<ApiFilter>): Promise<ApiListResponse>

  // Metadata sync
  syncFromEndpoint(id: string): Promise<ApiMetadata>
  refreshMetadata(id: string): Promise<ApiMetadata>
}

// =============================================================================
// In-Memory Registry (for development/testing)
// =============================================================================

export class InMemoryRegistry implements ApiRegistry {
  private apis: Map<string, ApiMetadata> = new Map()
  private slugIndex: Map<string, string> = new Map() // slug -> id

  async register(request: RegisterApiRequest, ownerId: string): Promise<ApiMetadata> {
    const validated = RegisterApiRequestSchema.parse(request)

    // Check slug uniqueness
    if (this.slugIndex.has(validated.slug)) {
      throw new Error(`API with slug "${validated.slug}" already exists`)
    }

    const id = `api_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`
    const now = new Date().toISOString()

    const api: ApiMetadata = {
      id,
      name: validated.name,
      slug: validated.slug,
      description: validated.description,
      version: '1.0.0',
      baseUrl: validated.baseUrl,
      owner: {
        type: 'user',
        id: ownerId,
      },
      category: validated.category,
      tags: validated.tags || [],
      visibility: validated.visibility || 'public',
      protocols: validated.protocols || ['rest'],
      endpoints: [],
      mcpTools: [],
      testingEnabled: false,
      createdAt: now,
      updatedAt: now,
      status: 'draft',
    }

    this.apis.set(id, api)
    this.slugIndex.set(validated.slug, id)

    return api
  }

  async get(idOrSlug: string): Promise<ApiMetadata | null> {
    // Try direct ID lookup
    if (this.apis.has(idOrSlug)) {
      return this.apis.get(idOrSlug)!
    }

    // Try slug lookup
    const id = this.slugIndex.get(idOrSlug)
    if (id) {
      return this.apis.get(id) || null
    }

    return null
  }

  async update(id: string, updates: Partial<ApiMetadata>): Promise<ApiMetadata> {
    const existing = this.apis.get(id)
    if (!existing) {
      throw new Error(`API ${id} not found`)
    }

    // Handle slug change
    if (updates.slug && updates.slug !== existing.slug) {
      if (this.slugIndex.has(updates.slug)) {
        throw new Error(`API with slug "${updates.slug}" already exists`)
      }
      this.slugIndex.delete(existing.slug)
      this.slugIndex.set(updates.slug, id)
    }

    const updated: ApiMetadata = {
      ...existing,
      ...updates,
      id: existing.id, // Prevent ID change
      createdAt: existing.createdAt, // Prevent createdAt change
      updatedAt: new Date().toISOString(),
    }

    this.apis.set(id, updated)
    return updated
  }

  async delete(id: string): Promise<void> {
    const api = this.apis.get(id)
    if (api) {
      this.slugIndex.delete(api.slug)
      this.apis.delete(id)
    }
  }

  async publish(id: string): Promise<ApiMetadata> {
    return this.update(id, {
      status: 'published',
      publishedAt: new Date().toISOString(),
    })
  }

  async deprecate(id: string, _reason?: string): Promise<ApiMetadata> {
    return this.update(id, { status: 'deprecated' })
  }

  async archive(id: string): Promise<ApiMetadata> {
    return this.update(id, { status: 'archived' })
  }

  async list(filter?: Partial<ApiFilter>): Promise<ApiListResponse> {
    const validated = filter ? ApiFilterSchema.parse(filter) : ApiFilterSchema.parse({})
    let apis = Array.from(this.apis.values())

    // Apply filters
    if (validated.category) {
      apis = apis.filter((a) => a.category === validated.category)
    }
    if (validated.tags && validated.tags.length > 0) {
      apis = apis.filter((a) => validated.tags!.some((t) => a.tags.includes(t)))
    }
    if (validated.protocol) {
      apis = apis.filter((a) => a.protocols.includes(validated.protocol!))
    }
    if (validated.visibility) {
      apis = apis.filter((a) => a.visibility === validated.visibility)
    }
    if (validated.status) {
      apis = apis.filter((a) => a.status === validated.status)
    }
    if (validated.owner) {
      apis = apis.filter((a) => a.owner.id === validated.owner)
    }

    // Sort
    apis.sort((a, b) => {
      const aVal = a[validated.sort as keyof ApiMetadata] as string
      const bVal = b[validated.sort as keyof ApiMetadata] as string
      const cmp = String(aVal).localeCompare(String(bVal))
      return validated.order === 'desc' ? -cmp : cmp
    })

    const total = apis.length
    const offset = validated.offset
    const limit = validated.limit
    apis = apis.slice(offset, offset + limit)

    return {
      apis,
      total,
      limit,
      offset,
      hasMore: offset + apis.length < total,
    }
  }

  async search(query: string, filter?: Partial<ApiFilter>): Promise<ApiListResponse> {
    const baseResult = await this.list(filter)
    const q = query.toLowerCase()

    const filtered = baseResult.apis.filter(
      (a) =>
        a.name.toLowerCase().includes(q) ||
        a.description?.toLowerCase().includes(q) ||
        a.slug.toLowerCase().includes(q) ||
        a.tags.some((t) => t.toLowerCase().includes(q))
    )

    return {
      ...baseResult,
      apis: filtered,
      total: filtered.length,
      hasMore: false,
    }
  }

  async getByOwner(ownerId: string, filter?: Partial<ApiFilter>): Promise<ApiListResponse> {
    return this.list({ owner: ownerId, ...filter } as ApiFilter)
  }

  async getByCategory(category: string, filter?: Partial<ApiFilter>): Promise<ApiListResponse> {
    return this.list({ category, ...filter } as ApiFilter)
  }

  async getByTag(tag: string, filter?: Partial<ApiFilter>): Promise<ApiListResponse> {
    return this.list({ tags: [tag], ...filter } as ApiFilter)
  }

  async syncFromEndpoint(id: string): Promise<ApiMetadata> {
    const api = await this.get(id)
    if (!api) {
      throw new Error(`API ${id} not found`)
    }

    // Fetch metadata from the API's base URL
    try {
      // Try /qa endpoint for test discovery
      const qaResponse = await fetch(`${api.baseUrl}/qa`)
      if (qaResponse.ok) {
        const qaData = await qaResponse.json() as { data?: { tests?: unknown[] } }
        if (qaData.data?.tests) {
          return this.update(id, {
            testingEnabled: true,
            testEndpoint: '/qa',
          })
        }
      }

      // Try /mcp for MCP tools
      const mcpResponse = await fetch(`${api.baseUrl}/mcp`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', method: 'tools/list', id: 1 }),
      })
      if (mcpResponse.ok) {
        const mcpData = await mcpResponse.json() as { result?: { tools?: unknown[] } }
        if (mcpData.result?.tools) {
          return this.update(id, {
            protocols: [...new Set([...api.protocols, 'mcp'])] as ApiMetadata['protocols'],
            mcpTools: mcpData.result.tools as ApiMetadata['mcpTools'],
          })
        }
      }
    } catch {
      // Sync failed, return unchanged
    }

    return api
  }

  async refreshMetadata(id: string): Promise<ApiMetadata> {
    return this.syncFromEndpoint(id)
  }
}

// =============================================================================
// D1 Registry (for production)
// =============================================================================

export class D1Registry implements ApiRegistry {
  constructor(private db: D1Database) {}

  async register(request: RegisterApiRequest, ownerId: string): Promise<ApiMetadata> {
    const validated = RegisterApiRequestSchema.parse(request)
    const id = `api_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`
    const now = new Date().toISOString()

    const api: ApiMetadata = {
      id,
      name: validated.name,
      slug: validated.slug,
      description: validated.description,
      version: '1.0.0',
      baseUrl: validated.baseUrl,
      owner: { type: 'user', id: ownerId },
      category: validated.category,
      tags: validated.tags || [],
      visibility: validated.visibility || 'public',
      protocols: validated.protocols || ['rest'],
      endpoints: [],
      mcpTools: [],
      testingEnabled: false,
      createdAt: now,
      updatedAt: now,
      status: 'draft',
    }

    await this.db
      .prepare(
        `INSERT INTO apis (id, slug, data, owner_id, status, visibility, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .bind(id, api.slug, JSON.stringify(api), ownerId, api.status, api.visibility, now, now)
      .run()

    return api
  }

  async get(idOrSlug: string): Promise<ApiMetadata | null> {
    const result = await this.db
      .prepare(`SELECT data FROM apis WHERE id = ? OR slug = ?`)
      .bind(idOrSlug, idOrSlug)
      .first<{ data: string }>()

    return result ? JSON.parse(result.data) : null
  }

  async update(id: string, updates: Partial<ApiMetadata>): Promise<ApiMetadata> {
    const existing = await this.get(id)
    if (!existing) {
      throw new Error(`API ${id} not found`)
    }

    const updated: ApiMetadata = {
      ...existing,
      ...updates,
      id: existing.id,
      createdAt: existing.createdAt,
      updatedAt: new Date().toISOString(),
    }

    await this.db
      .prepare(
        `UPDATE apis SET slug = ?, data = ?, status = ?, visibility = ?, updated_at = ? WHERE id = ?`
      )
      .bind(updated.slug, JSON.stringify(updated), updated.status, updated.visibility, updated.updatedAt, id)
      .run()

    return updated
  }

  async delete(id: string): Promise<void> {
    await this.db.prepare(`DELETE FROM apis WHERE id = ?`).bind(id).run()
  }

  async publish(id: string): Promise<ApiMetadata> {
    return this.update(id, { status: 'published', publishedAt: new Date().toISOString() })
  }

  async deprecate(id: string, _reason?: string): Promise<ApiMetadata> {
    return this.update(id, { status: 'deprecated' })
  }

  async archive(id: string): Promise<ApiMetadata> {
    return this.update(id, { status: 'archived' })
  }

  async list(filter?: Partial<ApiFilter>): Promise<ApiListResponse> {
    const validated = filter ? ApiFilterSchema.parse(filter) : ApiFilterSchema.parse({})

    let query = `SELECT data FROM apis WHERE 1=1`
    const params: unknown[] = []

    if (validated.visibility) {
      query += ` AND visibility = ?`
      params.push(validated.visibility)
    }
    if (validated.status) {
      query += ` AND status = ?`
      params.push(validated.status)
    }
    if (validated.owner) {
      query += ` AND owner_id = ?`
      params.push(validated.owner)
    }

    // Map sort fields to actual columns or JSON paths
    const sortMapping: Record<string, string> = {
      name: "json_extract(data, '$.name')",
      createdAt: 'created_at',
      updatedAt: 'updated_at',
      popularity: 'created_at', // fallback for now
    }
    const sortColumn = sortMapping[validated.sort] || 'created_at'
    query += ` ORDER BY ${sortColumn} ${validated.order.toUpperCase()}`
    query += ` LIMIT ? OFFSET ?`
    params.push(validated.limit, validated.offset)

    const result = await this.db
      .prepare(query)
      .bind(...params)
      .all<{ data: string }>()

    const apis = result.results?.map((r) => JSON.parse(r.data) as ApiMetadata) || []

    // Get total count
    const countResult = await this.db.prepare(`SELECT COUNT(*) as count FROM apis`).first<{ count: number }>()
    const total = countResult?.count || 0

    return {
      apis,
      total,
      limit: validated.limit,
      offset: validated.offset,
      hasMore: validated.offset + apis.length < total,
    }
  }

  async search(query: string, filter?: Partial<ApiFilter>): Promise<ApiListResponse> {
    // For now, use basic LIKE search. Could be enhanced with FTS.
    const validated = filter ? ApiFilterSchema.parse(filter) : ApiFilterSchema.parse({})
    const searchPattern = `%${query}%`

    // Map sort fields to actual columns or JSON paths
    const sortMapping: Record<string, string> = {
      name: "json_extract(data, '$.name')",
      createdAt: 'created_at',
      updatedAt: 'updated_at',
      popularity: 'created_at',
    }
    const sortColumn = sortMapping[validated.sort] || 'created_at'

    const result = await this.db
      .prepare(
        `SELECT data FROM apis
         WHERE (json_extract(data, '$.name') LIKE ? OR json_extract(data, '$.description') LIKE ? OR slug LIKE ?)
         ORDER BY ${sortColumn} ${validated.order.toUpperCase()}
         LIMIT ? OFFSET ?`
      )
      .bind(searchPattern, searchPattern, searchPattern, validated.limit, validated.offset)
      .all<{ data: string }>()

    const apis = result.results?.map((r) => JSON.parse(r.data) as ApiMetadata) || []

    return {
      apis,
      total: apis.length,
      limit: validated.limit,
      offset: validated.offset,
      hasMore: false,
    }
  }

  async getByOwner(ownerId: string, filter?: Partial<ApiFilter>): Promise<ApiListResponse> {
    return this.list({ owner: ownerId, ...filter } as ApiFilter)
  }

  async getByCategory(category: string, filter?: Partial<ApiFilter>): Promise<ApiListResponse> {
    return this.list({ category, ...filter } as ApiFilter)
  }

  async getByTag(tag: string, filter?: Partial<ApiFilter>): Promise<ApiListResponse> {
    return this.list({ tags: [tag], ...filter } as ApiFilter)
  }

  async syncFromEndpoint(id: string): Promise<ApiMetadata> {
    const api = await this.get(id)
    if (!api) throw new Error(`API ${id} not found`)
    // Similar to InMemoryRegistry implementation
    return api
  }

  async refreshMetadata(id: string): Promise<ApiMetadata> {
    return this.syncFromEndpoint(id)
  }
}

// =============================================================================
// Factory
// =============================================================================

export function createRegistry(db?: D1Database): ApiRegistry {
  if (db) {
    return new D1Registry(db)
  }
  return new InMemoryRegistry()
}
