/**
 * Shared helpers for the computer players: sampling, bet sizing, action sanitising, preflop hand classification,
 * postflop hand/board analysis, and (new for the freeze-out tournament) the TOURNAMENT TOOLKIT:
 *   - stack depth in big blinds (with the blind clock) and the effective stack,
 *   - push/fold shove widths by depth and number of players behind,
 *   - all-in equity of a starting hand against a range (pre-computed tables, no Monte-Carlo at the table),
 *   - ICM (Harville) and the equity a call needs under ICM,
 *   - bubble / chip-leader pressure multipliers, commitment ("pot committed") tests,
 *   - one shared preflop engine (`firstInShoveFold`, `facingRaise`) that every personality parameterises with a TProfile.
 * Plain TypeScript, no Angular / Three imports.
 */
import { Card, DecisionContext, PlayerAction, PRIZES, SeatId, rankOf, suitOf } from './poker-types';
import { categoryOf, evaluate, preflopPercentile } from './poker-eval';
import { ALLIN_PCT_HEX, EQ_HEX, EQ_WIDTHS } from './poker-ai-tables';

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

/** Debug counters for the tests: how often `finalize` had to change what a personality asked for. */
export const AI_DEBUG: { repairs: number; decisions: number; trace: ((msg: string) => void) | null } = { repairs: 0, decisions: 0, trace: null };

/* ----------------------------- preflop ----------------------------- */

let PCT: Float32Array | null = null;
/** Cached preflop percentile (0 = best) by the Chen-like "playing strength" ordering of poker-eval. */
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

/* ------------------------ all-in equity tables ------------------------ */

const decodeTable = (hex: string): Float32Array => {
  const a = new Float32Array(169);
  for (let i = 0; i < 169; i++) a[i] = parseInt(hex.substr(i * 2, 2), 16) / 255;
  return a;
};
let ALLIN_PCT_T: Float32Array | null = null;
let EQ_T: Float32Array[] | null = null;

const classIdx = (a: Card, b: Card): number => {
  const ra = rankOf(a);
  const rb = rankOf(b);
  const hi = Math.max(ra, rb);
  const lo = Math.min(ra, rb);
  if (hi === lo) return hi * 13 + hi;
  return suitOf(a) === suitOf(b) ? hi * 13 + lo : lo * 13 + hi;
};

/** Percentile (0 = AA) of a starting hand when ALL hands are ranked by all-in equity against a random hand. Used for shove / call-off ranges. */
export function allInPct(a: Card, b: Card): number {
  if (!ALLIN_PCT_T) ALLIN_PCT_T = decodeTable(ALLIN_PCT_HEX);
  return ALLIN_PCT_T[classIdx(a, b)];
}

/**
 * All-in (preflop, to the river) equity of the hand against ONE random hand taken from the top `width` (0.03..1) share of all hands
 * (ranked as in allInPct). Pre-computed by Monte-Carlo, linear between the tabulated widths.
 */
export function eqVsTop(a: Card, b: Card, width: number): number {
  if (!EQ_T) EQ_T = EQ_HEX.map(decodeTable);
  const i = classIdx(a, b);
  const w = clamp(width, EQ_WIDTHS[0], 1);
  // tables: EQ_T[1..n] for EQ_WIDTHS, EQ_T[0] for the full range (width 1)
  let lo = 0;
  let loW = 0;
  let hiV = 0;
  let hiW = 1;
  let prevV = EQ_T[1][i];
  let prevW = EQ_WIDTHS[0];
  if (w <= prevW) return prevV;
  for (let k = 1; k < EQ_WIDTHS.length; k++) {
    const v = EQ_T[k + 1][i];
    const ww = EQ_WIDTHS[k];
    if (w <= ww) { lo = prevV; loW = prevW; hiV = v; hiW = ww; return lo + ((w - loW) / (hiW - loW)) * (hiV - lo); }
    prevV = v;
    prevW = ww;
  }
  const full = EQ_T[0][i];
  return prevV + ((w - prevW) / (1 - prevW)) * (full - prevV);
}

/** Equity against `extra` more opponents who also call (rough: equity falls steeply with every extra player). */
export const multiwayEq = (eq: number, extra: number): number => (extra <= 0 ? eq : Math.pow(eq, 1 + 0.75 * extra));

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

/** Fraction of my stack at the start of this street the call costs. */
export function costFrac(ctx: DecisionContext): number {
  return ctx.legal.callAmount / Math.max(1, ctx.stack + ctx.myBet);
}

/** The most chips that matter: my chips, but never more than the biggest stack of a live opponent who can still call. */
export function shoveTo(ctx: DecisionContext): number {
  const L = ctx.legal;
  let big = 0;
  for (const o of ctx.opponents) if (!o.folded && !o.allIn) big = Math.max(big, o.stack + o.bet);
  if (big <= 0) return L.maxRaiseTo;
  return Math.max(L.minRaiseTo, Math.min(L.maxRaiseTo, big));
}

export function clampTo(ctx: DecisionContext, to: number): number {
  const L = ctx.legal;
  let t = Math.round(to);
  t = Math.max(L.minRaiseTo, Math.min(L.maxRaiseTo, t));
  // committed enough: if what would be left is small compared with the pot after this bet, just shove (shallow stacks!)
  const potAfter = ctx.pot + (t - ctx.myBet);
  const left = L.maxRaiseTo - t;
  if (left <= 0.55 * potAfter + 0.5 * ctx.bigBlind && t >= 0.3 * L.maxRaiseTo) t = L.maxRaiseTo;
  else if (left < 1.2 * ctx.bigBlind) t = L.maxRaiseTo;
  return t;
}

/** Humans like round numbers: sometimes nudge larger bets to a multiple of 5 (of the small blind when blinds are bigger). */
export function humanRound(ctx: DecisionContext, to: number): number {
  const unit = ctx.smallBlind >= 25 ? ctx.smallBlind : 5;
  if (to >= 3 * unit && ctx.rng() < 0.5) return Math.round(to / unit) * unit;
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
/** A min-raise: only with a deep stack. With a short one (a min-raise would put more than a third of the stack in) it becomes a shove. */
export function minRaise(ctx: DecisionContext): PlayerAction {
  const L = ctx.legal;
  const total = ctx.stack + ctx.myBet;
  if (L.minRaiseTo >= 0.34 * total || total <= 14 * ctx.bigBlind) return raiseAction(shoveTo(ctx));
  return raiseAction(L.minRaiseTo);
}
export const shove = (ctx: DecisionContext): PlayerAction => raiseAction(shoveTo(ctx));

export function checkOrFold(ctx: DecisionContext): PlayerAction {
  return ctx.legal.canCheck ? { kind: 'check' } : { kind: 'fold' };
}
export function checkOrCall(ctx: DecisionContext): PlayerAction {
  return ctx.legal.canCheck ? { kind: 'check' } : { kind: 'call' };
}

/** Whatever the AI says, make it legal (and count how often that was necessary: the tests want 0 for everything but the free-fold). */
export function finalize(ctx: DecisionContext, a: PlayerAction): PlayerAction {
  const L = ctx.legal;
  AI_DEBUG.decisions++;
  switch (a.kind) {
    case 'raise': {
      if (!L.canRaise) { AI_DEBUG.repairs++; if (AI_DEBUG.trace) AI_DEBUG.trace(`REPAIR raise although !canRaise ${ctx.seat} ${JSON.stringify(a)} ${JSON.stringify(L)}`); return checkOrCall(ctx); }
      let to = a.to ?? L.minRaiseTo;
      if (!Number.isFinite(to)) to = L.minRaiseTo;
      to = Math.round(to);
      const c = Math.max(L.minRaiseTo, Math.min(L.maxRaiseTo, to));
      // asking for more than the stack simply means all-in; asking for less than the minimum is a (counted) repair
      if (to < L.minRaiseTo) { AI_DEBUG.repairs++; if (AI_DEBUG.trace) AI_DEBUG.trace(`REPAIR raise size ${ctx.seat} ${to} -> ${c} ${JSON.stringify(L)} street ${ctx.street}`); }
      return { kind: 'raise', to: c };
    }
    case 'fold':
      return L.canCheck ? { kind: 'check' } : { kind: 'fold' };
    case 'check':
      if (L.canCheck) return { kind: 'check' };
      AI_DEBUG.repairs++;
      if (AI_DEBUG.trace) AI_DEBUG.trace(`REPAIR check without canCheck ${ctx.seat}`);
      return L.callAmount > 0 ? { kind: 'call' } : { kind: 'check' };
    case 'call':
      if (L.canCheck) { AI_DEBUG.repairs++; if (AI_DEBUG.trace) AI_DEBUG.trace(`REPAIR call although canCheck ${ctx.seat} street ${ctx.street}`); return { kind: 'check' }; }
      return { kind: 'call' };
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

/* ====================================================================== */
/*  TOURNAMENT TOOLKIT                                                     */
/* ====================================================================== */

const LEVEL_MS = 120_000;

/** My chips at the start of this street (behind + bet). */
export const myTotal = (ctx: DecisionContext): number => ctx.stack + ctx.myBet;

/**
 * The big blind as the player "feels" it: as the level clock runs down the next, bigger blind starts to weigh on him
 * (up to 35% of the way to the next big blind just before it kicks in). That is the "blind pressure loosens the ranges" knob.
 */
export function bbFeel(ctx: DecisionContext): number {
  const t = ctx.tournament;
  if (!t || t.nextBigBlind === null) return ctx.bigBlind;
  const prog = 1 - clamp(t.msToNextLevel / LEVEL_MS, 0, 1);
  return ctx.bigBlind + (t.nextBigBlind - ctx.bigBlind) * 0.35 * prog;
}

/** Effective stack in chips: mine, capped by the biggest stack of an opponent who can still call (not folded, not all-in). */
export function effChips(ctx: DecisionContext): number {
  const mine = myTotal(ctx);
  let big = 0;
  for (const o of ctx.opponents) if (!o.folded && !o.allIn) big = Math.max(big, o.stack + o.bet);
  return big > 0 ? Math.min(mine, big) : mine;
}

/** Effective stack in (felt) big blinds. */
export const effBB = (ctx: DecisionContext): number => effChips(ctx) / Math.max(1, bbFeel(ctx));
/** My own stack in big blinds (not the effective one). */
export const stackBB = (ctx: DecisionContext): number => myTotal(ctx) / Math.max(1, bbFeel(ctx));

/** Linear interpolation in a table of [x, y] points sorted by x. */
function interp(pts: ReadonlyArray<readonly [number, number]>, x: number): number {
  if (x <= pts[0][0]) return pts[0][1];
  for (let i = 1; i < pts.length; i++) {
    if (x <= pts[i][0]) {
      const [x0, y0] = pts[i - 1];
      const [x1, y1] = pts[i];
      return y0 + ((x - x0) / (x1 - x0)) * (y1 - y0);
    }
  }
  return pts[pts.length - 1][1];
}

/** Share of hands (0..1) that is a profitable first-in shove at this effective depth against ONE player behind (heads-up shape, ~Nash). */
const SHOVE_1: ReadonlyArray<readonly [number, number]> = [
  [1, 1], [3, 1], [4, 0.95], [5, 0.88], [6, 0.8], [8, 0.66], [10, 0.56], [12, 0.46], [15, 0.36], [20, 0.26], [30, 0.12], [50, 0.05],
];

/** First-in shove width given depth (big blinds) and how many players are still to act behind me (the blinds count). */
export function shoveWidthBase(eff: number, nBehind: number): number {
  const f = interp(SHOVE_1, eff);
  const n = Math.max(1, nBehind);
  return clamp(Math.pow(f, 1 + 0.5 * (n - 1)), 0, 1);
}

/** Typical open-raising range (share of hands) by number of players behind. */
const OPEN_W = [0.5, 0.45, 0.38, 0.28, 0.2];
export const openWidthBase = (nBehind: number): number => OPEN_W[clamp(Math.round(nBehind), 0, 4)];

/**
 * Bubble and chip-leader multiplier for shoving / opening ranges.
 * Bubble (3 left, 2 paid): the chip leader pressures, a medium stack that someone behind covers avoids coin flips, the shortest stack gambles.
 * Heads-up: 1 (the ranges are already wide there).
 */
export function pressureMult(ctx: DecisionContext): number {
  const t = ctx.tournament;
  if (!t || t.headsUp || t.playersLeft <= 2) return 1;
  const mine = myTotal(ctx);
  const covered = ctx.opponents.some((o) => !o.folded && !o.allIn && o.stack + o.bet >= mine);
  if (t.playersLeft === t.paidPlaces + 1) {
    if (t.myRank === 1) return 1.25;
    if (!covered) return 1.12;
    if (t.myRank >= t.playersLeft) return 1.1;
    return 0.72;
  }
  if (t.myRank === 1) return 1.08;
  if (t.myRank >= t.playersLeft && t.playersLeft >= 4) return 0.97;
  return 1;
}

/** Chips I have put in this hand so far. */
export function investedChips(ctx: DecisionContext): number {
  let s = 0;
  for (const r of ctx.history) if (r.seat === ctx.seat) s += r.amount;
  return s;
}

/**
 * "Pot committed": calling puts in at least 45% of what I started the hand with, or leaves less than 60% of the pot behind.
 * (A bet bigger than about a third of the stack commits anybody holding a decent hand.)
 */
export function isCommitted(ctx: DecisionContext): boolean {
  const call = ctx.legal.callAmount;
  const inv = investedChips(ctx);
  const startStack = inv + ctx.stack;
  if (startStack <= 0) return true;
  if ((inv + call) / startStack >= 0.45) return true;
  return ctx.stack - call <= 0.6 * (ctx.pot + call);
}

/* ------------------------------- ICM ------------------------------- */

/** Harville-ICM prize equity of every stack (payouts PRIZES). */
export function icm(stacks: readonly number[], prizes: readonly number[] = PRIZES): number[] {
  const n = stacks.length;
  const res = new Array<number>(n).fill(0);
  const rec = (mask: number, prob: number, place: number, total: number): void => {
    if (place >= prizes.length || total <= 0) return;
    for (let i = 0; i < n; i++) {
      if (mask & (1 << i) || stacks[i] <= 0) continue;
      const p = prob * (stacks[i] / total);
      res[i] += p * prizes[place];
      rec(mask | (1 << i), p, place + 1, total - stacks[i]);
    }
  };
  let tot = 0;
  let alive = 0;
  for (const s of stacks) { tot += Math.max(0, s); if (s > 0) alive++; }
  rec(0, 1, 0, tot);
  // players with no chips left share the prizes of the places the others do not fill (they went out in the same hand)
  const broke = n - alive;
  if (broke > 0 && alive < prizes.length) {
    let rest = 0;
    for (let p = alive; p < prizes.length; p++) rest += prizes[p];
    for (let i = 0; i < n; i++) if (stacks[i] <= 0) res[i] += rest / broke;
  }
  return res;
}

/** The opponent I am up against: the live opponent with the biggest bet on this street (the first one on ties), or null. */
export function mainOpponent(ctx: DecisionContext): SeatId | null {
  let best: SeatId | null = null;
  let bb = -1;
  for (const o of ctx.opponents) if (!o.folded && o.bet > bb) { bb = o.bet; best = o.seat; }
  return best;
}

/**
 * ICM "bubble factor" of an even-money all-in for my effective stack against the biggest stack that can call: how much more the chips I lose
 * hurt than the chips I win help (1 = chip-EV world, e.g. heads-up; 1.2-1.5 typical when several players are left and the prizes are top-heavy).
 */
export function bubbleFactor(ctx: DecisionContext): number {
  if (!ctx.tournament || ctx.opponents.length < 2) return 1;
  const stake = effChips(ctx);
  let oppIdx = -1;
  let big = -1;
  const chips: number[] = [myTotal(ctx)];
  ctx.opponents.forEach((o, i) => {
    const c = o.stack + o.bet;
    chips.push(c);
    if (!o.folded && !o.allIn && c > big) { big = c; oppIdx = i + 1; }
  });
  if (oppIdx < 0 || stake <= 0) return 1;
  const e0 = icm(chips)[0];
  const w = chips.slice(); w[0] += stake; w[oppIdx] -= stake;
  const l = chips.slice(); l[0] -= stake; l[oppIdx] += stake;
  const gain = icm(w)[0] - e0;
  const loss = e0 - icm(l)[0];
  if (gain <= 1e-6) return 1.6;
  return clamp(loss / gain, 1, 1.8);
}

/** Equity (0..1) a call needs: pot odds, blended with the ICM risk premium by `icmW` (0 = chips only, 1 = full ICM). */
export function needEquity(ctx: DecisionContext, icmW: number): number {
  const c = ctx.legal.callAmount;
  if (c <= 0) return 0;
  const opp = mainOpponent(ctx);
  const o = opp ? ctx.opponents.find((x) => x.seat === opp) : undefined;
  // if the bettor covers me, the part of his bet I cannot match goes back to him: it is not in the pot I am playing for
  const refund = o ? Math.max(0, o.bet - (ctx.myBet + c)) : 0;
  const potEff = ctx.pot - refund;
  const chip = c / (potEff + c);
  if (icmW <= 0 || !ctx.tournament || !o) return chip;
  const me0 = ctx.stack;
  const opp0 = o.stack + refund;
  const others: number[] = [];
  for (const x of ctx.opponents) if (x.seat !== o.seat) others.push(x.stack);
  const eF = icm([me0, opp0 + potEff, ...others])[0];
  const eW = icm([me0 + potEff, opp0, ...others])[0];
  const eL = icm([me0 - c, opp0 + potEff + c, ...others])[0];
  const d = eW - eL;
  if (d <= 1e-9) return chip;
  const p = clamp((eF - eL) / d, chip * 0.85, 0.97);
  return chip + icmW * (p - chip);
}

/* ----------------------- who raises how much ----------------------- */

/**
 * A tiny opponent model: how often each opponent raises preflop (per hand dealt). `rangeMult(seat)` turns that into a multiplier for the estimated
 * raising/shoving range (an always-shover gets x3-4, a nit 0.6). One tracker per AI instance; call `observe(ctx)` at the start of every decision.
 */
export class OppTracker {
  private seen = 0;
  private lastHole = '';
  private forceNew = true;
  private inHand = false;
  /** completed hands only (what happens in the hand being played is committed when the next hand starts: no selection bias) */
  private hands = new Map<SeatId, number>();
  private raises = new Map<SeatId, number>();
  private faced = new Map<SeatId, number>();
  private folds = new Map<SeatId, number>();
  /** the hand in progress */
  private curRaise = new Map<SeatId, number>();
  private curFaced = new Map<SeatId, boolean>();
  /** opponents whose preflop decision (fold / check / call / raise) I have seen in this hand: only those hands count as "opportunities" */
  private curActed = new Set<SeatId>();

  newHand(): void {
    this.forceNew = true;
  }

  private commit(): void {
    for (const s of this.curActed) this.hands.set(s, (this.hands.get(s) ?? 0) + 1);
    this.curActed.clear();
    for (const [s, w] of this.curRaise) this.raises.set(s, (this.raises.get(s) ?? 0) + w);
    for (const [s, folded] of this.curFaced) {
      this.faced.set(s, (this.faced.get(s) ?? 0) + 1);
      if (folded) this.folds.set(s, (this.folds.get(s) ?? 0) + 1);
    }
    this.curRaise.clear();
    this.curFaced.clear();
  }

  observe(ctx: DecisionContext): void {
    const key = ctx.hole[0] + ',' + ctx.hole[1];
    if (this.forceNew || key !== this.lastHole || ctx.history.length < this.seen) {
      this.forceNew = false;
      this.seen = 0;
      if (this.inHand) this.commit();
      this.inHand = true;
    }
    this.lastHole = key;
    let raisesSoFar = 0;
    for (let i = 0; i < ctx.history.length; i++) {
      const r = ctx.history[i];
      if (r.street !== 'preflop') break;
      if (r.seat !== ctx.seat && (r.kind === 'fold' || r.kind === 'call' || r.kind === 'raise' || r.kind === 'check')) {
        this.curActed.add(r.seat);
        // first reaction of this opponent to a raise in front of him
        if (raisesSoFar > 0 && !this.curFaced.has(r.seat)) this.curFaced.set(r.seat, r.kind === 'fold');
        // a short stack is expected to shove a lot: his raises count for less
        if (r.kind === 'raise' && !this.curRaise.has(r.seat)) {
          const o = ctx.opponents.find((x) => x.seat === r.seat);
          const bbs = o ? (o.stack + o.bet) / Math.max(1, ctx.bigBlind) : 20;
          this.curRaise.set(r.seat, bbs <= 10 ? 0.4 : 1);
        }
      }
      if (r.kind === 'raise') raisesSoFar++;
    }
    this.seen = ctx.history.length;
  }

  /** How often the opponent folds when somebody has raised in front of him (prior: 0.75 worth 3 hands). */
  foldRate(seat: SeatId): number {
    const f = this.faced.get(seat) ?? 0;
    const k = this.folds.get(seat) ?? 0;
    return (k + 3 * 0.75) / (f + 3);
  }

  /**
   * Multiplier for a first-in shove / steal: > 1 when the players still to act fold more than usual to raises, < 1 when they call a lot.
   * `strength` 0 switches it off.
   */
  stealMult(ctx: DecisionContext, strength: number): number {
    if (strength <= 0) return 1;
    const behind = ctx.opponents.filter((o) => !o.folded && !o.allIn);
    if (behind.length === 0) return 1;
    let sum = 0;
    for (const o of behind) sum += this.foldRate(o.seat);
    const avg = sum / behind.length;
    return clamp(1 + strength * 2.2 * (avg - 0.75), 0.55, 1.6);
  }

  /**
   * Maniac detector: once an opponent has raised at least half of the hands I saw him decide in (and I have seen at least 3), his raising range
   * is not narrower than that share. Returns 0 when there is nothing to say.
   */
  rangeFloor(seat: SeatId): number {
    const h = this.hands.get(seat) ?? 0;
    const r = this.raises.get(seat) ?? 0;
    if (h < 3) return 0;
    const rate = r / h;
    return rate >= 0.5 ? clamp(rate * 0.95, 0, 0.97) : 0;
  }

  /** Multiplier on the estimated raise range: 1 = an average 20% raiser (the prior counts as 1 hand), 5 = raises every hand. */
  rangeMult(seat: SeatId, lo = 0.6, hi = 5): number {
    const h = this.hands.get(seat) ?? 0;
    const r = this.raises.get(seat) ?? 0;
    const rate = (r + 1 * 0.2) / (h + 1);
    return clamp(rate / 0.2, lo, hi);
  }
}

/* --------------------- preflop push/fold engine --------------------- */

/** Everything that differs between the personalities in the short-stack preflop engine. */
export interface TProfile {
  /** Below this effective depth (felt big blinds) the player is in shove-or-fold mode when first in. */
  pfDepth: number;
  /** Multiplier on the first-in shove width. */
  pushMult: number;
  /** Hard cap on the first-in shove width. */
  maxWidth: number;
  /** Multiplier on the 3-bet-shove (bluff) range. */
  reshoveMult: number;
  /** Extra equity needed to call (negative = calls too much). */
  callPad: number;
  /** 0..1: how much ICM counts in call-offs. */
  icmW: number;
  /** How wide he thinks raisers / shovers are (> 1 = suspects bluffs). */
  rangeMult: number;
  /** Random relative jitter on widths (sloppiness). */
  jitter: number;
  /** Per-opponent adjustment of the range estimate (the Fox's reads). */
  oppMult?: (seat: SeatId) => number;
  /** A floor for the estimated range of a raiser (the maniac detector of the OppTracker). */
  oppFloor?: (seat: SeatId) => number;
  /** 0..1: how much the ICM bubble factor tightens his shoving (0 = plays chip EV). */
  icmShove?: number;
  /** Adjustment of the first-in shove width from what the players behind are known to do (the Fox's reads; 1 = none). */
  stealMult?: (ctx: DecisionContext) => number;
  /** Below this effective depth he will re-raise-shove over an open. */
  reshoveDepth: number;
  /** Calls a raise/shove that costs at most this fraction of his stack with ANY hand that has this much equity vs a random hand (tilt / fish). 0 = off. */
  stickyEq: number;
}

export const DEFAULT_PROFILE: TProfile = {
  pfDepth: 11, pushMult: 1, maxWidth: 1, reshoveMult: 1, callPad: 0, icmW: 0.7, rangeMult: 1, jitter: 0.05, reshoveDepth: 14, stickyEq: 0,
};

const jit = (ctx: DecisionContext, w: number, rel: number): number => w * (1 + (ctx.rng() * 2 - 1) * rel);

/** Two players left in the tournament (or at least in this hand's seating). */
export const isHeadsUp = (ctx: DecisionContext): boolean => ctx.tournament?.headsUp ?? ctx.opponents.length === 1;

/** How many players had still to act behind `seat` when he made his action (index `idx` of the history), blinds included. */
export function behindWhenActed(ctx: DecisionContext, idx: number): number {
  const all = new Set<SeatId>([ctx.seat, ...ctx.opponents.map((o) => o.seat)]);
  const folded = new Set<SeatId>();
  const acted = new Set<SeatId>();
  const who = ctx.history[idx]?.seat;
  for (let i = 0; i < idx && i < ctx.history.length; i++) {
    const r = ctx.history[i];
    if (r.street !== 'preflop') continue;
    if (r.kind === 'fold') folded.add(r.seat);
    else if (r.kind === 'call' || r.kind === 'raise') acted.add(r.seat);
  }
  let n = 0;
  for (const s of all) if (s !== who && !folded.has(s) && !acted.has(s)) n++;
  return n;
}

/** Estimated share of hands (top-x%) the preflop raiser `seat` has when he made his latest raise. */
export function estimateRaiserRange(ctx: DecisionContext, seat: SeatId, mult = 1): number {
  const o = ctx.opponents.find((x) => x.seat === seat);
  if (!o) return 0.3;
  let idx = -1;
  let raisesBefore = 0;
  for (let i = 0; i < ctx.history.length; i++) {
    const r = ctx.history[i];
    if (r.street !== 'preflop') continue;
    if (r.seat === seat && r.kind === 'raise') idx = i;
  }
  if (idx >= 0) for (let i = 0; i < idx; i++) if (ctx.history[i].kind === 'raise' && ctx.history[i].street === 'preflop') raisesBefore++;
  const nB = idx >= 0 ? behindWhenActed(ctx, idx) : 2;
  const total = o.stack + o.bet;
  const bb = Math.max(1, ctx.bigBlind);
  const hisBB = total / bb;
  const shoveLike = o.allIn || o.bet >= 0.6 * total;
  let w: number;
  if (shoveLike) {
    w = shoveWidthBase(hisBB, nB);
    if (raisesBefore >= 1) w *= hisBB <= 8 ? 0.85 : 0.55;
    // somebody who shoves deep is strong
    if (hisBB > 16) w = Math.min(w, 0.2 * Math.max(1, mult));
  } else {
    w = openWidthBase(nB);
    if (raisesBefore >= 1) w = 0.12;
    if (o.bet / bb >= 4) w *= 0.75;
  }
  return clamp(w * mult, 0.04, 1);
}

/** The edge of a range is fuzzy: hands within a small margin of the cut-off are played with a probability. */
function inRange(ctx: DecisionContext, p: number, width: number): boolean {
  const m = 0.035;
  if (p < width - m) return true;
  if (p > width + m) return false;
  return ctx.rng() < 0.5 + (width - p) / (2 * m);
}

/**
 * First in (nobody has raised yet): in shove-or-fold mode shove the hands inside the width or fold/check. Returns null when the stack is too deep
 * (the personality then plays its normal open-raise game).
 */
export function firstInShoveFold(ctx: DecisionContext, prof: TProfile): PlayerAction | null {
  if (ctx.preflopRaises > 1) return null;
  const eff = effBB(ctx);
  if (eff > prof.pfDepth) return null;
  const L = ctx.legal;
  const p = allInPct(ctx.hole[0], ctx.hole[1]);
  const lim = limpersIn(ctx);
  let nB = ctx.playersYetToAct;
  if (ctx.position === 'bb' && L.canCheck) {
    // everybody limped (or folded) to me: shove only with real hands when others limped in
    if (lim === 0) return { kind: 'check' };
    nB = 1;
  }
  // heads-up everybody opens up: a nit does not get to sit on a short stack against one opponent
  const hu = isHeadsUp(ctx);
  // Early / full table: do not bust on pure blind pressure. Tighter from 8 BB up, fading to no change at 6 BB and below.
  const calm = !hu && (ctx.tournament?.playersLeft ?? 5) >= 4 ? 1 - 0.4 * clamp((eff - 6) / 4, 0, 1) : 1;
  let w = calm * shoveWidthBase(eff, nB) * (hu ? Math.max(prof.pushMult, 1) : prof.pushMult) * pressureMult(ctx) * (1 + 0.08 * lim) * (prof.stealMult ? prof.stealMult(ctx) : 1);
  if (prof.icmShove) w /= 1 + prof.icmShove * 0.8 * (bubbleFactor(ctx) - 1);
  if (ctx.position === 'bb' && L.canCheck) w *= 0.5;
  // the cap on the width fades out below 6 big blinds: nobody sits and waits to be blinded off
  w = hu ? Math.min(w, 1) : Math.min(w, prof.maxWidth + (1 - prof.maxWidth) * clamp((6 - eff) / 3, 0, 1));
  w = jit(ctx, w, prof.jitter);
  if (inRange(ctx, p, w)) return L.canRaise ? shove(ctx) : checkOrCall(ctx);
  return checkOrFold(ctx);
}

/** What a personality returns when `facingRaise` is asked about hands too deep for push/fold. */
export interface FacingOpts {
  /** Only handle the decision when the effective depth is at most this many big blinds (default: always). */
  maxDepth?: number;
}

/**
 * Facing a raise or a shove preflop. Estimates the raiser's range from his stack, position and the pot, computes my all-in equity against it from the tables,
 * compares with the (ICM-adjusted) pot odds, and chooses between fold, call and re-shove. Returns null above `maxDepth`.
 */
export function facingRaise(ctx: DecisionContext, prof: TProfile, opts: FacingOpts = {}): PlayerAction | null {
  if (ctx.preflopRaises < 2 || ctx.legal.callAmount <= 0) return null;
  const L = ctx.legal;
  const eff = effBB(ctx);
  const raiser = ctx.lastAggressor ?? ctx.preflopRaiser;
  if (!raiser) return null;
  const o = ctx.opponents.find((x) => x.seat === raiser);
  const raiserAllIn = !!o && o.allIn;
  const callAll = L.callAmount >= ctx.stack;
  if (opts.maxDepth !== undefined && eff > opts.maxDepth && !raiserAllIn && !callAll) return null;

  const mult = prof.rangeMult * (prof.oppMult ? prof.oppMult(raiser) : 1);
  const w = jit(ctx, Math.max(estimateRaiserRange(ctx, raiser, mult), prof.oppFloor ? prof.oppFloor(raiser) : 0), prof.jitter);
  const [c1, c2] = ctx.hole;
  let eq = eqVsTop(c1, c2, w);
  // other players already in the pot with chips (callers) reduce my equity
  let extra = 0;
  for (const x of ctx.opponents) if (!x.folded && x.seat !== raiser && x.bet > 0 && x.bet >= ctx.currentBet * 0.5) extra++;
  eq = multiwayEq(eq, extra);

  const oRef = o ? Math.max(0, o.bet - (ctx.myBet + L.callAmount)) : 0;
  const potAfter = ctx.pot - oRef + L.callAmount;
  const leftAfterCall = ctx.stack - L.callAmount;
  let need = needEquity(ctx, prof.icmW) + (isHeadsUp(ctx) ? Math.min(0, prof.callPad) : prof.callPad);
  // equity realisation: if we are not all-in after the call there is still a postflop game to play out of position
  if (leftAfterCall > 0.5 * potAfter) need += 0.04 + 0.12 * clamp((0.55 - eqVsTop(c1, c2, 1)) / 0.2, 0, 1);
  const cost = L.callAmount / Math.max(1, myTotal(ctx));
  let cont = eq >= need;
  if (AI_DEBUG.trace) AI_DEBUG.trace(`facingRaise ${ctx.seat} w=${w.toFixed(2)} mult=${mult.toFixed(2)} eq=${eq.toFixed(3)} need=${need.toFixed(3)} eff=${eff.toFixed(1)}`);
  // sticky players (the fish, the tilt monster) pay with anything that looks like it has a chance
  if (!cont && prof.stickyEq > 0 && cost <= 0.6 && eqVsTop(c1, c2, 1) >= prof.stickyEq) cont = true;
  if (cont) {
    if (L.canRaise && !raiserAllIn && ctx.preflopRaises <= 3) {
      const committed = leftAfterCall <= 0.9 * potAfter;
      if (eq >= 0.6 || (committed && eq >= need + 0.04)) return shove(ctx);
    }
    return { kind: 'call' };
  }
  // fold, or a bluff re-shove with fold equity (only over a modest raise, with a short stack)
  if (L.canRaise && !raiserAllIn && ctx.preflopRaises === 2 && eff <= prof.reshoveDepth && o && o.bet <= 0.45 * (o.stack + o.bet)) {
    const bw = clamp(shoveWidthBase(eff, 1) * 0.5, 0, 0.3) * prof.reshoveMult;
    if (allInPct(c1, c2) < bw && chance(ctx.rng, 0.8)) return shove(ctx);
  }
  return { kind: 'fold' };
}
