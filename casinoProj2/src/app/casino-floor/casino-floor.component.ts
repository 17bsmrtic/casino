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
import { Router, RouterLink } from '@angular/router';
import { BlackjackService, START_BANKROLL } from '../blackjack/blackjack.service';
import { Blackjack3dComponent } from '../blackjack-3d/blackjack-3d.component';
import { FruitWheelComponent } from '../fruit-wheel/fruit-wheel.component';
import { CasinoFloorScene } from './casino-floor-scene';
import {
  ActionRecord,
  BlindLevel,
  Card,
  ENTRY_FEE,
  EliminationKind,
  PlayerAction,
  PokerSnapshot,
  RANK_CHARS,
  SEAT_NAME,
  SUIT_CHARS,
  SeatId,
  SeatState,
  ShowdownResult,
  TournamentResult,
  isRedSuit,
  rankOf,
  suitOf,
} from './poker/poker-types';
import { TournamentDialogKind, TournamentDialogsComponent } from './poker/tournament-dialogs.component';
import { LoadingService } from '../shared/loading.service';
import { InventoryComponent } from './inventory.component';
import { GAMBLERS, loadSelectedGambler } from '../character-select/characters';
import { SKILL_ICONS } from '../character-select/skill-icons';
import { hasSkill, skillBonus, skillStats } from '../character-select/skill-trees';
import { SkillTreeComponent } from '../character-select/skill-tree.component';
import { AVOIDANCE, BODY_ARMOR, ItemDef, XRAY_GLASSES } from './items';
import { STAT_CAP, blankStats } from './stats';
import { StatsPanelComponent } from './stats-panel.component';
import { TournamentHudComponent } from './poker/tournament-hud.component';
import { ordinal } from './poker/tournament-util';

/** 'entry': pay the fee dialog; 'play': tournament running; 'finished': results overlay. */
type PokerStage = 'off' | 'entry' | 'play' | 'finished';

/** A stack under this many big blinds is "short". */
const SHORT_STACK_BB = 10;
const BANNER_MS = 3000;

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
  /** The winner's two cards, shown next to a "wins" line. */
  cards?: CardFace[];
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

const FAST_FORWARD_KEY = 'chaosCasino.skipFolded';
const INSTANT_AI_KEY = 'chaosCasino.instantAi';

/** A remembered on/off setting ('1' / '0' in localStorage; `fallback` when unset or storage is blocked). */
function loadFlag(key: string, fallback: boolean): boolean {
  try {
    const v = localStorage.getItem(key);
    return v === null ? fallback : v === '1';
  } catch {
    return fallback;
  }
}

function saveFlag(key: string, on: boolean): void {
  try {
    localStorage.setItem(key, on ? '1' : '0');
  } catch {
    /* storage blocked: the switch still works for this visit */
  }
}

@Component({
  selector: 'app-casino-floor',
  standalone: true,
  imports: [RouterLink, DecimalPipe, Blackjack3dComponent, FruitWheelComponent, TournamentHudComponent, TournamentDialogsComponent, InventoryComponent, SkillTreeComponent, StatsPanelComponent],
  templateUrl: './casino-floor.component.html',
  styleUrl: './casino-floor.component.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CasinoFloorComponent implements AfterViewInit, OnDestroy {
  private readonly zone = inject(NgZone);
  private readonly router = inject(Router);
  private readonly loadingScreen = inject(LoadingService);
  protected readonly wallet = inject(BlackjackService);

  @ViewChild('stage', { static: true }) private stage!: ElementRef<HTMLElement>;
  @ViewChild('canvas', { static: true }) private canvas!: ElementRef<HTMLCanvasElement>;

  /** Set while the player is close enough to sit down. */
  protected readonly prompt = signal<string | null>(null);
  protected readonly locked = signal(false);
  /** The game open on top of the floor (blackjack / fruit wheel), or null. */
  protected readonly inventoryOpen = signal(false);
  /** What the player has equipped (empty for now: see `stash`). */
  protected readonly ownedItems = signal<readonly (ItemDef | null)[]>([]);
  /** Perks in the Perks column are equipped: they work at every tournament you sit down at. */
  protected readonly ownedPerks = signal<readonly (ItemDef | null)[]>([]);
  /**
   * Put away for now (focus on the skill trees): nothing is equipped. To equip them again, move them back into the lists above:
   * items [BODY_ARMOR, XRAY_GLASSES], perks [AVOIDANCE].
   */
  protected readonly stash: { items: readonly ItemDef[]; perks: readonly ItemDef[] } = { items: [BODY_ARMOR, XRAY_GLASSES], perks: [AVOIDANCE] };
  protected readonly noSlots: readonly (ItemDef | null)[] = [];
  /** Ids of owned items that are broken right now (the armor after it stopped a bullet, until the next tournament). */
  protected readonly brokenIds = computed(() => (this.snap()?.armor === 'broken' ? [BODY_ARMOR.id] : []));
  /** Ids of owned items used up for this tournament (the X-Ray Glasses after their one look). */
  protected readonly spentIds = computed(() => {
    const x = this.snap()?.xray;
    return x && x.owned && x.left === 0 ? [XRAY_GLASSES.id] : [];
  });
  /** The X-Ray Glasses can be put on now (before the flop, in the hand, not used yet this tournament). */
  protected readonly canXray = computed(() => this.pokerStage() === 'play' && this.snap()?.xray.canUse === true && !this.dialogOpen());
  /** The secret look: whose cards and the cards, for this hand only. */
  protected readonly xrayPeek = computed(() => {
    const x = this.snap()?.xray;
    return x && x.seat && x.hole ? { name: SEAT_NAME[x.seat], cards: [faceOf(x.hole[0]), faceOf(x.hole[1])] } : null;
  });
  /** The screen flash when the armor takes a bullet. */
  protected readonly armorFlash = signal(false);
  protected readonly activeGame = signal<'blackjack' | 'fruit' | null>(null);
  protected readonly failed = signal(false);
  protected readonly showHelp = signal(true);

  /* ---- poker ---------------------------------------------------------------- */

  /** In the poker chair (camera settled), until the player stands up. */
  protected readonly seated = signal(false);
  protected readonly pokerStage = signal<PokerStage>('off');
  protected readonly snap = signal<PokerSnapshot | null>(null);
  protected readonly log = signal<LogLine[]>([]);
  /** "Skip hands I fold": once you fold, the rest of the hand is fast-forwarded to your next one. On by default; remembered. */
  protected readonly fastForward = signal(loadFlag(FAST_FORWARD_KEY, true));
  /** "Instant AI turns": the AIs act with no thinking pause. Off by default; remembered. */
  protected readonly instantAi = signal(loadFlag(INSTANT_AI_KEY, false));
  /* ---- the chosen character, the pause menu ---- */

  /** Who you play (chosen on the character select). */
  protected readonly gambler = GAMBLERS.find((g) => g.id === loadSelectedGambler()) ?? GAMBLERS[0];
  /** The Hustler brings Read and Swagger to the table. */
  protected readonly isHustler = this.gambler.id === 'hustler';
  /** Pause menu (Esc): the world and the tournament are frozen while it is open. */
  protected readonly pauseOpen = signal(false);
  protected readonly optionsOpen = signal(false);
  protected readonly skillTreeOpen = signal(false);
  /** The Stats sheet, and the player's stats: +0% each, raised by skills. */
  protected readonly statsOpen = signal(false);
  protected readonly stats = signal(blankStats());
  /** What the Stats sheet shows: at the table, Bluff includes the running Hot Streak. */
  protected readonly shownStats = computed(() => {
    const streak = this.pokerStage() === 'play' ? this.snap()?.hotStreak : null;
    return streak ? { ...this.stats(), bluff: streak.bluff } : this.stats();
  });
  protected readonly quitConfirm = signal(false);

  /* ---- Read and Swagger ---- */

  /** The Read target picker is open. */
  protected readonly readOpen = signal(false);
  protected readonly read = computed(() => this.snap()?.read ?? null);
  protected readonly canRead = computed(
    () => this.pokerStage() === 'play' && this.read()?.canUse === true && !this.dialogOpen() && !this.pauseOpen(),
  );
  /** What Read showed this hand: "The Fox" + strength. */
  protected readonly readResult = computed(() => {
    const r = this.read();
    return r && r.seat && r.strength ? { name: SEAT_NAME[r.seat], strength: r.strength } : null;
  });
  protected readonly readTargets = computed(() => (this.read()?.targets ?? []).map((seat) => ({ seat, name: SEAT_NAME[seat] })));
  protected readonly swagger = computed(() => this.snap()?.swagger ?? null);
  /** Bluffs in a row (Hot Streak skill), null without the skill. */
  /** The player's cards are visible in his own 3D hand: the HUD copy is hidden. */
  protected readonly cardsInHand = signal(false);
  protected readonly hotStreak = computed(() => this.snap()?.hotStreak ?? null);
  protected readonly flamePath = SKILL_ICONS.flame;
  /** "+10" / "-15" floating over the Swagger meter for a moment. */
  protected readonly swaggerPop = signal<{ text: string; up: boolean; id: number } | null>(null);
  private swaggerPopTimer: ReturnType<typeof setTimeout> | null = null;

  /** The hand you folded is being fast-forwarded right now. */
  protected readonly skipping = computed(() => this.snap()?.skipping === true);
  /** Wallet cost of one tournament (the scene reports the game's value once seated). */
  protected readonly entryFee = signal(ENTRY_FEE);
  /** The leave confirmation is open. */
  protected readonly leaveConfirm = signal(false);
  /** Final result of the tournament, while the results overlay is up. */
  protected readonly result = signal<TournamentResult | null>(null);
  /** "BLINDS UP: 25 / 50" banner text for a few seconds. */
  protected readonly banner = signal<string | null>(null);
  /** Raw value of the raise field. */
  protected readonly raiseTo = signal(0);

  protected readonly dialogKind = computed<TournamentDialogKind>(() => {
    if (this.leaveConfirm()) return 'leave';
    const stage = this.pokerStage();
    if (stage === 'entry') return 'entry';
    if (stage === 'finished' && this.result() !== null) return 'results';
    return 'none';
  });
  /** A modal dialog is up: hotkeys and actions are off. */
  protected readonly dialogOpen = computed(() => this.dialogKind() !== 'none');
  /** Table HUD (stacks, cards, log) is shown while the tournament runs and behind the results. */
  protected readonly inGame = computed(() => this.pokerStage() === 'play' || this.pokerStage() === 'finished');

  protected readonly tournament = computed(() => this.snap()?.tournament ?? null);
  /** Stack of the player in big blinds, e.g. "14 BB" (null when he is out). */
  protected readonly stackBB = computed<string | null>(() => {
    const me = this.me();
    const t = this.tournament();
    if (!me || !t || me.out || t.big <= 0) return null;
    if (me.allIn && me.stack === 0) return 'All-in';
    return `${Math.round((me.stack / t.big) * 10) / 10} BB`;
  });
  protected readonly stackShort = computed(() => {
    const me = this.me();
    const t = this.tournament();
    return !!me && !!t && !me.out && !me.allIn && t.big > 0 && me.stack / t.big < SHORT_STACK_BB;
  });
  /** Seat with the most chips among those still in (null while it is a tie or the tournament is over). */
  protected readonly chipLeader = computed<SeatId | null>(() => {
    const s = this.snap();
    if (!s || s.phase === 'finished') return null;
    const alive = s.seats.filter((x) => !x.out && !x.dead);
    if (alive.length < 3) return null;
    const total = (x: SeatState) => x.stack + x.bet;
    const best = Math.max(...alive.map(total));
    const leaders = alive.filter((x) => total(x) === best);
    return leaders.length === 1 ? leaders[0].seat : null;
  });
  /** The Tilt Monster is still at the table. */
  protected readonly tiltAlive = computed(() => {
    const t = this.snap()?.seats.find((x) => x.seat === 'tilt');
    return !!t && !t.out && !t.dead;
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
  /** While the Fox's arm is on its way to steal a card, the HUD keeps showing the cards as they were until the swap happens on the table. */
  private readonly swapHold = signal<readonly [number, number] | null>(null);
  private swapHoldTimer: ReturnType<typeof setTimeout> | null = null;
  protected readonly holeCards = computed<CardFace[]>(() => {
    const hole = this.swapHold() ?? this.me()?.hole;
    return hole ? [faceOf(hole[0]), faceOf(hole[1])] : [];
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
  /** The prize of a finished tournament is credited once. */
  private prizePaid = false;
  private bannerTimer: ReturnType<typeof setTimeout> | null = null;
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
          onLock: (locked, byGame) =>
            this.zone.run(() => {
              // Escape while walking only releases the mouse (no key event): that is the moment to show the pause menu
              // (byGame: sitting down let go of the mouse, nobody pressed Escape)
              const released = !locked && this.locked();
              this.locked.set(locked);
              if (locked) {
                this.showHelp.set(false);
                this.inventoryOpen.set(false);
              } else if (released && !byGame && !this.seated() && !this.dialogOpen() && !this.activeGame() && !this.inventoryOpen()) {
                this.openPause();
              }
            }),
          onDeathFx: (v) => this.zone.run(() => this.deathFx.set(v)),
          onArmorHit: () =>
            this.zone.run(() => {
              this.armorFlash.set(true);
              setTimeout(() => this.zone.run(() => this.armorFlash.set(false)), 900);
            }),
          poker: {
            seated: (on) => this.zone.run(() => this.onSeated(on)),
            cardsInHand: (on) => this.zone.run(() => this.cardsInHand.set(on)),
            snapshot: (s) => this.zone.run(() => this.onSnapshot(s)),
            action: (seat, record, text) => this.zone.run(() => this.onAction(seat, record, text)),
            dealer: () => undefined,
            board: () => undefined,
            dealt: (_button, handNumber) => this.zone.run(() => this.pushLog('hand', '', `Hand #${handNumber}`)),
            handComplete: (winners, showdown) => this.zone.run(() => this.onHandComplete(winners, showdown)),
            eliminated: (seat, place, prize, how) => this.zone.run(() => this.onEliminated(seat, place, prize, how)),
            blinds: (level, next) => this.zone.run(() => this.onBlinds(level, next)),
            loot: (shooter, victim, amount) => this.zone.run(() => this.onLoot(shooter, victim, amount)),
            tournamentOver: (r) => this.zone.run(() => this.onTournamentOver(r)),
            tilt: (_level, _delta, cause, reason) => this.zone.run(() => this.onTilt(cause, reason)),
            shot: (_shooter, victim, _ms, blocked) =>
              this.zone.run(() =>
                this.pushLog(
                  'result',
                  SEAT_NAME['tilt'],
                  blocked ? 'shoots you, but your body armor stops it!' : victim === 'player' ? 'shoots you!' : `shoots ${SEAT_NAME[victim]}`,
                ),
              ),
            cardSwap: (thief, _victim, taken, given) =>
              this.zone.run(() => {
                // the event comes before the snapshot with the new cards: hold the old ones until the Fox's hand makes the swap
                const old = this.me()?.hole;
                if (thief === 'fox' && old) {
                  this.swapHold.set([old[0], old[1]]);
                  if (this.swapHoldTimer) clearTimeout(this.swapHoldTimer);
                  this.swapHoldTimer = setTimeout(() => {
                    this.swapHoldTimer = null;
                    this.zone.run(() => this.swapHold.set(null));
                  }, this.scene?.pokerHasHands() ? 2100 : 1250); // (his own hand puts the cards down for the Fox first)
                }
                const t = faceOf(taken);
                const g = faceOf(given);
                this.pushLog('result', SEAT_NAME[thief], `steals your ${t.rank}${t.suit} and slips you his ${g.rank}${g.suit}!`, [g]);
              }),
            playerKilled: () => this.zone.run(() => this.onPlayerKilled()),
            swagger: (level, delta, reason) => this.zone.run(() => this.onSwagger(level, delta, reason)),
            smoothBluff: () => this.zone.run(() => this.pushLog('result', 'You', 'Smooth Bluff: the Tilt Monster stays calm')),
            hotStreak: (count, bluff, how) =>
              this.zone.run(() =>
                this.pushLog(
                  'result',
                  'You',
                  how === 'up'
                    ? `Hot Streak x${count}: Bluff is now +${bluff}%`
                    : how === 'saved'
                      ? `Caught, but Cold Blooded saves your x${count} streak!`
                      : `Caught! Hot Streak over, Bluff back to +${bluff}%`,
                ),
              ),
            overkill: (chips) => this.zone.run(() => this.pushLog('result', 'You', `Overkill! +${chips} bonus chip${chips === 1 ? '' : 's'}`)),
          },
        });
        this.scene.setChips(this.wallet.bankroll());
        this.scene.pokerSetFastForward(this.fastForward());
        this.scene.pokerSetInstantAi(this.instantAi());
        this.resizeObserver = new ResizeObserver(() =>
          this.scene?.resize(stage.clientWidth, stage.clientHeight),
        );
        this.resizeObserver.observe(stage);
        // the loading screen from the title menu goes away once the first frames are drawn
        requestAnimationFrame(() => requestAnimationFrame(() => this.loadingScreen.finish()));
      });
    } catch (error) {
      console.error('The casino floor could not start', error);
      this.failed.set(true);
      this.loadingScreen.finish();
    }
  }

  ngOnDestroy(): void {
    this.resizeObserver?.disconnect();
    this.loadingScreen.finish();
    if (this.showdownTimer) clearTimeout(this.showdownTimer);
    if (this.swapHoldTimer) clearTimeout(this.swapHoldTimer);
    if (this.respawnTimer) clearTimeout(this.respawnTimer);
    if (this.bannerTimer) clearTimeout(this.bannerTimer);
    if (this.swaggerPopTimer) clearTimeout(this.swaggerPopTimer);
    // leaving the page mid-tournament forfeits the entry: nothing goes back to the wallet
    this.scene?.pokerCashOut();
    this.scene?.dispose();
  }

  protected openInventory(): void {
    this.showHelp.set(false);
    this.inventoryOpen.set(true);
  }

  protected closeInventory(): void {
    this.inventoryOpen.set(false);
  }

  protected closeHelp(): void {
    this.showHelp.set(false);
  }

  @HostListener('window:keydown', ['$event'])
  protected onKey(event: KeyboardEvent): void {
    if (this.activeGame()) return; // the open game handles its own keys (Escape stands up)
    if (event.code === 'Escape') {
      // Esc backs out one layer at a time: leave confirmation, skill tree, stats, options, inventory, quit question, the pause menu;
      // with nothing open it pauses the game
      if (this.leaveConfirm()) this.leaveConfirm.set(false);
      else if (this.skillTreeOpen()) this.skillTreeOpen.set(false);
      else if (this.statsOpen()) this.statsOpen.set(false);
      else if (this.optionsOpen()) this.optionsOpen.set(false);
      else if (this.inventoryOpen()) this.inventoryOpen.set(false);
      else if (this.quitConfirm()) this.quitConfirm.set(false);
      else if (this.readOpen()) this.readOpen.set(false);
      else if (this.pauseOpen()) this.resume();
      else if (this.dialogOpen()) return; // the entry dialog and the results have their own buttons
      else this.openPause();
      return;
    }
    if (this.pauseOpen() || this.inventoryOpen()) return; // no hotkeys behind the menus
    if (this.dialogOpen()) return; // no hotkeys behind a dialog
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
    } else if (event.code === 'KeyX' && this.canXray()) {
      this.useXray();
    } else if (event.code === 'KeyQ' && this.canRead()) {
      this.readOpen.update((v) => !v);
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

  /* ---- poker: tournament entry / leaving ------------------------------------ */

  /** "Pay and play" (entry dialog) / "Play again" (results): takes the entry fee and starts a new tournament. */
  protected payAndPlay(): void {
    const scene = this.scene;
    const stage = this.pokerStage();
    if (!scene || (stage !== 'entry' && stage !== 'finished')) return;
    const fee = this.entryFee();
    if (this.wallet.bankroll() < fee) return;
    this.wallet.bankroll.update((b) => b - fee);
    // clean slate before the game starts talking (its first events arrive inside pokerSitDown)
    const prevResult = this.result();
    const prevPaid = this.prizePaid;
    this.result.set(null);
    this.prizePaid = false;
    this.log.set([]);
    this.clearShowdown();
    this.turnKey = '';
    this.leaveConfirm.set(false);
    let ok = false;
    try {
      const armor = this.ownedItems().some((i) => i?.id === BODY_ARMOR.id);
      const avoidance = this.ownedPerks().some((i) => i?.id === AVOIDANCE.id);
      const xray = this.ownedItems().some((i) => i?.id === XRAY_GLASSES.id);
      // skills are read when he sits down: the tree can't be changed at the table
      this.stats.set(skillStats(this.gambler.id));
      const skills = {
        smoothBluff: hasSkill(this.gambler.id, 'smooth-bluff'),
        hotStreak: skillBonus(this.gambler.id, 'hot-streak'),
        coldBlooded: skillBonus(this.gambler.id, 'cold-blooded'),
        overkill: skillBonus(this.gambler.id, 'overkill'),
        bluff: this.stats().bluff,
        bluffCap: STAT_CAP,
      };
      ok = this.zone.runOutsideAngular(() => scene.pokerSitDown(armor, avoidance, xray, this.isHustler, skills));
    } catch (error) {
      console.error('The tournament could not start', error);
    }
    if (!ok) {
      this.wallet.bankroll.update((b) => b + fee);
      this.result.set(prevResult);
      this.prizePaid = prevPaid;
      return;
    }
    this.pokerStage.set('play');
  }

  /** The Stand up button / Esc: asks first while a tournament is running. */
  protected standUp(): void {
    if (!this.scene?.isSeatedAtPoker()) return;
    if (this.pokerStage() === 'play') {
      this.leaveConfirm.set(true);
      return;
    }
    this.standUpNow();
  }

  /** "Leave" on the confirmation. */
  protected confirmLeave(): void {
    this.leaveConfirm.set(false);
    this.standUpNow();
  }

  protected keepPlaying(): void {
    this.leaveConfirm.set(false);
  }

  /** Leaves the chair for good. The entry is forfeit when a tournament was running; nothing to credit. */
  protected standUpNow(): void {
    const scene = this.scene;
    if (!scene?.isSeatedAtPoker()) return;
    this.zone.runOutsideAngular(() => scene.pokerStandUp());
    if (!scene.isSeatedAtPoker()) this.onSeated(false);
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

  /** Puts the X-Ray Glasses on: the HUD shows the peeked cards (from the snapshot); the log notes it, privately. */
  protected setFastForward(on: boolean): void {
    this.fastForward.set(on);
    saveFlag(FAST_FORWARD_KEY, on);
    this.scene?.pokerSetFastForward(on);
  }

  protected setInstantAi(on: boolean): void {
    this.instantAi.set(on);
    saveFlag(INSTANT_AI_KEY, on);
    this.scene?.pokerSetInstantAi(on);
  }

  /* ---- pause menu ---- */

  protected openPause(): void {
    if (this.pauseOpen() || this.activeGame() || this.dialogOpen()) return;
    this.showHelp.set(false);
    this.readOpen.set(false);
    this.pauseOpen.set(true);
    this.scene?.setPaused(true);
    this.scene?.pokerSetPaused(true);
  }

  protected resume(): void {
    this.skillTreeOpen.set(false);
    this.statsOpen.set(false);
    this.optionsOpen.set(false);
    this.quitConfirm.set(false);
    this.inventoryOpen.set(false);
    this.pauseOpen.set(false);
    this.scene?.pokerSetPaused(false);
    this.scene?.setPaused(false);
  }

  protected openSkillTree(): void {
    // the trees can't be changed at the table (in the chair)
    if (this.seated()) return;
    this.skillTreeOpen.set(true);
  }

  protected openStats(): void {
    this.stats.set(skillStats(this.gambler.id));
    this.statsOpen.set(true);
  }

  protected quit(): void {
    // quitting from the table forfeits the tournament: ask first
    if (this.pokerStage() === 'play' && !this.quitConfirm()) {
      this.quitConfirm.set(true);
      return;
    }
    this.quitConfirm.set(false);
    void this.router.navigateByUrl('/');
  }

  /* ---- Read and Swagger ---- */

  protected useRead(seat: SeatId): void {
    const scene = this.scene;
    this.readOpen.set(false);
    if (!scene || !this.canRead()) return;
    const got = scene.pokerUseRead(seat);
    if (got) this.pushLog('result', 'You', `read ${SEAT_NAME[seat]}: ${got}`);
  }

  private onSwagger(_level: number, delta: number, reason: string): void {
    const text = `${delta > 0 ? '+' : ''}${delta}`;
    this.swaggerPop.set({ text, up: delta > 0, id: Date.now() });
    if (this.swaggerPopTimer) clearTimeout(this.swaggerPopTimer);
    this.swaggerPopTimer = setTimeout(() => this.zone.run(() => this.swaggerPop.set(null)), 1600);
    this.pushLog('result', 'You', `${text} Swagger (${reason.toLowerCase()})`);
  }

  protected useXray(): void {
    const scene = this.scene;
    if (!scene || !this.canXray()) return;
    const seat = this.zone.runOutsideAngular(() => scene.pokerUseXray());
    if (!seat) return;
    const hole = this.snap()?.xray.hole;
    this.pushLog('result', 'You', `peek at ${SEAT_NAME[seat]}'s cards with your X-Ray Glasses`, hole ? [faceOf(hole[0]), faceOf(hole[1])] : undefined);
  }

  private act(action: PlayerAction): void {
    const scene = this.scene;
    if (!scene || !this.myTurn() || this.dialogOpen()) return;
    this.zone.runOutsideAngular(() => scene.pokerAct(action));
  }

  /* ---- poker: events from the table ---------------------------------------- */

  private onSeated(on: boolean): void {
    this.seated.set(on);
    this.snap.set(null);
    this.turnKey = '';
    this.log.set([]);
    this.clearShowdown();
    this.leaveConfirm.set(false);
    this.result.set(null);
    this.prizePaid = false;
    this.banner.set(null);
    if (on) {
      const fee = this.scene?.pokerEntryFee();
      if (fee !== undefined && Number.isFinite(fee) && fee > 0) this.entryFee.set(fee);
      this.pokerStage.set('entry');
    } else {
      this.pokerStage.set('off');
    }
  }

  /** Right-hand caption of an out seat in the stacks panel ('' while the seat is still in). */
  protected seatTag(s: SeatState): string {
    if (s.dead) return 'DEAD';
    if (s.out) return s.place === null ? 'OUT' : `OUT ${ordinal(s.place)}`;
    return '';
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
      const sd = showdown.find((x) => x.seat === w.seat);
      const cards = sd ? [faceOf(sd.hole[0]), faceOf(sd.hole[1])] : w.seat === 'player' && this.holeCards().length === 2 ? this.holeCards() : undefined;
      this.pushLog('result', who, `${w.seat === 'player' ? 'win' : 'wins'} ${w.won}${hand ? ` with ${hand}` : ''}`, cards);
    }
  }

  private onTilt(cause: SeatId | null, reason: string): void {
    if (cause && reason) this.pushLog('action', SEAT_NAME['tilt'], `tilts: ${reason}`);
  }

  /** The Tilt Monster shot the player: black screen, then back to the entrance with the starting chips. */
  private onPlayerKilled(): void {
    this.leaveConfirm.set(false);
    this.result.set(null);
    this.pokerStage.set('off');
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

  private onEliminated(seat: SeatId, place: number, prize: number, how: EliminationKind): void {
    const who = seat === 'player' ? 'You' : SEAT_NAME[seat];
    const pays = prize > 0 ? ` and ${seat === 'player' ? 'win' : 'wins'} ${prize}` : '';
    if (how === 'shot') {
      this.pushLog('result', who, `${seat === 'player' ? 'are' : 'is'} eliminated, ${ordinal(place)} place`);
    } else {
      this.pushLog('result', who, `${seat === 'player' ? 'bust' : 'busts'} out in ${ordinal(place)} place${pays}`);
    }
  }

  private onBlinds(level: BlindLevel, _next: BlindLevel | null): void {
    if (level.level <= 1) return; // the opening blinds need no fanfare
    const text = `BLINDS UP: ${level.small} / ${level.big}`;
    this.pushLog('hand', '', `Blinds are now ${level.small} / ${level.big}`);
    this.banner.set(text);
    if (this.bannerTimer) clearTimeout(this.bannerTimer);
    this.bannerTimer = setTimeout(() => {
      this.bannerTimer = null;
      this.zone.run(() => this.banner.set(null));
    }, BANNER_MS);
  }

  private onLoot(shooter: SeatId, victim: SeatId, amount: number): void {
    const owner = victim === 'player' ? 'your' : `${SEAT_NAME[victim]}'s`;
    this.pushLog('result', SEAT_NAME[shooter], `takes ${owner} ${amount} chips`);
  }

  /** The tournament is over for the human: pay the prize (once) and show the results. */
  private onTournamentOver(r: TournamentResult): void {
    if (this.prizePaid) return;
    this.prizePaid = true;
    if (r.humanPrize > 0) this.wallet.bankroll.update((b) => b + r.humanPrize);
    this.leaveConfirm.set(false);
    this.result.set(r);
    this.pokerStage.set('finished');
  }

  /** "Cards: K\u2663 3\u2665" for screen readers (one card when the Fox swapped it). */
  protected cardsLabel(cards: CardFace[]): string {
    return `Card${cards.length === 1 ? '' : 's'}: ${cards.map((c) => c.rank + c.suit).join(' ')}`;
  }

  private pushLog(kind: LogLine['kind'], who: string, text: string, cards?: CardFace[]): void {
    const line: LogLine = { id: ++this.logId, kind, who, text, ...(cards ? { cards } : {}) };
    this.log.update((l) => [...l, line].slice(-6));
  }
}
