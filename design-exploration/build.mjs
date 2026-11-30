// Generates the mockup pages (static HTML) into design-exploration/. Run: node design-exploration/build.mjs [a|b|c]
import fs from 'fs';
const only = process.argv[2];
const dirs = { a: './dir-a.mjs', b: './dir-b.mjs', c: './dir-c.mjs' };
for (const [k, f] of Object.entries(dirs)) {
  if (only && only !== k) continue;
  if (!fs.existsSync(new URL(f, import.meta.url))) continue;
  const m = await import(f);
  fs.writeFileSync(new URL(`./${k}-home.html`, import.meta.url), m.home());
  fs.writeFileSync(new URL(`./${k}-rankings.html`, import.meta.url), m.rankings());
  if (m.players) fs.writeFileSync(new URL(`./${k}-players.html`, import.meta.url), m.players());
  console.log('built', k);
}
