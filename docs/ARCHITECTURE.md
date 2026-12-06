# Phase 2 — ReviewProof System Architecture

## 1. Architectural Overview

ReviewProof is structured as a modular TypeScript full-stack system with strict trust boundaries between **Reviewer Execution**, **Ground Truth Management**, **Deterministic Evaluation**, and **Statistical Analysis**.

```
┌─────────────────────────────────────────────────────────────────────────┐
│                         React + TypeScript SPA                          │
│  12 Views: Dashboard, Experiments, Create, Cases, Providers, Results,   │
│  Findings, Evidence, Statistics, Proofline, Run History, Settings       │
└──────────────────────────────┬──────────────────────────────────────────┘
                               │ REST / JSON (Bearer Auth on mutations)
┌──────────────────────────────▼──────────────────────────────────────────┐
│                     Express Security & API Gateway                      │
│  CORS Allowlist · Body Limits · Rate Limiter · Scrypt Auth · Audit Log  │
└──────┬──────────────────────┬───────────────────────┬───────────────────┘
       │                      │                       │
┌──────▼──────────┐  ┌────────▼────────┐  ┌───────────▼──────────────────┐
│ Provider Adapter│  │ Finding         │  │ Deterministic Evaluation &   │
│ Layer           │  │ Normalizer      │  │ Statistical Analysis Engine  │
│ - Proofline     │  │ - Preserves raw │  │ - Root-cause & line matching │
│ - Greptile      │  │ - Never drops   │  │ - Duplicate detection        │
│ - GitHub Copilot│  │ - Common schema │  │ - Ambiguous -> Adjudication  │
│ - JSON Importer │  │                 │  │ - Bootstrap CIs & Kappa      │
└──────┬──────────┘  └────────┬────────┘  └───────────┬──────────────────┘
       │                      │                       │
       └──────────────────────┴───────────────────────┘
                               │ Parameterized Prepared Statements
┌──────────────────────────────▼──────────────────────────────────────────┐
│             SQLite Persistence (PostgreSQL-Compatible SQL)              │
│  Migrations in /db/migrations/ · Append-only raw_reviews & audit_logs   │
└─────────────────────────────────────────────────────────────────────────┘
```

## 2. Database Schema (PostgreSQL-Compatible SQLite)

All migrations live in `/db/migrations/001_initial.sql` and are tracked in `schema_migrations`:

- `auth_credentials`: Scrypt-hashed admin credential for first-run setup (overridden when `REVIEWPROOF_ADMIN_PASSWORD` is configured).
- `benchmark_cases`: Pinned `case_id`, `repo_url`, `base_commit`, `head_commit`, `patch_sha256`, `patch_diff`, `requires_deployment_context`, `deployment_snapshot_json`.
- `ground_truth_defects`: Strictly isolated table (`gt_id`, `case_id`, `file_path`, `line_start`, `line_end`, `root_cause`, `expected_severity`, `category`, `explanation`, `verification_method`, `evidence_reference`, `requires_deployment_context`, `adjudication_status`). Never queried by provider adapters.
- `experiments`: `experiment_id`, `name`, `description`, `repo_url`, `base_commit`, `head_commit`, `patch_sha256`, `provider_ids_json`, `case_ids_json`, `config_json`, `status`, timestamps.
- `review_runs`: `run_id`, `experiment_id`, `case_id`, `provider`, `attempt_number`, `run_kind` (`initial | retry | intentional_repeat`), `idempotency_key` (UNIQUE), `status` (`pending | running | completed | failed | interrupted | quota_exhausted | rate_limited | timed_out`), `parent_run_id`, error metadata, duration.
- `raw_reviews`: Immutable raw JSON payload (`raw_review_id`, `run_id`, `experiment_id`, `case_id`, `provider`, `source_mode`, `payload_json`, `payload_sha256`, `received_at`). Never overwritten.
- `normalized_findings`: Standardized finding schema linked to `raw_review_id`, `run_id`, `experiment_id`, `case_id`, preserving `evidence_json`, `evidence_type` (`code | deployment | mixed | none`), and `raw_review_reference`.
- `evaluation_decisions`: Deterministic + adjudicated verdicts (`decision_id`, `experiment_id`, `finding_id`, `matched_gt_id`, `classification` (`TP | FP | DUPLICATE | AMBIGUOUS | DISCOVERED_VALID | UNSUPPORTED | UNAVAILABLE_CONTEXT`), `duplicate_of_finding_id`, `match_score`, `localization_exact`, `severity_match`, `evidence_grounded`, `decision_source` (`deterministic | human_adjudication`), `reason`, `reviewer_notes`, `adjudicated_by`, timestamps).
- `proofline_connections`: Connected GitHub repository records, pinned commits, Proofline CLI/API review provenance, and per-finding dispositions (`accepted | rejected | disputed`).
- `audit_logs`: Append-only security and workflow audit trail.

## 3. Ground-Truth Isolation Boundary

Provider adapters accept ONLY a `SanitizedReviewInput` object containing:
- `experimentId`, `caseId`, `repoUrl`, `baseCommit`, `headCommit`, `patchSha256`, `patchDiff`
- `deploymentSnapshot` (ONLY if the experiment explicitly enables deployment context for that provider)

The `SanitizedReviewInput` builder asserts and strips any ground-truth keys (`groundTruth`, `expectedFindings`, `answerKey`, `gt_id`) before invoking any adapter. Automated unit tests verify that ground truth is never serialized into adapter payloads.

## 4. Deterministic Evaluation & Matching Algorithm

1. **Duplicate Detection (First Pass per Run)**:
   - Exact duplicate: same normalized file path, overlapping line span, identical normalized title/description hash.
   - Overlapping root-cause duplicate: same file path, line proximity within ±5 lines (or overlapping ranges), and token Jaccard similarity $\ge 0.45$ or shared root-cause canonical terms.
   - Multi-severity duplicate: flagged explicitly when a reviewer reports the same root cause twice with differing severity labels.
   - Canonical finding is retained for TP/FP scoring; duplicates are preserved with `classification = 'DUPLICATE'` and `duplicate_of_finding_id`.
2. **Ground-Truth Matching (Second Pass)**:
   - Computes composite auditable score per `(finding, gt_defect)` pair:
     - File path match (normalized path equality: weight `0.30`).
     - Code localization proximity (exact overlap = `0.25`, within ±8 lines = `0.15`, same file = `0.05`).
     - Root-cause semantic token overlap + domain synonym matching (weight `0.30`).
     - Evidence grounding support (code line/symbol reference or deployment artifact match: weight `0.15`).
   - Threshold rules:
     - Score $\ge 0.65$ with file match -> `TP` (true positive), recording `severity_match` and `localization_exact`.
     - Score in `[0.42, 0.65)` -> `AMBIGUOUS` (routed to Human Adjudication queue; never silently discarded).
     - Score `< 0.42`:
       - If the finding cites concrete verifiable code evidence on a valid changed line, marked `AMBIGUOUS` (candidate newly discovered defect) so human adjudication can promote it to `DISCOVERED_VALID` or reject as `FP`.
       - If the finding lacks supporting evidence or contradicts ground truth, marked `FP` (or `UNSUPPORTED` when zero evidence is provided).
   - **Unavailable Deployment Context Fairness**: If a ground-truth defect has `requires_deployment_context = true` and the provider run had `has_deployment_context = false`, missed defects are tracked separately as `unavailable_context_fn` so code-only reviewers are never unfairly penalized for missing infrastructure telemetry.

## 5. Statistical Analysis Module

- **Zero-Denominator Safety**: Every ratio (`precision`, `recall`, `f1`, `fpr`, `duplicate_rate`, `evidence_grounding_rate`, `severity_accuracy`, `localization_accuracy`, `completion_rate`) returns `null` (displayed as `N/A`) along with explicit numerator/denominator counts whenever denominator is `0`.
- **Macro & Micro Averages**: Computed across completed shared cases only; macro averages mean per-case metrics, micro averages pool TP/FP/FN totals.
- **Bootstrap Confidence Intervals**: Deterministic seeded percentile bootstrap (1,000 resamples over cases) computing 95% CI when $n \ge 5$ cases; explicitly flags low statistical power when $n < 15$.
- **Inter-Reviewer Agreement**: Pairwise Cohen's Kappa ($\kappa$) and multi-provider Fleiss' Kappa over ground-truth defect detection vectors on shared cases.
- **Repeatability Analysis**: Measures finding-set Jaccard consistency across `intentional_repeat` runs on identical pinned commits.
