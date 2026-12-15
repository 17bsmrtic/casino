/**
 * Shared helpers for the four poker personalities: sampling, bet sizing on a small discrete grid,
 * action sanitising, preflop hand classification and postflop hand/board analysis.
 * Plain TypeScript, no Angular / Three imports.
 */
import { Card, DecisionContext, PlayerAction, rankOf, suitOf } from './poker-types';
import { categoryOf, evaluate, preflopPercentile } from './poker-eval';

export const clamp = (x: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, x));
export const chance = (rng: () => number, p: number): boolean => rng() < p;

/** Sample one item from [item, weight] pairs. */
export function pick<T>(rng: () => number, items: ReadonlyArray<readonly [T, number]>): T {
  let total = 0;
  for (const [, w] of items) total += w;
  let r = rng() * total;
  for (const [it, w] of items) {
    r -= w;
    if (r < 0) return it;
  }
  return items[items.length - 1][0];
}

/* ----------------------------- preflop ----------------------------- */

let PCT: Float32Array | null = null;
/** Cached preflop percentile (0 = best). */
export function pct(a: Card, b: Card): number {
  if (!PCT) {
    PCT = new Float32Array(52 * 52);
    for (let i = 0; i < 52; i++) for (let j = 0; j < 52; j++) if (i !== j) PCT[i * 52 + j] = preflopPercentile(i, j);
  }
  return PCT[a * 52 + b];
}

export interface PreHand {
  hi: number;
  lo: number;
  pair: boolean;
  suited: boolean;
  gap: number;
  p: number;
  /** AA, KK, QQ, AK */
  premium: boolean;
}

export function preHand(h: readonly [Card, Card]): PreHand {
  const a = rankOf(h[0]);
  const b = rankOf(h[1]);
  const hi = Math.max(a, b);
  const lo = Math.min(a, b);
  const pair = a === b;
  return {
    hi,
    lo,
    pair,
    suited: suitOf(h[0]) === suitOf(h[1]),
    gap: hi - lo - 1,
    p: pct(h[0], h[1]),
    premium: (pair && hi >= 10) || (hi === 12 && lo === 11),
  };
}

export function limpersIn(ctx: DecisionContext): number {
  let n = 0;
  for (const r of ctx.history) if (r.street === 'preflop' && r.kind === 'call') n++;
  return n;
}

/* ----------------------------- sizing ------------------------------ */

/** Pot-fraction bet sizes the characters choose from (plus all-in). */
export const SIZES = [0.33, 0.5, 0.75, 1.0] as const;

/** Bet size relative to the pot before the bet, from the point of view of someone facing it. */
export function betFrac(ctx: DecisionContext): number {
  const c = ctx.legal.callAmount;
  if (c <= 0) return 0;
  const before = ctx.pot - c;
  return before > 0 ? c / before : 3;
}

/** Fraction of my starting stack (this hand) the call costs. */
export function costFrac(ctx: DecisionContext): number {
  return ctx.legal.callAmount / Math.max(1, ctx.stack + ctx.myBet);
}

export function clampTo(ctx: DecisionContext, to: number): number {
  const L = ctx.legal;
  let t = Math.round(to);
  t = Math.max(L.minRaiseTo, Math.min(L.maxRaiseTo, t));
  // committed enough: just shove
  if (t >= 0.7 * L.maxRaiseTo && L.maxRaiseTo - t < 0.5 * ctx.pot + 6) t = L.maxRaiseTo;
  return t;
}

/** Humans like round numbers: sometimes nudge larger bets to a multiple of 5. */
export function humanRound(ctx: DecisionContext, to: number): number {
  if (to >= 15 && ctx.rng() < 0.5) return Math.round(to / 5) * 5;
  return Math.round(to);
}

/** "Raise to" for a pot-fraction bet. When facing a bet the fraction applies to the pot after calling. */
export function sizeTo(ctx: DecisionContext, frac: number, round = true): number {
  const base = ctx.pot + ctx.legal.callAmount;
  let to = ctx.currentBet + frac * base;
  if (round) to = humanRound(ctx, to);
  return clampTo(ctx, to);
}

export const raiseAction = (to: number): PlayerAction => ({ kind: 'raise', to });
export const betPot = (ctx: DecisionContext, frac: number): PlayerAction => raiseAction(sizeTo(ctx, frac));
export const minRaise = (ctx: DecisionContext): PlayerAction => raiseAction(ctx.legal.minRaiseTo);
export const shove = (ctx: DecisionContext): PlayerAction => raiseAction(ctx.legal.maxRaiseTo);

export function checkOrFold(ctx: DecisionContext): PlayerAction {
  return ctx.legal.canCheck ? { kind: 'check' } : { kind: 'fold' };
}
export function checkOrCall(ctx: DecisionContext): PlayerAction {
  return ctx.legal.canCheck ? { kind: 'check' } : { kind: 'call' };
}

/** Whatever the AI says, make it legal. */
export function finalize(ctx: DecisionContext, a: PlayerAction): PlayerAction {
  const L = ctx.legal;
  switch (a.kind) {
    case 'raise': {
      if (!L.canRaise) return checkOrCall(ctx);
      let to = a.to ?? L.minRaiseTo;
      if (!Number.isFinite(to)) to = L.minRaiseTo;
      to = Math.round(to);
      to = Math.max(L.minRaiseTo, Math.min(L.maxRaiseTo, to));
      return { kind: 'raise', to };
    }
    case 'fold':
      return L.canCheck ? { kind: 'check' } : { kind: 'fold' };
    case 'check':
      return L.canCheck ? { kind: 'check' } : L.callAmount > 0 ? { kind: 'call' } : { kind: 'check' };
    case 'call':
      return L.canCheck ? { kind: 'check' } : { kind: 'call' };
  }
}

/* ----------------------------- postflop ---------------------------- */

export type PairKind = 'none' | 'overpair' | 'top' | 'second' | 'low';

export interface HandInfo {
  score: number;
  /** 0..8 category of my best five. */
  cat: number;
  /** category of the board by itself (-1 preflop) */
  boardCat: number;
  /** my hole cards improve on what the board alone offers */
  made: boolean;
  pairKind: PairKind;
  /** the hole card that is not part of the pair (top pair only), else -1 */
  kicker: number;
  fd: boolean;
  nutFd: boolean;
  oesd: boolean;
  gut: boolean;
  /** rough number of clean outs */
  outs: number;
  draw: boolean;
  strongDraw: boolean;
  /** any pocket card is an ace (blocker-ish) */
  hasAce: boolean;
}

function straightOuts(hole: readonly Card[], board: readonly Card[]): number {
  let mask = 0;
  let hmask = 0;
  const addBits = (r: number, isHole: boolean) => {
    mask |= 1 << (r + 1);
    if (r === 12) mask |= 1;
    if (isHole) {
      hmask |= 1 << (r + 1);
      if (r === 12) hmask |= 1;
    }
  };
  for (const c of hole) addBits(rankOf(c), true);
  for (const c of board) addBits(rankOf(c), false);
  let outs = 0;
  for (let r = 0; r < 13; r++) {
    if (mask & (1 << (r + 1))) continue;
    let m2 = mask | (1 << (r + 1));
    if (r === 12) m2 |= 1;
    const rbits = (1 << (r + 1)) | (r === 12 ? 1 : 0);
    for (let s = 0; s <= 9; s++) {
      const W = 31 << s;
      if ((m2 & W) === W && (W & rbits) !== 0 && (W & hmask) !== 0) {
        outs++;
        break;
      }
    }
  }
  return outs;
}

export function analyze(hole: readonly [Card, Card], board: readonly Card[]): HandInfo {
  const all = [...hole, ...board];
  const score = evaluate(all);
  const cat = categoryOf(score);
  const boardCat = board.length >= 3 ? categoryOf(evaluate(board)) : -1;
  const made = board.length >= 3 && cat > boardCat;
  let pairKind: PairKind = 'none';
  let kicker = -1;
  if (made && cat === 1 && board.length >= 3) {
    const pr = Math.floor((score - cat * Math.pow(13, 5)) / Math.pow(13, 4));
    const r0 = rankOf(hole[0]);
    const r1 = rankOf(hole[1]);
    const brs = board.map(rankOf);
    const topB = Math.max(...brs);
    const above = new Set(brs.filter((r) => r > pr)).size;
    if (r0 === r1) {
      if (pr > topB) pairKind = 'overpair';
      else pairKind = above === 1 ? 'second' : 'low';
    } else {
      if (pr === topB) {
        pairKind = 'top';
        kicker = r0 === pr ? r1 : r0;
      } else pairKind = above === 1 ? 'second' : 'low';
    }
  }
  let fd = false;
  let nutFd = false;
  let oesd = false;
  let gut = false;
  let outs = 0;
  if (board.length >= 3 && board.length < 5) {
    const sc = [0, 0, 0, 0];
    for (const c of all) sc[suitOf(c)]++;
    for (let s = 0; s < 4; s++) {
      if (sc[s] === 4 && (suitOf(hole[0]) === s || suitOf(hole[1]) === s) && cat < 5) {
        fd = true;
        if ((suitOf(hole[0]) === s && rankOf(hole[0]) >= 11) || (suitOf(hole[1]) === s && rankOf(hole[1]) >= 11)) nutFd = true;
      }
    }
    if (cat < 4) {
      const so = straightOuts(hole, board);
      if (so >= 2) oesd = true;
      else if (so === 1) gut = true;
      outs = (fd ? 9 : 0) + (so >= 2 ? 8 : so === 1 ? 4 : 0);
      if (fd && so >= 1) outs -= 2;
    }
  }
  const draw = fd || oesd || gut;
  return {
    score,
    cat,
    boardCat,
    made,
    pairKind,
    kicker,
    fd,
    nutFd,
    oesd,
    gut,
    outs,
    draw,
    strongDraw: fd || oesd,
    hasAce: rankOf(hole[0]) === 12 || rankOf(hole[1]) === 12,
  };
}

/** 0 = bone dry (K72 rainbow), 1+ = wet (987 two-tone), 1.5+ very wet / monotone. */
export function wetness(board: readonly Card[]): number {
  if (board.length < 3) return 0;
  const sc = [0, 0, 0, 0];
  for (const c of board) sc[suitOf(c)]++;
  const ms = Math.max(...sc);
  const rs = Array.from(new Set(board.map(rankOf))).sort((a, b) => a - b);
  let close = 0;
  for (let i = 1; i < rs.length; i++) if (rs[i] - rs[i - 1] <= 2) close++;
  return (ms >= 3 ? 1 : ms === 2 ? 0.3 : 0) + 0.35 * close;
}

export function opponentsInHand(ctx: DecisionContext): number {
  return Math.max(1, ctx.playersInHand - 1);
}
