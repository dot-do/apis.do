-- apis.do Database Schema
-- D1 SQLite database for API registry

-- APIs table
CREATE TABLE IF NOT EXISTS apis (
  id TEXT PRIMARY KEY,
  slug TEXT UNIQUE NOT NULL,
  data TEXT NOT NULL, -- JSON blob with full ApiMetadata
  owner_id TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'draft',
  visibility TEXT NOT NULL DEFAULT 'public',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,

  -- Indexes for common queries
  CONSTRAINT valid_status CHECK (status IN ('draft', 'published', 'deprecated', 'archived')),
  CONSTRAINT valid_visibility CHECK (visibility IN ('public', 'private', 'unlisted'))
);

-- Indexes
CREATE INDEX IF NOT EXISTS idx_apis_slug ON apis(slug);
CREATE INDEX IF NOT EXISTS idx_apis_owner ON apis(owner_id);
CREATE INDEX IF NOT EXISTS idx_apis_status ON apis(status);
CREATE INDEX IF NOT EXISTS idx_apis_visibility ON apis(visibility);
CREATE INDEX IF NOT EXISTS idx_apis_created ON apis(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_apis_updated ON apis(updated_at DESC);

-- Deployments table
CREATE TABLE IF NOT EXISTS deployments (
  id TEXT PRIMARY KEY,
  api_id TEXT NOT NULL,
  environment TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',
  url TEXT,
  worker_id TEXT,
  version_id TEXT,
  config TEXT, -- JSON blob with DeploymentConfig
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  error TEXT,

  FOREIGN KEY (api_id) REFERENCES apis(id) ON DELETE CASCADE,
  CONSTRAINT valid_environment CHECK (environment IN ('development', 'staging', 'production')),
  CONSTRAINT valid_status CHECK (status IN ('pending', 'building', 'deploying', 'active', 'failed', 'stopped'))
);

CREATE INDEX IF NOT EXISTS idx_deployments_api ON deployments(api_id);
CREATE INDEX IF NOT EXISTS idx_deployments_status ON deployments(status);

-- API events/audit log
CREATE TABLE IF NOT EXISTS api_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  api_id TEXT NOT NULL,
  event_type TEXT NOT NULL,
  data TEXT, -- JSON blob with event data
  actor_id TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,

  FOREIGN KEY (api_id) REFERENCES apis(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_events_api ON api_events(api_id);
CREATE INDEX IF NOT EXISTS idx_events_type ON api_events(event_type);
CREATE INDEX IF NOT EXISTS idx_events_created ON api_events(created_at DESC);

-- API usage stats (aggregated)
CREATE TABLE IF NOT EXISTS api_stats (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  api_id TEXT NOT NULL,
  date TEXT NOT NULL, -- YYYY-MM-DD
  requests INTEGER DEFAULT 0,
  errors INTEGER DEFAULT 0,
  latency_p50 REAL,
  latency_p95 REAL,
  latency_p99 REAL,

  FOREIGN KEY (api_id) REFERENCES apis(id) ON DELETE CASCADE,
  UNIQUE(api_id, date)
);

CREATE INDEX IF NOT EXISTS idx_stats_api ON api_stats(api_id);
CREATE INDEX IF NOT EXISTS idx_stats_date ON api_stats(date DESC);

-- =============================================================================
-- API Key Management (Unkey-inspired)
-- =============================================================================

CREATE TABLE IF NOT EXISTS api_keys (
  id TEXT PRIMARY KEY,
  api_id TEXT NOT NULL,
  key_hash TEXT NOT NULL UNIQUE, -- SHA-256 hash of the key
  prefix TEXT NOT NULL, -- First part of key for identification
  name TEXT,
  owner_id TEXT NOT NULL,

  -- Permissions
  permissions TEXT DEFAULT '[]', -- JSON array
  roles TEXT DEFAULT '[]', -- JSON array

  -- Rate limiting
  rate_limit TEXT, -- JSON object {requests, window, burst}

  -- Usage limits
  remaining INTEGER, -- Remaining uses (null = unlimited)
  refill_rate INTEGER, -- Uses refilled per interval
  refill_interval INTEGER, -- Refill interval in seconds

  -- Metadata
  meta TEXT, -- JSON object

  -- Lifecycle
  expires_at TEXT,
  revoked_at TEXT,
  last_used_at TEXT,
  created_at TEXT NOT NULL,

  FOREIGN KEY (api_id) REFERENCES apis(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_keys_api ON api_keys(api_id);
CREATE INDEX IF NOT EXISTS idx_keys_owner ON api_keys(owner_id);
CREATE INDEX IF NOT EXISTS idx_keys_hash ON api_keys(key_hash);
CREATE INDEX IF NOT EXISTS idx_keys_prefix ON api_keys(prefix);

-- =============================================================================
-- Billing & Monetization (Moesif-inspired)
-- =============================================================================

-- Plans
CREATE TABLE IF NOT EXISTS plans (
  id TEXT PRIMARY KEY,
  api_id TEXT NOT NULL,
  name TEXT NOT NULL,
  slug TEXT NOT NULL,
  description TEXT,

  -- Pricing
  type TEXT NOT NULL, -- free, flat, tiered, usage
  price INTEGER, -- Price in cents
  currency TEXT DEFAULT 'usd',
  interval_period TEXT, -- month, year

  -- Included usage
  included_usage TEXT, -- JSON object {meterId: amount}

  -- Overage pricing
  overage TEXT, -- JSON object {meterId, unitPrice, unitSize}

  -- Rate limits
  rate_limit TEXT, -- JSON object

  -- Features
  features TEXT DEFAULT '[]', -- JSON array

  -- Display
  highlighted INTEGER DEFAULT 0,
  sort_order INTEGER DEFAULT 0,

  created_at TEXT NOT NULL,

  FOREIGN KEY (api_id) REFERENCES apis(id) ON DELETE CASCADE,
  UNIQUE(api_id, slug),
  CONSTRAINT valid_type CHECK (type IN ('free', 'flat', 'tiered', 'usage'))
);

CREATE INDEX IF NOT EXISTS idx_plans_api ON plans(api_id);

-- Subscriptions
CREATE TABLE IF NOT EXISTS subscriptions (
  id TEXT PRIMARY KEY,
  api_id TEXT NOT NULL,
  plan_id TEXT NOT NULL,
  subscriber_id TEXT NOT NULL,
  subscriber_type TEXT NOT NULL DEFAULT 'user',

  status TEXT NOT NULL DEFAULT 'active',

  -- Billing period
  current_period_start TEXT NOT NULL,
  current_period_end TEXT NOT NULL,

  -- Usage
  usage TEXT DEFAULT '{}', -- JSON object {meterId: amount}

  -- Credits
  credits INTEGER DEFAULT 0,

  -- External reference
  external_id TEXT, -- Stripe subscription ID, etc.

  created_at TEXT NOT NULL,
  canceled_at TEXT,

  FOREIGN KEY (api_id) REFERENCES apis(id) ON DELETE CASCADE,
  FOREIGN KEY (plan_id) REFERENCES plans(id) ON DELETE RESTRICT,
  CONSTRAINT valid_status CHECK (status IN ('active', 'past_due', 'canceled', 'trialing')),
  CONSTRAINT valid_type CHECK (subscriber_type IN ('user', 'org'))
);

CREATE INDEX IF NOT EXISTS idx_subs_api ON subscriptions(api_id);
CREATE INDEX IF NOT EXISTS idx_subs_plan ON subscriptions(plan_id);
CREATE INDEX IF NOT EXISTS idx_subs_subscriber ON subscriptions(subscriber_id);
CREATE INDEX IF NOT EXISTS idx_subs_status ON subscriptions(status);

-- Billing Meters
CREATE TABLE IF NOT EXISTS billing_meters (
  id TEXT PRIMARY KEY,
  api_id TEXT NOT NULL,
  name TEXT NOT NULL,
  slug TEXT NOT NULL,
  description TEXT,

  -- What to track
  event TEXT NOT NULL, -- Event name
  aggregation TEXT NOT NULL, -- count, sum, unique, max
  value_field TEXT, -- Field to aggregate

  -- Filters
  filters TEXT, -- JSON array

  -- Reset period
  reset_period TEXT DEFAULT 'month',

  created_at TEXT NOT NULL,

  FOREIGN KEY (api_id) REFERENCES apis(id) ON DELETE CASCADE,
  UNIQUE(api_id, slug),
  CONSTRAINT valid_aggregation CHECK (aggregation IN ('count', 'sum', 'unique', 'max')),
  CONSTRAINT valid_reset CHECK (reset_period IN ('hour', 'day', 'week', 'month', 'never'))
);

CREATE INDEX IF NOT EXISTS idx_meters_api ON billing_meters(api_id);

-- =============================================================================
-- Governance Rules
-- =============================================================================

CREATE TABLE IF NOT EXISTS governance_rules (
  id TEXT PRIMARY KEY,
  api_id TEXT NOT NULL,
  name TEXT NOT NULL,
  description TEXT,
  enabled INTEGER DEFAULT 1,

  -- Trigger configuration
  trigger_config TEXT NOT NULL, -- JSON object

  -- Action configuration
  action_config TEXT NOT NULL, -- JSON object

  created_at TEXT NOT NULL,

  FOREIGN KEY (api_id) REFERENCES apis(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_rules_api ON governance_rules(api_id);
CREATE INDEX IF NOT EXISTS idx_rules_enabled ON governance_rules(enabled);
