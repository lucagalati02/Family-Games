import { readFileSync, writeFileSync, renameSync } from 'node:fs';
import type { Pack } from './rules.ts';

export * from './rules.ts';

export function loadPack(path: string): Pack {
  return JSON.parse(readFileSync(path, 'utf8')) as Pack;
}

export function savePack(path: string, pack: Pack): void {
  writeFileSync(path + '.tmp', JSON.stringify(pack, null, 2) + '\n');
  renameSync(path + '.tmp', path);
}
