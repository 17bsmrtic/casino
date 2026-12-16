import { Injectable, computed, signal } from '@angular/core';
import {
  Card,
  Outcome,
  Phase,
  RANKS,
  SUITS,
  handValue,
  isBlackjack,
} from './blackjack.models';

export const CHIPS = [10, 50, 100, 500] as const;

export const START_BANKROLL = 1000;
const DECKS = 6;
const RESHUFFLE_BELOW = 52; // cards left in the shoe
const DEALER_DELAY_MS = 650;

@Injectable({ providedIn: 'root' })
export class BlackjackService {
  readonly bankroll = signal(START_BANKROLL);
  readonly bet = signal(0);
  readonly lastBet = signal(0);
  readonly phase = signal<Phase>('betting');
  readonly player = signal<Card[]>([]);
  readonly dealer = signal<Card[]>([]);
  readonly outcome = signal<Outcome | null>(null);
  readonly message = signal('Place your bet.');
  /** The stake in play when the last hand settled, after any doubling. Used by the 3D table. */
  readonly settledBet = signal(0);

  readonly holeHidden = computed(() => this.phase() === 'player');
  readonly dealerVisible = computed(() =>
    this.holeHidden() ? this.dealer().slice(0, 1) : this.dealer(),
  );
  readonly playerValue = computed(() => handValue(this.player()));
  readonly dealerValue = computed(() => handValue(this.dealerVisible()));

  readonly canDouble = computed(
    () =>
      this.phase() === 'player' &&
      this.player().length === 2 &&
      this.bankroll() >= this.bet(),
  );
  readonly canDealAgain = computed(
    () => this.lastBet() > 0 && this.bankroll() >= this.lastBet(),
  );
  readonly broke = computed(
    () =>
      (this.phase() === 'betting' || this.phase() === 'settled') &&
      this.bet() === 0 &&
      this.bankroll() < CHIPS[0],
  );

  private shoe: Card[] = [];
  private nextId = 0;
  private timer: ReturnType<typeof setTimeout> | undefined;

  // ---- Betting -----------------------------------------------------------

  addChip(value: number): void {
    if (this.phase() !== 'betting' || this.bankroll() < value) return;
    this.bankroll.update((b) => b - value);
    this.bet.update((b) => b + value);
  }

  clearBet(): void {
    if (this.phase() !== 'betting') return;
    this.bankroll.update((b) => b + this.bet());
    this.bet.set(0);
  }

  // ---- Round flow --------------------------------------------------------

  deal(): void {
    if (this.phase() !== 'betting' || this.bet() < CHIPS[0]) return;
    if (this.shoe.length < RESHUFFLE_BELOW) this.shoe = this.buildShoe();

    this.lastBet.set(this.bet());
    const p1 = this.draw();
    const d1 = this.draw();
    const p2 = this.draw();
    const d2 = this.draw();
    this.player.set([p1, p2]);
    this.dealer.set([d1, d2]);
    this.outcome.set(null);
    this.phase.set('player');

    const playerBJ = isBlackjack([p1, p2]);
    const dealerBJ = isBlackjack([d1, d2]);
    if (playerBJ && dealerBJ) {
      this.settle('push', 'Both have blackjack.');
    } else if (playerBJ) {
      this.settle('blackjack', 'Blackjack!');
    } else if (dealerBJ) {
      this.settle('lose', 'Dealer has blackjack.');
    } else {
      this.message.set('Hit, stand, or double down.');
    }
  }

  hit(): void {
    if (this.phase() !== 'player') return;
    this.player.update((h) => [...h, this.draw()]);
    const { total } = this.playerValue();
    if (total > 21) this.settle('lose', 'Bust.');
    else if (total === 21) this.stand();
  }

  stand(): void {
    if (this.phase() !== 'player') return;
    this.phase.set('dealer');
    this.message.set('Dealer plays.');
    this.dealerStep();
  }

  doubleDown(): void {
    if (!this.canDouble()) return;
    this.bankroll.update((b) => b - this.bet());
    this.bet.update((b) => b * 2);
    this.player.update((h) => [...h, this.draw()]);
    if (this.playerValue().total > 21) this.settle('lose', 'Bust.');
    else this.stand();
  }

  newHand(): void {
    clearTimeout(this.timer);
    this.player.set([]);
    this.dealer.set([]);
    this.outcome.set(null);
    this.bet.set(0);
    this.phase.set('betting');
    this.message.set('Place your bet.');
  }

  dealAgain(): void {
    if (!this.canDealAgain()) return;
    const stake = this.lastBet();
    this.newHand();
    this.bankroll.update((b) => b - stake);
    this.bet.set(stake);
    this.deal();
  }

  restart(): void {
    this.bankroll.set(START_BANKROLL);
    this.lastBet.set(0);
    this.newHand();
  }

  // ---- Internals ---------------------------------------------------------

  /** Dealer draws on 16 or less and stands on all 17s, one card at a time. */
  private dealerStep(): void {
    const { total } = handValue(this.dealer());
    if (total < 17) {
      this.timer = setTimeout(() => {
        this.dealer.update((h) => [...h, this.draw()]);
        this.dealerStep();
      }, DEALER_DELAY_MS);
      return;
    }

    const player = this.playerValue().total;
    if (total > 21) this.settle('win', 'Dealer busts.');
    else if (player > total) this.settle('win', `${player} beats ${total}.`);
    else if (player === total) this.settle('push', `Both have ${total}.`);
    else this.settle('lose', `${total} beats ${player}.`);
  }

  private settle(outcome: Outcome, lead: string): void {
    clearTimeout(this.timer);
    const bet = this.bet();
    this.settledBet.set(bet);
    const payout = { blackjack: bet * 2.5, win: bet * 2, push: bet, lose: 0 }[outcome];
    const result = {
      blackjack: `Pays 3 to 2: you win ${bet * 1.5}.`,
      win: `You win ${bet}.`,
      push: 'Push, your bet is returned.',
      lose: `You lose ${bet}.`,
    }[outcome];

    this.bankroll.update((b) => b + payout);
    this.bet.set(0);
    this.outcome.set(outcome);
    this.message.set(`${lead} ${result}`);
    this.phase.set('settled');
  }

  private draw(): Card {
    return this.shoe.pop()!;
  }

  private buildShoe(): Card[] {
    const cards: Card[] = [];
    for (let d = 0; d < DECKS; d++) {
      for (const suit of SUITS) {
        for (const rank of RANKS) {
          cards.push({ id: this.nextId++, rank, suit });
        }
      }
    }
    // Fisher-Yates shuffle with a cryptographic random source
    for (let i = cards.length - 1; i > 0; i--) {
      const j = this.randomInt(i + 1);
      [cards[i], cards[j]] = [cards[j], cards[i]];
    }
    return cards;
  }

  private randomInt(max: number): number {
    const buf = new Uint32Array(1);
    crypto.getRandomValues(buf);
    return buf[0] % max;
  }
}
