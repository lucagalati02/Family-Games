/**
 * Step 6: asks a small language model, running on this computer, which board answer the player
 * meant. It only hears what the other steps could not place, and it may answer "none".
 */
import { existsSync } from 'node:fs';
import { meaningCandidates, otherKind, type MatchResult } from './match.ts';
import type { MeaningQuestion } from './meaning.ts';

const RULES = `You are the fair, friendly host of a party guessing game. A player's guess counts for a board answer if a reasonable person would say they mean the same thing: a synonym, slang, a description of it, or a specific kind of it. It does not count if it is merely related, goes with it, or is a different kind of thing.`;

const ask = (question: string, answers: string[], guess: string) =>
  `Question: ${question}\nBoard:\n${answers.map((a, i) => `${i + 1}. ${a}`).join('\n')}\nGuess: ${guess}\n\n` +
  'Say in a few words what the guess means and which board answer, if any, it is the same as. Verdict is its number, or 0 for none.';

export type Judge = (typed: string, question: MeaningQuestion, signal?: AbortSignal) => Promise<MatchResult>;

/** Null when the model has not been downloaded or cannot run here. */
export async function loadJudge(file: string): Promise<Judge | null> {
  if (!existsSync(file)) return null;
  try {
    const { getLlama, LlamaChatSession, LlamaLogLevel, resolveChatWrapper } = await import('node-llama-cpp');
    const llama = await getLlama({ build: 'never', logLevel: LlamaLogLevel.error });
    const model = await llama.loadModel({ modelPath: file });
    const context = await model.createContext({ contextSize: 2048 });
    const session = new LlamaChatSession({
      contextSequence: context.getSequence(),
      // Qwen models otherwise "think" before answering, which is far too slow for a game.
      chatWrapper: resolveChatWrapper(model, { customWrapperSettings: { qwen: { thoughts: 'discourage' } } }),
    });
    let queue: Promise<unknown> = Promise.resolve();

    const judge: Judge = (typed, question, signal) => {
      // One at a time: they share the model's memory.
      const result = queue.then(async (): Promise<MatchResult> => {
        signal?.throwIfAborted();
        const answers = question.answers.map((a) => a.text);
        // Putting the meaning into words first makes the small model judge far better.
        const grammar = await llama.createGrammar({
          grammar: `root ::= "Guess means: " line "\\nVerdict: " [0-${answers.length}]\nline ::= [^\\n]{1,90}`,
        });
        session.setChatHistory([{ type: 'system', text: RULES }]);
        const reply = await session.prompt(ask(question.text, answers, typed), {
          grammar, signal, temperature: 0, maxTokens: 60,
        });
        const index = Number(reply.trim().at(-1)) - 1;
        // Deliberately a little generous: that is how the players like it.
        return meaningCandidates(typed, question.answers).includes(index) && !otherKind(typed, answers[index])
          ? { hits: [index], step: 'llm' } : { hits: [] };
      });
      queue = result.catch(() => {});
      return result;
    };
    await judge('warm up', { text: 'Name a colour', answers: [{ text: 'Red' }] });
    return judge;
  } catch (error) {
    console.warn(`The language model is off: ${(error as Error).message}`);
    return null;
  }
}
