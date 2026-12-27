/**
 * Turns the ProtoQA survey data (Family Feud surveys, about 100 people per question) into a
 * question pack. https://github.com/iesl/protoqa-data, CC BY 4.0.
 *
 *   git clone https://github.com/iesl/protoqa-data
 *   node --import tsx scripts/import-protoqa.ts protoqa-data
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { clean, tokens } from '../src/match/match.ts';
import { checkPack, type Answer, type Pack, type Question } from '../src/pack/rules.ts';

const source = process.argv[2];
if (!source) throw new Error('Usage: node --import tsx scripts/import-protoqa.ts <protoqa-data folder>');

/** Some strings were decoded with the wrong character set. */
const repair = (s: string) => (/[âÃ]/.test(s) ? Buffer.from(s, 'latin1').toString('utf8') : s).replace(/\s+/g, ' ').trim();
const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** "bread/yeast" and "(feral) cat" also count in their shorter forms. */
function variants(text: string): string[] {
  const out: string[] = [];
  if (text.includes('/')) out.push(...text.split('/'));
  if (text.includes('(')) out.push(text.replace(/\(.*?\)/g, ' '), text.replace(/[()]/g, ''));
  return out.map((v) => v.trim()).filter(Boolean);
}

interface Cluster { count: number; answers: string[] }

function convert(row: any, crowd: boolean): Question | null {
  const clusters = (Object.values(row.answers.clusters) as Cluster[])
    .filter((c) => c.count >= 1)
    .sort((a, b) => b.count - a.count);
  const answers: Answer[] = [];
  const taken = new Set<string>();
  for (const cluster of clusters) {
    if (answers.length === 8) break;
    // Crowd answers come grouped: show the one most people typed and accept the rest.
    const words = cluster.answers.map(repair).filter((w) => tokens(w).length);
    if (crowd) words.sort((a, b) => (row.answers.raw[b] ?? 0) - (row.answers.raw[a] ?? 0));
    const [first, ...others] = words;
    if (!first || taken.has(clean(first))) continue;
    const accept: string[] = [];
    for (const w of [...variants(first), ...others.flatMap((o) => [o, ...variants(o)])]) {
      if (tokens(w).length && !taken.has(clean(w)) && clean(w) !== clean(first) && !accept.some((a) => clean(a) === clean(w))) accept.push(w);
    }
    for (const w of [first, ...accept]) taken.add(clean(w));
    const shorter = accept.some((a) => tokens(a).length < tokens(first).length);
    answers.push({
      text: capital(first), points: Math.round(cluster.count),
      ...(accept.length ? { accept } : {}),
      ...(!shorter && tokens(first).length >= 2 ? { full: true } : {}),
    });
  }
  const text = capital(repair(row.question.original)).replace(/[\s.]+$/, '');
  return { id: row.metadata.id, text, answers };
}

const read = (file: string): any[] =>
  readFileSync(join(source, 'data', file), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));

const questions: Question[] = [];
const seen = new Set<string>();
const dropped: Record<string, number> = {};
// Crowd-collected questions first: they carry many wordings for each answer.
for (const [file, crowd] of [['dev/dev.crowdsourced.jsonl', true], ['dev/dev.scraped.jsonl', false], ['train/train.jsonl', false]] as const) {
  for (const row of read(file)) {
    const q = convert(row, crowd)!;
    const key = clean(q.text);
    // Ask the game's own checker about this one question.
    const problem = checkPack({ name: '', questions: [q] }).find((p) => !p.startsWith('A game needs'));
    const reason = seen.has(key) ? 'asked twice'
      : q.answers.length < 3 ? 'fewer than 3 answers'
      : problem?.includes('more than 100') ? 'points over 100'
      : problem ? 'other' : null;
    if (reason) { dropped[reason] = (dropped[reason] ?? 0) + 1; continue; }
    seen.add(key);
    questions.push(q);
  }
}

const pack: Pack = { name: 'Survey pack (ProtoQA)', questions };
const problems = checkPack(pack);
if (problems.length) throw new Error(problems.slice(0, 5).join('\n'));
const out = fileURLToPath(new URL('../packs/protoqa.json', import.meta.url));
writeFileSync(out, `{"name":${JSON.stringify(pack.name)},"questions":[\n${questions.map((q) => JSON.stringify(q)).join(',\n')}\n]}\n`);
console.log(`${questions.length} questions written. Left out:`, dropped);
