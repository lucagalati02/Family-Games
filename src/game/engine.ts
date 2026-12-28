import { matchAnswer, clean, type MatchResult } from '../match/match.ts';
import { ROUNDS, SPEED_QUESTIONS, type Pack, type Question } from '../pack/pack.ts';
import {
  BADGES, DEFAULT_RULES, MAX_ANSWER, MAX_NAME, MAX_PLAYERS,
  type Badge, type Miss, type Notice, type Phase, type Rules, type Team, type Verdict, type View,
  type PublicPlayer, type SpeedView,
} from '../shared/types.ts';

export const TIMES = {
  intro: 4000, locked: 3000, open: 15000, faceoff: 10000, playPass: 15000,
  verdict: 1800, result: 6000, specific: 5000, dropWait: 10000, buzzWindow: 150,
  buzzTie: 10, buzzMaxDelay: 100, lockout: 500,
};

interface Player {
  id: string; token: string; name: string; badge: Badge; team: Team | null;
  ready: boolean; watching: boolean; connected: boolean;
  /** Joins a team at the next round. */
  pending: boolean;
}
type Continue = 'faceoffRival' | 'faceoffNext' | 'faceoffDone' | 'nextTurn' | 'steal' | 'roundResult' | 'suddenWon';
interface Speed {
  players: [string, string];
  which: 0 | 1;
  questions: string[];
  answers: ({ text: string; index: number | null; points: number } | null)[][];
  current: number;
  prompted: boolean;
}

export interface State {
  phase: Phase;
  room: string;
  rules: Rules;
  players: Player[];
  teams: [string[], string[]];
  captains: [string | null, string | null];
  scores: [number, number];
  round: number;
  sudden: boolean;
  used: string[];
  question: Question | null;
  claimed: (Team | null)[];
  shown: boolean[];
  fresh: number | null;
  bank: number;
  strikes: number;
  playing: Team | null;
  /** Index into teams[t] of the next person to answer. */
  cursor: [number, number];
  activeId: string | null;
  faceoff: { pair: [string, string]; first: Team | null; tries: (number | null)[]; alternate: boolean; winner: Team | null } | null;
  buzzes: { id: string; at: number }[];
  buzzClose: number | null;
  lockouts: Record<string, number>;
  ideas: { text: string; votes: string[]; by: string }[];
  verdict: Verdict | null;
  then: Continue | null;
  result: View['result'];
  speed: Speed | null;
  winner: Team | null;
  timer: { endsAt: number | null; remaining: number; total: number } | null;
  paused: null | { reason: 'host' | 'drop' | 'crash'; playerId?: string; resumeAt?: number };
  askedSpecific: boolean;
  notices: Record<string, Notice>;
  misses: (Miss & { round: number })[];
  seq: number;
}

export type PlayerAction =
  | { type: 'ready'; ready: boolean }
  | { type: 'rename'; name: string; badge: Badge }
  | { type: 'playNext' }
  | { type: 'answer'; text: string; verdictHint?: MatchResult }
  | { type: 'choose'; play: boolean }
  | { type: 'idea'; text: string }
  | { type: 'pickTwo'; ids: string[] }
  | { type: 'speedReady' }
  | { type: 'speedSkip' };

export type HostAction =
  | { type: 'openRoom' } | { type: 'everyoneHere' } | { type: 'shuffle' } | { type: 'start' }
  | { type: 'next' } | { type: 'pause' } | { type: 'resume' } | { type: 'skip' } | { type: 'undo' }
  | { type: 'end' } | { type: 'rematch' } | { type: 'newTeams' }
  | { type: 'remove'; id: string } | { type: 'rules'; rules: Rules };

export type Result = { ok: true } | { ok: false; error: string };
const ok: Result = { ok: true };
const no = (error: string): Result => ({ ok: false, error });

export interface EngineOptions {
  rng?: () => number;
  id?: () => string;
  rules?: Rules;
}

const other = (t: Team): Team => (t === 0 ? 1 : 0);
const LETTERS = 'BCDFGHJKLMNPQRSTVWXZ';

export class GameEngine {
  state: State;
  /** State before the last judged answer, for undo. */
  undoState: State | null = null;
  private rng: () => number;
  private makeId: () => string;

  constructor(public pack: Pack, options: EngineOptions = {}) {
    this.rng = options.rng ?? Math.random;
    this.makeId = options.id ?? (() => crypto.randomUUID());
    this.state = this.fresh(options.rules ?? DEFAULT_RULES);
  }

  private fresh(rules: Rules): State {
    return {
      phase: 'setup', room: Array.from({ length: 4 }, () => LETTERS[this.int(LETTERS.length)]).join(''),
      rules: structuredClone(rules), players: [], teams: [[], []], captains: [null, null], scores: [0, 0],
      round: 0, sudden: false, used: [], question: null, claimed: [], shown: [], fresh: null, bank: 0,
      strikes: 0, playing: null, cursor: [0, 0], activeId: null, faceoff: null, buzzes: [], buzzClose: null,
      lockouts: {}, ideas: [], verdict: null, then: null, result: null, speed: null, winner: null,
      timer: null, paused: null, askedSpecific: false, notices: {}, misses: [], seq: 0,
    };
  }

  restore(state: State, undo: State | null, now: number): void {
    this.state = state;
    this.undoState = undo;
    const s = this.state;
    for (const p of s.players) p.connected = false;
    // After a crash the game comes back at the same point, paused.
    if (!['setup', 'lobby', 'teams', 'gameOver', 'speedResult'].includes(s.phase)) {
      // Time left is unknown for the gap, so keep what remained at the last save.
      if (s.timer?.endsAt != null) s.timer = { ...s.timer, endsAt: null };
      s.paused = { reason: 'crash' };
      s.buzzes = [];
      s.buzzClose = null;
    }
  }

  private int(n: number) { return Math.floor(this.rng() * n); }
  private shuffle<T>(items: T[]): T[] {
    const a = [...items];
    for (let i = a.length - 1; i > 0; i--) {
      const j = this.int(i + 1);
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  }

  player(id: string | null | undefined) { return this.state.players.find((p) => p.id === id); }
  byToken(token: string) { return this.state.players.find((p) => p.token === token); }
  private name(id: string | null | undefined) { return this.player(id)?.name ?? ''; }

  // ---- joining and teams ----

  join(rawName: string, badge: Badge, watch: boolean, now: number): { ok: true; id: string; token: string } | { ok: false; error: string } {
    const s = this.state;
    if (s.phase === 'setup') return { ok: false, error: 'The room isn’t open yet.' };
    const name = String(rawName ?? '').replace(/\s+/g, ' ').trim().slice(0, MAX_NAME);
    if (!name && !watch) return { ok: false, error: 'Type a name first.' };
    if (name && this.nameTaken(name)) return { ok: false, error: `Someone is already called ${name}. Pick another name.` };
    if (!watch && s.players.filter((p) => !p.watching).length >= MAX_PLAYERS) {
      return { ok: false, error: 'The game is full. You can still watch.' };
    }
    const player: Player = {
      id: this.makeId(), token: this.makeId(), name: name || 'Watcher',
      badge: BADGES.includes(badge) ? badge : 'star', team: null, ready: false, watching: watch,
      connected: true, pending: !watch && s.phase !== 'lobby',
    };
    s.players.push(player);
    this.settle(now);
    return { ok: true, id: player.id, token: player.token };
  }

  private nameTaken(name: string, except?: string) {
    return this.state.players.some((p) => p.id !== except && !(p.watching && p.name === 'Watcher') &&
      p.name.toLowerCase() === name.toLowerCase());
  }

  private drawTeams() {
    const s = this.state;
    const active = this.shuffle(s.players.filter((p) => !p.watching));
    const start = this.int(2) as Team;
    s.teams = [[], []];
    active.forEach((p, i) => {
      const team = (i % 2 === 0 ? start : other(start));
      p.team = team;
      p.pending = false;
      s.teams[team].push(p.id);
    });
    s.captains = [0, 1].map((t) => s.teams[t][this.int(s.teams[t].length)] ?? null) as State['captains'];
  }

  private seatLatecomers() {
    const s = this.state;
    for (const p of s.players.filter((p) => p.pending && !p.watching)) {
      const [a, b] = s.teams.map((t) => t.length);
      const team = (a < b ? 0 : b < a ? 1 : this.int(2)) as Team;
      p.team = team;
      p.pending = false;
      s.teams[team].push(p.id);
      s.captains[team] ??= p.id;
    }
  }

  // ---- connections ----

  setConnected(id: string, connected: boolean, now: number): void {
    const p = this.player(id);
    if (!p) return;
    p.connected = connected;
    const paused = this.state.paused;
    if (connected && paused?.reason === 'drop' && paused.playerId === id) this.unpause(now);
    this.settle(now);
  }

  /** Who the game is waiting on. */
  private actors(): string[] {
    const s = this.state;
    switch (s.phase) {
      case 'buzzLocked': case 'buzzOpen': return s.faceoff ? [...s.faceoff.pair] : [];
      case 'faceoff': case 'turn': case 'playPass': case 'steal': case 'pickTwo': return s.activeId ? [s.activeId] : [];
      case 'speedReady': case 'speed': return s.speed ? [s.speed.players[s.speed.which]] : [];
      default: return [];
    }
  }

  private settle(now: number) {
    const s = this.state;
    if (s.paused) return;
    const gone = this.actors().find((id) => !this.player(id)?.connected);
    if (gone) {
      this.freeze(now);
      s.paused = { reason: 'drop', playerId: gone, resumeAt: now + TIMES.dropWait };
    }
  }

  private freeze(now: number) {
    const t = this.state.timer;
    if (t?.endsAt != null) this.state.timer = { total: t.total, remaining: Math.max(0, t.endsAt - now), endsAt: null };
    this.state.buzzes = [];
    this.state.buzzClose = null;
  }

  private unpause(now: number) {
    const t = this.state.timer;
    if (t && t.endsAt == null) t.endsAt = now + t.remaining;
    this.state.paused = null;
  }

  // ---- clock ----

  private setTimer(ms: number, now: number) {
    this.state.timer = { total: ms, remaining: ms, endsAt: now + ms };
  }

  private extendTimer(ms: number) {
    const t = this.state.timer;
    if (t?.endsAt != null) { t.endsAt += ms; t.total += ms; }
  }

  nextDeadline(): number | null {
    const s = this.state;
    if (s.paused) return s.paused.resumeAt ?? null;
    const times = [s.timer?.endsAt, s.buzzClose].filter((t): t is number => t != null);
    return times.length ? Math.min(...times) : null;
  }

  /** Applies everything that has come due. Returns true if anything changed. */
  tick(now: number): boolean {
    let changed = false;
    for (let i = 0; i < 20; i++) {
      const due = this.nextDeadline();
      if (due == null || due > now) break;
      changed = true;
      const s = this.state;
      if (s.paused) {
        const id = s.paused.playerId!;
        this.unpause(now);
        this.skip(id, now);
      } else if (s.buzzClose != null && s.buzzClose <= now) {
        this.resolveBuzz(now);
      } else {
        this.expire(now);
      }
      this.settle(now);
    }
    return changed;
  }

  private expire(now: number) {
    const s = this.state;
    s.timer = null;
    switch (s.phase) {
      case 'roundIntro': return this.toBuzzers(now);
      case 'buzzLocked':
        s.phase = 'buzzOpen';
        return this.setTimer(TIMES.open, now);
      case 'buzzOpen': return this.startFaceoff(s.faceoff!.pair[this.int(2)], now);
      case 'faceoff': case 'turn': case 'steal': return this.judge('', now);
      case 'playPass': return this.choose(true, now);
      case 'verdict': return this.afterVerdict(now);
      case 'roundResult': return this.afterRound(now);
      case 'speed': return this.endSpeedGo(now);
      default: return;
    }
  }

  // ---- host ----

  host(action: HostAction, now: number): Result {
    const result = this.hostAction(action, now);
    if (result.ok) this.settle(now);
    return result;
  }

  private hostAction(action: HostAction, now: number): Result {
    const s = this.state;
    switch (action.type) {
      case 'openRoom':
        if (s.phase !== 'setup') return no('The room is already open.');
        s.phase = 'lobby';
        return ok;
      case 'rules': {
        if (s.phase !== 'setup') return no('Rules can change before the room opens.');
        const r = action.rules;
        const whole = (n: unknown, min: number, max: number) => Number.isInteger(n) && (n as number) >= min && (n as number) <= max;
        if (!r || r.multipliers?.length !== 4 || r.speedSeconds?.length !== 2 ||
          !r.multipliers.every((n) => whole(n, 1, 10)) || !whole(r.playTo, 1, 2000) || !whole(r.strikes, 1, 5) ||
          !whole(r.answerSeconds, 5, 120) || !whole(r.stealSeconds, 5, 120) ||
          !r.speedSeconds.every((n) => whole(n, 10, 180)) || !whole(r.speedTarget, 1, 500)) {
          return no('Those rules aren’t valid.');
        }
        s.rules = structuredClone(r);
        return ok;
      }
      case 'remove': {
        if (s.phase !== 'lobby') return no('Players can only be removed in the lobby.');
        s.players = s.players.filter((p) => p.id !== action.id);
        return ok;
      }
      case 'everyoneHere':
      case 'shuffle': {
        if (action.type === 'everyoneHere' ? s.phase !== 'lobby' : s.phase !== 'teams') return no('Not now.');
        if (action.type === 'everyoneHere' && !this.canStart()) return no('At least two players, all ready, are needed.');
        this.drawTeams();
        s.phase = 'teams';
        return ok;
      }
      case 'start':
        if (s.phase !== 'teams') return no('Draw teams first.');
        this.resetGame();
        this.startRound(1, now);
        return ok;
      case 'rematch':
      case 'newTeams':
        if (s.phase !== 'gameOver') return no('The game isn’t over.');
        this.resetGame();
        if (action.type === 'newTeams') {
          this.drawTeams();
          s.phase = 'teams';
        } else {
          this.seatLatecomers();
          this.startRound(1, now);
        }
        return ok;
      case 'end':
        if (['setup', 'lobby'].includes(s.phase)) return no('There’s no game to end.');
        this.resetGame();
        s.teams = [[], []];
        s.captains = [null, null];
        for (const p of s.players) { p.team = null; p.ready = false; p.pending = false; }
        s.phase = 'lobby';
        return ok;
      case 'pause':
        if (s.paused && s.paused.reason !== 'drop') return no('Already paused.');
        if (['setup', 'lobby', 'teams', 'gameOver'].includes(s.phase)) return no('Nothing to pause.');
        this.freeze(now);
        s.paused = { reason: 'host' };
        return ok;
      case 'resume':
        if (!s.paused) return no('Not paused.');
        this.unpause(now);
        return ok;
      case 'skip': {
        const dropped = s.paused?.playerId;
        if (s.paused) this.unpause(now);
        this.skip(dropped ?? this.actors()[0], now);
        return ok;
      }
      case 'undo': return this.undo(now);
      case 'next':
        if (s.paused) return no('Resume first.');
        if (s.phase === 'roundResult') { this.afterRound(now); return ok; }
        if (s.phase === 'speedResult') { s.phase = 'gameOver'; return ok; }
        if (s.phase === 'speedReady') { this.startSpeedGo(now); return ok; }
        if (s.phase === 'pickTwo') {
          const [a, b] = this.shuffle(s.teams[s.winner!]);
          this.pickTwo([a, b], now);
          return ok;
        }
        return no('Nothing to skip to.');
    }
  }

  /** Moves past whoever is holding things up, with no strike. */
  private skip(id: string | undefined, now: number) {
    const s = this.state;
    const p = this.player(id);
    switch (s.phase) {
      case 'turn': return this.nextTurn(now);
      case 'faceoff': return this.judge('', now);
      case 'playPass': return this.choose(true, now);
      case 'steal': {
        const team = other(s.playing!);
        const next = s.teams[team].find((m) => m !== s.activeId && this.player(m)?.connected);
        if (next) { s.activeId = next; this.setTimer(Math.max(s.timer?.remaining ?? 0, TIMES.specific), now); return; }
        return this.endRound(s.playing!, false, now);
      }
      case 'buzzLocked': case 'buzzOpen': {
        const pair = s.faceoff!.pair;
        const slot = pair.indexOf(id!);
        if (p?.team != null && slot >= 0) {
          const next = s.teams[p.team].find((m) => m !== id && this.player(m)?.connected);
          if (next) { pair[slot] = next; return this.lockBuzzers(now); }
        }
        const present = pair.filter((m) => this.player(m)?.connected);
        return this.startFaceoff(present[this.int(present.length || 1)] ?? pair[this.int(2)], now);
      }
      case 'pickTwo': {
        const next = s.teams[s.winner!].find((m) => m !== s.activeId && this.player(m)?.connected);
        if (next) { s.activeId = next; return; }
        s.phase = 'gameOver';
        return;
      }
      case 'speedReady': return this.startSpeedGo(now);
      case 'speed': return this.endSpeedGo(now);
      case 'roundIntro': return this.toBuzzers(now);
      case 'verdict': return this.afterVerdict(now);
      case 'roundResult': return this.afterRound(now);
      default: return;
    }
  }

  private undo(now: number): Result {
    if (!this.undoState || ['speedReady', 'speed', 'speedResult'].includes(this.state.phase)) return no('Nothing to undo.');
    const current = this.state;
    const back = structuredClone(this.undoState);
    // People may have joined or reconnected since; keep them as they are now.
    back.players = current.players;
    for (const p of back.players) {
      if (p.pending || p.team != null || p.watching) continue;
      p.pending = true;
    }
    // Answers already revealed stay visible but can still be claimed.
    if (back.question?.id === current.question?.id) back.shown = back.shown.map((v, i) => v || current.shown[i]);
    back.seq = current.seq + 1;
    back.fresh = null;
    back.paused = null;
    back.misses = back.misses.filter((m) => current.misses.some((c) => c.id === m.id));
    this.state = back;
    this.undoState = null;
    // The player gets a fresh turn.
    if (back.timer) this.setTimer(back.timer.total, now);
    return ok;
  }

  canStart() {
    const playing = this.state.players.filter((p) => !p.watching);
    return playing.length >= 2 && playing.every((p) => p.ready);
  }

  private resetGame() {
    const s = this.state;
    Object.assign(s, {
      scores: [0, 0], round: 0, sudden: false, question: null, claimed: [], shown: [], bank: 0, strikes: 0,
      playing: null, cursor: [0, 0], activeId: null, faceoff: null, buzzes: [], buzzClose: null, ideas: [],
      verdict: null, then: null, result: null, speed: null, winner: null, timer: null, paused: null,
      notices: {}, misses: [], lockouts: {},
    } satisfies Partial<State>);
    this.undoState = null;
  }

  // ---- player ----

  act(id: string, action: PlayerAction, now: number): Result {
    const p = this.player(id);
    if (!p) return no('You’re not in this game.');
    const s = this.state;
    if (s.paused) return no('The game is paused.');
    const mine = s.activeId === id;
    let result: Result = ok;
    switch (action.type) {
      case 'ready':
        if (s.phase !== 'lobby' || p.watching) return no('Not now.');
        p.ready = !!action.ready;
        break;
      case 'rename': {
        if (s.phase !== 'lobby') return no('Names are locked once teams are drawn.');
        const name = String(action.name ?? '').replace(/\s+/g, ' ').trim().slice(0, MAX_NAME);
        if (!name) return no('Type a name first.');
        if (this.nameTaken(name, id)) return no(`Someone is already called ${name}. Pick another name.`);
        p.name = name;
        p.badge = BADGES.includes(action.badge) ? action.badge : p.badge;
        p.ready = false;
        break;
      }
      case 'playNext':
        if (!p.watching) return no('You’re already playing.');
        if (s.players.filter((x) => !x.watching).length >= MAX_PLAYERS) return no('The game is full.');
        if (p.name === 'Watcher') return no('Pick a name first.');
        p.watching = false;
        p.pending = s.phase !== 'lobby';
        break;
      case 'choose':
        if (s.phase !== 'playPass' || !mine) return no('It’s not your call.');
        this.choose(!!action.play, now);
        break;
      case 'answer': {
        const text = String(action.text ?? '').trim().slice(0, MAX_ANSWER);
        if (!text) return no('Type an answer first.');
        if (s.phase === 'speed') result = this.speedAnswer(id, text, now, action.verdictHint);
        else if (['faceoff', 'turn', 'steal'].includes(s.phase) && mine) this.judge(text, now, action.verdictHint);
        else return no('It’s not your turn.');
        break;
      }
      case 'idea': {
        const planning = s.playing != null && ['turn', 'verdict', 'steal'].includes(s.phase) && p.team === other(s.playing);
        if (!planning) return no('Not now.');
        const text = String(action.text ?? '').trim().slice(0, MAX_ANSWER);
        const key = clean(text);
        if (!key) return no('Type an idea first.');
        const existing = s.ideas.find((i) => clean(i.text) === key);
        if (existing) { if (!existing.votes.includes(id)) existing.votes.push(id); }
        else if (s.ideas.filter((i) => i.by === p.name).length >= 3) return no('Three ideas each.');
        else s.ideas.push({ text, votes: [id], by: p.name });
        break;
      }
      case 'pickTwo': {
        if (s.phase !== 'pickTwo' || !mine) return no('The captain picks.');
        const ids = [...new Set(action.ids)];
        if (ids.length !== 2 || !ids.every((x) => s.teams[s.winner!].includes(x))) return no('Pick two teammates.');
        this.pickTwo(ids as [string, string], now);
        break;
      }
      case 'speedReady':
        if (s.phase !== 'speedReady') return no('Not now.');
        // Player two confirms they can't hear before player one starts.
        if (id !== s.speed!.players[1]) return no('Not your button.');
        this.startSpeedGo(now);
        break;
      case 'speedSkip':
        if (s.phase !== 'speed' || id !== s.speed!.players[s.speed!.which]) return no('Not now.');
        this.speedAdvance(now);
        break;
    }
    if (result.ok) this.settle(now);
    return result;
  }

  /** A tap on the buzzer. delay is this phone's one-way connection delay. */
  buzz(id: string, now: number, delay: number): Result {
    const s = this.state;
    if (s.paused || !s.faceoff?.pair.includes(id)) return no('It’s not your buzzer.');
    if (s.phase === 'buzzLocked') {
      s.lockouts[id] = now + TIMES.lockout;
      return no('Too early.');
    }
    if (s.phase !== 'buzzOpen' || now < (s.lockouts[id] ?? 0)) return no('Buzzer locked.');
    if (s.buzzes.some((b) => b.id === id)) return ok;
    s.buzzes.push({ id, at: now - Math.min(Math.max(delay, 0), TIMES.buzzMaxDelay) });
    if (s.buzzClose == null) {
      s.buzzClose = now + TIMES.buzzWindow;
      // The window must be allowed to finish even if the 15 seconds run out.
      if (s.timer?.endsAt != null) s.timer.endsAt = Math.max(s.timer.endsAt, s.buzzClose + 1);
    }
    return ok;
  }

  private resolveBuzz(now: number) {
    const s = this.state;
    const best = Math.min(...s.buzzes.map((b) => b.at));
    const tied = s.buzzes.filter((b) => b.at - best <= TIMES.buzzTie);
    const winner = tied[this.int(tied.length)].id;
    s.buzzes = [];
    s.buzzClose = null;
    this.startFaceoff(winner, now);
  }

  // ---- rounds ----

  private takeQuestion(): Question {
    const s = this.state;
    let free = this.pack.questions.filter((q) => !s.used.includes(q.id));
    if (!free.length) {
      const inPlay = new Set([s.question?.id, ...(s.speed?.questions ?? [])]);
      s.used = [...inPlay].filter((x): x is string => !!x);
      free = this.pack.questions.filter((q) => !inPlay.has(q.id));
    }
    const q = free[this.int(free.length)];
    s.used.push(q.id);
    return structuredClone(q);
  }

  private startRound(round: number, now: number) {
    const s = this.state;
    this.seatLatecomers();
    s.round = round;
    this.loadQuestion();
    this.undoState = null;
    s.phase = 'roundIntro';
    this.setTimer(TIMES.intro, now);
  }

  private loadQuestion() {
    const s = this.state;
    s.question = this.takeQuestion();
    s.claimed = s.question.answers.map(() => null);
    s.shown = s.question.answers.map(() => false);
    Object.assign(s, { fresh: null, bank: 0, strikes: 0, playing: null, activeId: null, ideas: [], verdict: null, result: null, notices: {} });
    const turn = s.round - 1;
    const pair = s.teams.map((t) => t[turn % t.length]) as [string, string];
    s.faceoff = { pair, first: null, tries: [], alternate: false, winner: null };
  }

  private toBuzzers(now: number) { this.lockBuzzers(now); }

  private lockBuzzers(now: number) {
    const s = this.state;
    s.phase = 'buzzLocked';
    s.activeId = null;
    s.lockouts = {};
    s.buzzes = [];
    s.buzzClose = null;
    this.setTimer(TIMES.locked, now);
  }

  private startFaceoff(id: string, now: number) {
    const s = this.state;
    const team = this.player(id)!.team!;
    s.faceoff!.first = team;
    s.cursor[team] = s.teams[team].indexOf(id) + 1;
    s.cursor[other(team)] = s.teams[other(team)].indexOf(s.faceoff!.pair[other(team)]) + 1;
    this.faceoffTurn(id, now);
  }

  private faceoffTurn(id: string, now: number) {
    const s = this.state;
    s.phase = 'faceoff';
    s.activeId = id;
    s.askedSpecific = false;
    this.setTimer(TIMES.faceoff, now);
  }

  private nextMember(team: Team): string {
    const s = this.state;
    const members = s.teams[team];
    const id = members[s.cursor[team] % members.length];
    s.cursor[team] = (s.cursor[team] % members.length) + 1;
    return id;
  }

  /** Judges the active player's answer. Empty text means no answer in time. */
  private judge(text: string, now: number, hint?: MatchResult) {
    const s = this.state;
    const q = s.question!;
    const id = s.activeId!;
    const player = this.player(id)!;
    const team = player.team!;
    const context: Verdict['context'] = s.sudden ? 'sudden' : s.phase === 'faceoff' ? 'faceoff' : s.phase === 'steal' ? 'steal' : 'turn';

    let index: number | null = null;
    if (text) {
      let match = matchAnswer(text, q.answers);
      if (!match.hits.length && hint) match = hint;
      const free = match.hits.filter((i) => s.claimed[i] == null);
      if (match.hits.length && !free.length) {
        s.notices[id] = { kind: 'already', typed: text };
        return;
      }
      if (free.length > 1 && !s.askedSpecific) {
        s.askedSpecific = true;
        s.notices[id] = { kind: 'specific', typed: text };
        this.extendTimer(TIMES.specific);
        return;
      }
      index = free.length ? Math.min(...free) : null;
    }
    // In sudden death only the top answer counts.
    if (s.sudden && index !== 0) index = null;

    this.undoState = structuredClone(s);
    delete s.notices[id];
    const verdict: Verdict = {
      id: ++s.seq, kind: index == null ? 'strike' : 'correct', team, playerId: id, player: player.name,
      typed: text, strikes: s.strikes, context,
    };
    const multiplier = s.sudden ? 3 : s.rules.multipliers[s.round - 1];
    if (index != null) {
      const answer = q.answers[index];
      s.claimed[index] = team;
      s.shown[index] = true;
      s.fresh = index;
      verdict.answer = answer.text;
      verdict.added = answer.points * multiplier;
      // A stolen answer's own points aren't added to the bank.
      if (context !== 'steal' && context !== 'sudden') s.bank += verdict.added;
    } else {
      s.fresh = null;
      if (text) {
        s.misses.push({
          id: ++s.seq, round: s.round, questionId: q.id, question: q.text, player: player.name, text,
          answers: q.answers.map((a) => a.text), done: false,
        });
      }
    }

    if (context === 'sudden' || context === 'faceoff') {
      const f = s.faceoff!;
      if (context === 'sudden') {
        s.then = index === 0 ? 'suddenWon' : f.tries.length === 0 ? 'faceoffRival' : 'faceoffNext';
        f.tries.push(index);
      } else if (f.alternate) {
        f.tries.push(index);
        if (index != null) f.winner = team;
        s.then = index != null ? 'faceoffDone' : 'faceoffNext';
      } else {
        f.tries.push(index);
        if (f.tries.length === 1) {
          if (index === 0) { f.winner = team; s.then = 'faceoffDone'; }
          else s.then = 'faceoffRival';
        } else {
          const [a, b] = f.tries;
          if (a == null && b == null) { f.alternate = true; s.then = 'faceoffNext'; }
          else {
            // The higher answer (lower rank number) wins.
            f.winner = b != null && (a == null || b < a) ? team : other(team);
            s.then = 'faceoffDone';
          }
        }
      }
    } else if (context === 'turn') {
      if (index == null) verdict.strikes = ++s.strikes;
      if (s.claimed.every((c) => c != null)) s.then = 'roundResult';
      else s.then = s.strikes >= s.rules.strikes ? 'steal' : 'nextTurn';
    } else {
      s.then = 'roundResult';
    }
    s.verdict = verdict;
    s.phase = 'verdict';
    s.activeId = null;
    this.setTimer(TIMES.verdict, now);
  }

  private afterVerdict(now: number) {
    const s = this.state;
    const v = s.verdict!;
    s.fresh = null;
    switch (s.then) {
      case 'faceoffRival': {
        const rival = other(v.team);
        return this.faceoffTurn(s.faceoff!.pair[rival], now);
      }
      case 'faceoffNext': return this.faceoffTurn(this.nextMember(other(v.team)), now);
      case 'faceoffDone': {
        s.phase = 'playPass';
        s.verdict = null;
        s.activeId = this.captain(s.faceoff!.winner!);
        return this.setTimer(TIMES.playPass, now);
      }
      case 'nextTurn': return this.nextTurn(now);
      case 'steal': {
        const team = other(s.playing!);
        s.phase = 'steal';
        s.activeId = this.captain(team);
        s.askedSpecific = false;
        return this.setTimer(s.rules.stealSeconds * 1000, now);
      }
      case 'roundResult': {
        const stolen = v.context === 'steal' && v.kind === 'correct';
        return this.endRound(stolen ? v.team : s.playing!, stolen, now);
      }
      case 'suddenWon': {
        const points = s.question!.answers[0].points * 3;
        s.scores[v.team] += points;
        s.result = { team: v.team, points, stolen: false, answer: s.question!.answers[0].text };
        s.winner = v.team;
        return this.finishMatch();
      }
    }
  }

  private captain(team: Team): string {
    const s = this.state;
    const chosen = s.captains[team];
    if (chosen && this.player(chosen)?.connected) return chosen;
    return s.teams[team].find((id) => this.player(id)?.connected) ?? chosen ?? s.teams[team][0];
  }

  private choose(play: boolean, now: number) {
    const s = this.state;
    const winner = s.faceoff!.winner!;
    s.playing = play ? winner : other(winner);
    this.nextTurn(now);
  }

  private nextTurn(now: number) {
    const s = this.state;
    s.phase = 'turn';
    s.verdict = null;
    s.activeId = this.nextMember(s.playing!);
    s.askedSpecific = false;
    s.notices = {};
    this.setTimer(s.rules.answerSeconds * 1000, now);
  }

  private endRound(team: Team, stolen: boolean, now: number) {
    const s = this.state;
    s.scores[team] += s.bank;
    s.result = {
      team, points: s.bank, stolen,
      answer: stolen ? s.verdict?.answer : undefined, captain: stolen ? s.verdict?.player : undefined,
    };
    s.bank = 0;
    s.shown = s.shown.map(() => true);
    s.phase = 'roundResult';
    s.verdict = null;
    s.activeId = null;
    this.setTimer(TIMES.result, now);
  }

  private afterRound(now: number) {
    const s = this.state;
    if (s.round < ROUNDS) return this.startRound(s.round + 1, now);
    const [a, b] = s.scores;
    if (a !== b && Math.max(a, b) >= s.rules.playTo) {
      s.winner = a > b ? 0 : 1;
      return this.finishMatch();
    }
    this.seatLatecomers();
    s.sudden = true;
    s.round = ROUNDS + 1;
    this.loadQuestion();
    this.undoState = null;
    s.phase = 'roundIntro';
    this.setTimer(TIMES.intro, now);
  }

  // ---- Speed Round ----

  /** Offers the Speed Round, which a team of one skips. */
  private finishMatch() {
    const s = this.state;
    s.timer = null;
    s.verdict = null;
    if (s.teams[s.winner!].length < 2) { s.phase = 'gameOver'; s.activeId = null; return; }
    s.phase = 'pickTwo';
    s.activeId = this.captain(s.winner!);
  }

  private pickTwo(players: [string, string], _now: number) {
    const s = this.state;
    this.undoState = null;
    s.speed = null;
    const questions = Array.from({ length: SPEED_QUESTIONS }, () => this.takeQuestion().id);
    s.speed = {
      players, which: 0, questions,
      answers: [Array(SPEED_QUESTIONS).fill(null), Array(SPEED_QUESTIONS).fill(null)],
      current: 0, prompted: false,
    };
    s.phase = 'speedReady';
    s.activeId = null;
    s.timer = null;
  }

  private startSpeedGo(now: number) {
    const s = this.state;
    const speed = s.speed!;
    speed.current = 0;
    speed.prompted = false;
    s.phase = 'speed';
    s.notices = {};
    this.setTimer(s.rules.speedSeconds[speed.which] * 1000, now);
  }

  private speedAnswer(id: string, text: string, now: number, hint?: MatchResult): Result {
    const s = this.state;
    const speed = s.speed!;
    if (id !== speed.players[speed.which]) return no('It’s not your turn.');
    const i = speed.current;
    const q = this.pack.questions.find((x) => x.id === speed.questions[i])!;
    let match = matchAnswer(text, q.answers);
    if (!match.hits.length && hint) match = hint;
    if (speed.which === 1) {
      const first = speed.answers[0][i];
      const repeat = first && (clean(first.text) === clean(text) ||
        (first.index != null && match.hits.length === 1 && match.hits[0] === first.index));
      if (repeat) {
        s.notices[id] = { kind: 'duplicate', typed: text, by: this.name(speed.players[0]) };
        return ok;
      }
    }
    let hits = match.hits;
    if (speed.which === 1) hits = hits.filter((h) => h !== speed.answers[0][i]?.index);
    if (hits.length > 1 && !speed.prompted) {
      speed.prompted = true;
      s.notices[id] = { kind: 'specific', typed: text };
      this.extendTimer(TIMES.specific);
      return ok;
    }
    const index = hits.length ? Math.min(...hits) : null;
    speed.answers[speed.which][i] = { text, index, points: index == null ? 0 : q.answers[index].points };
    if (index == null) {
      s.misses.push({
        id: ++s.seq, round: s.round + 1, questionId: q.id, question: q.text, player: this.name(id), text,
        answers: q.answers.map((a) => a.text), done: false,
      });
    }
    this.speedAdvance(now);
    return ok;
  }

  private speedAdvance(now: number) {
    const s = this.state;
    const speed = s.speed!;
    const mine = speed.answers[speed.which];
    s.notices = {};
    speed.prompted = false;
    // Skipped questions come back if there's time.
    for (let step = 1; step <= SPEED_QUESTIONS; step++) {
      const i = (speed.current + step) % SPEED_QUESTIONS;
      if (!mine[i]) { speed.current = i; return; }
    }
    this.endSpeedGo(now);
  }

  private endSpeedGo(_now: number) {
    const s = this.state;
    s.notices = {};
    s.timer = null;
    if (s.speed!.which === 0) {
      s.speed!.which = 1;
      s.speed!.current = 0;
      s.phase = 'speedReady';
    } else {
      s.phase = 'speedResult';
    }
  }

  // ---- matching by meaning ----

  /** The question this player is answering right now, if any. */
  answering(id: string): Question | null {
    const s = this.state;
    if (s.speed && s.phase === 'speed') {
      if (s.speed.players[s.speed.which] !== id) return null;
      return this.pack.questions.find((q) => q.id === s.speed!.questions[s.speed!.current]) ?? null;
    }
    return ['faceoff', 'turn', 'steal'].includes(s.phase) && s.activeId === id ? s.question : null;
  }

  /** In the Speed Round one clock covers every question, so time spent judging is returned. */
  giveBackSpeedTime(ms: number) {
    if (this.state.phase === 'speed' && ms > 0) this.extendTimer(ms);
  }

  /** Changes whenever the game moves on, so a late judgement is never applied to a new turn. */
  turnKey(): string {
    const s = this.state;
    return [s.phase, s.activeId, s.question?.id, s.speed?.which, s.speed?.current, s.seq].join('|');
  }

  // ---- missed answers ----

  /** Misses from finished rounds only, so the list gives nothing away. */
  finishedMisses(): Miss[] {
    const s = this.state;
    const all = ['gameOver', 'speedResult', 'lobby'].includes(s.phase);
    return s.misses
      .filter((m) => all || m.round < s.round || (m.round === s.round && s.phase === 'roundResult'))
      .map(({ round: _round, ...m }) => m);
  }

  markMissAccepted(id: number) {
    const miss = this.state.misses.find((m) => m.id === id);
    if (miss) miss.done = true;
  }

  // ---- what each screen may see ----

  private publicPlayer(p: Player): PublicPlayer {
    return {
      id: p.id, name: p.name, badge: p.badge, team: p.team, ready: p.ready, watching: p.watching,
      connected: p.connected, captain: p.team != null && this.state.captains[p.team] === p.id,
    };
  }

  /** viewer is null for the TV, else a player id. Hidden answers never appear. */
  view(viewer: string | null, now: number): View {
    const s = this.state;
    const me = viewer ? this.player(viewer) : undefined;
    const inRound = s.question != null && !['setup', 'lobby', 'teams', 'pickTwo', 'speedReady', 'speed', 'speedResult', 'gameOver'].includes(s.phase);
    const timer = s.timer && {
      total: s.timer.total,
      remaining: s.timer.endsAt == null ? s.timer.remaining : Math.max(0, s.timer.endsAt - now),
      running: s.timer.endsAt != null,
    };
    const boardVisible = inRound && ['playPass', 'turn', 'verdict', 'steal', 'roundResult'].includes(s.phase);
    const order: string[] = [];
    if (s.playing != null && ['turn', 'verdict'].includes(s.phase)) {
      const members = s.teams[s.playing];
      const start = s.activeId ? members.indexOf(s.activeId) : s.cursor[s.playing];
      for (let i = 0; i < Math.min(3, members.length); i++) order.push(this.name(members[(start + i) % members.length]));
    }
    const seesIdeas = me?.team != null && s.playing != null && me.team === other(s.playing) && ['turn', 'verdict', 'steal'].includes(s.phase);
    return {
      phase: s.phase,
      room: s.room,
      rules: s.rules,
      paused: s.paused && {
        reason: s.paused.reason,
        player: s.paused.playerId ? this.name(s.paused.playerId) : undefined,
        turnSeconds: s.timer ? Math.ceil(s.timer.remaining / 1000) : undefined,
      },
      timer,
      round: s.round,
      sudden: s.sudden,
      multiplier: s.sudden ? 3 : s.rules.multipliers[Math.max(0, s.round - 1)],
      scores: s.scores,
      bank: s.bank,
      strikes: s.strikes,
      players: s.players.map((p) => this.publicPlayer(p)),
      question: inRound && s.phase !== 'roundIntro' ? s.question!.text : null,
      board: inRound && (boardVisible || s.phase === 'roundIntro' || s.sudden)
        ? s.question!.answers.slice(0, s.sudden ? 1 : undefined).map((a, i) => s.shown[i]
          ? { n: i + 1, text: a.text, points: a.points, by: s.claimed[i], fresh: s.fresh === i }
          : { n: i + 1 })
        : null,
      activeId: s.activeId,
      playing: s.playing,
      faceoff: s.faceoff && inRound ? { pair: s.faceoff.pair, first: s.faceoff.first } : null,
      order,
      verdict: s.phase === 'verdict' ? s.verdict : null,
      ideas: seesIdeas ? s.ideas.map((i) => ({ text: i.text, votes: i.votes.length, by: i.by })) : null,
      result: ['roundResult', 'pickTwo', 'gameOver'].includes(s.phase) ? s.result : null,
      speed: this.speedView(viewer),
      winner: s.winner,
      canUndo: !viewer && this.undoState != null,
      canStart: this.canStart(),
      misses: !viewer && ['speedResult', 'gameOver'].includes(s.phase) ? this.finishedMisses() : null,
      me: me ? { ...this.publicPlayer(me), notice: s.notices[me.id] ?? null, pending: me.pending } : null,
    };
  }

  private speedView(viewer: string | null): SpeedView | null {
    const s = this.state;
    const speed = s.speed;
    if (!speed || !['speedReady', 'speed', 'speedResult', 'gameOver'].includes(s.phase)) return null;
    const done = s.phase === 'speedResult' || s.phase === 'gameOver';
    const total = (i: number) => speed.answers[i].reduce((n, a) => n + (a?.points ?? 0), 0);
    const text = (id: string) => this.pack.questions.find((q) => q.id === id)?.text ?? '';
    const answering = s.phase === 'speed' && viewer === speed.players[speed.which];
    return {
      players: speed.players.map((id) => ({ id, name: this.name(id) })),
      which: speed.which,
      slots: speed.answers.map((row, p) => row.map((a, i) => {
        if (done) return { state: 'shown' as const, text: a?.text ?? '', points: a?.points ?? 0 };
        if (a) return { state: 'locked' as const };
        const now = s.phase === 'speed' && p === speed.which && i === speed.current;
        return { state: now ? 'now' as const : 'waiting' as const };
      })),
      answered: speed.answers[speed.which].filter(Boolean).length,
      firstTotal: done || speed.which === 1 ? total(0) : undefined,
      total: done ? total(0) + total(1) : undefined,
      // Only the person answering sees the question; everyone sees all at the end.
      questions: done ? speed.questions.map(text) : answering ? speed.questions.map((id, i) => (i === speed.current ? text(id) : '')) : undefined,
      target: s.rules.speedTarget,
    };
  }
}
