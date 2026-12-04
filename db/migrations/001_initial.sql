-- ReviewProof Initial Schema Migration (PostgreSQL-Compatible SQLite DDL)
-- Version: 001_initial

CREATE TABLE IF NOT EXISTS schema_migrations (
  version TEXT PRIMARY KEY,
  applied_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS auth_credentials (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  password_hash TEXT NOT NULL,
  salt TEXT NOT NULL,
  claimed_by TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS benchmark_cases (
  case_id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  summary TEXT NOT NULL,
  repo_url TEXT NOT NULL,
  base_commit TEXT NOT NULL,
  head_commit TEXT NOT NULL,
  patch_sha256 TEXT NOT NULL,
  patch_diff TEXT NOT NULL,
  requires_deployment_context INTEGER NOT NULL DEFAULT 0,
  deployment_snapshot_json TEXT,
  upstream_source TEXT NOT NULL DEFAULT 'prooflinedev/ai-review-benchmarks',
  created_at TEXT NOT NULL
);

-- Ground truth is strictly isolated from provider adapters.
CREATE TABLE IF NOT EXISTS ground_truth_defects (
  gt_id TEXT PRIMARY KEY,
  case_id TEXT NOT NULL,
  file_path TEXT NOT NULL,
  line_start INTEGER NOT NULL,
  line_end INTEGER NOT NULL,
  root_cause TEXT NOT NULL,
  expected_severity TEXT NOT NULL,
  category TEXT NOT NULL,
  explanation TEXT NOT NULL,
  verification_method TEXT NOT NULL,
  evidence_reference TEXT NOT NULL,
  requires_deployment_context INTEGER NOT NULL DEFAULT 0,
  adjudication_status TEXT NOT NULL DEFAULT 'verified',
  created_at TEXT NOT NULL,
  FOREIGN KEY (case_id) REFERENCES benchmark_cases(case_id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS experiments (
  experiment_id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  description TEXT NOT NULL,
  repo_url TEXT NOT NULL,
  base_commit TEXT NOT NULL,
  head_commit TEXT NOT NULL,
  patch_sha256 TEXT NOT NULL,
  provider_ids_json TEXT NOT NULL,
  case_ids_json TEXT NOT NULL,
  config_json TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS review_runs (
  run_id TEXT PRIMARY KEY,
  experiment_id TEXT NOT NULL,
  case_id TEXT NOT NULL,
  provider TEXT NOT NULL,
  attempt_number INTEGER NOT NULL DEFAULT 1,
  run_kind TEXT NOT NULL DEFAULT 'initial',
  idempotency_key TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL DEFAULT 'pending',
  has_deployment_context INTEGER NOT NULL DEFAULT 0,
  parent_run_id TEXT,
  error_code TEXT,
  error_message TEXT,
  duration_ms INTEGER,
  started_at TEXT NOT NULL,
  completed_at TEXT,
  FOREIGN KEY (experiment_id) REFERENCES experiments(experiment_id) ON DELETE CASCADE,
  FOREIGN KEY (case_id) REFERENCES benchmark_cases(case_id) ON DELETE CASCADE
);

-- Immutable raw reviewer responses. Never overwritten.
CREATE TABLE IF NOT EXISTS raw_reviews (
  raw_review_id TEXT PRIMARY KEY,
  run_id TEXT NOT NULL,
  experiment_id TEXT NOT NULL,
  case_id TEXT NOT NULL,
  provider TEXT NOT NULL,
  source_mode TEXT NOT NULL,
  payload_json TEXT NOT NULL,
  payload_sha256 TEXT NOT NULL,
  received_at TEXT NOT NULL,
  FOREIGN KEY (run_id) REFERENCES review_runs(run_id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS normalized_findings (
  finding_id TEXT PRIMARY KEY,
  provider TEXT NOT NULL,
  experiment_id TEXT NOT NULL,
  case_id TEXT NOT NULL,
  run_id TEXT NOT NULL,
  file_path TEXT NOT NULL,
  line_start INTEGER NOT NULL,
  line_end INTEGER NOT NULL,
  severity TEXT NOT NULL,
  category TEXT NOT NULL,
  title TEXT NOT NULL,
  description TEXT NOT NULL,
  evidence_json TEXT NOT NULL,
  evidence_type TEXT NOT NULL,
  confidence REAL,
  raw_review_reference TEXT NOT NULL,
  created_at TEXT NOT NULL,
  FOREIGN KEY (run_id) REFERENCES review_runs(run_id) ON DELETE CASCADE,
  FOREIGN KEY (raw_review_reference) REFERENCES raw_reviews(raw_review_id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS evaluation_decisions (
  decision_id TEXT PRIMARY KEY,
  experiment_id TEXT NOT NULL,
  case_id TEXT NOT NULL,
  run_id TEXT NOT NULL,
  finding_id TEXT NOT NULL UNIQUE,
  provider TEXT NOT NULL,
  matched_gt_id TEXT,
  classification TEXT NOT NULL,
  duplicate_of_finding_id TEXT,
  duplicate_kind TEXT,
  match_score REAL NOT NULL DEFAULT 0,
  score_breakdown_json TEXT NOT NULL,
  localization_exact INTEGER NOT NULL DEFAULT 0,
  severity_match INTEGER NOT NULL DEFAULT 0,
  evidence_grounded INTEGER NOT NULL DEFAULT 0,
  decision_source TEXT NOT NULL DEFAULT 'deterministic',
  reason TEXT NOT NULL,
  reviewer_notes TEXT,
  adjudicated_by TEXT,
  updated_at TEXT NOT NULL,
  FOREIGN KEY (finding_id) REFERENCES normalized_findings(finding_id) ON DELETE CASCADE,
  FOREIGN KEY (matched_gt_id) REFERENCES ground_truth_defects(gt_id) ON DELETE SET NULL
);

CREATE TABLE IF NOT EXISTS proofline_connections (
  connection_id TEXT PRIMARY KEY,
  repo_full_name TEXT NOT NULL,
  branch TEXT NOT NULL,
  commit_sha TEXT NOT NULL,
  pr_number INTEGER,
  experiment_id TEXT,
  case_id TEXT,
  import_source TEXT NOT NULL DEFAULT 'cli_json',
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS proofline_finding_reviews (
  review_id TEXT PRIMARY KEY,
  connection_id TEXT NOT NULL,
  finding_id TEXT NOT NULL UNIQUE,
  disposition TEXT NOT NULL DEFAULT 'pending',
  reasoning TEXT NOT NULL,
  evidence_reference TEXT NOT NULL,
  updated_by TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  FOREIGN KEY (connection_id) REFERENCES proofline_connections(connection_id) ON DELETE CASCADE,
  FOREIGN KEY (finding_id) REFERENCES normalized_findings(finding_id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS audit_logs (
  audit_id TEXT PRIMARY KEY,
  actor TEXT NOT NULL,
  action TEXT NOT NULL,
  resource_type TEXT NOT NULL,
  resource_id TEXT NOT NULL,
  status TEXT NOT NULL,
  details_json TEXT NOT NULL,
  ip_address TEXT,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_runs_experiment ON review_runs(experiment_id);
CREATE INDEX IF NOT EXISTS idx_findings_experiment ON normalized_findings(experiment_id);
CREATE INDEX IF NOT EXISTS idx_findings_case ON normalized_findings(case_id);
CREATE INDEX IF NOT EXISTS idx_findings_provider ON normalized_findings(provider);
CREATE INDEX IF NOT EXISTS idx_decisions_experiment ON evaluation_decisions(experiment_id);
CREATE INDEX IF NOT EXISTS idx_gt_case ON ground_truth_defects(case_id);
CREATE INDEX IF NOT EXISTS idx_audit_created ON audit_logs(created_at);
