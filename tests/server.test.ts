import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { request } from 'node:http';
import { io, type Socket } from 'socket.io-client';
import { startApp, isHostRequest } from '../src/server/app.ts';
import { loadPack } from '../src/pack/pack.ts';
import { seeded, packPath } from './helpers.ts';
import type { View } from '../src/shared/types.ts';

const dir = mkdtempSync(join(tmpdir(), 'hive-'));
after(() => rmSync(dir, { recursive: true, force: true }));

/** A pack whose answers are unmistakable, so a leak can be spotted in any message. */
function secretPack() {
  const pack = loadPack(packPath);
  let n = 0;
  for (const q of pack.questions) {
    q.answers = q.answers.map((a) => ({ text: `secret${'abcdefghij'.split('')[n % 10]}${'klmnopqrst'[Math.floor(n / 10) % 10]}${'uvwxyzbcdf'[Math.floor(n++ / 100) % 10]}zq`, points: a.points }));
  }
  const file = join(dir, 'secret.json');
  writeFileSync(file, JSON.stringify(pack));
  return file;
}

interface Client { socket: Socket; view: View | null; log: string[]; typed: Set<string>; id: string }

const wait = (ms = 15) => new Promise((r) => setTimeout(r, ms));
async function until(what: () => boolean, label: string, ms = 8000) {
  const end = Date.now() + ms;
  while (!what()) {
    if (Date.now() > end) throw new Error(`timed out waiting for ${label}`);
    await wait();
  }
}

function connect(port: number, auth: object, onMessage: (c: Client, raw: string) => void): Client {
  const socket = io(`http://localhost:${port}`, { auth, transports: ['websocket'], forceNew: true });
  const client: Client = { socket, view: null, log: [], typed: new Set(), id: '' };
  socket.on('probe', (ack: () => void) => ack());
  socket.onAny((event, data) => {
    if (event !== 'state') return;
    client.view = data.view;
    onMessage(client, JSON.stringify(data));
  });
  return client;
}
const emit = (c: Client, event: string, data?: unknown) =>
  new Promise<any>((resolve) => (data === undefined ? c.socket.emit(event, resolve) : c.socket.emit(event, data, resolve)));

test('M8: a whole game over the network never sends a hidden answer', async () => {
  const app = await startApp({ port: 0, publicDir: dir, packPath: secretPack(), dbPath: join(dir, 'a.sqlite'), rng: seeded(3) });
  const engine = app.engine;
  const revealed = new Set<string>();
  const leaks: string[] = [];
  let messages = 0;
  const note = () => {
    const s = engine.state;
    s.question?.answers.forEach((a, i) => { if (s.shown[i]) revealed.add(a.text); });
    if (s.speed && ['speedResult', 'gameOver'].includes(s.phase)) {
      for (const id of s.speed.questions) engine.pack.questions.find((q) => q.id === id)!.answers.forEach((a) => revealed.add(a.text));
    }
  };
  const inspect = (c: Client, raw: string) => {
    messages++;
    note();
    for (const word of raw.match(/secret[a-z]{3}zq/gi) ?? []) {
      const w = word.toLowerCase();
      if (!revealed.has(w) && !c.typed.has(w)) leaks.push(`${engine.state.phase}: ${w}`);
    }
  };

  const tv = connect(app.port, { role: 'host' }, inspect);
  const host = async (type: string) => {
    note();
    const r = await emit(tv, 'host', { type });
    assert.ok(r.ok, `${type}: ${r.error}`);
  };
  await until(() => tv.view != null, 'host');
  await host('openRoom');

  const phones: Client[] = [];
  for (let i = 0; i < 5; i++) {
    const c = connect(app.port, { role: 'phone' }, inspect);
    const r = await emit(c, 'join', { code: engine.state.room, name: `P${i}`, badge: 'star', watch: i === 4 });
    assert.ok(r.ok, r.error);
    c.id = r.id;
    await emit(c, 'act', { type: 'ready', ready: true });
    phones.push(c);
  }
  const phone = (id: string) => phones.find((p) => p.id === id)!;
  const say = async (id: string, text: string) => {
    note();
    phone(id).typed.add(text.toLowerCase());
    // Once judged, what someone said is shown to everyone.
    if (engine.state.phase !== 'speed') revealed.add(text.toLowerCase());
    const r = await emit(phone(id), 'act', { type: 'answer', text });
    assert.ok(r.ok, r.error);
  };
  /** Jumps the game clock past the current wait. */
  const skipWait = async () => {
    note();
    const due = engine.nextDeadline()!;
    const before = engine.state.phase;
    engine.tick(due);
    note();
    assert.notEqual(engine.state.phase, before);
    // A harmless command makes the server save and tell every screen.
    await emit(tv, 'host', { type: 'address', address: 'x' });
  };

  await host('everyoneHere');
  await host('start');
  await until(() => phones[0].view?.phase === 'roundIntro', 'round intro');

  for (let step = 0; step < 300 && engine.state.phase !== 'gameOver'; step++) {
    const s = engine.state;
    switch (s.phase) {
      case 'roundIntro': case 'buzzLocked': case 'verdict': await skipWait(); break;
      case 'buzzOpen': {
        await emit(phone(s.faceoff!.pair[0]), 'buzz');
        await until(() => engine.state.phase === 'faceoff', 'buzz result');
        break;
      }
      case 'faceoff': await say(s.activeId!, s.question!.answers[0].text); break;
      case 'playPass': await emit(phone(s.activeId!), 'act', { type: 'choose', play: true }); break;
      case 'turn': {
        const next = s.claimed.findIndex((c) => c == null);
        // Miss three times on odd rounds to exercise the steal, else clear the board.
        await say(s.activeId!, s.round % 2 ? 'wrong wrong' : s.question!.answers[next].text);
        break;
      }
      case 'steal': await say(s.activeId!, 'still wrong'); break;
      case 'roundResult': await host('next'); break;
      case 'pickTwo': {
        const [a, b] = s.teams[s.winner!];
        const r = await emit(phone(s.activeId!), 'act', { type: 'pickTwo', ids: [a, b] });
        assert.ok(r.ok, r.error);
        break;
      }
      case 'speedReady': await emit(phone(s.speed!.players[1]), 'act', { type: 'speedReady' }); break;
      case 'speed': {
        const speed = s.speed!;
        const q = engine.pack.questions.find((x) => x.id === speed.questions[speed.current])!;
        await say(speed.players[speed.which], q.answers[speed.which].text);
        break;
      }
      case 'speedResult': await host('next'); break;
    }
    await wait(5);
  }
  assert.equal(engine.state.phase, 'gameOver');
  await wait(100);
  assert.ok(messages > 200, `only ${messages} messages checked`);
  assert.deepEqual([...new Set(leaks)], []);

  // A phone cannot slip its own judgement in, or act as the host.
  assert.equal((await emit(phones[0], 'act', { type: 'everyoneHere' })).ok, false);

  for (const c of [tv, ...phones]) c.socket.disconnect();
  await app.close();
});

test('M9 and M10: phones get their seat back and a restarted game comes back paused', async () => {
  const options = { port: 0, publicDir: dir, packPath, dbPath: join(dir, 'b.sqlite'), rng: seeded(5) };
  let app = await startApp(options);
  const none = () => {};
  const tv = connect(app.port, { role: 'host' }, none);
  await emit(tv, 'host', { type: 'openRoom' });
  const tokens: string[] = [];
  for (const name of ['Rae', 'Sam']) {
    const c = connect(app.port, { role: 'phone' }, none);
    const r = await emit(c, 'join', { code: app.engine.state.room, name, badge: 'star', watch: false });
    await emit(c, 'act', { type: 'ready', ready: true });
    tokens.push(r.token);
    c.socket.disconnect();
  }
  await emit(tv, 'host', { type: 'everyoneHere' });
  await emit(tv, 'host', { type: 'start' });
  const room = app.engine.state.room;
  tv.socket.disconnect();
  await app.close();

  app = await startApp(options);
  assert.equal(app.engine.state.room, room);
  assert.equal(app.engine.state.paused?.reason, 'crash');
  const back = connect(app.port, { role: 'phone', token: tokens[0] }, none);
  await until(() => back.view?.me?.name === 'Rae', 'seat restored', 5000);
  assert.equal(back.view!.phase, 'roundIntro');
  back.socket.disconnect();
  await app.close();
});

test('host controls only work from localhost on this computer', async () => {
  const fake = (remoteAddress: string, host: string, origin?: string) =>
    isHostRequest({ socket: { remoteAddress }, headers: { host, origin } } as any);
  assert.equal(fake('127.0.0.1', 'localhost:8080'), true);
  assert.equal(fake('::1', '[::1]:8080', 'http://localhost:8080'), true);
  assert.equal(fake('192.168.1.30', 'localhost:8080'), false);
  assert.equal(fake('127.0.0.1', 'evil.example:8080'), false);
  assert.equal(fake('127.0.0.1', 'localhost:8080', 'http://evil.example'), false);

  const app = await startApp({ port: 0, publicDir: dir, packPath, dbPath: join(dir, 'c.sqlite') });
  const status = (path: string, host: string) => new Promise<number>((resolve) =>
    request({ port: app.port, path, headers: { host } }, (res) => { res.resume(); resolve(res.statusCode!); }).end());
  assert.equal(await status('/host', `192.168.1.24:${app.port}`), 403);
  assert.equal(await status('/assets/../../package.json', 'localhost'), 404);
  assert.equal(await status('/data/game.sqlite', 'localhost'), 404);
  await app.close();
});
