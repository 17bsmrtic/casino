import * as THREE from 'three';
import { KILL_TIMELINE, SeatId } from './poker-types';
import type { ArmRig } from './poker-arms';

/**
 * Death animations of the poker table.
 *
 * Every character that can be shot (Old Pug, Fox, Little Fish, and the human whose eyes are the camera) has a data
 * driven "rigid body" animation: a clip of keyframes (time in seconds, an easing per segment: gravity = accelerate,
 * rebound = decelerate, impact = fast out) over a handful of channels that move/rotate the whole character group
 * (the glb model and its arm rig are children, so everything follows), tip the chair over, turn/scale the head, and
 * drive the visible arm for the fear reaction.
 *
 *   react clip : KILL_TIMELINE.aim .. KILL_TIMELINE.fire  (the gun is pointed at the victim: fear)
 *   fall clip  : KILL_TIMELINE.fire .. KILL_TIMELINE.down (hit, fall, bounce, settle, lies dead)
 *
 * Frames. "Yaw frame" = the frame of the chair (x sideways, y up, z towards the table centre). A seated character group
 * sits at chair + (0, 0.545, -0.05) in it. Lateral channels (bx, rz, ry, hy, hz, cdx, ccx) are authored for a fall to
 * the +x side and mirrored at run time with `side` (the direction away from the shooter), so one clip serves both ways.
 *
 * The body is always: base pose + the "ride" (the character rigidly sits on the chair while it tips back about the
 * rear edge of its base, channel th) + free offsets (bx, by, bz) + the floor `lift` (measured once from the real
 * bounding box of the model, so the body lies ON the carpet whatever its exact size).
 * Orientation = Ry(yaw - side*ry) * Rz(-side*rz) * Rx(rx - th)   (rx > 0 leans forward; rz > 0 rolls towards `side`).
 *
 * Nothing allocates per frame. Driven by DeathSystem.update(dt) from the scene's own clock.
 */

const REACT_S = (KILL_TIMELINE.fire - KILL_TIMELINE.aim) / 1000;
/** Length of the fall clips (fire .. down). */
export const FALL_S = (KILL_TIMELINE.down - KILL_TIMELINE.fire) / 1000;

const FLOOR_Y = 0.014;
const SEAT_Y = 0.545;
/** The chair tips about the rear edge of its base: z = -0.2 in the chair frame. */
const PIV_Z = -0.2;
/** Where a seated character's hip sits relative to the chair centre (his group origin), chair frame. */
const HIP_Z = -0.05;

/* -------------------------------------------------------------------------- */
/*  Clips                                                                     */
/* -------------------------------------------------------------------------- */

const CHANNELS = [
  'bx', 'by', 'bz', // body offset (yaw frame)
  'rx', 'ry', 'rz', // body rotation (see above)
  'hx', 'hy', 'hz', // head rotation (hx > 0 chin down; for the camera: extra pitch up)
  'th', // chair tilt backwards (rad), the body rides it
  'cdx', 'cdy', 'cdz', // whole assembly (chair + rider) translation, e.g. the chair skidding
  'ccx', 'cry', // chair only: lateral shove, swivel
  'arm', 'armw', // fear arm: raise amount, IK weight
  'trem', // tremble amplitude (0..~2)
  'look', // how far the head is turned towards the shooter (0..1)
  'hs', // head scale (bulging eyes)
  'lift', // 0..1 floor correction applied
  'fade', 'vig', // camera death only: fade to black, red vignette
] as const;
type Ch = (typeof CHANNELS)[number];
const NCH = CHANNELS.length;
const IDX = {} as Record<Ch, number>;
CHANNELS.forEach((c, i) => (IDX[c] = i));

const E_LIN = 0;
const E_IO = 1;
const E_ACC = 2; // gravity: starts slow, ends fast (falling)
const E_DEC = 3; // rebound / friction: starts fast, ends slow
const E_IMP = 4; // impact: very fast then settles

type KeyIn = { t: number; e?: number } & Partial<Record<Ch, number>>;

interface Clip {
  n: number;
  t: Float32Array;
  e: Uint8Array;
  v: Float32Array;
}

function defaults(): Float32Array {
  const d = new Float32Array(NCH);
  d[IDX.hs] = 1;
  return d;
}

function buildClip(keys: KeyIn[], init: Float32Array): Clip {
  const list = keys[0] && keys[0].t <= 0 ? keys : [{ t: 0 } as KeyIn, ...keys];
  const n = list.length;
  const clip: Clip = { n, t: new Float32Array(n), e: new Uint8Array(n), v: new Float32Array(n * NCH) };
  const prev = init.slice();
  for (let i = 0; i < n; i++) {
    const k = list[i];
    clip.t[i] = k.t;
    clip.e[i] = k.e ?? E_IO;
    for (let c = 0; c < NCH; c++) {
      const val = k[CHANNELS[c]];
      if (val !== undefined) prev[c] = val;
      clip.v[i * NCH + c] = prev[c];
    }
  }
  return clip;
}

function lastRow(clip: Clip): Float32Array {
  return clip.v.slice((clip.n - 1) * NCH, clip.n * NCH);
}

function ease(kind: number, u: number): number {
  switch (kind) {
    case E_LIN:
      return u;
    case E_ACC:
      return u * u;
    case E_DEC:
      return 1 - (1 - u) * (1 - u);
    case E_IMP:
      return 1 - (1 - u) * (1 - u) * (1 - u);
    default:
      return u * u * (3 - 2 * u);
  }
}

function sample(clip: Clip, t: number, out: Float32Array): void {
  const n = clip.n;
  if (t >= clip.t[n - 1]) {
    for (let c = 0; c < NCH; c++) out[c] = clip.v[(n - 1) * NCH + c];
    return;
  }
  if (t <= clip.t[0]) {
    for (let c = 0; c < NCH; c++) out[c] = clip.v[c];
    return;
  }
  let i = 1;
  while (i < n - 1 && t > clip.t[i]) i++;
  const t0 = clip.t[i - 1];
  const u = ease(clip.e[i], (t - t0) / (clip.t[i] - t0));
  const a = (i - 1) * NCH;
  const b = i * NCH;
  for (let c = 0; c < NCH; c++) out[c] = clip.v[a + c] + (clip.v[b + c] - clip.v[a + c]) * u;
}

/* ---- the clips ----------------------------------------------------------- */

/** The Old Pug: grumbles, goes very still, is hit, slumps, slides off the seat sideways and lies on his side. */
function pugClips(): { react: Clip; fall: Clip } {
  const init = defaults();
  init[IDX.armw] = 1; // his resting arm is the IK rest pose
  const react = buildClip(
    [
      { t: 0.6, look: 0.5, hx: 0.05, trem: 0.45 }, // grumbly head shake while he looks over at the monster
      { t: 1.4, look: 1, hx: 0.1, by: -0.008, trem: 0.18 },
      { t: REACT_S, hx: 0.16, by: -0.016, rx: 0.05, trem: 0.05 }, // sits very still, a little smaller
    ],
    init,
  );
  const fall = buildClip(
    [
      // the hit: the torso jolts back, the head snaps back
      { t: 0.07, e: E_IMP, rx: -0.2, hx: -0.55, bz: -0.045, by: 0, rz: 0.04, trem: 0, look: 0.4 },
      { t: 0.3, e: E_DEC, rx: -0.04, hx: -0.2, bz: -0.02, look: 0 },
      // the slump: chin on chest, folding forward and to the side as the strength goes out of him
      { t: 0.8, e: E_IO, rx: 0.2, hx: 0.6, by: -0.03, bz: 0, rz: 0.2, armw: 0 },
      { t: 1.2, e: E_IO, rz: 0.5, bx: 0.1, by: -0.035, hx: 0.7, hy: 0.3, ry: 0.1, ccx: 0 },
      // over the edge of the seat
      { t: 1.55, e: E_ACC, rz: 0.8, bx: 0.27, bz: -0.05, by: -0.06, ry: 0.2, ccx: -0.02 },
      // free fall to the carpet, rolling onto his side
      { t: 1.79, e: E_ACC, rz: 1.5, bx: 0.4, bz: -0.15, by: -0.345, ry: 0.25, lift: 1 },
      { t: 1.89, e: E_DEC, rz: 1.44, by: -0.315 },
      { t: 1.97, e: E_ACC, rz: 1.57, by: -0.345 },
      { t: 2.04, e: E_DEC, by: -0.335 },
      { t: 2.1, e: E_ACC, by: -0.345 },
      // slides a little further, the head rolls
      { t: 2.45, e: E_DEC, bx: 0.5, bz: -0.25, hx: 0.3, hy: 0.45, ry: 0.32 },
      { t: FALL_S, e: E_LIN },
    ],
    lastRow(react),
  );
  return { react, fall };
}

/** The Fox: arms up and leaning back, is knocked backwards, his chair tips over, he slides off it and lies on his back. */
function foxClips(): { react: Clip; fall: Clip } {
  const init = defaults();
  init[IDX.armw] = 1;
  const react = buildClip(
    [
      { t: 0.9, arm: 0.55, rx: -0.05, hx: -0.05, look: 0.6, trem: 0.15 },
      { t: REACT_S, arm: 1, rx: -0.11, hx: -0.1, look: 1, trem: 0.4 },
    ],
    init,
  );
  const fall = buildClip(
    [
      { t: 0.07, e: E_IMP, rx: -0.4, hx: -0.8, by: 0.012, bz: -0.03, arm: 0.7, trem: 0, look: 0.6 },
      { t: 0.32, e: E_DEC, rx: -0.16, hx: -0.4, th: 0.08, bz: -0.01, by: 0, arm: 0.3, armw: 0.6, look: 0, cdz: -0.01 },
      // the chair tips: the rider gives the chair weight, it accelerates to the floor
      { t: 0.7, e: E_ACC, th: 0.5, rx: -0.08, hx: -0.35, armw: 0.15, cdz: -0.05 },
      { t: 1.0, e: E_ACC, th: 1.1, rx: 0, hx: -0.28, armw: 0, cdz: -0.09 },
      { t: 1.22, e: E_ACC, th: 1.55, hx: -0.2, cdz: -0.12 },
      // the chair back hits the carpet and bounces twice
      { t: 1.3, e: E_DEC, th: 1.49, hx: -0.05 },
      { t: 1.38, e: E_ACC, th: 1.55, hx: -0.12 },
      { t: 1.45, e: E_DEC, th: 1.53 },
      { t: 1.52, e: E_ACC, th: 1.555, hx: 0 },
      // he rolls/slides off the chair and flops onto the carpet beside it, legs falling over to one side
      { t: 2.15, e: E_IO, bx: 0.5, rz: 0.85, ry: 0.3, hx: 0.25, hy: 0.5, lift: 1 },
      { t: 2.33, e: E_DEC, by: 0.012 },
      { t: 2.48, e: E_ACC, by: 0 },
      { t: FALL_S, e: E_LIN },
    ],
    lastRow(react),
  );
  return { react, fall };
}

/** The Little Fish: trembles harder and bulges, is hit, slumps, falls off the chair and flops weaker and weaker. */
function fishClips(): { react: Clip; fall: Clip } {
  const react = buildClip(
    [
      { t: 0.4, trem: 0.6, hs: 1.04, look: 0.4 },
      { t: 1.4, trem: 1.1, hs: 1.09, by: -0.012, rx: 0.04, look: 1 },
      { t: REACT_S, trem: 1.6, hs: 1.14, by: -0.02, rx: 0.07, hx: 0.08 },
    ],
    (() => {
      const d = defaults();
      d[IDX.trem] = 0.45; // his everyday shaking carries on into the fear
      return d;
    })(),
  );
  const LAND = -0.445;
  const keys: KeyIn[] = [
    { t: 0.07, e: E_IMP, rx: -0.3, hx: -0.65, bz: -0.05, by: 0.015, hs: 1.2, trem: 0, look: 0.5 },
    { t: 0.35, e: E_DEC, rx: -0.08, hx: -0.2, hs: 1, by: 0, look: 0 },
    { t: 0.85, e: E_IO, rx: 0.18, hx: 0.45, rz: 0.15, by: -0.02 },
    { t: 1.2, e: E_IO, rz: 0.45, bx: 0.1, hx: 0.5, ry: 0.1 },
    { t: 1.4, e: E_ACC, rz: 0.8, bx: 0.22, bz: -0.06, by: -0.04 },
    // over the edge and down
    { t: 1.7, e: E_ACC, rz: 1.5, bx: 0.27, bz: -0.25, by: LAND, lift: 1 },
    { t: 1.79, e: E_DEC, rz: 1.35, by: LAND + 0.045 },
    { t: 1.88, e: E_ACC, rz: 1.55, by: LAND },
  ];
  // flopping: each hop is a little lower and a little slower to start, until nothing is left
  const start = [1.96, 2.22, 2.42, 2.58];
  const dur = [0.26, 0.2, 0.16, 0.12];
  const height = [0.14, 0.09, 0.055, 0.028];
  const swing = [0.4, 0.3, 0.2, 0.1];
  for (let i = 0; i < start.length; i++) {
    const sgn = i % 2 === 0 ? -1 : 1;
    // arches up off the carpet (never rolls through it) and slaps back down, twisting a little each time
    keys.push({ t: start[i] + dur[i] * 0.5, e: E_DEC, by: LAND + height[i], rz: 1.55 - swing[i], ry: 0.22 + sgn * 0.1 * (1 - i * 0.2) });
    keys.push({ t: start[i] + dur[i], e: E_ACC, by: LAND, rz: 1.55, ry: 0.22 - sgn * 0.04 });
  }
  keys.push({ t: FALL_S, e: E_IO, rz: 1.55, ry: 0.22, hx: 0.3, bx: 0.3, bz: -0.32 });
  const fall = buildClip(keys, lastRow(react));
  return { react, fall };
}

/** The human: the camera. Shake builds, the hit throws the head back, the chair tips over backwards, the view goes dark. */
function playerClips(): { react: Clip; fall: Clip } {
  const react = buildClip(
    [
      { t: 1.2, e: E_IO, trem: 0.5, vig: 0.25 },
      { t: REACT_S, e: E_ACC, trem: 1, vig: 0.4 },
    ],
    defaults(),
  );
  const fall = buildClip(
    [
      { t: 0.06, e: E_IMP, hx: 0.42, rz: 0.09, by: -0.02, bz: -0.06, vig: 1, trem: 1.8 },
      { t: 0.25, e: E_DEC, hx: 0.2, rz: 0.05, vig: 0.85, trem: 0.8, bz: -0.03 },
      { t: 0.55, e: E_IO, th: 0.1 },
      { t: 0.95, e: E_ACC, th: 0.55, fade: 0 },
      { t: 1.3, e: E_ACC, th: 1.15, fade: 0.25, vig: 0.9, trem: 0.5 },
      { t: 1.58, e: E_ACC, th: 1.5, fade: 0.6, rz: 0.15 },
      { t: 1.68, e: E_DEC, th: 1.44 },
      { t: 1.78, e: E_ACC, th: 1.5 },
      { t: 1.9, e: E_DEC, th: 1.485, trem: 0.2 },
      { t: FALL_S, e: E_IO, th: 1.49, fade: 1, hx: 0.35, rz: 0.2, vig: 1, trem: 0 },
    ],
    lastRow(react),
  );
  return { react, fall };
}

/* -------------------------------------------------------------------------- */
/*  One seat                                                                  */
/* -------------------------------------------------------------------------- */

type Phase = 0 | 1 | 2 | 3; // idle, reacting, falling, lying dead

const X_AXIS = new THREE.Vector3(1, 0, 0);
const Y_AXIS = new THREE.Vector3(0, 1, 0);
const Z_AXIS = new THREE.Vector3(0, 0, 1);
const tq1 = new THREE.Quaternion();
const tq2 = new THREE.Quaternion();
const tq3 = new THREE.Quaternion();
const tv1 = new THREE.Vector3();
const tv2 = new THREE.Vector3();
const tv3 = new THREE.Vector3();
const tBox = new THREE.Box3();

interface SeatSpec {
  react: Clip;
  fall: Clip;
  /** tremble: positional (m) and rotational (rad) amplitude per unit, and frequency (Hz) */
  trem: { pos: number; rot: number; hz: number };
}

type RestProvider = (seat: SeatId, out: THREE.Vector3) => boolean;

class SeatDeath {
  phase: Phase = 0;
  t = 0;
  side = 1;
  lookYaw = 0;
  readonly v = new Float32Array(NCH);
  private lift = 0;
  private head: THREE.Object3D | null = null;
  private headRX = 0;
  private headRY = 0;
  private headRZ = 0;
  private headSaved = false;
  private rig: ArmRig | null = null;
  private armDone = false;
  private readonly up = new THREE.Vector3();
  private armUpReady = false;
  private readonly bx0: number;
  private readonly by0: number;
  private readonly bz0: number;
  private readonly cx0: number;
  private readonly cz0: number;
  private readonly yaw: number;
  private readonly c: number;
  private readonly s: number;
  private readonly chairY0: number;

  constructor(
    readonly seat: SeatId,
    private readonly group: THREE.Group,
    private readonly chair: THREE.Group,
    private readonly spec: SeatSpec,
    private readonly rest: { get: RestProvider },
  ) {
    this.bx0 = group.position.x;
    this.by0 = group.position.y;
    this.bz0 = group.position.z;
    this.cx0 = chair.position.x;
    this.chairY0 = chair.position.y;
    this.cz0 = chair.position.z;
    this.yaw = chair.rotation.y;
    this.c = Math.cos(this.yaw);
    this.s = Math.sin(this.yaw);
  }

  setHead(h: THREE.Object3D | null): void {
    if (this.phase !== 0 && this.head) this.restoreHead();
    this.head = h;
    this.headSaved = false;
  }

  setRig(r: ArmRig | null): void {
    this.rig = r;
    this.armDone = false;
    this.armUpReady = false;
  }

  /** The gun is levelled at him: start the fear reaction. (shooterX/Z: the monster's chair, table-local.) */
  aim(shooterX: number, shooterZ: number): void {
    if (this.phase !== 0) return;
    this.phase = 1;
    this.t = 0;
    this.armDone = false;
    this.lift = 0;
    // away from the shooter: the side the hit body slides to
    const kx = this.cx0 - shooterX;
    const kz = this.cz0 - shooterZ;
    const lat = kx * this.c - kz * this.s; // x axis = (c, -s)
    this.side = lat >= 0 ? 1 : -1;
    // head turns towards him
    const dx = shooterX - this.bx0;
    const dz = shooterZ - this.bz0;
    const lx = dx * this.c - dz * this.s;
    const lz = dx * this.s + dz * this.c;
    this.lookYaw = Math.max(-0.95, Math.min(0.95, Math.atan2(lx, lz) * 0.85));
    if (this.head && !this.headSaved) {
      this.headRX = this.head.rotation.x;
      this.headRY = this.head.rotation.y;
      this.headRZ = this.head.rotation.z;
      this.headSaved = true;
    }
    this.armUpReady = false;
  }

  /** The bullet hits. */
  fire(shooterX: number, shooterZ: number): void {
    if (this.phase === 0) this.aim(shooterX, shooterZ);
    if (this.phase >= 2) return;
    this.phase = 2;
    this.t = 0;
    this.measureLift();
    if (this.rig && !this.rest.get(this.seat, tv1)) {
      // no IK rest pose for this character: the arm simply drops to its authored rest pose
      this.rig.setPose(tv1.set(0, 0, 0), 0, 0);
      this.armDone = true;
    }
  }

  /** Back on the chair, alive. */
  revive(): void {
    if (this.phase === 0 && !this.headSaved) return;
    this.phase = 0;
    this.t = 0;
    this.lift = 0;
    this.group.position.set(this.bx0, this.by0, this.bz0);
    this.group.quaternion.setFromAxisAngle(Y_AXIS, this.yaw);
    this.chair.position.set(this.cx0, this.chairY0, this.cz0);
    this.chair.quaternion.setFromAxisAngle(Y_AXIS, this.yaw);
    this.restoreHead();
    this.armDone = false;
    this.armUpReady = false;
  }

  private restoreHead(): void {
    const h = this.head;
    if (!h || !this.headSaved) return;
    h.rotation.x = this.headRX;
    h.rotation.y = this.headRY;
    h.rotation.z = this.headRZ;
    h.scale.setScalar(1);
  }

  /** Measures how far the model has to be lifted so that the final lying pose rests on the carpet. */
  private measureLift(): void {
    sample(this.spec.fall, FALL_S, this.v);
    this.lift = 0;
    this.pose(0, false);
    this.group.updateWorldMatrix(true, true);
    tBox.makeEmpty();
    tBox.setFromObject(this.group);
    const minY = tBox.min.y;
    this.lift = Number.isFinite(minY) ? Math.max(-0.3, Math.min(0.3, FLOOR_Y - minY)) : 0;
    sample(this.spec.fall, 0, this.v);
    this.pose(0, false);
  }

  update(dt: number, time: number): void {
    if (this.phase === 0 || this.phase === 3) return;
    this.t += dt;
    if (this.phase === 1) {
      sample(this.spec.react, Math.min(this.t, REACT_S), this.v);
    } else {
      if (this.t >= FALL_S) this.phase = 3;
      sample(this.spec.fall, Math.min(this.t, FALL_S), this.v);
    }
    this.pose(time, true);
  }

  /** Writes the sampled channels to the scene objects. */
  private pose(time: number, arm: boolean): void {
    const v = this.v;
    const side = this.side;
    const th = v[IDX.th];
    const sn = Math.sin(th);
    const cs = Math.cos(th);
    // the rider on the tipping chair (hip: y SEAT_Y, 0.15 in front of the pivot)
    const rel = HIP_Z - PIV_Z;
    const rideY = SEAT_Y * cs + rel * sn - SEAT_Y;
    const rideZ = PIV_Z + (-SEAT_Y * sn + rel * cs) - HIP_Z;
    const tr = v[IDX.trem];
    const trSin = tr > 0.0001 ? Math.sin(time * this.spec.trem.hz * 6.2832) : 0;
    const dx = side * (v[IDX.bx] + v[IDX.cdx]) + tr * trSin * this.spec.trem.pos;
    const dy = rideY + v[IDX.cdy] + v[IDX.by] + this.lift * v[IDX.lift];
    const dz = rideZ + v[IDX.cdz] + v[IDX.bz];
    const g = this.group;
    g.position.set(this.bx0 + dx * this.c + dz * this.s, this.by0 + dy, this.bz0 - dx * this.s + dz * this.c);
    tq1.setFromAxisAngle(Y_AXIS, this.yaw - side * v[IDX.ry]);
    tq2.setFromAxisAngle(Z_AXIS, -side * v[IDX.rz]);
    tq3.setFromAxisAngle(X_AXIS, v[IDX.rx] - th);
    g.quaternion.copy(tq1).multiply(tq2).multiply(tq3);

    // the chair: tips about its rear edge, may skid, swivel, be shoved
    const ch = this.chair;
    const cdx = side * (v[IDX.cdx] + v[IDX.ccx]);
    const cdy = 0.2 * sn + v[IDX.cdy];
    const cdz = -0.2 * (1 - cs) + v[IDX.cdz];
    ch.position.set(this.cx0 + cdx * this.c + cdz * this.s, this.chairY0 + cdy, this.cz0 - cdx * this.s + cdz * this.c);
    tq1.setFromAxisAngle(Y_AXIS, this.yaw + v[IDX.cry] * side);
    tq2.setFromAxisAngle(X_AXIS, -th);
    ch.quaternion.copy(tq1).multiply(tq2);

    // the head
    const h = this.head;
    if (h) {
      h.rotation.x = this.headRX + v[IDX.hx];
      h.rotation.y = this.headRY + side * v[IDX.hy] + v[IDX.look] * this.lookYaw;
      h.rotation.z = this.headRZ + side * v[IDX.hz] + tr * trSin * this.spec.trem.rot;
      h.scale.setScalar(v[IDX.hs]);
    }

    if (arm) this.poseArm();
  }

  private poseArm(): void {
    const rig = this.rig;
    if (!rig || this.armDone) return;
    const v = this.v;
    const w = v[IDX.armw];
    if (w <= 0.0005 && this.phase >= 2) {
      rig.setPose(tv1.set(0, 0, 0), 0, 0);
      this.armDone = true;
      return;
    }
    // IK pose: from the resting hand towards a raised hand in front of the face
    if (!this.rest.get(this.seat, tv2)) return;
    if (!this.armUpReady) {
      // where the raised hand goes, in table space: beside the shoulder, a little higher, in front (yaw frame)
      const sh = rig.getShoulder(tv3);
      const lx = -0.08;
      const fy = 0.14;
      const fd = 0.3;
      this.up.set(sh.x + lx * this.c + fd * this.s, sh.y + fy, sh.z - lx * this.s + fd * this.c);
      this.armUpReady = true;
    }
    const a = Math.min(1, Math.max(0, v[IDX.arm]));
    tv1.set(tv2.x + (this.up.x - tv2.x) * a, tv2.y + (this.up.y - tv2.y) * a, tv2.z + (this.up.z - tv2.z) * a);
    rig.setPose(tv1, Math.min(1, w), 0);
  }
}

/* -------------------------------------------------------------------------- */
/*  The human: camera                                                         */
/* -------------------------------------------------------------------------- */

class PlayerDeath {
  phase: Phase = 0;
  t = 0;
  readonly v = new Float32Array(NCH);
  private readonly react: Clip;
  private readonly fall: Clip;
  private readonly yaw: number;
  private readonly c: number;
  private readonly s: number;
  private readonly cx0: number;
  private readonly cy0: number;
  private readonly cz0: number;
  private readonly chair: THREE.Group;
  private heart = 0;
  /** 0..1 */
  vig = 0;
  fade = 0;

  constructor(chair: THREE.Group, private readonly eyeY: number, private readonly eyeBack: number) {
    const k = playerClips();
    this.react = k.react;
    this.fall = k.fall;
    this.chair = chair;
    this.yaw = chair.rotation.y;
    this.c = Math.cos(this.yaw);
    this.s = Math.sin(this.yaw);
    this.cx0 = chair.position.x;
    this.cy0 = chair.position.y;
    this.cz0 = chair.position.z;
  }

  aim(): void {
    if (this.phase === 0) {
      this.phase = 1;
      this.t = 0;
    }
  }

  fire(): void {
    if (this.phase === 0) this.aim();
    if (this.phase >= 2) return;
    this.phase = 2;
    this.t = 0;
  }

  revive(): void {
    this.phase = 0;
    this.t = 0;
    this.vig = 0;
    this.fade = 0;
    this.v.fill(0);
    this.chair.position.set(this.cx0, this.cy0, this.cz0);
    this.chair.quaternion.setFromAxisAngle(Y_AXIS, this.yaw);
  }

  update(dt: number): void {
    if (this.phase === 0 || this.phase === 3) return;
    this.t += dt;
    if (this.phase === 1) {
      sample(this.react, Math.min(this.t, REACT_S), this.v);
    } else {
      if (this.t >= FALL_S) this.phase = 3;
      sample(this.fall, Math.min(this.t, FALL_S), this.v);
    }
    this.heart += dt * (this.phase === 1 ? 2.2 : 3);
    const pulse = 0.5 + 0.5 * Math.sin(this.heart * 6.2832);
    const base = this.v[IDX.vig];
    this.vig = Math.min(1, base * (this.phase === 1 ? 0.85 + 0.15 * pulse : 1));
    this.fade = this.v[IDX.fade];
    const th = this.v[IDX.th];
    const sn = Math.sin(th);
    const cs = Math.cos(th);
    const cdz = -0.2 * (1 - cs) + this.v[IDX.cdz];
    const cdy = 0.2 * sn;
    this.chair.position.set(this.cx0 + cdz * this.s, this.cy0 + cdy, this.cz0 + cdz * this.c);
    tq1.setFromAxisAngle(Y_AXIS, this.yaw);
    tq2.setFromAxisAngle(X_AXIS, -th);
    this.chair.quaternion.copy(tq1).multiply(tq2);
  }

  /** Adds the death motion to the first-person camera (call after the scene has set its normal pose). */
  applyCamera(camera: THREE.PerspectiveCamera, time: number): void {
    if (this.phase === 0) return;
    const v = this.v;
    const th = v[IDX.th];
    const sn = Math.sin(th);
    const cs = Math.cos(th);
    const rel = -PIV_Z - this.eyeBack; // the eye is this far in front of the pivot
    const rideY = this.eyeY * cs + rel * sn - this.eyeY;
    // positive = towards the table; the eye starts eyeBack behind the chair centre
    const rideZ = PIV_Z + (-this.eyeY * sn + rel * cs) + this.eyeBack;
    const tr = v[IDX.trem];
    const t = time;
    const n1 = Math.sin(t * 37.1) + 0.6 * Math.sin(t * 23.7 + 1.3);
    const n2 = Math.sin(t * 29.3 + 0.7) + 0.6 * Math.sin(t * 41.9 + 2.1);
    const n3 = Math.sin(t * 31.7 + 2.9) + 0.6 * Math.sin(t * 19.3);
    const dx = tr * 0.006 * n1;
    const dy = rideY + v[IDX.by] + tr * 0.005 * n2;
    const dz = rideZ + v[IDX.bz] + v[IDX.cdz];
    camera.position.x += dx * this.c + dz * this.s;
    camera.position.y += dy;
    camera.position.z += -dx * this.s + dz * this.c;
    camera.rotation.x = Math.min(1.5, camera.rotation.x + th + v[IDX.hx] + tr * 0.01 * n3);
    camera.rotation.z = v[IDX.rz] + tr * 0.012 * n2;
  }
}

/* -------------------------------------------------------------------------- */
/*  The system                                                                */
/* -------------------------------------------------------------------------- */

export type DeathSeat = 'pug' | 'fox' | 'fish';
const SEATS: readonly DeathSeat[] = ['pug', 'fox', 'fish'];

export class DeathSystem {
  private readonly seats: Partial<Record<DeathSeat, SeatDeath>> = {};
  private player: PlayerDeath | null = null;
  private time = 0;
  private restFn: RestProvider = () => false;
  private readonly rest = { get: (seat: SeatId, out: THREE.Vector3) => this.restFn(seat, out) };
  private shooterX = 0;
  private shooterZ = 0;

  /**
   * Where a character's resting hand is (table space) when its resting arm is posed by IK (pug, fox): the view provides
   * it. Return false for characters whose authored arm is the rest pose.
   */
  setRestProvider(fn: RestProvider): void {
    this.restFn = fn;
  }

  /** A seated character that can be shot. `group` holds the model (at the seat), `chair` is its chair group. */
  register(seat: DeathSeat, group: THREE.Group, chair: THREE.Group): void {
    const clips = seat === 'pug' ? pugClips() : seat === 'fox' ? foxClips() : fishClips();
    const trem = seat === 'fish' ? { pos: 0.004, rot: 0.03, hz: 38 } : seat === 'fox' ? { pos: 0.0015, rot: 0.02, hz: 9 } : { pos: 0.0008, rot: 0.03, hz: 5.5 };
    this.seats[seat] = new SeatDeath(seat, group, chair, { react: clips.react, fall: clips.fall, trem }, this.rest);
  }

  /** The human's chair and the camera eye in it (height, and metres behind the chair centre). */
  registerPlayer(chair: THREE.Group, eyeY: number, eyeBack: number): void {
    this.player = new PlayerDeath(chair, eyeY, eyeBack);
  }

  setHead(seat: DeathSeat, head: THREE.Object3D | null): void {
    this.seats[seat]?.setHead(head);
  }

  setRig(seat: DeathSeat, rig: ArmRig | null): void {
    this.seats[seat]?.setRig(rig);
  }

  /** True from the moment the victim starts reacting until reviveAll(): idle animations of that seat must stand still. */
  busy(seat: SeatId): boolean {
    if (seat === 'player') return (this.player?.phase ?? 0) !== 0;
    const s = this.seats[seat as DeathSeat];
    return !!s && s.phase !== 0;
  }

  /** True once the bullet has hit. */
  dead(seat: SeatId): boolean {
    if (seat === 'player') return (this.player?.phase ?? 0) >= 2;
    const s = this.seats[seat as DeathSeat];
    return !!s && s.phase >= 2;
  }

  /** The gun is aimed at `seat` (shooter chair in table-local coordinates): fear. */
  aim(seat: SeatId, shooterX: number, shooterZ: number): void {
    this.shooterX = shooterX;
    this.shooterZ = shooterZ;
    if (seat === 'player') this.player?.aim();
    else this.seats[seat as DeathSeat]?.aim(shooterX, shooterZ);
  }

  /** BANG. */
  fire(seat: SeatId): void {
    if (seat === 'player') this.player?.fire();
    else this.seats[seat as DeathSeat]?.fire(this.shooterX, this.shooterZ);
  }

  /** Everyone back on their chair, chairs upright (the human stood up, or the game starts again). */
  reviveAll(): void {
    for (let i = 0; i < SEATS.length; i++) this.seats[SEATS[i]]?.revive();
    this.player?.revive();
  }

  update(dt: number): void {
    this.time += dt;
    for (let i = 0; i < SEATS.length; i++) this.seats[SEATS[i]]?.update(dt, this.time);
    this.player?.update(dt);
  }

  /** Adds the human's death motion (shake, jerk, fall, roll) to the camera after the scene has positioned it. */
  applyCamera(camera: THREE.PerspectiveCamera): void {
    this.player?.applyCamera(camera, this.time);
  }

  /** Red vignette strength 0..1 (pulses with a heartbeat while the gun points at the camera). */
  vignette(): number {
    return this.player?.vig ?? 0;
  }

  /** Fade to black 0..1. */
  fadeOut(): number {
    return this.player?.fade ?? 0;
  }

  /** The camera is in its death fall (hit). */
  playerFalling(): boolean {
    return (this.player?.phase ?? 0) >= 2;
  }
}
