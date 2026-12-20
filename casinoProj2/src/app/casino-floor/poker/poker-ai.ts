/**
 * The computer players of the casino poker table (freeze-out tournament edition).
 *   createAI(seat, rng?)  -> PokerAI
 *   describeStyle(seat)   -> one-line character description (tooltips)
 * Plain TypeScript; all randomness goes through ctx.rng so games and tests are reproducible.
 *
 * Tournament play (6 players, 200 chips each, blinds 5/10 rising every 2 minutes) is mostly SHORT-STACK poker: at level 2 everybody has 10 big blinds.
 * Every personality therefore sits on the shared push/fold engine of poker-ai-util.ts (shove widths by depth, call-offs from the table equity against
 * the shover's likely range, ICM) and only differs in how it parameterises it (TProfile) and in its "normal" game while the stacks are still deep.
 */
import { DecisionContext, PlayerAction, PokerAI, SeatId } from './poker-types';
import {
  analyze, betFrac, betPot, chance, checkOrCall, checkOrFold, costFrac, facingRaise, finalize, firstInShoveFold, isCommitted,
  isHeadsUp, limpersIn, minRaise, OppTracker, opponentsInHand, pick, preHand, pressureMult, raiseAction, shove, sizeTo, TProfile,
} from './poker-ai-util';
import { FoxAI } from './poker-ai-fox';
import { TiltAI } from './poker-ai-tilt';
import { AllanAI } from './poker-ai-allan';

export { FOX } from './poker-ai-fox';
export { TILT_AI, TiltAI } from './poker-ai-tilt';
export { ALLAN, AllanAI } from './poker-ai-allan';
export type { TiltAware } from './poker-ai-tilt';

/* ====================================================================
 *  FISH - loose-passive: limps a lot, calls with any piece, gets his chips in with weak hands
 * ==================================================================== */
export const FISH = {
  /** plays the top ~40% of hands (mostly by limping / calling) */
  playCut: 0.4,
  /** he calls a raise with hands up to this percentile when it costs at most callRaiseFrac of his stack */
  callRaiseCut: 0.34,
  callRaiseFrac: 0.32,
  /** how big a raise (in big blinds) he still calls with a medium hand */
  mediumCallBB: 5,
  /** postflop: folds a non-strong piece to bets bigger than this fraction of pot */
  hugeBetFrac: 1.25,
  /** river all-in bigger than this share of his stack folds without two pair+ */
  riverShoveStackFrac: 0.6,
  tinyBetCall: 0.2,
  premiumRaise: 0.45,
  /** the push/fold engine, loosely: shoves late and wide, calls too much, ignores the bubble */
  profile: {
    pfDepth: 6.5, pushMult: 1.15, maxWidth: 0.92, reshoveMult: 0.3, callPad: -0.05, icmW: 0.1, rangeMult: 1.2, jitter: 0.22,
    reshoveDepth: 6, stickyEq: 0.44,
  } as TProfile,
};

class FishAI implements PokerAI {
  decide(ctx: DecisionContext): PlayerAction {
    return finalize(ctx, ctx.street === 'preflop' ? this.pre(ctx) : this.post(ctx));
  }

  private pre(ctx: DecisionContext): PlayerAction {
    const L = ctx.legal;
    const rng = ctx.rng;
    const h = preHand(ctx.hole);
    const bb = ctx.bigBlind;
    const cost = L.callAmount;
    const cf = costFrac(ctx);
    const raised = ctx.preflopRaises >= 2;

    const sf = firstInShoveFold(ctx, FISH.profile);
    if (sf) return sf;
    if (raised) {
      const fr = facingRaise(ctx, FISH.profile, { maxDepth: isHeadsUp(ctx) ? 20 : 9 });
      if (fr) return fr;
    }

    if (!raised) {
      if (h.premium && L.canRaise && chance(rng, FISH.premiumRaise)) {
        return raiseAction(Math.round(bb * (2.5 + limpersIn(ctx) * 0.5 + (rng() < 0.4 ? 0.5 : 0))));
      }
      if (L.canCheck) return { kind: 'check' };
      if (h.p < (isHeadsUp(ctx) ? 0.7 : FISH.playCut)) return { kind: 'call' };
      if (h.p < 0.55 && cost <= bb && chance(rng, 0.2)) return { kind: 'call' };
      return { kind: 'fold' };
    }

    const raiseBB = ctx.currentBet / bb;
    const threeBetPlus = ctx.preflopRaises >= 3;
    if (h.premium) {
      if (!threeBetPlus && L.canRaise && cf < 0.1 && chance(rng, 0.12)) return minRaise(ctx);
      return { kind: 'call' };
    }
    if (h.p < FISH.callRaiseCut) {
      if (!threeBetPlus && raiseBB <= 8 && cf <= FISH.callRaiseFrac) return { kind: 'call' };
      if (threeBetPlus && h.p < 0.1 && cf <= 0.35) return { kind: 'call' };
      return { kind: 'fold' };
    }
    if (h.p < 0.5 && !threeBetPlus && raiseBB <= FISH.mediumCallBB && cf <= 0.16 && chance(rng, 0.6)) return { kind: 'call' };
    // weak hand: folds to most raises, except the occasional call when it only costs one more big blind
    if (cost <= bb && !threeBetPlus && h.p < 0.6 && chance(rng, 0.3)) return { kind: 'call' };
    return { kind: 'fold' };
  }

  private post(ctx: DecisionContext): PlayerAction {
    const L = ctx.legal;
    const rng = ctx.rng;
    const info = analyze(ctx.hole, ctx.board);
    const strong = info.made && info.cat >= 2;
    const piece = info.made || (ctx.board.length < 5 && (info.fd || info.oesd));
    // a bet of more than about a third of the stack: any piece is "pot committed" for him
    const committed = isCommitted(ctx);

    if (!L.callAmount) {
      if (L.canRaise && piece && chance(rng, strong ? 0.7 : 0.5)) return raiseAction(sizeTo(ctx, 0.33));
      return { kind: 'check' };
    }

    const bf = betFrac(ctx);
    const allIn = L.callAmount >= ctx.stack;
    if (strong) {
      if (L.canRaise && info.cat >= 3 && !allIn && chance(rng, 0.14)) return minRaise(ctx);
      return { kind: 'call' };
    }
    if (piece) {
      if (committed) return { kind: 'call' };
      if (bf > FISH.hugeBetFrac) return { kind: 'fold' };
      if (ctx.street === 'river' && L.callAmount > FISH.riverShoveStackFrac * ctx.stack) return { kind: 'fold' };
      if (ctx.street === 'river' && bf > 0.9 && chance(rng, 0.25)) return { kind: 'fold' };
      return { kind: 'call' };
    }
    if (committed && ctx.board.length < 5 && info.draw) return { kind: 'call' };
    if (bf <= 0.35 && chance(rng, FISH.tinyBetCall)) return { kind: 'call' };
    return { kind: 'fold' };
  }
}

/* ====================================================================
 *  PUG - old, grumpy, patient; only pairs and TJ/JQ/QK/AK, shoves only when the blinds force him
 * ==================================================================== */
export const PUG = {
  /** first-in raise probability by class */
  openRaise: { top: 1, jjtt: 1, midPair: 0.85, smallPair: 0.6, connector: 0.75 },
  /** set-mining: call a raise only if it costs less than this share of his stack */
  setMineFrac: 0.14,
  connectorCallFrac: 0.14,
  bluffRate: 0.03,
  /** heads-up he opens this share of hands */
  huOpen: 0.5,
  /** the push/fold engine: tight, patient, stays out of coin flips on the bubble */
  profile: {
    pfDepth: 10, pushMult: 0.72, maxWidth: 0.5, reshoveMult: 0.5, callPad: 0.035, icmW: 0.9, rangeMult: 0.9, jitter: 0.03,
    reshoveDepth: 9, stickyEq: 0,
  } as TProfile,
};

class PugAI implements PokerAI {
  /** the old man watches who raises: against a maniac he finally calls */
  private tracker = new OppTracker();
  private prof: TProfile = {
    ...PUG.profile,
    oppMult: (seat: SeatId) => this.tracker.rangeMult(seat, 0.7, 5),
    oppFloor: (seat: SeatId) => this.tracker.rangeFloor(seat),
    stealMult: (c: DecisionContext) => this.tracker.stealMult(c, 0.4),
  };

  newHand(): void {
    this.tracker.newHand();
  }

  private static playable(h: ReturnType<typeof preHand>): boolean {
    if (h.pair) return true;
    if (h.hi === 12 && h.lo === 11) return true; // AK
    return h.lo >= 8 && h.hi - h.lo === 1; // TJ JQ QK (KA covered above)
  }

  decide(ctx: DecisionContext): PlayerAction {
    this.tracker.observe(ctx);
    return finalize(ctx, ctx.street === 'preflop' ? this.pre(ctx) : this.post(ctx));
  }

  private pre(ctx: DecisionContext): PlayerAction {
    const L = ctx.legal;
    const rng = ctx.rng;
    const h = preHand(ctx.hole);
    const bb = ctx.bigBlind;
    const sf = firstInShoveFold(ctx, this.prof);
    if (sf) return sf;
    if (ctx.preflopRaises >= 2) {
      const fr = facingRaise(ctx, this.prof, { maxDepth: 12 });
      if (fr) return fr;
    }
    if (isHeadsUp(ctx)) {
      // two left: even the old man has to play more than pairs and big connectors
      if (ctx.preflopRaises >= 2) {
        const fr = facingRaise(ctx, this.prof, { maxDepth: 40 });
        if (fr) return fr;
      } else if (L.canRaise && h.p < PUG.huOpen) {
        return raiseAction(Math.round(bb * (2.5 + (rng() < 0.3 ? 0.5 : 0))));
      } else if (!L.canCheck && h.p < PUG.huOpen + 0.1) return { kind: 'call' };
    }
    if (!PugAI.playable(h)) return checkOrFold(ctx); // free BB check only
    const cf = costFrac(ctx);
    const bigPair = h.pair && h.hi >= 10; // QQ+
    const ak = !h.pair && h.hi === 12 && h.lo === 11;
    const kkPlus = h.pair && h.hi >= 11;
    const raised = ctx.preflopRaises >= 2;

    if (!raised) {
      const open = (): PlayerAction => raiseAction(Math.round(bb * (3 + limpersIn(ctx)) + (rng() < 0.2 ? bb : 0)));
      let pr: number;
      if (bigPair || ak) pr = PUG.openRaise.top;
      else if (h.pair && h.hi >= 8) pr = PUG.openRaise.jjtt;
      else if (h.pair && h.hi >= 5) pr = PUG.openRaise.midPair;
      else if (h.pair) pr = PUG.openRaise.smallPair;
      else pr = PUG.openRaise.connector;
      if (L.canRaise && chance(rng, pr)) return open();
      return checkOrCall(ctx);
    }

    if (ctx.preflopRaises === 2) {
      if (kkPlus) return L.canRaise ? raiseAction(Math.round(ctx.currentBet * 3)) : { kind: 'call' };
      if ((bigPair || ak) && L.canRaise && chance(rng, 0.8)) return raiseAction(Math.round(ctx.currentBet * 3));
      if (bigPair || ak) return { kind: 'call' };
      if (h.pair) return cf <= PUG.setMineFrac + (h.hi >= 8 ? 0.06 : 0) ? { kind: 'call' } : { kind: 'fold' };
      return cf <= PUG.connectorCallFrac ? { kind: 'call' } : { kind: 'fold' };
    }
    // facing a 3-bet or more: only the very best continue
    if (kkPlus) return L.canRaise && ctx.preflopRaises === 3 && cf < 0.5 ? raiseAction(Math.round(ctx.currentBet * 2.4)) : { kind: 'call' };
    if ((bigPair || ak) && ctx.preflopRaises === 3 && cf < 0.3) return { kind: 'call' };
    return checkOrFold(ctx);
  }

  private post(ctx: DecisionContext): PlayerAction {
    const L = ctx.legal;
    const rng = ctx.rng;
    const info = analyze(ctx.hole, ctx.board);
    const n = opponentsInHand(ctx);
    const goodKicker = info.kicker >= 9;
    const monster = info.made && info.cat >= 3;
    const strong = info.made && (info.cat >= 2 || info.pairKind === 'overpair' || (info.pairKind === 'top' && goodKicker));
    const medium = info.made && !strong && (info.pairKind === 'top' || info.pairKind === 'second' || (info.pairKind === 'low' && ctx.hole[0] % 13 === ctx.hole[1] % 13));
    const street = ctx.street;

    if (!L.callAmount) {
      if (!L.canRaise) return { kind: 'check' };
      const frac = street === 'flop' ? 0.5 : 0.66;
      if (strong) {
        if (monster && street !== 'river' && ctx.stack > 4 * ctx.bigBlind && chance(rng, 0.18)) return { kind: 'check' }; // slow-plays now and then
        return chance(rng, 0.88) ? betPot(ctx, frac) : { kind: 'check' };
      }
      if (medium) {
        if (street === 'flop' && ctx.preflopRaiser === ctx.seat && n <= 2 && chance(rng, 0.4)) return betPot(ctx, 0.4);
        if (street === 'turn' && ctx.wasAggressorLastStreet && n === 1 && chance(rng, 0.2)) return betPot(ctx, 0.5);
        return { kind: 'check' };
      }
      if (street === 'flop' && ctx.preflopRaiser === ctx.seat && n === 1 && chance(rng, PUG.bluffRate * 8)) return betPot(ctx, 0.4); // c-bet, gives up after
      if (chance(rng, PUG.bluffRate * 0.4)) return betPot(ctx, 0.5);
      return { kind: 'check' };
    }

    const bf = betFrac(ctx);
    const allIn = L.callAmount >= ctx.stack;
    const committed = isCommitted(ctx);
    // the bubble makes a medium stack that somebody covers even more patient
    const press = pressureMult(ctx);
    const patience = press < 0.9 ? 0.8 : 1;
    if (strong) {
      if (monster && L.canRaise && !allIn && chance(rng, 0.35)) return raiseAction(sizeTo(ctx, 0.75));
      if (committed) return { kind: 'call' };
      if (!monster && street === 'river' && bf > 1.0 && chance(rng, 0.5)) return { kind: 'fold' };
      if (!monster && allIn && street !== 'flop' && info.pairKind !== 'overpair' && info.cat < 2 && chance(rng, 0.5)) return { kind: 'fold' };
      return { kind: 'call' };
    }
    if (medium) {
      if (committed && bf <= 1.5) return { kind: 'call' };
      const lim = (street === 'flop' ? 0.7 : street === 'turn' ? 0.55 : 0.4) * patience;
      if (bf <= lim) return { kind: 'call' };
      if (bf <= lim * 1.3 && chance(rng, 0.3)) return { kind: 'call' };
      return { kind: 'fold' };
    }
    // weak: draws by pot odds, otherwise gives up (and always on a second barrel)
    if (info.draw && street !== 'river') {
      const eq = info.outs * (street === 'flop' ? 0.04 : 0.021) * 1.0;
      const odds = L.callAmount / (ctx.pot + L.callAmount);
      if (eq > odds && (street === 'flop' || info.strongDraw)) return { kind: 'call' };
      if (committed && info.strongDraw) return { kind: 'call' };
    }
    if (street === 'flop' && bf <= 0.3 && info.made && chance(rng, 0.4)) return { kind: 'call' };
    return { kind: 'fold' };
  }
}

/* ====================================================================
 *  WHALE - rich, loose-aggressive gambler (waiting for the VIP table)
 * ==================================================================== */
export const WHALE = {
  /** hands up to this percentile always play */
  alwaysPlay: 0.5,
  /** rubbish that is suited/connected/ace-x plays this often (tuned for VPIP ~68%) */
  rubbishPlay: 0.8,
  junkPlay: 0.3,
  raiseTop: 0.2,
  raiseTopProb: 0.85,
  randomRaise: 0.3,
  /** postflop aggression with any piece */
  pieceBet: 0.6,
  airBluff: 0.12,
  /** push/fold engine: shoves very wide, calls everything with a chance */
  profile: {
    pfDepth: 10, pushMult: 1.5, maxWidth: 0.95, reshoveMult: 1.2, callPad: -0.1, icmW: 0, rangeMult: 1.5, jitter: 0.12,
    reshoveDepth: 10, stickyEq: 0.4,
  } as TProfile,
};

class WhaleAI implements PokerAI {
  decide(ctx: DecisionContext): PlayerAction {
    return finalize(ctx, ctx.street === 'preflop' ? this.pre(ctx) : this.post(ctx));
  }

  private pre(ctx: DecisionContext): PlayerAction {
    const L = ctx.legal;
    const rng = ctx.rng;
    const h = preHand(ctx.hole);
    const bb = ctx.bigBlind;
    const cf = costFrac(ctx);
    const sf = firstInShoveFold(ctx, WHALE.profile);
    if (sf) return sf;
    if (ctx.preflopRaises >= 2) {
      const fr = facingRaise(ctx, WHALE.profile, { maxDepth: 12 });
      if (fr) return fr;
    }
    const flashy = h.suited || h.gap <= 2 || h.hi === 12;
    let plays: boolean;
    if (h.p <= WHALE.alwaysPlay) plays = true;
    else plays = chance(rng, flashy ? WHALE.rubbishPlay : WHALE.junkPlay);
    const lim = limpersIn(ctx);

    if (ctx.preflopRaises <= 1) {
      const bigRaise = (): PlayerAction => raiseAction(Math.round(bb * pick(rng, [[3, 3], [4, 4], [5, 2], [6, 1]] as const) + lim * bb));
      if (L.canRaise) {
        if (h.p < WHALE.raiseTop && chance(rng, WHALE.raiseTopProb)) return bigRaise();
        if (plays && chance(rng, WHALE.randomRaise)) return bigRaise();
      }
      if (L.canCheck) return { kind: 'check' };
      if (plays) return { kind: 'call' };
      return { kind: 'fold' };
    }

    // facing a raise
    const raiseBB = ctx.currentBet / bb;
    if (ctx.preflopRaises === 2) {
      if (L.canRaise && cf < 0.4) {
        if (h.p < 0.07 && chance(rng, 0.6)) return raiseAction(Math.round(ctx.currentBet * pick(rng, [[3, 5], [4, 3], [5, 1]] as const)));
        if (plays && chance(rng, 0.04)) return raiseAction(Math.round(ctx.currentBet * 3));
      }
      let callProb = h.p < 0.3 ? 1 : h.p < 0.6 ? 0.8 : plays ? 0.45 : 0;
      if (raiseBB > 8) callProb *= 0.6;
      if (cf > 0.35) callProb *= h.p < 0.15 ? 0.9 : 0.5;
      return chance(rng, callProb) ? { kind: 'call' } : checkOrFold(ctx);
    }
    // 3-bet or higher
    if (h.p < 0.02 && L.canRaise && chance(rng, 0.6)) return shove(ctx);
    let callProb = h.p < 0.12 ? 1 : h.p < 0.3 ? 0.6 : plays ? 0.25 : 0;
    if (cf > 0.4) callProb *= 0.6;
    return chance(rng, callProb) ? { kind: 'call' } : checkOrFold(ctx);
  }

  private post(ctx: DecisionContext): PlayerAction {
    const L = ctx.legal;
    const rng = ctx.rng;
    const info = analyze(ctx.hole, ctx.board);
    const street = ctx.street;
    const draw = info.draw && street !== 'river';
    const strong = info.made && (info.cat >= 2 || info.pairKind === 'overpair' || info.pairKind === 'top'); // overvalues top pair
    const weakPair = info.made && !strong;
    const bigSize = (): number => pick(rng, [[0.5, 0.1], [0.75, 0.4], [1.0, 0.35], [1.4, 0.15]] as const);

    if (!L.callAmount) {
      if (!L.canRaise) return { kind: 'check' };
      if (strong) return chance(rng, info.cat >= 3 ? 0.88 : 0.72) ? betPot(ctx, bigSize()) : { kind: 'check' };
      if (weakPair) return chance(rng, 0.45) ? betPot(ctx, pick(rng, [[0.5, 4], [0.75, 4], [1.0, 2]] as const)) : { kind: 'check' };
      if (draw) return chance(rng, 0.6) ? betPot(ctx, pick(rng, [[0.5, 3], [0.75, 5], [1.0, 2]] as const)) : { kind: 'check' };
      if (chance(rng, WHALE.airBluff)) return betPot(ctx, pick(rng, [[0.5, 3], [0.75, 5], [1.0, 2]] as const));
      return { kind: 'check' };
    }

    const bf = betFrac(ctx);
    const allIn = L.callAmount >= ctx.stack;
    const committed = isCommitted(ctx);
    if (strong) {
      if (L.canRaise && !allIn && chance(rng, info.cat >= 3 ? 0.7 : 0.55)) return raiseAction(sizeTo(ctx, pick(rng, [[0.75, 5], [1.0, 4], [1.5, 1]] as const)));
      return { kind: 'call' };
    }
    if (weakPair) {
      if (!committed && street !== 'flop' && bf > 1.0 && chance(rng, street === 'river' ? 0.5 : 0.3)) return { kind: 'fold' };
      if (L.canRaise && !allIn && chance(rng, 0.14)) return raiseAction(sizeTo(ctx, 0.75));
      return { kind: 'call' };
    }
    if (draw) {
      if (L.canRaise && !allIn && chance(rng, 0.35)) return raiseAction(sizeTo(ctx, pick(rng, [[0.75, 5], [1.0, 4]] as const)));
      return bf > 2 && !committed && chance(rng, 0.3) ? { kind: 'fold' } : { kind: 'call' };
    }
    // air
    if (L.canRaise && !allIn && chance(rng, 0.04)) return raiseAction(sizeTo(ctx, 0.75));
    if (bf <= 0.4 && chance(rng, 0.28)) return { kind: 'call' };
    return { kind: 'fold' };
  }
}

/* ====================================================================
 *  public API
 * ==================================================================== */

/** Every character that has an AI. 'whale' is no longer a seat of the main table (SeatId) - he is waiting for the VIP salon. */
export type AIKind = 'pug' | 'whale' | 'tilt' | 'fish' | 'fox' | 'allan';

export function createAI(seat: AIKind, rng?: () => number): PokerAI {
  switch (seat) {
    case 'pug':
      return new PugAI();
    case 'whale':
      return new WhaleAI();
    case 'tilt':
      return new TiltAI();
    case 'fish':
      return new FishAI();
    case 'fox':
      return new FoxAI(rng);
    case 'allan':
      return new AllanAI();
  }
}

const STYLES: Record<string, string> = {
  pug: 'Old Pug: grumpy, patient and ultra-tight. Plays only pairs and big connectors (TJ, JQ, QK, AK), bets his strong hands, calls with medium ones, rarely bluffs, and only shoves when the blinds leave him no choice. Hates coin flips on the bubble.',
  whale: 'The Whale: rich, loose and aggressive. Plays most hands, bets and raises big whenever he hits any piece of the board or a draw, and pays off too lightly.',
  tilt: 'The Tilt Monster: a steamer. Tight and aggressive while calm, but every bad beat and every bully fills his bar: the angrier he gets the more hands he plays, the bigger he bets, the more he shoves. When the bar is full, somebody dies - and when only two are left he goes berserk.',
  fish: 'Little Fish: loose and passive. Limps in with plenty of hands, calls with any piece of the board, and gets his chips in with weak hands, but folds to big bets when he misses.',
  allan: 'All-In Allan: an old degenerate gambler with exactly one move. Before the flop he either shoves his whole stack or folds: any pair, any ace, two big cards, suited connectors, roughly the top third of hands, wider when he is short or heads-up. If he ever sees a flop for free, any pair or a big draw goes all in too.',
  fox: 'The Fox: the sharp one. Position-aware, thinks in pot odds, ranges and stack sizes, shoves and calls by the numbers, knows what the bubble is worth, and notices how you and the others play.',
};

export function describeStyle(seat: string): string {
  return STYLES[seat] ?? 'A mysterious stranger.';
}
