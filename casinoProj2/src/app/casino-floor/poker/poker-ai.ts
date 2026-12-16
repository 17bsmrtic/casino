/**
 * The four computer players of the casino poker table.
 *   createAI(seat, rng?)  -> PokerAI
 *   describeStyle(seat)   -> one-line character description (tooltips)
 * Plain TypeScript; all randomness goes through ctx.rng so games and tests are reproducible.
 */
import { DecisionContext, PlayerAction, PokerAI } from './poker-types';
import {
  analyze, betFrac, betPot, chance, checkOrCall, checkOrFold, costFrac, finalize, limpersIn, minRaise, opponentsInHand,
  pick, preHand, raiseAction, shove, sizeTo,
} from './poker-ai-util';
import { FoxAI } from './poker-ai-fox';
import { TiltAI } from './poker-ai-tilt';

export { FOX } from './poker-ai-fox';
export { TILT_AI, TiltAI } from './poker-ai-tilt';
export type { TiltAware } from './poker-ai-tilt';

/* ====================================================================
 *  FISH - timid, scared, calls with any piece of the board
 * ==================================================================== */
export const FISH = {
  /** plays the top ~27% of hands */
  playCut: 0.27,
  /** how big a raise (in big blinds) he still calls with a medium hand */
  mediumCallBB: 4,
  /** postflop: folds a non-strong piece to bets bigger than this fraction of pot */
  hugeBetFrac: 1.15,
  /** river all-in bigger than this share of his stack folds without two pair+ */
  riverShoveStackFrac: 0.6,
  tinyBetCall: 0.15,
  premiumRaise: 0.55,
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

    if (!raised) {
      if (h.premium && L.canRaise && chance(rng, FISH.premiumRaise)) {
        return raiseAction(Math.round(bb * (2.5 + limpersIn(ctx) * 0.5 + (rng() < 0.4 ? 0.5 : 0))));
      }
      if (L.canCheck) return { kind: 'check' };
      if (h.p < FISH.playCut) return { kind: 'call' };
      if (h.p < 0.42 && cost <= bb && chance(rng, 0.14)) return { kind: 'call' };
      return { kind: 'fold' };
    }

    const raiseBB = ctx.currentBet / bb;
    const threeBetPlus = ctx.preflopRaises >= 3;
    if (h.premium) {
      if (!threeBetPlus && L.canRaise && cf < 0.1 && chance(rng, 0.12)) return minRaise(ctx);
      if (threeBetPlus && cf > 0.5 && h.p > 0.015 && chance(rng, 0.5)) return { kind: 'fold' };
      return { kind: 'call' };
    }
    if (h.p < 0.1 && h.p < FISH.playCut) {
      if (!threeBetPlus && raiseBB <= 8 && cf <= 0.3) return { kind: 'call' };
      if (threeBetPlus && h.p < 0.05 && cf <= 0.3) return { kind: 'call' };
      return { kind: 'fold' };
    }
    if (h.p < FISH.playCut) {
      if (!threeBetPlus && raiseBB <= FISH.mediumCallBB && cf <= 0.12) return { kind: 'call' };
      return { kind: 'fold' };
    }
    // weak hand: folds to any raise, except the occasional call when it only costs one more big blind
    if (cost <= bb && !threeBetPlus && h.p < 0.45 && chance(rng, 0.22)) return { kind: 'call' };
    return { kind: 'fold' };
  }

  private post(ctx: DecisionContext): PlayerAction {
    const L = ctx.legal;
    const rng = ctx.rng;
    const info = analyze(ctx.hole, ctx.board);
    const strong = info.made && info.cat >= 2;
    const piece = info.made || (ctx.board.length < 5 && (info.fd || info.oesd));

    if (!L.callAmount) {
      if (L.canRaise && piece && chance(rng, strong ? 0.7 : 0.5)) return raiseAction(sizeTo(ctx, 0.33));
      return { kind: 'check' };
    }

    const bf = betFrac(ctx);
    if (strong) {
      if (L.canRaise && info.cat >= 3 && L.callAmount < ctx.stack && chance(rng, 0.14)) return minRaise(ctx);
      return { kind: 'call' };
    }
    if (piece) {
      if (bf > FISH.hugeBetFrac) return { kind: 'fold' };
      if (ctx.street === 'river' && L.callAmount > FISH.riverShoveStackFrac * ctx.stack) return { kind: 'fold' };
      if (ctx.street === 'river' && bf > 0.9 && chance(rng, 0.25)) return { kind: 'fold' };
      return { kind: 'call' };
    }
    if (bf <= 0.3 && chance(rng, FISH.tinyBetCall)) return { kind: 'call' };
    return { kind: 'fold' };
  }
}

/* ====================================================================
 *  PUG - old, grumpy, tight; only pairs and TJ/JQ/QK/AK
 * ==================================================================== */
export const PUG = {
  /** first-in raise probability by class */
  openRaise: { top: 1, jjtt: 1, midPair: 0.85, smallPair: 0.6, connector: 0.75 },
  /** set-mining: call a raise only if it costs less than this share of his stack */
  setMineFrac: 0.14,
  connectorCallFrac: 0.14,
  bluffRate: 0.03,
};

class PugAI implements PokerAI {
  private static playable(h: ReturnType<typeof preHand>): boolean {
    if (h.pair) return true;
    if (h.hi === 12 && h.lo === 11) return true; // AK
    return h.lo >= 8 && h.hi - h.lo === 1; // TJ JQ QK (KA covered above)
  }

  decide(ctx: DecisionContext): PlayerAction {
    return finalize(ctx, ctx.street === 'preflop' ? this.pre(ctx) : this.post(ctx));
  }

  private pre(ctx: DecisionContext): PlayerAction {
    const L = ctx.legal;
    const rng = ctx.rng;
    const h = preHand(ctx.hole);
    const bb = ctx.bigBlind;
    if (!PugAI.playable(h)) return checkOrFold(ctx); // free BB check only
    const cf = costFrac(ctx);
    const bigPair = h.pair && h.hi >= 10; // QQ+
    const ak = !h.pair && h.hi === 12 && h.lo === 11;
    const kkPlus = h.pair && h.hi >= 11;
    const raised = ctx.preflopRaises >= 2;

    if (!raised) {
      const open = (): PlayerAction => raiseAction(Math.round(bb * (3 + limpersIn(ctx)) + (rng() < 0.2 ? 1 : 0)));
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
        if (monster && street !== 'river' && chance(rng, 0.18)) return { kind: 'check' }; // slow-plays now and then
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
    if (strong) {
      if (monster && L.canRaise && !allIn && chance(rng, 0.35)) return raiseAction(sizeTo(ctx, 0.75));
      if (!monster && street === 'river' && bf > 1.0 && chance(rng, 0.5)) return { kind: 'fold' };
      if (!monster && allIn && street !== 'flop' && info.pairKind !== 'overpair' && info.cat < 2 && chance(rng, 0.5)) return { kind: 'fold' };
      return { kind: 'call' };
    }
    if (medium) {
      const lim = street === 'flop' ? 0.7 : street === 'turn' ? 0.55 : 0.4;
      if (bf <= lim) return { kind: 'call' };
      if (bf <= lim * 1.3 && chance(rng, 0.3)) return { kind: 'call' };
      return { kind: 'fold' };
    }
    // weak: draws by pot odds, otherwise gives up (and always on a second barrel)
    if (info.draw && street !== 'river') {
      const eq = info.outs * (street === 'flop' ? 0.04 : 0.021) * 1.0;
      const odds = L.callAmount / (ctx.pot + L.callAmount);
      if (eq > odds && (street === 'flop' || info.strongDraw)) return { kind: 'call' };
    }
    if (street === 'flop' && bf <= 0.3 && info.made && chance(rng, 0.4)) return { kind: 'call' };
    return { kind: 'fold' };
  }
}

/* ====================================================================
 *  WHALE - rich, loose-aggressive gambler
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
    if (strong) {
      if (L.canRaise && !allIn && chance(rng, info.cat >= 3 ? 0.7 : 0.55)) return raiseAction(sizeTo(ctx, pick(rng, [[0.75, 5], [1.0, 4], [1.5, 1]] as const)));
      return { kind: 'call' };
    }
    if (weakPair) {
      if (street !== 'flop' && bf > 1.0 && chance(rng, street === 'river' ? 0.5 : 0.3)) return { kind: 'fold' };
      if (L.canRaise && !allIn && chance(rng, 0.14)) return raiseAction(sizeTo(ctx, 0.75));
      return { kind: 'call' };
    }
    if (draw) {
      if (L.canRaise && !allIn && chance(rng, 0.35)) return raiseAction(sizeTo(ctx, pick(rng, [[0.75, 5], [1.0, 4]] as const)));
      return bf > 2 && chance(rng, 0.3) ? { kind: 'fold' } : { kind: 'call' };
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
export type AIKind = 'pug' | 'whale' | 'tilt' | 'fish' | 'fox';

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
  }
}

const STYLES: Record<string, string> = {
  pug: 'Old Pug: grumpy and ultra-tight. Plays only pairs and big connectors (TJ, JQ, QK, AK), bets his strong hands, calls with medium ones, and rarely bluffs.',
  whale: 'The Whale: rich, loose and aggressive. Plays most hands, bets and raises big whenever he hits any piece of the board or a draw, and pays off too lightly.',
  tilt: 'The Tilt Monster: a steamer. Tight and aggressive while calm, but every bad beat and every bully fills his bar: the angrier he gets the more hands he plays, the bigger he bets, the more he shoves. When the bar is full, somebody dies.',
  fish: 'Little Fish: timid and scared. Plays only decent starting hands, calls down with any piece of the board, but folds to big bets and when he misses.',
  fox: 'The Fox: the sharp one. Position-aware tight-aggressive, thinks in pot odds and ranges, mixes bluffs with value, and notices how you and the others play.',
};

export function describeStyle(seat: string): string {
  return STYLES[seat] ?? 'A mysterious stranger.';
}
