import { Injectable, computed, inject, signal } from '@angular/core';
import { BlackjackService } from '../blackjack/blackjack.service';
import { EMPTY_BETS, FRUIT_BY_ID, FruitId, SEGMENTS, SEGMENT_COUNT } from './fruit-wheel.models';

export type WheelPhase = 'betting' | 'spinning' | 'settled';

/** Shares the player's chips with blackjack, so winnings carry between games. */
@Injectable({ providedIn: 'root' })
export class FruitWheelService {
  private readonly wallet = inject(BlackjackService);
  private readonly blackjack = this.wallet;

  readonly bankroll = this.wallet.bankroll;
  readonly bets = signal<Record<FruitId, number>>(EMPTY_BETS());
  readonly phase = signal<WheelPhase>('betting');
  readonly resultIndex = signal<number | null>(null);
  readonly lastBets = signal<Record<FruitId, number> | null>(null);
  readonly message = signal('Pick a chip and bet on a fruit.');
  /** Net result of the last spin: positive = won, negative = lost, 0 = no bet / not settled. */
  readonly lastNet = signal(0);

  readonly totalBet = computed(() => Object.values(this.bets()).reduce((a, b) => a + b, 0));
  readonly canSpin = computed(() => this.phase() !== 'spinning' && this.totalBet() > 0);
  readonly canRebet = computed(() => {
    const last = this.lastBets();
    if (!last || this.phase() === 'spinning' || this.totalBet() > 0) return false;
    const total = Object.values(last).reduce((a, b) => a + b, 0);
    return total > 0 && total <= this.bankroll();
  });
  readonly broke = computed(
    () => this.phase() !== 'spinning' && this.totalBet() === 0 && this.bankroll() < 10,
  );

  addBet(fruit: FruitId, amount: number): void {
    if (this.phase() === 'spinning' || this.bankroll() < amount) return;
    this.startBetting();
    this.wallet.bankroll.update((b) => b - amount);
    this.bets.update((bets) => ({ ...bets, [fruit]: bets[fruit] + amount }));
  }

  clearBets(): void {
    if (this.phase() === 'spinning') return;
    this.wallet.bankroll.update((b) => b + this.totalBet());
    this.bets.set(EMPTY_BETS());
    this.message.set('Pick a chip and bet on a fruit.');
  }

  rebet(): void {
    const last = this.lastBets();
    if (!last || !this.canRebet()) return;
    this.startBetting();
    const total = Object.values(last).reduce((a, b) => a + b, 0);
    this.wallet.bankroll.update((b) => b - total);
    this.bets.set({ ...last });
  }

  /** Locks the bets and picks the winning segment. Returns its index, or null if nothing was staked. */
  spin(): number | null {
    if (!this.canSpin()) return null;
    const index = Math.floor(Math.random() * SEGMENT_COUNT);
    this.phase.set('spinning');
    this.resultIndex.set(index);
    this.message.set('No more bets. Spinning...');
    return index;
  }

  /** Pays out once the wheel has stopped. */
  settle(): void {
    const index = this.resultIndex();
    if (index === null || this.phase() !== 'spinning') return;
    const winner = FRUIT_BY_ID[SEGMENTS[index]];
    const bets = this.bets();
    const staked = this.totalBet();
    const stake = bets[winner.id];
    const win = stake > 0 ? stake * (winner.payout + 1) : 0;
    this.wallet.bankroll.update((b) => b + win);
    this.lastBets.set({ ...bets });
    this.bets.set(EMPTY_BETS());
    this.lastNet.set(win - staked);
    this.phase.set('settled');
    this.message.set(
      stake > 0
        ? `${winner.emoji} ${winner.name}! You win ${win.toLocaleString()} (${winner.payout} to 1).`
        : `${winner.emoji} ${winner.name}. No winning bet this time.`,
    );
  }

  restart(): void {
    this.blackjack.restart();
    this.bets.set(EMPTY_BETS());
    this.phase.set('betting');
    this.resultIndex.set(null);
    this.message.set('Pick a chip and bet on a fruit.');
  }

  private startBetting(): void {
    if (this.phase() === 'settled') {
      this.phase.set('betting');
      this.resultIndex.set(null);
      this.lastNet.set(0);
      this.message.set('Pick a chip and bet on a fruit.');
    }
  }
}
