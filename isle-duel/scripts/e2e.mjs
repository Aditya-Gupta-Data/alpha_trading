/**
 * Drives the built app in real Chromium: two separate phones/desktops play a whole match by
 * tapping the screen. Usage: npm run build && npm run e2e [-- --shots DIR]
 */
import { spawn } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const { chromium, devices } = createRequire(import.meta.url)('playwright');
const shots = process.argv.includes('--shots') ? process.argv[process.argv.indexOf('--shots') + 1] : null;
if (shots) mkdirSync(shots, { recursive: true });
const dir = mkdtempSync(join(tmpdir(), 'isle-e2e-'));
const PORT = Number(process.env.E2E_PORT ?? 8799); const URL = `http://127.0.0.1:${PORT}`;
let proc;
const boot = async () => {
  proc = spawn(process.execPath, ['dist/server/index.js'], { env: { ...process.env, PORT, ISLE_DB: join(dir, 'db.sqlite') }, stdio: ['ignore', 'ignore', 'inherit'] });
  for (let i = 0; i < 100; i++) { try { if ((await fetch(`${URL}/healthz`)).ok) return; } catch { /* not up yet */ } await new Promise((r) => setTimeout(r, 50)); }
  throw new Error('server did not start');
};
const halt = () => new Promise((r) => { proc.once('exit', r); proc.kill('SIGTERM'); });
const ok = (c, m) => { if (!c) throw new Error(`FAILED: ${m}`); console.log(`ok   ${m}`); };
const ok2 = (c, m) => { if (!c) throw new Error(`FAILED: ${m}`); };
const errors = [];

await boot();
const browser = await chromium.launch();
try {
  const phone = await browser.newContext(devices['iPhone 13']);
  const desk = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const [a, b] = [await phone.newPage(), await desk.newPage()];
  for (const [n, p] of [['phone', a], ['desk', b]]) {
    p.setDefaultTimeout(4000);
    p.on('pageerror', (e) => errors.push(`${n}: ${e}`));
    p.on('console', (m) => { if (m.type() === 'error' && !/WebSocket|ERR_|Failed to load/.test(m.text())) errors.push(`${n}: ${m.text()}`); });
  }
  const shot = async (p, name) => { if (shots) await p.screenshot({ path: join(shots, `${name}.png`) }); };
  const prompt = (p) => p.getByTestId('next').evaluate((e) => `${e.dataset.step}|${e.querySelector('[data-testid=prompt]').textContent}`, null, { timeout: 2000 }).catch(() => '');

  const t0 = Date.now();
  await a.goto(URL); await shot(a, '01-home');
  await a.getByRole('button', { name: 'Play a friend' }).tap();
  const code = await a.getByTestId('code').textContent();
  await b.goto(`${URL}/room/${code}`);
  await b.getByRole('button', { name: "I'm ready" }).waitFor();
  await shot(a, '02-lobby');
  if (process.argv.includes('--compact')) await a.getByRole('button', { name: '12 hexes' }).tap();
  await a.getByRole('button', { name: "I'm ready" }).tap();
  await b.getByRole('button', { name: "I'm ready" }).click();
  await a.getByTestId('prompt').waitFor(); await b.getByTestId('prompt').waitFor();
  ok(true, `both seated and playing in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
  await shot(a, '03-setup-phone'); await shot(b, '03-setup-desk');

  // Dragging the map, even starting on a legal spot, must never place anything.
  const mover = (await b.locator('.target').count()) ? b : a;
  const grab = await mover.locator('.target').nth(20).boundingBox();
  if (mover === b) {
    await b.mouse.move(grab.x + grab.width / 2, grab.y + grab.height / 2); await b.mouse.down();
    await b.mouse.move(grab.x + 90, grab.y + 40, { steps: 6 }); await b.mouse.up();
  } else {
    const cdp = await phone.newCDPSession(a); const at = (x, y, type) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] });
    await at(grab.x + grab.width / 2, grab.y + grab.height / 2, 'touchStart');
    for (let i = 1; i <= 6; i++) await at(grab.x + i * 12, grab.y + i * 6, 'touchMove');
    await at(0, 0, 'touchEnd');
  }
  const moved = await mover.locator('.target').nth(20).boundingBox();
  ok(Math.abs(moved.x - grab.x) > 20, `dragging pans the map (${mover === a ? 'touch' : 'mouse'})`);
  ok(!(await mover.getByRole('dialog').count()), 'dragging selects nothing');
  await mover.getByRole('button', { name: 'Show the whole island' }).click();
  const size = (p) => p.locator('.board').evaluate((e) => e.getBoundingClientRect().height);
  const heights = [await size(a), await size(b)];

  /** Touch a legal target near the middle of the map, then confirm it. Fails unless both steps work. */
  let lastTap = null;
  const place = async (p, tag, second = false) => {
    // A spot suggested a moment ago is already selected, and tapping it again would confirm it.
    const ready = p.getByRole('dialog', { name: 'Confirm placement' });
    if (await ready.count()) { await ready.getByRole('button').first().click(); await ready.waitFor({ state: 'detached' }); return; }
    const ids = await p.locator('.target').evaluateAll((els) => {
      const r = document.querySelector('.board').getBoundingClientRect();
      return els.map((e) => { const q = e.getBoundingClientRect(); return { id: e.dataset.target, x: q.x + q.width / 2, y: q.y + q.height / 2 }; })
        .filter((q) => document.elementFromPoint(q.x, q.y)?.closest('.board')) // skip anything a control really covers
        .map((q) => ({ ...q, d: Math.hypot(q.x - r.x - r.width / 2, q.y - r.y - r.height / 2) })).sort((m, n) => m.d - n.d);
    });
    if (!ids.length) throw new Error('FAILED: every legal spot is hidden behind a control');
    const q = ids[Math.floor(Math.random() * Math.min(ids.length, 6))];
    lastTap = { q, second, faction: await p.locator('[aria-pressed=true]').allInnerTexts() };
    const touch = (x, y) => (p === a ? p.touchscreen.tap(x, y) : p.mouse.click(x, y));
    await touch(q.x, q.y);
    const go = p.getByRole('dialog', { name: 'Confirm placement' });
    await go.waitFor();
    if (tag) await shot(p, tag);
    if (second) await touch(q.x, q.y); else await go.getByRole('button').first().click();
    await go.waitFor({ state: 'detached' });
  };
  const press = (p, name) => p.getByRole('button', { name, exact: true }).first().click({ timeout: 3000 });
  const enabled = async (p, name) => { const l = p.getByRole('button', { name }); return (await l.count()) > 0 && l.first().isEnabled(); };
  const plus = async (p, dlg) => { // add cards with the first usable "+" until the submit button wakes up
    const main = dlg.locator('.btn-main').first();
    for (let i = 0; i < 40 && !(await main.isEnabled()); i++) await dlg.locator('button[aria-label$="more"]:enabled').first().click();
    await main.click();
  };

  /** Press the suggested move, as a player who trusts the hints would. The desktop player does so half the time. */
  const follow = async (p, text) => {
    if (!/^(place|roll|main)/.test(text) || (p === b && Math.random() < 0.5)) return false;
    const button = p.getByTestId('next').getByRole('button');
    if (!(await button.count())) throw new Error(`FAILED: no button offered at "${text}"`);
    const label = await button.textContent();
    if (label === 'Cancel') return false;
    await p.waitForTimeout(360); await button.click(); followed++;
    if (label === 'Open cards') { await p.getByRole('dialog', { name: 'Your cards' }).getByRole('button', { name: 'Play' }).and(p.locator(':enabled')).first().click(); }
    if (label === 'Open trade') {
      const d = p.getByRole('dialog', { name: 'Trade' }); const main = d.locator('.btn-main:enabled');
      // Everything is filled in already: a swap, a bank trade or an offer has its button ready.
      if (await main.count()) await main.first().click(); else await d.getByRole('button', { name: /desert/ }).click();
      await p.waitForTimeout(150); await d.getByRole('button', { name: 'Close' }).click({ timeout: 300 }).catch(() => {});
    }
    return true;
  };

  let followed = 0; const announced = new Set(); const ringed = new Set();
  const seen = new Set(); let steps = 0; let traded = false; let resumed = false; let restarted = false;
  const mark = async (p, k) => { const tag = `${p === a ? 'phone' : 'desk'}-${k}`; if (seen.has(tag)) return null; seen.add(tag); return `04-${tag}`; };
  const over = async () => (await a.getByRole('button', { name: /Rematch|Accept rematch/ }).count()) > 0;
  const started = Date.now();
  while (!(await over()) && Date.now() - started < 420_000) {
    steps++;
    if (steps % 100 === 0) console.log(`     round ${steps}: ${(await a.locator('header section').allInnerTexts()).map((x) => x.split('\n').slice(0, 3).join(' ')).join(' | ')} | ${await prompt(a)}`);
    let acted = false;
    for (const p of [a, b]) {
      if (await over()) break;
      if (await p.getByTestId('news').count()) announced.add(p); if (await p.getByTestId('recent').count()) ringed.add(p);
      const text = await prompt(p);
      try {
        if (/^discard/.test(text)) { await shot(p, (await mark(p, 'discard')) ?? 'zz'); await plus(p, p.getByRole('dialog')); acted = true; }
        else if (/^offer/.test(text)) { await shot(p, (await mark(p, 'offer')) ?? 'zz'); const acc = p.getByRole('button', { name: 'Accept' }); if (await acc.isEnabled()) await acc.click(); else await press(p, 'Decline'); acted = true; }
        else if (traded && await follow(p, text)) acted = true;
        else if (await p.locator('.target').count()) { const k = text.replace(/\W+/g, '-').slice(0, 24); await place(p, await mark(p, k), steps % 2 === 0); acted = true; }
        else if (/^roll/.test(text)) { await press(p, 'Roll dice'); acted = true; }
        else if (await p.getByRole('dialog', { name: 'Take any 2 cards' }).count()) { await plus(p, p.getByRole('dialog')); acted = true; }
        else if (await p.getByRole('dialog', { name: 'Name a resource' }).count()) { await p.getByRole('dialog').getByRole('button', { name: 'Wheat' }).click(); await p.getByRole('dialog').locator('.btn-main').click(); acted = true; }
        else if (/^main/.test(text)) {
          acted = true;
          if (!traded && steps > 30 && !/^0+$/.test((await p.getByLabel('Your resources').innerText()).replace(/\D/g, ''))) { // needs a card to offer
            await press(p, 'Trade'); await p.getByRole('tab', { name: 'Opponent' }).click();
            const d = p.getByRole('dialog'); const give = d.locator('button[aria-label$="more"]:enabled').first();
            const mine = await give.getAttribute('aria-label');
            await give.click();
            const want = mine.includes(' ore ') ? 'One wood more' : 'One ore more';
            await d.getByRole('button', { name: want }).last().click(); await shot(p, '05-trade');
            await press(p, 'Send offer'); traded = true;
          } else if (await enabled(p, /^City/)) { await press(p, 'City'); await place(p, await mark(p, 'city')); }
          else if (await enabled(p, /^Settle/)) { await press(p, 'Settle'); await place(p, await mark(p, 'settle')); }
          else if (await enabled(p, /^Buy card/)) await press(p, 'Buy card');
          else {
            await p.getByRole('button', { name: /^Cards \(/ }).click();
            const d = p.getByRole('dialog', { name: 'Your cards' });
            await shot(p, (await mark(p, 'cards')) ?? 'zz');
            const play = d.getByRole('button', { name: 'Play' }).and(p.locator(':enabled'));
            if (await play.count()) { await play.first().click(); continue; }
            await d.getByRole('button', { name: 'Close' }).click();
            // Bank trade when any is possible, otherwise extend a road or pass.
            await press(p, 'Trade');
            const t = p.getByRole('dialog', { name: 'Trade' });
            const rows = t.locator('.grid-cols-5');
            const from = rows.first().locator('button:enabled');
            if (await from.count()) {
              await from.first().click();
              const to = rows.nth(2).locator('button:enabled'); await to.nth(Math.floor(Math.random() * (await to.count()))).click();
              await t.locator('.btn-main').click();
            }
            await t.getByRole('button', { name: 'Close' }).click();
            if ((await enabled(p, /^Road/)) && Math.random() < 0.6) { await press(p, 'Road'); await place(p, await mark(p, 'road')); }
            else if (await enabled(p, 'End turn')) await press(p, 'End turn');
          }
        }
      } catch (e) {
        console.log('retry:', p === a ? 'phone' : 'desk', await prompt(p), '|', e.message.replace(/\x1b\[\d+m/g, '').split('\n').slice(0, 5).join(' ').slice(0, 260), '|', JSON.stringify(lastTap));
        await shot(p, `retry-${globalThis.retries ?? 0}`);
        for (const x of [a, b]) for (const n of ['Close', 'Cancel']) await x.getByRole('button', { name: n, exact: true }).click({ timeout: 150 }).catch(() => {});

        // The other player's move can legitimately close what was being pressed; a real fault repeats.
        if (/FAILED/.test(e.message)) throw e;
        seen.add('retry'); globalThis.retries = (globalThis.retries ?? 0) + 1;
        if (globalThis.retries > 8) { await shot(a, 'zz-stuck-a'); await shot(b, 'zz-stuck-b'); throw e; }
      }
    }
    if (steps === 60 && !resumed) {
      resumed = true; const before = await prompt(a);
      const t = Date.now(); await a.reload(); await a.getByTestId('prompt').waitFor();
      ok(await prompt(a) === before, `refresh resumes the same moment (${Date.now() - t} ms)`);
      await phone.setOffline(true); await a.evaluate(() => {}); 
      await b.getByText(/Opponent reconnecting/).waitFor({ timeout: 25_000 }); await shot(b, '06-peer-away');
      ok(true, 'opponent sees the reconnecting banner');
      const t2 = Date.now(); await phone.setOffline(false);
      await b.getByText(/Opponent reconnecting/).waitFor({ state: 'detached', timeout: 20_000 });
      ok(Date.now() - t2 < 6000, `network drop recovered in ${Date.now() - t2} ms`);
    }
    if (steps === 90 && !restarted) {
      restarted = true; await halt(); await boot(); const t = Date.now();
      for (const p of [a, b]) await p.getByText('Connection lost').waitFor({ state: 'detached', timeout: 15_000 });
      ok(true, `both recover after a server restart (${Date.now() - t} ms)`);
    }
    ok2(await size(a) === heights[0] && await size(b) === heights[1], 'the map changed size mid-match');
    if (!acted) await a.waitForTimeout(60);
  }
  ok(await over(), `match played to the end by clicks alone (${steps} rounds, ${globalThis.retries ?? 0} retried clicks, ${followed} suggestions followed)`);
  ok(announced.size === 2 && ringed.size === 2, 'each player is told and shown what the other did');
  await shot(a, '07-over-phone'); await shot(b, '07-over-desk');
  const wide = await a.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  ok(wide <= 0, 'no sideways scrolling on the phone');
  await b.getByRole('button', { name: 'Rematch' }).click();
  await a.getByRole('button', { name: 'Accept rematch' }).tap();
  await a.getByTestId('prompt').getByText(/Place your first settlement|is placing pieces/).waitFor();
  ok(true, 'rematch starts');

  // Against the computer: from the front page to its first moves, then a refresh.
  const solo = await (await browser.newContext(devices['Pixel 7'])).newPage(); solo.setDefaultTimeout(8000);
  solo.on('pageerror', (e) => errors.push(`solo: ${e}`));
  await solo.goto(URL); await solo.getByRole('button', { name: 'Play the computer' }).tap();
  await solo.getByRole('button', { name: 'Hard' }).tap(); await solo.getByText('Plans ahead').waitFor(); await shot(solo, '08-solo-lobby');
  await solo.getByRole('button', { name: 'Start match' }).tap(); await solo.getByTestId('prompt').waitFor();
  for (let n = 0; n < 200 && !/^roll/.test(await prompt(solo)); n++) {
    if (await solo.locator('.target').count()) {
      const q = await solo.locator('.target').first().boundingBox();
      await solo.touchscreen.tap(q.x + q.width / 2, q.y + q.height / 2);
      await solo.getByRole('dialog', { name: 'Confirm placement' }).getByRole('button').first().tap().catch(() => {});
    }
    await solo.waitForTimeout(100);
  }
  ok(/^roll/.test(await prompt(solo)), 'the computer drafts and hands over the turn');
  await shot(solo, '09-solo');
  ok(!errors.length, `no page errors ${errors.slice(0, 3).join(' | ')}`);
} finally {
  await browser.close(); await halt(); rmSync(dir, { recursive: true, force: true });
}
