import { useEffect, type MutableRefObject } from 'react';

/** The app asks this before it leaves the page some other way (another tab); false means stay. */
export type LeaveGuard = MutableRefObject<(() => boolean) | null>;

/** While there are unsaved changes, another tab asks first (`unsaved` plus a question) and the browser asks before a refresh, as League Settings does. */
export function useLeaveGuard(dirty: boolean, unsaved: string, leaveGuard: LeaveGuard | undefined) {
  useEffect(() => {
    if (!dirty) return;
    const guard = () => globalThis.confirm(`${unsaved}\n\nLeave without saving?`);
    const onUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    if (leaveGuard) leaveGuard.current = guard;
    window.addEventListener('beforeunload', onUnload);
    return () => {
      if (leaveGuard) leaveGuard.current = null;
      window.removeEventListener('beforeunload', onUnload);
    };
  }, [dirty, unsaved, leaveGuard]);
}
