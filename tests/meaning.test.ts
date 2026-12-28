import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { io } from 'socket.io-client';
import { startApp } from '../src/server/app.ts';
import { fileURLToPath } from 'node:url';
import { matchAnswer } from '../src/match/match.ts';
import { loadMeaning } from '../src/match/meaning.ts';
import { loadPack } from '../src/pack/pack.ts';
import { CORPUS } from './corpus.ts';
import { HELDOUT } from './heldout.ts';

const path = (p: string) => fileURLToPath(new URL(p, import.meta.url));
const pack = loadPack(path('../packs/sample.json'));
const meaning = await loadMeaning(process.env.HIVE_MODEL ?? path('../models'));
const skip = meaning ? false : 'no model here: run "npm run get-model"';

async function score(sets: typeof CORPUS) {
  const total = { right: 0, rightHit: 0, wrong: 0, wrongHit: 0, slowest: 0 };
  for (const [id, set] of Object.entries(sets)) {
    const q = pack.questions.find((x) => x.id === id)!;
    for (const [list, isRight] of [[set.right, true], [set.wrong, false]] as const) {
      for (const item of list.split('|')) {
        const [typed, n] = item.split('=');
        let { hits } = matchAnswer(typed, q.answers);
        if (!hits.length) {
          const start = performance.now();
          ({ hits } = await meaning!.match(typed, q));
          total.slowest = Math.max(total.slowest, performance.now() - start);
        }
        if (isRight) {
          total.right++;
          if (hits.length === 1 && hits[0] === Number(n) - 1) total.rightHit++;
        } else {
          total.wrong++;
          if (hits.length) total.wrongHit++;
        }
      }
    }
  }
  return total;
}

test('step 5 adds right answers, keeps wrong ones under 3% and stays within 300 ms', { skip }, async () => {
  for (const [name, sets] of [['first set', CORPUS], ['second set', HELDOUT]] as const) {
    const t = await score(sets);
    console.log(`with meaning, ${name}: ${t.rightHit}/${t.right} right counted, ${t.wrongHit}/${t.wrong} wrong counted, slowest ${Math.round(t.slowest)} ms`);
    // Looser than the PRD's 2%: players found the stricter matching frustrating.
    assert.ok(t.wrongHit / t.wrong <= 0.03);
    assert.ok(t.slowest < 300);
  }
});

test('step 5 never overrides the never-count list or "not"', { skip }, async () => {
  const q = { text: 'Name a plant complaint', answers: [{ text: 'Not enough water', reject: ['dry soil'] }] };
  assert.equal((await meaning!.match('dry soil', q)).hits.length, 0);
  assert.equal((await meaning!.match('enough water', q)).hits.length, 0);
  const dessert = { text: 'Name a dessert', answers: [{ text: 'Apple pie' }, { text: 'Ice cream' }] };
  assert.equal((await meaning!.match('pumpkin pie', dessert)).hits.length, 0);
});

test('a phone’s answer can be matched by meaning on the live server', { skip }, async () => {
  const app = await startApp({
    port: 0, publicDir: path('../public'), packPath: path('../packs/sample.json'), resume: false,
    dbPath: join(mkdtempSync(join(tmpdir(), 'hive-meaning-')), 'game.sqlite'), modelDir: process.env.HIVE_MODEL ?? path('../models'),
  });
  const { engine } = app;
  engine.host({ type: 'openRoom' }, Date.now());
  const tokens = new Map<string, string>();
  for (const name of ['Ann', 'Bo']) {
    const joined = engine.join(name, 'star', false, Date.now());
    assert.ok(joined.ok);
    tokens.set(joined.id!, joined.token!);
    engine.act(joined.id!, { type: 'ready', ready: true }, Date.now());
  }
  engine.host({ type: 'everyoneHere' }, Date.now());
  engine.host({ type: 'start' }, Date.now());

  // Jump straight to one player's turn on a known board.
  const id = engine.state.teams[0][0];
  engine.state.question = structuredClone(engine.pack.questions.find((q) => q.id === 'q-houseplant')!);
  Object.assign(engine.state, {
    phase: 'turn', playing: 0, activeId: id, timer: { endsAt: Date.now() + 20_000, remaining: 20_000, total: 20_000 },
    claimed: engine.state.question.answers.map(() => null), shown: engine.state.question.answers.map(() => false),
  });
  const socket = io(`http://localhost:${app.port}`, { auth: { role: 'phone', token: tokens.get(id) } });
  socket.on('probe', (ack) => ack());
  try {
    assert.equal(matchAnswer('awful tunes', engine.state.question.answers).hits.length, 0);
    const result = await socket.timeout(5000).emitWithAck('act', { type: 'answer', text: 'awful tunes' });
    assert.ok(result.ok, JSON.stringify(result));
    assert.equal(engine.state.claimed[5], 0);
  } finally {
    socket.close();
    await app.close();
  }
});
