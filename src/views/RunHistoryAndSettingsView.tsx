import React, { useEffect, useState } from 'react';
import { RotateCcw, Shield } from 'lucide-react';
import type { AuditLogEntry, ReviewRun } from '../shared/types';
import {
  apiRequest,
  fmtDateTime,
  providerLabel,
  runStatusTextClass,
  type AuthState,
} from '../lib/api';

interface RunHistoryViewProps {
  token: string | null;
  refreshKey: number;
  onRequireAuth: () => void;
  onRefresh: () => void;
}

export function RunHistoryView({
  token,
  refreshKey,
  onRequireAuth,
  onRefresh,
}: RunHistoryViewProps) {
  const [runs, setRuns] = useState<ReviewRun[]>([]);
  const [statusFilter, setStatusFilter] = useState('all');
  const [recoverTarget, setRecoverTarget] = useState<ReviewRun | null>(null);
  const [recoveryJson, setRecoveryJson] = useState(
    JSON.stringify(
      {
        findings: [
          {
            file_path: 'app/services/analytics_cache.py',
            line_start: 31,
            line_end: 36,
            severity: 'critical',
            category: 'security',
            title: 'Cross-tenant cache key collision omits tenant_id',
            description: 'cache_key omits tenant_id so cached reports leak across tenants.',
            evidence: [
              {
                type: 'code',
                reference: 'app/services/analytics_cache.py:31-36',
                excerpt: 'cache_key = f"analytics:{report_name}:{window}"',
              },
            ],
          },
        ],
      },
      null,
      2
    )
  );
  const [feedback, setFeedback] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const query = statusFilter === 'all' ? '' : `?status=${statusFilter}`;
    apiRequest<{ runs: ReviewRun[] }>(`/api/runs${query}`)
      .then((res) => setRuns(res.runs))
      .catch(() => {});
  }, [statusFilter, refreshKey]);

  async function handleRecoverSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!recoverTarget) return;
    if (!token) {
      onRequireAuth();
      return;
    }

    let payload: unknown;
    try {
      payload = JSON.parse(recoveryJson);
    } catch {
      setFeedback('Recovery JSON is malformed.');
      return;
    }

    setBusy(true);
    setFeedback(null);
    try {
      const res = await apiRequest<{ run_id: string; findings_count?: number }>(
        `/api/runs/${recoverTarget.run_id}/recover`,
        {
          method: 'POST',
          token,
          body: { raw_payload: payload },
        }
      );
      setFeedback(
        `Recovered ${recoverTarget.run_id} via new retry attempt ${res.run_id} (${res.findings_count ?? 0} finding(s)). Previous interrupted record preserved.`
      );
      setRecoverTarget(null);
      onRefresh();
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Recovery failed');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-7">
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-[#222222] pb-6">
        <div>
          <p className="font-mono text-[11px] tracking-[0.16em] uppercase text-[#D4FF00]">
            Execution Lineage
          </p>
          <h1 className="mt-1 font-display text-4xl sm:text-5xl leading-none text-white">
            RUN HISTORY & RECOVERY
          </h1>
          <p className="mt-2.5 text-sm text-[#A3A3A3] max-w-3xl">
            Immutable execution ledger with idempotency keys, explicit retry lineage, and
            distinction between failure retries and intentional repeatability sweeps.
          </p>
        </div>

        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className="input-field px-3.5 py-2.5 text-xs"
        >
          <option value="all">All run statuses</option>
          <option value="completed">Completed</option>
          <option value="interrupted">Interrupted</option>
          <option value="quota_exhausted">Quota exhausted</option>
          <option value="rate_limited">Rate limited</option>
          <option value="timed_out">Timed out</option>
          <option value="failed">Failed</option>
          <option value="pending">Pending</option>
        </select>
      </div>

      {feedback && (
        <div className="border border-[#D4FF00] bg-[#141900] px-4 py-3 text-xs text-[#E8FF75]">
          {feedback}
        </div>
      )}

      {recoverTarget && (
        <form
          onSubmit={handleRecoverSubmit}
          className="border border-[#D4FF00] bg-[#0B0B0B] p-6 space-y-4"
        >
          <div className="flex items-center justify-between">
            <h2 className="font-display text-xl text-white">
              RECOVER RUN: {recoverTarget.run_id} ({providerLabel(recoverTarget.provider)} ·{' '}
              {recoverTarget.case_id})
            </h2>
            <button
              type="button"
              onClick={() => setRecoverTarget(null)}
              className="font-mono text-xs uppercase text-[#8A8A8A] hover:text-white"
            >
              Cancel
            </button>
          </div>
          <p className="text-xs text-[#A3A3A3]">
            Creates child attempt #{recoverTarget.attempt_number + 1} (`run_kind=retry`,
            `parent_run_id={recoverTarget.run_id}`) without modifying the original failed/interrupted
            record.
          </p>
          <textarea
            rows={8}
            value={recoveryJson}
            onChange={(e) => setRecoveryJson(e.target.value)}
            spellCheck={false}
            className="w-full input-field p-3.5 text-xs font-mono"
          />
          <div className="flex justify-end">
            <button
              type="submit"
              disabled={busy}
              className="inline-flex items-center gap-1.5 btn-primary px-5 py-2.5 text-xs"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              {busy ? 'Recovering...' : 'Create Auditable Retry'}
            </button>
          </div>
        </form>
      )}

      <div className="surface-panel overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs border-collapse">
            <thead>
              <tr className="border-b border-[#262626] font-mono text-[10px] uppercase tracking-wider text-[#8A8A8A] bg-[#080808]">
                <th className="py-3 px-4 font-medium">Run ID & Parent</th>
                <th className="py-3 px-2.5 font-medium">Provider / Case</th>
                <th className="py-3 px-2.5 font-medium">Attempt / Kind</th>
                <th className="py-3 px-2.5 font-medium">Status</th>
                <th className="py-3 px-2.5 font-medium">Idempotency Key</th>
                <th className="py-3 px-2.5 text-right font-medium">Findings</th>
                <th className="py-3 px-4 text-right font-medium">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#1E1E1E] font-mono tabular-nums">
              {runs.map((run) => (
                <tr key={run.run_id} className="hover:bg-[#141414]">
                  <td className="py-3.5 px-4">
                    <div className="text-white">{run.run_id}</div>
                    {run.parent_run_id && (
                      <div className="text-[10px] text-[#D4FF00]">
                        retry of {run.parent_run_id}
                      </div>
                    )}
                    <div className="text-[10px] text-[#666666]">{fmtDateTime(run.started_at)}</div>
                  </td>
                  <td className="py-3.5 px-2.5">
                    <div className="font-sans font-semibold text-white">
                      {providerLabel(run.provider)}
                    </div>
                    <div className="text-[11px] text-[#8A8A8A]">{run.case_id}</div>
                  </td>
                  <td className="py-3.5 px-2.5 text-[#D4D4D4]">
                    #{run.attempt_number} · {run.run_kind}
                  </td>
                  <td className="py-3.5 px-2.5">
                    <div className={`uppercase ${runStatusTextClass(run.status)}`}>{run.status}</div>
                    {run.error_code && (
                      <div className="text-[10px] text-[#8A8A8A] max-w-[180px] truncate">
                        {run.error_code}
                      </div>
                    )}
                  </td>
                  <td className="py-3.5 px-2.5 text-[11px] text-[#737373] max-w-[200px] truncate">
                    {run.idempotency_key}
                  </td>
                  <td className="py-3.5 px-2.5 text-right text-white">{run.findings_count}</td>
                  <td className="py-3.5 px-4 text-right">
                    {run.status !== 'completed' ? (
                      <button
                        type="button"
                        onClick={() => setRecoverTarget(run)}
                        className="inline-flex items-center gap-1 font-mono text-[11px] uppercase text-[#D4FF00] hover:underline whitespace-nowrap"
                      >
                        <RotateCcw className="w-3 h-3" /> Recover
                      </button>
                    ) : (
                      <span className="text-[#555555]">—</span>
                    )}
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

interface SettingsViewProps {
  auth: AuthState;
  refreshKey: number;
  onOpenAuth: () => void;
  onSignOut: () => void;
}

const DOC_TABS = ['AUDIT.md', 'ARCHITECTURE.md', 'SECURITY.md', 'LIMITATIONS.md'] as const;

export function SettingsView({ auth, refreshKey, onOpenAuth, onSignOut }: SettingsViewProps) {
  const [health, setHealth] = useState<{
    database: string;
    migrations: Array<{ version: string; applied_at: string }>;
  } | null>(null);
  const [logs, setLogs] = useState<AuditLogEntry[]>([]);
  const [activeDoc, setActiveDoc] = useState<(typeof DOC_TABS)[number]>('AUDIT.md');
  const [docContent, setDocContent] = useState('');

  useEffect(() => {
    apiRequest<{
      database: string;
      migrations: Array<{ version: string; applied_at: string }>;
    }>('/api/health')
      .then(setHealth)
      .catch(() => {});
    apiRequest<{ logs: AuditLogEntry[] }>('/api/audit-logs')
      .then((res) => setLogs(res.logs))
      .catch(() => {});
  }, [refreshKey]);

  useEffect(() => {
    apiRequest<{ content: string }>(`/api/docs/${activeDoc}`)
      .then((res) => setDocContent(res.content))
      .catch(() => setDocContent('Unable to load document.'));
  }, [activeDoc]);

  return (
    <div className="space-y-7">
      <div className="border-b border-[#222222] pb-6">
        <p className="font-mono text-[11px] tracking-[0.16em] uppercase text-[#D4FF00]">
          Security & Documentation
        </p>
        <h1 className="mt-1 font-display text-4xl sm:text-5xl leading-none text-white">
          SETTINGS, DOCS & AUDIT TRAIL
        </h1>
        <p className="mt-2.5 text-sm text-[#A3A3A3] max-w-3xl">
          Server-side authentication posture, SQLite schema migrations, Phase 1 Audit & Architecture
          specifications, and append-only security audit log.
        </p>
      </div>

      {/* Session & Schema Status */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        <div className="surface-panel p-6 space-y-4">
          <h2 className="font-display text-xl text-white inline-flex items-center gap-2">
            <Shield className="w-4 h-4 text-[#D4FF00]" />
            SESSION & CREDENTIAL BOUNDARIES
          </h2>
          <div className="text-xs space-y-1.5 text-[#D4D4D4]">
            <div>
              Current session:{' '}
              <span className="font-mono text-white">
                {auth.authenticated ? `Authenticated as ${auth.actor}` : 'Read-only viewer'}
              </span>
            </div>
            <div>
              Auth mode: <span className="font-mono text-[#A3A3A3]">{auth.mode}</span>
            </div>
            <div>
              Static CI API token:{' '}
              <span className="font-mono text-[#A3A3A3]">
                {auth.api_token_configured ? 'Configured via REVIEWPROOF_API_TOKEN' : 'Unset'}
              </span>
            </div>
            <p className="text-[#737373] pt-1 leading-relaxed">
              External API keys (GITHUB_TOKEN, PROOFLINE_API_KEY, GREPTILE_API_KEY) remain
              exclusively in server environment variables and are never exposed to browser bundles.
            </p>
          </div>
          <div className="pt-1">
            {auth.authenticated ? (
              <button
                type="button"
                onClick={onSignOut}
                className="btn-secondary px-4 py-2 text-xs"
              >
                Sign Out
              </button>
            ) : (
              <button type="button" onClick={onOpenAuth} className="btn-primary px-4 py-2 text-xs">
                {auth.mode === 'unclaimed_first_run'
                  ? 'Claim Admin Password'
                  : 'Sign In to Session'}
              </button>
            )}
          </div>
        </div>

        <div className="surface-panel p-6 space-y-4">
          <h2 className="font-display text-xl text-white">DATABASE MIGRATIONS</h2>
          <div className="text-xs text-[#A3A3A3]">
            Engine:{' '}
            <span className="font-mono text-white">
              SQLite (WAL mode, PostgreSQL-compatible DDL)
            </span>
          </div>
          <div className="divide-y divide-[#1E1E1E] font-mono text-xs">
            {(health?.migrations ?? []).map((m) => (
              <div key={m.version} className="py-2.5 flex items-center justify-between">
                <span className="text-[#D4FF00]">{m.version}</span>
                <span className="text-[#737373]">{fmtDateTime(m.applied_at)}</span>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Engineering Documentation Viewer */}
      <div className="surface-panel overflow-hidden">
        <div className="px-4 py-3 border-b border-[#222222] flex flex-wrap items-center gap-2 bg-[#080808]">
          {DOC_TABS.map((tab) => (
            <button
              key={tab}
              type="button"
              onClick={() => setActiveDoc(tab)}
              className={`px-3.5 py-1.5 text-xs font-mono transition-colors whitespace-nowrap ${
                activeDoc === tab
                  ? 'bg-[#D4FF00] text-[#050505] font-semibold'
                  : 'text-[#A3A3A3] hover:text-white'
              }`}
            >
              {tab}
            </button>
          ))}
        </div>
        <pre className="p-6 overflow-x-auto max-h-96 text-xs font-mono leading-relaxed text-[#D4D4D4] whitespace-pre-wrap">
          {docContent}
        </pre>
      </div>

      {/* Security & Workflow Audit Log */}
      <div className="surface-panel overflow-hidden">
        <div className="px-5 py-4 border-b border-[#222222]">
          <h2 className="font-display text-xl text-white">
            APPEND-ONLY AUDIT LOG ({logs.length} RECENT EVENTS)
          </h2>
        </div>
        <div className="overflow-x-auto max-h-80">
          <table className="w-full text-left text-xs border-collapse">
            <thead>
              <tr className="border-b border-[#262626] font-mono text-[10px] uppercase tracking-wider text-[#8A8A8A] bg-[#080808]">
                <th className="py-2.5 px-4 font-medium">Timestamp</th>
                <th className="py-2.5 px-2.5 font-medium">Actor</th>
                <th className="py-2.5 px-2.5 font-medium">Action</th>
                <th className="py-2.5 px-2.5 font-medium">Resource</th>
                <th className="py-2.5 px-2.5 font-medium">Status</th>
                <th className="py-2.5 px-4 font-medium">Sanitized Details</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#1E1E1E] font-mono text-[11px] tabular-nums">
              {logs.map((log) => (
                <tr key={log.audit_id}>
                  <td className="py-2.5 px-4 text-[#737373] whitespace-nowrap">
                    {fmtDateTime(log.created_at)}
                  </td>
                  <td className="py-2.5 px-2.5 text-white">{log.actor}</td>
                  <td className="py-2.5 px-2.5 text-[#D4D4D4]">{log.action}</td>
                  <td className="py-2.5 px-2.5 text-[#8A8A8A]">
                    {log.resource_type}:{log.resource_id}
                  </td>
                  <td
                    className={`py-2.5 px-2.5 uppercase ${
                      log.status === 'ok'
                        ? 'text-[#D4FF00]'
                        : log.status === 'denied'
                          ? 'text-[#FF4D4D]'
                          : 'text-[#FFB800]'
                    }`}
                  >
                    {log.status}
                  </td>
                  <td className="py-2.5 px-4 text-[#737373] max-w-md truncate">
                    {log.details_json}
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
