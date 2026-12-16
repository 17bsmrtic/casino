/**
 * poker-arms-math.ts  -  three-free maths for the poker arm rigs.
 *
 *  - per-character arm definitions (joint positions measured from the .glb geometry, model space)
 *  - skin weight computation (per vertex, 4 influences)
 *  - analytic two-bone IK with hinge-pure elbow, optional stretch, hand levelling, finger curl
 *  - forward kinematics -> 4x4 column-major bone matrices (flat bone hierarchy: every bone is a child of the
 *    identity root, matrices are computed here, so no parent-scale shear can occur)
 *
 * Everything here uses plain numbers / typed arrays so it can be unit-tested in node.
 *
 * Bone layout (indices used in skinIndex):
 *   0 root (identity)   1 shoulder (origin S)   2 elbow (origin E)   3 wrist/hand (origin W)
 *   4.. finger bones (fox only, origin = finger base, curl about a horizontal axis)
 */

export type ArmSeat = 'pug' | 'whale' | 'fox' | 'fish' | 'tilt';
export type V3 = [number, number, number];

/** How a mesh is bound. S/E/W = rigid to shoulder/elbow/wrist bone; tube = sleeve covering the whole arm
 *  (smooth S/E/W split); body = torso-like mesh, only vertices close to the arm capsule are affected;
 *  F<n> = rigid on finger bone n (bone index 4+n). */
export type BindKind = 'S' | 'E' | 'W' | 'tube' | 'body' | 'F0' | 'F1' | 'F2' | 'F3';

export interface ArmPart {
  name: string;
  bind: BindKind;
}

export interface FingerDef {
  base: V3; // pivot (finger root) in model space
  dir: V3; // rest finger direction (base -> tip)
}

export interface ArmDef {
  seat: ArmSeat;
  /** shoulder joint, elbow joint, wrist joint (bone pivots) in model space */
  S: V3;
  E: V3;
  W: V3;
  /** palm contact point (centre of the hand underside, resting-pose). Effector of the IK. */
  P: V3;
  /** rest direction of the hand (wrist -> fingertips) and the rest "down" (palm side) direction */
  handAxis: V3;
  handDown: V3;
  /** hand tip for body capsule tests */
  tip: V3;
  /** wrist blend plane sits this far behind W along the forearm (m) */
  wristSplitBack: number;
  /** half widths (m) of the smooth bone transitions at the elbow / wrist plane */
  bwElbow: number;
  bwWrist: number;
  /** length over which the arm weight ramps from 0 at the shoulder joint to 1 (m) */
  rampLen: number;
  /** body kind: capsule radii (inside r0 fully affected, outside r1 not at all) */
  bodyR0: number;
  bodyR1: number;
  /** tube sleeve follows the wrist bone near its end (true when a cuff hides the seam; false for the fish fin) */
  sleeveWrist: boolean;
  /** maximum telescoping factor of upper arm / forearm (1 = rigid) */
  maxStretch: number;
  /** 0..1 how much the hand is levelled (palm down, fingers horizontal) when reaching */
  flatten: number;
  /** largest finger curl (rad) at grip = 1; default 0.85 (fingertips would dig into the felt beyond that) */
  maxCurl?: number;
  /** pole hint (elbow direction) for the right arm: outward (-x) and down */
  poleHint: V3;
  /** 0..1 blend of the hint into the rest-swivel-preserving pole */
  poleHintAmount: number;
  parts: ArmPart[];
  fingers: FingerDef[];
}

/* ------------------------------------------------------------------------------------------------ */
/* Arm definitions: measured from the glTF geometry (see ui2/analysis/*.png)                         */
/* ------------------------------------------------------------------------------------------------ */

export const ARM_DEFS: Record<ArmSeat, ArmDef> = {
  /* pug: rigid ball-joint arm. Shoulder/Elbow/Paw are spheres, UpperArm/ForeArm cylinders joining their centres. */
  pug: {
    seat: 'pug',
    S: [-0.2, 0.52, 0.07],
    E: [-0.32, 0.485, 0.37],
    W: [-0.15, 0.4, 0.64],
    P: [-0.15, 0.363, 0.64],
    handAxis: [0.1, 0, 0.99],
    handDown: [0, -1, 0],
    tip: [-0.15, 0.4, 0.7],
    wristSplitBack: 0,
    bwElbow: 0.05,
    bwWrist: 0.05,
    rampLen: 0.05,
    bodyR0: 0.05,
    bodyR1: 0.08,
    sleeveWrist: true,
    maxStretch: 1.4,
    flatten: 1,
    poleHint: [-0.7, -0.3, 0],
    poleHintAmount: 0.6,
    parts: [
      { name: 'Shoulder-1', bind: 'S' },
      { name: 'UpperArm-1', bind: 'S' },
      { name: 'Elbow-1', bind: 'E' },
      { name: 'ForeArm-1', bind: 'E' },
      { name: 'Paw-1', bind: 'W' },
    ],
    fingers: [],
  },
  /* fox: one sleeve tube (36 rings), cuff + fur forearm + paw + four fingers on the hand. -x arm holds nothing. */
  fox: {
    seat: 'fox',
    S: [-0.235, 0.636, 0.004],
    E: [-0.321, 0.501, 0.333],
    W: [-0.184, 0.418, 0.584],
    P: [-0.119, 0.36, 0.687],
    handAxis: [0.076, -0.047, 0.136],
    handDown: [0, -1, 0],
    tip: [-0.108, 0.37, 0.742],
    wristSplitBack: 0.07,
    bwElbow: 0.085,
    bwWrist: 0.05,
    rampLen: 0.09,
    bodyR0: 0.05,
    bodyR1: 0.09,
    sleeveWrist: true,
    maxStretch: 1.25,
    flatten: 1,
    poleHint: [-0.7, -0.3, 0],
    poleHintAmount: 0.6,
    parts: [
      { name: 'F_Sleeve-1', bind: 'tube' },
      { name: 'F_Cuff-1', bind: 'W' },
      { name: 'F_Arm-1', bind: 'W' },
      { name: 'F_Paw-1', bind: 'W' },
      { name: 'F_Fing-1_0', bind: 'F0' },
      { name: 'F_Fing-1_1', bind: 'F1' },
      { name: 'F_Fing-1_2', bind: 'F2' },
      { name: 'F_Fing-1_3', bind: 'F3' },
    ],
    fingers: [
      { base: [-0.096, 0.39, 0.682], dir: [0.454, -0.4925, 0.7426] },
      { base: [-0.115, 0.39, 0.682], dir: [0.454, -0.4925, 0.7426] },
      { base: [-0.134, 0.39, 0.682], dir: [0.454, -0.4925, 0.7426] },
      { base: [-0.153, 0.39, 0.682], dir: [0.454, -0.4925, 0.7426] },
    ],
  },
  /* whale: fat sleeve tube (38 rings, sharp elbow), cuff, bracelet, ring and flipper. Rests folded onto the belly. */
  whale: {
    seat: 'whale',
    S: [-0.282, 0.639, -0.034],
    E: [-0.473, 0.371, 0.049],
    W: [-0.293, 0.31, 0.248],
    P: [-0.203, 0.285, 0.302],
    handAxis: [0.857, -0.043, 0.514],
    handDown: [0, -1, 0],
    tip: [-0.06, 0.3, 0.4],
    wristSplitBack: 0.07,
    bwElbow: 0.1,
    bwWrist: 0.05,
    rampLen: 0.1,
    bodyR0: 0.08,
    bodyR1: 0.12,
    sleeveWrist: true,
    maxStretch: 1.45,
    flatten: 1,
    poleHint: [-0.7, -0.3, 0],
    poleHintAmount: 0.6,
    parts: [
      { name: 'W_SleeveL', bind: 'tube' },
      { name: 'W_CuffL', bind: 'W' },
      { name: 'W_BraceL', bind: 'W' },
      { name: 'W_RingL', bind: 'W' },
      { name: 'W_FlipL', bind: 'W' },
    ],
    fingers: [],
  },
  /* fish: small sleeve tube (34 rings), flat fin + rays; holds card 0 (the -x card) in the fin. */
  fish: {
    seat: 'fish',
    S: [-0.16, 0.506, -0.032],
    E: [-0.207, 0.301, 0.117],
    W: [-0.063, 0.384, 0.214],
    P: [-0.0698, 0.4093, 0.21],
    handAxis: [0.546, 0.804, 0.236],
    handDown: [-0.827, 0.562, 0],
    tip: [-0.03, 0.452, 0.23],
    wristSplitBack: 0.05,
    bwElbow: 0.075,
    bwWrist: 0.04,
    rampLen: 0.07,
    bodyR0: 0.05,
    bodyR1: 0.08,
    sleeveWrist: false,
    maxStretch: 1.8,
    flatten: 1,
    poleHint: [-0.7, -0.3, 0],
    poleHintAmount: 0.6,
    parts: [
      { name: 'Q_SleeveL', bind: 'tube' },
      { name: 'Q_FinL', bind: 'W' },
      { name: 'Q_RayL0', bind: 'W' },
      { name: 'Q_RayL1', bind: 'W' },
      { name: 'Q_RayL-1', bind: 'W' },
      // the card held by the -x fin follows the hand
      { name: 'Q_Card0', bind: 'W' },
      { name: 'Q_CardB0', bind: 'W' },
      { name: 'Q_CardG0', bind: 'W' },
    ],
    fingers: [],
  },
  /* tilt: rolled sleeve tube, forearm skin tube with tattoo decal, cuff, paw + fixed thumb and four fingers on the -x arm
   * (measured from public/assets/tilt.glb, see tilt-arm.json). The fingers curl up to 1.35 rad so they can wrap the pistol grip. */
  tilt: {
    seat: 'tilt',
    S: [-0.32, 0.64, 0.0],
    E: [-0.4, 0.47, 0.34],
    W: [-0.24, 0.42, 0.62],
    P: [-0.2147, 0.3756, 0.6935],
    handAxis: [0.06, -0.068, 0.17],
    handDown: [0, -1, 0],
    tip: [-0.18, 0.352, 0.79],
    wristSplitBack: 0.07,
    bwElbow: 0.085,
    bwWrist: 0.05,
    rampLen: 0.09,
    bodyR0: 0.07,
    bodyR1: 0.11,
    sleeveWrist: true,
    maxStretch: 1.25,
    flatten: 1,
    poleHint: [-0.55, 0.9, 0], // elbow rides up and out so it clears the rail (top 0.99 m) when he reaches across it
    poleHintAmount: 0.75,
    maxCurl: 1.35,
    parts: [
      { name: 'T_Sleeve-1', bind: 'tube' },
      { name: 'T_Cuff-1', bind: 'tube' },
      { name: 'T_Arm-1', bind: 'tube' },
      { name: 'T_Ink-1', bind: 'tube' },
      { name: 'T_Paw-1', bind: 'W' },
      { name: 'T_Fing-1_0', bind: 'F0' },
      { name: 'T_Fing-1_1', bind: 'F1' },
      { name: 'T_Fing-1_2', bind: 'F2' },
      { name: 'T_Fing-1_3', bind: 'F3' },
    ],
    fingers: [
      { base: [-0.1686, 0.4028, 0.7061], dir: [0.279, -0.513, 0.811] },
      { base: [-0.1935, 0.4028, 0.7147], dir: [0.279, -0.513, 0.811] },
      { base: [-0.2184, 0.4028, 0.7233], dir: [0.279, -0.513, 0.811] },
      { base: [-0.2433, 0.4028, 0.7318], dir: [0.279, -0.513, 0.811] },
    ],
  },
};

export const FINGER_BONE0 = 4;

/* ------------------------------------------------------------------------------------------------ */
/* tiny vector / rotation helpers (all in-place, no allocation in the per-frame paths)               */
/* ------------------------------------------------------------------------------------------------ */

export type Vec = Float64Array | number[];

const EPS = 1e-9;

function sub(a: Vec, b: Vec, o: Vec): Vec {
  o[0] = a[0] - b[0];
  o[1] = a[1] - b[1];
  o[2] = a[2] - b[2];
  return o;
}
function dot(a: Vec, b: Vec): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}
function len(a: Vec): number {
  return Math.sqrt(dot(a, a));
}
function cross(a: Vec, b: Vec, o: Vec): Vec {
  const x = a[1] * b[2] - a[2] * b[1];
  const y = a[2] * b[0] - a[0] * b[2];
  const z = a[0] * b[1] - a[1] * b[0];
  o[0] = x;
  o[1] = y;
  o[2] = z;
  return o;
}
function norm(a: Vec, o: Vec): Vec {
  const l = len(a);
  const k = l > EPS ? 1 / l : 0;
  o[0] = a[0] * k;
  o[1] = a[1] * k;
  o[2] = a[2] * k;
  return o;
}
function clamp(x: number, a: number, b: number): number {
  return x < a ? a : x > b ? b : x;
}
export function smoothstep(a: number, b: number, x: number): number {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
}

/* 3x3 row-major matrices ------------------------------------------------------------------------- */
function m3mul(a: Vec, b: Vec, o: Vec): Vec {
  const r = M3_TMP;
  for (let i = 0; i < 3; i++)
    for (let j = 0; j < 3; j++) r[i * 3 + j] = a[i * 3] * b[j] + a[i * 3 + 1] * b[3 + j] + a[i * 3 + 2] * b[6 + j];
  for (let i = 0; i < 9; i++) o[i] = r[i];
  return o;
}
const M3_TMP = new Float64Array(9);
function m3mulT(a: Vec, b: Vec, o: Vec): Vec {
  // o = a * b^T
  const r = M3_TMP;
  for (let i = 0; i < 3; i++)
    for (let j = 0; j < 3; j++) r[i * 3 + j] = a[i * 3] * b[j * 3] + a[i * 3 + 1] * b[j * 3 + 1] + a[i * 3 + 2] * b[j * 3 + 2];
  for (let i = 0; i < 9; i++) o[i] = r[i];
  return o;
}
function m3vec(m: Vec, v: Vec, o: Vec): Vec {
  const x = m[0] * v[0] + m[1] * v[1] + m[2] * v[2];
  const y = m[3] * v[0] + m[4] * v[1] + m[5] * v[2];
  const z = m[6] * v[0] + m[7] * v[1] + m[8] * v[2];
  o[0] = x;
  o[1] = y;
  o[2] = z;
  return o;
}
const FR_A = new Float64Array(3);
const FR_N = new Float64Array(3);
const FR_C = new Float64Array(3);
/** orthonormal frame with columns [a, n (orthogonalised), a x n] */
function frame(a: Vec, n: Vec, o: Vec): Vec {
  norm(a, FR_A);
  const k = dot(FR_A, n);
  FR_N[0] = n[0] - FR_A[0] * k;
  FR_N[1] = n[1] - FR_A[1] * k;
  FR_N[2] = n[2] - FR_A[2] * k;
  norm(FR_N, FR_N);
  cross(FR_A, FR_N, FR_C);
  o[0] = FR_A[0]; o[1] = FR_N[0]; o[2] = FR_C[0];
  o[3] = FR_A[1]; o[4] = FR_N[1]; o[5] = FR_C[1];
  o[6] = FR_A[2]; o[7] = FR_N[2]; o[8] = FR_C[2];
  return o;
}
/** rotation taking unit vector a to unit vector b (shortest arc), as matrix */
function arcMat(a: Vec, b: Vec, o: Vec): Vec {
  const c = dot(a, b);
  if (c > 1 - 1e-12) {
    o[0] = 1; o[1] = 0; o[2] = 0; o[3] = 0; o[4] = 1; o[5] = 0; o[6] = 0; o[7] = 0; o[8] = 1;
    return o;
  }
  let vx = a[1] * b[2] - a[2] * b[1];
  let vy = a[2] * b[0] - a[0] * b[2];
  let vz = a[0] * b[1] - a[1] * b[0];
  if (c < -1 + 1e-9) {
    // antiparallel: any perpendicular axis
    if (Math.abs(a[0]) < 0.9) { vx = 0; vy = a[2]; vz = -a[1]; } else { vx = -a[2]; vy = 0; vz = a[0]; }
    const l = Math.sqrt(vx * vx + vy * vy + vz * vz);
    vx /= l; vy /= l; vz /= l;
    // 180 degrees about v: R = 2 v v^T - I
    o[0] = 2 * vx * vx - 1; o[1] = 2 * vx * vy; o[2] = 2 * vx * vz;
    o[3] = 2 * vy * vx; o[4] = 2 * vy * vy - 1; o[5] = 2 * vy * vz;
    o[6] = 2 * vz * vx; o[7] = 2 * vz * vy; o[8] = 2 * vz * vz - 1;
    return o;
  }
  const k = 1 / (1 + c);
  o[0] = c + vx * vx * k; o[1] = vx * vy * k - vz; o[2] = vx * vz * k + vy;
  o[3] = vy * vx * k + vz; o[4] = c + vy * vy * k; o[5] = vy * vz * k - vx;
  o[6] = vz * vx * k - vy; o[7] = vz * vy * k + vx; o[8] = c + vz * vz * k;
  return o;
}

/* quaternions [x,y,z,w] -------------------------------------------------------------------------- */
export function m3ToQuat(m: Vec, q: Vec): Vec {
  const tr = m[0] + m[4] + m[8];
  let x: number, y: number, z: number, w: number;
  if (tr > 0) {
    const s = Math.sqrt(tr + 1) * 2;
    w = 0.25 * s;
    x = (m[7] - m[5]) / s;
    y = (m[2] - m[6]) / s;
    z = (m[3] - m[1]) / s;
  } else if (m[0] > m[4] && m[0] > m[8]) {
    const s = Math.sqrt(1 + m[0] - m[4] - m[8]) * 2;
    w = (m[7] - m[5]) / s;
    x = 0.25 * s;
    y = (m[1] + m[3]) / s;
    z = (m[2] + m[6]) / s;
  } else if (m[4] > m[8]) {
    const s = Math.sqrt(1 + m[4] - m[0] - m[8]) * 2;
    w = (m[2] - m[6]) / s;
    x = (m[1] + m[3]) / s;
    y = 0.25 * s;
    z = (m[5] + m[7]) / s;
  } else {
    const s = Math.sqrt(1 + m[8] - m[0] - m[4]) * 2;
    w = (m[3] - m[1]) / s;
    x = (m[2] + m[6]) / s;
    y = (m[5] + m[7]) / s;
    z = 0.25 * s;
  }
  const l = Math.sqrt(x * x + y * y + z * z + w * w);
  q[0] = x / l; q[1] = y / l; q[2] = z / l; q[3] = w / l;
  return q;
}
export function quatToM3(q: Vec, m: Vec): Vec {
  const x = q[0], y = q[1], z = q[2], w = q[3];
  m[0] = 1 - 2 * (y * y + z * z); m[1] = 2 * (x * y - z * w); m[2] = 2 * (x * z + y * w);
  m[3] = 2 * (x * y + z * w); m[4] = 1 - 2 * (x * x + z * z); m[5] = 2 * (y * z - x * w);
  m[6] = 2 * (x * z - y * w); m[7] = 2 * (y * z + x * w); m[8] = 1 - 2 * (x * x + y * y);
  return m;
}
function qmul(a: Vec, b: Vec, o: Vec): Vec {
  const ax = a[0], ay = a[1], az = a[2], aw = a[3];
  const bx = b[0], by = b[1], bz = b[2], bw = b[3];
  o[0] = aw * bx + ax * bw + ay * bz - az * by;
  o[1] = aw * by - ax * bz + ay * bw + az * bx;
  o[2] = aw * bz + ax * by - ay * bx + az * bw;
  o[3] = aw * bw - ax * bx - ay * by - az * bz;
  return o;
}
function qconj(a: Vec, o: Vec): Vec {
  o[0] = -a[0]; o[1] = -a[1]; o[2] = -a[2]; o[3] = a[3];
  return o;
}
/** slerp from identity to q by t (shortest path) */
function qslerpId(q: Vec, t: number, o: Vec): Vec {
  let w = q[3], x = q[0], y = q[1], z = q[2];
  if (w < 0) { w = -w; x = -x; y = -y; z = -z; }
  const sinHalf = Math.sqrt(x * x + y * y + z * z);
  if (sinHalf < 1e-9) {
    o[0] = 0; o[1] = 0; o[2] = 0; o[3] = 1;
    return o;
  }
  const ang = 2 * Math.atan2(sinHalf, w) * t;
  const s = Math.sin(ang / 2) / sinHalf;
  o[0] = x * s; o[1] = y * s; o[2] = z * s; o[3] = Math.cos(ang / 2);
  return o;
}
/** slerp a -> b */
function qslerp(a: Vec, b: Vec, t: number, o: Vec): Vec {
  let cosv = a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3];
  let bx = b[0], by = b[1], bz = b[2], bw = b[3];
  if (cosv < 0) { cosv = -cosv; bx = -bx; by = -by; bz = -bz; bw = -bw; }
  let s0: number, s1: number;
  if (cosv > 0.9995) {
    s0 = 1 - t; s1 = t;
  } else {
    const th = Math.acos(cosv);
    const sn = Math.sin(th);
    s0 = Math.sin((1 - t) * th) / sn;
    s1 = Math.sin(t * th) / sn;
  }
  o[0] = a[0] * s0 + bx * s1; o[1] = a[1] * s0 + by * s1; o[2] = a[2] * s0 + bz * s1; o[3] = a[3] * s0 + bw * s1;
  const l = Math.sqrt(o[0] * o[0] + o[1] * o[1] + o[2] * o[2] + o[3] * o[3]);
  o[0] /= l; o[1] /= l; o[2] /= l; o[3] /= l;
  return o;
}

/* ------------------------------------------------------------------------------------------------ */
/* skin weights                                                                                      */
/* ------------------------------------------------------------------------------------------------ */

function distPointSeg(px: number, py: number, pz: number, a: Vec, b: Vec): number {
  const abx = b[0] - a[0], aby = b[1] - a[1], abz = b[2] - a[2];
  const apx = px - a[0], apy = py - a[1], apz = pz - a[2];
  const l2 = abx * abx + aby * aby + abz * abz;
  let t = l2 > 0 ? (apx * abx + apy * aby + apz * abz) / l2 : 0;
  t = clamp(t, 0, 1);
  const dx = apx - abx * t, dy = apy - aby * t, dz = apz - abz * t;
  return Math.sqrt(dx * dx + dy * dy + dz * dz);
}

/**
 * Computes skinIndex (4 per vertex, Uint16) and skinWeight (4 per vertex, Float32) for one mesh of the arm.
 * `pos` are model-space xyz triples. Returns the number of vertices that are influenced by a non-root bone.
 *
 * Weighting (tube / body): arm membership m (1 for a tube, 1 - smoothstep(r0,r1,distance to the arm capsule
 * polyline S-E-W-tip) for a body mesh) is multiplied by a shoulder ramp smoothstep(0, rampLen, dot(v-S,u1)), so the
 * sleeve start and the jacket near the shoulder stay on the root bone and nothing tears. The arm part is then split
 * between shoulder / elbow / wrist bones with smoothstep blends across planes through E (normal = bisector of the two
 * segments) and through the wrist split point (normal = forearm axis).
 */
export function computeSkinWeights(
  def: ArmDef,
  pos: ArrayLike<number>,
  bind: BindKind,
  outIndex: Uint16Array,
  outWeight: Float32Array,
): number {
  const n = Math.floor(pos.length / 3);
  let moved = 0;
  const rigidBone = bindToBone(bind);
  if (rigidBone >= 0) {
    for (let i = 0; i < n; i++) {
      outIndex[i * 4] = rigidBone; outIndex[i * 4 + 1] = 0; outIndex[i * 4 + 2] = 0; outIndex[i * 4 + 3] = 0;
      outWeight[i * 4] = 1; outWeight[i * 4 + 1] = 0; outWeight[i * 4 + 2] = 0; outWeight[i * 4 + 3] = 0;
    }
    return n;
  }
  const g = geom(def);
  const S = def.S, E = def.E, W = def.W;
  for (let i = 0; i < n; i++) {
    const x = pos[i * 3], y = pos[i * 3 + 1], z = pos[i * 3 + 2];
    let m = 1;
    if (bind === 'body') {
      const d = Math.min(distPointSeg(x, y, z, S, E), distPointSeg(x, y, z, E, W), distPointSeg(x, y, z, W, def.tip));
      m = 1 - smoothstep(def.bodyR0, def.bodyR1, d);
    }
    // shoulder ramp
    const sS = (x - S[0]) * g.u1[0] + (y - S[1]) * g.u1[1] + (z - S[2]) * g.u1[2];
    m *= smoothstep(0, def.rampLen, sS);
    // elbow / wrist splits
    const sE = (x - E[0]) * g.nE[0] + (y - E[1]) * g.nE[1] + (z - E[2]) * g.nE[2];
    const wE = smoothstep(-def.bwElbow, def.bwElbow, sE);
    const sW = (x - g.Wsplit[0]) * g.u2[0] + (y - g.Wsplit[1]) * g.u2[1] + (z - g.Wsplit[2]) * g.u2[2];
    const wW = def.sleeveWrist || bind !== 'tube' ? smoothstep(-def.bwWrist, def.bwWrist, sW) : 0;
    const bS = m * (1 - wE);
    const bE = m * wE * (1 - wW);
    const bW = m * wE * wW;
    const bR = 1 - m;
    outIndex[i * 4] = 0; outIndex[i * 4 + 1] = 1; outIndex[i * 4 + 2] = 2; outIndex[i * 4 + 3] = 3;
    outWeight[i * 4] = bR; outWeight[i * 4 + 1] = bS; outWeight[i * 4 + 2] = bE; outWeight[i * 4 + 3] = bW;
    if (m > 1e-4) moved++;
  }
  return moved;
}

export function bindToBone(b: BindKind): number {
  switch (b) {
    case 'S': return 1;
    case 'E': return 2;
    case 'W': return 3;
    case 'F0': return FINGER_BONE0;
    case 'F1': return FINGER_BONE0 + 1;
    case 'F2': return FINGER_BONE0 + 2;
    case 'F3': return FINGER_BONE0 + 3;
    default: return -1;
  }
}

interface Geom {
  L1: number;
  L2: number;
  u1: Float64Array;
  u2: Float64Array;
  n0: Float64Array; // rest bend normal u1 x u2
  nE: Float64Array; // elbow blend plane normal
  Wsplit: Float64Array;
  dir0: Float64Array; // rest chord S->W
  pole0: Float64Array; // rest elbow swivel (unit, perpendicular to chord)
  h0: Float64Array; // P - W
  F0: Float64Array; // rest hand frame (3x3)
  F1u1: Float64Array; // frame(u1,n0)
  F2u2: Float64Array; // frame(u2,n0)
}
const geomCache = new WeakMap<ArmDef, Geom>();
export function geom(def: ArmDef): Geom {
  let g = geomCache.get(def);
  if (g) return g;
  const t = new Float64Array(3);
  const u1 = new Float64Array(3), u2 = new Float64Array(3);
  sub(def.E, def.S, t); const L1 = len(t); norm(t, u1);
  sub(def.W, def.E, t); const L2 = len(t); norm(t, u2);
  const n0 = new Float64Array(3); cross(u1, u2, n0); norm(n0, n0);
  const nE = new Float64Array(3);
  nE[0] = u1[0] + u2[0]; nE[1] = u1[1] + u2[1]; nE[2] = u1[2] + u2[2]; norm(nE, nE);
  const Wsplit = new Float64Array(3);
  for (let i = 0; i < 3; i++) Wsplit[i] = def.W[i] - u2[i] * def.wristSplitBack;
  const dir0 = new Float64Array(3);
  sub(def.W, def.S, t); norm(t, dir0);
  const es = new Float64Array(3); sub(def.E, def.S, es);
  const k = dot(es, dir0);
  const pole0 = new Float64Array(3);
  pole0[0] = es[0] - dir0[0] * k; pole0[1] = es[1] - dir0[1] * k; pole0[2] = es[2] - dir0[2] * k;
  norm(pole0, pole0);
  const h0 = new Float64Array(3); sub(def.P, def.W, h0);
  const F0 = new Float64Array(9); frame(def.handAxis, def.handDown, F0);
  const F1u1 = new Float64Array(9); frame(u1, n0, F1u1);
  const F2u2 = new Float64Array(9); frame(u2, n0, F2u2);
  g = { L1, L2, u1, u2, n0, nE, Wsplit, dir0, pole0, h0, F0, F1u1, F2u2 };
  geomCache.set(def, g);
  return g;
}

/* ------------------------------------------------------------------------------------------------ */
/* IK + FK                                                                                           */
/* ------------------------------------------------------------------------------------------------ */

/** Number of bones in the skeleton for a definition (root + 3 arm bones + fingers). */
export function boneCount(def: ArmDef): number {
  return 4 + def.fingers.length;
}

/** Bind (rest) matrix of bone i, column-major, translation to its pivot only (rest orientation = identity). */
export function bindPivot(def: ArmDef, bone: number): V3 {
  if (bone === 0) return [0, 0, 0];
  if (bone === 1) return def.S;
  if (bone === 2) return def.E;
  if (bone === 3) return def.W;
  return def.fingers[bone - FINGER_BONE0].base;
}

export class ArmSolver {
  readonly def: ArmDef;
  /** per-bone 4x4 column-major matrices (bone.matrix) for the current pose */
  readonly mats: Float64Array[];
  /** results of the last solve (model space) */
  readonly palm = new Float64Array(3);
  readonly elbow = new Float64Array(3);
  readonly wrist = new Float64Array(3);
  readonly shoulder = new Float64Array(3);
  readonly restPalm = new Float64Array(3);
  /** stretch factor applied by the last solve (1 = natural) */
  stretch = 1;
  /** true when the last target was beyond reach and clamped */
  clamped = false;
  /** true while the last solve produced a (partly) blended-in IK pose */
  active = false;
  /**
   * Optional explicit hand orientation (used by the tilt monster to aim a pistol). When `aimActive` the hand axis
   * (wrist -> fingertips) points along `aim` (unit vector, model space) and the palm side is rolled `aimRoll` radians
   * from straight down about that axis (+90 deg = palm faces the model's +x side, thumb up for the right hand),
   * instead of the levelled hand. The hand is then fully oriented (flatten = 1).
   */
  aimActive = false;
  readonly aim = new Float64Array([0, 0, 1]);
  aimRoll = 0;
  /** the world's "down" in model space (differs from (0,-1,0) while the body leans); the roll is measured from it */
  readonly aimDown = new Float64Array([0, -1, 0]);
  private aimN = new Float64Array(3);
  /** comfortable max shoulder->palm distance, natural and with full stretch */
  readonly naturalReach: number;
  readonly reach: number;
  private g: Geom;
  // scratch
  private t0 = new Float64Array(3);
  private t1 = new Float64Array(3);
  private t2 = new Float64Array(3);
  private t3 = new Float64Array(3);
  private m0 = new Float64Array(9);
  private m1 = new Float64Array(9);
  private m2 = new Float64Array(9);
  private m3 = new Float64Array(9);
  private q1 = new Float64Array(4);
  private q2 = new Float64Array(4);
  private q3 = new Float64Array(4);
  private q2l = new Float64Array(4);
  private q3l = new Float64Array(4);
  private qa = new Float64Array(4);
  private qb = new Float64Array(4);
  private R1 = new Float64Array(9);
  private R2 = new Float64Array(9);
  private R3 = new Float64Array(9);
  private Rh = new Float64Array(9);
  private qh = new Float64Array(4);
  private e1 = new Float64Array(3);
  private u1n = new Float64Array(3);
  private u2n = new Float64Array(3);
  private n1 = new Float64Array(3);
  private Wt = new Float64Array(3);
  private a1 = new Float64Array(3);
  private down = new Float64Array([0, -1, 0]);
  private off = new Float64Array(3);
  private F1 = new Float64Array(9);

  constructor(def: ArmDef) {
    this.def = def;
    this.g = geom(def);
    this.mats = [];
    for (let i = 0; i < boneCount(def); i++) {
      const m = new Float64Array(16);
      this.mats.push(m);
    }
    for (let i = 0; i < 3; i++) {
      this.shoulder[i] = def.S[i];
      this.restPalm[i] = def.P[i];
    }
    const t = new Float64Array(3);
    sub(def.P, def.S, t);
    this.naturalReach = 0.98 * (this.g.L1 + this.g.L2) + len(this.g.h0);
    this.reach = 0.98 * (this.g.L1 + this.g.L2) * def.maxStretch + len(this.g.h0);
    this.setRest();
  }

  /** rest pose (all matrices = pivot translation) */
  setRest(): void {
    const def = this.def;
    for (let b = 0; b < this.mats.length; b++) {
      const m = this.mats[b];
      m.fill(0);
      m[0] = m[5] = m[10] = m[15] = 1;
      const p = bindPivot(def, b);
      m[12] = p[0]; m[13] = p[1]; m[14] = p[2];
    }
    for (let i = 0; i < 3; i++) {
      this.palm[i] = def.P[i];
      this.elbow[i] = def.E[i];
      this.wrist[i] = def.W[i];
    }
    this.stretch = 1;
    this.clamped = false;
    this.active = false;
  }

  /**
   * Solve the arm so that the palm contact point reaches `target` (model space, x,y,z) and blend with the rest pose
   * by `weight` (0..1). `shoulderOffset` shifts the whole arm (not used for lean: the lead moves the model).
   * `grip` 0..1 curls the finger bones.
   */
  solve(tx: number, ty: number, tz: number, weight: number, grip: number): void {
    const def = this.def, g = this.g;
    const w = clamp(weight, 0, 1);
    if (w <= 1e-5) {
      this.setRest();
      this.writeFingers(grip, null);
      return;
    }
    const S = def.S;
    const T = this.t3; T[0] = tx; T[1] = ty; T[2] = tz;
    const flat = this.aimActive ? 1 : def.flatten;

    // initial hand yaw: direction shoulder -> target (horizontal)
    this.horizDir(T[0] - S[0], T[2] - S[2], this.a1);
    // initial hand world rotation guess: levelled hand (or the explicit aim)
    this.orientHand(this.a1, this.Rh);
    m3ToQuat(this.Rh, this.qh);
    // pass loop: refine the wrist target and the yaw from the elbow position
    this.q2[0] = 0; this.q2[1] = 0; this.q2[2] = 0; this.q2[3] = 1;
    for (let pass = 0; pass < 3; pass++) {
      // hand world rotation q3 = slerp(forearm rotation (rigid), levelled hand, flatten)
      qslerp(this.q2, this.qh, flat, this.q3);
      quatToM3(this.q3, this.R3);
      m3vec(this.R3, g.h0, this.off); // wrist -> palm
      this.Wt[0] = T[0] - this.off[0]; this.Wt[1] = T[1] - this.off[1]; this.Wt[2] = T[2] - this.off[2];
      this.ik(this.Wt);
      if (pass < 2) {
        // update hand yaw from elbow -> target (q3 of the last pass is kept so that Wt and q3 stay consistent)
        this.horizDir(T[0] - this.e1[0], T[2] - this.e1[2], this.a1);
        this.orientHand(this.a1, this.Rh);
        m3ToQuat(this.Rh, this.qh);
      }
    }
    // local rotations (q3 is the hand rotation that produced the final wrist target)
    qconj(this.q1, this.qa);
    qmul(this.qa, this.q2, this.q2l); // q1^-1 q2
    qconj(this.q2, this.qa);
    qmul(this.qa, this.q3, this.q3l); // q2^-1 q3

    this.forward(w, grip);
  }

  /** two-bone IK for the wrist target `Wt`; sets q1, q2 (world rotations), e1 (elbow), stretch */
  private ik(Wt: Vec): void {
    const def = this.def, g = this.g, S = def.S;
    const d0v = this.t0;
    sub(Wt, S, d0v);
    const d = len(d0v);
    const dir = this.t1;
    if (d > EPS) norm(d0v, dir); else { dir[0] = g.dir0[0]; dir[1] = g.dir0[1]; dir[2] = g.dir0[2]; }
    const total = g.L1 + g.L2;
    const s = clamp(d / (0.98 * total), 1, def.maxStretch);
    this.stretch = s;
    const L1s = g.L1 * s, L2s = g.L2 * s;
    const dmax = 0.98 * (L1s + L2s);
    const dmin = 1.02 * Math.abs(L1s - L2s) + 0.02;
    const dd = clamp(d, dmin, dmax);
    this.clamped = d > dmax + 1e-6;
    const a = (L1s * L1s - L2s * L2s + dd * dd) / (2 * dd);
    const h = Math.sqrt(Math.max(L1s * L1s - a * a, 0));
    // pole: rest swivel carried by the shortest arc chord0 -> chord, mixed with the hint
    arcMat(g.dir0, dir, this.m0);
    const p = this.t2;
    m3vec(this.m0, g.pole0, p);
    // make perpendicular to dir
    let k = dot(p, dir);
    p[0] -= dir[0] * k; p[1] -= dir[1] * k; p[2] -= dir[2] * k;
    norm(p, p);
    const hint = this.off; // reuse scratch (off is recomputed each pass before use)
    k = dot(def.poleHint, dir);
    hint[0] = def.poleHint[0] - dir[0] * k; hint[1] = def.poleHint[1] - dir[1] * k; hint[2] = def.poleHint[2] - dir[2] * k;
    norm(hint, hint);
    const ha = def.poleHintAmount;
    p[0] = p[0] * (1 - ha) + hint[0] * ha; p[1] = p[1] * (1 - ha) + hint[1] * ha; p[2] = p[2] * (1 - ha) + hint[2] * ha;
    norm(p, p);
    const e = this.e1;
    e[0] = S[0] + dir[0] * a + p[0] * h;
    e[1] = S[1] + dir[1] * a + p[1] * h;
    e[2] = S[2] + dir[2] * a + p[2] * h;
    // new bone directions
    const u1n = this.u1n, u2n = this.u2n;
    sub(e, S, u1n); norm(u1n, u1n);
    const wp = this.t0; // wrist after clamping
    wp[0] = S[0] + dir[0] * dd; wp[1] = S[1] + dir[1] * dd; wp[2] = S[2] + dir[2] * dd;
    sub(wp, e, u2n); norm(u2n, u2n);
    cross(u1n, u2n, this.n1); norm(this.n1, this.n1);
    // q1 = frame(u1n,n1) frame(u1,n0)^T ; q2 = frame(u2n,n1) frame(u2,n0)^T
    frame(u1n, this.n1, this.m1);
    m3mulT(this.m1, g.F1u1, this.m2);
    m3ToQuat(this.m2, this.q1);
    frame(u2n, this.n1, this.m1);
    m3mulT(this.m1, g.F2u2, this.m2);
    m3ToQuat(this.m2, this.q2);
  }

  private horizDir(dx: number, dz: number, out: Vec): void {
    const l = Math.sqrt(dx * dx + dz * dz);
    if (l < 0.03) {
      // target (nearly) above the shoulder: keep the rest hand yaw
      const ax = this.def.handAxis[0], az = this.def.handAxis[2];
      const la = Math.sqrt(ax * ax + az * az) || 1;
      out[0] = ax / la; out[1] = 0; out[2] = az / la;
      return;
    }
    out[0] = dx / l; out[1] = 0; out[2] = dz / l;
  }

  /** hand rotation for the current mode: explicit aim + roll, or the levelled hand along the horizontal direction `a1` */
  private orientHand(a1: Vec, out: Vec): void {
    if (!this.aimActive) {
      this.levelHand(a1, out);
      return;
    }
    const a = this.aim, n = this.aimN;
    // palm side = down rotated about the axis by the roll: down*cos + (a x down)*sin
    const c = Math.cos(this.aimRoll), s = Math.sin(this.aimRoll);
    const dn = this.aimDown;
    cross(a, dn, n);
    n[0] = dn[0] * c + n[0] * s;
    n[1] = dn[1] * c + n[1] * s;
    n[2] = dn[2] * c + n[2] * s;
    if (len(n) < 1e-6) { n[0] = 0; n[1] = 0; n[2] = 1; } // aim straight up/down: any perpendicular
    frame(a, n, this.F1);
    m3mulT(this.F1, this.g.F0, out);
  }

  /** rotation taking the rest hand frame to the levelled frame (axis = a1 horizontal, palm down) */
  private levelHand(a1: Vec, out: Vec): void {
    frame(a1, this.down, this.F1);
    m3mulT(this.F1, this.g.F0, out);
  }

  /** forward kinematics with blend weight w, fills mats */
  private forward(w: number, grip: number): void {
    const def = this.def, g = this.g, S = def.S;
    const s = 1 + (this.stretch - 1) * w;
    qslerpId(this.q1, w, this.qa); quatToM3(this.qa, this.R1);
    qslerpId(this.q2l, w, this.qb); // local elbow
    qmul(this.qa, this.qb, this.q2); // world elbow (reuse q2 storage as blended)
    quatToM3(this.q2, this.R2);
    qslerpId(this.q3l, w, this.qb);
    qmul(this.q2, this.qb, this.q3);
    quatToM3(this.q3, this.R3);
    // elbow position
    const u1 = g.u1, u2 = g.u2;
    const t = this.t0;
    m3vec(this.R1, u1, t);
    const E = this.elbow;
    E[0] = S[0] + t[0] * g.L1 * s; E[1] = S[1] + t[1] * g.L1 * s; E[2] = S[2] + t[2] * g.L1 * s;
    m3vec(this.R2, u2, t);
    const Wp = this.wrist;
    Wp[0] = E[0] + t[0] * g.L2 * s; Wp[1] = E[1] + t[1] * g.L2 * s; Wp[2] = E[2] + t[2] * g.L2 * s;
    m3vec(this.R3, g.h0, t);
    this.palm[0] = Wp[0] + t[0]; this.palm[1] = Wp[1] + t[1]; this.palm[2] = Wp[2] + t[2];
    // matrices
    // shoulder: T(S) R1 A(u1,s)
    this.writeStretch(this.mats[1], this.R1, u1, s, S[0], S[1], S[2]);
    this.writeStretch(this.mats[2], this.R2, u2, s, E[0], E[1], E[2]);
    this.writeStretch(this.mats[3], this.R3, null, 1, Wp[0], Wp[1], Wp[2]);
    this.writeFingers(grip, this.R3);
    this.active = true;
  }

  /** re-evaluate only the finger bone matrices for a new grip amount (0..1) */
  setGrip(grip: number): void {
    this.writeFingers(grip, this.active ? this.R3 : null);
  }

  private writeStretch(m: Float64Array, R: Vec, u: Vec | null, s: number, tx: number, ty: number, tz: number): void {
    // M3 = R * (I + (s-1) u u^T)
    const A = this.m3;
    if (u && s !== 1) {
      const k = s - 1;
      A[0] = 1 + k * u[0] * u[0]; A[1] = k * u[0] * u[1]; A[2] = k * u[0] * u[2];
      A[3] = k * u[1] * u[0]; A[4] = 1 + k * u[1] * u[1]; A[5] = k * u[1] * u[2];
      A[6] = k * u[2] * u[0]; A[7] = k * u[2] * u[1]; A[8] = 1 + k * u[2] * u[2];
      m3mul(R, A, this.m0);
    } else {
      for (let i = 0; i < 9; i++) this.m0[i] = R[i];
    }
    const B = this.m0;
    m[0] = B[0]; m[1] = B[3]; m[2] = B[6]; m[3] = 0;
    m[4] = B[1]; m[5] = B[4]; m[6] = B[7]; m[7] = 0;
    m[8] = B[2]; m[9] = B[5]; m[10] = B[8]; m[11] = 0;
    m[12] = tx; m[13] = ty; m[14] = tz; m[15] = 1;
  }

  /**
   * Finger bone matrices: M_f = T(W') R3 T(base - W) Rcurl. When `R3` is null the hand is at rest
   * (hand rotation identity, wrist at W).
   */
  writeFingers(grip: number, R3: Vec | null): void {
    const def = this.def;
    const nf = def.fingers.length;
    if (nf === 0) return;
    const ang = clamp(grip, 0, 1) * (def.maxCurl ?? 0.85); // radians of curl at full grip (the default keeps the fingertips out of the felt)
    const c = Math.cos(ang), sn = Math.sin(ang);
    const Wp = R3 ? this.wrist : def.W;
    const Rh = this.m1;
    if (R3) for (let i = 0; i < 9; i++) Rh[i] = R3[i];
    else { Rh.fill(0); Rh[0] = Rh[4] = Rh[8] = 1; }
    const ax = this.t0, rc = this.m2, rr = this.m3, d = this.t1, up = this.t2;
    for (let f = 0; f < nf; f++) {
      const fd = def.fingers[f];
      // curl axis = dir x down (rotating dir toward down)
      norm(fd.dir, d);
      up[0] = 0; up[1] = -1; up[2] = 0;
      cross(d, up, ax); norm(ax, ax);
      // Rodrigues
      const x = ax[0], y = ax[1], z = ax[2], oc = 1 - c;
      rc[0] = c + x * x * oc; rc[1] = x * y * oc - z * sn; rc[2] = x * z * oc + y * sn;
      rc[3] = y * x * oc + z * sn; rc[4] = c + y * y * oc; rc[5] = y * z * oc - x * sn;
      rc[6] = z * x * oc - y * sn; rc[7] = z * y * oc + x * sn; rc[8] = c + z * z * oc;
      m3mul(Rh, rc, rr);
      // translation: W' + R3 (base - W)
      const bx = fd.base[0] - def.W[0], by = fd.base[1] - def.W[1], bz = fd.base[2] - def.W[2];
      const tx = Wp[0] + Rh[0] * bx + Rh[1] * by + Rh[2] * bz;
      const ty = Wp[1] + Rh[3] * bx + Rh[4] * by + Rh[5] * bz;
      const tz = Wp[2] + Rh[6] * bx + Rh[7] * by + Rh[8] * bz;
      const m = this.mats[FINGER_BONE0 + f];
      m[0] = rr[0]; m[1] = rr[3]; m[2] = rr[6]; m[3] = 0;
      m[4] = rr[1]; m[5] = rr[4]; m[6] = rr[7]; m[7] = 0;
      m[8] = rr[2]; m[9] = rr[5]; m[10] = rr[8]; m[11] = 0;
      m[12] = tx; m[13] = ty; m[14] = tz; m[15] = 1;
    }
  }
}

/** linear blend skinning of one vertex with the bone matrices (bone matrix * inverse-bind(pivot translation)). */
export function skinVertex(
  def: ArmDef,
  mats: Float64Array[],
  idx: ArrayLike<number>,
  wts: ArrayLike<number>,
  vi: number,
  x: number,
  y: number,
  z: number,
  out: Vec,
): Vec {
  let ox = 0, oy = 0, oz = 0;
  for (let k = 0; k < 4; k++) {
    const w = wts[vi * 4 + k];
    if (w <= 0) continue;
    const b = idx[vi * 4 + k];
    const m = mats[b];
    const p = bindPivot(def, b);
    const lx = x - p[0], ly = y - p[1], lz = z - p[2];
    ox += w * (m[0] * lx + m[4] * ly + m[8] * lz + m[12]);
    oy += w * (m[1] * lx + m[5] * ly + m[9] * lz + m[13]);
    oz += w * (m[2] * lx + m[6] * ly + m[10] * lz + m[14]);
  }
  out[0] = ox; out[1] = oy; out[2] = oz;
  return out;
}
