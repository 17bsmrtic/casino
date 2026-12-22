import {
  AfterViewInit,
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  HostListener,
  OnDestroy,
  computed,
  inject,
  signal,
  viewChild,
} from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { GameStartService } from '../shared/game-start.service';
import { GAMBLERS, Gambler, loadSelectedGambler, saveSelectedGambler } from './characters';
import { PreviewStage } from './preview-stage';

type Tab = 'overview' | 'skills';

const STAT_LABELS: readonly { key: keyof Gambler['stats']; label: string }[] = [
  { key: 'aggression', label: 'Aggression' },
  { key: 'luck', label: 'Luck' },
  { key: 'chaos', label: 'Chaos' },
  { key: 'difficulty', label: 'Difficulty' },
];

/** Character select, Risk of Rain 2 style: roster on the left, the gambler in 3D in the middle, details on the right. */
@Component({
  selector: 'app-character-select',
  standalone: true,
  imports: [RouterLink],
  templateUrl: './character-select.component.html',
  styleUrl: './character-select.component.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CharacterSelectComponent implements AfterViewInit, OnDestroy {
  private readonly router = inject(Router);
  private readonly game = inject(GameStartService);
  private readonly canvas = viewChild.required<ElementRef<HTMLCanvasElement>>('stage');
  private stage: PreviewStage | null = null;

  protected readonly gamblers = GAMBLERS;
  protected readonly statLabels = STAT_LABELS;
  protected readonly pips = [1, 2, 3, 4, 5];
  /** The character being looked at (may be locked). */
  protected readonly viewing = signal(loadSelectedGambler());
  /** The character that will be played (always unlocked). */
  protected readonly chosen = signal(loadSelectedGambler());
  protected readonly tab = signal<Tab>('overview');
  protected readonly current = computed(() => GAMBLERS.find((g) => g.id === this.viewing()) ?? GAMBLERS[0]);
  protected readonly unlockedCount = GAMBLERS.filter((g) => !g.locked).length;

  ngAfterViewInit(): void {
    try {
      this.stage = new PreviewStage(this.canvas().nativeElement);
      this.stage.show(this.current());
    } catch (error) {
      console.warn('The character preview could not start', error);
    }
  }

  ngOnDestroy(): void {
    this.stage?.dispose();
    this.stage = null;
  }

  protected view(g: Gambler): void {
    if (g.id === this.viewing()) return;
    this.viewing.set(g.id);
    if (!g.locked) {
      this.chosen.set(g.id);
      saveSelectedGambler(g.id);
    }
    this.stage?.show(g);
  }

  protected ready(): void {
    const g = this.current();
    if (g.locked) return;
    saveSelectedGambler(g.id);
    void this.game.start();
  }

  @HostListener('window:keydown', ['$event'])
  protected onKey(e: KeyboardEvent): void {
    const i = GAMBLERS.findIndex((g) => g.id === this.viewing());
    const cols = 3;
    let next = -1;
    switch (e.key) {
      case 'ArrowRight':
        next = i + 1;
        break;
      case 'ArrowLeft':
        next = i - 1;
        break;
      case 'ArrowDown':
        next = i + cols;
        break;
      case 'ArrowUp':
        next = i - cols;
        break;
      case 'Enter':
        if ((e.target as HTMLElement | null)?.closest('a, button')) return;
        e.preventDefault();
        this.ready();
        return;
      case 'Escape':
        e.preventDefault();
        void this.router.navigateByUrl('/');
        return;
      case 'Tab':
        return;
      default:
        return;
    }
    e.preventDefault();
    if (next >= 0 && next < GAMBLERS.length) this.view(GAMBLERS[next]);
  }
}
