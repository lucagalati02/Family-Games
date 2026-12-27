import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { checkPack, loadPack } from '../src/pack/pack.ts';

test('the survey pack is valid', () => {
  const pack = loadPack(fileURLToPath(new URL('../packs/protoqa.json', import.meta.url)));
  assert.deepEqual(checkPack(pack), []);
  assert.ok(pack.questions.length > 8000);
});
