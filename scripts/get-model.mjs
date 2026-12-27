// Downloads the small model used to match answers by meaning (about 23 MB, once).
// all-MiniLM-L6-v2 is Apache 2.0 licensed: https://huggingface.co/sentence-transformers/all-MiniLM-L6-v2
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

const BASE = 'https://huggingface.co/Xenova/all-MiniLM-L6-v2/resolve/751bff37182d3f1213fa05d7196b954e230abad9';
const FILES = [
  ['tokenizer.json', 'tokenizer.json', 'da0e79933b9ed51798a3ae27893d3c5fa4a201126cef75586296df9b4d2c62a0'],
  ['model.onnx', 'onnx/model_quantized.onnx', 'afdb6f1a0e45b715d0bb9b11772f032c399babd23bfc31fed1c170afc848bdb1'],
];
const dir = process.env.HIVE_MODEL ?? fileURLToPath(new URL('../models', import.meta.url));
const sha = (bytes) => createHash('sha256').update(bytes).digest('hex');

try {
  mkdirSync(dir, { recursive: true });
  for (const [name, remote, expected] of FILES) {
    const path = join(dir, name);
    if (existsSync(path) && sha(readFileSync(path)) === expected) continue;
    console.log(`Downloading ${name}…`);
    const response = await fetch(`${BASE}/${remote}`);
    if (!response.ok) throw new Error(`${response.status} for ${name}`);
    const bytes = Buffer.from(await response.arrayBuffer());
    if (sha(bytes) !== expected) throw new Error(`${name} does not match its checksum`);
    writeFileSync(`${path}.part`, bytes);
    renameSync(`${path}.part`, path);
  }
  console.log('Matching by meaning is ready.');
} catch (error) {
  console.warn(`Could not download the meaning model (${error.cause?.message ?? error.message}).`);
  console.warn('The game still works. Run "npm run get-model" later, with internet, to add it.');
  if (!process.argv.includes('--optional')) process.exitCode = 1;
}
