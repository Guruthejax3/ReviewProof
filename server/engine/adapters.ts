import type {
  BenchmarkCase,
  NormalizedFinding,
  ProviderCapability,
  ProviderId,
  RunStatus,
} from '../../src/shared/types.ts';
import { validateExternalUrl } from '../security.ts';
import { normalizeRawReviewPayload } from './normalizer.ts';

/**
 * Strictly sanitized input passed to reviewer adapters.
 * Ground truth defects are NEVER included in this interface or payload.
 */
export interface SanitizedReviewInput {
  experiment_id: string;
  case_id: string;
  repo_url: string;
  base_commit: string;
  head_commit: string;
  patch_sha256: string;
  patch_diff: string;
  deployment_snapshot: Record<string, unknown> | null;
}

const FORBIDDEN_GT_KEYS = [
  'ground_truth',
  'groundTruth',
  'ground_truth_defects',
  'expected_findings',
  'expectedFindings',
  'answer_key',
  'answerKey',
  'gt_id',
];

export function buildSanitizedReviewInput(
  experimentId: string,
  benchmarkCase: BenchmarkCase & Record<string, unknown>,
  includeDeploymentContext: boolean
): SanitizedReviewInput {
  // Explicitly verify no answer-key fields leak into adapter input
  const sanitized: SanitizedReviewInput = {
    experiment_id: experimentId,
    case_id: benchmarkCase.case_id,
    repo_url: benchmarkCase.repo_url,
    base_commit: benchmarkCase.base_commit,
    head_commit: benchmarkCase.head_commit,
    patch_sha256: benchmarkCase.patch_sha256,
    patch_diff: benchmarkCase.patch_diff,
    deployment_snapshot: includeDeploymentContext ? benchmarkCase.deployment_snapshot : null,
  };

  const serialized = JSON.stringify(sanitized);
  for (const key of FORBIDDEN_GT_KEYS) {
    if (serialized.includes(`"${key}"`)) {
      throw new Error(`Ground-truth leakage guard triggered: forbidden key "${key}" detected.`);
    }
  }
  return sanitized;
}

export interface AdapterExecutionResult {
  ok: boolean;
  status: RunStatus;
  rawPayload?: unknown;
  normalizedFindings?: NormalizedFinding[];
  errorCode?: string;
  errorMessage?: string;
  retryAfterMs?: number;
  durationMs: number;
}

export interface ReviewerAdapter {
  readonly providerId: ProviderId;
  readonly displayName: string;
  readonly authEnvVar: string;
  readonly supportsDeploymentContext: boolean;
  readonly documentationUrl: string;
  readonly notes: string;
  init(): void;
  validateAuth(): { configured: boolean; message: string };
  executeReview(
    input: SanitizedReviewInput,
    options: { timeoutMs: number; runId: string; rawReviewId: string }
  ): Promise<AdapterExecutionResult>;
}

abstract class BaseReviewerAdapter implements ReviewerAdapter {
  abstract readonly providerId: ProviderId;
  abstract readonly displayName: string;
  abstract readonly authEnvVar: string;
  abstract readonly supportsDeploymentContext: boolean;
  abstract readonly documentationUrl: string;
  abstract readonly notes: string;
  abstract readonly endpointUrl: string;

  init(): void {
    // Validate static endpoint against SSRF allowlist on initialization
    validateExternalUrl(this.endpointUrl);
  }

  validateAuth(): { configured: boolean; message: string } {
    const token = process.env[this.authEnvVar]?.trim();
    if (!token) {
      return {
        configured: false,
        message: `${this.authEnvVar} is not set. Use the transparent manual JSON import workflow or configure server credentials.`,
      };
    }
    return { configured: true, message: `${this.displayName} server credentials detected.` };
  }

  async executeReview(
    input: SanitizedReviewInput,
    options: { timeoutMs: number; runId: string; rawReviewId: string }
  ): Promise<AdapterExecutionResult> {
    const started = Date.now();
    const auth = this.validateAuth();
    if (!auth.configured) {
      return {
        ok: false,
        status: 'failed',
        errorCode: 'CREDENTIALS_UNAVAILABLE',
        errorMessage: auth.message,
        durationMs: Date.now() - started,
      };
    }

    const token = process.env[this.authEnvVar]!.trim();
    const url = validateExternalUrl(this.endpointUrl);

    try {
      const response = await fetch(url.toString(), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
          'User-Agent': 'ReviewProof-Benchmark-Harness/1.0',
        },
        body: JSON.stringify({
          repository: input.repo_url,
          base_commit: input.base_commit,
          head_commit: input.head_commit,
          patch_sha256: input.patch_sha256,
          diff: input.patch_diff,
          deployment_context: this.supportsDeploymentContext ? input.deployment_snapshot : undefined,
        }),
        signal: AbortSignal.timeout(options.timeoutMs),
      });

      const durationMs = Date.now() - started;

      if (response.status === 429) {
        const retryHeader = Number(response.headers.get('retry-after') || '60');
        return {
          ok: false,
          status: 'rate_limited',
          errorCode: 'HTTP_429_RATE_LIMIT',
          errorMessage: `${this.displayName} rate limit reached (HTTP 429).`,
          retryAfterMs: Number.isFinite(retryHeader) ? retryHeader * 1000 : 60000,
          durationMs,
        };
      }

      if (response.status === 402 || response.status === 403) {
        return {
          ok: false,
          status: 'quota_exhausted',
          errorCode: `HTTP_${response.status}_QUOTA_OR_AUTH`,
          errorMessage: `${this.displayName} rejected execution (HTTP ${response.status}). Check token scopes or quota.`,
          durationMs,
        };
      }

      if (!response.ok) {
        return {
          ok: false,
          status: 'failed',
          errorCode: `HTTP_${response.status}`,
          errorMessage: `${this.displayName} returned HTTP ${response.status}.`,
          durationMs,
        };
      }

      const rawPayload = (await response.json()) as unknown;
      const normalizedFindings = normalizeRawReviewPayload(rawPayload, {
        provider: this.providerId,
        experimentId: input.experiment_id,
        caseId: input.case_id,
        runId: options.runId,
        rawReviewReference: options.rawReviewId,
      });

      return {
        ok: true,
        status: 'completed',
        rawPayload,
        normalizedFindings,
        durationMs,
      };
    } catch (err) {
      const durationMs = Date.now() - started;
      const isTimeout =
        err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError');
      return {
        ok: false,
        status: isTimeout ? 'timed_out' : 'failed',
        errorCode: isTimeout ? 'PROVIDER_TIMEOUT' : 'NETWORK_ERROR',
        errorMessage: isTimeout
          ? `${this.displayName} timed out after ${options.timeoutMs}ms.`
          : err instanceof Error
            ? err.message
            : 'Unexpected network failure.',
        durationMs,
      };
    }
  }
}

export class ProoflineAdapter extends BaseReviewerAdapter {
  readonly providerId: ProviderId = 'proofline';
  readonly displayName = 'Proofline';
  readonly authEnvVar = 'PROOFLINE_API_KEY';
  readonly supportsDeploymentContext = true;
  readonly documentationUrl = 'https://proofline.sh/';
  readonly endpointUrl = 'https://api.proofline.sh/v1/reviews';
  readonly notes =
    'Evaluates pull request diffs with live deployment topology awareness. Supports CLI export (`proofline review --range BASE..HEAD`) and authorized API ingestion.';
}

export class GitHubCopilotAdapter extends BaseReviewerAdapter {
  readonly providerId: ProviderId = 'github_copilot';
  readonly displayName = 'GitHub Copilot Code Review';
  readonly authEnvVar = 'GITHUB_TOKEN';
  readonly supportsDeploymentContext = false;
  readonly documentationUrl = 'https://docs.github.com/en/copilot';
  readonly endpointUrl = 'https://api.github.com/graphql';
  readonly notes =
    'Operates through GitHub Pull Request review comments via authorized GITHUB_TOKEN or exported GitHub PR review JSON.';
}

export class GreptileAdapter extends BaseReviewerAdapter {
  readonly providerId: ProviderId = 'greptile';
  readonly displayName = 'Greptile';
  readonly authEnvVar = 'GREPTILE_API_KEY';
  readonly supportsDeploymentContext = false;
  readonly documentationUrl = 'https://docs.greptile.com/';
  readonly endpointUrl = 'https://api.greptile.com/v2/query';
  readonly notes =
    'Codebase-indexed PR reviewer. Supports authorized API execution when GREPTILE_API_KEY is configured, or manual JSON import.';
}

export const ADAPTER_REGISTRY: Record<ProviderId, ReviewerAdapter> = {
  proofline: new ProoflineAdapter(),
  github_copilot: new GitHubCopilotAdapter(),
  greptile: new GreptileAdapter(),
};

for (const adapter of Object.values(ADAPTER_REGISTRY)) {
  adapter.init();
}

export function getProviderCapabilities(): ProviderCapability[] {
  return Object.values(ADAPTER_REGISTRY).map((adapter) => {
    const auth = adapter.validateAuth();
    return {
      provider: adapter.providerId,
      display_name: adapter.displayName,
      integration_status: auth.configured ? 'api_configured' : 'manual_import_only',
      auth_env_var: adapter.authEnvVar,
      supports_deployment_context: adapter.supportsDeploymentContext,
      documentation_url: adapter.documentationUrl,
      notes: adapter.notes,
    };
  });
}
