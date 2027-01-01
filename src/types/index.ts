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

// =============================================================================
// API Key Management (Unkey-inspired)
// =============================================================================

/**
 * API key metadata
 */
export const ApiKeySchema = z.object({
  id: z.string(),
  apiId: z.string(),
  keyHash: z.string(), // Hashed key for verification (never store raw)
  prefix: z.string(), // First 8 chars for identification (e.g., "apis_do_")
  name: z.string().optional(),
  ownerId: z.string(),

  // Permissions
  permissions: z.array(z.string()).default([]), // e.g., ["read", "write", "admin"]
  roles: z.array(z.string()).default([]), // e.g., ["developer", "tester"]

  // Rate limiting (per-key overrides)
  rateLimit: RateLimitSchema.optional(),

  // Usage limits
  remaining: z.number().optional(), // Remaining uses (null = unlimited)
  refillRate: z.number().optional(), // Uses refilled per interval
  refillInterval: z.number().optional(), // Refill interval in seconds

  // Metadata
  meta: z.record(z.string(), z.unknown()).optional(),

  // Lifecycle
  expiresAt: z.string().datetime().optional(),
  revokedAt: z.string().datetime().optional(),
  lastUsedAt: z.string().datetime().optional(),
  createdAt: z.string().datetime(),
})

export type ApiKey = z.infer<typeof ApiKeySchema>

/**
 * Key verification request
 */
export const VerifyKeyRequestSchema = z.object({
  key: z.string(),
  apiId: z.string().optional(),
  requiredPermissions: z.array(z.string()).optional(),
})

export type VerifyKeyRequest = z.infer<typeof VerifyKeyRequestSchema>

/**
 * Key verification response
 */
export const VerifyKeyResponseSchema = z.object({
  valid: z.boolean(),
  keyId: z.string().optional(),
  ownerId: z.string().optional(),
  permissions: z.array(z.string()).optional(),
  meta: z.record(z.string(), z.unknown()).optional(),
  remaining: z.number().optional(),
  rateLimit: z.object({
    remaining: z.number(),
    reset: z.number(), // Unix timestamp
  }).optional(),
  error: z.object({
    code: z.enum(['NOT_FOUND', 'EXPIRED', 'REVOKED', 'RATE_LIMITED', 'INSUFFICIENT_PERMISSIONS', 'INVALID']),
    message: z.string(),
  }).optional(),
})

export type VerifyKeyResponse = z.infer<typeof VerifyKeyResponseSchema>

// =============================================================================
// Billing & Monetization (Moesif-inspired)
// =============================================================================

/**
 * Billing meter - tracks usage for billing purposes
 */
export const BillingMeterSchema = z.object({
  id: z.string(),
  apiId: z.string(),
  name: z.string(),
  slug: z.string(),
  description: z.string().optional(),

  // What to track
  event: z.string(), // Event name to track (e.g., "api.call", "tokens.used")
  aggregation: z.enum(['count', 'sum', 'unique', 'max']),
  valueField: z.string().optional(), // Field to aggregate (for sum/max)

  // Filters
  filters: z.array(z.object({
    field: z.string(),
    operator: z.enum(['eq', 'ne', 'gt', 'gte', 'lt', 'lte', 'in', 'contains']),
    value: z.unknown(),
  })).optional(),

  // Reset period
  resetPeriod: z.enum(['hour', 'day', 'week', 'month', 'never']).default('month'),

  createdAt: z.string().datetime(),
})

export type BillingMeter = z.infer<typeof BillingMeterSchema>

/**
 * Pricing plan/tier
 */
export const PlanSchema = z.object({
  id: z.string(),
  apiId: z.string(),
  name: z.string(),
  slug: z.string(),
  description: z.string().optional(),

  // Pricing
  type: z.enum(['free', 'flat', 'tiered', 'usage']),
  price: z.number().optional(), // Base price in cents
  currency: z.string().default('usd'),
  interval: z.enum(['month', 'year']).optional(),

  // Included usage
  includedUsage: z.record(z.string(), z.number()).optional(), // meterId -> amount

  // Overage pricing
  overage: z.object({
    meterId: z.string(),
    unitPrice: z.number(), // Price per unit in cents
    unitSize: z.number().default(1), // Units per charge
  }).optional(),

  // Rate limits for this plan
  rateLimit: RateLimitSchema.optional(),

  // Features/permissions enabled
  features: z.array(z.string()).default([]),

  // Display
  highlighted: z.boolean().default(false),
  sortOrder: z.number().default(0),

  createdAt: z.string().datetime(),
})

export type Plan = z.infer<typeof PlanSchema>

/**
 * Subscription - links a user/org to a plan
 */
export const SubscriptionSchema = z.object({
  id: z.string(),
  apiId: z.string(),
  planId: z.string(),
  subscriberId: z.string(),
  subscriberType: z.enum(['user', 'org']),

  status: z.enum(['active', 'past_due', 'canceled', 'trialing']),

  // Billing period
  currentPeriodStart: z.string().datetime(),
  currentPeriodEnd: z.string().datetime(),

  // Usage in current period
  usage: z.record(z.string(), z.number()).default({}), // meterId -> amount

  // Credits (separate from usage-based billing)
  credits: z.number().default(0),

  // External billing reference
  externalId: z.string().optional(), // Stripe subscription ID, etc.

  createdAt: z.string().datetime(),
  canceledAt: z.string().datetime().optional(),
})

export type Subscription = z.infer<typeof SubscriptionSchema>

// =============================================================================
// Analytics & Events (Moesif-inspired)
// =============================================================================

/**
 * API event - single API call record
 */
export const ApiCallEventSchema = z.object({
  id: z.string(),
  apiId: z.string(),
  keyId: z.string().optional(),
  userId: z.string().optional(),

  // Request
  method: z.string(),
  path: z.string(),
  query: z.record(z.string(), z.string()).optional(),
  headers: z.record(z.string(), z.string()).optional(),
  bodySize: z.number().optional(),

  // Response
  statusCode: z.number(),
  responseSize: z.number().optional(),
  latencyMs: z.number(),

  // Context
  ip: z.string().optional(),
  userAgent: z.string().optional(),
  country: z.string().optional(),
  region: z.string().optional(),

  // Billing
  meteredUsage: z.record(z.string(), z.number()).optional(), // meterId -> value

  timestamp: z.string().datetime(),
})

export type ApiCallEvent = z.infer<typeof ApiCallEventSchema>

/**
 * Governance rule - automated enforcement
 */
export const GovernanceRuleSchema = z.object({
  id: z.string(),
  apiId: z.string(),
  name: z.string(),
  description: z.string().optional(),
  enabled: z.boolean().default(true),

  // Trigger conditions
  trigger: z.object({
    event: z.string(), // Event type
    conditions: z.array(z.object({
      field: z.string(),
      operator: z.enum(['eq', 'ne', 'gt', 'gte', 'lt', 'lte', 'in', 'contains', 'matches']),
      value: z.unknown(),
    })),
    threshold: z.number().optional(), // For rate-based rules
    window: z.number().optional(), // Time window in seconds
  }),

  // Action to take
  action: z.object({
    type: z.enum(['block', 'throttle', 'alert', 'webhook', 'tag']),
    config: z.record(z.string(), z.unknown()).optional(),
  }),

  createdAt: z.string().datetime(),
})

export type GovernanceRule = z.infer<typeof GovernanceRuleSchema>

// =============================================================================
// SDK Generation (Speakeasy-inspired)
// =============================================================================

/**
 * SDK configuration for code generation
 */
export const SdkConfigSchema = z.object({
  apiId: z.string(),

  // Languages to generate
  languages: z.array(z.enum([
    'typescript', 'javascript', 'python', 'go', 'rust',
    'java', 'csharp', 'ruby', 'php', 'swift', 'kotlin'
  ])),

  // Package naming
  packageName: z.string(),
  packageVersion: z.string().optional(),

  // Generation options
  options: z.object({
    // Client style
    clientStyle: z.enum(['class', 'functions', 'builder']).default('class'),

    // Async handling
    asyncStyle: z.enum(['promise', 'async-await', 'callback']).optional(),

    // Error handling
    errorStyle: z.enum(['throw', 'result', 'either']).default('throw'),

    // Include features
    includeTypes: z.boolean().default(true),
    includeValidation: z.boolean().default(true),
    includeExamples: z.boolean().default(true),
    includeDocs: z.boolean().default(true),

    // Customization
    baseUrlOverride: z.string().optional(),
    customHeaders: z.record(z.string(), z.string()).optional(),
  }).optional(),

  // Publishing
  publish: z.object({
    npm: z.boolean().default(false),
    pypi: z.boolean().default(false),
    cargo: z.boolean().default(false),
    nuget: z.boolean().default(false),
  }).optional(),

  createdAt: z.string().datetime(),
  lastGeneratedAt: z.string().datetime().optional(),
})

export type SdkConfig = z.infer<typeof SdkConfigSchema>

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

  // Monetization
  monetization: z.object({
    enabled: z.boolean().default(false),
    plans: z.array(z.string()).default([]), // Plan IDs
    defaultPlan: z.string().optional(),
    requireSubscription: z.boolean().default(false),
  }).optional(),

  // SDK
  sdk: z.object({
    enabled: z.boolean().default(false),
    languages: z.array(z.string()).default([]),
    packageName: z.string().optional(),
  }).optional(),

  // Analytics
  analytics: z.object({
    enabled: z.boolean().default(true),
    retentionDays: z.number().default(90),
  }).optional(),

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
  | { type: 'key.created'; key: Omit<ApiKey, 'keyHash'> }
  | { type: 'key.revoked'; keyId: string; apiId: string }
  | { type: 'key.verified'; keyId: string; apiId: string; valid: boolean }
  | { type: 'subscription.created'; subscription: Subscription }
  | { type: 'subscription.canceled'; subscription: Subscription }
  | { type: 'usage.recorded'; apiId: string; meterId: string; value: number }
  | { type: 'governance.triggered'; ruleId: string; apiId: string; action: string }
