/**
 * apis.do Types
 *
 * Core types for API metadata, registry entries, and managed deployments.
 */

import { z } from 'zod'

// =============================================================================
// API Metadata Schema
// =============================================================================

/**
 * API endpoint definition
 */
export const EndpointSchema = z.object({
  path: z.string(),
  method: z.enum(['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS']),
  description: z.string().optional(),
  inputSchema: z.record(z.string(), z.unknown()).optional(),
  outputSchema: z.record(z.string(), z.unknown()).optional(),
  examples: z.array(z.object({
    name: z.string(),
    request: z.record(z.string(), z.unknown()).optional(),
    response: z.record(z.string(), z.unknown()).optional(),
  })).optional(),
  tags: z.array(z.string()).optional(),
})

/**
 * MCP tool definition
 */
export const McpToolSchema = z.object({
  name: z.string(),
  description: z.string(),
  inputSchema: z.record(z.string(), z.unknown()),
  outputSchema: z.record(z.string(), z.unknown()).optional(),
  examples: z.array(z.object({
    name: z.string(),
    input: z.unknown(),
    output: z.unknown().optional(),
  })).optional(),
  tests: z.array(z.object({
    name: z.string(),
    input: z.unknown(),
    expect: z.record(z.string(), z.unknown()),
    tags: z.array(z.string()).optional(),
  })).optional(),
})

/**
 * API authentication configuration
 */
export const AuthConfigSchema = z.object({
  type: z.enum(['none', 'api-key', 'oauth2', 'jwt', 'basic']),
  required: z.boolean().default(false),
  scopes: z.array(z.string()).optional(),
  oauthProvider: z.string().optional(),
})

/**
 * Rate limit configuration
 */
export const RateLimitSchema = z.object({
  requests: z.number(),
  window: z.number(), // seconds
  burst: z.number().optional(),
})

/**
 * API metadata - complete description of an API
 */
export const ApiMetadataSchema = z.object({
  // Identity
  id: z.string(),
  name: z.string(),
  slug: z.string(),
  description: z.string().optional(),
  version: z.string().default('1.0.0'),

  // URLs
  baseUrl: z.string().url(),
  docsUrl: z.string().url().optional(),
  specUrl: z.string().url().optional(), // OpenAPI spec

  // Owner
  owner: z.object({
    type: z.enum(['user', 'org']),
    id: z.string(),
    name: z.string().optional(),
  }),

  // Classification
  category: z.string().optional(),
  tags: z.array(z.string()).default([]),
  visibility: z.enum(['public', 'private', 'unlisted']).default('public'),

  // Capabilities
  protocols: z.array(z.enum(['rest', 'mcp', 'rpc', 'graphql', 'websocket'])).default(['rest']),
  auth: AuthConfigSchema.optional(),
  rateLimit: RateLimitSchema.optional(),

  // Content
  endpoints: z.array(EndpointSchema).default([]),
  mcpTools: z.array(McpToolSchema).default([]),

  // Testing
  testingEnabled: z.boolean().default(false),
  testEndpoint: z.string().optional(), // e.g., /qa

  // Timestamps
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
  publishedAt: z.string().datetime().optional(),

  // Status
  status: z.enum(['draft', 'published', 'deprecated', 'archived']).default('draft'),
})

export type Endpoint = z.infer<typeof EndpointSchema>
export type McpTool = z.infer<typeof McpToolSchema>
export type AuthConfig = z.infer<typeof AuthConfigSchema>
export type RateLimit = z.infer<typeof RateLimitSchema>
export type ApiMetadata = z.infer<typeof ApiMetadataSchema>

// =============================================================================
// Registry Types
// =============================================================================

/**
 * API registration request
 */
export const RegisterApiRequestSchema = z.object({
  name: z.string().min(1).max(100),
  slug: z.string().min(1).max(50).regex(/^[a-z0-9-]+$/),
  description: z.string().max(500).optional(),
  baseUrl: z.string().url(),
  protocols: z.array(z.enum(['rest', 'mcp', 'rpc', 'graphql', 'websocket'])).optional(),
  category: z.string().optional(),
  tags: z.array(z.string()).optional(),
  visibility: z.enum(['public', 'private', 'unlisted']).optional(),
})

export type RegisterApiRequest = z.infer<typeof RegisterApiRequestSchema>

/**
 * API search/list filters
 */
export const ApiFilterSchema = z.object({
  q: z.string().optional(),
  category: z.string().optional(),
  tags: z.array(z.string()).optional(),
  protocol: z.enum(['rest', 'mcp', 'rpc', 'graphql', 'websocket']).optional(),
  visibility: z.enum(['public', 'private', 'unlisted']).optional(),
  status: z.enum(['draft', 'published', 'deprecated', 'archived']).optional(),
  owner: z.string().optional(),
  limit: z.number().min(1).max(100).default(20),
  offset: z.number().min(0).default(0),
  sort: z.enum(['name', 'createdAt', 'updatedAt', 'popularity']).default('name'),
  order: z.enum(['asc', 'desc']).default('asc'),
})

export type ApiFilter = z.infer<typeof ApiFilterSchema>

/**
 * API discovery result
 */
export interface ApiDiscoveryResult {
  api: ApiMetadata
  score?: number
  highlights?: Record<string, string[]>
}

/**
 * API list response
 */
export interface ApiListResponse {
  apis: ApiMetadata[]
  total: number
  limit: number
  offset: number
  hasMore: boolean
}

// =============================================================================
// Deployment Types
// =============================================================================

/**
 * Deployment configuration
 */
export const DeploymentConfigSchema = z.object({
  apiId: z.string(),
  environment: z.enum(['development', 'staging', 'production']),
  subdomain: z.string().optional(),
  customDomain: z.string().optional(),
  workerName: z.string().optional(),

  // Resources
  d1Database: z.boolean().default(false),
  kvNamespace: z.boolean().default(false),
  durableObject: z.boolean().default(false),
  r2Bucket: z.boolean().default(false),

  // Configuration
  vars: z.record(z.string(), z.string()).optional(),
  secrets: z.array(z.string()).optional(), // Secret names only
})

export type DeploymentConfig = z.infer<typeof DeploymentConfigSchema>

/**
 * Deployment status
 */
export interface DeploymentStatus {
  id: string
  apiId: string
  environment: string
  status: 'pending' | 'building' | 'deploying' | 'active' | 'failed' | 'stopped'
  url?: string
  workerId?: string
  versionId?: string
  createdAt: string
  updatedAt: string
  error?: string
}

// =============================================================================
// Event Types
// =============================================================================

/**
 * API registry events
 */
export type ApiEvent =
  | { type: 'api.registered'; api: ApiMetadata }
  | { type: 'api.updated'; api: ApiMetadata; changes: string[] }
  | { type: 'api.published'; api: ApiMetadata }
  | { type: 'api.deprecated'; api: ApiMetadata; reason?: string }
  | { type: 'api.archived'; api: ApiMetadata }
  | { type: 'deployment.started'; deployment: DeploymentStatus }
  | { type: 'deployment.completed'; deployment: DeploymentStatus }
  | { type: 'deployment.failed'; deployment: DeploymentStatus; error: string }
