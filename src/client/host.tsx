import { render, type ComponentChildren } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import { io } from 'socket.io-client';
import './base.css';
import './host.css';
import type { HostState, HostInfo } from '../shared/protocol.ts';
import { TEAM_NAMES, type Cell, type PublicPlayer, type Rules, type Team, type View } from '../shared/types.ts';
import { Bee, BadgeShape, Check, Crown, list, seconds, StrikeMark, Strikes, TeamShape, useRemaining, words } from './ui.tsx';
import { muted, setMuted, sounds, unlockSound } from './sound.ts';

// Connects once the listeners are in place, so the first message isn't missed.
const socket = io({ auth: { role: 'host' }, autoConnect: false });
type Command = Record<string, unknown> & { type: string };
let showError: (message: string) => void = () => {};
function send(command: Command) {
  unlockSound();
  socket.emit('host', command, (r: { ok: boolean; error?: string }) => { if (!r.ok) showError(r.error ?? ''); });
}

function App() {
  const [state, setState] = useState<HostState | null>(null);
  const [online, setOnline] = useState(true);
  const [error, setError] = useState('');
  showError = setError;
  useEffect(() => {
    socket.on('state', setState);
    socket.on('connect', () => setOnline(true));
    socket.on('disconnect', () => setOnline(false));
    const unlock = () => unlockSound();
    addEventListener('pointerdown', unlock);
    socket.connect();
    return () => { socket.off(); removeEventListener('pointerdown', unlock); };
  }, []);
  useEffect(() => {
    if (!error) return;
    const id = setTimeout(() => setError(''), 5000);
    return () => clearTimeout(id);
  }, [error]);
  useSounds(state?.view);
  return (
    <Stage>
      {state ? <Screen view={state.view} host={state.host} /> : <div class="center"><Bee size={300} /></div>}
      {state && <Controls view={state.view} />}
      {(error || !online) && <div class="toast" role="alert">{online ? error : 'Lost the game program. Trying again…'}</div>}
    </Stage>
  );
}

/** The whole 1920 × 1080 frame, scaled to fit whatever screen it's on. */
function Stage({ children }: { children: ComponentChildren }) {
  const [scale, setScale] = useState(1);
  useEffect(() => {
    const fit = () => setScale(Math.min(innerWidth / 1920, innerHeight / 1080));
    fit();
    addEventListener('resize', fit);
    return () => removeEventListener('resize', fit);
  }, []);
  return <div class="stage" style={{ transform: `translate(-50%, -50%) scale(${scale})` }}>{children}</div>;
}

function useSounds(view: View | undefined) {
  const last = useRef<View | undefined>(undefined);
  useEffect(() => {
    const was = last.current;
    last.current = view;
    if (!view || !was) return;
    if (view.verdict && view.verdict.id !== was.verdict?.id) {
      const rank = view.board?.find((c) => c.fresh)?.n ?? 1;
      view.verdict.kind === 'correct' ? sounds.chime(rank) : sounds.strike();
    }
    if (view.phase !== was.phase) {
      if (view.phase === 'buzzOpen') sounds.click();
      if (view.phase === 'faceoff' && was.phase === 'buzzOpen') sounds.buzzed();
      if (view.phase === 'roundResult') {
        const opened = (view.board?.length ?? 0) - (was.board?.filter((c) => c.text).length ?? 0);
        for (let i = 0; i < opened; i++) sounds.tap(i * 0.4);
        sounds.bank();
      }
      if (view.phase === 'teams') view.players.forEach((_, i) => sounds.tap(i * 0.25));
    }
  }, [view]);
  const remaining = useRemaining(view?.timer);
  const second = seconds(remaining);
  useEffect(() => {
    if (view?.timer?.running && second > 0 && second <= 5 && ['faceoff', 'playPass', 'turn', 'steal', 'speed'].includes(view.phase)) sounds.tick();
  }, [second]);
}

function Controls({ view }: { view: View }) {
  const [visible, setVisible] = useState(false);
  const [, redraw] = useState(0);
  useEffect(() => {
    let id: ReturnType<typeof setTimeout>;
    const move = () => {
      setVisible(true);
      clearTimeout(id);
      id = setTimeout(() => setVisible(false), 3000);
    };
    addEventListener('mousemove', move);
    addEventListener('keydown', move);
    return () => { removeEventListener('mousemove', move); removeEventListener('keydown', move); clearTimeout(id); };
  }, []);
  if (['setup', 'lobby'].includes(view.phase)) return null;
  const inGame = !['teams', 'gameOver'].includes(view.phase);
  return (
    <div class={`controls ${visible ? 'show' : ''}`}>
      {inGame && !view.paused && <button onClick={() => send({ type: 'pause' })}>Pause</button>}
      {view.paused && <button onClick={() => send({ type: 'resume' })}>Resume</button>}
      {inGame && <button onClick={() => send({ type: 'skip' })}>Skip</button>}
      <button disabled={!view.canUndo} onClick={() => send({ type: 'undo' })}>Undo last answer</button>
      <button onClick={() => confirm('End this game and go back to the lobby?') && send({ type: 'end' })}>End game</button>
      <button onClick={() => { setMuted(!muted); redraw((n) => n + 1); }}>{muted ? 'Unmute' : 'Mute'}</button>
    </div>
  );
}

function Screen({ view, host }: { view: View; host: HostInfo }) {
  if (view.paused) return <Paused view={view} />;
  switch (view.phase) {
    case 'setup': return <Setup view={view} host={host} />;
    case 'lobby': return <Lobby view={view} host={host} />;
    case 'teams': return <Teams view={view} />;
    case 'roundIntro': return <RoundIntro view={view} />;
    case 'buzzLocked': case 'buzzOpen': case 'faceoff': return view.sudden ? <Sudden view={view} /> : <Faceoff view={view} />;
    case 'verdict': return view.sudden ? <Sudden view={view} /> : <Board view={view} />;
    case 'playPass': case 'turn': case 'steal': case 'roundResult': return <Board view={view} />;
    case 'pickTwo': return <PickTwo view={view} />;
    case 'speedReady': return <SpeedReady view={view} />;
    case 'speed': return <SpeedPlaying view={view} />;
    case 'speedResult': return <SpeedResult view={view} />;
    case 'gameOver': return <GameOver view={view} />;
  }
}

// ---- helpers ----

const byId = (view: View, id: string | null | undefined) => view.players.find((p) => p.id === id);
const nameOf = (view: View, id: string | null | undefined) => byId(view, id)?.name ?? '';
const members = (view: View, team: Team) => view.players.filter((p) => p.team === team);

function Header({ view, extra }: { view: View; extra?: [string, string] }) {
  const points = ['', 'Normal points', 'Double points', 'Triple points'][view.multiplier] ?? `×${view.multiplier} points`;
  const [a, b] = extra ?? (view.sudden ? ['Sudden death', 'Triple points'] : [`Round ${view.round} of 4`, points]);
  return (
    <div class="header">
      <span class="head">Hive Mind</span><span>{a}</span><span>{b}</span><span>Room {view.room}</span>
    </div>
  );
}

function Quinn({ children }: { children: ComponentChildren }) {
  return <p class="quinn" aria-live="polite"><strong>Quinn:</strong> {children}</p>;
}

function Hex({ view, size = 1, label }: { view: View; size?: number; label: string }) {
  const remaining = useRemaining(view.timer);
  const s = seconds(remaining);
  const total = view.timer?.total || 1;
  const urgent = s <= 5 && view.timer?.running;
  return (
    <div class={`hex-timer ${urgent ? 'urgent' : ''}`} style={{ zoom: size }}>
      <svg width="208" height="232" viewBox="0 0 208 232" role="img" aria-label={`${s} seconds left`}>
        <path d="M104 8 200 62V170L104 224 8 170V62Z" fill="none" stroke="#4B3659" stroke-width="14" />
        <path class="hex-left" d="M104 8 200 62V170L104 224 8 170V62Z" fill="none" stroke-width="14" pathLength="100" stroke-dasharray={`${(remaining / total) * 100} 100`} />
      </svg>
      <div><span class="head" key={urgent ? s : 'n'}>{s}</span><span>{label}</span></div>
    </div>
  );
}

function ScoreRow({ view, team, label, highlight }: { view: View; team: Team; label?: string; highlight?: boolean }) {
  return (
    <div class={`score team${team} ${highlight ? 'highlight' : ''}`}>
      <TeamShape team={team} size={44} />
      <span>{label ?? TEAM_NAMES[team]}</span>
      <span class="head" key={view.scores[team]}>{view.scores[team]}</span>
    </div>
  );
}

// ---- setup and joining ----

function Setup({ view, host }: { view: View; host: HostInfo }) {
  const [panel, setPanel] = useState<'' | 'help' | 'rules' | 'address' | 'pack'>('');
  const r = view.rules;
  const row = (good: boolean, title: string, detail: string, change?: () => void) => (
    <div class="check-row">
      <div class={`tick ${good ? '' : 'bad'}`}>{good ? <Check size={34} stroke="#21142B" /> : '!'}</div>
      <div class="grow"><div class="title">{title}</div><div class="detail">{detail}</div></div>
      {change && <button class="outline" onClick={change}>Change</button>}
    </div>
  );
  return (
    <div class="screen column spread">
      <div><div class="head brand">Hive Mind</div><h1 class="setup-title">Check the room, then open it</h1></div>
      <div class="setup-body">
        <div style={{ flex: 1.25 }}>
          {row(!!host.address,
            host.address ? (host.phoneSeen ? 'Phones can reach this computer' : 'Ready for phones to connect') : 'No network found',
            host.address ? `Using Wi-Fi address ${host.address}` : 'Join a Wi-Fi network, then phones can connect',
            () => setPanel('address'))}
          {row(true, 'Question pack is ready', `${host.pack.name}${host.pack.samplePoints ? ', with made-up points' : ''}`, () => setPanel('pack'))}
          {row(true, 'Smart matching is on', host.judge ? 'The AI judge is on: it understands most rewordings' : host.meaning
            ? '“Gingerbread” counts for “Gingerbread house”'
            : 'Typos and key words count. For matching by meaning too, run “npm run get-model”')}
          <p class="note">This computer runs the whole game and never shows a hidden answer, so whoever sets it up can play too.</p>
        </div>
        <div style={{ flex: 1 }}>
          <h2 class="rules-title">House rules</h2>
          {[
            ['Points per round', r.multipliers.map((m) => `×${m}`).join(', ')],
            ['Play to', r.playTo], ['Strikes', r.strikes], ['Time to answer', `${r.answerSeconds} seconds`],
            ['Time to steal', `${r.stealSeconds} seconds`], ['Speed Round', `${r.speedSeconds[0]} and ${r.speedSeconds[1]} seconds`],
          ].map(([k, v]) => <div class="rule"><span>{k}</span><strong>{v}</strong></div>)}
        </div>
      </div>
      <div class="actions">
        <button class="outline big" onClick={() => setPanel('help')}>Phones can’t connect?</button>
        <button class="outline big" onClick={() => setPanel('rules')}>Edit rules</button>
        <button class="amber big" onClick={() => send({ type: 'openRoom' })}>Open the room</button>
      </div>
      {panel === 'help' && (
        <Dialog title="If phones can’t connect" close={() => setPanel('')}>
          <ol>
            <li>Put every phone on the same Wi-Fi as this computer. Turn off mobile data and any VPN.</li>
            <li>Guest Wi-Fi often stops devices talking to each other. Use the main network.</li>
            <li>If your computer’s firewall asks, allow Node to accept incoming connections. On Windows, mark the network as private.</li>
            <li>Still stuck? Turn on a phone hotspot and connect this computer and every player to it.</li>
          </ol>
        </Dialog>
      )}
      {panel === 'address' && (
        <Dialog title="Which network are the phones on?" close={() => setPanel('')}>
          {host.addresses.length ? host.addresses.map((a) => (
            <button class={a.address === host.address ? 'amber big wide' : 'outline big wide'} onClick={() => { send({ type: 'address', address: a.address }); setPanel(''); }}>
              {a.address} ({a.name})
            </button>
          )) : <p>This computer isn’t on a network yet.</p>}
        </Dialog>
      )}
      {panel === 'pack' && (
        <Dialog title="Question pack" close={() => setPanel('')}>
          {host.pack.files.map((file) => (
            <button class={file === host.pack.file ? 'amber big wide' : 'outline big wide'} onClick={() => { send({ type: 'choosePack', file }); setPanel(''); }}>{file}</button>
          ))}
          <p class="note">To change wordings, run “npm run editor” on this computer. {host.pack.questions} questions in this pack.</p>
        </Dialog>
      )}
      {panel === 'rules' && <RulesDialog rules={r} close={() => setPanel('')} />}
    </div>
  );
}

function RulesDialog({ rules, close }: { rules: Rules; close: () => void }) {
  const [r, setR] = useState<Rules>(structuredClone(rules));
  const field = (label: string, value: number, set: (n: number, next: Rules) => void) => (
    <label class="field">{label}
      <input type="number" value={value} onInput={(e) => { const next = structuredClone(r); set(Number(e.currentTarget.value), next); setR(next); }} />
    </label>
  );
  return (
    <Dialog title="House rules" close={close}>
      <div class="fields">
        {r.multipliers.map((m, i) => field(`Round ${i + 1} points ×`, m, (n, x) => { x.multipliers[i] = n; }))}
        {field('Play to', r.playTo, (n, x) => { x.playTo = n; })}
        {field('Strikes', r.strikes, (n, x) => { x.strikes = n; })}
        {field('Seconds to answer', r.answerSeconds, (n, x) => { x.answerSeconds = n; })}
        {field('Seconds to steal', r.stealSeconds, (n, x) => { x.stealSeconds = n; })}
        {field('Speed Round, first player', r.speedSeconds[0], (n, x) => { x.speedSeconds[0] = n; })}
        {field('Speed Round, second player', r.speedSeconds[1], (n, x) => { x.speedSeconds[1] = n; })}
        {field('Speed Round target', r.speedTarget, (n, x) => { x.speedTarget = n; })}
      </div>
      <button class="amber big" onClick={() => { send({ type: 'rules', rules: r }); close(); }}>Save rules</button>
    </Dialog>
  );
}

function Dialog({ title, close, children }: { title: string; close: () => void; children: ComponentChildren }) {
  useEffect(() => {
    const key = (e: KeyboardEvent) => e.key === 'Escape' && close();
    addEventListener('keydown', key);
    return () => removeEventListener('keydown', key);
  }, []);
  return (
    <div class="shade">
      <div class="dialog" role="dialog" aria-label={title}>
        <h2>{title}</h2>
        {children}
        <button class="outline big" onClick={close}>Close</button>
      </div>
    </div>
  );
}

function Lobby({ view, host }: { view: View; host: HostInfo }) {
  const players = view.players.filter((p) => !p.watching);
  const watching = view.players.length - players.length;
  const waiting = players.filter((p) => !p.ready).map((p) => p.name);
  return (
    <div class="screen column spread">
      <div class="lobby-top">
        <div class="qr" role="img" aria-label={`QR code for ${host.joinUrl}`} dangerouslySetInnerHTML={{ __html: host.qr }} />
        <div>
          <h1 class="scan">Scan to play</h1>
          <p>Use the same Wi-Fi as this computer.<br />No camera? Go to <strong>{host.base}</strong> and type</p>
          <div class="code head">{view.room}</div>
        </div>
      </div>
      <div>
        <p class="count"><strong>{players.length === 1 ? '1 player is' : `${players.length} players are`} in.</strong> Teams get drawn at random once everyone’s here.
          {watching > 0 && ` ${watching} watching.`}</p>
        <div class="tiles">
          {players.map((p) => (
            <div class={`tile ${p.ready ? 'ready' : ''}`} key={p.id}>
              <BadgeShape badge={p.badge} size={36} />
              <span class="name">{p.name}</span>
              <span class="status">{p.ready ? <><Check size={32} /> Ready</> : p.connected ? 'Getting ready' : 'Phone away'}</span>
              <button class="remove" aria-label={`Remove ${p.name}`} title={`Remove ${p.name}`} onClick={() => send({ type: 'remove', id: p.id })}>×</button>
            </div>
          ))}
        </div>
      </div>
      <div class="actions between">
        <p>{players.length < 2 ? 'At least two players are needed.' : waiting.length ? `Waiting for ${list(waiting)} to tap ready.` : `All ${players.length} are ready. Is anyone still joining?`}</p>
        <button class={view.canStart ? 'amber big' : 'dashed big'} disabled={!view.canStart} onClick={() => send({ type: 'everyoneHere' })}>Everyone’s here</button>
      </div>
    </div>
  );
}

function Teams({ view }: { view: View }) {
  return (
    <div class="screen column spread">
      <h1 class="teams-title">Here are your teams</h1>
      <div class="teams" key={view.players.filter((p) => p.team === 0).map((p) => p.id).join()}>
        {([0, 1] as Team[]).map((team) => (
          <div class={`team-card team${team}`}>
            <h2><TeamShape team={team} size={52} fill="#21142B" /> Team {TEAM_NAMES[team]}</h2>
            {members(view, team).map((p, i) => (
              <div class="member" style={{ animationDelay: `${(i * 2 + team) * 250}ms` }}>
                <BadgeShape badge={p.badge} size={32} /> <strong>{p.name}</strong>
                {p.captain && <span class="captain"><Crown size={32} /> Captain</span>}
              </div>
            ))}
          </div>
        ))}
      </div>
      <div class="actions between">
        <Quinn>Find your team and sit together.</Quinn>
        <div class="actions">
          <button class="outline big" onClick={() => send({ type: 'shuffle' })}>Shuffle again</button>
          <button class="paper big" onClick={() => send({ type: 'start' })}>Start round 1</button>
        </div>
      </div>
    </div>
  );
}

// ---- rounds ----

function RoundIntro({ view }: { view: View }) {
  const [a, b] = view.faceoff!.pair;
  const n = view.board?.length ?? 0;
  return (
    <div class="screen column spread">
      <Header view={view} />
      <div class="intro">
        <Bee size={420} />
        <div>
          <h1>{view.sudden ? 'Sudden death' : `Round ${view.round}`}</h1>
          <p class="sub">{view.sudden ? 'Triple points. One answer is hiding.' : `${['', 'Normal', 'Double', 'Triple'][view.multiplier] ?? `×${view.multiplier}`} points. ${words[n]} answers are hiding.`}</p>
          <p class="buzzers">At the buzzers: <TeamShape team={0} size={44} /><strong>{nameOf(view, a)}</strong> and <TeamShape team={1} size={44} /><strong>{nameOf(view, b)}</strong></p>
        </div>
      </div>
      <div class="score-pair"><ScoreRow view={view} team={0} /><ScoreRow view={view} team={1} /></div>
    </div>
  );
}

function faceoffLine(view: View): string {
  if (view.phase === 'buzzLocked') return 'Read it first. Buzzers open when the count hits zero.';
  if (view.phase === 'buzzOpen') return 'First one in gets to answer.';
  const p = byId(view, view.activeId);
  return p && view.faceoff?.pair.includes(p.id) && view.faceoff.first === p.team
    ? `${p.name} got there first. The top answer wins it outright.`
    : `${p?.name}, your turn to try.`;
}

function Faceoff({ view }: { view: View }) {
  const answering = view.phase === 'faceoff';
  const active = byId(view, view.activeId);
  const panel = (team: Team) => {
    const up = answering && active?.team === team;
    const person = up ? active! : byId(view, view.faceoff!.pair[team])!;
    const status = view.phase === 'buzzLocked' ? 'Buzzer locked' : view.phase === 'buzzOpen' ? 'Buzzer open'
      : up ? (view.faceoff!.first === team && view.faceoff!.pair[team] === person.id ? 'Buzzed first. Typing an answer.' : 'Typing an answer.')
      : `Next up if ${active?.name} misses`;
    return (
      <div class={`panel team${team} ${up ? 'filled' : ''}`}>
        <div class="who"><TeamShape team={team} size={38} fill={up ? '#21142B' : undefined} /> Team {TEAM_NAMES[team]}</div>
        <div class="head name">{person.name}</div>
        <div>{status}</div>
      </div>
    );
  };
  return (
    <div class="screen column spread">
      <Header view={view} />
      <h1 class="big-question">{view.question}</h1>
      <div class="versus">
        {panel(0)}
        <div class="middle">
          {view.phase === 'buzzOpen' ? <div class="buzz-now head">Buzz<br />now</div> : <Hex view={view} label={answering ? 'seconds' : 'get set'} />}
        </div>
        {panel(1)}
      </div>
      <Quinn>{faceoffLine(view)}</Quinn>
    </div>
  );
}

function cellLayout(count: number) {
  const [w, h] = count >= 8 ? [240, 277] : count === 7 ? [278, 321] : count <= 3 ? [370, 427] : [312, 360];
  const top = count <= 3 ? count : Math.ceil(count / 2);
  const step = w + 12;
  const offset = count <= 3 ? 0 : step / 2;
  const width = Math.max(top * step - 12, count > 3 ? offset + (count - top) * step - 12 : 0);
  const left = (1122 - width) / 2;
  return Array.from({ length: count }, (_, i) => ({
    width: w,
    style: {
      width: `${w}px`, height: `${h}px`,
      left: `${left + (i < top ? i * step : offset + (i - top) * step)}px`,
      top: `${i < top ? (count <= 3 ? (642 - h) / 2 : 0) : h * 0.75 + 12}px`,
    },
  }));
}

function HexCell({ cell, place, delay }: { cell: Cell; place: ReturnType<typeof cellLayout>[number]; delay: number }) {
  const open = cell.text != null;
  const length = cell.text?.length ?? 0;
  const narrow = place.width < 300;
  const size = narrow ? (length > 24 ? 'tiny' : 'small') : length > 24 ? 'small' : '';
  return (
    <div class={`hexcell ${open ? 'open' : 'shut'} ${narrow ? 'narrow' : ''} ${cell.fresh && cell.by != null ? `fresh team${cell.by}` : ''}`}
      style={{ ...place.style, animationDelay: `${delay}ms` }}>
      <div>
        {open ? (
          <>
            <div class={`text ${size}`} style={{ width: `${place.width - 56}px` }}>{cell.text}</div>
            <div class="head pts">{cell.points}</div>
          </>
        ) : <div class="head rank">{cell.n}</div>}
      </div>
    </div>
  );
}

function AnswerBoard({ cells }: { cells: Cell[] }) {
  const layout = cellLayout(cells.length);
  // Answers already open stay still; missed ones open one at a time, lowest first.
  const seen = useRef(new Set<number>());
  const newly = cells.filter((c) => c.text && !seen.current.has(c.n)).map((c) => c.n).sort((a, b) => b - a);
  const delays = new Map(newly.map((n, i) => [n, i * 400]));
  useEffect(() => { for (const c of cells) c.text ? seen.current.add(c.n) : seen.current.delete(c.n); });
  return (
    <div class="board">
      {cells.map((c, i) => <HexCell key={`${c.n}-${c.text ?? ''}`} cell={c} place={layout[i]} delay={delays.get(c.n) ?? 0} />)}
    </div>
  );
}

function boardLine(view: View): string {
  const playing = view.playing ?? 0;
  const rival = TEAM_NAMES[playing === 0 ? 1 : 0];
  const active = nameOf(view, view.activeId);
  const v = view.verdict;
  switch (view.phase) {
    case 'playPass': return `Play the board yourselves, or make ${TEAM_NAMES[byId(view, view.activeId)?.team === 0 ? 1 : 0]} do it?`;
    case 'turn':
      return view.strikes === view.rules.strikes - 1 ? `${active}, one more miss and ${rival} can steal.` : `${active}, find one that’s still hiding.`;
    case 'steal': return `${rival}, talk it over. ${active} sends one answer for the team.`;
    case 'verdict':
      if (v?.kind === 'strike') return v.typed ? 'Not that one.' : `Time ran out for ${v.player}.`;
      return v && v.typed.toLowerCase() !== v.answer?.toLowerCase() ? `“${v.typed}” counts as ${v.answer}.` : `${v?.answer} is up there.`;
    case 'roundResult': {
      const r = view.result!;
      return r.stolen ? `“${r.answer}” was up there. ${TEAM_NAMES[r.team]} takes the bank.` : `${TEAM_NAMES[r.team]} banks ${r.points}.`;
    }
    default: return '';
  }
}

function Board({ view }: { view: View }) {
  const v = view.verdict;
  const active = byId(view, view.activeId);
  const r = view.result;
  let team: Team = view.playing ?? active?.team ?? 0;
  let title = ['', ''];
  if (view.phase === 'playPass') title = [`${TEAM_NAMES[team = active?.team ?? 0]} was first`, `${active?.name} decides`];
  if (view.phase === 'turn') title = [`Team ${TEAM_NAMES[team]}’s turn`, `${active?.name} answers`];
  if (view.phase === 'steal') title = [`${TEAM_NAMES[team = active?.team ?? 0]} can steal ${view.bank}`, `${active?.name} decides`];
  if (view.phase === 'verdict' && v) {
    team = v.team;
    title = v.kind === 'correct' ? ['On the board', `${v.player} adds ${v.context === 'steal' ? view.bank : v.added}`]
      : ['Not on the board', `${v.player} missed`];
    if (v.context === 'steal' && v.kind === 'correct') title = ['On the board', `${v.player} steals ${view.bank}`];
  }
  if (view.phase === 'roundResult' && r) {
    team = r.team;
    title = [r.stolen ? `${TEAM_NAMES[team]} stole the round` : `Round to ${TEAM_NAMES[team]}`, `+${r.points} for ${TEAM_NAMES[team]}`];
  }
  const stealing = view.phase === 'steal';
  const strikeOverlay = view.phase === 'verdict' && v?.kind === 'strike';
  const noStrikes = view.phase === 'playPass' || v?.context === 'faceoff';
  return (
    <div class="screen board-screen">
      <div class="left">
        <Header view={view} />
        <h1 class="question">{view.question}</h1>
        <AnswerBoard cells={view.board ?? []} />
        <Quinn>{boardLine(view)}</Quinn>
      </div>
      <div class="side">
        <div class={`turn-card team${team}`} key={title.join()}>
          <div><TeamShape team={team} size={38} fill="#21142B" /> {title[0]}</div>
          <div class="head">{title[1]}</div>
        </div>
        <div class="status-row">
          {view.phase === 'roundResult' ? (
            <p class="next-up">{view.sudden ? '' : view.round < 4 ? <>Next up: <strong>Round {view.round + 1}</strong><br />Points count ×{view.rules.multipliers[view.round]}</> : 'That was the last round.'}
              <br /><button class="outline" onClick={() => send({ type: 'next' })}>Next</button></p>
          ) : (
            <>
              {view.phase === 'verdict' && v?.kind === 'correct' ? <div class={`hex-check team${v.team}`}><Check size={96} stroke="#21142B" /></div>
                : <Hex view={view} label="seconds" />}
              <div class="status-text">
                {view.phase === 'playPass' ? <><strong>Play or pass?</strong><span>No choice means play</span></>
                  : <><Strikes count={view.strikes} of={view.rules.strikes} size={view.rules.strikes > 3 ? 50 : 84} />
                    <strong>{stealing ? `${TEAM_NAMES[view.playing!]} is out` : `${view.strikes} of ${view.rules.strikes} strikes`}</strong></>}
              </div>
            </>
          )}
        </div>
        <div class="bank"><span>Round bank</span><span class="head" key={view.bank}>{view.bank}</span></div>
        <div class="scores">
          <ScoreRow view={view} team={0} highlight={team === 0} />
          <ScoreRow view={view} team={1} highlight={team === 1} />
        </div>
      </div>
      {strikeOverlay && (
        <div class="strike-overlay" key={v!.id}>
          <div class="marks">
            {noStrikes ? <StrikeMark on size={220} /> : Array.from({ length: view.rules.strikes }, (_, i) => <StrikeMark on={i < v!.strikes} size={view.rules.strikes > 3 ? 150 : 220} />)}
          </div>
          <h1>Not on the board</h1>
          <p>{v!.typed ? `${v!.player} said “${v!.typed}”.` : `${v!.player} ran out of time.`}
            {!noStrikes && v!.context === 'turn' && ` That’s strike ${v!.strikes} of ${view.rules.strikes}.`}</p>
        </div>
      )}
    </div>
  );
}

function Sudden({ view }: { view: View }) {
  const [a, b] = view.faceoff!.pair;
  const v = view.verdict;
  const active = byId(view, view.activeId);
  const line = view.phase === 'buzzLocked' ? 'Buzzers open in a moment.' : view.phase === 'buzzOpen' ? 'Buzz now!'
    : view.phase === 'faceoff' ? `${active?.name} is answering.`
    : v?.kind === 'correct' ? `${v.player} found it!` : v?.typed ? `${v.player} said “${v.typed}”. Not the top one.` : `${v?.player} ran out of time.`;
  return (
    <div class="screen column spread">
      <Header view={view} />
      <div class="sudden">
        <div>
          <h1>{view.question}</h1>
          <p>Only the top answer counts. First to find it wins the game.</p>
          <p class="sudden-line" aria-live="polite"><strong>{line}</strong></p>
        </div>
        <div class="sudden-side">
          <AnswerBoard cells={view.board ?? []} />
          {view.phase !== 'buzzOpen' && view.phase !== 'verdict' && <Hex view={view} label="seconds" size={0.7} />}
        </div>
      </div>
      <div class="score-pair">
        <ScoreRow view={view} team={0} label={`Amber: ${active?.team === 0 ? active.name : nameOf(view, a)} at the buzzer`} />
        <ScoreRow view={view} team={1} label={`Teal: ${active?.team === 1 ? active.name : nameOf(view, b)} at the buzzer`} />
      </div>
    </div>
  );
}

function Paused({ view }: { view: View }) {
  const p = view.paused!;
  const text = p.reason === 'drop' ? `${p.player}’s phone dropped off. The turn is saved${p.turnSeconds ? `, with ${p.turnSeconds} seconds left` : ''}.`
    : p.reason === 'crash' ? 'The game is back where it was. Give everyone a moment to reconnect.'
    : 'Take your time. Nothing is lost.';
  return (
    <div class="screen column spread">
      <Header view={view} />
      <div class="paused">
        <div class="bars"><i /><i /></div>
        <div><h1>Paused</h1><p>{text}</p></div>
      </div>
      <div class="actions between">
        <p>Amber {view.scores[0]}, Teal {view.scores[1]}, bank {view.bank}</p>
        <div class="actions">
          <button class="outline big" onClick={() => confirm('End this game and go back to the lobby?') && send({ type: 'end' })}>End game</button>
          {view.canUndo && <button class="outline big" onClick={() => send({ type: 'undo' })}>Undo last answer</button>}
          <button class="outline big" onClick={() => send({ type: 'skip' })}>{p.player ? `Skip ${p.player}, no strike` : 'Skip turn, no strike'}</button>
          <button class="amber big" onClick={() => send({ type: 'resume' })}>Resume</button>
        </div>
      </div>
    </div>
  );
}

// ---- Speed Round and the end ----

const speedHeader = (view: View): [string, string] => ['Speed Round', `Reach ${view.rules.speedTarget} together`];

function PickTwo({ view }: { view: View }) {
  return (
    <div class="screen column spread">
      <Header view={view} extra={speedHeader(view)} />
      <div class="intro">
        <Bee size={360} />
        <div>
          <h1 class="smaller">{TEAM_NAMES[view.winner!]} wins!</h1>
          <p class="sub">{nameOf(view, view.activeId)}, pick two teammates for the Speed Round.</p>
        </div>
      </div>
      <div class="actions between">
        <div class="score-pair grow"><ScoreRow view={view} team={0} /><ScoreRow view={view} team={1} /></div>
        <button class="outline big" onClick={() => send({ type: 'next' })}>Pick for them</button>
      </div>
    </div>
  );
}

function SpeedReady({ view }: { view: View }) {
  const s = view.speed!;
  const [first, second] = s.players;
  return (
    <div class="screen column spread">
      <Header view={view} extra={speedHeader(view)} />
      <div class="intro">
        <Bee size={360} />
        <div>
          <h1 class="smaller">{s.which === 0 ? `Look away, ${second.name}` : `Ready, ${second.name}?`}</h1>
          <p class="sub">{s.which === 0 ? `${first.name} goes first. ${second.name} confirms on their phone to start the clock.` : `${first.name} scored ${s.firstTotal}. Answers stay covered. Start on your phone.`}</p>
        </div>
      </div>
      <div class="actions"><button class="outline big" onClick={() => send({ type: 'next' })}>Start the clock</button></div>
    </div>
  );
}

function SpeedPlaying({ view }: { view: View }) {
  const s = view.speed!;
  const who = s.players[s.which].name;
  const label = { waiting: 'Waiting', now: 'Answering now', locked: 'Locked in', shown: '' };
  return (
    <div class="screen column spread">
      <Header view={view} extra={speedHeader(view)} />
      <div class="speed-head">
        <div>
          <h1>{who} is answering</h1>
          <p>{s.which === 1 ? `${s.players[0].name} scored ${s.firstTotal}. ${who} needs ${Math.max(0, s.target - s.firstTotal!)} more.` : 'Keep your answers to yourself!'}</p>
        </div>
        <Hex view={view} label="seconds" />
      </div>
      <table class="speed">
        <thead><tr><th /><th>{s.players[0].name}</th><th>{s.players[1].name}</th></tr></thead>
        <tbody>
          {s.slots[0].map((_, i) => (
            <tr>
              <th>Question {i + 1}</th>
              {[0, 1].map((p) => {
                const state = s.slots[p][i].state;
                const covered = p === 0 && s.which === 1;
                return <td><div class={`slot ${state === 'now' ? 'now' : ''}`}>{covered ? 'Covered' : label[state]}</div></td>;
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function SpeedResult({ view }: { view: View }) {
  const s = view.speed!;
  const totals = s.slots.map((row) => row.reduce((n, a) => n + a.points!, 0));
  return (
    <div class="screen column spread">
      <Header view={view} extra={speedHeader(view)} />
      <div class="speed-head">
        <div>
          <h1>{s.total} points. {s.total! >= s.target ? 'You did it!' : 'So close.'}</h1>
          <p>{s.players[0].name} scored {totals[0]} and {s.players[1].name} scored {totals[1]}.</p>
        </div>
        <div class={`total-hex head team${view.winner}`}>{s.total}</div>
      </div>
      <table class="speed result">
        <thead><tr><th /><th>{s.players[0].name}</th><th>{s.players[1].name}</th></tr></thead>
        <tbody>
          {s.slots[0].map((_, i) => (
            <tr style={{ animationDelay: `${i * 300}ms` }}>
              <th>{s.questions![i]}</th>
              {[0, 1].map((p) => <td><div class="answer"><span>{s.slots[p][i].text || '—'}</span><span class="head">{s.slots[p][i].points}</span></div></td>)}
            </tr>
          ))}
        </tbody>
      </table>
      <div class="actions"><button class="paper big" onClick={() => send({ type: 'next' })}>Next</button></div>
    </div>
  );
}

function GameOver({ view }: { view: View }) {
  const [open, setOpen] = useState(false);
  const winner = view.winner!;
  const s = view.speed;
  const team = members(view, winner).map((p: PublicPlayer) => p.name);
  const misses = view.misses ?? [];
  return (
    <div class={`screen column spread gameover team${winner}`}>
      <div class="who"><TeamShape team={winner} size={52} fill="#21142B" /> Game over</div>
      <div class="winner">
        <div>
          <h1>{TEAM_NAMES[winner]} wins</h1>
          <p>{!s ? `Well played, ${list(team)}.` : s.total! >= s.target ? `${list(team)} beat the Speed Round too.` : `The Speed Round got away with ${s.total} points.`}</p>
        </div>
        <div class="bee-circle"><Bee size={260} /></div>
      </div>
      <div class="actions between">
        <div class="finals">Amber <span class="head">{view.scores[0]}</span> Teal <span class="head">{view.scores[1]}</span></div>
        <div class="actions">
          {misses.length > 0 && <button class="line big" onClick={() => setOpen(true)}>Missed answers ({misses.length})</button>}
          <button class="line big" onClick={() => send({ type: 'newTeams' })}>Shuffle teams</button>
          <button class="night big" onClick={() => send({ type: 'rematch' })}>Rematch</button>
        </div>
      </div>
      {open && (
        <Dialog title="Should any of these have counted?" close={() => setOpen(false)}>
          <div class="misses">
            {misses.map((m) => (
              <div class="miss">
                <div><strong>“{m.text}”</strong> from {m.player}<br /><span>{m.question}</span></div>
                {m.done ? <span><Check size={32} /> Added</span> : (
                  <select aria-label={`Count “${m.text}” as`} onChange={(e) => { if (e.currentTarget.value) send({ type: 'acceptMiss', id: m.id, answer: Number(e.currentTarget.value) }); }}>
                    <option value="">Count it as…</option>
                    {m.answers.map((a, i) => <option value={i}>{a}</option>)}
                  </select>
                )}
              </div>
            ))}
          </div>
        </Dialog>
      )}
    </div>
  );
}

render(<App />, document.getElementById('app')!);
