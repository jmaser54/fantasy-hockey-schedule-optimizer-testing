// @vitest-environment jsdom
import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { Player } from '../domain/types.ts';
import { Ctx, type AppCtx } from './context.ts';
import { PlayerSearch } from './common.tsx';

afterEach(() => {
  document.body.innerHTML = '';
});

const P = (id: string, name: string, extra: Partial<Player> = {}): Player => ({ id, name, team: 'COL', positions: ['C'], eligibilitySource: 'espn', ...extra });
const data = { players: [P('nhl-1', 'Nathan MacKinnon', { nhlId: 1 }), P('nhl-2', 'Ghost Healthy', { nhlId: 2 }), P('nhl-3', 'Injured Ivan', { nhlId: 3 }), P('nhl-4', 'Gone Inactive', { nhlId: 4, inactive: true } as Partial<Player>)] };
const ctx = { data, state: { customPlayers: [] }, teams: new Map() } as unknown as AppCtx;

function search(q: string, exclude?: ReadonlySet<string>, alreadyIn?: string) {
  const picked: string[] = [];
  const r = render(
    <Ctx.Provider value={ctx}>
      <PlayerSearch exclude={exclude} alreadyIn={alreadyIn} onPick={(p) => picked.push(p.id)} />
    </Ctx.Provider>,
  );
  const input = screen.getByLabelText('Search players');
  fireEvent.focus(input);
  fireEvent.change(input, { target: { value: q } });
  return { r, picked, list: () => [...r.container.querySelectorAll('.suggest li')].map((l) => l.textContent) };
}

describe('PlayerSearch', () => {
  it('finds a player whatever his status (healthy, injured, inactive on the NHL feed), and can pick him', () => {
    for (const [q, id] of [['mackinnon', 'nhl-1'], ['ivan', 'nhl-3'], ['gone', 'nhl-4']] as const) {
      const { r, picked } = search(q);
      fireEvent.click(r.container.querySelector('.suggest li[role="option"]') as Element, { bubbles: true });
      fireEvent.mouseDown(r.container.querySelector('.suggest li[role="option"]')!);
      expect(picked).toEqual([id]);
      r.unmount();
    }
  });
  it('a player who is already on the roster / in the trade is named, not silently hidden behind "No players match"', () => {
    const { list } = search('mackinnon', new Set(['nhl-1']));
    const l = list().join(' | ');
    expect(l).toContain('Nathan MacKinnon is already on your roster.');
    expect(l).not.toContain('in this trade');
    expect(l).not.toContain('No players match');
  });
  it('Trade Lab keeps its trade-specific wording', () => {
    const l = search('mackinnon', new Set(['nhl-1']), 'on your roster or in this trade').list().join(' | ');
    expect(l).toContain('Nathan MacKinnon is already on your roster or in this trade');
  });
  it('a real miss still says no players match', () => {
    expect(search('zzzz', new Set(['nhl-1'])).list().join()).toContain('No players match');
  });
  it('the "already" line is not selectable', () => {
    const { r, picked } = search('mackinnon', new Set(['nhl-1']));
    const li = r.container.querySelector('li.already-added')!;
    fireEvent.mouseDown(li);
    expect(picked).toEqual([]);
  });
});
