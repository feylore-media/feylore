CREATE TABLE metadata_provider_cache (
  cache_key text PRIMARY KEY, provider_key text NOT NULL, upstream_id text NOT NULL,
  state text NOT NULL CHECK (state IN ('pending','positive','negative','failed')),
  candidate jsonb, bytes integer NOT NULL DEFAULT 0 CHECK (bytes>=0),
  claim_id uuid, lease_until timestamptz, retrieved_at timestamptz, expires_at timestamptz, retry_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT metadata_provider_cache_claim_check CHECK ((state='pending')=(claim_id IS NOT NULL AND lease_until IS NOT NULL))
);
--> statement-breakpoint
CREATE INDEX metadata_provider_cache_retention_idx ON metadata_provider_cache(upstream_id,updated_at);
CREATE INDEX metadata_provider_cache_expiry_idx ON metadata_provider_cache(expires_at);
--> statement-breakpoint
CREATE TABLE metadata_provider_control (
  upstream_id text PRIMARY KEY,
  window_started_at timestamptz NOT NULL DEFAULT now(), day_started_at timestamptz NOT NULL DEFAULT now(),
  window_requests integer NOT NULL DEFAULT 0, day_requests integer NOT NULL DEFAULT 0, failures integer NOT NULL DEFAULT 0,
  next_request_at timestamptz NOT NULL DEFAULT now(), retry_at timestamptz, circuit_until timestamptz,
  CONSTRAINT metadata_provider_control_counts_check CHECK (window_requests>=0 AND day_requests>=0 AND failures>=0)
);
--> statement-breakpoint
CREATE TABLE metadata_provider_requests (
  id uuid PRIMARY KEY, upstream_id text NOT NULL REFERENCES metadata_provider_control(upstream_id),
  priority text NOT NULL CHECK (priority IN ('interactive','bulk')), state text NOT NULL CHECK (state IN ('waiting','active')),
  created_at timestamptz NOT NULL DEFAULT now(), lease_until timestamptz NOT NULL
);
--> statement-breakpoint
CREATE INDEX metadata_provider_requests_admission_idx ON metadata_provider_requests(upstream_id,state,priority,created_at);
CREATE INDEX metadata_provider_requests_lease_idx ON metadata_provider_requests(lease_until);
