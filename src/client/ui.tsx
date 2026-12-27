import { useEffect, useRef, useState } from 'preact/hooks';
import type { Badge, Team, TimerView } from '../shared/types.ts';

export function TeamShape({ team, size, fill }: { team: Team; size: number; fill?: string }) {
  return (
    <svg class="icon" width={size} height={size} viewBox="0 0 40 40" role="img" aria-label={team ? 'Teal' : 'Amber'}>
      <path d={team ? 'M20 1 37 10.5V29.5L20 39 3 29.5V10.5Z' : 'M20 1 39 20 20 39 1 20Z'} fill={fill ?? (team ? '#43D9C6' : '#FFB627')} />
    </svg>
  );
}

const BADGE_PATHS: Record<Badge, string> = {
  triangle: 'M20 5 36 34H4Z',
  square: 'M7 7H33V33H7Z',
  circle: 'M20 5A15 15 0 1 1 19.9 5Z',
  star: 'M20 3 25 15 38 16 28 24.5 31 37 20 30 9 37 12 24.5 2 16 15 15Z',
};
export function BadgeShape({ badge, size = 24 }: { badge: Badge; size?: number }) {
  return (
    <svg class="icon" width={size} height={size} viewBox="0 0 40 40" role="img" aria-label={badge}>
      <path d={BADGE_PATHS[badge]} fill="currentColor" />
    </svg>
  );
}

export function Crown({ size = 24 }: { size?: number }) {
  return (
    <svg class="icon" width={size} height={size} viewBox="0 0 40 40" role="img" aria-label="Captain">
      <path d="M5 31V12L13 20 20 8 27 20 35 12V31Z" fill="currentColor" />
    </svg>
  );
}

export function Check({ size = 24, stroke = 'currentColor' }: { size?: number; stroke?: string }) {
  return (
    <svg class="icon" width={size} height={size} viewBox="0 0 40 40" aria-hidden="true">
      <path d="M7 21 16 30 33 11" fill="none" stroke={stroke} stroke-width="6" stroke-linecap="round" stroke-linejoin="round" />
    </svg>
  );
}

export function StrikeMark({ on, size }: { on: boolean; size: number }) {
  return (
    <svg class={`icon ${on ? 'strike-on' : ''}`} width={size} height={size} viewBox="0 0 84 84" aria-hidden="true">
      {on ? (
        <>
          <circle cx="42" cy="42" r="36" fill="#FF7A66" />
          <path class="slash" d="M20 64 64 20" stroke="#21142B" stroke-width="12" stroke-linecap="round" />
        </>
      ) : <circle cx="42" cy="42" r="35" fill="none" stroke="#A98FB8" stroke-width="6" />}
    </svg>
  );
}

export function Strikes({ count, of, size }: { count: number; of: number; size: number }) {
  return (
    <span class="strikes" role="img" aria-label={`${count} of ${of} strikes`}>
      {Array.from({ length: of }, (_, i) => <StrikeMark on={i < count} size={size} />)}
    </span>
  );
}

export function Bee({ size }: { size: number }) {
  return (
    <svg class="icon" width={size} height={size} viewBox="0 0 200 200" role="img" aria-label="Quinn, the bee who hosts">
      <path d="M78 52C70 30 58 22 44 22M122 52C130 30 142 22 156 22" fill="none" stroke="#FFF6E6" stroke-width="7" stroke-linecap="round" />
      <circle cx="42" cy="22" r="9" fill="#43D9C6" /><circle cx="158" cy="22" r="9" fill="#43D9C6" />
      <path d="M100 40 164 76V148L100 184 36 148V76Z" fill="#FFF1D0" />
      <path d="M36 134 164 134V148L100 184 36 148Z" fill="#A98FB8" />
      <rect x="50" y="84" width="42" height="34" rx="12" fill="#FFFFFF" stroke="#21142B" stroke-width="7" />
      <rect x="108" y="84" width="42" height="34" rx="12" fill="#FFFFFF" stroke="#21142B" stroke-width="7" />
      <path d="M92 98H108" stroke="#21142B" stroke-width="7" />
      <circle cx="73" cy="102" r="6" fill="#21142B" /><circle cx="127" cy="102" r="6" fill="#21142B" />
      <path d="M86 138C94 147 108 147 116 138" fill="none" stroke="#21142B" stroke-width="7" stroke-linecap="round" />
    </svg>
  );
}

/** Milliseconds left, counted down locally from what the computer last said. */
export function useRemaining(timer: TimerView | null | undefined): number {
  const [, redraw] = useState(0);
  const base = useRef({ timer: null as TimerView | null | undefined, at: 0 });
  if (base.current.timer !== timer) base.current = { timer, at: performance.now() };
  useEffect(() => {
    if (!timer?.running) return;
    const id = setInterval(() => redraw((n) => n + 1), 100);
    return () => clearInterval(id);
  }, [timer]);
  if (!timer) return 0;
  return Math.max(0, timer.remaining - (timer.running ? performance.now() - base.current.at : 0));
}

export const seconds = (ms: number) => Math.ceil(ms / 1000);

export const words = ['Zero', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight'];

export const list = (names: string[]) =>
  names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`;
