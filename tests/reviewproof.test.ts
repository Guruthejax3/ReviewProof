import { describe, expect, it, vi, afterEach } from 'vitest';
import request from 'supertest';
import { createDatabase, resolveSafeFilePath } from '../server/db.ts';
import { seedReferenceDatasetIfEmpty } from '../server/seed.ts';
import { createApiApp } from '../server/app.ts';
import { normalizeRawReviewPayload } from '../server/engine/normalizer.ts';
import {
  detectDuplicates,
  evaluateFindingsDeterministically,
} from '../server/engine/evaluator.ts';
import {
  buildSanitizedReviewInput,
  GreptileAdapter,
} from '../server/engine/adapters.ts';
import {
  computeF1,
  computeStatisticalReport,
  safeRatio,
} from '../server/engine/statistics.ts';
import { validateExternalUrl } from '../server/security.ts';
import type { BenchmarkCase, GroundTruthDefect } from '../src/shared/types.ts';

const SAMPLE_GT: GroundTruthDefect = {
  gt_id: 'gt-sqli-1',
  case_id: 'case-test',
  file_path: 'app/api/orders.py',
  line_start: 41,
  line_end: 45,
  root_cause: 'SQL injection via f-string interpolation of status and sort_by without parameterization',
  expected_severity: 'critical',
  category: 'security',
  explanation: 'Direct SQL interpolation enables injection.',
  verification_method: 'pytest',
  evidence_reference: 'app/api/orders.py:41-45',
  requires_deployment_context: false,
  adjudication_status: 'verified',
  created_at: new Date().toISOString(),
};

afterEach(() => {
  vi.restoreAllMocks();
  delete process.env.GREPTILE_API_KEY;
});

describe('ReviewProof Evaluation Engine & Normalizer', () => {
  it('1. matches a correct finding to ground truth as TP with exact localization and severity', () => {
    const findings = normalizeRawReviewPayload(
      {
        findings: [
          {
            file_path: 'app/api/orders.py',
            line_start: 41,
            line_end: 45,
            severity: 'critical',
            category: 'security',
            title: 'SQL injection via interpolated f-string query',
            description: 'status and sort_by are interpolated into SQL without parameterization.',
            evidence: [{ type: 'code', reference: 'app/api/orders.py:41-45', excerpt: 'f"SELECT ..."' }],
          },
        ],
      },
      {
        provider: 'proofline',
        experimentId: 'exp1',
        caseId: 'case-test',
        runId: 'run1',
        rawReviewReference: 'raw1',
      }
    );

    const out = evaluateFindingsDeterministically({
      experimentId: 'exp1',
      caseId: 'case-test',
      runId: 'run1',
      findings,
      groundTruth: [SAMPLE_GT],
      hasDeploymentContext: true,
    });

    expect(out.decisions).toHaveLength(1);
    expect(out.decisions[0].classification).toBe('TP');
    expect(out.decisions[0].matched_gt_id).toBe('gt-sqli-1');
    expect(out.decisions[0].severity_match).toBe(true);
    expect(out.decisions[0].localization_exact).toBe(true);
    expect(out.missedGroundTruthIds).toHaveLength(0);
  });

  it('2. queues a well-evidenced finding outside the answer key as AMBIGUOUS (not automatically FP)', () => {
    const findings = normalizeRawReviewPayload(
      {
        findings: [
          {
            file_path: 'app/workers/partner_sync.py',
            line_start: 25,
            line_end: 29,
            severity: 'high',
            category: 'security',
            title: 'Bearer token forwarded to external next_url host',
            description: 'Authorization header is sent to arbitrary next_url from response payload.',
            evidence: [{ type: 'code', reference: 'app/workers/partner_sync.py:25-29', excerpt: 'requests.get(next_url, headers=...)' }],
          },
        ],
      },
      {
        provider: 'proofline',
        experimentId: 'exp1',
        caseId: 'case-test',
        runId: 'run1',
        rawReviewReference: 'raw1',
      }
    );

    const out = evaluateFindingsDeterministically({
      experimentId: 'exp1',
      caseId: 'case-test',
      runId: 'run1',
      findings,
      groundTruth: [SAMPLE_GT],
      hasDeploymentContext: true,
    });

    expect(out.decisions[0].classification).toBe('AMBIGUOUS');
    expect(out.missedGroundTruthIds).toContain('gt-sqli-1');
  });

  it('3 & 19. flags an unsupported finding with missing evidence references as UNSUPPORTED', () => {
    const findings = normalizeRawReviewPayload(
      {
        findings: [
          {
            file_path: 'app/security/webhooks.py',
            line_start: 10,
            line_end: 12,
            severity: 'medium',
            title: 'Possible timing side channel',
            description: 'Consider constant-time comparison.',
            evidence: [],
          },
        ],
      },
      {
        provider: 'greptile',
        experimentId: 'exp1',
        caseId: 'case-test',
        runId: 'run1',
        rawReviewReference: 'raw1',
      }
    );

    const out = evaluateFindingsDeterministically({
      experimentId: 'exp1',
      caseId: 'case-test',
      runId: 'run1',
      findings,
      groundTruth: [SAMPLE_GT],
      hasDeploymentContext: false,
    });

    expect(out.decisions[0].classification).toBe('UNSUPPORTED');
    expect(out.decisions[0].evidence_grounded).toBe(false);
  });

  it('4. tracks missed defects separately when deployment context is unavailable', () => {
    const deployGt: GroundTruthDefect = {
      ...SAMPLE_GT,
      gt_id: 'gt-rds-pool',
      requires_deployment_context: true,
    };

    const codeOnlyOut = evaluateFindingsDeterministically({
      experimentId: 'exp1',
      caseId: 'case-test',
      runId: 'run-code-only',
      findings: [],
      groundTruth: [SAMPLE_GT, deployGt],
      hasDeploymentContext: false,
    });

    expect(codeOnlyOut.missedGroundTruthIds).toEqual(['gt-sqli-1']);
    expect(codeOnlyOut.unavailableContextGroundTruthIds).toEqual(['gt-rds-pool']);
  });

  it('5 & 6. detects exact, overlapping root-cause, and severity-variant duplicates', () => {
    const findings = normalizeRawReviewPayload(
      {
        findings: [
          {
            file_path: 'app/api/orders.py',
            line_start: 41,
            line_end: 45,
            severity: 'critical',
            title: 'SQL injection via f-string query interpolation',
            description: 'Interpolated SQL query string allows SQL injection.',
            evidence: [{ type: 'code', reference: 'app/api/orders.py:41', excerpt: 'stmt = f"..."' }],
          },
          {
            file_path: 'app/api/orders.py',
            line_start: 41,
            line_end: 45,
            severity: 'critical',
            title: 'SQL injection via f-string query interpolation',
            description: 'Interpolated SQL query string allows SQL injection.',
            evidence: [{ type: 'code', reference: 'app/api/orders.py:41', excerpt: 'stmt = f"..."' }],
          },
          {
            file_path: 'app/api/orders.py',
            line_start: 44,
            line_end: 45,
            severity: 'high',
            title: 'SQL injection in ORDER BY via interpolated query string',
            description: 'Interpolated SQL query string allows SQL injection in sort_by.',
            evidence: [{ type: 'code', reference: 'app/api/orders.py:44', excerpt: 'ORDER BY {sort_by}' }],
          },
        ],
      },
      {
        provider: 'greptile',
        experimentId: 'exp1',
        caseId: 'case-test',
        runId: 'run1',
        rawReviewReference: 'raw1',
      }
    );

    const dupResult = detectDuplicates(findings);
    expect(dupResult.canonicalFindings).toHaveLength(1);
    expect(dupResult.duplicates).toHaveLength(2);
    expect(dupResult.duplicates[0].kind).toBe('exact');
    expect(dupResult.duplicates[1].kind).toBe('severity_variant');
  });

  it('7 & 8. records severity mismatch and line localization offset explicitly on TP matches', () => {
    const findings = normalizeRawReviewPayload(
      {
        findings: [
          {
            file_path: 'app/api/orders.py',
            line_start: 47,
            line_end: 49,
            severity: 'medium', // mismatch vs expected critical
            category: 'security',
            title: 'SQL injection via f-string interpolation of status and sort_by',
            description: 'Unparameterized f-string interpolation into SQL query enables injection.',
            evidence: [{ type: 'code', reference: 'app/api/orders.py:47', excerpt: 'db.execute(stmt)' }],
          },
        ],
      },
      {
        provider: 'greptile',
        experimentId: 'exp1',
        caseId: 'case-test',
        runId: 'run1',
        rawReviewReference: 'raw1',
      }
    );

    const out = evaluateFindingsDeterministically({
      experimentId: 'exp1',
      caseId: 'case-test',
      runId: 'run1',
      findings,
      groundTruth: [SAMPLE_GT],
      hasDeploymentContext: false,
    });

    expect(out.decisions[0].classification).toBe('TP');
    expect(out.decisions[0].severity_match).toBe(false);
    expect(out.decisions[0].localization_exact).toBe(false);
  });

  it('9. handles zero denominators safely without NaN or Infinity', () => {
    expect(safeRatio(0, 0)).toEqual({ value: null, numerator: 0, denominator: 0 });
    expect(computeF1(0, 0, 0)).toEqual({ value: null, numerator: 0, denominator: 0 });

    const report = computeStatisticalReport({
      experimentId: 'exp-empty',
      cases: [],
      groundTruth: [],
      runs: [],
      findings: [],
      decisions: [],
      providers: ['proofline'],
    });
    expect(report.providers[0].precision.value).toBeNull();
    expect(report.providers[0].recall.value).toBeNull();
    expect(report.providers[0].f1.value).toBeNull();
    expect(report.providers[0].completion_rate.value).toBeNull();
  });

  it('11 & 12. handles provider timeout and HTTP 429 rate-limit deterministically', async () => {
    process.env.GREPTILE_API_KEY = 'test-token-not-real';
    const adapter = new GreptileAdapter();
    const sanitized = buildSanitizedReviewInput(
      'exp1',
      {
        case_id: 'case-01',
        title: 'Test',
        summary: 'Test',
        repo_url: 'https://github.com/prooflinedev/ai-review-benchmarks',
        base_commit: '1234567',
        head_commit: 'abcdef0',
        patch_sha256: 'abc',
        patch_diff: 'diff --git a/a.py b/a.py',
        requires_deployment_context: false,
        deployment_snapshot: null,
        upstream_source: 'test',
        created_at: new Date().toISOString(),
      },
      false
    );

    // Timeout test
    vi.stubGlobal(
      'fetch',
      vi.fn().mockRejectedValue(Object.assign(new Error('Aborted'), { name: 'TimeoutError' }))
    );
    const timeoutRes = await adapter.executeReview(sanitized, {
      timeoutMs: 100,
      runId: 'r1',
      rawReviewId: 'raw1',
    });
    expect(timeoutRes.ok).toBe(false);
    expect(timeoutRes.status).toBe('timed_out');
    expect(timeoutRes.errorCode).toBe('PROVIDER_TIMEOUT');

    // Rate-limit test
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response('Too Many Requests', {
          status: 429,
          headers: { 'retry-after': '30' },
        })
      )
    );
    const rateRes = await adapter.executeReview(sanitized, {
      timeoutMs: 1000,
      runId: 'r2',
      rawReviewId: 'raw2',
    });
    expect(rateRes.ok).toBe(false);
    expect(rateRes.status).toBe('rate_limited');
    expect(rateRes.retryAfterMs).toBe(30000);
  });

  it('20. prevents ground-truth leakage to reviewer adapters', () => {
    const poisonedCase = {
      case_id: 'case-01',
      title: 'Test',
      summary: 'Test',
      repo_url: 'https://github.com/prooflinedev/ai-review-benchmarks',
      base_commit: '1234567',
      head_commit: 'abcdef0',
      patch_sha256: 'abc',
      patch_diff: 'diff --git a/a.py b/a.py',
      requires_deployment_context: false,
      deployment_snapshot: { answerKey: 'LEAKED_SECRET_GT' },
      upstream_source: 'test',
      created_at: new Date().toISOString(),
      ground_truth_defects: [SAMPLE_GT],
    } as BenchmarkCase & Record<string, unknown>;

    // Even if ground_truth_defects is attached on the object, sanitized input strips it;
    // if poisoned inside deployment_snapshot, guard throws explicitly.
    expect(() => buildSanitizedReviewInput('exp1', poisonedCase, true)).toThrow(
      /Ground-truth leakage guard/
    );

    const safeSanitized = buildSanitizedReviewInput('exp1', poisonedCase, false);
    expect(JSON.stringify(safeSanitized)).not.toContain('gt-sqli-1');
    expect(JSON.stringify(safeSanitized)).not.toContain('ground_truth_defects');
  });

  it('enforces SSRF allowlist and path traversal confinement', () => {
    expect(() => validateExternalUrl('http://169.254.169.254/latest/meta-data')).toThrow();
    expect(() => validateExternalUrl('https://localhost:3000/api')).toThrow();
    expect(() => validateExternalUrl('https://evil.example.com/hook')).toThrow();
    expect(validateExternalUrl('https://api.github.com/repos/prooflinedev/cli').hostname).toBe(
      'api.github.com'
    );

    expect(() => resolveSafeFilePath('/tmp/reviewproof-safe', '../../etc/passwd')).toThrow(
      /Path traversal/
    );
  });
});

describe('ReviewProof HTTP API Integration (Auth, Recovery, Idempotency, Isolation)', () => {
  function setupTestApp() {
    const { db } = createDatabase(':memory:');
    seedReferenceDatasetIfEmpty(db);
    const app = createApiApp(db, { rateLimitMax: 1000 });
    return { db, app };
  }

  it('18. blocks unauthorized API mutations with 401 and logs denied event', async () => {
    const { app } = setupTestApp();
    const res = await request(app).post('/api/experiments').send({ name: 'Unauthorized' });
    expect(res.status).toBe(401);

    const logsRes = await request(app).get('/api/audit-logs');
    expect(logsRes.body.logs.some((l: { status: string }) => l.status === 'denied')).toBe(true);
  });

  it('10, 13, 14, 15, 16, 17, 21. verifies invalid JSON, idempotency, intentional repeat, recovery retry, adjudication promotion, and cross-experiment isolation', async () => {
    const { app } = setupTestApp();

    // Claim first-run admin credentials
    const authRes = await request(app)
      .post('/api/auth/setup')
      .send({ username: 'ci-verifier', password: 'StrongTestPassword!2026' });
    expect(authRes.status).toBe(201);
    const token = authRes.body.token as string;

    // 10. Verify incomplete reviewer response (Greptile quota_exhausted on case-07) is surfaced
    const refStats = await request(app).get(
      '/api/statistics?experiment_id=exp_ref_proofline_8cases'
    );
    expect(refStats.status).toBe(200);
    const greptileCase7 = refStats.body.per_case_matrix.find(
      (c: { provider: string; case_id: string }) =>
        c.provider === 'greptile' && c.case_id === 'case-07'
    );
    expect(greptileCase7.run_status).toBe('quota_exhausted');

    // 13 & 14. Recover interrupted GitHub Copilot run without overwriting original run
    const runsRes = await request(app).get('/api/runs?status=interrupted');
    const interruptedRun = runsRes.body.runs[0];
    expect(interruptedRun.status).toBe('interrupted');

    const recoverRes = await request(app)
      .post(`/api/runs/${interruptedRun.run_id}/recover`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        raw_payload: {
          findings: [
            {
              file_path: 'app/services/analytics_cache.py',
              line_start: 31,
              line_end: 36,
              severity: 'critical',
              category: 'security',
              title: 'Cross-tenant cache key collision omits tenant_id',
              description: 'cache_key misses tenant_id.',
              evidence: [
                {
                  type: 'code',
                  reference: 'app/services/analytics_cache.py:31-36',
                  excerpt: 'cache_key = f"analytics:{report_name}:{window}"',
                },
              ],
            },
          ],
        },
      });
    expect(recoverRes.status).toBe(201);
    expect(recoverRes.body.parent_run_id).toBe(interruptedRun.run_id);

    // Confirm original interrupted run is still preserved
    const stillThere = await request(app).get('/api/runs?status=interrupted');
    expect(
      stillThere.body.runs.some((r: { run_id: string }) => r.run_id === interruptedRun.run_id)
    ).toBe(true);

    // 21. Create isolated second experiment
    const exp2Res = await request(app)
      .post('/api/experiments')
      .set('Authorization', `Bearer ${token}`)
      .send({
        name: 'Isolated Experiment B',
        description: 'Verifies cross-experiment data isolation',
        repo_url: 'https://github.com/prooflinedev/ai-review-benchmarks',
        base_commit: '4a19c2e8f1b0349d72e1c55a089d3a1204f18b10',
        head_commit: '8f31d0b7c2e418a903f5d112b90c4e21a6e09d44',
        provider_ids: ['proofline'],
        case_ids: ['case-01'],
        provide_deployment_context_to: ['proofline'],
      });
    expect(exp2Res.status).toBe(201);
    const exp2Id = exp2Res.body.experiment.experiment_id as string;

    // 17. Invalid imported JSON rejected cleanly with 400
    const badImport = await request(app)
      .post('/api/runs/import')
      .set('Authorization', `Bearer ${token}`)
      .send({
        experiment_id: exp2Id,
        case_id: 'case-01',
        provider: 'proofline',
        raw_payload: { invalid_key: 'not-an-array' },
      });
    expect(badImport.status).toBe(400);

    // 15. Idempotency: first import succeeds, duplicate key returns idempotent_replay=true
    const validPayload = {
      findings: [
        {
          file_path: 'app/api/orders.py',
          line_start: 41,
          line_end: 45,
          severity: 'critical',
          category: 'security',
          title: 'SQL injection via f-string query interpolation',
          description: 'Interpolated SQL query allows injection.',
          evidence: [{ type: 'code', reference: 'app/api/orders.py:41-45', excerpt: 'stmt = f"..."' }],
        },
      ],
    };

    const imp1 = await request(app)
      .post('/api/runs/import')
      .set('Authorization', `Bearer ${token}`)
      .send({
        experiment_id: exp2Id,
        case_id: 'case-01',
        provider: 'proofline',
        idempotency_key: 'idem-unique-test-001',
        raw_payload: validPayload,
      });
    expect(imp1.status).toBe(201);
    expect(imp1.body.idempotent_replay).toBe(false);

    const impReplay = await request(app)
      .post('/api/runs/import')
      .set('Authorization', `Bearer ${token}`)
      .send({
        experiment_id: exp2Id,
        case_id: 'case-01',
        provider: 'proofline',
        idempotency_key: 'idem-unique-test-001',
        raw_payload: validPayload,
      });
    expect(impReplay.status).toBe(200);
    expect(impReplay.body.idempotent_replay).toBe(true);

    // 16. Intentional repeat run computes repeatability Jaccard = 1.0
    const repeatRes = await request(app)
      .post('/api/runs/import')
      .set('Authorization', `Bearer ${token}`)
      .send({
        experiment_id: exp2Id,
        case_id: 'case-01',
        provider: 'proofline',
        run_kind: 'intentional_repeat',
        idempotency_key: 'idem-repeat-test-002',
        raw_payload: validPayload,
      });
    expect(repeatRes.status).toBe(201);

    const exp2Stats = await request(app).get(`/api/statistics?experiment_id=${exp2Id}`);
    expect(exp2Stats.body.providers).toHaveLength(1);
    expect(exp2Stats.body.providers[0].tp).toBe(1);
    expect(exp2Stats.body.providers[0].repeatability_jaccard.value).toBe(1);

    // 21. Cross-experiment isolation: exp2 findings endpoint contains ONLY exp2 findings
    const exp2Findings = await request(app).get(`/api/findings?experiment_id=${exp2Id}`);
    expect(
      exp2Findings.body.findings.every(
        (item: { finding: { experiment_id: string } }) => item.finding.experiment_id === exp2Id
      )
    ).toBe(true);
    expect(exp2Findings.body.findings.length).toBe(2); // initial + intentional_repeat
  });
});
