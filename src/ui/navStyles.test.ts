import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { AREAS } from './App.tsx';

const css = readFileSync(join(__dirname, '..', 'styles.css'), 'utf8');
const block = (re: RegExp) => css.match(re)?.[0] ?? '';

describe('top-level navigation (2026-12-14): six areas, one row, the original sizes', () => {
  it('order', () => expect(AREAS.map((a) => a.label)).toEqual(['Games Optimizer', 'Stats Normalizer', 'Matchup Planner', 'Trade Lab', 'Teams', 'Settings']));
  it('desktop: 16px bold, 7px 12px, no wrapping', () => {
    expect(css).toMatch(/\.area \{ border: 0; background: none; padding: 7px 12px; border-radius: 8px; font-size: 16px; font-weight: 700; color: var\(--muted\); white-space: nowrap; \}/);
  });
  it('small tablets: 14px, 5px 10px (601-860px)', () => {
    expect(block(/@media \(min-width: 601px\) and \(max-width: 860px\) \{[^}]*\}/)).toContain('.area { font-size: 14px; padding: 5px 10px; }');
  });
  it('phones (≤600px): the original two-line 12.5px / 6px 3px labels', () => {
    expect(css).toContain('.area { width: min-content; padding: 6px 3px; font-size: 12.5px; white-space: normal; line-height: 1.15; text-align: center; }');
    expect(block(/@media \(max-width: 340px\) \{\s*\.area \{ font-size: 12px; \}/)).toBeTruthy();
  });
  it('no compression tricks: no grid, no second row, no letter-spacing or tighter padding on the areas', () => {
    expect(css).not.toMatch(/\.areas \{[^}]*(display: grid|flex-wrap)/);
    expect(css).not.toMatch(/\.area \{[^}]*letter-spacing/);
    expect(css).not.toMatch(/\.area \{ padding: 6px 1px/);
  });
  it('where six names do not fit they scroll inside their own row at their own size, and the page never does', () => {
    expect(css).toMatch(/\.areas \{ overflow-x: auto; scrollbar-width: none;/);
    expect(css).toContain('.area { flex: none; }');
  });
});
