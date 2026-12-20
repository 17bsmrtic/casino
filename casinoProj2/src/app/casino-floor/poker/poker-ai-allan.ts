/**
 * ALL-IN ALLAN: an old degenerate gambler. He has exactly one move.
 *
 * Preflop he only ever goes ALL-IN or FOLDS:
 *  - a "decent" hand (see `allanDecent`) -> all-in (a shove, or a call that puts his whole stack in when he cannot raise any more);
 *  - anything else -> fold, except that he never folds a free check (big blind, unraised pot): then he checks.
 *  - Facing somebody else's all-in he uses the very same rule: decent -> he calls / shoves it all in, otherwise he folds.
 * Postflop (only reachable when he checked his big blind, or called an all-in that did not cover him) he still has one move:
 *  - a pair or better that uses his hole cards, or a strong draw (flush draw / open-ended) before the river -> all-in;
 *  - otherwise check / fold.
 *
 * Every action he returns is legal (an all-in is `raise` to `legal.maxRaiseTo` when a raise is allowed, otherwise a `call`,
 * which the engine caps at his stack). All randomness goes through ctx.rng, so games stay reproducible.
 */
import { DecisionContext, PlayerAction, PokerAI } from './poker-types';
import { analyze, checkOrFold, finalize, isHeadsUp, preHand, PreHand } from './poker-ai-util';

/** Tunable knobs. Percentiles are poker-eval's `preflopPercentile` (0 = AA, 1 = 32o). */
export const ALLAN = {
  /** Hands better than this percentile are always decent (the top ~35%). */
  cut: 0.35,
  /** Short stack (at most this many big blinds, counting what he has already put in this street): the cut widens by `shortBonus`. */
  shortBB: 10,
  shortBonus: 0.1,
  /** Heads-up the cut widens by `huBonus`. */
  huBonus: 0.1,
  /** "Feeling lucky": hands within `itchBand` above the cut are shoved with probability `itchChance`. */
  itchBand: 0.08,
  itchChance: 0.3,
  /** Suited connectors count as decent from this low card up (rank index: 0 = '2', so 2 = 5-4 suited). */
  connectorLo: 2,
  /** With a decent hand in an unraised big blind he shoves instead of taking the free check (he cannot help himself). */
  shoveFromFreeBB: true,
};

/**
 * The cut (percentile) below which a hand is decent for Allan in this spot: 0.35, +0.10 when he has <= 10 big blinds,
 * +0.10 heads-up (so 0.35 / 0.45 / 0.55).
 */
export function allanCut(ctx: DecisionContext): number {
  let cut = ALLAN.cut;
  const bbs = (ctx.stack + ctx.myBet) / Math.max(1, ctx.bigBlind);
  if (bbs <= ALLAN.shortBB) cut += ALLAN.shortBonus;
  if (isHeadsUp(ctx)) cut += ALLAN.huBonus;
  return cut;
}

/** The hand classes an old gambler always likes: any pair, any ace, two broadway cards (T+), suited connectors 54s+. */
export function allanLikes(h: PreHand): boolean {
  if (h.pair) return true;
  if (h.hi === 12) return true;
  if (h.lo >= 8) return true;
  return h.suited && h.gap === 0 && h.lo >= ALLAN.connectorLo;
}

/**
 * Allan's deterministic "decent hand" rule (without the random itch): a hand he likes (allanLikes) or a hand better than allanCut(ctx).
 * Exported for the tests.
 */
export function allanDecent(ctx: DecisionContext): boolean {
  const h = preHand(ctx.hole);
  return allanLikes(h) || h.p < allanCut(ctx);
}

/** All in: a raise to his whole stack when he may raise, otherwise a call (capped at his stack by the engine), or a check when nothing is owed. */
export function allIn(ctx: DecisionContext): PlayerAction {
  const L = ctx.legal;
  if (L.canRaise) return { kind: 'raise', to: L.maxRaiseTo };
  return L.canCheck ? { kind: 'check' } : { kind: 'call' };
}

export class AllanAI implements PokerAI {
  decide(ctx: DecisionContext): PlayerAction {
    return finalize(ctx, ctx.street === 'preflop' ? this.pre(ctx) : this.post(ctx));
  }

  private pre(ctx: DecisionContext): PlayerAction {
    const L = ctx.legal;
    let decent = allanDecent(ctx);
    // the itch: a hand just outside his range now and then (one rng draw only for those hands)
    if (!decent) {
      const p = preHand(ctx.hole).p;
      const cut = allanCut(ctx);
      if (p < cut + ALLAN.itchBand && ctx.rng() < ALLAN.itchChance) decent = true;
    }
    if (L.canCheck && (!decent || !ALLAN.shoveFromFreeBB)) return { kind: 'check' }; // never folds a free look
    return decent ? allIn(ctx) : checkOrFold(ctx);
  }

  private post(ctx: DecisionContext): PlayerAction {
    const info = analyze(ctx.hole, ctx.board);
    const pairPlus = info.made && info.cat >= 1;
    const draw = ctx.board.length < 5 && info.strongDraw;
    return pairPlus || draw ? allIn(ctx) : checkOrFold(ctx);
  }
}
