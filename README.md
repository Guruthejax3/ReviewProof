# ReviewProof — Evidence-Driven AI Code Review Benchmarking Platform

ReviewProof is an engineering platform for running, normalizing, evaluating, and statistically auditing AI code reviewers (including Proofline, Greptile, and GitHub Copilot) against identical pinned pull request diffs and independently maintained ground truth.

## Key Capabilities

- **Benchmark Manager**: Pin repository URL, base commit, head commit, and patch SHA-256 across experiments with durable run tracking (`pending`, `running`, `completed`, `failed`, `interrupted`, `quota_exhausted`, `rate_limited`, `timed_out`).
- **Provider Adapter Layer & Honest Integration**: Supports authorized API execution when credentials are configured in server environment variables, plus a transparent manual JSON import workflow preserving unmodified raw payloads (`raw_reviews`) whenever external API access is unavailable.
- **Finding Normalizer**: Converts provider-specific payloads into a single strongly typed schema without ever dropping findings.
- **Independent Ground Truth Engine**: Isolates ground-truth defects from reviewer adapters; supports code-only vs. deployment-context requirements and human adjudication for newly discovered valid defects.
- **Deterministic Evaluation & Duplicate Detection**: Computes auditable root-cause + localization + evidence match scores, collapses exact/overlapping/multi-severity duplicates, routes ambiguous findings to adjudication, and handles zero denominators safely.
- **Statistical Analysis Module**: Reports precision, recall, F1, false positive rate, duplicate rate, evidence grounding rate, severity/localization accuracy, macro/micro averages, shared-case comparisons, pairwise Cohen's Kappa, Fleiss' Kappa, repeatability Jaccard scores, and 95% bootstrap confidence intervals with sample-size guardrails.
- **Proofline Integration**: Dedicated workflow for connecting repositories, pinning reviewed commits, importing Proofline CLI/API outputs, accepting/rejecting/disputing findings with evidence links, and comparing Proofline on identical shared cases.
- **Experiment Recovery & Idempotency**: Enforces unique idempotency keys to prevent duplicate webhook/retry attempts while clearly distinguishing explicit retries from intentional repeat runs.

## Quick Start

```bash
npm install
npm run dev
```

Open `http://localhost:3000`.

### Running Tests & Type Checks

```bash
npm test
npm run lint
npm run build
```

### Running the Reproducible Demonstration Script

```bash
npx tsx scripts/demo.ts
```

## Documentation

- [Phase 1 Upstream Audit](docs/AUDIT.md)
- [Phase 2 System Architecture](docs/ARCHITECTURE.md)
- [Security Architecture](docs/SECURITY.md)
- [Known Limitations](docs/LIMITATIONS.md)
