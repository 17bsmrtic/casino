import { DecimalPipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, ElementRef, computed, effect, inject, input, output } from '@angular/core';
import { BLIND_LEVELS, BLIND_LEVEL_MS, ENTRANTS, PRIZES, SEAT_NAME, STARTING_STACK, SeatId, TournamentResult } from './poker-types';
import { howLabel, ordinal } from './tournament-util';

export type TournamentDialogKind = 'none' | 'entry' | 'leave' | 'results';

interface StandingView {
  seat: SeatId;
  me: boolean;
  place: string;
  name: string;
  prize: string;
  how: string;
}

/**
 * The modal dialogs of the tournament (entry, leave confirmation, results) and the "BLINDS UP" banner.
 * Pure presentation: the parent owns the wallet and the game and answers the outputs.
 */
@Component({
  selector: 'app-tournament-dialogs',
  standalone: true,
  imports: [DecimalPipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @switch (kind()) {
      @case ('entry') {
        <div class="scrim">
          <section class="dlg" role="dialog" aria-modal="true" aria-labelledby="td-entry" tabindex="-1" data-autofocus>
            <p class="speaker">The dealer</p>
            <h2 id="td-entry">Casino Chaos Texas Hold'em tournament</h2>
            <dl class="facts">
              <div><dt>Entry fee</dt><dd>{{ entryFee() | number }} chips</dd></div>
              <div><dt>Players</dt><dd>{{ entrants }} players, everybody starts with {{ startStack }} chips</dd></div>
              <div><dt>Prizes</dt><dd>{{ prizeText }}</dd></div>
              <div><dt>Blinds</dt><dd>Start at {{ firstBlinds }}, up every {{ levelMinutes }} minutes</dd></div>
            </dl>
            <p class="note">Last player standing wins. No rebuys. You can leave at any time, but you forfeit the entry.</p>
            <p class="wallet">Your chips <strong>{{ bankroll() | number }}</strong></p>
            @if (!canPay()) {
              <p class="error" role="alert">You need {{ entryFee() | number }} chips to enter, you have {{ bankroll() | number }}.</p>
            }
            <div class="actions">
              <button type="button" class="btn primary" [disabled]="!canPay()" (click)="pay.emit()">Pay {{ entryFee() | number }} and play</button>
              <button type="button" class="btn ghost" (click)="stand.emit()">Stand up</button>
            </div>
          </section>
        </div>
      }
      @case ('leave') {
        <div class="scrim">
          <section class="dlg small" role="alertdialog" aria-modal="true" aria-labelledby="td-leave" aria-describedby="td-leave-text">
            <h2 id="td-leave">Leave the tournament?</h2>
            <p id="td-leave-text">You forfeit your {{ entryFee() | number }} chip entry.</p>
            <div class="actions">
              <button type="button" class="btn primary" data-autofocus (click)="keep.emit()">Keep playing</button>
              <button type="button" class="btn danger" (click)="leave.emit()">Leave</button>
            </div>
          </section>
        </div>
      }
      @case ('results') {
        @if (result(); as r) {
          <div class="scrim">
            <section class="dlg results" role="dialog" aria-modal="true" aria-labelledby="td-res" tabindex="-1" data-autofocus>
              <p class="speaker">Tournament over</p>
              <h2 id="td-res">{{ headline() }}</h2>
              <div class="hero">
                <span class="place">{{ ordinalPlace() }}</span>
                <div class="prize">
                  <strong [class.gain]="net() > 0" [class.loss]="net() < 0">{{ netText() }}</strong>
                  <span>{{ prizeLine() }}</span>
                </div>
              </div>
              <table class="standings">
                <caption class="sr">Final standings</caption>
                <thead>
                  <tr><th scope="col">Place</th><th scope="col">Player</th><th scope="col" class="num">Prize</th><th scope="col">How</th></tr>
                </thead>
                <tbody>
                  @for (row of rows(); track row.seat) {
                    <tr [class.me]="row.me">
                      <td>{{ row.place }}</td>
                      <td>{{ row.name }}</td>
                      <td class="num">{{ row.prize }}</td>
                      <td>{{ row.how }}</td>
                    </tr>
                  }
                </tbody>
              </table>
              <p class="note">Hands played: {{ r.handsPlayed }}</p>
              @if (!canPay()) {
                <p class="error" role="alert">Not enough chips for another entry ({{ entryFee() | number }}), you have {{ bankroll() | number }}.</p>
              }
              <div class="actions">
                <button type="button" class="btn primary" [disabled]="!canPay()" (click)="pay.emit()">Play again ({{ entryFee() | number }})</button>
                <button type="button" class="btn ghost" (click)="stand.emit()">Stand up</button>
              </div>
            </section>
          </div>
        }
      }
    }
    @if (banner(); as b) {
      <div class="banner" role="status"><span>{{ b }}</span></div>
    }
  `,
  styles: `
    :host {
      display: contents;
      color: var(--ivory, #faf6ec);
    }
    .scrim {
      position: absolute;
      inset: 0;
      z-index: 40;
      display: grid;
      grid-template-columns: minmax(0, 1fr);
      align-content: center;
      padding: 0.75rem;
      overflow-y: auto;
      background: rgba(10, 4, 5, 0.66);
      pointer-events: auto;
    }
    .dlg {
      display: grid;
      gap: 0.65rem;
      box-sizing: border-box;
      justify-self: center;
      width: min(31rem, 100%);
      max-height: 100%;
      padding: 1.1rem 1.3rem 1.2rem;
      overflow-y: auto;
      border: 2px solid var(--brass, #d2a94f);
      border-radius: 0.8rem;
      background: rgba(24, 10, 12, 0.96);
      box-shadow: 0 1rem 3rem rgba(0, 0, 0, 0.6);
      outline: none;
    }
    .dlg.small {
      width: min(24rem, 100%);
    }
    .dlg p,
    .dlg h2,
    .dlg dl {
      margin: 0;
    }
    h2 {
      font: 600 1.4rem/1.2 var(--serif, Georgia, serif);
      color: var(--brass, #d2a94f);
    }
    .speaker {
      font-size: 0.72rem;
      letter-spacing: 0.1em;
      text-transform: uppercase;
      color: rgba(250, 246, 236, 0.6);
    }
    .facts {
      display: grid;
      gap: 0.35rem;
      padding: 0.6rem 0.75rem;
      border: 1px solid rgba(210, 169, 79, 0.35);
      border-radius: 0.5rem;
      background: rgba(250, 246, 236, 0.04);
    }
    .facts div {
      display: grid;
      grid-template-columns: 5.5rem 1fr;
      gap: 0.6rem;
      align-items: baseline;
    }
    dt {
      font-size: 0.72rem;
      letter-spacing: 0.08em;
      text-transform: uppercase;
      color: rgba(250, 246, 236, 0.6);
    }
    dd {
      margin: 0;
      font-weight: 600;
      line-height: 1.35;
    }
    .note {
      font-size: 0.88rem;
      line-height: 1.4;
      color: rgba(250, 246, 236, 0.8);
    }
    .wallet strong {
      color: var(--brass, #d2a94f);
      font: 600 1.1rem var(--serif, Georgia, serif);
    }
    .error {
      color: #ff9a8a;
      font-weight: 600;
      line-height: 1.35;
    }
    .actions {
      display: flex;
      flex-wrap: wrap;
      gap: 0.6rem;
      margin-top: 0.2rem;
    }
    .btn {
      flex: 1 1 9rem;
      min-height: 2.75rem;
      padding: 0 1rem;
      border: 2px solid var(--brass, #d2a94f);
      border-radius: 0.5rem;
      background: var(--brass, #d2a94f);
      color: var(--carpet, #2b1618);
      font: 600 1rem system-ui, sans-serif;
      cursor: pointer;
    }
    .btn.ghost {
      background: rgba(18, 7, 9, 0.8);
      color: var(--ivory, #faf6ec);
    }
    .btn.danger {
      border-color: #b3122f;
      background: rgba(120, 12, 32, 0.85);
      color: var(--ivory, #faf6ec);
    }
    .btn:hover:not(:disabled) {
      background: var(--ivory, #faf6ec);
      color: var(--carpet, #2b1618);
    }
    .btn:disabled {
      opacity: 0.45;
      cursor: not-allowed;
    }
    .btn:focus-visible {
      outline: 3px solid var(--ivory, #faf6ec);
      outline-offset: 2px;
    }
    .hero {
      display: flex;
      align-items: center;
      gap: 1rem;
    }
    .place {
      font: 700 3.2rem/1 var(--serif, Georgia, serif);
      color: var(--brass, #d2a94f);
    }
    .prize {
      display: grid;
      gap: 0.1rem;
    }
    .prize strong {
      font: 600 1.6rem/1.1 var(--serif, Georgia, serif);
    }
    .prize .gain {
      color: #6fd08c;
    }
    .prize .loss {
      color: #ff9a8a;
    }
    .prize span {
      font-size: 0.85rem;
      color: rgba(250, 246, 236, 0.75);
    }
    .standings {
      width: 100%;
      border-collapse: collapse;
      font-size: 0.88rem;
      font-variant-numeric: tabular-nums;
    }
    .standings th {
      padding: 0.2rem 0.4rem;
      text-align: left;
      font-size: 0.68rem;
      letter-spacing: 0.08em;
      text-transform: uppercase;
      color: rgba(250, 246, 236, 0.6);
      border-bottom: 1px solid rgba(210, 169, 79, 0.4);
    }
    .standings td {
      padding: 0.3rem 0.4rem;
      border-bottom: 1px solid rgba(250, 246, 236, 0.1);
    }
    .standings .num {
      text-align: right;
    }
    .standings tr.me td {
      background: rgba(210, 169, 79, 0.16);
      color: var(--brass, #d2a94f);
      font-weight: 700;
    }
    .sr {
      position: absolute;
      width: 1px;
      height: 1px;
      overflow: hidden;
      clip-path: inset(50%);
    }
    .banner {
      position: absolute;
      top: 30%;
      left: 0;
      right: 0;
      z-index: 35;
      display: grid;
      justify-items: center;
      padding: 0 0.75rem;
      pointer-events: none;
    }
    .banner span {
      padding: 0.55rem 1.6rem;
      border: 2px solid var(--brass, #d2a94f);
      border-radius: 0.7rem;
      background: rgba(18, 7, 9, 0.88);
      box-shadow: 0 0 2rem rgba(210, 169, 79, 0.35);
      font: 700 clamp(1.15rem, 4.2vw, 2.1rem) var(--serif, Georgia, serif);
      letter-spacing: 0.08em;
      text-align: center;
      color: var(--brass, #d2a94f);
      animation: blinds-up 3s ease both;
    }
    @keyframes blinds-up {
      0% {
        opacity: 0;
        transform: scale(0.85);
      }
      8% {
        opacity: 1;
        transform: scale(1.04);
      }
      14%,
      84% {
        opacity: 1;
        transform: scale(1);
      }
      100% {
        opacity: 0;
        transform: scale(1);
      }
    }
    @keyframes blinds-fade {
      0%,
      100% {
        opacity: 0;
      }
      10%,
      85% {
        opacity: 1;
      }
    }
    @media (prefers-reduced-motion: reduce) {
      .banner span {
        animation-name: blinds-fade;
      }
    }
    @media (max-width: 700px) {
      .banner {
        top: 52%;
      }
      .dlg {
        padding: 0.9rem 1rem 1rem;
      }
      .place {
        font-size: 2.6rem;
      }
      .facts div {
        grid-template-columns: 4.6rem 1fr;
      }
    }
  `,
})
export class TournamentDialogsComponent {
  readonly kind = input<TournamentDialogKind>('none');
  readonly entryFee = input(200);
  readonly bankroll = input(0);
  readonly result = input<TournamentResult | null>(null);
  readonly banner = input<string | null>(null);

  /** Entry dialog: pay the fee and start; results: play again. */
  readonly pay = output<void>();
  /** Entry dialog / results: stand up (nothing to forfeit). */
  readonly stand = output<void>();
  /** Leave confirmation: keep playing. */
  readonly keep = output<void>();
  /** Leave confirmation: leave and forfeit. */
  readonly leave = output<void>();

  protected readonly entrants = ENTRANTS;
  protected readonly startStack = STARTING_STACK;
  protected readonly prizeText = PRIZES.map((p, i) => `${ordinal(i + 1)} ${p}`).join(' · ');
  protected readonly firstBlinds = `${BLIND_LEVELS[0].small} / ${BLIND_LEVELS[0].big}`;
  protected readonly levelMinutes = Math.round(BLIND_LEVEL_MS / 60000);

  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);

  protected readonly canPay = computed(() => this.bankroll() >= this.entryFee());

  protected readonly net = computed(() => (this.result()?.humanPrize ?? 0) - this.entryFee());
  protected readonly netText = computed(() => {
    const n = this.net();
    if (n > 0) return `+${n} chips`;
    if (n < 0) return `-${-n} chips`;
    return 'Even';
  });
  protected readonly ordinalPlace = computed(() => ordinal(this.result()?.humanPlace ?? 0));
  protected readonly headline = computed(() => {
    const r = this.result();
    if (!r) return '';
    if (r.humanHow === 'winner') return 'You won the tournament!';
    if (r.humanHow === 'shot') return 'You were shot';
    return `You busted out in ${ordinal(r.humanPlace)} place`;
  });
  protected readonly prizeLine = computed(() => {
    const prize = this.result()?.humanPrize ?? 0;
    return prize > 0 ? `Prize ${prize} chips, entry ${this.entryFee()}` : `No prize, entry of ${this.entryFee()} lost`;
  });
  protected readonly rows = computed<StandingView[]>(() => {
    const r = this.result();
    if (!r) return [];
    return [...r.standings]
      .sort((a, b) => a.place - b.place)
      .map((s) => ({
        seat: s.seat,
        me: s.seat === 'player',
        place: ordinal(s.place),
        name: s.seat === 'player' ? 'You' : SEAT_NAME[s.seat],
        prize: s.prize > 0 ? String(s.prize) : '-',
        how: howLabel(s.how),
      }));
  });

  constructor() {
    // move the focus into the dialog (never onto a button that Enter would hit by accident)
    effect(() => {
      if (this.kind() === 'none') return;
      setTimeout(() => this.host.nativeElement.querySelector<HTMLElement>('[data-autofocus]')?.focus(), 0);
    });
  }
}
