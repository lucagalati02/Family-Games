import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { matchAnswer, type MatchAnswer } from '../src/match/match.ts';
import { checkPack, loadPack, suggestWordings, QUESTIONS_NEEDED } from '../src/pack/pack.ts';
import { CORPUS } from './corpus.ts';

const pack = loadPack(fileURLToPath(new URL('../packs/sample.json', import.meta.url)));

test('every example in the PRD table', () => {
  const house: MatchAnswer[] = [{ text: 'Gingerbread house', key: ['gingerbread'], reject: ['house'] }];
  const one = (typed: string, a: MatchAnswer) => matchAnswer(typed, [a]).hits.length;
  assert.equal(one('gingerbread', house[0]), 1);
  assert.equal(matchAnswer('gingerbred', house).step, 'typo');
  assert.equal(one('gingerbread man', house[0]), 1);
  assert.equal(one('gingerbread man', { ...house[0], reject: ['gingerbread man'] }), 0);
  assert.equal(one('ginger bread', house[0]), 1);
  assert.equal(one('a big gingerbread house with candy', house[0]), 1);
  assert.equal(one('house', house[0]), 0);
  assert.equal(one('dog', { text: 'Hot dog', reject: ['dog'] }), 0);
  assert.equal(one('butter', { text: 'Peanut butter' }), 0);
  assert.equal(matchAnswer('pie', [{ text: 'Apple pie', shared: ['pie'] }, { text: 'Pumpkin pie', shared: ['pie'] }]).hits.length, 2);
  assert.equal(one('too much water', { text: 'Not enough water' }), 0);
  assert.equal(one('no sun', { text: 'Too much sun' }), 0);
});

test('short words must be exact; longer words allow typos', () => {
  assert.equal(matchAnswer('cot', [{ text: 'Cat' }]).hits.length, 0);
  assert.equal(matchAnswer('bandge', [{ text: 'Bandage' }]).hits.length, 1);
  assert.equal(matchAnswer('the', [{ text: 'The bath' }]).hits.length, 0);
});

test('M7: at least 95% of right answers count and at most 2% of wrong ones', () => {
  const misses: string[] = [], falseHits: string[] = [];
  let right = 0, wrong = 0;
  for (const [id, set] of Object.entries(CORPUS)) {
    const q = pack.questions.find((x) => x.id === id)!;
    for (const item of set.right.split('|')) {
      const [typed, n] = item.split('=');
      right++;
      const { hits } = matchAnswer(typed, q.answers);
      if (!(hits.length === 1 && hits[0] === Number(n) - 1)) misses.push(`${id}: "${typed}" -> [${hits}] wanted ${Number(n) - 1}`);
    }
    for (const typed of set.wrong.split('|')) {
      wrong++;
      if (matchAnswer(typed, q.answers).hits.length) falseHits.push(`${id}: "${typed}"`);
    }
  }
  console.log(`matching: ${right - misses.length}/${right} right counted, ${falseHits.length}/${wrong} wrong counted`);
  if (process.env.SHOW_MISSES) console.log(misses, falseHits);
  assert.ok(right + wrong >= 300, `only ${right + wrong} test answers`);
  assert.ok((right - misses.length) / right >= 0.95, misses.join('\n'));
  assert.ok(falseHits.length / wrong <= 0.02, falseHits.join('\n'));
});

test('M13: the sample pack is valid and large enough', () => {
  assert.deepEqual(checkPack(pack), []);
  assert.ok(pack.questions.length >= QUESTIONS_NEEDED);
});

test('pack checks report problems', () => {
  const bad = { name: 'x', questions: [{ id: 'a', text: 'q', answers: [
    { text: 'Apple pie', points: 60, key: ['pie'] }, { text: 'Pork pie', points: 70, key: ['pie'] }] }] };
  const problems = checkPack(bad).join(' ');
  for (const part of ['3 to 8', 'sorted', 'more than 100', 'belongs to both', 'at least']) assert.match(problems, new RegExp(part));
});

test('the editor suggests wordings that are not already there', () => {
  const q = { id: 'q', text: 't', answers: [{ text: 'Snowball fight', points: 10 }] };
  assert.ok(suggestWordings(q, 0).some((s) => s.word === 'snowball'));
});

test('everyday synonyms count, unless another answer on the board owns the word', () => {
  const trip = [{ text: 'Lodging' }, { text: 'Airfare' }, { text: 'Food' }];
  for (const typed of ['hotel', 'stay', 'Hotels', 'motel', 'accommodation']) assert.deepEqual(matchAnswer(typed, trip).hits, [0], typed);
  assert.deepEqual(matchAnswer('flight', trip).hits, [1]);
  assert.deepEqual(matchAnswer('home', [{ text: 'House' }, { text: 'Home' }]).hits, [1]);
  assert.deepEqual(matchAnswer('not a hotel', trip).hits, []);
});

test('a phrase said a little differently counts, a different thing does not', () => {
  const one = (typed: string, ...texts: string[]) => matchAnswer(typed, texts.map((text) => ({ text }))).hits;
  assert.deepEqual(one('taking the trash out', 'Take out trash', 'Wash dishes'), [0]);
  assert.deepEqual(one('brushing your teeth', 'Brush teeth', 'Shower'), [0]);
  assert.deepEqual(one('playing video games', 'Play games', 'Read'), [0]);
  assert.deepEqual(one('not enough sun', 'Not enough water'), []);
  assert.deepEqual(one('pumpkin pie', 'Apple pie'), []);
  assert.deepEqual(one('butter', 'Peanut butter'), []);
});
