import { EliminationKind } from './poker-types';

/** 1 -> "1st", 2 -> "2nd", 11 -> "11th". */
export const ordinal = (n: number): string => {
  const m100 = n % 100;
  if (m100 >= 11 && m100 <= 13) return `${n}th`;
  switch (n % 10) {
    case 1:
      return `${n}st`;
    case 2:
      return `${n}nd`;
    case 3:
      return `${n}rd`;
    default:
      return `${n}th`;
  }
};

/** Milliseconds -> "m:ss" (rounded up, so the clock never shows 0:00 before the level is really over). */
export const formatClock = (ms: number): string => {
  const total = Math.max(0, Math.ceil(ms / 1000));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${s < 10 ? '0' : ''}${s}`;
};

/** How a standings row ended, in words. */
export const howLabel = (how: EliminationKind | 'winner' | 'alive'): string => {
  switch (how) {
    case 'bust':
      return 'Busted';
    case 'shot':
      return 'Shot';
    case 'winner':
      return 'Winner';
    case 'quit':
      return 'Quit';
    default:
      return 'Still in';
  }
};
