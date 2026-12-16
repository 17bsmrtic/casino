import {
  AfterViewInit,
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  HostListener,
  NgZone,
  OnDestroy,
  ViewChild,
  computed,
  effect,
  inject,
  signal,
} from '@angular/core';
import { DecimalPipe } from '@angular/common';
import { RouterLink } from '@angular/router';
import { BlackjackService, START_BANKROLL } from '../blackjack/blackjack.service';
import { Blackjack3dComponent } from '../blackjack-3d/blackjack-3d.component';
import { FruitWheelComponent } from '../fruit-wheel/fruit-wheel.component';
import { CasinoFloorScene } from './casino-floor-scene';
import {
  ActionRecord,
  Card,
  MAX_BUY_IN,
  MIN_BUY_IN,
  PlayerAction,
  PokerSnapshot,
  RANK_CHARS,
  SEAT_NAME,
  SUIT_CHARS,
  SeatId,
  SeatState,
  ShowdownResult,
  isRedSuit,
  rankOf,
  suitOf,
} from './poker/poker-types';

type PokerStage = 'off' | 'buyin' | 'play' | 'busted';

interface CardFace {
  rank: string;
  suit: string;
  red: boolean;
}

interface ShowdownRow {
  seat: SeatId;
  name: string;
  cards: CardFace[];
  handName: string;
  won: number;
  winner: boolean;
}

interface LogLine {
  id: number;
  kind: 'action' | 'hand' | 'result';
  who: string;
  text: string;
}

const faceOf = (c: Card): CardFace => ({
  rank: rankOf(c) === 8 ? '10' : RANK_CHARS[rankOf(c)],
  suit: SUIT_CHARS[suitOf(c)],
  red: isRedSuit(c),
});

const clampTo = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));

@Component({
  selector: 'app-casino-floor',
  standalone: true,
  imports: [RouterLink, DecimalPipe, Blackjack3dComponent, FruitWheelComponent],
  templateUrl: './casino-floor.component.html',
  styleUrl: './casino-floor.component.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CasinoFloorComponent implements AfterViewInit, OnDestroy {
  private readonly zone = inject(NgZone);
  protected readonly wallet = inject(BlackjackService);

  @ViewChild('stage', { static: true }) private stage!: ElementRef<HTMLElement>;
  @ViewChild('canvas', { static: true }) private canvas!: ElementRef<HTMLCanvasElement>;

  /** Set while the player is close enough to sit down. */
  protected readonly prompt = signal<string | null>(null);
  protected readonly locked = signal(false);
  /** The game open on top of the floor (blackjack / fruit wheel), or null. */
  protected readonly activeGame = signal<'blackjack' | 'fruit' | null>(null);
  protected readonly failed = signal(false);
  protected readonly showHelp = signal(true);

  /* ---- poker ---------------------------------------------------------------- */

  /** In the poker chair (camera settled), until the player stands up. */
  protected readonly seated = signal(false);
  protected readonly pokerStage = signal<PokerStage>('off');
  protected readonly snap = signal<PokerSnapshot | null>(null);
  protected readonly log = signal<LogLine[]>([]);
  protected readonly minBuy = signal(MIN_BUY_IN);
  protected readonly maxBuy = signal(MAX_BUY_IN);
  /** Raw value of the buy-in field; validated, never silently rewritten while typing. */
  protected readonly buyIn = signal(MIN_BUY_IN);
  /** Raw value of the raise field. */
  protected readonly raiseTo = signal(0);
  protected readonly quickBuyIns: readonly number[] = [50, 100, 150, 200];

  protected readonly maxAffordable = computed(() => Math.min(this.maxBuy(), Math.floor(this.wallet.bankroll())));
  protected readonly canBuyIn = computed(() => this.maxAffordable() >= this.minBuy());
  protected readonly buyInValid = computed(() => {
    const v = this.buyIn();
    return Number.isInteger(v) && v >= this.minBuy() && v <= this.maxAffordable();
  });
  protected readonly buyInError = computed(() => {
    if (!this.canBuyIn()) return `You need at least ${this.minBuy()} chips`;
    if (!this.buyInValid()) return `Choose an amount from ${this.minBuy()} to ${this.maxAffordable()}`;
    return null;
  });

  protected readonly me = computed<SeatState | null>(() => this.snap()?.seats.find((s) => s.seat === 'player') ?? null);
  protected readonly tableStack = computed(() => this.me()?.stack ?? 0);
  protected readonly message = computed(() => this.snap()?.message ?? '');
  protected readonly pot = computed(() => this.snap()?.pot ?? 0);
  protected readonly toCall = computed(() => this.snap()?.toCall ?? 0);
  protected readonly streetLabel = computed(() => {
    const s = this.snap()?.street ?? 'preflop';
    return s === 'preflop' ? 'Pre-flop' : s.charAt(0).toUpperCase() + s.slice(1);
  });
  protected readonly holeCards = computed<CardFace[]>(() => {
    const hole = this.me()?.hole;
    return hole ? [faceOf(hole[0]), faceOf(hole[1])] : [];
  });
  protected readonly boardSlots = computed<Array<CardFace | null>>(() => {
    const board = this.snap()?.board ?? [];
    return [0, 1, 2, 3, 4].map((i) => (i < board.length ? faceOf(board[i]) : null));
  });

  protected readonly legal = computed(() => this.snap()?.legal ?? null);
  protected readonly myTurn = computed(
    () => this.pokerStage() === 'play' && this.snap()?.toAct === 'player' && this.legal() !== null,
  );
  protected readonly canRaise = computed(() => this.legal()?.canRaise === true);
  protected readonly raiseMin = computed(() => this.legal()?.minRaiseTo ?? 0);
  protected readonly raiseMax = computed(() => this.legal()?.maxRaiseTo ?? 0);
  protected readonly callLabel = computed(() => {
    const l = this.legal();
    return !l || l.canCheck ? 'Check' : `Call ${l.callAmount}`;
  });
  protected readonly raiseLabel = computed(() => {
    const l = this.legal();
    if (!l) return '';
    const to = clampTo(Math.round(this.raiseTo()) || l.minRaiseTo, l.minRaiseTo, l.maxRaiseTo);
    if (to >= l.maxRaiseTo) return `All-in ${l.maxRaiseTo}`;
    return `${l.isOpeningBet ? 'Bet' : 'Raise'} to ${to}`;
  });
  protected readonly sizes = computed<Array<{ label: string; to: number }>>(() => {
    const l = this.legal();
    const s = this.snap();
    if (!l || !s || !l.canRaise) return [];
    const base = (this.me()?.bet ?? 0) + l.callAmount;
    const frac = (f: number) => clampTo(Math.round(base + f * (s.pot + l.callAmount)), l.minRaiseTo, l.maxRaiseTo);
    return [
      { label: 'Min', to: l.minRaiseTo },
      { label: '½ pot', to: frac(0.5) },
      { label: '¾ pot', to: frac(0.75) },
      { label: 'Pot', to: frac(1) },
      { label: 'All-in', to: l.maxRaiseTo },
    ];
  });
  /** Name of the AI the table is waiting for (while it "thinks"), if any. */
  protected readonly waitingFor = computed(() => {
    const s = this.snap();
    if (!s || this.pokerStage() !== 'play') return null;
    const thinking = s.seats.find((x) => x.thinking);
    if (thinking) return SEAT_NAME[thinking.seat];
    return s.toAct && s.toAct !== 'player' ? SEAT_NAME[s.toAct] : null;
  });

  private scene?: CasinoFloorScene;
  protected readonly seatName = SEAT_NAME;
  protected readonly startChips = START_BANKROLL;
  /** 0..1 red vignette while the Tilt Monster has the player in his sights. */
  protected readonly deathFx = signal(0);
  /** The black "You died" screen, until the player is back at the entrance. */
  protected readonly deadScreen = signal(false);
  private respawnTimer: ReturnType<typeof setTimeout> | null = null;

  constructor() {
    // the VIP lounge opens for players with enough chips
    effect(() => {
      const chips = this.wallet.bankroll();
      this.scene?.setChips(chips);
    });
  }
  private resizeObserver?: ResizeObserver;
  private logId = 0;
  /** Hands shown at the end of the last hand (empty when nobody had to show). */
  protected readonly showdown = signal<ShowdownRow[]>([]);
  private showdownHand = -1;
  private showdownTimer: ReturnType<typeof setTimeout> | null = null;
  private turnKey = '';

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
          onDeathFx: (v) => this.zone.run(() => this.deathFx.set(v)),
          poker: {
            seated: (on) => this.zone.run(() => this.onSeated(on)),
            snapshot: (s) => this.zone.run(() => this.onSnapshot(s)),
            action: (seat, record, text) => this.zone.run(() => this.onAction(seat, record, text)),
            dealer: () => undefined,
            board: () => undefined,
            dealt: (_button, handNumber) => this.zone.run(() => this.pushLog('hand', '', `Hand #${handNumber}`)),
            handComplete: (winners, showdown) => this.zone.run(() => this.onHandComplete(winners, showdown)),
            busted: () => this.zone.run(() => this.onBusted()),
            tilt: (_level, _delta, cause, reason) => this.zone.run(() => this.onTilt(cause, reason)),
            shot: (_shooter, victim) =>
              this.zone.run(() => this.pushLog('result', SEAT_NAME['tilt'], victim === 'player' ? 'shoots you!' : `shoots ${SEAT_NAME[victim]}`)),
            playerKilled: () => this.zone.run(() => this.onPlayerKilled()),
          },
        });
        this.scene.setChips(this.wallet.bankroll());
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
    if (this.showdownTimer) clearTimeout(this.showdownTimer);
    if (this.respawnTimer) clearTimeout(this.respawnTimer);
    // leaving the page while at the poker table: the chips on the table go back to the wallet
    const chips = this.scene?.pokerCashOut() ?? 0;
    if (chips > 0) this.wallet.bankroll.update((b) => b + chips);
    this.scene?.dispose();
  }

  protected closeHelp(): void {
    this.showHelp.set(false);
  }

  @HostListener('window:keydown', ['$event'])
  protected onKey(event: KeyboardEvent): void {
    if (this.activeGame()) return; // the open game handles its own keys (Escape stands up)
    if (event.code === 'Escape') {
      if (this.seated()) this.standUp();
      return;
    }
    const t = event.target;
    if (t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement) return;
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    if (event.code === 'KeyE') {
      void this.interact();
    } else if (this.myTurn() && event.code === 'KeyF') {
      this.fold();
    } else if (this.myTurn() && event.code === 'KeyC') {
      this.checkCall();
    } else if (this.myTurn() && event.code === 'KeyR') {
      this.raise();
    } else if (['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ArrowUp', 'ArrowDown'].includes(event.code)) {
      this.showHelp.set(false);
    }
  }

  protected async interact(): Promise<void> {
    const scene = this.scene;
    if (!scene?.canInteract() || this.activeGame()) return;
    if (scene.interactTarget() === 'poker') {
      // the poker table stays in this scene: no page fade, no navigation
      this.showHelp.set(false);
      await scene.interact();
      return;
    }
    // blackjack and the fruit wheel open on top of the floor: no page change, nothing reloads
    this.showHelp.set(false);
    const route = await scene.interact();
    if (!route) return;
    scene.setPaused(true);
    this.zone.run(() => this.activeGame.set(route === '/blackjack-3d' ? 'blackjack' : 'fruit'));
  }

  /** Stands up from the blackjack table / fruit wheel and carries on walking right where the player sat. */
  protected leaveGame(): void {
    if (!this.activeGame()) return;
    this.activeGame.set(null);
    this.scene?.setPaused(false);
    this.scene?.leaveStation();
  }

  /* ---- poker: buy-in -------------------------------------------------------- */

  protected setBuyIn(value: number): void {
    this.buyIn.set(value);
  }

  protected onBuyInInput(event: Event): void {
    this.buyIn.set((event.target as HTMLInputElement).valueAsNumber);
  }

  /** Tidies the field when it loses focus: whole chips, inside the allowed range. */
  protected tidyBuyIn(): void {
    if (!this.canBuyIn()) return;
    const v = Math.round(this.buyIn());
    this.buyIn.set(Number.isFinite(v) ? clampTo(v, this.minBuy(), this.maxAffordable()) : this.minBuy());
  }

  protected confirmBuyIn(): void {
    const scene = this.scene;
    const stage = this.pokerStage();
    if (!scene || (stage !== 'buyin' && stage !== 'busted') || !this.buyInValid()) return;
    const amount = Math.min(Math.floor(this.buyIn()), Math.floor(this.wallet.bankroll()));
    this.wallet.bankroll.update((b) => b - amount);
    const ok = this.zone.runOutsideAngular(() =>
      stage === 'busted' ? scene.pokerRebuy(amount) : scene.pokerSitDown(amount),
    );
    if (!ok) {
      this.wallet.bankroll.update((b) => b + amount);
      return;
    }
    this.pokerStage.set('play');
  }

  protected standUp(): void {
    const scene = this.scene;
    if (!scene?.isSeatedAtPoker()) return;
    const chips = this.zone.runOutsideAngular(() => scene.pokerStandUp());
    if (chips > 0) this.wallet.bankroll.update((b) => b + chips);
    this.onSeated(false);
  }

  /* ---- poker: actions ------------------------------------------------------- */

  protected fold(): void {
    this.act({ kind: 'fold' });
  }

  protected checkCall(): void {
    const l = this.legal();
    if (l) this.act({ kind: l.canCheck ? 'check' : 'call' });
  }

  protected raise(): void {
    const l = this.legal();
    if (!l?.canRaise) return;
    const to = clampTo(Math.round(this.raiseTo()) || l.minRaiseTo, l.minRaiseTo, l.maxRaiseTo);
    this.act({ kind: 'raise', to });
  }

  protected setRaise(value: number): void {
    const l = this.legal();
    if (!l) return;
    this.raiseTo.set(clampTo(Math.round(value) || l.minRaiseTo, l.minRaiseTo, l.maxRaiseTo));
  }

  protected onRaiseInput(event: Event): void {
    this.raiseTo.set((event.target as HTMLInputElement).valueAsNumber);
  }

  protected onRaiseChange(event: Event): void {
    this.setRaise((event.target as HTMLInputElement).valueAsNumber);
  }

  private act(action: PlayerAction): void {
    const scene = this.scene;
    if (!scene || !this.myTurn()) return;
    this.zone.runOutsideAngular(() => scene.pokerAct(action));
  }

  /* ---- poker: events from the table ---------------------------------------- */

  private onSeated(on: boolean): void {
    this.seated.set(on);
    this.snap.set(null);
    this.turnKey = '';
    this.log.set([]);
    this.clearShowdown();
    if (on) {
      const limits = this.scene?.pokerLimits() ?? { min: MIN_BUY_IN, max: MAX_BUY_IN };
      this.minBuy.set(limits.min);
      this.maxBuy.set(limits.max);
      this.buyIn.set(this.defaultBuyIn(limits.min, limits.max));
      this.pokerStage.set('buyin');
    } else {
      this.pokerStage.set('off');
    }
  }

  private defaultBuyIn(min: number, max: number): number {
    return clampTo(100, min, Math.max(min, Math.min(max, Math.floor(this.wallet.bankroll()))));
  }

  private onSnapshot(s: PokerSnapshot): void {
    if (!this.seated()) return;
    this.snap.set(s);
    // the shown hands stay up a few seconds into the next hand, then go
    if (this.showdown().length > 0 && s.handNumber !== this.showdownHand && !this.showdownTimer) {
      this.showdownTimer = setTimeout(() => this.clearShowdown(), 4500);
    }
    const l = s.legal;
    if (s.toAct === 'player' && l) {
      // a fresh decision starts the raise slider at the minimum
      const key = `${s.handNumber}|${s.street}|${l.minRaiseTo}|${l.maxRaiseTo}|${l.callAmount}`;
      if (key !== this.turnKey) {
        this.turnKey = key;
        this.raiseTo.set(l.minRaiseTo);
      }
    } else {
      this.turnKey = '';
    }
  }

  private onAction(seat: SeatId, _record: ActionRecord, text: string): void {
    this.pushLog('action', SEAT_NAME[seat], text);
  }

  private clearShowdown(): void {
    if (this.showdownTimer) clearTimeout(this.showdownTimer);
    this.showdownTimer = null;
    this.showdown.set([]);
  }

  private onHandComplete(winners: Array<{ seat: SeatId; won: number }>, showdown: ShowdownResult[]): void {
    this.clearShowdown();
    if (showdown.length > 0) {
      this.showdownHand = this.snap()?.handNumber ?? -1;
      const rows = showdown.map((sd) => ({
        seat: sd.seat,
        name: sd.seat === 'player' ? 'You' : SEAT_NAME[sd.seat],
        cards: [faceOf(sd.hole[0]), faceOf(sd.hole[1])],
        handName: sd.handName,
        won: sd.won,
        winner: sd.won > 0,
      }));
      rows.sort((a, b) => b.won - a.won);
      this.showdown.set(rows);
    }
    for (const w of winners) {
      if (w.won <= 0) continue;
      const hand = showdown.find((sd) => sd.seat === w.seat)?.handName;
      const who = w.seat === 'player' ? 'You' : SEAT_NAME[w.seat];
      this.pushLog('result', who, `${w.seat === 'player' ? 'win' : 'wins'} ${w.won}${hand ? ` with ${hand}` : ''}`);
    }
  }

  private onTilt(cause: SeatId | null, reason: string): void {
    if (cause && reason) this.pushLog('action', SEAT_NAME['tilt'], `tilts: ${reason}`);
  }

  /** The Tilt Monster shot the player: black screen, then back to the entrance with the starting chips. */
  private onPlayerKilled(): void {
    this.deadScreen.set(true);
    if (this.respawnTimer) clearTimeout(this.respawnTimer);
    this.respawnTimer = setTimeout(() => {
      this.respawnTimer = null;
      this.zone.run(() => {
        this.wallet.bankroll.set(START_BANKROLL);
        this.zone.runOutsideAngular(() => this.scene?.respawnPlayer());
        this.deathFx.set(0);
        this.deadScreen.set(false);
      });
    }, 2800);
  }

  private onBusted(): void {
    if (!this.seated()) return;
    this.buyIn.set(this.defaultBuyIn(this.minBuy(), this.maxBuy()));
    this.pokerStage.set('busted');
  }

  private pushLog(kind: LogLine['kind'], who: string, text: string): void {
    const line: LogLine = { id: ++this.logId, kind, who, text };
    this.log.update((l) => [...l, line].slice(-6));
  }
}
