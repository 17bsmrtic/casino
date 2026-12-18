/**
 * Pure no-limit Texas Hold'em hand state machine + fast headless runner. No Angular / Three imports.
 */
import {
  ActionRecord, BIG_BLIND, Card, DecisionContext, LegalActions, OpponentView, PlayerAction, PokerAI,
  PositionName, SEAT_ORDER, SeatId, ShowdownResult, SMALL_BLIND, Street,
} from './poker-types';
import { describeScore, evaluate, shuffled } from './poker-eval';

/** An AI (or the human) whose stack is below this many chips at the start of a hand reloads to its starting amount. */
export const REBUY_BELOW = 20;

interface P {
  seat: SeatId;
  stack: number;
  bet: number;
  total: number;
  folded: boolean;
  allIn: boolean;
  hole: [Card, Card];
  acted: boolean;
  raiseSeen: number;
  startStack: number;
}

export interface SeatView {
  seat: SeatId;
  stack: number;
  /** Chips put in on the current street. */
  bet: number;
  /** Chips put in over the whole hand. */
  total: number;
  folded: boolean;
  allIn: boolean;
}

export interface PotResult {
  amount: number;
  eligible: SeatId[];
  winners: SeatId[];
}

export interface HandResults {
  /** Seats that won chips (gross, including their own returned chips), in no particular order. */
  winners: Array<{ seat: SeatId; won: number }>;
  /** Empty when everybody else folded. Best hand first. */
  showdown: ShowdownResult[];
  pots: PotResult[];
  uncontested: boolean;
  /** Everything that was in the middle at the end. */
  totalPot: number;
}

const STREETS: Street[] = ['preflop', 'flop', 'turn', 'river'];
const BOARD_COUNT: Record<Street, number> = { preflop: 0, flop: 3, turn: 4, river: 5 };

export class HandEngine {
  private p: P[];
  private btn = 0;
  private board5: Card[] = [];
  private _street: Street = 'preflop';
  private currentBet = 0;
  private lastRaiseSize = BIG_BLIND;
  private readonly sbAmt: number;
  private readonly bbAmt: number;
  private fullRaises = 0;
  private _raisesThisStreet = 0;
  private lastAggr: SeatId | null = null;
  private prevAggr: SeatId | null = null;
  private pfRaiser: SeatId | null = null;
  private pfRaises = 1;
  private hist: ActionRecord[] = [];
  private toActIdx = -1;
  private _roundComplete = false;
  private _over = false;
  private _results: HandResults | null = null;
  private started = false;

  /**
   * `deckOverride` (tests only): cards in dealing order - one card at a time starting left of the button for two rounds,
   * then the 5 board cards.
   */
  constructor(
    players: Array<{ seat: SeatId; stack: number }>,
    buttonSeat: SeatId,
    private rng: () => number = Math.random,
    private deckOverride?: Card[],
    /** The blinds of this hand (the tournament raises them between hands). Defaults to the cash 1/2. */
    blinds: { small: number; big: number } = { small: SMALL_BLIND, big: BIG_BLIND },
  ) {
    this.sbAmt = Math.max(1, Math.floor(blinds.small));
    this.bbAmt = Math.max(this.sbAmt, Math.floor(blinds.big));
    this.lastRaiseSize = this.bbAmt;
    const sorted = players
      .filter(x => x.stack > 0)
      .slice()
      .sort((a, b) => SEAT_ORDER.indexOf(a.seat) - SEAT_ORDER.indexOf(b.seat));
    this.p = sorted.map(x => ({
      seat: x.seat, stack: Math.floor(x.stack), bet: 0, total: 0, folded: false, allIn: false,
      hole: [0, 0] as [Card, Card], acted: false, raiseSeen: 0, startStack: Math.floor(x.stack),
    }));
    if (this.p.length < 2) throw new Error('HandEngine needs at least 2 players with chips');
    const bi = SEAT_ORDER.indexOf(buttonSeat);
    for (let k = 0; k < SEAT_ORDER.length; k++) {
      const s = SEAT_ORDER[(bi - k + SEAT_ORDER.length * 2) % SEAT_ORDER.length];
      const idx = this.p.findIndex(q => q.seat === s);
      if (idx >= 0) { this.btn = idx; break; }
    }
  }

  /* ------------------------------ accessors ------------------------------ */

  get street(): Street { return this._street; }
  get board(): Card[] { return this.board5.slice(0, BOARD_COUNT[this._street]); }
  get button(): SeatId { return this.p[this.btn].seat; }
  /** Chips currently in the middle (all contributions, including this street's bets). 0 once the hand is over. */
  get pot(): number { return this._over ? 0 : this.sumTotal(); }
  get toAct(): SeatId | null { return this.toActIdx >= 0 && !this._over ? this.p[this.toActIdx].seat : null; }
  get isOver(): boolean { return this._over; }
  /** True when the current betting round has finished and nextStreet() should be called (never true when over). */
  get roundComplete(): boolean { return this._roundComplete && !this._over; }
  get results(): HandResults | null { return this._results; }
  get history(): ActionRecord[] { return this.hist.slice(); }
  get seats(): SeatId[] { return this.p.map(x => x.seat); }
  get raisesThisStreet(): number { return this._raisesThisStreet; }
  get highestBet(): number { return this.currentBet; }

  seatView(seat: SeatId): SeatView {
    const q = this.get(seat);
    return { seat, stack: q.stack, bet: q.bet, total: q.total, folded: q.folded, allIn: q.allIn };
  }
  views(): SeatView[] { return this.p.map(q => ({ seat: q.seat, stack: q.stack, bet: q.bet, total: q.total, folded: q.folded, allIn: q.allIn })); }
  holeOf(seat: SeatId): [Card, Card] { const h = this.get(seat).hole; return [h[0], h[1]]; }
  /** Swap one hole card of `a` with one of `b` (only valid before anybody has acted: the Fox's trick). Returns the two cards that moved: [from a, from b]. */
  swapHole(a: SeatId, ia: 0 | 1, b: SeatId, ib: 0 | 1): [Card, Card] {
    const pa = this.get(a);
    const pb = this.get(b);
    const ca = pa.hole[ia];
    const cb = pb.hole[ib];
    pa.hole[ia] = cb;
    pb.hole[ib] = ca;
    return [ca, cb];
  }
  stackOf(seat: SeatId): number { return this.get(seat).stack; }
  has(seat: SeatId): boolean { return this.p.some(q => q.seat === seat); }

  private get(seat: SeatId): P {
    const q = this.p.find(x => x.seat === seat);
    if (!q) throw new Error('seat not in hand: ' + seat);
    return q;
  }
  private sumTotal(): number { let s = 0; for (const q of this.p) s += q.total; return s; }
  private live(): P[] { return this.p.filter(q => !q.folded); }
  private activeCount(): number { let c = 0; for (const q of this.p) if (!q.folded && !q.allIn) c++; return c; }

  /* ------------------------------ lifecycle ------------------------------ */

  start(): void {
    if (this.started) throw new Error('already started');
    this.started = true;
    const n = this.p.length;
    const sb = n === 2 ? this.btn : (this.btn + 1) % n;
    const bb = n === 2 ? (this.btn + 1) % n : (this.btn + 2) % n;
    const deck = this.deckOverride ? this.deckOverride.slice().reverse() : shuffled(this.rng);
    // two rounds of one card each, starting left of the button
    const first: Card[][] = this.p.map(() => []);
    for (let r = 0; r < 2; r++) for (let k = 1; k <= n; k++) first[(this.btn + k) % n].push(deck.pop()!);
    this.p.forEach((q, i) => { q.hole = [first[i][0], first[i][1]]; });
    this.board5 = [deck.pop()!, deck.pop()!, deck.pop()!, deck.pop()!, deck.pop()!];
    this.post(sb, this.sbAmt, 'sb');
    this.post(bb, this.bbAmt, 'bb');
    this.toActIdx = this.findNext(n === 2 ? this.btn : (bb + 1) % n);
    if (this.toActIdx < 0) this._roundComplete = true;
  }

  private post(i: number, amount: number, kind: 'sb' | 'bb'): void {
    const q = this.p[i];
    const a = Math.min(q.stack, amount);
    q.stack -= a; q.bet += a; q.total += a;
    q.allIn = q.stack === 0;
    if (q.bet > this.currentBet) this.currentBet = q.bet;
    this.hist.push({ seat: q.seat, street: 'preflop', kind, to: q.bet, amount: a, allIn: q.allIn });
  }

  private needsToAct(q: P, active: number): boolean {
    if (q.folded || q.allIn) return false;
    if (active >= 2) return !q.acted || q.bet < this.currentBet;
    return q.bet < this.currentBet;
  }

  private findNext(from: number): number {
    const n = this.p.length;
    const active = this.activeCount();
    for (let k = 0; k < n; k++) {
      const i = (from + k) % n;
      if (this.needsToAct(this.p[i], active)) return i;
    }
    return -1;
  }

  /* ------------------------------ legal actions ------------------------------ */

  legalActions(seat: SeatId): LegalActions {
    const q = this.get(seat);
    const toCall = Math.max(0, this.currentBet - q.bet);
    const callAmount = Math.min(toCall, q.stack);
    const canCheck = toCall === 0;
    const othersActive = this.p.some(o => o !== q && !o.folded && !o.allIn);
    const ruleOk = !q.acted || q.raiseSeen < this.fullRaises;
    const canRaise = !q.folded && !q.allIn && ruleOk && othersActive && q.stack > toCall;
    const maxRaiseTo = q.bet + q.stack;
    const minRaiseTo = canRaise ? Math.min(this.currentBet + this.lastRaiseSize, maxRaiseTo) : maxRaiseTo;
    return { canCheck, callAmount, canRaise, minRaiseTo, maxRaiseTo, isOpeningBet: this.currentBet === 0 };
  }

  /* ------------------------------ acting ------------------------------ */

  /** Applies `action` for the seat to act, repairing illegal input. Returns what was actually applied. */
  applyAction(seat: SeatId, action: PlayerAction): ActionRecord {
    if (this._over || this.toActIdx < 0 || this.p[this.toActIdx].seat !== seat) throw new Error('not ' + seat + "'s turn");
    const q = this.p[this.toActIdx];
    const legal = this.legalActions(seat);
    let kind = action && action.kind;
    if (kind !== 'fold' && kind !== 'check' && kind !== 'call' && kind !== 'raise') kind = legal.canCheck ? 'check' : 'fold';
    if (kind === 'fold' && legal.canCheck) kind = 'check';
    else if (kind === 'check' && !legal.canCheck) kind = 'fold';
    else if (kind === 'call' && legal.canCheck) kind = 'check';
    let to = 0;
    if (kind === 'raise') {
      if (!legal.canRaise) kind = legal.canCheck ? 'check' : 'call';
      else {
        const t = action.to;
        to = typeof t === 'number' && Number.isFinite(t) ? Math.floor(t) : legal.minRaiseTo;
        if (to < legal.minRaiseTo) to = legal.minRaiseTo;
        if (to > legal.maxRaiseTo) to = legal.maxRaiseTo;
      }
    }
    let rec: ActionRecord;
    if (kind === 'fold') {
      q.folded = true;
      rec = { seat, street: this._street, kind: 'fold', to: q.bet, amount: 0, allIn: false };
    } else if (kind === 'check') {
      rec = { seat, street: this._street, kind: 'check', to: q.bet, amount: 0, allIn: false };
    } else if (kind === 'call') {
      const a = legal.callAmount;
      q.stack -= a; q.bet += a; q.total += a;
      q.allIn = q.stack === 0;
      rec = { seat, street: this._street, kind: 'call', to: q.bet, amount: a, allIn: q.allIn };
    } else {
      const a = to - q.bet;
      q.stack -= a; q.bet = to; q.total += a;
      q.allIn = q.stack === 0;
      const inc = to - this.currentBet;
      if (inc >= this.lastRaiseSize) { this.lastRaiseSize = inc; this.fullRaises++; }
      this.currentBet = to;
      this._raisesThisStreet++;
      this.lastAggr = seat;
      if (this._street === 'preflop') { this.pfRaises++; this.pfRaiser = seat; }
      rec = { seat, street: this._street, kind: 'raise', to, amount: a, allIn: q.allIn };
    }
    q.acted = true;
    q.raiseSeen = this.fullRaises;
    this.hist.push(rec);

    if (this.live().length === 1) { this.resolve(); return rec; }
    const idx = this.toActIdx;
    this.toActIdx = this.findNext(idx + 1);
    if (this.toActIdx < 0) this._roundComplete = true;
    return rec;
  }

  /**
   * Call when roundComplete: collects the bets and reveals the next street (returns its new cards),
   * or finishes the hand at the river (returns null).
   */
  nextStreet(): { street: Street; cards: Card[] } | null {
    if (this._over) return null;
    if (!this._roundComplete) throw new Error('betting round not complete');
    if (this._street === 'river') { this.resolve(); return null; }
    for (const q of this.p) { q.bet = 0; q.acted = false; q.raiseSeen = 0; }
    this.currentBet = 0;
    this.lastRaiseSize = this.bbAmt;
    this.fullRaises = 0;
    this._raisesThisStreet = 0;
    this.prevAggr = this.lastAggr;
    this.lastAggr = null;
    const prevCount = BOARD_COUNT[this._street];
    this._street = STREETS[STREETS.indexOf(this._street) + 1];
    const cards = this.board5.slice(prevCount, BOARD_COUNT[this._street]);
    this._roundComplete = false;
    this.toActIdx = this.findNext((this.btn + 1) % this.p.length);
    if (this.toActIdx < 0) this._roundComplete = true;
    return { street: this._street, cards };
  }

  /** Used when the human leaves mid-hand: folds `seat` and settles the hand immediately on the full pre-drawn board. */
  concedeAndSettle(seat: SeatId): void {
    if (this._over) return;
    const q = this.get(seat);
    q.folded = true;
    this._street = 'river';
    this.resolve();
  }

  /* ------------------------------ resolution ------------------------------ */

  private resolve(): void {
    const liveP = this.live();
    const uncontested = liveP.length === 1;
    // build pots
    const levels = Array.from(new Set(this.p.map(q => q.total).filter(t => t > 0))).sort((a, b) => a - b);
    const pots: Array<{ amount: number; eligible: P[] }> = [];
    let prev = 0;
    let carry = 0;
    for (const lvl of levels) {
      let amount = carry;
      carry = 0;
      for (const q of this.p) amount += Math.max(0, Math.min(q.total, lvl) - prev);
      const eligible = this.p.filter(q => !q.folded && q.total >= lvl);
      prev = lvl;
      if (eligible.length === 0) { carry = amount; continue; }
      const last = pots[pots.length - 1];
      if (last && last.eligible.length === eligible.length && last.eligible.every((e, i) => e === eligible[i])) last.amount += amount;
      else pots.push({ amount, eligible });
    }
    if (carry > 0 && pots.length) pots[pots.length - 1].amount += carry;

    const scores = new Map<P, number>();
    const names = new Map<P, string>();
    if (!uncontested) {
      for (const q of liveP) {
        const sc = evaluate([q.hole[0], q.hole[1], ...this.board5]);
        scores.set(q, sc);
        names.set(q, describeScore(sc));
      }
    }
    const n = this.p.length;
    const won = new Map<P, number>();
    const potResults: PotResult[] = [];
    for (const pot of pots) {
      let winners: P[];
      if (pot.eligible.length === 1) winners = pot.eligible;
      else {
        let best = -1;
        winners = [];
        for (const q of pot.eligible) {
          const sc = scores.get(q)!;
          if (sc > best) { best = sc; winners = [q]; } else if (sc === best) winners.push(q);
        }
      }
      // odd chips go to the first winner left of the button
      const ordered = winners.slice().sort((a, b) => {
        const da = (this.p.indexOf(a) - this.btn - 1 + n * 2) % n;
        const db = (this.p.indexOf(b) - this.btn - 1 + n * 2) % n;
        return da - db;
      });
      const share = Math.floor(pot.amount / ordered.length);
      let rem = pot.amount - share * ordered.length;
      for (const w of ordered) {
        const extra = rem > 0 ? 1 : 0;
        if (rem > 0) rem--;
        won.set(w, (won.get(w) ?? 0) + share + extra);
      }
      potResults.push({ amount: pot.amount, eligible: pot.eligible.map(e => e.seat), winners: ordered.map(w => w.seat) });
    }
    const totalPot = this.sumTotal();
    for (const [q, w] of won) q.stack += w;
    for (const q of this.p) q.bet = 0;
    const winners = this.p.filter(q => (won.get(q) ?? 0) > 0).map(q => ({ seat: q.seat, won: won.get(q)! }));
    const showdown: ShowdownResult[] = uncontested ? [] : liveP
      .map(q => ({ seat: q.seat, hole: [q.hole[0], q.hole[1]] as [Card, Card], handName: names.get(q)!, won: won.get(q) ?? 0, score: scores.get(q)! }))
      .sort((a, b) => b.score - a.score)
      .map(({ score: _s, ...rest }) => rest);
    this._results = { winners, showdown, pots: potResults, uncontested, totalPot };
    this._over = true;
    this.toActIdx = -1;
    this._roundComplete = false;
  }

  /* ------------------------------ AI context ------------------------------ */

  positionOf(seat: SeatId): PositionName {
    const n = this.p.length;
    const idx = this.p.findIndex(q => q.seat === seat);
    const off = (idx - this.btn + n) % n;
    if (n === 2) return off === 0 ? 'button' : 'bb';
    if (off === 0) return 'button';
    if (off === 1) return 'sb';
    if (off === 2) return 'bb';
    if (off === n - 1) return 'late';
    if (off === 3) return 'early';
    return 'middle';
  }

  buildContext(seat: SeatId): DecisionContext {
    const q = this.get(seat);
    const active = this.activeCount();
    let yet = 0;
    const opponents: OpponentView[] = [];
    for (const o of this.p) {
      if (o === q) continue;
      opponents.push({ seat: o.seat, stack: o.stack, bet: o.bet, folded: o.folded, allIn: o.allIn });
      if (this.needsToAct(o, active)) yet++;
    }
    return {
      seat,
      hole: [q.hole[0], q.hole[1]],
      board: this.board,
      street: this._street,
      pot: this.sumTotal(),
      stack: q.stack,
      myBet: q.bet,
      currentBet: this.currentBet,
      legal: this.legalActions(seat),
      smallBlind: this.sbAmt,
      bigBlind: this.bbAmt,
      position: this.positionOf(seat),
      playersInHand: this.live().length,
      playersYetToAct: yet,
      opponents,
      history: this.hist.slice(),
      preflopRaiser: this.pfRaiser,
      preflopRaises: this.pfRaises,
      lastAggressor: this.lastAggr,
      raisesThisStreet: this._raisesThisStreet,
      wasAggressorLastStreet: this.prevAggr === seat,
      rng: this.rng,
    };
  }
}

/* ====================================================================== */
/*  Headless runner                                                        */
/* ====================================================================== */

export interface HeadlessSeatStats {
  handsDealt: number;
  /** Fractions 0..1 of handsDealt. */
  vpip: number;
  pfr: number;
  /** Showdowns / hands that saw the flop (0..1). */
  wtsd: number;
  vpipHands: number;
  pfrHands: number;
  sawFlop: number;
  showdowns: number;
  showdownsWon: number;
  /** Net chips won, excluding rebuys. */
  wonChips: number;
  /** Net big blinds won per 100 hands dealt. */
  bbPer100: number;
  folds: number;
  calls: number;
  raises: number;
  checks: number;
  rebuys: number;
  finalStack: number;
}

export interface HeadlessOptions {
  stacks: Record<SeatId, number>;
  ais: Record<SeatId, PokerAI>;
  hands: number;
  rng?: () => number;
  /** Starting amount a seat reloads to when its stack drops below REBUY_BELOW. Defaults to `stacks`. */
  rebuyTo?: Record<SeatId, number>;
  /** Test hook, called after each hand has been settled (before the next rebuy). */
  onHand?: (info: { handNumber: number; engine: HandEngine; stacks: Record<SeatId, number>; totalRebuyChips: number; startStacks: Record<SeatId, number> }) => void;
}

const emptyStats = (): HeadlessSeatStats => ({
  handsDealt: 0, vpip: 0, pfr: 0, wtsd: 0, vpipHands: 0, pfrHands: 0, sawFlop: 0, showdowns: 0, showdownsWon: 0,
  wonChips: 0, bbPer100: 0, folds: 0, calls: 0, raises: 0, checks: 0, rebuys: 0, finalStack: 0,
});

/** Plays `hands` hands with instant decisions. Illegal or throwing AIs are repaired, never fatal. */
export function runHeadless(opts: HeadlessOptions): Record<SeatId, HeadlessSeatStats> {
  const rng = opts.rng ?? Math.random;
  const seats = SEAT_ORDER.filter(s => opts.ais[s] && (opts.stacks[s] ?? 0) > 0);
  if (seats.length < 2) throw new Error('runHeadless needs at least 2 seats');
  const rebuyTo = opts.rebuyTo ?? opts.stacks;
  const stacks = {} as Record<SeatId, number>;
  const stats = {} as Record<SeatId, HeadlessSeatStats>;
  for (const s of SEAT_ORDER) { stacks[s] = seats.includes(s) ? opts.stacks[s] : 0; stats[s] = emptyStats(); }
  let totalRebuy = 0;
  let btnIdx = Math.floor(rng() * seats.length);
  for (let h = 1; h <= opts.hands; h++) {
    for (const s of seats) {
      if (stacks[s] < Math.min(REBUY_BELOW, rebuyTo[s])) {
        const add = rebuyTo[s] - stacks[s];
        stacks[s] = rebuyTo[s]; totalRebuy += add; stats[s].rebuys++;
      }
    }
    const startStacks = { ...stacks };
    const eng = new HandEngine(seats.map(s => ({ seat: s, stack: stacks[s] })), seats[btnIdx], rng);
    for (const s of seats) { try { opts.ais[s].newHand?.(); } catch { /* ignore */ } }
    eng.start();
    let guard = 0;
    while (!eng.isOver) {
      if (++guard > 500) throw new Error('hand did not terminate');
      const who = eng.toAct;
      if (who === null) { eng.nextStreet(); continue; }
      let act: PlayerAction;
      try { act = opts.ais[who].decide(eng.buildContext(who)); } catch { act = { kind: 'fold' }; }
      eng.applyAction(who, act);
    }
    const res = eng.results!;
    const hist = eng.history;
    const vp = new Set<SeatId>(); const pf = new Set<SeatId>(); const folded = new Set<SeatId>();
    for (const r of hist) {
      const st = stats[r.seat];
      if (r.kind === 'fold') { st.folds++; if (r.street === 'preflop') folded.add(r.seat); }
      else if (r.kind === 'call') { st.calls++; if (r.street === 'preflop') vp.add(r.seat); }
      else if (r.kind === 'raise') { st.raises++; if (r.street === 'preflop') { vp.add(r.seat); pf.add(r.seat); } }
      else if (r.kind === 'check') st.checks++;
    }
    const sawFlop = eng.street !== 'preflop';
    for (const s of seats) {
      const st = stats[s];
      st.handsDealt++;
      if (vp.has(s)) st.vpipHands++;
      if (pf.has(s)) st.pfrHands++;
      if (sawFlop && !folded.has(s)) st.sawFlop++;
      stacks[s] = eng.stackOf(s);
      st.wonChips += stacks[s] - startStacks[s];
    }
    for (const r of res.showdown) { stats[r.seat].showdowns++; if (r.won > 0) stats[r.seat].showdownsWon++; }
    opts.onHand?.({ handNumber: h, engine: eng, stacks, totalRebuyChips: totalRebuy, startStacks: opts.stacks });
    btnIdx = (btnIdx + 1) % seats.length;
  }
  for (const s of SEAT_ORDER) {
    const st = stats[s];
    st.finalStack = stacks[s];
    if (st.handsDealt > 0) {
      st.vpip = st.vpipHands / st.handsDealt;
      st.pfr = st.pfrHands / st.handsDealt;
      st.bbPer100 = (st.wonChips / BIG_BLIND) / st.handsDealt * 100;
    }
    st.wtsd = st.sawFlop > 0 ? st.showdowns / st.sawFlop : 0;
  }
  return stats;
}
