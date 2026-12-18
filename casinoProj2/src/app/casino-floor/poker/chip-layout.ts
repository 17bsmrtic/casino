/**
 * Pure (three-free) chip logic: denominations, change-making and the deterministic column / chip layout.
 * Group-local frame of a pile: origin = centre of the footprint on the table top (y = 0), +x right,
 * +z toward the player / viewer ("front").
 */

export const CHIP_R = 0.036;
export const CHIP_H = 0.0072;
/**
 * Chip values, highest first. Tournament scale (blinds 5/10 .. 500/1000, stacks 200 .. 1000):
 * 1000 yellow, 500 purple, 100 black, 25 green, 5 red, 1 white (only needed for odd amounts left over by split pots).
 */
export const DENOMS = [1000, 500, 100, 25, 5, 1] as const;
export type PileLayout = 'stack' | 'bet' | 'pot';

/** Index of the first denomination that may be the "main" one of a pile (the 1000 chip only shows from 3000 chips on). */
const MAIN_MIN_COUNT = 3;
/** The largest chip used for the bulk of a pile is the one that gives at least this many chips (so 200 is eight greens, not two blacks). */
const KEEP_BEHIND = 2;

/**
 * Exact change in a natural-looking mix: counts per DENOMS entry with sum(counts[i] * DENOMS[i]) === floor(amount).
 * The "main" denomination is the largest one that gives at least 3 chips (so a stack looks like a stack: 200 = 1 black + 4 green,
 * 1000 = 1 purple + 5 black); when the main denomination would need many chips, some of them are exchanged for the next bigger
 * chip; the remainder is plain greedy change below the main denomination (never more than 3 greens, 4 reds, 4 ones).
 */
export function breakdown(amount: number): number[] {
  let rest = Number.isFinite(amount) ? Math.max(0, Math.floor(amount)) : 0;
  const out: number[] = DENOMS.map(() => 0);
  const last = DENOMS.length - 1;
  // main denomination: not the 1-chip, the largest one with at least MAIN_MIN_COUNT chips (else the 5 chip when the amount has one)
  let main = -1;
  for (let i = 0; i < last; i++) {
    if (Math.floor(rest / DENOMS[i]) >= MAIN_MIN_COUNT) {
      main = i;
      break;
    }
  }
  if (main < 0) main = rest >= DENOMS[last - 1] ? last - 1 : last;
  const total = Math.floor(rest / DENOMS[main]);
  let n = total;
  if (main > 0 && main < last) {
    const ratio = DENOMS[main - 1] / DENOMS[main];
    // small amounts are made of the fewest chips (25 = one green); bigger piles keep a few chips of the main denomination
    const small = main === last - 1;
    if (n >= (small ? ratio : ratio + MAIN_MIN_COUNT)) {
      const up = Math.floor((n - (small ? 0 : KEEP_BEHIND)) / ratio);
      out[main - 1] += up;
      n -= up * ratio;
    }
  }
  out[main] += n;
  rest -= total * DENOMS[main];
  for (let i = main + 1; i < DENOMS.length; i++) {
    const c = Math.floor(rest / DENOMS[i]);
    out[i] += c;
    rest -= c * DENOMS[i];
  }
  return out;
}

/** One column (several chips stacked) or one loose chip (loose = true, count = 1). */
export interface ColumnSpec {
  /** index into DENOMS */
  denom: number;
  count: number;
  x: number;
  z: number;
  /** slot index of this denomination (stable while the amount grows) */
  slot: number;
  yaw: number;
  loose: boolean;
}

export interface ChipSpec {
  denom: number;
  x: number;
  y: number;
  z: number;
  yaw: number;
  tiltX: number;
  tiltZ: number;
}

interface LayoutParams {
  maxPerCol: number;
  loosePerDenom: number;
  colJitter: number;
  chipJitter: number;
  colYaw: number;
  chipYaw: number;
}

const PARAMS: Record<PileLayout, LayoutParams> = {
  stack: { maxPerCol: 10, loosePerDenom: 0, colJitter: 0.0006, chipJitter: 0.0012, colYaw: 0.05, chipYaw: 0.05 },
  bet: { maxPerCol: 8, loosePerDenom: 0, colJitter: 0.003, chipJitter: 0.0015, colYaw: 0.35, chipYaw: 0.12 },
  pot: { maxPerCol: 6, loosePerDenom: 2, colJitter: 0.008, chipJitter: 0.0025, colYaw: 1.0, chipYaw: 0.3 },
};

const GOLDEN = 2.399963229728653;
/** centre-most slot first: 25, 5, 100, 1, 500, 1000 (indexed by DENOMS index) */
const RANK = [5, 4, 2, 0, 1, 3];
const STACK_DX = 0.074;
const STACK_DZ = 0.078;
const BET_C = 0.055;
const POT_C = 0.073;

/** Deterministic hash -> [0,1). */
export function rnd(seed: number, a: number, b = 0, c = 0, salt = 0): number {
  let h = 2166136261 >>> 0;
  const vals = [seed, a, b, c, salt];
  for (let i = 0; i < vals.length; i++) {
    h ^= vals[i] | 0;
    h = Math.imul(h, 16777619) >>> 0;
    h ^= h >>> 13;
    h = Math.imul(h, 0x5bd1e995) >>> 0;
  }
  h ^= h >>> 15;
  h = Math.imul(h, 0x2c1b3c6d) >>> 0;
  h ^= h >>> 12;
  h = Math.imul(h, 0x297a2d39) >>> 0;
  h ^= h >>> 15;
  return (h >>> 0) / 4294967296;
}

const sgn = (v: number): number => v * 2 - 1;

/** Unjittered slot centre for (denomination index d, slot k). */
export function slotPosition(layout: PileLayout, d: number, k: number, seed: number): [number, number] {
  if (layout === 'stack') {
    const rel = d - (DENOMS.length - 1) / 2;
    const x = rel * STACK_DX + (k > 0 ? (k % 2 ? 0.005 : -0.005) : 0);
    const z = 0.0035 * rel * rel - k * STACK_DZ;
    return [x, z];
  }
  const c = layout === 'bet' ? BET_C : POT_C;
  const n = k * DENOMS.length + RANK[d];
  const phase = rnd(seed, 77, 0, 0, 1) * Math.PI * 2;
  const r = c * Math.sqrt(n + 0.5);
  const a = phase + n * GOLDEN;
  return [r * Math.sin(a), r * Math.cos(a)];
}

/** Columns (and loose chips) for an amount; sum(count*DENOMS[denom]) === floor(amount). */
export function layoutColumns(amount: number, layout: PileLayout, seed = 1): ColumnSpec[] {
  const p = PARAMS[layout];
  const counts = breakdown(amount);
  const out: ColumnSpec[] = [];
  for (let d = 0; d < DENOMS.length; d++) {
    let n = counts[d];
    if (n <= 0) continue;
    let k = 0;
    const loose = Math.min(n, p.loosePerDenom);
    for (let l = 0; l < loose; l++, k++) {
      const [bx, bz] = slotPosition(layout, d, k, seed);
      out.push({
        denom: d,
        count: 1,
        x: bx + sgn(rnd(seed, d, k, 0, 2)) * p.colJitter,
        z: bz + 0.015 + sgn(rnd(seed, d, k, 0, 3)) * p.colJitter,
        slot: k,
        yaw: rnd(seed, d, k, 0, 4) * Math.PI * 2,
        loose: true,
      });
    }
    n -= loose;
    while (n > 0) {
      const cnt = Math.min(p.maxPerCol, n);
      const [bx, bz] = slotPosition(layout, d, k, seed);
      out.push({
        denom: d,
        count: cnt,
        x: bx + sgn(rnd(seed, d, k, 0, 2)) * p.colJitter,
        z: bz + sgn(rnd(seed, d, k, 0, 3)) * p.colJitter,
        slot: k,
        yaw: sgn(rnd(seed, d, k, 0, 4)) * p.colYaw,
        loose: false,
      });
      n -= cnt;
      k++;
    }
  }
  return out;
}

/** Every individual chip with its group-local transform. */
export function layoutChips(amount: number, layout: PileLayout, seed = 1, cols?: ColumnSpec[]): ChipSpec[] {
  const p = PARAMS[layout];
  const columns = cols ?? layoutColumns(amount, layout, seed);
  const out: ChipSpec[] = [];
  for (const c of columns) {
    if (c.loose) {
      const t = 0.05 + rnd(seed, c.denom, c.slot, 0, 5) * 0.07;
      const phi = rnd(seed, c.denom, c.slot, 0, 6) * Math.PI * 2;
      const tx = t * Math.sin(phi);
      const tz = t * Math.cos(phi);
      out.push({
        denom: c.denom,
        x: c.x,
        z: c.z,
        y: (CHIP_H / 2) * Math.cos(t) + CHIP_R * Math.sin(t),
        yaw: c.yaw,
        tiltX: tx,
        tiltZ: tz,
      });
      continue;
    }
    for (let i = 0; i < c.count; i++) {
      out.push({
        denom: c.denom,
        x: c.x + sgn(rnd(seed, c.denom, c.slot, i, 7)) * p.chipJitter,
        z: c.z + sgn(rnd(seed, c.denom, c.slot, i, 8)) * p.chipJitter,
        y: CHIP_H * (i + 0.5) + sgn(rnd(seed, c.denom, c.slot, i, 9)) * 0.00006,
        yaw: c.yaw + sgn(rnd(seed, c.denom, c.slot, i, 10)) * p.chipYaw,
        tiltX: 0,
        tiltZ: 0,
      });
    }
  }
  return out;
}

/** Height of the tallest column (a lone loose chip counts as one chip thick). */
export function chipStackHeight(amount: number, layout: PileLayout): number {
  let h = 0;
  for (const c of layoutColumns(amount, layout, 1)) h = Math.max(h, c.loose ? CHIP_H : c.count * CHIP_H);
  return h;
}

export interface PileExtents {
  top: [number, number, number];
  front: [number, number, number];
}

/** Top-centre of the tallest column and the point at the front edge of the pile. */
export function pileExtents(cols: ColumnSpec[]): PileExtents {
  if (cols.length === 0) return { top: [0, 0, 0], front: [0, 0, CHIP_R] };
  let best = cols[0];
  let bestH = -1;
  let front = cols[0];
  for (const c of cols) {
    const h = c.loose ? CHIP_H : c.count * CHIP_H;
    if (h > bestH + 1e-9) {
      bestH = h;
      best = c;
    }
    if (c.z > front.z) front = c;
  }
  return {
    top: [best.x, bestH, best.z],
    front: [front.x, CHIP_H * 0.5, front.z + CHIP_R],
  };
}
