import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { io } from 'socket.io-client';
import { startApp } from '../src/server/app.ts';
import { loadJudge } from '../src/match/llm.ts';
import { JUDGE_CASES } from './judge-cases.ts';

const path = (p: string) => fileURLToPath(new URL(p, import.meta.url));
const file = process.env.HIVE_LLM ?? path('../models/judge.gguf');
const judge = await loadJudge(file);
const skip = judge ? false : 'no language model here: run "npm run get-llm"';

test('the language model places most rewordings', { skip }, async () => {
  const wrong: string[] = [];
  for (const [text, answers, guess, want] of JUDGE_CASES) {
    const { hits } = await judge!(guess, { text, answers: answers.map((a) => ({ text: a })) });
    if ((hits.length ? hits[0] + 1 : 0) !== want) wrong.push(`${guess} -> ${hits}`);
  }
  console.log(`judge: ${JUDGE_CASES.length - wrong.length}/${JUDGE_CASES.length} hard cases`, wrong.join(', '));
  assert.ok(wrong.length <= JUDGE_CASES.length * 0.2, wrong.join('\n'));
});

test('a phone’s answer can be judged by the language model on the live server', { skip }, async () => {
  const app = await startApp({
    port: 0, publicDir: path('../public'), packPath: path('../packs/sample.json'), resume: false,
    dbPath: join(mkdtempSync(join(tmpdir(), 'hive-judge-')), 'game.sqlite'), llmFile: file,
  });
  await app.judgeLoading;
  const { engine } = app;
  engine.host({ type: 'openRoom' }, Date.now());
  const players = ['Ann', 'Bo'].map((name) => {
    const joined = engine.join(name, 'star', false, Date.now());
    assert.ok(joined.ok);
    engine.act(joined.id!, { type: 'ready', ready: true }, Date.now());
    return joined;
  });
  engine.host({ type: 'everyoneHere' }, Date.now());
  engine.host({ type: 'start' }, Date.now());

  const id = engine.state.teams[0][0];
  engine.state.question = { id: 'relax', text: 'Name something people do to relax', answers: ['Sleep', 'Read a book', 'Take a bath', 'Watch TV'].map((text, i) => ({ text, points: 40 - i * 8 })) };
  Object.assign(engine.state, {
    phase: 'turn', playing: 0, activeId: id, timer: { endsAt: Date.now() + 20_000, remaining: 20_000, total: 20_000 },
    claimed: [null, null, null, null], shown: [false, false, false, false],
  });
  const socket = io(`http://localhost:${app.port}`, { auth: { role: 'phone', token: players.find((p) => p.id === id)!.token } });
  socket.on('probe', (ack) => ack());
  try {
    const result = await socket.timeout(15_000).emitWithAck('act', { type: 'answer', text: 'netflix' });
    assert.ok(result.ok, JSON.stringify(result));
    assert.equal(engine.state.claimed[3], 0);
  } finally {
    socket.close();
    await app.close();
  }
});
