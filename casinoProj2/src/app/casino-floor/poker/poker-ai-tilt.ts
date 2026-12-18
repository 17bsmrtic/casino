/**
 * THE TILT MONSTER - a "steamer". Tight-aggressive while calm, loosening with every notch of his anger bar:
 * from 0.7 up he plays nearly every hand, over-bets, shoves and calls too much; at 0.95+ it is pure rage.
 * Tournament: his depth-driven shove/fold game gets wider with his anger (stack-aware, never random nonsense), and when the bar is full
 * but only two players are left (no bullets) he goes BERSERK: shoves or raises with almost anything, never folds to a small bet.
 * Always a legal player (the shared helpers repair anything odd).
 */
import { DecisionContext, PlayerAction, PokerAI } from './poker-types';
import {
  allInPct, analyze, betFrac, betPot, chance, checkOrCall, checkOrFold, clamp, costFrac, effBB, facingRaise, finalize, firstInShoveFold,
  isCommitted, isHeadsUp, limpersIn, myTotal, opponentsInHand, pick, preHand, raiseAction, shove, sizeTo, TProfile,
} from './poker-ai-util';

/** Knobs of the Tilt Monster (everything is a function of the anger level 0..1). */
export const TILT_AI = {
  /** share of starting hands he plays when calm / at the top of the range just below rage */
  playCutCalm: 0.35,
  playCutAngry: 0.92,
  /** the level where he is at his loosest short of rage */
  looseFull: 0.75,
  /** at or above this level he plays absolutely everything */
  rage: 0.95,
  /** probability of a raise with a playable hand: base + slope * level */
  aggrBase: 0.45,
  aggrSlope: 0.4,
  /** shove frequency at rage */
  rageShove: 0.3,
  /** berserk: share of hands he shoves / raises first in (heads-up) and the chance he re-shoves a raise he calls */
  berserkOpen: 0.94,
  berserkBBShove: 0.6,
  berserkReshove: 0.4,
};

const smooth = (a: number, b: number, x: number): number => {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};

export interface TiltAware {
  setTilt(level: number): void;
  /** Heads-up with a full bar: no bullets, so he plays like a maniac. The game also sets `ctx.tournament.berserk`; either one switches it on. */
  setBerserk?(on: boolean): void;
}

export class TiltAI implements PokerAI, TiltAware {
  private level = 0.1;
  private berserkFlag = false;
  /** per-hand mood so he is not a metronome */
  private mood = 0;
  private fresh = true;

  setTilt(level: number): void {
    this.level = clamp(Number.isFinite(level) ? level : 0, 0, 1);
  }

  setBerserk(on: boolean): void {
    this.berserkFlag = !!on;
  }

  newHand(): void {
    this.fresh = true;
  }

  decide(ctx: DecisionContext): PlayerAction {
    // the mood only nudges thresholds slightly; all randomness goes through ctx.rng for reproducibility
    if (this.fresh) { this.fresh = false; this.mood = ctx.rng() * 2 - 1; }
    const berserk = this.berserkFlag || ctx.tournament?.berserk === true;
    if (berserk) return finalize(ctx, ctx.street === 'preflop' ? this.berserkPre(ctx) : this.berserkPost(ctx));
    return finalize(ctx, ctx.street === 'preflop' ? this.pre(ctx) : this.post(ctx));
  }

  private get playCut(): number {
    const l = this.level;
    if (l >= TILT_AI.rage) return 1.01;
    const cut = TILT_AI.playCutCalm + (TILT_AI.playCutAngry - TILT_AI.playCutCalm) * smooth(0.1, TILT_AI.looseFull, l);
    return clamp(cut + this.mood * 0.02, 0.1, 1);
  }

  private get aggr(): number {
    return clamp(TILT_AI.aggrBase + TILT_AI.aggrSlope * this.level, 0, 0.98);
  }

  /** The push/fold engine's parameters for the current anger level: calm = a sound short-stack player, angry = wide, sticky, ICM-blind. */
  private get profile(): TProfile {
    const lv = this.level;
    return {
      pfDepth: 11 + 9 * lv,
      pushMult: 1 + 1.3 * lv * lv,
      maxWidth: clamp(0.55 + 0.42 * lv, 0.55, 0.97),
      reshoveMult: 0.6 + 1.2 * lv,
      callPad: -0.22 * lv,
      icmW: 0.5 * (1 - lv),
      rangeMult: 1 + 0.7 * lv,
      jitter: 0.08,
      reshoveDepth: 12 + 8 * lv,
      stickyEq: lv >= 0.55 ? 0.38 : 0,
    };
  }

  /* ------------------------------ berserk ------------------------------ */

  private berserkPre(ctx: DecisionContext): PlayerAction {
    const L = ctx.legal;
    const rng = ctx.rng;
    const p = allInPct(ctx.hole[0], ctx.hole[1]);
    const bb = ctx.bigBlind;
    const eff = effBB(ctx);
    const total = myTotal(ctx);
    if (L.callAmount > 0 && ctx.preflopRaises >= 2) {
      const cost = L.callAmount / Math.max(1, total);
      const small = cost <= 0.3 || L.callAmount <= 2.5 * bb;
      const aggressor = ctx.opponents.find((o) => o.seat === (ctx.lastAggressor ?? ctx.preflopRaiser));
      const theyShoved = !!aggressor && aggressor.allIn;
      if (small) return L.canRaise && !theyShoved && chance(rng, 0.6) ? shove(ctx) : { kind: 'call' };
      // a big bet: he only lets go of the very worst hands (and sometimes not even those)
      if (p < 0.7 || chance(rng, 0.25)) return L.canRaise && !theyShoved && chance(rng, TILT_AI.berserkReshove) ? shove(ctx) : { kind: 'call' };
      return { kind: 'fold' };
    }
    // nobody has raised yet
    if (L.canCheck) {
      if (L.canRaise && chance(rng, TILT_AI.berserkBBShove)) return eff > 25 ? raiseAction(Math.round(bb * (3 + limpersIn(ctx)))) : shove(ctx);
      return { kind: 'check' };
    }
    if (!L.canRaise) return { kind: 'call' };
    if (p < TILT_AI.berserkOpen || chance(rng, 0.3)) {
      if (eff > 25 && chance(rng, 0.5)) return raiseAction(Math.round(bb * pick(rng, [[3, 3], [4, 3], [5, 1]] as const) + limpersIn(ctx) * bb));
      return shove(ctx);
    }
    return chance(rng, 0.25) ? { kind: 'call' } : { kind: 'fold' };
  }

  private berserkPost(ctx: DecisionContext): PlayerAction {
    const L = ctx.legal;
    const rng = ctx.rng;
    const info = analyze(ctx.hole, ctx.board);
    const bf = betFrac(ctx);
    const piece = info.made || info.draw;
    if (!L.callAmount) {
      if (!L.canRaise) return { kind: 'check' };
      if (chance(rng, 0.45) || isCommitted(ctx)) return shove(ctx);
      if (chance(rng, 0.88)) return betPot(ctx, pick(rng, [[0.75, 3], [1.1, 4], [1.6, 2]] as const));
      return { kind: 'check' };
    }
    const allIn = L.callAmount >= ctx.stack;
    const small = bf <= 0.9 || L.callAmount <= 0.3 * (ctx.stack + ctx.myBet) || L.callAmount <= 2.5 * ctx.bigBlind;
    if (small) return L.canRaise && !allIn && chance(rng, 0.35) ? shove(ctx) : { kind: 'call' };
    if (piece || isCommitted(ctx) || chance(rng, 0.45)) return L.canRaise && !allIn && chance(rng, 0.25) ? shove(ctx) : { kind: 'call' };
    return { kind: 'fold' };
  }

  /* ------------------------------ normal play ------------------------------ */

  private pre(ctx: DecisionContext): PlayerAction {
    const L = ctx.legal;
    const rng = ctx.rng;
    const lv = this.level;
    const h = preHand(ctx.hole);
    const bb = ctx.bigBlind;
    const cf = costFrac(ctx);
    const raised = ctx.preflopRaises >= 2;
    const plays = h.p < Math.max(this.playCut, isHeadsUp(ctx) ? 0.65 : 0) || h.premium;
    const raging = lv >= TILT_AI.rage;

    const prof = this.profile;
    if (raging && L.canRaise && chance(rng, TILT_AI.rageShove)) return shove(ctx);
    const sf = firstInShoveFold(ctx, prof);
    if (sf) return sf;
    if (raised) {
      const fr = facingRaise(ctx, prof, { maxDepth: isHeadsUp(ctx) ? 30 : prof.pfDepth + 2 });
      if (fr) return fr;
    }

    if (!raised) {
      if (L.canRaise && (h.premium || (plays && chance(rng, this.aggr)) || (!plays && L.canCheck && chance(rng, lv * 0.2)))) {
        const mult = pick(rng, [[2.5, 3], [3, 4], [4, 2], [5, 1]] as const) + lv * 2.5;
        return raiseAction(Math.round(bb * mult + limpersIn(ctx) * bb));
      }
      if (L.canCheck) return { kind: 'check' };
      return plays ? { kind: 'call' } : { kind: 'fold' };
    }

    // facing a raise (or a re-raise)
    if (h.premium && L.canRaise && ctx.preflopRaises <= 3) return raiseAction(Math.round(ctx.currentBet * pick(rng, [[2.6, 3], [3.2, 2]] as const)));
    if (!h.premium && lv >= 0.55 && L.canRaise && ctx.preflopRaises === 2 && cf < 0.5 && chance(rng, (lv - 0.4) * 0.5)) {
      return raiseAction(Math.round(ctx.currentBet * 3));
    }
    // how much of his stack he is willing to pay: tight when calm, anything when angry
    const maxCost = 0.18 + 0.75 * lv;
    const callCut = this.playCut * (0.45 + 0.55 * lv);
    if (raging || (h.p < callCut && cf <= maxCost) || (h.premium && cf <= 0.9)) return { kind: 'call' };
    return checkOrFold(ctx);
  }

  private post(ctx: DecisionContext): PlayerAction {
    const L = ctx.legal;
    const rng = ctx.rng;
    const lv = this.level;
    const info = analyze(ctx.hole, ctx.board);
    const n = opponentsInHand(ctx);
    const street = ctx.street;
    const monster = info.made && info.cat >= 3;
    const strong = info.made && (info.cat >= 2 || info.pairKind === 'overpair' || (info.pairKind === 'top' && info.kicker >= 9));
    const medium = info.made && !strong;
    const draw = info.draw && street !== 'river';
    const raging = lv >= TILT_AI.rage;
    const sizes: ReadonlyArray<readonly [number, number]> = lv < 0.4
      ? [[0.5, 4], [0.66, 4], [0.85, 2]]
      : lv < 0.75
        ? [[0.66, 3], [0.85, 4], [1.1, 3]]
        : [[0.85, 2], [1.2, 4], [1.8, 3]];

    if (!L.callAmount) {
      if (!L.canRaise) return { kind: 'check' };
      if (raging && chance(rng, TILT_AI.rageShove + 0.2)) return shove(ctx);
      if (strong) return chance(rng, monster ? 0.92 : 0.82) ? betPot(ctx, pick(rng, sizes)) : { kind: 'check' };
      if (medium) return chance(rng, 0.28 + 0.55 * lv - (n > 2 ? 0.15 : 0)) ? betPot(ctx, pick(rng, sizes) * 0.8) : { kind: 'check' };
      if (draw) return chance(rng, 0.4 + 0.45 * lv) ? betPot(ctx, pick(rng, sizes)) : { kind: 'check' };
      const bluff = 0.05 + 0.5 * lv * lv - (n > 2 ? 0.08 * (1 - lv) : 0);
      return chance(rng, bluff) ? betPot(ctx, pick(rng, sizes)) : { kind: 'check' };
    }

    const bf = betFrac(ctx);
    const allIn = L.callAmount >= ctx.stack;
    const committed = isCommitted(ctx);
    if (raging && !allIn && L.canRaise && chance(rng, TILT_AI.rageShove)) return shove(ctx);
    if (strong) {
      if (L.canRaise && !allIn && chance(rng, 0.35 + 0.4 * lv + (monster ? 0.2 : 0))) return raiseAction(sizeTo(ctx, pick(rng, sizes)));
      if (committed) return { kind: 'call' };
      if (!monster && !raging && street === 'river' && bf > 1.3 && chance(rng, 0.45 * (1 - lv))) return { kind: 'fold' };
      return { kind: 'call' };
    }
    if (medium) {
      const lim = (street === 'flop' ? 0.75 : street === 'turn' ? 0.6 : 0.5) + 1.4 * lv;
      if (L.canRaise && !allIn && chance(rng, 0.04 + 0.2 * lv * lv)) return raiseAction(sizeTo(ctx, 0.8));
      if (bf <= lim || raging || (committed && bf <= 2)) return { kind: 'call' };
      return chance(rng, 0.2 * lv) ? { kind: 'call' } : { kind: 'fold' };
    }
    if (draw) {
      const eq = info.outs * (street === 'flop' ? 0.04 : 0.021);
      const odds = L.callAmount / (ctx.pot + L.callAmount);
      if (L.canRaise && !allIn && chance(rng, 0.12 + 0.35 * lv)) return raiseAction(sizeTo(ctx, pick(rng, sizes)));
      if (eq + lv * 0.25 > odds || (committed && info.strongDraw)) return { kind: 'call' };
      return chance(rng, lv * 0.5) ? { kind: 'call' } : { kind: 'fold' };
    }
    // air
    if (L.canRaise && !allIn && chance(rng, 0.02 + 0.3 * lv * lv)) return raiseAction(sizeTo(ctx, pick(rng, sizes)));
    if (raging) return chance(rng, 0.6) ? { kind: 'call' } : { kind: 'fold' };
    if (bf <= 0.5 && chance(rng, 0.1 + 0.55 * lv)) return { kind: 'call' };
    if (chance(rng, Math.max(0, lv - 0.45) * 0.6)) return checkOrCall(ctx);
    return checkOrFold(ctx);
  }
}
