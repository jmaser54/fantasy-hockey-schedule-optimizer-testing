import { describe, expect, it } from 'vitest';
import { WINDOW_DAYS_DEFAULT, lastDaysWindow, parseWindowDays, resolveStatWindow, windowIssueText } from './statWindow.ts';

const ANCHOR = '2026-12-05';
describe('Last X Days', () => {
  it('ends on the latest complete night and counts back inclusively', () => {
    expect(resolveStatWindow({ kind: 'days', days: 1 }, ANCHOR)).toEqual({ ok: true, from: ANCHOR, to: ANCHOR });
    expect(resolveStatWindow({ kind: 'days', days: 7 }, ANCHOR)).toEqual({ ok: true, from: '2026-11-29', to: ANCHOR });
    expect(resolveStatWindow({ kind: 'days', days: WINDOW_DAYS_DEFAULT }, ANCHOR)).toEqual({ ok: true, from: '2026-11-06', to: ANCHOR });
    expect(resolveStatWindow({ kind: 'days', days: 365 }, ANCHOR)).toMatchObject({ from: '2025-12-06' });
    expect(lastDaysWindow('2026-03-02', 3)).toEqual({ from: '2026-02-28', to: '2026-03-02' }); // across a month end
  });
  it('1 to 365 whole days only', () => {
    expect(WINDOW_DAYS_DEFAULT).toBe(30);
    for (const ok of ['1', '30', '365', ' 7 ', '007', 14]) expect(parseWindowDays(ok)).not.toBeNull();
    for (const bad of ['', '0', '366', '-5', '1.5', '1e2', 'abc', '30 days']) expect(parseWindowDays(bad)).toBeNull();
    expect(resolveStatWindow({ kind: 'days', days: 0 }, ANCHOR)).toEqual({ ok: false, issue: 'bad-days' });
    expect(resolveStatWindow({ kind: 'days', days: 366 }, ANCHOR)).toEqual({ ok: false, issue: 'bad-days' });
  });
  it('has no window before any game is complete', () => {
    expect(resolveStatWindow({ kind: 'days', days: 7 }, null)).toEqual({ ok: false, issue: 'no-data' });
    expect(resolveStatWindow({ kind: 'days', days: 7 }, undefined)).toEqual({ ok: false, issue: 'no-data' });
  });
});

describe('Custom Range', () => {
  const range = (from: string, to: string) => ({ kind: 'range' as const, from, to });
  it('both ends are inclusive and a single night is a range', () => {
    expect(resolveStatWindow(range('2026-11-20', '2026-12-05'), ANCHOR)).toEqual({ ok: true, from: '2026-11-20', to: '2026-12-05' });
    expect(resolveStatWindow(range('2026-12-01', '2026-12-01'), ANCHOR)).toEqual({ ok: true, from: '2026-12-01', to: '2026-12-01' });
  });
  it('rejects a missing or impossible date, From after To, an end after the latest complete night, and a range before the season', () => {
    expect(resolveStatWindow(range('', '2026-12-01'), ANCHOR)).toEqual({ ok: false, issue: 'bad-date' });
    expect(resolveStatWindow(range('2026-02-30', '2026-12-01'), ANCHOR)).toEqual({ ok: false, issue: 'bad-date' });
    expect(resolveStatWindow(range('2026-12-02', '2026-12-01'), ANCHOR)).toEqual({ ok: false, issue: 'order' });
    expect(resolveStatWindow(range('2026-12-01', '2026-12-06'), ANCHOR)).toEqual({ ok: false, issue: 'future' });
    expect(resolveStatWindow(range('2026-09-01', '2026-09-30'), ANCHOR, { earliest: '2026-10-07' })).toEqual({ ok: false, issue: 'before-season' });
    // a range that starts before the season but reaches into it is fine: the games before the first night simply do not exist
    expect(resolveStatWindow(range('2026-09-01', '2026-10-20'), ANCHOR, { earliest: '2026-10-07' })).toMatchObject({ ok: true });
    expect(resolveStatWindow(range('2026-12-01', '2026-12-02'), null)).toEqual({ ok: false, issue: 'no-data' });
  });
  it('every issue has a plain-language note', () => {
    for (const i of ['no-data', 'bad-days', 'bad-date', 'order', 'future', 'before-season'] as const) expect(windowIssueText(i, ANCHOR).length).toBeGreaterThan(5);
    expect(windowIssueText('future', ANCHOR)).toContain('Dec 5'); // the app's short date, not the raw ISO date
    expect(windowIssueText('future', ANCHOR)).not.toContain(ANCHOR);
  });
});
