import React, { useEffect, useState } from 'react';
import { Check, Search } from 'lucide-react';
import type {
  BenchmarkCase,
  EvaluationDecision,
  FindingClassification,
  GroundTruthDefect,
  NormalizedFinding,
  ProviderId,
} from '../shared/types';
import {
  apiRequest,
  classificationTextClass,
  fmtDateTime,
  providerLabel,
  severityTextClass,
  shortSha,
} from '../lib/api';

interface FindingWithDecision {
  finding: NormalizedFinding;
  decision: EvaluationDecision | null;
}

interface FindingExplorerViewProps {
  cases: BenchmarkCase[];
  refreshKey: number;
  onInspectEvidence: (findingId: string) => void;
}

export function FindingExplorerView({
  cases,
  refreshKey,
  onInspectEvidence,
}: FindingExplorerViewProps) {
  const [items, setItems] = useState<FindingWithDecision[]>([]);
  const [provider, setProvider] = useState('all');
  const [severity, setSeverity] = useState('all');
  const [category, setCategory] = useState('all');
  const [caseId, setCaseId] = useState('all');
  const [classification, setClassification] = useState('all');
  const [evidenceType, setEvidenceType] = useState('all');
  const [search, setSearch] = useState('');

  useEffect(() => {
    const params = new URLSearchParams();
    if (provider !== 'all') params.set('provider', provider);
    if (severity !== 'all') params.set('severity', severity);
    if (category !== 'all') params.set('category', category);
    if (caseId !== 'all') params.set('case_id', caseId);
    if (classification !== 'all') params.set('classification', classification);
    if (evidenceType !== 'all') params.set('evidence_type', evidenceType);
    if (search.trim()) params.set('search', search.trim());

    let active = true;
    apiRequest<{ findings: FindingWithDecision[] }>(`/api/findings?${params.toString()}`)
      .then((res) => {
        if (active) setItems(res.findings);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [provider, severity, category, caseId, classification, evidenceType, search, refreshKey]);

  return (
    <div className="space-y-7">
      <div className="border-b border-[#222222] pb-6">
        <p className="font-mono text-[11px] tracking-[0.16em] uppercase text-[#D4FF00]">
          Normalized Schema Ledger
        </p>
        <h1 className="mt-1 font-display text-4xl sm:text-5xl leading-none text-white">
          FINDING EXPLORER
        </h1>
        <p className="mt-2.5 text-sm text-[#A3A3A3]">
          Filter normalized findings across providers, severities, categories, evaluation status,
          and evidence grounding. Click any finding to inspect raw evidence and adjudicate.
        </p>
      </div>

      {/* Filter toolbar */}
      <div className="surface-panel p-4 grid grid-cols-2 md:grid-cols-4 lg:grid-cols-7 gap-3">
        <div className="col-span-2 md:col-span-4 lg:col-span-2 relative">
          <Search className="w-3.5 h-3.5 text-[#737373] absolute left-3 top-2.5" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search title, file path, description..."
            className="w-full input-field pl-8 pr-3 py-2 text-xs"
          />
        </div>

        <select
          value={provider}
          onChange={(e) => setProvider(e.target.value)}
          className="input-field px-2.5 py-2 text-xs"
        >
          <option value="all">All providers</option>
          {(['proofline', 'greptile', 'github_copilot'] as ProviderId[]).map((p) => (
            <option key={p} value={p}>
              {providerLabel(p)}
            </option>
          ))}
        </select>

        <select
          value={severity}
          onChange={(e) => setSeverity(e.target.value)}
          className="input-field px-2.5 py-2 text-xs"
        >
          <option value="all">All severities</option>
          <option value="critical">Critical</option>
          <option value="high">High</option>
          <option value="medium">Medium</option>
          <option value="low">Low</option>
          <option value="info">Info</option>
        </select>

        <select
          value={category}
          onChange={(e) => setCategory(e.target.value)}
          className="input-field px-2.5 py-2 text-xs"
        >
          <option value="all">All categories</option>
          <option value="security">Security</option>
          <option value="correctness">Correctness</option>
          <option value="reliability">Reliability</option>
          <option value="performance">Performance</option>
          <option value="maintainability">Maintainability</option>
        </select>

        <select
          value={caseId}
          onChange={(e) => setCaseId(e.target.value)}
          className="input-field px-2.5 py-2 text-xs font-mono"
        >
          <option value="all">All cases</option>
          {cases.map((c) => (
            <option key={c.case_id} value={c.case_id}>
              {c.case_id}
            </option>
          ))}
        </select>

        <select
          value={classification}
          onChange={(e) => setClassification(e.target.value)}
          className="input-field px-2.5 py-2 text-xs"
        >
          <option value="all">All verdicts</option>
          <option value="TP">TP</option>
          <option value="FP">FP</option>
          <option value="AMBIGUOUS">AMBIGUOUS</option>
          <option value="DUPLICATE">DUPLICATE</option>
          <option value="DISCOVERED_VALID">DISCOVERED_VALID</option>
          <option value="UNSUPPORTED">UNSUPPORTED</option>
        </select>

        <select
          value={evidenceType}
          onChange={(e) => setEvidenceType(e.target.value)}
          className="input-field px-2.5 py-2 text-xs"
        >
          <option value="all">All evidence</option>
          <option value="code">Code evidence</option>
          <option value="deployment">Deployment evidence</option>
          <option value="mixed">Mixed (code + deploy)</option>
          <option value="none">No evidence</option>
        </select>
      </div>

      <div className="surface-panel overflow-hidden">
        <div className="px-5 py-3 border-b border-[#222222] flex items-center justify-between text-xs text-[#8A8A8A]">
          <span className="font-mono tabular-nums text-[#D4FF00]">
            {items.length} MATCHING FINDING(S)
          </span>
          <span className="font-mono text-[11px]">
            Click any row to open full evidence trace & adjudication
          </span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs border-collapse">
            <thead>
              <tr className="border-b border-[#262626] font-mono text-[10px] uppercase tracking-wider text-[#8A8A8A] bg-[#080808]">
                <th className="py-3 px-4 font-medium">Finding & Location</th>
                <th className="py-3 px-2.5 font-medium">Provider / Case</th>
                <th className="py-3 px-2.5 font-medium">Severity / Category</th>
                <th className="py-3 px-2.5 font-medium">Evidence</th>
                <th className="py-3 px-2.5 font-medium">Verdict</th>
                <th className="py-3 px-4 text-right font-medium">Match Score</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#1E1E1E]">
              {items.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-10 text-center text-[#8A8A8A]">
                    No findings match the current filter criteria.
                  </td>
                </tr>
              ) : (
                items.map(({ finding, decision }) => (
                  <tr
                    key={finding.finding_id}
                    onClick={() => onInspectEvidence(finding.finding_id)}
                    className="hover:bg-[#141414] cursor-pointer transition-colors"
                  >
                    <td className="py-3.5 px-4 max-w-md">
                      <div className="font-semibold text-white">{finding.title}</div>
                      <div className="mt-0.5 font-mono text-[11px] text-[#737373]">
                        {finding.file_path}:{finding.line_start}-{finding.line_end} ·{' '}
                        {finding.finding_id}
                      </div>
                    </td>
                    <td className="py-3.5 px-2.5 whitespace-nowrap">
                      <div className="text-white">{providerLabel(finding.provider)}</div>
                      <div className="font-mono text-[11px] text-[#737373]">{finding.case_id}</div>
                    </td>
                    <td className="py-3.5 px-2.5 whitespace-nowrap">
                      <span className={`font-mono uppercase ${severityTextClass(finding.severity)}`}>
                        {finding.severity}
                      </span>
                      <span className="text-[#737373]"> · {finding.category}</span>
                    </td>
                    <td className="py-3.5 px-2.5 font-mono text-[11px] text-[#D4D4D4] whitespace-nowrap">
                      {finding.evidence_type} ({finding.evidence.length})
                    </td>
                    <td className="py-3.5 px-2.5 whitespace-nowrap">
                      <span
                        className={`font-mono ${classificationTextClass(decision?.classification)}`}
                      >
                        {decision?.classification ?? 'UNEVALUATED'}
                      </span>
                      {decision?.decision_source === 'human_adjudication' && (
                        <div className="font-mono text-[10px] text-[#D4FF00]">
                          human adjudicated
                        </div>
                      )}
                    </td>
                    <td className="py-3.5 px-4 text-right font-mono tabular-nums text-white">
                      {decision ? decision.match_score.toFixed(2) : '—'}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

interface TraceResponse {
  finding: NormalizedFinding;
  decision: EvaluationDecision | null;
  raw_review: {
    raw_review_id: string;
    source_mode: string;
    payload_sha256: string;
    payload_json: string;
    received_at: string;
  } | null;
  benchmark_case: BenchmarkCase | null;
  matched_ground_truth: GroundTruthDefect | null;
  case_ground_truths: GroundTruthDefect[];
}

interface EvidenceVerificationViewProps {
  selectedFindingId: string | null;
  token: string | null;
  refreshKey: number;
  onRequireAuth: () => void;
  onSelectFinding: (id: string) => void;
  onRefresh: () => void;
}

export function EvidenceVerificationView({
  selectedFindingId,
  token,
  refreshKey,
  onRequireAuth,
  onSelectFinding,
  onRefresh,
}: EvidenceVerificationViewProps) {
  const [queue, setQueue] = useState<FindingWithDecision[]>([]);
  const [trace, setTrace] = useState<TraceResponse | null>(null);

  const [classification, setClassification] = useState<FindingClassification>('TP');
  const [matchedGtId, setMatchedGtId] = useState<string>('');
  const [reason, setReason] = useState('');
  const [reviewerNotes, setReviewerNotes] = useState('');
  const [promoteGt, setPromoteGt] = useState(false);
  const [saveMsg, setSaveMsg] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    apiRequest<{ findings: FindingWithDecision[] }>('/api/findings')
      .then((res) => {
        setQueue(res.findings);
        if (!selectedFindingId && res.findings.length > 0) {
          const firstAmbiguous = res.findings.find(
            (f) => f.decision?.classification === 'AMBIGUOUS'
          );
          onSelectFinding((firstAmbiguous ?? res.findings[0]).finding.finding_id);
        }
      })
      .catch(() => {});
  }, [refreshKey, selectedFindingId, onSelectFinding]);

  useEffect(() => {
    if (!selectedFindingId) return;
    let active = true;
    setSaveMsg(null);
    apiRequest<TraceResponse>(`/api/findings/${selectedFindingId}/trace`)
      .then((res) => {
        if (!active) return;
        setTrace(res);
        setClassification(res.decision?.classification ?? 'TP');
        setMatchedGtId(res.decision?.matched_gt_id ?? '');
        setReason(res.decision?.reason ?? '');
        setReviewerNotes(res.decision?.reviewer_notes ?? '');
        setPromoteGt(false);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [selectedFindingId, refreshKey]);

  async function handleAdjudicate(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedFindingId) return;
    if (!token) {
      onRequireAuth();
      return;
    }
    setSaving(true);
    setSaveMsg(null);
    try {
      await apiRequest(`/api/adjudications/${selectedFindingId}`, {
        method: 'POST',
        token,
        body: {
          classification,
          matched_gt_id: matchedGtId || null,
          reason: reason.trim(),
          reviewer_notes: reviewerNotes.trim() || undefined,
          promote_to_ground_truth: classification === 'DISCOVERED_VALID' && promoteGt,
        },
      });
      setSaveMsg('Human adjudication saved and audit-logged. Metrics updated immediately.');
      onRefresh();
    } catch (err) {
      setSaveMsg(err instanceof Error ? err.message : 'Failed to save adjudication');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-7">
      <div className="border-b border-[#222222] pb-6">
        <p className="font-mono text-[11px] tracking-[0.16em] uppercase text-[#D4FF00]">
          Provenance & Audit Trail
        </p>
        <h1 className="mt-1 font-display text-4xl sm:text-5xl leading-none text-white">
          EVIDENCE VERIFICATION & ADJUDICATION
        </h1>
        <p className="mt-2.5 text-sm text-[#A3A3A3] max-w-3xl">
          End-to-end provenance chain from unmodified raw reviewer JSON to commit SHA, patch diff,
          ground-truth reference, deterministic match score breakdown, and auditable adjudication.
        </p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Finding list prioritizing AMBIGUOUS */}
        <div className="lg:col-span-4 surface-panel max-h-[75vh] overflow-y-auto divide-y divide-[#1E1E1E]">
          {[...queue]
            .sort((a, b) => {
              const aAmb = a.decision?.classification === 'AMBIGUOUS' ? 0 : 1;
              const bAmb = b.decision?.classification === 'AMBIGUOUS' ? 0 : 1;
              return aAmb - bAmb;
            })
            .map(({ finding, decision }) => {
              const active = finding.finding_id === selectedFindingId;
              return (
                <button
                  key={finding.finding_id}
                  type="button"
                  onClick={() => onSelectFinding(finding.finding_id)}
                  className={`w-full text-left px-4 py-3.5 transition-colors ${
                    active ? 'bg-[#D4FF00] text-[#050505]' : 'hover:bg-[#141414]'
                  }`}
                >
                  <div className="flex items-center justify-between text-[11px] font-mono">
                    <span
                      className={
                        active
                          ? 'font-bold text-[#050505]'
                          : classificationTextClass(decision?.classification)
                      }
                    >
                      {decision?.classification ?? 'UNEVALUATED'}
                    </span>
                    <span className={active ? 'text-[#050505]/80' : 'text-[#737373]'}>
                      {providerLabel(finding.provider)} · {finding.case_id}
                    </span>
                  </div>
                  <p
                    className={`mt-1 text-xs font-medium line-clamp-2 ${
                      active ? 'text-[#050505]' : 'text-white'
                    }`}
                  >
                    {finding.title}
                  </p>
                  <div
                    className={`mt-0.5 text-[11px] font-mono ${
                      active ? 'text-[#050505]/70' : 'text-[#737373]'
                    }`}
                  >
                    {finding.file_path}:{finding.line_start}-{finding.line_end}
                  </div>
                </button>
              );
            })}
        </div>

        {/* Full Trace & Adjudication Workbench */}
        <div className="lg:col-span-8 space-y-6">
          {trace && (
            <>
              <div className="surface-panel p-6 space-y-5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="text-xs font-mono text-[#8A8A8A]">
                    <span className="text-white">{trace.finding.finding_id}</span> ·{' '}
                    {providerLabel(trace.finding.provider)} · {trace.finding.case_id} ·{' '}
                    {trace.finding.file_path}:{trace.finding.line_start}-{trace.finding.line_end}
                  </div>
                  <span
                    className={`text-xs font-mono ${classificationTextClass(
                      trace.decision?.classification
                    )}`}
                  >
                    {trace.decision?.classification ?? 'UNEVALUATED'} (
                    {trace.decision?.decision_source ?? 'deterministic'})
                  </span>
                </div>

                <div>
                  <h2 className="font-display text-2xl text-white">{trace.finding.title}</h2>
                  <p className="mt-2 text-sm text-[#D4D4D4] leading-relaxed">
                    {trace.finding.description}
                  </p>
                </div>

                {/* Cited Evidence */}
                <div className="pt-4 border-t border-[#202020]">
                  <p className="font-mono text-[10px] tracking-[0.12em] uppercase text-[#8A8A8A] mb-2.5">
                    Reviewer Evidence Citations ({trace.finding.evidence_type})
                  </p>
                  {trace.finding.evidence.length === 0 ? (
                    <p className="text-xs text-[#FF9999]">
                      No code or deployment evidence references supplied by reviewer.
                    </p>
                  ) : (
                    <div className="space-y-2">
                      {trace.finding.evidence.map((ev, i) => (
                        <div key={i} className="surface-inset px-3.5 py-2.5 text-xs">
                          <div className="font-mono text-[11px] text-[#D4FF00]">
                            [{ev.type}] {ev.reference}
                          </div>
                          <div className="mt-1 font-mono text-[#E5E5E5]">{ev.excerpt}</div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {/* Deterministic Match Score Breakdown */}
                {trace.decision && (
                  <div className="pt-4 border-t border-[#202020] space-y-2.5">
                    <p className="font-mono text-[10px] tracking-[0.12em] uppercase text-[#8A8A8A]">
                      Auditable Evaluation Decision & Score Breakdown
                    </p>
                    <p className="text-xs text-[#E5E5E5]">{trace.decision.reason}</p>
                    <div className="grid grid-cols-2 sm:grid-cols-5 border border-[#242424] divide-x divide-[#242424] bg-[#050505] font-mono text-[11px] tabular-nums">
                      <div className="p-3">
                        <div className="text-[#737373]">TOTAL</div>
                        <div className="text-[#D4FF00] font-bold text-sm mt-0.5">
                          {trace.decision.match_score.toFixed(3)}
                        </div>
                      </div>
                      <div className="p-3">
                        <div className="text-[#737373]">FILE (0.30)</div>
                        <div className="text-white mt-0.5">
                          {trace.decision.score_breakdown.file_score.toFixed(2)}
                        </div>
                      </div>
                      <div className="p-3">
                        <div className="text-[#737373]">LINES (0.25)</div>
                        <div className="text-white mt-0.5">
                          {trace.decision.score_breakdown.line_score.toFixed(2)}
                        </div>
                      </div>
                      <div className="p-3">
                        <div className="text-[#737373]">CAUSE (0.30)</div>
                        <div className="text-white mt-0.5">
                          {trace.decision.score_breakdown.root_cause_score.toFixed(3)}
                        </div>
                      </div>
                      <div className="p-3">
                        <div className="text-[#737373]">EVID (0.15)</div>
                        <div className="text-white mt-0.5">
                          {trace.decision.score_breakdown.evidence_score.toFixed(3)}
                        </div>
                      </div>
                    </div>
                  </div>
                )}

                {/* Ground Truth Reference & Provenance */}
                <div className="pt-4 border-t border-[#202020] grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
                  <div>
                    <p className="font-mono text-[10px] tracking-[0.12em] uppercase text-[#8A8A8A] mb-1.5">
                      Matched Ground Truth
                    </p>
                    {trace.matched_ground_truth ? (
                      <div className="text-[#D4D4D4] space-y-1">
                        <div className="font-mono text-[#D4FF00]">
                          {trace.matched_ground_truth.gt_id} ·{' '}
                          {trace.matched_ground_truth.expected_severity}
                        </div>
                        <div className="text-white">{trace.matched_ground_truth.root_cause}</div>
                        <div className="font-mono text-[11px] text-[#737373]">
                          {trace.matched_ground_truth.evidence_reference}
                        </div>
                      </div>
                    ) : (
                      <p className="text-[#737373]">No matched ground-truth defect.</p>
                    )}
                  </div>

                  <div>
                    <p className="font-mono text-[10px] tracking-[0.12em] uppercase text-[#8A8A8A] mb-1.5">
                      Immutable Commit & Raw Provenance
                    </p>
                    <div className="font-mono text-[11px] text-[#D4D4D4] space-y-0.5">
                      <div>
                        Commit: {shortSha(trace.benchmark_case?.base_commit)}..
                        {shortSha(trace.benchmark_case?.head_commit)}
                      </div>
                      <div>Raw Ref: {trace.raw_review?.raw_review_id ?? '—'}</div>
                      <div>Payload SHA: {shortSha(trace.raw_review?.payload_sha256)}</div>
                      <div>Received: {fmtDateTime(trace.raw_review?.received_at)}</div>
                    </div>
                  </div>
                </div>
              </div>

              {/* Human Adjudication Form */}
              <form onSubmit={handleAdjudicate} className="surface-panel p-6 space-y-4">
                <h3 className="font-display text-xl text-white">HUMAN ADJUDICATION DECISION</h3>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                  <div>
                    <label className="block font-mono text-[10px] tracking-[0.12em] uppercase text-[#8A8A8A] mb-1.5">
                      Classification
                    </label>
                    <select
                      value={classification}
                      onChange={(e) => setClassification(e.target.value as FindingClassification)}
                      className="w-full input-field px-3 py-2 text-xs"
                    >
                      <option value="TP">TP — Verified Ground-Truth Match</option>
                      <option value="DISCOVERED_VALID">
                        DISCOVERED_VALID — Real Defect Not in Original Answer Key
                      </option>
                      <option value="FP">FP — False Positive</option>
                      <option value="DUPLICATE">DUPLICATE — Redundant Root Cause</option>
                      <option value="UNSUPPORTED">UNSUPPORTED — Missing Evidence</option>
                      <option value="UNAVAILABLE_CONTEXT">
                        UNAVAILABLE_CONTEXT — Missing Deployment Context
                      </option>
                      <option value="AMBIGUOUS">AMBIGUOUS — Needs Further Review</option>
                    </select>
                  </div>

                  <div>
                    <label className="block font-mono text-[10px] tracking-[0.12em] uppercase text-[#8A8A8A] mb-1.5">
                      Link Ground Truth (Optional)
                    </label>
                    <select
                      value={matchedGtId}
                      onChange={(e) => setMatchedGtId(e.target.value)}
                      className="w-full input-field px-3 py-2 text-xs font-mono"
                    >
                      <option value="">None</option>
                      {trace.case_ground_truths.map((gt) => (
                        <option key={gt.gt_id} value={gt.gt_id}>
                          {gt.gt_id} ({gt.file_path}:{gt.line_start})
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div>
                  <label className="block font-mono text-[10px] tracking-[0.12em] uppercase text-[#8A8A8A] mb-1.5">
                    Adjudication Rationale (Required)
                  </label>
                  <textarea
                    required
                    minLength={5}
                    rows={2}
                    value={reason}
                    onChange={(e) => setReason(e.target.value)}
                    className="w-full input-field px-3 py-2 text-xs"
                  />
                </div>

                <div>
                  <label className="block font-mono text-[10px] tracking-[0.12em] uppercase text-[#8A8A8A] mb-1.5">
                    Reviewer Notes / Verification Steps (Optional)
                  </label>
                  <input
                    type="text"
                    value={reviewerNotes}
                    onChange={(e) => setReviewerNotes(e.target.value)}
                    placeholder="e.g. Verified SSRF token leak by inspecting partner_sync.py:25 redirect path"
                    className="w-full input-field px-3 py-2 text-xs"
                  />
                </div>

                {classification === 'DISCOVERED_VALID' && (
                  <label className="flex items-center gap-2 text-xs text-[#D4FF00] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={promoteGt}
                      onChange={(e) => setPromoteGt(e.target.checked)}
                      className="accent-[#D4FF00]"
                    />
                    Promote this discovered defect into the independent ground-truth table for
                    future evaluations
                  </label>
                )}

                {saveMsg && (
                  <div className="border border-[#D4FF00] bg-[#141900] px-3.5 py-2.5 text-xs text-[#E8FF75]">
                    {saveMsg}
                  </div>
                )}

                <div className="flex justify-end">
                  <button
                    type="submit"
                    disabled={saving}
                    className="inline-flex items-center gap-1.5 btn-primary px-5 py-2.5 text-xs disabled:opacity-50 whitespace-nowrap"
                  >
                    <Check className="w-3.5 h-3.5" />
                    {saving ? 'Recording...' : 'Record Adjudication'}
                  </button>
                </div>
              </form>

              {/* Raw Unmodified Payload */}
              {trace.raw_review && (
                <div className="surface-panel p-6 space-y-3">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-display text-lg text-white">
                      ORIGINAL RAW RESPONSE ({trace.raw_review.raw_review_id})
                    </span>
                    <span className="font-mono text-[#737373]">
                      source: {trace.raw_review.source_mode}
                    </span>
                  </div>
                  <pre className="overflow-x-auto max-h-64 surface-inset p-3.5 text-xs font-mono text-[#A3A3A3]">
                    {trace.raw_review.payload_json}
                  </pre>
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
