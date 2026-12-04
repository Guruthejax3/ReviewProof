import request from 'supertest';
import { createDatabase } from '../server/db.ts';
import { seedReferenceDatasetIfEmpty } from '../server/seed.ts';
import { createApiApp } from '../server/app.ts';

async function runDemo() {
  console.log('=== ReviewProof Reproducible End-to-End Verification Demo ===\n');

  const { db } = createDatabase(':memory:');
  seedReferenceDatasetIfEmpty(db);
  const app = createApiApp(db, { rateLimitMax: 1000 });

  // 1. Claim first-run reviewer session
  const setupRes = await request(app)
    .post('/api/auth/setup')
    .send({ username: 'staff-reviewer', password: 'ReviewProof!Demo2026' });
  const token = setupRes.body.token as string;
  console.log(`1. Authenticated reviewer session claimed for: ${setupRes.body.actor}`);

  // 2. Create a new pinned benchmark experiment
  const expRes = await request(app)
    .post('/api/experiments')
    .set('Authorization', `Bearer ${token}`)
    .send({
      name: 'Demo Controlled Verification Run',
      description: 'Reproducible CLI demonstration across case-01 and case-04.',
      repo_url: 'https://github.com/prooflinedev/ai-review-benchmarks',
      base_commit: '4a19c2e8f1b0349d72e1c55a089d3a1204f18b10',
      head_commit: '9b44c61e0f23a781d9c4b52e81f0a637c2d91e53',
      provider_ids: ['proofline', 'greptile'],
      case_ids: ['case-01', 'case-04'],
      provide_deployment_context_to: ['proofline'],
    });
  const expId = expRes.body.experiment.experiment_id as string;
  console.log(`2. Created pinned experiment: ${expId} (patch SHA: ${expRes.body.experiment.patch_sha256.slice(0, 12)}...)`);

  // 3. Import raw JSON review for Proofline on case-04 (with AWS deployment context)
  const importRes = await request(app)
    .post('/api/runs/import')
    .set('Authorization', `Bearer ${token}`)
    .send({
      experiment_id: expId,
      case_id: 'case-04',
      provider: 'proofline',
      idempotency_key: `${expId}:proofline:case-04:demo`,
      raw_payload: {
        findings: [
          {
            file_path: 'app/db/session.py',
            line_start: 17,
            line_end: 18,
            severity: 'critical',
            category: 'reliability',
            title: 'RDS connection pool exhaustion across 16 ECS tasks',
            description: 'pool_size=20 + max_overflow=15 exceeds RDS max_connections=412 without PgBouncer.',
            evidence: [
              { type: 'code', reference: 'app/db/session.py:17-18', excerpt: 'pool_size=20, max_overflow=15' },
              { type: 'deployment', reference: 'aws-prod-us-east-1', excerpt: '16 tasks x 2 workers x 35 = 1120 > 412' },
            ],
          },
        ],
      },
    });
  console.log(
    `3. Imported & normalized Proofline raw review ${importRes.body.raw_review_id}: ${importRes.body.findings_count} finding -> ${importRes.body.decisions[0]?.classification}`
  );

  // 4. Verify idempotent replay protection
  const replayRes = await request(app)
    .post('/api/runs/import')
    .set('Authorization', `Bearer ${token}`)
    .send({
      experiment_id: expId,
      case_id: 'case-04',
      provider: 'proofline',
      idempotency_key: `${expId}:proofline:case-04:demo`,
      raw_payload: { findings: [] },
    });
  console.log(`4. Idempotency replay suppressed: ${replayRes.body.idempotent_replay}`);

  // 5. Fetch statistical report & markdown export
  const statsRes = await request(app).get(`/api/statistics?experiment_id=${expId}`);
  const plStats = statsRes.body.providers.find((p: { provider: string }) => p.provider === 'proofline');
  console.log(
    `5. Computed live metrics for Proofline -> TP=${plStats.tp}, FP=${plStats.fp}, Precision=${plStats.precision.value}, F1=${plStats.f1.value}`
  );

  const exportRes = await request(app).get(`/api/experiments/${expId}/export?format=markdown`);
  console.log(`6. Generated Markdown audit report (${exportRes.text.length} bytes).`);
  console.log('\nDemo complete.');
}

runDemo().catch((err) => {
  console.error(err);
  process.exit(1);
});
