import { render, type ComponentChildren } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import { io } from 'socket.io-client';
import './base.css';
import './phone.css';
import type { PhoneState } from '../shared/protocol.ts';
import { BADGES, MAX_ANSWER, MAX_NAME, TEAM_NAMES, type Badge, type Team, type View } from '../shared/types.ts';
import { BadgeShape, Check, Crown, seconds, StrikeMark, Strikes, TeamShape, useRemaining, words } from './ui.tsx';

const TOKEN = 'hive-token';
const storage = {
  get: () => { try { return localStorage.getItem(TOKEN); } catch { return null; } },
  set: (v: string) => { try { localStorage.setItem(TOKEN, v); } catch { /* private mode */ } },
};
// Connects once the listeners are in place, so the first message isn't missed.
const socket = io({ auth: { role: 'phone', token: storage.get() }, autoConnect: false });

interface Reply { ok: boolean; error?: string; id?: string; token?: string }
/** Sends to the computer; fails with no reply in time. Answers get longer: the judge may think. */
function ask(event: 'act' | 'join' | 'buzz', data?: unknown): Promise<Reply> {
  const wait = (data as { type?: string } | undefined)?.type === 'answer' ? 15_000 : 3000;
  return new Promise((resolve) => {
    const done = (error: unknown, reply: Reply) => resolve(error ? { ok: false, error: 'No reply.' } : reply);
    if (data === undefined) socket.timeout(wait).emit(event, done);
    else socket.timeout(wait).emit(event, data, done);
  });
}
const act = (action: Record<string, unknown>) => ask('act', action);

socket.on('probe', (ack: () => void) => ack());

const codeFromPath = () => location.pathname.match(/^\/j\/([A-Za-z]{4})/)?.[1].toUpperCase() ?? '';

function App() {
  const [state, setState] = useState<PhoneState | null>(null);
  const [connected, setConnected] = useState(false);
  const [unreachable, setUnreachable] = useState(false);
  useEffect(() => {
    socket.on('state', setState);
    socket.on('connect', () => { setConnected(true); setUnreachable(false); });
    socket.on('disconnect', () => setConnected(false));
    const slow = setTimeout(() => { if (!socket.connected) setUnreachable(true); }, 7000);
    // A locked phone should be back the moment it wakes.
    const wake = () => { if (document.visibilityState === 'visible' && !socket.connected) socket.disconnect().connect(); };
    document.addEventListener('visibilitychange', wake);
    socket.connect();
    return () => { socket.off('state'); clearTimeout(slow); document.removeEventListener('visibilitychange', wake); };
  }, []);
  useBuzz(state?.view);

  if (!state) return unreachable ? <CantReach /> : <Frame><h1>Finding the game…</h1></Frame>;
  const view = state.view;
  if (!view?.me) return connected ? <Join open={state.open} /> : <CantReach />;
  return (
    <>
      <Screen view={view} />
      {!connected && <Reconnecting />}
    </>
  );
}

/** Android can vibrate; iPhones can't, so nothing relies on it. */
function useBuzz(view: View | null | undefined) {
  const last = useRef<View | null | undefined>(undefined);
  useEffect(() => {
    const was = last.current;
    last.current = view;
    const me = view?.me?.id;
    if (!me || !was || !navigator.vibrate) return;
    if (view.verdict && view.verdict.id !== was.verdict?.id && view.verdict.playerId === me) {
      navigator.vibrate(view.verdict.kind === 'correct' ? 80 : [60, 60, 60]);
    } else if (view.activeId === me && was.activeId !== me) navigator.vibrate(80);
    else if (view.phase !== was.phase && (view.phase === 'teams' || view.phase === 'roundResult')) navigator.vibrate(300);
  }, [view]);
}

// ---- frame ----

function Frame({ team, status, children, center }: { team?: Team | null; status?: ComponentChildren; children: ComponentChildren; center?: boolean }) {
  return (
    <div class={`phone ${team != null ? `filled team${team}` : ''}`}>
      {status}
      <main class={center ? 'center' : ''}>{children}</main>
    </div>
  );
}

function Status({ view }: { view: View }) {
  const ms = useRemaining(view.timer);
  const speed = view.phase === 'speed' || view.phase === 'speedReady' || view.phase === 'pickTwo';
  const timed = view.timer && ['buzzLocked', 'buzzOpen', 'faceoff', 'playPass', 'turn', 'steal', 'speed'].includes(view.phase);
  const time = timed && <span class="head time">{seconds(ms)}<small> sec</small></span>;
  if (speed) {
    const s = view.speed;
    return (
      <header class="status">
        <div class="row">
          <span><strong>Speed Round</strong><br />
            <span class="dim">{view.phase === 'speed' && s!.which === 0 ? `${s!.players[0].name} is answering` : s?.firstTotal != null ? `${s.firstTotal} of ${s.target}` : `Reach ${view.rules.speedTarget}`}</span></span>
          {time}
        </div>
      </header>
    );
  }
  return (
    <header class="status">
      <div class="row">
        <strong>{view.sudden ? 'Sudden death' : `Round ${view.round}`} <span class="dim">×{view.multiplier} points</span></strong>
        {time}
      </div>
      <div class="row second">
        {([0, 1] as Team[]).map((t) => <span class="inline"><TeamShape team={t} size={20} /><strong aria-label={`${TEAM_NAMES[t]} ${view.scores[t]}`}>{view.scores[t]}</strong></span>)}
        <span>Bank <strong>{view.bank}</strong></span>
        <Strikes count={view.strikes} of={view.rules.strikes} size={view.rules.strikes > 3 ? 17 : 22} />
      </div>
    </header>
  );
}

// ---- joining ----

function Join({ open }: { open: boolean }) {
  const [code, setCode] = useState(codeFromPath);
  const [typed, setTyped] = useState('');
  const [name, setName] = useState('');
  const [badge, setBadge] = useState<Badge>('star');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  if (!open) return <Frame><h1>The room isn’t open yet</h1><p>This page will move on as soon as the computer opens it.</p></Frame>;

  if (!code) {
    return (
      <Frame>
        <h1>What’s the code on the TV?</h1>
        <form class="stack grow" onSubmit={(e) => { e.preventDefault(); if (typed.length === 4) setCode(typed); }}>
          <label>Room code<input class="code" value={typed} maxLength={4} autocapitalize="characters" autocomplete="off"
            onInput={(e) => setTyped(e.currentTarget.value.toUpperCase())} /></label>
          <span class="grow" />
          <button class="primary" disabled={typed.length !== 4}>Next</button>
        </form>
      </Frame>
    );
  }

  const join = async (watch: boolean) => {
    if (busy) return;
    setBusy(true);
    const reply = await ask('join', { code, name, badge, watch });
    setBusy(false);
    if (!reply.ok) {
      setError(reply.error ?? '');
      if (reply.error?.includes('code')) { setCode(''); setTyped(''); }
      return;
    }
    storage.set(reply.token!);
    socket.auth = { role: 'phone', token: reply.token };
  };

  return (
    <Frame>
      <p class="dim">Room {code}</p>
      <h1>What should we call you?</h1>
      <form class="stack grow" onSubmit={(e) => { e.preventDefault(); if (name.trim()) void join(false); else setError('Type a name first.'); }}>
        <label>Your name<input value={name} maxLength={MAX_NAME} autocomplete="nickname" onInput={(e) => { setName(e.currentTarget.value); setError(''); }} /></label>
        <BadgePicker badge={badge} set={setBadge} />
        {error && <p class="notice" role="alert">{error}</p>}
        <span class="grow" />
        <button class="primary" disabled={busy}>Next</button>
        <button type="button" class="secondary" disabled={busy} onClick={() => join(true)}>Just watch</button>
      </form>
    </Frame>
  );
}

function BadgePicker({ badge, set }: { badge: Badge; set: (b: Badge) => void }) {
  return (
    <fieldset>
      <legend>Pick a badge</legend>
      <div class="badges">
        {BADGES.map((b) => (
          <button type="button" class={b === badge ? 'badge on' : 'badge'} aria-pressed={b === badge} onClick={() => set(b)}><BadgeShape badge={b} size={28} /></button>
        ))}
      </div>
    </fieldset>
  );
}

function CantReach() {
  return (
    <Frame>
      <h1>Can’t find the game</h1>
      <p>Your phone has to be on the same Wi-Fi as the computer.</p>
      <ol>
        <li>Turn off mobile data and any VPN.</li>
        <li>Leave the guest Wi-Fi if you’re on it.</li>
        <li>Scan the code on the TV again.</li>
      </ol>
      <span class="grow" />
      <button class="primary" onClick={() => location.reload()}>Try again</button>
    </Frame>
  );
}

function Reconnecting() {
  return (
    <div class="reconnecting" role="alert">
      <div class="card"><strong>Reconnecting</strong><br />You’re still in the game. Your seat is saved.</div>
      <span class="grow" />
      <p>The timer waits up to 10 seconds for you.</p>
      <button class="secondary" onClick={() => socket.disconnect().connect()}>Try now</button>
    </div>
  );
}

// ---- in the room ----

function Screen({ view }: { view: View }) {
  const me = view.me!;
  if (view.paused) return <Paused view={view} />;
  if (view.phase === 'lobby') return <LobbyScreen view={view} />;
  if (view.phase === 'setup') return <Join open={false} />;
  if (me.watching || (me.team == null && me.pending)) return <Spectator view={view} />;
  switch (view.phase) {
    case 'teams': return <YourTeam view={view} />;
    case 'roundIntro': case 'buzzLocked': case 'buzzOpen': return <BuzzScreens view={view} />;
    case 'faceoff': return <FaceoffScreens view={view} />;
    case 'playPass': return <PlayPass view={view} />;
    case 'turn': return <Turn view={view} />;
    case 'verdict': return <VerdictScreen view={view} />;
    case 'steal': return <Steal view={view} />;
    case 'roundResult': return <RoundResult view={view} />;
    case 'pickTwo': return <PickTwo view={view} />;
    case 'speedReady': return <SpeedReady view={view} />;
    case 'speed': return <SpeedScreens view={view} />;
    case 'speedResult': return <SpeedSummary view={view} />;
    case 'gameOver': return <GameOver view={view} />;
  }
}

const byId = (view: View, id: string | null | undefined) => view.players.find((p) => p.id === id);
const nameOf = (view: View, id: string | null | undefined) => byId(view, id)?.name ?? '';

function LobbyScreen({ view }: { view: View }) {
  const me = view.me!;
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(me.name);
  const [badge, setBadge] = useState(me.badge);
  const [error, setError] = useState('');
  const players = view.players.filter((p) => !p.watching);

  if (me.watching) return <Spectator view={view} />;
  if (editing) {
    return (
      <Frame>
        <h1>What should we call you?</h1>
        <form class="stack grow" onSubmit={async (e) => {
          e.preventDefault();
          const reply = await act({ type: 'rename', name, badge });
          reply.ok ? setEditing(false) : setError(reply.error ?? '');
        }}>
          <label>Your name<input value={name} maxLength={MAX_NAME} onInput={(e) => setName(e.currentTarget.value)} /></label>
          <BadgePicker badge={badge} set={setBadge} />
          {error && <p class="notice" role="alert">{error}</p>}
          <span class="grow" />
          <button class="primary">Save</button>
        </form>
      </Frame>
    );
  }
  if (!me.ready) {
    return (
      <Frame>
        <p class="dim">Room {view.room}</p>
        <h1>You’re in, {me.name}</h1>
        <p>Tap when you’re set to play. Keep this page open and your screen on.</p>
        <span class="grow" />
        <p class="card">Teams are drawn at random when everyone’s here.</p>
        <button class="primary" onClick={() => act({ type: 'ready', ready: true })}>I’m ready</button>
        <button class="secondary" onClick={() => { setName(me.name); setBadge(me.badge); setError(''); setEditing(true); }}>Change my name</button>
      </Frame>
    );
  }
  return (
    <Frame>
      <p class="dim">Room {view.room}</p>
      <h1>Ready. Look up at the TV</h1>
      <p>When everyone’s in, someone taps <strong>Everyone’s here</strong> on the computer. Then you’ll get your team.</p>
      <Rows rows={[['Players in', players.length], ['Ready', players.filter((p) => p.ready).length]]} />
      <span class="grow" />
      <p class="card">Lost the page later? Scan the code again and you’ll get your seat back.</p>
      <button class="secondary" onClick={() => act({ type: 'ready', ready: false })}>I’m not ready</button>
    </Frame>
  );
}

function Rows({ rows }: { rows: [ComponentChildren, ComponentChildren][] }) {
  return <dl class="rows">{rows.map(([a, b]) => <div><dt>{a}</dt><dd>{b}</dd></div>)}</dl>;
}

function YourTeam({ view }: { view: View }) {
  const me = view.me!;
  return (
    <Frame team={me.team}>
      <span class="grow" />
      <TeamShape team={me.team!} size={96} fill="#21142B" />
      <h1 class="large">{me.name}, you’re on Team {TEAM_NAMES[me.team!]}</h1>
      <Rows rows={view.players.filter((p) => p.team === me.team).map((p) => [p.name, p.id === me.id ? (p.captain ? 'You, captain' : 'You') : p.captain ? 'Captain' : ''])} />
      <span class="grow" />
      <p>Go sit with your team. Round 1 starts soon.</p>
    </Frame>
  );
}

function Question({ view, card }: { view: View; card?: boolean }) {
  return view.question ? <p class={card ? 'question card' : 'question'}>{view.question}</p> : null;
}

function BuzzScreens({ view }: { view: View }) {
  const me = view.me!;
  const pair = view.faceoff!.pair;
  const up = pair.includes(me.id);
  const [early, setEarly] = useState(false);
  const [pressed, setPressed] = useState(false);
  useEffect(() => { setPressed(false); }, [view.phase]);
  useEffect(() => {
    if (!early) return;
    const id = setTimeout(() => setEarly(false), 500);
    return () => clearTimeout(id);
  }, [early]);
  const status = <Status view={view} />;

  if (view.phase === 'roundIntro') {
    return (
      <Frame status={status} center>
        <TeamShape team={me.team!} size={72} />
        <h1>{up ? 'You’re at the buzzer' : `${nameOf(view, pair[0])} and ${nameOf(view, pair[1])} face off`}</h1>
        <p>{view.sudden ? 'Only the top answer counts. First to find it wins.' : `${words[view.board?.length ?? 0]} answers are hiding.`}</p>
      </Frame>
    );
  }
  if (!up) {
    return (
      <Frame status={status}>
        <p class="kicker"><TeamShape team={me.team!} size={20} /> {nameOf(view, pair[0])} and {nameOf(view, pair[1])} are at the buzzers</p>
        <Question view={view} />
        <span class="grow" />
        <p>Watch and get your own answers ready.</p>
      </Frame>
    );
  }
  if (view.phase === 'buzzLocked') {
    return (
      <Frame status={status}>
        <p class="kicker"><TeamShape team={me.team!} size={20} /> You’re at the buzzer, {me.name}</p>
        <Question view={view} />
        <button class="buzzer locked" onPointerDown={() => { setEarly(true); void ask('buzz'); }}>{early ? 'Too early!' : 'Wait for it'}</button>
        <p class="dim small">Tapping early locks you out for half a second.</p>
      </Frame>
    );
  }
  return (
    <Frame status={status} team={me.team}>
      <Question view={view} />
      <button class="buzzer" disabled={pressed}
        onPointerDown={async () => { setPressed(true); const r = await ask('buzz'); if (!r.ok) setPressed(false); }}
        onClick={async (e) => { if (e.detail === 0) await ask('buzz'); }}>{pressed ? 'Buzzed' : 'Buzz'}</button>
    </Frame>
  );
}

function AnswerForm({ label, button, initial, fill }: { label: string; button: string; initial?: string; fill?: { text: string; at: number } }) {
  const [text, setText] = useState(initial ?? '');
  const [state, setState] = useState<'ready' | 'sending' | 'retry'>('ready');
  const [error, setError] = useState('');
  useEffect(() => { if (fill) setText(fill.text); }, [fill?.at]);
  const send = async () => {
    if (!text.trim() || state === 'sending') return;
    setState('sending');
    const reply = await act({ type: 'answer', text });
    setState(reply.ok ? 'ready' : reply.error === 'No reply.' ? 'retry' : 'ready');
    setError(reply.ok || reply.error === 'No reply.' ? '' : reply.error ?? '');
  };
  return (
    <form class="stack" onSubmit={(e) => { e.preventDefault(); void send(); }}>
      <label>{label}<input value={text} placeholder="Type one answer" maxLength={MAX_ANSWER} autocomplete="off" autocapitalize="sentences" enterkeyhint="send"
        onInput={(e) => setText(e.currentTarget.value)} /></label>
      {error && <p class="notice" role="alert">{error}</p>}
      <button class={`dark ${text.trim() ? '' : 'empty'}`} disabled={!text.trim() || state === 'sending'}>
        {state === 'sending' ? 'Checking…' : state === 'retry' ? 'Try again' : button}
      </button>
    </form>
  );
}

function AnswerNotice({ view }: { view: View }) {
  const n = view.me!.notice;
  if (!n) return null;
  const message = n.kind === 'already' ? 'That one’s on the board. Try another.'
    : n.kind === 'specific' ? 'Can you be more specific?' : `${n.by} already said that. Try another.`;
  return <p class="notice" role="alert">{message}</p>;
}

function Found({ view }: { view: View }) {
  const found = view.board?.filter((c) => c.text).map((c) => c.text);
  if (!found?.length) return null;
  return <div class="card"><p class="dim small">Already on the board</p><p>{found.join(', ')}</p></div>;
}

function FaceoffScreens({ view }: { view: View }) {
  const me = view.me!;
  const active = byId(view, view.activeId)!;
  const status = <Status view={view} />;
  const { pair, first } = view.faceoff!;
  if (active.id === me.id) {
    const buzzedFirst = first === me.team && pair.includes(me.id);
    return (
      <Frame status={status} team={me.team}>
        <h1>{buzzedFirst ? `You’re first, ${me.name}!` : `Your try, ${me.name}`}</h1>
        <Question view={view} />
        <AnswerNotice view={view} />
        <AnswerForm key={active.id} label="Your answer" button="Send answer" />
        <p class="small">{view.sudden ? 'Only the top answer wins.' : buzzedFirst ? 'Find the top answer and your team wins the face-off.' : 'The higher answer wins the face-off.'}</p>
      </Frame>
    );
  }
  const rival = pair.includes(me.id) && me.team !== active.team;
  return (
    <Frame status={status}>
      <p class="kicker"><TeamShape team={me.team!} size={20} /> {rival ? `Stay ready, ${me.name}` : `${TEAM_NAMES[active.team!]} is answering`}</p>
      <h1>{first === active.team && pair.includes(active.id) ? `${active.name} buzzed first` : `${active.name} is answering`}</h1>
      {rival && <p>If {active.name} doesn’t find the top answer, you get a try.</p>}
      <span class="grow" />
      <Question view={view} card />
    </Frame>
  );
}

function PlayPass({ view }: { view: View }) {
  const me = view.me!;
  const captain = byId(view, view.activeId)!;
  const status = <Status view={view} />;
  if (captain.id !== me.id) {
    return (
      <Frame status={status}>
        <p class="kicker"><TeamShape team={captain.team!} size={20} /> {TEAM_NAMES[captain.team!]} was first</p>
        <h1>{captain.name} is deciding</h1>
        <p>Play the board, or pass it to the other team?</p>
        <span class="grow" />
        <Question view={view} card />
      </Frame>
    );
  }
  const rival = TEAM_NAMES[me.team === 0 ? 1 : 0];
  return (
    <Frame status={status} team={me.team}>
      <p class="kicker"><Crown size={20} /> Your call, captain</p>
      <h1>Play or pass?</h1>
      <button class="choice solid" onClick={() => act({ type: 'choose', play: true })}><span class="head">Play</span>{TEAM_NAMES[me.team!]} answers. {words[view.rules.strikes]} strikes and {rival} can steal.</button>
      <button class="choice" onClick={() => act({ type: 'choose', play: false })}><span class="head">Pass</span>{rival} answers. You get the chance to steal.</button>
      <span class="grow" />
      <p class="small">If time runs out, you’ll play.</p>
    </Frame>
  );
}

function Ideas({ view }: { view: View }) {
  const [text, setText] = useState('');
  const [error, setError] = useState('');
  return (
    <form class="stack" onSubmit={async (e) => {
      e.preventDefault();
      if (!text.trim()) return;
      const reply = await act({ type: 'idea', text });
      reply.ok ? (setText(''), setError('')) : setError(reply.error ?? '');
    }}>
      <label>{view.phase === 'steal' ? 'Your idea' : 'Add an idea'}<input value={text} placeholder="Type an idea" maxLength={MAX_ANSWER} autocomplete="off" onInput={(e) => setText(e.currentTarget.value)} /></label>
      {error && <p class="notice">{error}</p>}
      <button class={view.phase === 'steal' ? 'dark' : 'primary'}>{view.phase === 'steal' ? `Send to ${nameOf(view, view.activeId)}` : 'Add to the list'}</button>
    </form>
  );
}

function Turn({ view }: { view: View }) {
  const me = view.me!;
  const status = <Status view={view} />;
  const active = byId(view, view.activeId)!;
  if (active.id === me.id) {
    return (
      <Frame status={status} team={me.team}>
        <h1>Your turn, {me.name}</h1>
        <Question view={view} />
        <AnswerNotice view={view} />
        <AnswerForm key={`${active.id}-${view.strikes}-${view.bank}`} label="Your answer" button="Send answer" />
        <Found view={view} />
      </Frame>
    );
  }
  if (me.team === view.playing) {
    const place = view.order.indexOf(me.name);
    return (
      <Frame status={status}>
        <p class="kicker"><TeamShape team={me.team!} size={20} /> Your team is up</p>
        <h1>{active.name} is answering</h1>
        <p>No hints!{place === 1 ? ` You’re after ${active.name}, so start thinking.` : ''}</p>
        <Question view={view} card />
        <Found view={view} />
        <span class="grow" />
        <Rows rows={view.order.map((name, i) => [['Now', 'Next', 'Then'][i], name])} />
      </Frame>
    );
  }
  return (
    <Frame status={status}>
      <p class="kicker"><TeamShape team={me.team!} size={20} /> {TEAM_NAMES[view.playing!]} is playing</p>
      <h1>Plan your steal</h1>
      <p>{view.rules.strikes - view.strikes === 1 ? 'One more strike' : `${view.rules.strikes - view.strikes} more strikes`} and {TEAM_NAMES[me.team!]} gets a guess. Only your team sees this list.</p>
      <Question view={view} />
      <Ideas view={view} />
      <Rows rows={(view.ideas ?? []).map((i) => [i.text, i.by])} />
      <Found view={view} />
    </Frame>
  );
}

function VerdictScreen({ view }: { view: View }) {
  const me = view.me!;
  const v = view.verdict!;
  const status = <Status view={view} />;
  if (v.kind === 'correct') {
    const ours = me.team === v.team;
    return (
      <Frame status={status} team={ours ? me.team : null}>
        <span class="grow" />
        <div class="hex-check"><Check size={70} stroke={ours ? (me.team ? '#43D9C6' : '#FFB627') : '#FFF6E6'} /></div>
        <h1 class="large">On the board! {v.context !== 'steal' && `+${v.added}`}</h1>
        <p>{v.typed.toLowerCase() !== v.answer?.toLowerCase() ? <>“{v.typed}” counts as <strong>{v.answer}</strong>.</> : <><strong>{v.answer}</strong> was up there.</>}</p>
        <span class="grow" />
        <p>{v.context === 'turn' && view.order[0] ? `${view.order[0]} answers next.` : ''}</p>
      </Frame>
    );
  }
  return (
    <Frame status={status}>
      <span class="grow" />
      <StrikeMark on size={100} />
      <h1 class="large">Not on the board</h1>
      <p>{v.context !== 'turn' ? (v.typed ? `${v.player} said “${v.typed}”.` : `${v.player} ran out of time.`)
        : `That’s strike ${v.strikes} of ${view.rules.strikes}. ${v.strikes >= view.rules.strikes ? `${TEAM_NAMES[v.team === 0 ? 1 : 0]} can steal.` : v.strikes === view.rules.strikes - 1 ? `One more and ${TEAM_NAMES[v.team === 0 ? 1 : 0]} can steal.` : ''}`}</p>
      <span class="grow" />
      <p>{v.context === 'turn' && v.strikes < view.rules.strikes && view.order[0] ? `${view.order[0]} answers next.` : ''}</p>
    </Frame>
  );
}

function Steal({ view }: { view: View }) {
  const me = view.me!;
  const captain = byId(view, view.activeId)!;
  const status = <Status view={view} />;
  const [fill, setFill] = useState<{ text: string; at: number }>();
  if (captain.id === me.id) {
    return (
      <Frame status={status} team={me.team}>
        <p class="kicker"><Crown size={20} /> One answer, captain</p>
        <h1>Steal {view.bank} points</h1>
        <Question view={view} />
        <AnswerNotice view={view} />
        <AnswerForm label={`Team ${TEAM_NAMES[me.team!]}’s answer`} button="Lock in the steal" fill={fill} />
        {!!view.ideas?.length && (
          <div>
            <p class="small bold">Tap a teammate’s idea to use it</p>
            <div class="chips">{view.ideas.map((i) => <button class="chip" onClick={() => setFill({ text: i.text, at: Date.now() })}>{i.text}, {i.votes}</button>)}</div>
          </div>
        )}
        <Found view={view} />
      </Frame>
    );
  }
  if (me.team === captain.team) {
    return (
      <Frame status={status} team={me.team}>
        <h1>Help {captain.name} steal {view.bank}</h1>
        <Question view={view} />
        <Ideas view={view} />
        <Rows rows={(view.ideas ?? []).map((i) => [i.text, `${i.votes} ${i.votes === 1 ? 'vote' : 'votes'}`])} />
        <span class="grow" />
        <p class="small">Talk it over out loud too. {captain.name} sends the final answer.</p>
      </Frame>
    );
  }
  return (
    <Frame status={status}>
      <p class="kicker"><TeamShape team={me.team!} size={20} /> {words[view.rules.strikes]} {view.rules.strikes === 1 ? 'strike' : 'strikes'}</p>
      <h1>{TEAM_NAMES[captain.team!]} gets one guess</h1>
      <p>If they miss, {TEAM_NAMES[me.team!]} keeps the {view.bank} points.</p>
      <span class="grow" />
      <Question view={view} card />
      <Found view={view} />
    </Frame>
  );
}

function RoundResult({ view }: { view: View }) {
  const me = view.me!;
  const r = view.result!;
  return (
    <Frame status={<Status view={view} />} team={me.team === r.team ? me.team : null}>
      <span class="grow" />
      <TeamShape team={r.team} size={80} fill={me.team === r.team ? '#21142B' : undefined} />
      <h1 class="large">{TEAM_NAMES[r.team]} {r.stolen ? 'steals' : 'takes'} {r.points}!</h1>
      {r.stolen && <p>{r.captain}’s answer, <strong>{r.answer}</strong>, was on the board.</p>}
      <span class="grow" />
      <p>{view.sudden ? '' : view.round < 4 ? `Round ${view.round + 1} is next. Points count ×${view.rules.multipliers[view.round]}.` : 'That was the last round.'}</p>
    </Frame>
  );
}

function PickTwo({ view }: { view: View }) {
  const me = view.me!;
  const captain = byId(view, view.activeId);
  const [picked, setPicked] = useState<string[]>([]);
  const team = view.players.filter((p) => p.team === view.winner);
  if (captain?.id !== me.id) {
    return (
      <Frame status={<Status view={view} />} team={me.team === view.winner ? me.team : null} center>
        <h1>{TEAM_NAMES[view.winner!]} wins!</h1>
        <p>{captain?.name} is picking two players for the Speed Round.</p>
      </Frame>
    );
  }
  return (
    <Frame status={<Status view={view} />} team={me.team}>
      <h1>Pick two players</h1>
      <p>Each one answers the same five questions. Reach {view.rules.speedTarget} together to win.</p>
      {team.map((p) => {
        const i = picked.indexOf(p.id);
        return (
          <button class={`pick ${i >= 0 ? 'on' : ''}`} aria-pressed={i >= 0}
            onClick={() => setPicked(i >= 0 ? picked.filter((x) => x !== p.id) : [...picked, p.id].slice(-2))}>
            <span>{p.name}</span><small>{i >= 0 ? (i === 0 ? 'Goes first' : 'Goes second') : ''}</small>
          </button>
        );
      })}
      <span class="grow" />
      <button class="dark" disabled={picked.length !== 2} onClick={() => act({ type: 'pickTwo', ids: picked })}>Start the Speed Round</button>
    </Frame>
  );
}

function SpeedReady({ view }: { view: View }) {
  const me = view.me!;
  const s = view.speed!;
  const status = <Status view={view} />;
  const [first, second] = s.players;
  if (me.id === second.id) {
    return (
      <Frame status={status}>
        <h1>{s.which === 0 ? `Look away from the TV, ${me.name}` : `You’re up, ${me.name}`}</h1>
        <p>{s.which === 0 ? `${first.name} is going first. Step out of the room or cover your ears so you don’t hear their answers.` : 'Same five questions, 45 seconds. You can look at your phone now.'}</p>
        <span class="grow" />
        <p>{s.which === 0 ? 'We’ll tell you when it’s your go.' : ''}</p>
        <button class="primary" onClick={() => act({ type: 'speedReady' })}>{s.which === 0 ? 'I can’t see or hear' : 'Start my go'}</button>
      </Frame>
    );
  }
  return (
    <Frame status={status} center>
      <h1>{me.id === first.id && s.which === 0 ? `Get ready, ${me.name}` : s.which === 0 ? `${first.name} goes first` : `${second.name} is up next`}</h1>
      <p>{me.id === first.id && s.which === 0 ? `The clock starts when ${second.name} has looked away.` : 'Keep the answers to yourself!'}</p>
    </Frame>
  );
}

function SpeedScreens({ view }: { view: View }) {
  const me = view.me!;
  const s = view.speed!;
  const status = <Status view={view} />;
  const who = s.players[s.which];
  if (me.id === who.id) {
    const i = s.slots[s.which].findIndex((x) => x.state === 'now');
    return (
      <Frame status={status} team={me.team}>
        <p class="kicker">Question {i + 1} of {s.slots[0].length}</p>
        <h1 class="medium">{s.questions?.[i]}</h1>
        <AnswerNotice view={view} />
        <AnswerForm key={i} label="Your answer" button="Next question" />
        <button class="outlined" onClick={() => act({ type: 'speedSkip' })}>Skip for now</button>
        <p class="small">Skipped questions come back if there’s time.</p>
      </Frame>
    );
  }
  if (s.which === 0 && me.id === s.players[1].id) {
    return (
      <Frame status={status}>
        <h1>Look away from the TV, {me.name}</h1>
        <p>{who.name} is going first. Cover your ears so you don’t hear their answers.</p>
      </Frame>
    );
  }
  return (
    <Frame status={status}>
      <h1>{who.name} is answering</h1>
      <p>{s.which === 1 ? `${who.name} needs ${Math.max(0, s.target - s.firstTotal!)} more points. Keep ${s.players[0].name}’s answers to yourself!` : 'No helping!'}</p>
      <span class="grow" />
      <Rows rows={s.which === 1 ? [[s.players[0].name, s.firstTotal!], [who.name, `${s.answered} of 5 answered`]] : [[who.name, `${s.answered} of 5 answered`]]} />
    </Frame>
  );
}

function SpeedSummary({ view }: { view: View }) {
  const me = view.me!;
  const s = view.speed!;
  return (
    <Frame team={me.team === view.winner ? me.team : null} center>
      <h1 class="large">{s.total} points</h1>
      <p>{s.total! >= s.target ? 'The Speed Round is beaten!' : `${s.target} was the target. So close.`}</p>
    </Frame>
  );
}

function GameOver({ view }: { view: View }) {
  const me = view.me!;
  const won = me.team === view.winner;
  const s = view.speed;
  return (
    <Frame team={won ? me.team : null}>
      <p class="kicker"><TeamShape team={view.winner!} size={20} fill={won ? '#21142B' : undefined} /> Game over</p>
      <span class="grow" />
      <h1 class="huge">{won ? `You won, ${me.name}!` : `${TEAM_NAMES[view.winner!]} wins`}</h1>
      <p class="bold">Amber {view.scores[0]}, Teal {view.scores[1]}</p>
      {s && won && <p>{s.total! >= s.target ? `Your team also beat the Speed Round with ${s.total}.` : `Your team scored ${s.total} in the Speed Round.`}</p>}
      <span class="grow" />
      <p>Stay on this page for a rematch.</p>
    </Frame>
  );
}

function Paused({ view }: { view: View }) {
  const p = view.paused!;
  return (
    <Frame status={view.round ? <Status view={view} /> : undefined}>
      <span class="grow" />
      <div class="bars"><i /><i /></div>
      <h1 class="large">Paused</h1>
      <p>{p.reason === 'drop' ? `We’re waiting for ${p.player}’s phone. Nothing is lost.` : 'Nothing is lost.'}</p>
      <span class="grow" />
    </Frame>
  );
}

function Spectator({ view }: { view: View }) {
  const me = view.me!;
  const active = byId(view, view.activeId);
  const inRound = view.round > 0 && !['gameOver', 'speedReady', 'speed', 'speedResult', 'pickTwo'].includes(view.phase);
  const title = view.phase === 'lobby' || view.phase === 'teams' ? 'Waiting to start'
    : view.phase === 'gameOver' ? `${TEAM_NAMES[view.winner!]} wins`
    : view.phase.startsWith('speed') || view.phase === 'pickTwo' ? 'Speed Round'
    : active ? `${active.name} is answering for ${TEAM_NAMES[active.team!]}` : 'Watching the game';
  return (
    <Frame status={inRound ? <Status view={view} /> : undefined}>
      <p class="dim">{me.pending ? 'You’ll join a team at the next round' : 'You’re watching'}</p>
      <h1 class="medium">{title}</h1>
      <Question view={view} />
      {view.board && (
        <ul class="mini">
          {view.board.map((c) => <li class={c.text ? 'open' : ''}><span>{c.text ?? c.n}</span><span>{c.points ?? 'Hidden'}</span></li>)}
        </ul>
      )}
      {!inRound && <Rows rows={[['Amber', view.scores[0]], ['Teal', view.scores[1]]]} />}
      <span class="grow" />
      {me.watching && me.name !== 'Watcher' && <button class="secondary" onClick={() => act({ type: 'playNext' })}>{view.phase === 'lobby' ? 'Join the game' : 'Play from next round'}</button>}
    </Frame>
  );
}

render(<App />, document.getElementById('app')!);
