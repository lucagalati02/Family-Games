/**
 * Plays a whole game in real browsers: one TV page and phones.
 * Screenshots go to SHOTS (default data/e2e-shots).
 */
import { copyFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, type Page } from 'playwright';
import { startApp } from '../../src/server/app.ts';
import { preparePaths } from '../../src/server/paths.ts';
import { seeded } from '../helpers.ts';

const shots = process.env.SHOTS ?? 'data/e2e-shots';
mkdirSync(shots, { recursive: true });
process.env.HIVE_DATA = mkdtempSync(join(tmpdir(), 'hive-e2e-'));
// The script expects its misses to miss, so no language model here.
process.env.HIVE_LLM = 'off';
// A throwaway copy: the game saves accepted answers into its pack.
process.env.HIVE_PACK = join(process.env.HIVE_DATA, 'sample.json');
copyFileSync('packs/sample.json', process.env.HIVE_PACK);

const app = await startApp({ port: 0, ...preparePaths(), resume: false, rng: seeded(4) });
const engine = app.engine;
const browser = await chromium.launch();
const errors: string[] = [];
const watch = (page: Page, name: string) => {
  page.on('pageerror', (e) => errors.push(`${name}: ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(`${name}: ${m.text()}`); });
  page.on('dialog', (d) => void d.accept());
};

const tv = await (await browser.newContext({ viewport: { width: 1920, height: 1080 } })).newPage();
watch(tv, 'tv');
const taken = new Set<string>();
async function shot(page: Page, name: string, settle = 900) {
  if (taken.has(name)) return;
  taken.add(name);
  await page.waitForTimeout(settle);
  await page.screenshot({ path: join(shots, `${name}.png`) });
}
const base = `http://localhost:${app.port}`;
await tv.goto(`${base}/host`);
await tv.getByRole('button', { name: 'Open the room' }).waitFor();
await shot(tv, 'tv-01-setup');
await tv.getByRole('button', { name: 'Open the room' }).click();

const phones: { page: Page; id: string; name: string }[] = [];
for (const name of ['Maya', 'Jo', 'Sam', 'Alex', 'Rae']) {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true });
  const page = await context.newPage();
  watch(page, name);
  await page.goto(`${base}/j/${engine.state.room}`);
  await page.getByLabel('Your name').fill(name);
  if (name === 'Rae') await shot(page, 'ph-01-join', 100);
  await page.getByRole('button', { name: 'Next' }).click();
  await page.getByRole('button', { name: 'I’m ready' }).click();
  await page.getByText('Ready. Look up at the TV').waitFor();
  phones.push({ page, name, id: engine.state.players.at(-1)!.id });
}
const phone = (id: string) => phones.find((p) => p.id === id)!.page;
const activeRole = () => engine.state.activeId!;
await shot(tv, 'tv-02-lobby');
await tv.getByRole('button', { name: 'Everyone’s here' }).click();
await shot(tv, 'tv-03-teams', 2500);
await shot(phones[0].page, 'ph-02-team');
await tv.getByRole('button', { name: 'Start round 1' }).click();

/** Waits until the engine moves on from where it is now. */
const signature = () => `${engine.state.phase}|${engine.state.activeId}|${engine.state.seq}|${engine.state.round}|${JSON.stringify(engine.state.speed?.current)}|${engine.state.speed?.which}`;
async function moved(from: string, ms = 30_000) {
  const end = Date.now() + ms;
  while (signature() === from) {
    if (Date.now() > end) throw new Error(`stuck at ${from}`);
    await new Promise((r) => setTimeout(r, 20));
  }
}
async function answer(id: string, text: string, button: string) {
  const page = phone(id);
  await page.getByRole('textbox').first().fill(text);
  const from = signature();
  await page.getByRole('button', { name: button }).click();
  await moved(from);
}

let dropped = false;
for (let step = 0; step < 400 && engine.state.phase !== 'gameOver'; step++) {
  const s = engine.state;
  const from = signature();
  const round = s.round;
  const benchId = () => s.players.find((p) => p.team === s.playing && p.id !== s.activeId)!.id;
  const rivalId = () => s.players.find((p) => p.team !== s.playing)!.id;
  switch (s.phase) {
    case 'roundIntro':
      await shot(tv, 'tv-04-intro');
      await moved(from);
      break;
    case 'buzzLocked':
      await shot(tv, 'tv-05-locked', 400);
      await shot(phone(s.faceoff!.pair[0]), 'ph-03-locked', 100);
      await moved(from);
      break;
    case 'buzzOpen': {
      await shot(tv, 'tv-06-open', 300);
      const page = phone(s.faceoff!.pair[0]);
      await shot(page, 'ph-04-buzz', 100);
      await page.getByRole('button', { name: 'Buzz' }).dispatchEvent('pointerdown');
      await moved(from);
      break;
    }
    case 'faceoff': {
      await shot(tv, 'tv-07-faceoff');
      await shot(phone(activeRole()), 'ph-05-first', 200);
      const rank = s.faceoff!.tries.length === 0 && round === 2 ? 2 : 0;
      await answer(activeRole(), s.question!.answers[s.claimed[rank] == null ? rank : 1].text, 'Send answer');
      break;
    }
    case 'playPass': {
      await shot(tv, 'tv-08-playpass');
      // Every board cell must really be on screen, not just in the page.
      const cells = tv.locator('.hexcell');
      assert.equal(await cells.count(), s.question!.answers.length);
      for (const cell of await cells.all()) {
        const box = (await cell.boundingBox())!;
        assert.ok(box.width > 100 && box.height > 100, `board cell is ${box.width} × ${box.height}`);
      }
      await shot(phone(activeRole()), 'ph-06-playpass', 200);
      await phone(activeRole()).getByRole('button', { name: /^Play/ }).click();
      await moved(from);
      break;
    }
    case 'turn': {
      const free = s.claimed.findIndex((c) => c == null);
      if (round === 2) {
        await shot(tv, 'tv-09-turn');
        await shot(phone(activeRole()), 'ph-07-turn', 200);
        await shot(phone(benchId()), 'ph-08-teammate', 200);
        const rival = phone(rivalId());
        if (!taken.has('ph-09-plan')) {
          await rival.getByPlaceholder('Type an idea').fill('The neighbour');
          await rival.getByRole('button', { name: 'Add to the list' }).click();
          await shot(rival, 'ph-09-plan', 300);
        }
      }
      if (round === 3 && !dropped) {
        // A phone drops on its turn, then comes back.
        dropped = true;
        const page = phone(activeRole());
        await page.context().setOffline(true);
        await page.evaluate(() => window.dispatchEvent(new Event('offline')));
        engine.setConnected(activeRole(), false, Date.now());
        await tv.getByRole('button', { name: /Resume/ }).first().waitFor({ state: 'attached' });
        await tv.getByRole('button', { name: 'Pause' }).waitFor({ state: 'detached' }).catch(() => {});
        engine.setConnected(activeRole(), true, Date.now());
        await page.context().setOffline(false);
      }
      if (round === 2 || (round === 4 && s.strikes < 3)) {
        await answer(activeRole(), round === 2 && s.strikes === 0 && !taken.has('tv-10-correct') ? s.question!.answers[free].text : 'the mailman', 'Send answer');
        if (engine.state.phase === 'verdict') {
          const v = engine.state.verdict!;
          await shot(tv, v.kind === 'correct' ? 'tv-10-correct' : 'tv-11-strike', 700);
          await shot(phone(v.playerId), v.kind === 'correct' ? 'ph-10-correct' : 'ph-11-strike', 50);
        }
      } else await answer(activeRole(), s.question!.answers[free].text, 'Send answer');
      break;
    }
    case 'verdict': await moved(from); break;
    case 'steal': {
      await shot(tv, 'tv-12-steal');
      const captain = activeRole();
      const mate = s.players.find((p) => p.team === s.players.find((x) => x.id === captain)!.team && p.id !== captain);
      if (mate) await shot(phone(mate.id), 'ph-12-suggest', 200);
      await shot(phone(captain), 'ph-13-steal', 200);
      await shot(phone(s.players.find((p) => p.team === s.playing)!.id), 'ph-14-defend', 100);
      const free = s.claimed.findIndex((c) => c == null);
      await answer(captain, s.question!.answers[free].text, 'Lock in the steal');
      break;
    }
    case 'roundResult':
      await shot(tv, 'tv-13-result', 3000);
      await shot(phones[0].page, 'ph-15-result', 50);
      await tv.getByRole('button', { name: 'Next', exact: true }).click().catch(() => {});
      await moved(from);
      break;
    case 'pickTwo': {
      const page = phone(activeRole());
      const names = phones.filter((p) => s.teams[s.winner!].includes(p.id)).slice(0, 2);
      for (const p of names) await page.getByRole('button', { name: p.name }).click();
      await shot(page, 'ph-16-picktwo', 200);
      await page.getByRole('button', { name: 'Start the Speed Round' }).click();
      await moved(from);
      break;
    }
    case 'speedReady': {
      const page = phone(s.speed!.players[1]);
      await shot(page, `ph-17-lookaway-${s.speed!.which}`, 200);
      await page.getByRole('button', { name: s.speed!.which === 0 ? 'I can’t see or hear' : 'Start my go' }).click();
      await moved(from);
      break;
    }
    case 'speed': {
      const speed = s.speed!;
      const q = engine.pack.questions.find((x) => x.id === speed.questions[speed.current])!;
      const id = speed.players[speed.which];
      await phone(id).getByText(q.text).waitFor();
      await shot(phone(id), 'ph-18-speed', 200);
      if (speed.which === 1) {
        await shot(tv, 'tv-14-speed');
        if (speed.current === 0 && !taken.has('ph-19-duplicate')) {
          await phone(id).getByRole('textbox').fill(q.answers[0].text);
          await phone(id).getByRole('button', { name: 'Next question' }).click();
          await phone(id).getByText('already said that').waitFor();
          await shot(phone(id), 'ph-19-duplicate', 100);
        }
      }
      await answer(id, q.answers[speed.which].text, 'Next question');
      break;
    }
    case 'speedResult':
      await shot(tv, 'tv-15-speedresult', 2200);
      await tv.getByRole('button', { name: 'Next', exact: true }).click();
      await moved(from);
      break;
  }
}
assert.equal(engine.state.phase, 'gameOver');
await shot(tv, 'tv-16-gameover');
await shot(phones[0].page, 'ph-20-gameover', 100);
const missed = tv.getByRole('button', { name: /Missed answers/ });
if (await missed.count()) {
  await missed.click();
  await shot(tv, 'tv-17-missed', 200);
  await tv.locator('select').first().selectOption('0');
  await tv.getByText('Added').first().waitFor();
  await tv.getByRole('button', { name: 'Close' }).click();
}
await tv.getByRole('button', { name: 'Rematch' }).click();
await tv.getByText('Round 1 of 4').waitFor();
await tv.mouse.move(100, 100);
await tv.getByRole('button', { name: 'Pause' }).click();
await shot(tv, 'tv-18-paused');
await shot(phones[0].page, 'ph-21-paused', 100);

await browser.close();
await app.close();
// Going offline on purpose logs network errors; anything else is a failure.
const unexpected = errors.filter((e) => !/ERR_INTERNET_DISCONNECTED|WebSocket/.test(e));
assert.deepEqual(unexpected, []);
console.log(`Full game played in the browser. ${taken.size} screenshots in ${shots}`);
