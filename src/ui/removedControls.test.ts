/** Things removed on purpose must stay removed (source-of-truth §G 31). A static check of the current source: add a line here whenever something is removed deliberately. */
import { readFileSync } from 'node:fs';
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
  it('the inline "already on" line says "your roster or in this trade" only in Trade Lab (2026-12-22)', () => {
    expect(src('src/ui/common.tsx')).not.toContain('or in this trade');
    expect(src('src/ui/Trades.tsx')).toContain('on your roster or in this trade');
  });
});
