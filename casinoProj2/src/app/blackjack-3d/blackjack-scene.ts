import * as THREE from 'three';
import { Card, Outcome, Phase } from '../blackjack/blackjack.models';

/* -------------------------------------------------------------------------- */
/*  Public API                                                                */
/* -------------------------------------------------------------------------- */

export interface SceneState {
  player: readonly Card[];
  dealer: readonly Card[];
  holeHidden: boolean;
  bet: number;
  phase: Phase;
  outcome: Outcome | null;
  /** Stake that was in play when the hand settled (after any doubling). */
  settledBet: number;
}

export interface SceneCallbacks {
  /** Ids of cards that are face up and have landed on the table. */
  onVisible(ids: ReadonlySet<number>): void;
  /** True while the dealer is still animating. */
  onBusy(busy: boolean): void;
}

/* -------------------------------------------------------------------------- */
/*  Layout constants (world units; the table top is y = 0)                    */
/* -------------------------------------------------------------------------- */

const v3 = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

const FLOOR_Y = -3.4;
const CARD_W = 1.1;
const CARD_H = 1.54;
const CARD_T = 0.02;
const PLAYER_Z = 0.95;
const DEALER_Z = -1.15;
const UPPER_ARM = 2.2;
const FORE_ARM = 2.3;
const HEAD_Y = FLOOR_Y + 6.5;
const SPOT_INTENSITY = 550; // raise or lower if the table looks too dark or washed out

const SHOE_TOP = new THREE.Vector3(2.9, 0.86, -2.45);
const DISCARD = new THREE.Vector3(-3.5, 0.1, -2.0);
const RACK = new THREE.Vector3(0, 0.3, -2.8);
const BET_POS = new THREE.Vector3(0, 0, 2.3);
const IDLE_LOOK = new THREE.Vector3(0, 2.4, 8);

const CAMERA_OFFSET = new THREE.Vector3(0, 5.4, 10.4); // relative to the target
const CAMERA_TARGET = new THREE.Vector3(0, 0.2, 0.4);

/** Solid things the dealer's arms must reach over, never through. */
const OBSTACLES: ReadonlyArray<{ min: THREE.Vector3; max: THREE.Vector3 }> = [
  { min: v3(-5.4, -5, -3.75), max: v3(5.4, 0.55, -3.05) }, // wooden rim, dealer side
  { min: v3(-5.4, -5, -3.05), max: v3(5.4, 0.3, 3.8) }, // felt
  { min: v3(-1.9, -1, -3.45), max: v3(1.9, 0.72, -2.3) }, // chip rack and its stacks
  { min: v3(2.05, -1, -3.55), max: v3(3.75, 0.95, -1.35) }, // card shoe
];

const CHIP_VALUES = [500, 100, 50, 10] as const;
const CHIP_COLORS: Record<number, string> = {
  10: '#9e1f32',
  50: '#1f3b63',
  100: '#232a26',
  500: '#5b2a7a',
};

/* -------------------------------------------------------------------------- */
/*  Small helpers                                                             */
/* -------------------------------------------------------------------------- */

const clamp01 = (t: number) => Math.min(1, Math.max(0, t));
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const easeInOut = (t: number) => (t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2);
const easeOut = (t: number) => 1 - Math.pow(1 - t, 3);
const smooth = (a: number, b: number, t: number) => easeInOut(clamp01((t - a) / (b - a)));

type HandName = 'player' | 'dealer';

interface CardRecord {
  card: Card;
  hand: HandName;
  mesh: THREE.Mesh;
  placed: boolean;
  revealQueued: boolean;
}

interface Arm {
  /** Signed angle the elbow has been swung up around the shoulder-hand line. */
  phi: number;
  shoulder: THREE.Vector3;
  rest: THREE.Vector3;
  pole: THREE.Vector3;
  target: THREE.Vector3;
  upper: THREE.Mesh;
  fore: THREE.Mesh;
  elbow: THREE.Mesh;
  hand: THREE.Mesh;
}

interface Tween {
  elapsed: number;
  duration: number;
  fn: (progress: number) => void;
  resolve: () => void;
}

function shade(hex: string, amount: number): string {
  const n = parseInt(hex.slice(1), 16);
  const mix = (c: number) => Math.round(amount >= 0 ? c + (255 - c) * amount : c * (1 + amount));
  return `rgb(${mix((n >> 16) & 255)},${mix((n >> 8) & 255)},${mix(n & 255)})`;
}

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

export class BlackjackScene {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.PerspectiveCamera(46, 1, 0.1, 120);
  private readonly clock = new THREE.Clock();
  private readonly owned: Array<{ dispose(): void }> = [];

  // animation
  private readonly tweens: Tween[] = [];
  private readonly queue: Array<() => Promise<void>> = [];
  private running = false;
  private disposed = false;
  private raf = 0;
  private time = 0;

  // cards and chips
  private readonly known = new Map<number, CardRecord>();
  private readonly hands: Record<HandName, CardRecord[]> = { player: [], dealer: [] };
  private readonly visible = new Set<number>();
  private readonly cardGeo: THREE.BoxGeometry;
  private readonly cardEdge: THREE.MeshStandardMaterial;
  private readonly cardBack: THREE.MeshStandardMaterial;
  private readonly faceMats = new Map<string, THREE.MeshStandardMaterial>();
  private readonly chipMats = new Map<number, THREE.Material[]>();
  private readonly chipGeo: THREE.BufferGeometry;
  private betGroup: THREE.Group | null = null;
  private betShown = 0;
  private settleQueued = false;

  // dealer
  private arms!: { left: Arm; right: Arm };
  private torso!: THREE.Mesh;
  private head!: THREE.Group;
  private mouth!: THREE.Group;
  private brows: THREE.Mesh[] = [];
  private eyes: THREE.Object3D[] = [];
  private mood = 0.4;
  private moodTarget = 0.4;
  private blinkIn = 3;
  private blinkLeft = 0;
  private readonly lookGoal = IDLE_LOOK.clone();
  private readonly lookNow = IDLE_LOOK.clone();
  private readonly tmp = new THREE.Vector3();

  // camera
  private fit = 1;
  private readonly pointer = new THREE.Vector2();
  private readonly camOffset = new THREE.Vector2();

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly cb: SceneCallbacks,
  ) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;

    this.cardGeo = this.own(new THREE.BoxGeometry(CARD_W, CARD_T, CARD_H));
    this.cardEdge = this.own(new THREE.MeshStandardMaterial({ color: '#e8e2d2', roughness: 0.8 }));
    this.cardBack = this.own(
      new THREE.MeshStandardMaterial({ map: this.makeBackTexture(), roughness: 0.6 }),
    );
    this.chipGeo = this.own(this.makeChipGeometry());

    this.buildEnvironment();
    this.buildLights();
    this.buildTable();
    this.buildDealer();

    window.addEventListener('pointermove', this.onPointer);
    this.resize(canvas.clientWidth || 1, canvas.clientHeight || 1);
    this.animate();
  }

  /* ---------------------------------------------------------------------- */
  /*  Public methods                                                        */
  /* ---------------------------------------------------------------------- */

  resize(width: number, height: number): void {
    if (this.disposed || width < 1 || height < 1) return;
    this.renderer.setSize(width, height, false);
    const aspect = width / height;
    this.camera.aspect = aspect;
    this.fit = Math.max(1, 1.05 / aspect);
    this.camera.updateProjectionMatrix();
  }

  /** Brings the 3D table in line with the game state. Safe to call often. */
  update(s: SceneState): void {
    if (this.disposed) return;

    // 1. Cards that left the game are swept away.
    const ids = new Set<number>([...s.player, ...s.dealer].map((c) => c.id));
    const gone = [...this.known.values()].filter((r) => !ids.has(r.card.id));
    if (gone.length) {
      gone.forEach((r) => this.known.delete(r.card.id));
      this.enqueue(() => this.sweep(gone));
    }

    // 2. Chips for the current bet (settled hands animate their own chips).
    if (s.phase !== 'settled') {
      this.settleQueued = false;
      this.moodTarget = 0.4;
      this.showBet(s.bet);
    }

    // 3. New cards are dealt: player, dealer, player, dealer on the opening deal.
    const fresh = (cards: readonly Card[], hand: HandName) =>
      cards.filter((c) => !this.known.has(c.id)).map((card) => ({ card, hand }));
    const newPlayer = fresh(s.player, 'player');
    const newDealer = fresh(s.dealer, 'dealer');
    const order: Array<{ card: Card; hand: HandName }> = [];
    for (let i = 0; i < Math.max(newPlayer.length, newDealer.length); i++) {
      if (newPlayer[i]) order.push(newPlayer[i]);
      if (newDealer[i]) order.push(newDealer[i]);
    }
    for (const { card, hand } of order) {
      const rec = this.makeRecord(card, hand);
      this.known.set(card.id, rec);
      this.enqueue(() => this.dealCard(rec));
    }

    // 4. The dealer turns the hole card over once the game says so.
    if (!s.holeHidden && s.dealer.length >= 2) {
      const hole = this.known.get(s.dealer[1].id);
      if (hole && !hole.revealQueued) {
        hole.revealQueued = true;
        this.enqueue(() => this.flipHole(hole));
      }
    }

    // 5. Pay out or collect the chips.
    if (s.phase === 'settled' && s.outcome && !this.settleQueued) {
      this.settleQueued = true;
      const { outcome, settledBet } = s;
      this.enqueue(() => this.settleChips(outcome, settledBet));
    }
  }

  dispose(): void {
    this.disposed = true;
    cancelAnimationFrame(this.raf);
    window.removeEventListener('pointermove', this.onPointer);
    this.tweens.splice(0).forEach((t) => t.resolve());
    this.scene.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        obj.geometry.dispose();
      }
    });
    this.faceMats.forEach((m) => {
      m.map?.dispose();
      m.dispose();
    });
    this.chipMats.forEach((mats) =>
      mats.forEach((m) => {
        (m as THREE.MeshStandardMaterial).map?.dispose();
        m.dispose();
      }),
    );
    this.owned.forEach((o) => o.dispose());
    this.renderer.dispose();
  }

  /* ---------------------------------------------------------------------- */
  /*  Render loop                                                           */
  /* ---------------------------------------------------------------------- */

  private readonly onPointer = (e: PointerEvent): void => {
    const r = this.canvas.getBoundingClientRect();
    if (r.width < 1 || r.height < 1) return;
    this.pointer.set(
      ((e.clientX - r.left) / r.width - 0.5) * 2,
      ((e.clientY - r.top) / r.height - 0.5) * 2,
    );
  };

  private readonly animate = (): void => {
    if (this.disposed) return;
    this.raf = requestAnimationFrame(this.animate);
    const dt = Math.min(this.clock.getDelta(), 0.05);
    this.time += dt;
    this.stepTweens(dt);
    this.stepDealer(dt);
    this.stepCamera();
    this.renderer.render(this.scene, this.camera);
  };

  private stepTweens(dt: number): void {
    for (const tw of [...this.tweens]) {
      tw.elapsed += dt;
      const p = clamp01(tw.elapsed / tw.duration);
      tw.fn(p);
      if (p >= 1) {
        this.tweens.splice(this.tweens.indexOf(tw), 1);
        tw.resolve();
      }
    }
  }

  private stepCamera(): void {
    this.camOffset.x += (this.pointer.x * 0.9 - this.camOffset.x) * 0.04;
    this.camOffset.y += (-this.pointer.y * 0.35 - this.camOffset.y) * 0.04;
    this.camera.position
      .copy(CAMERA_TARGET)
      .addScaledVector(CAMERA_OFFSET, this.fit)
      .add(v3(this.camOffset.x, this.camOffset.y, 0));
    this.camera.lookAt(CAMERA_TARGET);
  }

  private tween(duration: number, fn: (progress: number) => void): Promise<void> {
    if (this.disposed) return Promise.resolve();
    if (duration <= 0) {
      fn(1);
      return Promise.resolve();
    }
    return new Promise((resolve) => this.tweens.push({ elapsed: 0, duration, fn, resolve }));
  }

  private wait(seconds: number): Promise<void> {
    return this.tween(seconds, () => undefined);
  }

  /* ---------------------------------------------------------------------- */
  /*  Action queue (everything the dealer does happens one step at a time)  */
  /* ---------------------------------------------------------------------- */

  private enqueue(job: () => Promise<void>): void {
    this.queue.push(job);
    if (!this.running) {
      this.running = true;
      queueMicrotask(() => void this.pump());
    }
  }

  private async pump(): Promise<void> {
    this.cb.onBusy(true);
    try {
      for (;;) {
        while (this.queue.length && !this.disposed) {
          const job = this.queue.shift()!;
          try {
            await job();
          } catch (error) {
            console.error('3D blackjack: animation step failed', error);
          }
        }
        if (this.disposed) break;
        await this.restArms();
        if (!this.queue.length) break;
      }
    } finally {
      this.running = false;
      if (!this.disposed) this.cb.onBusy(false);
    }
  }

  private restArms(): Promise<void> {
    const moves = [this.arms.left, this.arms.right]
      .filter((arm) => arm.target.distanceTo(arm.rest) > 0.03)
      .map((arm) => this.moveHand(arm, arm.rest, 0.45));
    return Promise.all(moves).then(() => undefined);
  }

  private emitVisible(): void {
    this.cb.onVisible(new Set(this.visible));
  }

  /* ---------------------------------------------------------------------- */
  /*  Dealer actions                                                        */
  /* ---------------------------------------------------------------------- */

  private moveHand(
    arm: Arm,
    to: THREE.Vector3,
    duration: number,
    lift = 0,
    onFrame?: (hand: THREE.Vector3, progress: number) => void,
  ): Promise<void> {
    const from = arm.target.clone();
    const dest = to.clone();
    return this.tween(duration, (t) => {
      const e = easeInOut(t);
      arm.target.lerpVectors(from, dest, e);
      arm.target.y += Math.sin(Math.PI * e) * lift;
      this.lookGoal.copy(arm.target);
      onFrame?.(arm.target, t);
    });
  }

  private async dealCard(rec: CardRecord): Promise<void> {
    const arm = this.arms.left;
    const mesh = rec.mesh;
    const list = this.hands[rec.hand];
    const index = list.length;
    const faceUp = !(rec.hand === 'dealer' && index === 1);
    const yaw = this.yawFor(rec.card);

    // Pick the card up from the shoe, face down.
    mesh.visible = true;
    mesh.position.copy(SHOE_TOP);
    mesh.rotation.set(0, 0, Math.PI);
    await this.moveHand(arm, SHOE_TOP.clone().add(v3(0, 0.3, 0)), 0.28, 0.1);

    list.push(rec);
    const slot = this.slotFor(rec.hand, index, list.length);
    const carryTo =
      rec.hand === 'player'
        ? v3(slot.x * 0.4, 0.75, -0.2)
        : slot.clone().add(v3(0, 0.55, 0));

    // Carry it across the table, turning it face up on the way.
    await this.moveHand(arm, carryTo, 0.4, 0.45, (hand, t) => {
      mesh.position.set(hand.x, hand.y - 0.12, hand.z + 0.12);
      mesh.rotation.set(0, yaw * t, faceUp ? Math.PI * (1 - smooth(0.3, 0.95, t)) : Math.PI);
    });

    // Let go: the card settles into its slot and the rest of the hand shuffles over.
    const from = mesh.position.clone();
    const others = this.relayout(rec.hand, rec, 0.25);
    if (rec.hand === 'player') {
      const back = this.moveHand(arm, arm.rest, 0.45);
      const slide = this.tween(0.32, (t) => {
        const e = easeOut(t);
        mesh.position.lerpVectors(from, slot, e);
        mesh.position.y += Math.sin(Math.PI * e) * 0.15;
      });
      await Promise.all([slide, others, back]);
    } else {
      const drop = this.tween(0.18, (t) => mesh.position.lerpVectors(from, slot, easeOut(t)));
      await Promise.all([drop, others]);
    }

    mesh.position.copy(slot);
    mesh.rotation.set(0, yaw, faceUp ? 0 : Math.PI);
    rec.placed = true;
    if (faceUp) {
      this.visible.add(rec.card.id);
      this.emitVisible();
    }
  }

  private async flipHole(rec: CardRecord): Promise<void> {
    const arm = this.arms.left;
    const mesh = rec.mesh;
    const base = mesh.position.clone();
    await this.moveHand(arm, base.clone().add(v3(0.7, 0.55, 0.1)), 0.35, 0.1);
    await Promise.all([
      this.moveHand(arm, base.clone().add(v3(-0.1, 0.5, 0.1)), 0.5),
      this.tween(0.5, (t) => {
        const e = easeInOut(t);
        mesh.rotation.z = Math.PI * (1 - e);
        mesh.position.y = base.y + Math.sin(Math.PI * e) * 0.55;
      }),
    ]);
    mesh.position.copy(base);
    mesh.rotation.z = 0;
    this.visible.add(rec.card.id);
    this.emitVisible();
    await this.wait(0.25);
  }

  private async sweep(recs: CardRecord[]): Promise<void> {
    recs.forEach((r) => this.visible.delete(r.card.id));
    this.emitVisible();

    const shown = recs.filter((r) => r.mesh.visible);
    if (shown.length) {
      const arm = this.arms.right;
      await this.moveHand(arm, v3(0.6, 0.55, -0.1), 0.3, 0.1);

      const each = 0.6;
      const stagger = 0.07;
      const total = each + stagger * Math.max(0, shown.length - 1);
      const starts = shown.map((r) => r.mesh.position.clone());
      const yaws = shown.map((r) => r.mesh.rotation.y);
      await Promise.all([
        this.moveHand(arm, DISCARD.clone().add(v3(0.4, 0.5, 0.3)), total, 0.2),
        this.tween(total, (p) => {
          const sec = p * total;
          shown.forEach((r, i) => {
            const e = easeInOut(clamp01((sec - i * stagger) / each));
            const end = v3(DISCARD.x, DISCARD.y + i * 0.02, DISCARD.z);
            r.mesh.position.lerpVectors(starts[i], end, e);
            r.mesh.position.y += Math.sin(Math.PI * e) * 0.35;
            r.mesh.rotation.y = lerp(yaws[i], 0.2, e);
          });
        }),
      ]);
    }

    for (const r of recs) {
      this.scene.remove(r.mesh);
      this.hands[r.hand] = this.hands[r.hand].filter((x) => x !== r);
    }
  }

  private async settleChips(outcome: Outcome, stake: number): Promise<void> {
    const stakeGroup = this.betGroup ?? this.placeChips(stake, BET_POS);
    this.betGroup = null;
    this.betShown = 0;

    if (outcome === 'lose') {
      this.moodTarget = 1;
      await this.wait(0.35);
      await this.slideGroup(stakeGroup, RACK, 0.7, false);
    } else if (outcome === 'push') {
      this.moodTarget = 0.1;
      await this.wait(0.45);
      await this.slideGroup(stakeGroup, v3(0, 0, 5.2), 0.7, true);
    } else {
      this.moodTarget = -0.8;
      const payout = outcome === 'blackjack' ? stake * 1.5 : stake;
      const winnings = this.placeChips(Math.max(10, Math.round(payout / 10) * 10), BET_POS);
      winnings.position.x = 1.7;
      await this.wait(0.7);
      await Promise.all([
        this.slideGroup(stakeGroup, v3(0, 0, 5.2), 0.7, true),
        this.slideGroup(winnings, v3(1.7, 0, 5.2), 0.7, true),
      ]);
    }
  }

  private async slideGroup(
    group: THREE.Group,
    to: THREE.Vector3,
    seconds: number,
    shrink: boolean,
  ): Promise<void> {
    const from = group.position.clone();
    const dest = to.clone();
    // keep any sideways offset the group already had when it is heading for the player
    if (shrink) dest.x = from.x;
    await this.tween(seconds, (t) => {
      const e = easeInOut(t);
      group.position.lerpVectors(from, dest, e);
      group.position.y += Math.sin(Math.PI * e) * 0.25;
      if (shrink) group.scale.setScalar(1 - 0.6 * e);
    });
    this.scene.remove(group);
  }

  /* ---------------------------------------------------------------------- */
  /*  Cards and chips                                                       */
  /* ---------------------------------------------------------------------- */

  private makeRecord(card: Card, hand: HandName): CardRecord {
    const materials = [
      this.cardEdge,
      this.cardEdge,
      this.faceMaterial(card),
      this.cardBack,
      this.cardEdge,
      this.cardEdge,
    ];
    const mesh = new THREE.Mesh(this.cardGeo, materials);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.visible = false;
    this.scene.add(mesh);
    return { card, hand, mesh, placed: false, revealQueued: false };
  }

  private yawFor(card: Card): number {
    return (((card.id * 37) % 11) - 5) * 0.014;
  }

  private slotFor(hand: HandName, index: number, count: number): THREE.Vector3 {
    const spacing = Math.min(0.74, 4.4 / Math.max(count, 1));
    const x = (index - (count - 1) / 2) * spacing;
    const y = CARD_T / 2 + 0.004 + index * (CARD_T + 0.004);
    return v3(x, y, hand === 'player' ? PLAYER_Z : DEALER_Z);
  }

  private relayout(hand: HandName, except: CardRecord, duration: number): Promise<void> {
    const list = this.hands[hand];
    const moves = list
      .filter((r) => r !== except && r.placed)
      .map((r) => ({
        mesh: r.mesh,
        from: r.mesh.position.clone(),
        to: this.slotFor(hand, list.indexOf(r), list.length),
      }));
    if (!moves.length) return Promise.resolve();
    return this.tween(duration, (t) => {
      const e = easeInOut(t);
      for (const m of moves) m.mesh.position.lerpVectors(m.from, m.to, e);
    });
  }

  private faceMaterial(card: Card): THREE.MeshStandardMaterial {
    const key = card.rank + card.suit;
    let mat = this.faceMats.get(key);
    if (!mat) {
      mat = new THREE.MeshStandardMaterial({ map: this.makeFaceTexture(card), roughness: 0.55 });
      this.faceMats.set(key, mat);
    }
    return mat;
  }

  private makeFaceTexture(card: Card): THREE.CanvasTexture {
    const [canvas, g] = makeCanvas(256, 358);
    const red = card.suit === '♥' || card.suit === '♦';
    const ink = red ? '#a31526' : '#16191a';

    g.fillStyle = '#faf6ec';
    g.beginPath();
    g.roundRect(0, 0, 256, 358, 18);
    g.fill();
    g.strokeStyle = 'rgba(0,0,0,0.18)';
    g.lineWidth = 3;
    g.stroke();

    g.fillStyle = ink;
    g.textAlign = 'center';
    g.textBaseline = 'alphabetic';

    const corner = () => {
      g.font = `700 ${card.rank === '10' ? 46 : 56}px Georgia, serif`;
      g.fillText(card.rank, 36, 60);
      g.font = '700 46px Georgia, serif';
      g.fillText(card.suit, 36, 110);
    };
    corner();
    g.save();
    g.translate(256, 358);
    g.rotate(Math.PI);
    corner();
    g.restore();

    const faceCard = card.rank === 'J' || card.rank === 'Q' || card.rank === 'K';
    if (faceCard) {
      g.font = '700 150px Georgia, serif';
      g.fillText(card.rank, 128, 215);
      g.font = '700 64px Georgia, serif';
      g.fillText(card.suit, 128, 285);
    } else {
      g.font = `${card.rank === 'A' ? 190 : 140}px Georgia, serif`;
      g.fillText(card.suit, 128, card.rank === 'A' ? 235 : 225);
    }
    return this.finishTexture(canvas);
  }

  private makeBackTexture(): THREE.CanvasTexture {
    const [canvas, g] = makeCanvas(256, 358);
    g.fillStyle = '#faf6ec';
    g.beginPath();
    g.roundRect(0, 0, 256, 358, 18);
    g.fill();
    g.save();
    g.beginPath();
    g.roundRect(16, 16, 224, 326, 8);
    g.clip();
    g.fillStyle = '#9e1f32';
    g.fillRect(0, 0, 256, 358);
    g.strokeStyle = 'rgba(250,246,236,0.55)';
    g.lineWidth = 2;
    for (let i = -360; i < 360; i += 26) {
      g.beginPath();
      g.moveTo(i, 0);
      g.lineTo(i + 358, 358);
      g.moveTo(i + 358, 0);
      g.lineTo(i, 358);
      g.stroke();
    }
    g.restore();
    return this.finishTexture(canvas);
  }

  private finishTexture(canvas: HTMLCanvasElement): THREE.CanvasTexture {
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = this.renderer.capabilities.getMaxAnisotropy();
    return tex;
  }

  private showBet(amount: number): void {
    if (amount === this.betShown) return;
    this.betShown = amount;
    if (this.betGroup) {
      this.scene.remove(this.betGroup);
      this.betGroup = null;
    }
    if (amount <= 0) return;
    const group = this.placeChips(amount, BET_POS);
    this.betGroup = group;
    void this.tween(0.22, (t) => (group.position.y = (1 - easeOut(t)) * 0.6));
  }

  private placeChips(amount: number, at: THREE.Vector3): THREE.Group {
    const group = this.buildChips(amount);
    group.position.copy(at);
    this.scene.add(group);
    return group;
  }

  private buildChips(amount: number): THREE.Group {
    const group = new THREE.Group();
    let remaining = amount;
    const columns: Array<{ value: number; count: number }> = [];
    for (const value of CHIP_VALUES) {
      const count = Math.floor(remaining / value);
      remaining -= count * value;
      if (count > 0) columns.push({ value, count });
    }
    if (!columns.length) columns.push({ value: 10, count: 1 });

    columns.forEach((col, ci) => {
      const x = (ci - (columns.length - 1) / 2) * 1.0;
      for (let j = 0; j < Math.min(col.count, 14); j++) {
        const chip = new THREE.Mesh(this.chipGeo, this.chipMaterials(col.value));
        chip.position.set(x + ((j * 7) % 3) * 0.008, 0.065 + j * 0.125, ((j * 5) % 3) * 0.008);
        chip.rotation.y = j * 0.7;
        chip.castShadow = true;
        chip.receiveShadow = true;
        group.add(chip);
      }
    });
    return group;
  }

  /** A chip with a rounded edge: wall and chamfers (group 0), top face (1), bottom face (2). */
  private makeChipGeometry(): THREE.BufferGeometry {
    const N = 48;
    const r = 0.42;
    const h = 0.12;
    const bev = 0.03;
    const rin = r - bev;
    const hy = h / 2;
    const pos: number[] = [];
    const nor: number[] = [];
    const uv: number[] = [];
    const idx: number[] = [];

    // wall and chamfers: four rings joined into three bands
    const rings = [
      { rad: rin, y: hy, nr: 0.45, ny: 0.89 },
      { rad: r, y: hy - bev, nr: 0.89, ny: 0.45 },
      { rad: r, y: -hy + bev, nr: 0.89, ny: -0.45 },
      { rad: rin, y: -hy, nr: 0.45, ny: -0.89 },
    ];
    rings.forEach((ring, j) => {
      for (let i = 0; i <= N; i++) {
        const a = (i / N) * Math.PI * 2;
        pos.push(Math.cos(a) * ring.rad, ring.y, Math.sin(a) * ring.rad);
        nor.push(Math.cos(a) * ring.nr, ring.ny, Math.sin(a) * ring.nr);
        uv.push(i / N, 1 - j / 3);
      }
    });
    for (let j = 0; j < 3; j++) {
      for (let i = 0; i < N; i++) {
        const a = j * (N + 1) + i;
        const b = a + 1;
        const c = (j + 1) * (N + 1) + i;
        const d = c + 1;
        idx.push(a, b, d, a, d, c);
      }
    }
    const wallCount = idx.length;

    // flat top and bottom faces
    const cap = (y: number, ny: number, up: boolean) => {
      const base = pos.length / 3;
      pos.push(0, y, 0);
      nor.push(0, ny, 0);
      uv.push(0.5, 0.5);
      for (let i = 0; i <= N; i++) {
        const a = (i / N) * Math.PI * 2;
        pos.push(Math.cos(a) * rin, y, Math.sin(a) * rin);
        nor.push(0, ny, 0);
        uv.push(0.5 + (Math.cos(a) * rin) / (2 * r), 0.5 - (Math.sin(a) * rin) / (2 * r));
      }
      for (let i = 0; i < N; i++) {
        if (up) idx.push(base, base + i + 2, base + i + 1);
        else idx.push(base, base + i + 1, base + i + 2);
      }
    };
    cap(hy, 1, true);
    cap(-hy, -1, false);

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    geo.setIndex(idx);
    geo.addGroup(0, wallCount, 0);
    geo.addGroup(wallCount, N * 3, 1);
    geo.addGroup(wallCount + N * 3, N * 3, 2);
    return geo;
  }

  private chipMaterials(value: number): THREE.Material[] {
    let mats = this.chipMats.get(value);
    if (mats) return mats;

    const color = CHIP_COLORS[value] ?? '#9e1f32';
    const ivory = '#f3eee0';
    const SPOTS = 6;
    const R = 512;

    // top face: edge spots, inlay ring, suits and the value
    const [top, g] = makeCanvas(1024, 1024);
    g.translate(R, R);
    g.fillStyle = color;
    g.beginPath();
    g.arc(0, 0, R, 0, Math.PI * 2);
    g.fill();

    g.fillStyle = ivory;
    for (let k = 0; k < SPOTS; k++) {
      const a = (k / SPOTS) * Math.PI * 2;
      const half = 0.17;
      g.beginPath();
      g.arc(0, 0, R * 0.93, a - half, a + half);
      g.arc(0, 0, R * 0.79, a + half, a - half, true);
      g.closePath();
      g.fill();
    }

    g.strokeStyle = ivory;
    g.lineWidth = 7;
    g.beginPath();
    g.arc(0, 0, R * 0.74, 0, Math.PI * 2);
    g.stroke();

    g.fillStyle = shade(color, 0.16);
    g.beginPath();
    g.arc(0, 0, R * 0.66, 0, Math.PI * 2);
    g.fill();
    g.lineWidth = 5;
    g.strokeStyle = 'rgba(243,238,224,0.85)';
    g.beginPath();
    g.arc(0, 0, R * 0.6, 0, Math.PI * 2);
    g.stroke();

    g.fillStyle = 'rgba(243,238,224,0.9)';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.font = '700 70px Georgia, serif';
    ['♠', '♥', '♦', '♣'].forEach((suit, i) => {
      const a = Math.PI / 4 + (i * Math.PI) / 2;
      g.fillText(suit, Math.cos(a) * R * 0.46, Math.sin(a) * R * 0.46);
    });
    g.font = `700 ${value >= 100 ? 170 : 200}px Georgia, serif`;
    g.fillText(String(value), 0, 12);

    // fine speckle so the plastic is not perfectly flat
    g.setTransform(1, 0, 0, 1, 0, 0);
    for (let i = 0; i < 1400; i++) {
      g.fillStyle = Math.random() < 0.5 ? 'rgba(0,0,0,0.07)' : 'rgba(255,255,255,0.06)';
      g.fillRect(Math.random() * 1024, Math.random() * 1024, 3, 3);
    }

    // side: matching edge spots, lit from above like a rounded edge
    const [sideCanvas, s2] = makeCanvas(1024, 64);
    s2.fillStyle = color;
    s2.fillRect(0, 0, 1024, 64);
    s2.fillStyle = ivory;
    const spotW = 1024 * (0.34 / (Math.PI * 2));
    for (let k = 0; k < SPOTS; k++) {
      const cx = (k / SPOTS) * 1024;
      s2.fillRect(cx - spotW / 2, 0, spotW, 64);
      if (k === 0) s2.fillRect(1024 - spotW / 2, 0, spotW, 64);
    }
    const shadeBand = s2.createLinearGradient(0, 0, 0, 64);
    shadeBand.addColorStop(0, 'rgba(255,255,255,0.22)');
    shadeBand.addColorStop(0.5, 'rgba(0,0,0,0)');
    shadeBand.addColorStop(1, 'rgba(0,0,0,0.3)');
    s2.fillStyle = shadeBand;
    s2.fillRect(0, 0, 1024, 64);

    const sideTex = this.finishTexture(sideCanvas);
    sideTex.wrapS = THREE.RepeatWrapping;
    const topTex = this.finishTexture(top);
    const make = (map: THREE.Texture) =>
      new THREE.MeshPhysicalMaterial({
        map,
        roughness: 0.42,
        clearcoat: 0.55,
        clearcoatRoughness: 0.3,
      });

    mats = [make(sideTex), make(topTex), make(topTex)];
    this.chipMats.set(value, mats);
    return mats;
  }

  /* ---------------------------------------------------------------------- */
  /*  Building the room, table and lights                                   */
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
    mat: THREE.Material,
    parent: THREE.Object3D = this.scene,
    shadows = true,
  ): THREE.Mesh {
    this.own(geo);
    const mesh = new THREE.Mesh(geo, mat);
    mesh.castShadow = shadows;
    mesh.receiveShadow = shadows;
    parent.add(mesh);
    return mesh;
  }

  private buildEnvironment(): void {
    this.scene.background = new THREE.Color('#1a0d0f');
    this.scene.fog = new THREE.Fog('#1a0d0f', 22, 48);

    // carpet
    const [carpet, g] = makeCanvas(256, 256);
    g.fillStyle = '#34141a';
    g.fillRect(0, 0, 256, 256);
    g.strokeStyle = 'rgba(210,169,79,0.28)';
    g.lineWidth = 2;
    g.beginPath();
    g.moveTo(128, 8);
    g.lineTo(248, 128);
    g.lineTo(128, 248);
    g.lineTo(8, 128);
    g.closePath();
    g.stroke();
    g.beginPath();
    g.arc(128, 128, 14, 0, Math.PI * 2);
    g.stroke();
    const carpetTex = this.own(this.finishTexture(carpet));
    carpetTex.wrapS = carpetTex.wrapT = THREE.RepeatWrapping;
    carpetTex.repeat.set(16, 16);
    const floor = this.add(
      new THREE.PlaneGeometry(90, 90),
      this.own(new THREE.MeshStandardMaterial({ map: carpetTex, roughness: 1 })),
      this.scene,
      false,
    );
    floor.receiveShadow = true;
    floor.rotation.x = -Math.PI / 2;
    floor.position.y = FLOOR_Y;

    // striped back wall
    const [wall, w] = makeCanvas(128, 8);
    w.fillStyle = '#2a1014';
    w.fillRect(0, 0, 128, 8);
    w.fillStyle = '#3a181e';
    w.fillRect(0, 0, 32, 8);
    const wallTex = this.own(this.finishTexture(wall));
    wallTex.wrapS = THREE.RepeatWrapping;
    wallTex.repeat.set(30, 1);
    const wallMesh = this.add(
      new THREE.PlaneGeometry(90, 26),
      this.own(new THREE.MeshStandardMaterial({ map: wallTex, roughness: 1 })),
      this.scene,
      false,
    );
    wallMesh.position.set(0, FLOOR_Y + 13, -16);

    // string of warm bulbs
    const bulb = this.own(new THREE.MeshBasicMaterial({ color: '#ffd89a' }));
    const bulbGeo = this.own(new THREE.SphereGeometry(0.17, 12, 8));
    const count = 26;
    for (let i = 0; i <= count; i++) {
      const t = i / count;
      const mesh = new THREE.Mesh(bulbGeo, bulb);
      mesh.position.set(-16 + 32 * t, 5.6 - 2.3 * (1 - Math.pow(2 * t - 1, 2)), -15.4);
      this.scene.add(mesh);
    }
  }

  private buildLights(): void {
    this.scene.add(new THREE.HemisphereLight('#ffe8c8', '#2a1216', 0.7));

    const spot = new THREE.SpotLight('#fff1d6', SPOT_INTENSITY, 0, 0.62, 0.65, 2);
    spot.position.set(0, 11, 1.2);
    spot.target.position.set(0, 0, -0.5);
    spot.castShadow = true;
    spot.shadow.mapSize.set(2048, 2048);
    spot.shadow.camera.near = 4;
    spot.shadow.camera.far = 24;
    spot.shadow.bias = -0.0004;
    spot.shadow.normalBias = 0.02;
    this.scene.add(spot, spot.target);

    const fill = new THREE.DirectionalLight('#9fb4ff', 0.35);
    fill.position.set(-6, 6, 8);
    this.scene.add(fill);

    // soft light on the dealer's face
    const face = new THREE.PointLight('#ffd9b0', 30, 0, 2);
    face.position.set(0, 3.8, -1.2);
    this.scene.add(face);
  }

  private buildTable(): void {
    const feltMat = this.std('#14513b', 1);
    const wood = this.std('#3a2418', 0.55);
    const brass = this.std('#d2a94f', 0.35, 0.8);
    const dark = this.std('#16191a', 0.6);

    const ellipse = (a: number, b: number) => {
      const s = new THREE.Shape();
      s.absellipse(0, 0, a, b, 0, Math.PI * 2, false, 0);
      return s;
    };
    const extrude = (shape: THREE.Shape, depth: number, bevel: number) =>
      new THREE.ExtrudeGeometry(shape, {
        depth,
        bevelEnabled: bevel > 0,
        bevelThickness: bevel,
        bevelSize: bevel,
        bevelSegments: 3,
        curveSegments: 96,
      });

    // felt top (top surface sits at y = 0)
    const felt = this.add(extrude(ellipse(4.8, 3.2), 0.3, 0.04), feltMat);
    felt.rotation.x = -Math.PI / 2;
    felt.position.y = -0.34;

    // wooden rim with a hole for the felt
    const rimShape = ellipse(5.25, 3.65);
    rimShape.holes.push(new THREE.Path().absellipse(0, 0, 4.8, 3.2, 0, Math.PI * 2, false, 0));
    const rim = this.add(extrude(rimShape, 0.5, 0.04), wood);
    rim.rotation.x = -Math.PI / 2;
    rim.position.y = -0.34;

    // apron, pedestal and base
    const apron = this.add(extrude(ellipse(4.6, 3.0), 0.6, 0), dark);
    apron.rotation.x = -Math.PI / 2;
    apron.position.y = -0.98;
    this.add(new THREE.CylinderGeometry(0.7, 0.9, 2.4, 24), dark).position.y = -2.2;
    this.add(new THREE.CylinderGeometry(1.8, 1.9, 0.2, 32), brass).position.y = FLOOR_Y + 0.1;

    // printed markings
    const [marks, g] = makeCanvas(2048, 1365);
    g.textAlign = 'center';
    g.textBaseline = 'alphabetic';
    g.fillStyle = 'rgba(210,169,79,0.88)';
    g.font = '600 62px Georgia, serif';
    drawArcText(g, 'BLACKJACK PAYS 3 TO 2', 1024, 1109, 981, 14);
    g.fillStyle = 'rgba(250,246,236,0.7)';
    g.font = '400 40px Georgia, serif';
    drawArcText(g, 'Dealer must stand on all 17s', 1024, 1109, 896, 6);
    g.strokeStyle = 'rgba(210,169,79,0.7)';
    g.lineWidth = 6;
    g.beginPath();
    g.arc(1024, 1152, 190, 0, Math.PI * 2);
    g.stroke();
    const markTex = this.own(this.finishTexture(marks));
    const markPlane = this.add(
      new THREE.PlaneGeometry(9.6, 6.4),
      this.own(new THREE.MeshStandardMaterial({ map: markTex, transparent: true, roughness: 1 })),
      this.scene,
      false,
    );
    markPlane.receiveShadow = true;
    markPlane.rotation.x = -Math.PI / 2;
    markPlane.position.y = 0.004;

    // card shoe
    const shoe = new THREE.Group();
    shoe.position.set(SHOE_TOP.x, 0, SHOE_TOP.z);
    this.scene.add(shoe);
    this.add(new THREE.BoxGeometry(1.5, 0.8, 2.0), dark, shoe).position.y = 0.4;
    this.add(new THREE.BoxGeometry(1.56, 0.06, 2.06), brass, shoe).position.y = 0.8;
    const ramp = this.add(new THREE.BoxGeometry(1.12, 0.3, 1.6), this.std('#e8e2d2', 0.8), shoe);
    ramp.position.y = 0.72;

    // chip rack in front of the dealer
    const rack = new THREE.Group();
    rack.position.set(0, 0, -2.85);
    this.scene.add(rack);
    this.add(new THREE.BoxGeometry(3.4, 0.14, 0.85), dark, rack).position.y = 0.07;
    CHIP_VALUES.forEach((value, i) => {
      for (let col = 0; col < 2; col++) {
        const x = -1.35 + (i * 2 + col) * 0.38;
        for (let j = 0; j < 4; j++) {
          const chip = new THREE.Mesh(this.chipGeo, this.chipMaterials(value));
          chip.scale.set(0.8, 0.9, 0.8);
          chip.position.set(x, 0.14 + 0.054 + j * 0.108, 0);
          chip.castShadow = true;
          rack.add(chip);
        }
      }
    });
  }

  private buildDealer(): void {
    const skin = this.std('#e0ac84', 0.7);
    const shirt = this.std('#f1ede2', 0.85);
    const vest = this.std('#16191a', 0.7);
    const trousers = this.std('#101214', 0.8);
    const hair = this.std('#1b1210', 0.6);
    const tie = this.std('#9e1f32', 0.6);
    const gold = this.std('#d2a94f', 0.35, 0.8);

    const body = new THREE.Group();
    body.position.set(0, FLOOR_Y, -4.4);
    this.scene.add(body);

    // legs and torso
    this.add(new THREE.BoxGeometry(0.75, 2.3, 0.8), trousers, body).position.set(-0.42, 1.15, 0);
    this.add(new THREE.BoxGeometry(0.75, 2.3, 0.8), trousers, body).position.set(0.42, 1.15, 0);
    this.torso = this.add(new THREE.CylinderGeometry(1.05, 0.95, 3.3, 32), shirt, body);
    this.torso.position.y = 3.75;
    this.torso.scale.z = 0.6;
    for (const side of [-1, 1]) {
      const panel = this.add(new THREE.BoxGeometry(0.7, 2.7, 0.1), vest, body);
      panel.position.set(side * 0.5, 3.65, 0.58);
      panel.rotation.y = side * 0.33;
    }
    for (let i = 0; i < 3; i++) {
      this.add(new THREE.SphereGeometry(0.06, 8, 6), gold, body).position.set(0.18, 3.2 + i * 0.55, 0.66);
    }
    this.add(new THREE.CylinderGeometry(0.28, 0.3, 0.5, 16), skin, body).position.y = 5.65;

    // bow tie
    for (const side of [-1, 1]) {
      const wing = this.add(new THREE.ConeGeometry(0.17, 0.4, 12), tie, body);
      wing.rotation.z = (-side * Math.PI) / 2;
      wing.position.set(side * 0.2, 5.2, 0.62);
    }
    this.add(new THREE.SphereGeometry(0.09, 10, 8), tie, body).position.set(0, 5.2, 0.64);

    // head
    this.head = new THREE.Group();
    this.head.position.set(0, 6.5, 0.1);
    body.add(this.head);
    this.add(new THREE.SphereGeometry(0.62, 32, 24), skin, this.head);
    const cap = this.add(new THREE.SphereGeometry(0.66, 28, 16, 0, Math.PI * 2, 0, Math.PI * 0.52), hair, this.head);
    cap.rotation.x = -0.4;
    cap.position.y = 0.04;
    for (const side of [-1, 1]) {
      this.add(new THREE.SphereGeometry(0.13, 12, 10), skin, this.head).position.set(side * 0.62, 0, 0);
      const eye = new THREE.Group();
      eye.position.set(side * 0.22, 0.1, 0.56);
      this.head.add(eye);
      const white = this.add(new THREE.SphereGeometry(0.1, 14, 10), this.std('#ffffff', 0.4), eye, false);
      white.scale.z = 0.5;
      this.add(new THREE.SphereGeometry(0.055, 12, 8), this.std('#15110f', 0.3), eye, false).position.z = 0.04;
      this.eyes.push(eye);

      const brow = this.add(new THREE.BoxGeometry(0.24, 0.045, 0.05), hair, this.head, false);
      brow.position.set(side * 0.22, 0.29, 0.56);
      this.brows.push(brow);

      const stache = this.add(new THREE.CapsuleGeometry(0.045, 0.2, 4, 8), hair, this.head, false);
      stache.rotation.z = Math.PI / 2 + side * -0.25;
      stache.position.set(side * 0.12, -0.15, 0.58);
    }
    this.add(new THREE.SphereGeometry(0.09, 12, 10), skin, this.head).position.set(0, -0.02, 0.62);

    this.mouth = new THREE.Group();
    this.mouth.position.set(0, -0.3, 0.55);
    this.head.add(this.mouth);
    const smile = this.add(
      new THREE.TorusGeometry(0.16, 0.022, 8, 20, Math.PI),
      this.std('#5a2020', 0.6),
      this.mouth,
      false,
    );
    smile.rotation.z = Math.PI;

    // shoulders and arms (arms are solved in world space)
    const makeArm = (side: 1 | -1): Arm => {
      const shoulder = v3(side * 1.0, FLOOR_Y + 5.0, -4.4);
      this.add(new THREE.SphereGeometry(0.36, 16, 12), shirt, body).position.set(side * 1.0, 5.0, 0);
      const limb = (radius: number) => {
        const geo = new THREE.CylinderGeometry(radius, radius, 1, 14);
        return this.add(geo, shirt);
      };
      const rest = v3(side * 1.7, 0.45, -1.95);
      return {
        phi: 0,
        shoulder,
        rest,
        pole: v3(side * 0.5, -1, -0.35),
        target: rest.clone(),
        upper: limb(0.28),
        fore: limb(0.24),
        elbow: this.add(new THREE.SphereGeometry(0.29, 14, 10), shirt),
        hand: this.add(new THREE.SphereGeometry(0.27, 16, 12), skin),
      };
    };
    this.arms = { left: makeArm(1), right: makeArm(-1) };
    this.arms.right.rest.set(-1.9, 0.45, -2.2);
    this.arms.right.target.copy(this.arms.right.rest);
  }

  /* ---------------------------------------------------------------------- */
  /*  Dealer animation                                                      */
  /* ---------------------------------------------------------------------- */

  private stepDealer(dt: number): void {
    const breathe = Math.sin(this.time * 1.7);
    this.torso.scale.y = 1 + breathe * 0.008;
    this.head.position.y = 6.5 + breathe * 0.02;

    // head follows the action, or watches the player when idle
    const goal = this.running ? this.lookGoal : IDLE_LOOK;
    this.lookNow.lerp(goal, Math.min(1, dt * 5));
    const headWorld = v3(0, HEAD_Y, -4.3);
    const dx = this.lookNow.x - headWorld.x;
    const dy = this.lookNow.y - headWorld.y;
    const dz = this.lookNow.z - headWorld.z;
    const yaw = THREE.MathUtils.clamp(Math.atan2(dx, dz), -0.7, 0.7);
    const pitch = THREE.MathUtils.clamp(Math.atan2(-dy, Math.hypot(dx, dz)), -0.3, 0.55);
    this.head.rotation.y = lerp(this.head.rotation.y, yaw, Math.min(1, dt * 6));
    this.head.rotation.x = lerp(this.head.rotation.x, pitch, Math.min(1, dt * 6));

    // blinking
    this.blinkIn -= dt;
    if (this.blinkIn <= 0) {
      this.blinkLeft = 0.12;
      this.blinkIn = 2.5 + Math.random() * 3;
    }
    this.blinkLeft = Math.max(0, this.blinkLeft - dt);
    const lid = this.blinkLeft > 0 ? 0.1 : 1;
    this.eyes.forEach((e) => (e.scale.y = lid));

    // mood: positive grins, negative frowns
    this.mood += (this.moodTarget - this.mood) * Math.min(1, dt * 3);
    const m = this.mood;
    this.mouth.scale.set(1 + Math.max(m, 0) * 0.25, Math.abs(m) < 0.15 ? 0.15 : m, 1);
    const tilt = -Math.min(m, 0) * 0.4;
    this.brows[0].rotation.z = tilt;
    this.brows[1].rotation.z = -tilt;
    this.brows.forEach((b) => (b.position.y = 0.29 + Math.max(m, 0) * 0.03));

    this.solveArm(this.arms.left, 0, dt);
    this.solveArm(this.arms.right, Math.PI, dt);
  }

  /**
   * Two-bone inverse kinematics: shoulder -> elbow -> hand.
   * If the arm would pass through the table, chip rack or shoe, the elbow is swung up
   * around the shoulder-hand line until it clears, so the arm reaches over the chips.
   */
  private solveArm(arm: Arm, phase: number, dt: number): void {
    const target = arm.target.clone();
    target.y += Math.sin(this.time * 1.7 + phase) * 0.015;

    const s = arm.shoulder;
    const toTarget = target.clone().sub(s);
    const dist = toTarget.length() || 1;
    const dir = toTarget.clone().divideScalar(dist);
    const reach = THREE.MathUtils.clamp(
      dist,
      Math.abs(UPPER_ARM - FORE_ARM) + 0.05,
      (UPPER_ARM + FORE_ARM) * 0.999,
    );
    const hand = s.clone().addScaledVector(dir, reach);

    const a = (UPPER_ARM * UPPER_ARM - FORE_ARM * FORE_ARM + reach * reach) / (2 * reach);
    const h = Math.sqrt(Math.max(UPPER_ARM * UPPER_ARM - a * a, 0));
    const basePole = arm.pole.clone();
    basePole.addScaledVector(dir, -basePole.dot(dir));
    if (basePole.lengthSq() < 1e-6) basePole.set(0, -1, 0);
    basePole.normalize();

    const elbowFor = (angle: number): THREE.Vector3 =>
      s
        .clone()
        .addScaledVector(dir, a)
        .addScaledVector(basePole.clone().applyAxisAngle(dir, angle), h);

    // which way around the axis lifts the elbow?
    const sign = basePole.clone().applyAxisAngle(dir, 1).y >= basePole.clone().applyAxisAngle(dir, -1).y ? 1 : -1;
    let needed = 0;
    for (let k = 0; k <= 15; k++) {
      const angle = sign * k * 0.2;
      const e = elbowFor(angle);
      if (!this.segmentHits(s, e, 0.12, 1) && !this.segmentHits(e, hand, 0, 0.8)) {
        needed = angle;
        break;
      }
    }
    arm.phi += (needed - arm.phi) * Math.min(1, dt * 8);

    const elbow = elbowFor(arm.phi);
    this.placeLimb(arm.upper, s, elbow);
    this.placeLimb(arm.fore, elbow, hand);
    arm.elbow.position.copy(elbow);
    arm.hand.position.copy(hand);
  }

  private pointHitsObstacle(p: THREE.Vector3): boolean {
    for (const box of OBSTACLES) {
      if (
        p.x > box.min.x && p.x < box.max.x &&
        p.y > box.min.y && p.y < box.max.y &&
        p.z > box.min.z && p.z < box.max.z
      ) {
        return true;
      }
    }
    return false;
  }

  private segmentHits(from: THREE.Vector3, to: THREE.Vector3, t0: number, t1: number): boolean {
    const steps = 10;
    for (let i = 0; i <= steps; i++) {
      this.tmp.lerpVectors(from, to, t0 + ((t1 - t0) * i) / steps);
      if (this.pointHitsObstacle(this.tmp)) return true;
    }
    return false;
  }

  private placeLimb(mesh: THREE.Mesh, from: THREE.Vector3, to: THREE.Vector3): void {
    const dir = to.clone().sub(from);
    const len = dir.length() || 0.001;
    mesh.position.copy(from).addScaledVector(dir, 0.5);
    mesh.scale.set(1, len, 1);
    mesh.quaternion.setFromUnitVectors(v3(0, 1, 0), dir.divideScalar(len));
  }
}
