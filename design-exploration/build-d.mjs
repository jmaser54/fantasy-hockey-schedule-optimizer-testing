// Builds the final direction (D): d-home-new, d-home-returning, d-rankings, d-players (responsive static HTML).
import fs from 'fs';
import * as d from './dir-d.mjs';
for (const [f, fn] of [['d-home-new', d.homeNew], ['d-home-returning', d.homeReturning], ['d-rankings', d.rankings], ['d-players', d.players]])
  fs.writeFileSync(new URL(`./${f}.html`, import.meta.url), fn());
console.log('built D');
