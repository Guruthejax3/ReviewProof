import React, { useState } from 'react';
import { Lock, X } from 'lucide-react';
import { apiRequest, type AuthState } from '../lib/api';

interface AuthModalProps {
  open: boolean;
  auth: AuthState;
  onClose: () => void;
  onAuthenticated: (token: string, actor: string) => void;
}

export function AuthModal({ open, auth, onClose, onAuthenticated }: AuthModalProps) {
  const isFirstRun = auth.mode === 'unclaimed_first_run';
  const [username, setUsername] = useState('staff-engineer');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  if (!open) return null;

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const endpoint = isFirstRun ? '/api/auth/setup' : '/api/auth/login';
      const data = await apiRequest<{ token: string; actor: string }>(endpoint, {
        method: 'POST',
        body: { username: username.trim() || 'engineer', password },
      });
      setPassword('');
      onAuthenticated(data.token, data.actor);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Authentication failed');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/85 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="auth-modal-title"
    >
      <div className="w-full max-w-md bg-[#080808] border border-[#2E2E2E] p-7">
        <div className="flex items-start justify-between gap-4 mb-6">
          <div>
            <p className="font-mono text-[11px] tracking-[0.14em] uppercase text-[#D4FF00]">
              01 / Reviewer Session
            </p>
            <h2
              id="auth-modal-title"
              className="mt-1 font-display text-3xl leading-none text-white"
            >
              {isFirstRun ? 'Claim Admin Password' : 'Sign In To Workbench'}
            </h2>
            <p className="mt-2.5 text-xs text-[#A3A3A3] leading-relaxed">
              {isFirstRun
                ? 'Set a local server-hashed password (scrypt) to unlock experiments, raw JSON imports, and human adjudications.'
                : 'Authenticate to run write operations. Session tokens stay strictly in browser memory.'}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 text-[#8A8A8A] hover:text-white border border-transparent hover:border-[#303030] transition-colors"
            aria-label="Close authentication modal"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-5">
          <div>
            <label className="block font-mono text-[11px] tracking-[0.1em] uppercase text-white mb-2">
              Reviewer Handle
            </label>
            <input
              type="text"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              required
              minLength={2}
              className="w-full input-field px-3.5 py-2.5 text-sm font-mono"
            />
          </div>

          <div>
            <label className="block font-mono text-[11px] tracking-[0.1em] uppercase text-white mb-2">
              {isFirstRun ? 'Admin Password (min 8 chars)' : 'Admin Password'}
            </label>
            <input
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
              minLength={isFirstRun ? 8 : 1}
              autoFocus
              placeholder={isFirstRun ? 'At least 8 characters' : 'Enter password'}
              className="w-full input-field px-3.5 py-2.5 text-sm"
            />
          </div>

          {error && (
            <div className="border border-[#FF4D4D] bg-[#240707] px-3.5 py-2.5 text-xs text-[#FF9999]">
              {error}
            </div>
          )}

          <div className="flex items-center justify-end gap-3 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="btn-secondary px-4 py-2.5 text-xs whitespace-nowrap"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="inline-flex items-center gap-2 btn-primary px-5 py-2.5 text-xs disabled:opacity-50 whitespace-nowrap"
            >
              <Lock className="w-3.5 h-3.5" />
              {submitting ? 'Verifying...' : isFirstRun ? 'Claim & Sign In' : 'Sign In'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
