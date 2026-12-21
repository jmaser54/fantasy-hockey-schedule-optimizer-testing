import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/** Routine success toasts removed (owner request 2026-12-23): the result is already visible. Errors, warnings and the navigation-block message stay. */
const REMOVED: [string, string[]][] = [
  ['src/ui/ActionConfirm.tsx', ['DONE_VERB', 'toast(']],
  ['src/ui/GuidedAdd.tsx', ["'Activated'", 'toast(']],
  ['src/ui/Lineup.tsx', ['Lineup saved.']],
  ['src/ui/Settings.tsx', ['Settings saved']],
  ['src/ui/Trades.tsx', ['Roster updated.']],
  ['src/ui/Teams.tsx', ['toast(`Added', 'toast(`Deleted']],
  ['src/ui/Matchup.tsx', ['New matchup started.']],
  ['src/ui/Roster.tsx', ['Roster cleared', 'toast(`Activated', 'toast(`Added ${p.name}`)']],
  ['src/ui/matchupScope.ts', ['Synced from My Team', 'already synced']],
];
const KEPT: [string, string][] = [
  ['src/ui/Lineup.tsx', 'That change couldn’t be saved.'],
  ['src/ui/Roster.tsx', 'could not be added'],
  ['src/ui/Evaluator.tsx', 'Pinned players cleared'],
  ['src/ui/Teams.tsx', 'issueText(issue, name)'],
];
describe('routine success toasts', () => {
  for (const [file, strings] of REMOVED) {
    it(`${file} no longer announces a visible result`, () => {
      const text = readFileSync(file, 'utf8');
      for (const s of strings) expect(text, s).not.toContain(s);
    });
  }
  it('validation errors and failures keep their messages', () => {
    for (const [file, s] of KEPT) expect(readFileSync(file, 'utf8'), s).toContain(s);
  });
});
