/**
 * Smoke check of the full-roster Add (R49, 2026-12-30): the whole roster with its health statuses, Drop / Move to IR / Activate asking at once, and one transaction with the incoming player.
 * Run by smoke-test.mjs; on its own: node scripts/fullRosterCheck.mjs <site url> [folder for screenshots]. The statuses come from the user's own overrides, never from the day's injury news.
 */
import { readFile } from 'node:fs/promises';
import { chromium } from 'playwright';

const FULL = 'Roster is full. Drop or move a player to IR.';
const IR_FULL = 'IR is full. Select a player to activate from IR.';

export async function checkFullRoster(browser, base, siteKey, fail, shots) {
  const all = JSON.parse(await readFile('public/data/players.json', 'utf8')).players.filter((p) => p.nhlId && !p.inactive);
  const once = all.filter((p) => all.filter((q) => q.name === p.name).length === 1);
  const skaters = once.filter((p) => !p.positions.includes('G')).sort((a, b) => b.name.length - a.name.length);
  const goalie = once.find((p) => p.positions.includes('G'));
  // Long names on purpose (the layout's worst case), plus ordinary ones. `ir`: healthy, the user says IR; `dtd`; `hurt` and `well`: on fantasy IR, one with the IR status, one healthy.
  const [ir, dtd] = skaters;
  const mid = Math.floor(skaters.length / 2);
  const [plain, hurt, well, incoming, opp1, opp2] = skaters.slice(mid, mid + 6);
  const id = (p) => `nhl-${p.nhlId}`;
  const seed = (irSlots) => ({
    version: 1, periodsReviewed: true, selection: 'all',
    league: { rosterSize: 4, irSlots, slots: ['C', 'D', 'G'].map((k) => ({ id: k, label: k, count: 1, accepts: [k] })) },
    scoring: { skater: ['g', 'a'], goalie: ['w'], confirmed: true },
    roster: [ir, dtd, plain, goalie].map((p) => ({ playerId: id(p), onIr: false })).concat([hurt, well].map((p) => ({ playerId: id(p), onIr: true }))),
    opponents: [{ id: 'smoke-opp', name: 'Smoke Rivals', roster: [opp1, opp2, skaters[mid + 6], skaters[mid + 7]].map((p) => ({ playerId: id(p), onIr: false })) }],
    injuryOverrides: { [id(ir)]: 'INJURY_RESERVE', [id(dtd)]: 'DAY_TO_DAY', [id(plain)]: 'ACTIVE', [id(goalie)]: 'ACTIVE', [id(hurt)]: 'INJURY_RESERVE', [id(well)]: 'ACTIVE' },
  });

  const session = async (width, irSlots) => {
    const ctx = await browser.newContext({ viewport: { width, height: 844 }, hasTouch: width < 600, isMobile: width < 600, deviceScaleFactor: shots ? 2 : 1 });
    await ctx.addInitScript(([k, v]) => { if (localStorage.getItem(k) === null) localStorage.setItem(k, v); }, [siteKey, JSON.stringify(seed(irSlots))]);
    const pg = await ctx.newPage();
    const errors = [];
    pg.on('pageerror', (e) => errors.push(String(e)));
    const at = `full-roster Add at ${width}px (${irSlots} IR slots)`;
    const bad = (m) => fail(`${at}: ${m}`);
    const row = (p) => pg.locator('.guided-row', { has: pg.locator('.guided-name', { hasText: new RegExp(`^${p.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`) }) });
    const tap = (p, label) => row(p).getByRole('button', { name: label, exact: true }).click();
    const dialog = pg.getByRole('alertdialog');
    const answer = async (label) => { await pg.waitForTimeout(400); await dialog.getByRole('button', { name: label, exact: true }).click(); };
    const asks = async (title, message) => {
      await dialog.waitFor({ timeout: 5_000 });
      const got = [await dialog.locator('h2').innerText(), await dialog.locator('p').innerText()];
      if (got[0] !== title || got[1] !== message) bad(`the question reads ${JSON.stringify(got)}, expected ${JSON.stringify([title, message])}`);
      const box = await dialog.boundingBox();
      if (box.x < 0 || box.x + box.width > width + 0.5 || box.y < 0 || box.y + box.height > 844) bad('the question does not fit the screen');
      const [c, k] = [await dialog.getByRole('button', { name: 'Cancel' }).boundingBox(), await dialog.getByRole('button', { name: 'Confirm' }).boundingBox()];
      if (c.x >= k.x || Math.abs(c.y - k.y) > 2) bad('Cancel is not to the left of Confirm');
    };
    const saved = () => pg.evaluate((k) => { const s = JSON.parse(localStorage.getItem(k)); return JSON.stringify([s.roster, s.rosterEvents ?? [], s.opponents]); }, siteKey);
    const add = async (p) => {
      const box = pg.getByPlaceholder('Add a player by name…');
      if (!(await box.isVisible())) await pg.getByRole('button', { name: 'Add Players', exact: true }).first().click();
      await box.fill(p.name);
      await pg.keyboard.press('Enter');
      await pg.locator('.guided-title', { hasText: `Adding ${p.name}` }).waitFor({ timeout: 10_000 });
    };
    const shot = async (name) => { if (shots) await pg.screenshot({ path: `${shots}/r49-${width}-${name}.png` }); };
    await pg.goto(`${base}#roster`, { waitUntil: 'load' });
    await pg.locator('.rrow').first().waitFor({ timeout: 30_000 });
    return { ctx, pg, row, tap, dialog, answer, asks, saved, add, bad, shot, done: async () => { if (errors.length) bad(errors.join(' | ')); await ctx.close(); } };
  };

  const main = async (width) => {
    for (const irSlots of [3, 2]) {
      const s = await session(width, irSlots);
      const { pg, row, bad } = s;
      await s.add(incoming);
      if (!(await pg.locator('.guided > .notice', { hasText: FULL }).isVisible())) bad('the full-roster message is missing');
      const rows = await pg.locator('.guided-row').evaluateAll((els) => els.map((e) => {
        const r = e.getBoundingClientRect(), name = e.querySelector('.guided-name'), meta = e.querySelector('.guided-meta'), n = name.getBoundingClientRect(), m = meta.getBoundingClientRect();
        const btns = [...e.querySelectorAll('button')].map((b) => ({ t: b.textContent.trim(), bg: getComputedStyle(b).backgroundColor, c: getComputedStyle(b).color, o: getComputedStyle(b).opacity, off: b.disabled, r: b.getBoundingClientRect() }));
        return { name: name.textContent, meta: meta.textContent, tag: e.querySelector('.inj-badge')?.outerHTML ?? '', height: Math.round(r.height), inside: [n, m, ...btns.map((b) => b.r)].every((x) => x.left >= r.left - 0.5 && x.right <= r.right + 0.5), clear: btns.every((b) => Math.max(n.right, m.right) <= b.r.left + 0.5), btns };
      }));
      const want = [ir, dtd, plain, goalie, hurt, well];
      if (rows.map((r) => r.name).join('|') !== want.map((p) => p.name).join('|')) bad(`the list is ${rows.map((r) => r.name).join(', ')}; expected the whole roster, IR last: ${want.map((p) => p.name).join(', ')}`);
      for (const [i, p] of want.entries()) if (!rows[i].meta.startsWith(`${p.team} · ${p.positions.join(', ')}`)) bad(`${p.name} shows "${rows[i].meta}"`);
      const tags = rows.map((r) => /\[\w+\]/.exec(r.tag)?.[0] ?? '');
      if (tags.join() !== '[IR],[DTD],,,[IR],') bad(`the health labels are ${tags.join()}`);
      if (rows[0].tag !== rows[4].tag) bad('a custom IR status looks different from an injured player’s');
      if (rows.some((r) => !r.inside || !r.clear)) bad(`text or buttons overlap or leave their row: ${JSON.stringify(rows.filter((r) => !r.inside || !r.clear).map((r) => r.name))}`);
      const move = rows.map((r) => r.btns.find((b) => b.t === 'Move to IR'));
      if (!move[0] || move[0].off || move[0].o !== '1') bad('the eligible player’s Move to IR is not highlighted and clickable');
      if (move.slice(1).some(Boolean)) bad('Move to IR is offered to a player who is not eligible');
      const side = await pg.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      if (side > 0) bad(`the page scrolls sideways by ${side}px`);
      await s.shot(`list-${irSlots}`);
      const before = await s.saved();
      if (irSlots === 3) {
        await s.tap(ir, 'Move to IR');
        await s.asks('Move player to IR?', `Move ${ir.name} to IR and add ${incoming.name}?`);
        await s.answer('Cancel');
        // The same amber as the roster list's own Move to IR, compared below once back on the page.
        await row(plain).getByRole('button', { name: 'Drop', exact: true }).dblclick({ delay: 20 }); // a double tap only asks
        await s.asks('Drop player?', `Drop ${plain.name} for ${incoming.name}?`);
        await s.shot('drop');
        await s.answer('Cancel');
        if (await s.dialog.count()) bad('Cancel left the question open');
        if ((await s.saved()) !== before) bad('Cancel changed the saved roster');
        await s.tap(plain, 'Drop');
        await s.answer('Confirm');
        await pg.locator('.rrow', { hasText: incoming.name }).waitFor({ timeout: 5_000 });
        const look = await pg.locator('.rrow', { hasText: ir.name }).getByRole('button', { name: 'Move to IR' }).evaluate((b) => [getComputedStyle(b).backgroundColor, getComputedStyle(b).color].join());
        if (look !== [move[0].bg, move[0].c].join()) bad('Move to IR is not the roster list’s amber');
        for (let i = 0; i < 2; i++) {
          if ((await pg.locator('.rrow').count()) !== 6 || (await pg.locator('.rrow', { hasText: plain.name }).count()) || !(await pg.locator('.rrow', { hasText: incoming.name }).count())) bad(`the roster is wrong ${i ? 'after a refresh' : 'after Confirm'}`);
          if (!i) { await pg.waitForTimeout(600); await pg.reload({ waitUntil: 'load' }); await pg.locator('.rrow').first().waitFor({ timeout: 30_000 }); }
        }
      } else {
        await s.tap(ir, 'Move to IR');
        const msg = pg.locator('.guided .ir-swap .notice', { hasText: IR_FULL });
        await msg.waitFor({ timeout: 5_000 });
        const box = await msg.boundingBox();
        if (box.y < 0 || box.y + box.height > 844) bad('the full-IR message is off the screen');
        await s.shot('ir-full');
        if ((await s.saved()) !== before) bad('a refused Move to IR changed the saved roster');
        await s.tap(hurt, 'Activate');
        await s.asks('Activate player?', `Activate ${hurt.name} and move ${ir.name} to IR?\nThe roster will still be full, so ${incoming.name} is not added yet.`);
        await s.shot('swap');
        await s.answer('Confirm');
        await row(ir).getByRole('button', { name: 'Activate', exact: true }).waitFor({ timeout: 5_000 });
        if (!(await pg.locator('.guided-title', { hasText: incoming.name }).isVisible())) bad('the screen closed before the incoming player had a spot');
        await s.tap(well, 'Drop'); // on IR: opens no spot
        await s.dialog.getByText('Roster not changed').waitFor({ timeout: 5_000 });
        await s.answer('Close');
      }
      await s.done();
    }
  };
  /** A persistent Opponent Team: its own roster changes, My Team does not. */
  const rivals = async () => {
    const s = await session(390, 2);
    const team = s.pg.locator('select[aria-label="Team"]');
    await team.selectOption(await team.locator('option', { hasText: 'Smoke Rivals' }).getAttribute('value'));
    await s.add(incoming);
    const mine = JSON.parse(await s.saved())[0];
    await s.tap(opp1, 'Drop');
    await s.asks('Drop player?', `Drop ${opp1.name} for ${incoming.name}?`);
    await s.answer('Confirm');
    await s.pg.locator('.rrow', { hasText: incoming.name }).waitFor({ timeout: 5_000 });
    await s.pg.waitForTimeout(600);
    const now = JSON.parse(await s.saved());
    const ids = now[2][0].roster.map((e) => e.playerId);
    if (ids.includes(id(opp1)) || !ids.includes(id(incoming)) || ids.length !== 4) s.bad(`the Opponent Team's roster is ${ids.join()}`);
    if (JSON.stringify(now[0]) !== JSON.stringify(mine)) s.bad('an Opponent Team’s change reached My Team');
    await s.done();
  };
  /** From a Player Card: Cancel goes back to the page it came from; a second time, Confirm adds the player. */
  const card = async (hash, width) => {
    const s = await session(width, 3);
    const { pg } = s;
    await pg.goto(`${base}#${hash}`, { waitUntil: 'load' });
    const owned = [ir, dtd, plain, goalie, hurt, well, opp1, opp2, skaters[mid + 6], skaters[mid + 7]].map((p) => p.name);
    await pg.locator('.name-link').first().waitFor({ timeout: 30_000 });
    if (hash === 'player-rankings') await pg.waitForTimeout(1500);
    const names = await pg.locator('.name-link:visible').allTextContents();
    const name = names.find((n) => !owned.includes(n) && once.some((p) => p.name === n));
    if (!name) s.bad(`no free player to open on ${hash}`);
    const open = async () => {
      await pg.locator('.name-link:visible', { hasText: name }).first().click();
      await pg.getByRole('dialog').getByRole('button', { name: 'Add', exact: true }).click();
      await pg.locator('.guided-title', { hasText: `Adding ${name}` }).waitFor({ timeout: 10_000 });
    };
    await open();
    await pg.locator('.guided-head').getByRole('button', { name: 'Cancel', exact: true }).click();
    await pg.waitForFunction((h) => location.hash === `#${h}`, hash, { timeout: 5_000 }).catch(() => s.bad(`Cancel did not return to ${hash}`));
    await pg.locator('.name-link').first().waitFor({ timeout: 10_000 });
    await open();
    await s.tap(plain, 'Drop');
    await s.asks('Drop player?', `Drop ${plain.name} for ${name}?`);
    await s.answer('Confirm');
    await pg.locator('.rrow', { hasText: name }).waitFor({ timeout: 5_000 });
    await s.done();
  };
  /** From the Games Optimizer: Activate on the card of a player on IR (its pages show the user's own players) opens the same screen with that player as the incoming one. */
  const optimizer = async () => {
    const s = await session(390, 3);
    const { pg } = s;
    await pg.goto(`${base}#grid`, { waitUntil: 'load' });
    await pg.goto(`${base}#lineup`, { waitUntil: 'load' });
    const link = pg.locator('.name-link:visible', { hasText: hurt.name }).first();
    await link.waitFor({ timeout: 30_000 });
    await link.click();
    await pg.getByRole('dialog').getByRole('button', { name: 'Activate', exact: true }).click();
    await pg.locator('.guided-title', { hasText: `Activating ${hurt.name}` }).waitFor({ timeout: 10_000 });
    if (await s.row(hurt).getByRole('button').count()) s.bad('the activating player has actions of their own');
    await s.tap(plain, 'Drop');
    await s.asks('Drop player?', `Drop ${plain.name} for ${hurt.name}?`);
    await s.answer('Confirm');
    await pg.locator('.rrow', { hasText: hurt.name }).getByRole('button', { name: 'Move to IR' }).waitFor({ timeout: 5_000 }); // active now
    await s.done();
  };
  /** Another tab changes the roster while the question is open: nothing is committed until it is confirmed again. */
  const tabs = async () => {
    const s = await session(390, 3);
    await s.add(incoming);
    await s.tap(plain, 'Drop');
    await s.asks('Drop player?', `Drop ${plain.name} for ${incoming.name}?`);
    const two = await s.ctx.newPage();
    await two.goto(`${base}#roster`, { waitUntil: 'load' });
    await two.locator('.rrow', { hasText: dtd.name }).getByRole('button', { name: 'Drop' }).click();
    await two.locator('.r-confirm').getByRole('button', { name: 'Confirm' }).click();
    await two.locator('.rrow', { hasText: dtd.name }).waitFor({ state: 'detached', timeout: 5_000 });
    await s.pg.waitForTimeout(1200);
    const before = await s.saved();
    await s.answer('Confirm');
    await s.dialog.getByText('Your roster changed. Please confirm again.').waitFor({ timeout: 5_000 });
    if ((await s.saved()) !== before) s.bad('a change from another tab was confirmed unseen');
    await s.answer('Cancel');
    await s.pg.locator('.guided-head').getByRole('button', { name: 'Add', exact: true }).click(); // there is room now
    await s.asks('Add player?', `Add ${incoming.name}?`);
    await s.answer('Confirm');
    await s.pg.locator('.rrow', { hasText: incoming.name }).waitFor({ timeout: 5_000 });
    await two.locator('.rrow', { hasText: incoming.name }).waitFor({ timeout: 5_000 });
    for (const pg of [s.pg, two]) if ((await pg.locator('.rrow', { hasText: dtd.name }).count()) || !(await pg.locator('.rrow', { hasText: plain.name }).count())) s.bad('the two tabs disagree after the change');
    await s.done();
  };
  await Promise.all([main(1280), main(390), main(360), rivals(), card('player-rankings', 390), optimizer(), tabs()]);
  console.log('full-roster Add OK: at 1280, 390 and 360px the whole roster shows with team, positions and health status (a custom IR status like an injured player’s); Move to IR is amber and clickable with a slot free and with IR full (the exact message, then the swap); a double tap only asks, Cancel changes nothing, one Confirm drops and adds and survives a refresh; also on an Opponent Team, from a Player Card (Cancel returns to its page), for an Activate from the Games Optimizer, and with another tab changing the roster under the question');
}

if (process.argv[1]?.endsWith('fullRosterCheck.mjs')) {
  const base = process.argv[2];
  const browser = await chromium.launch();
  try {
    await checkFullRoster(browser, base, /-testing\/$/.test(new URL(base).pathname) ? 'playoff-optimizer-testing:v2' : 'playoff-optimizer:v2', (m) => { throw new Error(m); }, process.argv[3]);
  } finally {
    await browser.close();
  }
}
