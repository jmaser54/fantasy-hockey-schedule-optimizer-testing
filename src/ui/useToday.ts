import { useEffect, useReducer } from 'react';
import { easternToday } from '../domain/dates.ts';
import type { ISODate } from '../domain/types.ts';

/**
 * Today's date (US Eastern), read on every render and re-rendered when the window regains focus or becomes visible again, so a tab left open overnight catches up the moment it is used.
 * No timer or background job: the roster on a date is a pure function of the saved state and that date (src/domain/rosterTimeline.ts), so a transaction dated today simply starts to apply.
 */
export function useToday(): ISODate {
  const [, refresh] = useReducer((n: number) => n + 1, 0);
  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState !== 'hidden') refresh();
    };
    window.addEventListener('focus', refresh);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.removeEventListener('focus', refresh);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, []);
  return easternToday();
}
