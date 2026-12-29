import { useEffect, useRef, type MutableRefObject } from 'react';

/** Set while the page has unsaved changes. The app hands it the navigation the user asked for; the page asks, then runs it (or drops it when the user stays). */
export type LeaveGuard = MutableRefObject<((leave: () => void) => void) | null>;

/** An open "Save Changes?" question: where the user was going, and the control to return to if they stay. */
export interface Leaving {
  leave: () => void;
  from: HTMLElement | null;
}

/**
 * While there are unsaved changes, going to another tab calls `ask` with the way there, and the browser asks before a refresh (in its own words).
 * `ask` must show the app's own dialog, never `confirm()`: browsers can suppress that and answer "no" without showing anything, which left the tabs dead (2026-12-29).
 */
export function useLeaveGuard(dirty: boolean, leaveGuard: LeaveGuard | undefined, ask: (leaving: Leaving) => void) {
  const latest = useRef(ask);
  latest.current = ask;
  useEffect(() => {
    if (!dirty) return;
    const onUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    if (leaveGuard) leaveGuard.current = (leave) => latest.current({ leave, from: document.activeElement as HTMLElement | null });
    window.addEventListener('beforeunload', onUnload);
    return () => {
      if (leaveGuard) leaveGuard.current = null;
      window.removeEventListener('beforeunload', onUnload);
    };
  }, [dirty, leaveGuard]);
}
