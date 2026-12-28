/**
 * Step 5: matching by meaning, with a small sentence model that runs on this computer. Each
 * wording is compared with what was typed, both read in the light of the question. A match
 * counts only when the model is confident and clearly prefers one answer.
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { meaningCandidates, tokens, type MatchAnswer, type MatchResult } from './match.ts';
import { wordpiece } from './wordpiece.ts';

/** Chosen on tests/corpus.ts so that the step lets no extra wrong answer through. */
const MIN_SCORE = 0.87;
const MIN_LEAD = 0.1;
/** Second check, on the words alone: the question can blur two close answers together. */
const PLAIN_SCORE = 0.7;
const PLAIN_LEAD = 0.3;

export interface MeaningQuestion { text: string; answers: MatchAnswer[] }
export interface Meaning {
  match(typed: string, question: MeaningQuestion): Promise<MatchResult>;
  /** Works out the board's own wordings ahead of time, so judging is quick. */
  warm(question: MeaningQuestion): void;
}

const wordings = (a: MatchAnswer, prefix: string) =>
  [a.text, ...(a.accept ?? []), ...(a.key ?? [])].map((w) => prefix + w.toLowerCase());

/** "Pumpkin pie" is not "apple pie", however alike the model finds them. */
function otherKind(typed: string, answer: string): boolean {
  const a = tokens(typed), b = tokens(answer);
  return a.length === 2 && b.length === 2 && a[1] === b[1] && a[0] !== b[0];
}

/** Null when the model has not been downloaded or cannot run here. */
export async function loadMeaning(dir: string): Promise<Meaning | null> {
  if (!existsSync(join(dir, 'model.onnx'))) return null;
  try {
    const embed = await loadEmbedder(dir);
    await embed('warm up');
    return {
      async match(typed, question) {
        const clear = async (prefix: string, minScore: number, minLead: number) => {
          const value = await embed(prefix + typed.toLowerCase());
          const scores = await Promise.all(question.answers.map(async (answer) => {
            const all = await Promise.all(wordings(answer, prefix).map(embed));
            return Math.max(...all.map((other) => value.reduce((sum, x, i) => sum + x * other[i], 0)));
          }));
          const [best, second = 0] = [...scores].sort((a, b) => b - a);
          const index = scores.indexOf(best);
          return best >= minScore && best - second >= minLead &&
            meaningCandidates(typed, question.answers).includes(index) &&
            !otherKind(typed, question.answers[index].text) ? index : null;
        };
        const index = await clear(`${question.text}: `, MIN_SCORE, MIN_LEAD) ?? await clear('', PLAIN_SCORE, PLAIN_LEAD);
        return index == null ? { hits: [] } : { hits: [index], step: 'meaning' };
      },
      warm(question) {
        for (const prefix of [`${question.text}: `, '']) {
          for (const answer of question.answers) for (const w of wordings(answer, prefix)) void embed(w);
        }
      },
    };
  } catch (error) {
    console.warn(`Matching by meaning is off: ${(error as Error).message}`);
    return null;
  }
}

/** Turns short texts into unit vectors with a small sentence model running on this computer. */
async function loadEmbedder(dir: string): Promise<(text: string) => Promise<Float32Array>> {
  // Loaded only when needed, so a computer the runtime does not support can still play.
  const { InferenceSession, Tensor } = await import('onnxruntime-node');
  const { model } = JSON.parse(readFileSync(join(dir, 'tokenizer.json'), 'utf8'));
  const encode = wordpiece(model.vocab);
  const session = await InferenceSession.create(join(dir, 'model.onnx'), { intraOpNumThreads: 2 });
  const cache = new Map<string, Promise<Float32Array>>();

  const run = async (text: string) => {
    const ids = encode(text).slice(0, 64);
    const tensor = (values: number[]) => new Tensor('int64', BigInt64Array.from(values, BigInt), [1, values.length]);
    const out = await session.run({
      input_ids: tensor(ids),
      attention_mask: tensor(ids.map(() => 1)),
      token_type_ids: tensor(ids.map(() => 0)),
    });
    const hidden = out.last_hidden_state.data as Float32Array;
    const size = hidden.length / ids.length;
    const sum = new Float32Array(size);
    for (let i = 0; i < hidden.length; i++) sum[i % size] += hidden[i];
    const length = Math.hypot(...sum) || 1;
    return sum.map((x) => x / length);
  };

  return (text) => {
    let found = cache.get(text);
    if (!found) {
      if (cache.size > 2000) cache.clear();
      cache.set(text, (found = run(text)));
    }
    return found;
  };
}
