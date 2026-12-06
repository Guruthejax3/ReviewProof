import React, { useEffect, useState } from 'react';
import { ExternalLink, Play, Upload } from 'lucide-react';
import type {
  BenchmarkCase,
  Experiment,
  ProviderCapability,
  ProviderId,
  StatisticalAnalysisReport,
} from '../shared/types';
import {
  apiRequest,
  fmtPct,
  providerLabel,
  runStatusTextClass,
} from '../lib/api';

interface ProvidersViewProps {
  experiments: Experiment[];
  cases: BenchmarkCase[];
  token: string | null;
  onRequireAuth: () => void;
  onOpenImport: (provider: ProviderId) => void;
  onRefresh: () => void;
}

export function ProvidersView({
  experiments,
  cases,
  token,
  onRequireAuth,
  onOpenImport,
  onRefresh,
}: ProvidersViewProps) {
  const [providers, setProviders] = useState<ProviderCapability[]>([]);
  const [execExpId, setExecExpId] = useState(experiments[0]?.experiment_id || '');
  const [execCaseId, setExecCaseId] = useState(cases[0]?.case_id || 'case-01');
  const [execFeedback, setExecFeedback] = useState<string | null>(null);
  const [busyProvider, setBusyProvider] = useState<ProviderId | null>(null);

  useEffect(() => {
    apiRequest<{ providers: ProviderCapability[] }>('/api/providers')
      .then((res) => setProviders(res.providers))
      .catch(() => {});
  }, []);

  async function handleLiveExecute(provider: ProviderId) {
    if (!token) {
      onRequireAuth();
      return;
    }
    const targetExp = execExpId || experiments[0]?.experiment_id;
    if (!targetExp) return;

    setBusyProvider(provider);
    setExecFeedback(null);
    try {
      const res = await apiRequest<{
        ok: boolean;
        run_id: string;
        status: string;
        error_message?: string;
      }>('/api/runs/execute', {
        method: 'POST',
        token,
        body: {
          experiment_id: targetExp,
          case_id: execCaseId,
          provider,
        },
      });
      setExecFeedback(
        res.ok
          ? `Live run ${res.run_id} completed for ${providerLabel(provider)}.`
          : `Run ${res.run_id} recorded (${res.status}): ${res.error_message}`
      );
      onRefresh();
    } catch (err) {
      setExecFeedback(err instanceof Error ? err.message : 'Execution failed');
      onRefresh();
    } finally {
      setBusyProvider(null);
    }
  }

  return (
    <div className="space-y-7">
      <div className="border-b border-[#222222] pb-6">
        <p className="font-mono text-[11px] tracking-[0.16em] uppercase text-[#D4FF00]">
          Adapter Registry
        </p>
        <h1 className="mt-1 font-display text-4xl sm:text-5xl leading-none text-white">
          REVIEWER PROVIDER ADAPTERS
        </h1>
        <p className="mt-2.5 text-sm text-[#A3A3A3] max-w-3xl">
          Provider-independent adapter architecture with strict ground-truth isolation, SSRF
          allowlisting, timeout/rate-limit handling, and honest credential readiness reporting.
        </p>
      </div>

      {/* Live Execution Target Selector */}
      <div className="surface-panel p-5 flex flex-wrap items-end gap-4">
        <div>
          <label className="block font-mono text-[10px] tracking-[0.12em] uppercase text-[#8A8A8A] mb-1.5">
            Target Experiment
          </label>
          <select
            value={execExpId || experiments[0]?.experiment_id || ''}
            onChange={(e) => setExecExpId(e.target.value)}
            className="input-field px-3 py-2 text-xs"
          >
            {experiments.map((exp) => (
              <option key={exp.experiment_id} value={exp.experiment_id}>
                {exp.name}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className="block font-mono text-[10px] tracking-[0.12em] uppercase text-[#8A8A8A] mb-1.5">
            Target Case
          </label>
          <select
            value={execCaseId}
            onChange={(e) => setExecCaseId(e.target.value)}
            className="input-field px-3 py-2 text-xs font-mono"
          >
            {cases.map((c) => (
              <option key={c.case_id} value={c.case_id}>
                {c.case_id} — {c.title.slice(0, 38)}
              </option>
            ))}
          </select>
        </div>
        <p className="text-xs text-[#737373] ml-auto">
          Missing credentials fail transparently without fabricating responses.
        </p>
      </div>

      {execFeedback && (
        <div className="border border-[#D4FF00] bg-[#141900] px-4 py-3 text-xs text-[#E8FF75]">
          {execFeedback}
        </div>
      )}

      <div className="grid grid-cols-1 md:grid-cols-3 border border-[#262626] divide-y md:divide-y-0 md:divide-x divide-[#262626] bg-[#0B0B0B]">
        {providers.map((p) => (
          <div key={p.provider} className="p-6 flex flex-col justify-between gap-6">
            <div className="space-y-3">
              <div className="flex items-start justify-between gap-2">
                <h2 className="font-display text-2xl text-white">{p.display_name}</h2>
                <span
                  className={`font-mono text-[10px] uppercase tracking-wider shrink-0 ${
                    p.integration_status === 'api_configured'
                      ? 'text-[#D4FF00]'
                      : 'text-[#FFB800]'
                  }`}
                >
                  {p.integration_status === 'api_configured' ? 'API Ready' : 'Manual JSON'}
                </span>
              </div>
              <div className="text-xs font-mono text-[#8A8A8A]">
                {p.auth_env_var} ·{' '}
                {p.supports_deployment_context ? 'Deployment-aware' : 'Code diff only'}
              </div>
              <p className="text-xs text-[#D4D4D4] leading-relaxed">{p.notes}</p>
            </div>

            <div className="flex items-center justify-between pt-4 border-t border-[#202020]">
              <a
                href={p.documentation_url}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 font-mono text-[11px] uppercase text-[#8A8A8A] hover:text-white transition-colors"
              >
                Docs <ExternalLink className="w-3 h-3" />
              </a>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => handleLiveExecute(p.provider)}
                  disabled={busyProvider === p.provider}
                  className="inline-flex items-center gap-1.5 btn-secondary px-3 py-1.5 text-[11px] whitespace-nowrap"
                >
                  <Play className="w-3 h-3" />
                  {busyProvider === p.provider ? 'Running...' : 'Test API'}
                </button>
                <button
                  type="button"
                  onClick={() => onOpenImport(p.provider)}
                  className="inline-flex items-center gap-1.5 btn-primary px-3 py-1.5 text-[11px] whitespace-nowrap"
                >
                  <Upload className="w-3 h-3" /> Import
                </button>
              </div>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

interface ReviewResultsViewProps {
  experiments: Experiment[];
  selectedExperimentId: string;
  onSelectExperiment: (expId: string) => void;
  refreshKey: number;
}

export function ReviewResultsView({
  experiments,
  selectedExperimentId,
  onSelectExperiment,
  refreshKey,
}: ReviewResultsViewProps) {
  const [report, setReport] = useState<StatisticalAnalysisReport | null>(null);
  const activeExpId = selectedExperimentId || experiments[0]?.experiment_id || 'all';

  useEffect(() => {
    let active = true;
    apiRequest<StatisticalAnalysisReport>(`/api/statistics?experiment_id=${activeExpId}`)
      .then((res) => {
        if (active) setReport(res);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [activeExpId, refreshKey]);

  if (!report) {
    return <div className="h-64 surface-panel animate-pulse" />;
  }

  const casesOrdered = report.all_case_ids;
  const providersOrdered = report.providers.map((p) => p.provider);
  const cellMap = new Map(report.per_case_matrix.map((c) => [`${c.provider}::${c.case_id}`, c]));

  return (
    <div className="space-y-7">
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-[#222222] pb-6">
        <div>
          <p className="font-mono text-[11px] tracking-[0.16em] uppercase text-[#D4FF00]">
            Observation Matrix
          </p>
          <h1 className="mt-1 font-display text-4xl sm:text-5xl leading-none text-white">
            REVIEW RESULTS & CASE MATRIX
          </h1>
          <p className="mt-2.5 text-sm text-[#A3A3A3]">
            Shared-case coverage ({report.shared_case_ids.length} of {report.all_case_ids.length}{' '}
            cases completed by all active reviewers).
          </p>
        </div>

        <select
          value={activeExpId}
          onChange={(e) => onSelectExperiment(e.target.value)}
          className="input-field px-3.5 py-2.5 text-xs"
        >
          <option value="all">All Experiments Combined</option>
          {experiments.map((exp) => (
            <option key={exp.experiment_id} value={exp.experiment_id}>
              {exp.name}
            </option>
          ))}
        </select>
      </div>

      {/* Provider comparison summary table */}
      <div className="surface-panel overflow-hidden">
        <div className="px-5 py-4 border-b border-[#222222]">
          <h2 className="font-display text-xl text-white">
            PROVIDER METRICS (EXPLICIT DENOMINATORS)
          </h2>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs border-collapse">
            <thead>
              <tr className="border-b border-[#262626] font-mono text-[10px] uppercase tracking-wider text-[#8A8A8A] bg-[#080808]">
                <th className="py-3 px-4 font-medium">Provider</th>
                <th className="py-3 px-2 text-right font-medium">Precision</th>
                <th className="py-3 px-2 text-right font-medium">Recall</th>
                <th className="py-3 px-2 text-right font-medium">F1</th>
                <th className="py-3 px-2 text-right font-medium">Evidence Grounding</th>
                <th className="py-3 px-2 text-right font-medium">Duplicate Rate</th>
                <th className="py-3 px-2 text-right font-medium">Completion</th>
                <th className="py-3 px-4 text-right font-medium">Shared Coverage</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#1E1E1E] font-mono tabular-nums">
              {report.providers.map((p) => (
                <tr key={p.provider} className="hover:bg-[#141414]">
                  <td className="py-3.5 px-4 font-sans font-semibold text-white">
                    {providerLabel(p.provider)}
                  </td>
                  <td className="py-3.5 px-2 text-right text-[#E5E5E5]">
                    {fmtPct(p.precision.value)}
                  </td>
                  <td className="py-3.5 px-2 text-right text-[#E5E5E5]">
                    {fmtPct(p.recall.value)}
                  </td>
                  <td className="py-3.5 px-2 text-right font-bold text-[#D4FF00]">
                    {fmtPct(p.f1.value)}
                  </td>
                  <td className="py-3.5 px-2 text-right text-[#D4D4D4]">
                    {fmtPct(p.evidence_grounding_rate.value)}
                  </td>
                  <td className="py-3.5 px-2 text-right text-[#D4D4D4]">
                    {fmtPct(p.duplicate_rate.value)}
                  </td>
                  <td className="py-3.5 px-2 text-right text-[#A3A3A3]">
                    {fmtPct(p.completion_rate.value)} ({p.completed_cases}/{p.total_cases})
                  </td>
                  <td className="py-3.5 px-4 text-right text-[#A3A3A3]">
                    {p.shared_case_ids.length}/{p.total_cases}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Provider x Case Observation Matrix */}
      <div className="surface-panel overflow-hidden">
        <div className="px-5 py-4 border-b border-[#222222]">
          <h2 className="font-display text-xl text-white">PROVIDER-BY-CASE OBSERVATION MATRIX</h2>
          <p className="text-xs text-[#8A8A8A] mt-1">
            Each cell shows TP / FP / FN (and unavailable deployment-context FN as uFN where
            applicable) or non-completion status.
          </p>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs border-collapse">
            <thead>
              <tr className="border-b border-[#262626] font-mono text-[10px] uppercase tracking-wider text-[#8A8A8A] bg-[#080808]">
                <th className="py-3 px-4 font-medium">Provider</th>
                {casesOrdered.map((cid) => (
                  <th key={cid} className="py-3 px-2.5 font-mono font-medium text-center">
                    {cid}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-[#1E1E1E] font-mono tabular-nums">
              {providersOrdered.map((prov) => (
                <tr key={prov} className="hover:bg-[#141414]">
                  <td className="py-3.5 px-4 font-sans font-semibold text-white whitespace-nowrap">
                    {providerLabel(prov)}
                  </td>
                  {casesOrdered.map((cid) => {
                    const cell = cellMap.get(`${prov}::${cid}`);
                    if (!cell || cell.run_status !== 'completed') {
                      return (
                        <td
                          key={cid}
                          className={`py-3.5 px-2.5 text-center text-[11px] uppercase ${runStatusTextClass(
                            cell?.run_status || 'not_run'
                          )}`}
                        >
                          {cell?.run_status || 'not_run'}
                        </td>
                      );
                    }
                    return (
                      <td key={cid} className="py-3.5 px-2.5 text-center text-[11px]">
                        <div className="text-[#E5E5E5]">
                          <span className="text-[#D4FF00] font-semibold">{cell.tp}</span>/
                          <span className="text-[#FF4D4D]">{cell.fp}</span>/
                          <span className="text-[#8A8A8A]">{cell.fn}</span>
                        </div>
                        {cell.unavailable_context_fn > 0 && (
                          <div className="text-[10px] text-white">
                            uFN:{cell.unavailable_context_fn}
                          </div>
                        )}
                        {cell.duplicates > 0 && (
                          <div className="text-[10px] text-[#8A8A8A]">dup:{cell.duplicates}</div>
                        )}
                        {cell.ambiguous > 0 && (
                          <div className="text-[10px] text-[#FFB800]">amb:{cell.ambiguous}</div>
                        )}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
