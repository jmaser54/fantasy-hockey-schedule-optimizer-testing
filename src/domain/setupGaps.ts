/**
 * What exactly is incomplete in League Settings (2026-12-01), so the amber "!" can say what needs attention and where. The same
 * rules as `setupNeeds` (appState.ts): a league is complete when `validateLeague` has no errors and the scoring is confirmed with at
 * least one skater category; `leagueGaps` is empty exactly then. It only describes; nothing here changes any setting.
 */
import type { LeagueConfig } from './types.ts';
import { activeSlotCount, isLeagueComplete } from './league.ts';
import { isScoringComplete, type ScoringSettings } from './scoring.ts';

export interface SetupGap {
  /** Stable key: 'rosterSize', 'irSlots', 'slot:<index>:count' | ':name' | ':positions', 'active-slots', 'scoring', 'league'. */
  id: string;
  /** What is incomplete, as the field is named in League Settings. */
  label: string;
  /** Why, in a few words. */
  detail: string;
}

const invalidInt = (n: number, min: number) => !Number.isInteger(n) || n < min;

/** Every incomplete League Settings field, in the order the page shows them. */
export function leagueGaps(league: LeagueConfig, scoring: ScoringSettings): SetupGap[] {
  const gaps: SetupGap[] = [];
  if (invalidInt(league.rosterSize, 1)) gaps.push({ id: 'rosterSize', label: 'Roster Size', detail: Number.isNaN(league.rosterSize) ? 'enter a number' : 'must be at least 1' });
  if (invalidInt(league.irSlots, 0)) gaps.push({ id: 'irSlots', label: 'IR Slots', detail: Number.isNaN(league.irSlots) ? 'enter a number (0 if none)' : 'cannot be negative' });
  league.slots.forEach((s, i) => {
    const name = s.label.trim() || 'Unnamed slot';
    if (!s.label.trim()) gaps.push({ id: `slot:${i}:name`, label: 'Slot name', detail: 'every lineup slot needs a name' });
    // A blank count is zero (2026-12-10): only a wrong number is a gap here. A league with no active seat at all is reported below.
    if (!Number.isNaN(s.count) && invalidInt(s.count, 0)) gaps.push({ id: `slot:${i}:count`, label: `${name} count`, detail: 'must be 0 or more' });
    else if (s.count > 0 && s.accepts.length === 0) gaps.push({ id: `slot:${i}:positions`, label: `${name} positions`, detail: 'choose at least one position' });
  });
  const countsOk = league.slots.every((s) => Number.isNaN(s.count) || !invalidInt(s.count, 0));
  if (countsOk && activeSlotCount(league) === 0) {
    // No seat at all: the section is incomplete. Outline the blank counts where there are any, otherwise name the section.
    const blanks = league.slots.flatMap((s, i) => (Number.isNaN(s.count) ? [i] : []));
    if (blanks.length) for (const i of blanks) gaps.push({ id: `slot:${i}:count`, label: `${league.slots[i]!.label.trim() || 'Unnamed slot'} count`, detail: 'enter at least one lineup slot' });
    else gaps.push({ id: 'active-slots', label: 'Lineup slots', detail: 'add at least one active lineup slot' });
  }
  const filled = !invalidInt(league.rosterSize, 1) && countsOk;
  if (filled && activeSlotCount(league) > league.rosterSize) gaps.push({ id: 'active-slots', label: 'Lineup slots', detail: 'active slots exceed Roster Size' });
  if (!scoring.skater.length) gaps.push({ id: 'scoring', label: 'Scoring Categories', detail: 'choose at least one skater category' });
  else if (!isScoringComplete(scoring)) gaps.push({ id: 'scoring', label: 'Scoring Categories', detail: 'review them and press Save to confirm' });
  // Anything else validateLeague rejects (e.g. a duplicate slot id): never leave the indicator unexplained.
  if (!gaps.some((g) => g.id !== 'scoring') && !isLeagueComplete(league)) gaps.push({ id: 'league', label: 'League Settings', detail: 'a setting is invalid' });
  return gaps;
}

/** A short list of what is incomplete, in page order; blank slot counts are grouped ("lineup slot counts (C, LW)"). */
export function describeGaps(gaps: readonly SetupGap[]): string {
  const isCount = (g: SetupGap) => /^slot:\d+:count$/.test(g.id);
  const counts = gaps.filter(isCount).map((g) => g.label.replace(/ count$/, ''));
  const parts: string[] = [];
  for (const g of gaps) {
    if (isCount(g)) {
      if (counts.length) parts.push(`lineup slot counts (${counts.join(', ')})`);
      counts.length = 0;
    } else parts.push(g.id === 'scoring' ? `Scoring Categories (${g.detail})` : g.label);
  }
  return parts.join(', ');
}

/**
 * The League Settings page's note (owner wording, 2026-12-01): names the sections that still need input, then how to finish. Lineup slot problems
 * of any kind read as "Daily Lineup Slots", the section's own title. Only the wording; `leagueGaps` decides what is incomplete.
 */
export function stillNeededMessage(gaps: readonly SetupGap[]): string {
  const section = (g: SetupGap) => (g.id.startsWith('slot:') || g.id === 'active-slots' ? 'Daily Lineup Slots' : g.label);
  const names = [...new Set(gaps.map(section))];
  return `Still needed: ${names.join(', ')}. Press save to confirm.`;
}
