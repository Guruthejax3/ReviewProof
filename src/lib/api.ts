import type {
  FindingClassification,
  ProviderId,
  RatioMetric,
  RunStatus,
  Severity,
} from '../shared/types';

export type PageId =
  | 'dashboard'
  | 'experiments'
  | 'create_experiment'
  | 'cases'
  | 'providers'
  | 'results'
  | 'findings'
  | 'evidence'
  | 'statistics'
  | 'proofline'
  | 'runs'
  | 'settings';

export interface AuthState {
  authenticated: boolean;
  actor: string | null;
  configured: boolean;
  mode: 'env_password' | 'claimed_password' | 'unclaimed_first_run';
  api_token_configured: boolean;
  token: string | null;
}

export async function apiRequest<T>(
  path: string,
  options?: {
    method?: string;
    body?: unknown;
    token?: string | null;
    headers?: Record<string, string>;
  }
): Promise<T> {
  const headers: Record<string, string> = {
    ...(options?.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    ...(options?.token ? { Authorization: `Bearer ${options.token}` } : {}),
    ...(options?.headers ?? {}),
  };

  const res = await fetch(path, {
    method: options?.method ?? 'GET',
    headers,
    body: options?.body !== undefined ? JSON.stringify(options.body) : undefined,
  });

  if (!res.ok) {
    let errMsg = `Request failed (${res.status})`;
    try {
      const errData = (await res.json()) as { error?: string; message?: string };
      errMsg = errData.message || errData.error || errMsg;
    } catch {
      // ignore JSON parse failure
    }
    const err = new Error(errMsg) as Error & { status?: number };
    err.status = res.status;
    throw err;
  }

  return (await res.json()) as T;
}

export const PROVIDER_LABELS: Record<ProviderId, string> = {
  proofline: 'Proofline',
  greptile: 'Greptile',
  github_copilot: 'GitHub Copilot',
};

export const PROVIDER_COLORS: Record<ProviderId, string> = {
  proofline: '#D4FF00',
  greptile: '#FFFFFF',
  github_copilot: '#8A8A8A',
};

export function providerLabel(p: ProviderId | string): string {
  return PROVIDER_LABELS[p as ProviderId] ?? p;
}

export function fmtPct(v: number | null | undefined): string {
  if (v === null || v === undefined || Number.isNaN(v)) return 'N/A';
  return `${(v * 100).toFixed(1)}%`;
}

export function fmtRatio(m: RatioMetric | undefined): string {
  if (!m || m.value === null) return `N/A (${m?.numerator ?? 0}/${m?.denominator ?? 0})`;
  return `${(m.value * 100).toFixed(1)}% (${m.numerator}/${m.denominator})`;
}

export function fmtNum(v: number | null | undefined, digits = 3): string {
  if (v === null || v === undefined || Number.isNaN(v)) return 'N/A';
  return v.toFixed(digits);
}

export function shortSha(sha: string | null | undefined): string {
  if (!sha) return '—';
  return sha.slice(0, 8);
}

export function fmtDateTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString('en-US', {
    month: 'short',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
}

export function severityTextClass(sev: Severity | string): string {
  switch (sev) {
    case 'critical':
      return 'text-[#FF4D4D] font-semibold';
    case 'high':
      return 'text-[#FFB800] font-semibold';
    case 'medium':
      return 'text-[#D4FF00]';
    case 'low':
      return 'text-[#A3A3A3]';
    default:
      return 'text-[#737373]';
  }
}

export function classificationTextClass(cls: FindingClassification | string | undefined): string {
  switch (cls) {
    case 'TP':
      return 'text-[#D4FF00] font-semibold';
    case 'DISCOVERED_VALID':
      return 'text-[#4ADE80] font-semibold';
    case 'FP':
    case 'UNSUPPORTED':
      return 'text-[#FF4D4D] font-semibold';
    case 'AMBIGUOUS':
      return 'text-[#FFB800] font-semibold';
    case 'DUPLICATE':
      return 'text-[#A3A3A3]';
    case 'UNAVAILABLE_CONTEXT':
      return 'text-[#FFFFFF]';
    default:
      return 'text-[#737373]';
  }
}

export function runStatusTextClass(status: RunStatus | string): string {
  switch (status) {
    case 'completed':
      return 'text-[#D4FF00]';
    case 'running':
      return 'text-[#FFFFFF]';
    case 'pending':
      return 'text-[#A3A3A3]';
    case 'interrupted':
    case 'rate_limited':
    case 'quota_exhausted':
    case 'timed_out':
      return 'text-[#FFB800]';
    case 'failed':
      return 'text-[#FF4D4D]';
    default:
      return 'text-[#737373]';
  }
}
