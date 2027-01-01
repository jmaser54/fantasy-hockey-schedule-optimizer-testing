// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { RosterView } from './Roster.tsx';
import { Ctx, useApp, type AppCtx } from './context.ts';
import { GuidedAddCtx } from './guidedAddContext.ts';
import { opponentRosterCtx } from './matchupScope.ts';
import { Host, seeded, type HarnessBox } from './simHarness.tsx';
import type { TransactionPlan } from '../domain/rosterTransactions.ts';

afterEach(cleanup);

/** Search additions are roster transactions (limits enforced, a dated event); paste and screenshot imports are `addPlayers` (no dated events) limited to the players that fit (2026-12-18). */
const start = vi.fn();
function Scoped({ scope, children }: { scope: (root: AppCtx) => AppCtx; children: React.ReactNode }) {
  const root = useApp();
  return <Ctx.Provider value={scope(root)}>{children}</Ctx.Provider>;
}
/** `guided`: the app's guided-Add starter (absent in isolated views). `scope` changes the context the roster page sees. */
function open(rosterSize: number, opts: { guided?: boolean; scope?: (root: AppCtx) => AppCtx } = {}) {
  const box: Partial<HarnessBox> = {};
  start.mockClear();
  const body = opts.scope ? <Scoped scope={opts.scope}><RosterView /></Scoped> : <RosterView />;
  render(<Host initial={seeded((s) => ({ ...s, league: { ...s.league, rosterSize } }))} box={box}><GuidedAddCtx.Provider value={opts.guided ? { start } : null}>{body}</GuidedAddCtx.Provider></Host>);
  const add = screen.queryByRole('button', { name: /Add Players/ });
  if (add) fireEvent.click(add);
  return box;
}
const searchFor = (q: string) => {
  const input = screen.getByLabelText('Search players');
  fireEvent.focus(input);
  fireEvent.change(input, { target: { value: q } });
  fireEvent.mouseDown(document.querySelector('.suggest li[role="option"]')!);
};

const plan = (codes: string[]) => ({ valid: false, errors: codes.map((code) => ({ code, message: `msg ${code}` })) }) as unknown as TransactionPlan;

describe('search additions versus imports', () => {
  it('a search addition over the roster limit is refused with the reason and changes nothing (no guided Add available)', () => {
    const box = open(4); // a, b, c and the goalie already fill four
    const before = box.state!;
    searchFor('Dmitri');
    expect(box.state).toBe(before);
    expect(box.toast).toHaveBeenCalledWith(expect.stringMatching(/limit is 4/));
  });
  it('a search addition within the limit is a transaction: the player is on the roster from today, with an event and a log entry', () => {
    const box = open(5);
    searchFor('Dmitri');
    const s = box.state!;
    expect(s.roster.map((e) => e.playerId)).toContain('d');
    expect(s.txLog.txs).toHaveLength(1);
    expect(s.txLog.txs[0]!.ops[0]).toMatchObject({ kind: 'add', playerId: 'd', createdEntry: true });
    expect(s.rosterEvents.some((e) => e.playerId === 'd' && e.id === 't1.0.e')).toBe(true);
    expect(box.toast).not.toHaveBeenCalled();
  });
  it('a pasted import over the limit adds the player to the ordinary roster (nothing is lost) and marks the roster as being resolved', () => {
    const box = open(4);
    fireEvent.click(screen.getByRole('tab', { name: 'Paste Roster' }));
    fireEvent.change(screen.getByLabelText('Paste player names'), { target: { value: 'Dmitri Dale' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add Players' }));
    expect(box.state!.roster.map((e) => e.playerId)).toContain('d');
    expect(box.state!.resolveImport).toBe(true);
    expect(screen.getByText('Roster is over the limit. Drop or move a player to IR.')).toBeTruthy();
    expect(screen.queryByRole('region', { name: 'Make room for your roster upload' })).toBeNull();
  });
  it('a pasted import within the limit is still the import baseline: no transaction, no dated events', () => {
    const box = open(5);
    fireEvent.click(screen.getByRole('tab', { name: 'Paste Roster' }));
    fireEvent.change(screen.getByLabelText('Paste player names'), { target: { value: 'Dmitri Dale' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add Players' }));
    const s = box.state!;
    expect(s.roster.map((e) => e.playerId)).toContain('d');
    expect(s.txLog.txs).toHaveLength(0);
    expect(s.rosterEvents).toEqual([]);
  });
});

describe('a full roster starts the guided Add (Batch A)', () => {
  it('My Team search: the incoming player is handed to the guided Add; no notification, nothing committed', () => {
    const box = open(4, { guided: true });
    const before = box.state!;
    searchFor('Dmitri');
    expect(start).toHaveBeenCalledWith('d');
    expect(box.toast).not.toHaveBeenCalled();
    expect(box.state).toBe(before);
  });
  it('with room, the search still adds directly and never starts the guided Add', () => {
    const box = open(5, { guided: true });
    searchFor('Dmitri');
    expect(start).not.toHaveBeenCalled();
    expect(box.state!.roster.map((e) => e.playerId)).toContain('d');
  });
  it('a refusal for any other reason keeps its notification', () => {
    const box = open(5, { guided: true, scope: (root) => ({ ...root, transact: () => plan(['unknown-player']) }) });
    searchFor('Dmitri');
    expect(start).not.toHaveBeenCalled();
    expect(box.toast).toHaveBeenCalledWith('msg unknown-player');
  });
  it('a full roster together with another reason is still a notification, not a guided Add', () => {
    const box = open(5, { guided: true, scope: (root) => ({ ...root, transact: () => plan(['over-roster', 'already-rostered']) }) });
    searchFor('Dmitri');
    expect(start).not.toHaveBeenCalled();
    expect(box.toast).toHaveBeenCalledWith('msg over-roster');
  });
  it('the opponent’s scoped roster never starts a guided Add; a refusal the roster-full warning cannot explain (there is room today) keeps its notification', () => {
    const box = open(5, { guided: true, scope: (root) => ({ ...opponentRosterCtx(root), transact: () => plan(['over-roster']) }) });
    searchFor('Dmitri');
    expect(start).not.toHaveBeenCalled();
    expect(box.toast).toHaveBeenCalledWith('msg over-roster');
  });
  it('the opponent’s own search adds to the scenario pool, never to My Team', () => {
    const box = open(4, { guided: true, scope: opponentRosterCtx });
    const mine = box.state!.roster;
    searchFor('Dmitri');
    expect(start).not.toHaveBeenCalled();
    expect(box.state!.roster).toBe(mine);
    expect(box.state!.matchup.opponent.roster.map((e) => e.playerId)).toContain('d');
  });

  describe('a newly created custom player', () => {
    // The harness directory has no teams and does not know custom players, so this context adds both (as the app's own does).
    const withCustom = (root: AppCtx): AppCtx => ({
      ...root,
      teams: new Map([['AAA', { id: 'AAA', name: 'Team A' } as never]]),
      resolve: (id) => root.resolve(id) ?? root.state.customPlayers.find((p) => p.id === id),
    });
    const create = () => {
      fireEvent.click(screen.getByRole('tab', { name: 'Paste Roster' }));
      fireEvent.change(screen.getByLabelText('Paste player names'), { target: { value: 'Zork Quux' } });
      fireEvent.click(screen.getByRole('button', { name: 'Add Players' }));
      fireEvent.click(screen.getByRole('button', { name: /Add as New Player/ }));
      fireEvent.change(document.querySelector('.import-result select') as HTMLSelectElement, { target: { value: 'AAA' } });
      fireEvent.click(document.querySelector('.import-result .pos-toggles button') as HTMLElement);
      fireEvent.click(screen.getByRole('button', { name: 'Create' }));
    };
    it('on a full roster the guided Add starts with the new player, who is stored and resolvable', () => {
      const box = open(4, { guided: true, scope: withCustom });
      create();
      expect(start).toHaveBeenCalledTimes(1);
      const id = start.mock.calls[0]![0] as string;
      expect(box.state!.customPlayers.map((p) => p.id)).toContain(id);
      expect(box.state!.customPlayers.find((p) => p.id === id)!.name).toBe('Zork Quux');
      expect(box.state!.roster.map((e) => e.playerId)).not.toContain(id); // not added until the guided Add is confirmed
      expect(box.toast).not.toHaveBeenCalled();
    });
    it('with room it is added directly, as before', () => {
      const box = open(9, { guided: true, scope: withCustom });
      create();
      expect(start).not.toHaveBeenCalled();
      expect(box.state!.roster.some((e) => e.playerId.startsWith('custom-'))).toBe(true);
      expect(box.toast).not.toHaveBeenCalled();
    });
    it('on a full roster without a guided Add available, the planner’s message is shown', () => {
      const box = open(4, { scope: withCustom });
      create();
      expect(box.toast).toHaveBeenCalledWith(expect.stringMatching(/limit is 4/));
    });
  });

  it('a player already on My Team is named as "already on your roster." (no trade wording) and is not added', () => {
    const box = open(5);
    const before = box.state!.roster;
    const input = screen.getByLabelText('Search players');
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: 'Aaron' } });
    const line = document.querySelector('.suggest li.already-added')!;
    expect(line.textContent).toBe('Aaron Able is already on your roster.');
    expect(document.querySelector('.suggest li[role="option"]')).toBeNull();
    expect(box.state!.roster).toBe(before);
  });
});
