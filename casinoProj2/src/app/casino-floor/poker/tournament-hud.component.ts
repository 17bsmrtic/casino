import { ChangeDetectionStrategy, Component, DestroyRef, computed, inject, input, signal } from '@angular/core';
import { TournamentState } from './poker-types';
import { formatClock, ordinal } from './tournament-util';

/** The tournament clock panel: level, blinds, countdown to the next level, players left, prizes and your stack in big blinds. */
@Component({
  selector: 'app-tournament-hud',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (tournament(); as t) {
      <section class="panel" [class.paused]="t.paused" aria-label="Tournament status">
        <h3 class="hd">
          <span>Tournament</span>
          @if (t.headsUp) {
            <span class="tag">Heads-up</span>
          }
        </h3>
        <div class="cell lv">
          <span class="k">Level {{ t.level }}</span>
          <strong class="blinds">{{ t.small }} / {{ t.big }}</strong>
        </div>
        <div class="cell nx">
          <span class="k">Next</span>
          <span class="v">{{ nextText() }}</span>
        </div>
        <div class="cell cd" [class.low]="soon()">
          <span class="k">{{ clockLabel() }}</span>
          <strong class="time">{{ clockText() }}</strong>
        </div>
        <div class="bar" aria-hidden="true"><i [style.width.%]="progress() * 100"></i></div>
        <div class="cell pl">
          <span class="k">Left</span>
          <strong class="v">{{ t.playersLeft }} / {{ t.entrants }}</strong>
        </div>
        <div class="cell pz">
          <span class="k">Prizes</span>
          <span class="v">{{ prizeText() }}</span>
        </div>
        @if (stackLabel(); as sl) {
          <div class="cell st" [class.short]="stackShort()">
            <span class="k">Your stack</span>
            <strong class="v">{{ sl }}@if (stackShort()) { <small>short</small> }</strong>
          </div>
        }
      </section>
    }
  `,
  styles: `
    :host {
      display: block;
      pointer-events: none;
    }
    .panel {
      display: grid;
      gap: 0.3rem;
      padding: 0.5rem 0.65rem 0.6rem;
      border: 1px solid rgba(210, 169, 79, 0.65);
      border-radius: 0.6rem;
      background: rgba(18, 7, 9, 0.74);
      color: var(--ivory, #faf6ec);
      font-variant-numeric: tabular-nums;
    }
    .hd {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 0.5rem;
      margin: 0;
      font-size: 0.68rem;
      font-weight: 600;
      letter-spacing: 0.12em;
      text-transform: uppercase;
      color: rgba(250, 246, 236, 0.6);
    }
    .tag {
      padding: 0.05rem 0.45rem;
      border: 1px solid #ff9a80;
      border-radius: 999px;
      color: #ff9a80;
      font-size: 0.65rem;
      letter-spacing: 0.06em;
    }
    .cell {
      display: flex;
      align-items: baseline;
      justify-content: space-between;
      gap: 0.5rem;
      min-width: 0;
      font-size: 0.82rem;
    }
    .k {
      color: rgba(250, 246, 236, 0.65);
      font-size: 0.74rem;
    }
    .blinds {
      font: 600 1.35rem var(--serif, Georgia, serif);
      color: var(--brass, #d2a94f);
      line-height: 1.1;
    }
    .time {
      font: 600 1.05rem var(--serif, Georgia, serif);
    }
    .cd.low .time {
      color: #ff9a80;
    }
    .bar {
      height: 0.28rem;
      border-radius: 0.2rem;
      background: rgba(250, 246, 236, 0.16);
      overflow: hidden;
    }
    .bar i {
      display: block;
      height: 100%;
      background: var(--brass, #d2a94f);
      transition: width 1s linear;
    }
    .cd.low + .bar i {
      background: #ff9a80;
    }
    .paused .bar i {
      opacity: 0.5;
    }
    .st.short .v {
      color: #ffb85c;
    }
    .st small {
      margin-left: 0.35rem;
      font-weight: 500;
      font-size: 0.68rem;
      letter-spacing: 0.06em;
      text-transform: uppercase;
    }
    .v {
      text-align: right;
    }
    @media (max-width: 700px) {
      .panel {
        grid-template-columns: repeat(4, minmax(0, 1fr));
        gap: 0.15rem 0.5rem;
        padding: 0.3rem 0.55rem 0.4rem;
      }
      .panel {
        position: relative;
      }
      .pz,
      .st {
        display: none;
      }
      .hd {
        position: absolute;
        top: -0.6rem;
        right: 0.6rem;
      }
      .hd span:first-child {
        display: none;
      }
      .tag {
        background: rgba(18, 7, 9, 0.95);
      }
      .cell {
        flex-direction: column;
        align-items: flex-start;
        justify-content: flex-start;
        gap: 0;
        grid-row: 1;
      }
      .k {
        font-size: 0.64rem;
        letter-spacing: 0.04em;
        white-space: nowrap;
      }
      .v {
        text-align: left;
      }
      .blinds {
        font-size: 1.05rem;
      }
      .time {
        font-size: 1.05rem;
      }
      .cell .v,
      .cell strong.v {
        font-size: 0.95rem;
      }
      .bar {
        grid-row: 2;
        grid-column: 1 / -1;
      }
    }
  `,
})
export class TournamentHudComponent {
  readonly tournament = input.required<TournamentState | null>();
  /** "14 BB" / "All-in"; null hides the row. */
  readonly stackLabel = input<string | null>(null);
  readonly stackShort = input(false);

  private readonly tick = signal(0);
  /** Re-evaluated every second and whenever a new tournament state arrives. */
  private readonly nowMs = computed(() => {
    this.tick();
    this.tournament();
    return Date.now();
  });

  constructor() {
    const id = setInterval(() => this.tick.update((n) => n + 1), 1000);
    inject(DestroyRef).onDestroy(() => clearInterval(id));
  }

  protected readonly remaining = computed(() => {
    const t = this.tournament();
    if (!t) return 0;
    if (t.paused || t.levelEndsAt === null) return t.remainingMs;
    return Math.max(0, t.levelEndsAt - this.nowMs());
  });
  protected readonly progress = computed(() => {
    const t = this.tournament();
    if (!t || t.next === null) return 1;
    return t.levelMs > 0 ? Math.min(1, Math.max(0, 1 - this.remaining() / t.levelMs)) : 1;
  });
  protected readonly soon = computed(() => {
    const t = this.tournament();
    return !!t && t.next !== null && this.remaining() <= 15_000;
  });
  protected readonly nextText = computed(() => {
    const n = this.tournament()?.next;
    return n ? `${n.small} / ${n.big}` : '—';
  });
  protected readonly clockLabel = computed(() => {
    const t = this.tournament();
    if (!t || t.next === null) return 'Final level';
    return t.paused ? 'Paused' : 'Blinds up in';
  });
  protected readonly clockText = computed(() => {
    const t = this.tournament();
    if (!t || t.next === null) return '—';
    return this.remaining() <= 0 ? 'next hand' : formatClock(this.remaining());
  });
  protected readonly prizeText = computed(() => {
    const t = this.tournament();
    return t ? t.prizes.map((p, i) => `${ordinal(i + 1)} ${p}`).join(' · ') : '';
  });
}
