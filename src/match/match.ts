/**
 * Decides whether typed text means the same thing as an answer on the board.
 * Steps are tried in order and the first that finds a match wins:
 *   1 clean up, 2 same answer, 3 key phrase, 4 typo (and, if available, 5 meaning).
 * The never-count list and negation checks beat every step.
 */
import { SYNONYMS } from './synonyms.ts';

export interface MatchAnswer {
  text: string;
  key?: string[];
  accept?: string[];
  reject?: string[];
  /** Wordings shared with another answer on purpose: they ask for more detail. */
  shared?: string[];
}

export type MatchStep = 'same' | 'key' | 'typo' | 'phrase' | 'meaning' | 'llm';

export interface MatchResult {
  /** Indices of the answers that matched. More than one means "be more specific". */
  hits: number[];
  step?: MatchStep;
}

const STOP = new Set(['a', 'an', 'the', 'my', 'your', 'his', 'her', 'their', 'our', 'its', 'some']);
const NEGATIONS = new Set(['not', 'no', 'never', 'without', 'none', 'nothing', 'nobody', 'dont', 'cant', 'isnt', 'wont', 'doesnt', 'arent', 'didnt']);
const IRREGULAR: Record<string, string> = {
  people: 'person', men: 'man', women: 'woman', children: 'child', mice: 'mouse', feet: 'foot',
  teeth: 'tooth', geese: 'goose', leaves: 'leaf', knives: 'knife', shelves: 'shelf', loaves: 'loaf',
  halves: 'half', wolves: 'wolf', lives: 'life', potatoes: 'potato', tomatoes: 'tomato', shoes: 'shoe',
  movies: 'movie', cookies: 'cookie', brownies: 'brownie', pies: 'pie', ties: 'tie', selfies: 'selfie',
  smoothies: 'smoothie', headaches: 'headache', clothes: 'clothes', glasses: 'glasses', shoelaces: 'shoelace',
};

export function singular(w: string): string {
  if (Object.hasOwn(IRREGULAR, w)) return IRREGULAR[w];
  if (w.length <= 2) return w;
  if (w.endsWith('ies') && w.length > 4) return w.slice(0, -3) + 'y';
  if (/(ches|shes|sses|xes|zzes)$/.test(w)) return w.slice(0, -2);
  if (w.endsWith('s') && !/(ss|us|is)$/.test(w)) return w.slice(0, -1);
  return w;
}

/** Step 1: ignore capitals, punctuation, accents, plurals and small words. */
export function tokens(text: string): string[] {
  const words = text
    .normalize('NFD').replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/['’‘]/g, '')
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);
  const kept = words.filter((w) => !STOP.has(w));
  return (kept.length ? kept : words).map(singular);
}

export const clean = (text: string) => tokens(text).join(' ');

let synonymGroups: Map<string, string[]> | undefined;

/** Each answer's synonyms, leaving out any that belong to another answer on the board. */
function synonymsFor(answers: MatchAnswer[]): string[][] {
  synonymGroups ??= new Map(SYNONYMS.flatMap((line) => line.map((w) => [clean(w), line] as const)));
  const own = answers.map((a) => [a.text, ...a.text.split('/'), ...(a.accept ?? []), ...(a.shared ?? [])].map(clean));
  const extra = own.map((words) => words.flatMap((w) => synonymGroups!.get(w) ?? []));
  return extra.map((words, i) => words.filter((word) => {
    const c = clean(word);
    return !own.some((other, j) => j !== i && other.includes(c)) && !extra.some((other, j) => j !== i && other.map(clean).includes(c));
  }));
}

const negated = (t: string[]) => t.some((w) => NEGATIONS.has(w));
const sorted = (t: string[]) => [...t].sort().join(' ');

/** Word order and spaces do not matter. */
function sameWords(a: string[], b: string[]): boolean {
  return sorted(a) === sorted(b) || a.join('') === b.join('');
}

/** Damerau-Levenshtein distance (a swapped pair of letters counts once). */
export function distance(a: string, b: string): number {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array<number>(b.length).fill(0)]);
  for (let j = 0; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
      }
    }
  }
  return d[a.length][b.length];
}

/** One wrong letter in words of 5 to 7 letters, two in longer words, else exact. */
const allowed = (word: string) => (word.length >= 8 ? 2 : word.length >= 5 ? 1 : 0);
const near = (typed: string, word: string) =>
  typed === word || (!NEGATIONS.has(word) && distance(typed, word) <= allowed(word));

function typoWords(input: string[], target: string[]): boolean {
  if (input.length !== target.length) return false;
  const left = [...input];
  // Exact words pair up first so a fuzzy pair cannot steal them.
  const rest = target.filter((w) => {
    const i = left.indexOf(w);
    if (i < 0) return true;
    left.splice(i, 1);
    return false;
  });
  return rest.every((w) => {
    const i = left.findIndex((x) => near(x, w));
    if (i < 0) return false;
    left.splice(i, 1);
    return true;
  });
}

/** True when some run of input words, spaces ignored, is the phrase. */
function containsPhrase(input: string[], phrase: string[], fuzzy: boolean): boolean {
  const joined = phrase.join('');
  for (let i = 0; i < input.length; i++) {
    let run = '';
    for (let j = i; j < input.length && run.length <= joined.length + 2; j++) {
      run += input[j];
      if (run === joined) return true;
    }
    if (fuzzy && i + phrase.length <= input.length &&
      phrase.every((w, k) => near(input[i + k], w))) return true;
  }
  return false;
}

/** Words that rarely change what a phrase is about. */
const FILLER = new Set(['to', 'for', 'of', 'in', 'on', 'at', 'with', 'and', 'or', 'is', 'are', 'be', 'being', 'get', 'getting', 'go', 'going', 'goes', 'have', 'having', 'has', 'it', 'them', 'that', 'this', 'some', 'someone', 'something', 'very', 'really']);

/** "cooking", "cooked" and "cooks" are one word. */
function stem(w: string): string {
  const cut = w.length > 4 ? w.replace(/(ing|ed)$/, '') : w;
  return cut.replace(/([b-df-hj-np-tv-z])\1$/, '$1').replace(/(?<=..)e$/, '');
}

/** The words that carry a phrase's meaning. */
export const content = (t: string[]) => [...new Set(t.filter((w) => !FILLER.has(w)).map(stem))];

/** The same key words in any form or order; a longer phrase may add to two or more of them. */
function samePhrase(input: string[], target: string[]): boolean {
  const [small, large] = [content(input), content(target)].sort((a, b) => a.length - b.length);
  if (!small.length || (small.length < large.length && (small.length < 2 || small.length * 2 < large.length))) return false;
  return small.every((w) => large.includes(w));
}

export function matchAnswer(typed: string, answers: MatchAnswer[]): MatchResult {
  const input = tokens(typed);
  if (!input.length) return { hits: [] };

  const synonyms = synonymsFor(answers);
  const prepared = answers.map((a, i) => ({
    wordings: [a.text, ...(a.accept ?? []), ...(a.shared ?? []), ...synonyms[i]].map(tokens),
    keys: (a.key ?? []).map(tokens),
    banned: (a.reject ?? []).some((r) => sameWords(input, tokens(r))),
  }));

  const inputNegated = negated(input);
  const step = (test: (a: (typeof prepared)[number]) => boolean): number[] =>
    prepared.flatMap((a, i) => (!a.banned && test(a) ? [i] : []));

  // Step 2: same answer.
  let hits = step((a) => a.wordings.some((w) => negated(w) === inputNegated && sameWords(input, w)));
  if (hits.length) return { hits, step: 'same' };

  // Step 3: key phrase, wherever it appears.
  hits = step((a) => a.keys.some((k) => negated(k) === inputNegated && containsPhrase(input, k, false)));
  if (hits.length) return { hits, step: 'key' };

  // Step 4: typo. A correctly spelled word from another answer is never "a typo".
  const vocabulary = new Set(prepared.flatMap((a) => [...a.wordings, ...a.keys]).flat());
  const typo = (w: string[]) =>
    typoWords(input, w) && !input.some((x) => vocabulary.has(x) && !w.includes(x));
  hits = step((a) =>
    a.wordings.some((w) => negated(w) === inputNegated && typo(w)) ||
    a.keys.some((k) => negated(k) === inputNegated && containsPhrase(input, k, true)));
  if (hits.length) return { hits, step: 'typo' };

  // Step 4b: the same phrase said a little differently. Only when it points at one answer.
  hits = step((a) => a.wordings.some((w) => negated(w) === inputNegated && samePhrase(input, w)));
  if (hits.length === 1) return { hits, step: 'phrase' };

  return { hits: [] };
}

/** Answers that step 5 may consider: not banned, and agreeing on "not". */
export function meaningCandidates(typed: string, answers: MatchAnswer[]): number[] {
  const input = tokens(typed);
  return answers.flatMap((a, i) =>
    negated(tokens(a.text)) === negated(input) &&
    !(a.reject ?? []).some((r) => sameWords(input, tokens(r))) ? [i] : []);
}

/** "Pumpkin pie" is not "apple pie", however alike a model finds them. */
export function otherKind(typed: string, answer: string): boolean {
  const a = tokens(typed), b = tokens(answer);
  return a.length === 2 && b.length === 2 && a[1] === b[1] && a[0] !== b[0];
}
