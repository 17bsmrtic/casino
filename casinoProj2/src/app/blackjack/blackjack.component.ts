import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { DecimalPipe } from '@angular/common';
import { BlackjackService, CHIPS } from './blackjack.service';
import { RouterLink } from '@angular/router';
import {
  Card,
  HandValue,
  RANK_NAMES,
  SUIT_NAMES,
  isBlackjack,
} from './blackjack.models';

@Component({
  selector: 'app-blackjack',
  standalone: true,
  imports: [DecimalPipe, RouterLink],
  templateUrl: './blackjack.component.html',
  styleUrl: './blackjack.component.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class BlackjackComponent {
  protected readonly game = inject(BlackjackService);
  protected readonly chips = CHIPS;

  protected isRed(card: Card): boolean {
    return card.suit === '♥' || card.suit === '♦';
  }

  protected cardLabel(card: Card): string {
    return `${RANK_NAMES[card.rank] ?? card.rank} of ${SUIT_NAMES[card.suit]}`;
  }

  protected totalLabel(cards: readonly Card[], value: HandValue): string {
    if (cards.length === 0) return '';
    if (value.total > 21) return `Bust (${value.total})`;
    if (isBlackjack(cards)) return 'Blackjack';
    return value.soft ? `Soft ${value.total}` : `${value.total}`;
  }
}
