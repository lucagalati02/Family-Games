import { matchAnswer, type MatchResult } from '../match/match.ts';
import { loadMeaning } from '../match/meaning.ts';
import { loadJudge, type Judge } from '../match/llm.ts';
import { createServer, type IncomingMessage } from 'node:http';
import { readFile } from 'node:fs/promises';
import { readdirSync } from 'node:fs';
import { basename, dirname, extname, join, normalize, sep } from 'node:path';
import { Server, type Socket } from 'socket.io';
import QRCode from 'qrcode';
import { GameEngine, type HostAction, type PlayerAction, type Result } from '../game/engine.ts';
import { checkPack, loadPack, savePack, type Pack } from '../pack/pack.ts';
import type { HostInfo } from '../shared/protocol.ts';
import { lanAddresses } from './network.ts';
import { Store } from './store.ts';

export interface AppOptions {
  port: number;
  publicDir: string;
  packPath: string;
  dbPath: string;
  /** Folder holding the meaning model. Left out, or empty, step 5 is off. */
  modelDir?: string;
  /** The language model file for step 6. Left out, or missing, the step is off. */
  llmFile?: string;
  resume?: boolean;
  rng?: () => number;
}

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.woff2': 'font/woff2', '.woff': 'font/woff', '.svg': 'image/svg+xml',
};

const LOCAL_ADDRESSES = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);
const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

/** Host controls work only from a page opened on this computer as localhost. */
export function isHostRequest(req: IncomingMessage): boolean {
  const local = (url: string) => { try { return LOCAL_HOSTS.has(new URL(url).hostname); } catch { return false; } };
  return LOCAL_ADDRESSES.has(req.socket.remoteAddress ?? '') &&
    local(`http://${req.headers.host}`) &&
    (req.headers.origin == null || local(req.headers.origin));
}

const MEANING_BUDGET_MS = 300;
/** How long the language model may think before the answer is judged without it. */
const JUDGE_BUDGET_MS = 10_000;

export async function startApp(options: AppOptions) {
  const readPack = (path: string): Pack => {
    const pack = loadPack(path);
    const problems = checkPack(pack);
    if (problems.length) throw new Error(`Question pack ${basename(path)} has problems:\n- ${problems.join('\n- ')}`);
    return pack;
  };
  let packPath = options.packPath;
  const engine = new GameEngine(readPack(packPath), { rng: options.rng });
  const store = new Store(options.dbPath);
  const saved = options.resume === false ? null : store.load(Date.now());
  if (saved && saved.state.phase !== 'setup') engine.restore(saved.state, saved.undo, Date.now());

  const meaning = options.modelDir ? await loadMeaning(options.modelDir) : null;
  // A few GB take a while to load, so the game starts without waiting.
  let judge: Judge | null = null;
  const judgeLoading = options.llmFile
    ? loadJudge(options.llmFile).then((loaded) => { judge = loaded; if (loaded) void broadcast(); })
    : Promise.resolve();

  /** Players whose answer is still being judged. The clock waits for them. */
  const judging = new Set<string>();

  let chosenAddress: string | null = null;
  let phoneSeen = false;
  let port = options.port;
  let qr: { url: string; svg: string } = { url: '', svg: '' };

  const server = createServer(async (req, res) => {
    const path = new URL(req.url ?? '/', 'http://x').pathname;
    let file: string | null = null;
    if (path === '/' || /^\/j\/[^/]*$/.test(path)) file = 'phone.html';
    else if (path === '/host') {
      if (!isHostRequest(req)) {
        res.writeHead(403, { 'content-type': TYPES['.html'] });
        return res.end(`<p>The host page only opens on the game computer, at http://localhost:${port}/host</p>`);
      }
      file = 'host.html';
    } else if (path.startsWith('/assets/')) {
      const safe = normalize(path.slice(1));
      if (safe.startsWith('assets' + sep)) file = safe;
    }
    try {
      if (!file) throw new Error('unknown');
      const body = await readFile(join(options.publicDir, file));
      res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream', 'cache-control': 'no-cache' });
      res.end(body);
    } catch {
      res.writeHead(404, { 'content-type': 'text/plain' });
      res.end('Not found');
    }
  });

  const io = new Server(server, { serveClient: false, maxHttpBufferSize: 20_000, pingInterval: 2000, pingTimeout: 4000 });

  const packFiles = () => {
    const dir = dirname(packPath);
    return readdirSync(dir).filter((f) => f.endsWith('.json')).sort();
  };

  function hostInfo(): HostInfo {
    const addresses = lanAddresses();
    const address = addresses.find((a) => a.address === chosenAddress)?.address ?? addresses[0]?.address ?? null;
    const base = `${address ?? 'localhost'}:${port}`;
    return {
      addresses, address, base, phoneSeen, meaning: !!meaning, judge: !!judge,
      joinUrl: `http://${base}/j/${engine.state.room}`,
      qr: qr.svg,
      pack: {
        file: basename(packPath), name: engine.pack.name, questions: engine.pack.questions.length,
        samplePoints: !!engine.pack.samplePoints, files: packFiles(),
      },
    };
  }

  async function refreshQr() {
    const url = hostInfo().joinUrl;
    if (url !== qr.url) qr = { url, svg: await QRCode.toString(url, { type: 'svg', margin: 1, errorCorrectionLevel: 'M' }) };
  }

  function send(socket: Socket, now: number) {
    if (socket.data.host) {
      socket.emit('state', { view: engine.view(null, now), host: hostInfo() });
      return;
    }
    const player = socket.data.token ? engine.byToken(socket.data.token) : undefined;
    socket.emit('state', { view: player ? engine.view(player.id, now) : null, open: engine.state.phase !== 'setup' });
  }

  async function broadcast() {
    await refreshQr();
    const now = Date.now();
    for (const socket of io.sockets.sockets.values()) send(socket, now);
  }

  let timer: NodeJS.Timeout | undefined;
  let closed = false;
  function schedule() {
    clearTimeout(timer);
    const due = engine.nextDeadline();
    if (due == null) return;
    timer = setTimeout(() => {
      if (judging.size) return; // answer() reschedules when it is done
      const now = Date.now();
      if (engine.tick(now)) changed('tick', null);
      else schedule();
    }, Math.max(0, due - Date.now()) + 1);
  }

  /** Saves, reschedules and tells every screen. */
  function changed(type: string, data: unknown) {
    if (closed) return; // late disconnects while shutting down
    store.save(Date.now(), type, data, engine.state, engine.undoState);
    schedule();
    void broadcast();
    const question = engine.state.question;
    if (question) meaning?.warm(question);
  }

  /** Judges a typed answer, asking the meaning model only when the simpler steps find nothing. */
  async function answer(id: string, text: string): Promise<Result> {
    const receivedAt = Date.now();
    const question = engine.answering(id);
    let verdictHint: MatchResult | undefined;
    if ((meaning || judge) && question && text.trim() && text.length <= 200 && !matchAnswer(text, question.answers).hits.length) {
      if (judging.has(id)) return { ok: false, error: 'Still checking your last answer.' };
      const before = engine.turnKey();
      judging.add(id);
      try {
        if (meaning) {
          const budget = new Promise<undefined>((done) => setTimeout(done, MEANING_BUDGET_MS, undefined));
          verdictHint = await Promise.race([meaning.match(text, question), budget]);
        }
        if (judge && !verdictHint?.hits.length) verdictHint = await judge(text, question, AbortSignal.timeout(JUDGE_BUDGET_MS));
      } catch (error) {
        // Out of time or broken: judge it without help.
        if ((error as Error).name !== 'TimeoutError') console.error(error);
      } finally {
        judging.delete(id);
      }
      if (engine.turnKey() !== before) {
        schedule();
        return { ok: false, error: 'That turn has already ended.' };
      }
      engine.giveBackSpeedTime(Date.now() - receivedAt);
    }
    return engine.act(id, { type: 'answer', text, verdictHint }, receivedAt);
  }

  /** Copies only the expected fields, so phones can't smuggle anything in. */
  function playerAction(raw: any): PlayerAction | null {
    switch (raw?.type) {
      case 'ready': return { type: 'ready', ready: raw.ready === true };
      case 'rename': return { type: 'rename', name: String(raw.name), badge: raw.badge };
      case 'playNext': return { type: 'playNext' };
      case 'answer': return { type: 'answer', text: String(raw.text) };
      case 'choose': return { type: 'choose', play: raw.play === true };
      case 'idea': return { type: 'idea', text: String(raw.text) };
      case 'pickTwo': return Array.isArray(raw.ids) ? { type: 'pickTwo', ids: raw.ids.slice(0, 2).map(String) } : null;
      case 'speedReady': return { type: 'speedReady' };
      case 'speedSkip': return { type: 'speedSkip' };
      default: return null;
    }
  }

  function hostCommand(raw: any): Result {
    const now = Date.now();
    if (raw?.type === 'address') {
      chosenAddress = String(raw.address);
      return { ok: true };
    }
    if (raw?.type === 'choosePack' || (raw?.type === 'openRoom' && engine.state.phase === 'setup')) {
      if (engine.state.phase !== 'setup') return { ok: false, error: 'Packs can change before the room opens.' };
      const file = raw.type === 'choosePack' ? String(raw.file) : basename(packPath);
      if (!packFiles().includes(file)) return { ok: false, error: 'No such pack.' };
      try {
        const next = join(dirname(packPath), file);
        engine.pack = readPack(next);
        packPath = next;
      } catch (error) {
        return { ok: false, error: (error as Error).message };
      }
      if (raw.type === 'choosePack') return { ok: true };
    }
    if (raw?.type === 'acceptMiss') return acceptMiss(Number(raw.id), Number(raw.answer));
    return engine.host(raw as HostAction, now);
  }

  function acceptMiss(id: number, answer: number): Result {
    const miss = engine.finishedMisses().find((m) => m.id === id);
    const pack = structuredClone(engine.pack);
    const target = miss && pack.questions.find((q) => q.id === miss.questionId)?.answers[answer];
    if (!miss || !target) return { ok: false, error: 'That answer isn’t in the list any more.' };
    target.accept = [...new Set([...(target.accept ?? []), miss.text.toLowerCase()])];
    target.reject = target.reject?.filter((r) => r.toLowerCase() !== miss.text.toLowerCase());
    const problems = checkPack(pack);
    if (problems.length) return { ok: false, error: problems[0] };
    savePack(packPath, pack);
    engine.pack = pack;
    engine.markMissAccepted(id);
    return { ok: true };
  }

  io.use((socket, next) => {
    const auth = socket.handshake.auth ?? {};
    if (auth.role === 'host') {
      if (!isHostRequest(socket.request)) return next(new Error('Host controls work only on the game computer.'));
      socket.data.host = true;
    } else {
      socket.data.token = typeof auth.token === 'string' ? auth.token : null;
    }
    next();
  });

  io.on('connection', (socket) => {
    const reply = (ack: unknown, result: object) => { if (typeof ack === 'function') ack(result); };
    const player = () => (socket.data.token ? engine.byToken(socket.data.token) : undefined);
    if (!LOCAL_ADDRESSES.has(socket.request.socket.remoteAddress ?? '') && !socket.data.host) phoneSeen = true;

    // Measure the round trip so slow phones are not punished at the buzzer.
    const samples: number[] = [];
    const probe = () => {
      const sent = performance.now();
      socket.timeout(3000).emit('probe', (error: unknown) => {
        if (error) return;
        samples.push(performance.now() - sent);
        if (samples.length > 5) samples.shift();
        socket.data.delay = Math.min(...samples) / 2;
      });
    };
    const probing = socket.data.host ? undefined : setInterval(probe, 1500);
    if (!socket.data.host) probe();

    const joined = player();
    if (joined) {
      engine.setConnected(joined.id, true, Date.now());
      changed('connect', { id: joined.id });
    } else {
      void refreshQr().then(() => send(socket, Date.now()));
    }

    if (socket.data.host) {
      socket.on('host', (action, ack) => {
        try {
          const result = hostCommand(action);
          reply(ack, result);
          if (result.ok) changed('host', action);
        } catch (error) {
          console.error(error);
          reply(ack, { ok: false, error: 'Something went wrong.' });
        }
      });
    } else {
      socket.on('join', (data, ack) => {
        if (player()) return reply(ack, { ok: false, error: 'You’re already in.' });
        if (String(data?.code ?? '').toUpperCase() !== engine.state.room) {
          return reply(ack, { ok: false, error: 'That room code doesn’t match the one on the TV.' });
        }
        const result = engine.join(String(data.name ?? ''), data.badge, data.watch === true, Date.now());
        if (!result.ok) return reply(ack, result);
        socket.data.token = result.token;
        reply(ack, result);
        changed('join', { id: result.id });
      });
      socket.on('act', async (raw, ack) => {
        const p = player();
        const action = playerAction(raw);
        if (!p || !action) return reply(ack, { ok: false, error: 'That didn’t work. Try again.' });
        const result = action.type === 'answer' ? await answer(p.id, action.text) : engine.act(p.id, action, Date.now());
        reply(ack, result);
        if (result.ok) changed('act', { id: p.id, action });
        else schedule();
      });
      socket.on('buzz', (ack) => {
        const p = player();
        if (!p) return reply(ack, { ok: false });
        const result = engine.buzz(p.id, Date.now(), socket.data.delay ?? 0);
        reply(ack, result);
        if (result.ok) schedule();
      });
    }

    socket.on('disconnect', () => {
      clearInterval(probing);
      const p = player();
      if (!p) return;
      const stillHere = [...io.sockets.sockets.values()].some((s) => s.data.token === socket.data.token);
      if (!stillHere) {
        engine.setConnected(p.id, false, Date.now());
        changed('disconnect', { id: p.id });
      }
    });
  });

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(options.port, '0.0.0.0', resolve);
  });
  const bound = server.address();
  if (bound && typeof bound === 'object') port = bound.port;
  await refreshQr();
  schedule();

  return {
    engine,
    port,
    /** Settles once the language model has loaded, or been found missing. */
    judgeLoading,
    async close() {
      closed = true;
      clearTimeout(timer);
      await new Promise<void>((resolve) => io.close(() => resolve()));
      store.close();
    },
  };
}
