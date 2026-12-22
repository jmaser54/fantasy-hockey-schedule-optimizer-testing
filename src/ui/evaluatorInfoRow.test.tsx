// @vitest-environment jsdom
import { cleanup, render, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SkaterStatLine, SkaterStatsFile } from '../data/format.ts';
import { loadEvaluatorPrefs, saveEvaluatorPrefs } from '../state/evaluatorPrefs.ts';
import { Host, seeded } from './simHarness.tsx';
import { EvaluatorView } from './Evaluator.tsx';
import { resetFilterSession } from './FiltersPanel.tsx';
import { PlayerInfo } from './Evaluator.tsx';

const line = (nhlId: number, name: string, team: string, gp: number, goals: number, toi = 1000): SkaterStatLine => ({
  nhlId, name, teams: [team], position: 'C', gamesPlayed: gp, goals, assists: 5, points: goals + 5, plusMinus: 0, penaltyMinutes: 4, ppPoints: 2, shPoints: 0, shots: gp * 2, hits: 10, blockedShots: 5,
  faceoffWins: 50, shootingPct: 0.1, faceoffWinPct: 0.5, toiPerGame: toi,
});
// Aaron 10 G in 20 GP (0.50/GP), Bruno 3 in 12 (0.25), Carl 8 in 8 (1.00), Dmitri 3 in 30 (0.10, 23:30 TOI).
const file: SkaterStatsFile = {
  version: 1, season: '20262027', gameType: 2, fetchedAt: new Date().toISOString(), dataThrough: '2026-11-30', snapshotId: 'S1', source: 'test',
  skaters: [line(1, 'Aaron Able', 'AAA', 20, 10), line(2, 'Bruno Baker', 'BBB', 12, 3), line(3, 'Carl Cole', 'CCC', 8, 8), line(4, 'Dmitri Dale', 'AAA', 30, 3, 1410)],
};
vi.mock('../data/evaluatorData.ts', async (orig) => ({
  ...(await orig<typeof import('../data/evaluatorData.ts')>()),
  loadSkaterStats: async (_u: unknown, o?: { season?: string }) => (o?.season && o.season !== file.season ? { ...file, season: o.season } : file),
}));
vi.mock('./usePlayerRater.ts', async (orig) => ({
  ...(await orig<typeof import('./usePlayerRater.ts')>()),
  usePlayerRater: () => ({ ready: true, of: () => undefined, historical: false, rostered: () => null, posRank: () => undefined, ratings: undefined, file: undefined }),
}));

const TEAMS = [{ id: 'AAA', name: 'Alpha Aces' }, { id: 'BBB', name: 'Bravo Bears' }, { id: 'CCC', name: 'Charlie Cats' }];

beforeEach(() => {
  resetFilterSession();
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  localStorage.clear();
  saveEvaluatorPrefs({ ...loadEvaluatorPrefs(), benchmark: { kind: 'per-game' } });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

/** Player Rankings: each row's name and the information row beneath it (owner request 2026-12-22: Team · Positions · health status). */
const rows = async (espn: Record<string, string>) => {
  render(<Host initial={seeded()} box={{}} espn={espn} teams={TEAMS}><EvaluatorView page="rankings" onGoRoster={() => {}} /></Host>);
  await waitFor(() => expect(document.querySelectorAll('.sh-scroll tbody tr .ev-meta').length).toBeGreaterThan(0));
  return new Map([...document.querySelectorAll<HTMLElement>('.sh-scroll tbody tr')].filter((r) => r.querySelector('.ev-meta')).map((r) => [r.querySelector('.ev-name')!.textContent!, r.querySelector<HTMLElement>('.ev-meta')!]));
};

describe('PlayerInfo parts', () => {
  const text = (el: HTMLElement) => el.textContent;
  it('team, then positions, then the tag; the tag and its separator are omitted when healthy', async () => {
    const r = await rows({ a: 'INJURY_RESERVE', b: 'DAY_TO_DAY', c: 'SUSPENSION' });
    expect(text(r.get('Aaron Able')!)).toBe('AAA · C · [IR]');
    expect(text(r.get('Bruno Baker')!)).toBe('BBB · C · [DTD]');
    expect(text(r.get('Carl Cole')!)).toBe('CCC · C · [SSPD]');
    expect(text(r.get('Dmitri Dale')!)).toBe('AAA · C'); // healthy: nothing after the positions
    expect(r.get('Dmitri Dale')!.querySelector('.inj-badge')).toBeNull();
    // The same shared badge (colour hook) as elsewhere.
    expect(r.get('Aaron Able')!.querySelector('.inj-badge')!.getAttribute('data-out')).toBe('true');
    expect(r.get('Bruno Baker')!.querySelector('.inj-badge')!.getAttribute('data-out')).toBe('false');
  });
  it('the other statuses read [O] and [Q]', async () => {
    const r = await rows({ a: 'OUT', b: 'QUESTIONABLE' });
    expect(text(r.get('Aaron Able')!)).toBe('AAA · C · [O]');
    expect(text(r.get('Bruno Baker')!)).toBe('BBB · C · [Q]');
  });
  it('a missing team or positions part is left out with its separator; multiple positions stay comma-separated', () => {
    const t = (props: Parameters<typeof PlayerInfo>[0]) => { const { container } = render(<Host initial={seeded()} box={{}}><PlayerInfo {...props} /></Host>); const s = container.querySelector('.ev-meta')!.textContent; cleanup(); return s; };
    expect(t({ team: 'CHI', positions: 'C, RW', nhlId: undefined })).toBe('CHI · C, RW');
    expect(t({ team: '', positions: 'C, RW', nhlId: undefined })).toBe('C, RW');
    expect(t({ team: 'CHI', positions: '', nhlId: undefined })).toBe('CHI');
    expect(t({ team: '', positions: '', nhlId: undefined })).toBe('');
  });
});
