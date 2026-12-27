export type Team = 0 | 1;
export const TEAM_NAMES = ['Amber', 'Teal'] as const;
export type Badge = 'triangle' | 'square' | 'circle' | 'star';
export const BADGES: Badge[] = ['triangle', 'square', 'circle', 'star'];
export const MAX_PLAYERS = 16;
export const MAX_NAME = 14;
export const MAX_ANSWER = 40;

export interface Rules {
  multipliers: [number, number, number, number];
  playTo: number;
  strikes: number;
  answerSeconds: number;
  stealSeconds: number;
  speedSeconds: [number, number];
  speedTarget: number;
}
export const DEFAULT_RULES: Rules = {
  multipliers: [1, 1, 2, 3], playTo: 300, strikes: 3, answerSeconds: 20,
  stealSeconds: 30, speedSeconds: [35, 45], speedTarget: 200,
};

export type Phase =
  | 'setup' | 'lobby' | 'teams' | 'roundIntro' | 'buzzLocked' | 'buzzOpen' | 'faceoff'
  | 'playPass' | 'turn' | 'verdict' | 'steal' | 'roundResult'
  | 'pickTwo' | 'speedReady' | 'speed' | 'speedResult' | 'gameOver';

export interface PublicPlayer {
  id: string; name: string; badge: Badge; team: Team | null; captain: boolean;
  ready: boolean; watching: boolean; connected: boolean;
}
export interface Cell { n: number; text?: string; points?: number; by?: Team | null; fresh?: boolean }
export interface TimerView { remaining: number; total: number; running: boolean }
export interface Verdict {
  id: number;
  kind: 'correct' | 'strike';
  team: Team;
  playerId: string;
  player: string;
  /** What they typed; empty when time ran out. */
  typed: string;
  answer?: string;
  added?: number;
  strikes: number;
  context: 'faceoff' | 'turn' | 'steal' | 'sudden';
}
export interface Miss { id: number; questionId: string; question: string; player: string; text: string; answers: string[]; done: boolean }
export interface Notice { kind: 'specific' | 'already' | 'duplicate'; typed: string; by?: string }

export interface SpeedView {
  players: { id: string; name: string }[];
  which: 0 | 1;
  /** Per player, per question. Text and points appear only at the result. */
  slots: { state: 'waiting' | 'now' | 'locked' | 'shown'; text?: string; points?: number }[][];
  answered: number;
  /** Known once the first player has finished. */
  firstTotal?: number;
  total?: number;
  questions?: string[];
  target: number;
}

export interface View {
  phase: Phase;
  room: string;
  rules: Rules;
  paused: null | { reason: 'host' | 'drop' | 'crash'; player?: string; turnSeconds?: number };
  timer: TimerView | null;
  round: number;
  sudden: boolean;
  multiplier: number;
  scores: [number, number];
  bank: number;
  strikes: number;
  players: PublicPlayer[];
  question: string | null;
  board: Cell[] | null;
  /** Who is expected to act right now. */
  activeId: string | null;
  playing: Team | null;
  faceoff: { pair: [string, string]; first: Team | null } | null;
  order: string[];
  verdict: Verdict | null;
  /** Only ever sent to the team that wrote them. */
  ideas: { text: string; votes: number; by: string }[] | null;
  result: { team: Team; points: number; stolen: boolean; answer?: string; captain?: string } | null;
  speed: SpeedView | null;
  winner: Team | null;
  canUndo: boolean;
  canStart: boolean;
  misses: Miss[] | null;
  me: (PublicPlayer & { notice: Notice | null; pending: boolean }) | null;
}
