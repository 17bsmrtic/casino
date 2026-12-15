import { Card, rankOf, suitOf } from './poker-types';

const BASE = 13;
const pack = (cat: number, ranks: number[]): number => {
  let v = cat;
  for (let i = 0; i < 5; i++) v = v * BASE + (ranks[i] ?? 0);
  return v;
};

export const CATEGORY_NAMES = ['High card', 'Pair', 'Two pair', 'Three of a kind', 'Straight', 'Flush', 'Full house', 'Four of a kind', 'Straight flush'];
const RANK_WORDS = ['Twos', 'Threes', 'Fours', 'Fives', 'Sixes', 'Sevens', 'Eights', 'Nines', 'Tens', 'Jacks', 'Queens', 'Kings', 'Aces'];
const RANK_SINGLE = ['Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Jack', 'Queen', 'King', 'Ace'];

/** Category 0..8 of a score returned by evaluate(). */
export const categoryOf = (score: number): number => Math.floor(score / Math.pow(BASE, 5));

function straightHigh(mask: number): number {
  for (let h = 12; h >= 4; h--) {
    const m = 31 << (h - 4);
    if ((mask & m) === m) return h;
  }
  if ((mask & ((1 << 12) | 15)) === ((1 << 12) | 15)) return 3; // wheel A-2-3-4-5
  return -1;
}

/** Higher is better. Accepts 5 to 7 cards. */
export function evaluate(cards: readonly Card[]): number {
  const rc = new Array<number>(13).fill(0);
  const sc = [0, 0, 0, 0];
  const sm = [0, 0, 0, 0];
  let mask = 0;
  for (const c of cards) {
    const r = rankOf(c);
    const s = suitOf(c);
    rc[r]++;
    sc[s]++;
    sm[s] |= 1 << r;
    mask |= 1 << r;
  }
  let fs = -1;
  for (let s = 0; s < 4; s++) if (sc[s] >= 5) fs = s;
  if (fs >= 0) {
    const sh = straightHigh(sm[fs]);
    if (sh >= 0) return pack(8, [sh]);
  }
  const quads: number[] = [];
  const trips: number[] = [];
  const pairs: number[] = [];
  for (let r = 12; r >= 0; r--) {
    if (rc[r] === 4) quads.push(r);
    else if (rc[r] === 3) trips.push(r);
    else if (rc[r] === 2) pairs.push(r);
  }
  const topKickers = (exclude: number[], n: number): number[] => {
    const out: number[] = [];
    for (let r = 12; r >= 0 && out.length < n; r--) if (rc[r] > 0 && !exclude.includes(r)) out.push(r);
    return out;
  };
  if (quads.length) return pack(7, [quads[0], ...topKickers([quads[0]], 1)]);
  if (trips.length && (trips.length > 1 || pairs.length)) {
    const pair = trips.length > 1 ? Math.max(trips[1], pairs[0] ?? -1) : pairs[0];
    return pack(6, [trips[0], pair]);
  }
  if (fs >= 0) {
    const rs: number[] = [];
    for (let r = 12; r >= 0 && rs.length < 5; r--) if (sm[fs] & (1 << r)) rs.push(r);
    return pack(5, rs);
  }
  const sh = straightHigh(mask);
  if (sh >= 0) return pack(4, [sh]);
  if (trips.length) return pack(3, [trips[0], ...topKickers([trips[0]], 2)]);
  if (pairs.length >= 2) return pack(2, [pairs[0], pairs[1], ...topKickers([pairs[0], pairs[1]], 1)]);
  if (pairs.length === 1) return pack(1, [pairs[0], ...topKickers([pairs[0]], 3)]);
  return pack(0, topKickers([], 5));
}

/** "Two pair, Kings and Fours", "Flush, Ace high", ... */
export function describeScore(score: number): string {
  const cat = categoryOf(score);
  const digits: number[] = [];
  let v = score - cat * Math.pow(BASE, 5);
  for (let i = 4; i >= 0; i--) {
    digits[i] = v % BASE;
    v = Math.floor(v / BASE);
  }
  switch (cat) {
    case 8:
      return digits[0] === 12 ? 'Royal flush' : `Straight flush, ${RANK_SINGLE[digits[0]]} high`;
    case 7:
      return `Four of a kind, ${RANK_WORDS[digits[0]]}`;
    case 6:
      return `Full house, ${RANK_WORDS[digits[0]]} full of ${RANK_WORDS[digits[1]]}`;
    case 5:
      return `Flush, ${RANK_SINGLE[digits[0]]} high`;
    case 4:
      return `Straight, ${RANK_SINGLE[digits[0]]} high`;
    case 3:
      return `Three of a kind, ${RANK_WORDS[digits[0]]}`;
    case 2:
      return `Two pair, ${RANK_WORDS[digits[0]]} and ${RANK_WORDS[digits[1]]}`;
    case 1:
      return `Pair of ${RANK_WORDS[digits[0]]}`;
    default:
      return `${RANK_SINGLE[digits[0]]} high`;
  }
}

/** A standard 52-card deck as numbers. */
export const FULL_DECK: readonly Card[] = Array.from({ length: 52 }, (_, i) => i);

export function shuffled(rng: () => number = Math.random): Card[] {
  const d = FULL_DECK.slice();
  for (let i = d.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [d[i], d[j]] = [d[j], d[i]];
  }
  return d;
}

/**
 * Monte-Carlo equity (win probability + half of ties) of `hole` against `opponents` random hands,
 * given the current board. `oppFilter` can restrict what the opponents' hands may be (a crude range).
 */
export function equity(
  hole: readonly [Card, Card],
  board: readonly Card[],
  opponents: number,
  iterations = 300,
  rng: () => number = Math.random,
  oppFilter?: (a: Card, b: Card) => boolean,
): number {
  if (opponents < 1) return 1;
  const known = new Set<number>([...hole, ...board]);
  const deck = FULL_DECK.filter((c) => !known.has(c));
  const need = 5 - board.length;
  let score = 0;
  for (let it = 0; it < iterations; it++) {
    // partial Fisher-Yates
    const take = opponents * 2 + need;
    for (let i = 0; i < take; i++) {
      const j = i + Math.floor(rng() * (deck.length - i));
      const t = deck[i];
      deck[i] = deck[j];
      deck[j] = t;
    }
    if (oppFilter) {
      // re-draw each opponent's hand a few times until it passes the filter
      for (let o = 0; o < opponents; o++) {
        let tries = 0;
        while (!oppFilter(deck[o * 2], deck[o * 2 + 1]) && tries < 25) {
          const a = o * 2 + Math.floor(rng() * 2);
          const j = opponents * 2 + need + Math.floor(rng() * (deck.length - opponents * 2 - need));
          const t = deck[a];
          deck[a] = deck[j];
          deck[j] = t;
          tries++;
        }
      }
    }
    const full = board.concat(deck.slice(opponents * 2, opponents * 2 + need));
    const mine = evaluate([...hole, ...full]);
    let best = -1;
    let tied = 1;
    for (let o = 0; o < opponents; o++) {
      const s = evaluate([deck[o * 2], deck[o * 2 + 1], ...full]);
      if (s > best) {
        best = s;
        tied = 1;
      } else if (s === best) tied++;
    }
    if (mine > best) score += 1;
    else if (mine === best) score += 1 / (tied + 1);
  }
  return score / iterations;
}

/** Chen-formula score of a two-card starting hand (roughly -1 ... 20). */
export function chenScore(a: Card, b: Card): number {
  const val = (r: number) => (r === 12 ? 10 : r === 11 ? 8 : r === 10 ? 7 : r === 9 ? 6 : (r + 2) / 2);
  let hi = Math.max(rankOf(a), rankOf(b));
  const lo = Math.min(rankOf(a), rankOf(b));
  let s = val(hi);
  if (hi === lo) return Math.max(5, s * 2);
  if (suitOf(a) === suitOf(b)) s += 2;
  const gap = hi - lo - 1;
  s -= gap === 0 ? 0 : gap === 1 ? 1 : gap === 2 ? 2 : gap === 3 ? 4 : 5;
  if (gap <= 1 && hi < 10) s += 1; // straight bonus for connected/one-gap cards below a queen
  if (hi < 5) s -= (5 - hi) * 0.7; // very low unpaired hands are worse than the raw formula says
  hi = 0;
  return Math.ceil(s);
}

let percentileTable: Map<string, number> | null = null;
const handKey = (a: Card, b: Card): string => {
  const ra = rankOf(a);
  const rb = rankOf(b);
  const hi = Math.max(ra, rb);
  const lo = Math.min(ra, rb);
  return `${hi}-${lo}${ra === rb ? 'p' : suitOf(a) === suitOf(b) ? 's' : 'o'}`;
};

/**
 * Where a starting hand ranks among all 169 hands by playing strength, as a fraction of hands:
 * 0 = the very best (AA), 1 = the very worst (32 offsuit). e.g. 0.30 means "a top-30% hand".
 * Weighted by how often each hand is dealt.
 */
export function preflopPercentile(a: Card, b: Card): number {
  if (!percentileTable) {
    const hands: Array<{ key: string; score: number; combos: number }> = [];
    for (let hi = 0; hi < 13; hi++) {
      for (let lo = 0; lo <= hi; lo++) {
        if (hi === lo) hands.push({ key: `${hi}-${lo}p`, score: chenScore(hi, hi + 13), combos: 6 });
        else {
          hands.push({ key: `${hi}-${lo}s`, score: chenScore(hi, lo), combos: 4 });
          hands.push({ key: `${hi}-${lo}o`, score: chenScore(hi, lo + 13), combos: 12 });
        }
      }
    }
    // break ties with the high card so the order is stable and sensible
    hands.sort((x, y) => y.score - x.score || parseInt(y.key) - parseInt(x.key));
    percentileTable = new Map();
    let acc = 0;
    for (const h of hands) {
      percentileTable.set(h.key, (acc + h.combos / 2) / 1326);
      acc += h.combos;
    }
  }
  return percentileTable.get(handKey(a, b)) ?? 1;
}
