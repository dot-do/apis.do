/**
 * apis.do - Managed API Platform
 *
 * Build, deploy, and manage APIs with metadata, types, and testing.
 *
 * @example
 * ```typescript
 * import { createRegistry, type ApiMetadata } from 'apis.do'
 *
 * // Create a registry instance
 * const registry = createRegistry(env.DB)
 *
 * // Register an API
 * const api = await registry.register({
 *   name: 'My API',
 *   slug: 'my-api',
 *   baseUrl: 'https://my-api.example.com',
 * }, 'user-123')
 *
 * // List APIs
 * const { apis, total } = await registry.list({ status: 'published' })
 * ```
 */

// Types
export * from './types/index.js'

// Registry
export {
  createRegistry,
  InMemoryRegistry,
  D1Registry,
  type ApiRegistry,
} from './registry/index.js'
