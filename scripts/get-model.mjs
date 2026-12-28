// Downloads the small model used to match answers by meaning (about 23 MB, once).
// all-MiniLM-L6-v2 is Apache 2.0 licensed: https://huggingface.co/sentence-transformers/all-MiniLM-L6-v2
import { createHash } from 'node:crypto';
import { createWriteStream, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { pipeline } from 'node:stream/promises';

const BASE = 'https://huggingface.co/Xenova/all-MiniLM-L6-v2/resolve/751bff37182d3f1213fa05d7196b954e230abad9';
const FILES = [
  ['tokenizer.json', 'tokenizer.json', 'da0e79933b9ed51798a3ae27893d3c5fa4a201126cef75586296df9b4d2c62a0'],
  ['model.onnx', 'onnx/model_quantized.onnx', 'afdb6f1a0e45b715d0bb9b11772f032c399babd23bfc31fed1c170afc848bdb1'],
];
// The language model that judges what the other steps cannot place: Gemma 4 E2B (Apache 2.0, 3 GB).
const JUDGE = {
  url: 'https://huggingface.co/unsloth/gemma-4-E2B-it-GGUF/resolve/0314792d7f1f7e229411f620751375812bb9faf2/gemma-4-E2B-it-Q4_K_M.gguf',
  sha: '740185b21d22ceb83a11c3aa62ad5842ef32c70f6096d756bbee85a1e4ec34b8',
};
const dir = process.env.HIVE_MODEL ?? fileURLToPath(new URL('../models', import.meta.url));
const sha = (bytes) => createHash('sha256').update(bytes).digest('hex');

async function getJudge() {
  const path = process.env.HIVE_LLM ?? join(dir, 'judge.gguf');
  mkdirSync(dirname(path), { recursive: true });
  if (existsSync(path)) return console.log('The AI judge is already downloaded.');
  console.log('Downloading the AI judge, about 3 GB. This takes a while…');
  const response = await fetch(JUDGE.url);
  if (!response.ok) throw new Error(`${response.status} for the judge`);
  const hash = createHash('sha256');
  const total = Number(response.headers.get('content-length'));
  let done = 0, shown = 0;
  await pipeline(response.body, async function* (chunks) {
    for await (const chunk of chunks) {
      hash.update(chunk);
      done += chunk.length;
      if (total && done / total >= shown + 0.1) console.log(`${Math.round((shown += 0.1) * 100)}%`);
      yield chunk;
    }
  }, createWriteStream(`${path}.part`));
  if (hash.digest('hex') !== JUDGE.sha) throw new Error('the judge does not match its checksum');
  renameSync(`${path}.part`, path);
  console.log('The AI judge is ready. Restart the game to use it.');
}

if (process.argv.includes('--judge')) {
  await getJudge();
  process.exit(0);
}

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
