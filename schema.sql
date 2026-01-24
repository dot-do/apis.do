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
