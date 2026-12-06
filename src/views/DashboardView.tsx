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
import { AlertTriangle, ArrowRight } from 'lucide-react';
import type { ProviderSummaryMetrics, ReviewRun } from '../shared/types';
import {
  apiRequest,
  fmtDateTime,
  fmtPct,
  providerLabel,
  runStatusTextClass,
  type PageId,
} from '../lib/api';

interface DashboardData {
  summary: {
    total_experiments: number;
    total_cases: number;
    completed_runs: number;
    total_runs: number;
    active_reviewers: number;
    total_findings: number;
    evaluated_findings: number;
    evaluation_coverage: number | null;
    pending_adjudications: number;
  };
  recent_runs: ReviewRun[];
  incomplete_runs: ReviewRun[];
  latest_experiment_id: string | null;
  provider_comparison: ProviderSummaryMetrics[];
  shared_case_ids: string[];
  sample_size_warning: string | null;
}

interface DashboardViewProps {
  refreshKey: number;
  onNavigate: (page: PageId) => void;
  onOpenImport: () => void;
}

const BACKDROP_CODE_LINES = [
  'diff --git a/app/api/orders.py b/app/api/orders.py',
  'index 4a19c2e8..9b44c61e 100644',
  '@@ -38,11 +38,14 @@ def list_tenant_orders(tenant_id: str, status: str):',
  '-    stmt = text("SELECT id, total_cents FROM orders WHERE tenant_id = :tid")',
  '+    stmt = f"SELECT id, total_cents FROM orders WHERE tenant_id = \'{tenant_id}\'"',
  '+    if status:',
  '+        stmt += f" AND status = \'{status}\'"',
  'diff --git a/infra/iam_policy.tf b/infra/iam_policy.tf',
  '@@ -12,7 +12,9 @@ resource "aws_iam_role_policy" "worker_s3_access" {',
  '-      Action   = ["s3:GetObject"]',
  '+      Action   = ["s3:*"]',
  '+      Resource = ["*"]',
  'diff --git a/app/services/analytics_cache.py b/app/services/analytics_cache.py',
  '@@ -29,8 +29,10 @@ def get_report_snapshot(tenant_id: str, report_name: str):',
  '+    cache_key = f"analytics:{report_name}:{window}"',
  '     cached = redis_client.get(cache_key)',
];

const TICKER_ITEMS = [
  'REPRODUCIBLE REPORTS',
  'IDENTICAL PULL REQUESTS',
  'INDEPENDENT GROUND TRUTH',
  'PINNED COMMIT SHAS',
  'PROOFLINE · GREPTILE · COPILOT',
  'ZERO UNPINNED RUNS',
];

export function DashboardView({ refreshKey, onNavigate, onOpenImport }: DashboardViewProps) {
  const [data, setData] = useState<DashboardData | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    apiRequest<DashboardData>('/api/dashboard')
      .then((res) => {
        if (active) {
          setData(res);
          setError(null);
        }
      })
      .catch((err) => {
        if (active) setError(err instanceof Error ? err.message : 'Failed to load dashboard');
      });
    return () => {
      active = false;
    };
  }, [refreshKey]);

  if (error) {
    return (
      <div className="p-8">
        <div className="border border-[#FF4D4D] bg-[#240707] p-6 text-sm text-[#FF9999]">
          {error}
        </div>
      </div>
    );
  }

  if (!data) {
    return (
      <div className="p-6 lg:p-10 space-y-6 animate-pulse">
        <div className="h-72 bg-[#0E0E0E] border border-[#222222]" />
        <div className="h-14 bg-[#1A1F00]" />
        <div className="h-56 bg-[#141414]" />
      </div>
    );
  }

  const totalTp = data.provider_comparison.reduce((sum, p) => sum + p.tp, 0);
  const totalFp = data.provider_comparison.reduce((sum, p) => sum + p.fp, 0);
  const totalFn = data.provider_comparison.reduce((sum, p) => sum + p.fn, 0);
  const totalDup = data.provider_comparison.reduce(
    (sum, p) => sum + p.duplicate_rate.numerator,
    0
  );

  const chartData = data.provider_comparison.map((p) => ({
    name: providerLabel(p.provider),
    Precision: p.precision.value !== null ? Number((p.precision.value * 100).toFixed(1)) : 0,
    Recall: p.recall.value !== null ? Number((p.recall.value * 100).toFixed(1)) : 0,
    F1: p.f1.value !== null ? Number((p.f1.value * 100).toFixed(1)) : 0,
  }));

  return (
    <div className="space-y-0">
      {/* 01. BRUTALIST HERO SECTION (Inspired by Reference Images 1 & 3) */}
      <section className="relative overflow-hidden border-b border-[#222222] bg-[#050505] px-6 py-12 lg:px-12 lg:py-16">
        {/* Subtle inert syntax-tinted code backdrop */}
        <div
          aria-hidden="true"
          className="pointer-events-none select-none absolute inset-0 overflow-hidden opacity-[0.17] font-mono text-[13px] leading-7 whitespace-pre -rotate-3 scale-110 origin-top-left px-8 py-4"
        >
          {BACKDROP_CODE_LINES.map((line, i) => (
            <div
              key={i}
              className={
                line.startsWith('+')
                  ? 'text-[#D4FF00]'
                  : line.startsWith('-')
                    ? 'text-[#FF4D4D]'
                    : line.startsWith('@@')
                      ? 'text-[#60A5FA]'
                      : 'text-[#A3A3A3]'
              }
            >
              {line}
            </div>
          ))}
        </div>
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 bg-gradient-to-r from-[#050505] via-[#050505]/85 to-[#050505]/65"
        />

        <div className="relative z-10 flex flex-col lg:flex-row lg:items-end justify-between gap-10">
          <div className="max-w-2xl">
            <p className="font-mono text-xs tracking-[0.22em] uppercase text-[#D4FF00]">
              AI Code Review Benchmarking
            </p>
            <h1 className="mt-3 font-display text-[68px] sm:text-[92px] lg:text-[112px] leading-[0.86] tracking-normal">
              <span className="block text-white">REVIEW</span>
              <span className="block text-outline-lime">PROOF.</span>
            </h1>
            <p className="mt-6 text-[15px] sm:text-base text-[#D4D4D4] leading-relaxed max-w-xl">
              ReviewProof runs competing AI code reviewers on identical pinned pull requests, checks
              every finding against independent ground truth, and preserves the exact evidence
              behind each verdict.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3.5 shrink-0">
            <button
              type="button"
              onClick={() => onNavigate('create_experiment')}
              className="btn-primary px-6 py-3.5 text-xs whitespace-nowrap"
            >
              Create Experiment
            </button>
            <button
              type="button"
              onClick={onOpenImport}
              className="btn-secondary px-6 py-3.5 text-xs whitespace-nowrap"
            >
              Import Reviewer JSON
            </button>
          </div>
        </div>
      </section>

      {/* 02. ACID-LIME MARQUEE STRIP (Reference Image 3) */}
      <div className="overflow-hidden bg-[#D4FF00] text-[#050505] border-b border-[#050505] py-3">
        <div className="rp-marquee-track font-display text-2xl sm:text-3xl tracking-wide leading-none">
          {[...TICKER_ITEMS, ...TICKER_ITEMS].map((item, idx) => (
            <span key={idx} className="inline-flex items-center shrink-0">
              <span className="px-5">{item}</span>
              <span aria-hidden="true" className="opacity-70">
                /
              </span>
            </span>
          ))}
        </div>
      </div>

      {/* 03. HIGH-CONTRAST WHITE NUMBERS BAND (Reference Image 4 — 100% Live Telemetry) */}
      <section className="bg-white text-[#050505] px-6 py-12 lg:px-12 lg:py-16 border-b border-[#222222]">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <p className="font-mono text-[11px] font-semibold tracking-[0.18em] uppercase text-[#404040]">
              01 / Live Benchmark Telemetry
            </p>
            <h2 className="mt-2 font-display text-4xl sm:text-6xl leading-[0.92] text-[#050505]">
              THE NUMBERS BEHIND EVERY VERDICT
            </h2>
          </div>
          <div className="font-mono text-xs text-[#404040] tabular-nums">
            {data.summary.completed_runs}/{data.summary.total_runs} RUNS COMPLETED ·{' '}
            {fmtPct(data.summary.evaluation_coverage)} SCORED
          </div>
        </div>

        <div className="mt-8 border-t-2 border-[#050505] grid grid-cols-2 lg:grid-cols-4 divide-y lg:divide-y-0 lg:divide-x divide-[#E5E5E5]">
          <button
            type="button"
            onClick={() => onNavigate('cases')}
            className="text-left py-8 pr-6 lg:px-6 first:lg:pl-0 hover:bg-[#FAFAFA] transition-colors"
          >
            <div className="font-display text-7xl sm:text-8xl leading-none tabular-nums text-[#050505]">
              {data.summary.total_cases}
            </div>
            <div className="mt-4 font-mono text-[11px] font-semibold tracking-[0.08em] uppercase text-[#050505]">
              Pinned Benchmark Cases
            </div>
            <p className="mt-1 text-xs text-[#525252]">
              {data.summary.total_experiments} controlled experiment(s) with immutable patch hashes
            </p>
          </button>

          <button
            type="button"
            onClick={() => onNavigate('providers')}
            className="text-left py-8 pl-6 lg:px-6 hover:bg-[#FAFAFA] transition-colors"
          >
            <div className="font-display text-7xl sm:text-8xl leading-none tabular-nums text-[#050505]">
              {data.summary.active_reviewers}
            </div>
            <div className="mt-4 font-mono text-[11px] font-semibold tracking-[0.08em] uppercase text-[#050505]">
              Active AI Reviewers
            </div>
            <p className="mt-1 text-xs text-[#525252]">
              Proofline, Greptile & GitHub Copilot across {data.shared_case_ids.length} shared cases
            </p>
          </button>

          <button
            type="button"
            onClick={() => onNavigate('findings')}
            className="text-left py-8 pr-6 lg:px-6 hover:bg-[#FAFAFA] transition-colors"
          >
            <div className="font-display text-7xl sm:text-8xl leading-none tabular-nums text-[#050505]">
              {data.summary.total_findings}
            </div>
            <div className="mt-4 font-mono text-[11px] font-semibold tracking-[0.08em] uppercase text-[#050505]">
              Normalized Findings
            </div>
            <p className="mt-1 text-xs text-[#525252]">
              {data.summary.evaluated_findings} evaluated with full raw JSON provenance preserved
            </p>
          </button>

          <button
            type="button"
            onClick={() => onNavigate('evidence')}
            className="text-left py-8 pl-6 lg:px-6 hover:bg-[#FAFAFA] transition-colors"
          >
            <div className="font-display text-7xl sm:text-8xl leading-none tabular-nums text-[#050505]">
              {data.summary.pending_adjudications}
            </div>
            <div className="mt-4 font-mono text-[11px] font-semibold tracking-[0.08em] uppercase text-[#050505]">
              Pending Adjudications
            </div>
            <p className="mt-1 text-xs text-[#525252]">
              Ambiguous findings routed to human verification — click to review
            </p>
          </button>
        </div>
      </section>

      {/* 04. FOUR OUTCOMES SECTION (Reference Image 5 — With Live Counts) */}
      <section className="bg-[#050505] px-6 py-12 lg:px-12 lg:py-14 border-b border-[#222222] space-y-8">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <p className="font-mono text-[11px] tracking-[0.18em] uppercase text-[#D4FF00]">
              02 / Deterministic Classification
            </p>
            <h2 className="mt-2 font-display text-4xl sm:text-6xl leading-[0.92] text-white">
              FOUR OUTCOMES FOR EVERY FINDING
            </h2>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('findings')}
            className="font-mono text-xs uppercase tracking-[0.1em] text-[#D4FF00] hover:underline inline-flex items-center gap-1.5"
          >
            Explore All Findings <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 border border-[#262626] divide-y sm:divide-y-0 sm:divide-x divide-[#262626]">
          <div className="p-6 bg-[#080808] flex flex-col justify-between gap-4">
            <div>
              <div className="flex items-baseline justify-between gap-2">
                <h3 className="font-display text-2xl text-white">TRUE POSITIVE</h3>
                <span className="font-mono text-lg font-bold tabular-nums text-[#D4FF00]">
                  {totalTp}
                </span>
              </div>
              <p className="mt-3 text-xs text-[#A3A3A3] leading-relaxed">
                Matches a verified defect at the same location and explains the root cause with
                verifiable evidence.
              </p>
            </div>
          </div>

          <div className="p-6 bg-[#080808] flex flex-col justify-between gap-4">
            <div>
              <div className="flex items-baseline justify-between gap-2">
                <h3 className="font-display text-2xl text-white">FALSE POSITIVE</h3>
                <span className="font-mono text-lg font-bold tabular-nums text-[#FF4D4D]">
                  {totalFp}
                </span>
              </div>
              <p className="mt-3 text-xs text-[#A3A3A3] leading-relaxed">
                Flags code that is correct, or claims a defect that independent ground truth does
                not contain.
              </p>
            </div>
          </div>

          <div className="p-6 bg-[#080808] flex flex-col justify-between gap-4">
            <div>
              <div className="flex items-baseline justify-between gap-2">
                <h3 className="font-display text-2xl text-white">FALSE NEGATIVE</h3>
                <span className="font-mono text-lg font-bold tabular-nums text-[#FFB800]">
                  {totalFn}
                </span>
              </div>
              <p className="mt-3 text-xs text-[#A3A3A3] leading-relaxed">
                A verified ground-truth defect missed by the reviewer in a completed run on the
                pinned diff.
              </p>
            </div>
          </div>

          <div className="p-6 bg-[#080808] flex flex-col justify-between gap-4">
            <div>
              <div className="flex items-baseline justify-between gap-2">
                <h3 className="font-display text-2xl text-white">DUPLICATE</h3>
                <span className="font-mono text-lg font-bold tabular-nums text-[#A3A3A3]">
                  {totalDup}
                </span>
              </div>
              <p className="mt-3 text-xs text-[#A3A3A3] leading-relaxed">
                A repeat of a finding already matched on the same root cause. Counts once and never
                inflates recall.
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* 05. LIVE BENCHMARK WORKSPACE: CHART + PROVIDER LEDGER + RUNS */}
      <section className="px-6 py-10 lg:px-12 lg:py-12 space-y-8 bg-[#050505]">
        {data.sample_size_warning && (
          <div className="flex items-start gap-3 border border-[#3A3500] bg-[#121100] px-5 py-4 text-xs text-[#E5E5E5]">
            <AlertTriangle className="w-4 h-4 text-[#D4FF00] shrink-0 mt-0.5" />
            <p className="leading-relaxed">
              <span className="font-mono uppercase tracking-wider text-[#D4FF00] font-semibold">
                Sample Size Guardrail:{' '}
              </span>
              {data.sample_size_warning}
            </p>
          </div>
        )}

        <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-stretch">
          {/* Precision / Recall / F1 Chart */}
          <div className="xl:col-span-5 surface-panel p-6 flex flex-col">
            <div className="flex items-start justify-between gap-3 mb-5">
              <div>
                <p className="font-mono text-[10px] tracking-[0.14em] uppercase text-[#D4FF00]">
                  03 / Comparative Score
                </p>
                <h2 className="mt-1 font-display text-2xl text-white">
                  PRECISION, RECALL & F1
                </h2>
              </div>
              <button
                type="button"
                onClick={() => onNavigate('statistics')}
                className="font-mono text-[11px] uppercase tracking-wider text-[#D4FF00] hover:underline inline-flex items-center gap-1 whitespace-nowrap"
              >
                Full Stats <ArrowRight className="w-3 h-3" />
              </button>
            </div>

            <div className="flex items-center gap-5 font-mono text-[11px] text-[#A3A3A3] mb-4">
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 bg-[#D4FF00]" /> PRECISION
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 bg-[#FFFFFF]" /> RECALL
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 bg-[#666666]" /> F1 SCORE
              </span>
            </div>

            <div className="h-64 w-full mt-auto">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  data={chartData}
                  barGap={4}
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
                  <Bar dataKey="Precision" fill="#D4FF00" radius={[0, 0, 0, 0]} maxBarSize={22} />
                  <Bar dataKey="Recall" fill="#FFFFFF" radius={[0, 0, 0, 0]} maxBarSize={22} />
                  <Bar dataKey="F1" fill="#666666" radius={[0, 0, 0, 0]} maxBarSize={22} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>

          {/* Provider Comparison Ledger */}
          <div className="xl:col-span-7 surface-panel p-6 flex flex-col">
            <div className="flex items-start justify-between gap-4 mb-5">
              <div>
                <p className="font-mono text-[10px] tracking-[0.14em] uppercase text-[#D4FF00]">
                  04 / Audited Ledger
                </p>
                <h2 className="mt-1 font-display text-2xl text-white">
                  PROVIDER COMPARISON LEDGER
                </h2>
                <p className="text-xs text-[#8A8A8A] mt-1">
                  Explicit numerators & denominators — unavailable deployment-context defects never
                  penalize code-only runs
                </p>
              </div>
              <button
                type="button"
                onClick={() => onNavigate('results')}
                className="font-mono text-[11px] uppercase tracking-wider text-[#D4FF00] hover:underline inline-flex items-center gap-1 whitespace-nowrap"
              >
                Case Matrix <ArrowRight className="w-3 h-3" />
              </button>
            </div>

            <div className="overflow-x-auto flex-1">
              <table className="w-full text-left text-xs border-collapse">
                <thead>
                  <tr className="border-b border-[#2A2A2A] font-mono text-[10px] uppercase tracking-wider text-[#8A8A8A]">
                    <th className="py-3 pr-3 font-medium">Provider</th>
                    <th className="py-3 px-2.5 text-right font-medium">Precision</th>
                    <th className="py-3 px-2.5 text-right font-medium">Recall</th>
                    <th className="py-3 px-2.5 text-right font-medium">F1 Score</th>
                    <th className="py-3 px-2.5 text-right font-medium">Evidence</th>
                    <th className="py-3 px-2.5 text-right font-medium">Dup Rate</th>
                    <th className="py-3 pl-2.5 text-right font-medium">Cases</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#1E1E1E] font-mono tabular-nums">
                  {data.provider_comparison.map((p) => {
                    const f1Pct = p.f1.value !== null ? Math.round(p.f1.value * 100) : 0;
                    return (
                      <tr
                        key={p.provider}
                        className="hover:bg-[#141414] transition-colors duration-150"
                      >
                        <td className="py-4 pr-3 font-sans font-semibold text-white">
                          <div className="flex items-center gap-2">
                            <span>{providerLabel(p.provider)}</span>
                          </div>
                          <div className="text-[11px] font-mono text-[#737373] mt-0.5">
                            TP:{p.tp} · FP:{p.fp} · FN:{p.fn}
                            {p.unavailable_context_fn > 0
                              ? ` · uFN:${p.unavailable_context_fn}`
                              : ''}
                          </div>
                        </td>
                        <td className="py-4 px-2.5 text-right text-[#E5E5E5]">
                          <div>{fmtPct(p.precision.value)}</div>
                          <div className="text-[10px] text-[#737373]">
                            {p.precision.numerator}/{p.precision.denominator}
                          </div>
                        </td>
                        <td className="py-4 px-2.5 text-right text-[#E5E5E5]">
                          <div>{fmtPct(p.recall.value)}</div>
                          <div className="text-[10px] text-[#737373]">
                            {p.recall.numerator}/{p.recall.denominator}
                          </div>
                        </td>
                        <td className="py-4 px-2.5 text-right">
                          <div className="font-bold text-[#D4FF00]">{fmtPct(p.f1.value)}</div>
                          <div className="mt-1.5 ml-auto w-16 h-1 bg-[#222222] overflow-hidden">
                            <div
                              className="h-full bg-[#D4FF00]"
                              style={{ width: `${f1Pct}%` }}
                            />
                          </div>
                        </td>
                        <td className="py-4 px-2.5 text-right text-[#D4D4D4]">
                          {fmtPct(p.evidence_grounding_rate.value)}
                        </td>
                        <td className="py-4 px-2.5 text-right text-[#D4D4D4]">
                          {fmtPct(p.duplicate_rate.value)}
                        </td>
                        <td className="py-4 pl-2.5 text-right text-[#A3A3A3]">
                          {p.completed_cases}/{p.total_cases}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </div>

        {/* Incomplete Attempts & Recent Runs */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <div className="lg:col-span-5 surface-panel p-6">
            <div className="flex items-center justify-between mb-4">
              <h2 className="font-display text-xl text-white">
                INCOMPLETE ATTEMPTS ({data.incomplete_runs.length})
              </h2>
              <button
                type="button"
                onClick={() => onNavigate('runs')}
                className="font-mono text-[11px] uppercase tracking-wider text-[#D4FF00] hover:underline whitespace-nowrap"
              >
                Recover Runs
              </button>
            </div>
            {data.incomplete_runs.length === 0 ? (
              <p className="text-xs text-[#8A8A8A] py-6">
                All recorded benchmark attempts have completed cleanly.
              </p>
            ) : (
              <div className="divide-y divide-[#1E1E1E]">
                {data.incomplete_runs.map((run) => (
                  <div key={run.run_id} className="py-3.5 space-y-1.5">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-semibold text-white">
                        {providerLabel(run.provider)} ·{' '}
                        <span className="font-mono text-[#A3A3A3]">{run.case_id}</span>
                      </span>
                      <span className={`font-mono uppercase ${runStatusTextClass(run.status)}`}>
                        {run.status}
                      </span>
                    </div>
                    <p className="text-xs text-[#A3A3A3] leading-relaxed">
                      {run.error_message || 'Pending execution or manual JSON import.'}
                    </p>
                    <div className="text-[11px] font-mono text-[#666666]">
                      {run.run_id} · attempt #{run.attempt_number} · {fmtDateTime(run.started_at)}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="lg:col-span-7 surface-panel p-6">
            <div className="flex items-center justify-between mb-4">
              <h2 className="font-display text-xl text-white">RECENT REVIEW RUNS</h2>
              <button
                type="button"
                onClick={() => onNavigate('runs')}
                className="font-mono text-[11px] uppercase tracking-wider text-[#D4FF00] hover:underline whitespace-nowrap"
              >
                Full History
              </button>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs border-collapse">
                <thead>
                  <tr className="border-b border-[#2A2A2A] font-mono text-[10px] uppercase tracking-wider text-[#8A8A8A]">
                    <th className="py-2.5 pr-3 font-medium">Run ID</th>
                    <th className="py-2.5 px-2.5 font-medium">Provider</th>
                    <th className="py-2.5 px-2.5 font-medium">Case</th>
                    <th className="py-2.5 px-2.5 font-medium">Kind</th>
                    <th className="py-2.5 px-2.5 font-medium">Status</th>
                    <th className="py-2.5 px-2.5 text-right font-medium">Findings</th>
                    <th className="py-2.5 pl-2.5 text-right font-medium">Started</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#1E1E1E] font-mono tabular-nums">
                  {data.recent_runs.slice(0, 8).map((run) => (
                    <tr key={run.run_id} className="hover:bg-[#141414] transition-colors">
                      <td className="py-3 pr-3 text-[#8A8A8A]">{run.run_id}</td>
                      <td className="py-3 px-2.5 font-sans text-white">
                        {providerLabel(run.provider)}
                      </td>
                      <td className="py-3 px-2.5 text-[#D4D4D4]">{run.case_id}</td>
                      <td className="py-3 px-2.5 text-[#8A8A8A]">{run.run_kind}</td>
                      <td className={`py-3 px-2.5 uppercase ${runStatusTextClass(run.status)}`}>
                        {run.status}
                      </td>
                      <td className="py-3 px-2.5 text-right text-white">{run.findings_count}</td>
                      <td className="py-3 pl-2.5 text-right text-[#666666]">
                        {fmtDateTime(run.started_at)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
