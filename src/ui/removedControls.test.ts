/** Things removed on purpose must stay removed (source-of-truth §G 31). A static check of the current source: add a line here whenever something is removed deliberately. */
import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const src = (p: string) => readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8');

describe('removed controls stay removed', () => {
  it('the Player Card has no [IR] placement badge (2026-12-22)', () => {
    expect(src('src/ui/PlayerCard.tsx')).not.toMatch(/card-ir|\[IR\]/);
    expect(src('src/styles.css')).not.toContain('.card-ir');
  });
  it('Schedules has no all-rounds "Full Playoffs" context column for a single round or Custom (2026-12-22)', () => {
    const s = src('src/ui/Rankings.tsx');
    expect(s).not.toContain('summaryCol');
    expect(s).not.toContain("label: 'Full Playoffs'");
  });
  it('the Matchup Planner has no "Injured Players" availability section (2026-12-21)', () => {
    expect(src('src/ui/Matchup.tsx')).not.toMatch(/Injured Players|ScenarioAvailability/);
  });
  it('the Category Breakdown has no category toggle, and nothing but the pencil opens a player\'s projections (2026-12-24)', () => {
    expect(src('src/ui/MatchupResults.tsx')).not.toMatch(/mp-cats|aria-label="Category"/);
    expect(src('src/styles.css')).not.toMatch(/\.mp-cats|\.mp-open-line/);
  });
  it('a player\'s row has no Trend control or timeframe dialog, and the skaters outside the lineup no header (2026-12-24)', () => {
    expect(src('src/ui/MatchupResults.tsx')).not.toMatch(/Trend|mp-trend|PlayerTimeframe|Not in the lineup, not counted/);
    expect(src('src/styles.css')).not.toMatch(/\.mp-trend|\.mp-timeframe|\.mp-off-head/);
  });
  it('a statistic has no Save or Cancel of its own, and the first names of the production rates page and the resets are gone (2026-12-25)', () => {
    expect(src('src/ui/MatchupProjections.tsx') + src('src/styles.css')).not.toMatch(/mpj-(save|cancel|actions)\b/);
    for (const f of readdirSync(new URL('../../src/ui', import.meta.url)).filter((n) => /\.tsx?$/.test(n) && !n.includes('.test.'))) {
      expect(src(`src/ui/${f}`), f).not.toMatch(/Individual Player Adjustments|Reset All Manual Corrections|>Reset All</);
    }
  });
  it('the resets of the whole matchup are on the results page only: none on the production rates page or in the Category Breakdown heading (2026-12-26)', () => {
    expect(src('src/ui/PlayerAdjustments.tsx')).not.toMatch(/Reset Player Production Rates|onReset/);
    expect(src('src/ui/MatchupResults.tsx') + src('src/styles.css')).not.toMatch(/BreakdownHead|mp-bd-head/);
  });
  it('scoreboard labels and numbers have no underline, and the calculation they lead to no outline (2026-12-24)', () => {
    const css = src('src/styles.css');
    expect(css).not.toContain('mp-target');
    for (const rule of css.match(/^.*\.tcs-(cat|val)\b.*$/gm)!) expect(rule).not.toMatch(/underline|text-decoration/);
    expect(css).toMatch(/#mp-breakdown \[data-breakdown\]:focus \{ outline: none; \}/);
  });
  it('the inline "already on" line says "your roster or in this trade" only in Trade Lab (2026-12-22)', () => {
    expect(src('src/ui/common.tsx')).not.toContain('or in this trade');
    expect(src('src/ui/Trades.tsx')).toContain('on your roster or in this trade');
  });
  it('no app string says "NHL injured reserve" or "NHL IR": the designation is IR everywhere (2026-12-22; code comments are fine)', () => {
    for (const dir of ['src/ui', 'src/domain', 'src/state']) {
      for (const f of readdirSync(new URL(`../../${dir}`, import.meta.url)).filter((n) => /\.tsx?$/.test(n) && !n.includes('.test.'))) {
        const code = src(`${dir}/${f}`).replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|\s)\/\/.*$/gm, '');
        expect(code, `${dir}/${f}`).not.toMatch(/NHL injur(ed|y) reserve|NHL IR\b/i);
      }
    }
  });
});
