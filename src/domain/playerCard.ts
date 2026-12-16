/**
 * Player Card table (2026-12-02): one column per team game, newest first, one row per League Settings category. Pure: the game-log file in, strings out.
 *
 * A cell is
 *   the player's actual number for that game when he appeared (an actual zero is "0"),
 *   "—" when his team played and he did not appear (a genuine non-appearance),
 *   "n/a" when the number is not available (the game's data is missing or incomplete, or an older stored game lacks that field): never a 0.
 * Derived categories follow the Player Rater / normalizer definitions (src/domain/categoryStats.ts): PPA = PPP - PPG, SHA = SHP - SHG, STP* sums, HAT = 3+ goals,
 * DEF = a defenseman's points (forwards 0), ATOI = that game's ice time as m:ss. Goalies: W / L / OTL only from the official result, single-game SV% and GAA.
 */
import type { GameLogFile, GameLogRow, PlayerRaterFile } from '../data/format.ts';
import { goalieFromRow, skaterFromRow } from './playerRater.ts';
import { CATEGORY_SHORT, GOALIE_CATEGORIES, SKATER_CATEGORIES, type GoalieCategory, type ScoringSkaterCategory } from './scoring.ts';
import type { TeamStint } from './types.ts';

export const NOT_PLAYED = '—';
export const NOT_AVAILABLE = 'n/a';

type N = number | null;
const add = (a: N, b: N): N => (a === null || b === null ? null : a + b);
const sub = (a: N, b: N): N => (a === null || b === null ? null : a - b);

type Fmt = 'int' | 'signed' | 'mmss' | 'svpct' | 'gaa';
interface Def { value: (v: N[], defenseman: boolean) => N; fmt: Fmt }
const S = { g: 0, a: 1, ppp: 2, ppg: 3, shg: 4, shp: 5, sog: 6, hit: 7, blk: 8, pim: 9, pm: 10, gwg: 11, fow: 12, fol: 13, toi: 14 } as const;
const G = { gs: 0, w: 1, l: 2, otl: 3, sv: 4, sa: 5, ga: 6, toi: 7, so: 8 } as const;
const pts = (v: N[]) => add(v[S.g]!, v[S.a]!);
const ppa = (v: N[]) => sub(v[S.ppp]!, v[S.ppg]!);
const sha = (v: N[]) => sub(v[S.shp]!, v[S.shg]!);

const SKATER: Record<ScoringSkaterCategory, Def> = {
  g: { value: (v) => v[S.g]!, fmt: 'int' },
  a: { value: (v) => v[S.a]!, fmt: 'int' },
  pts: { value: pts, fmt: 'int' },
  ppg: { value: (v) => v[S.ppg]!, fmt: 'int' },
  ppa: { value: ppa, fmt: 'int' },
  ppp: { value: (v) => v[S.ppp]!, fmt: 'int' },
  shg: { value: (v) => v[S.shg]!, fmt: 'int' },
  sha: { value: sha, fmt: 'int' },
  shp: { value: (v) => v[S.shp]!, fmt: 'int' },
  stpg: { value: (v) => add(v[S.ppg]!, v[S.shg]!), fmt: 'int' },
  stpa: { value: (v) => add(ppa(v), sha(v)), fmt: 'int' },
  stp: { value: (v) => add(v[S.ppp]!, v[S.shp]!), fmt: 'int' },
  gwg: { value: (v) => v[S.gwg]!, fmt: 'int' },
  hat: { value: (v) => (v[S.g] === null ? null : v[S.g]! >= 3 ? 1 : 0), fmt: 'int' },
  def: { value: (v, d) => (d ? pts(v) : 0), fmt: 'int' },
  sog: { value: (v) => v[S.sog]!, fmt: 'int' },
  hit: { value: (v) => v[S.hit]!, fmt: 'int' },
  blk: { value: (v) => v[S.blk]!, fmt: 'int' },
  pim: { value: (v) => v[S.pim]!, fmt: 'int' },
  pm: { value: (v) => v[S.pm]!, fmt: 'signed' },
  fow: { value: (v) => v[S.fow]!, fmt: 'int' },
  fol: { value: (v) => v[S.fol]!, fmt: 'int' },
  atoi: { value: (v) => v[S.toi]!, fmt: 'mmss' },
};
const GOALIE: Record<GoalieCategory, Def> = {
  gs: { value: (v) => v[G.gs]!, fmt: 'int' },
  w: { value: (v) => v[G.w]!, fmt: 'int' },
  l: { value: (v) => v[G.l]!, fmt: 'int' },
  otl: { value: (v) => v[G.otl]!, fmt: 'int' },
  sv: { value: (v) => v[G.sv]!, fmt: 'int' },
  ga: { value: (v) => v[G.ga]!, fmt: 'int' },
  svpct: { value: (v) => (v[G.sv] === null || v[G.sa] === null || v[G.sa] === 0 ? null : v[G.sv]! / v[G.sa]!), fmt: 'svpct' },
  gaa: { value: (v) => (v[G.ga] === null || v[G.toi] === null || v[G.toi] === 0 ? null : (v[G.ga]! * 3600) / v[G.toi]!), fmt: 'gaa' },
  so: { value: (v) => v[G.so]!, fmt: 'int' },
};

export function formatCardValue(fmt: Fmt, x: number): string {
  if (fmt === 'signed') return x > 0 ? `+${x}` : x < 0 ? `−${-x}` : '0';
  if (fmt === 'mmss') {
    const s = Math.round(x);
    return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
  }
  if (fmt === 'svpct') return x.toFixed(3).replace(/^0/, '');
  if (fmt === 'gaa') return x.toFixed(2);
  return String(x);
}

export interface CardColumn {
  date: string;
  opponent: string;
  home: boolean;
  team: string;
  status: 'p' | 'm' | 'u';
}
export interface CardRow {
  id: string;
  label: string;
  title: string;
  cells: string[];
}

/** The categories the card can show for this log, in the order given (League Settings order). Unknown ids are skipped. */
export function cardCategories(kind: 'S' | 'G', selected: readonly string[]): string[] {
  const known = new Set<string>((kind === 'S' ? SKATER_CATEGORIES : GOALIE_CATEGORIES).map((c) => c.id));
  return selected.filter((c) => known.has(c));
}

export function cardTable(file: GameLogFile, selected: readonly string[]): { columns: CardColumn[]; rows: CardRow[] } {
  const games = [...file.games].reverse(); // newest first
  const ids = cardCategories(file.kind, selected);
  const defs = file.kind === 'S' ? SKATER : GOALIE;
  const labels = new Map<string, string>([...SKATER_CATEGORIES, ...GOALIE_CATEGORIES].map((c) => [c.id, c.label]));
  const rows = ids.map((id) => {
    const def = (defs as Record<string, Def>)[id]!;
    return {
      id,
      label: CATEGORY_SHORT[id as keyof typeof CATEGORY_SHORT],
      title: labels.get(id) ?? id,
      cells: games.map((g) => {
        if (g[4] === 'm') return NOT_PLAYED;
        if (g[4] === 'u') return NOT_AVAILABLE;
        const x = def.value(g.slice(5) as N[], file.d === true);
        return x === null ? NOT_AVAILABLE : formatCardValue(def.fmt, x);
      }),
    };
  });
  return { columns: games.map((g) => ({ date: g[0], opponent: g[1], home: g[2] === 1, team: g[3], status: g[4] })), rows };
}

export interface CardGameRow extends CardColumn {
  /** One value per category, in the same order as `categories` (League Settings order). */
  cells: string[];
}

/**
 * The card's table, one row per team game (newest first): Date and Opponent, then a skater's ATOI, then one value per League Settings category.
 * The same values as `cardTable` (which is per category), turned the other way round; nothing is recalculated here.
 */
export function cardGameRows(file: GameLogFile, selected: readonly string[]): { categories: { id: string; label: string; title: string }[]; games: CardGameRow[] } {
  // Player Card only (owner 2026-12-03): a skater's ATOI is the first statistical column, then the League Settings categories in their configured order (ATOI is not repeated,
  // and is shown even when it is not selected). League Settings and every other table keep their own order.
  const ordered = file.kind === 'S' ? ['atoi', ...selected.filter((c) => c !== 'atoi')] : selected;
  const t = cardTable(file, selected.length === 0 ? selected : ordered);
  return {
    categories: t.rows.map(({ id, label, title }) => ({ id, label, title })),
    games: t.columns.map((c, i) => ({ ...c, cells: t.rows.map((r) => r.cells[i]!) })),
  };
}

/**
 * The Player Card's SEASON / TOTAL row (2026-12-03): the player's complete current-season value of each category, in the card's column order.
 * Source: the Player Rater file's season row (`s`), which is a copy of the canonical season statistics (skater-stats.json / goalie-stats.json of the same
 * snapshot; the refresh and CI gates require them to match), never the sum of the game rows shown. Counting categories are the season totals; PPA / SHA / STPG / STPA / STP
 * and DEF are derived from them with the same definitions as the game rows; HAT is the season's hat tricks; ATOI is time on ice per game played; a goalie's SV% is SV / SA and GAA is
 * GA x 3600 / TOI over the season (rates are recomputed from season totals, never added or averaged from games). A value the file does not carry is "n/a", never 0.
 * Undefined when the player has no season row in the file (the row is then not shown).
 */
export function cardSeasonRow(file: PlayerRaterFile | undefined, nhlId: number, kind: 'S' | 'G', ids: readonly string[]): string[] | undefined {
  if (!file) return undefined;
  const key = `nhl-${nhlId}`;
  const out = (vals: Record<string, [N, Fmt]>) => ids.map((id) => {
    const v = vals[id];
    return !v || v[0] === null || v[0] === undefined ? NOT_AVAILABLE : formatCardValue(v[1], v[0]);
  });
  const nn = (x: number | null | undefined): N => (x === undefined ? null : x);
  if (kind === 'S') {
    const e = file.skaters[key];
    const row = e?.s;
    if (!e || !row) return undefined;
    const t = skaterFromRow(e.pos, row);
    const ppg = nn(t.ppg), shg = nn(t.shg);
    const ppaV = sub(t.ppp, ppg), shaV = sub(t.shp, shg);
    return out({
      g: [t.g, 'int'], a: [t.a, 'int'], pts: [t.pts, 'int'], ppg: [ppg, 'int'], ppa: [ppaV, 'int'], ppp: [t.ppp, 'int'], shg: [shg, 'int'], sha: [shaV, 'int'], shp: [t.shp, 'int'],
      stpg: [add(ppg, shg), 'int'], stpa: [add(ppaV, shaV), 'int'], stp: [add(t.ppp, t.shp), 'int'], gwg: [nn(t.gwg), 'int'], hat: [nn(t.hat), 'int'], def: [e.pos === 'D' ? t.pts : 0, 'int'],
      sog: [t.sog, 'int'], hit: [t.hit, 'int'], blk: [t.blk, 'int'], pim: [t.pim, 'int'], pm: [t.pm, 'signed'], fow: [t.fow, 'int'], fol: [nn(t.fol), 'int'],
      atoi: [t.toi === null || t.gp <= 0 ? null : t.toi / t.gp, 'mmss'],
    });
  }
  const row = file.goalies[key]?.s;
  if (!row) return undefined;
  const t = goalieFromRow(row);
  const sv = nn(t.sv), sa = t.sa, ga = t.ga, toi = t.toi;
  return out({
    gs: [nn(t.gs), 'int'], w: [t.w, 'int'], l: [nn(t.l), 'int'], otl: [nn(t.otl), 'int'], sv: [sv, 'int'], ga: [ga, 'int'],
    svpct: [sv === null || sa === null || sa === 0 ? null : sv / sa, 'svpct'], gaa: [ga === null || toi === null || toi === 0 ? null : (ga * 3600) / toi, 'gaa'], so: [t.so, 'int'],
  });
}

/**
 * A team change on the Player Card (owner request 2026-12-16): the boundary between a player's games for one NHL team and his games for the next, read from the game log's own
 * rows (each row names the team whose game it is, from the NHL's boxscores). Nothing is estimated: the marker sits exactly between the last listed game for `before` and the first
 * for `after` (the log lists no game in between, see src/data/pipeline/gamelogs.ts).
 * `date` is the day the NHL roster first listed the player with `after`, from the player directory's team history (`stints`, recorded by the data refresh). It is given only when
 * the directory has that exact move (`before` straight to `after`) and its day falls after the last `before` game and no later than the first `after` game; otherwise no date is
 * shown (it would contradict the games, or there is no record of it).
 */
export interface CardTeamChange {
  before: string;
  after: string;
  /** Date of the last listed game for `before`. */
  lastBefore: string;
  /** Date of the first listed game for `after`. */
  firstAfter: string;
  date?: string;
}

/**
 * The team changes in a card's game rows (newest first, as the card lists them), keyed by the index of the row the marker sits directly above: the latest `before` game. The rows
 * above it are the `after` team's. An empty map when every row is for one team.
 */
export function cardTeamChanges(games: readonly { date: string; team: string }[], stints?: readonly TeamStint[]): Map<number, CardTeamChange> {
  const out = new Map<number, CardTeamChange>();
  for (let i = 1; i < games.length; i++) {
    const newer = games[i - 1]!;
    const older = games[i]!;
    if (!newer.team || !older.team || newer.team === older.team) continue;
    const change: CardTeamChange = { before: older.team, after: newer.team, lastBefore: older.date, firstAfter: newer.date };
    const moves = stints ?? [];
    for (let k = 1; k < moves.length; k++) {
      const from = moves[k]!.from;
      if (moves[k - 1]!.team === change.before && moves[k]!.team === change.after && from !== undefined && from > change.lastBefore && from <= change.firstAfter) {
        change.date = from;
        break;
      }
    }
    out.set(i, change);
  }
  return out;
}

/** One team game as the card's timeline needs it (a schedule game, from one team's side). */
export interface TimelineTeamGame {
  date: string;
  opponent: string;
  home: boolean;
}

/**
 * The card's game timeline with the directory's team history (owner request 2026-12-16). The published log lists, for a player who changed teams, only the games from his first to
 * his last appearance for each team: the games his old team played after his last appearance (an injury, a scratch) and the games his new team played before his first are left out,
 * so the card jumped from one team's games to the other's with no sign of the games he missed (Dylan Larkin: DET 10/26 straight to MTL 11/23, with 11 DET games in between).
 *
 * When the directory's team history (`stints`: the day each team's NHL roster first listed him) agrees with every listed game (each game's team is the stint's team on that date),
 * the timeline follows the roster: from the first listed game to the latest game night, every game of the team he was rostered by on that date is a row. A game the log lists keeps
 * its row; any other is added as a non-appearance ("—", `m`) when `complete` (every appearance is in the log: his played rows reach the season's games played), else as not
 * available (`u`, "n/a"), never as a played game. A marker sits at each move, dated by the new team's roster date (`stints[k].from`), between the games before that date and the
 * games on or after it (at the top while the new team has not played yet). The timeline starts on the roster date of the team of his first listed game when the history has it
 * (else at that game), and that move is shown below the oldest row (key = the number of rows): the old team's games predate the log. Earlier moves are not shown.
 *
 * Without team history, or when it contradicts a listed game, the log is used as published and the markers come from the games alone (`cardTeamChanges`, dated only when the
 * history agrees). Returns the log rows (oldest first) to show and the markers keyed by the index of the newest-first row each sits above.
 */
export function cardTimeline(
  file: GameLogFile,
  stints: readonly TeamStint[] | undefined,
  teamGames: (team: string, start: string, end: string) => readonly TimelineTeamGame[],
  complete: boolean,
): { file: GameLogFile; moves: Map<number, CardTeamChange> } {
  const rows = file.games;
  const fallback = () => ({ file, moves: cardTeamChanges([...rows].reverse().map((g) => ({ date: g[0], team: g[3] })), stints) });
  if (!stints || stints.length < 2 || rows.length === 0) return fallback();
  const teamOn = (date: string) => stints.find((s) => (s.from === undefined || date >= s.from) && (s.to === undefined || date <= s.to))?.team;
  if (rows.some((r) => teamOn(r[0]) !== r[3])) return fallback();
  // The timeline starts on the day the roster first listed him with the team of his first listed game (when the history has that day), else at that game.
  const first = stints.findIndex((s) => s.team === rows[0]![3] && (s.from === undefined || rows[0]![0] >= s.from) && (s.to === undefined || rows[0]![0] <= s.to));
  const start = stints[first]!.from ?? rows[0]![0];
  const last = rows[rows.length - 1]![0];
  const end = file.gamesThrough !== null && file.gamesThrough > last ? file.gamesThrough : last;
  const listed = new Set(rows.map((r) => `${r[0]}|${r[3]}`));
  const added: GameLogRow[] = [];
  for (const s of stints) {
    const from = s.from !== undefined && s.from > start ? s.from : start;
    const to = s.to !== undefined && s.to < end ? s.to : end;
    if (from > to) continue;
    for (const g of teamGames(s.team, from, to)) {
      if (!listed.has(`${g.date}|${s.team}`)) added.push([g.date, g.opponent, g.home ? 1 : 0, s.team, complete ? 'm' : 'u']);
    }
  }
  const games = [...rows, ...added].sort((x, y) => (x[0] < y[0] ? -1 : x[0] > y[0] ? 1 : 0));
  const newest = [...games].reverse();
  const moves = new Map<number, CardTeamChange>();
  for (let k = 1; k < stints.length; k++) {
    const date = stints[k]!.from;
    if (date === undefined || date > end || date < start) continue;
    if (k === first) {
      // The move to the team of his first listed game: below the oldest row (his games for the old team, if any, predate the log).
      moves.set(newest.length, { before: stints[k - 1]!.team, after: stints[k]!.team, lastBefore: '', firstAfter: newest[newest.length - 1]![0], date });
      continue;
    }
    const at = newest.findIndex((g) => g[0] < date);
    const before = newest[at];
    const after = at > 0 ? newest[at - 1] : undefined;
    moves.set(at, { before: stints[k - 1]!.team, after: stints[k]!.team, lastBefore: before![0], firstAfter: after?.[0] ?? '', date });
  }
  return { file: { ...file, games }, moves };
}
