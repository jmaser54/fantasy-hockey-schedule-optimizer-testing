import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { PlayerRaterFile, PlayersFile } from './format.ts';
import { goalieLookup } from '../ui/evaluatorFormat.ts';

const read = <T>(name: string): T => JSON.parse(readFileSync(new URL(`../../public/data/${name}`, import.meta.url), 'utf8')) as T;
const rater = read<PlayerRaterFile>('player-rater.json');
const directory = new Map(read<PlayersFile>('players.json').players.flatMap((p) => (p.nhlId !== undefined ? [[p.nhlId, { name: p.name, team: p.team }] as const] : [])));

// The ten goalies the player directory lacked on 2026-12-01 (1-5 GP call-ups), named from the NHL goalie season report (matched by playerId).
const RESOLVED: Record<number, [string, string]> = {
  8473503: ['James Reimer', 'NYR'], 8477035: ['Matt Tomkins', 'EDM'], 8477484: ['Spencer Martin', 'NYR'], 8477992: ['Jonas Johansson', 'OTT'], 8482821: ['Arvid Soderblom', 'CHI'],
  8482949: ['Arsenii Sergeev', 'CGY'], 8483575: ['Matt Murray', 'NSH'], 8484268: ['Nikita Tolopilo', 'VAN'], 8484900: ['Cooper Black', 'FLA'], 8485545: ['Michal Postava', 'DET'],
};

describe('goalie names in the published Player Rater', () => {
  const look = goalieLookup(directory, rater.goalieNames);
  it('every goalie with season totals has a name and team (directory or goalieNames)', () => {
    const missing = Object.entries(rater.goalies).filter(([k, g]) => g.s && !look(Number(k.slice(4)))).map(([k]) => k);
    expect(missing).toEqual([]);
  });
  it('the ten former "Goalie not in player data" goalies resolve to their NHL report names, never by guessing', () => {
    for (const [id, [name]] of Object.entries(RESOLVED)) {
      if (!rater.goalies[`nhl-${id}`]) continue; // no longer in the Player Rater
      const got = look(Number(id));
      expect(got, `goalie ${id}`).toBeDefined();
      expect(got!.team).toMatch(/^[A-Z]{3}$/);
      expect(got!.name).toBe(name);
    }
  });
  it('goalieNames only names goalies the Player Rater lists', () => {
    for (const id of Object.keys(rater.goalieNames ?? {})) expect(rater.goalies[id]).toBeDefined();
  });
});
