import { FormEvent, useEffect, useState } from 'react';
import { ApiError } from '../api';
import { timeLeft } from '../session';

/**
 * Shown shortly before the 15-minute token expires, or when a request comes back 401. Signing in again swaps the new
 * token in place, so the batch being mapped, uploads in flight and open pages all survive. It can't be dismissed:
 * the only ways out are signing in or signing out.
 */
export function ReauthDialog({ email, exp, onSignIn, onSignOut }: {
  email: string;
  exp: number;
  onSignIn(password: string): Promise<void>;
  onSignOut(): void;
}) {
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [now, setNow] = useState(Date.now());

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);

  const left = timeLeft(exp, now);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await onSignIn(password);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Something went wrong');
      setBusy(false);
    }
  };

  return (
    <div className="modal-backdrop">
      <form className="modal reauth" role="dialog" aria-modal="true" aria-labelledby="reauth-title" onSubmit={submit}>
        <div className="modal-head">
          <div>
            <h2 id="reauth-title">{left ? 'Your session is about to end' : 'Your session has ended'}</h2>
            <p className="muted">
              {left ? <>Signing out in <strong>{left}</strong>. </> : null}
              Enter your password to stay signed in. Your batch and uploads are kept.
            </p>
          </div>
        </div>
        <label>
          Email
          <input type="email" value={email} readOnly autoComplete="username" />
        </label>
        <label>
          Password
          <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} required autoFocus
            autoComplete="current-password" />
        </label>
        {error && <p className="error" role="alert">{error}</p>}
        <div className="modal-actions">
          <button type="submit" className="primary" disabled={busy}>Stay signed in</button>
          <button type="button" className="text-btn" onClick={onSignOut} disabled={busy}>Sign out</button>
        </div>
      </form>
    </div>
  );
}
