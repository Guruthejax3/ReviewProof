import React, { useEffect, useState } from 'react';
import { Lock, Plus } from 'lucide-react';
import type {
  BenchmarkCase,
  FindingCategory,
  GroundTruthDefect,
  Severity,
} from '../shared/types';
import { apiRequest, severityTextClass, shortSha } from '../lib/api';

interface CasesViewProps {
  cases: BenchmarkCase[];
  token: string | null;
  onRequireAuth: () => void;
  onRefresh: () => void;
}

export function CasesView({ cases, token, onRequireAuth, onRefresh }: CasesViewProps) {
  const [selectedId, setSelectedId] = useState<string>(cases[0]?.case_id || 'case-01');
  const [detail, setDetail] = useState<{
    case: BenchmarkCase;
    ground_truth: GroundTruthDefect[];
  } | null>(null);
  const [showAddGt, setShowAddGt] = useState(false);

  const [filePath, setFilePath] = useState('');
  const [lineStart, setLineStart] = useState(1);
  const [lineEnd, setLineEnd] = useState(1);
  const [rootCause, setRootCause] = useState('');
  const [expectedSeverity, setExpectedSeverity] = useState<Severity>('high');
  const [category, setCategory] = useState<FindingCategory>('correctness');
  const [explanation, setExplanation] = useState('');
  const [verificationMethod, setVerificationMethod] = useState('');
  const [evidenceRef, setEvidenceRef] = useState('');
  const [requiresDeploy, setRequiresDeploy] = useState(false);
  const [formErr, setFormErr] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const activeCaseId = selectedId || cases[0]?.case_id || '';

  useEffect(() => {
    if (!activeCaseId) return;
    let active = true;
    apiRequest<{ case: BenchmarkCase; ground_truth: GroundTruthDefect[] }>(
      `/api/cases/${activeCaseId}`
    )
      .then((res) => {
        if (active) setDetail(res);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [activeCaseId, cases]);

  async function handleAddGroundTruth(e: React.FormEvent) {
    e.preventDefault();
    if (!token) {
      onRequireAuth();
      return;
    }
    setFormErr(null);
    setSubmitting(true);
    try {
      await apiRequest(`/api/cases/${activeCaseId}/ground-truth`, {
        method: 'POST',
        token,
        body: {
          file_path: filePath.trim(),
          line_start: Number(lineStart),
          line_end: Number(lineEnd),
          root_cause: rootCause.trim(),
          expected_severity: expectedSeverity,
          category,
          explanation: explanation.trim(),
          verification_method: verificationMethod.trim(),
          evidence_reference: evidenceRef.trim(),
          requires_deployment_context: requiresDeploy,
        },
      });
      setShowAddGt(false);
      setFilePath('');
      setRootCause('');
      setExplanation('');
      setVerificationMethod('');
      setEvidenceRef('');
      onRefresh();
      const updated = await apiRequest<{ case: BenchmarkCase; ground_truth: GroundTruthDefect[] }>(
        `/api/cases/${activeCaseId}`
      );
      setDetail(updated);
    } catch (err) {
      setFormErr(err instanceof Error ? err.message : 'Failed to add ground truth');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="space-y-7">
      <div className="border-b border-[#222222] pb-6">
        <p className="font-mono text-[11px] tracking-[0.16em] uppercase text-[#D4FF00]">
          Isolated Answer Key
        </p>
        <h1 className="mt-1 font-display text-4xl sm:text-5xl leading-none text-white">
          BENCHMARK CASES & GROUND TRUTH
        </h1>
        <p className="mt-2.5 text-sm text-[#A3A3A3] max-w-3xl">
          Reference cases imported from prooflinedev/ai-review-benchmarks. Ground truth records are
          isolated from reviewer adapters at the storage and DTO boundary.
        </p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Case selector rail */}
        <div className="lg:col-span-4 surface-panel overflow-hidden divide-y divide-[#1E1E1E]">
          {cases.map((c) => {
            const active = c.case_id === activeCaseId;
            return (
              <button
                key={c.case_id}
                type="button"
                onClick={() => {
                  setSelectedId(c.case_id);
                  setShowAddGt(false);
                }}
                className={`w-full text-left px-4 py-3.5 transition-colors duration-150 ${
                  active ? 'bg-[#D4FF00] text-[#050505]' : 'hover:bg-[#141414]'
                }`}
              >
                <div className="flex items-center justify-between text-xs font-mono">
                  <span className={active ? 'font-bold text-[#050505]' : 'text-[#D4FF00]'}>
                    {c.case_id}
                  </span>
                  <span className={active ? 'text-[#050505]/80 tabular-nums' : 'text-[#737373] tabular-nums'}>
                    {c.ground_truth_count ?? 0} GT defect(s)
                  </span>
                </div>
                <p
                  className={`mt-1 text-xs font-medium line-clamp-2 ${
                    active ? 'text-[#050505]' : 'text-white'
                  }`}
                >
                  {c.title}
                </p>
                <div
                  className={`mt-1 font-mono text-[10px] uppercase tracking-wider ${
                    active ? 'text-[#050505]/75' : 'text-[#737373]'
                  }`}
                >
                  {c.requires_deployment_context
                    ? 'AWS Deployment Context'
                    : c.ground_truth_count === 0
                      ? 'False-Alarm Trap (0 defects)'
                      : 'Code-Only Context'}
                </div>
              </button>
            );
          })}
        </div>

        {/* Case inspector */}
        <div className="lg:col-span-8 space-y-6">
          {detail && (
            <>
              <div className="surface-panel p-6 space-y-5">
                <div>
                  <div className="flex flex-wrap items-center gap-2 text-xs font-mono text-[#8A8A8A]">
                    <span className="text-[#D4FF00] font-semibold">{detail.case.case_id}</span>
                    <span>·</span>
                    <span>
                      {shortSha(detail.case.base_commit)}..{shortSha(detail.case.head_commit)}
                    </span>
                    <span>·</span>
                    <span>patch sha256:{shortSha(detail.case.patch_sha256)}</span>
                  </div>
                  <h2 className="mt-2 font-display text-2xl text-white">{detail.case.title}</h2>
                  <p className="mt-2 text-sm text-[#D4D4D4] leading-relaxed">
                    {detail.case.summary}
                  </p>
                </div>

                <div>
                  <p className="font-mono text-[10px] tracking-[0.12em] uppercase text-[#8A8A8A] mb-2">
                    Pinned Unified Patch Diff (Inert Text — Never Executed)
                  </p>
                  <pre className="overflow-x-auto surface-inset p-4 text-xs font-mono leading-relaxed text-[#D4D4D4]">
                    {detail.case.patch_diff.split('\n').map((line, idx) => {
                      const cls =
                        line.startsWith('+') && !line.startsWith('+++')
                          ? 'text-[#D4FF00] bg-[#D4FF00]/10 -mx-4 px-4'
                          : line.startsWith('-') && !line.startsWith('---')
                            ? 'text-[#FF4D4D] bg-[#FF4D4D]/10 -mx-4 px-4'
                            : line.startsWith('@@')
                              ? 'text-white font-semibold'
                              : 'text-[#8A8A8A]';
                      return (
                        <div key={idx} className={cls}>
                          {line}
                        </div>
                      );
                    })}
                  </pre>
                </div>

                {detail.case.deployment_snapshot && (
                  <div>
                    <p className="font-mono text-[10px] tracking-[0.12em] uppercase text-[#D4FF00] mb-2">
                      AWS Deployment Snapshot (Provided Only to Deployment-Aware Runs)
                    </p>
                    <pre className="overflow-x-auto surface-inset p-4 text-xs font-mono text-[#D4D4D4]">
                      {JSON.stringify(detail.case.deployment_snapshot, null, 2)}
                    </pre>
                  </div>
                )}
              </div>

              {/* Ground Truth Section */}
              <div className="surface-panel p-6 space-y-5">
                <div className="flex flex-wrap items-center justify-between gap-4">
                  <div>
                    <h3 className="font-display text-xl text-white inline-flex items-center gap-2">
                      <Lock className="w-4 h-4 text-[#D4FF00]" />
                      ISOLATED GROUND TRUTH ({detail.ground_truth.length})
                    </h3>
                    <p className="text-xs text-[#8A8A8A] mt-0.5">
                      Maintained independently of reviewer outputs; never serialized to provider
                      adapters.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setShowAddGt((v) => !v)}
                    className="inline-flex items-center gap-1.5 btn-secondary px-3.5 py-2 text-[11px] whitespace-nowrap"
                  >
                    <Plus className="w-3.5 h-3.5" /> Add Ground Truth
                  </button>
                </div>

                {showAddGt && (
                  <form
                    onSubmit={handleAddGroundTruth}
                    className="surface-inset p-5 space-y-3.5"
                  >
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                      <input
                        type="text"
                        required
                        placeholder="File path (e.g. app/api/orders.py)"
                        value={filePath}
                        onChange={(e) => setFilePath(e.target.value)}
                        className="input-field px-3 py-2 text-xs font-mono"
                      />
                      <input
                        type="number"
                        required
                        min={1}
                        placeholder="Line start"
                        value={lineStart}
                        onChange={(e) => setLineStart(Number(e.target.value))}
                        className="input-field px-3 py-2 text-xs font-mono"
                      />
                      <input
                        type="number"
                        required
                        min={1}
                        placeholder="Line end"
                        value={lineEnd}
                        onChange={(e) => setLineEnd(Number(e.target.value))}
                        className="input-field px-3 py-2 text-xs font-mono"
                      />
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <select
                        value={expectedSeverity}
                        onChange={(e) => setExpectedSeverity(e.target.value as Severity)}
                        className="input-field px-3 py-2 text-xs"
                      >
                        <option value="critical">Critical</option>
                        <option value="high">High</option>
                        <option value="medium">Medium</option>
                        <option value="low">Low</option>
                        <option value="info">Info</option>
                      </select>
                      <select
                        value={category}
                        onChange={(e) => setCategory(e.target.value as FindingCategory)}
                        className="input-field px-3 py-2 text-xs"
                      >
                        <option value="security">Security</option>
                        <option value="correctness">Correctness</option>
                        <option value="reliability">Reliability</option>
                        <option value="performance">Performance</option>
                        <option value="maintainability">Maintainability</option>
                      </select>
                    </div>
                    <input
                      type="text"
                      required
                      minLength={5}
                      placeholder="Root cause summary"
                      value={rootCause}
                      onChange={(e) => setRootCause(e.target.value)}
                      className="w-full input-field px-3 py-2 text-xs"
                    />
                    <textarea
                      required
                      minLength={5}
                      rows={2}
                      placeholder="Detailed technical explanation"
                      value={explanation}
                      onChange={(e) => setExplanation(e.target.value)}
                      className="w-full input-field px-3 py-2 text-xs"
                    />
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <input
                        type="text"
                        required
                        placeholder="Verification method (e.g. pytest regression)"
                        value={verificationMethod}
                        onChange={(e) => setVerificationMethod(e.target.value)}
                        className="input-field px-3 py-2 text-xs"
                      />
                      <input
                        type="text"
                        required
                        placeholder="Evidence reference (e.g. app/api/orders.py:41-45)"
                        value={evidenceRef}
                        onChange={(e) => setEvidenceRef(e.target.value)}
                        className="input-field px-3 py-2 text-xs font-mono"
                      />
                    </div>
                    <label className="flex items-center gap-2 text-xs text-[#D4D4D4]">
                      <input
                        type="checkbox"
                        checked={requiresDeploy}
                        onChange={(e) => setRequiresDeploy(e.target.checked)}
                        className="accent-[#D4FF00]"
                      />
                      Requires deployment context to verify
                    </label>
                    {formErr && <p className="text-xs text-[#FF9999]">{formErr}</p>}
                    <div className="flex justify-end gap-2.5">
                      <button
                        type="button"
                        onClick={() => setShowAddGt(false)}
                        className="btn-secondary px-3.5 py-2 text-[11px]"
                      >
                        Cancel
                      </button>
                      <button
                        type="submit"
                        disabled={submitting}
                        className="btn-primary px-4 py-2 text-[11px]"
                      >
                        {submitting ? 'Saving...' : 'Save Ground Truth'}
                      </button>
                    </div>
                  </form>
                )}

                {detail.ground_truth.length === 0 ? (
                  <p className="text-xs text-[#A3A3A3] py-2">
                    Zero expected defects — this case is a controlled false-alarm trap verifying
                    that reviewers avoid spurious alerts on guarded code.
                  </p>
                ) : (
                  <div className="divide-y divide-[#1E1E1E]">
                    {detail.ground_truth.map((gt) => (
                      <div key={gt.gt_id} className="py-4 space-y-1.5">
                        <div className="flex flex-wrap items-center gap-2 text-xs font-mono">
                          <span className="text-white font-semibold">{gt.gt_id}</span>
                          <span className="text-[#555555]">·</span>
                          <span className={`uppercase ${severityTextClass(gt.expected_severity)}`}>
                            {gt.expected_severity}
                          </span>
                          <span className="text-[#555555]">·</span>
                          <span className="text-[#A3A3A3]">{gt.category}</span>
                          <span className="text-[#555555]">·</span>
                          <span className="text-[#D4D4D4]">
                            {gt.file_path}:{gt.line_start}-{gt.line_end}
                          </span>
                          {gt.requires_deployment_context && (
                            <>
                              <span className="text-[#555555]">·</span>
                              <span className="text-[#D4FF00]">deployment context required</span>
                            </>
                          )}
                        </div>
                        <p className="text-sm font-semibold text-white">{gt.root_cause}</p>
                        <p className="text-xs text-[#A3A3A3] leading-relaxed">{gt.explanation}</p>
                        <div className="text-[11px] text-[#737373] flex flex-wrap gap-x-4 gap-y-1">
                          <span>Verification: {gt.verification_method}</span>
                          <span className="font-mono">Evidence: {gt.evidence_reference}</span>
                          <span>Adjudication: {gt.adjudication_status}</span>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
