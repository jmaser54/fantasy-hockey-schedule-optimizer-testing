import { useEffect, useState } from 'react';
import { firstGameReminder, formatStartTime, nextCheckDelay } from '../domain/firstGame.ts';
import type { Game } from '../domain/types.ts';

/**
 * The first-game reminder in the global header (2026-12-22): "First game today · 10:00 AM" in the viewer's time zone, switching to tomorrow's first game once today's has started, and hidden when
 * neither day has a game or the schedule carries no start times (see `firstGameReminder`). It re-checks when today's first game starts and at least every minute, and when the tab becomes visible
 * again, so a page left open updates without a reload. On phones the two parts stack (CSS) so the header row stays one line.
 */
export function FirstGameReminder({ games }: { games: readonly Game[] }) {
  const [now, setNow] = useState(() => Date.now());
  const reminder = firstGameReminder(games, now);
  const startMs = reminder?.startMs;
  const day = reminder?.day;
  useEffect(() => {
    const tick = () => setNow(Date.now());
    const t = setTimeout(tick, nextCheckDelay(startMs === undefined ? null : { day: day!, startMs }, Date.now()));
    const vis = () => document.visibilityState === 'visible' && tick();
    document.addEventListener('visibilitychange', vis);
    return () => { clearTimeout(t); document.removeEventListener('visibilitychange', vis); };
  }, [now, startMs, day]);
  if (!reminder) return null;
  return (
    <div className="first-game" data-testid="first-game">
      <span className="fg-label">First game {reminder.day}</span>
      <span className="fg-sep" aria-hidden="true"> · </span>
      <span className="fg-time">{formatStartTime(reminder.startMs)}</span>
    </div>
  );
}
