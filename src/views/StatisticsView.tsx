import React, { useEffect, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { AlertTriangle } from 'lucide-react';
import type { Experiment, StatisticalAnalysisReport } from '../shared/types';
import { apiRequest, fmtNum, fmtPct, providerLabel } from '../lib/api';

interface StatisticsViewProps {
  experiments: Experiment[];
  refreshKey: number;
}

export function StatisticsView({ experiments, refreshKey }: StatisticsViewProps) {
  const [selectedExp, setSelectedExp] = useState<string>(
    experiments[0]?.experiment_id || 'all'
  );
  const [report, setReport] = useState<StatisticalAnalysisReport | null>(null);

  useEffect(() => {
    let active = true;
    apiRequest<StatisticalAnalysisReport>(`/api/statistics?experiment_id=${selectedExp}`)
      .then((res) => {
        if (active) setReport(res);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [selectedExp, refreshKey]);

  if (!report) {
    return <div className="h-72 surface-panel animate-pulse" />;
  }

  const evidenceChartData = report.providers.map((p) => ({
    name: providerLabel(p.provider),
    CodeEvidence:
      p.code_evidence_rate.value !== null
        ? Number((p.code_evidence_rate.value * 100).toFixed(1))
        : 0,
    DeployEvidence:
      p.deployment_evidence_rate.value !== null
        ? Number((p.deployment_evidence_rate.value * 100).toFixed(1))
        : 0,
  }));

  return (
    <div className="space-y-7">
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-[#222222] pb-6">
        <div>
          <p className="font-mono text-[11px] tracking-[0.16em] uppercase text-[#D4FF00]">
            Quantitative Verification
          </p>
          <h1 className="mt-1 font-display text-4xl sm:text-5xl leading-none text-white">
            STATISTICAL ANALYSIS
          </h1>
          <p className="mt-2.5 text-sm text-[#A3A3A3] max-w-3xl">
            Micro & macro metrics, zero-denominator safety, 95% deterministic bootstrap confidence
            intervals, inter-reviewer Kappa agreement, and intentional-repeat consistency.
          </p>
        </div>

        <select
          value={selectedExp}
          onChange={(e) => setSelectedExp(e.target.value)}
          className="input-field px-3.5 py-2.5 text-xs"
        >
          <option value="all">All Experiments</option>
          {experiments.map((exp) => (
            <option key={exp.experiment_id} value={exp.experiment_id}>
              {exp.name}
            </option>
          ))}
        </select>
      </div>

      {report.sample_size_warning && (
        <div className="flex items-start gap-3 border border-[#3A3500] bg-[#121100] px-5 py-4 text-xs text-[#E5E5E5]">
          <AlertTriangle className="w-4 h-4 text-[#D4FF00] shrink-0 mt-0.5" />
          <div>
            <span className="font-mono uppercase tracking-wider text-[#D4FF00] font-semibold">
              Descriptive Measurement vs. Statistical Significance:{' '}
            </span>
            {report.sample_size_warning}
          </div>
        </div>
      )}

      {/* Full Quantitative Table */}
      <div className="surface-panel overflow-hidden">
        <div className="px-5 py-4 border-b border-[#222222]">
          <h2 className="font-display text-xl text-white">
            COMPREHENSIVE EVALUATION METRICS (MICRO & MACRO)
          </h2>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs border-collapse">
            <thead>
              <tr className="border-b border-[#262626] font-mono text-[10px] uppercase tracking-wider text-[#8A8A8A] bg-[#080808]">
                <th className="py-3 px-4 font-medium">Provider</th>
                <th className="py-3 px-2 text-right font-medium">TP / FP / FN</th>
                <th className="py-3 px-2 text-right font-medium">Unavail. Ctx FN</th>
                <th className="py-3 px-2 text-right font-medium">Micro F1</th>
                <th className="py-3 px-2 text-right font-medium">Macro F1</th>
                <th className="py-3 px-2 text-right font-medium">FPR</th>
                <th className="py-3 px-2 text-right font-medium">Sev. Acc</th>
                <th className="py-3 px-2 text-right font-medium">Loc. Exact</th>
                <th className="py-3 px-4 text-right font-medium">Repeatability</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#1E1E1E] font-mono tabular-nums">
              {report.providers.map((p) => (
                <tr key={p.provider} className="hover:bg-[#141414]">
                  <td className="py-3.5 px-4 font-sans font-semibold text-white">
                    {providerLabel(p.provider)}
                  </td>
                  <td className="py-3.5 px-2 text-right text-[#E5E5E5]">
                    {p.tp} / {p.fp} / {p.fn}
                  </td>
                  <td className="py-3.5 px-2 text-right text-white">
                    {p.unavailable_context_fn}
                  </td>
                  <td className="py-3.5 px-2 text-right font-bold text-[#D4FF00]">
                    {fmtPct(p.f1.value)}
                  </td>
                  <td className="py-3.5 px-2 text-right text-[#D4D4D4]">
                    {fmtPct(p.macro_f1)}
                  </td>
                  <td className="py-3.5 px-2 text-right text-[#D4D4D4]">
                    {fmtPct(p.false_positive_rate.value)}
                  </td>
                  <td className="py-3.5 px-2 text-right text-[#D4D4D4]">
                    {fmtPct(p.severity_accuracy.value)}
                  </td>
                  <td className="py-3.5 px-2 text-right text-[#D4D4D4]">
                    {fmtPct(p.localization_accuracy.value)}
                  </td>
                  <td className="py-3.5 px-4 text-right text-[#D4D4D4]">
                    {p.repeatability_jaccard.value !== null
                      ? `${fmtNum(p.repeatability_jaccard.value, 2)} (n=${p.repeatability_jaccard.denominator})`
                      : 'N/A (0 repeats)'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Bootstrap Confidence Intervals + Evidence Grounding Chart */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
        <div className="lg:col-span-7 surface-panel p-6 space-y-4">
          <div>
            <h2 className="font-display text-xl text-white">
              95% BOOTSTRAP CONFIDENCE INTERVALS (1,000 RESAMPLES)
            </h2>
            <p className="text-xs text-[#8A8A8A] mt-1">
              Intervals reflect case-level resampling uncertainty. Overlapping intervals indicate
              insufficient statistical evidence to separate providers.
            </p>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs border-collapse">
              <thead>
                <tr className="border-b border-[#262626] font-mono text-[10px] uppercase tracking-wider text-[#8A8A8A]">
                  <th className="py-2.5 pr-3 font-medium">Provider</th>
                  <th className="py-2.5 px-2 text-right font-medium">Cases (n)</th>
                  <th className="py-2.5 px-2 text-right font-medium">Precision 95% CI</th>
                  <th className="py-2.5 px-2 text-right font-medium">Recall 95% CI</th>
                  <th className="py-2.5 pl-2 text-right font-medium">F1 95% CI</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#1E1E1E] font-mono tabular-nums">
                {report.providers.map((p) => (
                  <tr key={p.provider}>
                    <td className="py-3 pr-3 font-sans font-semibold text-white">
                      {providerLabel(p.provider)}
                    </td>
                    <td className="py-3 px-2 text-right text-[#8A8A8A]">
                      {p.bootstrap_f1_ci.samples}
                    </td>
                    <td className="py-3 px-2 text-right text-[#D4D4D4]">
                      [{fmtPct(p.bootstrap_precision_ci.lower)},{' '}
                      {fmtPct(p.bootstrap_precision_ci.upper)}]
                    </td>
                    <td className="py-3 px-2 text-right text-[#D4D4D4]">
                      [{fmtPct(p.bootstrap_recall_ci.lower)}, {fmtPct(p.bootstrap_recall_ci.upper)}]
                    </td>
                    <td className="py-3 pl-2 text-right text-[#D4FF00] font-semibold">
                      [{fmtPct(p.bootstrap_f1_ci.lower)}, {fmtPct(p.bootstrap_f1_ci.upper)}]
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        <div className="lg:col-span-5 surface-panel p-6 flex flex-col">
          <h2 className="font-display text-xl text-white">EVIDENCE COVERAGE: CODE VS. DEPLOY</h2>
          <p className="text-xs text-[#8A8A8A] mt-1 mb-4">
            Percentage of findings substantiated with verifiable code or infrastructure artifacts
          </p>
          <div className="flex items-center gap-5 font-mono text-[11px] text-[#A3A3A3] mb-3">
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 bg-white" /> CODE
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 bg-[#D4FF00]" /> DEPLOYMENT
            </span>
          </div>
          <div className="h-56 w-full mt-auto">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart
                data={evidenceChartData}
                barGap={6}
                margin={{ top: 8, right: 8, left: -18, bottom: 0 }}
              >
                <CartesianGrid strokeDasharray="2 2" stroke="#222222" vertical={false} />
                <XAxis
                  dataKey="name"
                  tick={{ fill: '#D4D4D4', fontSize: 11, fontFamily: 'JetBrains Mono' }}
                  axisLine={{ stroke: '#333333' }}
                  tickLine={false}
                />
                <YAxis
                  domain={[0, 100]}
                  tick={{ fill: '#737373', fontSize: 11, fontFamily: 'JetBrains Mono' }}
                  axisLine={false}
                  tickLine={false}
                  unit="%"
                />
                <Tooltip
                  cursor={{ fill: 'rgba(212, 255, 0, 0.05)' }}
                  contentStyle={{
                    backgroundColor: '#050505',
                    border: '1px solid #D4FF00',
                    borderRadius: '0px',
                    fontSize: '12px',
                    fontFamily: 'JetBrains Mono',
                    color: '#FFFFFF',
                  }}
                />
                <Bar
                  dataKey="CodeEvidence"
                  name="Code Evidence"
                  fill="#FFFFFF"
                  radius={[0, 0, 0, 0]}
                  maxBarSize={24}
                />
                <Bar
                  dataKey="DeployEvidence"
                  name="Deployment Evidence"
                  fill="#D4FF00"
                  radius={[0, 0, 0, 0]}
                  maxBarSize={24}
                />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>

      {/* Inter-Reviewer Agreement */}
      <div className="surface-panel p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="font-display text-xl text-white">
              INTER-REVIEWER AGREEMENT (SHARED CASES ONLY)
            </h2>
            <p className="text-xs text-[#8A8A8A] mt-0.5">{report.fleiss_kappa.note}</p>
          </div>
          <div className="text-xs font-mono tabular-nums text-[#E5E5E5]">
            FLEISS&apos; KAPPA:{' '}
            <span className="font-bold text-[#D4FF00]">{fmtNum(report.fleiss_kappa.value, 3)}</span>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs border-collapse">
            <thead>
              <tr className="border-b border-[#262626] font-mono text-[10px] uppercase tracking-wider text-[#8A8A8A]">
                <th className="py-2.5 pr-4 font-medium">Provider Pair</th>
                <th className="py-2.5 px-3 text-right font-medium">Shared GT Defects</th>
                <th className="py-2.5 px-3 text-right font-medium">Observed Agreement</th>
                <th className="py-2.5 px-3 text-right font-medium">Cohen&apos;s Kappa (κ)</th>
                <th className="py-2.5 pl-3 font-medium">Landis-Koch Band</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#1E1E1E] font-mono tabular-nums">
              {report.pairwise_agreement.map((pair) => (
                <tr key={`${pair.provider_a}-${pair.provider_b}`}>
                  <td className="py-3 pr-4 font-sans font-semibold text-white">
                    {providerLabel(pair.provider_a)} vs {providerLabel(pair.provider_b)}
                  </td>
                  <td className="py-3 px-3 text-right text-[#A3A3A3]">{pair.shared_defects}</td>
                  <td className="py-3 px-3 text-right text-[#D4D4D4]">
                    {fmtPct(pair.observed_agreement)}
                  </td>
                  <td className="py-3 px-3 text-right font-bold text-[#D4FF00]">
                    {fmtNum(pair.cohens_kappa, 3)}
                  </td>
                  <td className="py-3 pl-3 font-sans text-[#A3A3A3]">{pair.interpretation}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
