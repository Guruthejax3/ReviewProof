import React, { useState } from 'react';
import { Download, Play, Plus, RefreshCw } from 'lucide-react';
import type { BenchmarkCase, Experiment, ProviderId } from '../shared/types';
import { apiRequest, fmtDateTime, providerLabel, shortSha, type PageId } from '../lib/api';

export interface ExperimentSummaryRow extends Experiment {
  total_runs: number;
  completed_runs: number;
  incomplete_runs: number;
  findings_count: number;
}

interface ExperimentsViewProps {
  experiments: ExperimentSummaryRow[];
  token: string | null;
  onRequireAuth: () => void;
  onNavigate: (page: PageId) => void;
  onSelectExperimentForResults: (expId: string) => void;
  onRefresh: () => void;
}

export function ExperimentsView({
  experiments,
  token,
  onRequireAuth,
  onNavigate,
  onSelectExperimentForResults,
  onRefresh,
}: ExperimentsViewProps) {
  const [busyId, setBusyId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  async function handleReevaluate(expId: string) {
    if (!token) {
      onRequireAuth();
      return;
    }
    setBusyId(expId);
    setFeedback(null);
    try {
      const res = await apiRequest<{ updated_decisions: number }>(
        `/api/experiments/${expId}/evaluate`,
        { method: 'POST', token }
      );
      setFeedback(
        `Deterministically re-evaluated ${res.updated_decisions} finding decision(s) for ${expId} while preserving human adjudications.`
      );
      onRefresh();
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Evaluation failed');
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className="space-y-7">
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-[#222222] pb-6">
        <div>
          <p className="font-mono text-[11px] tracking-[0.16em] uppercase text-[#D4FF00]">
            Controlled Sweeps
          </p>
          <h1 className="mt-1 font-display text-4xl sm:text-5xl leading-none text-white">
            BENCHMARK EXPERIMENTS
          </h1>
          <p className="mt-2.5 text-sm text-[#A3A3A3]">
            Pinned repository commits, immutable patch SHA-256 digests, and reproducible
            multi-provider sweeps.
          </p>
        </div>
        <button
          type="button"
          onClick={() => onNavigate('create_experiment')}
          className="inline-flex items-center gap-2 btn-primary px-5 py-2.5 text-xs whitespace-nowrap"
        >
          <Plus className="w-3.5 h-3.5" /> Create Experiment
        </button>
      </div>

      {feedback && (
        <div className="border border-[#D4FF00] bg-[#141900] px-4 py-3 text-xs text-[#E8FF75]">
          {feedback}
        </div>
      )}

      <div className="surface-panel overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs border-collapse">
            <thead>
              <tr className="border-b border-[#262626] font-mono text-[10px] uppercase tracking-wider text-[#8A8A8A] bg-[#080808]">
                <th className="py-3.5 px-4 font-medium">Experiment</th>
                <th className="py-3.5 px-3 font-medium">Pinned Commits & Patch SHA</th>
                <th className="py-3.5 px-3 font-medium">Providers</th>
                <th className="py-3.5 px-3 text-right font-medium">Runs</th>
                <th className="py-3.5 px-3 text-right font-medium">Findings</th>
                <th className="py-3.5 px-3 font-medium">Status</th>
                <th className="py-3.5 px-4 text-right font-medium">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#1E1E1E]">
              {experiments.map((exp) => (
                <tr key={exp.experiment_id} className="hover:bg-[#131313] transition-colors">
                  <td className="py-4 px-4 align-top max-w-xs">
                    <button
                      type="button"
                      onClick={() => onSelectExperimentForResults(exp.experiment_id)}
                      className="text-left font-semibold text-white hover:text-[#D4FF00] transition-colors"
                    >
                      {exp.name}
                    </button>
                    <p className="mt-1 text-[11px] font-mono text-[#737373]">
                      {exp.experiment_id} · {exp.case_ids.length} cases ·{' '}
                      {fmtDateTime(exp.created_at)}
                    </p>
                  </td>
                  <td className="py-4 px-3 align-top font-mono text-[11px] text-[#A3A3A3]">
                    <div>
                      {shortSha(exp.base_commit)}..{shortSha(exp.head_commit)}
                    </div>
                    <div className="text-[#666666] mt-0.5">
                      sha256:{shortSha(exp.patch_sha256)}
                    </div>
                  </td>
                  <td className="py-4 px-3 align-top text-[#D4D4D4]">
                    {exp.provider_ids.map(providerLabel).join(' · ')}
                  </td>
                  <td className="py-4 px-3 align-top text-right font-mono tabular-nums text-white">
                    {exp.completed_runs}/{exp.total_runs}
                  </td>
                  <td className="py-4 px-3 align-top text-right font-mono tabular-nums text-white">
                    {exp.findings_count}
                  </td>
                  <td className="py-4 px-3 align-top font-mono uppercase text-[#D4FF00]">
                    {exp.status}
                  </td>
                  <td className="py-4 px-4 align-top text-right">
                    <div className="inline-flex items-center gap-3 font-mono">
                      <button
                        type="button"
                        onClick={() => handleReevaluate(exp.experiment_id)}
                        disabled={busyId === exp.experiment_id}
                        className="inline-flex items-center gap-1 text-[11px] uppercase text-[#D4FF00] hover:underline whitespace-nowrap"
                      >
                        <RefreshCw className="w-3 h-3" />
                        {busyId === exp.experiment_id ? 'Scoring...' : 'Re-evaluate'}
                      </button>
                      <a
                        href={`/api/experiments/${exp.experiment_id}/export?format=markdown`}
                        className="inline-flex items-center gap-1 text-[11px] text-[#D4D4D4] hover:text-white whitespace-nowrap"
                      >
                        <Download className="w-3 h-3" /> MD
                      </a>
                      <a
                        href={`/api/experiments/${exp.experiment_id}/export?format=json`}
                        className="inline-flex items-center gap-1 text-[11px] text-[#D4D4D4] hover:text-white whitespace-nowrap"
                      >
                        <Download className="w-3 h-3" /> JSON
                      </a>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

interface CreateExperimentViewProps {
  cases: BenchmarkCase[];
  token: string | null;
  onRequireAuth: () => void;
  onCreated: (expId: string) => void;
}

const ALL_PROVIDERS: ProviderId[] = ['proofline', 'greptile', 'github_copilot'];

export function CreateExperimentView({
  cases,
  token,
  onRequireAuth,
  onCreated,
}: CreateExperimentViewProps) {
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [repoUrl, setRepoUrl] = useState('https://github.com/prooflinedev/ai-review-benchmarks');
  const [baseCommit, setBaseCommit] = useState(
    cases[0]?.base_commit || '4a19c2e8f1b0349d72e1c55a089d3a1204f18b10'
  );
  const [headCommit, setHeadCommit] = useState(
    cases[cases.length - 1]?.head_commit || 'c641f83a9e27d105b4c8e32a71f0b963d5a28c74'
  );
  const [selectedProviders, setSelectedProviders] = useState<ProviderId[]>([
    'proofline',
    'greptile',
    'github_copilot',
  ]);
  const [deployCtxProviders, setDeployCtxProviders] = useState<ProviderId[]>(['proofline']);
  const [selectedCases, setSelectedCases] = useState<string[]>(cases.map((c) => c.case_id));
  const [timeoutMs, setTimeoutMs] = useState(30000);
  const [maxRetries, setMaxRetries] = useState(2);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  function toggleProvider(p: ProviderId) {
    setSelectedProviders((prev) =>
      prev.includes(p) ? prev.filter((x) => x !== p) : [...prev, p]
    );
  }

  function toggleDeployCtx(p: ProviderId) {
    setDeployCtxProviders((prev) =>
      prev.includes(p) ? prev.filter((x) => x !== p) : [...prev, p]
    );
  }

  function toggleCase(cid: string) {
    setSelectedCases((prev) =>
      prev.includes(cid) ? prev.filter((x) => x !== cid) : [...prev, cid]
    );
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!token) {
      onRequireAuth();
      return;
    }
    if (selectedProviders.length === 0 || selectedCases.length === 0) {
      setError('Select at least one reviewer provider and one benchmark case.');
      return;
    }
    setError(null);
    setSubmitting(true);
    try {
      const res = await apiRequest<{ experiment: Experiment }>('/api/experiments', {
        method: 'POST',
        token,
        body: {
          name: name.trim(),
          description: description.trim(),
          repo_url: repoUrl.trim(),
          base_commit: baseCommit.trim(),
          head_commit: headCommit.trim(),
          provider_ids: selectedProviders,
          case_ids: selectedCases,
          provide_deployment_context_to: deployCtxProviders,
          timeout_ms: timeoutMs,
          max_retries: maxRetries,
        },
      });
      onCreated(res.experiment.experiment_id);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create experiment');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="max-w-4xl space-y-7">
      <div className="border-b border-[#222222] pb-6">
        <p className="font-mono text-[11px] tracking-[0.16em] uppercase text-[#D4FF00]">
          New Benchmark Sweep
        </p>
        <h1 className="mt-1 font-display text-4xl sm:text-5xl leading-none">
          <span className="text-outline-white">CREATE </span>
          <span className="text-white">EXPERIMENT.</span>
        </h1>
        <p className="mt-2.5 text-sm text-[#A3A3A3]">
          Pin exact repository commits and patch hashes. Ground truth defects remain isolated from
          all reviewer adapters.
        </p>
      </div>

      <form onSubmit={handleSubmit} className="surface-panel p-7 space-y-6">
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div>
            <label className="block font-mono text-[10px] tracking-[0.12em] uppercase text-white mb-2">
              Experiment Name
            </label>
            <input
              type="text"
              required
              minLength={3}
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Q4 Controlled AWS-Context vs Code-Only Sweep"
              className="w-full input-field px-3.5 py-2.5 text-sm"
            />
          </div>

          <div>
            <label className="block font-mono text-[10px] tracking-[0.12em] uppercase text-white mb-2">
              Pinned Repository URL
            </label>
            <input
              type="url"
              required
              value={repoUrl}
              onChange={(e) => setRepoUrl(e.target.value)}
              className="w-full input-field px-3.5 py-2.5 text-sm font-mono"
            />
          </div>
        </div>

        <div>
          <label className="block font-mono text-[10px] tracking-[0.12em] uppercase text-white mb-2">
            Hypothesis & Methodology Notes
          </label>
          <textarea
            rows={2}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="Document controlled variables, context snapshots provided, and evaluation criteria."
            className="w-full input-field px-3.5 py-2.5 text-sm"
          />
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div>
            <label className="block font-mono text-[10px] tracking-[0.12em] uppercase text-white mb-2">
              Pinned Base Commit SHA
            </label>
            <input
              type="text"
              required
              value={baseCommit}
              onChange={(e) => setBaseCommit(e.target.value)}
              className="w-full input-field px-3.5 py-2.5 text-xs font-mono"
            />
          </div>
          <div>
            <label className="block font-mono text-[10px] tracking-[0.12em] uppercase text-white mb-2">
              Pinned Head Commit SHA
            </label>
            <input
              type="text"
              required
              value={headCommit}
              onChange={(e) => setHeadCommit(e.target.value)}
              className="w-full input-field px-3.5 py-2.5 text-xs font-mono"
            />
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-6 pt-4 border-t border-[#222222]">
          <div>
            <p className="font-mono text-[10px] tracking-[0.12em] uppercase text-white mb-3">
              Participating Providers
            </p>
            <div className="space-y-2.5">
              {ALL_PROVIDERS.map((p) => (
                <div key={p} className="flex items-center justify-between text-xs py-1">
                  <label className="inline-flex items-center gap-2 text-white cursor-pointer">
                    <input
                      type="checkbox"
                      checked={selectedProviders.includes(p)}
                      onChange={() => toggleProvider(p)}
                      className="accent-[#D4FF00]"
                    />
                    {providerLabel(p)}
                  </label>
                  <label className="inline-flex items-center gap-1.5 text-[#A3A3A3] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={deployCtxProviders.includes(p)}
                      onChange={() => toggleDeployCtx(p)}
                      className="accent-[#D4FF00]"
                    />
                    Deployment context
                  </label>
                </div>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-4 content-start">
            <div>
              <label className="block font-mono text-[10px] tracking-[0.12em] uppercase text-white mb-2">
                Timeout (ms)
              </label>
              <input
                type="number"
                min={1000}
                max={120000}
                value={timeoutMs}
                onChange={(e) => setTimeoutMs(Number(e.target.value))}
                className="w-full input-field px-3 py-2 text-xs font-mono"
              />
            </div>
            <div>
              <label className="block font-mono text-[10px] tracking-[0.12em] uppercase text-white mb-2">
                Max Retries
              </label>
              <input
                type="number"
                min={0}
                max={5}
                value={maxRetries}
                onChange={(e) => setMaxRetries(Number(e.target.value))}
                className="w-full input-field px-3 py-2 text-xs font-mono"
              />
            </div>
          </div>
        </div>

        <div className="pt-4 border-t border-[#222222]">
          <div className="flex items-center justify-between mb-3">
            <p className="font-mono text-[10px] tracking-[0.12em] uppercase text-white">
              Select Benchmark Cases ({selectedCases.length} of {cases.length})
            </p>
            <div className="flex items-center gap-4 font-mono text-[11px] uppercase">
              <button
                type="button"
                onClick={() => setSelectedCases(cases.map((c) => c.case_id))}
                className="text-[#D4FF00] hover:underline"
              >
                Select all
              </button>
              <button
                type="button"
                onClick={() => setSelectedCases([])}
                className="text-[#8A8A8A] hover:text-white"
              >
                Clear
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
            {cases.map((c) => (
              <label
                key={c.case_id}
                className={`flex items-start gap-2.5 p-3 border cursor-pointer transition-colors ${
                  selectedCases.includes(c.case_id)
                    ? 'border-[#D4FF00] bg-[#141700]'
                    : 'border-[#242424] bg-[#050505] hover:border-[#404040]'
                }`}
              >
                <input
                  type="checkbox"
                  checked={selectedCases.includes(c.case_id)}
                  onChange={() => toggleCase(c.case_id)}
                  className="mt-0.5 accent-[#D4FF00]"
                />
                <div className="min-w-0">
                  <div className="text-xs font-mono text-white">
                    {c.case_id}
                    {c.requires_deployment_context && (
                      <span className="ml-2 text-[#D4FF00]">· AWS context</span>
                    )}
                  </div>
                  <div className="text-xs text-[#A3A3A3] truncate">{c.title}</div>
                </div>
              </label>
            ))}
          </div>
        </div>

        {error && (
          <div className="border border-[#FF4D4D] bg-[#240707] px-3.5 py-2.5 text-xs text-[#FF9999]">
            {error}
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-4 pt-2">
          <span className="text-xs text-[#8A8A8A] font-mono tabular-nums">
            Will initialize {selectedProviders.length * selectedCases.length} pending matrix runs
          </span>
          <button
            type="submit"
            disabled={submitting}
            className="inline-flex items-center gap-2 btn-primary px-6 py-3 text-xs disabled:opacity-50 whitespace-nowrap"
          >
            <Play className="w-3.5 h-3.5" />
            {submitting ? 'Creating Experiment...' : 'Create Pinned Experiment'}
          </button>
        </div>
      </form>
    </div>
  );
}
