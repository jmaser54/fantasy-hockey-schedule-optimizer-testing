import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { buildPlayerIndex, extractRosterNames } from './rosterImport.ts';
import type { Player } from './types.ts';

/**
 * An ESPN fantasy hockey team page copied whole (owner's paste, 2026-12-03; other managers' personal names replaced by "Manager A…", the stat numbers are
 * representative): league navigation, every manager's team name, the user's matchups, the Skaters and Goalies roster tables, their stats tables and the footer.
 */
const page = readFileSync('src/domain/fixtures/espn-full-page.txt', 'utf8');
const TEAMS = new Set('ANA BOS BUF CAR CBJ CGY CHI COL DAL DET EDM FLA LAK MIN MTL NJD NSH NYI NYR OTT PHI PIT SEA SJS STL TBL TOR UTA VAN VGK WPG WSH'.split(' '));
const ROSTER: [string, string, Player['positions']][] = [
  ['John Tavares', 'TOR', ['C']], ['Zach Benson', 'BUF', ['LW']], ['Victor Olofsson', 'VGK', ['RW']], ['Leon Draisaitl', 'EDM', ['C']], ['Tim Stutzle', 'OTT', ['C', 'LW']],
  ['Kirill Kaprizov', 'MIN', ['LW']], ['Vasily Podkolzin', 'EDM', ['RW', 'LW']], ['Drake Batherson', 'OTT', ['RW', 'LW']], ['Ryan Leonard', 'WSH', ['RW']],
  ['Darren Raddysh', 'TOR', ['D']], ['Charlie McAvoy', 'BOS', ['D']], ['Nikita Zadorov', 'BOS', ['D']], ['Shayne Gostisbehere', 'CAR', ['D']],
  ['Matthew Schaefer', 'NYI', ['D']], ['Jake Sanderson', 'OTT', ['D']], ['Seth Jarvis', 'CAR', ['RW']], ['Brad Marchand', 'FLA', ['LW', 'RW']],
  ['Logan Mailloux', 'STL', ['D']], ['Connor Bedard', 'CHI', ['C', 'RW']], ['Leo Carlsson', 'ANA', ['C']],
  ['Devon Levi', 'EDM', ['G']], ['Dylan Garand', 'NYR', ['G']], ['Joonas Korpisalo', 'NYR', ['G']], ['Laurent Brossoit', 'ANA', ['G']],
];
// Players who are NOT on the user's roster but whose names appear in the page's navigation, other teams, trending lists or elsewhere.
const OTHERS: [string, string, Player['positions']][] = [
  ['Connor McDavid', 'EDM', ['C']], ['Quinn Hughes', 'MIN', ['D']], ['Jack Hughes', 'NJD', ['C']], ['Auston Matthews', 'TOR', ['C']], ['Nathan MacKinnon', 'COL', ['C']],
];
const mk = (list: typeof ROSTER) => list.map(([name, team, positions], i): Player => ({ id: `p${i}-${name}`, name, team, positions, eligibilitySource: 'nhl' }));
const everyone = mk([...ROSTER, ...OTHERS]);
const index = buildPlayerIndex(everyone);
const names = (r: ReturnType<typeof extractRosterNames>) => r.matched.map((p) => p.name);

describe('ESPN full-page paste (owner fixture)', () => {
  const r = extractRosterNames(page, index, TEAMS);

  it('imports exactly the 24 players on the user’s roster, in page order', () => {
    expect(names(r)).toEqual(ROSTER.map(([n]) => n));
    expect(r.review).toEqual([]);
  });

  it('does not import Connor McDavid, who only appears in another manager’s team name', () => {
    expect(page).toContain('Connor McDavid, and others (CMCD)');
    expect(names(r)).not.toContain('Connor McDavid');
    expect(r.review.map((x) => x.name)).not.toContain('Connor McDavid');
  });

  it('imports Charlie McAvoy and Connor Bedard (IR slot)', () => {
    expect(names(r)).toContain('Charlie McAvoy');
    expect(names(r)).toContain('Connor Bedard');
  });

  it('reads no player from the navigation, other teams, matchups, stats tables or footer', () => {
    expect(r.unrecognized).toEqual([]);
    expect(names(r).filter((n) => OTHERS.some(([o]) => o === n))).toEqual([]);
  });

  it('names the user’s team', () => {
    expect(r.team).toBe('Thomas, the Tank, My Engine');
  });
});

describe('ESPN full-page paste: misleading content outside the roster tables', () => {
  const expected = ROSTER.map(([n]) => n);
  const withLine = (after: string, ...extra: string[]) => {
    expect(page).toContain(after);
    return page.replace(after, [after, ...extra].join('\n'));
  };
  const run = (text: string) => extractRosterNames(text, index, TEAMS);

  it.each([
    ['the league navigation', 'Opposing Teams', ['Quinn Hughes (QH)', 'Nathan MacKinnon']],
    ['another manager’s team and name', 'Manager D', ['Auston Matthews, Jack Hughes, and friends (AMJH)', 'Jack Hughes']],
    ['the matchup (opponent) information', 'Current Matchup', ['Connor McDavid', '9-4-0', 'vs Nathan MacKinnon']],
    ['the Trending / Stats tabs', 'Trending', ['Auston Matthews', 'Quinn Hughes', 'Connor McDavid +4.2']],
    ['the Set Lineup date strip', 'Set Lineup:', ['Connor McDavid']],
  ])('ignores names in %s', (_what, after, extra) => {
    const r = run(withLine(after, ...extra));
    expect(r.matched.map((p) => p.name)).toEqual(expected);
    expect(r.review).toEqual([]);
  });

  it('ignores names after the roster tables (stats table region, support links, footer, chat)', () => {
    let text = withLine('November 29 Skaters\tResearch', 'Connor McDavid');
    text = text.replace('Fantasy Chat', 'Fantasy Chat\nQuinn Hughes\nAuston Matthews EDM C');
    const r = run(text);
    expect(r.matched.map((p) => p.name)).toEqual(expected);
    expect(r.review).toEqual([]);
  });

  it('keeps a player who appears both in the roster and in the navigation exactly once', () => {
    const r = run(withLine('Opposing Teams', 'Leon Draisaitl (DRAI)'));
    expect(r.matched.map((p) => p.name)).toEqual(expected);
  });

  it('reads CRLF line endings and a Skaters-only page', () => {
    const crlf = page.replace(/\n/g, '\r\n');
    expect(run(crlf).matched.map((p) => p.name)).toEqual(expected);
    const goalieStart = page.indexOf('Goalies\tNovember 29');
    const skatersOnly = page.slice(0, goalieStart);
    expect(run(skatersOnly).matched.map((p) => p.name)).toEqual(ROSTER.slice(0, 20).map(([n]) => n));
  });
});

describe('other roster paste formats are unchanged', () => {
  const run = (text: string) => extractRosterNames(text, index, TEAMS);
  it('a bare "Skaters" heading without the ESPN SLOT table does not switch on the page reader', () => {
    const r = run('Skaters\nConnor McDavid EDM\nQuinn Hughes MIN');
    expect(r.matched.map((p) => p.name)).toEqual(['Connor McDavid', 'Quinn Hughes']);
    expect(r.team).toBeUndefined();
  });
  it('plain lists, Last-First, slot rows and comma lists are read as before', () => {
    expect(run('Connor McDavid\nJohn Tavares\nTim Stutzle').matched.map((p) => p.name)).toEqual(['Connor McDavid', 'John Tavares', 'Tim Stutzle']);
    expect(run('McDavid, Connor (EDM)\nHughes, Quinn (MIN)').matched.map((p) => p.name)).toEqual(['Connor McDavid', 'Quinn Hughes']);
    expect(run('C\tConnor McDavid Edm C\tMOVE\t@VAN\nBN\tLeo Carlsson Ana C').matched.map((p) => p.name)).toEqual(['Connor McDavid', 'Leo Carlsson']);
    expect(run('Connor McDavid, Leon Draisaitl, Devon Levi').matched.map((p) => p.name)).toEqual(['Connor McDavid', 'Leon Draisaitl', 'Devon Levi']);
  });
});
