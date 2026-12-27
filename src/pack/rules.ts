import { clean, tokens, type MatchAnswer } from '../match/match.ts';

export interface Answer extends MatchAnswer {
  points: number;
  /** The whole phrase is needed: no shorter wording on purpose. */
  full?: boolean;
}
export interface Question { id: string; text: string; answers: Answer[] }
export interface Pack { name: string; samplePoints?: boolean; questions: Question[] }

export const ROUNDS = 4;
export const SPEED_QUESTIONS = 5;
/** Rounds, Speed Round and sudden death. */
export const QUESTIONS_NEEDED = ROUNDS + SPEED_QUESTIONS + 1;

/** Returns every problem found; an empty list means the pack is playable. */
export function checkPack(pack: Pack): string[] {
  const problems: string[] = [];
  if (!pack || !Array.isArray(pack.questions)) return ['The pack has no list of questions.'];
  const ids = new Set<string>();
  for (const q of pack.questions) {
    const where = `"${q.text || q.id}"`;
    if (!q.id || ids.has(q.id)) problems.push(`${where} needs a unique id.`);
    ids.add(q.id);
    if (!q.text?.trim()) problems.push(`${q.id} has no question text.`);
    const answers = q.answers ?? [];
    if (answers.length < 3 || answers.length > 8) problems.push(`${where} needs 3 to 8 answers, not ${answers.length}.`);
    if (answers.some((a, i) => i > 0 && a.points > answers[i - 1].points)) problems.push(`${where} answers must be sorted by points.`);
    if (answers.some((a) => !Number.isInteger(a.points) || a.points < 1)) problems.push(`${where} points must be whole numbers above 0.`);
    if (answers.reduce((n, a) => n + a.points, 0) > 100) problems.push(`${where} points total more than 100.`);
    const owner = new Map<string, string>();
    for (const a of answers) {
      const words = tokens(a.text ?? '');
      if (!words.length) { problems.push(`${where} has an empty answer.`); continue; }
      const shorter = [...(a.key ?? []), ...(a.accept ?? []), ...(a.shared ?? [])]
        .some((w) => tokens(w).length < words.length);
      if (words.length >= 2 && !shorter && !a.full) {
        problems.push(`${where}: "${a.text}" needs a key phrase or shorter wording, or mark it "full".`);
      }
      const mine = new Set([a.text, ...(a.key ?? []), ...(a.accept ?? [])].map(clean));
      for (const w of mine) {
        const other = owner.get(w);
        if (other) problems.push(`${where}: "${w}" belongs to both "${other}" and "${a.text}". List it under "shared" if it should ask for more detail.`);
        owner.set(w, a.text);
      }
    }
  }
  if (pack.questions.length < QUESTIONS_NEEDED) {
    problems.push(`A game needs at least ${QUESTIONS_NEEDED} questions; this pack has ${pack.questions.length}.`);
  }
  return problems;
}

const GENERIC = new Set(['enough', 'much', 'many', 'very', 'being', 'someone', 'something', 'with', 'from', 'that', 'this', 'your', 'goes', 'gets']);

/** Shorter or related wordings for a person to approve. */
export function suggestWordings(question: Question, index: number): { kind: 'key' | 'accept'; word: string }[] {
  const answer = question.answers[index];
  const taken = new Set(question.answers.flatMap((a) =>
    [a.text, ...(a.key ?? []), ...(a.accept ?? []), ...(a.reject ?? []), ...(a.shared ?? [])].map(clean)));
  const others = new Set(question.answers.flatMap((a, i) => (i === index ? [] : tokens(a.text))));
  const words = answer.text.split(/\s+/);
  const out: { kind: 'key' | 'accept'; word: string }[] = [];
  const add = (kind: 'key' | 'accept', word: string) => {
    const c = clean(word);
    if (c && !taken.has(c) && !out.some((o) => clean(o.word) === c)) out.push({ kind, word: word.toLowerCase() });
  };
  if (words.length > 1) {
    // Dropping "not" would turn the answer into its opposite, so offer "no ..." instead.
    if (words[0].toLowerCase() === 'not') add('accept', `no ${words.at(-1)}`);
    else {
      for (const w of words) {
        const [t] = tokens(w);
        if (t && t.length > 3 && !others.has(t) && !GENERIC.has(t)) add('accept', w);
      }
    }
  }
  return out;
}
