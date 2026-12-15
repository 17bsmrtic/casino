import {
  AfterViewInit,
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  HostListener,
  NgZone,
  OnDestroy,
  ViewChild,
  inject,
  signal,
} from '@angular/core';
import { DecimalPipe } from '@angular/common';
import { Router, RouterLink } from '@angular/router';
import { BlackjackService } from '../blackjack/blackjack.service';
import { CasinoFloorScene } from './casino-floor-scene';

@Component({
  selector: 'app-casino-floor',
  standalone: true,
  imports: [RouterLink, DecimalPipe],
  templateUrl: './casino-floor.component.html',
  styleUrl: './casino-floor.component.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CasinoFloorComponent implements AfterViewInit, OnDestroy {
  private readonly zone = inject(NgZone);
  private readonly router = inject(Router);
  protected readonly wallet = inject(BlackjackService);

  @ViewChild('stage', { static: true }) private stage!: ElementRef<HTMLElement>;
  @ViewChild('canvas', { static: true }) private canvas!: ElementRef<HTMLCanvasElement>;

  /** Set while the player is close enough to sit down. */
  protected readonly prompt = signal<string | null>(null);
  protected readonly locked = signal(false);
  protected readonly leaving = signal(false);
  protected readonly failed = signal(false);
  protected readonly showHelp = signal(true);

  private scene?: CasinoFloorScene;
  private resizeObserver?: ResizeObserver;

  ngAfterViewInit(): void {
    const canvas = this.canvas.nativeElement;
    const stage = this.stage.nativeElement;
    try {
      this.zone.runOutsideAngular(() => {
        this.scene = new CasinoFloorScene(canvas, {
          onPrompt: (text) => this.zone.run(() => this.prompt.set(text)),
          onTouch: () => this.zone.run(() => this.showHelp.set(false)),
          onLock: (locked) =>
            this.zone.run(() => {
              this.locked.set(locked);
              if (locked) this.showHelp.set(false);
            }),
        });
        this.resizeObserver = new ResizeObserver(() =>
          this.scene?.resize(stage.clientWidth, stage.clientHeight),
        );
        this.resizeObserver.observe(stage);
      });
    } catch (error) {
      console.error('The casino floor could not start', error);
      this.failed.set(true);
    }
  }

  ngOnDestroy(): void {
    this.resizeObserver?.disconnect();
    this.scene?.dispose();
  }

  protected closeHelp(): void {
    this.showHelp.set(false);
  }

  @HostListener('window:keydown', ['$event'])
  protected onKey(event: KeyboardEvent): void {
    if (event.code === 'KeyE') this.interact();
    else if (['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ArrowUp', 'ArrowDown'].includes(event.code)) {
      this.showHelp.set(false);
    }
  }

  protected async interact(): Promise<void> {
    if (!this.scene?.canInteract() || this.leaving()) return;
    this.leaving.set(true);
    const route = await this.scene.interact();
    if (route) await this.zone.run(() => this.router.navigateByUrl(route));
    else this.leaving.set(false);
  }
}
