import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import express from 'express';
import type Database from 'better-sqlite3';
import { z } from 'zod';
import type {
  BenchmarkCase,
  EvaluationDecision,
  Experiment,
  GroundTruthDefect,
  NormalizedFinding,
  ProviderId,
  ReviewRun,
} from '../src/shared/types.ts';
import { resolveSafeFilePath } from './db.ts';
import {
  createCorsMiddleware,
  createRateLimiter,
  getAuthStatus,
  hashPassword,
  requireAuth,
  signSessionToken,
  validateExternalUrl,
  verifyPassword,
  writeAuditLog,
  type AuthenticatedRequest,
} from './security.ts';
import {
  ADAPTER_REGISTRY,
  buildSanitizedReviewInput,
  getProviderCapabilities,
} from './engine/adapters.ts';
import { normalizeRawReviewPayload } from './engine/normalizer.ts';
import { evaluateFindingsDeterministically } from './engine/evaluator.ts';
import { computeStatisticalReport } from './engine/statistics.ts';

const ProviderEnum = z.enum(['proofline', 'github_copilot', 'greptile']);
const SeverityEnum = z.enum(['critical', 'high', 'medium', 'low', 'info']);
const CategoryEnum = z.enum([
  'security',
  'correctness',
  'performance',
  'reliability',
  'maintainability',
]);

function sha256(text: string): string {
  return crypto.createHash('sha256').update(text).digest('hex');
}

function mapCaseRow(row: Record<string, unknown>): BenchmarkCase {
  return {
    case_id: String(row.case_id),
    title: String(row.title),
    summary: String(row.summary),
    repo_url: String(row.repo_url),
    base_commit: String(row.base_commit),
    head_commit: String(row.head_commit),
    patch_sha256: String(row.patch_sha256),
    patch_diff: String(row.patch_diff),
    requires_deployment_context: Boolean(row.requires_deployment_context),
    deployment_snapshot: row.deployment_snapshot_json
      ? (JSON.parse(String(row.deployment_snapshot_json)) as Record<string, unknown>)
      : null,
    upstream_source: String(row.upstream_source),
    created_at: String(row.created_at),
    ground_truth_count:
      typeof row.ground_truth_count === 'number' ? row.ground_truth_count : undefined,
  };
}

function mapGtRow(row: Record<string, unknown>): GroundTruthDefect {
  return {
    gt_id: String(row.gt_id),
    case_id: String(row.case_id),
    file_path: String(row.file_path),
    line_start: Number(row.line_start),
    line_end: Number(row.line_end),
    root_cause: String(row.root_cause),
    expected_severity: String(row.expected_severity) as GroundTruthDefect['expected_severity'],
    category: String(row.category) as GroundTruthDefect['category'],
    explanation: String(row.explanation),
    verification_method: String(row.verification_method),
    evidence_reference: String(row.evidence_reference),
    requires_deployment_context: Boolean(row.requires_deployment_context),
    adjudication_status: String(row.adjudication_status) as GroundTruthDefect['adjudication_status'],
    created_at: String(row.created_at),
  };
}

function mapExperimentRow(row: Record<string, unknown>): Experiment {
  return {
    experiment_id: String(row.experiment_id),
    name: String(row.name),
    description: String(row.description),
    repo_url: String(row.repo_url),
    base_commit: String(row.base_commit),
    head_commit: String(row.head_commit),
    patch_sha256: String(row.patch_sha256),
    provider_ids: JSON.parse(String(row.provider_ids_json)) as ProviderId[],
    case_ids: JSON.parse(String(row.case_ids_json)) as string[],
    config: JSON.parse(String(row.config_json)) as Experiment['config'],
    status: String(row.status) as Experiment['status'],
    created_at: String(row.created_at),
    updated_at: String(row.updated_at),
  };
}

function mapRunRow(row: Record<string, unknown>): ReviewRun {
  return {
    run_id: String(row.run_id),
    experiment_id: String(row.experiment_id),
    case_id: String(row.case_id),
    provider: String(row.provider) as ProviderId,
    attempt_number: Number(row.attempt_number),
    run_kind: String(row.run_kind) as ReviewRun['run_kind'],
    idempotency_key: String(row.idempotency_key),
    status: String(row.status) as ReviewRun['status'],
    has_deployment_context: Boolean(row.has_deployment_context),
    parent_run_id: row.parent_run_id ? String(row.parent_run_id) : null,
    error_code: row.error_code ? String(row.error_code) : null,
    error_message: row.error_message ? String(row.error_message) : null,
    duration_ms: row.duration_ms != null ? Number(row.duration_ms) : null,
    findings_count: typeof row.findings_count === 'number' ? row.findings_count : 0,
    started_at: String(row.started_at),
    completed_at: row.completed_at ? String(row.completed_at) : null,
  };
}

function mapFindingRow(row: Record<string, unknown>): NormalizedFinding {
  return {
    finding_id: String(row.finding_id),
    provider: String(row.provider) as ProviderId,
    experiment_id: String(row.experiment_id),
    case_id: String(row.case_id),
    run_id: String(row.run_id),
    file_path: String(row.file_path),
    line_start: Number(row.line_start),
    line_end: Number(row.line_end),
    severity: String(row.severity) as NormalizedFinding['severity'],
    category: String(row.category) as NormalizedFinding['category'],
    title: String(row.title),
    description: String(row.description),
    evidence: JSON.parse(String(row.evidence_json)),
    evidence_type: String(row.evidence_type) as NormalizedFinding['evidence_type'],
    confidence: row.confidence != null ? Number(row.confidence) : null,
    raw_review_reference: String(row.raw_review_reference),
    created_at: String(row.created_at),
  };
}

function mapDecisionRow(row: Record<string, unknown>): EvaluationDecision {
  return {
    decision_id: String(row.decision_id),
    experiment_id: String(row.experiment_id),
    case_id: String(row.case_id),
    run_id: String(row.run_id),
    finding_id: String(row.finding_id),
    provider: String(row.provider) as ProviderId,
    matched_gt_id: row.matched_gt_id ? String(row.matched_gt_id) : null,
    classification: String(row.classification) as EvaluationDecision['classification'],
    duplicate_of_finding_id: row.duplicate_of_finding_id ? String(row.duplicate_of_finding_id) : null,
    duplicate_kind: row.duplicate_kind
      ? (String(row.duplicate_kind) as EvaluationDecision['duplicate_kind'])
      : null,
    match_score: Number(row.match_score),
    score_breakdown: JSON.parse(String(row.score_breakdown_json)),
    localization_exact: Boolean(row.localization_exact),
    severity_match: Boolean(row.severity_match),
    evidence_grounded: Boolean(row.evidence_grounded),
    decision_source: String(row.decision_source) as EvaluationDecision['decision_source'],
    reason: String(row.reason),
    reviewer_notes: row.reviewer_notes ? String(row.reviewer_notes) : null,
    adjudicated_by: row.adjudicated_by ? String(row.adjudicated_by) : null,
    updated_at: String(row.updated_at),
  };
}

function loadStatisticsForScope(db: Database.Database, experimentId: string | 'all') {
  let expCases: BenchmarkCase[];
  let providers: ProviderId[];
  let runs: ReviewRun[];
  let findings: NormalizedFinding[];
  let decisions: EvaluationDecision[];

  if (experimentId === 'all') {
    expCases = (
      db.prepare('SELECT * FROM benchmark_cases ORDER BY case_id ASC').all() as Record<
        string,
        unknown
      >[]
    ).map(mapCaseRow);
    providers = ['proofline', 'greptile', 'github_copilot'];
    runs = (
      db
        .prepare(
          `SELECT r.*, (SELECT COUNT(*) FROM normalized_findings nf WHERE nf.run_id = r.run_id) as findings_count
           FROM review_runs r ORDER BY r.started_at ASC`
        )
        .all() as Record<string, unknown>[]
    ).map(mapRunRow);
    findings = (
      db.prepare('SELECT * FROM normalized_findings').all() as Record<string, unknown>[]
    ).map(mapFindingRow);
    decisions = (
      db.prepare('SELECT * FROM evaluation_decisions').all() as Record<string, unknown>[]
    ).map(mapDecisionRow);
  } else {
    const expRow = db
      .prepare('SELECT * FROM experiments WHERE experiment_id = ?')
      .get(experimentId) as Record<string, unknown> | undefined;
    if (!expRow) return null;
    const exp = mapExperimentRow(expRow);
    providers = exp.provider_ids;

    const placeholders = exp.case_ids.map(() => '?').join(',');
    expCases =
      exp.case_ids.length > 0
        ? (
            db
              .prepare(
                `SELECT * FROM benchmark_cases WHERE case_id IN (${placeholders}) ORDER BY case_id ASC`
              )
              .all(...exp.case_ids) as Record<string, unknown>[]
          ).map(mapCaseRow)
        : [];
    runs = (
      db
        .prepare(
          `SELECT r.*, (SELECT COUNT(*) FROM normalized_findings nf WHERE nf.run_id = r.run_id) as findings_count
           FROM review_runs r WHERE r.experiment_id = ? ORDER BY r.started_at ASC`
        )
        .all(experimentId) as Record<string, unknown>[]
    ).map(mapRunRow);
    findings = (
      db
        .prepare('SELECT * FROM normalized_findings WHERE experiment_id = ?')
        .all(experimentId) as Record<string, unknown>[]
    ).map(mapFindingRow);
    decisions = (
      db
        .prepare('SELECT * FROM evaluation_decisions WHERE experiment_id = ?')
        .all(experimentId) as Record<string, unknown>[]
    ).map(mapDecisionRow);
  }

  const caseIdSet = new Set(expCases.map((c) => c.case_id));
  const groundTruth = (
    db.prepare('SELECT * FROM ground_truth_defects').all() as Record<string, unknown>[]
  )
    .map(mapGtRow)
    .filter((gt) => caseIdSet.has(gt.case_id));

  return computeStatisticalReport({
    experimentId,
    cases: expCases,
    groundTruth,
    runs,
    findings,
    decisions,
    providers,
  });
}

function updateExperimentStatus(db: Database.Database, experimentId: string) {
  const runs = db
    .prepare('SELECT status FROM review_runs WHERE experiment_id = ?')
    .all(experimentId) as Array<{ status: string }>;
  if (runs.length === 0) return;

  const statuses = new Set(runs.map((r) => r.status));
  let nextStatus = 'completed';
  if (statuses.has('running')) nextStatus = 'running';
  else if (
    statuses.has('interrupted') ||
    statuses.has('quota_exhausted') ||
    statuses.has('rate_limited') ||
    statuses.has('timed_out')
  ) {
    nextStatus = 'interrupted';
  } else if (statuses.has('pending')) {
    nextStatus = 'pending';
  } else if (statuses.has('failed') && !statuses.has('completed')) {
    nextStatus = 'failed';
  } else if (statuses.has('failed')) {
    nextStatus = 'interrupted';
  }

  db.prepare('UPDATE experiments SET status = ?, updated_at = ? WHERE experiment_id = ?').run(
    nextStatus,
    new Date().toISOString(),
    experimentId
  );
}

export function createApiApp(
  db: Database.Database,
  options?: { rateLimitMax?: number }
): express.Express {
  const app = express();
  app.set('trust proxy', 1);

  // Security headers (iframe-compatible; never set X-Frame-Options)
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    next();
  });

  app.use(createCorsMiddleware());
  app.use(express.json({ limit: '2mb' }));

  const limiter = createRateLimiter({
    windowMs: 60_000,
    maxRequests: options?.rateLimitMax ?? 300,
  });
  app.use('/api', limiter);

  const auth = requireAuth(db);

  // Health & Auth
  app.get('/api/health', (_req, res) => {
    const migrations = db
      .prepare('SELECT version, applied_at FROM schema_migrations ORDER BY version ASC')
      .all();
    res.json({ ok: true, database: 'sqlite', migrations });
  });

  app.get('/api/auth/status', (req, res) => {
    res.json(getAuthStatus(db, req));
  });

  app.post('/api/auth/setup', (req, res) => {
    if (process.env.REVIEWPROOF_ADMIN_PASSWORD?.trim()) {
      res.status(409).json({
        error: 'Already configured',
        message: 'Admin password is controlled by server environment variable REVIEWPROOF_ADMIN_PASSWORD.',
      });
      return;
    }

    const schema = z.object({
      username: z.string().min(2).max(64).default('engineer'),
      password: z.string().min(8).max(128),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid credentials payload', details: parsed.error.issues });
      return;
    }

    const existing = db.prepare('SELECT id FROM auth_credentials WHERE id = 1').get();
    if (existing) {
      res.status(409).json({ error: 'Admin password already claimed. Please sign in.' });
      return;
    }

    const { hash, salt } = hashPassword(parsed.data.password);
    try {
      db.prepare(
        'INSERT INTO auth_credentials (id, password_hash, salt, claimed_by, created_at) VALUES (1, ?, ?, ?, ?)'
      ).run(hash, salt, parsed.data.username, new Date().toISOString());
    } catch {
      res.status(409).json({ error: 'Admin password already claimed.' });
      return;
    }

    const token = signSessionToken(parsed.data.username);
    writeAuditLog(db, {
      actor: parsed.data.username,
      action: 'AUTH_CLAIM_FIRST_RUN',
      resource_type: 'auth',
      resource_id: 'admin',
      status: 'ok',
      details: { mode: 'scrypt_claimed' },
      ip_address: req.ip ?? null,
    });

    res.status(201).json({ token, actor: parsed.data.username });
  });

  app.post('/api/auth/login', (req, res) => {
    const schema = z.object({
      username: z.string().min(1).max(64).default('engineer'),
      password: z.string().min(1).max(128),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid login payload' });
      return;
    }

    const envPw = process.env.REVIEWPROOF_ADMIN_PASSWORD?.trim();
    let valid = false;
    if (envPw) {
      const a = Buffer.from(parsed.data.password);
      const b = Buffer.from(envPw);
      valid = a.length === b.length && crypto.timingSafeEqual(a, b);
    } else {
      const row = db
        .prepare('SELECT password_hash, salt, claimed_by FROM auth_credentials WHERE id = 1')
        .get() as { password_hash: string; salt: string; claimed_by: string } | undefined;
      if (!row) {
        res.status(400).json({
          error: 'Setup required',
          message: 'No admin password claimed yet. Use /api/auth/setup first.',
        });
        return;
      }
      valid = verifyPassword(parsed.data.password, row.password_hash, row.salt);
    }

    if (!valid) {
      writeAuditLog(db, {
        actor: parsed.data.username,
        action: 'AUTH_LOGIN_FAILED',
        resource_type: 'auth',
        resource_id: 'admin',
        status: 'denied',
        details: { reason: 'Invalid password' },
        ip_address: req.ip ?? null,
      });
      res.status(401).json({ error: 'Invalid credentials' });
      return;
    }

    const token = signSessionToken(parsed.data.username);
    writeAuditLog(db, {
      actor: parsed.data.username,
      action: 'AUTH_LOGIN_SUCCESS',
      resource_type: 'auth',
      resource_id: 'admin',
      status: 'ok',
      details: {},
      ip_address: req.ip ?? null,
    });
    res.json({ token, actor: parsed.data.username });
  });

  // Dashboard (computed strictly from persisted SQLite data)
  app.get('/api/dashboard', (_req, res) => {
    const totalExperiments = (
      db.prepare('SELECT COUNT(*) as c FROM experiments').get() as { c: number }
    ).c;
    const totalCases = (
      db.prepare('SELECT COUNT(*) as c FROM benchmark_cases').get() as { c: number }
    ).c;
    const completedRuns = (
      db.prepare("SELECT COUNT(*) as c FROM review_runs WHERE status = 'completed'").get() as {
        c: number;
      }
    ).c;
    const totalRuns = (
      db.prepare('SELECT COUNT(*) as c FROM review_runs').get() as { c: number }
    ).c;
    const totalFindings = (
      db.prepare('SELECT COUNT(*) as c FROM normalized_findings').get() as { c: number }
    ).c;
    const evaluatedFindings = (
      db.prepare('SELECT COUNT(*) as c FROM evaluation_decisions').get() as { c: number }
    ).c;
    const ambiguousCount = (
      db
        .prepare("SELECT COUNT(*) as c FROM evaluation_decisions WHERE classification = 'AMBIGUOUS'")
        .get() as { c: number }
    ).c;
    const activeProviders = (
      db.prepare('SELECT COUNT(DISTINCT provider) as c FROM review_runs').get() as { c: number }
    ).c;

    const recentRuns = (
      db
        .prepare(
          `SELECT r.*, (SELECT COUNT(*) FROM normalized_findings nf WHERE nf.run_id = r.run_id) as findings_count
           FROM review_runs r ORDER BY r.started_at DESC LIMIT 12`
        )
        .all() as Record<string, unknown>[]
    ).map(mapRunRow);

    const incompleteRuns = (
      db
        .prepare(
          `SELECT r.*, (SELECT COUNT(*) FROM normalized_findings nf WHERE nf.run_id = r.run_id) as findings_count
           FROM review_runs r WHERE r.status != 'completed' ORDER BY r.started_at DESC`
        )
        .all() as Record<string, unknown>[]
    ).map(mapRunRow);

    const latestExperiment = db
      .prepare('SELECT experiment_id FROM experiments ORDER BY created_at DESC LIMIT 1')
      .get() as { experiment_id: string } | undefined;

    const stats = loadStatisticsForScope(db, latestExperiment?.experiment_id ?? 'all');

    res.json({
      summary: {
        total_experiments: totalExperiments,
        total_cases: totalCases,
        completed_runs: completedRuns,
        total_runs: totalRuns,
        active_reviewers: activeProviders,
        total_findings: totalFindings,
        evaluated_findings: evaluatedFindings,
        evaluation_coverage:
          totalFindings > 0 ? Number((evaluatedFindings / totalFindings).toFixed(4)) : null,
        pending_adjudications: ambiguousCount,
      },
      recent_runs: recentRuns,
      incomplete_runs: incompleteRuns,
      latest_experiment_id: latestExperiment?.experiment_id ?? null,
      provider_comparison: stats?.providers ?? [],
      shared_case_ids: stats?.shared_case_ids ?? [],
      sample_size_warning: stats?.sample_size_warning ?? null,
    });
  });

  // Benchmark Cases & Ground Truth
  app.get('/api/cases', (_req, res) => {
    const rows = db
      .prepare(
        `SELECT c.*, (SELECT COUNT(*) FROM ground_truth_defects g WHERE g.case_id = c.case_id) as ground_truth_count
         FROM benchmark_cases c ORDER BY c.case_id ASC`
      )
      .all() as Record<string, unknown>[];
    res.json({ cases: rows.map(mapCaseRow) });
  });

  app.get('/api/cases/:caseId', (req, res) => {
    const row = db
      .prepare('SELECT * FROM benchmark_cases WHERE case_id = ?')
      .get(req.params.caseId) as Record<string, unknown> | undefined;
    if (!row) {
      res.status(404).json({ error: 'Benchmark case not found' });
      return;
    }
    const gts = (
      db
        .prepare('SELECT * FROM ground_truth_defects WHERE case_id = ? ORDER BY gt_id ASC')
        .all(req.params.caseId) as Record<string, unknown>[]
    ).map(mapGtRow);

    res.json({ case: mapCaseRow(row), ground_truth: gts });
  });

  app.post('/api/cases', auth, (req: AuthenticatedRequest, res) => {
    const schema = z.object({
      case_id: z.string().regex(/^[a-z0-9_-]{3,48}$/),
      title: z.string().min(4).max(200),
      summary: z.string().min(4).max(1000),
      repo_url: z.string().url(),
      base_commit: z.string().regex(/^[a-f0-9]{7,40}$/i),
      head_commit: z.string().regex(/^[a-f0-9]{7,40}$/i),
      patch_diff: z.string().min(10).max(500_000),
      requires_deployment_context: z.boolean().default(false),
      deployment_snapshot: z.record(z.string(), z.unknown()).nullable().optional(),
      upstream_source: z.string().max(120).default('custom'),
    });

    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid case payload', details: parsed.error.issues });
      return;
    }

    try {
      validateExternalUrl(parsed.data.repo_url);
    } catch (e) {
      res.status(400).json({ error: e instanceof Error ? e.message : 'Invalid repository URL' });
      return;
    }

    const patchSha = sha256(parsed.data.patch_diff);
    const now = new Date().toISOString();

    try {
      db.prepare(`
        INSERT INTO benchmark_cases (
          case_id, title, summary, repo_url, base_commit, head_commit,
          patch_sha256, patch_diff, requires_deployment_context,
          deployment_snapshot_json, upstream_source, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        parsed.data.case_id,
        parsed.data.title,
        parsed.data.summary,
        parsed.data.repo_url,
        parsed.data.base_commit,
        parsed.data.head_commit,
        patchSha,
        parsed.data.patch_diff,
        parsed.data.requires_deployment_context ? 1 : 0,
        parsed.data.deployment_snapshot ? JSON.stringify(parsed.data.deployment_snapshot) : null,
        parsed.data.upstream_source,
        now
      );
    } catch {
      res.status(409).json({ error: `Case ${parsed.data.case_id} already exists.` });
      return;
    }

    writeAuditLog(db, {
      actor: req.actor!,
      action: 'CREATE_BENCHMARK_CASE',
      resource_type: 'benchmark_case',
      resource_id: parsed.data.case_id,
      status: 'ok',
      details: { patch_sha256: patchSha },
      ip_address: req.ip ?? null,
    });

    res.status(201).json({ case_id: parsed.data.case_id, patch_sha256: patchSha });
  });

  app.post('/api/cases/:caseId/ground-truth', auth, (req: AuthenticatedRequest, res) => {
    const existingCase = db
      .prepare('SELECT case_id FROM benchmark_cases WHERE case_id = ?')
      .get(req.params.caseId);
    if (!existingCase) {
      res.status(404).json({ error: 'Benchmark case not found' });
      return;
    }

    const schema = z.object({
      gt_id: z.string().regex(/^[a-z0-9_-]{3,64}$/).optional(),
      file_path: z.string().min(1).max(300),
      line_start: z.number().int().min(1),
      line_end: z.number().int().min(1),
      root_cause: z.string().min(5).max(500),
      expected_severity: SeverityEnum,
      category: CategoryEnum,
      explanation: z.string().min(5).max(2000),
      verification_method: z.string().min(3).max(500),
      evidence_reference: z.string().min(3).max(500),
      requires_deployment_context: z.boolean().default(false),
      adjudication_status: z.enum(['verified', 'pending', 'disputed', 'discovered']).default('verified'),
    });

    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid ground truth defect', details: parsed.error.issues });
      return;
    }

    const gtId = parsed.data.gt_id ?? `gt_${req.params.caseId}_${crypto.randomUUID().slice(0, 6)}`;
    const now = new Date().toISOString();

    db.prepare(`
      INSERT INTO ground_truth_defects (
        gt_id, case_id, file_path, line_start, line_end, root_cause,
        expected_severity, category, explanation, verification_method,
        evidence_reference, requires_deployment_context, adjudication_status, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      gtId,
      req.params.caseId,
      parsed.data.file_path,
      parsed.data.line_start,
      Math.max(parsed.data.line_start, parsed.data.line_end),
      parsed.data.root_cause,
      parsed.data.expected_severity,
      parsed.data.category,
      parsed.data.explanation,
      parsed.data.verification_method,
      parsed.data.evidence_reference,
      parsed.data.requires_deployment_context ? 1 : 0,
      parsed.data.adjudication_status,
      now
    );

    writeAuditLog(db, {
      actor: req.actor!,
      action: 'ADD_GROUND_TRUTH',
      resource_type: 'ground_truth',
      resource_id: gtId,
      status: 'ok',
      details: { case_id: req.params.caseId },
      ip_address: req.ip ?? null,
    });

    res.status(201).json({ gt_id: gtId });
  });

  // Experiments
  app.get('/api/experiments', (_req, res) => {
    const rows = db
      .prepare('SELECT * FROM experiments ORDER BY created_at DESC')
      .all() as Record<string, unknown>[];

    const experiments = rows.map((r) => {
      const exp = mapExperimentRow(r);
      const counts = db
        .prepare(
          `SELECT
             COUNT(*) as total_runs,
             SUM(CASE WHEN status = 'completed' THEN 1 ELSE 0 END) as completed_runs,
             SUM(CASE WHEN status != 'completed' THEN 1 ELSE 0 END) as incomplete_runs
           FROM review_runs WHERE experiment_id = ?`
        )
        .get(exp.experiment_id) as {
        total_runs: number;
        completed_runs: number | null;
        incomplete_runs: number | null;
      };
      const findingsCount = (
        db
          .prepare('SELECT COUNT(*) as c FROM normalized_findings WHERE experiment_id = ?')
          .get(exp.experiment_id) as { c: number }
      ).c;

      return {
        ...exp,
        total_runs: counts.total_runs,
        completed_runs: counts.completed_runs ?? 0,
        incomplete_runs: counts.incomplete_runs ?? 0,
        findings_count: findingsCount,
      };
    });

    res.json({ experiments });
  });

  app.get('/api/experiments/:experimentId', (req, res) => {
    const row = db
      .prepare('SELECT * FROM experiments WHERE experiment_id = ?')
      .get(req.params.experimentId) as Record<string, unknown> | undefined;
    if (!row) {
      res.status(404).json({ error: 'Experiment not found' });
      return;
    }

    const experiment = mapExperimentRow(row);
    const runs = (
      db
        .prepare(
          `SELECT r.*, (SELECT COUNT(*) FROM normalized_findings nf WHERE nf.run_id = r.run_id) as findings_count
           FROM review_runs r WHERE r.experiment_id = ? ORDER BY r.case_id ASC, r.provider ASC, r.attempt_number ASC`
        )
        .all(experiment.experiment_id) as Record<string, unknown>[]
    ).map(mapRunRow);

    const statistics = loadStatisticsForScope(db, experiment.experiment_id);

    res.json({ experiment, runs, statistics });
  });

  app.post('/api/experiments', auth, (req: AuthenticatedRequest, res) => {
    const schema = z.object({
      name: z.string().min(3).max(180),
      description: z.string().max(2000).default(''),
      repo_url: z.string().url(),
      base_commit: z.string().regex(/^[a-f0-9]{7,40}$/i),
      head_commit: z.string().regex(/^[a-f0-9]{7,40}$/i),
      provider_ids: z.array(ProviderEnum).min(1),
      case_ids: z.array(z.string().min(1)).min(1),
      provide_deployment_context_to: z.array(ProviderEnum).default(['proofline']),
      timeout_ms: z.number().int().min(1000).max(120000).default(30000),
      max_retries: z.number().int().min(0).max(5).default(2),
      repeat_count: z.number().int().min(1).max(5).default(1),
    });

    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid experiment payload', details: parsed.error.issues });
      return;
    }

    try {
      validateExternalUrl(parsed.data.repo_url);
    } catch (e) {
      res.status(400).json({ error: e instanceof Error ? e.message : 'Invalid repository URL' });
      return;
    }

    const placeholders = parsed.data.case_ids.map(() => '?').join(',');
    const cases = db
      .prepare(`SELECT case_id, patch_diff FROM benchmark_cases WHERE case_id IN (${placeholders})`)
      .all(...parsed.data.case_ids) as Array<{ case_id: string; patch_diff: string }>;

    if (cases.length !== parsed.data.case_ids.length) {
      res.status(400).json({ error: 'One or more selected case_ids do not exist.' });
      return;
    }

    const experimentId = `exp_${crypto.randomUUID().slice(0, 10)}`;
    const combinedPatchSha = sha256(cases.map((c) => c.patch_diff).join('\n'));
    const now = new Date().toISOString();

    const tx = db.transaction(() => {
      db.prepare(`
        INSERT INTO experiments (
          experiment_id, name, description, repo_url, base_commit, head_commit,
          patch_sha256, provider_ids_json, case_ids_json, config_json, status, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        experimentId,
        parsed.data.name,
        parsed.data.description,
        parsed.data.repo_url,
        parsed.data.base_commit,
        parsed.data.head_commit,
        combinedPatchSha,
        JSON.stringify(parsed.data.provider_ids),
        JSON.stringify(parsed.data.case_ids),
        JSON.stringify({
          provide_deployment_context_to: parsed.data.provide_deployment_context_to,
          timeout_ms: parsed.data.timeout_ms,
          max_retries: parsed.data.max_retries,
          repeat_count: parsed.data.repeat_count,
        }),
        'pending',
        now,
        now
      );

      const insertRun = db.prepare(`
        INSERT INTO review_runs (
          run_id, experiment_id, case_id, provider, attempt_number, run_kind,
          idempotency_key, status, has_deployment_context, parent_run_id,
          error_code, error_message, duration_ms, started_at, completed_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);

      for (const caseId of parsed.data.case_ids) {
        for (const provider of parsed.data.provider_ids) {
          const runId = `run_${crypto.randomUUID().slice(0, 10)}`;
          const idem = `${experimentId}:${provider}:${caseId}:initial:v1`;
          const hasDeployCtx = parsed.data.provide_deployment_context_to.includes(provider) ? 1 : 0;
          insertRun.run(
            runId,
            experimentId,
            caseId,
            provider,
            1,
            'initial',
            idem,
            'pending',
            hasDeployCtx,
            null,
            null,
            null,
            null,
            now,
            null
          );
        }
      }
    });

    tx();

    writeAuditLog(db, {
      actor: req.actor!,
      action: 'CREATE_EXPERIMENT',
      resource_type: 'experiment',
      resource_id: experimentId,
      status: 'ok',
      details: {
        providers: parsed.data.provider_ids,
        cases: parsed.data.case_ids.length,
        patch_sha256: combinedPatchSha,
      },
      ip_address: req.ip ?? null,
    });

    const created = db
      .prepare('SELECT * FROM experiments WHERE experiment_id = ?')
      .get(experimentId) as Record<string, unknown>;
    res.status(201).json({ experiment: mapExperimentRow(created) });
  });

  // Deterministic Re-Evaluation preserving human adjudications
  app.post('/api/experiments/:experimentId/evaluate', auth, (req: AuthenticatedRequest, res) => {
    const expRow = db
      .prepare('SELECT * FROM experiments WHERE experiment_id = ?')
      .get(req.params.experimentId) as Record<string, unknown> | undefined;
    if (!expRow) {
      res.status(404).json({ error: 'Experiment not found' });
      return;
    }

    const runs = (
      db
        .prepare(
          "SELECT * FROM review_runs WHERE experiment_id = ? AND status = 'completed'"
        )
        .all(req.params.experimentId) as Record<string, unknown>[]
    ).map(mapRunRow);

    let updatedCount = 0;

    const tx = db.transaction(() => {
      for (const run of runs) {
        const findings = (
          db
            .prepare('SELECT * FROM normalized_findings WHERE run_id = ?')
            .all(run.run_id) as Record<string, unknown>[]
        ).map(mapFindingRow);

        const gts = (
          db
            .prepare('SELECT * FROM ground_truth_defects WHERE case_id = ?')
            .all(run.case_id) as Record<string, unknown>[]
        ).map(mapGtRow);

        const existingHuman = new Set(
          (
            db
              .prepare(
                "SELECT finding_id FROM evaluation_decisions WHERE run_id = ? AND decision_source = 'human_adjudication'"
              )
              .all(run.run_id) as Array<{ finding_id: string }>
          ).map((r) => r.finding_id)
        );

        const evalOut = evaluateFindingsDeterministically({
          experimentId: run.experiment_id,
          caseId: run.case_id,
          runId: run.run_id,
          findings,
          groundTruth: gts,
          hasDeploymentContext: run.has_deployment_context,
        });

        for (const d of evalOut.decisions) {
          if (existingHuman.has(d.finding_id)) continue;
          db.prepare(`
            INSERT INTO evaluation_decisions (
              decision_id, experiment_id, case_id, run_id, finding_id, provider,
              matched_gt_id, classification, duplicate_of_finding_id, duplicate_kind,
              match_score, score_breakdown_json, localization_exact, severity_match,
              evidence_grounded, decision_source, reason, reviewer_notes, adjudicated_by, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(finding_id) DO UPDATE SET
              matched_gt_id = excluded.matched_gt_id,
              classification = excluded.classification,
              duplicate_of_finding_id = excluded.duplicate_of_finding_id,
              duplicate_kind = excluded.duplicate_kind,
              match_score = excluded.match_score,
              score_breakdown_json = excluded.score_breakdown_json,
              localization_exact = excluded.localization_exact,
              severity_match = excluded.severity_match,
              evidence_grounded = excluded.evidence_grounded,
              reason = excluded.reason,
              updated_at = excluded.updated_at
          `).run(
            d.decision_id,
            d.experiment_id,
            d.case_id,
            d.run_id,
            d.finding_id,
            d.provider,
            d.matched_gt_id,
            d.classification,
            d.duplicate_of_finding_id,
            d.duplicate_kind,
            d.match_score,
            JSON.stringify(d.score_breakdown),
            d.localization_exact ? 1 : 0,
            d.severity_match ? 1 : 0,
            d.evidence_grounded ? 1 : 0,
            d.decision_source,
            d.reason,
            d.reviewer_notes,
            d.adjudicated_by,
            d.updated_at
          );
          updatedCount++;
        }
      }
    });

    tx();

    writeAuditLog(db, {
      actor: req.actor!,
      action: 'REEVALUATE_EXPERIMENT',
      resource_type: 'experiment',
      resource_id: req.params.experimentId,
      status: 'ok',
      details: { updated_decisions: updatedCount },
      ip_address: req.ip ?? null,
    });

    const statistics = loadStatisticsForScope(db, req.params.experimentId);
    res.json({ updated_decisions: updatedCount, statistics });
  });

  // Export Reproducible Report (JSON or Markdown)
  app.get('/api/experiments/:experimentId/export', (req, res) => {
    const expRow = db
      .prepare('SELECT * FROM experiments WHERE experiment_id = ?')
      .get(req.params.experimentId) as Record<string, unknown> | undefined;
    if (!expRow) {
      res.status(404).json({ error: 'Experiment not found' });
      return;
    }

    const experiment = mapExperimentRow(expRow);
    const statistics = loadStatisticsForScope(db, experiment.experiment_id);
    const runs = (
      db
        .prepare('SELECT * FROM review_runs WHERE experiment_id = ? ORDER BY started_at ASC')
        .all(experiment.experiment_id) as Record<string, unknown>[]
    ).map(mapRunRow);
    const findings = (
      db
        .prepare('SELECT * FROM normalized_findings WHERE experiment_id = ?')
        .all(experiment.experiment_id) as Record<string, unknown>[]
    ).map(mapFindingRow);
    const decisions = (
      db
        .prepare('SELECT * FROM evaluation_decisions WHERE experiment_id = ?')
        .all(experiment.experiment_id) as Record<string, unknown>[]
    ).map(mapDecisionRow);

    const format = String(req.query.format || 'json').toLowerCase();

    if (format === 'markdown') {
      const lines: string[] = [
        `# ReviewProof Verification Report — ${experiment.name}`,
        '',
        `- **Experiment ID**: \`${experiment.experiment_id}\``,
        `- **Repository**: ${experiment.repo_url}`,
        `- **Pinned Base Commit**: \`${experiment.base_commit}\``,
        `- **Pinned Head Commit**: \`${experiment.head_commit}\``,
        `- **Combined Patch SHA-256**: \`${experiment.patch_sha256}\``,
        `- **Generated At**: ${new Date().toISOString()}`,
        '',
      ];
      if (statistics?.sample_size_warning) {
        lines.push(`> **Statistical Notice**: ${statistics.sample_size_warning}`, '');
      }
      lines.push(
        '## Provider Comparison (Completed Runs)',
        '',
        '| Provider | Completed | TP | FP | FN | Unavail. Ctx FN | Dups | Precision | Recall | F1 | Evidence Grounded |',
        '| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |'
      );
      const pct = (v: number | null) => (v === null ? 'N/A' : `${(v * 100).toFixed(1)}%`);
      for (const p of statistics?.providers ?? []) {
        lines.push(
          `| ${p.provider} | ${p.completed_cases}/${p.total_cases} | ${p.tp} | ${p.fp} | ${p.fn} | ${p.unavailable_context_fn} | ${p.duplicates} | ${pct(p.precision.value)} | ${pct(p.recall.value)} | ${pct(p.f1.value)} | ${pct(p.evidence_grounding_rate.value)} |`
        );
      }
      lines.push('', '## Finding Traceability Ledger', '');
      const decMap = new Map(decisions.map((d) => [d.finding_id, d]));
      for (const f of findings) {
        const d = decMap.get(f.finding_id);
        lines.push(
          `- **${f.finding_id}** (${f.provider} · ${f.case_id} · \`${f.file_path}:${f.line_start}-${f.line_end}\`) — **${d?.classification ?? 'UNEVALUATED'}** | Raw Ref: \`${f.raw_review_reference}\` | Reason: ${d?.reason ?? 'N/A'}`
        );
      }

      res.setHeader('Content-Type', 'text/markdown; charset=utf-8');
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="reviewproof-${experiment.experiment_id}.md"`
      );
      res.send(lines.join('\n'));
      return;
    }

    res.json({
      schema_version: '1.0',
      exported_at: new Date().toISOString(),
      experiment,
      statistics,
      runs,
      findings,
      decisions,
    });
  });

  // Providers
  app.get('/api/providers', (_req, res) => {
    res.json({ providers: getProviderCapabilities() });
  });

  // Transparent Manual JSON Import Workflow (also handles idempotency & repeat runs)
  app.post('/api/runs/import', auth, (req: AuthenticatedRequest, res) => {
    const schema = z.object({
      experiment_id: z.string().min(1),
      case_id: z.string().min(1),
      provider: ProviderEnum,
      run_kind: z.enum(['initial', 'retry', 'intentional_repeat']).default('initial'),
      idempotency_key: z.string().min(4).max(200).optional(),
      parent_run_id: z.string().nullable().optional(),
      has_deployment_context: z.boolean().optional(),
      source_mode: z
        .enum(['api', 'cli_import', 'manual_json_import', 'reference_dataset'])
        .default('manual_json_import'),
      duration_ms: z.number().int().min(0).max(3_600_000).default(0),
      raw_payload: z.unknown(),
    });

    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid import request', details: parsed.error.issues });
      return;
    }

    const expRow = db
      .prepare('SELECT * FROM experiments WHERE experiment_id = ?')
      .get(parsed.data.experiment_id) as Record<string, unknown> | undefined;
    if (!expRow) {
      res.status(404).json({ error: 'Experiment not found' });
      return;
    }
    const exp = mapExperimentRow(expRow);

    const caseRow = db
      .prepare('SELECT * FROM benchmark_cases WHERE case_id = ?')
      .get(parsed.data.case_id) as Record<string, unknown> | undefined;
    if (!caseRow) {
      res.status(404).json({ error: 'Benchmark case not found' });
      return;
    }

    const idempotencyKey =
      req.header('X-Idempotency-Key')?.trim() ||
      parsed.data.idempotency_key?.trim() ||
      `${parsed.data.experiment_id}:${parsed.data.provider}:${parsed.data.case_id}:${parsed.data.run_kind}:${crypto.randomUUID().slice(0, 8)}`;

    // Enforce idempotency: duplicate webhook/import delivery never creates a duplicate attempt
    const existingByIdem = db
      .prepare('SELECT * FROM review_runs WHERE idempotency_key = ?')
      .get(idempotencyKey) as Record<string, unknown> | undefined;
    if (existingByIdem) {
      const existingRun = mapRunRow(existingByIdem);
      res.status(200).json({
        idempotent_replay: true,
        run: existingRun,
        message: 'Duplicate delivery suppressed via idempotency key; existing run preserved.',
      });
      return;
    }

    // Validate & normalize raw payload BEFORE writing so invalid JSON fails cleanly
    const runId = `run_${crypto.randomUUID().slice(0, 10)}`;
    const rawReviewId = `raw_${crypto.randomUUID().slice(0, 10)}`;

    let normalizedFindings: NormalizedFinding[];
    try {
      normalizedFindings = normalizeRawReviewPayload(parsed.data.raw_payload, {
        provider: parsed.data.provider,
        experimentId: parsed.data.experiment_id,
        caseId: parsed.data.case_id,
        runId,
        rawReviewReference: rawReviewId,
      });
    } catch (err) {
      writeAuditLog(db, {
        actor: req.actor!,
        action: 'IMPORT_RAW_REVIEW_FAILED',
        resource_type: 'review_run',
        resource_id: runId,
        status: 'error',
        details: {
          experiment_id: parsed.data.experiment_id,
          case_id: parsed.data.case_id,
          provider: parsed.data.provider,
          reason: err instanceof Error ? err.message : 'Normalization failed',
        },
        ip_address: req.ip ?? null,
      });
      res.status(400).json({
        error: 'Invalid imported JSON payload',
        message: err instanceof Error ? err.message : 'Unable to normalize review findings',
      });
      return;
    }

    const prevAttempts = (
      db
        .prepare(
          'SELECT COUNT(*) as c FROM review_runs WHERE experiment_id = ? AND case_id = ? AND provider = ?'
        )
        .get(parsed.data.experiment_id, parsed.data.case_id, parsed.data.provider) as {
        c: number;
      }
    ).c;

    const hasDeployCtx =
      parsed.data.has_deployment_context ??
      exp.config.provide_deployment_context_to.includes(parsed.data.provider);
    const now = new Date().toISOString();
    const payloadJson = JSON.stringify(parsed.data.raw_payload, null, 2);
    const payloadSha = sha256(payloadJson);

    const gts = (
      db
        .prepare('SELECT * FROM ground_truth_defects WHERE case_id = ?')
        .all(parsed.data.case_id) as Record<string, unknown>[]
    ).map(mapGtRow);

    const evalOut = evaluateFindingsDeterministically({
      experimentId: parsed.data.experiment_id,
      caseId: parsed.data.case_id,
      runId,
      findings: normalizedFindings,
      groundTruth: gts,
      hasDeploymentContext: hasDeployCtx,
    });

    const tx = db.transaction(() => {
      db.prepare(`
        INSERT INTO review_runs (
          run_id, experiment_id, case_id, provider, attempt_number, run_kind,
          idempotency_key, status, has_deployment_context, parent_run_id,
          error_code, error_message, duration_ms, started_at, completed_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        runId,
        parsed.data.experiment_id,
        parsed.data.case_id,
        parsed.data.provider,
        prevAttempts + 1,
        parsed.data.run_kind,
        idempotencyKey,
        'completed',
        hasDeployCtx ? 1 : 0,
        parsed.data.parent_run_id ?? null,
        null,
        null,
        parsed.data.duration_ms,
        now,
        now
      );

      db.prepare(`
        INSERT INTO raw_reviews (
          raw_review_id, run_id, experiment_id, case_id, provider,
          source_mode, payload_json, payload_sha256, received_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        rawReviewId,
        runId,
        parsed.data.experiment_id,
        parsed.data.case_id,
        parsed.data.provider,
        parsed.data.source_mode,
        payloadJson,
        payloadSha,
        now
      );

      const insertFinding = db.prepare(`
        INSERT INTO normalized_findings (
          finding_id, provider, experiment_id, case_id, run_id, file_path,
          line_start, line_end, severity, category, title, description,
          evidence_json, evidence_type, confidence, raw_review_reference, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);

      for (const f of normalizedFindings) {
        insertFinding.run(
          f.finding_id,
          f.provider,
          f.experiment_id,
          f.case_id,
          f.run_id,
          f.file_path,
          f.line_start,
          f.line_end,
          f.severity,
          f.category,
          f.title,
          f.description,
          JSON.stringify(f.evidence),
          f.evidence_type,
          f.confidence,
          f.raw_review_reference,
          f.created_at
        );
      }

      const insertDecision = db.prepare(`
        INSERT INTO evaluation_decisions (
          decision_id, experiment_id, case_id, run_id, finding_id, provider,
          matched_gt_id, classification, duplicate_of_finding_id, duplicate_kind,
          match_score, score_breakdown_json, localization_exact, severity_match,
          evidence_grounded, decision_source, reason, reviewer_notes, adjudicated_by, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);

      for (const d of evalOut.decisions) {
        insertDecision.run(
          d.decision_id,
          d.experiment_id,
          d.case_id,
          d.run_id,
          d.finding_id,
          d.provider,
          d.matched_gt_id,
          d.classification,
          d.duplicate_of_finding_id,
          d.duplicate_kind,
          d.match_score,
          JSON.stringify(d.score_breakdown),
          d.localization_exact ? 1 : 0,
          d.severity_match ? 1 : 0,
          d.evidence_grounded ? 1 : 0,
          d.decision_source,
          d.reason,
          d.reviewer_notes,
          d.adjudicated_by,
          d.updated_at
        );
      }

      updateExperimentStatus(db, parsed.data.experiment_id);
    });

    tx();

    writeAuditLog(db, {
      actor: req.actor!,
      action: 'IMPORT_RAW_REVIEW',
      resource_type: 'review_run',
      resource_id: runId,
      status: 'ok',
      details: {
        experiment_id: parsed.data.experiment_id,
        case_id: parsed.data.case_id,
        provider: parsed.data.provider,
        run_kind: parsed.data.run_kind,
        findings_normalized: normalizedFindings.length,
        payload_sha256: payloadSha,
      },
      ip_address: req.ip ?? null,
    });

    res.status(201).json({
      idempotent_replay: false,
      run_id: runId,
      raw_review_id: rawReviewId,
      payload_sha256: payloadSha,
      findings_count: normalizedFindings.length,
      decisions: evalOut.decisions,
    });
  });

  // Authorized Provider Execution (honestly reports missing credentials; never fabricates)
  app.post('/api/runs/execute', auth, async (req: AuthenticatedRequest, res) => {
    const schema = z.object({
      experiment_id: z.string().min(1),
      case_id: z.string().min(1),
      provider: ProviderEnum,
      run_kind: z.enum(['initial', 'retry', 'intentional_repeat']).default('initial'),
      idempotency_key: z.string().min(4).max(200).optional(),
      parent_run_id: z.string().nullable().optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid execute request', details: parsed.error.issues });
      return;
    }

    const expRow = db
      .prepare('SELECT * FROM experiments WHERE experiment_id = ?')
      .get(parsed.data.experiment_id) as Record<string, unknown> | undefined;
    const caseRow = db
      .prepare('SELECT * FROM benchmark_cases WHERE case_id = ?')
      .get(parsed.data.case_id) as Record<string, unknown> | undefined;
    if (!expRow || !caseRow) {
      res.status(404).json({ error: 'Experiment or benchmark case not found' });
      return;
    }

    const exp = mapExperimentRow(expRow);
    const benchCase = mapCaseRow(caseRow);
    const adapter = ADAPTER_REGISTRY[parsed.data.provider];
    const hasDeployCtx = exp.config.provide_deployment_context_to.includes(parsed.data.provider);

    const idempotencyKey =
      req.header('X-Idempotency-Key')?.trim() ||
      parsed.data.idempotency_key?.trim() ||
      `${parsed.data.experiment_id}:${parsed.data.provider}:${parsed.data.case_id}:${parsed.data.run_kind}:${Date.now()}`;

    const existing = db
      .prepare('SELECT * FROM review_runs WHERE idempotency_key = ?')
      .get(idempotencyKey) as Record<string, unknown> | undefined;
    if (existing) {
      res.json({ idempotent_replay: true, run: mapRunRow(existing) });
      return;
    }

    const runId = `run_${crypto.randomUUID().slice(0, 10)}`;
    const rawReviewId = `raw_${crypto.randomUUID().slice(0, 10)}`;
    const prevAttempts = (
      db
        .prepare(
          'SELECT COUNT(*) as c FROM review_runs WHERE experiment_id = ? AND case_id = ? AND provider = ?'
        )
        .get(parsed.data.experiment_id, parsed.data.case_id, parsed.data.provider) as { c: number }
    ).c;

    // Strict ground-truth isolation: buildSanitizedReviewInput never touches ground_truth_defects
    const sanitizedInput = buildSanitizedReviewInput(
      exp.experiment_id,
      benchCase as BenchmarkCase & Record<string, unknown>,
      hasDeployCtx
    );

    const startedAt = new Date().toISOString();
    const result = await adapter.executeReview(sanitizedInput, {
      timeoutMs: exp.config.timeout_ms,
      runId,
      rawReviewId,
    });

    const completedAt = new Date().toISOString();
    db.prepare(`
      INSERT INTO review_runs (
        run_id, experiment_id, case_id, provider, attempt_number, run_kind,
        idempotency_key, status, has_deployment_context, parent_run_id,
        error_code, error_message, duration_ms, started_at, completed_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      runId,
      exp.experiment_id,
      benchCase.case_id,
      parsed.data.provider,
      prevAttempts + 1,
      parsed.data.run_kind,
      idempotencyKey,
      result.status,
      hasDeployCtx ? 1 : 0,
      parsed.data.parent_run_id ?? null,
      result.errorCode ?? null,
      result.errorMessage ?? null,
      result.durationMs,
      startedAt,
      result.ok ? completedAt : null
    );

    if (result.ok && result.rawPayload && result.normalizedFindings) {
      const payloadJson = JSON.stringify(result.rawPayload, null, 2);
      db.prepare(`
        INSERT INTO raw_reviews (
          raw_review_id, run_id, experiment_id, case_id, provider,
          source_mode, payload_json, payload_sha256, received_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        rawReviewId,
        runId,
        exp.experiment_id,
        benchCase.case_id,
        parsed.data.provider,
        'api',
        payloadJson,
        sha256(payloadJson),
        completedAt
      );

      for (const f of result.normalizedFindings) {
        db.prepare(`
          INSERT INTO normalized_findings (
            finding_id, provider, experiment_id, case_id, run_id, file_path,
            line_start, line_end, severity, category, title, description,
            evidence_json, evidence_type, confidence, raw_review_reference, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `).run(
          f.finding_id,
          f.provider,
          f.experiment_id,
          f.case_id,
          f.run_id,
          f.file_path,
          f.line_start,
          f.line_end,
          f.severity,
          f.category,
          f.title,
          f.description,
          JSON.stringify(f.evidence),
          f.evidence_type,
          f.confidence,
          f.raw_review_reference,
          f.created_at
        );
      }

      const gts = (
        db
          .prepare('SELECT * FROM ground_truth_defects WHERE case_id = ?')
          .all(benchCase.case_id) as Record<string, unknown>[]
      ).map(mapGtRow);

      const evalOut = evaluateFindingsDeterministically({
        experimentId: exp.experiment_id,
        caseId: benchCase.case_id,
        runId,
        findings: result.normalizedFindings,
        groundTruth: gts,
        hasDeploymentContext: hasDeployCtx,
      });

      for (const d of evalOut.decisions) {
        db.prepare(`
          INSERT INTO evaluation_decisions (
            decision_id, experiment_id, case_id, run_id, finding_id, provider,
            matched_gt_id, classification, duplicate_of_finding_id, duplicate_kind,
            match_score, score_breakdown_json, localization_exact, severity_match,
            evidence_grounded, decision_source, reason, reviewer_notes, adjudicated_by, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `).run(
          d.decision_id,
          d.experiment_id,
          d.case_id,
          d.run_id,
          d.finding_id,
          d.provider,
          d.matched_gt_id,
          d.classification,
          d.duplicate_of_finding_id,
          d.duplicate_kind,
          d.match_score,
          JSON.stringify(d.score_breakdown),
          d.localization_exact ? 1 : 0,
          d.severity_match ? 1 : 0,
          d.evidence_grounded ? 1 : 0,
          d.decision_source,
          d.reason,
          d.reviewer_notes,
          d.adjudicated_by,
          d.updated_at
        );
      }
    }

    updateExperimentStatus(db, exp.experiment_id);

    writeAuditLog(db, {
      actor: req.actor!,
      action: 'EXECUTE_PROVIDER_RUN',
      resource_type: 'review_run',
      resource_id: runId,
      status: result.ok ? 'ok' : 'error',
      details: {
        provider: parsed.data.provider,
        case_id: benchCase.case_id,
        run_status: result.status,
        error_code: result.errorCode ?? null,
      },
      ip_address: req.ip ?? null,
    });

    res.status(result.ok ? 201 : 422).json({
      ok: result.ok,
      run_id: runId,
      status: result.status,
      error_code: result.errorCode ?? null,
      error_message: result.errorMessage ?? null,
    });
  });

  // Recover an interrupted/failed run by creating an explicit retry attempt (never overwrites original)
  app.post('/api/runs/:runId/recover', auth, (req: AuthenticatedRequest, res) => {
    const parentRow = db
      .prepare('SELECT * FROM review_runs WHERE run_id = ?')
      .get(req.params.runId) as Record<string, unknown> | undefined;
    if (!parentRow) {
      res.status(404).json({ error: 'Run not found' });
      return;
    }
    const parent = mapRunRow(parentRow);
    if (parent.status === 'completed') {
      res.status(400).json({
        error: 'Run already completed',
        message: 'Use run_kind="intentional_repeat" to perform a deliberate repeatability run.',
      });
      return;
    }

    const schema = z.object({
      raw_payload: z.unknown().optional(),
      idempotency_key: z.string().min(4).max(200).optional(),
    });
    const parsed = schema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid recovery request' });
      return;
    }

    const nextAttempt = parent.attempt_number + 1;
    const retryRunId = `run_retry_${crypto.randomUUID().slice(0, 8)}`;
    const idempotencyKey =
      parsed.data.idempotency_key || `${parent.run_id}:retry:attempt_${nextAttempt}`;

    const dup = db
      .prepare('SELECT * FROM review_runs WHERE idempotency_key = ?')
      .get(idempotencyKey) as Record<string, unknown> | undefined;
    if (dup) {
      res.json({ idempotent_replay: true, run: mapRunRow(dup) });
      return;
    }

    const now = new Date().toISOString();

    if (parsed.data.raw_payload !== undefined) {
      const rawReviewId = `raw_${crypto.randomUUID().slice(0, 10)}`;
      let normalizedFindings: NormalizedFinding[];
      try {
        normalizedFindings = normalizeRawReviewPayload(parsed.data.raw_payload, {
          provider: parent.provider,
          experimentId: parent.experiment_id,
          caseId: parent.case_id,
          runId: retryRunId,
          rawReviewReference: rawReviewId,
        });
      } catch (err) {
        res.status(400).json({
          error: 'Invalid recovery JSON payload',
          message: err instanceof Error ? err.message : 'Normalization failed',
        });
        return;
      }

      const payloadJson = JSON.stringify(parsed.data.raw_payload, null, 2);
      const gts = (
        db
          .prepare('SELECT * FROM ground_truth_defects WHERE case_id = ?')
          .all(parent.case_id) as Record<string, unknown>[]
      ).map(mapGtRow);

      const evalOut = evaluateFindingsDeterministically({
        experimentId: parent.experiment_id,
        caseId: parent.case_id,
        runId: retryRunId,
        findings: normalizedFindings,
        groundTruth: gts,
        hasDeploymentContext: parent.has_deployment_context,
      });

      const tx = db.transaction(() => {
        db.prepare(`
          INSERT INTO review_runs (
            run_id, experiment_id, case_id, provider, attempt_number, run_kind,
            idempotency_key, status, has_deployment_context, parent_run_id,
            error_code, error_message, duration_ms, started_at, completed_at
          ) VALUES (?, ?, ?, ?, ?, 'retry', ?, 'completed', ?, ?, NULL, NULL, 0, ?, ?)
        `).run(
          retryRunId,
          parent.experiment_id,
          parent.case_id,
          parent.provider,
          nextAttempt,
          idempotencyKey,
          parent.has_deployment_context ? 1 : 0,
          parent.run_id,
          now,
          now
        );

        db.prepare(`
          INSERT INTO raw_reviews (
            raw_review_id, run_id, experiment_id, case_id, provider,
            source_mode, payload_json, payload_sha256, received_at
          ) VALUES (?, ?, ?, ?, ?, 'manual_json_import', ?, ?, ?)
        `).run(
          rawReviewId,
          retryRunId,
          parent.experiment_id,
          parent.case_id,
          parent.provider,
          payloadJson,
          sha256(payloadJson),
          now
        );

        for (const f of normalizedFindings) {
          db.prepare(`
            INSERT INTO normalized_findings (
              finding_id, provider, experiment_id, case_id, run_id, file_path,
              line_start, line_end, severity, category, title, description,
              evidence_json, evidence_type, confidence, raw_review_reference, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          `).run(
            f.finding_id,
            f.provider,
            f.experiment_id,
            f.case_id,
            f.run_id,
            f.file_path,
            f.line_start,
            f.line_end,
            f.severity,
            f.category,
            f.title,
            f.description,
            JSON.stringify(f.evidence),
            f.evidence_type,
            f.confidence,
            f.raw_review_reference,
            f.created_at
          );
        }

        for (const d of evalOut.decisions) {
          db.prepare(`
            INSERT INTO evaluation_decisions (
              decision_id, experiment_id, case_id, run_id, finding_id, provider,
              matched_gt_id, classification, duplicate_of_finding_id, duplicate_kind,
              match_score, score_breakdown_json, localization_exact, severity_match,
              evidence_grounded, decision_source, reason, reviewer_notes, adjudicated_by, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          `).run(
            d.decision_id,
            d.experiment_id,
            d.case_id,
            d.run_id,
            d.finding_id,
            d.provider,
            d.matched_gt_id,
            d.classification,
            d.duplicate_of_finding_id,
            d.duplicate_kind,
            d.match_score,
            JSON.stringify(d.score_breakdown),
            d.localization_exact ? 1 : 0,
            d.severity_match ? 1 : 0,
            d.evidence_grounded ? 1 : 0,
            d.decision_source,
            d.reason,
            d.reviewer_notes,
            d.adjudicated_by,
            d.updated_at
          );
        }
        updateExperimentStatus(db, parent.experiment_id);
      });
      tx();

      writeAuditLog(db, {
        actor: req.actor!,
        action: 'RECOVER_RUN_WITH_IMPORT',
        resource_type: 'review_run',
        resource_id: retryRunId,
        status: 'ok',
        details: { parent_run_id: parent.run_id, attempt_number: nextAttempt },
        ip_address: req.ip ?? null,
      });

      res.status(201).json({
        run_id: retryRunId,
        parent_run_id: parent.run_id,
        status: 'completed',
        findings_count: normalizedFindings.length,
      });
      return;
    }

    // Queue pending retry attempt
    db.prepare(`
      INSERT INTO review_runs (
        run_id, experiment_id, case_id, provider, attempt_number, run_kind,
        idempotency_key, status, has_deployment_context, parent_run_id,
        error_code, error_message, duration_ms, started_at, completed_at
      ) VALUES (?, ?, ?, ?, ?, 'retry', ?, 'pending', ?, ?, NULL, NULL, NULL, ?, NULL)
    `).run(
      retryRunId,
      parent.experiment_id,
      parent.case_id,
      parent.provider,
      nextAttempt,
      idempotencyKey,
      parent.has_deployment_context ? 1 : 0,
      parent.run_id,
      now
    );

    writeAuditLog(db, {
      actor: req.actor!,
      action: 'QUEUE_RUN_RECOVERY',
      resource_type: 'review_run',
      resource_id: retryRunId,
      status: 'ok',
      details: { parent_run_id: parent.run_id, attempt_number: nextAttempt },
      ip_address: req.ip ?? null,
    });

    res.status(201).json({
      run_id: retryRunId,
      parent_run_id: parent.run_id,
      status: 'pending',
    });
  });

  // Run History
  app.get('/api/runs', (req, res) => {
    const conditions: string[] = [];
    const params: unknown[] = [];
    if (req.query.experiment_id) {
      conditions.push('r.experiment_id = ?');
      params.push(String(req.query.experiment_id));
    }
    if (req.query.provider) {
      conditions.push('r.provider = ?');
      params.push(String(req.query.provider));
    }
    if (req.query.status) {
      conditions.push('r.status = ?');
      params.push(String(req.query.status));
    }

    const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    const rows = db
      .prepare(
        `SELECT r.*, (SELECT COUNT(*) FROM normalized_findings nf WHERE nf.run_id = r.run_id) as findings_count
         FROM review_runs r ${where} ORDER BY r.started_at DESC`
      )
      .all(...params) as Record<string, unknown>[];

    res.json({ runs: rows.map(mapRunRow) });
  });

  // Finding Explorer
  app.get('/api/findings', (req, res) => {
    const conditions: string[] = [];
    const params: unknown[] = [];

    if (req.query.experiment_id && req.query.experiment_id !== 'all') {
      conditions.push('f.experiment_id = ?');
      params.push(String(req.query.experiment_id));
    }
    if (req.query.provider && req.query.provider !== 'all') {
      conditions.push('f.provider = ?');
      params.push(String(req.query.provider));
    }
    if (req.query.severity && req.query.severity !== 'all') {
      conditions.push('f.severity = ?');
      params.push(String(req.query.severity));
    }
    if (req.query.category && req.query.category !== 'all') {
      conditions.push('f.category = ?');
      params.push(String(req.query.category));
    }
    if (req.query.case_id && req.query.case_id !== 'all') {
      conditions.push('f.case_id = ?');
      params.push(String(req.query.case_id));
    }
    if (req.query.classification && req.query.classification !== 'all') {
      conditions.push('d.classification = ?');
      params.push(String(req.query.classification));
    }
    if (req.query.evidence_type && req.query.evidence_type !== 'all') {
      conditions.push('f.evidence_type = ?');
      params.push(String(req.query.evidence_type));
    }
    if (req.query.search) {
      const q = `%${String(req.query.search).trim()}%`;
      conditions.push('(f.title LIKE ? OR f.description LIKE ? OR f.file_path LIKE ?)');
      params.push(q, q, q);
    }

    const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    const rows = db
      .prepare(
        `SELECT
           f.*,
           d.decision_id, d.matched_gt_id, d.classification, d.duplicate_of_finding_id,
           d.duplicate_kind, d.match_score, d.score_breakdown_json, d.localization_exact,
           d.severity_match, d.evidence_grounded, d.decision_source, d.reason,
           d.reviewer_notes, d.adjudicated_by, d.updated_at as decision_updated_at
         FROM normalized_findings f
         LEFT JOIN evaluation_decisions d ON d.finding_id = f.finding_id
         ${where}
         ORDER BY f.case_id ASC, f.provider ASC, f.created_at DESC`
      )
      .all(...params) as Record<string, unknown>[];

    const items = rows.map((row) => ({
      finding: mapFindingRow(row),
      decision: row.decision_id
        ? mapDecisionRow({
            ...row,
            updated_at: row.decision_updated_at,
          })
        : null,
    }));

    res.json({ findings: items });
  });

  // Evidence Traceability Chain for a Single Finding
  app.get('/api/findings/:findingId/trace', (req, res) => {
    const fRow = db
      .prepare('SELECT * FROM normalized_findings WHERE finding_id = ?')
      .get(req.params.findingId) as Record<string, unknown> | undefined;
    if (!fRow) {
      res.status(404).json({ error: 'Finding not found' });
      return;
    }

    const finding = mapFindingRow(fRow);
    const dRow = db
      .prepare('SELECT * FROM evaluation_decisions WHERE finding_id = ?')
      .get(finding.finding_id) as Record<string, unknown> | undefined;
    const decision = dRow ? mapDecisionRow(dRow) : null;

    const rawRow = db
      .prepare('SELECT * FROM raw_reviews WHERE raw_review_id = ?')
      .get(finding.raw_review_reference) as Record<string, unknown> | undefined;

    const caseRow = db
      .prepare('SELECT * FROM benchmark_cases WHERE case_id = ?')
      .get(finding.case_id) as Record<string, unknown> | undefined;

    const gtRow = decision?.matched_gt_id
      ? (db
          .prepare('SELECT * FROM ground_truth_defects WHERE gt_id = ?')
          .get(decision.matched_gt_id) as Record<string, unknown> | undefined)
      : undefined;

    const caseGroundTruths = (
      db
        .prepare('SELECT * FROM ground_truth_defects WHERE case_id = ?')
        .all(finding.case_id) as Record<string, unknown>[]
    ).map(mapGtRow);

    res.json({
      finding,
      decision,
      raw_review: rawRow
        ? {
            raw_review_id: String(rawRow.raw_review_id),
            source_mode: String(rawRow.source_mode),
            payload_sha256: String(rawRow.payload_sha256),
            payload_json: String(rawRow.payload_json),
            received_at: String(rawRow.received_at),
          }
        : null,
      benchmark_case: caseRow ? mapCaseRow(caseRow) : null,
      matched_ground_truth: gtRow ? mapGtRow(gtRow) : null,
      case_ground_truths: caseGroundTruths,
    });
  });

  // Human Adjudication Workflow
  app.post('/api/adjudications/:findingId', auth, (req: AuthenticatedRequest, res) => {
    const fRow = db
      .prepare('SELECT * FROM normalized_findings WHERE finding_id = ?')
      .get(req.params.findingId) as Record<string, unknown> | undefined;
    if (!fRow) {
      res.status(404).json({ error: 'Finding not found' });
      return;
    }
    const finding = mapFindingRow(fRow);

    const schema = z.object({
      classification: z.enum([
        'TP',
        'FP',
        'DUPLICATE',
        'AMBIGUOUS',
        'DISCOVERED_VALID',
        'UNSUPPORTED',
        'UNAVAILABLE_CONTEXT',
      ]),
      matched_gt_id: z.string().nullable().optional(),
      reason: z.string().min(5).max(1500),
      reviewer_notes: z.string().max(1500).optional(),
      promote_to_ground_truth: z.boolean().default(false),
      verification_method: z.string().max(500).optional(),
    });

    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid adjudication payload', details: parsed.error.issues });
      return;
    }

    const now = new Date().toISOString();
    let matchedGtId = parsed.data.matched_gt_id ?? null;

    const tx = db.transaction(() => {
      if (parsed.data.classification === 'DISCOVERED_VALID' && parsed.data.promote_to_ground_truth) {
        const newGtId = `gt_disc_${crypto.randomUUID().slice(0, 8)}`;
        db.prepare(`
          INSERT INTO ground_truth_defects (
            gt_id, case_id, file_path, line_start, line_end, root_cause,
            expected_severity, category, explanation, verification_method,
            evidence_reference, requires_deployment_context, adjudication_status, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'discovered', ?)
        `).run(
          newGtId,
          finding.case_id,
          finding.file_path,
          finding.line_start,
          finding.line_end,
          finding.title,
          finding.severity,
          finding.category,
          finding.description,
          parsed.data.verification_method || 'Human adjudication during ReviewProof evaluation',
          finding.evidence[0]?.reference || `${finding.file_path}:${finding.line_start}`,
          finding.evidence_type === 'deployment' ? 1 : 0,
          now
        );
        matchedGtId = newGtId;
      }

      db.prepare(`
        UPDATE evaluation_decisions
        SET classification = ?,
            matched_gt_id = ?,
            decision_source = 'human_adjudication',
            reason = ?,
            reviewer_notes = ?,
            adjudicated_by = ?,
            updated_at = ?
        WHERE finding_id = ?
      `).run(
        parsed.data.classification,
        matchedGtId,
        parsed.data.reason,
        parsed.data.reviewer_notes ?? null,
        req.actor!,
        now,
        finding.finding_id
      );
    });

    tx();

    writeAuditLog(db, {
      actor: req.actor!,
      action: 'ADJUDICATE_FINDING',
      resource_type: 'evaluation_decision',
      resource_id: finding.finding_id,
      status: 'ok',
      details: {
        classification: parsed.data.classification,
        matched_gt_id: matchedGtId,
        promoted_gt: parsed.data.promote_to_ground_truth,
      },
      ip_address: req.ip ?? null,
    });

    const updated = db
      .prepare('SELECT * FROM evaluation_decisions WHERE finding_id = ?')
      .get(finding.finding_id) as Record<string, unknown>;

    res.json({ decision: mapDecisionRow(updated) });
  });

  // Statistical Analysis
  app.get('/api/statistics', (req, res) => {
    const expId = req.query.experiment_id ? String(req.query.experiment_id) : 'all';
    const report = loadStatisticsForScope(db, expId);
    if (!report) {
      res.status(404).json({ error: 'Experiment not found' });
      return;
    }
    res.json(report);
  });

  // Dedicated Proofline Integration Endpoints
  app.get('/api/proofline', (_req, res) => {
    const connections = db
      .prepare('SELECT * FROM proofline_connections ORDER BY created_at DESC')
      .all() as Record<string, unknown>[];

    const findingsRows = db
      .prepare(
        `SELECT
           f.*,
           d.decision_id, d.matched_gt_id, d.classification, d.duplicate_of_finding_id,
           d.duplicate_kind, d.match_score, d.score_breakdown_json, d.localization_exact,
           d.severity_match, d.evidence_grounded, d.decision_source, d.reason,
           d.reviewer_notes, d.adjudicated_by, d.updated_at as decision_updated_at,
           pr.review_id as pl_review_id, pr.disposition as pl_disposition,
           pr.reasoning as pl_reasoning, pr.evidence_reference as pl_evidence_ref,
           pr.updated_by as pl_updated_by, pr.updated_at as pl_updated_at
         FROM normalized_findings f
         LEFT JOIN evaluation_decisions d ON d.finding_id = f.finding_id
         LEFT JOIN proofline_finding_reviews pr ON pr.finding_id = f.finding_id
         WHERE f.provider = 'proofline'
         ORDER BY f.case_id ASC, f.created_at DESC`
      )
      .all() as Record<string, unknown>[];

    const prooflineFindings = findingsRows.map((row) => ({
      finding: mapFindingRow(row),
      decision: row.decision_id
        ? mapDecisionRow({ ...row, updated_at: row.decision_updated_at })
        : null,
      review: row.pl_review_id
        ? {
            review_id: String(row.pl_review_id),
            disposition: String(row.pl_disposition),
            reasoning: String(row.pl_reasoning),
            evidence_reference: String(row.pl_evidence_ref),
            updated_by: String(row.pl_updated_by),
            updated_at: String(row.pl_updated_at),
          }
        : null,
    }));

    const latestExperiment = db
      .prepare('SELECT experiment_id FROM experiments ORDER BY created_at DESC LIMIT 1')
      .get() as { experiment_id: string } | undefined;

    const comparison = loadStatisticsForScope(db, latestExperiment?.experiment_id ?? 'all');

    res.json({
      cli_workflow: {
        install: 'curl -fsSL https://proofline.sh/cli | sh',
        login: 'proofline login && proofline setup',
        review: 'proofline review --source-provider git --range BASE..HEAD',
        ci_annotations: 'proofline ci review --annotations',
      },
      api_configured: Boolean(process.env.PROOFLINE_API_KEY?.trim()),
      github_token_configured: Boolean(process.env.GITHUB_TOKEN?.trim()),
      connections,
      findings: prooflineFindings,
      shared_case_comparison: comparison,
    });
  });

  app.post('/api/proofline/connections', auth, (req: AuthenticatedRequest, res) => {
    const schema = z.object({
      repo_full_name: z.string().regex(/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/),
      branch: z.string().min(1).max(120).default('main'),
      commit_sha: z.string().regex(/^[a-f0-9]{7,40}$/i),
      pr_number: z.number().int().min(1).nullable().optional(),
      experiment_id: z.string().nullable().optional(),
      case_id: z.string().nullable().optional(),
      import_source: z.enum(['cli_json', 'github_pr', 'manual_json']).default('cli_json'),
    });

    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid repository connection payload', details: parsed.error.issues });
      return;
    }

    const connectionId = `plc_${crypto.randomUUID().slice(0, 10)}`;
    const now = new Date().toISOString();

    db.prepare(`
      INSERT INTO proofline_connections (
        connection_id, repo_full_name, branch, commit_sha, pr_number,
        experiment_id, case_id, import_source, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      connectionId,
      parsed.data.repo_full_name,
      parsed.data.branch,
      parsed.data.commit_sha,
      parsed.data.pr_number ?? null,
      parsed.data.experiment_id ?? null,
      parsed.data.case_id ?? null,
      parsed.data.import_source,
      now
    );

    writeAuditLog(db, {
      actor: req.actor!,
      action: 'CONNECT_PROOFLINE_REPO',
      resource_type: 'proofline_connection',
      resource_id: connectionId,
      status: 'ok',
      details: {
        repo_full_name: parsed.data.repo_full_name,
        commit_sha: parsed.data.commit_sha,
      },
      ip_address: req.ip ?? null,
    });

    res.status(201).json({ connection_id: connectionId });
  });

  app.post('/api/proofline/reviews/:findingId', auth, (req: AuthenticatedRequest, res) => {
    const fRow = db
      .prepare("SELECT * FROM normalized_findings WHERE finding_id = ? AND provider = 'proofline'")
      .get(req.params.findingId) as Record<string, unknown> | undefined;
    if (!fRow) {
      res.status(404).json({ error: 'Proofline finding not found' });
      return;
    }

    const schema = z.object({
      connection_id: z.string().optional(),
      disposition: z.enum(['accepted', 'rejected', 'disputed']),
      reasoning: z.string().min(5).max(1500),
      evidence_reference: z.string().min(3).max(500),
    });

    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid Proofline review decision', details: parsed.error.issues });
      return;
    }

    let connectionId = parsed.data.connection_id;
    if (!connectionId) {
      const firstConn = db
        .prepare('SELECT connection_id FROM proofline_connections ORDER BY created_at DESC LIMIT 1')
        .get() as { connection_id: string } | undefined;
      connectionId = firstConn?.connection_id ?? 'plc_ref_001';
    }

    const reviewId = `plr_${crypto.randomUUID().slice(0, 10)}`;
    const now = new Date().toISOString();

    db.prepare(`
      INSERT INTO proofline_finding_reviews (
        review_id, connection_id, finding_id, disposition, reasoning,
        evidence_reference, updated_by, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(finding_id) DO UPDATE SET
        disposition = excluded.disposition,
        reasoning = excluded.reasoning,
        evidence_reference = excluded.evidence_reference,
        updated_by = excluded.updated_by,
        updated_at = excluded.updated_at
    `).run(
      reviewId,
      connectionId,
      req.params.findingId,
      parsed.data.disposition,
      parsed.data.reasoning,
      parsed.data.evidence_reference,
      req.actor!,
      now
    );

    writeAuditLog(db, {
      actor: req.actor!,
      action: 'PROOFLINE_FINDING_DISPOSITION',
      resource_type: 'proofline_finding',
      resource_id: req.params.findingId,
      status: 'ok',
      details: {
        disposition: parsed.data.disposition,
        evidence_reference: parsed.data.evidence_reference,
      },
      ip_address: req.ip ?? null,
    });

    res.json({
      finding_id: req.params.findingId,
      disposition: parsed.data.disposition,
      updated_by: req.actor,
      updated_at: now,
    });
  });

  // Audit Logs
  app.get('/api/audit-logs', (_req, res) => {
    const logs = db
      .prepare('SELECT * FROM audit_logs ORDER BY created_at DESC LIMIT 100')
      .all();
    res.json({ logs });
  });

  // Read-only documentation endpoint with strict path confinement
  app.get('/api/docs/:docName', (req, res) => {
    const allowed = new Set(['AUDIT.md', 'ARCHITECTURE.md', 'SECURITY.md', 'LIMITATIONS.md']);
    const name = String(req.params.docName || '');
    if (!allowed.has(name)) {
      res.status(404).json({ error: 'Document not found' });
      return;
    }
    try {
      const docsDir = path.resolve(process.cwd(), 'docs');
      const fullPath = resolveSafeFilePath(docsDir, name);
      const content = fs.readFileSync(fullPath, 'utf-8');
      res.json({ name, content });
    } catch {
      res.status(404).json({ error: 'Document unavailable' });
    }
  });

  return app;
}
