/**
 * The Tilt Monster's anger bar as a pure model (no timers, no Angular / Three). The game feeds it from hand results and
 * actions; it only knows numbers and seats, so it is fully unit-testable.
 *
 * Tournament rules that live in the game, not here: no bullets heads-up (a full bar stays full: `full`), and the desperation shot
 * (the game raises the bar with `add(1, winner, "Busted by X")` and names the victim itself instead of using resolveVictim).
 */
import { SeatId, TILT_SEAT } from './poker-types';

/**
 * Every tunable of the tilt meter in one place. Mutable on purpose: the unit tests override them.
 * The contract's first-draft numbers (loseBase 0.07, foldAfterInvest 0.05, reraised 0.03, winCalm 0.12, handCalm 0.01 ...) gave ONE kill per
 * ~280 hands in simulation (the monster only reaches a showdown in ~4% of the hands), so they were scaled up and the creeping sources
 * `pressure` / `lostPot*` were added; see tests/README.md for the measured numbers.
 */
export const TILT = {
  /** level when the human sits down */
  startLevel: 0.10,
  /** level after a kill */
  afterKill: 0.35,

  /** he contests a showdown and loses: base + scale * min(1, chipsLost / max(minStack, stackAtHandStart)) */
  loseBase: 0.3,
  loseScale: 0.4,
  loseMinStack: 40,
  /** multiplier when his losing hand was two pair or better (a bad beat) */
  badBeatMult: 1.5,
  /** extra for the winner when he lost an all-in */
  allInLossExtra: 0.2,
  /** he folds on the flop/turn/river after having put chips in, facing a bet or raise by X */
  foldAfterInvest: 0.12,
  /** somebody raises over HIS bet */
  reraised: 0.06,
  /** (addition to the contract, needed to hit the tuning target) somebody else bets/raises while he is still in the hand: small creeping annoyance */
  pressure: 0.05,
  /** (addition) he loses a pot WITHOUT a showdown after having put in at least `lostPotMinChips`: base + scale * min(1, lost / max(loseMinStack, stack)), cause = the winner */
  lostPotBase: 0.12,
  lostPotScale: 0.3,
  lostPotMinChips: 4,

  /** he wins a pot: winCalm * clamp(netProfit / winRefChips, winScaleMin, winScaleMax) */
  winCalm: 0.04,
  winRefChips: 40,
  winScaleMin: 0.3,
  winScaleMax: 1.5,
  /** every finished hand */
  handCalm: 0.004,

  /** "recent contributors" memory: every finished hand the per-seat contribution is multiplied by this */
  contributionDecay: 0.85,
  /** the displayed target is forgotten when the level falls below this */
  targetForgetBelow: 0.15,
};

export interface TiltChange {
  level: number;
  delta: number;
  cause: SeatId | null;
  reason: string;
}

export class TiltMeter {
  private _level: number;
  private _target: SeatId | null = null;
  private _pending = false;
  private crossingCause: SeatId | null = null;
  private contrib = new Map<SeatId, number>();
  /** Called for every real change (delta !== 0), after the level has been updated. */
  onChange: ((c: TiltChange) => void) | null = null;
  /** Every change since the last reset() (useful for tests and logging). */
  readonly log: TiltChange[] = [];
  /** Keep at most this many log lines. */
  logLimit = 400;

  constructor(start: number = TILT.startLevel) {
    this._level = clamp01(start);
  }

  get level(): number { return this._level; }
  /** Who he is angriest at (who raised the bar last), or null. */
  get target(): SeatId | null { return this._target; }
  /** The bar has been full and the kill has not happened yet. */
  get pending(): boolean { return this._pending; }
  /**
   * The bar is full right now. Heads-up this is "berserk": there are no bullets for two players, so the bar simply stays full
   * (calm() is locked while it is full) and the monster plays like a maniac instead of aiming.
   */
  get full(): boolean { return this._level >= 1; }
  /** The seat responsible for the crossing delta (may be tilt himself / null / dead: use resolveVictim). */
  get pendingCause(): SeatId | null { return this._pending ? this.crossingCause : null; }

  /** Recent contribution of a seat (decayed sum of the positive deltas it caused). */
  contributionOf(seat: SeatId): number { return this.contrib.get(seat) ?? 0; }

  reset(level: number = TILT.startLevel): void {
    this._level = clamp01(level);
    this._target = null;
    this._pending = false;
    this.crossingCause = null;
    this.contrib.clear();
    this.log.length = 0;
  }

  /** Raise the bar. Returns the real change (clamped at 1). Positive deltas only; anything <= 0 is ignored. */
  add(delta: number, cause: SeatId | null, reason: string): number {
    if (!(delta > 0)) return 0;
    if (cause && cause !== TILT_SEAT) {
      this.contrib.set(cause, (this.contrib.get(cause) ?? 0) + delta);
      this._target = cause;
    }
    const before = this._level;
    this._level = Math.min(1, before + delta);
    const real = this._level - before;
    if (this._level >= 1 && !this._pending) {
      this._pending = true;
      this.crossingCause = cause;
    }
    if (real > 0) this.emit({ level: this._level, delta: real, cause, reason });
    return real;
  }

  /** Lower the bar. No effect once the bar is full (a kill is coming). Returns the real change (negative or 0). */
  calm(amount: number, reason: string, cause: SeatId | null = null): number {
    if (this._pending || !(amount > 0)) return 0;
    const before = this._level;
    this._level = Math.max(0, before - amount);
    if (this._level < TILT.targetForgetBelow) this._target = null;
    const real = this._level - before;
    if (real < 0) this.emit({ level: this._level, delta: real, cause, reason });
    return real;
  }

  /** End of a hand: forget old contributions a little. */
  decayContributions(): void {
    for (const [s, v] of this.contrib) {
      const n = v * TILT.contributionDecay;
      if (n < 0.001) this.contrib.delete(s);
      else this.contrib.set(s, n);
    }
  }

  /**
   * Who dies. The seat that pushed the bar over the top; if that was the monster himself, nobody or somebody not at the table
   * any more, the living seat with the largest recent contribution; if nobody contributed, a random living seat.
   * `living` must not contain the monster. Returns null only when `living` is empty.
   */
  resolveVictim(living: readonly SeatId[], rng: () => number = Math.random): SeatId | null {
    const cand = living.filter(s => s !== TILT_SEAT);
    if (cand.length === 0) return null;
    const c = this.crossingCause;
    if (c && cand.includes(c)) return c;
    let best: SeatId | null = null;
    let bestV = 0;
    for (const s of cand) {
      const v = this.contributionOf(s);
      if (v > bestV) { bestV = v; best = s; }
    }
    if (best) return best;
    return cand[Math.min(cand.length - 1, Math.floor(rng() * cand.length))];
  }

  /** The kill is done: back to afterKill level, pending cleared, contributions halved. */
  afterKill(): void {
    this._pending = false;
    this.crossingCause = null;
    this._target = null;
    for (const [s, v] of this.contrib) this.contrib.set(s, v * 0.5);
    const before = this._level;
    this._level = clamp01(TILT.afterKill);
    if (this._level !== before) this.emit({ level: this._level, delta: this._level - before, cause: null, reason: 'Calms down' });
  }

  private emit(c: TiltChange): void {
    if (this.log.length < this.logLimit) this.log.push(c);
    if (this.onChange) this.onChange(c);
  }
}

function clamp01(x: number): number { return Math.max(0, Math.min(1, x)); }
