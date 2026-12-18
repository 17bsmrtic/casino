/**
 * poker-arms.ts - arm rigging + IK for the four static glTF poker characters (pug, fox, whale, fish).
 *
 * Call createArmRig() ONCE per seated character after its glTF is loaded and added to the scene graph
 * (positions of parents may still change afterwards: all conversions use live matrices).
 *
 * What it does:
 *  - finds the arm meshes of the character's RIGHT (-x) arm by name (see ARM_DEFS in poker-arms-math.ts),
 *  - replaces each of them with a THREE.SkinnedMesh (same name, material, shadow flags, geometry baked into
 *    the space of the meshes' common parent) bound to ONE shared Skeleton:
 *        bone 0 root (identity), 1 shoulder, 2 elbow, 3 wrist/hand, 4.. fox fingers
 *    Bones are all direct children of the root bone and their matrices are written by us
 *    (matrixAutoUpdate = false) so telescoping stretch can never shear child bones.
 *  - leaves every other node (heads, other arm, tail, ...) untouched, so scene code that finds
 *    nodes by name keeps working.
 *
 * Only standard three core API is used (SkinnedMesh, Skeleton, Bone, BufferAttribute, Matrix4, Vector3).
 */
import * as THREE from 'three';
import { ARM_DEFS, ArmSolver, bindPivot, boneCount, computeSkinWeights, geom } from './poker-arms-math';
import type { ArmDef, ArmSeat } from './poker-arms-math';

export type { ArmSeat } from './poker-arms-math';

export interface ArmRig {
  readonly seat: ArmSeat;
  /** Max reachable distance (metres, model space) from the shoulder joint to the palm contact point,
   *  INCLUDING the arm's telescoping stretch (targets beyond it are clamped, the hand stops at `reach`). */
  readonly reach: number;
  /** Same without any stretch (natural, un-cartoony reach). */
  readonly naturalReach: number;
  /** Aim the working hand. `target` is in the space of `frame` = where the PALM CONTACT POINT (centre of the
   *  underside of the hand / fin / paw, so y = felt height puts the hand flat on the felt) should be.
   *  `weight` blends the authored rest pose (0) into the IK pose (1). `lean` 0..1 slides the whole model forward
   *  (+z of the model) by up to MAX_LEAN metres. Call every frame; allocation free. */
  setPose(target: THREE.Vector3, weight: number, lean: number): void;
  /** Palm contact point right now, in `frame` space (attach carried chips here). */
  getHandPosition(out: THREE.Vector3): THREE.Vector3;
  /** Rest palm position in `frame` space (with the current lean). */
  getRestHand(out: THREE.Vector3): THREE.Vector3;
  /** Shoulder joint in `frame` space (with the current lean). */
  getShoulder(out: THREE.Vector3): THREE.Vector3;
  /** 0 open flat .. 1 curled fingers (only the fox and the tilt monster have finger meshes; ignored by the others). */
  setGrip(amount: number): void;
  /** Takes over the hand orientation (tilt monster, to aim a pistol): from the next setPose the hand axis (wrist ->
   *  fingertips) points along `dir` (a direction in `frame` space; copied, need not be normalised) and the palm side is
   *  rolled `roll` radians from straight down about it (0 = palm down, +PI/2 = palm faces the character's +x side).
   *  Pass null to return to the levelled hand. Allocation free. */
  setHandAim(dir: THREE.Vector3 | null, roll: number): void;
  /** The wrist bone: objects parented to it follow the hand exactly (rest pose = identity rotation, origin at the wrist joint). Null when the seat has no wrist bone. */
  readonly handBone: THREE.Bone | null;
  /** Rest pose constants in rigRoot (glTF scene) space, used to mount props in the hand: wrist joint, palm contact point and the
   *  rest hand basis (a = wrist -> fingertips, n = palm side, c = a x n; unit vectors). */
  readonly restWrist: Readonly<[number, number, number]>;
  readonly restPalm: Readonly<[number, number, number]>;
  readonly restHandBasis: Readonly<[[number, number, number], [number, number, number], [number, number, number]]>;
  /** Current hand axis (wrist -> fingertips) in `frame` space. */
  getHandAxis(out: THREE.Vector3): THREE.Vector3;
  /** Restores the original static meshes and removes bones / skinned meshes / the lean offset. */
  dispose(): void;

  /* ---- extras ---- */
  /** The skinned replacement meshes (same `name`s as the originals). */
  readonly skinnedMeshes: readonly THREE.SkinnedMesh[];
  /** Meshes that are carried in the working hand (fish: the -x card). Hide them if you do not want them to follow. */
  readonly heldProps: readonly THREE.Object3D[];
  readonly skeleton: THREE.Skeleton;
  /** Telescoping factor used by the last setPose (1 = natural arm). */
  readonly stretch: number;
  /** True if the last target was farther than `reach` (hand was clamped). */
  readonly clamped: boolean;
  /** Changes how far the arm may telescope (1 = rigid). `null` restores the character's own limit. For cartoon tricks, e.g. the
   *  Fox's arm stretching across the table to steal a card. */
  setMaxStretch(s: number | null): void;
}

export interface ArmRigOptions {
  /** Override the per-character max telescoping stretch (1 = rigid arm). */
  maxStretch?: number;
  /** Override levelling of the hand (0 keep rest orientation .. 1 palm down / fingers horizontal). */
  flatten?: number;
  /** Move the model with `lean` (default true). Set false if you move the model yourself. */
  applyLean?: boolean;
}

/** Maximum forward slide (metres, model +z) for lean = 1. */
export const MAX_LEAN = 0.12;
/** Maximum forward bend of the body (radians) for lean = 1, and the height of the hips above the seat (model space). */
export const MAX_BEND = 0.34;
const HIP_Y = 0.05;

const HELD_PROPS = new Set(['Q_Card0', 'Q_CardB0', 'Q_CardG0']);

const _v1 = new THREE.Vector3();

function relMatrix(obj: THREE.Object3D, root: THREE.Object3D, out: THREE.Matrix4): THREE.Matrix4 {
  out.identity();
  let o: THREE.Object3D | null = obj;
  while (o && o !== root) {
    o.updateMatrix();
    out.premultiply(o.matrix);
    o = o.parent;
  }
  return out;
}

function isIdentity(m: THREE.Matrix4, eps = 1e-4): boolean {
  const e = m.elements;
  for (let i = 0; i < 16; i++) {
    const want = i % 5 === 0 ? 1 : 0;
    if (Math.abs(e[i] - want) > eps) return false;
  }
  return true;
}

export function createArmRig(
  seat: ArmSeat,
  model: THREE.Object3D,
  frame: THREE.Object3D,
  options: ArmRigOptions = {},
): ArmRig | null {
  const base = ARM_DEFS[seat];
  if (!base) return null;
  const prev = (model.userData as { pokerArmRig?: ArmRig }).pokerArmRig;
  if (prev) prev.dispose();

  const def: ArmDef = { ...base };
  if (options.maxStretch !== undefined) def.maxStretch = Math.max(1, options.maxStretch);
  if (options.flatten !== undefined) def.flatten = Math.min(1, Math.max(0, options.flatten));
  const applyLean = options.applyLean !== false;
  const defaultStretch = def.maxStretch;

  // --- locate the arm meshes -------------------------------------------------------------------
  model.updateMatrixWorld(true);
  const found = new Map<string, THREE.Mesh>();
  model.traverse((o: THREE.Object3D) => {
    const m = o as THREE.Mesh;
    if (m.isMesh && !(m as unknown as THREE.SkinnedMesh).isSkinnedMesh && !found.has(m.name)) found.set(m.name, m);
  });
  const meshes: THREE.Mesh[] = [];
  for (const part of def.parts) {
    const m = found.get(part.name);
    if (!m) {
      console.warn(`[poker-arms] ${seat}: mesh "${part.name}" not found, arm rig disabled`);
      return null;
    }
    meshes.push(m);
  }

  // --- rig space: the common parent of the arm meshes (follows any sway applied to it) -----------
  let rigRoot: THREE.Object3D = meshes[0].parent ?? model;
  for (const m of meshes) if (m.parent !== rigRoot) rigRoot = model;
  if (rigRoot !== model) {
    // the joint constants are measured in glTF scene space: the common parent must be an identity node
    const c = relMatrix(rigRoot, model, new THREE.Matrix4());
    if (!isIdentity(c)) rigRoot = model;
  }

  // --- bones + skeleton ---------------------------------------------------------------------------
  const solver = new ArmSolver(def);
  const nb = boneCount(def);
  const bones: THREE.Bone[] = [];
  const inverses: THREE.Matrix4[] = [];
  for (let i = 0; i < nb; i++) {
    const b = new THREE.Bone();
    b.name = ['ArmRoot', 'ArmShoulder', 'ArmElbow', 'ArmWrist', 'ArmFinger0', 'ArmFinger1', 'ArmFinger2', 'ArmFinger3'][i] ?? `ArmBone${i}`;
    if (i > 0) {
      b.matrixAutoUpdate = false;
      b.matrix.fromArray(solver.mats[i] as unknown as number[]);
    }
    bones.push(b);
    const p = bindPivot(def, i);
    inverses.push(new THREE.Matrix4().makeTranslation(-p[0], -p[1], -p[2]));
  }
  rigRoot.add(bones[0]);
  for (let i = 1; i < nb; i++) bones[0].add(bones[i]);
  const skeleton = new THREE.Skeleton(bones, inverses);
  const identity = new THREE.Matrix4();

  // --- replace the static meshes with skinned ones ---------------------------------------------------
  const skinned: THREE.SkinnedMesh[] = [];
  const originals: { mesh: THREE.Mesh; parent: THREE.Object3D }[] = [];
  const held: THREE.Object3D[] = [];
  const rel = new THREE.Matrix4();
  for (let k = 0; k < meshes.length; k++) {
    const src = meshes[k];
    const part = def.parts[k];
    relMatrix(src, rigRoot, rel);
    const geo = src.geometry.clone();
    geo.applyMatrix4(rel);
    const posAttr = geo.getAttribute('position');
    const n = posAttr.count;
    const pos = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      pos[i * 3] = posAttr.getX(i);
      pos[i * 3 + 1] = posAttr.getY(i);
      pos[i * 3 + 2] = posAttr.getZ(i);
    }
    const idx = new Uint16Array(n * 4);
    const wgt = new Float32Array(n * 4);
    computeSkinWeights(def, pos, part.bind, idx, wgt);
    geo.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(idx, 4));
    geo.setAttribute('skinWeight', new THREE.Float32BufferAttribute(wgt, 4));

    const mat = src.material;
    // old three (< r130) needs the flag on the material, newer versions ignore it
    for (const mm of Array.isArray(mat) ? mat : [mat]) if ('skinning' in mm) (mm as unknown as { skinning: boolean }).skinning = true;

    const sm = new THREE.SkinnedMesh(geo, mat);
    sm.name = src.name;
    sm.userData = { ...src.userData, pokerArmOriginal: src.uuid };
    sm.castShadow = src.castShadow;
    sm.receiveShadow = src.receiveShadow;
    sm.renderOrder = src.renderOrder;
    sm.visible = src.visible;
    sm.layers.mask = src.layers.mask;
    sm.frustumCulled = false; // bones move the vertices far outside the bind-pose bounding box
    rigRoot.add(sm);
    sm.bind(skeleton, identity); // bind matrix identity: geometry is already in rigRoot space
    const parent = src.parent as THREE.Object3D;
    originals.push({ mesh: src, parent });
    parent.remove(src);
    skinned.push(sm);
    if (HELD_PROPS.has(src.name)) held.push(sm);
  }

  // --- runtime state ------------------------------------------------------------------------------
  let grip = 0;
  let aimOn = false;
  let aimRoll = 0;
  const aimDir = new THREE.Vector3();
  const aimInv = new THREE.Matrix4();
  let leanApplied = 0; // current bend (0..1)
  let disposed = false;

  function writeBones(): void {
    for (let i = 1; i < nb; i++) {
      bones[i].matrix.fromArray(solver.mats[i] as unknown as number[]);
      bones[i].matrixWorldNeedsUpdate = true;
    }
  }

  // The body bends forward from the hips (a rotation about the model's x axis) instead of sliding: 0..1 -> 0..MAX_BEND.
  const basePos = model.position.clone();
  const baseQuat = model.quaternion.clone();
  const bendQ = new THREE.Quaternion();
  const bendAxis = new THREE.Vector3(1, 0, 0);
  function applyLeanTo(newLean: number): void {
    if (!applyLean || newLean === leanApplied) return;
    leanApplied = newLean;
    const th = newLean * MAX_BEND;
    bendQ.setFromAxisAngle(bendAxis, th);
    model.quaternion.copy(baseQuat).multiply(bendQ);
    // keep the hips where they are: p = pivot - R * pivot, the pivot being at height HIP_Y on the model's own axis
    _v1.set(0, HIP_Y * (1 - Math.cos(th)), -HIP_Y * Math.sin(th)).multiply(model.scale).applyQuaternion(baseQuat);
    model.position.copy(basePos).add(_v1);
  }

  function modelSpacePoint(out: THREE.Vector3): THREE.Vector3 {
    // `out` is in frame space -> world -> rigRoot space
    frame.updateWorldMatrix(true, false);
    frame.localToWorld(out);
    rigRoot.updateWorldMatrix(true, false);
    return rigRoot.worldToLocal(out);
  }
  function toFrame(out: THREE.Vector3): THREE.Vector3 {
    // `out` is in rigRoot space -> world -> frame space
    rigRoot.updateWorldMatrix(true, false);
    rigRoot.localToWorld(out);
    frame.updateWorldMatrix(true, false);
    return frame.worldToLocal(out);
  }

  const rig: ArmRig = {
    seat,
    reach: solver.reach,
    naturalReach: solver.naturalReach,
    skinnedMeshes: skinned,
    heldProps: held,
    skeleton,
    get stretch() {
      return solver.stretch;
    },
    get clamped() {
      return solver.clamped;
    },
    setPose(target, weight, lean) {
      if (disposed) return;
      applyLeanTo(Math.min(1, Math.max(0, lean)));
      solver.aimActive = aimOn && weight > 1e-5;
      if (solver.aimActive) {
        // frame-space direction -> world -> rigRoot space (live matrices, so the lean and any sway are included)
        frame.updateWorldMatrix(true, false);
        rigRoot.updateWorldMatrix(true, false);
        aimInv.copy(rigRoot.matrixWorld).invert();
        _v1.copy(aimDir).transformDirection(frame.matrixWorld).transformDirection(aimInv);
        solver.aim[0] = _v1.x;
        solver.aim[1] = _v1.y;
        solver.aim[2] = _v1.z;
        _v1.set(0, -1, 0).transformDirection(aimInv); // the world's down in model space (the roll is measured from it)
        solver.aimDown[0] = _v1.x;
        solver.aimDown[1] = _v1.y;
        solver.aimDown[2] = _v1.z;
        solver.aimRoll = aimRoll;
      }
      if (weight <= 1e-5) {
        solver.solve(0, 0, 0, 0, grip);
      } else {
        _v1.copy(target);
        modelSpacePoint(_v1);
        solver.solve(_v1.x, _v1.y, _v1.z, weight, grip);
      }
      writeBones();
    },
    getHandPosition(out) {
      out.set(solver.palm[0], solver.palm[1], solver.palm[2]);
      return toFrame(out);
    },
    getRestHand(out) {
      out.set(def.P[0], def.P[1], def.P[2]);
      return toFrame(out);
    },
    getShoulder(out) {
      out.set(def.S[0], def.S[1], def.S[2]);
      return toFrame(out);
    },
    setHandAim(dir, roll) {
      if (dir) {
        aimOn = dir.lengthSq() > 1e-12;
        if (aimOn) aimDir.copy(dir).normalize();
      } else aimOn = false;
      aimRoll = roll;
    },
    handBone: bones.length > 3 ? bones[3] : null,
    restWrist: [def.W[0], def.W[1], def.W[2]],
    restPalm: [def.P[0], def.P[1], def.P[2]],
    restHandBasis: (() => {
      const F = geom(def).F0; // row-major, columns = [a, n, c]
      return [
        [F[0], F[3], F[6]],
        [F[1], F[4], F[7]],
        [F[2], F[5], F[8]],
      ] as [[number, number, number], [number, number, number], [number, number, number]];
    })(),
    getHandAxis(out) {
      // bone 3 matrix rotates the rest hand frame; its first rest axis is a
      const F = geom(def).F0;
      const e = bones[3].matrix.elements; // rigRoot space
      const ax = F[0], ay = F[3], az = F[6];
      _v1.set(e[0] * ax + e[4] * ay + e[8] * az, e[1] * ax + e[5] * ay + e[9] * az, e[2] * ax + e[6] * ay + e[10] * az);
      rigRoot.updateWorldMatrix(true, false);
      frame.updateWorldMatrix(true, false);
      _v1.transformDirection(rigRoot.matrixWorld);
      aimInv.copy(frame.matrixWorld).invert();
      return out.copy(_v1.transformDirection(aimInv));
    },
    setMaxStretch(s) {
      def.maxStretch = s === null ? defaultStretch : Math.max(1, s);
    },
    setGrip(amount) {
      grip = Math.min(1, Math.max(0, amount));
      solver.setGrip(grip);
      writeBones();
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      applyLeanTo(0);
      for (const sm of skinned) {
        sm.parent?.remove(sm);
        sm.geometry.dispose();
      }
      for (let i = originals.length - 1; i >= 0; i--) {
        const o = originals[i];
        o.parent.add(o.mesh);
      }
      for (let i = nb - 1; i >= 0; i--) bones[i].parent?.remove(bones[i]);
      skeleton.dispose();
      delete (model.userData as { pokerArmRig?: ArmRig }).pokerArmRig;
    },
  };
  (model.userData as { pokerArmRig?: ArmRig }).pokerArmRig = rig;
  return rig;
}
