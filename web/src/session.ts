/** How long before the access token expires the app asks for the password again. */
export const REAUTH_LEAD_MS = 2 * 60 * 1000;

/** Milliseconds from now until the re-auth prompt should open (0 = open it now). */
export function reauthDelayMs(expSeconds: number, nowMs: number, leadMs = REAUTH_LEAD_MS): number {
  return Math.max(expSeconds * 1000 - leadMs - nowMs, 0);
}

/** "m:ss" left on the token, or null once it has expired. */
export function timeLeft(expSeconds: number, nowMs: number): string | null {
  const seconds = Math.floor((expSeconds * 1000 - nowMs) / 1000);
  if (seconds <= 0) return null;
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}

/**
 * The new token must belong to the same user: the batch in progress is theirs. Signing in as someone else ends the
 * session instead of handing them another user's batch.
 */
export function isSameUser(currentSub: string, newSub: string): boolean {
  return currentSub === newSub;
}
