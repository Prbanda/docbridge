import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { isSameUser, REAUTH_LEAD_MS, reauthDelayMs, timeLeft } from './session';

describe('re-auth timing', () => {
  const now = Date.UTC(2026, 11, 14, 9, 0, 0);
  const exp = (now + 15 * 60 * 1000) / 1000; // a fresh 15-minute token

  it('opens the prompt two minutes before the token expires', () => {
    expect(REAUTH_LEAD_MS).toBe(120_000);
    expect(reauthDelayMs(exp, now)).toBe(13 * 60 * 1000);
  });

  it('opens it at once when less than the lead time is left, or the token already expired', () => {
    expect(reauthDelayMs(exp, now + 14 * 60 * 1000)).toBe(0);
    expect(reauthDelayMs(exp, now + 20 * 60 * 1000)).toBe(0);
  });

  it('shows the time left as m:ss, then null once expired', () => {
    expect(timeLeft(exp, now + 13 * 60 * 1000)).toBe('2:00');
    expect(timeLeft(exp, now + 14 * 60 * 1000 + 51_000)).toBe('0:09');
    expect(timeLeft(exp, now + 15 * 60 * 1000)).toBeNull();
  });

  it('keeps the batch only for the same user', () => {
    expect(isSameUser('u1', 'u1')).toBe(true);
    expect(isSameUser('u1', 'u2')).toBe(false);
  });
});

describe('api() on an expired token', () => {
  type Api = typeof import('./api');
  let mod: Api;
  const fetchMock = vi.fn();

  const reply = (status: number, body: unknown) =>
    new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

  beforeEach(async () => {
    vi.resetModules();
    vi.stubGlobal('window', {});
    vi.stubGlobal('location', { protocol: 'http:', host: 'localhost' });
    vi.stubGlobal('fetch', fetchMock);
    fetchMock.mockReset();
    mod = await import('./api');
    mod.setToken('old');
  });

  afterEach(() => vi.unstubAllGlobals());

  const authHeader = (call: number) => (fetchMock.mock.calls[call][1] as RequestInit & { headers: Record<string, string> }).headers.Authorization;

  it('waits for the user to sign in again, then retries once with the new token', async () => {
    fetchMock.mockResolvedValueOnce(reply(401, { error: { code: 'UNAUTHORIZED', message: 'expired' } }))
      .mockResolvedValueOnce(reply(201, { jobId: 'j1', taskCount: 2 }));
    mod.setReauthHandler(async () => mod.setToken('new'));

    await expect(mod.api('/jobs', { body: { mappings: [] } })).resolves.toEqual({ jobId: 'j1', taskCount: 2 });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(authHeader(0)).toBe('Bearer old');
    expect(authHeader(1)).toBe('Bearer new');
  });

  it('fails the request when the user signs out instead', async () => {
    fetchMock.mockResolvedValueOnce(reply(401, {}));
    mod.setReauthHandler(() => Promise.reject(new Error('signed out')));

    await expect(mod.api('/jobs')).rejects.toMatchObject({ status: 401 });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('does not treat a wrong password on /auth/login as an expired session', async () => {
    fetchMock.mockResolvedValueOnce(reply(401, { error: { code: 'INVALID_CREDENTIALS', message: 'Invalid email or password' } }));
    const reauth = vi.fn(() => Promise.resolve());
    mod.setReauthHandler(reauth);

    await expect(mod.api('/auth/login', { body: {} })).rejects.toMatchObject({ code: 'INVALID_CREDENTIALS' });
    expect(reauth).not.toHaveBeenCalled();
  });
});
