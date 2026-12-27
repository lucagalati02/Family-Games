import { render } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import './base.css';
import './editor.css';
import { checkPack, suggestWordings, QUESTIONS_NEEDED, type Answer, type Pack, type Question } from '../pack/rules.ts';

/** How many questions the side list shows at once; search narrows it. */
const SHOWN = 100;

/** Problems in one question, remembered until it changes, so big packs stay quick to edit. */
const checked = new WeakMap<Question, string[]>();
function questionProblems(q: Question): string[] {
  let found = checked.get(q);
  if (!found) checked.set(q, (found = checkPack({ name: '', questions: [q] }).filter((p) => !p.startsWith('A game needs'))));
  return found;
}

type Field = 'key' | 'accept' | 'reject' | 'shared';
const LABELS: Record<Field, string> = {
  key: 'Key phrases (count wherever they appear)',
  accept: 'Also accepted (the whole answer)',
  reject: 'Never counts',
  shared: 'Asks for more detail (shared with another answer)',
};

function App() {
  const [pack, setPack] = useState<Pack | null>(null);
  const [index, setIndex] = useState(0);
  const [saved, setSaved] = useState('');
  const [dirty, setDirty] = useState(false);
  const [search, setSearch] = useState('');
  useEffect(() => { void fetch('/api/pack').then((r) => r.json()).then(setPack); }, []);
  useEffect(() => {
    const warn = (e: Event) => { if (dirty) e.preventDefault(); };
    addEventListener('beforeunload', warn);
    return () => removeEventListener('beforeunload', warn);
  }, [dirty]);
  if (!pack) return <p>Loading…</p>;

  const edit = (change: (p: Pack) => void) => {
    // Copy only the question being edited.
    const next = { ...pack, questions: pack.questions.slice() };
    if (next.questions[index]) next.questions[index] = structuredClone(next.questions[index]);
    change(next);
    setPack(next);
    setDirty(true);
    setSaved('');
  };
  const q: Question | undefined = pack.questions[index];
  // The server checks the whole pack again when saving.
  const problems = pack.questions.flatMap(questionProblems).slice(0, 20);
  if (pack.questions.length < QUESTIONS_NEEDED) problems.push(`A game needs at least ${QUESTIONS_NEEDED} questions.`);
  const wanted = search.trim().toLowerCase();
  const matches = pack.questions.map((x, i) => [x, i] as const).filter(([x]) => x.text.toLowerCase().includes(wanted));
  const save = async () => {
    const response = await fetch('/api/pack', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(pack) });
    if (response.ok) { setDirty(false); setSaved('Saved. The game picks it up when the room next opens.'); }
    else setSaved('Not saved. Fix the problems first.');
  };

  return (
    <div class="editor">
      <nav>
        <h1>{pack.name}</h1>
        <input aria-label="Search questions" placeholder={`Search ${pack.questions.length} questions`} value={search} onInput={(e) => setSearch(e.currentTarget.value)} />
        {matches.slice(0, SHOWN).map(([x, i]) => <button key={x.id} class={i === index ? 'on' : ''} onClick={() => setIndex(i)}>{x.text || 'New question'}</button>)}
        {matches.length > SHOWN && <p>{matches.length - SHOWN} more. Search to find them.</p>}
        <button onClick={() => { edit((p) => p.questions.push({ id: `q-${Date.now().toString(36)}`, text: '', answers: [3, 2, 1].map((n) => ({ text: '', points: n })) })); setIndex(pack.questions.length); setSearch(''); }}>+ Add a question</button>
      </nav>
      <main>
        <div class="bar">
          <button class="save" disabled={!dirty || problems.length > 0} onClick={save}>Save pack</button>
          <span role="status">{saved || (dirty ? 'Unsaved changes' : '')}</span>
        </div>
        {problems.length > 0 && <ul class="problems">{problems.map((p) => <li>{p}</li>)}</ul>}
        {q && (
          <section key={q.id}>
            <label>Question<input value={q.text} onInput={(e) => edit((p) => { p.questions[index].text = e.currentTarget.value; })} /></label>
            {q.answers.map((a, i) => (
              <AnswerEditor answer={a} suggestions={suggestWordings(q, i)}
                change={(f) => edit((p) => f(p.questions[index].answers[i]))}
                remove={() => edit((p) => { p.questions[index].answers.splice(i, 1); })} />
            ))}
            <div class="bar">
              <button disabled={q.answers.length >= 8} onClick={() => edit((p) => { p.questions[index].answers.push({ text: '', points: 1 }); })}>+ Add an answer</button>
              <button onClick={() => { if (confirm('Delete this question?')) { edit((p) => { p.questions.splice(index, 1); }); setIndex(0); } }}>Delete question</button>
            </div>
          </section>
        )}
      </main>
    </div>
  );
}

function AnswerEditor({ answer, suggestions, change, remove }: {
  answer: Answer; suggestions: { kind: 'key' | 'accept'; word: string }[];
  change: (f: (a: Answer) => void) => void; remove: () => void;
}) {
  return (
    <fieldset>
      <div class="bar">
        <label class="grow">Answer<input value={answer.text} onInput={(e) => change((a) => { a.text = e.currentTarget.value; })} /></label>
        <label>Points<input type="number" min={1} value={answer.points} onInput={(e) => change((a) => { a.points = Number(e.currentTarget.value); })} /></label>
        <button onClick={remove}>Remove</button>
      </div>
      {(Object.keys(LABELS) as Field[]).map((field) => (
        <label>{LABELS[field]}
          <input value={(answer[field] ?? []).join(', ')} placeholder="Separate with commas"
            onChange={(e) => change((a) => {
              const list = e.currentTarget.value.split(',').map((s) => s.trim()).filter(Boolean);
              if (list.length) a[field] = list; else delete a[field];
            })} />
        </label>
      ))}
      <label class="check"><input type="checkbox" checked={!!answer.full} onChange={(e) => change((a) => { a.full = e.currentTarget.checked || undefined; })} /> Needs the full phrase</label>
      {suggestions.length > 0 && (
        <p class="suggestions">Suggested:
          {suggestions.map((s) => <button onClick={() => change((a) => { a[s.kind] = [...(a[s.kind] ?? []), s.word]; })}>+ {s.word} <small>{s.kind === 'key' ? 'key phrase' : 'accept'}</small></button>)}
        </p>
      )}
    </fieldset>
  );
}

render(<App />, document.getElementById('app')!);
