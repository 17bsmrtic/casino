import * as THREE from 'three';
import {
  ActionRecord,
  Card,
  PokerSnapshot,
  RANK_CHARS,
  SEAT_CHAIR,
  SEAT_ORDER,
  SUIT_CHARS,
  SeatId,
  SeatState,
  ShowdownResult,
  Street,
  isRedSuit,
  rankOf,
  suitOf,
} from './poker/poker-types';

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
const SCALE_BOARD = 1.58;
const SCALE_HOLE = 1.25;
const BOARD_SPACING = 0.15;
const BOARD_Z = 0.05;

const DENOMS = [100, 25, 5, 1] as const;
const DENOM_COLORS = ['#2b2b33', '#2f7d4a', '#a50f2c', '#e8e4d6'] as const;
const MAX_PER_COLUMN = 14;
const CHIP_R = 0.026;
const CHIP_H = 0.008;
const CHIP_STEP = 0.0085;

const IDLE_STACK: Readonly<Record<SeatId, number>> = { pug: 120, whale: 185, fox: 90, fish: 60, player: 0 };
const BUBBLE_Y: Readonly<Record<SeatId, number>> = { pug: 1.7, whale: 2.15, fox: 2.2, fish: 1.75, player: 1.6 };

const easeInOut = (t: number) => (t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2);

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
/*  Card textures                                                             */
/* -------------------------------------------------------------------------- */

const PIP_COLS = { L: 56, C: 80, R: 104 };
/** Pip positions as [column, row 0..1] for the ranks 2 .. 10 (index 0 = deuce). */
const PIPS: ReadonlyArray<ReadonlyArray<readonly ['L' | 'C' | 'R', number]>> = [
  [['C', 0], ['C', 1]],
  [['C', 0], ['C', 0.5], ['C', 1]],
  [['L', 0], ['R', 0], ['L', 1], ['R', 1]],
  [['L', 0], ['R', 0], ['C', 0.5], ['L', 1], ['R', 1]],
  [['L', 0], ['R', 0], ['L', 0.5], ['R', 0.5], ['L', 1], ['R', 1]],
  [['L', 0], ['R', 0], ['C', 0.25], ['L', 0.5], ['R', 0.5], ['L', 1], ['R', 1]],
  [['L', 0], ['R', 0], ['C', 0.25], ['L', 0.5], ['R', 0.5], ['C', 0.75], ['L', 1], ['R', 1]],
  [['L', 0], ['R', 0], ['L', 0.33], ['R', 0.33], ['C', 0.5], ['L', 0.67], ['R', 0.67], ['L', 1], ['R', 1]],
  [['L', 0], ['R', 0], ['C', 0.17], ['L', 0.33], ['R', 0.33], ['L', 0.67], ['R', 0.67], ['C', 0.83], ['L', 1], ['R', 1]],
];

function drawCardFace(card: Card): HTMLCanvasElement {
  const W = 160;
  const H = 224;
  const [canvas, g] = makeCanvas(W, H);
  g.fillStyle = '#fbf8ee';
  roundedRect(g, 2, 2, W - 4, H - 4, 14);
  g.fill();
  g.strokeStyle = '#c9c3b0';
  g.lineWidth = 4;
  g.stroke();

  const color = isRedSuit(card) ? '#b3122f' : '#101010';
  const rank = rankOf(card);
  const label = rank === 8 ? '10' : RANK_CHARS[rank];
  const suit = SUIT_CHARS[suitOf(card)];
  g.fillStyle = color;
  g.textAlign = 'center';
  g.textBaseline = 'middle';

  const corner = () => {
    g.font = '700 38px Georgia, serif';
    g.fillText(label, 25, 30);
    g.font = '34px Georgia, serif';
    g.fillText(suit, 25, 64);
  };
  corner();
  g.save();
  g.translate(W, H);
  g.rotate(Math.PI);
  corner();
  g.restore();

  if (rank >= 9 && rank <= 11) {
    // J Q K: a big letter between two small suits
    g.font = '700 92px Georgia, serif';
    g.fillText(label, 82, 112);
    g.font = '30px Georgia, serif';
    g.fillText(suit, 82, 52);
    g.fillText(suit, 82, 172);
  } else if (rank === 12) {
    g.font = '96px Georgia, serif';
    g.fillText(suit, 82, 114);
  } else {
    g.font = '36px Georgia, serif';
    for (const [col, row] of PIPS[rank]) g.fillText(suit, PIP_COLS[col] + 2, 54 + row * 120);
  }
  return canvas;
}

function drawCardBack(): HTMLCanvasElement {
  const W = 160;
  const H = 224;
  const [canvas, g] = makeCanvas(W, H);
  g.fillStyle = '#fbf8ee';
  roundedRect(g, 2, 2, W - 4, H - 4, 14);
  g.fill();
  g.fillStyle = '#7a1d2e';
  roundedRect(g, 10, 10, W - 20, H - 20, 8);
  g.fill();
  g.save();
  roundedRect(g, 10, 10, W - 20, H - 20, 8);
  g.clip();
  g.strokeStyle = 'rgba(233,196,106,0.55)';
  g.lineWidth = 2;
  for (let i = -H; i < W + H; i += 20) {
    g.beginPath();
    g.moveTo(i, 0);
    g.lineTo(i + H, H);
    g.moveTo(i, H);
    g.lineTo(i + H, 0);
    g.stroke();
  }
  g.restore();
  g.strokeStyle = '#e9c46a';
  g.lineWidth = 3;
  roundedRect(g, 10, 10, W - 20, H - 20, 8);
  g.stroke();
  g.fillStyle = '#7a1d2e';
  g.beginPath();
  g.ellipse(W / 2, H / 2, 30, 44, 0, 0, Math.PI * 2);
  g.fill();
  g.stroke();
  g.fillStyle = '#e9c46a';
  g.font = '700 38px Georgia, serif';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText('♠', W / 2, H / 2 + 2);
  return canvas;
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
    if (!this.shown || this.t >= 1) return;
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
    g.rotation.set(this.fFlip + (this.tFlip - this.fFlip) * e, this.fYaw + (this.tYaw - this.fYaw) * e, 0);
    if (this.t >= 1 && this.hideWhenDone) {
      this.shown = false;
      this.hideWhenDone = false;
      g.visible = false;
    }
  }
}

/** Up to four columns of chips (one per denomination) built once and shown / hidden as the amount changes. */
class ChipPile {
  readonly group = new THREE.Group();
  private readonly cols: THREE.Mesh[][] = [];
  private shown = -1;

  constructor(geo: THREE.BufferGeometry, mats: THREE.Material[]) {
    for (let d = 0; d < DENOMS.length; d++) {
      const col: THREE.Mesh[] = [];
      const x = (d - 1.5) * 0.056;
      const z = (d % 2) * 0.022;
      for (let k = 0; k < MAX_PER_COLUMN; k++) {
        const chip = new THREE.Mesh(geo, mats[d]);
        chip.position.set(x, CHIP_H / 2 + k * CHIP_STEP, z);
        chip.visible = false;
        this.group.add(chip);
        col.push(chip);
      }
      this.cols.push(col);
    }
    this.group.visible = false;
  }

  set(amount: number): void {
    const v = Math.max(0, Math.floor(amount));
    if (v === this.shown) return;
    this.shown = v;
    let rest = v;
    for (let d = 0; d < DENOMS.length; d++) {
      const n = Math.floor(rest / DENOMS[d]);
      rest -= n * DENOMS[d];
      const show = Math.min(n, MAX_PER_COLUMN);
      const col = this.cols[d];
      for (let k = 0; k < MAX_PER_COLUMN; k++) col[k].visible = k < show;
    }
    this.group.visible = v > 0;
  }
}

/** A speech bubble sprite whose canvas is repainted whenever new text is shown. */
class Bubble {
  readonly sprite: THREE.Sprite;
  private readonly canvas: HTMLCanvasElement;
  private readonly g: CanvasRenderingContext2D;
  private readonly tex: THREE.CanvasTexture;
  private readonly mat: THREE.SpriteMaterial;
  private life = 0;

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

  show(text: string, seconds: number): void {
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
    g.fillStyle = 'rgba(250,246,236,0.97)';
    g.fill();
    g.lineWidth = 4;
    g.strokeStyle = '#d2a94f';
    g.stroke();
    g.beginPath();
    g.moveTo(w / 2 - 12, by + bh - 1);
    g.lineTo(w / 2, h - 3);
    g.lineTo(w / 2 + 12, by + bh - 1);
    g.closePath();
    g.fillStyle = 'rgba(250,246,236,0.97)';
    g.fill();
    g.fillStyle = '#1b0a0d';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    shown.forEach((line, i) => g.fillText(line, w / 2, by + 12 + lh * (i + 0.5)));
    this.tex.needsUpdate = true;
    this.life = seconds;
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
  private readonly backMat: THREE.MeshStandardMaterial;
  private readonly faceMats: Array<THREE.MeshStandardMaterial | undefined> = [];
  private readonly maxAniso: number;

  private readonly board: CardSlot[] = [];
  private readonly hole = {} as Record<SeatId, [CardSlot, CardSlot]>;
  private readonly allSlots: CardSlot[] = [];
  private readonly stackPile = {} as Record<SeatId, ChipPile>;
  private readonly betPile = {} as Record<SeatId, ChipPile>;
  private readonly potPile: ChipPile;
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

    // ---- shared card assets -------------------------------------------------
    this.cardGeo = this.own(new THREE.PlaneGeometry(CARD_W, CARD_H));
    this.backTex = this.own(new THREE.CanvasTexture(drawCardBack()));
    this.backTex.colorSpace = THREE.SRGBColorSpace;
    this.backTex.anisotropy = maxAnisotropy;
    this.backMat = this.own(new THREE.MeshStandardMaterial({ map: this.backTex, roughness: 0.55 }));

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
    const chipGeo = this.own(new THREE.CylinderGeometry(CHIP_R, CHIP_R, CHIP_H, 20));
    const chipMats: THREE.Material[] = DENOM_COLORS.map((c) =>
      this.own(new THREE.MeshStandardMaterial({ color: c, roughness: 0.4 })),
    );
    const newPile = (x: number, z: number): ChipPile => {
      const pile = new ChipPile(chipGeo, chipMats);
      pile.group.position.set(x, TOP + 0.005, z);
      this.root.add(pile.group);
      return pile;
    };
    for (const seat of SEAT_ORDER) {
      const l = this.layout[seat];
      this.stackPile[seat] = newPile(l.stackX, l.stackZ);
      this.betPile[seat] = newPile(l.betX, l.betZ);
    }
    this.potPile = newPile(this.potX, this.potZ);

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
  update(dt: number): void {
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
  }

  /** Brings the 3D table in line with the game state. Safe to call after every snapshot. */
  applySnapshot(s: PokerSnapshot): void {
    if (s.phase === 'away' || s.phase === 'buyin') {
      if (!this.idle) this.showIdle();
      return;
    }
    if (this.idle) {
      this.idle = false;
      this.clearCards();
      this.handNumber = -1;
    }
    if (s.handNumber !== this.handNumber) {
      this.handNumber = s.handNumber;
      this.clearCards();
    }

    this.syncBoard(s.board, 0);

    const n = SEAT_ORDER.length;
    const bi = Math.max(0, SEAT_ORDER.indexOf(s.button));
    let bets = 0;
    let order = 0;
    for (let j = 1; j <= n; j++) {
      const seat = SEAT_ORDER[(bi + j) % n];
      const st = this.findSeat(s, seat);
      if (!st) continue;
      bets += st.bet;
      this.stackPile[seat].set(st.stack);
      this.betPile[seat].set(st.bet);
      order += this.syncHole(seat, st, order);

      const thinking = st.thinking && !st.folded;
      const dots = this.think[seat];
      if (thinking && !dots.visible) {
        this.bubbles[seat].hide();
        dots.material = this.thinkMats[Math.max(0, this.thinkFrame)];
      }
      dots.visible = thinking;
    }
    this.potPile.set(Math.max(0, s.pot - bets));

    const bl = this.layout[s.button];
    this.btnX = bl.buttonX;
    this.btnZ = bl.buttonZ;

    if (s.toAct) {
      const gl = this.layout[s.toAct];
      this.glow.position.x = gl.glowX;
      this.glow.position.z = gl.glowZ;
      this.glow.visible = true;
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
  onAction(seat: SeatId, _record: ActionRecord, text: string): void {
    this.think[seat].visible = false;
    this.bubbles[seat].show(text, 2.5);
  }

  onDealer(text: string): void {
    this.dealerBubble.show(text, Math.min(7, 2.5 + text.length * 0.05));
  }

  onHandComplete(winners: Array<{ seat: SeatId; won: number }>, showdown: ShowdownResult[]): void {
    if (this.idle) return;
    for (const sd of showdown) this.revealSeat(sd.seat, sd.hole);
    this.glow.visible = false;
    for (const w of winners) {
      if (w.seat === 'player' || w.won <= 0) continue;
      let text = `Wins ${w.won}`;
      for (const sd of showdown) if (sd.seat === w.seat) text = `${sd.handName}! Wins ${w.won}`;
      this.think[w.seat].visible = false;
      this.bubbles[w.seat].show(text, 3.5);
    }
  }

  /** Back to the quiet, decorative table. */
  reset(): void {
    this.showIdle();
  }

  dispose(): void {
    this.table.remove(this.root);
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

  private faceMaterial(card: Card): THREE.MeshStandardMaterial {
    let m = this.faceMats[card];
    if (!m) {
      const tex = new THREE.CanvasTexture(drawCardFace(card));
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.anisotropy = this.maxAniso;
      m = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.55 });
      this.faceMats[card] = m;
    }
    return m;
  }

  private findSeat(s: PokerSnapshot, seat: SeatId): SeatState | undefined {
    for (let i = 0; i < s.seats.length; i++) if (s.seats[i].seat === seat) return s.seats[i];
    return undefined;
  }

  private clearCards(): void {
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
        (idx - 2) * 0.03,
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
    const present = !st.folded && (st.inHand || st.hole !== null);
    if (!present) {
      if (st.folded && slots[0].shown && !slots[0].hideWhenDone) this.muck(seat);
      return 0;
    }
    const faceUp = st.hole !== null;
    for (let c = 0; c < 2; c++) {
      const slot = slots[c];
      const card = st.hole ? st.hole[c] : -1;
      const x = l.cardX + (c === 0 ? -0.045 : 0.045);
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
      if (slot.card === hole[c] && slot.faceUp) continue;
      this.put(
        slot,
        hole[c],
        true,
        l.cardX + (c === 0 ? -0.045 : 0.045),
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

  private showIdle(): void {
    this.idle = true;
    this.handNumber = -1;
    this.clearCards();
    for (const seat of SEAT_ORDER) {
      const l = this.layout[seat];
      this.stackPile[seat].set(IDLE_STACK[seat]);
      this.betPile[seat].set(0);
      this.think[seat].visible = false;
      this.bubbles[seat].hide();
      if (seat === 'player') continue;
      const slots = this.hole[seat];
      for (let c = 0; c < 2; c++) {
        this.put(
          slots[c],
          -1,
          false,
          l.cardX + (c === 0 ? -0.045 : 0.045),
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
    this.potPile.set(0);
    this.glow.visible = false;
    const bl = this.layout.pug;
    this.btnX = bl.buttonX;
    this.btnZ = bl.buttonZ;
    this.button.position.x = this.btnX;
    this.button.position.z = this.btnZ;
  }
}
