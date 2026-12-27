import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';
import { PlayerStats, STATS, STAT_CAP, StatId, blankStats, statLabel } from './stats';

/** The Stats sheet of the pause menu: the player's stats scrawled on a torn black page. Read only. */
@Component({
  selector: 'app-stats-panel',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <!-- rough ink: these filters shake every line. Three of them take turns, so the drawing "boils" like hand-made animation. -->
    <svg class="defs" width="0" height="0" aria-hidden="true">
      @for (seed of [3, 11, 27]; track seed; let i = $index) {
        <filter [attr.id]="'stats-ink-' + i" x="-5%" y="-5%" width="110%" height="110%">
          <feTurbulence type="fractalNoise" baseFrequency="0.045" numOctaves="3" [attr.seed]="seed" result="n" />
          <feDisplacementMap in="SourceGraphic" in2="n" scale="3.4" xChannelSelector="R" yChannelSelector="G" />
        </filter>
      }
      <filter id="stats-torn" x="-6%" y="-6%" width="112%" height="112%">
        <feTurbulence type="fractalNoise" baseFrequency="0.035 0.05" numOctaves="5" seed="8" result="n" />
        <feDisplacementMap in="SourceGraphic" in2="n" scale="20" xChannelSelector="R" yChannelSelector="G" />
      </filter>
    </svg>

    <section class="sheet" role="dialog" aria-modal="true" aria-labelledby="stats-title">
      <div class="paper under" aria-hidden="true"></div>
      <div class="paper" aria-hidden="true"></div>
      <svg class="scrawl" viewBox="0 0 480 620" preserveAspectRatio="none" aria-hidden="true">
        <path class="bone" d="M20 24L462 17M16 27L300 21M463 14L458 600M466 60L461 480M462 598L22 604M440 602L120 607M19 608L23 20M15 540L18 130" />
        <path class="scratch" d="M392 40L470 118M404 34L474 104M418 32L472 86M10 520L78 600M8 542L62 606" />
      </svg>

      <header>
        <h2 id="stats-title">Stats</h2>
        <svg class="slash" viewBox="0 0 300 26" preserveAspectRatio="none" aria-hidden="true">
          <path d="M4 15C70 6 190 4 296 9C210 9 120 12 40 20C120 15 200 14 262 17" />
        </svg>
      </header>

      @for (g of groups; track g.title) {
        <h3>{{ g.title }}</h3>
        <ul>
          @for (s of g.stats; track s.id) {
            <li [class.up]="value(s.id) > 0" [class.down]="value(s.id) < 0">
              <svg class="sketch" viewBox="0 0 64 28" aria-hidden="true">
                <path class="lit" [attr.d]="s.lit" />
                <path [attr.d]="s.sketch" />
                <path class="again" [attr.d]="s.sketch + s.lit" transform="translate(.9 -.7)" />
              </svg>
              <span class="what"><b>{{ s.name }}</b><i>{{ s.text }}</i></span>
              <span class="value">{{ label(value(s.id)) }}</span>
            </li>
          }
        </ul>
      }

      <p class="cap">Every stat maxes out at {{ label(cap) }}</p>
      <button type="button" (click)="closed.emit()">Back</button>
    </section>
  `,
  styles: `
    :host {
      --bone: #ece4d2;
      --blood: #d22b1f;
      --display: 'Bebas Neue', 'Oswald', Impact, 'Haettenschweiler', 'Arial Narrow Bold', sans-serif;
      --hand: 'Segoe Print', 'Bradley Hand', 'Marker Felt', 'Comic Sans MS', cursive;
      display: block;
      width: min(31rem, 94vw);
      max-height: 100dvh;
      overflow: auto;
      scrollbar-width: none;
    }

    .defs { position: absolute; }

    .sheet {
      position: relative;
      isolation: isolate;
      margin: 1rem;
      padding: 1.7rem 2.2rem 1.6rem;
      color: var(--bone);
    }

    /* two torn sheets: a blood red one peeking out from under the black one */
    .paper {
      position: absolute;
      inset: 0.4rem;
      z-index: -2;
      background:
        repeating-linear-gradient(103deg, rgba(236, 228, 210, 0.035) 0 1px, transparent 1px 7px),
        radial-gradient(circle at 85% 8%, rgba(210, 43, 31, 0.28), transparent 38%),
        radial-gradient(circle at 5% 100%, rgba(210, 43, 31, 0.2), transparent 40%),
        #100d0e;
      filter: url(#stats-torn);
    }

    .paper.under {
      z-index: -3;
      background: #7d150f;
      transform: rotate(-1.4deg) translate(-0.2rem, 0.25rem);
    }

    .scrawl {
      position: absolute;
      inset: 0.4rem;
      z-index: -1;
      width: calc(100% - 0.8rem);
      height: calc(100% - 0.8rem);
      fill: none;
      stroke-linecap: round;
    }

    .bone { stroke: var(--bone); stroke-width: 1.6; opacity: 0.75; }
    .scratch { stroke: var(--blood); stroke-width: 2.4; }

    .scrawl, .slash, .sketch, h2, h3, button {
      filter: url(#stats-ink-0);
      animation: boil 0.66s steps(1) infinite;
    }

    @keyframes boil {
      0% { filter: url(#stats-ink-0); }
      33% { filter: url(#stats-ink-1); }
      66% { filter: url(#stats-ink-2); }
    }

    header { position: relative; width: max-content; margin: 0 auto 0.9rem; transform: rotate(-2.5deg); }

    h2 {
      margin: 0;
      font: 400 4.4rem / 0.95 var(--display);
      letter-spacing: 0.09em;
      text-transform: uppercase;
      text-shadow: 4px 3px 0 var(--blood);
    }

    .slash { position: absolute; left: -9%; bottom: -0.75rem; width: 118%; height: 1.2rem; fill: none; stroke: var(--blood); stroke-width: 4; stroke-linecap: round; }

    h3 {
      width: max-content;
      margin: 0.9rem 0 0.15rem;
      padding: 0.18rem 0.7rem 0.1rem;
      font: 400 1.15rem / 1 var(--display);
      letter-spacing: 0.22em;
      text-transform: uppercase;
      color: #100d0e;
      background: var(--bone);
      transform: rotate(-1.5deg);
    }

    ul { margin: 0; padding: 0; list-style: none; }

    li {
      display: grid;
      grid-template-columns: 4rem minmax(0, 1fr) auto;
      align-items: center;
      gap: 0.9rem;
      padding: 0.42rem 0;
      border-bottom: 1px dashed rgba(236, 228, 210, 0.2);
    }

    li:last-child { border-bottom: 0; }

    .sketch { width: 4rem; overflow: visible; fill: none; stroke: var(--bone); stroke-width: 1.5; stroke-linejoin: round; }
    .sketch .lit { fill: var(--blood); }
    .sketch .again { stroke-width: 0.7; opacity: 0.6; }

    .what { display: grid; gap: 0.05rem; }
    .what b { font: 400 1.4rem / 1.1 var(--display); letter-spacing: 0.07em; text-transform: uppercase; }
    .what i { font: 400 0.78rem / 1.35 var(--hand); color: rgba(236, 228, 210, 0.72); }

    .value { min-width: 3.4rem; text-align: right; font: 400 1.9rem / 1 var(--display); letter-spacing: 0.03em; color: rgba(236, 228, 210, 0.62); }
    .up .value { color: #f2c94c; text-shadow: 2px 2px 0 var(--blood); }
    .down .value { color: #ff5a4a; }

    .cap { margin: 0.5rem 0 0; text-align: center; font: 400 0.78rem / 1.35 var(--hand); color: rgba(236, 228, 210, 0.6); }

    button {
      display: block;
      margin: 0.6rem auto 0.5rem;
      padding: 0.5rem 2.2rem 0.42rem;
      font: 400 1.4rem / 1 var(--display);
      letter-spacing: 0.16em;
      text-transform: uppercase;
      color: var(--bone);
      background: transparent;
      border: 3px solid var(--bone);
      cursor: pointer;
    }

    button:hover, button:focus-visible { color: #100d0e; background: var(--bone); outline: none; }

    @media (max-height: 700px) {
      .sheet { padding-block: 1.2rem 1.1rem; }
      header { margin-bottom: 0.6rem; }
      h2 { font-size: 3rem; }
      h3 { margin-top: 0.6rem; }
      li { padding: 0.2rem 0; }
      button { margin-top: 0.6rem; }
    }

    @media (max-width: 480px) {
      .sheet { margin: 0.4rem; padding-inline: 1.4rem; }
      li, .sketch { gap: 0.6rem; }
    }

    @media (prefers-reduced-motion: reduce) {
      .scrawl, .slash, .sketch, h2, h3, button { animation: none; }
    }
  `,
})
export class StatsPanelComponent {
  readonly stats = input<PlayerStats>(blankStats());
  /** Back was pressed (Esc is handled by the host). */
  readonly closed = output<void>();

  protected readonly groups = STATS;
  protected readonly label = statLabel;
  protected readonly cap = STAT_CAP;

  protected value(id: StatId): number {
    return this.stats()[id];
  }
}
