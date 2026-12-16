/**
 * Timed Texas Hold'em game loop. Drives HandEngine, the four injected AIs and the human through PokerEvents.
 * Plain TypeScript: no Angular / Three imports.
 */
import {
  ActionRecord, Card, IPokerGame, KILL_MS, KILL_TIMELINE, MAX_BUY_IN, MIN_BUY_IN, Phase, PlayerAction, PokerAI, PokerEvents,
  PokerSnapshot, SEAT_NAME, SEAT_ORDER, SeatId, SeatState, ShowdownResult, TILT_SEAT, cardName,
} from './poker-types';
import { HandEngine, HandResults, REBUY_BELOW } from './poker-engine';
import { categoryOf, evaluate } from './poker-eval';
import { TILT, TiltMeter } from './poker-tilt';
import type { TiltAware } from './poker-ai-tilt';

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

export const DEFAULT_AI_STACKS: Record<AISeatId, number> = { pug: 150, tilt: 200, fox: 200, fish: 100 };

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
  /** Seats shot by the Tilt Monster (the human is in here only while his death plays). Cleared by sitDown(). */
  private dead = new Set<SeatId>();
  private meter = new TiltMeter();
  /** The tilt seat's stack when the current hand started. */
  private tiltStart = 0;
  private killVictim: SeatId | null = null;

  constructor(private events: PokerEvents, private ais: Record<AISeatId, PokerAI>, options?: Partial<PokerOptions>) {
    const d = defaultOptions();
    this.o = { ...d, ...(options ?? {}), aiStacks: { ...d.aiStacks, ...(options?.aiStacks ?? {}) } };
    this.stacks = this.freshStacks(0);
    this.meter.onChange = c => { if (!this.disposed) this.events.tilt(c.level, c.delta, c.cause, c.reason); };
  }

  private freshStacks(player: number): Record<SeatId, number> {
    return { pug: this.o.aiStacks.pug, tilt: this.o.aiStacks.tilt, fox: this.o.aiStacks.fox, fish: this.o.aiStacks.fish, player };
  }

  /* ------------------------------ IPokerGame ------------------------------ */

  getSnapshot(): PokerSnapshot { return this.buildSnapshot(); }

  sitDown(buyIn: number): void {
    this.checkBuyIn(buyIn);
    if (this.disposed) throw new Error('game disposed');
    if (this.humanSeated) throw new Error('already seated');
    this.humanSeated = true;
    // everybody who was shot is back, with fresh stacks, and the monster has cooled down
    this.dead.clear();
    this.killVictim = null;
    this.stacks = this.freshStacks(buyIn);
    const prevLevel = this.meter.level;
    this.meter.reset(TILT.startLevel);
    if (prevLevel !== this.meter.level) this.events.tilt(this.meter.level, this.meter.level - prevLevel, null, 'New game');
    this.handNumber = 0;
    const living = this.living();
    this.button = living[Math.floor(this.o.rng() * living.length) % living.length];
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
    // the human is being shot: his chips are forfeit, the sequence plays out and playerKilled() follows on time
    if (this.dead.has('player')) return 0;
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
    this.killVictim = null; // a kill that was playing is abandoned: the victim (if an AI) stays dead until the next sitDown()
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

  private blankActions(): Record<SeatId, string> { return { pug: '', tilt: '', player: '', fox: '', fish: '' }; }

  /** Seats that take part in hands: not dead, and the human only while seated. In SEAT_ORDER order. */
  private living(): SeatId[] {
    return SEAT_ORDER.filter(s => !this.dead.has(s) && (s !== 'player' || this.humanSeated));
  }

  private checkBuyIn(n: number): void {
    if (!Number.isInteger(n) || n < MIN_BUY_IN || n > MAX_BUY_IN) throw new Error(`Buy-in must be between ${MIN_BUY_IN} and ${MAX_BUY_IN}`);
  }

  /** The button moves to the next living seat clockwise. */
  private rotateButton(): void {
    const n = SEAT_ORDER.length;
    const living = this.living();
    let i = SEAT_ORDER.indexOf(this.button);
    for (let k = 0; k < n; k++) {
      i = (i + 1) % n;
      if (living.includes(SEAT_ORDER[i])) { this.button = SEAT_ORDER[i]; return; }
    }
  }

  private syncStacks(): void {
    if (!this.engine) return;
    for (const s of this.engine.seats) this.stacks[s] = this.engine.stackOf(s);
  }

  private startHand(): void {
    const living = this.living();
    if (living.length < 2) { // cannot happen (the monster never dies and the human is seated); stay safe anyway
      this.phase = 'between';
      this.message = 'Waiting for players...';
      this.emitSnapshot();
      return;
    }
    if (!living.includes(this.button)) this.rotateButton();
    this.handNumber++;
    for (const s of living) {
      if (s === 'player') continue;
      if (this.stacks[s] < REBUY_BELOW) {
        this.stacks[s] = this.o.aiStacks[s];
        this.events.dealer(`${SEAT_NAME[s]} reloads.`);
      }
    }
    this.lastAction = this.blankActions();
    this.revealed.clear();
    this.thinking = null;
    for (const s of living) if (s !== 'player') { try { this.ais[s].newHand?.(); } catch { /* ignore */ } }
    this.tiltStart = this.stacks[TILT_SEAT];
    this.engine = new HandEngine(living.map(s => ({ seat: s, stack: this.stacks[s] })), this.button, this.o.rng);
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
    if (seat === TILT_SEAT) { const t = this.ais['tilt'] as Partial<TiltAware>; if (typeof t.setTilt === 'function') t.setTilt(this.meter.level); }
    try { action = this.ais[seat as AISeatId].decide(ctx); } catch { action = { kind: ctx.legal.canCheck ? 'check' : 'fold' }; }
    this.act(seat, action, ctx.legal.isOpeningBet);
    this.proceed();
  }

  private act(seat: SeatId, action: PlayerAction, wasOpening: boolean): void {
    const eng = this.engine!;
    const lastAggr = eng.buildContext(seat).lastAggressor; // who was the aggressor before this action
    const rec = eng.applyAction(seat, action);
    const text = actionText(rec, wasOpening);
    this.lastAction[seat] = text;
    this.events.action(seat, rec, text);
    this.tiltOnAction(seat, rec, lastAggr);
  }

  /* ------------------------------ tilt meter ------------------------------ */

  private nameOf(s: SeatId): string { return s === 'player' ? 'You' : SEAT_NAME[s]; }

  /** Bar changes caused by a single action: being re-raised and being bullied off a pot. */
  private tiltOnAction(seat: SeatId, rec: ActionRecord, lastAggr: SeatId | null): void {
    const eng = this.engine;
    if (!eng || !eng.has(TILT_SEAT)) return;
    const t = eng.seatView(TILT_SEAT);
    if (seat === TILT_SEAT) {
      if (rec.kind === 'fold' && rec.street !== 'preflop' && t.total > 0 && lastAggr && lastAggr !== TILT_SEAT) {
        this.meter.add(TILT.foldAfterInvest, lastAggr, `Bullied off the pot by ${this.nameOf(lastAggr)}`);
      }
    } else if (rec.kind === 'raise' && !t.folded) {
      if (lastAggr === TILT_SEAT) this.meter.add(TILT.reraised, seat, `Raised by ${this.nameOf(seat)}`);
      else this.meter.add(TILT.pressure, seat, `Pushed around by ${this.nameOf(seat)}`);
    }
  }

  /** Bar changes caused by the end of a hand (showdown losses, wins, time passing). */
  private tiltOnHandResult(res: HandResults): void {
    const eng = this.engine;
    if (!eng) return;
    if (eng.has(TILT_SEAT)) {
      const v = eng.seatView(TILT_SEAT);
      if (v.total > 0) {
        const got = res.winners.find(w => w.seat === TILT_SEAT)?.won ?? 0;
        const net = got - v.total;
        const sd = res.showdown.find(r => r.seat === TILT_SEAT);
        const main = res.winners.filter(w => w.seat !== TILT_SEAT).sort((a, b) => b.won - a.won)[0];
        if (net < 0 && sd && main) {
          const lost = -net;
          let d = TILT.loseBase + TILT.loseScale * Math.min(1, lost / Math.max(TILT.loseMinStack, this.tiltStart));
          const strong = categoryOf(evaluate([sd.hole[0], sd.hole[1], ...eng.board])) >= 2;
          if (strong) d *= TILT.badBeatMult;
          this.meter.add(d, main.seat, `${strong ? 'Bad beat by' : 'Beaten by'} ${this.nameOf(main.seat)}`);
          if (v.allIn) this.meter.add(TILT.allInLossExtra, main.seat, `Lost an all-in to ${this.nameOf(main.seat)}`);
        } else if (net < 0 && !sd && main && -net >= TILT.lostPotMinChips) {
          const d = TILT.lostPotBase + TILT.lostPotScale * Math.min(1, -net / Math.max(TILT.loseMinStack, this.tiltStart));
          this.meter.add(d, main.seat, `Lost a pot to ${this.nameOf(main.seat)}`);
        } else if (net > 0) {
          const k = Math.max(TILT.winScaleMin, Math.min(TILT.winScaleMax, net / TILT.winRefChips));
          this.meter.calm(TILT.winCalm * k, 'Won a pot', TILT_SEAT);
        }
      }
    }
    this.meter.calm(TILT.handCalm, 'Cooling off');
    this.meter.decayContributions();
  }

  private finishHand(): void {
    const eng = this.engine!;
    const res = eng.results!;
    this.thinking = null;
    this.syncStacks();
    for (const r of res.showdown) this.revealed.add(r.seat);
    this.tiltOnHandResult(res);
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
    if (this.meter.pending && this.humanSeated) { this.startKill(); return; }
    this.continueAfterHand();
  }

  /* ------------------------------ the kill ------------------------------ */

  /** The bar is full and the hand is over: the monster shoots. Freezes the game for KILL_MS. */
  private startKill(): void {
    const victim = this.meter.resolveVictim(this.living(), this.o.rng);
    if (!victim) { this.meter.afterKill(); this.continueAfterHand(); return; }
    this.killVictim = victim;
    this.dead.add(victim);
    this.stacks[victim] = 0;
    // the button never rests on a dead seat: step back so the next rotation lands on the natural next seat
    if (this.button === victim) {
      const n = SEAT_ORDER.length;
      const living = this.living();
      let i = SEAT_ORDER.indexOf(victim);
      for (let k = 0; k < n; k++) {
        i = (i - 1 + n) % n;
        if (living.includes(SEAT_ORDER[i])) { this.button = SEAT_ORDER[i]; break; }
      }
    }
    this.thinking = null;
    this.phase = 'shooting';
    this.message = victim === 'player' ? `${SEAT_NAME[TILT_SEAT]} is aiming at you!` : `${SEAT_NAME[TILT_SEAT]} blows his top at ${SEAT_NAME[victim]}!`;
    this.events.shot(TILT_SEAT, victim, KILL_MS);
    this.emitSnapshot();
    this.later(KILL_TIMELINE.holster, () => { if (this.meter.pending) { this.meter.afterKill(); this.emitSnapshot(); } });
    this.later(KILL_MS, () => this.endKill());
  }

  private endKill(): void {
    const victim = this.killVictim;
    this.killVictim = null;
    if (this.meter.pending) this.meter.afterKill();
    if (victim === 'player') {
      this.humanSeated = false;
      this.dead.delete('player');
      this.stacks.player = 0;
      this.handLive = false;
      this.engine = null;
      this.revealed.clear();
      this.thinking = null;
      this.phase = 'away';
      this.message = 'Take a seat to play.';
      this.emitSnapshot();
      this.events.playerKilled();
      return;
    }
    this.continueAfterHand();
  }

  private continueAfterHand(): void {
    this.phase = 'between';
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
      if (this.dead.has(seat)) {
        return {
          seat, name: SEAT_NAME[seat], stack: 0, bet: 0, folded: false, allIn: false, inHand: false,
          isButton: false, hole: null, thinking: false, lastAction: '', dead: true,
        };
      }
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
        dead: false,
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
      tilt: this.meter.level,
      tiltTarget: this.meter.target && !this.dead.has(this.meter.target) ? this.meter.target : null,
    };
  }

  private emitSnapshot(): void {
    if (this.disposed) return;
    this.events.snapshot(this.buildSnapshot());
  }
}

