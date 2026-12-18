import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { LoadingService } from './loading.service';

const LINES: ReadonlyArray<readonly [number, string]> = [
  [0.25, 'Shuffling the deck...'],
  [0.5, 'Stacking the chips...'],
  [0.78, 'Waking the Tilt Monster...'],
  [0.97, 'Opening the doors...'],
  [2, 'Good luck!'],
];

@Component({
  selector: 'app-loading-overlay',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (loading.visible()) {
      <div class="screen" [class.leaving]="loading.leaving()" role="status" aria-live="polite">
        <div class="glow" aria-hidden="true"></div>
        <div class="box">
          <p class="logo"><span class="chaos">Chaos</span> <span class="casino">Casino</span></p>
          <div class="bar" role="progressbar" aria-label="Loading" aria-valuemin="0" aria-valuemax="100" [attr.aria-valuenow]="percent()">
            <div class="fill" [style.transform]="'scaleX(' + loading.progress() + ')'"></div>
            <span class="spade" aria-hidden="true" [style.left.%]="percent()">&spades;</span>
          </div>
          <p class="line"><span>{{ line() }}</span><b>{{ percent() }}%</b></p>
        </div>
      </div>
    }
  `,
  styles: `
    .screen { position: fixed; inset: 0; z-index: 1000; display: grid; place-items: center; background: #07060a; transition: opacity 0.6s ease; }
    .screen.leaving { opacity: 0; pointer-events: none; }
    .glow { position: absolute; inset: 0; background: radial-gradient(60% 55% at 50% 55%, rgba(179, 38, 30, 0.32), transparent 70%); animation: pulse 2.4s ease-in-out infinite; }
    .box { position: relative; width: min(30rem, 86vw); text-align: center; color: #efe8d8; }
    .logo { margin: 0 0 2rem; font: 400 clamp(2.4rem, 8vw, 4rem) / 1 'Bebas Neue', 'Oswald', Impact, 'Arial Narrow Bold', sans-serif; letter-spacing: 0.1em; text-transform: uppercase; }
    .chaos { color: #b3261e; margin-right: 0.28em; }
    .bar { position: relative; height: 0.9rem; border: 1px solid #d3ad5e; border-radius: 999px; background: #120d0a; box-shadow: 0 0 18px rgba(211, 173, 94, 0.18); }
    .fill { position: absolute; inset: 2px; border-radius: 999px; transform-origin: left center; background: linear-gradient(90deg, #b3261e, #d3ad5e); transition: transform 0.25s ease-out; }
    .spade { position: absolute; top: 50%; translate: -50% -50%; font-size: 1.5rem; line-height: 1; color: #efe8d8; text-shadow: 0 0 8px #000, 0 0 2px #000; transition: left 0.25s ease-out; }
    .line { display: flex; justify-content: space-between; margin: 0.9rem 0 0; font: 400 0.95rem/1 'Bebas Neue', 'Oswald', Impact, sans-serif; letter-spacing: 0.2em; text-transform: uppercase; color: rgba(239, 232, 216, 0.75); }
    .line b { font-weight: 400; color: #d3ad5e; }
    @keyframes pulse { 50% { opacity: 0.6; } }
    @media (prefers-reduced-motion: reduce) { .glow { animation: none; } .fill, .spade { transition: none; } }
  `,
})
export class LoadingOverlayComponent {
  protected readonly loading = inject(LoadingService);
  protected readonly percent = computed(() => Math.round(this.loading.progress() * 100));
  protected readonly line = computed(() => {
    const p = this.loading.progress();
    return (LINES.find(([limit]) => p < limit) ?? LINES[LINES.length - 1])[1];
  });
}
