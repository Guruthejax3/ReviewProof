import React, { useEffect, useState } from 'react';
import { GitBranch, Upload } from 'lucide-react';
import type {
  EvaluationDecision,
  NormalizedFinding,
  ProoflineConnection,
  ProoflineDisposition,
  StatisticalAnalysisReport,
} from '../shared/types';
import {
  apiRequest,
  classificationTextClass,
  fmtDateTime,
  fmtPct,
  providerLabel,
  severityTextClass,
  shortSha,
} from '../lib/api';

interface ProoflinePayload {
  cli_workflow: {
    install: string;
    login: string;
    review: string;
    ci_annotations: string;
  };
  api_configured: boolean;
  github_token_configured: boolean;
  connections: ProoflineConnection[];
  findings: Array<{
    finding: NormalizedFinding;
    decision: EvaluationDecision | null;
    review: {
      review_id: string;
      disposition: ProoflineDisposition;
      reasoning: string;
      evidence_reference: string;
      updated_by: string;
      updated_at: string;
    } | null;
  }>;
  shared_case_comparison: StatisticalAnalysisReport | null;
}

interface ProoflineViewProps {
  token: string | null;
  refreshKey: number;
  onRequireAuth: () => void;
  onOpenProoflineImport: () => void;
  onInspectEvidence: (findingId: string) => void;
  onRefresh: () => void;
}

export function ProoflineView({
  token,
  refreshKey,
  onRequireAuth,
  onOpenProoflineImport,
  onInspectEvidence,
  onRefresh,
}: ProoflineViewProps) {
  const [data, setData] = useState<ProoflinePayload | null>(null);
  const [repoFullName, setRepoFullName] = useState('prooflinedev/ai-review-benchmarks');
  const [branch, setBranch] = useState('main');
  const [commitSha, setCommitSha] = useState('9b44c61e0f23a781d9c4b52e81f0a637c2d91e53');
  const [prNumber, setPrNumber] = useState('');
  const [connMsg, setConnMsg] = useState<string | null>(null);
  const [activeFindingId, setActiveFindingId] = useState<string | null>(null);
  const [disposition, setDisposition] = useState<'accepted' | 'rejected' | 'disputed'>('accepted');
  const [reasoning, setReasoning] = useState('');
  const [evidenceRef, setEvidenceRef] = useState('');
  const [reviewMsg, setReviewMsg] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    apiRequest<ProoflinePayload>('/api/proofline')
      .then((res) => {
        if (active) setData(res);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [refreshKey]);

  async function handleConnectRepo(e: React.FormEvent) {
    e.preventDefault();
    if (!token) {
      onRequireAuth();
      return;
    }
    setConnMsg(null);
    try {
      const res = await apiRequest<{ connection_id: string }>('/api/proofline/connections', {
        method: 'POST',
        token,
        body: {
          repo_full_name: repoFullName.trim(),
          branch: branch.trim(),
          commit_sha: commitSha.trim(),
          pr_number: prNumber.trim() ? Number(prNumber) : null,
          import_source: 'cli_json',
        },
      });
      setConnMsg(
        `Connected repository record ${res.connection_id} pinned to commit ${shortSha(commitSha)}.`
      );
      onRefresh();
    } catch (err) {
      setConnMsg(err instanceof Error ? err.message : 'Failed to connect repository');
    }
  }

  async function handleSaveDisposition(e: React.FormEvent) {
    e.preventDefault();
    if (!activeFindingId) return;
    if (!token) {
      onRequireAuth();
      return;
    }
    setReviewMsg(null);
    try {
      await apiRequest(`/api/proofline/reviews/${activeFindingId}`, {
        method: 'POST',
        token,
        body: {
          disposition,
          reasoning: reasoning.trim(),
          evidence_reference: evidenceRef.trim(),
        },
      });
      setReviewMsg(`Recorded "${disposition}" disposition for ${activeFindingId}.`);
      setActiveFindingId(null);
      setReasoning('');
      setEvidenceRef('');
      onRefresh();
    } catch (err) {
      setReviewMsg(err instanceof Error ? err.message : 'Failed to save disposition');
    }
  }

  if (!data) {
    return <div className="h-64 surface-panel animate-pulse" />;
  }

  return (
    <div className="space-y-7">
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-[#222222] pb-6">
        <div>
          <p className="font-mono text-[11px] tracking-[0.16em] uppercase text-[#D4FF00]">
            Dedicated Evaluation Track
          </p>
          <h1 className="mt-1 font-display text-4xl sm:text-5xl leading-none">
            <span className="text-white">PROOFLINE </span>
            <span className="text-outline-lime">WORKBENCH.</span>
          </h1>
          <p className="mt-2.5 text-sm text-[#A3A3A3] max-w-3xl">
            Connect GitHub repositories, pin exact reviewed commits, import Proofline CLI outputs,
            accept/reject/dispute individual findings with evidence, and compare against peer
            reviewers.
          </p>
        </div>
        <button
          type="button"
          onClick={onOpenProoflineImport}
          className="inline-flex items-center gap-2 btn-primary px-5 py-2.5 text-xs whitespace-nowrap"
        >
          <Upload className="w-3.5 h-3.5" /> Import Proofline JSON
        </button>
      </div>

      {/* CLI Workflow + Connect Repository */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-5 surface-panel p-6 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <h2 className="font-display text-xl text-white">PROOFLINE CLI WORKFLOW</h2>
            <span
              className={`font-mono text-[10px] uppercase tracking-wider ${
                data.api_configured ? 'text-[#D4FF00]' : 'text-[#FFB800]'
              }`}
            >
              {data.api_configured ? 'API Key Active' : 'CLI / JSON Mode'}
            </span>
          </div>
          <p className="text-xs text-[#A3A3A3] leading-relaxed">
            Run Proofline locally or in CI against your pinned git range, then import the unmodified
            JSON findings here. Tokens never touch the frontend.
          </p>
          <pre className="overflow-x-auto surface-inset p-4 text-[11px] font-mono text-[#D4D4D4] space-y-1">
            <div>{data.cli_workflow.install}</div>
            <div>{data.cli_workflow.login}</div>
            <div className="text-[#D4FF00]">{data.cli_workflow.review}</div>
            <div>{data.cli_workflow.ci_annotations}</div>
          </pre>
          <div className="pt-2 text-xs text-[#8A8A8A]">
            <div className="font-mono text-[10px] uppercase tracking-wider text-[#8A8A8A]">
              Connected repositories ({data.connections.length})
            </div>
            <div className="mt-2 divide-y divide-[#1E1E1E]">
              {data.connections.map((c) => (
                <div key={c.connection_id} className="py-2 font-mono text-[11px] text-[#D4D4D4]">
                  <span className="text-white">{c.repo_full_name}</span> @ {shortSha(c.commit_sha)}{' '}
                  <span className="text-[#737373]">
                    ({c.branch} · {c.import_source})
                  </span>
                </div>
              ))}
            </div>
          </div>
        </div>

        <form onSubmit={handleConnectRepo} className="lg:col-span-7 surface-panel p-6 space-y-5">
          <h2 className="font-display text-xl text-white inline-flex items-center gap-2">
            <GitBranch className="w-4 h-4 text-[#D4FF00]" />
            CONNECT REPOSITORY & PIN COMMIT
          </h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block font-mono text-[10px] tracking-[0.12em] uppercase text-white mb-1.5">
                Repository (owner/repo)
              </label>
              <input
                type="text"
                required
                value={repoFullName}
                onChange={(e) => setRepoFullName(e.target.value)}
                placeholder="owner/repository"
                className="w-full input-field px-3 py-2 text-xs font-mono"
              />
            </div>
            <div>
              <label className="block font-mono text-[10px] tracking-[0.12em] uppercase text-white mb-1.5">
                Branch
              </label>
              <input
                type="text"
                required
                value={branch}
                onChange={(e) => setBranch(e.target.value)}
                className="w-full input-field px-3 py-2 text-xs font-mono"
              />
            </div>
            <div>
              <label className="block font-mono text-[10px] tracking-[0.12em] uppercase text-white mb-1.5">
                Exact Commit SHA Reviewed
              </label>
              <input
                type="text"
                required
                value={commitSha}
                onChange={(e) => setCommitSha(e.target.value)}
                className="w-full input-field px-3 py-2 text-xs font-mono"
              />
            </div>
            <div>
              <label className="block font-mono text-[10px] tracking-[0.12em] uppercase text-white mb-1.5">
                Pull Request # (optional)
              </label>
              <input
                type="number"
                min={1}
                value={prNumber}
                onChange={(e) => setPrNumber(e.target.value)}
                placeholder="e.g. 142"
                className="w-full input-field px-3 py-2 text-xs font-mono"
              />
            </div>
          </div>
          {connMsg && (
            <div className="border border-[#D4FF00] bg-[#141900] px-3.5 py-2.5 text-xs text-[#E8FF75]">
              {connMsg}
            </div>
          )}
          <div className="flex justify-end">
            <button type="submit" className="btn-primary px-5 py-2.5 text-xs whitespace-nowrap">
              Pin Repository Commit
            </button>
          </div>
        </form>
      </div>

      {/* Individual Proofline Findings Disposition Table */}
      <div className="surface-panel overflow-hidden">
        <div className="px-5 py-4 border-b border-[#222222] flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="font-display text-xl text-white">
              PROOFLINE FINDINGS — INDEPENDENT DISPOSITION ({data.findings.length})
            </h2>
            <p className="text-xs text-[#8A8A8A] mt-0.5">
              Accept, reject, or dispute individual Proofline findings with explicit reasoning and
              verification evidence.
            </p>
          </div>
          {reviewMsg && <span className="font-mono text-xs text-[#D4FF00]">{reviewMsg}</span>}
        </div>

        <div className="divide-y divide-[#1E1E1E]">
          {data.findings.map(({ finding, decision, review }) => {
            const isEditing = activeFindingId === finding.finding_id;
            return (
              <div key={finding.finding_id} className="p-5 space-y-3">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2 text-xs font-mono">
                      <span className="text-[#D4D4D4]">{finding.case_id}</span>
                      <span className="text-[#555555]">·</span>
                      <span className={`uppercase ${severityTextClass(finding.severity)}`}>
                        {finding.severity}
                      </span>
                      <span className="text-[#555555]">·</span>
                      <span className="text-[#8A8A8A]">
                        {finding.file_path}:{finding.line_start}-{finding.line_end}
                      </span>
                      <span className="text-[#555555]">·</span>
                      <span className={classificationTextClass(decision?.classification)}>
                        {decision?.classification ?? 'UNEVALUATED'}
                      </span>
                    </div>
                    <h3 className="text-sm font-semibold text-white">{finding.title}</h3>
                    <p className="text-xs text-[#A3A3A3] leading-relaxed">{finding.description}</p>
                  </div>

                  <div className="flex items-center gap-3 shrink-0">
                    <span className="text-xs font-mono text-[#A3A3A3]">
                      DISPOSITION:{' '}
                      <strong className="text-[#D4FF00] uppercase">
                        {review?.disposition ?? 'pending'}
                      </strong>
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        setActiveFindingId(isEditing ? null : finding.finding_id);
                        setDisposition(
                          review?.disposition === 'accepted' ||
                            review?.disposition === 'rejected' ||
                            review?.disposition === 'disputed'
                            ? review.disposition
                            : 'accepted'
                        );
                        setReasoning(review?.reasoning ?? '');
                        setEvidenceRef(
                          review?.evidence_reference ??
                            finding.evidence[0]?.reference ??
                            `${finding.file_path}:${finding.line_start}`
                        );
                      }}
                      className="btn-secondary px-3 py-1.5 text-[11px] whitespace-nowrap"
                    >
                      {isEditing ? 'Close' : 'Review'}
                    </button>
                    <button
                      type="button"
                      onClick={() => onInspectEvidence(finding.finding_id)}
                      className="font-mono text-[11px] uppercase text-[#D4FF00] hover:underline whitespace-nowrap"
                    >
                      Trace
                    </button>
                  </div>
                </div>

                {review && !isEditing && (
                  <div className="text-xs text-[#A3A3A3] surface-inset px-3.5 py-2.5">
                    <span className="text-white font-medium">Recorded reasoning: </span>
                    {review.reasoning} ·{' '}
                    <span className="font-mono text-[#737373]">
                      {review.evidence_reference} ({review.updated_by},{' '}
                      {fmtDateTime(review.updated_at)})
                    </span>
                  </div>
                )}

                {isEditing && (
                  <form onSubmit={handleSaveDisposition} className="surface-inset p-4 space-y-3">
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                      <select
                        value={disposition}
                        onChange={(e) =>
                          setDisposition(e.target.value as 'accepted' | 'rejected' | 'disputed')
                        }
                        className="input-field px-3 py-2 text-xs"
                      >
                        <option value="accepted">Accept finding</option>
                        <option value="rejected">Reject finding</option>
                        <option value="disputed">Dispute finding</option>
                      </select>
                      <input
                        type="text"
                        required
                        minLength={3}
                        placeholder="Verification evidence reference"
                        value={evidenceRef}
                        onChange={(e) => setEvidenceRef(e.target.value)}
                        className="sm:col-span-2 input-field px-3 py-2 text-xs font-mono"
                      />
                    </div>
                    <textarea
                      required
                      minLength={5}
                      rows={2}
                      placeholder="Explain why this Proofline finding is accepted, rejected, or disputed..."
                      value={reasoning}
                      onChange={(e) => setReasoning(e.target.value)}
                      className="w-full input-field px-3 py-2 text-xs"
                    />
                    <div className="flex justify-end gap-2.5">
                      <button
                        type="button"
                        onClick={() => setActiveFindingId(null)}
                        className="btn-secondary px-3.5 py-2 text-[11px]"
                      >
                        Cancel
                      </button>
                      <button type="submit" className="btn-primary px-4 py-2 text-[11px]">
                        Save Disposition
                      </button>
                    </div>
                  </form>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {/* Proofline vs Peers Shared-Case Summary */}
      {data.shared_case_comparison && (
        <div className="surface-panel p-6 space-y-4">
          <h2 className="font-display text-xl text-white">
            PROOFLINE VS. PEERS ON IDENTICAL BENCHMARK CASES
          </h2>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs border-collapse">
              <thead>
                <tr className="border-b border-[#262626] font-mono text-[10px] uppercase tracking-wider text-[#8A8A8A]">
                  <th className="py-2.5 pr-4 font-medium">Provider</th>
                  <th className="py-2.5 px-3 text-right font-medium">Precision</th>
                  <th className="py-2.5 px-3 text-right font-medium">Recall</th>
                  <th className="py-2.5 px-3 text-right font-medium">F1</th>
                  <th className="py-2.5 px-3 text-right font-medium">Deploy Evidence</th>
                  <th className="py-2.5 pl-3 text-right font-medium">Unavail. Ctx FN</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#1E1E1E] font-mono tabular-nums">
                {data.shared_case_comparison.providers.map((p) => (
                  <tr
                    key={p.provider}
                    className={p.provider === 'proofline' ? 'bg-[#D4FF00]/8' : ''}
                  >
                    <td className="py-3 pr-4 font-sans font-semibold text-white">
                      {providerLabel(p.provider)}
                    </td>
                    <td className="py-3 px-3 text-right text-[#E5E5E5]">
                      {fmtPct(p.precision.value)}
                    </td>
                    <td className="py-3 px-3 text-right text-[#E5E5E5]">
                      {fmtPct(p.recall.value)}
                    </td>
                    <td className="py-3 px-3 text-right font-bold text-[#D4FF00]">
                      {fmtPct(p.f1.value)}
                    </td>
                    <td className="py-3 px-3 text-right text-[#D4FF00]">
                      {fmtPct(p.deployment_evidence_rate.value)}
                    </td>
                    <td className="py-3 pl-3 text-right text-white">
                      {p.unavailable_context_fn}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
