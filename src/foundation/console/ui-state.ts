/** Pure UI state helpers shared by console client islands and tests. */

export type TokenState = { token: string; cleared: boolean };

export function clearTokenState(): TokenState {
  return { token: '', cleared: true };
}

/** A submitted connect token is dropped from component state on every response (success or failure). */
export function tokenStateAfterCreateSubmit(_result: { ok: boolean }): TokenState {
  return clearTokenState();
}

export function editableTokenState(value: string): TokenState {
  return { token: value, cleared: false };
}

export type ConsoleNotice = 'connect_failed' | null;

export function noticeFromQuery(raw: string | string[] | undefined): ConsoleNotice {
  const value = Array.isArray(raw) ? raw[0] : raw;
  if (value === 'connect_failed') return 'connect_failed';
  return null;
}

export function noticeMessage(notice: ConsoleNotice): string | null {
  if (notice === 'connect_failed') {
    return 'The project was created, but Instagram could not be connected. Connect it later from the project page.';
  }
  return null;
}

export type OverCapState = 'Active' | 'Consumed' | 'Expired';

export function overcapStateLabel(state: string): string {
  if (state === 'Consumed') return 'Consumed';
  if (state === 'Expired') return 'Expired';
  return 'Active';
}

export function readStoredActiveProject(): string | null {
  try {
    if (typeof window === 'undefined') return null;
    const value = window.localStorage.getItem('console.activeProjectId');
    return value && /^[0-9a-f-]{36}$/i.test(value) ? value : null;
  } catch {
    return null;
  }
}

export function storeActiveProject(projectId: string): void {
  try {
    if (typeof window === 'undefined') return;
    if (!/^[0-9a-f-]{36}$/i.test(projectId)) return;
    window.localStorage.setItem('console.activeProjectId', projectId);
  } catch {
    // storage unavailable: ignore
  }
}
