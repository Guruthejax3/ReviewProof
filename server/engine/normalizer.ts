import crypto from 'crypto';
import { z } from 'zod';
import type {
  EvidenceItem,
  EvidenceType,
  FindingCategory,
  NormalizedFinding,
  ProviderId,
  Severity,
} from '../../src/shared/types.ts';

const EvidenceItemSchema = z.union([
  z.string().min(1),
  z.object({
    type: z.enum(['code', 'deployment']).optional(),
    reference: z.string().optional(),
    excerpt: z.string().optional(),
    verified: z.boolean().optional(),
  }),
]);

const RawFindingInputSchema = z
  .object({
    id: z.string().optional(),
    finding_id: z.string().optional(),
    file_path: z.string().optional(),
    path: z.string().optional(),
    file: z.string().optional(),
    line_start: z.coerce.number().int().min(0).optional(),
    line: z.coerce.number().int().min(0).optional(),
    start_line: z.coerce.number().int().min(0).optional(),
    line_end: z.coerce.number().int().min(0).optional(),
    end_line: z.coerce.number().int().min(0).optional(),
    severity: z.string().optional(),
    level: z.string().optional(),
    category: z.string().optional(),
    type: z.string().optional(),
    title: z.string().optional(),
    summary: z.string().optional(),
    description: z.string().optional(),
    body: z.string().optional(),
    message: z.string().optional(),
    evidence: z.array(EvidenceItemSchema).optional(),
    citations: z.array(EvidenceItemSchema).optional(),
    confidence: z.coerce.number().min(0).max(1).nullable().optional(),
  })
  .passthrough();

export const RawReviewPayloadSchema = z.union([
  z.object({
    findings: z.array(RawFindingInputSchema),
  }).passthrough(),
  z.object({
    comments: z.array(RawFindingInputSchema),
  }).passthrough(),
  z.object({
    issues: z.array(RawFindingInputSchema),
  }).passthrough(),
  z.array(RawFindingInputSchema),
]);

export function normalizeFilePath(rawPath: string | undefined): string {
  if (!rawPath || !rawPath.trim()) return 'unknown';
  const cleaned = rawPath
    .trim()
    .replace(/\\/g, '/')
    .replace(/^a\//, '')
    .replace(/^b\//, '')
    .replace(/^\.\//, '')
    .replace(/^\/+/, '');
  if (cleaned.split('/').includes('..')) {
    throw new Error(`Unsafe relative path segment rejected: ${rawPath}`);
  }
  return cleaned || 'unknown';
}

export function normalizeSeverity(raw: string | undefined): Severity {
  const val = (raw || 'medium').toLowerCase().trim();
  if (['critical', 'blocker', 'p0', 'sev0', 'sev1', 'severe'].includes(val)) return 'critical';
  if (['high', 'error', 'major', 'p1', 'important', 'bug'].includes(val)) return 'high';
  if (['medium', 'warning', 'warn', 'moderate', 'p2'].includes(val)) return 'medium';
  if (['low', 'minor', 'nit', 'nitpick', 'p3'].includes(val)) return 'low';
  if (['info', 'informational', 'note', 'suggestion', 'style'].includes(val)) return 'info';
  return 'medium';
}

export function normalizeCategory(raw: string | undefined, textContext: string): FindingCategory {
  const val = (raw || '').toLowerCase().trim();
  if (['security', 'sec', 'vuln', 'vulnerability', 'auth', 'injection'].includes(val)) {
    return 'security';
  }
  if (['correctness', 'bug', 'logic', 'defect', 'functional', 'data'].includes(val)) {
    return 'correctness';
  }
  if (['performance', 'perf', 'latency', 'memory', 'scaling'].includes(val)) {
    return 'performance';
  }
  if (['reliability', 'availability', 'resilience', 'infra', 'deployment', 'timeout', 'concurrency'].includes(val)) {
    return 'reliability';
  }
  if (['maintainability', 'style', 'readability', 'refactor', 'docs', 'cleanliness'].includes(val)) {
    return 'maintainability';
  }

  const lower = textContext.toLowerCase();
  if (/(sql|xss|ssrf|csrf|auth|token|secret|injection|traversal|privilege|iam)/.test(lower)) {
    return 'security';
  }
  if (/(pool|timeout|retry|deadlock|circuit|deployment|rds|lambda|ecs|alb|failover|replica|crash)/.test(lower)) {
    return 'reliability';
  }
  if (/(n\+1|latency|throughput|cache|memory leak|o\(n\^2\)|slow query|index)/.test(lower)) {
    return 'performance';
  }
  if (/(naming|docstring|formatting|unused|refactor|readability)/.test(lower)) {
    return 'maintainability';
  }
  return 'correctness';
}

function classifyEvidenceItem(raw: z.infer<typeof EvidenceItemSchema>): EvidenceItem {
  if (typeof raw === 'string') {
    const isDeployment = /(aws|rds|ecs|alb|iam|vpc|terraform|cloudformation|env|deploy|cluster|site|replica|aurora|sqs|sns|lambda|snapshot)/i.test(
      raw
    );
    return {
      type: isDeployment ? 'deployment' : 'code',
      reference: raw.slice(0, 160),
      excerpt: raw,
      verified: true,
    };
  }
  const ref = raw.reference?.trim() || raw.excerpt?.trim() || 'unspecified-reference';
  const excerpt = raw.excerpt?.trim() || ref;
  const inferredDeployment =
    raw.type === 'deployment' ||
    /(aws|rds|ecs|alb|iam|vpc|terraform|cloudformation|env|deploy|cluster|site|replica|aurora|sqs|sns|lambda|snapshot)/i.test(
      `${ref} ${excerpt}`
    );
  return {
    type: raw.type ?? (inferredDeployment ? 'deployment' : 'code'),
    reference: ref,
    excerpt,
    verified: raw.verified ?? true,
  };
}

export function deriveEvidenceType(items: EvidenceItem[]): EvidenceType {
  if (items.length === 0) return 'none';
  const hasCode = items.some((i) => i.type === 'code');
  const hasDeploy = items.some((i) => i.type === 'deployment');
  if (hasCode && hasDeploy) return 'mixed';
  return hasDeploy ? 'deployment' : 'code';
}

export interface NormalizeOptions {
  provider: ProviderId;
  experimentId: string;
  caseId: string;
  runId: string;
  rawReviewReference: string;
}

export function normalizeRawReviewPayload(
  rawPayload: unknown,
  options: NormalizeOptions
): NormalizedFinding[] {
  const parsed = RawReviewPayloadSchema.safeParse(rawPayload);
  if (!parsed.success) {
    throw new Error(
      `Invalid reviewer JSON payload: ${parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}`
    );
  }

  const data = parsed.data;
  const rawItems: Array<z.infer<typeof RawFindingInputSchema>> = Array.isArray(data)
    ? data
    : 'findings' in data && Array.isArray(data.findings)
      ? data.findings
      : 'comments' in data && Array.isArray(data.comments)
        ? data.comments
        : 'issues' in data && Array.isArray(data.issues)
          ? data.issues
          : [];

  const now = new Date().toISOString();

  // Never silently discard findings during normalization.
  return rawItems.map((item, idx) => {
    const filePath = normalizeFilePath(item.file_path ?? item.path ?? item.file);
    const lineStart = item.line_start ?? item.start_line ?? item.line ?? 0;
    const lineEnd = Math.max(lineStart, item.line_end ?? item.end_line ?? lineStart);

    const description =
      (item.description ?? item.body ?? item.message ?? item.title ?? 'No description provided').trim();
    const title = (
      item.title ??
      item.summary ??
      description.split(/[.!\n]/)[0]?.slice(0, 120) ??
      `Finding #${idx + 1}`
    ).trim();

    const rawEvidence = [...(item.evidence ?? []), ...(item.citations ?? [])];
    const evidence = rawEvidence.map(classifyEvidenceItem);
    const evidenceType = deriveEvidenceType(evidence);

    const severity = normalizeSeverity(item.severity ?? item.level);
    const category = normalizeCategory(item.category ?? item.type, `${title} ${description}`);

    const deterministicHash = crypto
      .createHash('sha256')
      .update(`${options.runId}:${idx}:${filePath}:${lineStart}:${title}`)
      .digest('hex')
      .slice(0, 10);

    return {
      finding_id: item.finding_id?.trim() || `fnd_${options.provider.slice(0, 3)}_${deterministicHash}`,
      provider: options.provider,
      experiment_id: options.experimentId,
      case_id: options.caseId,
      run_id: options.runId,
      file_path: filePath,
      line_start: lineStart,
      line_end: lineEnd,
      severity,
      category,
      title,
      description,
      evidence,
      evidence_type: evidenceType,
      confidence: typeof item.confidence === 'number' ? item.confidence : null,
      raw_review_reference: options.rawReviewReference,
      created_at: now,
    };
  });
}
