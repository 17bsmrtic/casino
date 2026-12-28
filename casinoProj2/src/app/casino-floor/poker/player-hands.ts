import * as THREE from 'three';

/**
 * The player's own arms and hands at the poker table, seen through his eyes (model: public/assets/hands.glb).
 *
 * The left hand picks the two hole cards up, holds them fanned towards the player, throws them into the middle when he folds and
 * lays them face up at a showdown. The right hand rests on the felt: it pushes the chips of a bet, knocks for a check and drums
 * its fingers now and then.
 *
 * Everything lives in table space (origin = middle of the table, y = 0 the floor). The hands stay where the body is: when the player
 * looks around they do not follow the view. Nothing is allocated per frame.
 *
 * The two cards are the ordinary card objects of the table view (see HandCard): while `owns` is true this class moves them.
 */

/** What the player should be doing with his cards right now. */
export type CardWish = 'none' | 'hold' | 'table' | 'show';

/** A card object: its local +y is the normal of the printed face and -z the top edge of the card. */
export type HandCard = THREE.Object3D;

export interface HandsSetup {
  /** Height of the felt, and its half-axes (x, z). */
  top: number;
  a: number;
  b: number;
  /** The seated player's eyes, table space. */
  eye: THREE.Vector3;
  /** Default pitch of the seated view (radians, negative = down). */
  pitch: number;
  /** Middle of the spot where his cards lie on the table. */
  cards: THREE.Vector3;
  /** Scale of a card lying on the table. */
  cardScale: number;
}

/** The model is life size; at the table everything (the cards too) is drawn bigger. */
const HAND_SCALE = 1.9;
/** How far from the eyes the cards are held (metres). */
const HOLD_DIST = 0.84;
/** Where the cards on the table lie, left and right of their middle, and how they are turned. */
const SPREAD = 0.051;
const SPREAD_YAW = 0.1;

/** How far the resting right hand is turned towards the middle of the table. */
const REST_YAW = 0.3;
/** The lamps over the table are strong and close: everything on the arms is toned down so that nothing burns out. */
const TONE = 0.47;

/** Seconds: reach for the cards, close the fingers, lift them up. */
const PICK = { reach: 0.32, grip: 0.12, lift: 0.5 };
/** Seconds: swing back, let go, follow through, hand out of the picture. */
const THROW = { back: 0.18, release: 0.31, follow: 0.54, gone: 1.05, fly: 0.68 };
/** Seconds: let go, cards down, hand out of the picture. */
const LAY = { release: 0.2, fly: 0.42, gone: 0.85 };

const X = new THREE.Vector3(1, 0, 0);
const Y = new THREE.Vector3(0, 1, 0);
const TAU = Math.PI * 2;
/** Card in the hand's space (x right, y up, z = face) -> the card object's own axes (face = +y, top edge = -z). */
const CARD_FIX = new THREE.Quaternion().setFromAxisAngle(X, Math.PI / 2);

const clamp01 = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v);
const smooth = (v: number): number => {
  const t = clamp01(v);
  return t * t * (3 - 2 * t);
};
const span = (t: number, a: number, b: number): number => smooth((t - a) / (b - a));

class Pose {
  readonly p = new THREE.Vector3();
  readonly q = new THREE.Quaternion();

  copy(o: Pose): this {
    this.p.copy(o.p);
    this.q.copy(o.q);
    return this;
  }

  mix(a: Pose, b: Pose, u: number): this {
    this.p.lerpVectors(a.p, b.p, u);
    this.q.slerpQuaternions(a.q, b.q, u);
    return this;
  }
}

/** One card on its way from the hand to the table. */
class Flight {
  on = false;
  t = 0;
  delay = 0;
  dur = 1;
  lift = 0;
  spin = 0;
  readonly from = new Pose();
  readonly to = new Pose();
  fromScale = 1;
  toScale = 1;
  glow = 0;
}

type State = 'none' | 'pick' | 'hold' | 'lay' | 'throw' | 'thrown';

interface Arm {
  hand: THREE.Object3D;
  /** Skin, nails, rings: one mesh per material, all with the same morph target. */
  meshes: THREE.Mesh[];
  sleeve: THREE.Object3D;
  /** The wrist joint in the hand's space (+z = where the forearm wants to go). */
  wrist: Pose;
  elbow: THREE.Vector3;
  shadow: THREE.Mesh;
  shadowMat: THREE.MeshBasicMaterial;
}

export class PlayerHands {
  readonly group = new THREE.Group();
  private left: Arm | null = null;
  private right: Arm | null = null;
  private readonly anchors = [new Pose(), new Pose()];
  private readonly mid = new Pose();
  private cards: readonly [HandCard, HandCard] | null = null;

  private state: State = 'none';
  private t = 0;
  private time = 0;
  private faceUp = false;
  /** Fast and sloppy (the hand is over) instead of an angry fold. */
  private soft = false;
  /** This card was not in the fingers when the throw / lay began (still on the table, or already on its way): it flies from where it is. */
  private readonly loose = [false, false];
  private laidUp = false;
  private leaving = false;
  private open = 1;
  private present = false;
  private presence = 0;
  private roomy = true;

  private readonly holdPose = new Pose();
  private readonly awayPose = new Pose();
  private readonly tablePose = new Pose();
  private readonly restPose = new Pose();
  private readonly cur = new Pose();
  private readonly start = new Pose();
  private readonly key = new Pose();
  private readonly key2 = new Pose();
  private readonly cardPose = new Pose();
  private readonly cardFrom = [new Pose(), new Pose()];
  private readonly flights = [new Flight(), new Flight()];

  private readonly rightCur = new Pose();
  private readonly rightGoal = new THREE.Vector3();
  private rightWeight = 0;
  private knock = -1;
  private drum = -1;
  private drumWait = 5;

  private readonly v = new THREE.Vector3();
  private readonly v2 = new THREE.Vector3();
  private readonly v3 = new THREE.Vector3();
  private readonly q = new THREE.Quaternion();
  private readonly q2 = new THREE.Quaternion();
  private readonly m = new THREE.Matrix4();
  private readonly shadowGeo = new THREE.PlaneGeometry(1, 1);
  private readonly shadowTex: THREE.CanvasTexture;

  constructor(private readonly setup: HandsSetup) {
    this.group.visible = false;
    const c = document.createElement('canvas');
    c.width = c.height = 64;
    const g = c.getContext('2d');
    if (g) {
      const r = g.createRadialGradient(32, 32, 4, 32, 32, 32);
      r.addColorStop(0, 'rgba(0,0,0,0.75)');
      r.addColorStop(0.55, 'rgba(0,0,0,0.38)');
      r.addColorStop(1, 'rgba(0,0,0,0)');
      g.fillStyle = r;
      g.fillRect(0, 0, 64, 64);
    }
    this.shadowTex = new THREE.CanvasTexture(c);
    this.setView(1280, 720, 56);
  }

  /** The loaded model. Returns false when something is missing (then there are simply no hands). */
  attach(model: THREE.Object3D): boolean {
    const get = (n: string): THREE.Object3D | null => model.getObjectByName(n) ?? null;
    const lh = get('L_Hand');
    const rh = get('R_Hand');
    const ls = get('L_Sleeve');
    const rs = get('R_Sleeve');
    const marks = [get('L_Card0'), get('L_Card1'), get('L_Wrist'), get('R_Wrist')];
    if (!lh || !rh || !ls || !rs || marks.some((m) => !m)) return false;
    const pose = (o: THREE.Object3D | null, out: Pose): Pose => {
      if (o) {
        out.p.copy(o.position);
        out.q.copy(o.quaternion);
      }
      return out;
    };
    pose(marks[0], this.anchors[0]);
    pose(marks[1], this.anchors[1]);
    this.mid.mix(this.anchors[0], this.anchors[1], 0.5);
    const { eye } = this.setup;
    const toned = new Set<THREE.Material>();
    const arm = (hand: THREE.Object3D, sleeve: THREE.Object3D, wrist: THREE.Object3D | null, side: number): Arm => {
      const meshes: THREE.Mesh[] = [];
      hand.traverse((o) => {
        const m = o as THREE.Mesh;
        if (m.isMesh && m.morphTargetInfluences && m.morphTargetInfluences.length > 0) meshes.push(m);
      });
      const shadowMat = new THREE.MeshBasicMaterial({ map: this.shadowTex, transparent: true, depthWrite: false });
      const shadow = new THREE.Mesh(this.shadowGeo, shadowMat);
      shadow.rotation.x = -Math.PI / 2;
      for (const o of [hand, sleeve]) {
        o.scale.setScalar(HAND_SCALE);
        // always close to the camera: never worth culling (and the morph targets move past the bounding sphere)
        o.traverse((c) => (c.frustumCulled = false));
        this.group.add(o);
      }
      this.group.add(shadow);
      this.extendSleeve(sleeve);
      return { hand, meshes, sleeve, wrist: pose(wrist, new Pose()), elbow: new THREE.Vector3(eye.x + side * 0.42, eye.y - 0.72, eye.z - 0.02), shadow, shadowMat };
    };
    model.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh) return;
      for (const mat of Array.isArray(m.material) ? m.material : [m.material]) {
        if (toned.has(mat)) continue;
        toned.add(mat);
        (mat as THREE.MeshStandardMaterial).color.multiplyScalar(TONE);
      }
    });
    this.left = arm(lh, ls, marks[2], -1);
    this.right = arm(rh, rs, marks[3], 1);
    this.updatePoses();
    this.cur.copy(this.awayPose);
    this.rightCur.copy(this.restPose);
    return true;
  }

  /** The two card objects of the player. */
  bind(a: HandCard, b: HandCard): void {
    this.cards = [a, b];
  }

  /** The hands can hold cards (model loaded, picture wide enough). */
  get ready(): boolean {
    return this.left !== null && this.roomy;
  }

  /** The cards are in the hand or on their way out of it: nobody else may move them. */
  get owns(): boolean {
    return this.state === 'pick' || this.state === 'hold' || this.state === 'lay' || this.state === 'throw';
  }

  /** The cards are up in the hand (or being lifted). */
  get holding(): boolean {
    return this.state === 'pick' || this.state === 'hold';
  }

  /** The cards of this hand were thrown away (they lie in the middle until the next deal). */
  get thrown(): boolean {
    return this.state === 'throw' || this.state === 'thrown';
  }

  /** Size of the picture in CSS pixels and the seated camera's vertical field of view (degrees). */
  setView(width: number, height: number, fov: number): void {
    const { eye, pitch } = this.setup;
    const aspect = width / height;
    const roomy = aspect >= 1.15 && width >= 900 && height > 560;
    // left of the button bar (37rem wide, in the middle of the lower edge) and above its lower edge
    const nx = -Math.min(0.68, Math.max(0.36, (296 + 0.2 * height) / (width / 2)));
    const ny = -0.47;
    const tan = Math.tan((fov * Math.PI) / 360);
    this.q.setFromAxisAngle(X, pitch);
    this.v.set(nx * tan * aspect, ny * tan, -1).normalize().applyQuaternion(this.q);
    const h = this.holdPose;
    h.p.copy(eye).addScaledVector(this.v, HOLD_DIST);
    // the faces look at the eyes, tipped back a little like a real hand of cards
    this.v2.copy(eye).sub(h.p);
    this.v2.y += 0.1;
    this.v2.x += 0.05;
    this.v2.normalize();
    this.m.lookAt(this.v2, this.v3.set(0, 0, 0), Y);
    h.q.setFromRotationMatrix(this.m);
    this.updatePoses();
    this.roomy = roomy;
  }

  /** In the chair with a tournament running (true), or not at the table / dead (false: the hands drop out of the picture). */
  setPresent(on: boolean): void {
    if (this.present && !on) this.leaving = true;
    if (on) this.leaving = false;
    this.present = on;
  }

  /** The new deal starts, or the table is cleared: the cards are no longer ours. */
  reset(): void {
    this.state = 'none';
    this.t = 0;
    for (const f of this.flights) f.on = false;
    this.rightWeight = 0;
    this.knock = -1;
  }

  /** The player folds: the cards fly into the middle of the table. `soft`: a lazy toss (he won without showing). */
  throwCards(soft = false): void {
    if (!this.ready || this.thrown) return;
    this.letGo();
    this.soft = soft;
    this.enter('throw');
  }

  /** Which side was up when he last laid his cards down. */
  get faceUpOnTable(): boolean {
    return this.laidUp;
  }

  /** How much of the bright held-up look card i gets: 1 in the hand, fading while it is picked up or flies, 0 on the table. */
  glow(i: number): number {
    const f = this.flights[i];
    switch (this.state) {
      case 'hold':
        return 1;
      case 'pick':
        return span(this.t, PICK.reach, PICK.reach + PICK.grip + 0.2);
      case 'lay':
      case 'throw':
        return f.on ? (1 - f.t / f.dur) * f.glow : f.t === 0 && !this.loose[i] ? 1 : 0;
      default:
        return 0;
    }
  }

  /**
   * Can the player see his two cards without the HUD? In his hand and inside the picture, or lying face up, or thrown away.
   * `camera` is the player's view.
   */
  cardsSeen(camera: THREE.Camera): boolean {
    if (!this.ready) return false;
    if (this.thrown) return true;
    if (this.state === 'lay') return this.laidUp;
    if (this.state !== 'hold' && !(this.state === 'pick' && this.t > PICK.reach + PICK.grip + 0.6 * PICK.lift)) return false;
    this.group.localToWorld(this.v.copy(this.holdPose.p)).project(camera);
    return this.v.z < 1 && Math.abs(this.v.x) < 0.92 && this.v.y > -0.86 && this.v.y < 0.9;
  }

  /** The hand is shot out of the game: let go of everything. */
  drop(): void {
    this.setPresent(false);
    if (this.owns && this.state !== 'throw') this.beginLay(false);
  }

  /** Knocks on the table (check). */
  knockTable(): void {
    this.knock = 0;
  }

  /** The right hand follows a bet: `target` = where its underside should be, `weight` 0 = resting .. 1 = there. */
  setRight(target: THREE.Vector3, weight: number): void {
    this.rightGoal.copy(target);
    this.rightWeight = clamp01(weight);
  }

  /** One frame. `landed`: the cards lie still on the table. */
  update(dt: number, wish: CardWish, landed: boolean): void {
    if (!this.left || !this.right) return;
    this.time += dt;
    const goal = this.present ? 1 : 0;
    this.presence += (goal - this.presence) * Math.min(1, dt * (goal ? 5 : 13));
    if (Math.abs(goal - this.presence) < 0.004) this.presence = goal;
    this.group.visible = this.presence > 0;
    this.stepLeft(dt, wish, landed);
    this.stepFlights(dt);
    if (!this.group.visible) return;
    this.stepRight(dt);
    this.place(this.left, this.cur, this.open, 1 - this.presence);
    this.place(this.right, this.rightCur, this.drumLift(), 1 - this.presence);
  }

  dispose(): void {
    this.shadowGeo.dispose();
    this.shadowTex.dispose();
    this.group.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh) return;
      m.geometry.dispose();
      for (const mat of Array.isArray(m.material) ? m.material : [m.material]) {
        (mat as THREE.MeshStandardMaterial).map?.dispose();
        mat.dispose();
      }
    });
    this.group.removeFromParent();
  }

  /* ---------------------------------------------------------------------- */

  private enter(s: State): void {
    this.state = s;
    this.t = 0;
    this.start.copy(this.cur);
  }

  /**
   * The modelled sleeve ends at the elbow. When the player looks down to the side he would see it end in mid-air: a plain tube of the
   * same cloth carries it on past the edge of the picture.
   */
  private extendSleeve(sleeve: THREE.Object3D): void {
    let suit: THREE.Mesh | null = null;
    sleeve.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.isMesh && (m.material as THREE.MeshStandardMaterial).map) suit = m;
    });
    const mesh = suit as THREE.Mesh | null;
    if (!mesh) return;
    const pos = mesh.geometry.getAttribute('position');
    let end = 0;
    for (let i = 0; i < pos.count; i++) end = Math.max(end, pos.getZ(i));
    let cx = 0;
    let cy = 0;
    let n = 0;
    for (let i = 0; i < pos.count; i++) {
      if (pos.getZ(i) < end - 0.004) continue;
      cx += pos.getX(i);
      cy += pos.getY(i);
      n++;
    }
    cx /= n;
    cy /= n;
    let r = 0;
    for (let i = 0; i < pos.count; i++) if (pos.getZ(i) >= end - 0.004) r = Math.max(r, Math.hypot(pos.getX(i) - cx, pos.getY(i) - cy));
    const len = 0.42;
    const geo = new THREE.CylinderGeometry(r * 1.12, r * 1.01, len, 40, 1, true);
    geo.rotateX(Math.PI / 2);
    geo.translate(cx, cy, end + len / 2 - 0.012);
    // the pinstripes run on: same number of stripes round the arm, starting at the same angle
    const uv = mesh.geometry.getAttribute('uv');
    const color = mesh.geometry.getAttribute('color');
    let turns = 0;
    let shade = 0;
    let first = -1;
    let second = -1;
    for (let i = 0; i < pos.count; i++) {
      if (pos.getZ(i) < end - 0.004) continue;
      const u = uv.getX(i);
      turns = Math.max(turns, u);
      shade += (color ? color.getX(i) : 1) / n;
      if (first < 0 || u < uv.getX(first)) {
        second = first;
        first = i;
      } else if (u > uv.getX(first) + 1e-3 && (second < 0 || u < uv.getX(second))) second = i;
    }
    const angle = (i: number): number => Math.atan2(pos.getY(i) - cy, pos.getX(i) - cx);
    const a0 = angle(first);
    const dir = Math.sin(angle(second) - a0) >= 0 ? 1 : -1;
    const tuv = geo.getAttribute('uv');
    const shades = new Float32Array(tuv.count * 3).fill(shade);
    for (let i = 0; i < tuv.count; i++) tuv.setXY(i, turns * dir * (tuv.getX(i) - 0.25 - a0 / TAU), uv.getY(first) + (1 - tuv.getY(i)) * len * 27.8);
    if (color) geo.setAttribute('color', new THREE.BufferAttribute(shades, 3));
    const tube = new THREE.Mesh(geo, mesh.material);
    tube.frustumCulled = false;
    mesh.add(tube);
  }

  /** The fixed poses, from the setup and the size of the picture. */
  private updatePoses(): void {
    const { eye, top, cards } = this.setup;
    const h = this.holdPose;
    this.awayPose.p.copy(h.p).add(this.v.set(-0.06, -0.52, 0.16));
    this.q.setFromAxisAngle(X, 0.5);
    this.awayPose.q.multiplyQuaternions(this.q, h.q);

    // over the cards on the table: palm down, the face side of the cards down, their top edge away from the player
    this.m.makeBasis(this.v.set(-1, 0, 0), this.v2.set(0, 0, -1), this.v3.set(0, -1, 0));
    this.q.setFromRotationMatrix(this.m);
    this.handFor(this.mid, this.v.copy(cards).setY(top + 0.02), this.q, this.tablePose);

    this.restPose.p.set(eye.x + 0.66, top, eye.z - 1.08);
    this.restPose.q.setFromAxisAngle(Y, REST_YAW);
  }

  /** The hand's pose that puts the card anchor `a` at position p, orientation q. */
  private handFor(a: Pose, p: THREE.Vector3, q: THREE.Quaternion, out: Pose): Pose {
    out.q.copy(a.q).invert().premultiply(q);
    out.p.copy(a.p).multiplyScalar(HAND_SCALE).applyQuaternion(out.q);
    out.p.subVectors(p, out.p);
    return out;
  }

  /** Where card i is when the hand holds it. */
  private heldCard(i: number, out: Pose): Pose {
    const a = this.anchors[i];
    out.p.copy(a.p).multiplyScalar(HAND_SCALE).applyQuaternion(this.cur.q).add(this.cur.p);
    out.q.multiplyQuaternions(this.cur.q, a.q).multiply(CARD_FIX);
    return out;
  }

  private setCard(i: number, pose: Pose, scale: number): void {
    const c = this.cards?.[i];
    if (!c) return;
    c.position.copy(pose.p);
    c.quaternion.copy(pose.q);
    c.scale.setScalar(scale);
  }

  /** Where card i lies on the table. */
  private cardSpot(i: number, faceUp: boolean, out: Pose): Pose {
    const { cards, top } = this.setup;
    out.p.set(cards.x + (i === 0 ? -SPREAD : SPREAD), top + 0.007, cards.z);
    out.q.setFromAxisAngle(Y, i === 0 ? SPREAD_YAW : -SPREAD_YAW);
    if (!faceUp) out.q.multiply(this.q2.setFromAxisAngle(X, Math.PI));
    return out;
  }

  private stepLeft(dt: number, wish: CardWish, landed: boolean): void {
    const cards = this.cards;
    if (!cards) return;
    this.t += dt;
    const t = this.t;
    switch (this.state) {
      case 'none':
      case 'thrown': {
        this.key.copy(this.awayPose);
        this.cur.mix(this.cur, this.key, Math.min(1, dt * 7));
        this.open += (1 - this.open) * Math.min(1, dt * 8);
        if (this.state === 'none' && wish === 'hold' && landed && this.ready && this.present) {
          for (let i = 0; i < 2; i++) {
            this.cardFrom[i].p.copy(cards[i].position);
            this.cardFrom[i].q.copy(cards[i].quaternion);
          }
          this.enter('pick');
        }
        return;
      }
      case 'pick': {
        const t1 = PICK.reach;
        const t2 = t1 + PICK.grip;
        const t3 = t2 + PICK.lift;
        if (t < t1) {
          this.cur.mix(this.start, this.tablePose, smooth(t / t1));
          this.cur.p.y += 0.1 * Math.sin(Math.PI * clamp01(t / t1));
        } else if (t < t2) {
          this.cur.copy(this.tablePose);
        } else {
          const u = smooth((t - t2) / PICK.lift);
          this.cur.mix(this.tablePose, this.holdPose, u);
          this.cur.p.y += 0.06 * Math.sin(Math.PI * u);
        }
        this.open = 1 - span(t, t1 - 0.06, t2);
        // the two cards slide together into the fingers
        const w = span(t, t1, t2 + 0.2);
        for (let i = 0; i < 2; i++) {
          this.heldCard(i, this.cardPose);
          this.key.mix(this.cardFrom[i], this.cardPose, w);
          this.setCard(i, this.key, this.setup.cardScale + (HAND_SCALE - this.setup.cardScale) * w);
        }
        if (t >= t3) {
          this.enter('hold');
          this.open = 0;
        } else if (t >= t2 && wish !== 'hold') {
          this.beginLay(wish === 'show');
        }
        return;
      }
      case 'hold': {
        // breathing; the fan rocks a little
        const s = this.time;
        this.key.copy(this.holdPose);
        this.key.p.y += 0.0035 * Math.sin(s * 1.5);
        this.key.p.x += 0.002 * Math.sin(s * 0.83 + 1);
        this.q.setFromAxisAngle(X, 0.014 * Math.sin(s * 1.1));
        this.key.q.premultiply(this.q);
        this.q.setFromAxisAngle(this.v.set(0, 0, 1), 0.012 * Math.sin(s * 0.7 + 2));
        this.key.q.premultiply(this.q);
        this.cur.mix(this.cur, this.key, Math.min(1, dt * 9));
        for (let i = 0; i < 2; i++) this.setCard(i, this.heldCard(i, this.cardPose), HAND_SCALE);
        if (wish !== 'hold' || !this.ready) this.beginLay(wish === 'show');
        return;
      }
      case 'lay': {
        const flat = this.key2.copy(this.start);
        flat.p.add(this.v.set(0.1, -0.1, -0.2));
        this.q.setFromAxisAngle(X, -0.75);
        flat.q.premultiply(this.q);
        if (t < LAY.release + 0.12) this.cur.mix(this.start, flat, smooth(t / (LAY.release + 0.12)));
        else this.cur.mix(flat, this.awayPose, span(t, LAY.release + 0.12, LAY.gone));
        this.open = span(t, LAY.release + 0.03, LAY.release + 0.15);
        for (let i = 0; i < 2; i++) {
          const f = this.flights[i];
          if (!f.on && f.t === 0) {
            if (!this.loose[i] && t < LAY.release + (1 - i) * 0.05) this.setCard(i, this.heldCard(i, this.cardPose), HAND_SCALE);
            else this.launch(i, this.cardSpot(i, this.faceUp, this.key), LAY.fly, 0.05, 0);
          }
        }
        if (t >= LAY.gone && !this.flights[0].on && !this.flights[1].on) this.enter('none');
        return;
      }
      case 'throw': {
        const k = this.soft ? 0.6 : 1;
        // swing back towards the shoulder ...
        const back = this.key;
        back.copy(this.start);
        back.p.add(this.v.set(0.01 * k, 0.015 * k, 0.05 * k));
        back.q.premultiply(this.q.setFromAxisAngle(X, 0.2 * k));
        if (t < THROW.back) {
          this.cur.mix(this.start, back, smooth(t / THROW.back));
        } else {
          // ... and flick them out over the table
          const out = this.key2;
          out.copy(this.start);
          out.p.add(this.v.set(0.13 * k, 0.02 * k, -0.26 * k));
          out.q.premultiply(this.q.setFromAxisAngle(X, -0.95 * k));
          if (t < THROW.follow) {
            const u = clamp01((t - THROW.back) / (THROW.follow - THROW.back));
            this.cur.mix(back, out, 1 - (1 - u) * (1 - u));
          } else {
            this.cur.mix(out, this.awayPose, span(t, THROW.follow, THROW.gone));
          }
        }
        // (the cards leave first, the one in front before the other: the thumb must not swing through them)
        this.open = span(t, THROW.release + 0.02, THROW.release + 0.14);
        for (let i = 0; i < 2; i++) {
          const f = this.flights[i];
          if (f.on || f.t > 0) continue;
          if (!this.loose[i] && t < THROW.release + (1 - i) * 0.04) {
            this.setCard(i, this.heldCard(i, this.cardPose), HAND_SCALE);
            continue;
          }
          // face down behind the board, beside the pot; every time a little different
          const to = this.key;
          to.p.set((i === 0 ? -0.35 : -0.22) + (Math.random() - 0.5) * 0.04, this.setup.top + 0.007 + i * 0.0015, -0.195 + (Math.random() - 0.5) * 0.03);
          to.q.setFromAxisAngle(Y, (i === 0 ? 0.5 : -0.75) + (Math.random() - 0.5) * 0.7).multiply(this.q2.setFromAxisAngle(X, Math.PI));
          this.launch(i, to, THROW.fly + i * 0.05, this.soft ? 0.08 : 0.17, (i === 0 ? 1 : -1) * TAU);
        }
        if (t >= THROW.gone && !this.flights[0].on && !this.flights[1].on) this.enter('thrown');
        return;
      }
    }
  }

  private beginLay(faceUp: boolean): void {
    this.letGo();
    this.faceUp = faceUp;
    this.laidUp = faceUp;
    this.enter('lay');
  }

  /** Before a throw / lay: which of the cards are really in the fingers? */
  private letGo(): void {
    for (let i = 0; i < 2; i++) {
      const c = this.cards?.[i];
      this.loose[i] = !this.holding || !c || c.position.distanceTo(this.heldCard(i, this.cardPose).p) > 0.05;
    }
    this.settleFlights();
  }

  private settleFlights(): void {
    for (const f of this.flights) {
      f.on = false;
      f.t = 0;
    }
  }

  private launch(i: number, to: Pose, dur: number, lift: number, spin: number): void {
    const c = this.cards?.[i];
    if (!c) return;
    const f = this.flights[i];
    f.from.p.copy(c.position);
    f.from.q.copy(c.quaternion);
    f.fromScale = c.scale.x;
    f.to.copy(to);
    f.toScale = this.setup.cardScale;
    f.dur = dur;
    f.lift = lift;
    f.spin = spin;
    f.glow = this.loose[i] ? 0 : 1;
    f.t = 1e-6;
    f.on = true;
  }

  private stepFlights(dt: number): void {
    for (let i = 0; i < 2; i++) {
      const f = this.flights[i];
      if (!f.on) continue;
      f.t = Math.min(f.dur, f.t + dt);
      const u = f.t / f.dur;
      // fast out of the hand, sliding to a stop on the felt
      const e = 1 - Math.pow(1 - u, 2.2);
      const p = this.cardPose;
      p.p.lerpVectors(f.from.p, f.to.p, e);
      p.p.y += f.lift * Math.sin(Math.PI * Math.min(1, e * 1.05)) * (1 - 0.3 * u);
      p.p.y = Math.max(p.p.y, this.setup.top + 0.007);
      p.q.slerpQuaternions(f.from.q, f.to.q, smooth(e * 1.6));
      if (f.spin !== 0) p.q.multiply(this.q.setFromAxisAngle(Y, f.spin * smooth(u)));
      this.setCard(i, p, f.fromScale + (f.toScale - f.fromScale) * e);
      if (u >= 1) {
        f.on = false;
        this.setCard(i, f.to, f.toScale);
      }
    }
  }

  private stepRight(dt: number): void {
    const goal = this.key;
    goal.copy(this.restPose);
    goal.p.y += 0.0015 * (1 + Math.sin(this.time * 1.5 + 0.6));
    if (this.rightWeight > 0) {
      const w = this.rightWeight;
      goal.p.lerp(this.rightGoal, w);
      goal.p.y += 0.03 * Math.sin(Math.PI * w);
      goal.q.slerp(this.q.setFromAxisAngle(Y, 0.15), w);
    }
    if (this.knock >= 0) {
      // two quick knocks with the knuckles
      this.knock += dt;
      const u = this.knock / 0.5;
      if (u >= 1) this.knock = -1;
      else {
        const b = Math.abs(Math.sin(TAU * u)) * (1 - 0.35 * u);
        goal.p.y += 0.05 * b;
        goal.q.premultiply(this.q.setFromAxisAngle(this.v.set(Math.cos(REST_YAW), 0, -Math.sin(REST_YAW)), 0.22 * b));
      }
    }
    this.rightCur.mix(this.rightCur, goal, Math.min(1, dt * (this.rightWeight > 0 || this.knock >= 0 ? 26 : 10)));
    // drums his fingers every now and then
    if (this.drum >= 0) {
      this.drum += dt;
      if (this.drum > 1.15) {
        this.drum = -1;
        this.drumWait = 5 + Math.random() * 7;
      }
    } else if ((this.drumWait -= dt) <= 0 && this.rightWeight === 0 && this.knock < 0) this.drum = 0;
  }

  private drumLift(): number {
    if (this.drum < 0) return 0;
    const s = Math.sin((this.drum / 1.15) * Math.PI * 3);
    return s > 0 ? s : 0;
  }

  /** Puts a hand, its sleeve and its shadow where they belong. `gone` 0..1 lowers the whole arm out of the picture. */
  private place(a: Arm, pose: Pose, morph: number, gone: number): void {
    const drop = smooth(gone);
    a.hand.position.copy(pose.p);
    // they come in from the lap, and are pulled down quickly when he gets up
    a.hand.position.y -= (this.leaving ? 0.8 : 0.12) * drop;
    a.hand.position.z += (this.leaving ? 0.25 : 0.9) * drop;
    a.hand.quaternion.copy(pose.q);
    for (const m of a.meshes) if (m.morphTargetInfluences) m.morphTargetInfluences[0] = morph;

    // the sleeve starts at the wrist and points at the elbow, but the wrist only bends so far
    const w = this.v.copy(a.wrist.p).multiplyScalar(HAND_SCALE).applyQuaternion(pose.q).add(a.hand.position);
    a.sleeve.position.copy(w);
    const natural = this.q.multiplyQuaternions(pose.q, a.wrist.q);
    const dir = this.v2.copy(a.elbow).sub(w).normalize();
    const now = this.v3.set(0, 0, 1).applyQuaternion(natural);
    const angle = now.angleTo(dir);
    this.q2.setFromUnitVectors(now, dir);
    const max = 0.62;
    if (angle > max) this.q2.slerp(IDENTITY, 1 - max / angle);
    a.sleeve.quaternion.multiplyQuaternions(this.q2, natural);

    // a soft shadow on the felt under the hand: the lower the hand, the darker and smaller
    const h = Math.max(0, a.hand.position.y - this.setup.top);
    const sx = a.hand.position.x / this.setup.a;
    const sz = (a.hand.position.z + 0.02) / this.setup.b;
    // (it fades with the height, and there is none beyond the edge of the felt)
    const k = smooth(1 - h / 0.34) * clamp01((0.98 - Math.hypot(sx, sz)) / 0.12);
    a.shadow.visible = k > 0.01;
    a.shadowMat.opacity = k;
    const size = 0.3 + h * 0.8;
    a.shadow.scale.set(size, size * 1.1, 1);
    a.shadow.position.set(a.hand.position.x, this.setup.top + 0.004, a.hand.position.z + 0.02);
  }
}

const IDENTITY = new THREE.Quaternion();
