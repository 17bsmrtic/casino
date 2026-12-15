/**
 * Timed Texas Hold'em game loop. Drives HandEngine, the four injected AIs and the human through PokerEvents.
 * Plain TypeScript: no Angular / Three imports.
 */
import {
  ActionRecord, Card, IPokerGame, MAX_BUY_IN, MIN_BUY_IN, Phase, PlayerAction, PokerAI, PokerEvents,
  PokerSnapshot, SEAT_NAME, SEAT_ORDER, SeatId, SeatState, ShowdownResult, cardName,
} from './poker-types';
import { HandEngine, REBUY_BELOW } from './poker-engine';

export type AISeatId = Exclude<SeatId, 'player'>;

export interface PokerOptions {
  /** Base AI "thinking" time; each wait is thinkMs +-10% (never below 0). */
  thinkMs: number;
  /** Pause after dealing before betting starts. */
  dealMs: number;
  /** Pause between streets (also between run-out streets). */
  streetMs: number;
  /** Pause showing the result of a hand. */
  showdownMs: number;
  nextHandMs: number;
  /** Starting (and reload) stacks of the AIs. */
  aiStacks: Record<AISeatId, number>;
  rng: () => number;
  schedule: (fn: () => void, ms: number) => unknown;
  cancel: (handle: unknown) => void;
}

export const DEFAULT_AI_STACKS: Record<AISeatId, number> = { pug: 150, whale: 200, fox: 200, fish: 100 };

export function defaultOptions(): PokerOptions {
  return {
    thinkMs: 5000, dealMs: 1600, streetMs: 1100, showdownMs: 5000, nextHandMs: 1500,
    aiStacks: { ...DEFAULT_AI_STACKS },
    rng: Math.random,
    schedule: (fn, ms) => setTimeout(fn, ms),
    cancel: h => clearTimeout(h as ReturnType<typeof setTimeout>),
  };
}

/** Caption for a speech bubble: "Fold", "Check", "Call 6", "Raise to 12", "Bet 8", "All in 40". */
export function actionText(rec: ActionRecord, wasOpeningBet: boolean): string {
  if (rec.kind === 'fold') return 'Fold';
  if (rec.kind === 'check') return 'Check';
  if (rec.allIn) return `All in ${rec.to}`;
  if (rec.kind === 'call') return `Call ${rec.amount}`;
  if (rec.kind === 'raise') return wasOpeningBet ? `Bet ${rec.to}` : `Raise to ${rec.to}`;
  return rec.kind;
}

const withArticle = (name: string): string => {
  const lower = name.charAt(0).toLowerCase() + name.slice(1);
  if (/^(Pair|Flush|Straight|Full house|Royal flush)/.test(name)) return 'a ' + lower;
  return lower; // "Two pair, ...", "Three of a kind, ...", "Four of a kind, ...", "Ace high"
};
const chips = (n: number): string => `${n} chip${n === 1 ? '' : 's'}`;

export class PokerGame implements IPokerGame {
  readonly minBuyIn = MIN_BUY_IN;
  readonly maxBuyIn = MAX_BUY_IN;

  private o: PokerOptions;
  private phase: Phase = 'away';
  private handNumber = 0;
  private engine: HandEngine | null = null;
  private stacks: Record<SeatId, number>;
  private button: SeatId = 'pug';
  private handLive = false; // a hand has been dealt and its result is still on display / in progress
  private thinking: SeatId | null = null;
  private lastAction: Record<SeatId, string> = this.blankActions();
  private revealed = new Set<SeatId>();
  private message = 'Take a seat to play.';
  private timers = new Set<unknown>();
  private gen = 0;
  private disposed = false;
  private humanSeated = false;

  constructor(private events: PokerEvents, private ais: Record<AISeatId, PokerAI>, options?: Partial<PokerOptions>) {
    const d = defaultOptions();
    this.o = { ...d, ...(options ?? {}), aiStacks: { ...d.aiStacks, ...(options?.aiStacks ?? {}) } };
    this.stacks = { pug: this.o.aiStacks.pug, whale: this.o.aiStacks.whale, fox: this.o.aiStacks.fox, fish: this.o.aiStacks.fish, player: 0 };
  }

  /* ------------------------------ IPokerGame ------------------------------ */

  getSnapshot(): PokerSnapshot { return this.buildSnapshot(); }

  sitDown(buyIn: number): void {
    this.checkBuyIn(buyIn);
    if (this.disposed) throw new Error('game disposed');
    if (this.humanSeated) throw new Error('already seated');
    this.humanSeated = true;
    this.stacks = { pug: this.o.aiStacks.pug, whale: this.o.aiStacks.whale, fox: this.o.aiStacks.fox, fish: this.o.aiStacks.fish, player: buyIn };
    this.handNumber = 0;
    this.button = SEAT_ORDER[Math.floor(this.o.rng() * SEAT_ORDER.length) % SEAT_ORDER.length];
    this.startHand();
  }

  playerAct(action: PlayerAction): void {
    if (this.phase !== 'betting' || !this.engine || this.engine.toAct !== 'player') return;
    const legal = this.engine.legalActions('player');
    this.act('player', action, legal.isOpeningBet);
    this.proceed();
  }

  rebuy(buyIn: number): void {
    if (this.phase !== 'busted') return;
    this.checkBuyIn(buyIn);
    this.stacks.player = buyIn;
    this.rotateButton();
    this.startHand();
  }

  standUp(): number {
    if (!this.humanSeated) return 0;
    this.gen++;
    this.cancelAll();
    this.thinking = null;
    let back = 0;
    const eng = this.engine;
    if (eng && !eng.isOver && (this.phase === 'dealing' || this.phase === 'betting')) {
      eng.concedeAndSettle('player'); // his committed chips stay in the pot; the rest is settled on the full board
      back = eng.stackOf('player');
    } else if (eng && this.handLive) {
      back = eng.stackOf('player');
    } else {
      back = this.stacks.player;
    }
    this.syncStacks();
    this.stacks.player = 0;
    this.humanSeated = false;
    this.phase = 'away';
    this.handLive = false;
    this.engine = null;
    this.revealed.clear();
    this.message = 'Take a seat to play.';
    this.emitSnapshot();
    return back;
  }

  dispose(): void {
    this.disposed = true;
    this.gen++;
    this.cancelAll();
  }

  /* ------------------------------ timers ------------------------------ */

  private later(ms: number, fn: () => void): void {
    const g = this.gen;
    let handle: unknown;
    handle = this.o.schedule(() => {
      this.timers.delete(handle);
      if (g !== this.gen || this.disposed) return;
      fn();
    }, Math.max(0, ms));
    this.timers.add(handle);
  }
  private cancelAll(): void {
    for (const h of this.timers) this.o.cancel(h);
    this.timers.clear();
  }
  private thinkDelay(): number {
    const j = 1 + (this.o.rng() * 2 - 1) * 0.1;
    return Math.max(0, this.o.thinkMs * j);
  }

  /* ------------------------------ hand flow ------------------------------ */

  private blankActions(): Record<SeatId, string> { return { pug: '', whale: '', player: '', fox: '', fish: '' }; }

  private checkBuyIn(n: number): void {
    if (!Number.isInteger(n) || n < MIN_BUY_IN || n > MAX_BUY_IN) throw new Error(`Buy-in must be between ${MIN_BUY_IN} and ${MAX_BUY_IN}`);
  }

  private rotateButton(): void {
    this.button = SEAT_ORDER[(SEAT_ORDER.indexOf(this.button) + 1) % SEAT_ORDER.length];
  }

  private syncStacks(): void {
    if (!this.engine) return;
    for (const s of this.engine.seats) this.stacks[s] = this.engine.stackOf(s);
  }

  private startHand(): void {
    this.handNumber++;
    for (const s of SEAT_ORDER) {
      if (s === 'player') continue;
      if (this.stacks[s] < REBUY_BELOW) {
        this.stacks[s] = this.o.aiStacks[s];
        this.events.dealer(`${SEAT_NAME[s]} reloads.`);
      }
    }
    this.lastAction = this.blankActions();
    this.revealed.clear();
    this.thinking = null;
    for (const s of SEAT_ORDER) if (s !== 'player') { try { this.ais[s].newHand?.(); } catch { /* ignore */ } }
    this.engine = new HandEngine(SEAT_ORDER.map(s => ({ seat: s, stack: this.stacks[s] })), this.button, this.o.rng);
    this.engine.start();
    this.handLive = true;
    this.phase = 'dealing';
    this.message = 'Dealing...';
    this.events.dealt(this.button, this.handNumber);
    this.events.dealer('Cards in the air.');
    this.later(this.o.dealMs, () => {
      this.phase = 'betting';
      this.proceed();
    });
    this.emitSnapshot();
  }

  /** Decides what happens next: finish, reveal a street, or ask somebody to act. Always ends with a snapshot or a schedule. */
  private proceed(): void {
    const eng = this.engine;
    if (!eng || this.disposed) return;
    if (eng.isOver) { this.finishHand(); return; }
    const who = eng.toAct;
    if (who === null) {
      this.thinking = null;
      this.message = eng.street === 'river' ? 'Showdown...' : 'Next card...';
      this.later(this.o.streetMs, () => this.advanceStreet());
      this.emitSnapshot();
      return;
    }
    if (who === 'player') {
      this.thinking = null;
      this.message = 'Your turn';
      this.emitSnapshot();
      return;
    }
    this.thinking = who;
    this.message = `Waiting for ${SEAT_NAME[who]}...`;
    this.later(this.thinkDelay(), () => this.aiTurn(who));
    this.emitSnapshot();
  }

  private advanceStreet(): void {
    const eng = this.engine;
    if (!eng || eng.isOver) return;
    const r = eng.nextStreet();
    if (!r) { this.finishHand(); return; }
    const names = r.cards.map(cardName).join(' ');
    this.events.board(r.street, r.cards);
    this.events.dealer(r.street === 'flop' ? `Flop: ${names}` : r.street === 'turn' ? `Turn: ${names}` : `River: ${names}`);
    this.proceed();
  }

  private aiTurn(seat: SeatId): void {
    const eng = this.engine;
    if (!eng || eng.toAct !== seat) return;
    this.thinking = null;
    const ctx = eng.buildContext(seat);
    let action: PlayerAction;
    try { action = this.ais[seat as AISeatId].decide(ctx); } catch { action = { kind: ctx.legal.canCheck ? 'check' : 'fold' }; }
    this.act(seat, action, ctx.legal.isOpeningBet);
    this.proceed();
  }

  private act(seat: SeatId, action: PlayerAction, wasOpening: boolean): void {
    const eng = this.engine!;
    const rec = eng.applyAction(seat, action);
    const text = actionText(rec, wasOpening);
    this.lastAction[seat] = text;
    this.events.action(seat, rec, text);
  }

  private finishHand(): void {
    const eng = this.engine!;
    const res = eng.results!;
    this.thinking = null;
    this.syncStacks();
    for (const r of res.showdown) this.revealed.add(r.seat);
    this.phase = 'showdown';
    this.message = this.resultMessage(res.winners, res.showdown, res.uncontested);
    if (!res.uncontested) this.events.dealer('Showdown');
    this.events.handComplete(res.winners.map(w => ({ seat: w.seat, won: w.won })), res.showdown.map(s => ({ ...s })));
    this.events.dealer(this.dealerResultLine(res.winners, res.uncontested));
    this.later(res.uncontested ? Math.min(this.o.showdownMs, Math.round(this.o.showdownMs * 0.4)) : this.o.showdownMs, () => this.afterHand());
    this.emitSnapshot();
  }

  private afterHand(): void {
    this.phase = 'between';
    this.revealed.clear();
    if (this.stacks.player <= 0) {
      this.phase = 'busted';
      this.message = "You're out of chips.";
      this.events.busted();
      this.emitSnapshot();
      return;
    }
    this.message = 'Next hand...';
    this.later(this.o.nextHandMs, () => { this.rotateButton(); this.startHand(); });
    this.emitSnapshot();
  }

  private dealerResultLine(winners: Array<{ seat: SeatId; won: number }>, uncontested: boolean): string {
    void uncontested;
    if (winners.length === 1) {
      const w = winners[0].seat;
      return w === 'player' ? 'You take the pot.' : `${SEAT_NAME[w]} takes the pot.`;
    }
    return `Split pot: ${winners.map(w => SEAT_NAME[w.seat]).join(' and ')}.`;
  }

  private resultMessage(winners: Array<{ seat: SeatId; won: number }>, showdown: ShowdownResult[], uncontested: boolean): string {
    const bySeat = new Map(showdown.map(s => [s.seat, s] as const));
    // the best hand's winner is named; side-pot-only winners are ignored in the headline
    const top = winners.slice().sort((a, b) => b.won - a.won)[0];
    if (!top) return 'Hand complete.';
    const hand = bySeat.get(top.seat);
    const suffix = !uncontested && hand ? ` with ${withArticle(hand.handName)}` : '';
    if (winners.length > 1 && !uncontested && winners.every(w => w.won === winners[0].won)) {
      return `Split pot: ${winners.map(w => SEAT_NAME[w.seat]).join(' and ')} share ${chips(winners.reduce((a, w) => a + w.won, 0))}${suffix}`;
    }
    if (top.seat === 'player') return `You won ${chips(top.won)}${suffix}`;
    return `${SEAT_NAME[top.seat]} won ${chips(top.won)}${suffix}`;
  }

  /* ------------------------------ snapshots ------------------------------ */

  private buildSnapshot(): PokerSnapshot {
    const eng = this.engine;
    const inHandPhase = this.handLive && eng !== null;
    const seats: SeatState[] = SEAT_ORDER.map(seat => {
      const v = inHandPhase && eng!.has(seat) ? eng!.seatView(seat) : null;
      let hole: [Card, Card] | null = null;
      if (v && eng) {
        if (seat === 'player' && (this.phase === 'dealing' || this.phase === 'betting' || this.phase === 'showdown')) hole = eng.holeOf(seat);
        else if (this.phase === 'showdown' && this.revealed.has(seat)) hole = eng.holeOf(seat);
      }
      const live = v !== null && (this.phase === 'dealing' || this.phase === 'betting' || this.phase === 'showdown');
      return {
        seat,
        name: SEAT_NAME[seat],
        stack: v ? v.stack : this.stacks[seat],
        bet: v && live && this.phase !== 'showdown' ? v.bet : 0,
        folded: live && v!.folded,
        allIn: live && v!.allIn && v!.stack === 0,
        inHand: live && !v!.folded,
        isButton: this.humanSeated && seat === this.button,
        hole,
        thinking: this.thinking === seat,
        lastAction: this.lastAction[seat],
      };
    });
    let legal = null;
    let toCall = 0;
    const toAct = this.phase === 'betting' && eng ? eng.toAct : null;
    if (toAct === 'player' && eng) { legal = eng.legalActions('player'); toCall = legal.callAmount; }
    return {
      phase: this.phase,
      handNumber: this.handNumber,
      street: eng ? eng.street : 'preflop',
      board: eng && this.handLive ? eng.board : [],
      pot: eng && this.handLive ? eng.pot : 0,
      seats,
      button: this.button,
      toAct,
      legal,
      toCall,
      message: this.message,
    };
  }

  private emitSnapshot(): void {
    if (this.disposed) return;
    this.events.snapshot(this.buildSnapshot());
  }
}

