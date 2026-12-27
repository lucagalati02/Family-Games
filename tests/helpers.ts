import { fileURLToPath } from 'node:url';
import { GameEngine } from '../src/game/engine.ts';
import { loadPack } from '../src/pack/pack.ts';
import type { Team } from '../src/shared/types.ts';

export const packPath = fileURLToPath(new URL('../packs/sample.json', import.meta.url));

export function seeded(seed = 1) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Drives an engine with a fake clock. */
export class Table {
  now = 1_000_000;
  engine: GameEngine;
  constructor(seed = 1, players = 6) {
    let n = 0;
    this.engine = new GameEngine(loadPack(packPath), { rng: seeded(seed), id: () => `id${++n}` });
    this.host('openRoom');
    for (let i = 0; i < players; i++) this.join(`P${i + 1}`);
  }
  get s() { return this.engine.state; }
  join(name: string) {
    const r = this.engine.join(name, 'star', false, this.now);
    if (!r.ok) throw new Error(r.error);
    this.engine.act(r.id, { type: 'ready', ready: true }, this.now);
    return r.id;
  }
  host(type: 'openRoom' | 'everyoneHere' | 'shuffle' | 'start' | 'next' | 'pause' | 'resume' | 'skip' | 'undo' | 'end' | 'rematch' | 'newTeams') {
    const r = this.engine.host({ type }, this.now);
    if (!r.ok) throw new Error(`${type}: ${r.error}`);
  }
  pass(ms: number) {
    const end = this.now + ms;
    for (;;) {
      const due = this.engine.nextDeadline();
      if (due == null || due > end) break;
      this.now = Math.max(this.now, due);
      this.engine.tick(this.now);
    }
    this.now = end;
  }
  /** Lets timers run until the game reaches one of these phases. */
  until(...phases: string[]) {
    for (let i = 0; i < 200 && !phases.includes(this.s.phase); i++) {
      const due = this.engine.nextDeadline();
      if (due == null) break;
      this.now = due;
      this.engine.tick(this.now);
    }
    if (!phases.includes(this.s.phase)) throw new Error(`stuck in ${this.s.phase}, wanted ${phases}`);
  }
  start() { this.host('everyoneHere'); this.host('start'); }
  team(id: string) { return this.engine.player(id)!.team as Team; }
  say(text: string, id = this.s.activeId!) {
    const r = this.engine.act(id, { type: 'answer', text }, this.now);
    if (!r.ok) throw new Error(r.error);
  }
  answer(rank: number) { return this.s.question!.answers[rank].text; }
  buzz(id = this.s.faceoff!.pair[0]) {
    this.until('buzzOpen');
    this.engine.buzz(id, this.now, 0);
    this.pass(200);
  }
  /** Buzz, give the top answer, and choose to play. */
  winFaceoff() {
    this.until('buzzOpen');
    this.buzz();
    this.say(this.answer(0));
    this.until('playPass');
    this.engine.act(this.s.activeId!, { type: 'choose', play: true }, this.now);
    return this.s.playing!;
  }
  strikeOut() {
    for (let i = 0; i < 3; i++) {
      this.until('turn');
      this.say('zzzz');
    }
    this.until('steal');
  }
  /** The playing team finds every answer. */
  clearBoard() {
    while (this.s.phase !== 'roundResult') {
      this.until('turn', 'roundResult');
      if (this.s.phase === 'turn') this.say(this.answer(this.s.claimed.findIndex((c) => c == null)));
    }
  }
  playRound() { this.winFaceoff(); this.clearBoard(); }
}
