# Phase 1 — Upstream Repository Audit

## Audited Repositories & Workflows
- **Benchmark Reference**: `prooflinedev/ai-review-benchmarks`
- **Official CLI**: `prooflinedev/cli` (`proofline.sh`)

---

## 1. Existing Upstream Architecture

`prooflinedev/ai-review-benchmarks` establishes an empirical harness for comparing automated pull request reviewers against a shared target codebase:

- **Target Application**: A Python service coupled with an AWS deployment architecture (infrastructure configuration, runtime parameters, and multi-site records).
- **Eight Standardized Review Cases (`case-01` through `case-08`)**: Controlled pull request patches representing distinct defect classes:
  - Code-only defects verifiable strictly from the diff and repository context.
  - False-alarm traps where code looks suspicious in isolation but is safe given surrounding guards or runtime constraints.
  - Deployment-context cases (specifically Cases `04–06` with synthetic multi-site deployment records) where determining defect validity requires knowledge of live AWS/infrastructure topology rather than code diff alone.
- **Provider-by-Case Observation Matrix**: Structured grid mapping participating AI reviewers (e.g., 5 configurations × 8 cases = 40 observations) with explicit tracking of non-completion states (`completed`, `quota_stop`, `unattempted`, `integration_error`).
- **Methodology Documentation**: `docs/experiment.md` emphasizes isolating ground truth from reviewer inputs, capturing raw responses, and tracing scores back to exact commit SHAs.

## 2. Proofline CLI & Integration Workflow

Inspection of `prooflinedev/cli` and `proofline.sh` confirms Proofline's operational model:
- Installed via `curl -fsSL https://proofline.sh/cli | sh`, authenticated with `proofline login`, and paired to GitHub/GitLab via `proofline setup`.
- Supports range-scoped reviews (`proofline review --source-provider git --range BASE..HEAD`), CI annotations (`proofline ci review --annotations`), deployment health verification (`proofline ci deploy --until 1h`), repository rules at merge base (`.proofline.yaml`), and coding-agent MCP integration (`npx @proofline/mcp`).
- Core differentiator: evaluates diffs jointly with infrastructure/deployment topology rather than treating code diffs as isolated text.

## 3. Identified Gaps & Missing Functionality

1. **No Normalized Cross-Provider Schema**: Raw comments from Proofline, Greptile, and GitHub Copilot vary widely in line anchoring, severity taxonomy, and evidence structure, making automated cross-provider aggregation brittle.
2. **Manual / Non-Auditable Matching**: Mapping reviewer comments to ground-truth defects without deterministic localization/root-cause rules and an explicit human adjudication queue risks confirmation bias and irreproducible scoring.
3. **Lack of Structured Duplicate Collapsing**: Reviewers frequently emit multiple overlapping comments for a single underlying root cause (sometimes with conflicting severities), distorting raw FP/TP counts if not collapsed deterministically.
4. **Statistical Rigor & Small-Sample Guardrails**: Raw percentage tables on 8-case samples can invite invalid rankings unless accompanied by shared-case intersection denominators, bootstrap confidence intervals, inter-reviewer agreement (Cohen's/Fleiss' Kappa), and explicit warnings against over-claiming statistical significance.
5. **Run Durability & Idempotency**: Long-running benchmark matrices hit rate limits, timeouts, and webhook retries. Without persistent run state, idempotency keys, and explicit retry vs. intentional-repeat distinction, interrupted matrices corrupt provenance.
6. **Evidence Type Separation**: Code-only reviewers should not be unfairly penalized on findings that strictly require deployment telemetry unavailable to them; code evidence and deployment evidence must be tracked separately.

## 4. Security & Integrity Concerns

- **Answer Key Leakage**: Ground-truth definitions must be isolated at both the storage/query boundary and adapter input DTO so no provider adapter can ever inspect expected defects.
- **Untrusted Inputs**: Imported JSON review dumps, patches, and repository files must be treated as untrusted data—validated strictly via schemas, size-limited, never executed via subprocesses or `eval`, and rendered safely without raw HTML injection.
- **Credential Exposure**: GitHub and reviewer API tokens must remain exclusively server-side (`process.env`), never serialized to client bundles or written into audit logs.
- **Path Traversal & SSRF**: Export paths and external repository/API URLs require strict path confinement and host/IP allowlisting.

## 5. Contribution & Architecture Opportunity

ReviewProof builds an isolated, upstream-compatible benchmarking platform that imports the 8-case structure while preserving upstream files untouched, adding:
- Strict ground-truth isolation boundary.
- Deterministic normalization, duplicate detection, and explainable matching with an explicit human adjudication queue.
- Code vs. deployment evidence traceability.
- Persistent run recovery, idempotency keys, and audit logs.
- Statistical analysis module with bootstrap confidence intervals, inter-reviewer agreement, and shared-case filtering.
