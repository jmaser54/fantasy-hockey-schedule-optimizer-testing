// TEMPORARY diagnostic (Testing only, to be deleted right after one run): does any ESPN view supply injury status?
// Read-only: it fetches public ESPN fantasy player data and prints a summary to the log. It writes nothing to the repository, the site or any data file.
const BASE = 'https://lm-api-reads.fantasy.espn.com/apis/v3/games/fhl/seasons/2027/players?scoringPeriodId=0';
const get = async (view, filter) => {
  const res = await fetch(`${BASE}&view=${view}`, { headers: { accept: 'application/json', 'user-agent': 'playoff-planner injury probe', 'x-fantasy-filter': filter } });
  const text = await res.text();
  let body;
  try { body = JSON.parse(text); } catch { /* not JSON */ }
  console.log(`\n== ${view}: HTTP ${res.status}, ${text.length} bytes, ${Array.isArray(body) ? `array(${body.length})` : body && typeof body === 'object' ? `object keys ${Object.keys(body).join(',')}` : 'not JSON'}`);
  return body;
};
const count = (items, f) => items.reduce((a, x) => { const k = String(f(x)); a[k] = (a[k] ?? 0) + 1; return a; }, {});
const keys = (items, n = 200) => [...new Set(items.slice(0, n).flatMap((x) => (x && typeof x === 'object' ? Object.keys(x) : [])))].sort().join(' ');

// Control: the view the refresh uses today.
const wl = await get('players_wl', JSON.stringify({ filterActive: { value: true } }));
if (Array.isArray(wl)) {
  console.log('entry keys:', keys(wl));
  console.log('injuryStatus (top level):', JSON.stringify(count(wl, (p) => p.injuryStatus ?? 'absent')), ' injured:', JSON.stringify(count(wl, (p) => p.injured ?? 'absent')));
}

// Candidate: kona_player_info (a players array of entries that nest a `player` object).
const kona = await get('kona_player_info', JSON.stringify({ players: { filterActive: { value: true }, limit: 2500, sortPercOwned: { sortPriority: 1, sortAsc: false } } }));
const list = Array.isArray(kona) ? kona : Array.isArray(kona?.players) ? kona.players : [];
console.log('entries:', list.length);
if (list.length) {
  console.log('entry keys:', keys(list));
  const inner = list.map((e) => (e && typeof e.player === 'object' ? e.player : e));
  console.log('nested player keys:', keys(inner));
  console.log('player.injuryStatus:', JSON.stringify(count(inner, (p) => p.injuryStatus ?? 'absent')));
  console.log('player.injured:', JSON.stringify(count(inner, (p) => p.injured ?? 'absent')));
  const hurt = inner.filter((p) => p.injuryStatus && p.injuryStatus !== 'ACTIVE');
  console.log(`non-ACTIVE: ${hurt.length}; sample:`, JSON.stringify(hurt.slice(0, 8).map((p) => ({ id: p.id, name: p.fullName, status: p.injuryStatus, injured: p.injured, proTeamId: p.proTeamId }))));
  const bedard = inner.find((p) => p.fullName === 'Connor Bedard');
  console.log('Connor Bedard:', JSON.stringify(bedard ? { id: bedard.id, injuryStatus: bedard.injuryStatus ?? 'absent', injured: bedard.injured ?? 'absent' } : 'not found'));
}
