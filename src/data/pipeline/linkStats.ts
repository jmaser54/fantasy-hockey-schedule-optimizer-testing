import type { PlayersFile, SkaterStatLine } from '../format.ts';

type Player = PlayersFile['players'][number];

const norm = (s: string) =>
  s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

export interface LinkResult {
  players: Player[];
  /** ESPN-only directory entries given their NHL id (exact name + team, one candidate each way). */
  linked: { id: string; name: string; team: string; nhlId: number }[];
  /** Name + team matched more than one entry on either side; never guessed. */
  ambiguous: { name: string; team: string; ids: string[]; nhlIds: number[] }[];
  /** Skaters with stats and no directory entry at all (nothing to link). */
  noEntry: { nhlId: number; name: string; teams: string[] }[];
}

/**
 * The NHL skater stats list some players the directory only knows from ESPN (an ESPN-only entry, no NHL id), so they lose their ESPN
 * eligibility everywhere an NHL id is the key. Link an ESPN-only skater to a stats skater only on an EXACT normalised name AND team match
 * with exactly one candidate on each side; anything else is reported, never guessed. Existing NHL ids and ids of entries never change.
 */
export function linkStatsToDirectory(players: readonly Player[], skaters: readonly SkaterStatLine[]): LinkResult {
  const known = new Set(players.flatMap((p) => (p.nhlId !== undefined ? [p.nhlId] : [])));
  const orphans = skaters.filter((s) => !known.has(s.nhlId));
  const espnOnly = players.filter((p) => p.nhlId === undefined && p.espnId !== undefined && !p.positions.includes('G'));
  const key = (name: string, team: string) => `${norm(name)}|${team}`;
  const byKey = new Map<string, Player[]>();
  for (const p of espnOnly) byKey.set(key(p.name, p.team), [...(byKey.get(key(p.name, p.team)) ?? []), p]);
  const orphanKeys = new Map<string, SkaterStatLine[]>();
  for (const s of orphans) for (const t of s.teams) orphanKeys.set(key(s.name, t), [...(orphanKeys.get(key(s.name, t)) ?? []), s]);

  const assign = new Map<string, number>();
  const linked: LinkResult['linked'] = [];
  const ambiguous: LinkResult['ambiguous'] = [];
  const noEntry: LinkResult['noEntry'] = [];
  for (const s of orphans) {
    const cands = s.teams.flatMap((t) => byKey.get(key(s.name, t)) ?? []);
    if (cands.length === 0) { noEntry.push({ nhlId: s.nhlId, name: s.name, teams: s.teams }); continue; }
    const sameStats = s.teams.flatMap((t) => orphanKeys.get(key(s.name, t)) ?? []);
    if (cands.length > 1 || new Set(sameStats.map((x) => x.nhlId)).size > 1) {
      ambiguous.push({ name: s.name, team: cands[0]!.team, ids: cands.map((c) => c.id), nhlIds: [...new Set(sameStats.map((x) => x.nhlId))] });
      continue;
    }
    assign.set(cands[0]!.id, s.nhlId);
    linked.push({ id: cands[0]!.id, name: cands[0]!.name, team: cands[0]!.team, nhlId: s.nhlId });
  }
  return { players: players.map((p) => (assign.has(p.id) ? { ...p, nhlId: assign.get(p.id)! } : p)), linked, ambiguous, noEntry };
}
