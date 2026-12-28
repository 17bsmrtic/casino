import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { createDealer, createStaticArm, createTableShell } from '../shared/casino-look';
import { createFruitStation, FruitStation } from '../fruit-wheel/fruit-station';
import { PokerTableView } from './poker-table-view';
import { DeathSystem } from './poker/poker-death';
import { TiltCharacter } from './poker/tilt-character';
import { ALLAN_SEAT_Y, AllanCharacter } from './poker/allan-character';
import { TourneyClock } from './poker/tourney-clock';
import { VipLounge } from './vip-lounge/vip-lounge';
import { PlayerHands } from './poker/player-hands';
import { createArmRig } from './poker/poker-arms';
import type { ArmRig } from './poker/poker-arms';
import { createPokerGame } from './poker/poker-factory';
import {
  ENTRY_FEE,
  IPokerGame,
  KILL_MS,
  KILL_TIMELINE,
  PlayerAction,
  PokerEvents,
  PokerSnapshot,
  SEAT_CHAIR,
  SEAT_ORDER,
  ReadStrength,
  SeatId,
  TILT_SEAT,
} from './poker/poker-types';

/* -------------------------------------------------------------------------- */
/*  Public API                                                                */
/* -------------------------------------------------------------------------- */

export interface FloorCallbacks {
  /** Text to show when the player can interact with something, or null. */
  onPrompt(text: string | null): void;
  /** True while the mouse is captured for looking around. */
  /** The mouse was captured / let go. `byGame`: the game let go of it itself (sitting down), the player did not press Escape. */
  onLock(locked: boolean, byGame: boolean): void;
  /** Called when a finger first touches the view (touch screens never lock the pointer). */
  onTouch?(): void;
  /** Poker table events for the HUD (every callback arrives from the render loop, outside Angular's zone). */
  poker?: PokerUiCallbacks;
  /**
   * The red "you are being shot" vignette strength 0..1 (see CasinoFloorScene.deathFx). Called from the render loop when the
   * value changes noticeably (steps of about 0.02), and with 0 when it ends. Also readable at any time with scene.deathFx().
   */
  onDeathFx?(strength: number): void;
  /** The Tilt Monster's bullet hit the player's body armor (BANG, nobody dies): flash the screen. */
  onArmorHit?(): void;
}

/** The game's own events (snapshot, action, dealer, board, dealt, handComplete, eliminated, blinds, loot, tournamentOver, tilt, shot, playerKilled), plus the moment the player sits down at or leaves the poker table. */
export interface PokerUiCallbacks extends PokerEvents {
  /** True once the camera has settled into the chair (show the entry dialog); false when the player has left the seat. */
  seated(on: boolean): void;
  /** The player's cards can be seen in his own 3D hand (true): the HUD does not have to show them as well. */
  cardsInHand?(on: boolean): void;
}

export type FloorTarget = 'blackjack' | 'fruit' | 'poker';

/* -------------------------------------------------------------------------- */
/*  World constants (metres; the floor is y = 0)                              */
/* -------------------------------------------------------------------------- */

/** How much faster the table animates while a folded hand is fast-forwarded. */
const SKIP_VIEW_SPEED = 8;
const EYE_HEIGHT = 1.8;
const PLAYER_RADIUS = 0.35;
const WALK_SPEED = 3.2;
const RUN_SPEED = 5.6;
const BOUNDS = { minX: -15.2, maxX: 15.2, minZ: -18.6, maxZ: 10.4 };

const ROOM = { halfW: 17, backZ: -20, frontZ: 11, height: 4.6 };
const TABLE_POS = new THREE.Vector3(0, 0, -6);
const SEAT_POS = new THREE.Vector3(0, 0, -4.45);
const DEALER_POS = new THREE.Vector3(0, 0, -7.2);
const SIT_POS = new THREE.Vector3(0, 1.3, -4.6);
const FRUIT_POS = new THREE.Vector3(-4.0, 0, -6.3); // the fruit wheel station, left of the blackjack table
const FRUIT_VIEW = new THREE.Vector3(-4.0, 1.7, -3.4);

/**
 * Seated at the poker table: a tall player leaning over the rail. Eye height, and how far behind the chair centre (towards the
 * doorway) the eyes sit (negative = leaning in). Together they look down on the board cards at about 31 degrees.
 */
const POKER_EYE_Y = 1.76;
/** Seated at the poker table the view narrows a little (a zoom), so the cards in the middle of the table are easy to read. */
const POKER_ZOOM = 0.8;
const POKER_EYE_BACK = -0.12;
/** Where the seated view starts out: the board in the lower middle, the faces across the table still in the picture. */
const POKER_PITCH = -0.35;
/** Where the player lands when standing up: behind the chair, facing the table. */
const POKER_STAND_BACK = 1.3;

/** The poker table (table-local units), same numbers buildPokerRoom uses. */
const PK_A = 1.9;
const PK_B = 1.0;
/** Height of the chest the pistol aims at, seated, per character (table-local y). */
const CHEST_Y: Readonly<Record<SeatId, number>> = { pug: 1.0, tilt: 1.15, player: 1.15, fox: 1.12, allan: 1.02, fish: 1.0 };

const UPPER_ARM = 0.34;
const FORE_ARM = 0.36;
const START_POS = new THREE.Vector3(0, EYE_HEIGHT, 9.2);
/** Chips the player needs before the bodyguard lets them up to the VIP lounge. */
const VIP_CHIPS = 5000;
/** The VIP staircase in the back-left corner (the lounge floor is level with the top step). */
const VIP_STAIR = {
  x: -11.6,
  w: 2.0,
  steps: 12,
  rise: 0.19,
  run: 0.2,
  top: 12 * 0.19,
  topZ: ROOM.backZ + 2.4,
  bottomZ: ROOM.backZ + 2.4 + 12 * 0.2,
};
/** The lounge floor centre: behind the casino's back wall, so its doorway lines up with the top of the stairs. */
const VIP_LOUNGE_AT = { x: VIP_STAIR.x + 1.6, y: VIP_STAIR.top, z: ROOM.backZ - 11 };
/** Opening in the back wall (width, and the head height above the upper floor). */
const VIP_DOOR = { w: 2.4, h: 1.95 };

interface Box {
  x: number;
  z: number;
  hx: number;
  hz: number;
  /** Only blocks the ground floor ('low') or only the upper level ('up'); both when left out. */
  only?: 'low' | 'up';
}

interface Arm {
  shoulder: THREE.Vector3;
  rest: THREE.Vector3;
  pole: THREE.Vector3;
  target: THREE.Vector3;
  upper: THREE.Mesh;
  fore: THREE.Mesh;
  hand: THREE.Mesh;
}

const v3 = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
const clamp = THREE.MathUtils.clamp;
const easeInOut = (t: number) => (t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2);

function makeCanvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  return [canvas, canvas.getContext('2d')!];
}

function drawArcText(
  g: CanvasRenderingContext2D,
  text: string,
  cx: number,
  cy: number,
  radius: number,
  spacing: number,
): void {
  const chars = [...text];
  const widths = chars.map((ch) => g.measureText(ch).width);
  const total = widths.reduce((sum, w) => sum + w + spacing, 0) - spacing;
  let angle = -Math.PI / 2 - total / radius / 2;
  chars.forEach((ch, i) => {
    const mid = angle + widths[i] / radius / 2;
    g.save();
    g.translate(cx + Math.cos(mid) * radius, cy + Math.sin(mid) * radius);
    g.rotate(mid + Math.PI / 2);
    g.fillText(ch, 0, 0);
    g.restore();
    angle += (widths[i] + spacing) / radius;
  });
}

/* -------------------------------------------------------------------------- */
/*  The scene                                                                 */
/* -------------------------------------------------------------------------- */

export class CasinoFloorScene {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.PerspectiveCamera(70, 1, 0.05, 80);
  private readonly clock = new THREE.Clock();
  private readonly owned: Array<{ dispose(): void }> = [];
  private readonly colliders: Box[] = [];

  private raf = 0;
  private time = 0;
  private disposed = false;

  // player
  private readonly pos = START_POS.clone();
  private yaw = 0;
  private pitch = -0.04;
  private bobPhase = 0;
  private readonly keys = new Set<string>();
  private locked = false;
  private dragging = false;
  private lastX = 0;
  private lastY = 0;
  private readonly touchMove = new THREE.Vector2();
  private readonly touches = new Map<number, { role: 'move' | 'look'; x: number; y: number }>();
  private prompt: string | null = null;
  private sit: {
    t: number;
    from: THREE.Vector3;
    to: THREE.Vector3;
    yaw: number;
    pitch: number;
    yawTo: number;
    pitchTo: number;
    done: () => void;
  } | null = null;
  private target: FloorTarget | null = null;
  /** True while a game (blackjack / fruit wheel) is open on top of the floor: the world stops moving and drawing. */
  private paused = false;
  /** Fast-forward after folding (the HUD switch); handed to every new game. */
  private fastForward = true;
  /** Instant AI turns (the HUD switch); handed to every new game. */
  private instantAi = false;
  /** The game says the rest of this hand is being skipped: the table's animations run SKIP_VIEW_SPEED times faster. */
  private skipping = false;
  private station: 'blackjack' | 'fruit' | null = null;
  private fruit?: FruitStation;

  // poker
  private pokerView?: PokerTableView;
  /** The player's own arms at the poker table. */
  private hands?: PlayerHands;
  private cardsSeen = false;
  /** The tournament clock on the poker room's back wall. */
  private pokerClock?: TourneyClock;
  /** Busted AIs whose exit (DeathSystem.bust) has been started in this tournament. */
  private readonly bustStarted: Record<SeatId, boolean> = { pug: false, tilt: false, player: false, fox: false, allan: false, fish: false };
  /** The Tilt Monster has busted (heads-up): his rage and bar are over until the next tournament. */
  private tiltOut = false;
  /** ... and has left the table: his rage / steam were switched off (once). */
  private tiltCalmed = false;
  /** Table-local to world offset and the player's chair, filled in by buildPokerRoom. */
  private pokerSeat = { x: 0, z: 0 };
  /** The player is in the poker chair (camera locked to it, walking disabled). */
  private seated = false;
  /** camera field of view without / with the seated zoom (see POKER_ZOOM) */
  private baseFov = 70;
  private zoom = 1;
  private game: IPokerGame | null = null;
  private gameToken = 0;
  private pokerTable?: THREE.Group;
  /** The nine chair groups of the poker table (index = physical chair), so a chair can tip over. */
  private readonly pokerChairs: THREE.Group[] = [];
  private readonly deaths = new DeathSystem();
  private tilt?: TiltCharacter;
  /** All-In Allan in chair 7 (his rig, idle life and the ALL-IN show); undefined until built. */
  private allan?: AllanCharacter;
  /** The kill sequence that is playing (scene clock, ms since the `shot` event). */
  private kill: { shooter: SeatId; victim: SeatId; t: number; reacted: boolean; fired: boolean; blocked: boolean } | null = null;
  /** The human is the victim: the camera falls, look input is off until respawnPlayer(). */
  private humanDying = false;
  private deathFxLast = 0;
  private deathFadeLast = 0;
  private readonly tiltAim = new THREE.Vector3();
  private readonly shotTarget = new THREE.Vector3();
  /** game.sitDown() has been called: a tournament is (or was, until it finished) running for the player. */
  private satDown = false;

  // VIP lounge (second level)
  private vipLounge?: VipLounge;
  private chips = 0;
  private vipUnlocked = false;
  /** Height of the floor under the player (0 on the casino floor, up to the lounge level on the stairs). */
  private floorY = 0;
  private mainScale = 1;
  private mainApplied = 1;
  private loungeGlow = 0.12;
  private casinoHidden = false;
  private hiddenKids: THREE.Object3D[] = [];
  private hiddenLights: THREE.Light[] = [];
  private guardGroup?: THREE.Group;
  private guardX = 0;
  private guardAsideX = 0;
  private vipGate?: Box;
  private vipRopeShut?: THREE.Object3D;
  private vipRopeOpen?: THREE.Object3D;
  private paintVipSign?: (unlocked: boolean) => void;

  // moving props
  private readonly slotScreens: THREE.MeshStandardMaterial[] = [];
  private roulette?: THREE.Object3D;

  // dealer
  private arms!: { left: Arm; right: Arm };
  private torso!: THREE.Mesh;
  private head!: THREE.Group;
  private eyes: THREE.Object3D[] = [];
  private waveLeft = 0;
  private waved = false;
  private blinkIn = 3;
  private blinkLeft = 0;
  private guardHead?: THREE.Group;
  private pugHead?: THREE.Group;
  private glbHead?: THREE.Object3D;
  private foxHead?: THREE.Object3D;
  private fishScene?: THREE.Object3D;
  private fishHead?: THREE.Object3D;
  private fishHeadZ = 0;
  private foxHeadY = 0;
  private pugSmoke = true;
  private ember?: THREE.Mesh;
  private puffs: Array<{ s: THREE.Sprite; base: THREE.Vector3; rate: number; phase: number; rise: number; drift: number; size: number; max: number; smoke: boolean }> = [];
  private guardTorso?: THREE.Mesh;

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly cb: FloorCallbacks,
  ) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.shadowMap.enabled = true;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.scene.background = new THREE.Color('#120709');
    this.scene.fog = new THREE.FogExp2('#120709', 0.014);

    this.buildRoom();
    this.buildLights();
    this.buildSigns();
    this.buildSlots();
    this.buildRoulette();
    this.buildBlackjackTable(TABLE_POS, 0, true);
    this.buildBlackjackTable(v3(6.8, 0, -5.2), -0.4, false);
    this.buildBlackjackTable(v3(11.5, 0, 3), -0.9, false);
    this.buildBlackjackTable(v3(-12, 0, 4.5), 0.9, false);
    this.buildFruitStation();
    this.buildVipStairs();
    this.buildPokerRoom();
    this.buildDealer();
    this.buildVipLounge();

    canvas.addEventListener('pointerdown', this.onPointerDown);
    window.addEventListener('pointermove', this.onPointerMove);
    window.addEventListener('pointerup', this.onPointerUp);
    window.addEventListener('pointercancel', this.onPointerUp);
    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
    window.addEventListener('blur', this.onBlur);
    document.addEventListener('mousemove', this.onMouseMove);
    document.addEventListener('pointerlockchange', this.onLockChange);

    this.resize(canvas.clientWidth || 1, canvas.clientHeight || 1);
    this.animate();
  }

  /* ---------------------------------------------------------------------- */
  /*  Public methods                                                        */
  /* ---------------------------------------------------------------------- */

  resize(width: number, height: number): void {
    if (this.disposed || width < 1 || height < 1) return;
    this.renderer.setSize(width, height, false);
    this.camera.aspect = width / height;
    this.baseFov = width / height < 1 ? 80 : 70;
    this.camera.fov = this.baseFov * this.zoom;
    this.camera.updateProjectionMatrix();
    this.hands?.setView(width, height, this.baseFov * POKER_ZOOM);
  }

  /** True when the player is standing at a table or station they can use. */
  canInteract(): boolean {
    return this.prompt !== null && this.target !== null && !this.sit && !this.seated;
  }

  /** What E would do right now (the component skips the page fade for 'poker', which stays in this scene). */
  interactTarget(): FloorTarget | null {
    return this.canInteract() ? this.target : null;
  }

  /**
   * Walks the camera up to whatever the player is standing at, then resolves with the route
   * of the game to open (or null when nothing is in reach).
   */
  async interact(): Promise<string | null> {
    const target = this.target;
    if (!target || this.sit) return null;
    this.keys.clear();
    this.touchMove.set(0, 0);
    if (document.pointerLockElement === this.canvas) {
      this.releasingLock = true;
      document.exitPointerLock();
    }
    this.cb.onPrompt(null);
    this.prompt = null;
    this.target = null;
    this.yaw = Math.atan2(Math.sin(this.yaw), Math.cos(this.yaw));
    if (target === 'poker') {
      this.sitAtPoker();
      return null;
    }
    const seated = target === 'blackjack';
    this.station = seated ? 'blackjack' : 'fruit';
    await new Promise<void>((done) => {
      this.sit = {
        t: 0,
        from: this.pos.clone(),
        to: seated ? SIT_POS : FRUIT_VIEW,
        yaw: this.yaw,
        pitch: this.pitch,
        yawTo: 0,
        pitchTo: seated ? -0.42 : 0.1,
        done,
      };
    });
    return seated ? '/blackjack-3d' : '/fruit-wheel';
  }

  /** Pauses or resumes the floor (it keeps its state while a game is shown on top of it). */
  setPaused(on: boolean): void {
    this.paused = on;
    this.keys.clear();
    this.touchMove.set(0, 0);
    this.touches.clear();
    this.dragging = false;
    if (!on) this.clock.getDelta();
  }

  /** The player gets up from the blackjack table / fruit wheel: the camera steps back and walking is free again. */
  leaveStation(): void {
    const station = this.station;
    if (!station) return;
    this.station = null;
    this.keys.clear();
    this.touchMove.set(0, 0);
    this.dragging = false;
    const standing = station === 'blackjack' ? v3(0, EYE_HEIGHT, -3.2) : this.pos.clone();
    this.sit = {
      t: 0,
      from: this.pos.clone(),
      to: standing,
      yaw: this.yaw,
      pitch: this.pitch,
      yawTo: 0,
      pitchTo: -0.04,
      done: () => {
        this.sit = null;
      },
    };
  }

  /* ---------------------------------------------------------------------- */
  /*  Poker table                                                           */
  /* ---------------------------------------------------------------------- */

  /** True while the player sits in the poker chair (from the moment the camera arrives until they stand up). */
  isSeatedAtPoker(): boolean {
    return this.seated;
  }

  /** The HUD's "skip hands I fold" switch. */
  pokerSetFastForward(on: boolean): void {
    this.fastForward = on;
    this.game?.setFastForward(on);
    if (!on) this.skipping = false;
  }

  /** The HUD's "instant AI turns" switch. */
  pokerSetInstantAi(on: boolean): void {
    this.instantAi = on;
    this.game?.setInstantAi(on);
  }

  /** The player's own hands are there and hold his cards. */
  pokerHasHands(): boolean {
    return this.hands?.ready === true;
  }

  /** What a tournament costs (the caller takes it out of the wallet before pokerSitDown()). */
  pokerEntryFee(): number {
    return this.game?.entryFee ?? ENTRY_FEE;
  }

  /**
   * Starts a (new) tournament: the player has paid the entry fee (the caller took it out of the wallet). Valid once the player sits in
   * the chair and the game is 'away' (first time, after quitting) or 'finished' (play again): everything on the table (characters,
   * chairs, chips, cards, clock) is restored first. Returns false, and the caller must refund, when the game refused.
   */
  pokerSitDown(armor = false, avoidance = false, xray = false, hustler = false, skills: { smoothBluff?: boolean; bluff?: number; hotStreak?: number; coldBlooded?: number; overkill?: number; bluffCap?: number } = {}): boolean {
    const game = this.game;
    if (!game || !this.seated || this.humanDying) return false;
    const phase = game.getSnapshot().phase;
    if (phase !== 'away' && phase !== 'finished') return false;
    this.resetTable();
    try {
      // the Hustler brings his action skill Read and his Swagger
      game.sitDown({ armor, avoidance, xray, read: hustler, swagger: hustler, ...skills });
    } catch (error) {
      console.error('The poker game refused to start the tournament', error);
      return false;
    }
    this.satDown = true;
    return true;
  }

  /** The player's decision. Only meaningful while the HUD says it is their turn. */
  pokerAct(action: PlayerAction): void {
    if (this.game && this.satDown) this.game.playerAct(action);
  }

  /** Puts the X-Ray Glasses on: whose cards the player now sees, or null when they can't be used right now. */
  pokerUseXray(): SeatId | null {
    return this.game && this.satDown ? this.game.useXray() : null;
  }

  /** The Hustler's Read on one opponent: weak / medium / strong, or null when it can't be used now. */
  pokerUseRead(seat: SeatId): ReadStrength | null {
    return this.game && this.satDown ? this.game.useRead(seat) : null;
  }

  /** Pause menu: the tournament's timers and the blind clock stop (setPaused stops the 3D loop itself). */
  pokerSetPaused(on: boolean): void {
    this.game?.setPaused(on);
  }

  /** Leaves the chair (and the tournament: quitting forfeits everything): the camera walks back behind it. Always returns 0. */
  pokerStandUp(): number {
    if (!this.seated || this.humanDying) return 0;
    this.releaseGame();
    this.seated = false;
    this.keys.clear();
    this.touchMove.set(0, 0);
    this.dragging = false;
    this.sit = {
      t: 0,
      from: this.pos.clone(),
      to: v3(this.pokerSeat.x, EYE_HEIGHT, this.pokerSeat.z + POKER_STAND_BACK),
      yaw: this.yaw,
      pitch: this.pitch,
      yawTo: 0,
      pitchTo: -0.04,
      done: () => {
        this.sit = null;
      },
    };
    this.cb.poker?.seated(false);
    return 0;
  }

  /** For when the page is torn down while the player is still at the table: ends the game. Always returns 0 (no chips are ever paid out of a tournament this way). Safe to call more than once. */
  pokerCashOut(): number {
    this.releaseGame();
    return 0;
  }

  private sitAtPoker(): void {
    const seat = this.pokerSeat;
    this.sit = {
      t: 0,
      from: this.pos.clone(),
      to: v3(seat.x, POKER_EYE_Y, seat.z + POKER_EYE_BACK),
      yaw: this.yaw,
      pitch: this.pitch,
      yawTo: 0,
      pitchTo: POKER_PITCH,
      done: () => this.onSeatedAtPoker(),
    };
  }

  private onSeatedAtPoker(): void {
    this.sit = null;
    this.seated = true;
    this.satDown = false;
    this.yaw = 0;
    this.pitch = POKER_PITCH;
    this.startGame();
    this.cb.poker?.seated(true);
    this.pokerView?.onDealer(`Welcome to the table! The freeze-out costs ${this.pokerEntryFee()} chips.`);
  }

  /** Creates the game and wires its events to the 3D table and the HUD. Events of a finished game are ignored. */
  private startGame(): void {
    this.gameToken++;
    const token = this.gameToken;
    const live = () => token === this.gameToken && !this.disposed;
    const ui = this.cb.poker;
    const events: PokerEvents = {
      snapshot: (s) => {
        if (!live()) return;
        this.skipping = s.skipping === true;
        // the monster's rage (a busted monster has none), berserk heads-up, who he glares at
        if (!this.tiltOut) {
          this.tilt?.setBerserk(s.tiltBerserk);
          this.tilt?.setTilt(s.tilt, this.tiltTargetWorld(s));
        }
        // while the human is being shot the table stays as it is (the game is already 'away')
        if (!(this.humanDying && s.phase === 'away')) {
          this.pokerView?.applySnapshot(s);
          this.pokerClock?.apply(s);
          this.ensureBustExits(s);
        }
        ui?.snapshot(s);
      },
      action: (seat, record, text) => {
        if (!live()) return;
        this.pokerView?.onAction(seat, record, text);
        ui?.action(seat, record, text);
      },
      cardSwap: (thief, victim, taken, given) => {
        if (!live()) return;
        this.pokerView?.onCardSwap(thief, taken, given);
        ui?.cardSwap?.(thief, victim, taken, given);
      },
      swagger: (level, delta, reason) => {
        if (!live()) return;
        ui?.swagger?.(level, delta, reason);
      },
      smoothBluff: () => {
        if (live()) ui?.smoothBluff?.();
      },
      hotStreak: (count, bluff, how) => {
        if (live()) ui?.hotStreak?.(count, bluff, how);
      },
      overkill: (chips) => {
        if (live()) ui?.overkill?.(chips);
      },
      dealer: (text) => {
        if (!live()) return;
        this.pokerView?.onDealer(text);
        ui?.dealer(text);
      },
      board: (street, cards) => {
        if (!live()) return;
        this.pokerView?.onBoard(street, cards);
        ui?.board(street, cards);
      },
      dealt: (button, handNumber) => {
        if (!live()) return;
        ui?.dealt(button, handNumber);
      },
      handComplete: (winners, showdown) => {
        if (!live()) return;
        this.pokerView?.onHandComplete(winners, showdown);
        ui?.handComplete(winners, showdown);
      },
      eliminated: (seat, place, prize, how) => {
        if (!live()) return;
        this.pokerView?.onEliminated(seat, place, prize, how);
        if (how === 'bust') this.startBustExit(seat);
        ui?.eliminated(seat, place, prize, how);
      },
      blinds: (level, next) => {
        if (!live()) return;
        this.pokerClock?.onBlinds(level);
        ui?.blinds(level, next);
      },
      loot: (shooter, victim, amount) => {
        if (!live()) return;
        this.pokerView?.onLoot(shooter, victim, amount);
        ui?.loot(shooter, victim, amount);
      },
      tournamentOver: (result) => {
        if (!live()) return;
        ui?.tournamentOver(result);
      },
      tilt: (level, delta, cause, reason) => {
        if (!live()) return;
        this.pokerView?.onTilt(level, delta, cause, reason);
        ui?.tilt(level, delta, cause, reason);
      },
      shot: (shooter, victim, durationMs, blocked) => {
        if (!live()) return;
        this.beginKill(shooter, victim, blocked === true);
        ui?.shot(shooter, victim, durationMs, blocked);
      },
      playerKilled: () => {
        if (!live()) return;
        ui?.playerKilled();
      },
    };
    // everybody (dead or not) starts the session alive on their chair
    this.resetTable();
    this.game = createPokerGame(events);
    this.game.setFastForward(this.fastForward);
    this.game.setInstantAi(this.instantAi);
    this.skipping = false;
  }

  /**
   * Puts everything on and around the table back as it is before a tournament: the characters (shot or busted ones too) alive and
   * seated, chairs upright, arms at rest, the Tilt Monster calm with the pistol on the table, chips / cards / button / bubbles of the
   * table view and the clock board reset. Called when a game is created and before every sitDown() (so a second tournament, after
   * 'finished', starts from a completely clean table).
   */
  private resetTable(): void {
    this.endKill();
    this.deaths.reviveAll();
    for (const seat of SEAT_ORDER) this.bustStarted[seat] = false;
    this.tiltOut = false;
    this.tiltCalmed = false;
    this.pokerView?.reset();
    this.pokerView?.poseAllRest();
    this.pokerClock?.reset();
    this.tilt?.reset();
  }

  /** A busted AI leaves the table: his dejected exit starts (once per tournament). */
  private startBustExit(seat: SeatId): void {
    if (seat === 'player' || this.bustStarted[seat]) return;
    this.bustStarted[seat] = true;
    if (seat === TILT_SEAT) this.tiltOut = true;
    this.deaths.bust(seat);
  }

  /**
   * Safety net: should a snapshot say that an AI is out (and not shot) without the `eliminated` event having been seen, his exit
   * starts anyway as soon as the next hand is under way.
   */
  private ensureBustExits(s: PokerSnapshot): void {
    if (s.phase !== 'dealing' && s.phase !== 'betting') return;
    for (const st of s.seats) {
      if (!st.out || st.dead || st.seat === 'player' || this.bustStarted[st.seat]) continue;
      this.pokerView?.onEliminated(st.seat, st.place ?? 0, 0, 'bust');
      this.startBustExit(st.seat);
    }
  }

  /** Stops listening to the game, ends the tournament (quitting forfeits it) and puts the table back to its idle look. */
  private releaseGame(): void {
    const game = this.game;
    this.gameToken++;
    this.game = null;
    if (game) {
      try {
        if (this.satDown) game.standUp();
      } catch (error) {
        console.error('Standing up from the poker table failed', error);
      }
      game.dispose();
    }
    this.satDown = false;
    this.resetTable();
  }

  /* ---------------------------------------------------------------------- */
  /*  The Tilt Monster's shot, and the deaths                               */
  /* ---------------------------------------------------------------------- */

  /**
   * The human has been shot (event `playerKilled`, fired KILL_MS after `shot`): puts the player back at the casino entrance
   * with a clean view, the game closed, every character alive on their chair again, the table idle. Safe to call at any time
   * (also when the player is not dead or not even at the table). The HUD gets `seated(false)` if the player was in the chair.
   */
  respawnPlayer(): void {
    const wasSeated = this.seated;
    this.endKill();
    this.releaseGame();
    this.seated = false;
    this.satDown = false;
    this.sit = null;
    this.keys.clear();
    this.touchMove.set(0, 0);
    this.touches.clear();
    this.dragging = false;
    this.pos.copy(START_POS);
    this.yaw = 0;
    this.pitch = -0.04;
    this.bobPhase = 0;
    this.floorY = 0;
    this.camera.position.copy(this.pos);
    this.camera.rotation.set(this.pitch, this.yaw, 0, 'YXZ');
    this.target = null;
    this.prompt = null;
    this.cb.onPrompt(null);
    this.setDeathFx(0, 0);
    if (wasSeated) this.cb.poker?.seated(false);
  }

  /** Strength 0..1 of the red vignette the HUD should show (the gun is on you, then the bullet hits). 0 normally. */
  deathFx(): number {
    return this.deathFxLast;
  }

  /** Fade to black 0..1 of the death (the scene itself already darkens the picture; for a "YOU DIED" caption). */
  deathFade(): number {
    return this.deathFadeLast;
  }

  /** The kill sequence starts now. */
  private beginKill(shooter: SeatId, victim: SeatId, blocked = false): void {
    // blocked: the player's body armor stops the bullet. The monster still aims and fires at the camera, but nobody falls.
    this.kill = { shooter, victim, t: 0, reacted: false, fired: false, blocked };
    if (!blocked) {
      this.pokerView?.onShot(shooter, victim);
      if (victim === 'player') this.humanDying = true;
    }
    const tilt = this.tilt;
    // (the game never shoots heads-up; should a `shot` come anyway, a berserk monster keeps his pistol on the table: startShot() ignores it
    //  and the victim's scripted death runs on the scene's own clock)
    if (tilt && tilt.ready && shooter === TILT_SEAT && !tilt.isBerserk) {
      if ('onFire' in tilt) tilt.onFire = () => this.fireVictim();
      this.victimChest(victim, this.shotTarget);
      tilt.startShot(this.shotTarget, victim === 'player');
    }
  }

  /** Chest of a seated character in table-local coordinates (the camera for the human). */
  private victimChest(seat: SeatId, out: THREE.Vector3): THREE.Vector3 {
    if (seat === 'player') {
      const t = this.pokerTable;
      return out.set(this.camera.position.x - (t?.position.x ?? 0), this.camera.position.y, this.camera.position.z - (t?.position.z ?? 0));
    }
    const th = -Math.PI / 2 + ((SEAT_CHAIR[seat] + 1) * Math.PI * 2) / 10;
    return out.set(Math.cos(th) * (PK_A + 0.62), CHEST_Y[seat], Math.sin(th) * (PK_B + 0.55));
  }

  /** Where the monster sits (table-local x, z): the victims look at him and fall away from him. */
  private shooterXZ(out: { x: number; z: number }): void {
    const th = -Math.PI / 2 + ((SEAT_CHAIR[TILT_SEAT] + 1) * Math.PI * 2) / 10;
    out.x = Math.cos(th) * (PK_A + 0.62);
    out.z = Math.sin(th) * (PK_B + 0.55);
  }
  private readonly shooterAt = { x: 0, z: 0 };

  /** BANG: the victim is hit (called by the monster's gun, or by the scene's own clock a moment later). */
  private fireVictim(): void {
    const k = this.kill;
    if (!k || k.fired) return;
    k.fired = true;
    if (k.blocked) {
      k.reacted = true;
      this.cb.onArmorHit?.();
      return;
    }
    if (!k.reacted) {
      k.reacted = true;
      this.shooterXZ(this.shooterAt);
      this.deaths.aim(k.victim, this.shooterAt.x, this.shooterAt.z);
    }
    this.deaths.fire(k.victim);
  }

  /** Per frame, on the scene's own clock: reaction when the gun comes up, the hit when it fires. */
  private stepKill(dt: number): void {
    const tilt = this.tilt;
    if (tilt) {
      this.pokerView?.setArmBusy('tilt', tilt.shooting);
      tilt.update(dt, this.time);
      // the busted monster has left his chair: no more steam out of an empty seat
      if (this.tiltOut && !this.tiltCalmed && this.deaths.gone(TILT_SEAT)) {
        this.tiltCalmed = true;
        tilt.reset();
      }
    }
    const k = this.kill;
    if (k) {
      k.t += dt * 1000;
      if (!k.reacted && !k.blocked && k.t >= KILL_TIMELINE.aim) {
        k.reacted = true;
        this.shooterXZ(this.shooterAt);
        this.deaths.aim(k.victim, this.shooterAt.x, this.shooterAt.z);
      }
      // the monster's gun fires it; without a gun (no model) or a gun that never says so, our own clock does
      const gunFires = !!tilt && tilt.ready && !tilt.isBerserk && 'onFire' in tilt;
      if (!k.fired && k.t >= KILL_TIMELINE.fire + (gunFires ? 400 : 0)) this.fireVictim();
      if (k.t >= KILL_MS + 200) this.kill = null; // over: the body stays on the carpet
    }
    this.deaths.update(dt);
  }

  /** Ends a running kill sequence on the spot (the player stood up / respawned): everything resets in the callers. */
  private endKill(): void {
    this.kill = null;
    this.humanDying = false;
    if (this.tilt && 'onFire' in this.tilt) this.tilt.onFire = null;
  }

  /** The darkness and the vignette of the human's death, from the death system's clip. */
  private stepDeathFx(): void {
    const vig = this.deaths.vignette();
    const fade = this.deaths.fadeOut();
    this.setDeathFx(vig, fade);
  }

  private setDeathFx(vig: number, fade: number): void {
    if (Math.abs(fade - this.deathFadeLast) > 0.002 || (fade === 0 && this.deathFadeLast !== 0)) {
      this.deathFadeLast = fade;
      const k = 1 - fade;
      this.renderer.toneMappingExposure = fade <= 0 ? 1 : Math.max(0, k * k);
    }
    const q = Math.round(vig * 50) / 50;
    if (q !== this.deathFxLast) {
      this.deathFxLast = q;
      this.cb.onDeathFx?.(q);
    }
  }

  /** World position of the seat the Tilt Monster is currently angriest at, for his eyes (null = nobody / dead / himself). */
  private tiltTargetWorld(s: PokerSnapshot): THREE.Vector3 | null {
    let seat = s.tiltTarget;
    const table = this.pokerTable;
    if (s.tiltBerserk) {
      // heads-up: he glares at the one opponent who is left
      seat = null;
      for (const st of s.seats) if (st.seat !== TILT_SEAT && !st.out) seat = st.seat;
    }
    if (!seat || seat === TILT_SEAT || !table) return null;
    for (const st of s.seats) if (st.seat === seat && (st.dead || st.out)) return null;
    this.victimChest(seat, this.tiltAim);
    this.tiltAim.x += table.position.x;
    this.tiltAim.z += table.position.z;
    if (seat === 'player') {
      this.tiltAim.set(this.pokerSeat.x, POKER_EYE_Y, this.pokerSeat.z + POKER_EYE_BACK);
    }
    return this.tiltAim;
  }

  /** The wallet changed: at VIP_CHIPS or more the bodyguard lets the player up to the VIP lounge. */
  setChips(chips: number): void {
    this.chips = chips;
    const on = chips >= VIP_CHIPS;
    if (on === this.vipUnlocked) return;
    this.vipUnlocked = on;
    this.applyVipAccess();
  }

  private applyVipAccess(): void {
    const on = this.vipUnlocked;
    if (this.vipGate) {
      const i = this.colliders.indexOf(this.vipGate);
      if (on && i >= 0) this.colliders.splice(i, 1);
      if (!on && i < 0) this.colliders.push(this.vipGate);
    }
    if (this.vipRopeShut) this.vipRopeShut.visible = !on;
    if (this.vipRopeOpen) this.vipRopeOpen.visible = on;
    this.paintVipSign?.(on);
  }

  /** Dims the casino and brings up the lounge's own lights while the player is upstairs. */
  private stepVip(dt: number): void {
    const lounge = this.vipLounge;
    if (!lounge) return;
    const f = this.floorY;
    const up = clamp((f - 1.0) / 1.28, 0, 1);
    const inside = f > 1 ? clamp((-20.4 - this.pos.z) / 1.4, 0, 1) : 0;
    const targetMain = THREE.MathUtils.lerp(1 - 0.35 * up, 0.035, inside);
    const targetGlow = 0.12 + 0.88 * clamp((f - 0.6) / 1.5, 0, 1);
    const k = 1 - Math.exp(-5 * dt);
    this.mainScale += (targetMain - this.mainScale) * k;
    this.loungeGlow += (targetGlow - this.loungeGlow) * k;
    if (Math.abs(this.mainScale - this.mainApplied) > 0.003) {
      this.mainApplied = this.mainScale;
      this.scene.traverse((o) => {
        const light = o as THREE.Light;
        if (!light.isLight || light.userData['lounge']) return;
        if (light.userData['baseI'] === undefined) light.userData['baseI'] = light.intensity / this.mainApplied;
        light.intensity = (light.userData['baseI'] as number) * this.mainApplied;
      });
    }
    lounge.setGlow(this.loungeGlow);
    // deep inside the lounge the casino cannot be seen (and is almost black anyway), so it is not drawn at all
    this.setCasinoDeep(f > 1 && this.pos.z < (this.casinoHidden ? -22.5 : -23.5));
    // the lounge is only drawn once the player is part-way up the stairs, i.e. close to its door
    const near = f > 0.9;
    lounge.root.visible = near;
    if (near) lounge.update(dt, this.time);
    // the bodyguard steps aside for a high roller
    if (this.guardGroup) {
      const target = this.vipUnlocked ? this.guardAsideX : this.guardX;
      this.guardGroup.position.x += (target - this.guardGroup.position.x) * (1 - Math.exp(-2.4 * dt));
    }
  }

  /**
   * Deep inside the lounge the casino (its objects and its lights) is switched off, so the lounge is drawn with only
   * its own lights. Both light configurations are compiled up front, so switching never stalls.
   */
  private setCasinoDeep(deep: boolean): void {
    const lounge = this.vipLounge;
    if (!lounge || deep === this.casinoHidden) return;
    this.casinoHidden = deep;
    if (deep) {
      for (const ch of this.scene.children) {
        if (ch === lounge.root || !ch.visible || (ch as THREE.Light).isLight || (ch as THREE.Camera).isCamera) continue;
        ch.visible = false;
        this.hiddenKids.push(ch);
      }
      this.scene.traverse((o) => {
        const light = o as THREE.Light;
        if (light.isLight && !light.userData['lounge'] && light.visible) {
          light.visible = false;
          this.hiddenLights.push(light);
        }
      });
    } else {
      for (const ch of this.hiddenKids) ch.visible = true;
      for (const light of this.hiddenLights) light.visible = true;
      this.hiddenKids = [];
      this.hiddenLights = [];
    }
  }

  private buildVipLounge(): void {
    const at = VIP_LOUNGE_AT;
    const lounge = new VipLounge(at.x, at.z, at.y, this.renderer.capabilities.getMaxAnisotropy());
    lounge.build();
    lounge.setGlow(this.loungeGlow);
    this.scene.add(lounge.root);
    for (const c of lounge.colliders) this.colliders.push({ ...c, only: 'up' });
    this.vipLounge = lounge;
    // compile the lounge's shaders and upload its textures now rather than the first time the player walks in
    lounge.prewarm(this.renderer);
    this.renderer.compile(this.scene, this.camera);
    this.setCasinoDeep(true);
    this.renderer.compile(this.scene, this.camera);
    this.setCasinoDeep(false);
  }

  dispose(): void {
    this.disposed = true;
    cancelAnimationFrame(this.raf);
    this.canvas.removeEventListener('pointerdown', this.onPointerDown);
    window.removeEventListener('pointermove', this.onPointerMove);
    window.removeEventListener('pointerup', this.onPointerUp);
    window.removeEventListener('pointercancel', this.onPointerUp);
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keyup', this.onKeyUp);
    window.removeEventListener('blur', this.onBlur);
    document.removeEventListener('mousemove', this.onMouseMove);
    document.removeEventListener('pointerlockchange', this.onLockChange);
    if (document.pointerLockElement === this.canvas) document.exitPointerLock();
    this.gameToken++;
    this.game?.dispose();
    this.game = null;
    this.pokerView?.dispose();
    this.pokerClock?.dispose();
    this.tilt?.dispose();
    this.allan?.dispose();
    this.vipLounge?.dispose();
    this.scene.traverse((obj) => {
      if (obj instanceof THREE.Mesh) obj.geometry.dispose();
    });
    this.owned.forEach((o) => o.dispose());
    this.renderer.dispose();
  }

  /* ---------------------------------------------------------------------- */
  /*  Input                                                                 */
  /* ---------------------------------------------------------------------- */

  private readonly onKeyDown = (e: KeyboardEvent): void => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    // typing in a HUD field (buy-in, raise amount) must neither walk nor be swallowed
    if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
    if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(e.code)) e.preventDefault();
    this.keys.add(e.code);
  };

  private readonly onKeyUp = (e: KeyboardEvent): void => {
    this.keys.delete(e.code);
  };

  private readonly onBlur = (): void => {
    this.keys.clear();
    this.touches.clear();
    this.touchMove.set(0, 0);
    this.dragging = false;
  };

  /** Set while the game itself is letting go of the mouse, so that is not mistaken for the Escape key. */
  private releasingLock = false;

  private readonly onLockChange = (): void => {
    this.locked = document.pointerLockElement === this.canvas;
    const byGame = !this.locked && this.releasingLock;
    this.releasingLock = false;
    this.cb.onLock(this.locked, byGame);
  };

  private readonly onMouseMove = (e: MouseEvent): void => {
    if (!this.locked || this.sit || this.seated || this.humanDying) return;
    this.yaw -= e.movementX * 0.0022;
    this.pitch = clamp(this.pitch - e.movementY * 0.0022, -1.2, 1.2);
  };

  private readonly onPointerDown = (e: PointerEvent): void => {
    if (this.sit) return;
    if (e.pointerType === 'touch') {
      this.cb.onTouch?.();
      const rect = this.canvas.getBoundingClientRect();
      const role = this.seated || e.clientX - rect.left >= rect.width / 2 ? 'look' : 'move';
      this.touches.set(e.pointerId, { role, x: e.clientX, y: e.clientY });
      return;
    }
    this.dragging = true;
    this.lastX = e.clientX;
    this.lastY = e.clientY;
    // seated, the pointer stays free so the HUD buttons remain clickable; dragging still looks around
    if (this.seated) return;
    try {
      const request = this.canvas.requestPointerLock() as unknown;
      if (request instanceof Promise) request.catch(() => undefined);
    } catch {
      // pointer lock is not available here; dragging still turns the view
    }
  };

  private readonly onPointerMove = (e: PointerEvent): void => {
    if (this.sit || this.humanDying) return;
    if (e.pointerType === 'touch') {
      const t = this.touches.get(e.pointerId);
      if (!t) return;
      if (t.role === 'move') {
        this.touchMove.set(clamp((e.clientX - t.x) / 60, -1, 1), clamp((e.clientY - t.y) / 60, -1, 1));
      } else {
        this.yaw -= (e.clientX - t.x) * 0.005;
        this.pitch = clamp(this.pitch - (e.clientY - t.y) * 0.005, -1.2, 1.2);
        t.x = e.clientX;
        t.y = e.clientY;
      }
      return;
    }
    if (this.dragging && !this.locked) {
      this.yaw -= (e.clientX - this.lastX) * 0.004;
      this.pitch = clamp(this.pitch - (e.clientY - this.lastY) * 0.004, -1.2, 1.2);
      this.lastX = e.clientX;
      this.lastY = e.clientY;
    }
  };

  private readonly onPointerUp = (e: PointerEvent): void => {
    if (e.pointerType === 'touch') {
      const t = this.touches.get(e.pointerId);
      if (t?.role === 'move') this.touchMove.set(0, 0);
      this.touches.delete(e.pointerId);
      return;
    }
    this.dragging = false;
  };

  /* ---------------------------------------------------------------------- */
  /*  Loop                                                                  */
  /* ---------------------------------------------------------------------- */

  private readonly animate = (): void => {
    if (this.disposed) return;
    this.raf = requestAnimationFrame(this.animate);
    if (this.paused) return;
    const dt = Math.min(this.clock.getDelta(), 0.05);
    this.time += dt;
    // while a folded hand is fast-forwarded, the table (cards, chips, gestures, bubbles) plays at speed too
    const tableDt = this.skipping ? dt * SKIP_VIEW_SPEED : dt;
    // before the deaths: when Allan's death / exit starts this frame, its pose wins
    this.allan?.update(tableDt, this.deaths.busy('allan'));
    this.stepKill(dt);
    this.stepPlayer(dt);
    this.deaths.applyCamera(this.camera);
    this.stepDeathFx();
    this.stepDealer(dt);
    this.stepProps();
    // his own hands keep their pace while a folded hand is fast-forwarded: you want to see the cards fly
    this.pokerView?.update(tableDt, this.skipping ? dt * 1.4 : dt);
    const seen = this.seated && this.pokerView?.cardsSeen(this.camera) === true;
    if (seen !== this.cardsSeen) {
      this.cardsSeen = seen;
      this.cb.poker?.cardsInHand?.(seen);
    }
    this.pokerClock?.update(dt);
    this.stepVip(dt);
    this.renderer.render(this.scene, this.camera);
  };

  private stepPlayer(dt: number): void {
    if (this.sit) {
      this.sit.t = Math.min(1, this.sit.t + dt / 1.1);
      const e = easeInOut(this.sit.t);
      this.pos.lerpVectors(this.sit.from, this.sit.to, e);
      this.yaw = THREE.MathUtils.lerp(this.sit.yaw, this.sit.yawTo, e);
      this.pitch = THREE.MathUtils.lerp(this.sit.pitch, this.sit.pitchTo, e);
      if (this.sit.t >= 1) {
        const done = this.sit.done;
        this.sit.done = () => undefined;
        done();
      }
    } else if (this.seated) {
      // seated at the poker table: the camera stays in the chair and only the view can turn
      this.pos.set(this.pokerSeat.x, POKER_EYE_Y, this.pokerSeat.z + POKER_EYE_BACK);
      this.yaw = clamp(this.yaw, -1.3, 1.3);
      this.pitch = clamp(this.pitch, -1.0, 0.35);
      this.bobPhase *= 0.9;
    } else {
      this.movePlayer(dt);
      // climb the stairs: the eye follows the floor under the feet
      const ground = this.groundAt(this.pos.x, this.pos.z);
      this.floorY += (ground - this.floorY) * (1 - Math.exp(-14 * dt));
      if (Math.abs(ground - this.floorY) < 0.002) this.floorY = ground;
      this.pos.y = EYE_HEIGHT + this.floorY;
      this.updatePrompt();
    }
    this.camera.position.copy(this.pos);
    this.camera.position.y += Math.sin(this.bobPhase) * 0.022;
    // the seated zoom eases in when he sits down at the poker table and out when he stands up
    const zoomTo = this.seated ? POKER_ZOOM : 1;
    if (Math.abs(zoomTo - this.zoom) > 0.0005) {
      this.zoom += (zoomTo - this.zoom) * (1 - Math.exp(-4 * dt));
      if (Math.abs(zoomTo - this.zoom) <= 0.0005) this.zoom = zoomTo;
      this.camera.fov = this.baseFov * this.zoom;
      this.camera.updateProjectionMatrix();
    }
    this.camera.rotation.set(this.pitch, this.yaw, 0, 'YXZ');
  }

  private movePlayer(dt: number): void {
    const k = this.keys;
    let forward =
      (k.has('KeyW') || k.has('ArrowUp') ? 1 : 0) - (k.has('KeyS') || k.has('ArrowDown') ? 1 : 0) - this.touchMove.y;
    let right = (k.has('KeyD') ? 1 : 0) - (k.has('KeyA') ? 1 : 0) + this.touchMove.x;
    this.yaw += ((k.has('ArrowLeft') ? 1 : 0) - (k.has('ArrowRight') ? 1 : 0)) * 1.8 * dt;

    const len = Math.hypot(forward, right);
    if (len > 1) {
      forward /= len;
      right /= len;
    }
    const speed = k.has('ShiftLeft') || k.has('ShiftRight') ? RUN_SPEED : WALK_SPEED;
    const dx = (-Math.sin(this.yaw) * forward + Math.cos(this.yaw) * right) * speed * dt;
    const dz = (-Math.cos(this.yaw) * forward - Math.sin(this.yaw) * right) * speed * dt;
    this.tryMove(dx, 0);
    this.tryMove(0, dz);

    if (len > 0.05) this.bobPhase += speed * dt * 2.4;
    else this.bobPhase *= 0.9;
  }

  private tryMove(dx: number, dz: number): void {
    const tx = this.pos.x + dx;
    const tz = this.pos.z + dz;
    // the casino floor
    const onFloor =
      this.pos.x >= BOUNDS.minX - 0.001 && this.pos.x <= BOUNDS.maxX + 0.001 &&
      this.pos.z >= BOUNDS.minZ - 0.001 && this.pos.z <= BOUNDS.maxZ + 0.001;
    if (onFloor) {
      const nx = clamp(tx, BOUNDS.minX, BOUNDS.maxX);
      const nz = clamp(tz, BOUNDS.minZ, BOUNDS.maxZ);
      if (!this.blocked(nx, nz, 'up', dz < 0)) {
        this.pos.x = nx;
        this.pos.z = nz;
        return;
      }
    }
    // the upper level: the stairs, the balcony, the doorway and the lounge
    if (this.inUpper(tx, tz) && !this.blocked(tx, tz, 'low', dz < 0)) {
      this.pos.x = tx;
      this.pos.z = tz;
    }
  }

  /** True when a circle at (x, z) overlaps any collider except those that only exist on the other level. */
  private blocked(x: number, z: number, skip: 'low' | 'up', northward: boolean): boolean {
    const r2 = PLAYER_RADIUS * PLAYER_RADIUS;
    for (const b of this.colliders) {
      if (b.only === skip) continue;
      // the gate at the foot of the stairs only stops people walking in, never someone coming down
      if (b === this.vipGate && !northward) continue;
      const cx = clamp(x, b.x - b.hx, b.x + b.hx);
      const cz = clamp(z, b.z - b.hz, b.z + b.hz);
      if ((x - cx) ** 2 + (z - cz) ** 2 < r2) return true;
    }
    return false;
  }

  /** Where the player may stand above the casino floor: stairs, balcony, the doorway and the lounge. */
  private inUpper(x: number, z: number): boolean {
    const s = VIP_STAIR;
    if (Math.abs(x - s.x) <= s.w / 2 && z <= s.bottomZ && z >= s.topZ - 0.3) return true;
    if (x >= -16.5 && x <= -7.8 && z >= ROOM.backZ + 0.3 && z <= s.topZ + 0.1) return true; // balcony
    if (Math.abs(x - s.x) <= VIP_DOOR.w / 2 - 0.15 && z >= ROOM.backZ - 0.6 && z <= ROOM.backZ + 0.4) return true; // doorway
    const L = VIP_LOUNGE_AT;
    if (x >= L.x - 13.45 && x <= L.x + 13.45 && z >= L.z - 10.45 && z <= ROOM.backZ - 0.35) return true; // lounge
    // the poker salon behind the lounge's back wall, entered through a portal at lounge-local x = -7
    if (Math.abs(x - (L.x - 7)) <= 1.15 && z <= L.z - 10.3 && z >= L.z - 11.7) return true;
    return x >= L.x - 14.5 && x <= L.x + 0.5 && z >= L.z - 24.5 && z <= L.z - 11.3;
  }

  /** Height of the floor at (x, z): a ramp on the stairs, the lounge level above, the casino floor elsewhere. */
  private groundAt(x: number, z: number): number {
    const s = VIP_STAIR;
    if (Math.abs(x - s.x) <= s.w / 2 + 0.05 && z <= s.bottomZ + s.run / 2 && z >= s.topZ) {
      return clamp(((s.bottomZ - z) / s.run + 0.5) * s.rise, 0, s.top);
    }
    return z < s.topZ && this.inUpper(x, z) ? s.top : 0;
  }

  private updatePrompt(): void {
    let text: string | null = null;
    let target: FloorTarget | null = null;
    if (Math.abs(this.pos.x - SEAT_POS.x) < 1.4 && Math.abs(this.pos.z - SEAT_POS.z) < 1.3) {
      text = 'Press E to sit down and play blackjack';
      target = 'blackjack';
    } else if (Math.abs(this.pos.x - FRUIT_POS.x) < 1.4 && Math.abs(this.pos.z - (FRUIT_POS.z + 1.9)) < 0.9) {
      text = 'Press E to play the fruit wheel';
      target = 'fruit';
    } else if (
      this.pokerView &&
      Math.abs(this.pos.x - this.pokerSeat.x) < 1.3 &&
      this.pos.z - this.pokerSeat.z > 0.4 &&
      this.pos.z - this.pokerSeat.z < 2.1
    ) {
      text = 'Press E to sit at the poker table';
      target = 'poker';
    } else if (
      Math.abs(this.pos.x - VIP_STAIR.x) < 2.3 &&
      this.pos.z > VIP_STAIR.bottomZ + 0.1 &&
      this.pos.z < VIP_STAIR.bottomZ + 2.3
    ) {
      text = this.vipUnlocked
        ? 'Welcome, high roller. The VIP lounge is up the stairs'
        : `The bodyguard shakes his head: the VIP lounge needs ${VIP_CHIPS.toLocaleString('en-US')} chips (you have ${Math.floor(this.chips).toLocaleString('en-US')})`;
    }
    this.target = target;
    if (text !== this.prompt) {
      this.prompt = text;
      this.cb.onPrompt(text);
    }
  }

  private stepProps(): void {
    // the idle animations stop for a character who is being shot (the death animation owns his head)
    const pugBusy = this.deaths.busy('pug');
    const foxBusy = this.deaths.busy('fox');
    const fishBusy = this.deaths.busy('fish');
    if (this.pugHead && !pugBusy) {
      this.pugHead.rotation.z = Math.sin(this.time * 0.4) * 0.04;
      this.pugHead.rotation.x = 0.1 + Math.sin(this.time * 0.9) * 0.015;
    }
    if (this.glbHead && !pugBusy) this.glbHead.rotation.z = Math.sin(this.time * 0.4) * 0.04;
    if (this.fishScene) this.fishScene.position.x = fishBusy ? 0 : Math.sin(this.time * 38) * 0.0018;
    if (this.fishHead && !fishBusy) this.fishHead.rotation.z = this.fishHeadZ + Math.sin(this.time * 31) * 0.012;
    if (this.foxHead && !foxBusy) this.foxHead.position.y = this.foxHeadY + Math.sin(this.time * 1.1) * 0.004;
    if (this.pugSmoke !== !pugBusy) {
      this.pugSmoke = !pugBusy;
      for (const p of this.puffs) if (p.smoke) p.s.visible = this.pugSmoke;
    }
    if (this.ember) {
      const glow = 0.8 + 0.2 * Math.sin(this.time * 2.2);
      this.ember.scale.setScalar(glow);
    }
    for (const p of this.puffs) {
      const t = (this.time * p.rate + p.phase) % 1;
      p.s.position.set(
        p.base.x + Math.sin(this.time * 0.8 + p.phase * 9) * p.drift * t,
        p.base.y + t * p.rise,
        p.base.z + Math.cos(this.time * 0.6 + p.phase * 7) * p.drift * 0.6 * t,
      );
      p.s.scale.setScalar(p.size * (0.5 + t * 2.2));
      (p.s.material as THREE.SpriteMaterial).opacity = Math.min(t * 6, 1) * (1 - t) * p.max;
    }
    if (this.guardHead && this.guardTorso) {
      // slow breathing and a watchful scan of the room
      this.guardTorso.scale.y = 1 + Math.sin(this.time * 1.5) * 0.012;
      this.guardHead.rotation.y = Math.sin(this.time * 0.35) * 0.5;
    }
    this.slotScreens.forEach((m, i) => {
      m.emissiveIntensity = 0.8 + 0.2 * Math.sin(this.time * 3 + i * 1.7);
    });
    if (this.roulette) this.roulette.rotation.y += 0.012;
    if (this.fruit) {
      this.fruit.wheel.rotation.z = -this.time * 0.25;
      this.fruit.update(this.time, 'idle');
    }
  }

  /* ---------------------------------------------------------------------- */
  /*  Dealer                                                                */
  /* ---------------------------------------------------------------------- */

  private stepDealer(dt: number): void {
    const breathe = Math.sin(this.time * 1.7);
    this.torso.scale.y = 1 + breathe * 0.008;

    // the dealer greets you once, when you come close
    const dist = Math.hypot(this.pos.x - DEALER_POS.x, this.pos.z - DEALER_POS.z);
    if (dist < 7 && !this.waved) {
      this.waved = true;
      this.waveLeft = 2.4;
    }
    this.waveLeft = Math.max(0, this.waveLeft - dt);

    // look at the player
    const headWorld = v3(DEALER_POS.x, 1.68, DEALER_POS.z);
    const dx = this.camera.position.x - headWorld.x;
    const dy = this.camera.position.y - headWorld.y;
    const dz = this.camera.position.z - headWorld.z;
    const yaw = clamp(Math.atan2(dx, dz), -1, 1);
    const pitch = clamp(Math.atan2(-dy, Math.hypot(dx, dz)), -0.4, 0.5);
    const k = Math.min(1, dt * 5);
    this.head.rotation.y += (yaw - this.head.rotation.y) * k;
    this.head.rotation.x += (pitch - this.head.rotation.x) * k;

    this.blinkIn -= dt;
    if (this.blinkIn <= 0) {
      this.blinkLeft = 0.12;
      this.blinkIn = 2.5 + Math.random() * 3;
    }
    this.blinkLeft = Math.max(0, this.blinkLeft - dt);
    this.eyes.forEach((e) => (e.scale.y = this.blinkLeft > 0 ? 0.1 : 1));

    // arms: hands rest on the felt; one waves when greeting
    const { left, right } = this.arms;
    const sway = Math.sin(this.time * 0.9);
    left.target.set(left.rest.x + sway * 0.03, left.rest.y, left.rest.z + Math.cos(this.time * 0.9) * 0.02);
    if (this.waveLeft > 0) {
      right.target.set(right.rest.x - 0.12 + Math.sin(this.time * 9) * 0.07, 1.62, right.rest.z - 0.1);
    } else {
      right.target.set(right.rest.x - sway * 0.03, right.rest.y, right.rest.z - Math.cos(this.time * 0.9) * 0.02);
    }
    this.solveArm(left);
    this.solveArm(right);
  }

  private solveArm(arm: Arm): void {
    const s = arm.shoulder;
    const toTarget = arm.target.clone().sub(s);
    const dist = toTarget.length() || 1;
    const dir = toTarget.clone().divideScalar(dist);
    const reach = clamp(dist, Math.abs(UPPER_ARM - FORE_ARM) + 0.02, (UPPER_ARM + FORE_ARM) * 0.999);
    const hand = s.clone().addScaledVector(dir, reach);

    const a = (UPPER_ARM * UPPER_ARM - FORE_ARM * FORE_ARM + reach * reach) / (2 * reach);
    const h = Math.sqrt(Math.max(UPPER_ARM * UPPER_ARM - a * a, 0));
    const pole = arm.pole.clone();
    pole.addScaledVector(dir, -pole.dot(dir));
    if (pole.lengthSq() < 1e-6) pole.set(0, -1, 0);
    pole.normalize();
    const elbow = s.clone().addScaledVector(dir, a).addScaledVector(pole, h);

    this.placeLimb(arm.upper, s, elbow);
    this.placeLimb(arm.fore, elbow, hand);
    arm.hand.position.copy(hand);
  }

  private placeLimb(mesh: THREE.Mesh, from: THREE.Vector3, to: THREE.Vector3): void {
    const dir = to.clone().sub(from);
    const len = dir.length() || 0.001;
    mesh.position.copy(from).addScaledVector(dir, 0.5);
    mesh.scale.set(1, len, 1);
    mesh.quaternion.setFromUnitVectors(v3(0, 1, 0), dir.divideScalar(len));
  }

  private buildDealer(): void {
    const model = createDealer((o) => this.own(o));
    const skin = model.skin;
    const shirt = model.shirt;
    const body = model.root;
    body.position.copy(DEALER_POS);
    this.scene.add(body);
    this.torso = model.torso;
    this.head = model.head;
    this.eyes = model.eyes;

    const makeArm = (side: 1 | -1): Arm => {
      const limb = (radius: number) => this.add(new THREE.CylinderGeometry(radius, radius, 1, 14), shirt);
      this.add(new THREE.SphereGeometry(0.062, 14, 10), shirt, body).position.set(side * 0.23, 1.42, 0);
      const rest = v3(side * 0.3, 0.95, -6.78);
      return {
        shoulder: v3(side * 0.23, 1.42, DEALER_POS.z),
        rest,
        pole: v3(side * 0.5, -1, -0.2),
        target: rest.clone(),
        upper: limb(0.045),
        fore: limb(0.038),
        hand: this.add(new THREE.SphereGeometry(0.05, 12, 10), skin),
      };
    };
    this.arms = { left: makeArm(1), right: makeArm(-1) };
    this.colliders.push({ x: DEALER_POS.x, z: DEALER_POS.z, hx: 0.4, hz: 0.3 });
  }

  /* ---------------------------------------------------------------------- */
  /*  Building helpers                                                      */
  /* ---------------------------------------------------------------------- */

  private own<T extends { dispose(): void }>(obj: T): T {
    this.owned.push(obj);
    return obj;
  }

  private std(color: string, roughness = 0.8, metalness = 0): THREE.MeshStandardMaterial {
    return this.own(new THREE.MeshStandardMaterial({ color, roughness, metalness }));
  }

  private add(
    geo: THREE.BufferGeometry,
    mat: THREE.Material | THREE.Material[],
    parent: THREE.Object3D = this.scene,
    shadows = true,
  ): THREE.Mesh {
    const mesh = new THREE.Mesh(geo, mat);
    mesh.castShadow = shadows;
    mesh.receiveShadow = shadows;
    parent.add(mesh);
    return mesh;
  }

  private texture(canvas: HTMLCanvasElement, repeatX = 1, repeatY = 1): THREE.CanvasTexture {
    const tex = this.own(new THREE.CanvasTexture(canvas));
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = this.renderer.capabilities.getMaxAnisotropy();
    if (repeatX !== 1 || repeatY !== 1) {
      tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
      tex.repeat.set(repeatX, repeatY);
    }
    return tex;
  }

  /* ---------------------------------------------------------------------- */
  /*  Room                                                                  */
  /* ---------------------------------------------------------------------- */

  private buildRoom(): void {
    const width = ROOM.halfW * 2;
    const depth = ROOM.frontZ - ROOM.backZ;
    const midZ = (ROOM.frontZ + ROOM.backZ) / 2;

    // carpet: 2 m tile with a gold lattice
    const [carpet, c] = makeCanvas(512, 512);
    c.fillStyle = '#5a1f26';
    c.fillRect(0, 0, 512, 512);
    c.strokeStyle = 'rgba(210,169,79,0.3)';
    c.lineWidth = 4;
    c.beginPath();
    c.moveTo(256, 20);
    c.lineTo(492, 256);
    c.lineTo(256, 492);
    c.lineTo(20, 256);
    c.closePath();
    c.stroke();
    c.beginPath();
    c.arc(256, 256, 46, 0, Math.PI * 2);
    c.stroke();
    c.fillStyle = 'rgba(210,169,79,0.22)';
    for (const [x, y] of [[0, 0], [512, 0], [0, 512], [512, 512]]) {
      c.beginPath();
      c.arc(x, y, 34, 0, Math.PI * 2);
      c.fill();
    }
    const floor = this.add(
      new THREE.PlaneGeometry(width, depth),
      this.own(new THREE.MeshStandardMaterial({ map: this.texture(carpet, width / 2, depth / 2), roughness: 1 })),
      this.scene,
      false,
    );
    floor.receiveShadow = true;
    floor.rotation.x = -Math.PI / 2;
    floor.position.set(0, 0, midZ);

    // walls: wallpaper above, wood panelling below
    const [wall, w] = makeCanvas(512, 1024);
    w.fillStyle = '#6e2230';
    w.fillRect(0, 0, 512, 1024);
    w.fillStyle = 'rgba(210,169,79,0.16)';
    for (let y = 40; y < 600; y += 110) {
      for (let x = 70; x < 512; x += 170) {
        w.beginPath();
        w.moveTo(x, y - 34);
        w.quadraticCurveTo(x + 24, y, x, y + 34);
        w.quadraticCurveTo(x - 24, y, x, y - 34);
        w.fill();
      }
    }
    w.fillStyle = '#35201a';
    w.fillRect(0, 640, 512, 384);
    w.strokeStyle = 'rgba(0,0,0,0.35)';
    w.lineWidth = 6;
    w.strokeRect(24, 680, 464, 310);
    w.fillStyle = '#d2a94f';
    w.fillRect(0, 628, 512, 14);
    const wallMat = (repeat: number) =>
      this.own(new THREE.MeshStandardMaterial({ map: this.texture(wall, repeat, 1), roughness: 0.9 }));
    const wallAt = (len: number, x: number, z: number, rotY: number) => {
      const m = this.add(new THREE.PlaneGeometry(len, ROOM.height), wallMat(len / 2), this.scene, false);
      m.position.set(x, ROOM.height / 2, z);
      m.rotation.y = rotY;
    };
    // the back wall has an opening for the VIP lounge, above the top of the stairs
    {
      const backTex = this.texture(wall, 2, 1);
      backTex.repeat.set(1, 1); // repeat is baked into the UVs below, so the pieces line up
      const backMat = this.own(new THREE.MeshStandardMaterial({ map: backTex, roughness: 0.9 }));
      const doorL = VIP_STAIR.x - VIP_DOOR.w / 2;
      const doorR = VIP_STAIR.x + VIP_DOOR.w / 2;
      const doorTop = VIP_STAIR.top + VIP_DOOR.h;
      const piece = (xa: number, xb: number, ya: number, yb: number) => {
        const geo = this.own(new THREE.PlaneGeometry(xb - xa, yb - ya));
        const uv = geo.getAttribute('uv');
        for (let i = 0; i < uv.count; i++) {
          uv.setXY(i, (xa + ROOM.halfW + uv.getX(i) * (xb - xa)) / 2, (ya + uv.getY(i) * (yb - ya)) / ROOM.height);
        }
        const m = this.add(geo, backMat, this.scene, false);
        m.position.set((xa + xb) / 2, (ya + yb) / 2, ROOM.backZ);
      };
      piece(-ROOM.halfW, doorL, 0, ROOM.height);
      piece(doorR, ROOM.halfW, 0, ROOM.height);
      piece(doorL, doorR, 0, VIP_STAIR.top);
      piece(doorL, doorR, doorTop, ROOM.height);
    }
    wallAt(width, 0, ROOM.frontZ, Math.PI);
    wallAt(depth, -ROOM.halfW, midZ, Math.PI / 2);
    wallAt(depth, ROOM.halfW, midZ, -Math.PI / 2);

    // coffered ceiling with recessed lights
    const [ceil, cg] = makeCanvas(256, 256);
    cg.fillStyle = '#1d0f10';
    cg.fillRect(0, 0, 256, 256);
    cg.strokeStyle = 'rgba(210,169,79,0.35)';
    cg.lineWidth = 6;
    cg.strokeRect(10, 10, 236, 236);
    const ceiling = this.add(
      new THREE.PlaneGeometry(width, depth),
      this.own(new THREE.MeshStandardMaterial({ map: this.texture(ceil, width / 3, depth / 3), roughness: 1 })),
      this.scene,
      false,
    );
    ceiling.rotation.x = Math.PI / 2;
    ceiling.position.set(0, ROOM.height, midZ);

    const discGeo = this.own(new THREE.CircleGeometry(0.2, 20));
    discGeo.rotateX(Math.PI / 2);
    const discs = new THREE.InstancedMesh(
      discGeo,
      this.own(new THREE.MeshBasicMaterial({ color: '#ffe3b0' })),
      15 * 11,
    );
    const m4 = new THREE.Matrix4();
    let n = 0;
    for (let x = -14; x <= 14; x += 2) {
      for (let z = -18; z <= 9; z += 3) {
        m4.setPosition(x, ROOM.height - 0.01, z);
        discs.setMatrixAt(n++, m4);
      }
    }
    this.scene.add(discs);

    // brass cornice and skirting
    const brass = this.std('#d2a94f', 0.35, 0.8);
    const strip = (len: number, x: number, z: number, rotY: number, y: number, h: number) => {
      const m = this.add(new THREE.BoxGeometry(len, h, 0.1), brass, this.scene, false);
      m.position.set(x, y, z);
      m.rotation.y = rotY;
    };
    for (const y of [ROOM.height - 0.08]) {
      strip(width, 0, ROOM.backZ + 0.05, 0, y, 0.16);
      strip(width, 0, ROOM.frontZ - 0.05, 0, y, 0.16);
      strip(depth, -ROOM.halfW + 0.05, midZ, Math.PI / 2, y, 0.16);
      strip(depth, ROOM.halfW - 0.05, midZ, Math.PI / 2, y, 0.16);
    }

    // double doors on the front wall
    const door = this.std('#2a1a14', 0.6);
    for (const side of [-1, 1]) {
      const leaf = this.add(new THREE.BoxGeometry(0.95, 2.5, 0.08), door, this.scene, false);
      leaf.position.set(side * 0.5, 1.25, ROOM.frontZ - 0.06);
      const handle = this.add(new THREE.CylinderGeometry(0.02, 0.02, 0.4, 8), brass, this.scene, false);
      handle.position.set(side * 0.12, 1.15, ROOM.frontZ - 0.14);
    }
    this.add(new THREE.BoxGeometry(2.2, 0.12, 0.12), brass, this.scene, false).position.set(0, 2.56, ROOM.frontZ - 0.06);
  }

  private buildLights(): void {
    this.scene.add(new THREE.HemisphereLight('#ffe2bd', '#3a1a1e', 1.7));

    const spot = new THREE.SpotLight('#fff0d4', 110, 0, 0.75, 0.6, 2);
    spot.position.set(0, 4.2, -5.2);
    spot.target.position.set(0, 0.9, -6);
    spot.castShadow = true;
    spot.shadow.mapSize.set(1024, 1024);
    spot.shadow.bias = -0.0005;
    this.scene.add(spot, spot.target);

    const warm = '#ffd9a0';
    const spots: Array<[number, number, number, number]> = [
      [-6, 3.6, -1, 70],
      [6, 3.6, -1, 70],
      [0, 3.6, 3.5, 70],
      [-6, 3.4, -9.5, 60],
      [6, 3.4, -9.5, 60],
      [-12, 3.6, 3, 55],
      [12, 3.6, 3, 55],
      [10, 3.6, -14, 55],
      [-10, 3.6, -9, 45],
    ];
    for (const [x, y, z, power] of spots) {
      const light = new THREE.PointLight(warm, power, 0, 2);
      light.position.set(x, y, z);
      this.scene.add(light);
    }

    // chandeliers
    const brass = this.std('#d2a94f', 0.35, 0.8);
    const glow = this.own(new THREE.MeshBasicMaterial({ color: '#ffe6b8' }));
    const bulbGeo = this.own(new THREE.SphereGeometry(0.06, 10, 8));
    for (const z of [0.5, -9.5, -16, 7]) {
      const group = new THREE.Group();
      group.position.set(0, 3.7, z);
      this.scene.add(group);
      this.add(new THREE.CylinderGeometry(0.01, 0.01, 0.9, 6), brass, group, false).position.y = 0.65;
      const ring = this.add(new THREE.TorusGeometry(0.5, 0.025, 8, 32), brass, group, false);
      ring.rotation.x = Math.PI / 2;
      for (let i = 0; i < 10; i++) {
        const a = (i / 10) * Math.PI * 2;
        const bulb = new THREE.Mesh(bulbGeo, glow);
        bulb.position.set(Math.cos(a) * 0.5, 0.08, Math.sin(a) * 0.5);
        group.add(bulb);
      }
    }
  }

  private buildSigns(): void {
    // neon on the back wall
    const [neon, g] = makeCanvas(1024, 256);
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.font = '700 170px Georgia, serif';
    g.shadowColor = '#ff4f7a';
    g.shadowBlur = 40;
    g.fillStyle = '#ffd6e0';
    g.fillText('CASINO', 512, 135);
    g.shadowBlur = 16;
    g.fillText('CASINO', 512, 135);
    const sign = this.add(
      new THREE.PlaneGeometry(5, 1.25),
      this.own(new THREE.MeshBasicMaterial({ map: this.texture(neon), transparent: true })),
      this.scene,
      false,
    );
    sign.position.set(0, 3.8, ROOM.backZ + 0.04);

    // sign hanging over the blackjack table
    const [hang, h] = makeCanvas(768, 192);
    h.fillStyle = '#16191a';
    h.fillRect(0, 0, 768, 192);
    h.strokeStyle = '#d2a94f';
    h.lineWidth = 10;
    h.strokeRect(12, 12, 744, 168);
    h.fillStyle = '#d2a94f';
    h.textAlign = 'center';
    h.textBaseline = 'middle';
    h.font = '700 92px Georgia, serif';
    h.fillText('BLACKJACK', 384, 82);
    h.fillStyle = '#faf6ec';
    h.font = '400 38px Georgia, serif';
    h.fillText('pays 3 to 2', 384, 146);
    const hanging = this.add(
      new THREE.PlaneGeometry(1.8, 0.45),
      this.own(new THREE.MeshBasicMaterial({ map: this.texture(hang), side: THREE.DoubleSide })),
      this.scene,
      false,
    );
    hanging.position.set(0, 2.6, -6);
    const brass = this.std('#d2a94f', 0.35, 0.8);
    for (const side of [-1, 1]) {
      this.add(new THREE.CylinderGeometry(0.008, 0.008, 1.8, 6), brass, this.scene, false).position.set(side * 0.85, 3.7, -6);
    }
  }

  /* ---------------------------------------------------------------------- */
  /*  Slot machines                                                         */
  /* ---------------------------------------------------------------------- */

  private buildSlots(): void {
    const symbols = ['7', 'BAR', '♦', '♠', '♥', '★'];
    const titles = ['LUCKY SEVENS', 'GOLD RUSH', 'DIAMOND JACKPOT', 'ROYAL FLUSH', 'HIGH ROLLER', 'WILD STARS'];
    const colors = ['#d2a94f', '#7fd0ff', '#ff6b8a', '#9be28b', '#ffb347', '#c9a0ff'];
    const screens: THREE.MeshStandardMaterial[] = titles.map((title, i) => {
      const [canvas, g] = makeCanvas(256, 192);
      g.fillStyle = '#0b0b12';
      g.fillRect(0, 0, 256, 192);
      g.fillStyle = colors[i];
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.font = '700 26px Georgia, serif';
      g.fillText(title, 128, 28);
      for (let r = 0; r < 3; r++) {
        g.fillStyle = '#faf6ec';
        g.fillRect(24 + r * 76, 58, 68, 90);
        g.fillStyle = r === 1 || symbols[(i + r) % 6] === '♦' || symbols[(i + r) % 6] === '♥' ? '#a31526' : '#16191a';
        g.font = '700 44px Georgia, serif';
        g.fillText(symbols[(i * 2 + r * 3) % symbols.length], 58 + r * 76, 104);
      }
      const tex = this.texture(canvas);
      const mat = this.own(
        new THREE.MeshStandardMaterial({ map: tex, emissive: '#ffffff', emissiveMap: tex, emissiveIntensity: 0.9, roughness: 0.4 }),
      );
      this.slotScreens.push(mat);
      return mat;
    });

    const bodies = ['#5a1220', '#1f3b63', '#232a26', '#5b2a7a'].map((c) => this.std(c, 0.45, 0.2));
    const brass = this.std('#d2a94f', 0.3, 0.8);
    const dark = this.std('#16191a', 0.6);
    const seat = this.std('#7a1d2e', 0.7);
    const redBtn = this.own(new THREE.MeshStandardMaterial({ color: '#d63a3a', emissive: '#d63a3a', emissiveIntensity: 0.5 }));
    const lampMats = colors.map((c) => this.own(new THREE.MeshBasicMaterial({ color: c })));

    const bodyGeo = this.own(new THREE.BoxGeometry(0.78, 1.75, 0.6));
    const capGeo = this.own(new THREE.BoxGeometry(0.82, 0.2, 0.64));
    const screenGeo = this.own(new THREE.PlaneGeometry(0.56, 0.42));
    const deckGeo = this.own(new THREE.BoxGeometry(0.78, 0.08, 0.36));
    const btnGeo = this.own(new THREE.CylinderGeometry(0.035, 0.035, 0.03, 12));
    const lampGeo = this.own(new THREE.BoxGeometry(0.5, 0.1, 0.08));
    const stoolGeo = this.own(new THREE.CylinderGeometry(0.17, 0.17, 0.08, 16));
    const stemGeo = this.own(new THREE.CylinderGeometry(0.03, 0.03, 0.42, 8));

    let index = 0;
    for (const side of [-1, 1]) {
      for (let z = -18.6; z <= 9.4; z += 1.3) {
        if (side === 1 && z < -8.8) continue; // that corner is the poker room
        const machine = new THREE.Group();
        machine.position.set(side * 16.5, 0, z);
        machine.rotation.y = side === -1 ? Math.PI / 2 : -Math.PI / 2;
        this.scene.add(machine);

        const bodyMat = bodies[index % bodies.length];
        this.add(bodyGeo, bodyMat, machine, false).position.y = 0.875;
        this.add(capGeo, brass, machine, false).position.y = 1.85;
        const lamp = new THREE.Mesh(lampGeo, lampMats[index % lampMats.length]);
        lamp.position.set(0, 2.0, 0.28);
        machine.add(lamp);
        const screen = new THREE.Mesh(screenGeo, screens[index % screens.length]);
        screen.position.set(0, 1.32, 0.302);
        machine.add(screen);
        const deck = this.add(deckGeo, dark, machine, false);
        deck.position.set(0, 0.92, 0.38);
        deck.rotation.x = -0.25;
        for (let b = -1; b <= 1; b++) {
          const btn = new THREE.Mesh(btnGeo, redBtn);
          btn.position.set(b * 0.16, 0.97, 0.4);
          machine.add(btn);
        }
        this.add(stemGeo, dark, machine, false).position.set(0, 0.21, 0.85);
        this.add(stoolGeo, seat, machine, false).position.set(0, 0.46, 0.85);
        index++;
      }
    }
  }

  /* ---------------------------------------------------------------------- */
  /*  Tables                                                                */
  /* ---------------------------------------------------------------------- */

  private buildRoulette(): void {
    const group = new THREE.Group();
    group.position.set(-6.8, 0, -4.8);
    group.rotation.y = 0.4;
    this.scene.add(group);

    const wood = this.std('#3a2418', 0.5);
    const brass = this.std('#d2a94f', 0.3, 0.8);

    // betting layout
    const [layout, g] = makeCanvas(1024, 420);
    g.fillStyle = '#14513b';
    g.fillRect(0, 0, 1024, 420);
    g.strokeStyle = 'rgba(250,246,236,0.85)';
    g.lineWidth = 4;
    const cellW = 62;
    const cellH = 82;
    const x0 = 200;
    const y0 = 60;
    for (let col = 0; col < 12; col++) {
      for (let row = 0; row < 3; row++) {
        const number = col * 3 + (3 - row);
        const red = [1, 3, 5, 7, 9, 12, 14, 16, 18, 19, 21, 23, 25, 27, 30, 32, 34, 36].includes(number);
        g.fillStyle = red ? '#a31526' : '#16191a';
        g.fillRect(x0 + col * cellW, y0 + row * cellH, cellW, cellH);
        g.strokeRect(x0 + col * cellW, y0 + row * cellH, cellW, cellH);
        g.fillStyle = '#faf6ec';
        g.font = '700 30px Georgia, serif';
        g.textAlign = 'center';
        g.textBaseline = 'middle';
        g.fillText(String(number), x0 + col * cellW + cellW / 2, y0 + row * cellH + cellH / 2);
      }
    }
    g.fillStyle = '#1f7a3f';
    g.fillRect(x0 - 70, y0, 70, cellH * 3);
    g.strokeRect(x0 - 70, y0, 70, cellH * 3);
    g.fillStyle = '#faf6ec';
    g.fillText('0', x0 - 35, y0 + (cellH * 3) / 2);

    this.add(new THREE.BoxGeometry(2.7, 0.8, 1.3), wood, group).position.y = 0.4;
    const felt = this.add(
      new THREE.PlaneGeometry(2.5, 1.02),
      this.own(new THREE.MeshStandardMaterial({ map: this.texture(layout), roughness: 1 })),
      group,
      false,
    );
    felt.rotation.x = -Math.PI / 2;
    felt.position.y = 0.802;
    this.add(new THREE.BoxGeometry(2.8, 0.06, 1.4), brass, group).position.y = 0.78;

    // spinning wheel
    const [wheel, w] = makeCanvas(512, 512);
    w.translate(256, 256);
    for (let i = 0; i < 37; i++) {
      w.fillStyle = i === 0 ? '#1f7a3f' : i % 2 ? '#a31526' : '#16191a';
      w.beginPath();
      w.moveTo(0, 0);
      w.arc(0, 0, 250, (i / 37) * Math.PI * 2, ((i + 1) / 37) * Math.PI * 2);
      w.fill();
    }
    w.fillStyle = '#d2a94f';
    w.beginPath();
    w.arc(0, 0, 150, 0, Math.PI * 2);
    w.fill();
    w.fillStyle = '#3a2418';
    w.beginPath();
    w.arc(0, 0, 120, 0, Math.PI * 2);
    w.fill();
    const wheelMat = this.own(new THREE.MeshStandardMaterial({ map: this.texture(wheel), roughness: 0.4 }));
    const bowl = this.add(new THREE.CylinderGeometry(0.34, 0.3, 0.08, 40), [wood, wheelMat, wood], group);
    bowl.position.set(0.95, 0.86, 0);
    this.roulette = bowl;
    this.add(new THREE.CylinderGeometry(0.34, 0.34, 0.02, 40), brass, group, false).position.set(0.95, 0.81, 0);

    this.colliders.push({ x: -6.8, z: -4.8, hx: 1.5, hz: 0.85 });
  }

  private chipMaterials(color: string): THREE.Material[] {
    const [top, g] = makeCanvas(128, 128);
    g.fillStyle = color;
    g.fillRect(0, 0, 128, 128);
    g.strokeStyle = '#f3eee0';
    g.lineWidth = 6;
    g.beginPath();
    g.arc(64, 64, 44, 0, Math.PI * 2);
    g.stroke();
    g.fillStyle = '#f3eee0';
    for (let i = 0; i < 6; i++) {
      g.save();
      g.translate(64, 64);
      g.rotate((i / 6) * Math.PI * 2);
      g.fillRect(-7, -62, 14, 16);
      g.restore();
    }
    const [side, s] = makeCanvas(64, 8);
    s.fillStyle = color;
    s.fillRect(0, 0, 64, 8);
    s.fillStyle = '#f3eee0';
    s.fillRect(0, 0, 14, 8);
    const sideTex = this.texture(side, 3, 1);
    const topTex = this.texture(top);
    return [
      this.own(new THREE.MeshStandardMaterial({ map: sideTex, roughness: 0.45 })),
      this.own(new THREE.MeshStandardMaterial({ map: topTex, roughness: 0.45 })),
      this.own(new THREE.MeshStandardMaterial({ map: topTex, roughness: 0.45 })),
    ];
  }

  private cardMaterials(rank: string, suit: string, faceUp: boolean): THREE.Material[] {
    const edge = this.std('#e8e2d2', 0.8);
    const [canvas, g] = makeCanvas(128, 180);
    if (faceUp) {
      g.fillStyle = '#faf6ec';
      g.fillRect(0, 0, 128, 180);
      g.fillStyle = suit === '♥' || suit === '♦' ? '#a31526' : '#16191a';
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.font = '700 30px Georgia, serif';
      g.fillText(rank, 22, 26);
      g.font = '700 70px Georgia, serif';
      g.fillText(suit, 64, 94);
    } else {
      g.fillStyle = '#faf6ec';
      g.fillRect(0, 0, 128, 180);
      g.fillStyle = '#9e1f32';
      g.fillRect(8, 8, 112, 164);
      g.strokeStyle = 'rgba(250,246,236,0.5)';
      g.lineWidth = 2;
      for (let i = -180; i < 180; i += 16) {
        g.beginPath();
        g.moveTo(i, 0);
        g.lineTo(i + 180, 180);
        g.stroke();
      }
    }
    const tex = this.texture(canvas);
    const face = this.own(new THREE.MeshStandardMaterial({ map: tex, roughness: 0.55 }));
    return [edge, edge, face, face, edge, edge];
  }

  private buildFruitStation(): void {
    const station = createFruitStation((o) => this.own(o), this.renderer.capabilities.getMaxAnisotropy());
    station.group.position.copy(FRUIT_POS);
    this.scene.add(station.group);
    this.fruit = station;
    // table, dealer and the two stand posts
    this.colliders.push({ x: FRUIT_POS.x, z: FRUIT_POS.z + 0.35, hx: 1.25, hz: 0.6 });
    this.colliders.push({ x: FRUIT_POS.x, z: FRUIT_POS.z - 0.32, hx: 0.4, hz: 0.3 });
    for (const side of [-1, 1]) {
      this.colliders.push({ x: FRUIT_POS.x + side * 1.92, z: FRUIT_POS.z - 1.1, hx: 0.3, hz: 0.65 });
    }
  }

  /* ---------------------------------------------------------------------- */
  /*  VIP stairs, rope and bodyguard                                        */
  /* ---------------------------------------------------------------------- */

  private buildVipStairs(): void {
    const carpet = this.std('#7a1d2e', 0.85);
    const wood = this.std('#2b160f', 0.5);
    const brass = this.std('#d2a94f', 0.3, 0.85);
    const marble = this.std('#d9d2c4', 0.35);
    const sx = -11.6; // stair centre x (back-left corner)
    const sw = 2.0; // stair width
    const steps = 12;
    const rise = 0.19;
    const run = 0.2;
    const slabTop = steps * rise; // 2.28
    const frontZ = ROOM.backZ + 2.4; // edge of the upper floor
    const bottomZ = frontZ + steps * run; // where the first step starts

    // upper floor along the back wall
    const x0 = -ROOM.halfW + 0.05;
    const x1 = -7.4;
    const slab = this.add(new THREE.BoxGeometry(x1 - x0, 0.22, frontZ - ROOM.backZ), marble);
    slab.position.set((x0 + x1) / 2, slabTop - 0.11, (frontZ + ROOM.backZ) / 2);
    const floorTop = this.add(
      new THREE.BoxGeometry(x1 - x0 - 0.1, 0.02, frontZ - ROOM.backZ - 0.1),
      carpet,
      this.scene,
      false,
    );
    floorTop.position.set((x0 + x1) / 2, slabTop + 0.011, (frontZ + ROOM.backZ) / 2);
    const trim = this.add(new THREE.BoxGeometry(x1 - x0, 0.08, 0.1), brass, this.scene, false);
    trim.position.set((x0 + x1) / 2, slabTop - 0.2, frontZ + 0.04);
    // support columns under the front edge
    for (const x of [x0 + 0.4, -10.2, x1 - 0.15]) {
      this.add(new THREE.CylinderGeometry(0.1, 0.1, slabTop - 0.22, 14), marble).position.set(x, (slabTop - 0.22) / 2, frontZ + 0.2);
    }

    // steps
    const stepGeo = this.own(new THREE.BoxGeometry(sw, 1, run));
    const nosingGeo = this.own(new THREE.BoxGeometry(sw, 0.025, 0.035));
    for (let i = 0; i < steps; i++) {
      const h = (i + 1) * rise;
      const m = new THREE.Mesh(stepGeo, carpet);
      m.scale.y = h;
      m.position.set(sx, h / 2, bottomZ - i * run - run / 2);
      m.castShadow = m.receiveShadow = true;
      this.scene.add(m);
      const n = new THREE.Mesh(nosingGeo, brass);
      n.position.set(sx, h + 0.002, bottomZ - i * run - 0.02 + 0.0);
      this.scene.add(n);
    }

    // side rails of the stairs and the balustrade of the upper floor
    const railY = 0.95;
    const post = this.own(new THREE.CylinderGeometry(0.03, 0.03, railY, 8));
    const ball = this.own(new THREE.SphereGeometry(0.05, 10, 8));
    const bar = (x0b: number, z0b: number, y0b: number, x1b: number, z1b: number, y1b: number) => {
      const a = v3(x0b, y0b, z0b);
      const b = v3(x1b, y1b, z1b);
      const len = a.distanceTo(b);
      const m = this.add(new THREE.CylinderGeometry(0.025, 0.025, len, 8), brass, this.scene, false);
      m.position.copy(a).add(b).multiplyScalar(0.5);
      m.quaternion.setFromUnitVectors(v3(0, 1, 0), b.clone().sub(a).normalize());
    };
    for (const side of [-1, 1]) {
      const x = sx + side * (sw / 2 + 0.06);
      // sloped hand rail
      bar(x, bottomZ, railY, x, frontZ, slabTop + railY);
      for (let i = 0; i <= steps; i += 3) {
        const z = bottomZ - i * run;
        const base = i * rise;
        const p = new THREE.Mesh(post, brass);
        p.position.set(x, base + railY / 2, z);
        this.scene.add(p);
      }
      const b = new THREE.Mesh(ball, brass);
      b.position.set(x, railY + 0.05, bottomZ);
      this.scene.add(b);
    }
    // balustrade along the upper edge (leaving the gap at the stair top)
    const edge = (xa: number, xb: number) => {
      bar(xa, frontZ + 0.04, slabTop + railY, xb, frontZ + 0.04, slabTop + railY);
      const n = Math.max(2, Math.round((xb - xa) / 0.35));
      for (let k = 0; k <= n; k++) {
        const p = new THREE.Mesh(post, brass);
        p.position.set(xa + ((xb - xa) * k) / n, slabTop + railY / 2, frontZ + 0.04);
        this.scene.add(p);
      }
    };
    edge(x0 + 0.05, sx - sw / 2 - 0.06);
    edge(sx + sw / 2 + 0.06, x1 - 0.05);

    // the doorway into the lounge (the opening itself is cut into the back wall): brass frame, tied-back curtains
    const doorW = VIP_DOOR.w;
    const doorH = VIP_DOOR.h;
    const doorY = slabTop + doorH / 2;
    const frameMat = brass;
    const velvet = this.std('#4a0d4f', 0.92);
    this.add(new THREE.BoxGeometry(doorW + 0.34, 0.14, 0.12), frameMat, this.scene, false).position.set(sx, slabTop + doorH + 0.02, ROOM.backZ + 0.07);
    for (const side of [-1, 1]) {
      this.add(new THREE.BoxGeometry(0.14, doorH + 0.1, 0.12), frameMat, this.scene, false).position.set(
        sx + side * (doorW / 2 + 0.07),
        doorY + 0.03,
        ROOM.backZ + 0.07,
      );
      // a velvet drape on each side, gathered with a gold tie-back
      const drape = this.add(new THREE.BoxGeometry(0.34, doorH + 0.04, 0.16), velvet, this.scene, false);
      drape.position.set(sx + side * (doorW / 2 + 0.34), doorY + 0.02, ROOM.backZ + 0.1);
      const tie = this.add(new THREE.TorusGeometry(0.19, 0.022, 8, 20), frameMat, this.scene, false);
      tie.rotation.y = Math.PI / 2;
      tie.position.set(sx + side * (doorW / 2 + 0.34), slabTop + 1.0, ROOM.backZ + 0.1);
    }

    // sign above the door
    const [signCanvas, sg] = makeCanvas(1024, 160);
    sg.fillStyle = '#14100d';
    sg.fillRect(0, 0, 1024, 160);
    sg.strokeStyle = '#d2a94f';
    sg.lineWidth = 7;
    sg.strokeRect(8, 8, 1008, 144);
    sg.fillStyle = '#e9c46a';
    sg.textAlign = 'center';
    sg.textBaseline = 'middle';
    sg.font = '700 92px Georgia, serif';
    sg.fillText('VIP LOUNGE', 512, 86);
    const sign = this.add(
      new THREE.PlaneGeometry(1.5, 0.234),
      this.own(new THREE.MeshBasicMaterial({ map: this.texture(signCanvas) })),
      this.scene,
      false,
    );
    sign.position.set(sx, slabTop + doorH + 0.19, ROOM.backZ + 0.14);

    // lights for the balcony
    const up = new THREE.PointLight('#ffcf94', 14, 0, 2);
    up.position.set(sx, slabTop + 1.6, frontZ - 0.8);
    this.scene.add(up);

    // stanchions and the velvet rope across the foot of the stairs
    const ropeZ = bottomZ + 0.55;
    const leftX = sx - sw / 2 - 0.2;
    const rightX = sx + sw / 2 + 0.2;
    const stanchion = (x: number) => {
      const g = new THREE.Group();
      g.position.set(x, 0, ropeZ);
      this.scene.add(g);
      this.add(new THREE.CylinderGeometry(0.17, 0.19, 0.04, 24), brass, g).position.y = 0.02;
      this.add(new THREE.CylinderGeometry(0.03, 0.03, 0.92, 12), brass, g).position.y = 0.48;
      this.add(new THREE.SphereGeometry(0.06, 16, 12), brass, g).position.y = 0.96;
    };
    stanchion(leftX);
    stanchion(rightX);
    const ropeMat = this.std('#a50f2c', 0.8);
    const curve = new THREE.CatmullRomCurve3([
      v3(leftX, 0.9, ropeZ),
      v3(leftX + (rightX - leftX) * 0.25, 0.76, ropeZ),
      v3((leftX + rightX) / 2, 0.72, ropeZ),
      v3(leftX + (rightX - leftX) * 0.75, 0.76, ropeZ),
      v3(rightX, 0.9, ropeZ),
    ]);
    this.vipRopeShut = this.add(new THREE.TubeGeometry(curve, 32, 0.028, 10), ropeMat, this.scene, false);
    // when the player is let in, the rope is unhooked from one stanchion and lies on the floor
    const openCurve = new THREE.CatmullRomCurve3([
      v3(leftX, 0.9, ropeZ),
      v3(leftX + 0.12, 0.55, ropeZ),
      v3(leftX + 0.38, 0.12, ropeZ + 0.05),
      v3(leftX + 0.8, 0.03, ropeZ + 0.15),
      v3(leftX + 1.3, 0.03, ropeZ + 0.1),
    ]);
    this.vipRopeOpen = this.add(new THREE.TubeGeometry(openCurve, 32, 0.028, 10), ropeMat, this.scene, false);
    this.vipRopeOpen.visible = false;
    for (const x of [leftX, rightX]) {
      this.add(new THREE.SphereGeometry(0.04, 10, 8), brass, this.scene, false).position.set(x, 0.88, ropeZ);
    }

    // the entry requirement, on a standing sign beside the rope (the bodyguard is on the other side)
    {
      const [kc, kg] = makeCanvas(1024, 768);
      kg.textAlign = 'center';
      kg.textBaseline = 'middle';
      // every line is shrunk until it fits inside the inner frame (with a margin)
      const fit = (text: string, y: number, weight: string, size: number, color: string, maxW = 700) => {
        kg.font = `${weight} ${size}px Georgia, serif`;
        const w = kg.measureText(text).width;
        const px = w > maxW ? Math.floor((size * maxW) / w) : size;
        kg.font = `${weight} ${px}px Georgia, serif`;
        kg.fillStyle = color;
        kg.fillText(text, 512, y);
      };
      const rule = (y: number) => {
        kg.fillStyle = '#d2a94f';
        kg.fillRect(212, y, 240, 3);
        kg.fillRect(572, y, 240, 3);
        kg.save();
        kg.translate(512, y + 1.5);
        kg.rotate(Math.PI / 4);
        kg.fillRect(-9, -9, 18, 18);
        kg.restore();
      };
      const paint = (unlocked: boolean) => {
        const grad = kg.createLinearGradient(0, 0, 0, 768);
        grad.addColorStop(0, '#2a1016');
        grad.addColorStop(1, '#0d0608');
        kg.fillStyle = grad;
        kg.fillRect(0, 0, 1024, 768);
        kg.strokeStyle = '#d2a94f';
        kg.lineWidth = 14;
        kg.strokeRect(24, 24, 976, 720);
        kg.lineWidth = 3;
        kg.strokeRect(50, 50, 924, 668);
        fit('VIP LOUNGE', 120, '700', 88, '#e9c46a');
        rule(188);
        if (!unlocked) {
          fit('NEED', 262, '400', 58, '#faf6ec');
          fit('5,000', 420, '700', 230, '#f2d27a');
          fit('CHIPS', 566, '700', 92, '#e9c46a');
          rule(630);
          fit('TO ENTER', 685, '400', 52, '#faf6ec');
        } else {
          fit('WELCOME', 262, '400', 58, '#faf6ec');
          kg.strokeStyle = '#f2d27a';
          kg.lineWidth = 18;
          kg.lineCap = 'round';
          kg.lineJoin = 'round';
          kg.beginPath();
          kg.arc(512, 410, 118, 0, Math.PI * 2);
          kg.stroke();
          kg.beginPath();
          kg.moveTo(455, 412);
          kg.lineTo(500, 458);
          kg.lineTo(578, 356);
          kg.stroke();
          fit('ACCESS GRANTED', 566, '700', 80, '#e9c46a');
          rule(630);
          fit('UP THE STAIRS', 685, '400', 52, '#faf6ec');
        }
      };
      paint(false);
      const signTex = this.texture(kc);
      this.paintVipSign = (unlocked) => {
        paint(unlocked);
        signTex.needsUpdate = true;
      };
      const signX = leftX - 0.8;
      const signZ = ropeZ + 0.05;
      const board = new THREE.Group();
      board.position.set(signX, 0, signZ);
      this.scene.add(board);
      const dark = this.std('#1a0c0f', 0.6);
      // a standing sign: two brass legs with feet, a dark backing and a brass frame around the face
      for (const lx of [-0.42, 0.42]) {
        this.add(new THREE.CylinderGeometry(0.02, 0.02, 1.5, 8), brass, board, false).position.set(lx, 0.75, -0.03);
        this.add(new THREE.CylinderGeometry(0.07, 0.08, 0.03, 16), brass, board, false).position.set(lx, 0.015, -0.03);
      }
      this.add(new THREE.BoxGeometry(1.08, 0.82, 0.05), dark, board, false).position.set(0, 1.05, 0);
      const face = this.add(
        new THREE.PlaneGeometry(1.0, 0.75),
        this.own(new THREE.MeshBasicMaterial({ map: signTex })),
        board,
        false,
      );
      face.position.set(0, 1.05, 0.0275);
      const fr = 0.04;
      this.add(new THREE.BoxGeometry(1.08 + fr, fr, 0.06), brass, board, false).position.set(0, 1.05 + 0.41, 0);
      this.add(new THREE.BoxGeometry(1.08 + fr, fr, 0.06), brass, board, false).position.set(0, 1.05 - 0.41, 0);
      this.add(new THREE.BoxGeometry(fr, 0.82, 0.06), brass, board, false).position.set(-0.54, 1.05, 0);
      this.add(new THREE.BoxGeometry(fr, 0.82, 0.06), brass, board, false).position.set(0.54, 1.05, 0);
      this.colliders.push({ x: signX, z: signZ, hx: 0.55, hz: 0.12 });
    }

    // the bodyguard stands just beside the rope
    this.buildBodyguard(v3(rightX + 0.75, 0, ropeZ + 0.1));
    this.guardX = rightX + 0.75;
    this.guardAsideX = rightX + 2.1;

    // the stairs are walkable now: solid sides, the balustrade along the upper floor, the space under it and,
    // until the player has VIP_CHIPS, a gate across the foot of the stairs at the rope
    const sideX = sw / 2 + 0.06;
    for (const side of [-1, 1]) {
      this.colliders.push({ x: sx + side * sideX, z: (bottomZ + frontZ) / 2, hx: 0.08, hz: (bottomZ - frontZ) / 2 + 0.05 });
    }
    const edgeBox = (xa: number, xb: number) =>
      this.colliders.push({ x: (xa + xb) / 2, z: frontZ + 0.04, hx: (xb - xa) / 2, hz: 0.1 });
    edgeBox(x0 + 0.05, sx - sw / 2 - 0.06);
    edgeBox(sx + sw / 2 + 0.06, x1 - 0.05);
    this.vipGate = { x: sx, z: ropeZ - 0.2, hx: sw / 2 + 0.3, hz: 0.4 };
    this.colliders.push(this.vipGate);
    this.colliders.push({ x: (x0 + x1) / 2, z: (frontZ + ROOM.backZ) / 2, hx: (x1 - x0) / 2, hz: (frontZ - ROOM.backZ) / 2, only: 'low' });
  }

  private buildBodyguard(at: THREE.Vector3): void {
    const suit = this.std('#1c1e25', 0.55);
    const suitLight = this.std('#2b2e38', 0.5);
    const shirt = this.std('#f3f1ea', 0.55);
    const skin = this.std('#8a5a3d', 0.6);
    const skinDark = this.std('#6f452d', 0.7);
    const shoe = this.std('#050505', 0.25, 0.15);
    const lens = this.own(new THREE.MeshStandardMaterial({ color: '#030303', roughness: 0.05, metalness: 0.95 }));
    const g = new THREE.Group();
    g.position.copy(at);
    g.rotation.y = 0.45; // faces out into the room, toward the player
    g.scale.set(1.14, 1.08, 1.14);
    this.scene.add(g);
    this.guardGroup = g;

    const part = (geo: THREE.BufferGeometry, mat: THREE.Material, parent: THREE.Object3D, x: number, y: number, z: number) => {
      const m = this.add(this.own(geo), mat, parent);
      m.position.set(x, y, z);
      return m;
    };
    const cap = (r: number, len: number) => new THREE.CapsuleGeometry(r, len, 6, 16);

    // legs, trouser break over polished shoes, feet shoulder-width apart
    for (const s of [-1, 1]) {
      const leg = part(new THREE.CylinderGeometry(0.115, 0.095, 0.92, 16), suit, g, s * 0.17, 0.52, 0);
      leg.rotation.z = -s * 0.03;
      const shoeM = part(cap(0.065, 0.2), shoe, g, s * 0.185, 0.06, 0.07);
      shoeM.rotation.x = Math.PI / 2;
      shoeM.scale.set(1.2, 1, 0.8);
    }
    // hips and torso: a broad chest tapering to the waist
    const hips = part(cap(0.2, 0.1), suit, g, 0, 1.0, 0);
    hips.scale.set(1.3, 1, 0.8);
    const waist = part(new THREE.CylinderGeometry(0.3, 0.26, 0.3, 20), suit, g, 0, 1.15, 0);
    waist.scale.set(1.2, 1, 0.75);
    const chest = part(new THREE.SphereGeometry(0.34, 24, 18), suit, g, 0, 1.46, 0);
    chest.scale.set(1.28, 1.0, 0.72);
    // trapezius and shoulders
    const traps = part(new THREE.SphereGeometry(0.2, 16, 12), suit, g, 0, 1.72, -0.01);
    traps.scale.set(1.5, 0.55, 0.9);
    for (const s of [-1, 1]) part(new THREE.SphereGeometry(0.13, 18, 14), suit, g, s * 0.45, 1.64, 0);
    // open jacket: shirt, tie, lapels, collar, pocket square, buttons
    part(new THREE.BoxGeometry(0.17, 0.5, 0.02), shirt, g, 0, 1.46, 0.245);
    const tie = part(new THREE.BoxGeometry(0.05, 0.42, 0.015), this.std('#1b0a10', 0.4), g, 0, 1.4, 0.258);
    tie.rotation.x = -0.03;
    for (const s of [-1, 1]) {
      const lapel = part(new THREE.BoxGeometry(0.07, 0.5, 0.02), suitLight, g, s * 0.115, 1.5, 0.248);
      lapel.rotation.z = s * 0.22;
      const collar = part(new THREE.BoxGeometry(0.07, 0.04, 0.02), shirt, g, s * 0.055, 1.73, 0.19);
      collar.rotation.z = -s * 0.4;
    }
    part(new THREE.BoxGeometry(0.05, 0.03, 0.01), shirt, g, -0.22, 1.5, 0.245);
    for (const y of [1.18, 1.06]) part(new THREE.CylinderGeometry(0.012, 0.012, 0.01, 10), suitLight, g, 0, y, 0.215).rotation.x = Math.PI / 2;
    // arms crossed over the chest, fists tucked on the biceps, white cuffs
    for (const s of [-1, 1]) {
      const upper = part(cap(0.095, 0.3), suit, g, s * 0.5, 1.42, 0.03);
      upper.rotation.z = s * 0.1;
      const fore = part(cap(0.078, 0.42), suit, g, 0, 1.27 + s * 0.045, 0.27 + (s > 0 ? 0.03 : 0));
      fore.rotation.z = Math.PI / 2 + s * 0.08;
      part(new THREE.CylinderGeometry(0.068, 0.068, 0.025, 14), shirt, g, -s * 0.27, 1.27 + s * 0.045 - s * 0.005, 0.27 + (s > 0 ? 0.03 : 0)).rotation.z = Math.PI / 2;
      const fist = part(new THREE.SphereGeometry(0.075, 14, 12), skin, g, -s * 0.38, 1.27 + s * 0.04, 0.29 + (s > 0 ? 0.03 : 0));
      fist.scale.set(1.1, 0.9, 0.95);
    }
    // thick neck
    const neck = part(new THREE.CylinderGeometry(0.115, 0.14, 0.16, 18), skin, g, 0, 1.82, 0);
    neck.scale.z = 0.95;
    // head
    const head = new THREE.Group();
    head.position.set(0, 1.99, 0.01);
    g.add(head);
    this.guardHead = head;
    const skull = part(new THREE.SphereGeometry(0.15, 32, 24), skin, head, 0, 0.02, 0);
    skull.scale.set(1.0, 1.12, 1.08);
    const jaw = part(cap(0.1, 0.07), skin, head, 0, -0.09, 0.03);
    jaw.rotation.z = Math.PI / 2;
    jaw.scale.set(1, 1, 0.95);
    const chin = part(new THREE.SphereGeometry(0.06, 14, 10), skin, head, 0, -0.145, 0.07);
    chin.scale.set(1.2, 0.8, 1);
    // stubble over the lower face
    const stubble = part(
      new THREE.SphereGeometry(0.153, 28, 14, 0, Math.PI * 2, Math.PI * 0.52, Math.PI * 0.35),
      this.own(new THREE.MeshStandardMaterial({ color: '#1b120d', roughness: 1, transparent: true, opacity: 0.5 })),
      head,
      0,
      0.02,
      0,
    );
    stubble.scale.set(1.01, 1.12, 1.09);
    for (const s of [-1, 1]) {
      const ear = part(new THREE.SphereGeometry(0.035, 12, 10), skinDark, head, s * 0.15, 0, -0.005);
      ear.scale.set(0.5, 1.1, 0.85);
    }
    // nose, brow ridge, mouth
    part(new THREE.BoxGeometry(0.035, 0.07, 0.04), skin, head, 0, -0.025, 0.165).rotation.x = 0.25;
    part(new THREE.SphereGeometry(0.03, 10, 8), skin, head, 0, -0.06, 0.178);
    const brow = part(new THREE.BoxGeometry(0.27, 0.03, 0.05), skinDark, head, 0, 0.075, 0.14);
    brow.rotation.x = -0.15;
    const mouth = part(new THREE.BoxGeometry(0.085, 0.011, 0.01), this.std('#2a1410', 0.8), head, 0, -0.105, 0.155);
    mouth.rotation.z = 0.04;
    // wraparound sunglasses
    for (const s of [-1, 1]) {
      const l = part(new THREE.SphereGeometry(0.06, 20, 14), lens, head, s * 0.07, 0.035, 0.148);
      l.scale.set(1.05, 0.72, 0.28);
      const rim = part(new THREE.TorusGeometry(0.06, 0.006, 8, 24), this.std('#111', 0.3, 0.6), head, s * 0.07, 0.035, 0.158);
      rim.scale.set(1.05, 0.72, 1);
      const arm = part(new THREE.BoxGeometry(0.01, 0.014, 0.14), this.std('#111', 0.3, 0.6), head, s * 0.145, 0.04, 0.085);
      arm.rotation.y = s * 0.12;
    }
    part(new THREE.BoxGeometry(0.04, 0.01, 0.012), this.std('#111', 0.3, 0.6), head, 0, 0.045, 0.165);
    // earpiece and coiled wire disappearing into the collar
    const earMat = this.std('#1a1a1a', 0.4);
    part(new THREE.SphereGeometry(0.016, 8, 6), earMat, head, -0.158, -0.005, 0.02);
    const wire = new THREE.CatmullRomCurve3([
      v3(-0.155, 1.99, 0.02),
      v3(-0.185, 1.9, -0.02),
      v3(-0.15, 1.8, -0.03),
      v3(-0.13, 1.72, 0.04),
      v3(-0.1, 1.66, 0.14),
    ]);
    this.add(this.own(new THREE.TubeGeometry(wire, 20, 0.006, 6)), earMat, g, false);
    this.guardTorso = chest;
  }

  /* ---------------------------------------------------------------------- */
  /*  Poker room (back right corner)                                        */
  /* ---------------------------------------------------------------------- */

  private buildPokerRoom(): void {
    const rx0 = 6.2; // west wall
    const rx1 = ROOM.halfW - 0.05; // east wall is the casino wall
    const rz0 = ROOM.backZ + 0.05;
    const rz1 = -9.6; // south wall with the doorway
    const cx = (rx0 + rx1) / 2;
    const cz = (rz0 + rz1) / 2;
    const doorHalf = 1.7;
    const H = ROOM.height;
    const brass = this.std('#d2a94f', 0.3, 0.85);
    const mahogany = this.std('#2d1810', 0.45);
    const wallMat = this.std('#12372a', 0.85);

    // carpet
    const [cc, cg] = makeCanvas(256, 256);
    cg.fillStyle = '#0e3a2c';
    cg.fillRect(0, 0, 256, 256);
    cg.strokeStyle = 'rgba(210,169,79,0.28)';
    cg.lineWidth = 3;
    for (let i = 0; i < 2; i++) {
      for (let j = 0; j < 2; j++) {
        cg.beginPath();
        cg.moveTo(64 + i * 128, j * 128 + 6);
        cg.lineTo(122 + i * 128, 64 + j * 128);
        cg.lineTo(64 + i * 128, 122 + j * 128);
        cg.lineTo(6 + i * 128, 64 + j * 128);
        cg.closePath();
        cg.stroke();
      }
    }
    const carpet = this.add(
      new THREE.PlaneGeometry(rx1 - rx0 - 0.2, rz1 - rz0 - 0.2),
      this.own(new THREE.MeshStandardMaterial({ map: this.texture(cc, (rx1 - rx0) / 1.6, (rz1 - rz0) / 1.6), roughness: 0.95 })),
      this.scene,
      false,
    );
    carpet.rotation.x = -Math.PI / 2;
    carpet.position.set(cx, 0.012, cz);

    // walls: west wall and the south wall either side of the doorway, with wainscot and brass rail
    const wall = (x: number, z: number, w: number, d: number) => {
      const m = this.add(new THREE.BoxGeometry(w, H, d), wallMat, this.scene, false);
      m.position.set(x, H / 2, z);
      this.colliders.push({ x, z, hx: w / 2, hz: d / 2 });
      // lower wood panelling and a brass chair rail on the room side
      const inX = w < d ? 1 : 0; // west wall: room is on +x
      const panel = this.add(new THREE.BoxGeometry(inX ? 0.05 : w, 1.1, inX ? d : 0.05), mahogany, this.scene, false);
      panel.position.set(x + (inX ? w / 2 : 0), 0.55, z + (inX ? 0 : -d / 2));
      const rail = this.add(new THREE.BoxGeometry(inX ? 0.08 : w, 0.05, inX ? d : 0.08), brass, this.scene, false);
      rail.position.set(x + (inX ? w / 2 : 0), 1.12, z + (inX ? 0 : -d / 2));
      // the lobby side gets the same rail so it reads as a proper room from outside
      const outer = this.add(new THREE.BoxGeometry(inX ? 0.04 : w, 0.12, inX ? d : 0.04), brass, this.scene, false);
      outer.position.set(x - (inX ? w / 2 : 0), H - 0.25, z + (inX ? 0 : d / 2));
    };
    wall(rx0, cz, 0.2, rz1 - rz0);
    wall((rx0 + cx - doorHalf) / 2, rz1, cx - doorHalf - rx0, 0.2);
    wall((cx + doorHalf + rx1) / 2, rz1, rx1 - cx - doorHalf, 0.2);
    // line the casino's own back and east walls inside the room so every wall in here matches
    {
      const lenX = rx1 - rx0;
      const lenZ = rz1 - rz0;
      const backZ = ROOM.backZ;
      const eastX = ROOM.halfW;
      const back = this.add(new THREE.BoxGeometry(lenX, H, 0.06), wallMat, this.scene, false);
      back.position.set(cx, H / 2, backZ + 0.03);
      this.add(new THREE.BoxGeometry(lenX, 1.1, 0.05), mahogany, this.scene, false).position.set(cx, 0.55, backZ + 0.085);
      this.add(new THREE.BoxGeometry(lenX, 0.05, 0.08), brass, this.scene, false).position.set(cx, 1.12, backZ + 0.1);
      const east = this.add(new THREE.BoxGeometry(0.06, H, lenZ), wallMat, this.scene, false);
      east.position.set(eastX - 0.03, H / 2, cz);
      this.add(new THREE.BoxGeometry(0.05, 1.1, lenZ), mahogany, this.scene, false).position.set(eastX - 0.085, 0.55, cz);
      this.add(new THREE.BoxGeometry(0.08, 0.05, lenZ), brass, this.scene, false).position.set(eastX - 0.1, 1.12, cz);
    }
    // the famous painting of dogs playing poker, hung in a gilt frame in the middle of the back wall (behind the dealer)
    {
      const pw = 3.2;
      const ph = (pw * 780) / 1378;
      const py = 2.7;
      const pz = ROOM.backZ + 0.09;
      const gilt = this.std('#b8892f', 0.35, 0.8);
      const fw = 0.15;
      const frameBox = (w: number, h: number, x: number, y: number) => {
        this.add(new THREE.BoxGeometry(w, h, 0.07), gilt, this.scene, false).position.set(cx + x, py + y, pz);
      };
      frameBox(pw + fw * 2, fw, 0, ph / 2 + fw / 2);
      frameBox(pw + fw * 2, fw, 0, -ph / 2 - fw / 2);
      frameBox(fw, ph, -pw / 2 - fw / 2, 0);
      frameBox(fw, ph, pw / 2 + fw / 2, 0);
      const canvasMat = this.own(new THREE.MeshStandardMaterial({ color: 0x222222, roughness: 0.7 }));
      const art = this.add(new THREE.PlaneGeometry(pw, ph), canvasMat, this.scene, false);
      art.position.set(cx, py, pz + 0.03);
      new THREE.TextureLoader().load('assets/dogs-poker.jpg', (tex) => {
        this.own(tex);
        tex.colorSpace = THREE.SRGBColorSpace;
        tex.anisotropy = this.renderer.capabilities.getMaxAnisotropy();
        canvasMat.map = tex;
        canvasMat.color.set(0xffffff);
        // lit like a gallery picture so it reads clearly in the dim room
        canvasMat.emissive.set(0xffffff);
        canvasMat.emissiveMap = tex;
        canvasMat.emissiveIntensity = 0.5;
        canvasMat.needsUpdate = true;
      });
      // a brass picture lamp above the frame
      const lampY = py + ph / 2 + fw + 0.12;
      this.add(new THREE.CylinderGeometry(0.025, 0.025, 1.1, 12).rotateZ(Math.PI / 2), brass, this.scene, false).position.set(cx, lampY, pz + 0.17);
      for (const sx of [-0.45, 0.45]) {
        this.add(new THREE.BoxGeometry(0.03, 0.03, 0.17), brass, this.scene, false).position.set(cx + sx, lampY - 0.02, pz + 0.09);
      }
    }
    // the tournament clock: a LED board on the back wall to the right of the painting, readable from the player's chair
    {
      const clock = new TourneyClock(this.renderer.capabilities.getMaxAnisotropy());
      clock.group.position.set(cx + 3.15, 2.3, ROOM.backZ + 0.115);
      this.scene.add(clock.group);
      this.pokerClock = clock;
    }
    // lintel and sign over the doorway
    const lintelH = H - 2.9;
    const lintel = this.add(new THREE.BoxGeometry(doorHalf * 2 + 0.01, lintelH, 0.2), wallMat, this.scene, false);
    lintel.position.set(cx, 2.9 + lintelH / 2, rz1);
    for (const side of [-1, 1]) {
      this.add(new THREE.BoxGeometry(0.1, 2.9, 0.26), brass, this.scene, false).position.set(cx + side * (doorHalf + 0.02), 1.45, rz1);
    }
    this.add(new THREE.BoxGeometry(doorHalf * 2 + 0.2, 0.1, 0.26), brass, this.scene, false).position.set(cx, 2.92, rz1);
    const [sc, sg] = makeCanvas(768, 192);
    sg.fillStyle = '#10100f';
    sg.fillRect(0, 0, 768, 192);
    sg.strokeStyle = '#d2a94f';
    sg.lineWidth = 8;
    sg.strokeRect(10, 10, 748, 172);
    sg.fillStyle = '#e9c46a';
    sg.textAlign = 'center';
    sg.textBaseline = 'middle';
    sg.font = '700 92px Georgia, serif';
    sg.fillText('POKER ROOM', 384, 92);
    sg.font = '400 34px Georgia, serif';
    sg.fillStyle = '#faf6ec';
    sg.fillText("Texas Hold'em", 384, 158);
    const sign = this.add(
      new THREE.PlaneGeometry(2.6, 0.65),
      this.own(new THREE.MeshBasicMaterial({ map: this.texture(sc) })),
      this.scene,
      false,
    );
    sign.position.set(cx, 3.75, rz1 + 0.12);

    // ---- the table ------------------------------------------------------
    const A = 1.9;
    const B = 1.0;
    const TOP = 0.9;
    const table = new THREE.Group();
    table.position.set(cx, 0, cz);
    this.scene.add(table);
    const ring = (ax: number, bz: number, hole: [number, number] | null, depth: number, bevel: number) => {
      const shape = new THREE.Shape();
      shape.absellipse(0, 0, ax, bz, 0, Math.PI * 2, false, 0);
      if (hole) {
        const path = new THREE.Path();
        path.absellipse(0, 0, hole[0], hole[1], 0, Math.PI * 2, true, 0);
        shape.holes.push(path);
      }
      const geo = this.own(
        new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: bevel > 0, bevelSize: bevel, bevelThickness: bevel, bevelSegments: 3, curveSegments: 48 }),
      );
      geo.rotateX(-Math.PI / 2);
      return geo;
    };
    const apron = this.add(this.own(ring(A + 0.1, B + 0.1, null, 0.17, 0)), mahogany, table);
    apron.position.y = TOP - 0.17;
    const rail = this.add(ring(A + 0.2, B + 0.2, [A, B], 0.06, 0.03), this.std('#2a1013', 0.5, 0.05), table);
    rail.position.y = TOP;
    this.add(ring(A, B, [A - 0.016, B - 0.016], 0.008, 0), brass, table, false).position.y = TOP + 0.006;

    // felt, drawn on a canvas that matches the ellipse
    const [fc, fg] = makeCanvas(1024, 540);
    const fgrad = fg.createRadialGradient(512, 270, 40, 512, 270, 560);
    fgrad.addColorStop(0, '#1b6a4b');
    fgrad.addColorStop(1, '#0d3f2c');
    fg.fillStyle = fgrad;
    fg.fillRect(0, 0, 1024, 540);
    fg.strokeStyle = 'rgba(233,196,106,0.75)';
    fg.lineWidth = 4;
    fg.beginPath();
    fg.ellipse(512, 270, 410, 190, 0, 0, Math.PI * 2);
    fg.stroke();
    fg.fillStyle = 'rgba(233,196,106,0.85)';
    fg.textAlign = 'center';
    fg.textBaseline = 'middle';
    fg.font = '700 52px Georgia, serif';
    fg.fillText("TEXAS HOLD'EM", 512, 420);
    fg.font = '400 28px Georgia, serif';
    fg.fillText('FREEZE-OUT  -  BLINDS RISE', 512, 468);
    // the five card places: thin and darker than the felt, so they never compete with the edges of the cards lying on them
    fg.strokeStyle = 'rgba(5,28,19,0.55)';
    fg.lineWidth = 2;
    for (let i = 0; i < 5; i++) fg.strokeRect(512 + (i - 2) * 41.8 - 18, 258, 36, 50);
    const felt = this.add(
      new THREE.CircleGeometry(1, 64),
      this.own(new THREE.MeshStandardMaterial({ map: this.texture(fc), roughness: 0.95 })),
      table,
      false,
    );
    felt.rotation.x = -Math.PI / 2;
    felt.scale.set(A, B, 1);
    felt.position.y = TOP + 0.004;
    // pedestal legs
    for (const side of [-1, 1]) {
      this.add(new THREE.CylinderGeometry(0.1, 0.13, TOP - 0.2, 16), mahogany, table).position.set(side * 1.0, (TOP - 0.2) / 2 + 0.05, 0);
      this.add(new THREE.CylinderGeometry(0.36, 0.4, 0.05, 20), brass, table).position.set(side * 1.0, 0.025, 0);
    }

    // The community cards, hole cards, chips, pot, deck and dealer button are no longer static decoration:
    // PokerTableView (below) builds and animates them from the live game state.

    // chairs
    const leather = this.std('#5a1220', 0.6);
    const darkMetal = this.std('#1a1a1a', 0.35, 0.7);
    for (let i = 0; i < 9; i++) {
      const th = -Math.PI / 2 + ((i + 1) * Math.PI * 2) / 10;
      const sx = Math.cos(th);
      const sz = Math.sin(th);
      const chair = new THREE.Group();
      chair.position.set(sx * (A + 0.62), 0, sz * (B + 0.55));
      chair.rotation.y = Math.atan2(-sx, -sz);
      table.add(chair);
      this.pokerChairs[i] = chair;
      this.add(new THREE.CylinderGeometry(0.22, 0.22, 0.09, 20), leather, chair).position.y = 0.5;
      this.add(new THREE.CylinderGeometry(0.03, 0.03, 0.42, 8), darkMetal, chair).position.y = 0.26;
      this.add(new THREE.CylinderGeometry(0.2, 0.2, 0.03, 16), darkMetal, chair).position.y = 0.015;
      const back = this.add(new THREE.BoxGeometry(0.4, 0.34, 0.06), leather, chair);
      // All-In Allan is a broad old man: his chair's back stands a little further back so his back does not go through it
      back.position.set(0, 0.82, i === SEAT_CHAIR.allan ? -0.29 : -0.2);
      back.rotation.x = -0.08;
    }

    // the dealer stands on the far side, facing the players
    const dealer = createDealer((o) => this.own(o));
    dealer.root.position.set(0, 0, -(B + 0.45));
    table.add(dealer.root);
    for (const side of [-1, 1]) {
      table.add(
        createStaticArm(
          (o) => this.own(o),
          dealer.shirt,
          dealer.skin,
          new THREE.Vector3(side * dealer.shoulder.x, dealer.shoulder.y, -(B + 0.45)),
          new THREE.Vector3(side * 0.3, TOP + 0.04, -(B - 0.1)),
          new THREE.Vector3(side * 0.6, -0.6, -0.5),
        ),
      );
    }

    this.pokerTable = table;
    this.buildPug(table, TOP, A, B);
    this.buildFox(table);
    this.buildFish(table);
    this.buildAllan(table);

    // the live game: cards, chips, button, glow and speech bubbles (idle decoration until the player sits down)
    this.pokerView = new PokerTableView(table, { A, B, TOP }, this.renderer.capabilities.getMaxAnisotropy());
    this.buildHands(TOP, B);
    // the Tilt Monster in chair 1, left of the pug (no model = an empty chair; the game works without him visually)
    this.buildTilt(table);
    // death animations: the characters (registered by their build functions), their chairs, and the human's chair
    this.deaths.setRestProvider((seat, out) => this.pokerView?.restHand(seat, out) ?? false);
    this.deaths.registerPlayer(this.pokerChairs[SEAT_CHAIR.player], POKER_EYE_Y, POKER_EYE_BACK);
    // the player's chair (chair 4, theta = 90 degrees) in world coordinates
    this.pokerSeat = { x: cx, z: cz + (B + 0.55) };

    // lighting: two pendant lamps and a soft point light
    const shadeMat = this.std('#12372a', 0.4, 0.3);
    const bulbMat = this.own(new THREE.MeshBasicMaterial({ color: '#ffe6b8' }));
    for (const side of [-1, 1]) {
      const lamp = new THREE.Group();
      lamp.position.set(cx + side * 0.9, 0, cz);
      this.scene.add(lamp);
      this.add(new THREE.CylinderGeometry(0.008, 0.008, 1.2, 6), brass, lamp, false).position.y = H - 0.6;
      const shade = this.add(new THREE.CylinderGeometry(0.12, 0.36, 0.22, 24, 1, true), shadeMat, lamp, false);
      shade.position.y = 2.75;
      (shade.material as THREE.MeshStandardMaterial).side = THREE.DoubleSide;
      this.add(new THREE.SphereGeometry(0.07, 12, 10), bulbMat, lamp, false).position.y = 2.7;
    }
    const glowLight = new THREE.PointLight('#ffd9a0', 38, 0, 2);
    glowLight.position.set(cx, 3.0, cz);
    this.scene.add(glowLight);

    // blocked: the table and chairs
    this.colliders.push({ x: cx, z: cz, hx: A + 0.8, hz: B + 0.75 });
  }

  /** An old, grumpy pug in a cardigan, smoking at the poker table with a cup of coffee. */
  /** Gives a loaded character a pair of reaching arms for betting (and hides the chips baked into the model). */
  private rigArm(seat: 'pug' | 'fox' | 'fish', model: THREE.Object3D, table: THREE.Group): void {
    model.traverse((o) => {
      if (/^(Q_Chips|W_Chips)/.test(o.name)) o.visible = false; // the real chips are drawn by the poker table view
    });
    if (seat === 'pug') {
      // his idle right arm used to rest partly inside the rail; lift it so it lies on top
      for (const name of ['Elbow1', 'ForeArm1', 'Paw1']) {
        const part = model.getObjectByName(name);
        if (part) part.position.y += 0.035;
      }
    }
    let rig: ArmRig | null = null;
    try {
      table.updateWorldMatrix(true, true);
      rig = createArmRig(seat, model, table);
    } catch (error) {
      console.error('The poker arms for ' + seat + ' could not be rigged', error);
    }
    // the fish no longer holds the cards baked into his model: his hole cards are the ones the table view deals
    model.traverse((o) => {
      if (/^Q_Card/.test(o.name)) o.visible = false;
    });
    this.pokerView?.attachArm(seat, rig);
    this.deaths.setRig(seat, rig);
  }

  /** The Tilt Monster (agent C2's character): a big angry brute with spiky ginger hair, a tilt bar over his head and a pistol on the table. */
  private buildTilt(table: THREE.Group): void {
    const th = -Math.PI / 2 + ((SEAT_CHAIR.tilt + 1) * Math.PI * 2) / 10;
    const sx = Math.cos(th);
    const sz = Math.sin(th);
    const tilt = new TiltCharacter({
      table,
      position: new THREE.Vector3(sx * (PK_A + 0.62) + sx * 0.05, 0.545, sz * (PK_B + 0.55) + sz * 0.05),
      yaw: Math.atan2(-sx, -sz),
      own: (o) => this.own(o),
      maxAnisotropy: this.renderer.capabilities.getMaxAnisotropy(),
    });
    this.tilt = tilt;
    // he can bust heads-up (never be shot): his exit is animated on his own group
    this.deaths.registerTilt(tilt.group, Math.atan2(-sx, -sz));
    tilt
      .load()
      .then(() => {
        if (this.disposed || !tilt.ready) return;
        this.pokerView?.attachArm('tilt', tilt.arm);
        this.deaths.setRig('tilt', tilt.arm);
      })
      .catch(() => {
        /* no tilt model = no tilt seat visuals; the game still works */
      });
  }

  /**
   * All-In Allan, the old degenerate gambler in chair 7, right next to the fish (Blender model public/assets/allan.glb: static parts,
   * see AllanCharacter). His working arm is driven by an ArmRig of his own (ordinary bets), his all-in / fold / check are shows of
   * his own (SeatShow) that the table view times its chips and cards to. No model = an empty chair; the game works without him.
   */
  private buildAllan(table: THREE.Group): void {
    const th = -Math.PI / 2 + ((SEAT_CHAIR.allan + 1) * Math.PI * 2) / 10;
    const sx = Math.cos(th);
    const sz = Math.sin(th);
    const allan = new AllanCharacter(
      new THREE.Vector3(sx * (PK_A + 0.62) + sx * 0.05, ALLAN_SEAT_Y, sz * (PK_B + 0.55) + sz * 0.05),
      Math.atan2(-sx, -sz),
      table,
    );
    this.allan = allan;
    table.add(allan.group);
    this.deaths.register('allan', allan.group, this.pokerChairs[SEAT_CHAIR.allan]);
    new GLTFLoader().load(
      'assets/allan.glb',
      (gltf) => {
        if (this.disposed) return;
        gltf.scene.traverse((o) => {
          if ((o as THREE.Mesh).isMesh) o.castShadow = o.receiveShadow = true;
        });
        this.deaths.setHead('allan', gltf.scene.getObjectByName('A_Head') ?? null);
        allan.group.add(gltf.scene);
        // rest pose first (arms on the rail), then the death system sees the model
        const rigged = allan.attach(gltf.scene);
        this.deaths.setModel('allan', gltf.scene);
        // his arms are rigid parts, not an IK chain: the death system animates them itself (from the model), so it gets no rig
        this.deaths.setRig('allan', null);
        if (rigged) {
          this.pokerView?.attachArm('allan', allan.rig);
          this.pokerView?.attachShow('allan', allan);
        }
      },
      undefined,
      () => {
        /* no Allan if the model can't be loaded: an empty chair, the game goes on */
      },
    );
  }

  /** The player's own arms and hands, seen from the chair (public/assets/hands.glb). No model = the cards stay on the table. */
  private buildHands(TOP: number, B: number): void {
    const view = this.pokerView;
    if (!view) return;
    const hands = new PlayerHands({
      top: TOP,
      a: PK_A,
      b: PK_B,
      eye: new THREE.Vector3(0, POKER_EYE_Y, B + 0.55 + POKER_EYE_BACK),
      pitch: POKER_PITCH,
      cards: view.playerCardSpot(new THREE.Vector3()),
      cardScale: view.tableCardScale,
    });
    this.hands = hands;
    const size = this.renderer.getSize(new THREE.Vector2());
    hands.setView(size.x, size.y, this.baseFov * POKER_ZOOM);
    new GLTFLoader().load(
      'assets/hands.glb',
      (gltf) => {
        if (this.disposed) return;
        if (hands.attach(gltf.scene)) view.attachHands(hands);
      },
      undefined,
      () => {
        /* no hands if the model can't be loaded: the cards lie on the table and the HUD shows them */
      },
    );
  }

  /** The small, terrified fish, shaking at the table. */
  private buildFish(table: THREE.Group): void {
    const A = 1.9;
    const B = 1.0;
    const th = -Math.PI / 2 + (9 * Math.PI) / 5; // the seat right next to the dealer, on his right
    const sx = Math.cos(th);
    const sz = Math.sin(th);
    const fish = new THREE.Group();
    fish.position.set(sx * (A + 0.62) + sx * 0.05, 0.545, sz * (B + 0.55) + sz * 0.05);
    fish.rotation.y = Math.atan2(-sx, -sz);
    table.add(fish);
    this.deaths.register('fish', fish, this.pokerChairs[SEAT_CHAIR.fish]);
    new GLTFLoader().load(
      'assets/fish.glb',
      (gltf) => {
        gltf.scene.traverse((o) => {
          if ((o as THREE.Mesh).isMesh) o.castShadow = o.receiveShadow = true;
          if (o.name === 'Q_Head') {
            this.fishHead = o;
            this.fishHeadZ = o.rotation.z;
            this.deaths.setHead('fish', o);
          }
        });
        this.fishScene = gltf.scene;
        fish.add(gltf.scene);
        this.rigArm('fish', gltf.scene, table);
      },
      undefined,
      () => {
        /* no fish if the model can't be loaded */
      },
    );
  }

  /** The tall shady fox, made in Blender, sitting opposite the doorway. */
  private buildFox(table: THREE.Group): void {
    const A = 1.9;
    const B = 1.0;
    const th = -Math.PI / 2 + (6 * Math.PI) / 5;
    const sx = Math.cos(th);
    const sz = Math.sin(th);
    const fox = new THREE.Group();
    fox.position.set(sx * (A + 0.62) + sx * 0.05, 0.545, sz * (B + 0.55) + sz * 0.05);
    fox.rotation.y = Math.atan2(-sx, -sz);
    table.add(fox);
    this.deaths.register('fox', fox, this.pokerChairs[SEAT_CHAIR.fox]);
    new GLTFLoader().load(
      'assets/fox.glb',
      (gltf) => {
        gltf.scene.traverse((o) => {
          if ((o as THREE.Mesh).isMesh) o.castShadow = o.receiveShadow = true;
          if (o.name === 'F_Head') {
            this.foxHead = o;
            this.foxHeadY = o.position.y;
            this.deaths.setHead('fox', o);
          }
        });
        fox.add(gltf.scene);
        this.rigArm('fox', gltf.scene, table);
        this.deaths.setModel('fox', gltf.scene); // hinges his legs / free arm for a limp fall, hosts the blood stain
      },
      undefined,
      () => {
        /* no fox if the model can't be loaded */
      },
    );
  }

  private buildPug(table: THREE.Group, TOP: number, A: number, B: number): void {
    const fur = this.std('#c9a066', 0.9);
    const furOld = this.std('#b99565', 0.9);
    const dark = this.std('#2b211b', 0.85);
    const muzzleMat = this.std('#3b322c', 0.9);
    const grey = this.std('#8f8a82', 0.95);
    const cardigan = this.std('#6a4630', 0.9);
    const shirt = this.std('#e8dfc8', 0.8);
    const white = this.std('#f2efe6', 0.35);
    const eyeMat = this.own(new THREE.MeshStandardMaterial({ color: '#0e0c0b', roughness: 0.1, metalness: 0.3 }));

    const SEAT_Y = 0.545;
    const pug = new THREE.Group();
    // sits in the first chair, to the dealer's left, and faces the middle of the table
    const th = -Math.PI / 2 + Math.PI / 5;
    const sx = Math.cos(th);
    const sz = Math.sin(th);
    pug.position.set(sx * (A + 0.62) + sx * 0.05, SEAT_Y, sz * (B + 0.55) + sz * 0.05);
    pug.rotation.y = Math.atan2(-sx, -sz);
    table.add(pug);
    this.deaths.register('pug', pug, this.pokerChairs[SEAT_CHAIR.pug]);
    // the coffee cup (with its steam) belongs to the table, not to him: it must stay put when he falls off his chair
    const props = new THREE.Group();
    props.position.copy(pug.position);
    props.rotation.y = pug.rotation.y;
    table.add(props);
    const put = (geo: THREE.BufferGeometry, mat: THREE.Material, parent: THREE.Object3D, x: number, y: number, z: number) => {
      const m = this.add(this.own(geo), mat, parent, false);
      m.position.set(x, y, z);
      return m;
    };
    const sph = (r: number) => new THREE.SphereGeometry(r, 20, 14);

    // body: hunched, round belly in a brown cardigan over a shirt
    const torso = put(new THREE.CapsuleGeometry(0.17, 0.2, 6, 16), cardigan, pug, 0, 0.36, 0.02);
    torso.scale.set(1.2, 1, 0.9);
    torso.rotation.x = 0.2;
    const belly = put(sph(0.17), cardigan, pug, 0, 0.26, 0.1);
    belly.scale.set(1.15, 0.95, 0.9);
    put(new THREE.BoxGeometry(0.1, 0.3, 0.02), shirt, pug, 0, 0.36, 0.2).rotation.x = 0.2;
    for (const y of [0.3, 0.2]) put(new THREE.SphereGeometry(0.012, 8, 6), dark, pug, 0, y, 0.205);
    for (const side of [-1, 1]) {
      const shoulder = put(sph(0.075), cardigan, pug, side * 0.2, 0.52, 0.07);
      shoulder.scale.set(1, 0.9, 1);
    }
    put(new THREE.CylinderGeometry(0.075, 0.09, 0.1, 14), fur, pug, 0, 0.62, 0.09);

    // short furry legs dangling off the chair
    for (const side of [-1, 1]) {
      const thigh = put(new THREE.CapsuleGeometry(0.055, 0.2, 4, 10), fur, pug, side * 0.1, 0.06, 0.15);
      thigh.rotation.x = Math.PI / 2;
      put(new THREE.CapsuleGeometry(0.045, 0.12, 4, 10), fur, pug, side * 0.1, -0.06, 0.28);
      const paw = put(sph(0.05), dark, pug, side * 0.1, -0.17, 0.3);
      paw.scale.set(1, 0.7, 1.3);
    }

    // head
    const head = new THREE.Group();
    head.position.set(0, 0.78, 0.13);
    head.rotation.x = 0.1;
    pug.add(head);
    this.pugHead = head;
    this.deaths.setHead('pug', head);
    const skull = put(sph(0.15), fur, head, 0, 0, 0);
    skull.scale.set(1.12, 0.98, 1.0);
    const muzzle = put(sph(0.075), muzzleMat, head, 0, -0.055, 0.12);
    muzzle.scale.set(1.25, 0.8, 0.8);
    const frost = put(
      sph(0.077),
      this.own(new THREE.MeshStandardMaterial({ color: '#a9a39a', roughness: 1, transparent: true, opacity: 0.4 })),
      head,
      0,
      -0.052,
      0.123,
    );
    frost.scale.set(1.28, 0.82, 0.82);
    const nose = put(sph(0.026), dark, head, 0, -0.022, 0.19);
    nose.scale.set(1.4, 0.8, 0.7);
    for (const jowl of [-1, 1]) {
      const j = put(sph(0.046), furOld, head, jowl * 0.085, -0.075, 0.085);
      j.scale.set(1, 1.1, 0.9);
    }
    // sleepy eyes with heavy lids, eye bags and grey brows
    for (const side of [-1, 1]) {
      put(sph(0.032), eyeMat, head, side * 0.066, 0.03, 0.12);
      const lid = put(new THREE.SphereGeometry(0.036, 16, 10, 0, Math.PI * 2, 0, Math.PI * 0.55), fur, head, side * 0.066, 0.034, 0.121);
      lid.rotation.x = 0.25;
      const bag = put(sph(0.03), this.std('#8a6a4a', 1), head, side * 0.066, -0.003, 0.125);
      bag.scale.set(1.25, 0.42, 0.5);
      const brow = put(new THREE.BoxGeometry(0.07, 0.014, 0.025), grey, head, side * 0.068, 0.076, 0.13);
      brow.rotation.z = side * 0.3;
    }
    // forehead wrinkles
    for (const [y, z, r] of [[0.1, 0.125, 0.055], [0.118, 0.105, 0.045]] as Array<[number, number, number]>) {
      const w = put(new THREE.TorusGeometry(r, 0.0035, 6, 18, Math.PI), this.std('#8d6c42', 1), head, 0, y, z);
      w.rotation.x = -0.4;
      w.scale.set(1.3, 0.5, 1);
    }
    // folded black ears
    for (const side of [-1, 1]) {
      const ear = put(sph(0.05), dark, head, side * 0.125, 0.09, -0.02);
      ear.scale.set(0.45, 1, 0.8);
      ear.rotation.z = side * 0.7;
    }
    // worn flat cap
    const cap = put(new THREE.CylinderGeometry(0.15, 0.17, 0.05, 24), this.std('#59564e', 0.95), head, 0, 0.135, -0.015);
    cap.rotation.x = -0.08;
    put(new THREE.BoxGeometry(0.16, 0.012, 0.07), this.std('#4a4741', 0.95), head, 0, 0.115, 0.16).rotation.x = 0.1;
    // grumpy mouth and the cigarette
    put(new THREE.BoxGeometry(0.07, 0.008, 0.01), dark, head, -0.015, -0.098, 0.175).rotation.z = -0.15;
    const cig = new THREE.Group();
    cig.position.set(0.045, -0.088, 0.172);
    cig.rotation.set(-0.12, 0.35, 0);
    head.add(cig);
    const cigBody = put(new THREE.CylinderGeometry(0.006, 0.006, 0.09, 8), white, cig, 0, 0, 0.045);
    cigBody.rotation.x = Math.PI / 2;
    const filter = put(new THREE.CylinderGeometry(0.0062, 0.0062, 0.03, 8), this.std('#c9863a', 0.6), cig, 0, 0, 0.012);
    filter.rotation.x = Math.PI / 2;
    const ember = put(sph(0.0085), this.own(new THREE.MeshBasicMaterial({ color: '#ff6a1f' })), cig, 0, 0, 0.092);
    this.ember = ember;

    // arms (cardigan sleeves, furry paws): one round the cup, one resting on the felt
    const tableY = TOP - SEAT_Y;
    for (const side of [-1, 1]) {
      const hand = side === 1 ? v3(0.22, tableY + 0.045, 0.67) : v3(-0.15, tableY + 0.045, 0.64); // one paw round the coffee, one flat on the felt
      pug.add(
        createStaticArm(
          (o) => this.own(o),
          cardigan,
          fur,
          v3(side * 0.2, 0.52, 0.07),
          hand,
          v3(side * 1, 0.25, 0), // relaxed: elbows out and resting on the rail
          0.33,
          0.35,
        ),
      );
    }

    // the Blender-made pug model replaces the hand-built one as soon as it has loaded
    const proceduralPug = [...pug.children];
    new GLTFLoader().load(
      'assets/pug.glb',
      (gltf) => {
        proceduralPug.forEach((c) => (c.visible = false));
        this.pugHead = undefined;
        gltf.scene.traverse((o) => {
          if ((o as THREE.Mesh).isMesh) o.castShadow = o.receiveShadow = true;
          if (o.name === 'Head') {
            this.glbHead = o;
            this.deaths.setHead('pug', o);
          }
        });
        pug.add(gltf.scene);
        this.rigArm('pug', gltf.scene, table);
      },
      undefined,
      () => {
        /* keep the hand-built pug if the model can't be loaded */
      },
    );

    // the cup of coffee, on a saucer in front of him
    const cupX = 0.15;
    const cupZ = 0.67;
    put(new THREE.CylinderGeometry(0.075, 0.075, 0.008, 24), white, props, cupX, tableY + 0.004, cupZ);
    const profile = [
      [0, 0],
      [0.04, 0],
      [0.046, 0.005],
      [0.046, 0.09],
      [0.04, 0.09],
      [0.04, 0.012],
      [0, 0.012],
    ].map(([x, y]) => new THREE.Vector2(x, y));
    const mugMat = this.own(new THREE.MeshStandardMaterial({ color: '#f2efe6', roughness: 0.3, side: THREE.DoubleSide }));
    put(new THREE.LatheGeometry(profile, 24), mugMat, props, cupX, tableY + 0.008, cupZ);
    put(new THREE.CircleGeometry(0.039, 20), this.own(new THREE.MeshStandardMaterial({ color: '#2a1408', roughness: 0.15 })), props, cupX, tableY + 0.08, cupZ).rotation.x = -Math.PI / 2;
    const handle = put(new THREE.TorusGeometry(0.024, 0.006, 8, 14, Math.PI), mugMat, props, cupX + 0.046, tableY + 0.055, cupZ);
    handle.rotation.z = -Math.PI / 2;

    // drifting cigarette smoke and coffee steam
    const [pc, pg] = makeCanvas(64, 64);
    const grad = pg.createRadialGradient(32, 32, 2, 32, 32, 30);
    grad.addColorStop(0, 'rgba(255,255,255,0.9)');
    grad.addColorStop(1, 'rgba(255,255,255,0)');
    pg.fillStyle = grad;
    pg.fillRect(0, 0, 64, 64);
    const puffTex = this.texture(pc);
    const emberBase = v3(0.08, 0.71, 0.39);
    const cupBase = v3(cupX, tableY + 0.1, cupZ);
    const addPuff = (base: THREE.Vector3, color: string, n: number, rate: number, rise: number, drift: number, size: number, max: number, parent: THREE.Object3D, smoke: boolean) => {
      for (let i = 0; i < n; i++) {
        const mat = this.own(new THREE.SpriteMaterial({ map: puffTex, color, transparent: true, depthWrite: false, opacity: 0 }));
        const s = new THREE.Sprite(mat);
        parent.add(s);
        this.puffs.push({ s, base, rate, phase: i / n, rise, drift, size, max, smoke });
      }
    };
    addPuff(emberBase, '#d8d8d8', 10, 0.18, 0.6, 0.18, 0.05, 0.45, pug, true);
    addPuff(cupBase, '#ffffff', 6, 0.35, 0.22, 0.03, 0.03, 0.4, props, false);
  }

  private buildBlackjackTable(at: THREE.Vector3, rotY: number, hero: boolean): void {
    const group = new THREE.Group();
    group.position.copy(at);
    group.rotation.y = rotY;
    this.scene.add(group);

    const dark = this.std('#16191a', 0.6);
    const shell = createTableShell((o) => this.own(o), this.renderer.capabilities.getMaxAnisotropy());
    group.add(shell.group);

    // printed markings
    const [marks, g] = makeCanvas(1536, 972);
    g.textAlign = 'center';
    g.textBaseline = 'alphabetic';
    g.fillStyle = 'rgba(210,169,79,0.9)';
    g.font = '600 64px Georgia, serif';
    drawArcText(g, 'BLACKJACK PAYS 3 TO 2', 768, 1228, 768, 12);
    g.fillStyle = 'rgba(250,246,236,0.75)';
    g.font = '400 40px Georgia, serif';
    drawArcText(g, 'Dealer must stand on all 17s', 768, 1228, 700, 6);
    g.strokeStyle = 'rgba(210,169,79,0.8)';
    g.lineWidth = 6;
    for (const [x, z] of [[-0.78, 0.5], [0, 0.6], [0.78, 0.5]]) {
      g.beginPath();
      g.arc(768 + x * 512, ((z + 0.95) / 1.9) * 972, 56, 0, Math.PI * 2);
      g.stroke();
    }
    const markings = this.add(
      new THREE.PlaneGeometry(3, 1.9),
      this.own(new THREE.MeshStandardMaterial({ map: this.texture(marks), transparent: true, roughness: 1 })),
      group,
      false,
    );
    markings.rotation.x = -Math.PI / 2;
    markings.position.y = 0.902;

    // chip rack, chips and cards
    this.add(new THREE.BoxGeometry(1.3, 0.04, 0.26), dark, group).position.set(0, 0.92, -0.78);
    const chipGeo = this.own(new THREE.CylinderGeometry(0.024, 0.024, 0.0042, 24));
    const colors = ['#9e1f32', '#1f3b63', '#232a26', '#5b2a7a'];
    colors.forEach((color, i) => {
      const mats = this.chipMaterials(color);
      for (const col of [0, 1]) {
        const x = -0.5 + (i * 2 + col) * 0.14;
        for (let j = 0; j < 6; j++) {
          const chip = new THREE.Mesh(chipGeo, mats);
          chip.position.set(x, 0.945 + j * 0.0044, -0.78);
          chip.castShadow = true;
          group.add(chip);
        }
      }
    });

    if (hero) {
      const mats = this.chipMaterials('#232a26');
      for (let j = 0; j < 4; j++) {
        const chip = new THREE.Mesh(chipGeo, mats);
        chip.position.set(0, 0.9 + 0.0021 + j * 0.0044, 0.6);
        chip.castShadow = true;
        group.add(chip);
      }
      const cardGeo = this.own(new THREE.BoxGeometry(0.063, 0.0008, 0.089));
      const place = (rank: string, suit: string, faceUp: boolean, x: number, z: number, yaw: number, y: number) => {
        const card = new THREE.Mesh(cardGeo, this.cardMaterials(rank, suit, faceUp));
        card.position.set(x, y, z);
        card.rotation.y = yaw;
        card.castShadow = true;
        group.add(card);
      };
      place('K', '♠', true, -0.04, -0.4, 0.05, 0.9012);
      place('', '', false, 0.04, -0.4, -0.03, 0.9012);
      place('A', '♥', true, -0.03, 0.28, 0.1, 0.9012);
      place('9', '♣', true, 0.03, 0.28, -0.08, 0.9022);
    } else {
      // a closed table
      const [closed, c] = makeCanvas(512, 128);
      c.fillStyle = '#16191a';
      c.fillRect(0, 0, 512, 128);
      c.strokeStyle = '#d2a94f';
      c.lineWidth = 6;
      c.strokeRect(6, 6, 500, 116);
      c.fillStyle = '#d2a94f';
      c.textAlign = 'center';
      c.textBaseline = 'middle';
      c.font = '700 54px Georgia, serif';
      c.fillText('TABLE CLOSED', 256, 66);
      const sign = this.add(
        new THREE.PlaneGeometry(0.5, 0.125),
        this.own(new THREE.MeshBasicMaterial({ map: this.texture(closed), side: THREE.DoubleSide })),
        group,
        false,
      );
      sign.position.set(0, 1.02, 0.2);
    }

    // solid for walking: the table plus a little room around it
    const cos = Math.abs(Math.cos(rotY));
    const sin = Math.abs(Math.sin(rotY));
    const hx = 1.62 * cos + 1.07 * sin;
    const hz = 1.62 * sin + 1.07 * cos;
    this.colliders.push({ x: at.x, z: at.z, hx: hx + 0.05, hz: hz + 0.05 });
  }
}
