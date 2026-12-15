import {
  AfterViewInit,
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  EventEmitter,
  HostListener,
  Input,
  NgZone,
  OnDestroy,
  Output,
  computed,
  effect,
  inject,
  signal,
  ViewChild,
} from '@angular/core';
import { DecimalPipe } from '@angular/common';
import { RouterLink } from '@angular/router';
import { BlackjackService, CHIPS } from '../blackjack/blackjack.service';
import { Card, HandValue, handValue, isBlackjack } from '../blackjack/blackjack.models';
import { BlackjackScene } from './blackjack-scene';

@Component({
  selector: 'app-blackjack-3d',
  standalone: true,
  imports: [DecimalPipe, RouterLink],
  templateUrl: './blackjack-3d.component.html',
  styleUrl: './blackjack-3d.component.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class Blackjack3dComponent implements AfterViewInit, OnDestroy {
  /** Shown on top of the casino floor: no page links, a Stand up button instead. */
  @Input() embedded = false;
  @Output() readonly leave = new EventEmitter<void>();

  protected readonly game = inject(BlackjackService);
  protected readonly chips = CHIPS;
  private readonly zone = inject(NgZone);

  @ViewChild('stage', { static: true }) private stage!: ElementRef<HTMLElement>;
  @ViewChild('canvas', { static: true }) private canvas!: ElementRef<HTMLCanvasElement>;

  /** True while the dealer is still moving. Buttons wait for it. */
  protected readonly busy = signal(false);
  /** Cards that are face up and have landed on the table. */
  private readonly visibleIds = signal<ReadonlySet<number>>(new Set());
  protected readonly failed = signal(false);
  private readonly sceneReady = signal(false);

  private scene?: BlackjackScene;
  private resizeObserver?: ResizeObserver;

  // Totals only count cards the player can actually see on the table.
  private readonly playerShown = computed(() =>
    this.game.player().filter((c) => this.visibleIds().has(c.id)),
  );
  private readonly dealerShown = computed(() =>
    this.game.dealer().filter((c) => this.visibleIds().has(c.id)),
  );
  protected readonly playerLabel = computed(() => this.totalLabel(this.playerShown()));
  protected readonly dealerLabel = computed(() => this.totalLabel(this.dealerShown()));
  protected readonly status = computed(() => (this.busy() ? '' : this.game.message()));

  constructor() {
    effect(() => {
      if (!this.sceneReady()) return;
      const state = {
        player: this.game.player(),
        dealer: this.game.dealer(),
        holeHidden: this.game.holeHidden(),
        bet: this.game.bet(),
        phase: this.game.phase(),
        outcome: this.game.outcome(),
        settledBet: this.game.settledBet(),
      };
      this.scene?.update(state);
    });
  }

  ngAfterViewInit(): void {
    const canvas = this.canvas.nativeElement;
    const stage = this.stage.nativeElement;
    try {
      this.zone.runOutsideAngular(() => {
        this.scene = new BlackjackScene(canvas, {
          onVisible: (ids) => this.zone.run(() => this.visibleIds.set(ids)),
          onBusy: (busy) => this.zone.run(() => this.busy.set(busy)),
        });
        this.resizeObserver = new ResizeObserver(() =>
          this.scene?.resize(stage.clientWidth, stage.clientHeight),
        );
        this.resizeObserver.observe(stage);
      });
      this.sceneReady.set(true);
    } catch (error) {
      console.error('3D blackjack could not start', error);
      this.failed.set(true);
    }
  }

  ngOnDestroy(): void {
    this.resizeObserver?.disconnect();
    this.scene?.dispose();
  }

  @HostListener('window:keydown', ['$event'])
  protected onKey(event: KeyboardEvent): void {
    if (this.embedded && event.code === 'Escape') {
      this.leave.emit();
      return;
    }
    if (event.ctrlKey || event.metaKey || event.altKey || this.busy()) return;
    if (this.game.phase() !== 'player') return;
    switch (event.key.toLowerCase()) {
      case 'h':
        this.game.hit();
        break;
      case 's':
        this.game.stand();
        break;
      case 'd':
        this.game.doubleDown();
        break;
    }
  }

  private totalLabel(cards: readonly Card[]): string {
    if (cards.length === 0) return '';
    const value: HandValue = handValue(cards);
    if (value.total > 21) return `Bust (${value.total})`;
    if (isBlackjack(cards)) return 'Blackjack';
    return value.soft ? `Soft ${value.total}` : `${value.total}`;
  }
}
