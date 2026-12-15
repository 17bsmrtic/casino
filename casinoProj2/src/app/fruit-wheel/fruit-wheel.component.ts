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
  ViewChild,
  computed,
  inject,
  signal,
} from '@angular/core';
import { DecimalPipe } from '@angular/common';
import { RouterLink } from '@angular/router';
import { CHIPS } from '../blackjack/blackjack.service';
import { FruitWheelScene } from './fruit-wheel-scene';
import { FRUITS, FRUIT_BY_ID, Fruit, SEGMENTS, SEGMENT_COUNT } from './fruit-wheel.models';
import { FruitWheelService } from './fruit-wheel.service';

@Component({
  selector: 'app-fruit-wheel',
  standalone: true,
  imports: [RouterLink, DecimalPipe],
  templateUrl: './fruit-wheel.component.html',
  styleUrl: './fruit-wheel.component.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class FruitWheelComponent implements AfterViewInit, OnDestroy {
  /** Shown on top of the casino floor: no page links, a Stand up button instead. */
  @Input() embedded = false;
  @Output() readonly leave = new EventEmitter<void>();

  protected readonly game = inject(FruitWheelService);
  private readonly zone = inject(NgZone);

  @ViewChild('stage', { static: true }) private stage!: ElementRef<HTMLElement>;
  @ViewChild('canvas', { static: true }) private canvas!: ElementRef<HTMLCanvasElement>;

  protected readonly fruits = FRUITS;
  protected readonly chips = CHIPS;
  protected readonly segments = SEGMENT_COUNT;
  protected readonly selected = signal<number>(CHIPS[0]);
  protected readonly failed = signal(false);
  /** The fruit the wheel landed on, shown big once the spin has finished. */
  protected readonly resultFruit = computed(() => {
    const index = this.game.resultIndex();
    return this.game.phase() === 'settled' && index !== null ? FRUIT_BY_ID[SEGMENTS[index]] : null;
  });

  private scene?: FruitWheelScene;
  private resizeObserver?: ResizeObserver;

  ngAfterViewInit(): void {
    const stage = this.stage.nativeElement;
    try {
      this.zone.runOutsideAngular(() => {
        this.scene = new FruitWheelScene(this.canvas.nativeElement, () => this.game.bets());
        this.resizeObserver = new ResizeObserver(() =>
          this.scene?.resize(stage.clientWidth, stage.clientHeight),
        );
        this.resizeObserver.observe(stage);
      });
    } catch (error) {
      console.error('The fruit wheel could not start', error);
      this.failed.set(true);
    }
  }

  ngOnDestroy(): void {
    this.resizeObserver?.disconnect();
    this.scene?.dispose();
    // leaving mid-spin: pay out so the game is not stuck when the player comes back
    if (this.game.phase() === 'spinning') this.game.settle();
  }

  @HostListener('window:keydown', ['$event'])
  protected onKey(event: KeyboardEvent): void {
    if (this.embedded && event.code === 'Escape') this.leave.emit();
  }

  protected bet(fruit: Fruit): void {
    this.game.addBet(fruit.id, this.selected());
  }

  protected async spin(): Promise<void> {
    const index = this.game.spin();
    if (index === null) return;
    if (this.scene) await this.scene.spinTo(index);
    else await new Promise((done) => setTimeout(done, 1200));
    this.zone.run(() => {
      this.game.settle();
      if (this.game.lastNet() > 0) this.scene?.celebrate();
    });
  }
}
