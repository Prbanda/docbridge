import { useCallback, useEffect, useRef, useState } from 'react';
import { api, setReauthHandler, setToken, tokenClaims } from './api';
import { AuditLogPage } from './audit/AuditLogPage';
import { JobPage } from './audit/JobPage';
import { BatchProvider } from './batch/BatchContext';
import { UploadDialog } from './batch/UploadDialog';
import { BrowsePage } from './browse/BrowsePage';
import { HierarchyProvider } from './browse/hierarchy';
import { ChevronDown, Logo } from './icons';
import { LoginPage } from './pages/LoginPage';
import { ReauthDialog } from './pages/ReauthDialog';
import { isSameUser, reauthDelayMs } from './session';

type Route = { page: 'browse' } | { page: 'audit' } | { page: 'job'; jobId: string };

function parseHash(): Route {
  const [, page, id] = location.hash.split('/');
  // #/jobs/<id> is the older job link format; keep it working.
  if ((page === 'audit' || page === 'jobs') && id) return { page: 'job', jobId: id };
  if (page === 'audit' || page === 'jobs') return { page: 'audit' };
  return { page: 'browse' };
}

export function navigate(path: string) {
  location.hash = `#/${path}`;
}

function UserMenu({ email, onSignOut }: { email: string; onSignOut(): void }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && setOpen(false);
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, [open]);

  return (
    <div className="user-menu" ref={ref}>
      <button onClick={() => setOpen(!open)} aria-haspopup="menu" aria-expanded={open}>
        <span className="avatar">{email.slice(0, 1).toUpperCase()}</span>
        <span className="user-email">{email}</span>
        <ChevronDown />
      </button>
      {open && (
        <div className="menu" role="menu">
          <p>Signed in as {email}</p>
          <button role="menuitem" onClick={onSignOut}>Sign out</button>
        </div>
      )}
    </div>
  );
}

export function App() {
  const [session, setSession] = useState<{ token: string; email: string; userId: string } | null>(null);
  const [route, setRoute] = useState<Route>(parseHash);

  useEffect(() => {
    const onHash = () => setRoute(parseHash());
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  // One pending re-auth shared by the timer and every request that hit a 401: each waits on the same promise.
  const reauth = useRef<{ promise: Promise<void>; resolve(): void; reject(err: Error): void } | null>(null);
  const [reauthOpen, setReauthOpen] = useState(false);

  const requestReauth = useCallback(() => {
    if (!reauth.current) {
      let resolve!: () => void;
      let reject!: (err: Error) => void;
      const promise = new Promise<void>((res, rej) => {
        resolve = res;
        reject = rej;
      });
      promise.catch(() => {}); // a sign-out with nobody waiting is not an unhandled rejection
      reauth.current = { promise, resolve, reject };
      setReauthOpen(true);
    }
    return reauth.current.promise;
  }, []);

  const finishReauth = (err?: Error) => {
    const pending = reauth.current;
    reauth.current = null;
    setReauthOpen(false);
    if (err) pending?.reject(err);
    else pending?.resolve();
  };

  const logout = useCallback(() => {
    setToken(null);
    setSession(null);
    const pending = reauth.current;
    reauth.current = null;
    setReauthOpen(false);
    pending?.reject(new Error('signed out'));
  }, []);

  useEffect(() => setReauthHandler(requestReauth), [requestReauth]);

  // 15-minute access token, no refresh tokens in v1: ask for the password again a couple of minutes before it
  // expires, so nobody mapping a batch loses it to a fixed timer.
  useEffect(() => {
    if (!session) return;
    const timer = setTimeout(() => void requestReauth().catch(() => {}),
      reauthDelayMs(tokenClaims(session.token).exp, Date.now()));
    return () => clearTimeout(timer);
  }, [session, requestReauth]);

  const login = async (email: string, password: string) => {
    const res = await api<{ accessToken: string }>('/auth/login', { body: { email, password } });
    const claims = tokenClaims(res.accessToken);
    setToken(res.accessToken);
    setSession({ token: res.accessToken, email: claims.email ?? email, userId: claims.sub });
  };

  // Same user: swap the token in place. Everything keyed on the user (the batch) stays mounted.
  const signInAgain = async (password: string) => {
    if (!session) return;
    const res = await api<{ accessToken: string }>('/auth/login', { body: { email: session.email, password } });
    const claims = tokenClaims(res.accessToken);
    if (!isSameUser(session.userId, claims.sub)) {
      logout();
      return;
    }
    setToken(res.accessToken);
    setSession({ ...session, token: res.accessToken });
    finishReauth();
  };

  if (!session) return <LoginPage onLogin={login} />;

  return (
    <BatchProvider key={session.userId}>
      <HierarchyProvider>
        <div className="shell">
          <header className="topbar">
            <a className="brand" href="#/browse"><Logo /> DocBridge</a>
            <nav>
              <a className={route.page === 'browse' ? 'active' : ''} href="#/browse">Browse</a>
              <a className={route.page !== 'browse' ? 'active' : ''} href="#/audit">Audit log</a>
            </nav>
            <span className="spacer" />
            <UserMenu email={session.email} onSignOut={logout} />
          </header>
          <main>
            {route.page === 'browse' && <BrowsePage />}
            {route.page === 'audit' && <AuditLogPage />}
            {route.page === 'job' && <JobPage jobId={route.jobId} />}
          </main>
          <UploadDialog />
          {reauthOpen && (
            <ReauthDialog email={session.email} exp={tokenClaims(session.token).exp} onSignIn={signInAgain} onSignOut={logout} />
          )}
        </div>
      </HierarchyProvider>
    </BatchProvider>
  );
}
