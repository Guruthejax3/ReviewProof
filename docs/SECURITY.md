# ReviewProof Security Architecture & Controls

## Security Boundaries

1. **Untrusted Input Handling**:
   - All reviewer outputs, imported JSON dumps, PR diffs, and experiment parameters are validated with strict Zod schemas.
   - Request bodies are capped at 2 MB (`express.json({ limit: '2mb' })`) to prevent memory exhaustion.
   - No arbitrary repository code is ever executed on the backend. Diffs and patches are treated strictly as inert UTF-8 text.

2. **Authentication & Authorization**:
   - All state-mutating endpoints (`POST`, `PUT`, `PATCH`, `DELETE`) require a verified `Authorization: Bearer <token>` header.
   - Passwords are hashed server-side using `crypto.scryptSync` with per-credential random 16-byte salts and compared using `crypto.timingSafeEqual`.
   - Session tokens are HMAC-SHA256 signed with an in-memory server key and kept strictly in browser memory (never persisted in `localStorage` or `sessionStorage`).
   - CI/headless access can use `REVIEWPROOF_API_TOKEN` configured via server environment variables.

3. **Secret Hygiene**:
   - External credentials (`GITHUB_TOKEN`, `PROOFLINE_API_KEY`, `GREPTILE_API_KEY`) live solely in server-side `process.env`.
   - Tokens are never returned in API responses or written into audit logs; log sanitizers redact bearer headers and secret keys.

4. **SQL Injection Prevention**:
   - Every SQLite query uses parameterized prepared statements via `better-sqlite3`. No dynamic SQL string interpolation of user input occurs anywhere.

5. **SSRF & URL Validation**:
   - Outbound adapter requests validate target URLs against an explicit HTTPS allowlist (`api.github.com`, `api.proofline.sh`, `api.greptile.com`) and reject loopback, RFC1918 private networks, link-local metadata (`169.254.169.254`), and non-HTTPS protocols.

6. **Path Traversal Protection**:
   - Export/file handlers normalize paths via `path.resolve` and enforce strict directory boundary prefix verification (`resolved.startsWith(baseDir + path.sep)`).

7. **Rate Limiting, CORS & Audit Logging**:
   - Sliding-window per-IP rate limiting protects API endpoints from abuse.
   - Strict CORS allowlist restricts cross-origin access to configured `REVIEWPROOF_ALLOWED_ORIGINS` / `APP_URL`.
   - Every mutation, auth event, adjudication decision, import, and run recovery writes an immutable record to `audit_logs`.
