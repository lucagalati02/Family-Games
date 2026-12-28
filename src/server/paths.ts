import { copyFileSync, existsSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

const root = fileURLToPath(new URL('../..', import.meta.url));

/** The playable copy of the pack lives in data/, so edits never change the shipped sample. */
export function preparePaths() {
  const data = process.env.HIVE_DATA ?? join(root, 'data');
  mkdirSync(join(data, 'packs'), { recursive: true });
  for (const name of ['protoqa.json', 'sample.json']) {
    const copy = join(data, 'packs', name);
    if (!existsSync(copy)) copyFileSync(join(root, 'packs', name), copy);
  }
  return { llmFile: process.env.HIVE_LLM ?? join(root, 'models', 'judge.gguf'), modelDir: process.env.HIVE_MODEL ?? join(root, 'models'), publicDir: join(root, 'public'), packPath: process.env.HIVE_PACK ?? join(data, 'packs', 'protoqa.json'), dbPath: join(data, 'game.sqlite') };
}
