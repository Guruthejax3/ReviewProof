import React, { useState } from 'react';
import { Upload, X } from 'lucide-react';
import type { BenchmarkCase, Experiment, ProviderId, RunKind } from '../shared/types';
import { apiRequest, providerLabel } from '../lib/api';

interface ImportReviewModalProps {
  open: boolean;
  token: string | null;
  experiments: Experiment[];
  cases: BenchmarkCase[];
  defaultExperimentId?: string;
  defaultProvider?: ProviderId;
  defaultCaseId?: string;
  onRequireAuth: () => void;
  onClose: () => void;
  onImported: () => void;
}

const SAMPLE_PAYLOAD = JSON.stringify(
  {
    findings: [
      {
        file_path: 'app/api/orders.py',
        line_start: 41,
        line_end: 45,
        severity: 'critical',
        category: 'security',
        title: 'SQL injection via interpolated f-string query',
        description:
          'tenant_id, status, and sort_by are interpolated directly into SQL without bound parameters.',
        evidence: [
          {
            type: 'code',
            reference: 'app/api/orders.py:41-45',
            excerpt: 'stmt = f"SELECT ... WHERE tenant_id = \'{tenant_id}\'"',
          },
        ],
        confidence: 0.94,
      },
    ],
  },
  null,
  2
);

export function ImportReviewModal({
  open,
  token,
  experiments,
  cases,
  defaultExperimentId,
  defaultProvider = 'proofline',
  defaultCaseId,
  onRequireAuth,
  onClose,
  onImported,
}: ImportReviewModalProps) {
  const [experimentId, setExperimentId] = useState(
    defaultExperimentId || experiments[0]?.experiment_id || ''
  );
  const [caseId, setCaseId] = useState(defaultCaseId || cases[0]?.case_id || 'case-01');
  const [provider, setProvider] = useState<ProviderId>(defaultProvider);
  const [runKind, setRunKind] = useState<RunKind>('initial');
  const [idempotencyKey, setIdempotencyKey] = useState('');
  const [hasDeployCtx, setHasDeployCtx] = useState(defaultProvider === 'proofline');
  const [rawJson, setRawJson] = useState(SAMPLE_PAYLOAD);
  const [error, setError] = useState<string | null>(null);
  const [resultMsg, setResultMsg] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  if (!open) return null;

  const activeExperimentId = experimentId || experiments[0]?.experiment_id || '';

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!token) {
      onRequireAuth();
      return;
    }
    setError(null);
    setResultMsg(null);

    let parsedPayload: unknown;
    try {
      parsedPayload = JSON.parse(rawJson);
    } catch {
      setError('Raw review input is not valid JSON. Check syntax before importing.');
      return;
    }

    setSubmitting(true);
    try {
      const res = await apiRequest<{
        idempotent_replay: boolean;
        run_id?: string;
        findings_count?: number;
        message?: string;
      }>('/api/runs/import', {
        method: 'POST',
        token,
        body: {
          experiment_id: activeExperimentId,
          case_id: caseId,
          provider,
          run_kind: runKind,
          idempotency_key: idempotencyKey.trim() || undefined,
          has_deployment_context: hasDeployCtx,
          source_mode: provider === 'proofline' ? 'cli_import' : 'manual_json_import',
          raw_payload: parsedPayload,
        },
      });
      if (res.idempotent_replay) {
        setResultMsg(res.message || 'Idempotent replay suppressed; existing run preserved.');
      } else {
        setResultMsg(
          `Preserved raw response and normalized ${res.findings_count ?? 0} finding(s) under run ${res.run_id}.`
        );
        onImported();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Import failed');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/85 p-4"
      role="dialog"
      aria-modal="true"
    >
      <div className="w-full max-w-2xl max-h-[90vh] overflow-y-auto bg-[#080808] border border-[#2E2E2E] p-7">
        <div className="flex items-start justify-between gap-4 mb-6">
          <div>
            <p className="font-mono text-[11px] tracking-[0.14em] uppercase text-[#D4FF00]">
              Lossless Ingestion
            </p>
            <h2 className="mt-1 font-display text-3xl leading-none text-white">
              Import Reviewer JSON
            </h2>
            <p className="mt-2 text-xs text-[#A3A3A3] leading-relaxed">
              Preserves the unmodified raw payload in immutable storage, normalizes every finding,
              and runs deterministic evaluation against independent ground truth.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 text-[#8A8A8A] hover:text-white border border-transparent hover:border-[#303030] transition-colors"
            aria-label="Close import modal"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block font-mono text-[10px] tracking-[0.1em] uppercase text-white mb-1.5">
                Experiment
              </label>
              <select
                value={activeExperimentId}
                onChange={(e) => setExperimentId(e.target.value)}
                className="w-full input-field px-3 py-2 text-xs"
              >
                {experiments.map((exp) => (
                  <option key={exp.experiment_id} value={exp.experiment_id}>
                    {exp.name}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block font-mono text-[10px] tracking-[0.1em] uppercase text-white mb-1.5">
                Benchmark Case
              </label>
              <select
                value={caseId}
                onChange={(e) => setCaseId(e.target.value)}
                className="w-full input-field px-3 py-2 text-xs font-mono"
              >
                {cases.map((c) => (
                  <option key={c.case_id} value={c.case_id}>
                    {c.case_id} — {c.title.slice(0, 36)}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block font-mono text-[10px] tracking-[0.1em] uppercase text-white mb-1.5">
                Provider
              </label>
              <select
                value={provider}
                onChange={(e) => {
                  const p = e.target.value as ProviderId;
                  setProvider(p);
                  setHasDeployCtx(p === 'proofline');
                }}
                className="w-full input-field px-3 py-2 text-xs"
              >
                {(['proofline', 'greptile', 'github_copilot'] as ProviderId[]).map((p) => (
                  <option key={p} value={p}>
                    {providerLabel(p)}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end">
            <div>
              <label className="block font-mono text-[10px] tracking-[0.1em] uppercase text-white mb-1.5">
                Attempt Kind
              </label>
              <select
                value={runKind}
                onChange={(e) => setRunKind(e.target.value as RunKind)}
                className="w-full input-field px-3 py-2 text-xs"
              >
                <option value="initial">Initial run</option>
                <option value="retry">Explicit retry</option>
                <option value="intentional_repeat">Intentional repeat (repeatability)</option>
              </select>
            </div>

            <div>
              <label className="block font-mono text-[10px] tracking-[0.1em] uppercase text-white mb-1.5">
                Idempotency Key
              </label>
              <input
                type="text"
                value={idempotencyKey}
                onChange={(e) => setIdempotencyKey(e.target.value)}
                placeholder="e.g. pr-42-attempt-1"
                className="w-full input-field px-3 py-2 text-xs font-mono"
              />
            </div>

            <label className="flex items-center gap-2 text-xs text-[#D4D4D4] pb-2 cursor-pointer">
              <input
                type="checkbox"
                checked={hasDeployCtx}
                onChange={(e) => setHasDeployCtx(e.target.checked)}
                className="accent-[#D4FF00]"
              />
              Deployment context
            </label>
          </div>

          <div>
            <div className="flex items-center justify-between mb-1.5">
              <label className="font-mono text-[10px] tracking-[0.1em] uppercase text-white">
                Raw Reviewer Output JSON
              </label>
              <button
                type="button"
                onClick={() => setRawJson(SAMPLE_PAYLOAD)}
                className="font-mono text-[11px] uppercase text-[#D4FF00] hover:underline"
              >
                Reset template
              </button>
            </div>
            <textarea
              value={rawJson}
              onChange={(e) => setRawJson(e.target.value)}
              rows={11}
              spellCheck={false}
              className="w-full input-field p-3.5 text-xs font-mono leading-relaxed"
            />
          </div>

          {error && (
            <div className="border border-[#FF4D4D] bg-[#240707] px-3.5 py-2.5 text-xs text-[#FF9999]">
              {error}
            </div>
          )}
          {resultMsg && (
            <div className="border border-[#D4FF00] bg-[#161B00] px-3.5 py-2.5 text-xs text-[#E8FF75]">
              {resultMsg}
            </div>
          )}

          <div className="flex items-center justify-end gap-3 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="btn-secondary px-4 py-2.5 text-xs whitespace-nowrap"
            >
              Close
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="inline-flex items-center gap-2 btn-primary px-5 py-2.5 text-xs disabled:opacity-50 whitespace-nowrap"
            >
              <Upload className="w-3.5 h-3.5" />
              {submitting ? 'Evaluating...' : 'Import & Evaluate'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
