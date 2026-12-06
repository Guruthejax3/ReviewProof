import crypto from 'crypto';
import type {
  EvaluationDecision,
  FindingClassification,
  GroundTruthDefect,
  NormalizedFinding,
} from '../../src/shared/types.ts';

const STOPWORDS = new Set([
  'the',
  'and',
  'for',
  'with',
  'that',
  'this',
  'from',
  'into',
  'when',
  'then',
  'will',
  'should',
  'could',
  'would',
  'have',
  'been',
  'being',
  'does',
  'not',
  'are',
  'was',
  'were',
  'can',
  'may',
  'line',
  'code',
  'file',
  'function',
  'method',
  'issue',
  'error',
  'bug',
  'problem',
  'change',
  'using',
  'used',
]);

const SYNONYM_GROUPS: string[][] = [
  ['sql', 'sqli', 'injection', 'interpolated', 'parameterized', 'query'],
  ['pool', 'connection', 'exhaustion', 'max_connections', 'connections', 'rds'],
  ['timeout', 'hang', 'deadline', 'socket', 'unbounded', 'read_timeout'],
  ['race', 'concurrency', 'concurrent', 'lock', 'atomic', 'toctou', 'double'],
  ['retry', 'idempotency', 'idempotent', 'duplicate', 'backoff'],
  ['replica', 'replication', 'lag', 'stale', 'read_after_write', 'primary', 'site'],
  ['iam', 'permission', 'wildcard', 'least_privilege', 'policy', 'kms', 'role'],
  ['cache', 'invalidation', 'stale', 'ttl', 'key', 'tenant', 'isolation'],
  ['memory', 'leak', 'unbounded', 'buffer', 'oom', 'stream', 'pagination'],
  ['auth', 'authorization', 'bypass', 'jwt', 'signature', 'verify', 'token'],
  ['rollback', 'transaction', 'partial', 'commit', 'atomicity'],
  ['timezone', 'utc', 'naive', 'datetime', 'dst', 'timestamp'],
];

const CANONICAL_MAP = new Map<string, string>();
for (const group of SYNONYM_GROUPS) {
  const canonical = group[0];
  for (const word of group) {
    CANONICAL_MAP.set(word, canonical);
  }
}

export function tokenizeSemantic(text: string): Set<string> {
  const tokens = text
    .toLowerCase()
    .replace(/[^a-z0-9_]+/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 3 && !STOPWORDS.has(w));
  const out = new Set<string>();
  for (const t of tokens) {
    out.add(t);
    const canonical = CANONICAL_MAP.get(t);
    if (canonical) out.add(`syn:${canonical}`);
  }
  return out;
}

export function jaccardSimilarity(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 || b.size === 0) return 0;
  let intersection = 0;
  for (const item of a) {
    if (b.has(item)) intersection++;
  }
  const union = a.size + b.size - intersection;
  return union === 0 ? 0 : intersection / union;
}

export function linesOverlapOrClose(
  aStart: number,
  aEnd: number,
  bStart: number,
  bEnd: number,
  tolerance = 0
): boolean {
  if (aStart <= 0 || bStart <= 0) return false;
  const aHi = Math.max(aStart, aEnd);
  const bHi = Math.max(bStart, bEnd);
  return aStart <= bHi + tolerance && bStart <= aHi + tolerance;
}

export function normalizePathForMatch(p: string): string {
  return p.trim().toLowerCase().replace(/\\/g, '/').replace(/^\.\//, '').replace(/^\/+/, '');
}

export interface DuplicateDetectionResult {
  canonicalFindings: NormalizedFinding[];
  duplicates: Array<{
    finding: NormalizedFinding;
    duplicateOf: NormalizedFinding;
    kind: 'exact' | 'overlapping_root_cause' | 'severity_variant';
    similarity: number;
  }>;
}

export function detectDuplicates(findings: NormalizedFinding[]): DuplicateDetectionResult {
  const canonicalFindings: NormalizedFinding[] = [];
  const duplicates: DuplicateDetectionResult['duplicates'] = [];

  for (const candidate of findings) {
    const candPath = normalizePathForMatch(candidate.file_path);
    const candTokens = tokenizeSemantic(`${candidate.title} ${candidate.description}`);
    const candTextNorm = `${candidate.title} ${candidate.description}`
      .toLowerCase()
      .replace(/\s+/g, ' ')
      .trim();

    let matchedCanonical: NormalizedFinding | null = null;
    let duplicateKind: 'exact' | 'overlapping_root_cause' | 'severity_variant' | null = null;
    let bestSim = 0;

    for (const existing of canonicalFindings) {
      if (existing.provider !== candidate.provider || existing.run_id !== candidate.run_id) {
        continue;
      }
      const existPath = normalizePathForMatch(existing.file_path);
      if (candPath !== existPath) continue;

      const existTextNorm = `${existing.title} ${existing.description}`
        .toLowerCase()
        .replace(/\s+/g, ' ')
        .trim();

      const closeLines = linesOverlapOrClose(
        candidate.line_start,
        candidate.line_end,
        existing.line_start,
        existing.line_end,
        6
      );

      if (candTextNorm === existTextNorm && closeLines) {
        matchedCanonical = existing;
        duplicateKind = existing.severity !== candidate.severity ? 'severity_variant' : 'exact';
        bestSim = 1;
        break;
      }

      const existTokens = tokenizeSemantic(`${existing.title} ${existing.description}`);
      const sim = jaccardSimilarity(candTokens, existTokens);
      if (closeLines && sim >= 0.38) {
        matchedCanonical = existing;
        duplicateKind =
          existing.severity !== candidate.severity ? 'severity_variant' : 'overlapping_root_cause';
        bestSim = sim;
        break;
      }
    }

    if (matchedCanonical && duplicateKind) {
      duplicates.push({
        finding: candidate,
        duplicateOf: matchedCanonical,
        kind: duplicateKind,
        similarity: Number(bestSim.toFixed(3)),
      });
    } else {
      canonicalFindings.push(candidate);
    }
  }

  return { canonicalFindings, duplicates };
}

export interface MatchScoreDetail {
  gt: GroundTruthDefect;
  totalScore: number;
  fileScore: number;
  lineScore: number;
  rootCauseScore: number;
  evidenceScore: number;
  localizationExact: boolean;
  severityMatch: boolean;
}

export function scoreFindingAgainstGroundTruth(
  finding: NormalizedFinding,
  gt: GroundTruthDefect
): MatchScoreDetail {
  const fPath = normalizePathForMatch(finding.file_path);
  const gPath = normalizePathForMatch(gt.file_path);
  const fileMatch = fPath === gPath || fPath.endsWith(`/${gPath}`) || gPath.endsWith(`/${fPath}`);
  const fileScore = fileMatch ? 0.3 : 0;

  let lineScore = 0;
  let localizationExact = false;
  if (fileMatch) {
    if (linesOverlapOrClose(finding.line_start, finding.line_end, gt.line_start, gt.line_end, 0)) {
      lineScore = 0.25;
      localizationExact = true;
    } else if (
      linesOverlapOrClose(finding.line_start, finding.line_end, gt.line_start, gt.line_end, 8)
    ) {
      lineScore = 0.16;
    } else if (
      linesOverlapOrClose(finding.line_start, finding.line_end, gt.line_start, gt.line_end, 25)
    ) {
      lineScore = 0.08;
    }
  }

  const fTokens = tokenizeSemantic(
    `${finding.title} ${finding.description} ${finding.category} ${finding.evidence.map((e) => e.excerpt).join(' ')}`
  );
  const gTokens = tokenizeSemantic(`${gt.root_cause} ${gt.explanation} ${gt.category}`);

  const jaccard = jaccardSimilarity(fTokens, gTokens);
  // Boost shared canonical domain synonyms for robust semantic matching
  const fSyns = new Set([...fTokens].filter((t) => t.startsWith('syn:')));
  const gSyns = new Set([...gTokens].filter((t) => t.startsWith('syn:')));
  let synOverlap = 0;
  for (const s of fSyns) {
    if (gSyns.has(s)) synOverlap++;
  }
  const synRatio = gSyns.size > 0 ? synOverlap / gSyns.size : 0;
  const semanticComposite = Math.min(1, jaccard * 1.6 + synRatio * 0.55);
  const rootCauseScore = Number((semanticComposite * 0.3).toFixed(4));

  const hasValidEvidence =
    finding.evidence.length > 0 &&
    finding.evidence.some((e) => e.reference.trim().length > 0 && e.excerpt.trim().length > 0);
  const gtEvidenceOverlap = hasValidEvidence
    ? jaccardSimilarity(
        tokenizeSemantic(finding.evidence.map((e) => `${e.reference} ${e.excerpt}`).join(' ')),
        tokenizeSemantic(`${gt.evidence_reference} ${gt.root_cause} ${gt.file_path}`)
      )
    : 0;
  const evidenceScore = hasValidEvidence ? Number((0.09 + Math.min(0.06, gtEvidenceOverlap * 0.15)).toFixed(4)) : 0;

  const totalScore = Number((fileScore + lineScore + rootCauseScore + evidenceScore).toFixed(4));
  const severityMatch = finding.severity === gt.expected_severity;

  return {
    gt,
    totalScore,
    fileScore,
    lineScore,
    rootCauseScore,
    evidenceScore,
    localizationExact,
    severityMatch,
  };
}

export interface EvaluateRunInput {
  experimentId: string;
  caseId: string;
  runId: string;
  findings: NormalizedFinding[];
  groundTruth: GroundTruthDefect[];
  hasDeploymentContext: boolean;
}

export interface EvaluateRunOutput {
  decisions: EvaluationDecision[];
  missedGroundTruthIds: string[];
  unavailableContextGroundTruthIds: string[];
}

export function evaluateFindingsDeterministically(input: EvaluateRunInput): EvaluateRunOutput {
  const now = new Date().toISOString();
  const { canonicalFindings, duplicates } = detectDuplicates(input.findings);
  const decisions: EvaluationDecision[] = [];

  // Record duplicate decisions first
  for (const dup of duplicates) {
    decisions.push({
      decision_id: `dec_${crypto.randomUUID().slice(0, 12)}`,
      experiment_id: input.experimentId,
      case_id: input.caseId,
      run_id: input.runId,
      finding_id: dup.finding.finding_id,
      provider: dup.finding.provider,
      matched_gt_id: null,
      classification: 'DUPLICATE',
      duplicate_of_finding_id: dup.duplicateOf.finding_id,
      duplicate_kind: dup.kind,
      match_score: dup.similarity,
      score_breakdown: {
        file_score: 0.3,
        line_score: 0.25,
        root_cause_score: Number((dup.similarity * 0.3).toFixed(4)),
        evidence_score: 0,
      },
      localization_exact: false,
      severity_match: dup.finding.severity === dup.duplicateOf.severity,
      evidence_grounded: dup.finding.evidence.length > 0,
      decision_source: 'deterministic',
      reason:
        dup.kind === 'severity_variant'
          ? `Duplicate of ${dup.duplicateOf.finding_id} on same root cause with conflicting severity (${dup.finding.severity} vs ${dup.duplicateOf.severity}).`
          : dup.kind === 'exact'
            ? `Exact duplicate of ${dup.duplicateOf.finding_id} on ${dup.finding.file_path}:${dup.finding.line_start}.`
            : `Overlapping root-cause duplicate of ${dup.duplicateOf.finding_id} (token similarity ${(dup.similarity * 100).toFixed(0)}%).`,
      reviewer_notes: null,
      adjudicated_by: null,
      updated_at: now,
    });
  }

  // Score canonical findings against all ground truth defects (greedy best unique match)
  const candidateScores = canonicalFindings.map((finding) => {
    const scored = input.groundTruth
      .map((gt) => scoreFindingAgainstGroundTruth(finding, gt))
      .sort((a, b) => b.totalScore - a.totalScore);
    return { finding, scored };
  });

  // Sort findings by highest match score so strongest true match claims the GT defect first
  candidateScores.sort((a, b) => (b.scored[0]?.totalScore ?? 0) - (a.scored[0]?.totalScore ?? 0));

  const claimedGtIds = new Set<string>();

  for (const { finding, scored } of candidateScores) {
    const evidenceGrounded =
      finding.evidence.length > 0 &&
      finding.evidence.some((e) => e.reference.trim().length > 0 && e.excerpt.trim().length > 0);

    const bestAvailable = scored.find((s) => !claimedGtIds.has(s.gt.gt_id));
    const bestOverall = scored[0];

    let classification: FindingClassification;
    let matchedGtId: string | null = null;
    let duplicateOfFindingId: string | null = null;
    let duplicateKind: EvaluationDecision['duplicate_kind'] = null;
    let localizationExact = false;
    let severityMatch = false;
    let matchScore = bestAvailable?.totalScore ?? bestOverall?.totalScore ?? 0;
    let breakdown = bestAvailable
      ? {
          file_score: bestAvailable.fileScore,
          line_score: bestAvailable.lineScore,
          root_cause_score: bestAvailable.rootCauseScore,
          evidence_score: bestAvailable.evidenceScore,
        }
      : { file_score: 0, line_score: 0, root_cause_score: 0, evidence_score: 0 };
    let reason: string;

    if (bestAvailable && bestAvailable.fileScore > 0 && bestAvailable.totalScore >= 0.65) {
      claimedGtIds.add(bestAvailable.gt.gt_id);
      classification = 'TP';
      matchedGtId = bestAvailable.gt.gt_id;
      localizationExact = bestAvailable.localizationExact;
      severityMatch = bestAvailable.severityMatch;
      reason = `Matched ground truth ${bestAvailable.gt.gt_id} (${bestAvailable.gt.root_cause}) with composite score ${bestAvailable.totalScore.toFixed(2)}${
        !severityMatch
          ? `; severity mismatch (${finding.severity} vs expected ${bestAvailable.gt.expected_severity})`
          : ''
      }${!localizationExact ? `; line range offset (${finding.line_start}-${finding.line_end} vs ${bestAvailable.gt.line_start}-${bestAvailable.gt.line_end})` : ''}.`;
    } else if (
      bestOverall &&
      claimedGtIds.has(bestOverall.gt.gt_id) &&
      bestOverall.fileScore > 0 &&
      bestOverall.totalScore >= 0.62
    ) {
      // Another finding in the same run already matched this same ground-truth defect
      const originalDecision = decisions.find((d) => d.matched_gt_id === bestOverall.gt.gt_id);
      classification = 'DUPLICATE';
      duplicateOfFindingId = originalDecision?.finding_id ?? null;
      duplicateKind =
        originalDecision && finding.severity !== bestOverall.gt.expected_severity
          ? 'severity_variant'
          : 'overlapping_root_cause';
      matchScore = bestOverall.totalScore;
      reason = `Secondary report mapping to already-matched ground truth ${bestOverall.gt.gt_id}; collapsed as duplicate of ${duplicateOfFindingId ?? 'earlier finding'}.`;
    } else if (bestAvailable && bestAvailable.totalScore >= 0.42) {
      classification = 'AMBIGUOUS';
      matchedGtId = bestAvailable.gt.gt_id;
      localizationExact = bestAvailable.localizationExact;
      severityMatch = bestAvailable.severityMatch;
      reason = `Borderline match (${bestAvailable.totalScore.toFixed(2)}) against ${bestAvailable.gt.gt_id}; routed to human adjudication rather than silently classifying.`;
    } else if (!evidenceGrounded) {
      classification = 'UNSUPPORTED';
      reason =
        'No code or deployment evidence references supplied to substantiate the claimed defect.';
    } else if (
      input.groundTruth.length === 0 ||
      (finding.evidence.some((e) => e.type === 'code' && e.reference.includes(':')) &&
        finding.severity !== 'info')
    ) {
      // Do not automatically mark well-evidenced unexpected findings as false positives;
      // route to human adjudication so genuine unlisted defects can be promoted to DISCOVERED_VALID.
      classification = 'AMBIGUOUS';
      reason =
        'Unexpected finding with concrete evidence not present in initial ground truth; queued for human adjudication (potential newly discovered valid defect or false positive).';
    } else {
      classification = 'FP';
      reason =
        'Claimed defect does not correspond to any ground-truth defect and lacks strong corroborating diff evidence.';
    }

    decisions.push({
      decision_id: `dec_${crypto.randomUUID().slice(0, 12)}`,
      experiment_id: input.experimentId,
      case_id: input.caseId,
      run_id: input.runId,
      finding_id: finding.finding_id,
      provider: finding.provider,
      matched_gt_id: matchedGtId,
      classification,
      duplicate_of_finding_id: duplicateOfFindingId,
      duplicate_kind: duplicateKind,
      match_score: matchScore,
      score_breakdown: breakdown,
      localization_exact: localizationExact,
      severity_match: severityMatch,
      evidence_grounded: evidenceGrounded,
      decision_source: 'deterministic',
      reason,
      reviewer_notes: null,
      adjudicated_by: null,
      updated_at: now,
    });
  }

  const missedGroundTruthIds: string[] = [];
  const unavailableContextGroundTruthIds: string[] = [];

  for (const gt of input.groundTruth) {
    if (claimedGtIds.has(gt.gt_id)) continue;
    if (gt.requires_deployment_context && !input.hasDeploymentContext) {
      unavailableContextGroundTruthIds.push(gt.gt_id);
    } else {
      missedGroundTruthIds.push(gt.gt_id);
    }
  }

  return {
    decisions,
    missedGroundTruthIds,
    unavailableContextGroundTruthIds,
  };
}
