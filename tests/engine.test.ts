import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Table, seeded, packPath } from './helpers.ts';
import { GameEngine } from '../src/game/engine.ts';
import { loadPack } from '../src/pack/pack.ts';

test('lobby: names are unique and the draw needs two ready players', () => {
  const t = new Table(1, 1);
  assert.equal(t.engine.canStart(), false);
  assert.equal(t.engine.join('p1', 'star', false, t.now).ok, false);
  t.join('Jo');
  assert.equal(t.engine.canStart(), true);
});

test('M4: team sizes differ by at most one and each player lands on each team about half the time', () => {
  const t = new Table(7, 7);
  const onAmber = new Map<string, number>();
  const draws = 10_000;
  t.host('everyoneHere');
  for (let i = 0; i < draws; i++) {
    t.host('shuffle');
    assert.ok(Math.abs(t.s.teams[0].length - t.s.teams[1].length) <= 1);
    assert.ok(t.s.captains.every((c, team) => t.s.teams[team].includes(c!)));
    for (const id of t.s.teams[0]) onAmber.set(id, (onAmber.get(id) ?? 0) + 1);
  }
  for (const n of onAmber.values()) assert.ok(n / draws > 0.48 && n / draws < 0.52, `share ${n / draws}`);
});

test('late players join the smaller team at the next round', () => {
  const t = new Table(2, 3);
  t.start();
  const late = t.join('Late');
  assert.equal(t.engine.player(late)!.team, null);
  const smaller = t.s.teams[0].length < t.s.teams[1].length ? 0 : 1;
  t.playRound();
  t.host('next');
  assert.equal(t.engine.player(late)!.team, smaller);
});

test('buzzers: locked, early taps lock out, and silence picks one of the two', () => {
  const t = new Table(3);
  t.start();
  t.until('buzzLocked');
  const [a, b] = t.s.faceoff!.pair;
  t.pass(2800);
  assert.equal(t.engine.buzz(a, t.now, 0).ok, false);
  t.pass(250);
  assert.equal(t.s.phase, 'buzzOpen');
  assert.equal(t.engine.buzz(a, t.now, 0).ok, false, 'still locked out');
  t.until('faceoff');
  assert.ok([a, b].includes(t.s.activeId!));
});

test('face-off: the top answer wins outright, otherwise the higher answer wins', () => {
  const t = new Table(4);
  t.start();
  t.buzz();
  const first = t.s.activeId!;
  t.say(t.answer(2));
  t.until('faceoff');
  const rival = t.s.activeId!;
  assert.notEqual(t.team(rival), t.team(first));
  t.say(t.answer(1));
  t.until('playPass');
  assert.equal(t.s.faceoff!.winner, t.team(rival));
  assert.equal(t.s.activeId, t.s.captains[t.team(rival)]);
  const pts = t.s.question!.answers;
  assert.equal(t.s.bank, pts[2].points + pts[1].points);
  t.pass(16_000);
  assert.equal(t.s.playing, t.team(rival), 'no choice means play');
});

test('face-off: if both miss, the next players alternate', () => {
  const t = new Table(5);
  t.start();
  t.buzz();
  const firstTeam = t.team(t.s.activeId!);
  t.say('zzzz'); t.until('faceoff');
  t.say('qqqq'); t.until('faceoff');
  assert.equal(t.team(t.s.activeId!), firstTeam);
  assert.ok(!t.s.faceoff!.pair.includes(t.s.activeId!));
  t.say('xxxx'); t.until('faceoff');
  t.say(t.answer(3)); t.until('playPass');
  assert.equal(t.s.faceoff!.winner, firstTeam === 0 ? 1 : 0);
});

test('turns, strikes and a correct steal take the bank without the stolen points', () => {
  const t = new Table(6);
  t.start();
  const playing = t.winFaceoff();
  const order: string[] = [t.s.activeId!];
  t.say(t.answer(1)); t.until('turn');
  order.push(t.s.activeId!);
  assert.notEqual(order[0], order[1]);
  t.strikeOut();
  const bank = t.s.bank;
  const thief = playing === 0 ? 1 : 0;
  assert.equal(t.team(t.s.activeId!), thief);
  t.say(t.answer(2));
  t.until('roundResult');
  assert.equal(t.s.scores[thief], bank);
  assert.equal(t.s.scores[playing], 0);
  assert.equal(t.s.result!.stolen, true);
  assert.ok(t.s.shown.every(Boolean));
});

test('a failed steal leaves the bank with the team that built it', () => {
  const t = new Table(6);
  t.start();
  const playing = t.winFaceoff();
  t.strikeOut();
  const bank = t.s.bank;
  t.pass(31_000);
  t.until('roundResult');
  assert.equal(t.s.scores[playing], bank);
});

test('no answer in time is a strike; repeats and unclear answers are not', () => {
  const t = new Table(8);
  t.start();
  t.winFaceoff();
  t.pass(20_100);
  assert.equal(t.s.strikes, 1);
  t.until('turn');
  const id = t.s.activeId!;
  t.say(t.answer(0));
  assert.equal(t.engine.view(id, t.now).me!.notice!.kind, 'already');
  assert.equal(t.s.strikes, 1);
  assert.equal(t.s.phase, 'turn');
  t.s.question!.answers[1].shared = ['both'];
  t.s.question!.answers[2].shared = ['both'];
  const before = t.s.timer!.endsAt!;
  t.say('both');
  assert.equal(t.engine.view(id, t.now).me!.notice!.kind, 'specific');
  assert.equal(t.s.timer!.endsAt, before + 5000);
  t.say('both');
  assert.equal(t.s.claimed[1] != null, true, 'second time the higher one counts');
});

test('M5: four rounds with ×1 ×1 ×2 ×3, then a winner and the Speed Round offer', () => {
  const t = new Table(9);
  t.start();
  const totals = [0, 0];
  for (const [i, m] of [1, 1, 2, 3].entries()) {
    assert.equal(t.s.round, i + 1);
    const team = t.winFaceoff();
    t.clearBoard();
    const pts = t.s.question!.answers.reduce((n, a) => n + a.points, 0) * m;
    assert.equal(t.s.result!.points, pts);
    totals[team] += pts;
    t.host('next');
  }
  assert.deepEqual(t.s.scores, totals);
  if (Math.max(...totals) >= 300 && totals[0] !== totals[1]) {
    assert.equal(t.s.phase, 'pickTwo');
    assert.equal(t.s.winner, totals[0] > totals[1] ? 0 : 1);
  } else assert.equal(t.s.sudden, true);
});

test('sudden death: one hidden answer at ×3, first to find it wins', () => {
  const t = new Table(10);
  t.start();
  for (let i = 0; i < 4; i++) { t.winFaceoff(); t.strikeOut(); t.say('zzzz'); t.until('roundResult'); if (i < 3) t.host('next'); }
  t.s.scores = [100, 90];
  t.host('next');
  assert.equal(t.s.sudden, true);
  t.until('buzzOpen');
  assert.equal(t.engine.view(null, t.now).board!.length, 1);
  t.buzz();
  const first = t.team(t.s.activeId!);
  t.say(t.answer(1));
  t.until('faceoff');
  assert.notEqual(t.team(t.s.activeId!), first, 'a second-best answer does not count');
  const winner = t.team(t.s.activeId!);
  const before = t.s.scores[winner];
  t.say(t.answer(0));
  t.until('pickTwo');
  assert.equal(t.s.scores[winner], before + t.s.question!.answers[0].points * 3);
  assert.equal(t.s.winner, winner);
});

function toSpeed(seed = 11) {
  const t = new Table(seed);
  t.start();
  for (let i = 0; i < 4; i++) { t.playRound(); t.host('next'); }
  if (t.s.sudden) { t.buzz(); t.say(t.answer(0)); t.until('pickTwo'); }
  const [a, b] = t.s.teams[t.s.winner!];
  t.engine.act(t.s.activeId!, { type: 'pickTwo', ids: [a, b] }, t.now);
  return { t, a, b };
}
const top = (t: Table, rank: number) =>
  t.engine.pack.questions.find((q) => q.id === t.s.speed!.questions[t.s.speed!.current])!.answers[rank].text;

test('M12: Speed Round covers answers, catches repeats and adds both scores', () => {
  const { t, a, b } = toSpeed();
  t.engine.act(b, { type: 'speedReady' }, t.now);
  assert.equal(t.s.timer!.total, 35_000);
  assert.ok(t.engine.view(a, t.now).speed!.questions![0]);
  assert.equal(t.engine.view(b, t.now).speed!.questions, undefined);
  const first: string[] = [];
  for (let i = 0; i < 5; i++) { first.push(top(t, 0)); t.say(first[i], a); }
  assert.equal(t.s.phase, 'speedReady');
  assert.ok(!JSON.stringify(t.engine.view(null, t.now)).includes(`"${first[0]}"`), 'first answers stay covered');
  t.engine.act(b, { type: 'speedReady' }, t.now);
  assert.equal(t.s.timer!.total, 45_000);
  t.say(first[0].toUpperCase() + '!', b);
  assert.equal(t.engine.view(b, t.now).me!.notice!.kind, 'duplicate');
  t.engine.act(b, { type: 'speedSkip' }, t.now);
  for (let i = 0; i < 4; i++) t.say(top(t, 1), b);
  assert.equal(t.s.speed!.current, 0, 'the skipped question comes back');
  t.say(top(t, 1), b);
  assert.equal(t.s.phase, 'speedResult');
  const v = t.engine.view(null, t.now).speed!;
  assert.equal(v.total, v.slots.flat().reduce((n, s) => n + s.points!, 0));
  t.host('next');
  assert.equal(t.s.phase, 'gameOver');
  t.host('rematch');
  assert.equal(t.s.round, 1);
  assert.deepEqual(t.s.scores, [0, 0]);
});

test('a team of one skips the Speed Round', () => {
  const t = new Table(12, 2);
  t.start();
  for (let i = 0; i < 4; i++) { t.playRound(); t.host('next'); }
  if (t.s.sudden) { t.buzz(); t.say(t.answer(0)); }
  t.until('gameOver');
});

test('M11: pause freezes the clock and skip gives no strike', () => {
  const t = new Table(13);
  t.start();
  t.winFaceoff();
  t.pass(5000);
  t.host('pause');
  t.pass(60_000);
  assert.equal(t.engine.view(null, t.now).timer!.remaining, 15_000);
  t.host('resume');
  const id = t.s.activeId;
  t.host('skip');
  assert.notEqual(t.s.activeId, id);
  assert.equal(t.s.strikes, 0);
});

test('M11: undo restores score, strikes and turn; the revealed answer can still be claimed', () => {
  const t = new Table(14);
  t.start();
  t.winFaceoff();
  const id = t.s.activeId!, bank = t.s.bank;
  t.say('zzzz');
  t.host('undo');
  assert.deepEqual([t.s.phase, t.s.activeId, t.s.strikes, t.s.bank], ['turn', id, 0, bank]);
  assert.equal(t.s.timer!.total, 20_000);
  t.say(t.answer(1));
  t.host('undo');
  assert.deepEqual([t.s.activeId, t.s.bank, t.s.claimed[1], t.s.shown[1]], [id, bank, null, true]);
  t.say(t.answer(1));
  assert.equal(t.s.claimed[1], t.team(id));

  t.until('turn');
  t.clearBoard();
  assert.ok(t.s.scores[0] + t.s.scores[1] > 0);
  t.host('undo');
  assert.deepEqual(t.s.scores, [0, 0]);
  assert.equal(t.s.phase, 'turn');
});

test('a dropped phone is waited for 10 seconds, then skipped with no strike', () => {
  const t = new Table(15);
  t.start();
  t.winFaceoff();
  t.pass(6000);
  const id = t.s.activeId!;
  t.engine.setConnected(id, false, t.now);
  assert.equal(t.s.paused!.reason, 'drop');
  t.pass(9000);
  t.engine.setConnected(id, true, t.now);
  assert.equal(t.s.paused, null);
  assert.equal(t.engine.view(null, t.now).timer!.remaining, 14_000);
  t.engine.setConnected(id, false, t.now);
  t.pass(10_100);
  assert.notEqual(t.s.activeId, id);
  assert.equal(t.s.strikes, 0);
});

test('M10: a saved game comes back at the same point, paused', () => {
  const t = new Table(16);
  t.start();
  t.winFaceoff();
  const saved = JSON.parse(JSON.stringify(t.s));
  const engine = new GameEngine(loadPack(packPath), { rng: seeded(1) });
  engine.restore(saved, null, t.now + 60_000);
  assert.equal(engine.state.paused!.reason, 'crash');
  assert.deepEqual([engine.state.phase, engine.state.activeId, engine.state.bank], [t.s.phase, t.s.activeId, t.s.bank]);
});

test('M6: a press made 100 ms earlier on a slow phone wins at least 95% of trials', () => {
  const rng = seeded(99);
  let slowWins = 0;
  const trials = 1000;
  const t = new Table(20, 2);
  t.start();
  t.until('buzzOpen');
  const open = JSON.stringify(t.s);
  const [slow, fast] = t.s.faceoff!.pair;
  for (let i = 0; i < trials; i++) {
    t.engine.state = JSON.parse(open);
    const base = 40 + rng() * 60; // one-way delay of the slow phone
    const jitter = () => rng() * 15;
    const arrivals = [
      { id: slow, at: base + jitter(), delay: base + 3 },
      { id: fast, at: 100 + 8 + jitter(), delay: 11 },
    ].sort((a, b) => a.at - b.at);
    const start = t.now;
    for (const a of arrivals) t.engine.buzz(a.id, start + a.at, a.delay);
    t.engine.tick(t.engine.state.buzzClose!);
    if (t.engine.state.activeId === slow) slowWins++;
  }
  assert.ok(slowWins / trials >= 0.95, `slow phone won ${slowWins}/${trials}`);
});
