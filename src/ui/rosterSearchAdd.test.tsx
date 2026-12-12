// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { RosterView } from './Roster.tsx';
import { Host, seeded, type HarnessBox } from './simHarness.tsx';

afterEach(cleanup);

/** Search additions are roster transactions (limits enforced, a dated event); paste and screenshot imports stay warning-only `addPlayers`. */
function open(rosterSize: number) {
  const box: Partial<HarnessBox> = {};
  render(<Host initial={seeded((s) => ({ ...s, league: { ...s.league, rosterSize } }))} box={box}><RosterView /></Host>);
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

describe('search additions versus imports', () => {
  it('a search addition over the roster limit is refused with the reason and changes nothing', () => {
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
    expect(box.toast).toHaveBeenCalledWith('Added Dmitri Dale');
  });
  it('a pasted import of the same player over the limit is accepted (warning-only) and creates no transaction', () => {
    const box = open(4);
    fireEvent.click(screen.getByRole('tab', { name: 'Paste Roster' }));
    fireEvent.change(screen.getByLabelText('Paste player names'), { target: { value: 'Dmitri Dale' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add Players' }));
    const s = box.state!;
    expect(s.roster.map((e) => e.playerId)).toContain('d');
    expect(s.roster).toHaveLength(5); // over the limit of 4: shown as a warning elsewhere
    expect(s.txLog.txs).toHaveLength(0);
    expect(s.rosterEvents).toEqual([]);
  });
});
