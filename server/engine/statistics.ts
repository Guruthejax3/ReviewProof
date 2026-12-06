import type {
  BenchmarkCase,
  ConfidenceInterval,
  EvaluationDecision,
  GroundTruthDefect,
  NormalizedFinding,
  PairwiseAgreement,
  PerCaseProviderMetric,
  ProviderId,
  ProviderSummaryMetrics,
  RatioMetric,
  ReviewRun,
  StatisticalAnalysisReport,
} from '../../src/shared/types.ts';

export function safeRatio(numerator: number, denominator: number): RatioMetric {
  if (denominator <= 0) {
    return { value: null, numerator, denominator };
  }
  return {
    value: Number((numerator / denominator).toFixed(4)),
    numerator,
    denominator,
  };
}

export function computeF1(tp: number, fp: number, fn: number): RatioMetric {
  const denom = 2 * tp + fp + fn;
  if (denom <= 0) {
    return { value: null, numerator: 0, denominator: 0 };
  }
  return {
    value: Number(((2 * tp) / denom).toFixed(4)),
    numerator: 2 * tp,
    denominator: denom,
  };
}

// Deterministic seeded PRNG (Mulberry32) for reproducible bootstrap CIs
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function bootstrapConfidenceInterval(
  perCaseValues: Array<{ tp: number; fp: number; fn: number }>,
  metric: 'precision' | 'recall' | 'f1',
  resamples = 1000
): ConfidenceInterval {
  const n = perCaseValues.length;
  if (n < 3) {
    return {
      lower: null,
      upper: null,
      samples: n,
      resamples: 0,
      reliable: false,
      note: `Insufficient completed cases (n=${n}; minimum n=3 required for bootstrap resampling).`,
    };
  }

  const rng = mulberry32(42019 + n * 31 + metric.length * 7);
  const scores: number[] = [];

  for (let b = 0; b < resamples; b++) {
    let tp = 0;
    let fp = 0;
    let fn = 0;
    for (let i = 0; i < n; i++) {
      const idx = Math.floor(rng() * n);
      tp += perCaseValues[idx].tp;
      fp += perCaseValues[idx].fp;
      fn += perCaseValues[idx].fn;
    }
    let val: number | null = null;
    if (metric === 'precision') val = tp + fp > 0 ? tp / (tp + fp) : null;
    if (metric === 'recall') val = tp + fn > 0 ? tp / (tp + fn) : null;
    if (metric === 'f1') val = 2 * tp + fp + fn > 0 ? (2 * tp) / (2 * tp + fp + fn) : null;
    if (val !== null) scores.push(val);
  }

  if (scores.length < 50) {
    return {
      lower: null,
      upper: null,
      samples: n,
      resamples: scores.length,
      reliable: false,
      note: 'Too many zero-denominator resamples to construct a valid 95% interval.',
    };
  }

  scores.sort((a, b) => a - b);
  const lo = scores[Math.floor(scores.length * 0.025)];
  const hi = scores[Math.min(scores.length - 1, Math.floor(scores.length * 0.975))];

  return {
    lower: Number(lo.toFixed(4)),
    upper: Number(hi.toFixed(4)),
    samples: n,
    resamples: scores.length,
    reliable: n >= 15,
    note:
      n < 15
        ? `Descriptive 95% percentile bootstrap over n=${n} cases. Wide interval; do not claim statistical significance.`
        : `95% percentile bootstrap over n=${n} cases (${scores.length} valid resamples).`,
  };
}

export function computeCohensKappa(vecA: boolean[], vecB: boolean[]): {
  observed: number | null;
  kappa: number | null;
  interpretation: string;
} {
  const n = Math.min(vecA.length, vecB.length);
  if (n === 0) {
    return { observed: null, kappa: null, interpretation: 'No shared defects' };
  }
  let bothYes = 0;
  let bothNo = 0;
  let aYes = 0;
  let bYes = 0;

  for (let i = 0; i < n; i++) {
    if (vecA[i] && vecB[i]) bothYes++;
    if (!vecA[i] && !vecB[i]) bothNo++;
    if (vecA[i]) aYes++;
    if (vecB[i]) bYes++;
  }

  const po = (bothYes + bothNo) / n;
  const pe = (aYes / n) * (bYes / n) + ((n - aYes) / n) * ((n - bYes) / n);
  if (Math.abs(1 - pe) < 1e-9) {
    return {
      observed: Number(po.toFixed(4)),
      kappa: null,
      interpretation: 'Degenerate marginal distribution (pe = 1)',
    };
  }
  const kappa = (po - pe) / (1 - pe);
  const rounded = Number(kappa.toFixed(4));
  let interpretation = 'Slight';
  if (rounded < 0) interpretation = 'Less than chance';
  else if (rounded <= 0.2) interpretation = 'Slight';
  else if (rounded <= 0.4) interpretation = 'Fair';
  else if (rounded <= 0.6) interpretation = 'Moderate';
  else if (rounded <= 0.8) interpretation = 'Substantial';
  else interpretation = 'Almost perfect';

  return { observed: Number(po.toFixed(4)), kappa: rounded, interpretation };
}

export function computeFleissKappa(matrix: boolean[][]): {
  value: number | null;
  subjects: number;
  raters: number;
  note: string;
} {
  // matrix[subjectIdx][raterIdx]
  const N = matrix.length;
  const k = N > 0 ? matrix[0].length : 0;
  if (N === 0 || k < 2) {
    return {
      value: null,
      subjects: N,
      raters: k,
      note: 'Requires at least 1 shared defect and 2 providers with completed runs.',
    };
  }

  let totalYes = 0;
  let sumPi = 0;

  for (let i = 0; i < N; i++) {
    const yes = matrix[i].filter(Boolean).length;
    const no = k - yes;
    totalYes += yes;
    const pi = (yes * (yes - 1) + no * (no - 1)) / (k * (k - 1));
    sumPi += pi;
  }

  const pBar = sumPi / N;
  const pYes = totalYes / (N * k);
  const pNo = 1 - pYes;
  const pe = pYes * pYes + pNo * pNo;

  if (Math.abs(1 - pe) < 1e-9) {
    return {
      value: null,
      subjects: N,
      raters: k,
      note: 'All raters agreed uniformly across every subject (pe = 1).',
    };
  }

  const kappa = Number(((pBar - pe) / (1 - pe)).toFixed(4));
  return {
    value: kappa,
    subjects: N,
    raters: k,
    note: `Multi-provider Fleiss' Kappa over ${N} shared ground-truth defects across ${k} providers.`,
  };
}

export interface StatisticsInput {
  experimentId: string | 'all';
  cases: BenchmarkCase[];
  groundTruth: GroundTruthDefect[];
  runs: ReviewRun[];
  findings: NormalizedFinding[];
  decisions: EvaluationDecision[];
  providers: ProviderId[];
}

export function computeStatisticalReport(input: StatisticsInput): StatisticalAnalysisReport {
  const allCaseIds = input.cases.map((c) => c.case_id);
  const caseMap = new Map(input.cases.map((c) => [c.case_id, c]));

  // Select latest completed non-repeat run per (provider, case_id) as primary evaluation run
  const primaryRuns = new Map<string, ReviewRun>();
  const latestAnyRuns = new Map<string, ReviewRun>();
  const repeatRunsByProviderCase = new Map<string, ReviewRun[]>();

  const sortedRuns = [...input.runs].sort(
    (a, b) => new Date(a.started_at).getTime() - new Date(b.started_at).getTime()
  );

  for (const run of sortedRuns) {
    const key = `${run.provider}::${run.case_id}`;
    latestAnyRuns.set(key, run);
    if (run.status === 'completed') {
      if (run.run_kind !== 'intentional_repeat') {
        primaryRuns.set(key, run);
      } else {
        const list = repeatRunsByProviderCase.get(key) ?? [];
        list.push(run);
        repeatRunsByProviderCase.set(key, list);
      }
    }
  }

  // Determine shared cases completed by ALL active providers that have >= 1 completed run
  const activeProviders = input.providers.filter((p) =>
    allCaseIds.some((cid) => primaryRuns.has(`${p}::${cid}`))
  );

  const sharedCaseIds =
    activeProviders.length > 0
      ? allCaseIds.filter((cid) => activeProviders.every((p) => primaryRuns.has(`${p}::${cid}`)))
      : [];

  const findingsByRun = new Map<string, NormalizedFinding[]>();
  for (const f of input.findings) {
    const list = findingsByRun.get(f.run_id) ?? [];
    list.push(f);
    findingsByRun.set(f.run_id, list);
  }

  const decisionByFinding = new Map<string, EvaluationDecision>();
  for (const d of input.decisions) {
    decisionByFinding.set(d.finding_id, d);
  }

  const gtByCase = new Map<string, GroundTruthDefect[]>();
  for (const gt of input.groundTruth) {
    const list = gtByCase.get(gt.case_id) ?? [];
    list.push(gt);
    gtByCase.set(gt.case_id, list);
  }

  const perCaseMatrix: PerCaseProviderMetric[] = [];
  const providerSummaries: ProviderSummaryMetrics[] = [];

  // Track defect detection vector per provider on shared cases for Kappa
  const sharedGtDefects = sharedCaseIds.flatMap((cid) => gtByCase.get(cid) ?? []);
  const detectionVectors = new Map<ProviderId, boolean[]>();

  for (const provider of input.providers) {
    let totalTp = 0;
    let totalFp = 0;
    let totalFn = 0;
    let totalUnavailableFn = 0;
    let totalDuplicates = 0;
    let totalAmbiguous = 0;
    let totalDiscoveredValid = 0;
    let totalUnsupported = 0;

    let totalFindingsAll = 0;
    let totalGrounded = 0;
    let totalCodeEvidence = 0;
    let totalDeployEvidence = 0;
    let severityCorrect = 0;
    let localizationExact = 0;
    let matchedGtCount = 0;

    let completedCases = 0;
    const perCaseTriples: Array<{ tp: number; fp: number; fn: number }> = [];
    const casePrecisions: number[] = [];
    const caseRecalls: number[] = [];
    const caseF1s: number[] = [];

    const matchedGtSetForProvider = new Set<string>();

    for (const cid of allCaseIds) {
      const benchCase = caseMap.get(cid)!;
      const key = `${provider}::${cid}`;
      const primaryRun = primaryRuns.get(key);
      const latestRun = latestAnyRuns.get(key);
      const caseGts = gtByCase.get(cid) ?? [];

      if (!primaryRun) {
        perCaseMatrix.push({
          case_id: cid,
          case_title: benchCase.title,
          requires_deployment_context: benchCase.requires_deployment_context,
          provider,
          run_status: latestRun?.status ?? 'not_run',
          tp: 0,
          fp: 0,
          fn: 0,
          unavailable_context_fn: 0,
          duplicates: 0,
          ambiguous: 0,
          precision: null,
          recall: null,
          f1: null,
        });
        continue;
      }

      completedCases++;
      const runFindings = findingsByRun.get(primaryRun.run_id) ?? [];
      let caseTp = 0;
      let caseFp = 0;
      let caseDup = 0;
      let caseAmb = 0;
      const caseMatchedGts = new Set<string>();

      for (const f of runFindings) {
        totalFindingsAll++;
        if (f.evidence_type === 'code' || f.evidence_type === 'mixed') totalCodeEvidence++;
        if (f.evidence_type === 'deployment' || f.evidence_type === 'mixed') totalDeployEvidence++;

        const dec = decisionByFinding.get(f.finding_id);
        if (!dec) continue;
        if (dec.evidence_grounded) totalGrounded++;

        if (dec.classification === 'TP') {
          caseTp++;
          totalTp++;
          if (dec.matched_gt_id) {
            caseMatchedGts.add(dec.matched_gt_id);
            matchedGtSetForProvider.add(dec.matched_gt_id);
          }
          matchedGtCount++;
          if (dec.severity_match) severityCorrect++;
          if (dec.localization_exact) localizationExact++;
        } else if (dec.classification === 'DISCOVERED_VALID') {
          caseTp++;
          totalTp++;
          totalDiscoveredValid++;
        } else if (dec.classification === 'FP' || dec.classification === 'UNSUPPORTED') {
          caseFp++;
          totalFp++;
          if (dec.classification === 'UNSUPPORTED') totalUnsupported++;
        } else if (dec.classification === 'DUPLICATE') {
          caseDup++;
          totalDuplicates++;
        } else if (dec.classification === 'AMBIGUOUS') {
          caseAmb++;
          totalAmbiguous++;
        }
      }

      let caseFn = 0;
      let caseUnavailFn = 0;
      for (const gt of caseGts) {
        if (caseMatchedGts.has(gt.gt_id)) continue;
        if (gt.requires_deployment_context && !primaryRun.has_deployment_context) {
          caseUnavailFn++;
          totalUnavailableFn++;
        } else {
          caseFn++;
          totalFn++;
        }
      }

      const cPrec = safeRatio(caseTp, caseTp + caseFp).value;
      const cRec = safeRatio(caseTp, caseTp + caseFn).value;
      const cF1 = computeF1(caseTp, caseFp, caseFn).value;

      if (cPrec !== null) casePrecisions.push(cPrec);
      if (cRec !== null) caseRecalls.push(cRec);
      if (cF1 !== null) caseF1s.push(cF1);

      perCaseTriples.push({ tp: caseTp, fp: caseFp, fn: caseFn });

      perCaseMatrix.push({
        case_id: cid,
        case_title: benchCase.title,
        requires_deployment_context: benchCase.requires_deployment_context,
        provider,
        run_status: 'completed',
        tp: caseTp,
        fp: caseFp,
        fn: caseFn,
        unavailable_context_fn: caseUnavailFn,
        duplicates: caseDup,
        ambiguous: caseAmb,
        precision: cPrec,
        recall: cRec,
        f1: cF1,
      });
    }

    if (activeProviders.includes(provider)) {
      detectionVectors.set(
        provider,
        sharedGtDefects.map((gt) => matchedGtSetForProvider.has(gt.gt_id))
      );
    }

    // Repeatability Jaccard over intentional_repeat runs vs primary run
    let repeatJaccardSum = 0;
    let repeatPairs = 0;
    for (const cid of allCaseIds) {
      const key = `${provider}::${cid}`;
      const primary = primaryRuns.get(key);
      const repeats = repeatRunsByProviderCase.get(key) ?? [];
      if (!primary || repeats.length === 0) continue;

      const primaryGtSet = new Set(
        (findingsByRun.get(primary.run_id) ?? [])
          .map((f) => decisionByFinding.get(f.finding_id)?.matched_gt_id || `${f.file_path}:${f.line_start}`)
      );

      for (const rep of repeats) {
        const repGtSet = new Set(
          (findingsByRun.get(rep.run_id) ?? [])
            .map((f) => decisionByFinding.get(f.finding_id)?.matched_gt_id || `${f.file_path}:${f.line_start}`)
        );
        const union = new Set([...primaryGtSet, ...repGtSet]).size;
        let inter = 0;
        for (const x of primaryGtSet) if (repGtSet.has(x)) inter++;
        repeatJaccardSum += union === 0 ? 1 : inter / union;
        repeatPairs++;
      }
    }

    const avg = (arr: number[]) =>
      arr.length === 0 ? null : Number((arr.reduce((a, b) => a + b, 0) / arr.length).toFixed(4));

    providerSummaries.push({
      provider,
      completed_cases: completedCases,
      total_cases: allCaseIds.length,
      shared_case_ids: sharedCaseIds,
      tp: totalTp,
      fp: totalFp,
      fn: totalFn,
      unavailable_context_fn: totalUnavailableFn,
      duplicates: totalDuplicates,
      ambiguous: totalAmbiguous,
      discovered_valid: totalDiscoveredValid,
      unsupported: totalUnsupported,
      precision: safeRatio(totalTp, totalTp + totalFp),
      recall: safeRatio(totalTp, totalTp + totalFn),
      f1: computeF1(totalTp, totalFp, totalFn),
      false_positive_rate: safeRatio(totalFp, totalTp + totalFp),
      duplicate_rate: safeRatio(totalDuplicates, totalFindingsAll),
      evidence_grounding_rate: safeRatio(totalGrounded, totalFindingsAll),
      code_evidence_rate: safeRatio(totalCodeEvidence, totalFindingsAll),
      deployment_evidence_rate: safeRatio(totalDeployEvidence, totalFindingsAll),
      severity_accuracy: safeRatio(severityCorrect, matchedGtCount),
      localization_accuracy: safeRatio(localizationExact, matchedGtCount),
      completion_rate: safeRatio(completedCases, allCaseIds.length),
      macro_precision: avg(casePrecisions),
      macro_recall: avg(caseRecalls),
      macro_f1: avg(caseF1s),
      repeatability_jaccard:
        repeatPairs > 0
          ? {
              value: Number((repeatJaccardSum / repeatPairs).toFixed(4)),
              numerator: Number(repeatJaccardSum.toFixed(2)),
              denominator: repeatPairs,
            }
          : { value: null, numerator: 0, denominator: 0 },
      bootstrap_f1_ci: bootstrapConfidenceInterval(perCaseTriples, 'f1'),
      bootstrap_precision_ci: bootstrapConfidenceInterval(perCaseTriples, 'precision'),
      bootstrap_recall_ci: bootstrapConfidenceInterval(perCaseTriples, 'recall'),
    });
  }

  // Pairwise Cohen's Kappa
  const pairwiseAgreement: PairwiseAgreement[] = [];
  for (let i = 0; i < activeProviders.length; i++) {
    for (let j = i + 1; j < activeProviders.length; j++) {
      const a = activeProviders[i];
      const b = activeProviders[j];
      const vecA = detectionVectors.get(a) ?? [];
      const vecB = detectionVectors.get(b) ?? [];
      const res = computeCohensKappa(vecA, vecB);
      pairwiseAgreement.push({
        provider_a: a,
        provider_b: b,
        shared_defects: sharedGtDefects.length,
        observed_agreement: res.observed,
        cohens_kappa: res.kappa,
        interpretation: res.interpretation,
      });
    }
  }

  // Multi-provider Fleiss' Kappa
  const fleissMatrix: boolean[][] = sharedGtDefects.map((_, idx) =>
    activeProviders.map((p) => detectionVectors.get(p)?.[idx] ?? false)
  );
  const fleissKappa = computeFleissKappa(fleissMatrix);

  const sampleSizeWarning =
    sharedCaseIds.length < 15
      ? `Descriptive analysis only: shared-case intersection is n=${sharedCaseIds.length} cases (< 15). Confidence intervals are wide; do not interpret differences as statistically significant rankings.`
      : null;

  return {
    experiment_id: input.experimentId,
    generated_at: new Date().toISOString(),
    shared_case_ids: sharedCaseIds,
    all_case_ids: allCaseIds,
    sample_size_warning: sampleSizeWarning,
    providers: providerSummaries,
    per_case_matrix: perCaseMatrix,
    pairwise_agreement: pairwiseAgreement,
    fleiss_kappa: fleissKappa,
  };
}
