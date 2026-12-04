import crypto from 'crypto';
import type Database from 'better-sqlite3';
import type { Request, Response, NextFunction } from 'express';

const SESSION_SECRET =
  process.env.REVIEWPROOF_SESSION_SECRET || crypto.randomBytes(32).toString('hex');

const ALLOWED_EXTERNAL_HOSTS = new Set([
  'api.github.com',
  'github.com',
  'api.proofline.sh',
  'proofline.sh',
  'api.greptile.com',
]);

export interface AuthenticatedRequest extends Request {
  actor?: string;
}

export function hashPassword(password: string, existingSalt?: string): { hash: string; salt: string } {
  const salt = existingSalt ?? crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return { hash: derived, salt };
}

export function verifyPassword(password: string, storedHash: string, salt: string): boolean {
  const { hash } = hashPassword(password, salt);
  const a = Buffer.from(hash, 'hex');
  const b = Buffer.from(storedHash, 'hex');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export function signSessionToken(actor: string, ttlSeconds = 60 * 60 * 12): string {
  const payload = Buffer.from(
    JSON.stringify({
      sub: actor,
      exp: Math.floor(Date.now() / 1000) + ttlSeconds,
      nonce: crypto.randomBytes(8).toString('hex'),
    })
  ).toString('base64url');
  const sig = crypto.createHmac('sha256', SESSION_SECRET).update(payload).digest('base64url');
  return `${payload}.${sig}`;
}

export function verifySessionToken(token: string): { sub: string } | null {
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [payload, sig] = parts;
  const expectedSig = crypto
    .createHmac('sha256', SESSION_SECRET)
    .update(payload)
    .digest('base64url');
  const sigBuf = Buffer.from(sig);
  const expectedBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(sigBuf, expectedBuf)) {
    return null;
  }
  try {
    const parsed = JSON.parse(Buffer.from(payload, 'base64url').toString('utf-8')) as {
      sub?: string;
      exp?: number;
    };
    if (!parsed.sub || !parsed.exp || parsed.exp < Math.floor(Date.now() / 1000)) {
      return null;
    }
    return { sub: parsed.sub };
  } catch {
    return null;
  }
}

export function verifyStaticApiToken(token: string): boolean {
  const configured = process.env.REVIEWPROOF_API_TOKEN?.trim();
  if (!configured) return false;
  const a = Buffer.from(token);
  const b = Buffer.from(configured);
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export function getAuthStatus(db: Database.Database, req: Request) {
  const envConfigured = Boolean(process.env.REVIEWPROOF_ADMIN_PASSWORD?.trim());
  const dbRow = db
    .prepare('SELECT claimed_by, created_at FROM auth_credentials WHERE id = 1')
    .get() as { claimed_by: string; created_at: string } | undefined;

  const actor = extractAuthenticatedActor(req);

  return {
    authenticated: Boolean(actor),
    actor: actor ?? null,
    configured: envConfigured || Boolean(dbRow),
    mode: envConfigured ? 'env_password' : dbRow ? 'claimed_password' : 'unclaimed_first_run',
    api_token_configured: Boolean(process.env.REVIEWPROOF_API_TOKEN?.trim()),
  };
}

export function extractAuthenticatedActor(req: Request): string | null {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) return null;
  const token = authHeader.slice('Bearer '.length).trim();
  if (!token) return null;

  if (verifyStaticApiToken(token)) {
    return 'api-token-client';
  }
  const session = verifySessionToken(token);
  return session ? session.sub : null;
}

export function requireAuth(db: Database.Database) {
  return (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    const actor = extractAuthenticatedActor(req);
    if (!actor) {
      writeAuditLog(db, {
        actor: 'anonymous',
        action: `${req.method} ${req.path}`,
        resource_type: 'api',
        resource_id: req.path,
        status: 'denied',
        details: { reason: 'Missing or invalid Bearer token' },
        ip_address: req.ip ?? null,
      });
      res.status(401).json({
        error: 'Unauthorized',
        message: 'Valid Bearer authentication token required for this operation.',
      });
      return;
    }
    req.actor = actor;
    next();
  };
}

export function sanitizeForLogs(input: unknown): unknown {
  if (typeof input === 'string') {
    return input
      .replace(/Bearer\s+[A-Za-z0-9._-]+/gi, 'Bearer [REDACTED]')
      .replace(/(ghp_|gho_|github_pat_|sk-|pl_|cr_|gr_)[A-Za-z0-9_-]{8,}/g, '[REDACTED_SECRET]');
  }
  if (Array.isArray(input)) {
    return input.map(sanitizeForLogs);
  }
  if (input && typeof input === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(input as Record<string, unknown>)) {
      if (/token|secret|password|authorization|api_?key|cookie/i.test(k)) {
        out[k] = '[REDACTED]';
      } else {
        out[k] = sanitizeForLogs(v);
      }
    }
    return out;
  }
  return input;
}

export function writeAuditLog(
  db: Database.Database,
  entry: {
    actor: string;
    action: string;
    resource_type: string;
    resource_id: string;
    status: 'ok' | 'denied' | 'error';
    details: Record<string, unknown>;
    ip_address?: string | null;
  }
): string {
  const auditId = `aud_${crypto.randomUUID().slice(0, 12)}`;
  const sanitized = sanitizeForLogs(entry.details);
  db.prepare(
    `INSERT INTO audit_logs (audit_id, actor, action, resource_type, resource_id, status, details_json, ip_address, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    auditId,
    entry.actor,
    entry.action,
    entry.resource_type,
    entry.resource_id,
    entry.status,
    JSON.stringify(sanitized),
    entry.ip_address ?? null,
    new Date().toISOString()
  );
  return auditId;
}

export function validateExternalUrl(rawUrl: string): URL {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error('Malformed URL');
  }

  if (parsed.protocol !== 'https:') {
    throw new Error('Only HTTPS external URLs are permitted');
  }

  const host = parsed.hostname.toLowerCase();
  if (
    host === 'localhost' ||
    host === '127.0.0.1' ||
    host === '::1' ||
    host === '0.0.0.0' ||
    host === '169.254.169.254' ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    /^10\./.test(host) ||
    /^192\.168\./.test(host) ||
    /^172\.(1[6-9]|2\d|3[0-1])\./.test(host) ||
    /^169\.254\./.test(host)
  ) {
    throw new Error(`Blocked restricted or private host: ${host}`);
  }

  if (!ALLOWED_EXTERNAL_HOSTS.has(host)) {
    throw new Error(`Host not in allowlist: ${host}`);
  }

  return parsed;
}

export function createRateLimiter(options: { windowMs: number; maxRequests: number }) {
  const hits = new Map<string, number[]>();

  return (req: Request, res: Response, next: NextFunction) => {
    const key = req.ip || 'unknown';
    const now = Date.now();
    const cutoff = now - options.windowMs;
    const recent = (hits.get(key) ?? []).filter((t) => t > cutoff);
    if (recent.length >= options.maxRequests) {
      res.status(429).json({
        error: 'Rate limit exceeded',
        retry_after_ms: Math.max(1000, recent[0] + options.windowMs - now),
      });
      return;
    }
    recent.push(now);
    hits.set(key, recent);
    next();
  };
}

export function createCorsMiddleware() {
  const envOrigins = (process.env.REVIEWPROOF_ALLOWED_ORIGINS || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  const appUrl = process.env.APP_URL?.trim();
  const allowedOrigins = new Set<string>([
    'http://localhost:3000',
    'http://127.0.0.1:3000',
    ...envOrigins,
    ...(appUrl ? [appUrl] : []),
  ]);

  return (req: Request, res: Response, next: NextFunction) => {
    const origin = req.headers.origin;
    const hostHeader = req.headers['x-forwarded-host'] || req.headers.host;

    if (origin) {
      let sameOrigin = false;
      try {
        const originUrl = new URL(origin);
        sameOrigin = Boolean(hostHeader && originUrl.host === hostHeader);
      } catch {
        sameOrigin = false;
      }

      if (sameOrigin || allowedOrigins.has(origin)) {
        res.setHeader('Access-Control-Allow-Origin', origin);
        res.setHeader('Vary', 'Origin');
        res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
        res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-Idempotency-Key');
      } else {
        if (req.method === 'OPTIONS') {
          res.status(403).json({ error: 'CORS origin not permitted' });
          return;
        }
      }
    }

    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }

    next();
  };
}
