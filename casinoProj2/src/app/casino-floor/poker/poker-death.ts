import * as THREE from 'three';
import { KILL_TIMELINE, SeatId } from './poker-types';
import type { ArmRig } from './poker-arms';

/**
 * Death animations of the poker table.
 *
 * Every character that can be shot (Old Pug, Fox, Little Fish, All-In Allan, and the human whose eyes are the camera) has a data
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
 * All-In Allan is a glTF of separately pivoted rigid nodes (A_Body / A_Head / A_ArmR / A_ArmL): setModel() finds them (RigidSpec)
 * and the clips drive his arms about their shoulders (channels np/ns/fp/fs), his belly (bj) and, as for everybody, his head and
 * the whole group; his floor lift is measured on the real vertices (lowestY), so he lies exactly on the carpet.
 *
 * Tournament addition: BUST-OUT exits. When an AI loses its last chips (event `eliminated(..., 'bust')`) the scene calls
 * DeathSystem.bust(seat): a short dejected reaction (pug: sighs and holds his face in his paw, shakes his head; fox: shrugs
 * twice; fish: bulges his eyes and falls apart sobbing; Allan: "WHY?!" to the heavens, slumps, "I'm OUT!"; the Tilt Monster: slams the table twice in a rage), then the
 * character swivels away on his chair and shrinks to nothing on the seat (nothing can clip: it only gets smaller). The chair
 * stays. reviveAll() brings everybody back for the next tournament.
 *
 * Nothing allocates per frame. Driven by DeathSystem.update(dt) from the scene's own clock.
 */

const REACT_S = (KILL_TIMELINE.fire - KILL_TIMELINE.aim) / 1000;
/** Length of the fall clips (fire .. down). */
export const FALL_S = (KILL_TIMELINE.down - KILL_TIMELINE.fire) / 1000;

/** Length of the bust-out exit (reaction, swivel away, shrink). The game leaves ~2.2 s before the next hand. */
export const BUST_S = 2.4;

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
  'spin', // bust-out: the chair and its rider swivel together about the chair's axis (rad)
  'sc', // bust-out: uniform scale of the rider (1 = normal, 0 = gone)
  // limp limbs (only characters with hinged limbs, see SeatDeath.setLimbs; the fox):
  'lg', // legs swing about the hip (rad): < 0 knees up towards the chest, > 0 legs stretch out / feet down
  'lk', // the knees fall over to one side (rad, mirrored with `side`)
  'ra', // the free arm swings about the shoulder (rad): > 0 from reaching forward to hanging down along the body
  'rb', // the free arm swings out sideways (rad)
  'la', // the IK arm goes limp: 0..1 weight of a target beside the hip on the carpet
  'tl', // the tail twists about its own length (rad) so its curl lies flat on the carpet instead of sticking up
  // rigid arm nodes (only characters with a RigidSpec, see SeatDeath.setModel; All-In Allan). "Near" = the arm on the side he
  // falls to (`side`), "far" = the other one, so the clip mirrors with `side` like the lateral body channels. Arm orientation =
  // rest * Rz(out * s) * Rx(p) about the shoulder pivot, out = +1 for the arm on the model's +x side, -1 for the -x one:
  // p < 0 raises the arm (about -1.95 = straight up), p > 0 lowers it; with the arm straight up, s < 0 swings it outwards
  // through the shoulder's side plane (-pi/2 = straight out sideways, about -2.6 = hanging down beside the belly).
  'np', 'ns', // near arm: pitch, swing
  'fp', 'fs', // far arm: pitch, swing
  'bj', // belly jiggle: the body node bulges forward / sideways (+) or flattens (-) for a moment (scale z: 1 + bj, x: 1 + 0.4 bj)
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
  d[IDX.sc] = 1;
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

/**
 * The Fox: arms up and leaning back, is hit in the chest (the bullet comes out of his back in a spray of blood), his
 * chair tips over backwards with him, his legs kick up and his arms fly out; the chair back slaps the carpet, he slides
 * off it sideways and goes limp: lying on his back, knees fallen over to one side, arms flopped beside him, head rolled away.
 */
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
      // the hit: the chest is punched back, the head snaps back, the legs jerk up, the free arm is flung out
      { t: 0.06, e: E_IMP, rx: -0.42, hx: -0.85, by: 0.014, bz: -0.035, arm: 0.75, trem: 0, look: 0.6, lg: -0.28, ra: -0.25, rb: 0.55 },
      { t: 0.3, e: E_DEC, rx: -0.2, hx: -0.45, th: 0.07, bz: -0.012, by: 0, arm: 0.35, armw: 0.6, look: 0.1, cdz: -0.01, lg: -0.1, ra: 0.1, rb: 0.7 },
      // the chair tips over backwards with him: his weight takes it down, the legs swing up, the arms float out
      { t: 0.68, e: E_ACC, th: 0.48, rx: -0.12, hx: -0.4, armw: 0.15, cdz: -0.05, lg: -0.32, ra: -0.15, rb: 1.0, hz: 0.1 },
      { t: 0.98, e: E_ACC, th: 1.08, rx: -0.04, hx: -0.32, armw: 0, cdz: -0.09, lg: -0.42, ra: -0.3, rb: 1.15, la: 0.4 },
      { t: 1.2, e: E_ACC, th: 1.55, hx: -0.22, cdz: -0.12, lg: -0.45 },
      // the chair back slaps the carpet: everything that was in the air keeps going and slams down, then bounces
      { t: 1.27, e: E_DEC, th: 1.48, hx: 0.05, lg: -0.1, ra: 1.05, rb: 1.2, la: 1, hz: 0.18 },
      { t: 1.35, e: E_ACC, th: 1.555, hx: -0.15, lg: 0.05, la: 1, ra: 1.3, rb: 1.05 },
      { t: 1.42, e: E_DEC, th: 1.525, hx: -0.06, lg: -0.05 },
      { t: 1.5, e: E_ACC, th: 1.555, hx: -0.1, lg: 0.12 },
      // limp: he slides off the tipped chair sideways onto the carpet, a little roll that settles back
      { t: 1.82, e: E_IO, ccx: -0.12, bx: 0.22, rz: 0.34, ry: 0.12, hy: 0.28, hx: 0.05, lg: 0.4, lk: 0.15, ra: 1.3, rb: 1.0, tl: 0.5 },
      { t: 2.1, e: E_ACC, ccx: -0.34, cry: -0.35, bx: 0.47, bz: -0.04, rz: 0.2, ry: 0.24, hx: 0.22, hy: 0.62, hz: 0.12, lift: 1, lg: 0.9, lk: 0.4, ra: 1.35, rb: 0.85, tl: 1.35 },
      // the body lands: the feet thump down, the knees fall over, the arm flops, one small rebound and it is still
      { t: 2.22, e: E_DEC, by: 0.012, rz: 0.13, lg: 1.05, lk: 0.6, ra: 1.42, rb: 0.95, hy: 0.7, tl: 1.5 },
      { t: 2.36, e: E_ACC, by: 0, rz: 0.16, lg: 1.0, lk: 0.54, ra: 1.4, rb: 0.9, hy: 0.66, tl: 1.45 },
      { t: 2.5, e: E_DEC, lk: 0.56, hy: 0.68 },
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

/** Allan's arms: straight up in a V (surrender), and the lying pose values; see the channel notes (np/ns, fp/fs). */
const AL_UP = -1.95;
const AL_V = -0.92; // wide enough that the puffy sleeves clear his (big) head

/**
 * All-In Allan: throws his hands up ("whoa, whoa, let's talk about this"), leans in to bargain, waves his hands. The bullet
 * hits him in the belly: he jolts back, his arms are flung up and back, his head snaps back; the heavy body rocks forward
 * once (the belly leads, the chair thumps back down), then his weight rolls him backwards and sideways off the seat while the
 * swivel chair skids and spins out from under him. He lands flat on his round back with his bent legs in the air, the belly
 * wobbles, he rocks on it like an upturned turtle a few times weaker and weaker, the arms flop out on the carpet (one out to
 * the side, one above his head) and the head lolls over.
 */
function allanClips(): { react: Clip; fall: Clip } {
  const react = buildClip(
    [
      // startle: the hands jump off the rail, he sits up
      { t: 0.22, e: E_IMP, np: -0.9, ns: -0.65, fp: -0.9, fs: -0.65, rx: -0.07, by: 0.012, look: 0.6, hx: -0.08, trem: 0.25 },
      // hands up, palms out
      { t: 0.6, e: E_DEC, np: AL_UP, ns: AL_V, fp: AL_UP, fs: AL_V, rx: -0.1, by: 0.018, look: 1, hx: -0.05, trem: 0.35 },
      // leans in to make a deal, the hands wave "easy, easy"
      { t: 1.05, e: E_IO, rx: 0.07, hx: 0.12, by: 0.006, ns: AL_V - 0.2, fs: AL_V + 0.08, trem: 0.3 },
      { t: 1.35, e: E_IO, ns: AL_V + 0.08, fs: AL_V - 0.2 },
      { t: 1.65, e: E_IO, ns: AL_V - 0.2, fs: AL_V + 0.08, hz: 0.08 },
      { t: 1.9, e: E_IO, ns: AL_V + 0.05, fs: AL_V - 0.08, hz: -0.04, rx: 0.02 },
      // it is not working: he shrinks back, shaking
      { t: REACT_S, e: E_IO, rx: -0.09, hx: -0.04, hz: 0, by: 0.012, ns: AL_V, fs: AL_V, trem: 0.7 },
    ],
    defaults(),
  );
  // the lying pose (channels the bounces return to); the arm / head values put them down on the carpet (checked on allan.glb)
  const RX = -1.45; // on his back, the upper body a little propped up on the round back (the bent legs stay in the air)
  const RZ = 0.36; // rolled a little towards `side`
  const BY = -0.3; // the floor `lift` (measured) corrects the rest
  const NP = -1.8; // near arm: flung out sideways on the carpet, a little towards his feet
  const NS = -1.8;
  const FP = -2.7; // far arm: flopped over his head
  const FS = -0.75;
  const HX = -0.17; // the back of the head on the carpet, chin up
  const HY = 0.72; // lolled over to the side
  const fall = buildClip(
    [
      // the hit: the belly takes it, the torso jolts back, the head snaps back, the arms are flung up and back
      { t: 0.06, e: E_IMP, rx: -0.36, hx: -0.85, by: 0.026, bz: -0.04, trem: 0, look: 0.5, bj: -0.07, th: 0.04, np: -2.35, ns: -0.95, fp: -2.3, fs: -0.9, hz: 0 },
      { t: 0.32, e: E_DEC, rx: -0.3, hx: -0.6, by: 0.012, th: 0.12, cdz: -0.015, look: 0.1, bj: 0.05, np: -2.5, ns: -1.15, fp: -2.45, fs: -1.05 },
      // the heavy belly swings him forward again, the chair thumps back onto its foot, the head drops onto the chest
      { t: 0.62, e: E_IO, rx: 0.1, hx: 0.55, by: 0, bz: 0, th: 0, bj: -0.03, look: 0, np: -2.1, ns: -1.35, fp: -2.05, fs: -1.3, hy: 0.1 },
      { t: 0.72, e: E_DEC, rx: 0.06, bj: 0.02, hx: 0.6 },
      // the weight goes: he tips back and to the side, the chair starts to swivel out from under him
      { t: 1.02, e: E_IO, rx: -0.3, rz: 0.24, bx: 0.07, bz: -0.03, th: 0.05, hx: 0.15, hy: 0.25, hz: 0.12, ccx: -0.04, cry: 0.18, np: -2.05, ns: -1.7, fp: -2.15, fs: -1.0 },
      // over the edge of the seat: back and sideways, the chair skids and spins away, the arms windmill
      { t: 1.36, e: E_ACC, rx: -0.95, rz: 0.5, ry: 0.12, bx: 0.3, bz: -0.18, by: -0.1, th: 0.1, ccx: -0.24, cry: 0.65, hx: -0.2, hy: 0.3, hz: 0.18, lift: 0.4, np: -1.65, ns: -1.5, fp: -2.45, fs: -1.05 },
      // the carpet: the big round back slams down
      { t: 1.56, e: E_ACC, rx: RX - 0.04, rz: 0.4, ry: 0.2, bx: 0.42, bz: -0.34, by: BY, th: 0, ccx: -0.36, cry: 1.05, hx: -0.08, hy: 0.4, hz: 0.1, lift: 1, bj: 0, np: -1.5, ns: -1.6, fp: -2.55, fs: -0.88 },
      // he bounces on the belly and back: the arms and head, still moving, flop up and slap down after him
      { t: 1.68, e: E_DEC, rx: RX + 0.13, by: BY + 0.045, rz: 0.3, bj: 0.09, hx: 0.2, hy: 0.58, np: -1.62, ns: -1.5, fp: -2.5, fs: -1.0, cry: 1.12 },
      { t: 1.8, e: E_ACC, rx: RX - 0.02, by: BY, rz: RZ, bj: -0.06, hx: HX, np: NP, ns: NS, fp: FP, fs: FS },
      // rocking on the round back like an upturned turtle, weaker and weaker; the head lolls over
      { t: 1.93, e: E_DEC, rx: RX + 0.05, by: BY + 0.012, rz: 0.28, bj: 0.045, hx: HX + 0.04, hy: HY + 0.08, fp: FP + 0.08 },
      { t: 2.06, e: E_ACC, rx: RX, by: BY, rz: RZ + 0.01, bj: -0.025, hx: HX, hy: HY - 0.06, fp: FP },
      { t: 2.2, e: E_IO, rz: 0.31, bj: 0.015, hy: HY + 0.03, fp: FP + 0.05 },
      { t: 2.34, e: E_IO, rz: RZ, bj: -0.005, hy: HY - 0.02, fp: FP },
      { t: 2.48, e: E_IO, rz: RZ - 0.02, bj: 0 },
      { t: FALL_S, e: E_IO, rx: RX, rz: RZ, by: BY, hx: HX, hy: HY, hz: 0.1, np: NP, ns: NS, fp: FP, fs: FS },
    ],
    lastRow(react),
  );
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

/* ---- the bust-out clips (BUST_S seconds) -------------------------------- */

/** The swivel away on the chair, then the shrink: the same tail for everybody (spin amount differs). */
const SPIN_FROM = 1.45;
const SPIN_TO = 1.95;
const SHRINK_FROM = 1.95;

/** Old Pug: a long sigh, his face in his paw, shakes his head "no", waves it all away, turns his back and is gone. */
function pugBust(): Clip {
  const init = defaults();
  init[IDX.armw] = 1;
  return buildClip(
    [
      { t: 0.3, e: E_IO, rx: 0.08, hx: 0.3, by: -0.012, trem: 0.3 }, // the sigh: shoulders drop
      { t: 0.85, e: E_IO, rx: 0.3, hx: 0.7, by: -0.035, arm: 0.95, trem: 0.1 }, // his face in his paw
      { t: 1.05, e: E_IO, hy: 0.3 }, // "no, no, no"
      { t: 1.25, e: E_IO, hy: -0.3 },
      { t: 1.45, e: E_IO, hy: 0.3 },
      { t: SPIN_FROM, e: E_IO, hy: 0, rx: 0.1, hx: 0.25, by: -0.015, arm: 0.0 },
      { t: SPIN_TO, e: E_IO, spin: 2.5, rx: 0.04, hx: 0.1 },
      { t: SHRINK_FROM, e: E_LIN },
      { t: BUST_S, e: E_IO, sc: 0, by: -0.05, spin: 2.9 },
    ],
    init,
  );
}

/** The Fox: leans back, shrugs twice with his hand out, looks away ("whatever"), swivels off. */
function foxBust(): Clip {
  const init = defaults();
  init[IDX.armw] = 1;
  return buildClip(
    [
      { t: 0.2, e: E_IO, rx: -0.06, hx: -0.05, hz: 0.1 },
      { t: 0.5, e: E_IO, by: 0.022, hz: 0.28, arm: 0.55, hx: -0.04 }, // shrug one: shoulders up, head tilted, hand out
      { t: 0.75, e: E_IO, by: 0, arm: 0.35 },
      { t: 1.0, e: E_IO, by: 0.022, hz: -0.22, arm: 0.6 }, // shrug two
      { t: 1.3, e: E_IO, by: 0, hz: 0, arm: 0, rx: 0.03, hy: 0.5 }, // looks away, the hand drops
      { t: SPIN_FROM, e: E_IO, hy: 0.4 },
      { t: SPIN_TO, e: E_IO, spin: 2.7, hy: 0.1 },
      { t: SHRINK_FROM, e: E_LIN },
      { t: BUST_S, e: E_IO, sc: 0, by: -0.04, spin: 3.1 },
    ],
    init,
  );
}

/** Little Fish: eyes bulge and the shaking gets worse, then he crumples and sobs, turns away and deflates. */
function fishBust(): Clip {
  const init = defaults();
  init[IDX.trem] = 0.45;
  return buildClip(
    [
      { t: 0.25, e: E_IMP, trem: 1.0, hs: 1.12, rx: -0.05, by: 0.01 },
      { t: 0.6, e: E_IO, trem: 1.5, hs: 1.16, by: 0 },
      { t: 1.0, e: E_IO, hs: 1.0, rx: 0.2, hx: 0.55, by: -0.04, trem: 1.2 },
      { t: SPIN_FROM, e: E_IO, trem: 1.6, hy: 0.25, rx: 0.24 },
      { t: SPIN_TO, e: E_IO, spin: -2.4, hy: 0, trem: 1.2 },
      { t: SHRINK_FROM, e: E_LIN },
      { t: BUST_S, e: E_IO, sc: 0, by: -0.05, spin: -2.8, trem: 0.6 },
    ],
    init,
  );
}

/**
 * All-In Allan: throws both hands up to the heavens ("WHY?!"), they flop down at his sides, he sags into the chair, belly and
 * all, shakes his head "unbelievable", then throws his hands up once more ("I'm OUT!") and swivels away with them up in the
 * air, and is gone. His rigid arms only move through the side plane (never through the table), and are up above the rail while
 * he swivels (hanging at his sides they would sweep through the table).
 */
function allanBust(): Clip {
  return buildClip(
    [
      { t: 0.18, e: E_IMP, np: AL_UP, ns: -0.9, fp: AL_UP, fs: -0.9, rx: -0.14, hx: -0.45, by: 0.02, bj: -0.03, trem: 0.4 },
      { t: 0.6, e: E_IO, hx: -0.55, ns: -1.0, fs: -1.0, trem: 0.55 },
      // the arms flop down at his sides, he sags into the chair
      { t: 0.92, e: E_ACC, ns: -2.65, fs: -2.65, rx: 0.08, hx: 0.55, by: -0.025, bj: 0.06, trem: 0 },
      { t: 1.04, e: E_DEC, ns: -2.5, fs: -2.5, rx: 0.06, bj: -0.02 },
      { t: 1.14, e: E_IO, ns: -2.56, fs: -2.56, hy: 0.3, bj: 0.01 },
      { t: 1.26, e: E_IO, hy: -0.3, bj: 0 },
      // "I'm OUT!": both hands up again, and he turns his back on the table
      { t: SPIN_FROM, e: E_IO, np: AL_UP, ns: -0.88, fp: AL_UP, fs: -0.88, hy: 0, rx: -0.05, hx: -0.15, by: 0 },
      { t: SPIN_TO, e: E_IO, spin: 2.6, ns: -0.95, fs: -0.95, rx: 0, hx: 0 },
      { t: SHRINK_FROM, e: E_LIN },
      { t: BUST_S, e: E_IO, sc: 0, by: -0.05, spin: 3.0 },
    ],
    defaults(),
  );
}

/* -------------------------------------------------------------------------- */
/*  Blood                                                                     */
/* -------------------------------------------------------------------------- */

const DROPS = 140;
const SPLATS = 90;
const GRAVITY = 9.8;
const tm4 = new THREE.Matrix4();
/** Lays a disc in the XY plane flat on the floor (set when the first blood is made). */
const tqF = new THREE.Quaternion();
const tqS = new THREE.Quaternion();
const tvS = new THREE.Vector3();
const tvP = new THREE.Vector3();
const tvD = new THREE.Vector3();
const tvA = new THREE.Vector3();
const tvB = new THREE.Vector3();
/** Hides an instance (set when the first blood is made). */
const ZERO_M = new THREE.Matrix4();

/** Where the bullet goes in / comes out, and which way the blood flies, in the character's model space. */
export interface WoundSpec {
  /** entry wound on the chest (the shirt stain grows here, the late pulses pump out of it) */
  front: readonly [number, number, number];
  /** exit wound on the back (the big spray at the moment of the hit) */
  back: readonly [number, number, number];
}

/** A splat shape: a disc with a ragged edge (radius 1), lying in the XY plane. */
function raggedDisc(seg: number, rough: number, seed: number): THREE.BufferGeometry {
  const pos: number[] = [0, 0, 0];
  const idx: number[] = [];
  let r = seed;
  const rnd = () => {
    r = (r * 16807) % 2147483647;
    return r / 2147483647;
  };
  for (let i = 0; i < seg; i++) {
    const a = (i / seg) * Math.PI * 2;
    const k = 1 - rough + rough * rnd() + (rnd() < 0.15 ? rough * 0.8 : 0);
    pos.push(Math.cos(a) * k, Math.sin(a) * k, 0);
  }
  for (let i = 0; i < seg; i++) idx.push(0, 1 + i, 1 + ((i + 1) % seg));
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

/**
 * The blood of one shot victim: a spray out of the exit wound at the hit, then a few weaker heartbeat pulses out of the
 * chest; every drop flies ballistically and leaves a splat where it lands on the carpet; a stain spreads on the shirt and a
 * pool grows under the body once it lies still. Everything is preallocated; reset() hides it all (revive).
 */
class BloodFX {
  private readonly drops: THREE.InstancedMesh;
  private readonly splats: THREE.InstancedMesh;
  private readonly pool: THREE.Mesh;
  private readonly stain: THREE.Mesh;
  private readonly p = new Float32Array(DROPS * 3);
  private readonly vel = new Float32Array(DROPS * 3);
  private readonly size = new Float32Array(DROPS);
  private readonly alive = new Uint8Array(DROPS);
  private nextDrop = 0;
  private nextSplat = 0;
  private t = -1;
  private pulse = 0;
  private poolT = -1;
  private readonly away = new THREE.Vector3();

  constructor(
    table: THREE.Object3D,
    private readonly group: THREE.Group,
    stainParent: THREE.Object3D,
    private readonly wound: WoundSpec,
  ) {
    tqF.setFromAxisAngle(X_AXIS, -Math.PI / 2);
    ZERO_M.makeScale(0, 0, 0);
    const wet = new THREE.MeshStandardMaterial({ color: 0x8c0606, roughness: 0.22, metalness: 0.05, emissive: 0x1a0000 });
    const dry = new THREE.MeshStandardMaterial({
      color: 0x5e0303,
      roughness: 0.62,
      metalness: 0.05,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    });
    const poolMat = dry.clone();
    poolMat.color.setHex(0x520202);
    poolMat.roughness = 0.38; // a fresh pool has a little sheen
    poolMat.polygonOffsetFactor = -3;
    poolMat.polygonOffsetUnits = -3;
    this.drops = new THREE.InstancedMesh(new THREE.SphereGeometry(1, 7, 5), wet, DROPS);
    this.splats = new THREE.InstancedMesh(raggedDisc(14, 0.35, 7), dry, SPLATS);
    for (const m of [this.drops, this.splats]) {
      m.frustumCulled = false;
      m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      m.name = 'Blood';
      for (let i = 0; i < m.count; i++) m.setMatrixAt(i, ZERO_M);
      table.add(m);
    }
    this.splats.receiveShadow = true;
    this.pool = new THREE.Mesh(raggedDisc(36, 0.13, 3), poolMat);
    this.pool.quaternion.copy(tqF);
    this.pool.visible = false;
    this.pool.receiveShadow = true;
    this.pool.name = 'BloodPool';
    table.add(this.pool);
    const stainMat = dry.clone();
    stainMat.color.setHex(0x6a0404);
    this.stain = new THREE.Mesh(raggedDisc(16, 0.4, 11), stainMat);
    this.stain.position.set(wound.front[0], wound.front[1], wound.front[2] + 0.004);
    this.stain.visible = false;
    this.stain.name = 'BloodStain';
    stainParent.add(this.stain);
  }

  /** The bullet hits. `awayX/Z`: horizontal direction from the shooter to the victim (table space). */
  start(awayX: number, awayZ: number): void {
    this.reset();
    this.t = 0;
    this.pulse = 0;
    const l = Math.hypot(awayX, awayZ) || 1;
    this.away.set(awayX / l, 0, awayZ / l);
    this.stain.visible = true;
    this.stain.scale.setScalar(0.001);
  }

  reset(): void {
    this.t = -1;
    this.poolT = -1;
    this.alive.fill(0);
    for (let i = 0; i < DROPS; i++) this.drops.setMatrixAt(i, ZERO_M);
    for (let i = 0; i < SPLATS; i++) this.splats.setMatrixAt(i, ZERO_M);
    this.drops.instanceMatrix.needsUpdate = true;
    this.splats.instanceMatrix.needsUpdate = true;
    this.nextSplat = 0;
    this.pool.visible = false;
    this.stain.visible = false;
  }

  /** The body has come to rest: the pool starts to spread under the chest. */
  settle(): void {
    if (this.t < 0 || this.poolT >= 0) return;
    this.toTable(this.wound.back, tvP);
    this.pool.position.set(tvP.x, FLOOR_Y + 0.004, tvP.z);
    this.pool.rotation.set(-Math.PI / 2, 0, Math.random() * 6.28);
    this.pool.scale.setScalar(0.001);
    this.pool.visible = true;
    this.poolT = 0;
  }

  get active(): boolean {
    return this.t >= 0;
  }

  /** A model-space point of the character in table space (the character group is a direct child of the table). */
  private toTable(p: readonly [number, number, number], out: THREE.Vector3): THREE.Vector3 {
    const g = this.group;
    return out.set(p[0], p[1], p[2]).multiply(g.scale).applyQuaternion(g.quaternion).add(g.position);
  }

  private spawn(n: number, from: THREE.Vector3, dir: THREE.Vector3, speed0: number, speed1: number, spread: number, s0: number, s1: number): void {
    for (let k = 0; k < n; k++) {
      const i = this.nextDrop;
      this.nextDrop = (this.nextDrop + 1) % DROPS;
      const sp = speed0 + (speed1 - speed0) * Math.random();
      // a cone around dir
      tvD.set(dir.x + (Math.random() * 2 - 1) * spread, dir.y + (Math.random() * 2 - 1) * spread, dir.z + (Math.random() * 2 - 1) * spread).normalize();
      this.p[i * 3] = from.x + (Math.random() - 0.5) * 0.03;
      this.p[i * 3 + 1] = from.y + (Math.random() - 0.5) * 0.03;
      this.p[i * 3 + 2] = from.z + (Math.random() - 0.5) * 0.03;
      this.vel[i * 3] = tvD.x * sp;
      this.vel[i * 3 + 1] = tvD.y * sp;
      this.vel[i * 3 + 2] = tvD.z * sp;
      this.size[i] = s0 + (s1 - s0) * Math.random() * Math.random();
      this.alive[i] = 1;
    }
  }

  private splat(x: number, z: number, r: number, vx: number, vz: number): void {
    const i = this.nextSplat;
    this.nextSplat = (this.nextSplat + 1) % SPLATS;
    // fast drops smear out along their flight
    const sp = Math.hypot(vx, vz);
    const stretch = 1 + Math.min(1.6, sp * 0.45);
    tqS.setFromAxisAngle(Y_AXIS, Math.atan2(vx, vz) + Math.PI / 2).multiply(tqF);
    tvS.set(r * stretch, r, 1);
    tvP.set(x, FLOOR_Y + 0.0025 + i * 0.00002, z);
    this.splats.setMatrixAt(i, tm4.compose(tvP, tqS, tvS));
    this.splats.instanceMatrix.needsUpdate = true;
  }

  update(dt: number): void {
    if (this.t < 0) return;
    const t0 = this.t;
    this.t += dt;
    const t = this.t;
    const q = this.group.quaternion;

    // the exit spray at the hit, then the heart pumps a few weaker spurts out of the chest
    if (this.pulse === 0 && t0 <= 0.0001 + dt) {
      this.toTable(this.wound.back, tvA);
      // out of the back, away from the shooter, upwards
      tvB.set(0, 0, -1).applyQuaternion(q).multiplyScalar(0.6).addScaledVector(this.away, 0.7);
      tvB.y += 0.45;
      this.spawn(46, tvA, tvB.normalize(), 1.6, 3.4, 0.32, 0.006, 0.02);
      this.spawn(14, tvA, tvB, 0.5, 1.2, 0.6, 0.005, 0.012); // a mist that drops close behind him
      this.toTable(this.wound.front, tvA);
      tvB.set(0, -0.3, 1).applyQuaternion(q).normalize();
      this.spawn(8, tvA, tvB, 0.4, 1.0, 0.4, 0.005, 0.012); // a little out of the front, down his shirt
      this.pulse = 1;
    }
    const beats = [0.42, 0.85, 1.32, 1.9, 2.5, 3.2];
    const counts = [12, 11, 9, 8, 6, 4];
    const speeds = [1.25, 1.15, 1.0, 0.85, 0.7, 0.55];
    while (this.pulse <= beats.length && t >= beats[this.pulse - 1]) {
      const k = this.pulse - 1;
      // out of the entry wound, along the chest's normal (straight up once he lies on his back) and a bit away
      this.toTable(this.wound.front, tvA);
      tvB.set(0, 0.35, 1).applyQuaternion(q).normalize();
      tvB.y += 0.5;
      this.spawn(counts[k], tvA, tvB.normalize(), speeds[k] * 0.6, speeds[k], 0.28, 0.006, 0.016);
      this.pulse++;
    }

    // the drops fly; each one that reaches the carpet becomes a splat
    let any = false;
    for (let i = 0; i < DROPS; i++) {
      if (!this.alive[i]) continue;
      any = true;
      const j = i * 3;
      this.vel[j + 1] -= GRAVITY * dt;
      this.p[j] += this.vel[j] * dt;
      this.p[j + 1] += this.vel[j + 1] * dt;
      this.p[j + 2] += this.vel[j + 2] * dt;
      const r = this.size[i];
      if (this.p[j + 1] <= FLOOR_Y + r * 0.5) {
        this.alive[i] = 0;
        this.drops.setMatrixAt(i, ZERO_M);
        this.splat(this.p[j], this.p[j + 2], r * (2.2 + Math.random() * 1.6), this.vel[j], this.vel[j + 2]);
        continue;
      }
      // a falling drop stretches a little along its velocity
      tvD.set(this.vel[j], this.vel[j + 1], this.vel[j + 2]);
      const v = tvD.length();
      tqS.setFromUnitVectors(Y_AXIS, v > 0.001 ? tvD.multiplyScalar(1 / v) : Y_AXIS);
      tvS.set(r, r * (1 + Math.min(1.5, v * 0.25)), r);
      tvP.set(this.p[j], this.p[j + 1], this.p[j + 2]);
      this.drops.setMatrixAt(i, tm4.compose(tvP, tqS, tvS));
    }
    if (any || t0 < 0.05) this.drops.instanceMatrix.needsUpdate = true;

    // the stain spreads through the shirt
    const sk = Math.min(1, t / 1.6);
    this.stain.scale.setScalar(0.075 * (0.25 + 0.75 * (1 - (1 - sk) * (1 - sk))) + 0.02 * Math.min(1, Math.max(0, (t - 1.6) / 5)));

    // the pool spreads, quickly at first, then slower and slower
    if (this.poolT >= 0 && this.poolT < 12) {
      this.poolT += dt;
      const u = Math.min(1, this.poolT / 9);
      const r = 0.06 + 0.3 * (1 - Math.pow(1 - u, 3));
      this.pool.scale.set(r * 1.15, r, 1);
    }
  }
}

/* -------------------------------------------------------------------------- */
/*  One seat                                                                  */
/* -------------------------------------------------------------------------- */

type Phase = 0 | 1 | 2 | 3 | 4 | 5; // idle, reacting, falling, lying dead, bust-out exit running, left the table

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

/** The lowest point (world y) of every visible mesh vertex under `root` (exact, unlike a box around rotated parts). Once per shot. */
function lowestY(root: THREE.Object3D): number {
  let minY = Infinity;
  root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh || !mesh.visible) return;
    const pos = mesh.geometry?.getAttribute('position');
    if (!pos) return;
    const e = mesh.matrixWorld.elements;
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const y = pos.getY(i);
      const z = pos.getZ(i);
      const wy = (e[1] * x + e[5] * y + e[9] * z + e[13]) / (e[3] * x + e[7] * y + e[11] * z + e[15]);
      if (wy < minY) minY = wy;
    }
  });
  return minY;
}

interface SeatSpec {
  react: Clip;
  fall: Clip;
  bust: Clip;
  /** tremble: positional (m) and rotational (rad) amplitude per unit, and frequency (Hz) */
  trem: { pos: number; rot: number; hz: number };
  /** Hinged limbs (model-space parts and pivots) for a limp fall; see SeatDeath.setLimbs. */
  limbs?: LimbsSpec;
  /** Where he bleeds from; no blood when absent. */
  wound?: WoundSpec;
  /** A model made of separate rigid nodes with their own pivots (both arms swing, the body jiggles); see SeatDeath.setModel. */
  rigid?: RigidSpec;
}

/**
 * A model whose parts are separate glTF nodes with their pivots baked in (All-In Allan): the death drives the nodes directly
 * (both arms about their shoulders with channels np/ns/fp/fs, the body node's belly jiggle with bj) and puts them back exactly
 * as they were on revive. The entry/exit wound is fitted to the body node's real front / back surface when the model loads.
 */
export interface RigidSpec {
  /** the arm node on the model's +x side and the one on its -x side (each a rigid arm rotated about its own origin = shoulder) */
  armPlusX: string;
  armMinusX: string;
  /** the torso node (belly jiggle, wound fitting) */
  body: string;
}

/** Model parts that swing as one piece about a pivot (glTF model space). */
export interface LimbsSpec {
  /** both legs (thigh + shin + shoes), hinged at the hip */
  legs: { names: readonly string[]; pivot: readonly [number, number, number] };
  /** the arm that is NOT driven by the IK rig, hinged at the shoulder */
  arm?: { names: readonly string[]; pivot: readonly [number, number, number] };
  /** where the IK arm's hand goes when he lies dead (model space), driven by channel `la` */
  limpHand?: readonly [number, number, number];
  /** the tail, twisted about `axis` (its base -> tip direction) at its base by channel `tl` */
  tail?: { names: readonly string[]; pivot: readonly [number, number, number]; axis: readonly [number, number, number] };
}

/** The fox's model (assets/fox.glb, every part is a mesh baked in model space under one identity node). */
const FOX_LIMBS: LimbsSpec = {
  legs: { names: ['F_Leg1', 'F_Leg-1', 'F_Shoe1', 'F_Shoe1b', 'F_Shoe-1', 'F_Shoe-1b'], pivot: [0, 0.06, 0.02] },
  arm: {
    names: ['F_Sleeve1', 'F_Cuff1', 'F_Arm1', 'F_Paw1', 'F_Fing1_0', 'F_Fing1_1', 'F_Fing1_2', 'F_Fing1_3', 'F_Ring', 'F_Link', 'F_Card'],
    pivot: [0.235, 0.636, 0.004],
  },
  limpHand: [-0.43, 0.27, -0.1],
  tail: { names: ['F_Tail'], pivot: [-0.12, 0.12, -0.16], axis: [-0.49, -0.87, 0] },
};
const FOX_WOUND: WoundSpec = { front: [0.035, 0.52, 0.102], back: [0.03, 0.5, -0.17] };
/** The Old Pug (built in code): the shirt panel in the open cardigan, and his back. */
const PUG_WOUND: WoundSpec = { front: [0.03, 0.4, 0.212], back: [0.02, 0.38, -0.15] };
/** Little Fish (assets/fish.glb): the shirt below his fins, beside the tie, and his back. */
const FISH_WOUND: WoundSpec = { front: [0.045, 0.3, 0.164], back: [0.02, 0.32, -0.19] };
/** All-In Allan (assets/allan.glb): the belly of his Hawaiian shirt, right of the buttons, and his back (refitted to the real surface by setModel). */
const ALLAN_WOUND: WoundSpec = { front: [0.07, 0.44, 0.38], back: [0.05, 0.46, -0.23] };
const ALLAN_RIGID: RigidSpec = { armPlusX: 'A_ArmR', armMinusX: 'A_ArmL', body: 'A_Body' };
const WOUNDS: Record<DeathSeat, WoundSpec> = { pug: PUG_WOUND, fox: FOX_WOUND, fish: FISH_WOUND, allan: ALLAN_WOUND };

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
  private legPivot: THREE.Object3D | null = null;
  private armPivot: THREE.Object3D | null = null;
  private tailPivot: THREE.Object3D | null = null;
  private readonly tailAxis = new THREE.Vector3(0, 1, 0);
  private blood: BloodFX | null = null;
  private stainParent: THREE.Object3D | null = null;
  /** where he bleeds (the spec's, or refitted to the loaded model's surface) */
  private wound: WoundSpec | undefined;
  // rigid nodes (RigidSpec): the arm on the model's +x / -x side, the body; their authored pose, and the pose the death started from
  private armP: THREE.Object3D | null = null;
  private armM: THREE.Object3D | null = null;
  private bodyNode: THREE.Object3D | null = null;
  private readonly armPRest = new THREE.Quaternion();
  private readonly armMRest = new THREE.Quaternion();
  private readonly armPFrom = new THREE.Quaternion();
  private readonly armMFrom = new THREE.Quaternion();
  private readonly bodyScale = new THREE.Vector3(1, 1, 1);
  // ... and the model root and the arms' scale (the scene's own animation may lean the model and stretch the arms: undone at the start)
  private rigidModel: THREE.Object3D | null = null;
  private readonly modelQRest = new THREE.Quaternion();
  private readonly modelPRest = new THREE.Vector3();
  private readonly modelQFrom = new THREE.Quaternion();
  private readonly modelPFrom = new THREE.Vector3();
  private readonly armPScale = new THREE.Vector3(1, 1, 1);
  private readonly armMScale = new THREE.Vector3(1, 1, 1);
  private readonly armPScaleFrom = new THREE.Vector3(1, 1, 1);
  private readonly armMScaleFrom = new THREE.Vector3(1, 1, 1);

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
    this.wound = spec.wound;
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

  /**
   * Wraps the limb parts of the loaded model in pivot groups (hip, shoulder) so the fall can let them swing: the model is
   * made of rigid meshes, without this the legs and the free arm stay in the sitting pose while the body tips over.
   */
  setModel(model: THREE.Object3D): void {
    const spec = this.spec.limbs;
    this.stainParent = model;
    if (this.spec.rigid) this.setRigidModel(model, this.spec.rigid);
    if (!spec) return;
    const legs = model.getObjectByName(spec.legs.names[0]);
    const parent = legs?.parent;
    if (!parent) return;
    model.updateMatrixWorld(true);
    const wrap = (names: readonly string[], pivot: readonly [number, number, number], label: string): THREE.Object3D => {
      const g = new THREE.Group();
      g.name = label;
      g.position.set(pivot[0], pivot[1], pivot[2]);
      parent.add(g);
      g.updateMatrixWorld(true);
      for (const n of names) {
        const o = model.getObjectByName(n);
        if (o && o.parent) g.attach(o);
      }
      return g;
    };
    this.legPivot = wrap(spec.legs.names, spec.legs.pivot, 'DeathHip');
    if (spec.arm) this.armPivot = wrap(spec.arm.names, spec.arm.pivot, 'DeathShoulder');
    if (spec.tail) {
      this.tailPivot = wrap(spec.tail.names, spec.tail.pivot, 'DeathTail');
      this.tailAxis.set(spec.tail.axis[0], spec.tail.axis[1], spec.tail.axis[2]).normalize();
    }
    this.stainParent = parent;
  }

  /**
   * Rigid-node model (Allan): finds the arm and body nodes, remembers their authored pose (revive restores it) and fits the
   * wound onto the body's real surface: the entry on the front of the belly, the exit on the back, at the spec's x / y.
   */
  private setRigidModel(model: THREE.Object3D, spec: RigidSpec): void {
    if (this.phase !== 0) this.restoreRigid();
    this.armP = model.getObjectByName(spec.armPlusX) ?? null;
    this.armM = model.getObjectByName(spec.armMinusX) ?? null;
    this.bodyNode = model.getObjectByName(spec.body) ?? null;
    this.rigidModel = this.armP || this.armM ? model : null;
    this.modelQRest.copy(model.quaternion);
    this.modelPRest.copy(model.position);
    if (this.armP) this.armPRest.copy(this.armP.quaternion);
    if (this.armM) this.armMRest.copy(this.armM.quaternion);
    if (this.armP) this.armPScale.copy(this.armP.scale);
    if (this.armM) this.armMScale.copy(this.armM.scale);
    if (this.bodyNode) this.bodyScale.copy(this.bodyNode.scale);
    const w = this.spec.wound;
    if (!w || !this.bodyNode) return;
    model.updateWorldMatrix(true, true);
    const toModel = new THREE.Matrix4().copy(model.matrixWorld).invert();
    const m = new THREE.Matrix4();
    const p = new THREE.Vector3();
    let front = -Infinity;
    let back = Infinity;
    this.bodyNode.traverse((o) => {
      const mesh = o as THREE.Mesh;
      const pos = mesh.isMesh ? mesh.geometry?.getAttribute('position') : undefined;
      if (!pos) return;
      m.multiplyMatrices(toModel, mesh.matrixWorld);
      for (let i = 0; i < pos.count; i++) {
        p.set(pos.getX(i), pos.getY(i), pos.getZ(i)).applyMatrix4(m);
        if (Math.abs(p.x - w.front[0]) < 0.05 && Math.abs(p.y - w.front[1]) < 0.05) front = Math.max(front, p.z);
        if (Math.abs(p.x - w.back[0]) < 0.06 && Math.abs(p.y - w.back[1]) < 0.06) back = Math.min(back, p.z);
      }
    });
    this.wound = {
      front: [w.front[0], w.front[1], Number.isFinite(front) ? front : w.front[2]],
      back: [w.back[0], w.back[1], Number.isFinite(back) ? back : w.back[2]],
    };
  }

  /** The rigid nodes take over from wherever the scene left them (the arm rig lets go of them first). */
  private grabRigid(): void {
    if (!this.armP && !this.armM) return;
    if (this.rig) this.rig.setPose(tv1.set(0, 0, 0), 0, 0);
    this.armDone = true; // the death owns his arms, not the IK rig
    if (this.armP) this.armPFrom.copy(this.armP.quaternion);
    if (this.armM) this.armMFrom.copy(this.armM.quaternion);
    if (this.armP) this.armPScaleFrom.copy(this.armP.scale);
    if (this.armM) this.armMScaleFrom.copy(this.armM.scale);
    if (this.rigidModel) {
      this.modelQFrom.copy(this.rigidModel.quaternion);
      this.modelPFrom.copy(this.rigidModel.position);
    }
  }

  private restoreRigid(): void {
    this.armP?.quaternion.copy(this.armPRest);
    this.armM?.quaternion.copy(this.armMRest);
    this.armP?.scale.copy(this.armPScale);
    this.armM?.scale.copy(this.armMScale);
    this.bodyNode?.scale.copy(this.bodyScale);
    this.rigidModel?.quaternion.copy(this.modelQRest);
    this.rigidModel?.position.copy(this.modelPRest);
  }

  /** One rigid arm: rest * Rz(out * swing) * Rx(pitch), blended in from where the arm was when the death began. */
  private poseRigidArm(node: THREE.Object3D, rest: THREE.Quaternion, from: THREE.Quaternion, out: number, pitch: number, swing: number, k: number): void {
    tq1.setFromAxisAngle(Z_AXIS, out * swing);
    tq2.setFromAxisAngle(X_AXIS, pitch);
    tq3.copy(rest).multiply(tq1).multiply(tq2);
    if (k < 1) tq3.copy(from).slerp(tq3, k);
    node.quaternion.copy(tq3);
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
    this.saveHead();
    this.armUpReady = false;
    this.grabRigid();
  }

  private saveHead(): void {
    if (this.head && !this.headSaved) {
      this.headRX = this.head.rotation.x;
      this.headRY = this.head.rotation.y;
      this.headRZ = this.head.rotation.z;
      this.headSaved = true;
    }
  }

  /** The bust-out exit begins (the character lost his last chips). */
  startBust(): void {
    if (this.phase !== 0) return;
    this.phase = 4;
    this.t = 0;
    this.side = 1;
    this.lookYaw = 0;
    this.lift = 0;
    this.armDone = false;
    this.armUpReady = false;
    this.saveHead();
    this.grabRigid();
    // the exit starts from the calm sitting pose: pose it once so the first frame has no jump
    sample(this.spec.bust, 0, this.v);
  }

  /** True once the exit is over: he has left the table. */
  get gone(): boolean {
    return this.phase === 5;
  }

  /** The bullet hits. */
  fire(shooterX: number, shooterZ: number): void {
    if (this.phase === 0) this.aim(shooterX, shooterZ);
    if (this.phase >= 2) return;
    this.phase = 2;
    this.t = 0;
    this.measureLift();
    const table = this.group.parent;
    if (this.wound && table) {
      if (!this.blood) this.blood = new BloodFX(table, this.group, this.stainParent ?? this.group, this.wound);
      this.blood.start(this.cx0 - shooterX, this.cz0 - shooterZ);
    }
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
    this.group.scale.setScalar(1);
    this.group.visible = true;
    this.legPivot?.quaternion.identity();
    this.armPivot?.quaternion.identity();
    this.tailPivot?.quaternion.identity();
    this.restoreRigid();
    this.blood?.reset();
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
    let minY: number;
    if (this.spec.rigid && this.bodyNode) {
      minY = lowestY(this.group);
    } else {
      tBox.makeEmpty();
      tBox.setFromObject(this.group);
      minY = tBox.min.y;
    }
    this.lift = Number.isFinite(minY) ? Math.max(-0.3, Math.min(0.3, FLOOR_Y - minY)) : 0;
    sample(this.spec.fall, 0, this.v);
    this.pose(0, false);
  }

  update(dt: number, time: number): void {
    if (this.blood?.active) {
      this.blood.update(dt);
      if (this.phase === 3) this.blood.settle();
    }
    if (this.phase === 0 || this.phase === 3 || this.phase === 5) return;
    this.t += dt;
    if (this.phase === 4) {
      sample(this.spec.bust, Math.min(this.t, BUST_S), this.v);
      if (this.t >= BUST_S) {
        // he has left: nothing of him is drawn any more (the chair stays); reviveAll() brings him back
        this.phase = 5;
        this.group.visible = false;
        return;
      }
    } else if (this.phase === 1) {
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
    // bust-out: chair and rider swivel together about the chair's axis (the rider sits HIP_Z behind it, so he moves round with it)
    const spin = v[IDX.spin];
    const hipX = spin !== 0 ? HIP_Z * (Math.sin(this.yaw + spin) - this.s) : 0;
    const hipZ = spin !== 0 ? HIP_Z * (Math.cos(this.yaw + spin) - this.c) : 0;
    g.position.set(this.bx0 + dx * this.c + dz * this.s + hipX, this.by0 + dy, this.bz0 - dx * this.s + dz * this.c + hipZ);
    g.scale.setScalar(Math.max(0.0001, v[IDX.sc]));
    tq1.setFromAxisAngle(Y_AXIS, this.yaw - side * v[IDX.ry] + spin);
    tq2.setFromAxisAngle(Z_AXIS, -side * v[IDX.rz]);
    tq3.setFromAxisAngle(X_AXIS, v[IDX.rx] - th);
    g.quaternion.copy(tq1).multiply(tq2).multiply(tq3);

    // the chair: tips about its rear edge, may skid, swivel, be shoved
    const ch = this.chair;
    const cdx = side * (v[IDX.cdx] + v[IDX.ccx]);
    const cdy = 0.2 * sn + v[IDX.cdy];
    const cdz = -0.2 * (1 - cs) + v[IDX.cdz];
    ch.position.set(this.cx0 + cdx * this.c + cdz * this.s, this.chairY0 + cdy, this.cz0 - cdx * this.s + cdz * this.c);
    tq1.setFromAxisAngle(Y_AXIS, this.yaw + v[IDX.cry] * side + spin);
    tq2.setFromAxisAngle(X_AXIS, -th);
    ch.quaternion.copy(tq1).multiply(tq2);

    // the hinged limbs (fox): legs about the hip, the free arm about the shoulder
    if (this.legPivot) {
      tq1.setFromAxisAngle(Y_AXIS, side * v[IDX.lk]);
      tq2.setFromAxisAngle(X_AXIS, v[IDX.lg]);
      this.legPivot.quaternion.copy(tq1).multiply(tq2);
    }
    if (this.armPivot) {
      tq1.setFromAxisAngle(Z_AXIS, v[IDX.rb]);
      tq2.setFromAxisAngle(X_AXIS, v[IDX.ra]);
      this.armPivot.quaternion.copy(tq1).multiply(tq2);
    }
    if (this.tailPivot) this.tailPivot.quaternion.setFromAxisAngle(this.tailAxis, v[IDX.tl]);
    // the rigid nodes (Allan): both arms (near = the arm on the side he falls to), the belly
    if (this.armP || this.armM) {
      const k = this.phase === 1 || this.phase === 4 ? ease(E_IO, Math.min(1, this.t / 0.25)) : 1;
      const nearP = side > 0;
      if (this.armP) this.poseRigidArm(this.armP, this.armPRest, this.armPFrom, 1, v[nearP ? IDX.np : IDX.fp], v[nearP ? IDX.ns : IDX.fs], k);
      if (this.armM) this.poseRigidArm(this.armM, this.armMRest, this.armMFrom, -1, v[nearP ? IDX.fp : IDX.np], v[nearP ? IDX.fs : IDX.ns], k);
      // whatever lean / arm stretch the scene had going blends back to the authored model pose
      this.armP?.scale.lerpVectors(this.armPScaleFrom, this.armPScale, k);
      this.armM?.scale.lerpVectors(this.armMScaleFrom, this.armMScale, k);
      const m = this.rigidModel;
      if (m) {
        m.quaternion.copy(this.modelQFrom).slerp(this.modelQRest, k);
        m.position.lerpVectors(this.modelPFrom, this.modelPRest, k);
      }
    }
    if (this.bodyNode) {
      const bj = v[IDX.bj];
      const bs = this.bodyScale;
      this.bodyNode.scale.set(bs.x * (1 + 0.4 * bj), bs.y, bs.z * (1 + bj));
    }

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
    const limp = this.spec.limbs?.limpHand;
    const la = limp ? v[IDX.la] : 0;
    if (limp && la > 0.001) {
      // dead weight: the hand lies on the carpet beside his hip (model space -> table space)
      const g = this.group;
      tv1.set(limp[0], limp[1], limp[2]).multiply(g.scale).applyQuaternion(g.quaternion).add(g.position);
      rig.setPose(tv1, Math.min(1, la), 0);
      return;
    }
    if (w <= 0.0005 && (this.phase === 2 || this.phase === 3)) {
      rig.setPose(tv1.set(0, 0, 0), 0, 0);
      if (!limp) this.armDone = true; // the fox's arm still has its limp flop to come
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
    if (this.phase === 4) {
      // the hand goes with the body while it swivels and shrinks (table-space target, pivot = the rider's origin)
      const spin = v[IDX.spin];
      const sc = v[IDX.sc];
      if (spin !== 0 || sc !== 1) {
        const gp = this.group.position;
        const rx = tv1.x - gp.x;
        const rz = tv1.z - gp.z;
        const ca = Math.cos(spin);
        const sa = Math.sin(spin);
        tv1.set(gp.x + sc * (rx * ca + rz * sa), gp.y + sc * (tv1.y - gp.y), gp.z + sc * (-rx * sa + rz * ca));
      }
    }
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
/*  The Tilt Monster's bust-out (heads-up only)                               */
/* -------------------------------------------------------------------------- */

/** Raise of his fist above the rail (0..1) while he slams the table twice, seconds into the exit. */
function slamLift(t: number): number {
  if (t < 0.3) return ease(E_DEC, t / 0.3); // up
  if (t < 0.4) return 1 - ease(E_ACC, (t - 0.3) / 0.1); // SLAM
  if (t < 0.5) return 0.1 * ease(E_DEC, (t - 0.4) / 0.1); // bounce
  if (t < 0.56) return 0.1 * (1 - ease(E_ACC, (t - 0.5) / 0.06));
  if (t < 0.9) return ease(E_IO, (t - 0.56) / 0.34); // up again, slower, higher
  if (t < 0.98) return 1 - ease(E_ACC, (t - 0.9) / 0.08); // SLAM
  return 0;
}

const SLAM_HEIGHT = 0.42;

/**
 * The Tilt Monster busts: he cannot be shot, so there is no chair to topple. He roars (the scene shows his bubble, the view
 * throws his cards), slams the rail twice with his fist, rocks back and forth in rage, then collapses in on himself in a cloud
 * of his own steam and is gone. Only his own group (TiltCharacter.group) is moved: position dips, a pitch about the hips and the scale.
 */
class TiltBust {
  phase: Phase = 0; // 0 idle, 4 exit running, 5 gone
  private t = 0;
  private rig: ArmRig | null = null;
  private readonly x0: number;
  private readonly y0: number;
  private readonly z0: number;

  constructor(
    private readonly group: THREE.Group,
    private readonly yaw: number,
    private readonly rest: { get: RestProvider },
  ) {
    this.x0 = group.position.x;
    this.y0 = group.position.y;
    this.z0 = group.position.z;
  }

  setRig(r: ArmRig | null): void {
    this.rig = r;
  }

  start(): void {
    if (this.phase !== 0) return;
    this.phase = 4;
    this.t = 0;
  }

  revive(): void {
    this.phase = 0;
    this.t = 0;
    const g = this.group;
    g.visible = true;
    g.scale.setScalar(1);
    g.position.set(this.x0, this.y0, this.z0);
    g.quaternion.setFromAxisAngle(Y_AXIS, this.yaw);
  }

  update(dt: number): void {
    if (this.phase !== 4) return;
    this.t += dt;
    const t = this.t;
    const g = this.group;
    if (t >= BUST_S) {
      this.phase = 5;
      g.visible = false;
      return;
    }
    // body: a rage-rocking pitch about the hips (back while the fist goes up, forward on the slams), dips on the impacts
    const lift = slamLift(t);
    const rock = -0.1 * lift + 0.07 * Math.sin(t * 9) * Math.max(0, 1 - t / 1.8);
    const hit = t > 0.3 && t < 0.4 ? 0.02 : t > 0.9 && t < 0.98 ? 0.025 : 0;
    const sc = t < SHRINK_FROM ? 1 : Math.max(0.0001, 1 - ease(E_IO, (t - SHRINK_FROM) / (BUST_S - SHRINK_FROM)));
    g.position.set(this.x0, this.y0 - hit, this.z0);
    g.scale.setScalar(sc);
    tq1.setFromAxisAngle(Y_AXIS, this.yaw);
    tq2.setFromAxisAngle(X_AXIS, rock);
    g.quaternion.copy(tq1).multiply(tq2);

    // arm: the fist from its resting place up above the rail and down onto it (the rest point is on the rail)
    const rig = this.rig;
    if (!rig || !this.rest.get('tilt', tv2)) return;
    const fwd = 0.05 * lift;
    tv1.set(tv2.x + Math.sin(this.yaw) * fwd, tv2.y + SLAM_HEIGHT * lift, tv2.z + Math.cos(this.yaw) * fwd);
    if (sc < 1) {
      tv1.set(g.position.x + sc * (tv1.x - g.position.x), g.position.y + sc * (tv1.y - g.position.y), g.position.z + sc * (tv1.z - g.position.z));
    }
    rig.setPose(tv1, 1, 0);
  }
}

/* -------------------------------------------------------------------------- */
/*  The system                                                                */
/* -------------------------------------------------------------------------- */

export type DeathSeat = 'pug' | 'fox' | 'fish' | 'allan';
const SEATS: readonly DeathSeat[] = ['pug', 'fox', 'fish', 'allan'];

/** Per seat: the shot clips, the bust-out exit, the tremble (positional m, rotational rad, Hz), hinged limbs / rigid nodes. */
const SEAT_DEFS: Record<DeathSeat, { clips: () => { react: Clip; fall: Clip }; bust: () => Clip; trem: SeatSpec['trem']; limbs?: LimbsSpec; rigid?: RigidSpec }> = {
  pug: { clips: pugClips, bust: pugBust, trem: { pos: 0.0008, rot: 0.03, hz: 5.5 } },
  fox: { clips: foxClips, bust: foxBust, trem: { pos: 0.0015, rot: 0.02, hz: 9 }, limbs: FOX_LIMBS },
  fish: { clips: fishClips, bust: fishBust, trem: { pos: 0.004, rot: 0.03, hz: 38 } },
  allan: { clips: allanClips, bust: allanBust, trem: { pos: 0.0022, rot: 0.025, hz: 7 }, rigid: ALLAN_RIGID },
};

export class DeathSystem {
  private readonly seats: Partial<Record<DeathSeat, SeatDeath>> = {};
  private player: PlayerDeath | null = null;
  private tiltBust: TiltBust | null = null;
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
    const def = SEAT_DEFS[seat];
    const clips = def.clips();
    this.seats[seat] = new SeatDeath(
      seat,
      group,
      chair,
      { react: clips.react, fall: clips.fall, bust: def.bust(), trem: def.trem, limbs: def.limbs, wound: WOUNDS[seat], rigid: def.rigid },
      this.rest,
    );
  }

  /**
   * The Tilt Monster can never be shot, but he can bust (heads-up): his own group (TiltCharacter.group, his seat position) is
   * animated by a small dedicated routine, see TiltBust. `yaw` is the group's facing.
   */
  registerTilt(group: THREE.Group, yaw: number): void {
    this.tiltBust = new TiltBust(group, yaw, this.rest);
  }

  /** The human's chair and the camera eye in it (height, and metres behind the chair centre). */
  registerPlayer(chair: THREE.Group, eyeY: number, eyeBack: number): void {
    this.player = new PlayerDeath(chair, eyeY, eyeBack);
  }

  setHead(seat: DeathSeat, head: THREE.Object3D | null): void {
    this.seats[seat]?.setHead(head);
  }

  /** The character's loaded model (after its arm rig is made): hinges the limbs for a limp fall and hosts the blood stain. */
  setModel(seat: DeathSeat, model: THREE.Object3D): void {
    this.seats[seat]?.setModel(model);
  }

  setRig(seat: DeathSeat | 'tilt', rig: ArmRig | null): void {
    if (seat === 'tilt') this.tiltBust?.setRig(rig);
    else this.seats[seat]?.setRig(rig);
  }

  /** True from the moment the victim starts reacting (or the bust-out exit starts) until reviveAll(): idle animations of that seat must stand still. */
  busy(seat: SeatId): boolean {
    if (seat === 'player') return (this.player?.phase ?? 0) !== 0;
    if (seat === 'tilt') return !!this.tiltBust && this.tiltBust.phase !== 0;
    const s = this.seats[seat as DeathSeat];
    return !!s && s.phase !== 0;
  }

  /** True once the bullet has hit. */
  dead(seat: SeatId): boolean {
    if (seat === 'player') return (this.player?.phase ?? 0) >= 2;
    const s = this.seats[seat as DeathSeat];
    return !!s && (s.phase === 2 || s.phase === 3);
  }

  /** A busted AI starts his exit (dejected reaction, then he leaves the table). No effect for the human, or for somebody who is already dying / leaving. */
  bust(seat: SeatId): void {
    if (seat === 'player') return;
    if (seat === 'tilt') this.tiltBust?.start();
    else this.seats[seat as DeathSeat]?.startBust();
  }

  /** True once a busted character has left the table (not drawn any more) until reviveAll(). */
  gone(seat: SeatId): boolean {
    if (seat === 'player') return false;
    if (seat === 'tilt') return !!this.tiltBust && this.tiltBust.phase === 5;
    return !!this.seats[seat as DeathSeat]?.gone;
  }

  /** True while somebody's bust-out exit is running (his hand and body belong to the exit). */
  busting(seat: SeatId): boolean {
    if (seat === 'tilt') return !!this.tiltBust && this.tiltBust.phase === 4;
    const s = this.seats[seat as DeathSeat];
    return !!s && s.phase === 4;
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
    this.tiltBust?.revive();
    this.player?.revive();
  }

  update(dt: number): void {
    this.time += dt;
    for (let i = 0; i < SEATS.length; i++) this.seats[SEATS[i]]?.update(dt, this.time);
    this.tiltBust?.update(dt);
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
