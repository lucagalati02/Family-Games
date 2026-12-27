import { copyFileSync, existsSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

const root = fileURLToPath(new URL('../..', import.meta.url));

/** The playable copy of the pack lives in data/, so edits never change the shipped sample. */
export function preparePaths() {
  const data = process.env.HIVE_DATA ?? join(root, 'data');
  mkdirSync(join(data, 'packs'), { recursive: true });
  const sample = join(data, 'packs', 'sample.json');
  if (!existsSync(sample)) copyFileSync(join(root, 'packs', 'sample.json'), sample);
  return { modelDir: process.env.HIVE_MODEL ?? join(root, 'models'), publicDir: join(root, 'public'), packPath: process.env.HIVE_PACK ?? sample, dbPath: join(data, 'game.sqlite') };
}
