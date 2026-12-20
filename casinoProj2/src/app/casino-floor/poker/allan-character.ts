import * as THREE from 'three';
import type { ArmRig, ArmSeat } from './poker-arms';

/**
 * All-In Allan (seat 'allan', chair 7): an old degenerate gambler, a static glTF (public/assets/allan.glb) made of rigid parts:
 *   Allan -> A_Body (torso, belly, sitting legs; pivot = seat surface), A_Head (pivot = neck), A_ArmL / A_ArmR (one straight
 *   mesh each: sleeve + arm + hand, baked resting forward and ~22 degrees down; pivots at the shoulders).
 * He faces +Z, so A_ArmL (at -X) is anatomically his RIGHT arm: his working arm (the chips go on that side, like everybody's),
 * and A_ArmR (+X) is his free (left) arm.
 *
 * There is no elbow: an arm is posed by rotating it about its shoulder so that the palm points at a target, with a little cartoon
 * stretch along the arm (at most ARM_MAX_STRETCH) for targets beyond its length. The whole model bends forward from the hips for
 * the lean (the group the death system moves is never touched).
 *
 * What this class gives the scene / the poker table view:
 *  - `rig`: an ArmRig for the working arm, so the table view's ordinary chip gestures (reach the stack, push a bet) work unchanged;
 *  - `SeatShow`: his own scripted gestures, played instead of the table view's: the big ALL-IN show, a dismissive card flick when
 *    he folds, two knuckle taps on the rail when he checks;
 *  - idle life: breathing belly, slow looking about with the odd nervous head twitch, fingers drumming on the rail.
 * Allocation free per frame. `update(dt, frozen)`: frozen = the death system owns him (shot / leaving): nothing is written then.
 */

/** Seat height of his group (table-local y). The model's origin is the seat surface, but its thighs are modelled centred on it:
 *  raised so they lie on the cushion (top 0.545) instead of half inside it. */
export const ALLAN_SEAT_Y = 0.575;
/** Where his chips live (his own frame: lx sideways, -x = his right / working side; d forward from his group's origin). Shared with the table view. */
export const ALLAN_SPOTS = { stack: { lx: -0.2, d: 0.84 }, bet: { lx: -0.14, d: 0.95 } } as const;

/** Rest pose of the arms on top of the rail: pitched up a little from the baked pose (which would rest inside the rail) and turned in. */
const REST_PITCH = -0.075;
const REST_YAW_IN = 0.05;
/** Palm contact point (underside of the hand) in an arm's own frame, as modelled. */
const PALM: readonly [number, number, number] = [0, -0.285, 0.68];
const ARM_MAX_STRETCH = 1.2;
/** Shoulder to palm, unstretched. */
const ARM_LEN = Math.hypot(PALM[0], PALM[1], PALM[2]);
/**
 * The table rail in front of him, in his group's frame (forward d, height above his seat): a straight arm reaching for the felt
 * past it must pass over it, so a reach (ordinary bets) is lifted until the line shoulder -> palm clears it by RAIL_CLEAR.
 */
const RAIL_D0 = 0.45;
const RAIL_D = 0.66;
const RAIL_TOP_LOCAL = 0.99 - ALLAN_SEAT_Y;
const RAIL_CLEAR = 0.008;
/** How far the underside of his arm hangs below the straight line shoulder -> palm, by distance along the arm (measured on the model). */
const ARM_SAG: ReadonlyArray<readonly [number, number]> = [
  [0.3, 0.072],
  [0.45, 0.064],
  [0.5, 0.047],
  [0.6, 0.028],
  [0.7, 0.012],
];
function armSag(z: number): number {
  if (z <= ARM_SAG[0][0]) return ARM_SAG[0][1];
  for (let i = 1; i < ARM_SAG.length; i++) {
    const [z1, s1] = ARM_SAG[i];
    if (z <= z1) {
      const [z0, s0] = ARM_SAG[i - 1];
      return s0 + ((s1 - s0) * (z - z0)) / (z1 - z0);
    }
  }
  return ARM_SAG[ARM_SAG.length - 1][1];
}
/** Bend from the hips: lean 1 = MAX_BEND radians forward (negative lean = back). */
const MAX_BEND = 0.24;
const HIP_Y = 0.12;

export interface ShowTiming {
  /** Seconds the whole gesture lasts. */
  total: number;
  /** Chips: when the stack is picked up and when it lands in the bet pile (seconds from the start). */
  grab?: number;
  release?: number;
  /** Fold: when the cards leave his place. */
  muck?: number;
  /** Times his palms hit the table (the chips on it jump). */
  slams?: readonly number[];
  /** Speech bubble text to show instead of the game's caption. */
  line?: string;
}

/** A character that plays its own gestures (instead of the table view's IK reach) for some actions. */
export interface SeatShow {
  allIn(): ShowTiming;
  fold(): ShowTiming;
  check(): ShowTiming;
  /** Stops whatever is playing: on the spot (immediate, e.g. he is being shot) or with a short blend back to rest. */
  cancel(immediate: boolean): void;
  /** A show is playing right now. */
  readonly playing: boolean;
}

export const ALL_IN_LINES: readonly string[] = [
  'ALL IN!',
  'ALL IN, BABY!',
  'SHOVE!',
  'Daddy needs a new pair of shoes!',
  'Let it RIDE!',
  'I can FEEL it! ALL IN!',
];

type Vec3 = readonly [number, number, number];
type Ease = 'io' | 'in' | 'out';
interface Key {
  t: number;
  ease: Ease;
  /** palm targets (Allan-node space) of the working (right, -x) and free (left, +x) arm; null = its rest */
  w: Vec3 | null;
  f: Vec3 | null;
  lean: number;
  /** head pitch (+ = nod down), yaw (+ = towards his left), roll */
  hp: number;
  hy: number;
  hr: number;
}
interface Clip {
  name: 'allin' | 'fold' | 'check';
  keys: readonly Key[];
  /** extra: fast head shake (laugh) between these times */
  laugh?: readonly [number, number];
}

const K = (t: number, ease: Ease, w: Vec3 | null, f: Vec3 | null, lean = 0, hp = 0, hy = 0, hr = 0): Key => ({ t, ease, w, f, lean, hp, hy, hr });

/*
 * Model space reference (Allan node, origin = seat surface; his group sits at ALLAN_SEAT_Y): table top y = 0.325, rail top 0.415,
 * the rail runs from z = 0.43 to 0.69 in front of him; shoulders at (+-0.192, 0.654, 0); his stack at (-0.2, 0.84), bet at (-0.14, 0.95).
 */
/** The ALL-IN: arms up, SLAM, bounce, SLAM, gather round the stack, SHOVE it all in with both arms over his belly, gold-tooth grin, settle. */
export const ALL_IN_TIMING = { total: 2.1, grab: 0.82, release: 1.3, slams: [0.4, 0.6] } as const;
const ALL_IN: Clip = {
  name: 'allin',
  laugh: [1.3, 1.78],
  keys: [
    K(0, 'io', null, null),
    K(0.28, 'out', [-0.3, 1.3, 0.25], [0.3, 1.3, 0.25], -0.3, -0.35, 0, 0),
    K(0.4, 'in', [-0.24, 0.445, 0.69], [0.24, 0.445, 0.69], 0.35, 0.18, 0, 0),
    K(0.5, 'out', [-0.24, 0.53, 0.68], [0.24, 0.53, 0.68], 0.25, -0.14, 0, 0.04),
    K(0.6, 'in', [-0.24, 0.445, 0.69], [0.24, 0.445, 0.69], 0.42, 0.15, 0, -0.03),
    K(0.82, 'io', [-0.38, 0.4, 0.82], [-0.02, 0.4, 0.82], 0.85, 0.14, -0.12, 0),
    K(1.3, 'io', [-0.24, 0.38, 1.0], [-0.04, 0.38, 1.0], 1, 0.06, -0.05, 0),
    K(1.6, 'io', [-0.27, 0.5, 0.85], [0.1, 0.5, 0.85], 0.55, -0.38, 0.05, 0.12),
    K(2.1, 'io', null, null),
  ],
};
/** Fold: the right hand comes up and flicks the cards away with a sniff, the head turns away. */
export const FOLD_TIMING = { total: 1.0, muck: 0.36 } as const;
const FOLD: Clip = {
  name: 'fold',
  keys: [
    K(0, 'io', null, null),
    K(0.22, 'out', [-0.28, 0.85, 0.42], null, -0.05, -0.12, 0.3, 0.05),
    K(0.38, 'in', [-0.05, 0.62, 0.8], null, 0.2, -0.05, 0.35, 0.05),
    K(0.56, 'out', [-0.06, 0.65, 0.76], null, 0.15, -0.08, 0.4, 0.04),
    K(1.0, 'io', null, null),
  ],
};
/** Check: two knuckle taps on the rail. */
export const CHECK_TIMING = { total: 0.8 } as const;
const CHECK: Clip = {
  name: 'check',
  keys: [
    K(0, 'io', null, null),
    K(0.18, 'out', [-0.22, 0.5, 0.7], null, 0.1, 0.08),
    K(0.3, 'in', [-0.22, 0.425, 0.71], null, 0.12, 0.12),
    K(0.42, 'out', [-0.22, 0.5, 0.7], null, 0.1, 0.08),
    K(0.54, 'in', [-0.22, 0.425, 0.71], null, 0.12, 0.12),
    K(0.8, 'io', null, null),
  ],
};

const ease = (e: Ease, u: number): number =>
  e === 'in' ? u * u * u : e === 'out' ? 1 - Math.pow(1 - u, 3) : u < 0.5 ? 4 * u * u * u : 1 - Math.pow(-2 * u + 2, 3) / 2;
const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);
const X_AXIS = new THREE.Vector3(1, 0, 0);
const Y_AXIS = new THREE.Vector3(0, 1, 0);
const Z_AXIS = new THREE.Vector3(0, 0, 1);

/** One rigid arm turning about its shoulder. */
class RigidArm {
  readonly q0 = new THREE.Quaternion();
  readonly qRest = new THREE.Quaternion();
  readonly shoulder = new THREE.Vector3();
  /** rest palm point in the parent's (Allan node) space */
  readonly restPalm = new THREE.Vector3();
  stretch = 1;
  clamped = false;
  private readonly qa = new THREE.Quaternion();
  private readonly qb = new THREE.Quaternion();
  private readonly va = new THREE.Vector3();
  private readonly vb = new THREE.Vector3();

  constructor(readonly node: THREE.Object3D, yawIn: number) {
    this.q0.copy(node.quaternion);
    this.shoulder.copy(node.position);
    this.qa.setFromAxisAngle(Y_AXIS, yawIn);
    this.qb.setFromAxisAngle(X_AXIS, REST_PITCH);
    this.qRest.copy(this.q0).multiply(this.qa).multiply(this.qb);
    this.restPalm.set(PALM[0], PALM[1], PALM[2]).applyQuaternion(this.qRest).add(this.shoulder);
  }

  rest(): void {
    this.node.quaternion.copy(this.qRest);
    this.node.scale.set(1, 1, 1);
    this.stretch = 1;
    this.clamped = false;
  }

  /** Rest pose with a small extra pitch (idle drumming). */
  restBob(pitch: number): void {
    this.qa.setFromAxisAngle(X_AXIS, pitch);
    this.node.quaternion.copy(this.qRest).multiply(this.qa);
    this.node.scale.set(1, 1, 1);
    this.stretch = 1;
  }

  /** Points the palm at `target` (parent space), blended from the rest pose by `w` (0..1); stretches up to `maxStretch`. */
  aim(target: THREE.Vector3, w: number, maxStretch: number): void {
    if (w <= 1e-4) {
      this.rest();
      return;
    }
    const v = this.va.copy(target).sub(this.shoulder);
    let dist = v.length();
    if (!(dist > 1e-6) || !Number.isFinite(dist)) {
      this.rest();
      return;
    }
    // A rigid arm cannot reach a point closer than its length: aiming straight at it would push the hand past it (down through
    // the table). Instead the hand goes to the target's height, a little further out in the same horizontal direction.
    const len = ARM_LEN;
    if (dist < len) {
      const h = Math.hypot(v.x, v.z);
      const hNew = Math.sqrt(Math.max(0, len * len - v.y * v.y));
      if (h > 1e-4) {
        v.x *= hNew / h;
        v.z *= hNew / h;
      } else {
        v.z = hNew;
      }
      dist = v.length();
      if (!(dist > 1e-6)) {
        this.rest();
        return;
      }
    }
    const lat2 = PALM[0] * PALM[0] + PALM[1] * PALM[1];
    const need = Math.sqrt(Math.max(0, dist * dist - lat2)) / PALM[2];
    const k = clamp(need, 1, maxStretch);
    this.clamped = need > maxStretch + 1e-6;
    // the palm direction (stretched) in the parent's space for the original orientation, then the shortest turn onto the target
    const p = this.vb.set(PALM[0], PALM[1], PALM[2] * k).applyQuaternion(this.q0).normalize();
    v.multiplyScalar(1 / dist);
    this.qa.setFromUnitVectors(p, v).multiply(this.q0);
    const ww = clamp(w, 0, 1);
    this.node.quaternion.copy(this.qRest).slerp(this.qa, ww);
    this.stretch = 1 + (k - 1) * ww;
    this.node.scale.set(1, 1, this.stretch);
  }

  /** Palm contact point now, in world space. */
  palmWorld(out: THREE.Vector3): THREE.Vector3 {
    this.node.updateWorldMatrix(true, false);
    return this.node.localToWorld(out.set(PALM[0], PALM[1], PALM[2]));
  }
}

export class AllanCharacter implements SeatShow {
  /** The group at his seat (registered with the death system, which may move / scale it). */
  readonly group = new THREE.Group();
  /** The working-arm rig for the table view (null until a model with all parts is attached). */
  rig: ArmRig | null = null;

  private model: THREE.Object3D | null = null;
  private work: RigidArm | null = null;
  private free: RigidArm | null = null;
  private head: THREE.Object3D | null = null;
  private body: THREE.Object3D | null = null;
  private readonly head0 = new THREE.Quaternion();
  private readonly modelPos0 = new THREE.Vector3();
  private readonly modelQ0 = new THREE.Quaternion();
  private leanNow = 0;
  private time = 0;
  private clip: Clip | null = null;
  private clipT = 0;
  /** soft cancel: blend from the pose at the cancel back to rest */
  private blendT = -1;
  private readonly blendW = new THREE.Quaternion();
  private readonly blendF = new THREE.Quaternion();
  private readonly blendH = new THREE.Quaternion();
  private blendLean = 0;
  private blendWS = 1;
  private blendFS = 1;
  /** what the table view asked for via the rig */
  private rigWeight = 0;
  private maxStretch = ARM_MAX_STRETCH;
  private wasFrozen = false;
  // idle
  private seed = 1234567;
  private nextTwitch = 2.5;
  private twitchT = -1;
  private twitchYaw = 0;
  private nextDrum = 3.5;
  private drumT = -1;
  private disposed = false;

  private readonly tA = new THREE.Vector3();
  private readonly tB = new THREE.Vector3();
  private readonly tC = new THREE.Vector3();
  private readonly qH = new THREE.Quaternion();
  private readonly qT = new THREE.Quaternion();

  constructor(position: THREE.Vector3, yaw: number, private readonly frame: THREE.Object3D) {
    this.group.position.copy(position);
    this.group.rotation.y = yaw;
  }

  /** True once a model with all of its parts is attached. */
  get ready(): boolean {
    return !!this.work && !!this.free;
  }

  get playing(): boolean {
    return !!this.clip || this.blendT >= 0;
  }

  /** Seconds since the current show started (-1 = none): for tests. */
  get showTime(): number {
    return this.clip ? this.clipT : -1;
  }

  /**
   * Takes the loaded glTF scene (already added to `group` or not: it is added here). Finds the parts by name; returns false (and
   * leaves him a static model) when the arms are missing. Puts him in his rest pose. Never throws.
   */
  attach(model: THREE.Object3D): boolean {
    try {
      if (model.parent !== this.group) this.group.add(model);
      this.model = model;
      this.modelPos0.copy(model.position);
      this.modelQ0.copy(model.quaternion);
      const armW = model.getObjectByName('A_ArmL') ?? null; // at -X: his right
      const armF = model.getObjectByName('A_ArmR') ?? null;
      this.head = model.getObjectByName('A_Head') ?? null;
      this.body = model.getObjectByName('A_Body') ?? null;
      if (this.head) this.head0.copy(this.head.quaternion);
      if (!armW || !armF) return false;
      this.work = new RigidArm(armW, REST_YAW_IN);
      this.free = new RigidArm(armF, -REST_YAW_IN);
      this.work.rest();
      this.free.rest();
      this.rig = this.makeRig();
      return true;
    } catch (error) {
      console.error('All-In Allan could not be set up', error);
      this.work = this.free = null;
      this.rig = null;
      return false;
    }
  }

  /* ---------------------------------------------------------------------- */
  /*  SeatShow                                                              */
  /* ---------------------------------------------------------------------- */

  allIn(): ShowTiming {
    const line = ALL_IN_LINES[Math.floor(this.rand() * ALL_IN_LINES.length) % ALL_IN_LINES.length];
    this.play(ALL_IN);
    return { ...ALL_IN_TIMING, line };
  }

  fold(): ShowTiming {
    this.play(FOLD);
    return { ...FOLD_TIMING };
  }

  check(): ShowTiming {
    this.play(CHECK);
    return { ...CHECK_TIMING };
  }

  cancel(immediate: boolean): void {
    if (!this.ready) {
      this.clip = null;
      this.blendT = -1;
      return;
    }
    if (immediate) {
      this.clip = null;
      this.blendT = -1;
      if (!this.wasFrozen) this.poseRest(); // a dying / leaving Allan belongs to the death system
      return;
    }
    if (!this.clip) return;
    this.clip = null;
    this.startBlend();
  }

  /* ---------------------------------------------------------------------- */
  /*  Per frame                                                             */
  /* ---------------------------------------------------------------------- */

  /** `frozen`: the death system is animating him (shot / leaving): nothing is touched, any show is dropped. */
  update(dt: number, frozen: boolean): void {
    if (this.disposed || !this.work || !this.free) return;
    const d = Number.isFinite(dt) ? clamp(dt, 0, 0.1) : 0;
    this.time += d;
    if (frozen) {
      this.wasFrozen = true;
      this.clip = null;
      this.blendT = -1;
      return;
    }
    if (this.wasFrozen) {
      // back alive and seated (revived): clean rest pose before anything else
      this.wasFrozen = false;
      this.rigWeight = 0;
      this.poseRest();
    }
    if (this.clip) {
      this.clipT += d;
      this.evalClip(this.clip, this.clipT);
      if (this.clipT >= this.clip.keys[this.clip.keys.length - 1].t) {
        this.clip = null;
        this.poseRest();
      }
      this.breathe(true);
      return;
    }
    if (this.blendT >= 0) {
      this.blendT += d;
      const u = clamp(this.blendT / 0.3, 0, 1);
      const e = ease('io', u);
      this.work.node.quaternion.copy(this.blendW).slerp(this.work.qRest, e);
      this.free.node.quaternion.copy(this.blendF).slerp(this.free.qRest, e);
      this.work.stretch = this.blendWS + (1 - this.blendWS) * e;
      this.free.stretch = this.blendFS + (1 - this.blendFS) * e;
      this.work.node.scale.set(1, 1, this.work.stretch);
      this.free.node.scale.set(1, 1, this.free.stretch);
      this.setLean(this.blendLean * (1 - e));
      if (this.head) this.head.quaternion.copy(this.blendH).slerp(this.head0, e);
      if (u >= 1) {
        this.blendT = -1;
        this.poseRest();
      }
      this.breathe(true);
      return;
    }
    this.idle(d);
  }

  dispose(): void {
    if (this.disposed) return;
    this.cancel(true);
    this.disposed = true;
  }

  /* ---------------------------------------------------------------------- */
  /*  Internals                                                             */
  /* ---------------------------------------------------------------------- */

  private play(clip: Clip): void {
    if (!this.ready) return;
    this.blendT = -1;
    // a new show starts from where he is: a running one is simply replaced (its first key is the rest pose, reached in a few frames)
    this.clip = clip;
    this.clipT = 0;
  }

  private startBlend(): void {
    if (!this.work || !this.free) return;
    this.blendW.copy(this.work.node.quaternion);
    this.blendF.copy(this.free.node.quaternion);
    this.blendWS = this.work.stretch;
    this.blendFS = this.free.stretch;
    this.blendLean = this.leanNow;
    if (this.head) this.blendH.copy(this.head.quaternion);
    this.blendT = 0;
  }

  private poseRest(): void {
    this.work?.rest();
    this.free?.rest();
    this.setLean(0);
    if (this.head) this.head.quaternion.copy(this.head0);
    if (this.body) this.body.scale.set(1, 1, 1);
  }

  /** Bends the whole model forward (+) / back (-) about his hips. */
  private setLean(lean: number): void {
    const m = this.model;
    if (!m) return;
    const l = Number.isFinite(lean) ? clamp(lean, -1, 1) : 0;
    this.leanNow = l;
    const th = l * MAX_BEND;
    this.qT.setFromAxisAngle(X_AXIS, th);
    m.quaternion.copy(this.modelQ0).multiply(this.qT);
    this.tC.set(0, HIP_Y * (1 - Math.cos(th)), -HIP_Y * Math.sin(th)).multiply(m.scale).applyQuaternion(this.modelQ0);
    m.position.copy(this.modelPos0).add(this.tC);
  }

  private setHead(pitch: number, yaw: number, roll: number): void {
    const h = this.head;
    if (!h) return;
    h.quaternion.copy(this.head0);
    this.qH.setFromAxisAngle(Y_AXIS, yaw);
    h.quaternion.multiply(this.qH);
    this.qH.setFromAxisAngle(X_AXIS, pitch);
    h.quaternion.multiply(this.qH);
    this.qH.setFromAxisAngle(Z_AXIS, roll);
    h.quaternion.multiply(this.qH);
  }

  private evalClip(clip: Clip, t: number): void {
    const keys = clip.keys;
    let i = 0;
    while (i < keys.length - 2 && t >= keys[i + 1].t) i++;
    const a = keys[i];
    const b = keys[i + 1];
    const u = clamp((t - a.t) / Math.max(1e-6, b.t - a.t), 0, 1);
    const e = ease(b.ease, u);
    const work = this.work!;
    const free = this.free!;
    this.armAt(work, a.w, b.w, e);
    this.armAt(free, a.f, b.f, e);
    this.setLean(a.lean + (b.lean - a.lean) * e);
    let roll = a.hr + (b.hr - a.hr) * e;
    if (clip.laugh && t >= clip.laugh[0] && t <= clip.laugh[1]) {
      const k = (t - clip.laugh[0]) / (clip.laugh[1] - clip.laugh[0]);
      roll += Math.sin(t * 34) * 0.06 * Math.sin(Math.PI * k);
    }
    this.setHead(a.hp + (b.hp - a.hp) * e, a.hy + (b.hy - a.hy) * e, roll);
  }

  /** Arm between two keys: targets lerp, a rest key blends the weight down to 0. */
  private armAt(arm: RigidArm, ta: Vec3 | null, tb: Vec3 | null, e: number): void {
    if (!ta && !tb) {
      arm.rest();
      return;
    }
    // the keys are in seat space (his body upright): the hands go where they should whatever his lean, never into the table
    const pa = ta ? this.tA.set(ta[0], ta[1], ta[2]) : this.tA.copy(arm.restPalm);
    const pb = tb ? this.tB.set(tb[0], tb[1], tb[2]) : this.tB.copy(arm.restPalm);
    const wa = ta ? 1 : 0;
    const wb = tb ? 1 : 0;
    pa.lerp(pb, e);
    this.seatToArmSpace(pa, this.tC);
    // aimed at the moving point all the way; only the last bit of a return to rest blends into the exact rest rotation
    arm.aim(this.tC, Math.min(1, (wa + (wb - wa) * e) * 6), ARM_MAX_STRETCH);
  }

  private breathe(active: boolean): void {
    const b = this.body;
    if (!b) return;
    const s = Math.sin(this.time * (active ? 3.2 : 1.7));
    b.scale.set(1 + 0.004 * s, 1 + 0.005 * s, 1 + (active ? 0.02 : 0.014) * s);
  }

  private rand(): number {
    // small LCG: deterministic idle, no Math.random in the frame loop
    this.seed = (this.seed * 1664525 + 1013904223) >>> 0;
    return this.seed / 4294967296;
  }

  private idle(dt: number): void {
    const t = this.time;
    this.breathe(false);
    // the head: slow looking about, now and then a nervous twitch to one side and back
    let yaw = Math.sin(t * 0.37) * 0.12 + Math.sin(t * 0.91 + 1.3) * 0.04;
    const pitch = Math.sin(t * 0.53) * 0.04 + 0.03;
    if (this.twitchT < 0) {
      this.nextTwitch -= dt;
      if (this.nextTwitch <= 0) {
        this.twitchT = 0;
        this.twitchYaw = (this.rand() < 0.5 ? -1 : 1) * (0.22 + 0.15 * this.rand());
      }
    } else {
      this.twitchT += dt;
      const tt = this.twitchT;
      const k = tt < 0.12 ? ease('out', tt / 0.12) : tt < 0.75 ? 1 : tt < 1.05 ? 1 - ease('io', (tt - 0.75) / 0.3) : 0;
      yaw += this.twitchYaw * k;
      if (tt >= 1.05) {
        this.twitchT = -1;
        this.nextTwitch = 3 + this.rand() * 4.5;
      }
    }
    this.setHead(pitch, yaw, Math.sin(t * 0.29) * 0.025);
    // fingers drumming on the rail: bursts of a quick small bob of the working arm (unless the table view is using it)
    let bob = 0;
    if (this.drumT < 0) {
      this.nextDrum -= dt;
      if (this.nextDrum <= 0) this.drumT = 0;
    } else {
      this.drumT += dt;
      const env = Math.sin(Math.PI * clamp(this.drumT / 1.3, 0, 1));
      bob = -0.022 * env * Math.max(0, Math.sin(this.drumT * 2 * Math.PI * 7));
      if (this.drumT >= 1.3) {
        this.drumT = -1;
        this.nextDrum = 3 + this.rand() * 5;
      }
    }
    if (this.rigWeight <= 1e-4) {
      this.work!.restBob(bob);
      if (this.leanNow !== 0) this.setLean(0);
    }
    this.free!.restBob(Math.sin(t * 0.8) * 0.006);
  }

  /** Frame-space point -> the arms' parent space. */
  private toArmSpace(p: THREE.Vector3, out: THREE.Vector3): THREE.Vector3 {
    const parent = this.work!.node.parent ?? this.group;
    this.frame.updateWorldMatrix(true, false);
    out.copy(p);
    this.frame.localToWorld(out);
    parent.updateWorldMatrix(true, false);
    return parent.worldToLocal(out);
  }

  /** A point in seat space (his arms' parent space with him sitting upright) -> the arms' parent space as it is now (leaning). */
  private seatToArmSpace(p: THREE.Vector3, out: THREE.Vector3): THREE.Vector3 {
    const parent = this.work!.node.parent;
    if (!this.model || !parent) return out.copy(p);
    this.unleanedToWorld(p, out);
    parent.updateWorldMatrix(true, false);
    return parent.worldToLocal(out);
  }

  /** Lifts a frame-space palm target past the rail so that the straight arm from the (leaning) shoulder passes over the rail. */
  private clearRail(t: THREE.Vector3): void {
    const g = this.group;
    const s = this.toFrame(this.work!.shoulder, this.tC); // frame space
    this.frame.updateWorldMatrix(true, false);
    g.updateWorldMatrix(true, false);
    this.frame.localToWorld(s);
    g.worldToLocal(s);
    const sd = s.z;
    const sy = s.y;
    const p = this.tA.copy(t);
    this.frame.localToWorld(p);
    g.worldToLocal(p);
    if (!(p.z > RAIL_D + 0.01) || !(sd < RAIL_D0)) return;
    // sample the rail from its outer to its inner edge: the arm's underside must stay above its top everywhere
    let need = -Infinity;
    for (let i = 0; i <= 4; i++) {
      const d = RAIL_D0 + ((RAIL_D - RAIL_D0) * i) / 4;
      const f = (d - sd) / (p.z - sd); // fraction of the way along the arm
      const y = sy + (RAIL_TOP_LOCAL + RAIL_CLEAR + armSag(f * PALM[2]) - sy) / f;
      if (y > need) need = y;
    }
    if (p.y >= need) return;
    p.y = need;
    g.localToWorld(p);
    this.frame.worldToLocal(p);
    t.copy(p);
  }

  /** Seat-space point -> frame space, as if he were not leaning. */
  private unleanedToFrame(p: THREE.Vector3, out: THREE.Vector3): THREE.Vector3 {
    this.unleanedToWorld(p, out);
    this.frame.updateWorldMatrix(true, false);
    return this.frame.worldToLocal(out);
  }

  /** Seat-space point -> world, as if he were not leaning. */
  private unleanedToWorld(p: THREE.Vector3, out: THREE.Vector3): THREE.Vector3 {
    const m = this.model;
    const parent = this.work!.node.parent;
    out.copy(p);
    if (!m || !parent) {
      (parent ?? this.group).updateWorldMatrix(true, false);
      return (parent ?? this.group).localToWorld(out);
    }
    // up the chain from the arms' parent to the model root (the glTF 'Allan' node, normally an identity)
    for (let o: THREE.Object3D | null = parent; o && o !== m; o = o.parent) {
      o.updateMatrix();
      out.applyMatrix4(o.matrix);
    }
    out.multiply(m.scale).applyQuaternion(this.modelQ0).add(this.modelPos0);
    const top = m.parent ?? this.group;
    top.updateWorldMatrix(true, false);
    return top.localToWorld(out);
  }

  /** Arm-parent-space point -> frame space. */
  private toFrame(p: THREE.Vector3, out: THREE.Vector3): THREE.Vector3 {
    const parent = this.work!.node.parent ?? this.group;
    parent.updateWorldMatrix(true, false);
    out.copy(p);
    parent.localToWorld(out);
    this.frame.updateWorldMatrix(true, false);
    return this.frame.worldToLocal(out);
  }

  private makeRig(): ArmRig {
    const work = this.work!;
    const self = this;
    const restLen = Math.hypot(PALM[0], PALM[1], PALM[2]);
    const skeleton = new THREE.Skeleton([]);
    const hand = new THREE.Vector3();
    const rig: ArmRig = {
      // the arms module has no 'allan' seat (his arm is not an IK chain): the value is only a label
      seat: 'allan' as unknown as ArmSeat,
      get reach() {
        return Math.hypot(PALM[0], PALM[1], PALM[2] * self.maxStretch);
      },
      naturalReach: restLen,
      skinnedMeshes: [],
      heldProps: [],
      skeleton,
      get stretch() {
        return work.stretch;
      },
      get clamped() {
        return work.clamped;
      },
      handBone: null,
      restWrist: [work.restPalm.x, work.restPalm.y + 0.03, work.restPalm.z - 0.08],
      restPalm: [work.restPalm.x, work.restPalm.y, work.restPalm.z],
      restHandBasis: [
        [0, 0, 1],
        [0, -1, 0],
        [-1, 0, 0],
      ],
      setPose(target, weight, lean) {
        if (self.disposed) return;
        const w = Number.isFinite(weight) ? clamp(weight, 0, 1) : 0;
        self.rigWeight = w;
        if (self.clip || self.blendT >= 0) return; // his own show owns the arms
        self.setLean(Number.isFinite(lean) ? clamp(lean, 0, 1) : 0);
        // while he still leans, even a "rest" arm is aimed at the resting place on the rail (the rest rotation would dip into the table)
        const leanW = clamp(self.leanNow / 0.05, 0, 1);
        if ((w <= 1e-4 && leanW <= 0) || !Number.isFinite(target.x + target.y + target.z)) {
          work.rest();
          return;
        }
        // from the resting place on the rail (upright, whatever the lean) towards the target: the hand never cuts through the table
        self.unleanedToFrame(work.restPalm, self.tB);
        self.tB.lerp(target, w);
        self.clearRail(self.tB);
        self.toArmSpace(self.tB, self.tA);
        work.aim(self.tA, Math.max(Math.min(1, w * 6), leanW), self.maxStretch);
      },
      getHandPosition(out) {
        work.palmWorld(hand);
        self.frame.updateWorldMatrix(true, false);
        return self.frame.worldToLocal(out.copy(hand));
      },
      getRestHand(out) {
        // where the hand rests on the rail when he sits up straight (not bent with the current lean, which would put it in the table)
        return self.unleanedToFrame(work.restPalm, out);
      },
      getShoulder(out) {
        return self.toFrame(work.shoulder, out);
      },
      setGrip() {
        /* a mitten of a hand: nothing to curl */
      },
      setHandAim() {
        /* no wrist */
      },
      getHandAxis(out) {
        work.palmWorld(hand);
        const parent = work.node.parent ?? self.group;
        parent.updateWorldMatrix(true, false);
        self.tB.copy(work.shoulder);
        parent.localToWorld(self.tB);
        self.frame.updateWorldMatrix(true, false);
        self.frame.worldToLocal(hand);
        self.frame.worldToLocal(self.tB);
        return out.copy(hand).sub(self.tB).normalize();
      },
      setMaxStretch(s) {
        self.maxStretch = s === null ? ARM_MAX_STRETCH : Math.max(1, s);
      },
      dispose() {
        self.rigWeight = 0;
        if (!self.clip && self.blendT < 0) {
          work.rest();
          self.setLean(0);
        }
      },
    };
    return rig;
  }
}
