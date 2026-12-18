/**
 * THE FOX: the strategic one. Position-aware tight-aggressive preflop, equity vs a narrowed range postflop,
 * a small discrete bet-size grid, mixed (randomised) frequencies, balanced-ish bluffing, check-raises,
 * and a tiny per-opponent stat table learned during the session.
 *
 * Deliberate, exploitable leaks (so a decent human can beat him):
 *  - ~9% of decisions are perturbed (equity noise)
 *  - bet sizing is predictable by street (flop 1/3-1/2, turn 3/4-ish, river big for value / smaller as a bluff)
 *  - gives up on the turn after a flop c-bet too often
 *  - over-folds to big river bets and to raises of his own bets
 *  - rarely 3-bet bluffs
 *
 * Tournament edition: stack depth in big blinds drives everything. Short (<= ~12 BB) he is a shove-or-fold player whose ranges come from the Nash-like
 * width table, widened by the blinds and the bubble, and he calls shoves from the exact table equity against the shover's range (adjusted by what he has
 * seen the shover do) compared with ICM-priced pot odds. Postflop he keeps his cheap Monte-Carlo equity, now with ICM-priced odds and commitment.
 */
import { DecisionContext, PlayerAction, PokerAI, SeatId } from './poker-types';
import { equity } from './poker-eval';
import {
  analyze, betFrac, betPot, chance, checkOrCall, clamp, costFrac, effBB, facingRaise, finalize, firstInShoveFold, isCommitted, limpersIn,
  needEquity, OppTracker, opponentsInHand, pct, pick, preHand, raiseAction, shove, sizeTo, TProfile, wetness,
} from './poker-ai-util';

/** Tunable knobs. */
export const FOX = {
  /** open-raise range cut-offs (percentile of hands) by position */
  open: { early: 0.21, middle: 0.25, late: 0.37, button: 0.5, sb: 0.4 } as Record<string, number>,
  /** big blind defence cut vs a normal open */
  bbDefend: 0.46,
  /** value 3-bet cut-off (AA..QQ,AK) and the "mixed" band */
  threeBetValue: 0.045,
  threeBetMixHi: 0.085,
  threeBetBluff: 0.035,
  /** share of decisions that are deliberately perturbed */
  noiseRate: 0.09,
  equityIters: 200,
  cbetDryIP: 0.62,
  cbetDryOOP: 0.5,
  cbetWet: 0.38,
  turnBarrelAir: 0.26,
  riverBluffBase: 0.12,
  /** shove/fold depth (big blinds); deeper than this he raises and re-shoves by equity up to `reshoveDepth` */
  pfDepth: 12.5,
  /** push/fold engine knobs */
  pushMult: 1,
  callPad: 0,
  icmShove: 1,
  icmCall: 1,
  /** open-raise sizes (big blinds) */
  openSizeIP: [[2.2, 4], [2.5, 4], [3, 2]] as ReadonlyArray<readonly [number, number]>,
  openSizeOOP: [[2.5, 3], [3, 5], [3.5, 1]] as ReadonlyArray<readonly [number, number]>,
};

interface OppStat {
  hands: number;
  vpip: number;
  pfr: number;
  faced: number;
  folds: number;
  bets: number;
  acts: number;
}
const blank = (): OppStat => ({ hands: 0, vpip: 0, pfr: 0, faced: 0, folds: 0, bets: 0, acts: 0 });

export class FoxAI implements PokerAI {
  private stats = new Map<SeatId, OppStat>();
  private lastHole: [number, number] | null = null;
  private seen = 0;
  private curStreet = 'preflop';
  private betNow = 0;
  private vpipDone = new Set<SeatId>();
  private pfrDone = new Set<SeatId>();
  private forceNew = false;

  constructor(_seatRng?: () => number) {
    void _seatRng;
  }

  /** The Fox's view of how wide each opponent raises/shoves relative to an average player (from what he has seen). */
  private oppRangeMult(seat: SeatId): number {
    return this.tracker.rangeMult(seat, 0.6, 5);
  }

  private readonly profile: TProfile = {
    pfDepth: FOX.pfDepth, pushMult: FOX.pushMult, maxWidth: 1, reshoveMult: 1, callPad: FOX.callPad, icmW: FOX.icmCall, rangeMult: 1, jitter: 0.04,
    oppMult: (seat: SeatId) => this.oppRangeMult(seat), oppFloor: (seat: SeatId) => this.tracker.rangeFloor(seat), stealMult: (c: DecisionContext) => this.tracker.stealMult(c, 1), icmShove: FOX.icmShove, reshoveDepth: 16, stickyEq: 0,
  };

  private readonly tracker = new OppTracker();

  newHand(): void {
    this.forceNew = true;
    this.tracker.newHand();
  }

  /* ------------------------- opponent model ------------------------- */

  private st(seat: SeatId): OppStat {
    let s = this.stats.get(seat);
    if (!s) {
      s = blank();
      this.stats.set(seat, s);
    }
    return s;
  }
  private vpipOf(seat: SeatId): number {
    const s = this.st(seat);
    return (s.vpip + 6 * 0.35) / (s.hands + 6);
  }
  private foldToBet(seat: SeatId): number {
    const s = this.st(seat);
    return (s.folds + 4 * 0.4) / (s.faced + 4);
  }

  private observe(ctx: DecisionContext): void {
    const h = ctx.hole;
    const sameHole = this.lastHole && this.lastHole[0] === h[0] && this.lastHole[1] === h[1];
    if (this.forceNew || !sameHole || ctx.history.length < this.seen) {
      this.forceNew = false;
      this.seen = 0;
      this.curStreet = 'preflop';
      this.betNow = 0;
      this.vpipDone.clear();
      this.pfrDone.clear();
      for (const o of ctx.opponents) this.st(o.seat).hands++;
    }
    this.lastHole = [h[0], h[1]];
    for (let i = this.seen; i < ctx.history.length; i++) {
      const r = ctx.history[i];
      if (r.street !== this.curStreet) {
        this.curStreet = r.street;
        this.betNow = 0;
      }
      if (r.kind === 'sb' || r.kind === 'bb') {
        this.betNow = Math.max(this.betNow, r.to);
        continue;
      }
      if (r.seat !== ctx.seat) {
        const s = this.st(r.seat);
        if (r.street === 'preflop') {
          if ((r.kind === 'call' || r.kind === 'raise') && !this.vpipDone.has(r.seat)) {
            this.vpipDone.add(r.seat);
            s.vpip++;
          }
          if (r.kind === 'raise' && !this.pfrDone.has(r.seat)) {
            this.pfrDone.add(r.seat);
            s.pfr++;
          }
        } else {
          s.acts++;
          if (this.betNow > 0) {
            s.faced++;
            if (r.kind === 'fold') s.folds++;
          }
          if (r.kind === 'raise') s.bets++;
        }
      }
      if (r.kind === 'raise') this.betNow = r.to;
    }
    this.seen = ctx.history.length;
  }

  /** How exploitable the opponents still in the hand look. */
  private read(ctx: DecisionContext): { bluffMult: number; thin: number; steal: number; tightBettor: boolean; looseBettor: boolean } {
    const live = ctx.opponents.filter((o) => !o.folded);
    let bluffMult = 1;
    let thin = 0;
    let steal = 0;
    let vSum = 0;
    for (const o of live) {
      const s = this.st(o.seat);
      const v = this.vpipOf(o.seat);
      vSum += v;
      if (s.faced >= 6 && this.foldToBet(o.seat) > 0.52) bluffMult *= live.length === 1 ? 1.7 : 1.25;
      if (s.hands >= 10 && v > 0.5) {
        bluffMult *= 0.35;
        thin += 0.04;
      }
    }
    const avg = live.length ? vSum / live.length : 0.35;
    if (avg < 0.2 && this.st(live[0]?.seat ?? 'pug').hands >= 10) steal = 0.05;
    let tightBettor = false;
    let looseBettor = false;
    if (ctx.lastAggressor && ctx.lastAggressor !== ctx.seat) {
      const s = this.st(ctx.lastAggressor);
      const v = this.vpipOf(ctx.lastAggressor);
      tightBettor = s.hands >= 10 && v < 0.2;
      looseBettor = s.hands >= 10 && v > 0.5;
    }
    return { bluffMult: clamp(bluffMult, 0.2, 2.2), thin, steal, tightBettor, looseBettor };
  }

  /* ----------------------------- decide ----------------------------- */

  decide(ctx: DecisionContext): PlayerAction {
    this.observe(ctx);
    this.tracker.observe(ctx);
    const a = ctx.street === 'preflop' ? this.preflop(ctx) : this.postflop(ctx);
    return finalize(ctx, a);
  }

  /* ----------------------------- preflop ---------------------------- */

  private preflop(ctx: DecisionContext): PlayerAction {
    const L = ctx.legal;
    const rng = ctx.rng;
    const h = preHand(ctx.hole);
    const p = h.p;
    const bb = ctx.bigBlind;
    const rd = this.read(ctx);
    const pos = ctx.position;
    const ip = pos === 'button' || pos === 'late';

    // perturb a little: sometimes mis-estimate how good the hand is
    const pn = chance(rng, FOX.noiseRate) ? clamp(p + (rng() - 0.5) * 0.18, 0, 1) : p;

    // tournament: short stacks are a shove-or-fold game (ranges from the depth table, bubble and blind pressure included)
    const sf = firstInShoveFold(ctx, this.profile);
    if (sf) return sf;
    if (ctx.preflopRaises >= 2) {
      const fr = facingRaise(ctx, this.profile, { maxDepth: 30 });
      if (fr) return fr;
    }
    const eff = effBB(ctx);
    const headsUp = ctx.playersInHand === 2 && ctx.opponents.filter((o) => !o.folded).length === 1 && (ctx.tournament?.headsUp ?? ctx.opponents.length === 1);

    if (ctx.preflopRaises <= 1) {
      // unopened, or limpers only
      const limpers = limpersIn(ctx);
      if (pos === 'bb') {
        if (limpers > 0 && pn < 0.16 && chance(rng, 0.65) && L.canRaise) return raiseAction(Math.round(bb * (3.5 + limpers)));
        return checkOrCall(ctx);
      }
      let cut = FOX.open[pos] ?? 0.25;
      if (headsUp) cut = 0.8;
      // the shorter the stack the fewer hands are worth a raise that has to fold to a shove
      cut *= clamp(0.55 + (eff - FOX.pfDepth) / 22, 0.55, 1);
      cut += rd.steal;
      if (limpers > 0) cut = Math.min(cut, 0.28) - 0.02;
      const edge = Math.abs(pn - cut) < 0.03;
      const wantsOpen = pn < cut - (edge ? 0.0 : 0) && (!edge || chance(rng, 0.55));
      if (wantsOpen && L.canRaise) {
        const mult = pick(rng, ip ? FOX.openSizeIP : FOX.openSizeOOP) + limpers;
        return raiseAction(Math.round(bb * mult));
      }
      if (pos === 'sb' && pn < 0.5 && chance(rng, 0.3)) return checkOrCall(ctx);
      return this.foldOrCheck(ctx);
    }

    const raises = ctx.preflopRaises;
    const callCost = L.callAmount;
    const cf = costFrac(ctx);
    const facingBB = ctx.currentBet / bb;

    if (raises === 2) {
      // single raise in front
      if (pn < FOX.threeBetValue) {
        if (chance(rng, 0.14) && !L.isOpeningBet && cf < 0.2) return { kind: 'call' }; // sometimes trap
        return this.threeBet(ctx, ip);
      }
      if (pn < FOX.threeBetMixHi) {
        if (L.canRaise && chance(rng, ip ? 0.3 : 0.22)) return this.threeBet(ctx, ip);
        return cf < 0.22 ? { kind: 'call' } : this.foldOrCheck(ctx);
      }
      // light 3-bet bluff: suited wheel aces / suited connectors, rarely
      const bluffy = h.suited && (h.hi === 12 || (h.gap === 0 && h.hi >= 4 && h.hi <= 9));
      if (bluffy && pn < 0.3 && L.canRaise && chance(rng, FOX.threeBetBluff * rd.bluffMult)) return this.threeBet(ctx, ip);
      let callCut = pos === 'bb' ? FOX.bbDefend : ip ? 0.25 : pos === 'sb' ? 0.1 : 0.14;
      callCut -= Math.max(0, facingBB - 3) * 0.035; // bigger opens get fewer calls
      if (cf > 0.2) callCut *= 0.5;
      if (pos === 'bb') callCut += callCost <= bb ? 0.1 : 0;
      if (pn < callCut && callCost <= ctx.stack) return { kind: 'call' };
      return this.foldOrCheck(ctx);
    }

    // 3-bet or more in front
    if (pn < 0.014) {
      if (raises >= 4 || cf > 0.35) return L.canRaise ? shove(ctx) : { kind: 'call' };
      return L.canRaise ? raiseAction(Math.round(ctx.currentBet * 2.3)) : { kind: 'call' };
    }
    if (pn < 0.035) {
      if (raises === 3 && chance(rng, 0.3) && L.canRaise && cf < 0.3) return raiseAction(Math.round(ctx.currentBet * 2.3));
      return cf < 0.45 ? { kind: 'call' } : chance(rng, 0.4) ? { kind: 'call' } : this.foldOrCheck(ctx);
    }
    if (pn < 0.07 && cf < 0.16 && raises === 3 && chance(rng, 0.55)) return { kind: 'call' };
    return this.foldOrCheck(ctx);
  }

  private foldOrCheck(ctx: DecisionContext): PlayerAction {
    return ctx.legal.canCheck ? { kind: 'check' } : { kind: 'fold' };
  }

  private threeBet(ctx: DecisionContext, ip: boolean): PlayerAction {
    const mult = ip ? 3 : 3.6 + ctx.rng() * 0.8;
    let to = ctx.currentBet * mult;
    if (ctx.preflopRaises >= 2) to += limpersIn(ctx) * 0; // squeeze size kept simple
    return raiseAction(Math.round(to));
  }

  /* ----------------------------- postflop --------------------------- */

  private postflop(ctx: DecisionContext): PlayerAction {
    const L = ctx.legal;
    const rng = ctx.rng;
    const n = opponentsInHand(ctx);
    const info = analyze(ctx.hole, ctx.board);
    const rd = this.read(ctx);
    const facing = L.callAmount > 0;
    const ip = ctx.playersYetToAct === 0;
    const bf = betFrac(ctx);
    const street = ctx.street;
    const wet = wetness(ctx.board);
    const dry = wet < 0.8;
    const iters = n >= 3 ? Math.round(FOX.equityIters * 0.75) : FOX.equityIters;

    // narrowed range for opponents
    let cut: number;
    if (facing) {
      cut = street === 'flop' ? 0.55 : street === 'turn' ? 0.42 : 0.33;
      if (bf > 0.75) cut *= 0.8;
      else if (bf < 0.4) cut *= 1.25;
      if (rd.tightBettor) cut *= 0.72;
      if (rd.looseBettor) cut *= 1.6;
      if (ctx.myBet > 0) cut *= 0.8; // they raised me
    } else cut = 0.72;
    cut = clamp(cut, 0.08, 1);
    const filter = cut >= 0.99 ? undefined : (a: number, b: number) => pct(a, b) < cut;
    let eq = equity(ctx.hole, ctx.board, n, iters, rng, filter);
    if (chance(rng, FOX.noiseRate)) eq = clamp(eq + (rng() - 0.5) * 0.22, 0, 1);

    const pfa = ctx.preflopRaiser === ctx.seat;
    const valueHi = Math.max(0.5, 0.75 - 0.08 * (n - 1));
    const thinHi = valueHi - 0.14 - rd.thin;
    const nothing = !info.made && !info.draw;

    if (!facing) {
      if (!L.canRaise) return { kind: 'check' };
      const sizeFor = (value: boolean): number => {
        if (street === 'flop') return dry ? 0.33 : 0.5;
        if (street === 'turn') return value ? 0.75 : 0.5;
        return value ? (eq > 0.88 && chance(rng, 0.4) ? 1.0 : 0.75) : 0.5;
      };
      if (eq >= valueHi) {
        const slow = street !== 'river' && dry && info.cat >= 3 && chance(rng, 0.12);
        if (!slow && chance(rng, ip ? 0.85 : 0.78)) return betPot(ctx, sizeFor(true));
        return { kind: 'check' };
      }
      if (eq >= thinHi) {
        if (chance(rng, ip ? 0.42 : 0.3)) return betPot(ctx, street === 'river' ? 0.5 : 0.33 + rng() * 0.17);
        return { kind: 'check' };
      }
      if (street !== 'river' && info.strongDraw && chance(rng, (ip ? 0.5 : 0.4) * Math.min(1.3, rd.bluffMult))) return betPot(ctx, street === 'flop' ? 0.5 : 0.66);
      if (street !== 'river' && info.gut && chance(rng, 0.2 * rd.bluffMult)) return betPot(ctx, 0.4);
      // c-bets / barrels / river bluffs with nothing much
      if (street === 'flop' && pfa && n <= 2) {
        const base = dry ? (ip ? FOX.cbetDryIP : FOX.cbetDryOOP) : FOX.cbetWet;
        const nm = n === 2 ? 0.4 : 1;
        if (chance(rng, clamp(base * nm * rd.bluffMult, 0, 0.9))) return betPot(ctx, dry ? 0.33 : 0.5);
        return { kind: 'check' };
      }
      if (street === 'turn' && ctx.wasAggressorLastStreet && n === 1) {
        if (nothing && chance(rng, FOX.turnBarrelAir * rd.bluffMult)) return betPot(ctx, 0.66);
        return { kind: 'check' };
      }
      if (street === 'river' && n === 1 && nothing) {
        const size = 0.5;
        const ratio = size / (1 + 2 * size);
        const p = (FOX.riverBluffBase + (info.hasAce ? 0.05 : 0)) * rd.bluffMult * (ratio / 0.25);
        if (chance(rng, clamp(p, 0, 0.35))) return betPot(ctx, size);
      }
      return { kind: 'check' };
    }

    // facing a bet
    const callAmt = L.callAmount;
    const potOdds = needEquity(ctx, 1); // pot odds priced with ICM (bubble!)
    let need = potOdds + (street === 'flop' ? -0.02 : street === 'turn' ? 0 : 0.01);
    if (street === 'river' && bf > 0.8) need += 0.06; // leak: over-folds big river bets
    if (ctx.myBet > 0) need += 0.06; // leak: over-folds when raised
    if (rd.looseBettor) need -= 0.03;
    if (rd.tightBettor && bf > 0.5) need += 0.03;
    const allIn = callAmt >= ctx.stack;

    const valueRaise = Math.max(0.62, valueHi + 0.06);
    if (eq >= valueRaise && L.canRaise && !allIn) {
      if (chance(rng, street === 'river' ? 0.5 : 0.45)) return raiseAction(sizeTo(ctx, street === 'river' ? 0.75 : 0.66));
      return { kind: 'call' };
    }
    // semi-bluff / check-raise bluff
    if (L.canRaise && !allIn && street !== 'river' && ctx.myBet === 0) {
      if (info.strongDraw && eq > need - 0.12 && chance(rng, (ip ? 0.14 : 0.24) * Math.min(1.3, rd.bluffMult))) return raiseAction(sizeTo(ctx, 0.75));
      if (nothing && !ip && n === 1 && chance(rng, 0.03 * rd.bluffMult)) return raiseAction(sizeTo(ctx, 0.75));
    }
    // pot committed (a bet of a third of the stack or more with a decent hand): folding would throw away too much
    if (isCommitted(ctx) && eq >= need - 0.08 && (info.made || info.draw || eq >= 0.4)) {
      return eq >= 0.62 && L.canRaise && !allIn && ctx.stack - callAmt < ctx.pot ? shove(ctx) : { kind: 'call' };
    }
    const margin = eq - need;
    if (margin > 0.03) return { kind: 'call' };
    if (margin > -0.03 && chance(rng, 0.5)) return { kind: 'call' };
    return { kind: 'fold' };
  }
}

export function createFox(rng?: () => number): PokerAI {
  return new FoxAI(rng);
}
