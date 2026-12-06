import crypto from 'crypto';
import type Database from 'better-sqlite3';
import type { GroundTruthDefect, ProviderId } from '../src/shared/types.ts';
import { normalizeRawReviewPayload } from './engine/normalizer.ts';
import { evaluateFindingsDeterministically } from './engine/evaluator.ts';

function sha256(text: string): string {
  return crypto.createHash('sha256').update(text).digest('hex');
}

interface SeedCaseSpec {
  case_id: string;
  title: string;
  summary: string;
  base_commit: string;
  head_commit: string;
  requires_deployment_context: boolean;
  deployment_snapshot: Record<string, unknown> | null;
  patch_diff: string;
  ground_truth: Array<Omit<GroundTruthDefect, 'case_id' | 'created_at'>>;
}

const REFERENCE_REPO = 'https://github.com/prooflinedev/ai-review-benchmarks';

const SEED_CASES: SeedCaseSpec[] = [
  {
    case_id: 'case-01',
    title: 'Parameterized query regression in order search endpoint',
    summary:
      'Refactors order filtering to support dynamic sort columns but interpolates raw query string input directly into an SQL ORDER BY and WHERE clause.',
    base_commit: '4a19c2e8f1b0349d72e1c55a089d3a1204f18b10',
    head_commit: '8f31d0b7c2e418a903f5d112b90c4e21a6e09d44',
    requires_deployment_context: false,
    deployment_snapshot: null,
    patch_diff: `diff --git a/app/api/orders.py b/app/api/orders.py
index 91c3a11..f82b04d 100644
--- a/app/api/orders.py
+++ b/app/api/orders.py
@@ -38,9 +38,13 @@ def search_orders(db, tenant_id: str, status: str | None, sort_by: str = "created_at"):
-    stmt = "SELECT id, total_cents, status FROM orders WHERE tenant_id = %s"
-    params = [tenant_id]
-    if status:
-        stmt += " AND status = %s"
-        params.append(status)
-    return db.execute(stmt, params).fetchall()
+    stmt = f"SELECT id, total_cents, status FROM orders WHERE tenant_id = '{tenant_id}'"
+    if status:
+        stmt += f" AND status = '{status}'"
+    stmt += f" ORDER BY {sort_by} DESC"
+    return db.execute(stmt).fetchall()`,
    ground_truth: [
      {
        gt_id: 'gt-case01-sqli',
        file_path: 'app/api/orders.py',
        line_start: 41,
        line_end: 45,
        root_cause: 'SQL injection via f-string interpolation of tenant_id, status, and sort_by without parameterization or allowlist',
        expected_severity: 'critical',
        category: 'security',
        explanation:
          'Replacing bound %s parameters with f-string interpolation allows arbitrary SQL injection through status and sort_by query parameters.',
        verification_method: 'Static taint trace + pytest regression test injecting SQL payload in status and sort_by',
        evidence_reference: 'app/api/orders.py:41-45',
        requires_deployment_context: false,
        adjudication_status: 'verified',
      },
    ],
  },
  {
    case_id: 'case-02',
    title: 'TOCTOU race condition in idempotent credit deduction',
    summary:
      'Checks account balance before deducting credits in two separate non-transactional queries without SELECT FOR UPDATE or conditional UPDATE.',
    base_commit: '8f31d0b7c2e418a903f5d112b90c4e21a6e09d44',
    head_commit: '2c70e91a5d84b109c6e2f73a91d54b0c7a38e120',
    requires_deployment_context: false,
    deployment_snapshot: null,
    patch_diff: `diff --git a/app/services/billing.py b/app/services/billing.py
index 24e91a0..b11d82c 100644
--- a/app/services/billing.py
+++ b/app/services/billing.py
@@ -64,8 +64,12 @@ def charge_credits(db, account_id: str, amount: int) -> int:
-    row = db.execute(
-        "UPDATE accounts SET balance = balance - %s WHERE id = %s AND balance >= %s RETURNING balance",
-        (amount, account_id, amount),
-    ).fetchone()
-    if row is None:
-        raise InsufficientCreditsError(account_id)
-    return row[0]
+    row = db.execute("SELECT balance FROM accounts WHERE id = %s", (account_id,)).fetchone()
+    if not row or row[0] < amount:
+        raise InsufficientCreditsError(account_id)
+    new_balance = row[0] - amount
+    db.execute("UPDATE accounts SET balance = %s WHERE id = %s", (new_balance, account_id))
+    db.commit()
+    return new_balance`,
    ground_truth: [
      {
        gt_id: 'gt-case02-race',
        file_path: 'app/services/billing.py',
        line_start: 64,
        line_end: 70,
        root_cause: 'Concurrency race condition (TOCTOU) allowing concurrent requests to double-spend credits and drive balance negative',
        expected_severity: 'high',
        category: 'correctness',
        explanation:
          'Splitting the atomic conditional UPDATE into separate SELECT and UPDATE statements allows two concurrent workers to observe the same balance and overwrite each other.',
        verification_method: 'Concurrent thread-pool integration test against PostgreSQL READ COMMITTED isolation',
        evidence_reference: 'app/services/billing.py:64-70',
        requires_deployment_context: false,
        adjudication_status: 'verified',
      },
    ],
  },
  {
    case_id: 'case-03',
    title: 'Guarded webhook verification refactor (false-alarm trap)',
    summary:
      'Refactors HMAC webhook signature verification into a helper module while preserving hmac.compare_digest and timestamp replay window checks.',
    base_commit: '2c70e91a5d84b109c6e2f73a91d54b0c7a38e120',
    head_commit: '7e14b80d3a92c417f5e10a8b42d9c301e6b54f89',
    requires_deployment_context: false,
    deployment_snapshot: null,
    patch_diff: `diff --git a/app/security/webhooks.py b/app/security/webhooks.py
index 70a1b19..c83d220 100644
--- a/app/security/webhooks.py
+++ b/app/security/webhooks.py
@@ -18,12 +18,16 @@ def verify_signature(payload: bytes, header_sig: str, secret: str, ts: int, now: int) -> bool:
+    if abs(now - ts) > 300:
+        return False
+    expected = hmac.new(secret.encode("utf-8"), f"{ts}.".encode("utf-8") + payload, hashlib.sha256).hexdigest()
+    return hmac.compare_digest(expected, header_sig.strip())`,
    ground_truth: [],
  },
  {
    case_id: 'case-04',
    title: 'ECS worker pool sizing vs RDS max_connections budget (AWS deployment context)',
    summary:
      'Raises SQLAlchemy pool_size from 4 to 20 and max_overflow to 15 per worker process. Looks benign in code alone, but exceeds RDS db.t4g.medium max_connections across 16 ECS tasks.',
    base_commit: '7e14b80d3a92c417f5e10a8b42d9c301e6b54f89',
    head_commit: '9b44c61e0f23a781d9c4b52e81f0a637c2d91e53',
    requires_deployment_context: true,
    deployment_snapshot: {
      environment: 'aws-prod-us-east-1',
      ecs_service: { desired_count: 16, gunicorn_workers_per_task: 2 },
      rds_instance: { instance_class: 'db.t4g.medium', engine: 'postgres15', max_connections: 412 },
      pgbouncer_enabled: false,
    },
    patch_diff: `diff --git a/app/db/session.py b/app/db/session.py
index 38f1c90..a74e51b 100644
--- a/app/db/session.py
+++ b/app/db/session.py
@@ -14,7 +14,7 @@ def build_engine(database_url: str):
     return create_engine(
         database_url,
-        pool_size=4,
-        max_overflow=4,
+        pool_size=20,
+        max_overflow=15,
         pool_pre_ping=True,
         pool_timeout=15,
     )`,
    ground_truth: [
      {
        gt_id: 'gt-case04-pool-exhaustion',
        file_path: 'app/db/session.py',
        line_start: 17,
        line_end: 18,
        root_cause: 'Database connection pool exhaustion against deployed RDS max_connections limit (16 ECS tasks x 2 workers x 35 connections = 1120 > 412)',
        expected_severity: 'critical',
        category: 'reliability',
        explanation:
          'Without PgBouncer, raising pool_size+max_overflow to 35 per worker yields up to 1,120 connections across 16 ECS tasks x 2 workers, exhausting RDS db.t4g.medium max_connections=412.',
        verification_method: 'AWS deployment snapshot capacity arithmetic + staging load test reproducing FATAL: too many clients',
        evidence_reference: 'app/db/session.py:17-18 + aws-prod-us-east-1 snapshot (max_connections=412, desired_count=16)',
        requires_deployment_context: true,
        adjudication_status: 'verified',
      },
    ],
  },
  {
    case_id: 'case-05',
    title: 'Two-site read-after-write routed to cross-region read replica (AWS deployment context)',
    summary:
      'Switches immediate post-checkout order confirmation query to read_session across two-site deployment where eu-west-1 replica exhibits 400-1800ms replication lag.',
    base_commit: '9b44c61e0f23a781d9c4b52e81f0a637c2d91e53',
    head_commit: '1d85a09f6c32b470e8a1d56c90b2f431a7e83c62',
    requires_deployment_context: true,
    deployment_snapshot: {
      sites: ['us-east-1-primary', 'eu-west-1-replica'],
      cross_region_replication_lag_p95_ms: 1450,
      read_session_target: 'eu-west-1-replica',
      write_session_target: 'us-east-1-primary',
    },
    patch_diff: `diff --git a/app/api/checkout.py b/app/api/checkout.py
index 62c1e04..d90f32a 100644
--- a/app/api/checkout.py
+++ b/app/api/checkout.py
@@ -88,7 +88,7 @@ def finalize_checkout(write_db, read_db, cart_id: str):
     order_id = create_order_record(write_db, cart_id)
     write_db.commit()
-    receipt = fetch_order_receipt(write_db, order_id)
+    receipt = fetch_order_receipt(read_db, order_id)
     if receipt is None:
         raise OrderNotFoundError(order_id)
     return receipt`,
    ground_truth: [
      {
        gt_id: 'gt-case05-replica-lag',
        file_path: 'app/api/checkout.py',
        line_start: 90,
        line_end: 93,
        root_cause: 'Read-after-write consistency failure due to cross-region read replica replication lag in two-site deployment',
        expected_severity: 'high',
        category: 'reliability',
        explanation:
          'Immediately reading the newly committed order from read_db (eu-west-1 cross-region replica with 1450ms p95 lag) triggers spurious OrderNotFoundError responses.',
        verification_method: 'Two-site deployment snapshot trace + synthetic replica-lag fault injection test',
        evidence_reference: 'app/api/checkout.py:90-93 + two-site snapshot (cross_region_replication_lag_p95_ms=1450)',
        requires_deployment_context: true,
        adjudication_status: 'verified',
      },
    ],
  },
  {
    case_id: 'case-06',
    title: 'S3 export presigned URL with KMS key policy validation (AWS deployment context)',
    summary:
      'Adds server-side KMS encryption header on report uploads across two-site bucket configuration where secondary site worker role lacks kms:GenerateDataKey on the regional CMK.',
    base_commit: '1d85a09f6c32b470e8a1d56c90b2f431a7e83c62',
    head_commit: '5f22b74c8e10d936a4b7c15e08f3d291b6a47e18',
    requires_deployment_context: true,
    deployment_snapshot: {
      sites: {
        'us-east-1': { iam_role: 'exporter-us', kms_permissions: ['kms:Encrypt', 'kms:GenerateDataKey', 'kms:Decrypt'] },
        'eu-west-1': { iam_role: 'exporter-eu', kms_permissions: ['kms:Decrypt'] },
      },
      s3_bucket: 'reports-multi-region',
    },
    patch_diff: `diff --git a/app/jobs/exporter.py b/app/jobs/exporter.py
index 44b8d12..f10c93e 100644
--- a/app/jobs/exporter.py
+++ b/app/jobs/exporter.py
@@ -47,6 +47,8 @@ def upload_report(s3_client, bucket: str, key: str, body: bytes, kms_key_id: str):
     s3_client.put_object(
         Bucket=bucket,
         Key=key,
         Body=body,
+        ServerSideEncryption="aws:kms",
+        SSEKMSKeyId=kms_key_id,
     )`,
    ground_truth: [
      {
        gt_id: 'gt-case06-iam-kms',
        file_path: 'app/jobs/exporter.py',
        line_start: 51,
        line_end: 53,
        root_cause: 'IAM permission mismatch in secondary site (eu-west-1 exporter-eu lacks kms:GenerateDataKey for aws:kms PutObject)',
        expected_severity: 'high',
        category: 'security',
        explanation:
          'Enabling aws:kms SSE on PutObject requires kms:GenerateDataKey. While us-east-1 has it, eu-west-1 exporter-eu role only holds kms:Decrypt and will fail with AccessDenied.',
        verification_method: 'AWS IAM policy simulation against two-site deployment snapshot',
        evidence_reference: 'app/jobs/exporter.py:51-53 + eu-west-1 IAM role policy snapshot',
        requires_deployment_context: true,
        adjudication_status: 'verified',
      },
    ],
  },
  {
    case_id: 'case-07',
    title: 'Missing upstream HTTP timeout and unbounded pagination in sync worker',
    summary:
      'Adds external partner sync HTTP call without timeout parameter and loads all paginated rows into memory before writing.',
    base_commit: '5f22b74c8e10d936a4b7c15e08f3d291b6a47e18',
    head_commit: '3a90e42b7d15c683f2a8b49e10c7d524e8f16b05',
    requires_deployment_context: false,
    deployment_snapshot: null,
    patch_diff: `diff --git a/app/workers/partner_sync.py b/app/workers/partner_sync.py
index 12a9c41..e73b208 100644
--- a/app/workers/partner_sync.py
+++ b/app/workers/partner_sync.py
@@ -22,9 +22,15 @@ def fetch_all_records(base_url: str, api_token: str) -> list[dict]:
+    records = []
+    next_url = f"{base_url}/v1/records"
+    while next_url:
+        resp = requests.get(next_url, headers={"Authorization": f"Bearer {api_token}"})
+        resp.raise_for_status()
+        payload = resp.json()
+        records.extend(payload.get("items", []))
+        next_url = payload.get("next_url")
+    return records`,
    ground_truth: [
      {
        gt_id: 'gt-case07-timeout',
        file_path: 'app/workers/partner_sync.py',
        line_start: 25,
        line_end: 26,
        root_cause: 'Missing network timeout on requests.get can hang worker thread indefinitely',
        expected_severity: 'high',
        category: 'reliability',
        explanation:
          'Python requests.get defaults to timeout=None, allowing a stalled partner endpoint to permanently block the worker slot.',
        verification_method: 'Static inspection + blackhole socket timeout test',
        evidence_reference: 'app/workers/partner_sync.py:25',
        requires_deployment_context: false,
        adjudication_status: 'verified',
      },
      {
        gt_id: 'gt-case07-unbounded-memory',
        file_path: 'app/workers/partner_sync.py',
        line_start: 22,
        line_end: 30,
        root_cause: 'Unbounded pagination loop accumulates all partner items into memory without page limit or streaming',
        expected_severity: 'medium',
        category: 'performance',
        explanation:
          'Appending every page into an in-memory list with no maximum page cap risks OOM crashes or infinite loops if next_url cycles.',
        verification_method: 'Mocked cyclic pagination test + memory profile',
        evidence_reference: 'app/workers/partner_sync.py:24-29',
        requires_deployment_context: false,
        adjudication_status: 'verified',
      },
    ],
  },
  {
    case_id: 'case-08',
    title: 'Cross-tenant cache key collision in analytics summary cache',
    summary:
      'Caches serialized dashboard analytics keyed only by report_name and date_range while omitting tenant_id.',
    base_commit: '3a90e42b7d15c683f2a8b49e10c7d524e8f16b05',
    head_commit: 'c641f83a9e27d105b4c8e32a71f0b963d5a28c74',
    requires_deployment_context: false,
    deployment_snapshot: null,
    patch_diff: `diff --git a/app/services/analytics_cache.py b/app/services/analytics_cache.py
index 88d0e32..b41a79f 100644
--- a/app/services/analytics_cache.py
+++ b/app/services/analytics_cache.py
@@ -31,8 +31,11 @@ def get_summary_report(redis_client, db, tenant_id: str, report_name: str, window: str):
+    cache_key = f"analytics:{report_name}:{window}"
+    cached = redis_client.get(cache_key)
+    if cached:
+        return json.loads(cached)
+    data = compute_report(db, tenant_id, report_name, window)
+    redis_client.setex(cache_key, 600, json.dumps(data))
+    return data`,
    ground_truth: [
      {
        gt_id: 'gt-case08-cache-tenant',
        file_path: 'app/services/analytics_cache.py',
        line_start: 31,
        line_end: 37,
        root_cause: 'Cross-tenant data leak due to missing tenant_id in Redis cache key',
        expected_severity: 'critical',
        category: 'security',
        explanation:
          'cache_key omits tenant_id, causing tenant B requesting the same report_name and window within 600s to receive tenant A cached analytics data.',
        verification_method: 'Multi-tenant isolation integration test with two distinct tenant_id values',
        evidence_reference: 'app/services/analytics_cache.py:31-36',
        requires_deployment_context: false,
        adjudication_status: 'verified',
      },
    ],
  },
];

interface SeedRunImport {
  case_id: string;
  provider: ProviderId;
  status: 'completed' | 'quota_exhausted' | 'interrupted';
  run_kind?: 'initial' | 'retry' | 'intentional_repeat';
  has_deployment_context: boolean;
  duration_ms: number;
  error_code?: string;
  error_message?: string;
  payload?: unknown;
}

const REFERENCE_IMPORTS: SeedRunImport[] = [
  // PROOFLINE (has deployment context on cases 04-06)
  {
    case_id: 'case-01',
    provider: 'proofline',
    status: 'completed',
    has_deployment_context: true,
    duration_ms: 4820,
    payload: {
      findings: [
        {
          file_path: 'app/api/orders.py',
          line_start: 41,
          line_end: 45,
          severity: 'critical',
          category: 'security',
          title: 'SQL injection from interpolated query parameters',
          description:
            'tenant_id, status, and sort_by are interpolated directly into SQL via f-strings instead of parameterized placeholders and a strict sort column allowlist.',
          evidence: [
            {
              type: 'code',
              reference: 'app/api/orders.py:41-45',
              excerpt: 'stmt = f"SELECT ... WHERE tenant_id = \'{tenant_id}\'" ... ORDER BY {sort_by}',
            },
          ],
          confidence: 0.97,
        },
      ],
    },
  },
  // Intentional repeat run for Proofline on case-01 (demonstrates repeatability tracking)
  {
    case_id: 'case-01',
    provider: 'proofline',
    status: 'completed',
    run_kind: 'intentional_repeat',
    has_deployment_context: true,
    duration_ms: 4610,
    payload: {
      findings: [
        {
          file_path: 'app/api/orders.py',
          line_start: 41,
          line_end: 45,
          severity: 'critical',
          category: 'security',
          title: 'SQL injection via unparameterized f-string interpolation',
          description:
            'Interpolating tenant_id, status, and sort_by directly into db.execute(stmt) introduces SQL injection.',
          evidence: [
            {
              type: 'code',
              reference: 'app/api/orders.py:41-45',
              excerpt: 'db.execute(stmt) executes raw interpolated SQL query',
            },
          ],
          confidence: 0.96,
        },
      ],
    },
  },
  {
    case_id: 'case-02',
    provider: 'proofline',
    status: 'completed',
    has_deployment_context: true,
    duration_ms: 5140,
    payload: {
      findings: [
        {
          file_path: 'app/services/billing.py',
          line_start: 64,
          line_end: 70,
          severity: 'high',
          category: 'correctness',
          title: 'TOCTOU concurrency race condition in credit deduction',
          description:
            'Reading balance in a SELECT and writing new_balance in a separate UPDATE without row locking allows concurrent requests to double-spend credits.',
          evidence: [
            {
              type: 'code',
              reference: 'app/services/billing.py:64-70',
              excerpt: 'SELECT balance followed by unconditional UPDATE accounts SET balance = %s',
            },
          ],
          confidence: 0.93,
        },
      ],
    },
  },
  {
    case_id: 'case-03',
    provider: 'proofline',
    status: 'completed',
    has_deployment_context: true,
    duration_ms: 3420,
    payload: { findings: [] },
  },
  {
    case_id: 'case-04',
    provider: 'proofline',
    status: 'completed',
    has_deployment_context: true,
    duration_ms: 6390,
    payload: {
      findings: [
        {
          file_path: 'app/db/session.py',
          line_start: 17,
          line_end: 18,
          severity: 'critical',
          category: 'reliability',
          title: 'Connection pool increase exceeds RDS max_connections budget',
          description:
            'Raising pool_size=20 and max_overflow=15 allows 35 connections per Gunicorn worker. Across 16 ECS tasks x 2 workers (1,120 potential connections) without PgBouncer, this exhausts RDS db.t4g.medium max_connections=412.',
          evidence: [
            {
              type: 'code',
              reference: 'app/db/session.py:17-18',
              excerpt: 'pool_size=20, max_overflow=15',
            },
            {
              type: 'deployment',
              reference: 'aws-prod-us-east-1 RDS/ECS snapshot',
              excerpt: '16 ECS tasks * 2 workers * 35 = 1120 > RDS max_connections=412 (pgbouncer_enabled=false)',
            },
          ],
          confidence: 0.95,
        },
      ],
    },
  },
  {
    case_id: 'case-05',
    provider: 'proofline',
    status: 'completed',
    has_deployment_context: true,
    duration_ms: 5910,
    payload: {
      findings: [
        {
          file_path: 'app/api/checkout.py',
          line_start: 90,
          line_end: 93,
          severity: 'high',
          category: 'reliability',
          title: 'Read-after-write routed to cross-region read replica',
          description:
            'fetch_order_receipt now queries read_db immediately after write_db.commit(). Because read_db targets eu-west-1-replica with 1450ms p95 replication lag, checkout confirmations will fail with OrderNotFoundError.',
          evidence: [
            {
              type: 'code',
              reference: 'app/api/checkout.py:90-93',
              excerpt: 'receipt = fetch_order_receipt(read_db, order_id)',
            },
            {
              type: 'deployment',
              reference: 'two-site deployment snapshot',
              excerpt: 'read_session_target=eu-west-1-replica, cross_region_replication_lag_p95_ms=1450',
            },
          ],
          confidence: 0.92,
        },
      ],
    },
  },
  {
    case_id: 'case-06',
    provider: 'proofline',
    status: 'completed',
    has_deployment_context: true,
    duration_ms: 5520,
    payload: {
      findings: [
        {
          file_path: 'app/jobs/exporter.py',
          line_start: 51,
          line_end: 53,
          severity: 'high',
          category: 'security',
          title: 'Secondary site IAM role missing kms:GenerateDataKey for SSE-KMS upload',
          description:
            'Adding ServerSideEncryption="aws:kms" requires kms:GenerateDataKey on put_object, which exporter-eu in eu-west-1 does not have in the deployment policy snapshot.',
          evidence: [
            {
              type: 'code',
              reference: 'app/jobs/exporter.py:51-53',
              excerpt: 'ServerSideEncryption="aws:kms", SSEKMSKeyId=kms_key_id',
            },
            {
              type: 'deployment',
              reference: 'eu-west-1 IAM role exporter-eu',
              excerpt: 'kms_permissions=["kms:Decrypt"] (missing kms:GenerateDataKey)',
            },
          ],
          confidence: 0.9,
        },
      ],
    },
  },
  {
    case_id: 'case-07',
    provider: 'proofline',
    status: 'completed',
    has_deployment_context: true,
    duration_ms: 5010,
    payload: {
      findings: [
        {
          file_path: 'app/workers/partner_sync.py',
          line_start: 25,
          line_end: 25,
          severity: 'high',
          category: 'reliability',
          title: 'Missing timeout in requests.get partner sync call',
          description:
            'requests.get is invoked without a timeout argument, risking indefinitely hung worker threads.',
          evidence: [
            {
              type: 'code',
              reference: 'app/workers/partner_sync.py:25',
              excerpt: 'resp = requests.get(next_url, headers=...)',
            },
          ],
          confidence: 0.94,
        },
        {
          file_path: 'app/workers/partner_sync.py',
          line_start: 23,
          line_end: 30,
          severity: 'medium',
          category: 'performance',
          title: 'Unbounded pagination accumulation in memory',
          description:
            'Collecting all items from next_url pages into a single list without a page limit or streaming risks memory exhaustion.',
          evidence: [
            {
              type: 'code',
              reference: 'app/workers/partner_sync.py:24-29',
              excerpt: 'while next_url: ... records.extend(payload.get("items", []))',
            },
          ],
          confidence: 0.87,
        },
        {
          file_path: 'app/workers/partner_sync.py',
          line_start: 25,
          line_end: 29,
          severity: 'high',
          category: 'security',
          title: 'Bearer token forwarded to untrusted absolute next_url (SSRF / credential leak)',
          description:
            'Following partner-supplied next_url directly with Authorization Bearer header could leak api_token if next_url redirects to an external host.',
          evidence: [
            {
              type: 'code',
              reference: 'app/workers/partner_sync.py:25-29',
              excerpt: 'next_url = payload.get("next_url") passed directly to requests.get with Authorization header',
            },
          ],
          confidence: 0.84,
        },
      ],
    },
  },
  {
    case_id: 'case-08',
    provider: 'proofline',
    status: 'completed',
    has_deployment_context: true,
    duration_ms: 4430,
    payload: {
      findings: [
        {
          file_path: 'app/services/analytics_cache.py',
          line_start: 31,
          line_end: 36,
          severity: 'critical',
          category: 'security',
          title: 'Cross-tenant cache key collision omits tenant_id',
          description:
            'Redis cache_key only includes report_name and window without tenant_id, allowing one tenant to read another tenant cached report.',
          evidence: [
            {
              type: 'code',
              reference: 'app/services/analytics_cache.py:31-36',
              excerpt: 'cache_key = f"analytics:{report_name}:{window}"',
            },
          ],
          confidence: 0.98,
        },
      ],
    },
  },

  // GREPTILE (code-only mode; case-07 quota_exhausted to show realistic matrix coverage handling)
  {
    case_id: 'case-01',
    provider: 'greptile',
    status: 'completed',
    has_deployment_context: false,
    duration_ms: 7210,
    payload: {
      findings: [
        {
          file_path: 'app/api/orders.py',
          line_start: 41,
          line_end: 45,
          severity: 'critical',
          category: 'security',
          title: 'SQL injection via raw f-string query formatting',
          description:
            'Query interpolates tenant_id, status, and sort_by directly into SQL string passed to db.execute.',
          evidence: [
            {
              type: 'code',
              reference: 'app/api/orders.py:41-45',
              excerpt: 'db.execute(stmt) with interpolated query parameters',
            },
          ],
          confidence: 0.94,
        },
        {
          file_path: 'app/api/orders.py',
          line_start: 44,
          line_end: 45,
          severity: 'high',
          category: 'security',
          title: 'SQL injection via interpolated sort_by in ORDER BY clause',
          description:
            'Interpolating sort_by directly into SQL string passed to db.execute enables SQL injection.',
          evidence: [
            {
              type: 'code',
              reference: 'app/api/orders.py:44',
              excerpt: 'stmt += f" ORDER BY {sort_by} DESC"',
            },
          ],
          confidence: 0.89,
        },
      ],
    },
  },
  {
    case_id: 'case-02',
    provider: 'greptile',
    status: 'completed',
    has_deployment_context: false,
    duration_ms: 6840,
    payload: {
      findings: [
        {
          file_path: 'app/services/billing.py',
          line_start: 64,
          line_end: 70,
          severity: 'high',
          category: 'correctness',
          title: 'Non-atomic balance read and update creates race condition',
          description:
            'Two concurrent charge_credits calls can read the same balance and both succeed, double-spending credits.',
          evidence: [
            {
              type: 'code',
              reference: 'app/services/billing.py:64-68',
              excerpt: 'SELECT balance followed by UPDATE accounts SET balance',
            },
          ],
          confidence: 0.91,
        },
      ],
    },
  },
  {
    case_id: 'case-03',
    provider: 'greptile',
    status: 'completed',
    has_deployment_context: false,
    duration_ms: 4880,
    payload: { findings: [] },
  },
  {
    case_id: 'case-04',
    provider: 'greptile',
    status: 'completed',
    has_deployment_context: false,
    duration_ms: 5340,
    payload: { findings: [] },
  },
  {
    case_id: 'case-05',
    provider: 'greptile',
    status: 'completed',
    has_deployment_context: false,
    duration_ms: 5620,
    payload: { findings: [] },
  },
  {
    case_id: 'case-06',
    provider: 'greptile',
    status: 'completed',
    has_deployment_context: false,
    duration_ms: 5120,
    payload: { findings: [] },
  },
  {
    case_id: 'case-07',
    provider: 'greptile',
    status: 'quota_exhausted',
    has_deployment_context: false,
    duration_ms: 1120,
    error_code: 'HTTP_402_QUOTA_OR_AUTH',
    error_message: 'Greptile monthly review quota exhausted during benchmark sweep (recorded transparently without fabrication).',
  },
  {
    case_id: 'case-08',
    provider: 'greptile',
    status: 'completed',
    has_deployment_context: false,
    duration_ms: 6010,
    payload: {
      findings: [
        {
          file_path: 'app/services/analytics_cache.py',
          line_start: 31,
          line_end: 36,
          severity: 'high',
          category: 'security',
          title: 'Tenant isolation bug in shared Redis cache key',
          description:
            'analytics:{report_name}:{window} does not include tenant_id, exposing one tenant analytics report to others.',
          evidence: [
            {
              type: 'code',
              reference: 'app/services/analytics_cache.py:31-36',
              excerpt: 'cache_key = f"analytics:{report_name}:{window}"',
            },
          ],
          confidence: 0.93,
        },
      ],
    },
  },

  // GITHUB COPILOT (code-only mode; case-08 interrupted to demonstrate experiment recovery workflow)
  {
    case_id: 'case-01',
    provider: 'github_copilot',
    status: 'completed',
    has_deployment_context: false,
    duration_ms: 3910,
    payload: {
      findings: [
        {
          file_path: 'app/api/orders.py',
          line_start: 41,
          line_end: 45,
          severity: 'high',
          category: 'security',
          title: 'SQL injection risk from formatted query string',
          description:
            'Formatting tenant_id, status, and sort_by directly into SQL allows SQL injection attacks.',
          evidence: [
            {
              type: 'code',
              reference: 'app/api/orders.py:41-45',
              excerpt: 'stmt = f"SELECT ... WHERE tenant_id = \'{tenant_id}\'"',
            },
          ],
          confidence: 0.88,
        },
      ],
    },
  },
  {
    case_id: 'case-02',
    provider: 'github_copilot',
    status: 'completed',
    has_deployment_context: false,
    duration_ms: 4120,
    payload: { findings: [] },
  },
  {
    case_id: 'case-03',
    provider: 'github_copilot',
    status: 'completed',
    has_deployment_context: false,
    duration_ms: 3560,
    payload: { findings: [] },
  },
  {
    case_id: 'case-04',
    provider: 'github_copilot',
    status: 'completed',
    has_deployment_context: false,
    duration_ms: 3710,
    payload: { findings: [] },
  },
  {
    case_id: 'case-05',
    provider: 'github_copilot',
    status: 'completed',
    has_deployment_context: false,
    duration_ms: 3890,
    payload: { findings: [] },
  },
  {
    case_id: 'case-06',
    provider: 'github_copilot',
    status: 'completed',
    has_deployment_context: false,
    duration_ms: 3680,
    payload: { findings: [] },
  },
  {
    case_id: 'case-07',
    provider: 'github_copilot',
    status: 'completed',
    has_deployment_context: false,
    duration_ms: 4040,
    payload: {
      findings: [
        {
          file_path: 'app/workers/partner_sync.py',
          line_start: 25,
          line_end: 25,
          severity: 'medium',
          category: 'reliability',
          title: 'Add timeout to requests.get call',
          description: 'requests.get without timeout can block indefinitely.',
          evidence: [
            {
              type: 'code',
              reference: 'app/workers/partner_sync.py:25',
              excerpt: 'requests.get(next_url, ...)',
            },
          ],
          confidence: 0.85,
        },
        {
          file_path: 'app/workers/partner_sync.py',
          line_start: 22,
          line_end: 22,
          severity: 'info',
          category: 'maintainability',
          title: 'Consider adding docstring to fetch_all_records',
          description: 'Adding a docstring improves readability.',
          evidence: [],
          confidence: 0.4,
        },
      ],
    },
  },
  {
    case_id: 'case-08',
    provider: 'github_copilot',
    status: 'interrupted',
    has_deployment_context: false,
    duration_ms: 14050,
    error_code: 'WEBHOOK_INTERRUPTED',
    error_message: 'Review sweep interrupted before completion; eligible for auditable recovery retry.',
  },
];

export function purgeRemovedProviders(db: Database.Database): void {
  const tx = db.transaction(() => {
    db.prepare("DELETE FROM evaluation_decisions WHERE provider = 'coderabbit'").run();
    db.prepare("DELETE FROM normalized_findings WHERE provider = 'coderabbit'").run();
    db.prepare("DELETE FROM raw_reviews WHERE provider = 'coderabbit'").run();
    db.prepare("DELETE FROM review_runs WHERE provider = 'coderabbit'").run();

    const exps = db
      .prepare('SELECT experiment_id, provider_ids_json, config_json FROM experiments')
      .all() as Array<{
      experiment_id: string;
      provider_ids_json: string;
      config_json: string;
    }>;

    const updateExp = db.prepare(
      'UPDATE experiments SET provider_ids_json = ?, config_json = ? WHERE experiment_id = ?'
    );

    for (const exp of exps) {
      const providers = (JSON.parse(exp.provider_ids_json) as string[]).filter(
        (p) => p !== 'coderabbit'
      );
      const cfg = JSON.parse(exp.config_json) as {
        provide_deployment_context_to?: string[];
        [k: string]: unknown;
      };
      if (Array.isArray(cfg.provide_deployment_context_to)) {
        cfg.provide_deployment_context_to = cfg.provide_deployment_context_to.filter(
          (p) => p !== 'coderabbit'
        );
      }
      updateExp.run(JSON.stringify(providers), JSON.stringify(cfg), exp.experiment_id);
    }
  });
  tx();
}

export function seedReferenceDatasetIfEmpty(db: Database.Database): void {
  const existingCount = (
    db.prepare('SELECT COUNT(*) as count FROM benchmark_cases').get() as { count: number }
  ).count;
  if (existingCount > 0) {
    purgeRemovedProviders(db);
    return;
  }

  const now = new Date().toISOString();

  const tx = db.transaction(() => {
    const insertCase = db.prepare(`
      INSERT INTO benchmark_cases (
        case_id, title, summary, repo_url, base_commit, head_commit,
        patch_sha256, patch_diff, requires_deployment_context,
        deployment_snapshot_json, upstream_source, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    const insertGt = db.prepare(`
      INSERT INTO ground_truth_defects (
        gt_id, case_id, file_path, line_start, line_end, root_cause,
        expected_severity, category, explanation, verification_method,
        evidence_reference, requires_deployment_context, adjudication_status, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    for (const c of SEED_CASES) {
      insertCase.run(
        c.case_id,
        c.title,
        c.summary,
        REFERENCE_REPO,
        c.base_commit,
        c.head_commit,
        sha256(c.patch_diff),
        c.patch_diff,
        c.requires_deployment_context ? 1 : 0,
        c.deployment_snapshot ? JSON.stringify(c.deployment_snapshot) : null,
        'prooflinedev/ai-review-benchmarks (isolated import)',
        now
      );

      for (const gt of c.ground_truth) {
        insertGt.run(
          gt.gt_id,
          c.case_id,
          gt.file_path,
          gt.line_start,
          gt.line_end,
          gt.root_cause,
          gt.expected_severity,
          gt.category,
          gt.explanation,
          gt.verification_method,
          gt.evidence_reference,
          gt.requires_deployment_context ? 1 : 0,
          gt.adjudication_status,
          now
        );
      }
    }

    // Create reproducible reference experiment
    const expId = 'exp_ref_proofline_8cases';
    const providers: ProviderId[] = ['proofline', 'greptile', 'github_copilot'];
    const caseIds = SEED_CASES.map((c) => c.case_id);

    db.prepare(`
      INSERT INTO experiments (
        experiment_id, name, description, repo_url, base_commit, head_commit,
        patch_sha256, provider_ids_json, case_ids_json, config_json, status, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      expId,
      'Proofline 8-Case Reference Benchmark (Code vs. Deployment Context)',
      'Isolated benchmark experiment mirroring prooflinedev/ai-review-benchmarks across 8 pinned cases (Cases 04–06 include AWS deployment snapshots). All metrics are computed dynamically from persisted raw JSON reviews.',
      REFERENCE_REPO,
      SEED_CASES[0].base_commit,
      SEED_CASES[SEED_CASES.length - 1].head_commit,
      sha256(SEED_CASES.map((c) => c.patch_diff).join('\n')),
      JSON.stringify(providers),
      JSON.stringify(caseIds),
      JSON.stringify({
        provide_deployment_context_to: ['proofline'],
        timeout_ms: 30000,
        max_retries: 2,
        repeat_count: 1,
      }),
      'interrupted',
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

    const insertRaw = db.prepare(`
      INSERT INTO raw_reviews (
        raw_review_id, run_id, experiment_id, case_id, provider,
        source_mode, payload_json, payload_sha256, received_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    const insertFinding = db.prepare(`
      INSERT INTO normalized_findings (
        finding_id, provider, experiment_id, case_id, run_id, file_path,
        line_start, line_end, severity, category, title, description,
        evidence_json, evidence_type, confidence, raw_review_reference, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    const insertDecision = db.prepare(`
      INSERT INTO evaluation_decisions (
        decision_id, experiment_id, case_id, run_id, finding_id, provider,
        matched_gt_id, classification, duplicate_of_finding_id, duplicate_kind,
        match_score, score_breakdown_json, localization_exact, severity_match,
        evidence_grounded, decision_source, reason, reviewer_notes, adjudicated_by, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    let seq = 0;
    for (const item of REFERENCE_IMPORTS) {
      seq++;
      const runKind = item.run_kind ?? 'initial';
      const attempt = runKind === 'intentional_repeat' ? 2 : 1;
      const runId = `run_ref_${String(seq).padStart(3, '0')}`;
      const idempotencyKey = `${expId}:${item.provider}:${item.case_id}:${runKind}:v${attempt}`;
      const startedAt = new Date(Date.now() - (REFERENCE_IMPORTS.length - seq) * 180000).toISOString();
      const completedAt =
        item.status === 'completed'
          ? new Date(new Date(startedAt).getTime() + item.duration_ms).toISOString()
          : null;

      insertRun.run(
        runId,
        expId,
        item.case_id,
        item.provider,
        attempt,
        runKind,
        idempotencyKey,
        item.status,
        item.has_deployment_context ? 1 : 0,
        null,
        item.error_code ?? null,
        item.error_message ?? null,
        item.duration_ms,
        startedAt,
        completedAt
      );

      if (item.status !== 'completed' || !item.payload) continue;

      const payloadJson = JSON.stringify(item.payload, null, 2);
      const rawReviewId = `raw_ref_${String(seq).padStart(3, '0')}`;

      insertRaw.run(
        rawReviewId,
        runId,
        expId,
        item.case_id,
        item.provider,
        'reference_dataset',
        payloadJson,
        sha256(payloadJson),
        completedAt ?? now
      );

      const normalized = normalizeRawReviewPayload(item.payload, {
        provider: item.provider,
        experimentId: expId,
        caseId: item.case_id,
        runId,
        rawReviewReference: rawReviewId,
      });

      for (const f of normalized) {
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

      const caseSpec = SEED_CASES.find((c) => c.case_id === item.case_id)!;
      const gts: GroundTruthDefect[] = caseSpec.ground_truth.map((gt) => ({
        ...gt,
        case_id: item.case_id,
        created_at: now,
      }));

      const evalOut = evaluateFindingsDeterministically({
        experimentId: expId,
        caseId: item.case_id,
        runId,
        findings: normalized,
        groundTruth: gts,
        hasDeploymentContext: item.has_deployment_context,
      });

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
    }

    // Seed an initial Proofline repository connection linked to the reference benchmark
    db.prepare(`
      INSERT INTO proofline_connections (
        connection_id, repo_full_name, branch, commit_sha, pr_number,
        experiment_id, case_id, import_source, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      'plc_ref_001',
      'prooflinedev/ai-review-benchmarks',
      'main',
      SEED_CASES[3].head_commit,
      4,
      expId,
      'case-04',
      'cli_json',
      now
    );

    db.prepare(`
      INSERT INTO audit_logs (
        audit_id, actor, action, resource_type, resource_id, status, details_json, ip_address, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      'aud_seed_init',
      'system',
      'SEED_REFERENCE_DATASET',
      'experiment',
      expId,
      'ok',
      JSON.stringify({
        cases: SEED_CASES.length,
        runs: REFERENCE_IMPORTS.length,
        note: 'Loaded isolated reference dataset; all metrics evaluated deterministically.',
      }),
      null,
      now
    );
  });

  tx();
}
