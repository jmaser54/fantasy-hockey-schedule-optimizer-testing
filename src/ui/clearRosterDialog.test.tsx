import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { reducer, initialState } from '../state/appState.ts';
import { clearRosterMessage, ConfirmClearDialog } from './Roster.tsx';

describe('Clear Roster confirmation', () => {
  it('keeps the former confirmation wording', () => {
    expect(clearRosterMessage(17)).toBe('Remove all 17 players from your roster? This can’t be undone. Your league settings are kept.');
  });

  it('renders an accessible alertdialog with Cancel and Remove all', () => {
    const html = renderToStaticMarkup(createElement(ConfirmClearDialog, { count: 3, onCancel: () => {}, onConfirm: () => {} }));
    expect(html).toContain('role="alertdialog"');
    expect(html).toContain('aria-modal="true"');
    expect(html).toContain('aria-labelledby="clear-roster-title"');
    expect(html).toContain('aria-describedby="clear-roster-msg"');
    expect(html).toContain('Remove all 3 players from your roster?');
    expect(html).toMatch(/>Cancel<\/button>/);
    expect(html).toMatch(/>Remove all<\/button>/);
  });

  it('does not depend on the native window.confirm()', () => {
    const g = globalThis as { confirm?: unknown };
    const saved = g.confirm;
    let called = 0;
    g.confirm = () => { called++; return false; };
    try {
      renderToStaticMarkup(createElement(ConfirmClearDialog, { count: 2, onCancel: () => {}, onConfirm: () => {} }));
    } finally {
      g.confirm = saved;
    }
    expect(called).toBe(0);
  });

  it('the clearRoster action (run by Remove all) still empties roster, manual lineups and trade drops', () => {
    const s0 = initialState();
    const s = { ...s0, roster: [{ playerId: 'a' }, { playerId: 'b' }] as typeof s0.roster, manual: { '2027-01-05': { start: ['a'], sit: [] } } as unknown as typeof s0.manual, scenario: { ...s0.scenario, drops: ['a'] } };
    const t = reducer(s, { type: 'clearRoster' });
    expect(t.roster).toEqual([]);
    expect(t.manual).toEqual({});
    expect(t.scenario.drops).toEqual([]);
    expect(t.league).toEqual(s.league);
  });
});
