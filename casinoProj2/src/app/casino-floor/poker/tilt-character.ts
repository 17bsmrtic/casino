/**
 * tilt-character.ts - the Tilt Monster: a procedurally animated glTF character (public/assets/tilt.glb).
 *
 *  - anger escalation (setTilt): brows, jaw, lids, bloodshot glowing eyes, skin flush, veins, hair flames, trembling,
 *    breathing, knee bounce, steam from ears / nostrils, and a world-space anger bar over his head
 *  - the pistol on the felt and the whole kill choreography (startShot): reach, grip, lift, swivel, aim EXACTLY at the
 *    victim, hold, bang (muzzle flash, light, recoil, smoke), droop, holster
 *
 * The right (-x) arm is the skinned IK arm of poker-arms.ts (shared with the betting reaches); during a shot this class
 * drives it every frame (`shooting` is true), otherwise the table view does.
 *
 * Everything per frame is allocation free (pre-allocated vectors / quaternions / matrices). Strict TS.
 */
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { createArmRig } from './poker-arms';
import { ARM_DEFS } from './poker-arms-math';
import type { ArmRig } from './poker-arms';
import { KILL_MS, KILL_TIMELINE } from './poker-types';

export interface TiltCharacterOptions {
  /** the poker table group (table-local space; y = 0 is the floor) */
  table: THREE.Group;
  /** seated character anchor in table-local space (x, 0.545, z) and the yaw to face the table centre - same convention as the other characters */
  position: THREE.Vector3;
  yaw: number;
  /** register geometry/materials/textures for disposal by the scene */
  own: <T extends { dispose(): void }>(o: T) => T;
  maxAnisotropy: number;
}

/* ------------------------------------------------------------------------------------------------------------- */
/*  Tuning knobs                                                                                                  */
/* ------------------------------------------------------------------------------------------------------------- */

export const TILT_TUNE = {
  /** where the pistol lies on the felt, in character-local metres (lx: + = his left, d = distance in front of his chair axis), and its barrel yaw relative to his facing (rad, + = towards his left) */
  gun: { lx: 0.04, d: 0.9, yaw: 0.3 },
  /** the pistol's origin relative to the palm contact point: along the palm side n (m; the right panel then touches the palm), along the hand axis a, and along c = a x n (up when the gun is held upright) */
  grip: { offN: 0.024, offA: 0.0, offC: 0.013 },
  /** hand height above the gun grip for the approach hover (m) */
  hover: 0.13,
  /** extended arm length as a fraction of the arm's natural reach */
  extend: 0.93,
  /** largest swivel of the body towards the victim (rad) and how much of the angle to the victim the body takes (the arm does the rest) */
  maxSwivel: 1.15,
  swivelShare: 0.8,
  /** recoil: muzzle kick (rad), hand kick back (m) */
  kickPitch: 0.44,
  kickBack: 0.06,
  /** barrel tremble amplitude in the hold (rad): at level 0 .. 1 */
  trembleMin: 0.003,
  trembleMax: 0.014,
  /** the level of the anger bar sprite: width in metres, and height of the bar above the top of his head */
  barWidth: 0.74,
  barLift: 0.2,
};

/** table facts (table-local, y = 0 is the floor) */
const TABLE_A = 1.9;
const TABLE_B = 1.0;
const FELT_Y = 0.904;
const RAIL_Y = 0.99;
const HOVER = 0.045;
const WRIST_BACK = 0.1;

/** seconds */
const T = {
  grab: KILL_TIMELINE.grab / 1000,
  aim: KILL_TIMELINE.aim / 1000,
  hold: KILL_TIMELINE.hold / 1000,
  fire: KILL_TIMELINE.fire / 1000,
  down: KILL_TIMELINE.down / 1000,
  holster: KILL_TIMELINE.holster / 1000,
  end: KILL_MS / 1000,
  /** the arm starts to come back a moment before the nominal holster time, so the lowering reads as one movement */
  back: KILL_TIMELINE.holster / 1000 - 0.2,
};

/* ------------------------------------------------------------------------------------------------------------- */
/*  Small helpers                                                                                                 */
/* ------------------------------------------------------------------------------------------------------------- */

const clamp01 = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v);
const clampN = (v: number, a: number, b: number): number => (v < a ? a : v > b ? b : v);
const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;
const sstep = (a: number, b: number, x: number): number => {
  const t = clamp01((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};
/** smootherstep of a clamped 0..1 value */
const ease = (x: number): number => {
  const t = clamp01(x);
  return t * t * t * (t * (6 * t - 15) + 10);
};
/** eased progress of `t` inside [a, b] */
const win = (t: number, a: number, b: number): number => ease((t - a) / (b - a));
/** "alive" noise: three incommensurate sines, about -1..1 */
const n3 = (t: number, f: number, seed: number): number =>
  Math.sin(t * f + seed * 1.713) * 0.5 + Math.sin(t * f * 1.618 + seed * 3.17) * 0.3 + Math.sin(t * f * 2.414 + seed * 5.31) * 0.2;

/** critically damped smoothing of a scalar (Unity's SmoothDamp) */
class Damped {
  v: number;
  vel = 0;
  constructor(v = 0) {
    this.v = v;
  }
  step(target: number, smoothTime: number, dt: number): number {
    const omega = 2 / Math.max(1e-4, smoothTime);
    const x = omega * dt;
    const e = 1 / (1 + x + 0.48 * x * x + 0.235 * x * x * x);
    const change = this.v - target;
    const temp = (this.vel + omega * change) * dt;
    this.vel = (this.vel - omega * temp) * e;
    this.v = target + (change + temp) * e;
    return this.v;
  }
  set(v: number): void {
    this.v = v;
    this.vel = 0;
  }
}

/** damped spring x'' = -k (x - target) - c x', sub-stepped */
class Spring {
  x = 0;
  v = 0;
  step(dt: number, omega: number, zeta: number, target = 0): void {
    const k = omega * omega;
    const c = 2 * zeta * omega;
    const n = Math.max(1, Math.ceil(dt / 0.004));
    const h = dt / n;
    for (let i = 0; i < n; i++) {
      this.v += (-k * (this.x - target) - c * this.v) * h;
      this.x += this.v * h;
    }
  }
  reset(): void {
    this.x = 0;
    this.v = 0;
  }
}

/** one soft particle (steam / smoke) */
interface Puff {
  sprite: THREE.Sprite;
  mat: THREE.SpriteMaterial;
  active: boolean;
  age: number;
  life: number;
  size0: number;
  size1: number;
  alpha: number;
  buoy: number;
  drag: number;
  vel: THREE.Vector3;
}

const BAR_W = 512;
const BAR_H = 112;

function roundRectPath(g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  g.beginPath();
  g.moveTo(x + r, y);
  g.lineTo(x + w - r, y);
  g.quadraticCurveTo(x + w, y, x + w, y + r);
  g.lineTo(x + w, y + h - r);
  g.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  g.lineTo(x + r, y + h);
  g.quadraticCurveTo(x, y + h, x, y + h - r);
  g.lineTo(x, y + r);
  g.quadraticCurveTo(x, y, x + r, y);
  g.closePath();
}

/* ------------------------------------------------------------------------------------------------------------- */
/*  The character                                                                                                 */
/* ------------------------------------------------------------------------------------------------------------- */

export class TiltCharacter {
  readonly group = new THREE.Group();
  ready = false;
  arm: ArmRig | null = null;
  shooting = false;
  /**
   * Heads-up berserk (the game sends no bullets any more): maximum rage all the time, extra shaking and steam, and he never
   * reaches for the pistol. See setBerserk().
   */
  private berserk = false;
  /** called at the instant of the bang (KILL_TIMELINE.fire after startShot) */
  onFire: (() => void) | null = null;

  private readonly table: THREE.Group;
  private readonly own: TiltCharacterOptions['own'];
  private readonly maxAniso: number;
  private readonly pos0: THREE.Vector3;
  private readonly yaw0: number;
  private readonly c0: number;
  private readonly s0: number;

  /** moves (breathing, shaking, bobbing) without disturbing the arm rig, which owns the model's own transform */
  private readonly bodyRoot = new THREE.Group();
  private model: THREE.Object3D | null = null;
  private disposed = false;

  /* ---- face / body nodes (all optional: a missing node is simply not animated) ---- */
  private head: THREE.Object3D | null = null;
  private jaw: THREE.Object3D | null = null;
  private browL: THREE.Object3D | null = null;
  private browR: THREE.Object3D | null = null;
  private lids: THREE.Object3D | null = null;
  private hair: THREE.Object3D | null = null;
  private veins: THREE.Object3D | null = null;
  private eyeMats: THREE.MeshStandardMaterial[] = [];
  private skinMats: THREE.MeshStandardMaterial[] = [];
  private veinMats: THREE.Material[] = [];
  private hairMats: THREE.MeshStandardMaterial[] = [];
  private irisMats: THREE.MeshStandardMaterial[] = [];
  private skinBase: THREE.Color[] = [];
  private eyeBase: THREE.Color[] = [];
  private browLOut = 1;
  private browROut = -1;
  private readonly browBase = { lz: 0, ly: 0, rz: 0, ry: 0 };
  private readonly jawBase = { x: 0, z: 0 };
  private readonly lidBase = { y: 0, sy: 1, rx: 0 };
  private readonly hairBase = { sx: 1, sy: 1, sz: 1, y: 0, rz: 0, rx: 0 };
  private readonly headBase = { x: 0, y: 0, z: 0 };
  private leftFingers: THREE.Object3D[] = [];
  private leftFingerBase: number[] = [];
  private leftFingerAxis: THREE.Vector3[] = [];

  /* ---- emitters in head-local space ---- */
  private readonly earL = new THREE.Vector3();
  private readonly earR = new THREE.Vector3();
  private readonly nose = new THREE.Vector3();
  private readonly mouth = new THREE.Vector3();

  /* ---- anger state ---- */
  private levelTarget = 0;
  private readonly lv = new Damped(0);
  private readonly glanceWorld = new THREE.Vector3();
  private hasGlance = false;
  private breathPhase = 0;
  private heartPhase = 0;
  private emitCarry = 0;
  private clenchT = 0;
  private nextClench = 3;
  private glanceT = 0;
  private glanceOn = false;
  private readonly yawHead = new Damped(0);
  private readonly pitchHead = new Damped(0);
  private readonly headWeight = new Damped(0);

  /* ---- particles ---- */
  private readonly puffs: Puff[] = [];

  /* ---- anger bar ---- */
  private bar: THREE.Sprite | null = null;
  private barFlash: THREE.Sprite | null = null;
  private barMat: THREE.SpriteMaterial | null = null;
  private barFlashMat: THREE.SpriteMaterial | null = null;
  private barCtx: CanvasRenderingContext2D | null = null;
  private barTex: THREE.CanvasTexture | null = null;
  private barDrawn = -1;
  private barDrawnHot = false;
  private barAlpha = 1;
  private barHold = 0;
  private flash = 0;
  private readonly barBase = new THREE.Vector3();

  /* ---- pistol ---- */
  private readonly gunRoot = new THREE.Group();
  private muzzle: THREE.Object3D | null = null;
  private slide: THREE.Object3D | null = null;
  private trigger: THREE.Object3D | null = null;
  private slideZ = 0;
  private triggerX = 0;
  private readonly slideSpring = new Spring();
  private readonly muz = new THREE.Vector3(0, 0, 0.14);
  private flashSprite: THREE.Sprite | null = null;
  private flashMat: THREE.SpriteMaterial | null = null;
  private flashLight: THREE.PointLight | null = null;
  private flashT = 99;
  private gunInHand = false;
  private gunSettling = false;
  private gunReleasing = false;
  private readonly holdPos = new THREE.Vector3();
  private readonly holdQuat = new THREE.Quaternion();
  private readonly gunRestPos = new THREE.Vector3();
  private readonly gunRestQuat = new THREE.Quaternion();
  private readonly aimRest = new THREE.Vector3();
  private readonly graspPalm = new THREE.Vector3();
  private readonly hoverPalm = new THREE.Vector3();

  /* ---- shot state ---- */
  private shotT = 0;
  private startIk = true;
  private railDone = false;
  private firedYet = false;
  private exhaled = false;
  private victimIsCamera = false;
  private readonly victim = new THREE.Vector3();
  private readonly h0 = new THREE.Vector3();
  private readonly aim0 = new THREE.Vector3();
  private readonly shoulderBase = new THREE.Vector3();
  private swivelAngle = 0;
  private swivelNow = 0;
  private lean = 0;
  private readonly recoilPitch = new Spring();
  private readonly recoilBack = new Spring();
  private readonly jolt = new Spring();
  private readonly fingerGrip = new Damped(0);

  /* ---- scratch ---- */
  private readonly vH = new THREE.Vector3();
  private readonly vA = new THREE.Vector3();
  private readonly vA2 = new THREE.Vector3();
  private readonly vE = new THREE.Vector3();
  private readonly vS = new THREE.Vector3();
  private readonly vN = new THREE.Vector3();
  private readonly vC = new THREE.Vector3();
  private readonly vM = new THREE.Vector3();
  private readonly vT1 = new THREE.Vector3();
  private readonly vT2 = new THREE.Vector3();
  private readonly vT3 = new THREE.Vector3();
  private readonly qA = new THREE.Quaternion();
  private readonly qB = new THREE.Quaternion();
  private readonly m4 = new THREE.Matrix4();
  private readonly down = new THREE.Vector3(0, -1, 0);
  private readonly colRed = new THREE.Color('#d1281c');
  private readonly colEyeRed = new THREE.Color('#ff2a12');
  private readonly colEyeEmissive = new THREE.Color('#ff1a05');
  private readonly colHairHot = new THREE.Color('#ff6a10');

  constructor(opts: TiltCharacterOptions) {
    this.table = opts.table;
    this.own = opts.own;
    this.maxAniso = opts.maxAnisotropy;
    this.pos0 = opts.position.clone();
    this.yaw0 = opts.yaw;
    this.c0 = Math.cos(opts.yaw);
    this.s0 = Math.sin(opts.yaw);
    this.group.name = 'TiltCharacter';
    this.group.position.copy(opts.position);
    this.group.rotation.y = opts.yaw;
    this.group.add(this.bodyRoot);
    this.table.add(this.group);
  }

  /* ========================================================================================================== */
  /*  Loading                                                                                                   */
  /* ========================================================================================================== */

  load(): Promise<void> {
    return new Promise<void>((resolve) => {
      new GLTFLoader().load(
        'assets/tilt.glb',
        (gltf) => {
          try {
            if (this.disposed) {
              resolve();
              return;
            }
            this.setup(gltf.scene);
            this.ready = true;
          } catch (error) {
            console.error('The Tilt Monster could not be set up', error);
            this.ready = false;
          }
          resolve();
        },
        undefined,
        (error) => {
          console.error('The Tilt Monster model could not be loaded', error);
          resolve();
        },
      );
    });
  }

  private find(name: string): THREE.Object3D | null {
    return this.model ? (this.model.getObjectByName(name) ?? null) : null;
  }

  private setup(scene: THREE.Object3D): void {
    this.model = scene;
    const own = this.own;
    scene.traverse((o: THREE.Object3D) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh) return;
      m.castShadow = true;
      m.receiveShadow = true;
      own(m.geometry);
      for (const mat of Array.isArray(m.material) ? m.material : [m.material]) {
        own(mat);
        const sm = mat as THREE.MeshStandardMaterial;
        if (!sm.isMeshStandardMaterial) continue;
        if (mat.name === 'T_Skin' && !this.skinMats.includes(sm)) {
          this.skinMats.push(sm);
          this.skinBase.push(sm.color.clone());
        } else if (mat.name === 'T_Eye' && !this.eyeMats.includes(sm)) {
          this.eyeMats.push(sm);
          this.eyeBase.push(sm.color.clone());
        } else if (mat.name === 'T_HairMat' && !this.hairMats.includes(sm)) this.hairMats.push(sm);
        else if (mat.name === 'T_Iris' && !this.irisMats.includes(sm)) this.irisMats.push(sm);
      }
      if (m.material && !Array.isArray(m.material) && m.material.name === 'T_VeinMat' && !this.veinMats.includes(m.material)) {
        this.veinMats.push(m.material);
        m.material.transparent = true;
        m.material.depthWrite = false;
        m.material.opacity = 0;
      }
    });
    this.bodyRoot.add(scene);
    this.table.updateWorldMatrix(true, true);

    this.head = this.find('T_Head');
    this.jaw = this.find('T_Jaw');
    this.browL = this.find('T_BrowL');
    this.browR = this.find('T_BrowR');
    this.lids = this.find('T_Lids');
    this.hair = this.find('T_Hair');
    this.veins = this.find('T_Veins');
    for (const [k, n] of [
      ['head', this.head],
      ['jaw', this.jaw],
      ['brow', this.browL],
      ['hair', this.hair],
    ] as [string, THREE.Object3D | null][]) {
      if (!n) console.warn(`[tilt] node for "${k}" not found in tilt.glb`);
    }
    if (this.head) this.headBase.x = this.head.rotation.x;
    this.captureFace();
    this.findLeftHand();

    // ---- the pistol ----
    this.setupGun();

    // ---- the arm ----
    try {
      this.table.updateWorldMatrix(true, true);
      this.arm = createArmRig('tilt', scene, this.table);
    } catch (error) {
      console.error('The poker arm of the Tilt Monster could not be rigged', error);
      this.arm = null;
    }
    if (this.arm) {
      this.computeGunRest();
      this.arm.getShoulder(this.shoulderBase);
    }

    // ---- effects ----
    this.buildPuffs();
    this.buildBar();
    this.buildFlash();
    this.computeEmitters();
    this.applyLevel(0, 0, 0);
  }

  private captureFace(): void {
    const b = this.browL;
    const r = this.browR;
    const outward = (n: THREE.Object3D): number => {
      // which way does the brow extend from its origin (its inner end)? + = towards +x
      let sx = 0;
      let cnt = 0;
      n.traverse((o: THREE.Object3D) => {
        const m = o as THREE.Mesh;
        if (!m.isMesh) return;
        m.geometry.computeBoundingBox();
        const bb = m.geometry.boundingBox;
        if (bb) {
          sx += (bb.min.x + bb.max.x) * 0.5;
          cnt++;
        }
      });
      return cnt > 0 && sx < 0 ? -1 : 1;
    };
    if (b) {
      this.browLOut = outward(b);
      this.browBase.lz = b.rotation.z;
      this.browBase.ly = b.position.y;
    }
    if (r) {
      this.browROut = outward(r);
      this.browBase.rz = r.rotation.z;
      this.browBase.ry = r.position.y;
    }
    if (this.jaw) {
      this.jawBase.x = this.jaw.rotation.x;
      this.jawBase.z = this.jaw.rotation.z;
    }
    if (this.lids) {
      this.lidBase.y = this.lids.position.y;
      this.lidBase.sy = this.lids.scale.y;
      this.lidBase.rx = this.lids.rotation.x;
    }
    if (this.hair) {
      this.hairBase.sx = this.hair.scale.x;
      this.hairBase.sy = this.hair.scale.y;
      this.hairBase.sz = this.hair.scale.z;
      this.hairBase.y = this.hair.position.y;
      this.hairBase.rz = this.hair.rotation.z;
      this.hairBase.rx = this.hair.rotation.x;
    }
  }

  /** the (static) left hand's fingers (absolute vertices, identity node transform): each gets a pivot at its knuckle so it can drum */
  private findLeftHand(): void {
    this.leftFingers = [];
    this.leftFingerBase = [];
    this.leftFingerAxis = [];
    if (!this.model) return;
    const fingers = ARM_DEFS.tilt.fingers;
    for (let i = 0; i < fingers.length; i++) {
      const f = this.find(`T_Fing1_${i}`);
      if (!f || !f.parent) continue;
      const b = fingers[i].base;
      const d = fingers[i].dir;
      const pivot = new THREE.Group();
      pivot.name = `T_Fing1_${i}_pivot`;
      pivot.position.set(-b[0], b[1], b[2]); // mirrored knuckle of the right hand
      f.parent.add(pivot);
      f.removeFromParent();
      f.position.set(b[0], -b[1], -b[2]);
      pivot.add(f);
      // curl axis of the mirrored finger: dir x down with dir.x flipped
      const ax = new THREE.Vector3(d[2], 0, d[0]).normalize();
      this.leftFingers.push(pivot);
      this.leftFingerBase.push(0);
      this.leftFingerAxis.push(ax);
    }
  }

  private computeEmitters(): void {
    // head-local points measured on tilt.glb (head pivot (0,0.88,0.06)): ears, nostrils, mouth
    const ear = this.find('T_EarL');
    if (ear) this.earL.copy(ear.position).add(this.vT1.set(0.02, 0, 0));
    else this.earL.set(0.145, 0.122, 0.026);
    this.earR.set(-this.earL.x, this.earL.y, this.earL.z);
    this.nose.set(0, 0.09, 0.205);
    this.mouth.set(0, 0.04, 0.17);
  }

  /* ---------------------------------------------------------------------------------------------------------- */
  /*  The pistol                                                                                                 */
  /* ---------------------------------------------------------------------------------------------------------- */

  private setupGun(): void {
    const gun = this.find('T_Pistol');
    if (!gun) {
      console.warn('[tilt] T_Pistol not found in tilt.glb');
      return;
    }
    const muzzle = gun.getObjectByName('T_Muzzle') ?? null;
    this.muzzle = muzzle;
    this.slide = gun.getObjectByName('T_Slide') ?? null;
    this.trigger = gun.getObjectByName('T_Trigger') ?? null;
    this.slideZ = this.slide ? this.slide.position.z : 0;
    this.triggerX = this.trigger ? this.trigger.rotation.x : 0;
    // detach from the model and put the grip-centred node into the pistol root (table-local, parented to the table)
    gun.removeFromParent();
    gun.position.set(0, 0, 0);
    gun.quaternion.identity();
    this.gunRoot.name = 'TiltPistol';
    this.gunRoot.add(gun);
    this.table.add(this.gunRoot);
    this.gunRoot.updateWorldMatrix(true, true);
    if (muzzle) {
      this.vT1.setFromMatrixPosition(muzzle.matrixWorld);
      this.gunRoot.worldToLocal(this.vT1);
      this.muz.copy(this.vT1);
    }
  }

  /** gun axes for a hand axis `a` and a roll about it: n = palm side, c = a x n (same convention as the arm solver) */
  private handBasis(a: THREE.Vector3, roll: number, n: THREE.Vector3, c: THREE.Vector3): void {
    const cr = Math.cos(roll);
    const sr = Math.sin(roll);
    n.crossVectors(a, this.down);
    n.set(this.down.x * cr + n.x * sr, this.down.y * cr + n.y * sr, this.down.z * cr + n.z * sr);
    // orthogonalise against a
    n.addScaledVector(a, -n.dot(a));
    if (n.lengthSq() < 1e-8) n.set(0, 0, 1);
    n.normalize();
    c.crossVectors(a, n);
  }

  private charToTable(lx: number, y: number, d: number, out: THREE.Vector3): THREE.Vector3 {
    return out.set(this.pos0.x + lx * this.c0 + d * this.s0, y, this.pos0.z - lx * this.s0 + d * this.c0);
  }

  /** where the pistol lies, the palm point that grasps it, and the grip mounting in the hand bone */
  private computeGunRest(): void {
    const arm = this.arm;
    if (!arm || !this.gunRoot.children.length) return;
    const G = TILT_TUNE.gun;
    const g = TILT_TUNE.grip;
    const yaw = this.yaw0 + G.yaw;
    this.aimRest.set(Math.sin(yaw), 0, Math.cos(yaw));
    // lying on its left side (local +x down): its grip centre sits half the gun's width above the felt
    this.handBasis(this.aimRest, 0, this.vN, this.vC);
    this.gunRoot.position.set(0, 0, 0);
    this.gunRoot.quaternion.identity();
    this.gunRoot.updateWorldMatrix(true, true);
    const bb = new THREE.Box3().setFromObject(this.gunRoot);
    let half = 0.012; // extent of the gun towards its +x side (it lies on that side)
    for (let i = 0; i < 8; i++) {
      this.vT1.set(i & 1 ? bb.max.x : bb.min.x, i & 2 ? bb.max.y : bb.min.y, i & 4 ? bb.max.z : bb.min.z);
      this.gunRoot.worldToLocal(this.vT1);
      half = Math.max(half, this.vT1.x);
    }
    this.charToTable(G.lx, FELT_Y + 0.002 + half, G.d, this.gunRestPos);
    this.m4.makeBasis(this.vN, this.vC, this.aimRest);
    this.gunRestQuat.setFromRotationMatrix(this.m4);
    this.gunRoot.position.copy(this.gunRestPos);
    this.gunRoot.quaternion.copy(this.gunRestQuat);
    // palm point that holds it (hand palm down, roll 0)
    this.graspPalm.copy(this.gunRestPos).addScaledVector(this.vN, -g.offN).addScaledVector(this.aimRest, -g.offA).addScaledVector(this.vC, -g.offC);
    this.hoverPalm.copy(this.graspPalm).y += TILT_TUNE.hover;
    // mounting in the wrist bone: rest hand basis a, n, c; gun axes (x, y, z) = (n, c, a)
    const [ra, rn, rc] = arm.restHandBasis;
    this.vT1.set(rn[0], rn[1], rn[2]);
    this.vT2.set(rc[0], rc[1], rc[2]);
    this.vT3.set(ra[0], ra[1], ra[2]);
    this.m4.makeBasis(this.vT1, this.vT2, this.vT3);
    this.holdQuat.setFromRotationMatrix(this.m4);
    const P = arm.restPalm;
    const W = arm.restWrist;
    this.holdPos
      .set(P[0] - W[0], P[1] - W[1], P[2] - W[2])
      .addScaledVector(this.vT1, g.offN)
      .addScaledVector(this.vT3, g.offA)
      .addScaledVector(this.vT2, g.offC);
  }

  /* ---------------------------------------------------------------------------------------------------------- */
  /*  Effects: puffs, bar, muzzle flash                                                                          */
  /* ---------------------------------------------------------------------------------------------------------- */

  private canvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D | null] {
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    return [c, c.getContext('2d')];
  }

  private buildPuffs(): void {
    const [c, g] = this.canvas(64, 64);
    if (g) {
      const grad = g.createRadialGradient(32, 32, 0, 32, 32, 32);
      grad.addColorStop(0, 'rgba(255,255,255,0.95)');
      grad.addColorStop(0.35, 'rgba(255,255,255,0.55)');
      grad.addColorStop(1, 'rgba(255,255,255,0)');
      g.fillStyle = grad;
      g.fillRect(0, 0, 64, 64);
    }
    const tex = this.own(new THREE.CanvasTexture(c));
    tex.colorSpace = THREE.SRGBColorSpace;
    for (let i = 0; i < 44; i++) {
      const mat = this.own(new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false, opacity: 0, fog: true }));
      const sprite = new THREE.Sprite(mat);
      sprite.visible = false;
      sprite.renderOrder = 6;
      this.table.add(sprite);
      this.puffs.push({
        sprite,
        mat,
        active: false,
        age: 0,
        life: 1,
        size0: 0.05,
        size1: 0.2,
        alpha: 0.3,
        buoy: 0.1,
        drag: 0.5,
        vel: new THREE.Vector3(),
      });
    }
  }

  private spawnPuff(p: THREE.Vector3, vx: number, vy: number, vz: number, size0: number, size1: number, life: number, alpha: number, buoy: number, grey: number): void {
    let q: Puff | null = null;
    for (let i = 0; i < this.puffs.length; i++) {
      if (!this.puffs[i].active) {
        q = this.puffs[i];
        break;
      }
    }
    if (!q) return;
    q.active = true;
    q.age = 0;
    q.life = life;
    q.size0 = size0;
    q.size1 = size1;
    q.alpha = alpha;
    q.buoy = buoy;
    q.drag = 0.7;
    q.sprite.position.copy(p);
    q.vel.set(vx, vy, vz);
    q.mat.color.setScalar(grey);
    q.mat.rotation = Math.random() * 6.28;
    q.sprite.scale.setScalar(size0);
    q.sprite.visible = true;
    q.mat.opacity = 0;
  }

  private stepPuffs(dt: number): void {
    for (let i = 0; i < this.puffs.length; i++) {
      const q = this.puffs[i];
      if (!q.active) continue;
      q.age += dt;
      const u = q.age / q.life;
      if (u >= 1) {
        q.active = false;
        q.sprite.visible = false;
        continue;
      }
      const d = Math.max(0, 1 - q.drag * dt);
      q.vel.multiplyScalar(d);
      q.vel.y += q.buoy * dt;
      q.sprite.position.addScaledVector(q.vel, dt);
      q.sprite.scale.setScalar(lerp(q.size0, q.size1, Math.sqrt(u)));
      const fadeIn = clamp01(u / 0.12);
      const fadeOut = 1 - clamp01((u - 0.3) / 0.7);
      q.mat.opacity = q.alpha * fadeIn * fadeOut * fadeOut;
    }
  }

  /** head-local point -> table-local */
  private headPoint(local: THREE.Vector3, out: THREE.Vector3): THREE.Vector3 {
    const head = this.head;
    if (!head) return out.set(0, 1.6, 0);
    head.updateWorldMatrix(true, false);
    out.copy(local);
    head.localToWorld(out);
    return this.table.worldToLocal(out);
  }

  private emitSteam(k: number, big: boolean): void {
    // k: 0..1 how hot; random emitter (ears, nostrils)
    const r = Math.random();
    const p = this.vT1;
    if (r < 0.34) {
      this.headPoint(this.earL, p);
      this.spawnPuff(p, this.c0 * 0.12 + (Math.random() - 0.5) * 0.04, 0.22 + 0.1 * Math.random(), -this.s0 * 0.12, 0.05, 0.2 + 0.12 * k, 1.0 + 0.5 * Math.random(), 0.3 + 0.2 * k, 0.12, 0.96);
    } else if (r < 0.68) {
      this.headPoint(this.earR, p);
      this.spawnPuff(p, -this.c0 * 0.12 + (Math.random() - 0.5) * 0.04, 0.22 + 0.1 * Math.random(), this.s0 * 0.12, 0.05, 0.2 + 0.12 * k, 1.0 + 0.5 * Math.random(), 0.3 + 0.2 * k, 0.12, 0.96);
    } else {
      this.headPoint(big ? this.mouth : this.nose, p);
      const f = 0.25 + 0.2 * Math.random();
      this.spawnPuff(p, Math.sin(this.yaw0 + this.swivelNow) * f, -0.02 + 0.06 * Math.random(), Math.cos(this.yaw0 + this.swivelNow) * f, 0.04, big ? 0.34 : 0.16, big ? 1.8 : 0.9, big ? 0.55 : 0.3, 0.1, 0.98);
    }
  }

  private buildBar(): void {
    const [c, g] = this.canvas(BAR_W, BAR_H);
    this.barCtx = g;
    const tex = this.own(new THREE.CanvasTexture(c));
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = this.maxAniso;
    this.barTex = tex;
    const mat = this.own(new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false, toneMapped: false, fog: false, opacity: 0 }));
    this.barMat = mat;
    const s = new THREE.Sprite(mat);
    s.renderOrder = 20;
    const w = TILT_TUNE.barWidth;
    s.scale.set(w, (w * BAR_H) / BAR_W, 1);
    this.bar = s;
    // brightening flash overlay on increases (a soft white rounded plate, additive)
    const [fc, fg] = this.canvas(BAR_W, BAR_H);
    if (fg) {
      roundRectPath(fg, 6, 6, BAR_W - 12, BAR_H - 12, 22);
      fg.fillStyle = '#ffffff';
      fg.fill();
    }
    const ft = this.own(new THREE.CanvasTexture(fc));
    ft.colorSpace = THREE.SRGBColorSpace;
    const fm = this.own(new THREE.SpriteMaterial({ map: ft, transparent: true, depthWrite: false, toneMapped: false, fog: false, opacity: 0, blending: THREE.AdditiveBlending }));
    this.barFlashMat = fm;
    const f = new THREE.Sprite(fm);
    f.renderOrder = 21;
    f.scale.copy(s.scale);
    this.barFlash = f;
    // above the top of his head
    this.table.updateWorldMatrix(true, true);
    const box = new THREE.Box3().setFromObject(this.bodyRoot);
    this.vT1.set(0, box.max.y, 0);
    this.group.worldToLocal(this.vT1);
    this.barBase.set(0, this.vT1.y + TILT_TUNE.barLift, 0);
    s.position.copy(this.barBase);
    f.position.copy(this.barBase);
    this.group.add(s);
    this.group.add(f);
    this.drawBar(0, false, 0);
  }

  private drawBar(level: number, hot: boolean, heat: number): void {
    const g = this.barCtx;
    if (!g || !this.barTex) return;
    const W = BAR_W;
    const H = BAR_H;
    g.clearRect(0, 0, W, H);
    // frame
    roundRectPath(g, 3, 3, W - 6, H - 6, 24);
    g.fillStyle = '#140e0c';
    g.fill();
    g.lineWidth = 5;
    g.strokeStyle = hot ? '#ff3a1a' : '#050303';
    g.stroke();
    roundRectPath(g, 8, 8, W - 16, H - 16, 19);
    g.lineWidth = 2;
    g.strokeStyle = hot ? '#ffb070' : '#7b6a55';
    g.stroke();
    // label plate
    roundRectPath(g, 18, 20, 106, H - 40, 12);
    g.fillStyle = hot ? '#7a1208' : '#2b211b';
    g.fill();
    g.font = '900 52px Impact, "Arial Black", sans-serif';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.lineWidth = 6;
    g.strokeStyle = '#0a0605';
    g.strokeText('TILT', 71, H / 2 + 2);
    g.fillStyle = hot ? '#ffe0c0' : '#efdcb8';
    g.fillText('TILT', 71, H / 2 + 2);
    // track
    const tx = 140;
    const ty = 28;
    const tw = 290;
    const th = H - 56;
    roundRectPath(g, tx - 4, ty - 4, tw + 8, th + 8, 16);
    g.fillStyle = '#030202';
    g.fill();
    roundRectPath(g, tx, ty, tw, th, 12);
    g.fillStyle = '#1b1411';
    g.fill();
    // fill (gradient across the whole track, revealed left to right)
    if (level > 0.002) {
      g.save();
      roundRectPath(g, tx, ty, tw, th, 12);
      g.clip();
      const grad = g.createLinearGradient(tx, 0, tx + tw, 0);
      grad.addColorStop(0, '#2fd45a');
      grad.addColorStop(0.4, '#c8e02a');
      grad.addColorStop(0.62, '#ffb818');
      grad.addColorStop(0.82, '#ff6a14');
      grad.addColorStop(1, '#ff1c10');
      g.fillStyle = grad;
      g.fillRect(tx, ty, tw * level, th);
      g.fillStyle = 'rgba(255,255,255,0.24)';
      g.fillRect(tx, ty, tw * level, th * 0.42);
      g.fillStyle = 'rgba(0,0,0,0.18)';
      g.fillRect(tx, ty + th * 0.78, tw * level, th * 0.22);
      // bright leading edge
      g.fillStyle = 'rgba(255,255,255,0.65)';
      g.fillRect(tx + tw * level - 3, ty, 3, th);
      g.restore();
    }
    // ticks
    g.fillStyle = 'rgba(0,0,0,0.55)';
    for (let i = 1; i < 4; i++) g.fillRect(tx + (tw * i) / 4 - 1, ty, 2, th);
    // glyph at the end: a flame, a skull when the bar is nearly full
    const gx = 474;
    const gy = H / 2;
    if (level < 0.9) this.drawFlame(g, gx, gy, 0.55 + 0.45 * level, heat);
    else this.drawSkull(g, gx, gy);
    this.barTex.needsUpdate = true;
  }

  private drawFlame(g: CanvasRenderingContext2D, x: number, y: number, s: number, heat: number): void {
    g.save();
    g.translate(x, y + 8);
    g.scale(s * 1.0, s * 1.0);
    const outer = g.createLinearGradient(0, -34, 0, 24);
    outer.addColorStop(0, heat > 0.5 ? '#ffd24a' : '#ffae30');
    outer.addColorStop(1, heat > 0.5 ? '#ff2a10' : '#e0561a');
    g.fillStyle = outer;
    g.beginPath();
    g.moveTo(0, -36);
    g.bezierCurveTo(8, -20, 22, -12, 20, 8);
    g.bezierCurveTo(19, 22, 8, 28, 0, 28);
    g.bezierCurveTo(-10, 28, -20, 20, -19, 6);
    g.bezierCurveTo(-18, -4, -8, -8, -10, -22);
    g.bezierCurveTo(-4, -18, -2, -26, 0, -36);
    g.closePath();
    g.fill();
    g.fillStyle = '#fff1a8';
    g.beginPath();
    g.moveTo(0, -6);
    g.bezierCurveTo(6, 2, 11, 6, 9, 15);
    g.bezierCurveTo(7, 22, -6, 22, -8, 14);
    g.bezierCurveTo(-9, 6, -3, 4, 0, -6);
    g.closePath();
    g.fill();
    g.restore();
  }

  private drawSkull(g: CanvasRenderingContext2D, x: number, y: number): void {
    g.save();
    g.translate(x, y);
    g.fillStyle = '#f3ecdc';
    g.beginPath();
    g.arc(0, -4, 21, 0, Math.PI * 2);
    g.fill();
    roundRectPath(g, -12, 8, 24, 17, 5);
    g.fill();
    g.fillStyle = '#1a0806';
    g.beginPath();
    g.arc(-8, -3, 6, 0, Math.PI * 2);
    g.arc(8, -3, 6, 0, Math.PI * 2);
    g.fill();
    g.beginPath();
    g.moveTo(0, 3);
    g.lineTo(-3, 9);
    g.lineTo(3, 9);
    g.closePath();
    g.fill();
    g.fillRect(-7, 16, 2, 9);
    g.fillRect(-1, 16, 2, 9);
    g.fillRect(5, 16, 2, 9);
    g.restore();
  }

  private buildFlash(): void {
    const [c, g] = this.canvas(128, 128);
    if (g) {
      const grad = g.createRadialGradient(64, 64, 0, 64, 64, 64);
      grad.addColorStop(0, 'rgba(255,255,235,1)');
      grad.addColorStop(0.18, 'rgba(255,220,130,0.95)');
      grad.addColorStop(0.5, 'rgba(255,130,30,0.35)');
      grad.addColorStop(1, 'rgba(255,90,10,0)');
      g.fillStyle = grad;
      g.fillRect(0, 0, 128, 128);
      // star rays
      g.translate(64, 64);
      g.fillStyle = 'rgba(255,240,190,0.95)';
      for (let i = 0; i < 8; i++) {
        const len = i % 2 === 0 ? 62 : 38;
        g.save();
        g.rotate((i * Math.PI) / 4);
        g.beginPath();
        g.moveTo(0, -4);
        g.lineTo(len, 0);
        g.lineTo(0, 4);
        g.closePath();
        g.fill();
        g.restore();
      }
    }
    const tex = this.own(new THREE.CanvasTexture(c));
    tex.colorSpace = THREE.SRGBColorSpace;
    this.flashMat = this.own(new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false, toneMapped: false, fog: false, opacity: 0, blending: THREE.AdditiveBlending }));
    const s = new THREE.Sprite(this.flashMat);
    s.renderOrder = 8;
    s.visible = false;
    s.scale.setScalar(0.3);
    this.flashSprite = s;
    // a light that is always present (intensity 0) so firing never changes the number of lights (no shader recompiles)
    const l = new THREE.PointLight('#ff9a3a', 0, 4, 2);
    l.castShadow = false;
    this.flashLight = l;
    const parent = this.muzzle ?? this.gunRoot;
    parent.add(s);
    parent.add(l);
    s.position.set(0, 0, 0.03);
    l.position.set(0, 0.02, 0.06);
  }

  /* ========================================================================================================== */
  /*  Public API                                                                                                */
  /* ========================================================================================================== */

  /** 0..1 anger. Smoothed internally. `targetSeatWorld` (WORLD space) is who he is angriest at: he glances at them. */
  setTilt(level: number, targetSeatWorld?: THREE.Vector3 | null): void {
    const l = this.berserk ? 1 : clamp01(level);
    if (l > this.levelTarget + 0.004) this.flash = 1;
    this.levelTarget = l;
    if (targetSeatWorld) {
      this.glanceWorld.copy(targetSeatWorld);
      this.hasGlance = true;
    } else this.hasGlance = false;
  }

  /**
   * Berserk on/off (snapshot.tiltBerserk: bar full but heads-up, so there are no bullets). While on, his anger sits at the maximum
   * whatever setTilt() says, he shakes and steams harder, and startShot() is ignored: the pistol stays on the table.
   * Turning it off lets the next setTilt() bring the level back to the game's value.
   */
  setBerserk(on: boolean): void {
    if (on === this.berserk) return;
    this.berserk = on;
    if (on) {
      this.levelTarget = 1;
      this.flash = 1;
    }
  }

  get isBerserk(): boolean {
    return this.berserk;
  }

  /** The kill. `target` = the victim's chest in table-local coordinates. */
  startShot(target: THREE.Vector3, victimIsCamera: boolean): void {
    if (!this.ready || !this.arm || this.shooting || this.berserk) return; // berserk: never aims
    this.victim.copy(target);
    this.victimIsCamera = victimIsCamera;
    this.shooting = true;
    this.shotT = 0;
    this.firedYet = false;
    this.exhaled = false;
    const arm = this.arm;
    // where the hand is right now decides how we start (authored rest pose with weight 0, or an IK pose)
    arm.getHandPosition(this.h0);
    arm.getRestHand(this.vT1);
    this.startIk = this.h0.distanceTo(this.vT1) > 0.012;
    arm.getHandAxis(this.aim0);
    if (this.aim0.lengthSq() < 0.5) this.aim0.copy(this.aimRest);
    this.lean = 0;
    // the body swivel that takes him most of the way round to the victim
    let phi = Math.atan2(target.x - this.pos0.x, target.z - this.pos0.z) - this.yaw0;
    phi = Math.atan2(Math.sin(phi), Math.cos(phi));
    this.swivelAngle = clampN(phi * TILT_TUNE.swivelShare, -TILT_TUNE.maxSwivel, TILT_TUNE.maxSwivel);
    this.recoilPitch.reset();
    this.recoilBack.reset();
    this.jolt.reset();
    this.fingerGrip.set(0);
  }

  /** Optional: updates the aim point during the shot (e.g. the camera moves). Table-local. */
  setAimTarget(target: THREE.Vector3): void {
    this.victim.copy(target);
  }

  /** Back to the calm pose, gun on the table. */
  reset(): void {
    if (!this.ready) return;
    this.berserk = false;
    this.levelTarget = 0;
    this.barHold = 0.6; // fades out, then comes back with the new level
    this.flash = 0;
    if (this.shooting || this.gunInHand) this.abortShot();
    this.lv.set(0);
    this.hasGlance = false;
    for (const q of this.puffs) {
      q.active = false;
      q.sprite.visible = false;
    }
  }

  dispose(): void {
    this.disposed = true;
    this.arm?.dispose();
    this.arm = null;
    this.group.removeFromParent();
    this.gunRoot.removeFromParent();
    for (const q of this.puffs) q.sprite.removeFromParent();
    this.bar?.removeFromParent();
    this.barFlash?.removeFromParent();
    this.flashLight?.removeFromParent();
    this.ready = false;
  }

  /* ========================================================================================================== */
  /*  Per frame                                                                                                 */
  /* ========================================================================================================== */

  update(dt: number, time: number): void {
    if (!this.ready) return;
    dt = Math.min(Math.max(dt, 0), 0.1);
    if (dt <= 0) return;

    // ---- the anger level ----
    const hot = this.lv.step(this.levelTarget, 0.55, dt);
    const lv = clamp01(hot);
    this.applyLevel(lv, dt, time);

    if (this.shooting) this.updateShot(dt, time);
    this.updateGunSettle(dt);
    this.updateFlash(dt);
    this.updateSlide(dt);
    this.stepPuffs(dt);
    this.updateBar(dt, time, lv);
  }

  /* ---------------------------------------------------------------------------------------------------------- */
  /*  Anger -> face / body / hair / steam                                                                        */
  /* ---------------------------------------------------------------------------------------------------------- */

  private applyLevel(lv: number, dt: number, time: number): void {
    const k1 = sstep(0.04, 0.35, lv); // irritated
    const k2 = sstep(0.28, 0.62, lv);
    const k3 = sstep(0.58, 0.88, lv); // furious
    const k4 = sstep(0.84, 1.0, lv); // about to explode
    const shotHeat = this.shooting ? 1 : 0;
    const bz = this.berserk ? 1 : 0; // berserk: everything at the limit, for as long as it lasts

    // breathing: faster and deeper with anger (phase accumulation, so the rate changes smoothly)
    const breathHz = 0.2 + 0.28 * k1 + 0.5 * k3 + 0.5 * k4 + 0.35 * bz;
    this.breathPhase += dt * Math.PI * 2 * breathHz;
    const breath = Math.sin(this.breathPhase) * (0.6 + 0.4 * Math.sin(this.breathPhase * 0.37));
    const breathAmp = 0.004 + 0.012 * k2 + 0.016 * k3 + 0.01 * k4;
    // heartbeat pulse for the veins
    this.heartPhase += dt * Math.PI * 2 * (1.1 + 1.6 * lv);
    const beat = Math.pow(Math.max(0, Math.sin(this.heartPhase)), 3);

    // ---- body: breathing heave, knee bounce, trembling ----
    const shake = (0.0008 * k2 + 0.0035 * k3 + 0.007 * k4) * (1 - 0.55 * shotHeat) + 0.0015 * shotHeat + 0.004 * bz;
    const bounceHz = 2.4 + 1.2 * k3;
    const bounce = k1 * (0.5 + 0.5 * k2) * 0.006 * Math.max(0, Math.sin(time * Math.PI * 2 * bounceHz)) * (0.6 + 0.4 * n3(time, 1.3, 2));
    const b = this.bodyRoot;
    b.position.set(shake * n3(time, 41, 1), bounce + breath * 0.0025 * (1 + k3) + shake * 0.6 * n3(time, 37, 2), shake * 0.5 * n3(time, 29, 3));
    b.rotation.set(breath * breathAmp * 0.9 + this.jolt.x * -1 + shake * 2.2 * n3(time, 33, 4), shake * 1.6 * n3(time, 27, 5), shake * 2.2 * n3(time, 31, 6));
    const heave = 1 + breath * (0.0035 + 0.006 * k3);
    b.scale.set(heave, 1 + breath * (0.004 + 0.007 * k3), heave);

    // ---- brows: slightly lowered -> V-shaped -> hard V ----
    // (the model's rest brows are already a lowered V: +-0.25 rad more is furious)
    const browAng = 0.02 + 0.07 * k1 + 0.08 * k2 + 0.08 * k3 + 0.04 * k4;
    const browTw = 0.012 * k3 * n3(time, 23, 7) + 0.02 * k4 * n3(time, 37, 8);
    if (this.browL) {
      this.browL.rotation.z = this.browBase.lz + this.browLOut * (browAng + browTw);
      this.browL.position.y = this.browBase.ly - 0.004 * (0.5 * k1 + k3);
    }
    if (this.browR) {
      this.browR.rotation.z = this.browBase.rz + this.browROut * (browAng - browTw * 0.7);
      this.browR.position.y = this.browBase.ry - 0.004 * (0.5 * k1 + k3);
    }

    // ---- jaw: shut and clenching -> teeth bared -> snarling ----
    if (this.jaw) {
      this.clenchT -= dt;
      if (this.clenchT <= 0 && lv < 0.6) {
        this.nextClench -= dt;
        if (this.nextClench <= 0) {
          this.clenchT = 0.35;
          this.nextClench = 2.5 + Math.random() * 4 - k1 * 1.5;
        }
      }
      const clench = this.clenchT > 0 ? Math.sin(clamp01(this.clenchT / 0.35) * Math.PI) : 0;
      const open = 0.1 * k3 + 0.11 * k4 + 0.03 * k2 * (0.5 + 0.5 * breath) + 0.035 * k4 * n3(time, 19, 9) * 0.5 + 0.02 * k3 * Math.max(0, breath);
      this.jaw.rotation.x = this.jawBase.x + open - 0.006 * clench;
      this.jaw.rotation.z = this.jawBase.z + 0.01 * clench * n3(time, 40, 10) + 0.012 * k4 * n3(time, 15, 11);
    }

    // ---- lids narrow ----
    if (this.lids) {
      // rest lids are already half closed: +0.2 rad = narrow slits
      const narrow = 0.2 * k1 + 0.45 * k2 + 0.2 * k3;
      const wide = k4 * (0.5 + 0.5 * n3(time, 3, 12)); // the glare opens a little again at the very end
      this.lids.rotation.x = this.lidBase.rx + 0.27 * narrow - 0.07 * wide;
    }

    // ---- eyes: bloodshot, glowing ----
    for (let i = 0; i < this.eyeMats.length; i++) {
      const m = this.eyeMats[i];
      m.color.copy(this.eyeBase[i]).lerp(this.colEyeRed, 0.55 * k2 + 0.3 * k3);
      m.emissive.copy(this.colEyeEmissive);
      m.emissiveIntensity = 0.0 + 0.5 * k3 + 1.4 * k4 + 0.25 * k4 * Math.sin(time * 22) * Math.sin(time * 7.3) + 0.35 * bz * (0.5 + 0.5 * Math.sin(time * 31));
    }

    for (let i = 0; i < this.irisMats.length; i++) {
      const m = this.irisMats[i];
      m.emissive.setRGB(1, 0.45, 0.05);
      m.emissiveIntensity = 0.6 * k3 + 1.0 * k4;
    }

    // ---- skin flush ----
    const flush = 0.7 * sstep(0.12, 0.8, lv) + 0.15 * k4 + 0.04 * k4 * Math.sin(time * 6.5);
    for (let i = 0; i < this.skinMats.length; i++) {
      const m = this.skinMats[i];
      m.color.copy(this.skinBase[i]).lerp(this.colRed, clamp01(flush));
      m.emissive.setRGB(0.55, 0.03, 0.01);
      m.emissiveIntensity = 0.12 * k3 + 0.2 * k4 + 0.04 * k4 * beat;
    }

    // ---- veins ----
    const vein = sstep(0.42, 0.78, lv) * (0.82 + 0.18 * beat) + 0.1 * k4;
    for (let i = 0; i < this.veinMats.length; i++) this.veinMats[i].opacity = clamp01(vein);
    if (this.veins) this.veins.visible = vein > 0.01;

    // ---- hair: grows and flares, flickers like flames at the end ----
    if (this.hair) {
      const flicker = (n3(time, 9, 13) * 0.5 + n3(time, 14, 14) * 0.5) * (0.15 * k3 + 0.55 * k4);
      const grow = 1 + 0.035 * k2 + 0.05 * k3 + 0.06 * k4;
      this.hair.scale.set(this.hairBase.sx * (grow + 0.02 * flicker), this.hairBase.sy * (grow + 0.07 * flicker * (0.5 + k4)), this.hairBase.sz * (grow + 0.02 * flicker));
      this.hair.rotation.z = this.hairBase.rz + (0.012 * k3 + 0.03 * k4) * n3(time, 11, 15);
      this.hair.rotation.x = this.hairBase.rx + (0.012 * k3 + 0.03 * k4) * n3(time, 13, 16);
      for (let i = 0; i < this.hairMats.length; i++) {
        const m = this.hairMats[i];
        m.emissive.copy(this.colHairHot);
        m.emissiveIntensity = k4 * (0.28 + 0.2 * Math.sin(time * 9 + 1) + 0.12 * flicker) + 0.05 * k3;
      }
    }

    // ---- head: trembling + looking at somebody ----
    this.updateHead(dt, time, lv, k1, k2, k3, k4);

    // ---- left hand drums, from "irritated" on ----
    if (this.leftFingers.length) {
      const drum = k1 * (1 - 0.6 * k4);
      for (let i = 0; i < this.leftFingers.length; i++) {
        const ph = time * Math.PI * 2 * (2.6 + 1.0 * k3) - i * 0.9;
        const lift = drum * 0.3 * Math.max(0, Math.sin(ph)) * Math.max(0, Math.sin(ph));
        this.leftFingers[i].quaternion.setFromAxisAngle(this.leftFingerAxis[i], this.leftFingerBase[i] - lift);
      }
    }

    // ---- steam ----
    const rate = 5 * sstep(0.52, 0.85, lv) + 12 * k4 + (this.shooting ? 5 : 0) + 8 * bz; // puffs per second
    this.emitCarry += rate * dt;
    while (this.emitCarry >= 1) {
      this.emitCarry -= 1;
      this.emitSteam(clamp01((lv - 0.5) * 2), false);
    }
  }

  private updateHead(dt: number, time: number, lv: number, k1: number, k2: number, k3: number, k4: number): void {
    const head = this.head;
    if (!head) return;
    const shooting = this.shooting;
    // glances at the one he hates: slow, with a hold, never snapping
    let want = 0;
    if (shooting) want = 1;
    else if (this.hasGlance) {
      this.glanceT -= dt;
      if (this.glanceT <= 0) {
        this.glanceOn = !this.glanceOn;
        const stare = lv > 0.55 ? 0.7 : 0.25;
        this.glanceT = this.glanceOn ? 1.6 + Math.random() * 2.5 + 3 * k3 : 3 + Math.random() * 6 * (1 - stare);
        if (lv < 0.12) this.glanceOn = false;
      }
      want = this.glanceOn || lv > 0.8 ? 0.85 : 0;
    }
    const wSmooth = this.headWeight.step(want, shooting ? 0.28 : 0.8, dt);

    // direction to look at, in the head's parent frame
    let yawT = 0;
    let pitchT = 0;
    if (wSmooth > 0.002) {
      const parent = head.parent;
      if (parent) {
        if (shooting) this.table.localToWorld(this.vT1.copy(this.victim));
        else this.vT1.copy(this.glanceWorld);
        parent.updateWorldMatrix(true, false);
        parent.worldToLocal(this.vT1);
        const dx = this.vT1.x - head.position.x;
        const dz = this.vT1.z - (head.position.z + 0.16);
        const dy = this.vT1.y - (head.position.y + 0.134); // from the eyes
        yawT = clampN(Math.atan2(dx, dz), -0.95, 0.95);
        pitchT = clampN(-Math.atan2(dy, Math.max(0.2, Math.hypot(dx, dz))), -0.35, 0.4);
      }
    }
    // micro twitches: nostril flare-like jerks, tremble
    const twitch = 0.002 + 0.006 * k2 + 0.012 * k3 + 0.03 * k4;
    const jerk = k2 * 0.012 * Math.pow(Math.max(0, n3(time, 2.1, 17)), 6) * 4;
    const yaw = this.yawHead.step(yawT * wSmooth, shooting ? 0.2 : 0.55, dt) + twitch * n3(time, 38, 18);
    const pitch = this.pitchHead.step(pitchT * wSmooth, shooting ? 0.2 : 0.55, dt) + twitch * n3(time, 34, 19) + jerk - 0.04 * k3 * (0.5 + 0.5 * Math.sin(this.breathPhase)) + 0.05 * k4 + 0.02 * k1;
    head.rotation.y = yaw;
    head.rotation.x = this.headBase.x + pitch;
    head.rotation.z = twitch * 0.8 * n3(time, 30, 20) + 0.03 * k2 * wSmooth * (yaw > 0 ? 1 : -1) * Math.min(1, Math.abs(yaw));
  }

  /* ---------------------------------------------------------------------------------------------------------- */
  /*  Bar                                                                                                        */
  /* ---------------------------------------------------------------------------------------------------------- */

  private updateBar(dt: number, time: number, lv: number): void {
    const bar = this.bar;
    const mat = this.barMat;
    if (!bar || !mat) return;
    // fade (reset): out quickly, back in after a moment
    let fadeTo = 1;
    if (this.barHold > 0) {
      this.barHold -= dt;
      fadeTo = 0;
    }
    this.barAlpha += (fadeTo - this.barAlpha) * Math.min(1, dt * (fadeTo === 0 ? 10 : 3));
    mat.opacity = this.barAlpha;

    // redraw only when the displayed level (1% steps) or the state changes
    const q = Math.round(lv * 100) / 100;
    const hotNow = lv > 0.85;
    if (q !== this.barDrawn || hotNow !== this.barDrawnHot) {
      this.barDrawn = q;
      this.barDrawnHot = hotNow;
      this.drawBar(q, hotNow, lv);
    }
    // pulse + shake when about to explode, flash on increases
    const k = sstep(0.85, 1.0, lv);
    const pulse = 1 + 0.07 * k * Math.sin(time * 19) + 0.015 * Math.sin(time * 5) * (lv > 0.5 ? 1 : 0);
    const w = TILT_TUNE.barWidth * pulse;
    const h = (w * BAR_H) / BAR_W;
    bar.scale.set(w, h, 1);
    bar.position.set(this.barBase.x + 0.007 * k * n3(time, 61, 21), this.barBase.y + 0.006 * k * n3(time, 53, 22), this.barBase.z);
    this.flash = Math.max(0, this.flash - dt * 2.4);
    const f = this.barFlash;
    const fm = this.barFlashMat;
    if (f && fm) {
      f.scale.copy(bar.scale);
      f.position.copy(bar.position);
      fm.opacity = (this.flash * 0.5 + 0.12 * k * (0.5 + 0.5 * Math.sin(time * 19))) * this.barAlpha;
    }
  }

  /* ---------------------------------------------------------------------------------------------------------- */
  /*  Gun housekeeping                                                                                           */
  /* ---------------------------------------------------------------------------------------------------------- */

  private updateGunSettle(dt: number): void {
    if (!this.gunSettling && !this.gunReleasing) return;
    const k = 1 - Math.exp(-dt * (this.gunReleasing ? 11 : 13));
    const tp = this.gunReleasing ? this.gunRestPos : this.holdPos;
    const tq = this.gunReleasing ? this.gunRestQuat : this.holdQuat;
    this.gunRoot.position.lerp(tp, k);
    this.gunRoot.quaternion.slerp(tq, k);
    if (this.gunRoot.position.distanceToSquared(tp) < 1e-9 && this.gunRoot.quaternion.angleTo(tq) < 1e-4) {
      this.gunRoot.position.copy(tp);
      this.gunRoot.quaternion.copy(tq);
      this.gunSettling = false;
      this.gunReleasing = false;
    }
  }

  private attachGun(): void {
    const bone = this.arm?.handBone;
    if (!bone || this.gunInHand) return;
    bone.attach(this.gunRoot); // keeps the pose it has now; it then eases into the grip mounting
    this.gunInHand = true;
    this.gunSettling = true;
    this.gunReleasing = false;
  }

  private releaseGun(): void {
    if (!this.gunInHand) return;
    this.table.attach(this.gunRoot);
    this.gunInHand = false;
    this.gunSettling = false;
    this.gunReleasing = true;
  }

  private updateFlash(dt: number): void {
    if (this.flashT > 1) return;
    this.flashT += dt;
    const t = this.flashT;
    const s = this.flashSprite;
    const m = this.flashMat;
    const l = this.flashLight;
    if (t >= 0.2) {
      if (s) s.visible = false;
      if (m) m.opacity = 0;
      if (l) l.intensity = 0;
      this.flashT = 99;
      return;
    }
    if (s && m) {
      const a = t < 0.03 ? 1 : 1 - (t - 0.03) / 0.17;
      m.opacity = clamp01(a);
      s.scale.setScalar((0.26 + 0.12 * Math.min(1, t / 0.04)) * (0.9 + 0.2 * Math.random()));
    }
    if (l) l.intensity = t < 0.08 ? 60 * (1 - t / 0.1) : 0;
  }

  /** the slide kicks back and returns; the trigger finger squeezes before the shot and lets go */
  private updateSlide(dt: number): void {
    const sl = this.slide;
    if (sl && (Math.abs(this.slideSpring.x) > 1e-5 || Math.abs(this.slideSpring.v) > 1e-4)) {
      this.slideSpring.step(dt, 40, 0.5);
      sl.position.z = this.slideZ - this.slideSpring.x;
    } else if (sl && sl.position.z !== this.slideZ) sl.position.z = this.slideZ;
    const tr = this.trigger;
    if (tr) {
      let squeeze = 0;
      if (this.shooting) {
        const t = this.shotT;
        squeeze = win(t, T.fire - 0.3, T.fire) * (1 - win(t, T.fire + 0.05, T.fire + 0.4));
      }
      tr.rotation.x = this.triggerX + 0.4 * squeeze;
    }
  }

  private fireEffects(): void {
    this.slideSpring.v += 2.04;
    const s = this.flashSprite;
    const m = this.flashMat;
    if (s && m) {
      s.visible = true;
      m.opacity = 1;
      m.rotation = Math.random() * 6.28;
      s.scale.setScalar(0.28);
    }
    if (this.flashLight) this.flashLight.intensity = 60;
    this.flashT = 0;
    // smoke from the muzzle
    const mz = this.muzzle ?? this.gunRoot;
    mz.updateWorldMatrix(true, false);
    this.vT1.setFromMatrixPosition(mz.matrixWorld);
    this.table.worldToLocal(this.vT1);
    for (let i = 0; i < 9; i++) {
      this.spawnPuff(
        this.vT1,
        this.vA.x * (0.15 + 0.3 * Math.random()) + (Math.random() - 0.5) * 0.12,
        0.1 + 0.18 * Math.random(),
        this.vA.z * (0.15 + 0.3 * Math.random()) + (Math.random() - 0.5) * 0.12,
        0.03,
        0.2 + 0.1 * Math.random(),
        1.2 + 0.6 * Math.random(),
        0.28,
        0.09,
        0.55 + 0.1 * Math.random(),
      );
    }
    // the body jolts back and the hot breath bursts out
    this.jolt.v += 0.9;
    this.recoilPitch.v += TILT_TUNE.kickPitch / 0.0318;
    this.recoilBack.v += TILT_TUNE.kickBack / 0.0318;
    for (let i = 0; i < 3; i++) this.emitSteam(1, false);
    const cb = this.onFire;
    if (cb) cb();
  }

  /* ---------------------------------------------------------------------------------------------------------- */
  /*  The kill choreography                                                                                      */
  /* ---------------------------------------------------------------------------------------------------------- */

  /** above the rail's inner edge the hand (and the gun) must stay above the rail until the forearm is past it */
  private railClamp(p: THREE.Vector3, k = 1): void {
    const inner = TABLE_A - WRIST_BACK;
    const innerB = TABLE_B - WRIST_BACK;
    const outer = 1.06;
    const q1 = (p.x * p.x) / (inner * inner) + (p.z * p.z) / (innerB * innerB);
    const q2 = (p.x * p.x) / ((TABLE_A + 0.2) * (TABLE_A + 0.2)) + (p.z * p.z) / ((TABLE_B + 0.2) * (TABLE_B + 0.2));
    if (q1 > 1 && q2 < outer) {
      const f = clamp01((Math.sqrt(q1) - 1) * inner / 0.06);
      p.y = lerp(p.y, Math.max(p.y, RAIL_Y + HOVER * f), k);
    }
  }

  /** aims the barrel at the victim from a palm point: the muzzle sits at palm + n*(offN+mx) + c*my + a*(offA+mz) and a points from it to the victim */
  private solveAim(H: THREE.Vector3, roll: number, out: THREE.Vector3): void {
    const g = TILT_TUNE.grip;
    if (out.lengthSq() < 0.5) out.copy(this.aimRest);
    for (let i = 0; i < 4; i++) {
      this.handBasis(out, roll, this.vN, this.vC);
      this.vM
        .copy(H)
        .addScaledVector(this.vN, g.offN + this.muz.x)
        .addScaledVector(this.vC, g.offC + this.muz.y)
        .addScaledVector(out, g.offA + this.muz.z);
      out.copy(this.victim).sub(this.vM);
      if (out.lengthSq() < 1e-6) out.copy(this.aimRest);
      out.normalize();
    }
  }

  /** a rotated towards b by t (0..1), shortest arc, allocation free */
  private slerpDir(a: THREE.Vector3, b: THREE.Vector3, t: number, out: THREE.Vector3): void {
    this.qA.setFromUnitVectors(a, b);
    this.qB.identity().slerp(this.qA, t);
    out.copy(a).applyQuaternion(this.qB);
  }

  private updateShot(dt: number, time: number): void {
    const arm = this.arm;
    if (!arm) {
      this.shooting = false;
      return;
    }
    this.shotT += dt;
    const t = this.shotT;
    if (t >= T.end) {
      this.finishShot();
      return;
    }
    const lv = clamp01(this.lv.v);
    const tg = T.aim - T.grab;
    const tReach = T.grab + 0.5 * tg;
    const tDesc = T.grab + 0.73 * tg;
    const tClose = T.grab + 0.96 * tg;

    // ---- body swivel towards the victim (the chair turns) ----
    const sw = clamp01(win(t, T.aim + 0.1, T.hold - 0.1) - win(t, T.back + 0.1, T.back + 0.95));
    this.swivelNow = this.swivelAngle * sw;
    this.group.rotation.y = this.yaw0 + this.swivelNow;
    this.group.updateWorldMatrix(true, true);

    // ---- shoulder, and the point where the extended hand will be ----
    arm.getShoulder(this.vS);
    this.vA2.copy(this.victim).sub(this.vS);
    if (this.vA2.lengthSq() < 1e-6) this.vA2.copy(this.aimRest);
    this.vA2.normalize();
    this.vE.copy(this.vS).addScaledVector(this.vA2, TILT_TUNE.extend * arm.naturalReach);

    // ---- phases: hand target H, hand axis a, roll, grip, arm weight, lean ----
    const H = this.vH;
    const a = this.vA;
    let roll = 0;
    let grip = 0;
    let w = 1;
    let leanT = 0.4;
    let aimsAtVictim = false;

    if (t < T.aim) {
      // ---- grab ----
      if (t < tReach) {
        const u = win(t, T.grab, tReach);
        H.lerpVectors(this.h0, this.hoverPalm, u);
        H.y += 0.06 * Math.sin(Math.PI * u);
        this.slerpDir(this.aim0, this.aimRest, u, a);
        w = this.startIk ? 1 : ease(t / (0.7 * (tReach - T.grab)));
        grip = 0;
        this.railClamp(H, win(u, 0, 0.3));
        this.railDone = true;
      } else if (t < tDesc) {
        const u = win(t, tReach, tDesc);
        H.lerpVectors(this.hoverPalm, this.graspPalm, u);
        a.copy(this.aimRest);
        grip = 0.12 * u;
      } else {
        const u = win(t, tDesc, tClose);
        H.copy(this.graspPalm);
        a.copy(this.aimRest);
        grip = lerp(0.12, 1, u);
        if (u > 0.55) this.attachGun();
      }
      if (!this.railDone) this.railClamp(H);
      this.railDone = false;
    } else if (t < T.hold) {
      // ---- aim: lift straight up, then swing out to the victim while the wrist rolls the gun upright ----
      const ua = (t - T.aim) / (T.hold - T.aim);
      const raise = win(ua, 0, 0.36);
      const swing = win(ua, 0.26, 1);
      this.vT2.copy(this.graspPalm);
      this.vT2.y += 0.16 * raise;
      H.lerpVectors(this.vT2, this.vE, swing);
      H.y += 0.045 * Math.sin(Math.PI * swing);
      roll = (Math.PI / 2) * win(ua, 0.12, 0.8);
      this.solveAim(H, roll, this.vT3);
      this.slerpDir(this.aimRest, this.vT3, win(ua, 0.22, this.victimIsCamera ? 1 : 0.95), a);
      grip = 1;
      leanT = 0.35 * (1 - swing) + 0.1;
      aimsAtVictim = true;
      this.railClamp(H);
    } else if (t < T.back) {
      // ---- hold, bang, droop ----
      roll = Math.PI / 2;
      grip = 1;
      leanT = 0.1;
      const hu = clamp01((t - T.hold) / (T.fire - T.hold));
      const droop = win(t, T.fire + 0.85, T.down);
      H.copy(this.vE);
      H.y -= 0.1 * droop;
      // the arm tires: it creeps down a little even before the shot
      H.y -= 0.004 * hu;
      this.solveAim(H, roll, a);
      aimsAtVictim = true;
      // tremble (grows with anger and as the moment comes), then settles after the shot
      const tremAmp = lerp(TILT_TUNE.trembleMin, TILT_TUNE.trembleMax, lv) * (0.5 + 0.5 * hu) * (t < T.fire ? 1 : 0.5 + 0.5 * (1 - win(t, T.fire, T.fire + 0.8)));
      this.handBasis(a, roll, this.vN, this.vC);
      a.addScaledVector(this.vN, tremAmp * n3(time, 47, 31)).addScaledVector(this.vC, tremAmp * n3(time, 43, 32)).normalize();
      H.addScaledVector(this.vN, tremAmp * 0.12 * n3(time, 29, 33)).addScaledVector(this.vC, tremAmp * 0.12 * n3(time, 25, 34));
      // droop: the muzzle sags towards the floor
      if (droop > 0) {
        a.y -= 0.65 * droop;
        a.normalize();
        roll = Math.PI / 2 - 0.35 * droop;
      }
      // the bang
      if (!this.firedYet && t >= T.fire) {
        this.firedYet = true;
        this.fireEffects();
      }
      if (this.firedYet) {
        this.recoilPitch.step(dt, 18, 0.45);
        this.recoilBack.step(dt, 18, 0.45);
        this.handBasis(a, roll, this.vN, this.vC);
        const p = this.recoilPitch.x;
        a.multiplyScalar(Math.cos(p)).addScaledVector(this.vC, Math.sin(p)).normalize();
        H.addScaledVector(a, -this.recoilBack.x);
      }
      this.jolt.step(dt, 14, 0.4);
      // the long exhale
      if (!this.exhaled && t >= T.fire + 0.9) {
        this.exhaled = true;
        for (let i = 0; i < 10; i++) this.emitSteam(1, true);
      }
      this.railClamp(H);
    } else {
      // ---- holster: swing back over the gun, lay it down, let go, come home ----
      const th = T.end - T.back;
      const s = t - T.back;
      const tSwing = 0.34 * th;
      const tLay = 0.5 * th;
      const tOpen = 0.62 * th;
      this.jolt.step(dt, 14, 0.4);
      this.recoilPitch.step(dt, 18, 0.45);
      this.recoilBack.step(dt, 18, 0.45);
      if (s < tSwing) {
        const u = ease(s / tSwing);
        // from the drooped extended arm to over the gun, roll back to palm-down
        this.vT2.copy(this.vE);
        this.vT2.y -= 0.1;
        H.lerpVectors(this.vT2, this.hoverPalm, u);
        H.y += 0.05 * Math.sin(Math.PI * u);
        roll = (Math.PI / 2 - 0.35) * (1 - u);
        this.solveAim(this.vT2, Math.PI / 2 - 0.35, this.vT3);
        this.vT3.y -= 0.65;
        this.vT3.normalize();
        this.slerpDir(this.vT3, this.aimRest, u, a);
        grip = 1;
        leanT = 0.1 + 0.3 * u;
      } else if (s < tLay) {
        const u = ease((s - tSwing) / (tLay - tSwing));
        H.lerpVectors(this.hoverPalm, this.graspPalm, u);
        a.copy(this.aimRest);
        roll = 0;
        grip = 1;
        leanT = 0.45;
      } else if (s < tOpen) {
        const u = ease((s - tLay) / (tOpen - tLay));
        H.copy(this.graspPalm);
        a.copy(this.aimRest);
        roll = 0;
        grip = 1 - u;
        leanT = 0.45;
        if (u > 0.35) this.releaseGun();
      } else {
        // home: up and back to where the hand started
        const u = ease((s - tOpen) / (th - tOpen));
        H.lerpVectors(this.graspPalm, this.h0, u);
        H.y += 0.1 * Math.sin(Math.PI * Math.min(1, u * 1.15)) * (1 - u * 0.4);
        this.slerpDir(this.aimRest, this.aim0, u, a);
        roll = 0;
        grip = 0;
        leanT = 0.45 * (1 - u);
        this.lean = Math.min(this.lean, 0.5 * (1 - u) * (1 - u));
        w = this.startIk ? 1 : 1 - ease((u - 0.35) / 0.65);
        this.railClamp(H, 1 - win(u, 0.7, 1));
        this.railDone = true;
      }
      if (!this.railDone) this.railClamp(H);
      this.railDone = false;
    }

    // ---- lean: bend forward from the hips to reach, smoothly ----
    const lt = clamp01((this.shoulderBase.distanceTo(H) - arm.naturalReach * 0.9) / 0.3);
    const leanWant = Math.min(0.6, Math.max(lt * (t < T.aim || t >= T.back ? 1 : 0.4), leanT * (t < T.aim || t >= T.back ? 1 : 0.3)));
    this.lean += (leanWant - this.lean) * Math.min(1, dt * 5);

    // ---- drive the arm ----
    this.fingerGrip.step(grip, 0.06, dt);
    arm.setGrip(this.fingerGrip.v);
    arm.setHandAim(a, roll);
    arm.setPose(H, w, this.lean);
    if (aimsAtVictim && arm.clamped) {
      // the hand could not get to the point (out of reach): aim from where it really is
      arm.getHandPosition(this.vT1);
      this.solveAim(this.vT1, roll, a);
      arm.setHandAim(a, roll);
      arm.setPose(H, w, this.lean);
    }
  }

  private finishShot(): void {
    const arm = this.arm;
    this.shooting = false;
    this.group.rotation.y = this.yaw0;
    this.swivelNow = 0;
    if (this.gunInHand) this.releaseGun();
    this.snapGunToRest();
    if (arm) {
      arm.setHandAim(null, 0);
      arm.setGrip(0);
      if (!this.startIk) arm.setPose(this.vT1.set(0, 0, 0), 0, 0);
      else arm.setPose(this.h0, 1, 0);
    }
    this.lean = 0;
    this.jolt.reset();
    this.recoilPitch.reset();
    this.recoilBack.reset();
    this.headWeight.v = Math.min(this.headWeight.v, 1);
  }

  private snapGunToRest(): void {
    if (this.gunRoot.parent !== this.table) this.table.attach(this.gunRoot);
    this.gunRoot.position.copy(this.gunRestPos);
    this.gunRoot.quaternion.copy(this.gunRestQuat);
    this.gunInHand = false;
    this.gunSettling = false;
    this.gunReleasing = false;
  }

  private abortShot(): void {
    const arm = this.arm;
    this.shooting = false;
    this.group.rotation.y = this.yaw0;
    this.swivelNow = 0;
    this.snapGunToRest();
    if (arm) {
      arm.setHandAim(null, 0);
      arm.setGrip(0);
      arm.setPose(this.vT1.set(0, 0, 0), 0, 0);
    }
    this.lean = 0;
    this.jolt.reset();
    this.recoilPitch.reset();
    this.recoilBack.reset();
    this.flashT = 99;
    this.slideSpring.reset();
    if (this.flashSprite) this.flashSprite.visible = false;
    if (this.flashLight) this.flashLight.intensity = 0;
  }
}
