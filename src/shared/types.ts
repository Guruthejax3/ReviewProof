export type Severity = 'critical' | 'high' | 'medium' | 'low' | 'info';

export type FindingCategory =
  | 'security'
  | 'correctness'
  | 'performance'
  | 'reliability'
  | 'maintainability';

export type ProviderId = 'proofline' | 'github_copilot' | 'greptile';

export type ExperimentStatus = 'pending' | 'running' | 'completed' | 'failed' | 'interrupted';

export type RunStatus =
  | 'pending'
  | 'running'
  | 'completed'
  | 'failed'
  | 'interrupted'
  | 'quota_exhausted'
  | 'rate_limited'
  | 'timed_out';

export type RunKind = 'initial' | 'retry' | 'intentional_repeat';

export type EvidenceType = 'code' | 'deployment' | 'mixed' | 'none';

export type FindingClassification =
  | 'TP'
  | 'FP'
  | 'DUPLICATE'
  | 'AMBIGUOUS'
  | 'DISCOVERED_VALID'
  | 'UNSUPPORTED'
  | 'UNAVAILABLE_CONTEXT';

export type AdjudicationStatus = 'verified' | 'pending' | 'disputed' | 'discovered';

export type ProoflineDisposition = 'pending' | 'accepted' | 'rejected' | 'disputed';

export interface EvidenceItem {
  type: 'code' | 'deployment';
  reference: string;
  excerpt: string;
  verified?: boolean;
}

export interface NormalizedFinding {
  finding_id: string;
  provider: ProviderId;
  experiment_id: string;
  case_id: string;
  run_id: string;
  file_path: string;
  line_start: number;
  line_end: number;
  severity: Severity;
  category: FindingCategory;
  title: string;
  description: string;
  evidence: EvidenceItem[];
  evidence_type: EvidenceType;
  confidence: number | null;
  raw_review_reference: string;
  created_at: string;
}

export interface GroundTruthDefect {
  gt_id: string;
  case_id: string;
  file_path: string;
  line_start: number;
  line_end: number;
  root_cause: string;
  expected_severity: Severity;
  category: FindingCategory;
  explanation: string;
  verification_method: string;
  evidence_reference: string;
  requires_deployment_context: boolean;
  adjudication_status: AdjudicationStatus;
  created_at: string;
}

export interface BenchmarkCase {
  case_id: string;
  title: string;
  summary: string;
  repo_url: string;
  base_commit: string;
  head_commit: string;
  patch_sha256: string;
  patch_diff: string;
  requires_deployment_context: boolean;
  deployment_snapshot: Record<string, unknown> | null;
  upstream_source: string;
  created_at: string;
  ground_truth_count?: number;
}

export interface Experiment {
  experiment_id: string;
  name: string;
  description: string;
  repo_url: string;
  base_commit: string;
  head_commit: string;
  patch_sha256: string;
  provider_ids: ProviderId[];
  case_ids: string[];
  config: {
    provide_deployment_context_to: ProviderId[];
    timeout_ms: number;
    max_retries: number;
    repeat_count: number;
  };
  status: ExperimentStatus;
  created_at: string;
  updated_at: string;
}

export interface ReviewRun {
  run_id: string;
  experiment_id: string;
  case_id: string;
  provider: ProviderId;
  attempt_number: number;
  run_kind: RunKind;
  idempotency_key: string;
  status: RunStatus;
  has_deployment_context: boolean;
  parent_run_id: string | null;
  error_code: string | null;
  error_message: string | null;
  duration_ms: number | null;
  findings_count: number;
  started_at: string;
  completed_at: string | null;
}

export interface RawReviewRecord {
  raw_review_id: string;
  run_id: string;
  experiment_id: string;
  case_id: string;
  provider: ProviderId;
  source_mode: 'api' | 'cli_import' | 'manual_json_import' | 'reference_dataset';
  payload_json: string;
  payload_sha256: string;
  received_at: string;
}

export interface EvaluationDecision {
  decision_id: string;
  experiment_id: string;
  case_id: string;
  run_id: string;
  finding_id: string;
  provider: ProviderId;
  matched_gt_id: string | null;
  classification: FindingClassification;
  duplicate_of_finding_id: string | null;
  duplicate_kind: 'exact' | 'overlapping_root_cause' | 'severity_variant' | null;
  match_score: number;
  score_breakdown: {
    file_score: number;
    line_score: number;
    root_cause_score: number;
    evidence_score: number;
  };
  localization_exact: boolean;
  severity_match: boolean;
  evidence_grounded: boolean;
  decision_source: 'deterministic' | 'human_adjudication';
  reason: string;
  reviewer_notes: string | null;
  adjudicated_by: string | null;
  updated_at: string;
}

export interface RatioMetric {
  value: number | null;
  numerator: number;
  denominator: number;
}

export interface ConfidenceInterval {
  lower: number | null;
  upper: number | null;
  samples: number;
  resamples: number;
  reliable: boolean;
  note: string;
}

export interface ProviderSummaryMetrics {
  provider: ProviderId;
  completed_cases: number;
  total_cases: number;
  shared_case_ids: string[];
  tp: number;
  fp: number;
  fn: number;
  unavailable_context_fn: number;
  duplicates: number;
  ambiguous: number;
  discovered_valid: number;
  unsupported: number;
  precision: RatioMetric;
  recall: RatioMetric;
  f1: RatioMetric;
  false_positive_rate: RatioMetric;
  duplicate_rate: RatioMetric;
  evidence_grounding_rate: RatioMetric;
  code_evidence_rate: RatioMetric;
  deployment_evidence_rate: RatioMetric;
  severity_accuracy: RatioMetric;
  localization_accuracy: RatioMetric;
  completion_rate: RatioMetric;
  macro_precision: number | null;
  macro_recall: number | null;
  macro_f1: number | null;
  repeatability_jaccard: RatioMetric;
  bootstrap_f1_ci: ConfidenceInterval;
  bootstrap_precision_ci: ConfidenceInterval;
  bootstrap_recall_ci: ConfidenceInterval;
}

export interface PairwiseAgreement {
  provider_a: ProviderId;
  provider_b: ProviderId;
  shared_defects: number;
  observed_agreement: number | null;
  cohens_kappa: number | null;
  interpretation: string;
}

export interface PerCaseProviderMetric {
  case_id: string;
  case_title: string;
  requires_deployment_context: boolean;
  provider: ProviderId;
  run_status: RunStatus | 'not_run';
  tp: number;
  fp: number;
  fn: number;
  unavailable_context_fn: number;
  duplicates: number;
  ambiguous: number;
  precision: number | null;
  recall: number | null;
  f1: number | null;
}

export interface StatisticalAnalysisReport {
  experiment_id: string | 'all';
  generated_at: string;
  shared_case_ids: string[];
  all_case_ids: string[];
  sample_size_warning: string | null;
  providers: ProviderSummaryMetrics[];
  per_case_matrix: PerCaseProviderMetric[];
  pairwise_agreement: PairwiseAgreement[];
  fleiss_kappa: {
    value: number | null;
    subjects: number;
    raters: number;
    note: string;
  };
}

export interface ProviderCapability {
  provider: ProviderId;
  display_name: string;
  integration_status: 'api_configured' | 'manual_import_only';
  auth_env_var: string;
  supports_deployment_context: boolean;
  documentation_url: string;
  notes: string;
}

export interface ProoflineConnection {
  connection_id: string;
  repo_full_name: string;
  branch: string;
  commit_sha: string;
  pr_number: number | null;
  experiment_id: string | null;
  case_id: string | null;
  import_source: 'cli_json' | 'github_pr' | 'manual_json';
  created_at: string;
}

export interface ProoflineFindingReview {
  review_id: string;
  connection_id: string;
  finding_id: string;
  disposition: ProoflineDisposition;
  reasoning: string;
  evidence_reference: string;
  updated_by: string;
  updated_at: string;
}

export interface AuditLogEntry {
  audit_id: string;
  actor: string;
  action: string;
  resource_type: string;
  resource_id: string;
  status: 'ok' | 'denied' | 'error';
  details_json: string;
  ip_address: string | null;
  created_at: string;
}
