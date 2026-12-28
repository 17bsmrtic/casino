import * as THREE from 'three';
import { drawCardBack, drawCardFace } from './poker/card-art';
import {
  ActionRecord,
  Card,
  EliminationKind,
  KILL_TIMELINE,
  PokerSnapshot,
  SEAT_CHAIR,
  SEAT_ORDER,
  SeatId,
  SeatState,
  ShowdownResult,
  Street,
} from './poker/poker-types';
import { ChipCarry, ChipPile, ChipSet } from './poker/poker-chips';
import type { ArmRig } from './poker/poker-arms';
import type { PlayerHands } from './poker/player-hands';
import { ALLAN_SPOTS } from './poker/allan-character';
import type { SeatShow, ShowTiming } from './poker/allan-character';

/**
 * Renders a live Texas Hold'em hand on the poker table group of the casino floor:
 * community cards, hole cards, chip stacks, bet piles, the pot, the dealer button,
 * the active-seat glow, thinking dots and speech bubbles.
 *
 * Pure Three.js. Everything is built once; per-frame work only moves pre-allocated objects.
 * All coordinates are table-local (the table group's origin is the middle of the felt, y = 0 is the floor).
 */

export interface PokerTableGeometry {
  /** Half-width (x) of the felt ellipse. */
  A: number;
  /** Half-depth (z) of the felt ellipse. */
  B: number;
  /** Height of the table top. */
  TOP: number;
}

const CARD_W = 0.063;
const CARD_H = 0.088;
/** Tones the printed colours down for the strong lamp over the table (linear r, g, b). */
const CARD_TINT = new THREE.Color(0.36, 0.335, 0.3);
/** The same cards held up in front of the player's eyes: the lamp hardly reaches their faces there, so they get lighter ink and paper. */
const HELD_TINT = new THREE.Color(0.66, 0.62, 0.56);
const SCALE_BOARD = 1.93;
const SCALE_HOLE = 1.42;
const BOARD_SPACING = 0.155;
const BOARD_Z = 0.05;

/** The decorative stacks of the quiet table: everybody starts a tournament with STARTING_STACK (200). */
const IDLE_STACK: Readonly<Record<SeatId, number>> = { pug: 200, tilt: 200, fox: 200, allan: 200, fish: 200, player: 200 };
/** What a busted AI mutters on his way out (bubble over his chair). The human has no bubble. */
const BUST_LINE: Readonly<Record<SeatId, string>> = {
  pug: "Bah! Beginner's luck...",
  tilt: 'ARRRGH!!!',
  fox: 'Easy come, easy go.',
  fish: 'Glub... I am out!',
  allan: 'One more hand... just ONE more!',
  player: '',
};
const BUBBLE_Y: Readonly<Record<SeatId, number>> = { pug: 1.7, tilt: 2.4, fox: 2.2, allan: 2.0, fish: 1.75, player: 1.6 };
/**
 * The little caption that floats beside the Tilt Monster's head when his meter moves ("+8%  beaten by You"): its height, and how far
 * it sits sideways (metres along the ring, towards the player's side so it is in view from the player's chair). His speech bubble
 * is above his tilt bar (the bar is drawn by TiltCharacter), the caption is next to the bar.
 */
const TILT_CAPTION_Y = 1.95;
const TILT_CAPTION_SIDE = 0.8;

const easeInOut = (t: number) => (t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2);
const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);

/** Where each seat's chips live, in the character's own frame: lx sideways (the working hand is at -x), d forward from the chair. */
interface Spot {
  lx: number;
  d: number;
}
interface SeatSpots {
  stack: Spot;
  bet: Spot;
}
const SPOTS: Readonly<Record<SeatId, SeatSpots>> = {
  // chosen so each character can reach them (the fish is small)
  // (far enough out that the whole forearm, not just the hand, is already past the rail when it reaches them)
  pug: { stack: { lx: -0.22, d: 0.76 }, bet: { lx: -0.16, d: 0.9 } },
  // a big brute with long arms; his working hand is at -x and his pistol lies at x = +0.05, z = 0.95, so his chips stay on the right
  tilt: { stack: { lx: -0.34, d: 0.8 }, bet: { lx: -0.22, d: 0.98 } },
  fox: { stack: { lx: -0.2, d: 0.88 }, bet: { lx: -0.16, d: 1.04 } },
  fish: { stack: { lx: -0.1, d: 0.74 }, bet: { lx: -0.08, d: 0.84 } },
  // All-In Allan: his rigid arms rest on the rail; the stack lies just past it, where he can sweep it in with both arms
  allan: ALLAN_SPOTS,
  // the player's own chips sit just beyond the rail where the camera can see them
  player: { stack: { lx: -0.34, d: 0.92 }, bet: { lx: -0.06, d: 1.14 } },
};
/** The table is solid: its rail (top at RAIL_Y) begins EDGE metres in front of a character and ends RAIL_IN metres
 *  in front of him, then the felt is at the table top. Hands travel at least HOVER above the rail until the forearm
 *  behind them (`wrist` metres behind the palm) is past it too. */
const EDGE = 0.44;
const RAIL_IN = 0.65;
const RAIL_Y = 0.99;
const HOVER = 0.045;
const WRIST_BACK: Readonly<Record<SeatId, number>> = { pug: 0.06, tilt: 0.1, fox: 0.06, allan: 0.1, fish: 0.26, player: 0 };
/** Seats whose authored resting arm lies inside the rail: resting hand (character-local x, world y, d) set by IK. */
const IK_REST: Partial<Record<SeatId, [number, number, number]>> = { pug: [-0.2, 1.0, 0.5], fox: [-0.2, 1.0, 0.5], tilt: [-0.2, 1.0, 0.5] };
/** Seconds of each part of a bet: reach, grab, push forward, let go, return. */
const REACH = { reach: 0.55, grab: 0.25, push: 0.55, rel: 0.15, back: 0.6 };
/** How far each character bends forward to reach (the tilt monster is a bulky brute with long arms and leans a little less). */
const BEND_SCALE: Readonly<Record<SeatId, number>> = { pug: 1, tilt: 0.7, fox: 1, allan: 1, fish: 1, player: 0 };
/** The player's right hand (see PlayerHands) is quicker: nobody wants to wait for his own bet. */
const MY_HAND = { reach: 0.24, grab: 0.1, push: 0.42, rel: 0.1, back: 0.4 };
const NO_ARM = { reach: 0.04, grab: 0.1, push: 0.45, rel: 0.05, back: 0 };

interface Frame {
  ox: number;
  oz: number;
  yaw: number;
  c: number;
  s: number;
}

interface Gesture {
  seat: SeatId;
  kind: 'chips' | 'check' | 'fold';
  t: number;
  amount: number;
  grabbed: boolean;
  released: boolean;
  mucked: boolean;
  /** The bet this seat will have once the chips are down (kind 'chips'). */
  betAfter: number;
  /** Played by the character itself (a SeatShow, e.g. All-In Allan): the view only moves the chips / cards on this timeline. */
  show: ShowTiming | null;
}

/** The Fox's card steal: his arm stretches across the table, swaps one of the human's hole cards for one of his, and snaps back. */
interface Steal {
  /** seconds since the steal began (< 0: waiting for the dealt cards to land) */
  t: number;
  /** the human's slot that holds the stolen card, the Fox's slot whose card he hands over */
  pSlot: number;
  fSlot: number;
  taken: Card;
  given: Card;
  /** where the two cards lie (table space) and their yaw */
  p: THREE.Vector3;
  pYaw: number;
  f: THREE.Vector3;
  fYaw: number;
  /** the hand when the steal began */
  start: THREE.Vector3;
  picked: boolean;
  swapped: boolean;
  laid: boolean;
}

/** Timeline of the steal (seconds): hand up over his own card, pick it up, whip across, swap, whip back, lay it down, rest. */
const STEAL = { up: 0.3, pick: 0.45, go: 1.05, drop: 1.25, swap: 1.15, back: 1.95, lay: 2.15, rest: 2.45 } as const;
/** How far the Fox's rubber arm may telescope while stealing. */
const STEAL_STRETCH = 9;

interface Flight {
  carry: ChipCarry;
  amount: number;
  from: THREE.Vector3;
  to: THREE.Vector3;
  t: number;
  delay: number;
  dur: number;
  started: boolean;
  /** 'sweep' = bet pile into the pot; 'pay' = pot to a winner's stack; 'loot' = a shot victim's stack to the Tilt Monster's stack. */
  kind: 'sweep' | 'pay' | 'loot';
  counted: boolean;
  /** The seat whose pile receives the chips (sweep: the bettor; pay / loot: the winner / the looter). */
  seat: SeatId;
  /** Loot only: the seat the chips leave. */
  src?: SeatId;
}

function makeCanvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  return [canvas, canvas.getContext('2d')!];
}

function roundedRect(g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  g.beginPath();
  g.moveTo(x + r, y);
  g.lineTo(x + w - r, y);
  g.arcTo(x + w, y, x + w, y + r, r);
  g.lineTo(x + w, y + h - r);
  g.arcTo(x + w, y + h, x + w - r, y + h, r);
  g.lineTo(x + r, y + h);
  g.arcTo(x, y + h, x, y + h - r, r);
  g.lineTo(x, y + r);
  g.arcTo(x, y, x + r, y, r);
  g.closePath();
}

/* -------------------------------------------------------------------------- */
/*  Pieces                                                                    */
/* -------------------------------------------------------------------------- */

/** A two-sided card lying on the table that can slide and flip. */
class CardSlot {
  readonly group = new THREE.Group();
  readonly front: THREE.Mesh;
  readonly back: THREE.Mesh;
  card = -1;
  faceUp = false;
  shown = false;
  hideWhenDone = false;
  t = 1;
  delay = 0;
  dur = 0.5;
  lift = 0.08;
  fx = 0;
  fy = 0;
  fz = 0;
  fYaw = 0;
  fFlip = 0;
  tx = 0;
  ty = 0;
  tz = 0;
  tYaw = 0;
  tFlip = 0;
  /** >= 0: the card flies face down and only turns over (to tFlip) this many seconds after it has landed: the human's own cards */
  peek = -1;
  private peekWait = 0;
  private peekT = 1;

  /** Still sliding or turning over. */
  get busy(): boolean {
    return this.shown && (this.t < 1 || this.peekT < 1);
  }

  /** After landing face down: a short wait, then the card is lifted at one edge and turned face up. */
  private stepPeek(dt: number): void {
    if (this.peekWait > 0) {
      this.peekWait -= dt;
      return;
    }
    this.peekT = Math.min(1, this.peekT + dt / 0.38);
    const e = easeInOut(this.peekT);
    const g = this.group;
    g.position.y = this.ty + 0.035 * Math.sin(Math.PI * this.peekT);
    g.rotation.x = Math.PI + (this.tFlip - Math.PI) * e;
  }

  /** Stops a pending turn-over (the card is being placed some other way). */
  cancelPeek(): void {
    this.peek = -1;
    this.peekT = 1;
  }

  constructor(geo: THREE.BufferGeometry, backMat: THREE.Material) {
    // yaw first, then the flip around the card's width axis
    this.group.rotation.order = 'YXZ';
    this.front = new THREE.Mesh(geo, backMat);
    this.front.rotation.x = -Math.PI / 2;
    this.front.position.y = 0.0006;
    this.back = new THREE.Mesh(geo, backMat);
    this.back.rotation.x = Math.PI / 2;
    this.back.position.y = -0.0006;
    this.group.add(this.front);
    this.group.add(this.back);
    this.group.visible = false;
  }

  step(dt: number): void {
    if (!this.shown) return;
    if (this.t >= 1) {
      if (this.peekT < 1) this.stepPeek(dt);
      return;
    }
    if (this.delay > 0) {
      this.delay -= dt;
      if (this.delay > 0) return;
    }
    this.t = Math.min(1, this.t + dt / this.dur);
    const e = easeInOut(this.t);
    const g = this.group;
    g.position.set(
      this.fx + (this.tx - this.fx) * e,
      this.fy + (this.ty - this.fy) * e + this.lift * Math.sin(Math.PI * this.t),
      this.fz + (this.tz - this.fz) * e,
    );
    const flip = this.peek >= 0 ? this.fFlip : this.fFlip + (this.tFlip - this.fFlip) * e;
    g.rotation.set(flip, this.fYaw + (this.tYaw - this.fYaw) * e, 0);
    if (this.t >= 1 && this.peek >= 0) {
      this.peekWait = this.peek;
      this.peekT = 0;
      this.peek = -1;
    }
    if (this.t >= 1 && this.hideWhenDone) {
      this.shown = false;
      this.hideWhenDone = false;
      g.visible = false;
    }
  }
}

interface BubbleTheme {
  fill: string;
  stroke: string;
  ink: string;
  /** metres the bubble floats up over its lifetime */
  rise: number;
}
const BUBBLE_PLAIN: BubbleTheme = { fill: 'rgba(250,246,236,0.97)', stroke: '#d2a94f', ink: '#1b0a0d', rise: 0 };
/** The Tilt Monster's meter captions: dark red, like his bar. */
const BUBBLE_TILT_UP: BubbleTheme = { fill: 'rgba(52,10,14,0.96)', stroke: '#ff6a3d', ink: '#ffe3cf', rise: 0.14 };
const BUBBLE_TILT_DOWN: BubbleTheme = { fill: 'rgba(14,40,30,0.96)', stroke: '#6fcf97', ink: '#dcf5e5', rise: 0.14 };

/** A speech bubble sprite whose canvas is repainted whenever new text is shown. */
class Bubble {
  readonly sprite: THREE.Sprite;
  private readonly canvas: HTMLCanvasElement;
  private readonly g: CanvasRenderingContext2D;
  private readonly tex: THREE.CanvasTexture;
  private readonly mat: THREE.SpriteMaterial;
  private life = 0;
  private total = 1;
  private rise = 0;
  private baseY = 0;

  constructor(private readonly w: number, private readonly h: number) {
    [this.canvas, this.g] = makeCanvas(w, h);
    this.tex = new THREE.CanvasTexture(this.canvas);
    this.tex.colorSpace = THREE.SRGBColorSpace;
    this.mat = new THREE.SpriteMaterial({ map: this.tex, transparent: true, depthTest: false, depthWrite: false });
    this.sprite = new THREE.Sprite(this.mat);
    this.sprite.center.set(0.5, 0);
    this.sprite.scale.set(w * 0.002, h * 0.002, 1);
    this.sprite.renderOrder = 20;
    this.sprite.visible = false;
  }

  /** Where the bubble sits when it has not floated up yet. */
  setBase(y: number): void {
    this.baseY = y;
    this.sprite.position.y = y;
  }

  show(text: string, seconds: number, theme: BubbleTheme = BUBBLE_PLAIN): void {
    const { g, w, h } = this;
    g.clearRect(0, 0, w, h);
    const fs = text.length > 26 ? 30 : 38;
    g.font = `700 ${fs}px Georgia, serif`;
    const maxW = w - 60;
    const lines: string[] = [];
    let cur = '';
    for (const word of text.split(' ')) {
      const next = cur ? `${cur} ${word}` : word;
      if (cur && g.measureText(next).width > maxW) {
        lines.push(cur);
        cur = word;
      } else {
        cur = next;
      }
    }
    if (cur) lines.push(cur);
    const shown = lines.slice(0, 3);
    const lh = fs * 1.2;
    let textW = 0;
    for (const line of shown) textW = Math.max(textW, g.measureText(line).width);
    const bw = Math.min(w - 8, textW + 44);
    const bh = shown.length * lh + 24;
    const bx = (w - bw) / 2;
    const by = h - 22 - bh;
    roundedRect(g, bx, by, bw, bh, 18);
    g.fillStyle = theme.fill;
    g.fill();
    g.lineWidth = 4;
    g.strokeStyle = theme.stroke;
    g.stroke();
    g.beginPath();
    g.moveTo(w / 2 - 12, by + bh - 1);
    g.lineTo(w / 2, h - 3);
    g.lineTo(w / 2 + 12, by + bh - 1);
    g.closePath();
    g.fillStyle = theme.fill;
    g.fill();
    g.fillStyle = theme.ink;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    shown.forEach((line, i) => g.fillText(line, w / 2, by + 12 + lh * (i + 0.5)));
    this.tex.needsUpdate = true;
    this.life = seconds;
    this.total = Math.max(0.01, seconds);
    this.rise = theme.rise;
    if (theme.rise > 0) this.sprite.position.y = this.baseY;
    this.mat.opacity = 1;
    this.sprite.visible = true;
  }

  hide(): void {
    this.life = 0;
    this.sprite.visible = false;
  }

  update(dt: number): void {
    if (this.life <= 0) return;
    this.life -= dt;
    if (this.life <= 0) {
      this.sprite.visible = false;
      return;
    }
    this.mat.opacity = Math.min(1, this.life / 0.3);
    if (this.rise > 0) this.sprite.position.y = this.baseY + this.rise * (1 - this.life / this.total);
  }

  dispose(): void {
    this.tex.dispose();
    this.mat.dispose();
  }
}

interface SeatLayout {
  chairX: number;
  chairZ: number;
  stackX: number;
  stackZ: number;
  cardX: number;
  cardZ: number;
  betX: number;
  betZ: number;
  buttonX: number;
  buttonZ: number;
  glowX: number;
  glowZ: number;
}

/* -------------------------------------------------------------------------- */
/*  The table view                                                            */
/* -------------------------------------------------------------------------- */

export class PokerTableView {
  private readonly root = new THREE.Group();
  private readonly toDispose: Array<{ dispose(): void }> = [];
  private readonly TOP: number;
  private readonly layout = {} as Record<SeatId, SeatLayout>;

  private readonly cardGeo: THREE.PlaneGeometry;
  private readonly backTex: THREE.CanvasTexture;
  private readonly backMat: THREE.MeshLambertMaterial;
  private readonly faceMats: Array<THREE.MeshLambertMaterial | undefined> = [];
  private nextFace = 0;
  private faceWait = 0;
  private readonly maxAniso: number;

  private readonly board: CardSlot[] = [];
  private readonly hole = {} as Record<SeatId, [CardSlot, CardSlot]>;
  private readonly allSlots: CardSlot[] = [];
  private readonly chipSet: ChipSet;
  private readonly stackPile = {} as Record<SeatId, ChipPile>;
  private readonly betPile = {} as Record<SeatId, ChipPile>;
  private readonly potPile: ChipPile;
  /** The small caption that floats over the Tilt Monster's head when his meter moves. */
  private readonly tiltBubble: Bubble;
  private readonly carry = {} as Record<SeatId, ChipCarry>;
  private readonly frame = {} as Record<SeatId, Frame>;
  private readonly arms: Partial<Record<SeatId, ArmRig>> = {};
  /** The player's own hands: they hold his cards and push his chips (null = no model: the cards stay on the table). */
  private hands: PlayerHands | null = null;
  /** Characters that play some gestures themselves (All-In Allan: his all-in, fold and check). */
  private readonly shows: Partial<Record<SeatId, SeatShow>> = {};
  /** Seats whose piles are hopping because somebody slammed the table (reset to the table top when it is over). */
  private bounceSeat: SeatId | null = null;
  private readonly shoulder0: Partial<Record<SeatId, THREE.Vector3>> = {};
  private readonly spotSide: Record<SeatId, number> = { pug: 1, tilt: 1, fox: 1, allan: 1, fish: 1, player: 1 };
  private readonly gestures = new Map<SeatId, Gesture>();
  /** Seats whose arm somebody else is driving right now (the Tilt Monster while he shoots): their gestures are paused. */
  private readonly armBusy: Record<SeatId, boolean> = { pug: false, tilt: false, fox: false, allan: false, fish: false, player: false };
  /** The Fox's card steal in progress (see onCardSwap). */
  private steal: Steal | null = null;
  /** Hands are being shown (showdown, all-in run-out): only then do the human's cards lie face up on the table. */
  private handsShown = false;
  /** > 0: seconds until the player tosses the cards of a hand he won without showing them. */
  private softFold = 0;
  /** The faces of the two cards in the player's hand (see HELD_TINT). */
  private readonly heldMats: THREE.MeshLambertMaterial[] = [];
  /** This hand ended without a showdown (with hands: the winner's cards stay hidden). */
  private unshown = false;
  /** He folded while the Fox was stealing one of his cards: they are thrown as soon as the Fox is done. */
  private foldLater = false;
  private readonly stealPts = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
  /** Shot dead: no cards, no chips in play, no bubbles, never reaches for chips again until the table is reset. */
  private readonly dead: Record<SeatId, boolean> = { pug: false, tilt: false, fox: false, allan: false, fish: false, player: false };
  /** Seconds since the shot event for the victim (-1 = nobody). The leftovers on the table vanish when the death is over. */
  private readonly deathClock: Record<SeatId, number> = { pug: -1, tilt: -1, fox: -1, allan: -1, fish: -1, player: -1 };
  /** Busted (or shot) out of the tournament: no cards, no chips, no bubbles, no arms, no button, no glow until the next tournament. */
  private readonly out: Record<SeatId, boolean> = { pug: false, tilt: false, fox: false, allan: false, fish: false, player: false };
  /** The `loot` event of this shot victim has arrived (otherwise his stack pile is cleared a moment after he is down). */
  private readonly looted: Record<SeatId, boolean> = { pug: false, tilt: false, fox: false, allan: false, fish: false, player: false };
  private lastPhase = 'away';
  /** The seat the active-seat glow sits at. */
  private glowSeat: SeatId | null = null;
  private tilt = 0;
  private readonly flights: Flight[] = [];
  private readonly flightCarries: ChipCarry[] = [];

  // what the snapshot says ...
  private readonly tStack: Record<SeatId, number> = { pug: 0, tilt: 0, fox: 0, allan: 0, fish: 0, player: 0 };
  private readonly tBet: Record<SeatId, number> = { pug: 0, tilt: 0, fox: 0, allan: 0, fish: 0, player: 0 };
  private tPot = 0;
  // ... and what is drawn while a hand is still moving chips about
  private readonly hStack: Record<SeatId, number | null> = { pug: null, tilt: null, fox: null, allan: null, fish: null, player: null };
  private readonly hBet: Record<SeatId, number | null> = { pug: null, tilt: null, fox: null, allan: null, fish: null, player: null };
  private readonly stackPending: Record<SeatId, number> = { pug: 0, tilt: 0, fox: 0, allan: 0, fish: 0, player: 0 };
  private potAdjust = 0;
  private settle: { winners: Array<{ seat: SeatId; won: number }>; uncontested: boolean } | null = null;
  private readonly tmpA = new THREE.Vector3();
  private readonly tmpB = new THREE.Vector3();
  private readonly tmpC = new THREE.Vector3();
  private readonly tmpD = new THREE.Vector3();
  private readonly button: THREE.Mesh;
  private readonly glow: THREE.Mesh;
  private readonly glowMat: THREE.MeshBasicMaterial;
  private readonly bubbles = {} as Record<SeatId, Bubble>;
  private readonly dealerBubble: Bubble;
  private readonly think = {} as Record<SeatId, THREE.Sprite>;
  private readonly thinkMats: THREE.SpriteMaterial[] = [];

  private readonly deckX = -0.45;
  private readonly deckZ = -0.62;
  private readonly deckY: number;
  private readonly potX = 0;
  private readonly potZ = -0.3;

  private time = 0;
  private idle = true;
  private handNumber = -1;
  private btnX = 0;
  private btnZ = 0;
  private thinkFrame = -1;

  constructor(
    private readonly table: THREE.Group,
    geo: PokerTableGeometry,
    maxAnisotropy = 4,
  ) {
    const { A, B, TOP } = geo;
    this.TOP = TOP;
    this.maxAniso = maxAnisotropy;
    this.deckY = TOP + 0.03;
    table.add(this.root);

    // ---- per-seat layout ----------------------------------------------------
    for (const seat of SEAT_ORDER) {
      const i = SEAT_CHAIR[seat];
      const th = -Math.PI / 2 + ((i + 1) * Math.PI * 2) / 10;
      const sx = Math.cos(th);
      const sz = Math.sin(th);
      this.frame[seat] = {
        ox: sx * (A + 0.62) + sx * 0.05,
        oz: sz * (B + 0.55) + sz * 0.05,
        yaw: Math.atan2(-sx, -sz),
        c: Math.cos(Math.atan2(-sx, -sz)),
        s: Math.sin(Math.atan2(-sx, -sz)),
      };
      this.layout[seat] = {
        chairX: sx * (A + 0.62),
        chairZ: sz * (B + 0.55),
        stackX: sx * A * 0.7,
        stackZ: sz * B * 0.7,
        cardX: sx * A * 0.46,
        cardZ: sz * B * 0.46,
        betX: sx * A * 0.3,
        betZ: sz * B * 0.3,
        buttonX: sx * A * 0.6 - sz * 0.2,
        buttonZ: sz * B * 0.6 + sx * 0.12,
        glowX: sx * A * 0.58,
        glowZ: sz * B * 0.58,
      };
    }
    // the player's own cards lie further in, so the chips in front of them are in the camera's view
    {
      const f = this.frame.player;
      this.layout.player.cardX = f.ox + 1.31 * f.s;
      this.layout.player.cardZ = f.oz + 1.31 * f.c;
    }

    // ---- shared card assets -------------------------------------------------
    this.cardGeo = this.own(new THREE.PlaneGeometry(CARD_W, CARD_H));
    this.backTex = this.own(new THREE.CanvasTexture(drawCardBack()));
    this.backTex.colorSpace = THREE.SRGBColorSpace;
    this.backTex.anisotropy = maxAnisotropy;
    this.backMat = this.own(new THREE.MeshLambertMaterial({ map: this.backTex, color: CARD_TINT, alphaTest: 0.5 }));

    for (let i = 0; i < 5; i++) {
      const slot = new CardSlot(this.cardGeo, this.backMat);
      this.root.add(slot.group);
      this.board.push(slot);
      this.allSlots.push(slot);
    }
    for (const seat of SEAT_ORDER) {
      const a = new CardSlot(this.cardGeo, this.backMat);
      const b = new CardSlot(this.cardGeo, this.backMat);
      this.root.add(a.group);
      this.root.add(b.group);
      this.hole[seat] = [a, b];
      this.allSlots.push(a, b);
    }

    // ---- deck ----------------------------------------------------------------
    const sideMat = this.own(new THREE.MeshStandardMaterial({ color: '#e9e4d3', roughness: 0.7 }));
    const deck = new THREE.Mesh(
      this.own(new THREE.BoxGeometry(CARD_W * 1.1, 0.03, CARD_H * 1.1)),
      [sideMat, sideMat, this.backMat, this.backMat, sideMat, sideMat],
    );
    deck.position.set(this.deckX, TOP + 0.019, this.deckZ);
    this.root.add(deck);

    // ---- chips ---------------------------------------------------------------
    this.chipSet = this.own(new ChipSet(maxAnisotropy));
    SEAT_ORDER.forEach((seat, i) => {
      this.stackPile[seat] = new ChipPile(this.chipSet, 'stack', 11 + i);
      this.betPile[seat] = new ChipPile(this.chipSet, 'bet', 31 + i);
      this.carry[seat] = new ChipCarry(this.chipSet);
      this.root.add(this.stackPile[seat].group, this.betPile[seat].group, this.carry[seat].group);
      this.placePiles(seat);
    });
    this.potPile = new ChipPile(this.chipSet, 'pot', 7);
    this.potPile.group.position.set(this.potX, TOP, this.potZ);
    this.root.add(this.potPile.group);
    for (let i = 0; i < 14; i++) {
      const c = new ChipCarry(this.chipSet);
      this.root.add(c.group);
      this.flightCarries.push(c);
    }

    // ---- dealer button -------------------------------------------------------
    const [dc, dg] = makeCanvas(64, 64);
    dg.fillStyle = '#f4f0e2';
    dg.fillRect(0, 0, 64, 64);
    dg.fillStyle = '#1b0a0d';
    dg.textAlign = 'center';
    dg.textBaseline = 'middle';
    dg.font = '700 44px Georgia, serif';
    dg.fillText('D', 32, 35);
    const dTex = this.own(new THREE.CanvasTexture(dc));
    dTex.colorSpace = THREE.SRGBColorSpace;
    const discSide = this.own(new THREE.MeshStandardMaterial({ color: '#f4f0e2', roughness: 0.4 }));
    const discTop = this.own(new THREE.MeshStandardMaterial({ map: dTex, roughness: 0.4 }));
    this.button = new THREE.Mesh(this.own(new THREE.CylinderGeometry(0.04, 0.04, 0.012, 24)), [discSide, discTop, discSide]);
    this.button.position.set(0, TOP + 0.012, 0);
    this.root.add(this.button);

    // ---- active seat glow ----------------------------------------------------
    const [gc, gg] = makeCanvas(128, 128);
    const grad = gg.createRadialGradient(64, 64, 4, 64, 64, 62);
    grad.addColorStop(0, 'rgba(255,214,120,0.95)');
    grad.addColorStop(0.55, 'rgba(255,190,80,0.45)');
    grad.addColorStop(1, 'rgba(255,190,80,0)');
    gg.fillStyle = grad;
    gg.fillRect(0, 0, 128, 128);
    const glowTex = this.own(new THREE.CanvasTexture(gc));
    glowTex.colorSpace = THREE.SRGBColorSpace;
    this.glowMat = this.own(
      new THREE.MeshBasicMaterial({ map: glowTex, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }),
    );
    this.glow = new THREE.Mesh(this.own(new THREE.PlaneGeometry(0.95, 0.6)), this.glowMat);
    this.glow.rotation.x = -Math.PI / 2;
    this.glow.position.y = TOP + 0.0055;
    this.glow.visible = false;
    this.root.add(this.glow);

    // ---- thinking dots ---------------------------------------------------------
    for (let f = 0; f < 3; f++) {
      const [tc, tg] = makeCanvas(192, 96);
      roundedRect(tg, 8, 8, 176, 62, 30);
      tg.fillStyle = 'rgba(250,246,236,0.95)';
      tg.fill();
      tg.lineWidth = 4;
      tg.strokeStyle = '#d2a94f';
      tg.stroke();
      tg.beginPath();
      tg.moveTo(84, 68);
      tg.lineTo(96, 90);
      tg.lineTo(108, 68);
      tg.closePath();
      tg.fillStyle = 'rgba(250,246,236,0.95)';
      tg.fill();
      for (let d = 0; d < 3; d++) {
        tg.fillStyle = d <= f ? '#1b0a0d' : 'rgba(27,10,13,0.22)';
        tg.beginPath();
        tg.arc(54 + d * 42, 39, 11, 0, Math.PI * 2);
        tg.fill();
      }
      const tex = this.own(new THREE.CanvasTexture(tc));
      tex.colorSpace = THREE.SRGBColorSpace;
      this.thinkMats.push(
        this.own(new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false, depthWrite: false })),
      );
    }

    // ---- bubbles ---------------------------------------------------------------
    for (const seat of SEAT_ORDER) {
      const l = this.layout[seat];
      const bubble = new Bubble(420, 150);
      bubble.sprite.position.set(l.chairX * 0.92, BUBBLE_Y[seat], l.chairZ * 0.92);
      this.root.add(bubble.sprite);
      this.bubbles[seat] = bubble;
      this.toDispose.push(bubble);

      const dots = new THREE.Sprite(this.thinkMats[0]);
      dots.center.set(0.5, 0);
      dots.scale.set(0.38, 0.19, 1);
      dots.renderOrder = 20;
      dots.position.set(l.chairX * 0.92, BUBBLE_Y[seat] - 0.05, l.chairZ * 0.92);
      dots.visible = false;
      this.root.add(dots);
      this.think[seat] = dots;
    }
    {
      const l = this.layout.tilt;
      const th = -Math.PI / 2 + ((SEAT_CHAIR.tilt + 1) * Math.PI * 2) / 10;
      this.tiltBubble = new Bubble(380, 130);
      this.tiltBubble.sprite.position.set(
        l.chairX * 0.92 - Math.sin(th) * TILT_CAPTION_SIDE,
        TILT_CAPTION_Y,
        l.chairZ * 0.92 + Math.cos(th) * TILT_CAPTION_SIDE,
      );
      this.tiltBubble.setBase(TILT_CAPTION_Y);
      this.root.add(this.tiltBubble.sprite);
      this.toDispose.push(this.tiltBubble);
    }
    this.dealerBubble = new Bubble(560, 180);
    // beside the dealer's shoulder so the HUD panel at the top of the screen does not cover it
    this.dealerBubble.sprite.position.set(0.95, 1.8, -(B + 0.45));
    this.root.add(this.dealerBubble.sprite);
    this.toDispose.push(this.dealerBubble);

    this.showIdle();
  }

  /* ---------------------------------------------------------------------- */
  /*  Public API                                                            */
  /* ---------------------------------------------------------------------- */

  /** Call every frame with the frame time in seconds. */
  /** `handsDt`: the clock of the player's own hands (they are not fast-forwarded with the rest of a folded hand). */
  update(dt: number, handsDt = dt): void {
    this.prepareFaces();
    this.time += dt;
    for (let i = 0; i < this.allSlots.length; i++) this.allSlots[i].step(dt);

    // the dealer button glides to its seat
    const k = Math.min(1, dt * 8);
    const p = this.button.position;
    p.x += (this.btnX - p.x) * k;
    p.z += (this.btnZ - p.z) * k;

    if (this.glow.visible) this.glowMat.opacity = 0.65 + 0.3 * Math.sin(this.time * 4);

    const frame = Math.floor(this.time * 2.5) % 3;
    if (frame !== this.thinkFrame) {
      this.thinkFrame = frame;
      for (const seat of SEAT_ORDER) {
        const s = this.think[seat];
        if (s.visible) s.material = this.thinkMats[frame];
      }
    }

    for (const seat of SEAT_ORDER) this.bubbles[seat].update(dt);
    this.dealerBubble.update(dt);
    this.tiltBubble.update(dt);
    if (this.gestures.size > 0) this.stepGestures(dt);
    if (this.flights.length > 0) this.stepFlights(dt);
    if (this.steal) this.stepSteal(dt);
    this.stepHands(handsDt);
    this.stepDead(dt);
  }

  /** The Tilt Monster's anger 0..1 as of the latest snapshot / tilt event. */
  get tiltLevel(): number {
    return this.tilt;
  }

  /** Somebody else (the Tilt Monster's shot) takes over / gives back a seat's arm. While busy its chip gestures are paused. */
  setArmBusy(seat: SeatId, busy: boolean): void {
    this.armBusy[seat] = busy;
  }

  /** The Tilt Monster's meter moved: floating caption over his head, e.g. "+8%  beaten by You". */
  onTilt(level: number, delta: number, _cause: SeatId | null, reason: string): void {
    this.tilt = clamp01(level);
    const pct = Math.round(delta * 100);
    if (this.idle || this.dead.tilt || this.out.tilt || Math.abs(pct) < 2) return;
    const why = reason.length > 26 ? reason.slice(0, 25) + '...' : reason;
    this.tiltBubble.show(`${pct > 0 ? '+' : '-'}${Math.abs(pct)}%${why ? '  ' + why : ''}`, 2.8, pct > 0 ? BUBBLE_TILT_UP : BUBBLE_TILT_DOWN);
  }

  /**
   * The kill sequence begins (event `shot`): the victim will be dead. Chip gestures of the shooter and of the victim stop
   * on the spot (their chips are put down), the victim loses speech bubble / thinking dots, and his leftovers on the
   * table vanish when his death is over (KILL_TIMELINE.down).
   */
  onShot(shooter: SeatId, victim: SeatId): void {
    this.cancelSeat(shooter);
    this.cancelSeat(victim);
    if (victim === 'player') this.hands?.drop();
    this.dead[victim] = true;
    this.out[victim] = true;
    this.looted[victim] = false;
    this.deathClock[victim] = 0;
    this.think[victim].visible = false;
    this.bubbles[victim].hide();
    this.glow.visible = false;
  }

  /** Where the resting hand of a seat whose resting arm is posed by IK is (table space); false when its authored pose is the rest. */
  restHand(seat: SeatId, out: THREE.Vector3): boolean {
    if (!IK_REST[seat] || !this.arms[seat]) return false;
    this.restPoint(seat, out);
    return true;
  }

  /** Puts every arm back into its resting pose (after the dead were revived). */
  poseAllRest(): void {
    for (const seat of SEAT_ORDER) if (this.arms[seat]) this.poseRest(seat);
  }

  private cancelSeat(seat: SeatId): void {
    this.finishChips(seat);
    if (this.gestures.get(seat)?.show) this.endBounce();
    this.gestures.delete(seat);
    if (seat === 'player') this.hands?.setRight(this.tmpA, 0);
    this.shows[seat]?.cancel(true);
    this.poseRest(seat);
  }

  /** Cards and bet chips of a seat that was shot vanish (shrink away) once his death animation is over. */
  private stepDead(dt: number): void {
    const fadeStart = KILL_TIMELINE.down / 1000;
    for (const seat of SEAT_ORDER) {
      const c = this.deathClock[seat];
      if (c < 0) continue;
      this.deathClock[seat] = c + dt;
      if (c + dt < fadeStart || c > fadeStart + 0.6) continue;
      const f = clamp01(1 - (c + dt - fadeStart) / 0.45);
      const slots = this.hole[seat];
      for (let i = 0; i < 2; i++) {
        const slot = slots[i];
        if (!slot.shown) continue;
        slot.group.scale.setScalar(SCALE_HOLE * f);
        if (f <= 0.001) {
          slot.shown = false;
          slot.group.visible = false;
        }
      }
      this.betPile[seat].group.scale.setScalar(Math.max(0.001, f));
      if (f <= 0.001) {
        this.hBet[seat] = 0;
        this.betPile[seat].set(0);
      }
    }
    // the victim's stack is not lost: the Tilt Monster takes it when `loot` arrives (onLoot). Should that event never come, it vanishes
    for (const seat of SEAT_ORDER) {
      const c = this.deathClock[seat];
      if (c < 0 || this.looted[seat]) continue;
      const late = fadeStart + 1.2;
      if (c < late || c > late + 0.6) continue;
      const f = clamp01(1 - (c - late) / 0.45);
      this.stackPile[seat].group.scale.setScalar(Math.max(0.001, f));
      if (f <= 0.001) {
        this.hStack[seat] = 0;
        this.stackPile[seat].set(0);
      }
    }
  }

  /** Brings the 3D table in line with the game state. Safe to call after every snapshot. */
  applySnapshot(s: PokerSnapshot): void {
    if (s.phase === 'away') {
      this.lastPhase = s.phase;
      if (!this.idle) this.showIdle();
      return;
    }
    // a new tournament after a finished one (sitDown() in phase 'finished'): everything is restored before the first hand
    if (this.lastPhase === 'finished' && s.phase !== 'finished' && !this.idle) this.showIdle();
    this.lastPhase = s.phase;
    if (this.idle) {
      this.idle = false;
      this.clearCards();
      this.handNumber = -1;
      this.resetChipMotion();
    }
    const newHand = s.handNumber !== this.handNumber;
    if (newHand) {
      this.handsShown = false;
      this.handNumber = s.handNumber;
      this.clearCards();
      this.resetChipMotion();
    }
    this.tilt = clamp01(s.tilt ?? 0);
    for (const st of s.seats) {
      if (st.dead && !this.dead[st.seat]) {
        // shot dead (the `shot` event normally comes first, but never rely on it): whatever he was doing stops
        this.dead[st.seat] = true;
        this.out[st.seat] = true;
        this.cancelSeat(st.seat);
        this.think[st.seat].visible = false;
        this.bubbles[st.seat].hide();
      }
    }

    this.syncBoard(s.board, 0);

    let bets = 0;
    for (const st of s.seats) bets += st.bet;
    const newPot = Math.max(0, s.pot - bets);
    const settling = newHand ? null : this.settle;
    this.settle = null;
    if (!newHand) {
      // bets that vanish from the table: swept into the pot at a new street, or into the pot and on to the winner
      const sweeps: Array<[SeatId, number]> = [];
      for (const st of s.seats) {
        const before = this.effectiveBet(st.seat);
        if (before > 0 && st.bet === 0) sweeps.push([st.seat, before]);
      }
      const prevPot = this.dispPot();
      if (sweeps.length > 0 || settling) this.finishChips();
      this.assignTargets(s, newPot);
      if (settling) this.potAdjust = prevPot - newPot;
      sweeps.forEach(([seat, amount], i) => this.startSweep(seat, amount, !settling, 0.05 + i * 0.08));
      if (settling) this.planPayouts(settling);
    } else {
      this.assignTargets(s, newPot);
    }
    this.refreshPiles();

    const n = SEAT_ORDER.length;
    const bi = Math.max(0, SEAT_ORDER.indexOf(s.button));
    // the human's own cards lie face down like everybody's; they are turned up only when hands are shown (showdown / all-in run-out)
    // (sticky until the next hand: once shown they stay shown)
    if ((s.phase === 'showdown' && !this.unshown) || s.seats.some((o) => o.seat !== 'player' && o.hole !== null)) this.handsShown = true;
    let order = 0;
    for (let j = 1; j <= n; j++) {
      const seat = SEAT_ORDER[(bi + j) % n];
      const st = this.findSeat(s, seat);
      if (!st) continue;
      order += this.syncHole(seat, st, order);

      const thinking = st.thinking && !st.folded && !st.dead && !st.out;
      const dots = this.think[seat];
      if (thinking && !dots.visible) {
        this.bubbles[seat].hide();
        dots.material = this.thinkMats[Math.max(0, this.thinkFrame)];
      }
      dots.visible = thinking;
    }

    // the button always sits at a player who is still in (an out seat never gets it)
    let btn: SeatId = s.button;
    for (let j = 0; j < n && !this.isLive(s, btn); j++) btn = SEAT_ORDER[(SEAT_ORDER.indexOf(btn) + 1) % n];
    const bl = this.layout[btn];
    this.btnX = bl.buttonX;
    this.btnZ = bl.buttonZ;

    if (s.toAct && !this.dead[s.toAct] && !this.out[s.toAct]) {
      const gl = this.layout[s.toAct];
      this.glow.position.x = gl.glowX;
      this.glow.position.z = gl.glowZ;
      this.glow.visible = true;
      this.glowSeat = s.toAct;
    } else {
      this.glow.visible = false;
    }
  }

  /** New community cards (flop = 3 at once). Idempotent with applySnapshot. */
  onBoard(street: Street, cards: Card[]): void {
    if (this.idle) return;
    this.syncBoard(cards, street === 'flop' ? 0 : street === 'turn' ? 3 : 4);
  }

  /** A seat acted: show the caption over that character. */
  onAction(seat: SeatId, record: ActionRecord, text: string): void {
    if (this.dead[seat] || this.out[seat]) return;
    this.think[seat].visible = false;
    // a character with his own show (All-In Allan) plays it; the chips / cards follow its timeline
    const show = this.idle ? undefined : this.shows[seat];
    const allIn = !!show && record.amount > 0 && record.allIn && (record.kind === 'raise' || record.kind === 'call');
    const timing = allIn && show ? show.allIn() : null;
    // no bubble for the human: it would open right in front of his own eyes and fill the screen (the HUD tells him what he did)
    if (seat !== 'player') this.bubbles[seat].show(timing?.line ?? text, timing?.line ? 2.8 : 2.5);
    if (this.idle) return;
    if (record.amount > 0) this.startChips(seat, Math.floor(record.amount), timing);
    else if (seat === 'player' && this.hands?.ready) {
      if (record.kind === 'check') this.hands.knockTable();
      else if (record.kind === 'fold') this.foldMine();
    } else if (record.kind === 'check' && (show || this.arms[seat])) this.startGesture(seat, 'check', show);
    else if (record.kind === 'fold' && (show || this.arms[seat])) this.startGesture(seat, 'fold', show);
  }

  /** The player's own hands (their group belongs to the table). */
  attachHands(hands: PlayerHands): void {
    this.hands = hands;
    hands.bind(this.hole.player[0].group, this.hole.player[1].group);
    this.root.add(hands.group);
  }

  /** Middle of the spot where the player's cards lie. */
  playerCardSpot(out: THREE.Vector3): THREE.Vector3 {
    return out.set(this.layout.player.cardX, this.TOP, this.layout.player.cardZ);
  }

  readonly tableCardScale = SCALE_HOLE;

  /** The player throws his cards away (`soft`: he won without showing them), wherever they are right now. */
  private foldMine(soft = false): void {
    const hands = this.hands;
    const slots = this.hole.player;
    if (!hands || !slots[0].shown || slots[0].hideWhenDone) return;
    if (this.steal) {
      // the Fox still has his paw on them: as soon as he is done
      this.foldLater = true;
      return;
    }
    this.foldLater = false;
    for (const slot of slots) {
      slot.cancelPeek();
      slot.t = 1;
      slot.delay = 0;
    }
    hands.throwCards(soft);
  }

  /** What the player's hands should be doing with his cards. */
  private stepHands(dt: number): void {
    const hands = this.hands;
    if (!hands) return;
    const [a, b] = this.hole.player;
    const has = a.shown && b.shown && !a.hideWhenDone && !this.dead.player && !this.idle;
    const wish = !has || this.foldLater ? (hands.owns ? 'table' : 'none') : this.steal ? 'table' : this.handsShown ? 'show' : 'hold';
    if (this.softFold > 0 && (this.softFold -= dt) <= 0) this.foldMine(true);
    if (this.foldLater && !this.steal) this.foldMine();
    const owned = hands.owns;
    hands.setPresent(!this.idle && !this.dead.player && !this.out.player);
    hands.update(dt, wish, !a.busy && !b.busy);
    if (owned && !hands.owns && !hands.thrown) {
      // laid down: the slots know again how their cards lie
      const up = hands.faceUpOnTable;
      const l = this.layout.player;
      this.hole.player.forEach((slot, c) => {
        slot.faceUp = up;
        slot.tFlip = up ? 0 : Math.PI;
        // the hands were shown while he was still putting them down the other way: turn them over
        if (up !== this.handsShown && !this.steal && !this.dead.player) {
          this.put(slot, slot.card, this.handsShown, l.cardX + (c === 0 ? -0.051 : 0.051), this.TOP + 0.007, l.cardZ, c === 0 ? 0.1 : -0.1, SCALE_HOLE, true, c * 0.1, false, 0.5, false);
        }
      });
    }
    // the faces: bright while they are held up, like every other card once they are on the table
    for (let c = 0; c < 2; c++) {
      const slot = c === 0 ? a : b;
      if (!slot.shown || slot.card < 0) continue;
      const face = this.faceMaterial(slot.card);
      const glow = hands.glow(c);
      if (glow <= 0) {
        if (slot.front.material === this.heldMats[c]) slot.front.material = face;
        continue;
      }
      const held = (this.heldMats[c] ??= this.own(new THREE.MeshLambertMaterial({ color: HELD_TINT, alphaTest: 0.5 })));
      if (held.map !== face.map) {
        const fresh = held.map === null;
        held.map = face.map;
        if (fresh) held.needsUpdate = true;
      }
      held.color.lerpColors(CARD_TINT, HELD_TINT, glow);
      slot.front.material = held;
    }
  }

  /** The player can see his own two cards on the 3D table (in his hand, face up, or thrown away): the HUD copy is not needed. */
  cardsSeen(camera: THREE.Camera): boolean {
    const hands = this.hands;
    if (!hands || this.idle) return false;
    const [a, b] = this.hole.player;
    if (hands.ready && a.shown && b.shown && a.faceUp && b.faceUp && !hands.owns) return true;
    return hands.cardsSeen(camera);
  }

  /** A character that plays its own gestures (see SeatShow); null removes it. */
  attachShow(seat: SeatId, show: SeatShow | null): void {
    this.shows[seat]?.cancel(true);
    if (show) this.shows[seat] = show;
    else delete this.shows[seat];
  }

  /**
   * The Fox steals a card from the human (event `cardSwap`): his arm stretches like rubber across the table, he puts his own
   * card down in front of the human, snatches the human's card (`taken`) and carries it back to his place. The snapshot that
   * follows already holds the new cards: the two hole spots involved are left to this animation until it is over.
   */
  onCardSwap(thief: SeatId, taken?: Card, given?: Card): void {
    if (this.idle || this.out[thief]) return;
    this.bubbles[thief].show('Fair trade, friend!', 3.2);
    const rig = this.arms[thief];
    if (thief !== 'fox' || !rig || this.dead.fox || taken === undefined || given === undefined) return;
    const ps = this.hole.player;
    const fs = this.hole.fox;
    if (!ps[0].shown || !ps[1].shown || !fs[0].shown) return;
    this.endSteal();
    const pSlot = ps[1].card === taken ? 1 : 0;
    const p = ps[pSlot];
    const f = fs[0];
    this.steal = {
      t: -0.05,
      pSlot,
      fSlot: 0,
      taken,
      given,
      p: new THREE.Vector3(p.tx, p.ty, p.tz),
      pYaw: p.tYaw,
      f: new THREE.Vector3(f.tx, f.ty, f.tz),
      fYaw: f.tYaw,
      start: rig.getHandPosition(new THREE.Vector3()),
      picked: false,
      swapped: false,
      laid: false,
    };
    this.armBusy.fox = true;
    rig.setMaxStretch(STEAL_STRETCH);
  }

  /** Stops the steal (finished, or the hand / table was reset under it) and gives the Fox his arm back. */
  private endSteal(): void {
    if (!this.steal) return;
    this.steal = null;
    const rig = this.arms.fox;
    this.armBusy.fox = false;
    if (!rig) return;
    rig.setMaxStretch(null);
    if (!this.dead.fox && !this.out.fox) this.poseRest('fox');
  }

  private stepSteal(dt: number): void {
    const st = this.steal;
    const rig = this.arms.fox;
    if (!st || !rig || this.dead.fox || this.out.fox || this.idle) {
      this.endSteal();
      return;
    }
    const ps = this.hole.player;
    const pSlot = ps[st.pSlot];
    const fSlot = this.hole.fox[st.fSlot];
    // the cards must have landed before he goes for them
    if (st.t < 0 && (pSlot.busy || fSlot.busy || this.hands?.owns)) return;
    st.t += dt;
    const t = st.t;
    if (t < 0) return;
    const TOPC = this.TOP + 0.012; // palm flat on a card
    const target = this.tmpA;
    const above = (v: THREE.Vector3, h: number, out: THREE.Vector3) => out.set(v.x, TOPC + h, v.z);
    const lerpV = (a: THREE.Vector3, b: THREE.Vector3, u: number, arc: number, out: THREE.Vector3) =>
      out.set(a.x + (b.x - a.x) * u, a.y + (b.y - a.y) * u + arc * Math.sin(Math.PI * u), a.z + (b.z - a.z) * u);
    const A = above(st.f, 0.12, this.stealPts[0]);
    const B = above(st.f, 0, this.stealPts[1]);
    const P = above(st.p, 0, this.stealPts[2]);
    const P2 = above(st.p, 0.08, this.stealPts[3]);
    let lean = 0;
    let grip = 0;
    if (t < STEAL.up) {
      lerpV(st.start, A, easeInOut(t / STEAL.up), 0, target);
    } else if (t < STEAL.pick) {
      const u = easeInOut((t - STEAL.up) / (STEAL.pick - STEAL.up));
      lerpV(A, B, u, 0, target);
      grip = u * 0.7;
    } else if (t < STEAL.go) {
      // the whip across the table: a fast arc that slows down over the human's card
      const u = clamp01((t - STEAL.pick) / (STEAL.go - STEAL.pick));
      const e = 1 - Math.pow(1 - u, 3);
      lerpV(B, P2, e, 0.32, target);
      lean = e;
      grip = 0.7;
    } else if (t < STEAL.drop) {
      const u = (t - STEAL.go) / (STEAL.drop - STEAL.go);
      lerpV(P2, P, Math.sin(Math.PI * u), 0, target); // down to the card and straight back up
      lean = 1;
      grip = 0.7;
    } else if (t < STEAL.back) {
      const u = easeInOut((t - STEAL.drop) / (STEAL.back - STEAL.drop));
      lerpV(P2, A, u, 0.3, target);
      lean = 1 - u;
      grip = 0.8;
    } else if (t < STEAL.lay) {
      const u = easeInOut((t - STEAL.back) / (STEAL.lay - STEAL.back));
      lerpV(A, B, Math.sin(Math.PI * 0.5 * u), 0, target);
      grip = 0.8 * (1 - u);
    } else if (t < STEAL.rest) {
      const u = easeInOut((t - STEAL.lay) / (STEAL.rest - STEAL.lay));
      lerpV(B, this.restPoint('fox', this.tmpB), u, 0.04, target);
    } else {
      this.endSteal();
      return;
    }
    if ((this.gripCur.fox ?? 0) !== grip) {
      this.gripCur.fox = grip;
      rig.setGrip(grip);
    }
    rig.setPose(target, 1, lean * 0.8);
    const hand = rig.getHandPosition(this.tmpB);

    // his own card rides in his fingers (face down) until the swap; then the human's card does (face up, flipping over)
    if (!st.picked && t >= STEAL.pick - 0.03) st.picked = true;
    if (!st.swapped && t >= STEAL.swap) {
      st.swapped = true;
      // the human gets the Fox's card: it lies where the stolen one was, face down, and flips over
      // (face down like it was: nobody at the table may see the human's cards)
      const up = this.handsShown;
      pSlot.card = st.given;
      pSlot.faceUp = up;
      pSlot.front.material = this.faceMaterial(st.given);
      pSlot.t = 1;
      pSlot.tx = st.p.x;
      pSlot.ty = st.p.y;
      pSlot.tz = st.p.z;
      pSlot.tYaw = st.pYaw;
      pSlot.tFlip = up ? 0 : Math.PI;
      // what he carries away now shows the stolen card
      fSlot.front.material = this.faceMaterial(st.taken);
    }
    if (st.swapped && t < STEAL.swap + 0.35) {
      const u = easeInOut((t - STEAL.swap) / 0.35);
      // the Fox's card drops from his fingers onto the human's spot
      pSlot.group.position.set(st.p.x, st.p.y + 0.03 * (1 - u), st.p.z);
      pSlot.group.rotation.set(pSlot.tFlip, st.pYaw, 0);
    } else if (st.swapped) {
      pSlot.group.position.copy(st.p);
      pSlot.group.rotation.set(pSlot.tFlip, st.pYaw, 0);
    }
    if (st.picked && !st.laid) {
      fSlot.t = 1;
      const going = !st.swapped;
      const yu = going ? clamp01((t - STEAL.pick) / (STEAL.go - STEAL.pick)) : 1 - clamp01((t - STEAL.drop) / (STEAL.back - STEAL.drop));
      const yaw = st.fYaw + (st.pYaw - st.fYaw) * yu;
      // carried face down both ways
      const flip = Math.PI; // face down all the way: the Fox keeps what he took to himself
      fSlot.group.position.set(hand.x, hand.y - 0.014, hand.z);
      fSlot.group.rotation.set(flip, yaw, 0);
      if (t >= STEAL.lay - 0.05) {
        st.laid = true;
        // back on his spot, face down: exactly what the snapshot says (his cards are hidden)
        fSlot.front.material = this.backMat;
        fSlot.card = -1;
        fSlot.faceUp = false;
        fSlot.group.position.copy(st.f);
        fSlot.group.rotation.set(Math.PI, st.fYaw, 0);
      }
    }
  }

  onDealer(text: string): void {
    this.dealerBubble.show(text, Math.min(7, 2.5 + text.length * 0.05));
  }

  onHandComplete(winners: Array<{ seat: SeatId; won: number }>, showdown: ShowdownResult[]): void {
    if (this.idle) return;
    // he won without a showdown: the cards go back to the middle, unseen
    if (showdown.length === 0 && this.hands?.ready) {
      this.softFold = 0.8;
      this.unshown = true;
    } else if (showdown.length > 0) this.handsShown = true;
    this.settle = { winners: winners.filter((w) => w.won > 0).map((w) => ({ seat: w.seat, won: Math.floor(w.won) })), uncontested: showdown.length === 0 };
    for (const sd of showdown) this.revealSeat(sd.seat, sd.hole);
    this.glow.visible = false;
    for (const w of winners) {
      if (w.seat === 'player' || w.won <= 0 || this.dead[w.seat] || this.out[w.seat]) continue;
      let text = `Wins ${w.won}`;
      for (const sd of showdown) if (sd.seat === w.seat) text = `${sd.handName}! Wins ${w.won}`;
      this.think[w.seat].visible = false;
      this.bubbles[w.seat].show(text, 3.5);
    }
  }

  /**
   * A player left the tournament (event `eliminated`). 'bust': the hand's result has just been shown; his cards go to the muck
   * (the Tilt Monster throws them), his chips are gone (the snapshot says 0), the speech bubble gets his last words and the seat
   * is out for good: no cards, no bets, no arm gestures, no button, no glow until the next tournament. The character's exit
   * itself (reaction, then leaving the chair) is the scene's DeathSystem.bust(). 'shot': the victim is handled by onShot() already.
   */
  onEliminated(seat: SeatId, _place: number, _prize: number, how: EliminationKind): void {
    if (this.idle) return;
    if (how !== 'bust') {
      this.out[seat] = true;
      return;
    }
    if (this.out[seat]) return;
    this.out[seat] = true;
    this.cancelSeat(seat);
    this.think[seat].visible = false;
    if (this.glow.visible && this.glowSeat === seat) this.glow.visible = false;
    const slots = this.hole[seat];
    if (slots[0].shown && !slots[0].hideWhenDone) {
      if (seat === 'tilt') this.throwCards(seat);
      else this.muck(seat);
    }
    this.hBet[seat] = 0;
    this.betPile[seat].set(0);
    if (seat === 'tilt') this.tiltBubble.hide();
    if (seat !== 'player') this.bubbles[seat].show(BUST_LINE[seat], 2.3);
    else this.bubbles.player.hide();
  }

  /**
   * The Tilt Monster takes a shot victim's whole stack (event `loot`, KILL_TIMELINE.down after the shot). The victim's pile shows
   * exactly `amount` until the chips leave it, in up to four handfuls that slide over to the monster's stack; the monster's pile
   * grows as each handful lands. The snapshots already hold the moved chips, so the piles are held back by hStack / stackPending
   * and end up exactly at the snapshot's stacks.
   */
  onLoot(shooter: SeatId, victim: SeatId, amount: number): void {
    if (this.idle || shooter === victim) return;
    const total = Number.isFinite(amount) ? Math.max(0, Math.floor(amount)) : 0;
    this.looted[victim] = true;
    this.stackPile[victim].group.scale.setScalar(1);
    if (total <= 0) return;
    this.hStack[victim] = total;
    this.stackPending[shooter] += total;
    this.refreshPiles();
    const parts = Math.max(1, Math.min(4, Math.ceil(total / 60)));
    for (let i = 0; i < parts; i++) {
      const chunk = Math.floor((total * (i + 1)) / parts) - Math.floor((total * i) / parts);
      if (chunk <= 0) continue;
      this.launch({
        kind: 'loot',
        seat: shooter,
        src: victim,
        amount: chunk,
        counted: false,
        from: this.stackPile[victim].group.position,
        to: this.stackPile[shooter].group.position,
        delay: 0.15 + i * 0.3,
        dur: 0.8,
      });
    }
  }

  /** Back to the quiet, decorative table (also what a new tournament starts from: every seat is back in, alive and with its cards and chips cleared). */
  reset(): void {
    this.showIdle();
  }

  dispose(): void {
    this.table.remove(this.root);
    this.hands?.dispose();
    for (const rig of Object.values(this.arms)) rig?.dispose();
    for (const d of this.toDispose) d.dispose();
    for (const m of this.faceMats) {
      if (m) {
        m.map?.dispose();
        m.dispose();
      }
    }
  }

  /* ---------------------------------------------------------------------- */
  /*  Internals                                                             */
  /* ---------------------------------------------------------------------- */

  private own<T extends { dispose(): void }>(obj: T): T {
    this.toDispose.push(obj);
    return obj;
  }

  /** Draws the 52 faces ahead of time, one every few frames, so that no card has to be drawn while it is being dealt. */
  private prepareFaces(): void {
    if (this.nextFace >= 52 || ++this.faceWait < 4) return;
    this.faceWait = 0;
    this.faceMaterial(this.nextFace++);
  }

  private faceMaterial(card: Card): THREE.MeshLambertMaterial {
    let m = this.faceMats[card];
    if (!m) {
      const tex = new THREE.CanvasTexture(drawCardFace(card));
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.anisotropy = this.maxAniso;
      // matte card stock: lit like the table but with no glare (at the low angle you see the board at, any shine
      // washes the ink out), and toned down so the lamp over the table can't burn the aged paper white and the deep red orange
      m = new THREE.MeshLambertMaterial({ map: tex, color: CARD_TINT, alphaTest: 0.5 });
      this.faceMats[card] = m;
    }
    return m;
  }

  /** True when the snapshot says this seat is still in the tournament. */
  private isLive(s: PokerSnapshot, seat: SeatId): boolean {
    const st = this.findSeat(s, seat);
    return !!st && !st.out;
  }

  private findSeat(s: PokerSnapshot, seat: SeatId): SeatState | undefined {
    for (let i = 0; i < s.seats.length; i++) if (s.seats[i].seat === seat) return s.seats[i];
    return undefined;
  }

  private clearCards(): void {
    this.endSteal();
    this.hands?.reset();
    this.softFold = 0;
    this.unshown = false;
    this.foldLater = false;
    for (let i = 0; i < this.allSlots.length; i++) {
      const slot = this.allSlots[i];
      slot.shown = false;
      slot.hideWhenDone = false;
      slot.t = 1;
      slot.card = -1;
      slot.group.visible = false;
    }
  }

  private put(
    slot: CardSlot,
    card: Card,
    faceUp: boolean,
    x: number,
    y: number,
    z: number,
    yaw: number,
    scale: number,
    animate: boolean,
    delay: number,
    fromDeck: boolean,
    dur: number,
    hide: boolean,
  ): void {
    const g = slot.group;
    slot.cancelPeek();
    slot.card = card;
    slot.faceUp = faceUp;
    slot.front.material = card >= 0 ? this.faceMaterial(card) : this.backMat;
    g.scale.setScalar(scale);
    slot.tx = x;
    slot.ty = y;
    slot.tz = z;
    slot.tYaw = yaw;
    slot.tFlip = faceUp ? 0 : Math.PI;
    slot.hideWhenDone = hide;
    if (!animate) {
      slot.shown = true;
      slot.t = 1;
      slot.hideWhenDone = false;
      g.visible = true;
      g.position.set(x, y, z);
      g.rotation.set(slot.tFlip, yaw, 0);
      return;
    }
    if (fromDeck || !slot.shown) {
      slot.fx = this.deckX;
      slot.fy = this.deckY;
      slot.fz = this.deckZ;
      slot.fYaw = yaw + 0.6;
      slot.fFlip = Math.PI;
    } else {
      slot.fx = g.position.x;
      slot.fy = g.position.y;
      slot.fz = g.position.z;
      slot.fYaw = g.rotation.y;
      slot.fFlip = g.rotation.x;
    }
    slot.t = 0;
    slot.delay = delay;
    slot.dur = dur;
    slot.lift = 0.09;
    slot.shown = true;
    g.visible = true;
    g.position.set(slot.fx, slot.fy, slot.fz);
    g.rotation.set(slot.fFlip, slot.fYaw, 0);
  }

  private syncBoard(cards: Card[], from: number): void {
    let fresh = 0;
    for (let i = 0; i < cards.length; i++) {
      const idx = from + i;
      if (idx > 4) break;
      const slot = this.board[idx];
      if (slot.shown && slot.card === cards[i]) continue;
      this.put(
        slot,
        cards[i],
        true,
        (idx - 2) * BOARD_SPACING,
        this.TOP + 0.007,
        BOARD_Z,
        0, // laid out dead straight
        SCALE_BOARD,
        true,
        fresh * 0.2,
        !slot.shown,
        0.6,
        false,
      );
      fresh++;
    }
  }

  /** Returns 1 when this seat holds cards (used to stagger the deal), else 0. */
  private syncHole(seat: SeatId, st: SeatState, order: number): number {
    const slots = this.hole[seat];
    const l = this.layout[seat];
    if (st.dead || st.out) return 0; // a dead or eliminated seat is dealt nothing (what lies there vanishes when the death is over / he leaves)
    if (this.steal && (seat === 'player' || seat === 'fox')) return 1; // the Fox's steal moves these cards itself
    const present = !st.folded && (st.inHand || st.hole !== null);
    const hands = seat === 'player' ? this.hands : null;
    if (hands && (hands.owns || hands.thrown)) {
      // the cards are in his hand (or lie in the middle where he threw them): only their faces can change here
      if (!present) {
        if (!hands.thrown) this.foldMine();
        return 0;
      }
      if (st.hole) {
        for (let c = 0; c < 2; c++) {
          slots[c].card = st.hole[c];
          slots[c].front.material = this.faceMaterial(st.hole[c]);
        }
      }
      return 1;
    }
    if (!present) {
      if (st.folded && slots[0].shown && !slots[0].hideWhenDone && this.gestures.get(seat)?.kind !== 'fold') this.muck(seat);
      return 0;
    }
    // a seat's cards are face up when its hand is known: an AI's only when shown, the human's (always known to him) only when hands are shown
    const faceUp = st.hole !== null && (seat !== 'player' || this.handsShown);
    for (let c = 0; c < 2; c++) {
      const slot = slots[c];
      const card = st.hole ? st.hole[c] : -1;
      const x = l.cardX + (c === 0 ? -0.051 : 0.051);
      const yaw = c === 0 ? 0.1 : -0.1;
      if (!slot.shown) {
        this.put(slot, card, faceUp, x, this.TOP + 0.007, l.cardZ, yaw, SCALE_HOLE, true, (c * 5 + order) * 0.11, true, 0.55, false);
      } else if (slot.card !== card || slot.faceUp !== faceUp) {
        this.put(slot, card, faceUp, x, this.TOP + 0.007, l.cardZ, yaw, SCALE_HOLE, true, c * 0.1, false, 0.5, false);
      }
    }
    return 1;
  }

  private revealSeat(seat: SeatId, hole: [Card, Card]): void {
    const slots = this.hole[seat];
    const l = this.layout[seat];
    for (let c = 0; c < 2; c++) {
      const slot = slots[c];
      if (!slot.shown || slot.hideWhenDone) continue;
      if (seat === 'player' && this.hands?.owns) continue; // he lays them down himself (handsShown)
      if (slot.card === hole[c] && slot.faceUp) continue;
      this.put(
        slot,
        hole[c],
        true,
        l.cardX + (c === 0 ? -0.051 : 0.051),
        this.TOP + 0.007,
        l.cardZ,
        c === 0 ? 0.1 : -0.1,
        SCALE_HOLE,
        true,
        c * 0.1,
        false,
        0.5,
        false,
      );
    }
  }

  private muck(seat: SeatId): void {
    if (seat === 'player' && this.hands?.ready && !this.handsShown) {
      this.foldMine();
      return;
    }
    const slots = this.hole[seat];
    for (let c = 0; c < 2; c++) {
      const slot = slots[c];
      this.put(
        slot,
        slot.card,
        false,
        this.deckX + 0.12 + c * 0.015,
        this.TOP + 0.007 + c * 0.001,
        this.deckZ - 0.02 + c * 0.01,
        0.4 + c * 0.5,
        SCALE_HOLE * 0.9,
        true,
        c * 0.05,
        false,
        0.45,
        true,
      );
    }
  }


  /** A dismissive flick (All-In Allan's fold): the cards sail face down into the muck in a lazy, spinning arc. */
  private tossCards(seat: SeatId): void {
    const slots = this.hole[seat];
    for (let c = 0; c < 2; c++) {
      const slot = slots[c];
      this.put(
        slot,
        slot.card,
        false,
        this.deckX + 0.13 + c * 0.03,
        this.TOP + 0.007 + c * 0.001,
        this.deckZ - 0.03 + c * 0.03,
        1.3 + c * 1.1,
        SCALE_HOLE * 0.9,
        true,
        c * 0.07,
        false,
        0.6,
        true,
      );
      slot.lift = 0.28;
    }
  }

  /** The Tilt Monster busts: he hurls his cards across the felt into the muck (a fast, high arc), spinning. */
  private throwCards(seat: SeatId): void {
    const slots = this.hole[seat];
    for (let c = 0; c < 2; c++) {
      const slot = slots[c];
      this.put(
        slot,
        slot.card,
        slot.faceUp,
        this.deckX + 0.1 + c * 0.05,
        this.TOP + 0.007 + c * 0.001,
        this.deckZ + 0.02 + c * 0.04,
        2.4 + c * 1.9,
        SCALE_HOLE * 0.9,
        true,
        c * 0.06,
        false,
        0.55,
        true,
      );
      slot.lift = 0.45; // put() sets the usual hop: thrown cards fly higher
    }
  }

  /* ---------------------------------------------------------------------- */
  /*  Characters' arms and the chips they push                              */
  /* ---------------------------------------------------------------------- */

  /** Hands a character's arm rig to the view (called once the model has loaded). */
  attachArm(seat: SeatId, rig: ArmRig | null): void {
    this.arms[seat]?.dispose();
    delete this.arms[seat];
    if (!rig) return;
    this.arms[seat] = rig;
    rig.setPose(this.tmpA.set(0, 0, 0), 0, 0);
    this.shoulder0[seat] = rig.getShoulder(new THREE.Vector3());
    // the working hand decides which side of him the chips go on
    rig.getRestHand(this.tmpA);
    const f = this.frame[seat];
    const lateral = (this.tmpA.x - f.ox) * f.c - (this.tmpA.z - f.oz) * f.s;
    this.spotSide[seat] = lateral > 0 ? -1 : 1;
    this.placePiles(seat);
    this.poseRest(seat);
  }

  /** Where the resting hand is (table space): the authored pose, or the IK rest on top of the rail. */
  private readonly leanCur: Partial<Record<SeatId, number>> = {};
  private readonly gripCur: Partial<Record<SeatId, number>> = {};

  private restPoint(seat: SeatId, out: THREE.Vector3): THREE.Vector3 {
    const rig = this.arms[seat];
    const ik = IK_REST[seat];
    if (ik) {
      const f = this.frame[seat];
      const side = this.spotSide[seat];
      const lx = ik[0] * side;
      return out.set(f.ox + lx * f.c + ik[2] * f.s, ik[1], f.oz - lx * f.s + ik[2] * f.c);
    }
    return rig ? rig.getRestHand(out) : out.set(0, 0, 0);
  }

  /** Puts a character's arm in its resting pose. */
  private poseRest(seat: SeatId): void {
    const rig = this.arms[seat];
    if (!rig || this.armBusy[seat]) return;
    this.leanCur[seat] = 0;
    if (this.gripCur[seat]) {
      this.gripCur[seat] = 0;
      rig.setGrip(0);
    }
    if (IK_REST[seat]) rig.setPose(this.restPoint(seat, this.tmpA), 1, 0);
    else rig.setPose(this.tmpA.set(0, 0, 0), 0, 0);
  }

  private placePiles(seat: SeatId): void {
    const f = this.frame[seat];
    const sp = SPOTS[seat];
    const side = this.spotSide[seat];
    const rot = f.yaw + Math.PI; // the pile's front faces its owner
    const put = (pile: ChipPile, spot: Spot) => {
      const lx = spot.lx * side;
      pile.group.position.set(f.ox + lx * f.c + spot.d * f.s, this.TOP, f.oz - lx * f.s + spot.d * f.c);
      pile.group.rotation.y = rot;
    };
    put(this.stackPile[seat], sp.stack);
    put(this.betPile[seat], sp.bet);
  }

  private dispStack(seat: SeatId): number {
    return Math.max(0, this.hStack[seat] ?? this.tStack[seat] - this.stackPending[seat]);
  }
  private dispBet(seat: SeatId): number {
    return Math.max(0, this.hBet[seat] ?? this.tBet[seat]);
  }
  private dispPot(): number {
    return Math.max(0, this.tPot + this.potAdjust);
  }

  private refreshPiles(): void {
    for (const seat of SEAT_ORDER) {
      this.stackPile[seat].set(this.dispStack(seat));
      this.betPile[seat].set(this.dispBet(seat));
    }
    this.potPile.set(this.dispPot());
  }

  private assignTargets(s: PokerSnapshot, pot: number): void {
    for (const st of s.seats) {
      this.tStack[st.seat] = st.stack;
      this.tBet[st.seat] = st.bet;
    }
    this.tPot = pot;
  }

  /** The bet this seat has (or is about to have) in front of it. */
  private effectiveBet(seat: SeatId): number {
    const g = this.gestures.get(seat);
    if (g && g.kind === 'chips' && !g.released) return g.betAfter;
    return this.hBet[seat] ?? this.tBet[seat];
  }

  private pileTop(pile: ChipPile, out: THREE.Vector3): THREE.Vector3 {
    pile.getTopPosition(out);
    out.applyAxisAngle(THREE.Object3D.DEFAULT_UP, pile.group.rotation.y);
    return out.add(pile.group.position);
  }

  private startChips(seat: SeatId, amount: number, show: ShowTiming | null = null): void {
    this.finishChips(seat);
    if (this.gestures.get(seat)?.show) this.endBounce();
    this.hStack[seat] = this.tStack[seat];
    this.hBet[seat] = this.tBet[seat];
    this.gestures.set(seat, {
      seat,
      kind: 'chips',
      t: 0,
      amount,
      grabbed: false,
      released: false,
      mucked: false,
      betAfter: this.tBet[seat] + amount,
      show,
    });
  }

  private startGesture(seat: SeatId, kind: 'check' | 'fold', show?: SeatShow): void {
    const old = this.gestures.get(seat);
    if (old) return;
    const timing = show ? (kind === 'check' ? show.check() : show.fold()) : null;
    this.gestures.set(seat, { seat, kind, t: 0, amount: 0, grabbed: false, released: false, mucked: false, betAfter: 0, show: timing });
  }

  /** Puts the chips of a bet that is still being moved down right now (the hand carries on back to rest). */
  private finishChips(only?: SeatId): void {
    for (const g of this.gestures.values()) {
      if (g.kind !== 'chips' || (only && g.seat !== only)) continue;
      if (!g.grabbed) {
        g.grabbed = true;
        this.hStack[g.seat] = null;
      }
      if (!g.released) {
        g.released = true;
        this.hBet[g.seat] = null;
        this.carry[g.seat].set(0);
      }
    }
    this.refreshPiles();
  }

  private startSweep(seat: SeatId, amount: number, counted: boolean, delay: number): void {
    this.hBet[seat] = amount;
    if (counted) this.potAdjust -= amount;
    const from = this.tmpA.copy(this.betPile[seat].group.position);
    this.launch({ kind: 'sweep', seat, amount, counted, from, to: this.potPile.group.position, delay, dur: 0.55 });
  }

  private planPayouts(settle: { winners: Array<{ seat: SeatId; won: number }>; uncontested: boolean }): void {
    const base = settle.uncontested ? 0.9 : 1.9;
    settle.winners.forEach((w, i) => {
      this.stackPending[w.seat] += w.won;
      this.launch({
        kind: 'pay',
        seat: w.seat,
        amount: w.won,
        counted: false,
        from: this.potPile.group.position,
        to: this.stackPile[w.seat].group.position,
        delay: base + i * 0.15,
        dur: 0.85,
      });
    });
  }

  private launch(o: { kind: 'sweep' | 'pay' | 'loot'; seat: SeatId; src?: SeatId; amount: number; counted: boolean; from: THREE.Vector3; to: THREE.Vector3; delay: number; dur: number }): void {
    const used = new Set(this.flights.map((f) => f.carry));
    const carry = this.flightCarries.find((c) => !used.has(c));
    if (!carry) {
      this.leave(o);
      this.land({ ...o, carry: this.flightCarries[0], t: 0, started: true } as Flight);
      return;
    }
    this.flights.push({ ...o, carry, from: o.from.clone(), to: o.to.clone(), t: 0, started: false });
  }

  /** The chips of a flight leave their origin pile (the bet pile, the pot, or the looted stack). */
  private leave(f: { kind: 'sweep' | 'pay' | 'loot'; seat: SeatId; src?: SeatId; amount: number }): void {
    if (f.kind === 'sweep') this.hBet[f.seat] = null;
    else if (f.kind === 'pay') this.potAdjust -= f.amount;
    else if (f.src) this.hStack[f.src] = Math.max(0, (this.hStack[f.src] ?? 0) - f.amount);
  }

  private land(f: Flight): void {
    if (f.kind === 'sweep') {
      this.potAdjust += f.amount;
    } else {
      this.stackPending[f.seat] = Math.max(0, this.stackPending[f.seat] - f.amount);
    }
    this.refreshPiles();
  }

  private stepFlights(dt: number): void {
    for (let i = this.flights.length - 1; i >= 0; i--) {
      const f = this.flights[i];
      f.t += dt;
      if (f.t < f.delay) continue;
      if (!f.started) {
        f.started = true;
        this.leave(f);
        f.carry.set(f.amount);
        this.refreshPiles();
      }
      const u = clamp01((f.t - f.delay) / f.dur);
      const e = easeInOut(u);
      f.carry.group.position.set(
        f.from.x + (f.to.x - f.from.x) * e,
        this.TOP + 0.02 + 0.09 * Math.sin(Math.PI * u),
        f.from.z + (f.to.z - f.from.z) * e,
      );
      if (u >= 1) {
        f.carry.set(0);
        this.flights.splice(i, 1);
        this.land(f);
      }
    }
  }

  /** Drops every chip animation on the spot (a new hand starts, or the table goes quiet). */
  private resetChipMotion(): void {
    for (const g of this.gestures.values()) {
      if (g.show) this.shows[g.seat]?.cancel(false);
      this.poseRest(g.seat);
    }
    this.gestures.clear();
    this.endBounce();
    for (const f of this.flights) f.carry.set(0);
    this.flights.length = 0;
    for (const seat of SEAT_ORDER) {
      this.hStack[seat] = null;
      this.hBet[seat] = null;
      this.stackPending[seat] = 0;
      this.carry[seat].set(0);
      this.stackPile[seat].group.scale.setScalar(1);
      this.betPile[seat].group.scale.setScalar(1);
    }
    this.potAdjust = 0;
    this.settle = null;
    this.refreshPiles();
  }

  private cardsSpot(seat: SeatId, out: THREE.Vector3): THREE.Vector3 {
    const l = this.layout[seat];
    return out.set(l.cardX, this.TOP + 0.012, l.cardZ);
  }

  private stepGestures(dt: number): void {
    for (const g of this.gestures.values()) {
      if (this.armBusy[g.seat] || this.dead[g.seat] || this.out[g.seat]) continue; // the arm belongs to the shot (or the dead, or the one who left): wait
      if (this.stepGesture(g, dt)) {
        this.gestures.delete(g.seat);
        this.poseRest(g.seat);
        if (g.seat === 'player') this.hands?.setRight(this.tmpA, 0);
      }
    }
  }

  /**
   * One frame of a gesture the character plays himself (SeatShow): the view only does what happens on the table at the show's
   * times: the stack is picked up at `grab` and slides (between his sweeping hands) into the bet pile until `release`, the chips
   * on the table hop when his palms slam it, the cards fly off at `muck`. Returns true when it is over.
   */
  private stepShow(g: Gesture, show: ShowTiming): boolean {
    const seat = g.seat;
    if (g.kind === 'chips') {
      const grab = show.grab ?? 0;
      const rel = Math.max(grab, show.release ?? grab);
      if (!g.grabbed && g.t >= grab) {
        g.grabbed = true;
        this.hStack[seat] = null;
        this.carry[seat].set(g.amount);
        this.refreshPiles();
      }
      if (g.grabbed && !g.released) {
        if (g.t >= rel) {
          g.released = true;
          this.hBet[seat] = null;
          this.carry[seat].set(0);
          this.refreshPiles();
        } else {
          const u = clamp01((g.t - grab) / Math.max(1e-3, rel - grab));
          const e = easeInOut(u);
          const S = this.pileTop(this.stackPile[seat], this.tmpA);
          const Sx = S.x, Sy = S.y, Sz = S.z;
          const B = this.pileTop(this.betPile[seat], this.tmpA);
          // shoved over the felt: low, with a little skip in the middle
          this.carry[seat].group.position.set(
            Sx + (B.x - Sx) * e,
            Math.max(this.TOP + 0.004, Sy - 0.03 + (B.y - Sy) * e + 0.025 * Math.sin(Math.PI * u)),
            Sz + (B.z - Sz) * e,
          );
        }
      }
    } else if (g.kind === 'fold' && !g.mucked && g.t >= (show.muck ?? 0)) {
      g.mucked = true;
      if (this.hole[seat][0].shown && !this.hole[seat][0].hideWhenDone) this.tossCards(seat);
    }
    // the slams: everything on the table jumps, his own chips the most
    if (show.slams && show.slams.length > 0) {
      let b = 0;
      for (let i = 0; i < show.slams.length; i++) {
        const k = (g.t - show.slams[i]) / 0.32;
        if (k > 0 && k < 1) b += (i === 0 ? 1 : 0.7) * Math.sin(Math.PI * k) * (1 - k);
      }
      if (b > 0) this.bounce(seat, b);
      else if (this.bounceSeat) this.endBounce();
    }
    if (g.t >= show.total) {
      this.endBounce();
      return true;
    }
    return false;
  }

  /** Lifts the piles by a slam's jump (`b` 0..~1): the slammer's own stack / bet the most, the rest of the table a little. */
  private bounce(seat: SeatId, b: number): void {
    this.bounceSeat = seat;
    const own = 0.03 * b;
    const rest = 0.012 * b;
    for (const s of SEAT_ORDER) {
      const h = s === seat ? own : rest;
      this.stackPile[s].group.position.y = this.TOP + h;
      this.betPile[s].group.position.y = this.TOP + h;
    }
    this.potPile.group.position.y = this.TOP + rest * 1.4;
  }

  private endBounce(): void {
    if (!this.bounceSeat) return;
    this.bounceSeat = null;
    for (const s of SEAT_ORDER) {
      this.stackPile[s].group.position.y = this.TOP;
      this.betPile[s].group.position.y = this.TOP;
    }
    this.potPile.group.position.y = this.TOP;
  }

  /** One frame of a gesture. Returns true when it is over. */
  private stepGesture(g: Gesture, dt: number): boolean {
    g.t += dt;
    if (g.show) return this.stepShow(g, g.show);
    const seat = g.seat;
    const rig = this.arms[seat];
    const mine = seat === 'player' && this.hands?.ready ? this.hands : null;
    const T = rig ? REACH : mine ? MY_HAND : NO_ARM;
    const target = this.tmpB;
    const hand = this.tmpC;
    let weight = 1;
    const rest = this.tmpD;
    if (rig) this.restPoint(seat, rest);
    else rest.copy(this.stackPile[seat].group.position).setY(this.TOP + 0.12);

    if (g.kind === 'chips') {
      const t1 = T.reach;
      const t2 = t1 + T.grab;
      const t3 = t2 + T.push;
      const t4 = t3 + T.rel;
      const t5 = t4 + T.back;
      const S = this.pileTop(this.stackPile[seat], this.tmpA);
      const Sx = S.x, Sy = S.y, Sz = S.z;
      const B = this.pileTop(this.betPile[seat], this.tmpA);
      const Bx = B.x, By = B.y, Bz = B.z;
      const hover = 0.055;
      const low = 0.014;
      if (g.t < t1) {
        const u = easeInOut(clamp01(g.t / t1));
        weight = u;
        target.set(Sx, Sy + hover, Sz);
      } else if (g.t < t2) {
        const u = easeInOut(clamp01((g.t - t1) / T.grab));
        target.set(Sx, Sy + hover - (hover - low) * u, Sz);
        if (!g.grabbed && u > 0.7) {
          g.grabbed = true;
          this.hStack[seat] = null;
          this.carry[seat].set(g.amount);
          this.refreshPiles();
        }
      } else if (g.t < t3) {
        if (!g.grabbed) {
          g.grabbed = true;
          this.hStack[seat] = null;
          this.carry[seat].set(g.amount);
          this.refreshPiles();
        }
        const u = easeInOut(clamp01((g.t - t2) / T.push));
        target.set(Sx + (Bx - Sx) * u, Sy + low + (By - Sy) * u + 0.045 * Math.sin(Math.PI * u), Sz + (Bz - Sz) * u);
      } else if (g.t < t4) {
        if (!g.released) {
          g.released = true;
          this.hBet[seat] = null;
          this.carry[seat].set(0);
          this.refreshPiles();
        }
        target.set(Bx, By + low + 0.01, Bz);
      } else if (g.t < t5) {
        const u = easeInOut(clamp01((g.t - t4) / T.back));
        weight = 1 - u;
        target.set(Bx, By + low + 0.01 + 0.05 * u, Bz);
      } else {
        return true;
      }
      // chips travel in the fingers
      if (g.grabbed && !g.released) {
        if (rig) rig.getHandPosition(hand);
        else hand.copy(target);
        this.carry[seat].group.position.set(hand.x, hand.y - 0.012, hand.z);
      }
    } else if (g.kind === 'check') {
      const total = 0.34 + 0.5 + 0.34;
      if (g.t >= total) return true;
      const c = this.cardsSpot(seat, this.tmpA);
      if (g.t < 0.34) {
        const u = easeInOut(g.t / 0.34);
        weight = u;
        target.set(c.x, c.y + 0.05, c.z);
      } else if (g.t < 0.84) {
        const v = (g.t - 0.34) / 0.5;
        target.set(c.x, c.y + 0.05 - 0.04 * ((1 - Math.cos(4 * Math.PI * v)) / 2), c.z);
      } else {
        const u = easeInOut((g.t - 0.84) / 0.34);
        weight = 1 - u;
        target.set(c.x, c.y + 0.05 + 0.04 * u, c.z);
      }
    } else {
      const total = 0.36 + 0.15 + 0.3 + 0.36;
      if (g.t >= total) return true;
      const c = this.cardsSpot(seat, this.tmpA);
      const f = this.frame[seat];
      // towards the middle of the table (the way the cards are mucked)
      const dx = -f.s * 0.14;
      const dz = -f.c * 0.14;
      if (g.t < 0.36) {
        const u = easeInOut(g.t / 0.36);
        weight = u;
        target.set(c.x - dx * 0.2, c.y + 0.05 - 0.036 * u, c.z - dz * 0.2);
      } else if (g.t < 0.51) {
        target.set(c.x - dx * 0.2, c.y + 0.014, c.z - dz * 0.2);
      } else if (g.t < 0.81) {
        if (!g.mucked) {
          g.mucked = true;
          if (this.hole[seat][0].shown && !this.hole[seat][0].hideWhenDone) this.muck(seat);
        }
        const u = easeInOut((g.t - 0.51) / 0.3);
        target.set(c.x - dx * 0.2 + dx * u, c.y + 0.014, c.z - dz * 0.2 + dz * u);
      } else {
        const u = easeInOut((g.t - 0.81) / 0.36);
        weight = 1 - u;
        target.set(c.x + dx * 0.8, c.y + 0.014 + 0.05 * u, c.z + dz * 0.8);
      }
    }

    mine?.setRight(target, weight);
    if (rig) {
      // the hand travels from its resting place to the goal (never through the table), and the arm is always posed by IK
      // for the seats whose resting arm is on the rail
      const a = clamp01(weight);
      const ik = !!IK_REST[seat];
      target.set(rest.x + (target.x - rest.x) * a, rest.y + (target.y - rest.y) * a, rest.z + (target.z - rest.z) * a);
      const f = this.frame[seat];
      const d = (target.x - f.ox) * f.s + (target.z - f.oz) * f.c;
      if ((ik || a > 0.02) && d > EDGE - 0.06 && d < RAIL_IN + WRIST_BACK[seat]) {
        const k = d < EDGE ? (d - (EDGE - 0.06)) / 0.06 : 1;
        target.y = Math.max(target.y, RAIL_Y + HOVER * k);
      }
      const w = ik ? 1 : Math.min(1, a * 4);
      const sh = this.shoulder0[seat];
      // people lean in to put chips out, a little less for a check or a fold; further when the chips are further away
      const minLean = (g.kind === 'chips' ? 0.5 : g.kind === 'fold' ? 0.3 : 0.15) * a;
      const leanT = Math.max(sh ? clamp01((sh.distanceTo(target) - rig.naturalReach * 0.8) / 0.2) * w : 0, minLean);
      // the body eases forward (and back) from the hips; it never jumps
      const cur = this.leanCur[seat] ?? 0;
      const lean = cur + (Math.min(1, leanT * BEND_SCALE[seat]) - cur) * Math.min(1, dt * 6);
      this.leanCur[seat] = lean;
      rig.setPose(target, w, lean);
      // the fingers close round the chips while they are carried
      const gripT = g.kind === 'chips' && g.grabbed && !g.released ? 1 : 0;
      const gripC = this.gripCur[seat] ?? 0;
      const grip = gripC + (gripT - gripC) * Math.min(1, dt * 12);
      if (Math.abs(grip - gripC) > 0.002) {
        this.gripCur[seat] = grip;
        rig.setGrip(grip);
      }
    }
    return false;
  }

  private showIdle(): void {
    this.idle = true;
    this.handsShown = false;
    this.handNumber = -1;
    this.clearCards();
    this.resetChipMotion();
    this.tPot = 0;
    this.tilt = 0;
    this.tiltBubble.hide();
    for (const seat of SEAT_ORDER) {
      const l = this.layout[seat];
      this.dead[seat] = false;
      this.out[seat] = false;
      this.looted[seat] = false;
      this.deathClock[seat] = -1;
      this.tStack[seat] = IDLE_STACK[seat];
      this.tBet[seat] = 0;
      this.think[seat].visible = false;
      this.bubbles[seat].hide();
      if (seat === 'player') continue;
      const slots = this.hole[seat];
      for (let c = 0; c < 2; c++) {
        this.put(
          slots[c],
          -1,
          false,
          l.cardX + (c === 0 ? -0.051 : 0.051),
          this.TOP + 0.007,
          l.cardZ,
          c === 0 ? 0.1 : -0.1,
          SCALE_HOLE,
          false,
          0,
          false,
          0.5,
          false,
        );
      }
    }
    this.refreshPiles();
    this.glow.visible = false;
    this.glowSeat = null;
    this.lastPhase = 'away';
    const bl = this.layout.pug;
    this.btnX = bl.buttonX;
    this.btnZ = bl.buttonZ;
    this.button.position.x = this.btnX;
    this.button.position.z = this.btnZ;
  }
}
