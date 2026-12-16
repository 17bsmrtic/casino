/**
 * THE VELVET ROOM: private high-stakes poker salon furnishing (grand table, chairs, chandelier, cabinets, credenza,
 * armchairs, chaise, sculpture, bar cart, plants, rug, lighting). Everything is procedural (canvas textures, primitives).
 * Lounge-local coordinates: +x east, +z towards the casino (door side), -z back wall, y up. Pieces are authored facing
 * local +z and placed with a yaw (rotation about y: local +z maps to world (sin yaw, cos yaw)).
 * The salon walls/floor/ceiling are built by someone else; this file never touches them.
 */
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { LoungeBuilder, LoungeKit, SALON } from './lounge-types';

const TAU = Math.PI * 2;
type V3 = number[];
type Ctx2 = CanvasRenderingContext2D;

function rng(seed: number): () => number {
  let s = seed >>> 0;
  return (): number => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/* ------------------------------------------------------------------------------------------------ geometry */
const bx = (w: number, h: number, d: number): THREE.BufferGeometry => new THREE.BoxGeometry(w, h, d);
const cy = (rt: number, rb: number, h: number, seg = 12): THREE.BufferGeometry => new THREE.CylinderGeometry(rt, rb, h, seg, 1);
const sph = (r: number, ws = 10, hs = 8): THREE.BufferGeometry => new THREE.SphereGeometry(r, ws, hs);
const lathe = (pts: number[][], seg = 12): THREE.BufferGeometry =>
  new THREE.LatheGeometry(
    pts.map((p: number[]) => new THREE.Vector2(p[0], p[1])),
    seg,
  );
const UNIT_CYL: THREE.BufferGeometry = cy(1, 1, 1, 6);
const UP = new THREE.Vector3(0, 1, 0);

/** Soft rounded box: BoxGeometry with remapped vertices (keeps the box UVs, smooth normals). */
function rbox(w: number, h: number, d: number, r: number): THREE.BufferGeometry {
  const g = new THREE.BoxGeometry(1, 1, 1, 4, 4, 4);
  const H = [w / 2, h / 2, d / 2];
  const rr = Math.min(r, H[0] * 0.95, H[1] * 0.95, H[2] * 0.95);
  const pos = g.getAttribute('position') as THREE.BufferAttribute;
  const nor = g.getAttribute('normal') as THREE.BufferAttribute;
  const v = [0, 0, 0];
  for (let i = 0; i < pos.count; i++) {
    v[0] = pos.getX(i);
    v[1] = pos.getY(i);
    v[2] = pos.getZ(i);
    const p = [0, 0, 0];
    const dv = [0, 0, 0];
    let len = 0;
    for (let a = 0; a < 3; a++) {
      const k = Math.round((v[a] + 0.5) * 4);
      const q = rr / H[a];
      const T = [-1, -1 + 0.5 * q, 0, 1 - 0.5 * q, 1];
      v[a] = T[k] * H[a];
      const lim = H[a] - rr;
      p[a] = Math.max(-lim, Math.min(lim, v[a]));
      dv[a] = v[a] - p[a];
      len += dv[a] * dv[a];
    }
    len = Math.sqrt(len);
    if (len > 1e-9) {
      for (let a = 0; a < 3; a++) {
        dv[a] /= len;
        v[a] = p[a] + dv[a] * rr;
      }
      nor.setXYZ(i, dv[0], dv[1], dv[2]);
    }
    pos.setXYZ(i, v[0], v[1], v[2]);
  }
  pos.needsUpdate = true;
  nor.needsUpdate = true;
  return g;
}

/** Concatenate (indexed or not) geometries, each with its own matrix, into one non-indexed geometry. */
function mergeInto(list: { g: THREE.BufferGeometry; m: THREE.Matrix4 }[]): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  let n = 0;
  for (const it of list) {
    const ng = it.g.index ? it.g.toNonIndexed() : it.g.clone();
    ng.applyMatrix4(it.m);
    parts.push(ng);
    n += ng.getAttribute('position').count;
  }
  const pos = new Float32Array(n * 3);
  const nor = new Float32Array(n * 3);
  const uv = new Float32Array(n * 2);
  let o = 0;
  for (const p of parts) {
    const pp = p.getAttribute('position');
    const pn = p.getAttribute('normal');
    const pu = p.getAttribute('uv');
    pos.set(pp.array as Float32Array, o * 3);
    if (pn) nor.set(pn.array as Float32Array, o * 3);
    if (pu) uv.set(pu.array as Float32Array, o * 2);
    o += pp.count;
    p.dispose();
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  out.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  out.computeBoundingSphere();
  return out;
}

const _q = new THREE.Quaternion();
const _e = new THREE.Euler(0, 0, 0, 'YXZ');
const _v = new THREE.Vector3();
const _s = new THREE.Vector3();
const _col = new THREE.Color();

/** compose a matrix from position / euler rotation / scale */
function mat4(p: V3, r: V3 = [0, 0, 0], s: V3 = [1, 1, 1]): THREE.Matrix4 {
  _e.set(r[0], r[1], r[2], 'YXZ');
  _q.setFromEuler(_e);
  _v.set(p[0], p[1], p[2]);
  _s.set(s[0], s[1], s[2]);
  return new THREE.Matrix4().compose(_v, _q, _s);
}

/** Collects geometry per material (merged into one mesh each). Supports a push/pop yaw frame stack. */
class Builder {
  private groups = new Map<THREE.Material, { g: THREE.BufferGeometry; m: THREE.Matrix4 }[]>();
  private base = new THREE.Matrix4();
  private stack: THREE.Matrix4[] = [];
  private d = new THREE.Vector3();
  private qq = new THREE.Quaternion();
  private vv = new THREE.Vector3();
  private ss = new THREE.Vector3();

  push(x = 0, y = 0, z = 0, yaw = 0): this {
    this.stack.push(this.base.clone());
    const l = new THREE.Matrix4().makeRotationY(yaw);
    l.setPosition(x, y, z);
    this.base.multiply(l);
    return this;
  }
  pop(): this {
    this.base.copy(this.stack.pop() as THREE.Matrix4);
    return this;
  }
  private put(g: THREE.BufferGeometry, mat: THREE.Material, m: THREE.Matrix4): void {
    let l = this.groups.get(mat);
    if (!l) {
      l = [];
      this.groups.set(mat, l);
    }
    l.push({ g, m });
  }
  add(g: THREE.BufferGeometry, mat: THREE.Material, p: V3 = [0, 0, 0], r: V3 = [0, 0, 0], s: V3 = [1, 1, 1]): this {
    this.put(g, mat, mat4(p, r, s).premultiply(this.base));
    return this;
  }
  /** unit cylinder (radius 1 / height 1) stretched between two local points */
  between(mat: THREE.Material, a: V3, b: V3, radius: number): this {
    this.d.set(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
    const len = this.d.length();
    if (len < 1e-6) return this;
    this.d.multiplyScalar(1 / len);
    this.qq.setFromUnitVectors(UP, this.d);
    this.vv.set((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2);
    this.ss.set(radius, len, radius);
    this.put(UNIT_CYL, mat, new THREE.Matrix4().compose(this.vv, this.qq, this.ss).premultiply(this.base));
    return this;
  }
  /** merged geometry of one material (removes it from the builder), or null */
  take(mat: THREE.Material): THREE.BufferGeometry | null {
    const l = this.groups.get(mat);
    if (!l || l.length === 0) return null;
    this.groups.delete(mat);
    return mergeInto(l);
  }
  flush(kit: LoungeKit, parent: THREE.Object3D): void {
    this.groups.forEach((list: { g: THREE.BufferGeometry; m: THREE.Matrix4 }[], mat: THREE.Material) => {
      const mesh = new THREE.Mesh(kit.own(mergeInto(list)), mat);
      mesh.castShadow = false;
      mesh.receiveShadow = false;
      parent.add(mesh);
    });
    this.groups.clear();
  }
}

function instanced(
  kit: LoungeKit,
  parent: THREE.Object3D,
  geo: THREE.BufferGeometry,
  mat: THREE.Material,
  mats: THREE.Matrix4[],
  colors?: number[],
): THREE.InstancedMesh | null {
  if (mats.length === 0) return null;
  const im = new THREE.InstancedMesh(geo, mat, mats.length);
  for (let i = 0; i < mats.length; i++) {
    im.setMatrixAt(i, mats[i]);
    if (colors) im.setColorAt(i, _col.setHex(colors[i]));
  }
  im.instanceMatrix.needsUpdate = true;
  if (colors && im.instanceColor) im.instanceColor.needsUpdate = true;
  im.frustumCulled = false;
  im.castShadow = false;
  im.receiveShadow = false;
  kit.own(im);
  parent.add(im);
  return im;
}

/* ------------------------------------------------------------------------------------------------ stadium (oval) math */
/** A stadium: straight half-length L, end radius B. Parametrised by arclength s of the base outline, offset d outwards. */
interface Stad {
  L: number;
  B: number;
  P: number;
}
interface SP {
  x: number;
  z: number;
  nx: number;
  nz: number;
}
function mkStad(L: number, B: number): Stad {
  return { L, B, P: TAU * B + 4 * L };
}
/** Point on the offset outline. Order: east cap (z -B..+B), straight at +z (towards the door) going -x, west cap, straight at -z going +x. */
function stadiumAt(S: Stad, s: number, d: number): SP {
  let t = s % S.P;
  if (t < 0) t += S.P;
  const R = S.B + d;
  if (t < Math.PI * S.B) {
    const f = -Math.PI / 2 + t / S.B;
    const c = Math.cos(f);
    const n = Math.sin(f);
    return { x: S.L + R * c, z: R * n, nx: c, nz: n };
  }
  t -= Math.PI * S.B;
  if (t < 2 * S.L) return { x: S.L - t, z: R, nx: 0, nz: 1 };
  t -= 2 * S.L;
  if (t < Math.PI * S.B) {
    const f = Math.PI / 2 + t / S.B;
    const c = Math.cos(f);
    const n = Math.sin(f);
    return { x: -S.L + R * c, z: R * n, nx: c, nz: n };
  }
  t -= Math.PI * S.B;
  return { x: -S.L + t, z: -R, nx: 0, nz: -1 };
}
function stadiumSamples(S: Stad, na: number): number[] {
  const out: number[] = [];
  for (let k = 0; k <= na; k++) out.push((k / na) * Math.PI * S.B);
  for (let k = 0; k <= na; k++) out.push(Math.PI * S.B + 2 * S.L + (k / na) * Math.PI * S.B);
  out.push(S.P);
  return out;
}
/**
 * Sweep a 2D profile [d, y] (d = offset from the outline, outwards positive) around a stadium. The profile must be
 * traversed so that its outward normal is (dy, -dd) (e.g. bottom-outer -> up the outer face -> inwards over the top).
 */
function sweepStadium(S: Stad, prof: number[][], na: number, uTile: number, vTile: number, v0 = 0): THREE.BufferGeometry {
  const ss = stadiumSamples(S, na);
  const nu = ss.length;
  const nv = prof.length;
  const cum: number[] = [0];
  const segN: number[][] = [];
  for (let j = 0; j < nv - 1; j++) {
    const dd = prof[j + 1][0] - prof[j][0];
    const dy = prof[j + 1][1] - prof[j][1];
    cum.push(cum[j] + Math.hypot(dd, dy));
    segN.push([dy, -dd]);
  }
  const pn: number[][] = [];
  for (let j = 0; j < nv; j++) {
    let a = 0;
    let c = 0;
    if (j > 0) {
      a += segN[j - 1][0];
      c += segN[j - 1][1];
    }
    if (j < nv - 1) {
      a += segN[j][0];
      c += segN[j][1];
    }
    const l = Math.hypot(a, c) || 1;
    pn.push([a / l, c / l]);
  }
  const pos = new Float32Array(nu * nv * 3);
  const nor = new Float32Array(nu * nv * 3);
  const uv = new Float32Array(nu * nv * 2);
  for (let i = 0; i < nu; i++) {
    for (let j = 0; j < nv; j++) {
      const p = stadiumAt(S, ss[i], prof[j][0]);
      const k = i * nv + j;
      pos[k * 3] = p.x;
      pos[k * 3 + 1] = prof[j][1];
      pos[k * 3 + 2] = p.z;
      nor[k * 3] = p.nx * pn[j][0];
      nor[k * 3 + 1] = pn[j][1];
      nor[k * 3 + 2] = p.nz * pn[j][0];
      uv[k * 2] = ss[i] / uTile;
      uv[k * 2 + 1] = (cum[j] - v0) / vTile;
    }
  }
  const idx: number[] = [];
  for (let i = 0; i < nu - 1; i++) {
    for (let j = 0; j < nv - 1; j++) {
      const a = i * nv + j;
      const b = (i + 1) * nv + j;
      const c = i * nv + j + 1;
      const d = (i + 1) * nv + j + 1;
      idx.push(a, c, b, b, c, d);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  g.setIndex(idx);
  return g;
}
/** Flat stadium-shaped disc (triangle fan) at height y, facing up or down. uvFn maps (x, z) to texture coordinates. */
function flatStadium(S: Stad, d: number, y: number, up: boolean, na: number, uvFn: (x: number, z: number) => number[]): THREE.BufferGeometry {
  const ss = stadiumSamples(S, na);
  const n = ss.length - 1;
  const pos = new Float32Array((n + 1) * 3);
  const nor = new Float32Array((n + 1) * 3);
  const uv = new Float32Array((n + 1) * 2);
  const c = uvFn(0, 0);
  pos[1] = y;
  nor[1] = up ? 1 : -1;
  uv[0] = c[0];
  uv[1] = c[1];
  for (let i = 0; i < n; i++) {
    const p = stadiumAt(S, ss[i], d);
    const k = i + 1;
    pos[k * 3] = p.x;
    pos[k * 3 + 1] = y;
    pos[k * 3 + 2] = p.z;
    nor[k * 3 + 1] = up ? 1 : -1;
    const t = uvFn(p.x, p.z);
    uv[k * 2] = t[0];
    uv[k * 2 + 1] = t[1];
  }
  const idx: number[] = [];
  for (let i = 0; i < n; i++) {
    const a = 1 + i;
    const b = 1 + ((i + 1) % n);
    if (up) idx.push(0, b, a);
    else idx.push(0, a, b);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  g.setIndex(idx);
  return g;
}

/* ------------------------------------------------------------------------------------------------ canvas helpers */
function rrPath(g: Ctx2, x: number, y: number, w: number, h: number, r: number): void {
  g.beginPath();
  g.moveTo(x + r, y);
  g.arcTo(x + w, y, x + w, y + h, r);
  g.arcTo(x + w, y + h, x, y + h, r);
  g.arcTo(x, y + h, x, y, r);
  g.arcTo(x, y, x + w, y, r);
  g.closePath();
}
/** random speckle: n dots of the given rgba colour template ('r,g,b'), alpha in [a0,a1] */
function speckle(g: Ctx2, w: number, h: number, R: () => number, n: number, rgb: string, a0: number, a1: number, size = 1): void {
  for (let i = 0; i < n; i++) {
    g.fillStyle = `rgba(${rgb},${(a0 + R() * (a1 - a0)).toFixed(3)})`;
    g.fillRect(R() * w, R() * h, size, size);
  }
}
/** Centered text with manual letter spacing; shrinks the font so the line never exceeds maxW. */
function spacedText(g: Ctx2, text: string, cx: number, cyy: number, size: number, spacing: number, maxW: number, family: string, weight = '700'): void {
  let fs = size;
  let total = 0;
  for (let pass = 0; pass < 6; pass++) {
    g.font = `${weight} ${fs}px ${family}`;
    total = 0;
    for (let i = 0; i < text.length; i++) total += g.measureText(text[i]).width + spacing * (fs / size);
    total -= spacing * (fs / size);
    if (total <= maxW) break;
    fs *= maxW / total;
  }
  g.font = `${weight} ${fs}px ${family}`;
  g.textAlign = 'left';
  g.textBaseline = 'middle';
  let x = cx - total / 2;
  for (let i = 0; i < text.length; i++) {
    g.fillText(text[i], x, cyy);
    x += g.measureText(text[i]).width + spacing * (fs / size);
  }
}
/** suit 0 spade, 1 heart, 2 diamond, 3 club (path drawn, font independent) */
function drawSuit(g: Ctx2, suit: number, cx: number, cyy: number, s: number): void {
  g.beginPath();
  if (suit === 1) {
    g.moveTo(cx, cyy + s * 0.55);
    g.bezierCurveTo(cx - s * 0.95, cyy - s * 0.05, cx - s * 0.5, cyy - s * 0.78, cx, cyy - s * 0.3);
    g.bezierCurveTo(cx + s * 0.5, cyy - s * 0.78, cx + s * 0.95, cyy - s * 0.05, cx, cyy + s * 0.55);
    g.fill();
  } else if (suit === 0) {
    g.moveTo(cx, cyy - s * 0.6);
    g.bezierCurveTo(cx - s * 1.0, cyy + s * 0.1, cx - s * 0.55, cyy + s * 0.72, cx, cyy + s * 0.25);
    g.bezierCurveTo(cx + s * 0.55, cyy + s * 0.72, cx + s * 1.0, cyy + s * 0.1, cx, cyy - s * 0.6);
    g.fill();
    g.beginPath();
    g.moveTo(cx, cyy + s * 0.15);
    g.lineTo(cx - s * 0.24, cyy + s * 0.68);
    g.lineTo(cx + s * 0.24, cyy + s * 0.68);
    g.closePath();
    g.fill();
  } else if (suit === 2) {
    g.moveTo(cx, cyy - s * 0.65);
    g.lineTo(cx + s * 0.45, cyy);
    g.lineTo(cx, cyy + s * 0.65);
    g.lineTo(cx - s * 0.45, cyy);
    g.closePath();
    g.fill();
  } else {
    g.arc(cx, cyy - s * 0.27, s * 0.28, 0, TAU);
    g.arc(cx - s * 0.3, cyy + s * 0.12, s * 0.28, 0, TAU);
    g.arc(cx + s * 0.3, cyy + s * 0.12, s * 0.28, 0, TAU);
    g.fill();
    g.beginPath();
    g.moveTo(cx, cyy);
    g.lineTo(cx - s * 0.22, cyy + s * 0.68);
    g.lineTo(cx + s * 0.22, cyy + s * 0.68);
    g.closePath();
    g.fill();
  }
}
function mkTex(kit: LoungeKit, cv: HTMLCanvasElement, rx = 1, ry = 1): THREE.CanvasTexture {
  const t = kit.texture(cv, rx, ry);
  t.wrapS = THREE.RepeatWrapping;
  t.wrapT = THREE.RepeatWrapping;
  return t;
}

/* ------------------------------------------------------------------------------------------------ layout constants */
const TCX: number = SALON.cx; // table centre x (-7)
const TCZ = -18; // table centre z
const TS: Stad = mkStad(0.95, 0.95); // outline of the padded rail: 3.8 m x 1.9 m
const FELT_D = -0.278; // felt edge offset from the rail outline
const FELT_A = TS.L + TS.B + FELT_D; // felt half length
const FELT_B = TS.B + FELT_D; // felt half width
const SEAT0 = Math.PI * TS.B + TS.L; // arclength of the near-centre seat
const seatS = (k: number): number => SEAT0 + (k * TS.P) / 8;
const OCCUPIED: number[] = [1, 2, 3, 4, 5, 7]; // seats with players (0 = the inviting door-end seat, 6 = empty east end)
const FELT_Y = 0.762;
/** where each of the 8 chairs ended up (filled by buildChairs) */
const CHAIR_POSE: { x: number; z: number; yaw: number }[] = [];
/** the chair top (m above the floor) */
const SEAT_TOP = 0.46;
/** the seat the whale sits in */
const WHALE_SEAT = 3;

/* ------------------------------------------------------------------------------------------------ textures */
function feltTexture(kit: LoungeKit): THREE.CanvasTexture {
  const W = 1024;
  const H = Math.round((W * FELT_B) / FELT_A);
  const [cv, g] = kit.canvas(W, H);
  const R = rng(77);
  const sc = W / (2 * FELT_A);
  const px = (x: number): number => (x + FELT_A) * sc;
  const pz = (z: number): number => (z + FELT_B) * sc;
  g.fillStyle = '#0c6842';
  g.fillRect(0, 0, W, H);
  const rg = g.createRadialGradient(W / 2, H / 2, 20, W / 2, H / 2, W * 0.55);
  rg.addColorStop(0, 'rgba(40,170,110,0.45)');
  rg.addColorStop(0.6, 'rgba(10,100,60,0.1)');
  rg.addColorStop(1, 'rgba(0,30,18,0.55)');
  g.fillStyle = rg;
  g.fillRect(0, 0, W, H);
  // velvet nap
  speckle(g, W, H, R, 16000, '120,230,170', 0.02, 0.07, 1);
  speckle(g, W, H, R, 16000, '0,30,15', 0.03, 0.09, 1);
  g.lineWidth = 1;
  for (let i = 0; i < 1400; i++) {
    const x = R() * W;
    const y = R() * H;
    const a = R() * 0.6 + 0.2;
    g.strokeStyle = `rgba(110,220,160,${(0.02 + R() * 0.03).toFixed(3)})`;
    g.beginPath();
    g.moveTo(x, y);
    g.lineTo(x + Math.cos(a) * 5, y + Math.sin(a) * 5);
    g.stroke();
  }
  const goldGrad = g.createLinearGradient(0, 0, W, H);
  goldGrad.addColorStop(0, '#f6dc8a');
  goldGrad.addColorStop(0.5, '#c8962c');
  goldGrad.addColorStop(1, '#f2d37a');
  // double gold border following the stadium outline
  const outline = (d: number, lw: number, alpha: number): void => {
    g.strokeStyle = goldGrad;
    g.globalAlpha = alpha;
    g.lineWidth = lw;
    g.beginPath();
    const n = 160;
    for (let i = 0; i <= n; i++) {
      const p = stadiumAt(TS, (i / n) * TS.P, d);
      if (i === 0) g.moveTo(px(p.x), pz(p.z));
      else g.lineTo(px(p.x), pz(p.z));
    }
    g.closePath();
    g.stroke();
    g.globalAlpha = 1;
  };
  outline(FELT_D - 0.02, 3, 0.9);
  outline(FELT_D - 0.036, 1.5, 0.8);
  // betting arcs in front of each seat
  g.lineCap = 'round';
  for (let k = 0; k < 8; k++) {
    g.strokeStyle = goldGrad;
    g.globalAlpha = 0.75;
    g.lineWidth = 2;
    g.beginPath();
    for (let i = 0; i <= 14; i++) {
      const p = stadiumAt(TS, seatS(k) - 0.3 + (0.6 * i) / 14, -0.34);
      if (i === 0) g.moveTo(px(p.x), pz(p.z));
      else g.lineTo(px(p.x), pz(p.z));
    }
    g.stroke();
    g.globalAlpha = 1;
  }
  // dealer / blind markings: three gold roundels in front of the dealer's position
  const marks: [number, string][] = [
    [-0.3, 'D'],
    [0, 'SB'],
    [0.3, 'BB'],
  ];
  for (const [mx, label] of marks) {
    g.save();
    g.translate(px(mx), pz(0.32));
    g.strokeStyle = goldGrad;
    g.lineWidth = 2.5;
    g.beginPath();
    g.arc(0, 0, 17, 0, TAU);
    g.stroke();
    g.lineWidth = 1;
    g.beginPath();
    g.arc(0, 0, 21, 0, TAU);
    g.stroke();
    g.fillStyle = '#f0cf7a';
    g.font = '700 16px "Times New Roman", serif';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText(label, 0, 1);
    g.restore();
  }
  // pot ring
  g.strokeStyle = goldGrad;
  g.lineWidth = 2.5;
  g.beginPath();
  g.arc(px(0), pz(-0.24), 0.235 * sc, 0, TAU);
  g.stroke();
  g.lineWidth = 1;
  g.setLineDash([5, 6]);
  g.beginPath();
  g.arc(px(0), pz(-0.24), 0.25 * sc, 0, TAU);
  g.stroke();
  g.setLineDash([]);
  // crests with laurel wreaths at both ends
  const crest = (cx0: number, cz0: number): void => {
    const x0 = px(cx0);
    const y0 = pz(cz0);
    const r0 = 0.24 * sc;
    g.save();
    g.translate(x0, y0);
    g.shadowColor = 'rgba(0,25,12,0.8)';
    g.shadowBlur = 3;
    g.shadowOffsetY = 1.5;
    // wreath
    g.fillStyle = goldGrad;
    for (let side = -1; side <= 1; side += 2) {
      for (let i = 0; i < 12; i++) {
        const a = Math.PI * 0.62 + (i / 11) * Math.PI * 0.78;
        const ax = side * Math.cos(a) * r0 * 0.92;
        const ay = Math.sin(a) * r0 * 0.92;
        g.save();
        g.translate(ax, ay);
        g.rotate(side * (a - Math.PI * 0.5) + (side > 0 ? 0.3 : -0.3));
        g.beginPath();
        g.ellipse(0, 0, r0 * 0.16, r0 * 0.07, 0, 0, TAU);
        g.fill();
        g.restore();
      }
    }
    g.lineWidth = 2;
    g.strokeStyle = goldGrad;
    g.beginPath();
    g.arc(0, 0, r0 * 0.62, 0, TAU);
    g.stroke();
    // shield
    g.beginPath();
    g.moveTo(-r0 * 0.34, -r0 * 0.34);
    g.lineTo(r0 * 0.34, -r0 * 0.34);
    g.lineTo(r0 * 0.34, r0 * 0.1);
    g.quadraticCurveTo(r0 * 0.3, r0 * 0.4, 0, r0 * 0.5);
    g.quadraticCurveTo(-r0 * 0.3, r0 * 0.4, -r0 * 0.34, r0 * 0.1);
    g.closePath();
    g.fillStyle = '#073d27';
    g.fill();
    g.lineWidth = 2.5;
    g.stroke();
    g.shadowBlur = 0;
    g.shadowOffsetY = 0;
    g.fillStyle = goldGrad;
    g.font = `700 ${(r0 * 0.4).toFixed(1)}px "Times New Roman", serif`;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText('VR', 0, r0 * 0.04);
    drawSuit(g, 0, 0, r0 * 0.3, r0 * 0.16);
    // crown
    g.beginPath();
    g.moveTo(-r0 * 0.26, -r0 * 0.4);
    g.lineTo(-r0 * 0.3, -r0 * 0.62);
    g.lineTo(-r0 * 0.14, -r0 * 0.5);
    g.lineTo(0, -r0 * 0.7);
    g.lineTo(r0 * 0.14, -r0 * 0.5);
    g.lineTo(r0 * 0.3, -r0 * 0.62);
    g.lineTo(r0 * 0.26, -r0 * 0.4);
    g.closePath();
    g.fill();
    // ribbon
    g.beginPath();
    g.moveTo(-r0 * 0.5, r0 * 0.72);
    g.quadraticCurveTo(0, r0 * 0.95, r0 * 0.5, r0 * 0.72);
    g.lineWidth = 3;
    g.stroke();
    g.restore();
  };
  crest(-0.95, 0);
  crest(0.95, 0);
  // the name, once towards each long side (readable from the door side and from the far side)
  const title = (z: number, th: number): void => {
    g.save();
    g.translate(px(0), pz(z));
    g.rotate(th);
    g.shadowColor = 'rgba(0,25,12,0.85)';
    g.shadowBlur = 3;
    g.shadowOffsetY = 1.5;
    g.fillStyle = goldGrad;
    spacedText(g, 'THE VELVET ROOM', 0, 0, 34, 9, 0.8 * W * 0.5, '"Cinzel", "Trajan Pro", "Times New Roman", serif');
    g.shadowBlur = 0;
    g.shadowOffsetY = 0;
    g.fillStyle = goldGrad;
    for (const sx of [-1, 1]) {
      const dx = sx * (0.8 * W * 0.25 + 26);
      g.beginPath();
      g.moveTo(dx, -8);
      g.lineTo(dx + 6, 0);
      g.lineTo(dx, 8);
      g.lineTo(dx - 6, 0);
      g.closePath();
      g.fill();
    }
    g.restore();
  };
  title(0.5, 0);
  title(-0.56, Math.PI);
  return kit.texture(cv);
}

function railTexture(kit: LoungeKit): THREE.CanvasTexture {
  const [cv, g] = kit.canvas(256, 256);
  const R = rng(5);
  g.fillStyle = '#5a0f19';
  g.fillRect(0, 0, 256, 256);
  const cs: number[][] = [
    [128, 0],
    [0, 128],
    [256, 128],
    [128, 256],
  ];
  for (const c of cs) {
    const rg = g.createRadialGradient(c[0], c[1], 4, c[0], c[1], 118);
    rg.addColorStop(0, 'rgba(200,80,90,0.5)');
    rg.addColorStop(0.55, 'rgba(160,50,62,0.2)');
    rg.addColorStop(1, 'rgba(120,20,34,0)');
    g.fillStyle = rg;
    g.fillRect(0, 0, 256, 256);
  }
  speckle(g, 256, 256, R, 5000, '255,190,190', 0.02, 0.07, 1);
  speckle(g, 256, 256, R, 5000, '20,0,4', 0.04, 0.12, 1);
  g.strokeStyle = 'rgba(22,2,7,0.9)';
  g.lineWidth = 6;
  g.beginPath();
  g.moveTo(0, 0);
  g.lineTo(256, 256);
  g.moveTo(256, 0);
  g.lineTo(0, 256);
  g.stroke();
  g.strokeStyle = 'rgba(235,190,110,0.3)';
  g.lineWidth = 1.5;
  g.setLineDash([7, 5]);
  for (const o of [-6, 6]) {
    g.beginPath();
    g.moveTo(o, 0);
    g.lineTo(256 + o, 256);
    g.moveTo(256 + o, 0);
    g.lineTo(o, 256);
    g.stroke();
  }
  g.setLineDash([]);
  return mkTex(kit, cv);
}

function chairLeatherTexture(kit: LoungeKit): THREE.CanvasTexture {
  const [cv, g] = kit.canvas(256, 256);
  const R = rng(9);
  g.fillStyle = '#d4d4d4';
  g.fillRect(0, 0, 256, 256);
  speckle(g, 256, 256, R, 9000, '255,255,255', 0.05, 0.2, 1);
  speckle(g, 256, 256, R, 9000, '0,0,0', 0.05, 0.18, 1);
  g.lineWidth = 1;
  for (let i = 0; i < 90; i++) {
    const x = R() * 256;
    const y = R() * 256;
    g.strokeStyle = `rgba(0,0,0,${(0.04 + R() * 0.07).toFixed(3)})`;
    g.beginPath();
    g.moveTo(x, y);
    g.quadraticCurveTo(x + R() * 24 - 12, y + R() * 24 - 12, x + R() * 40 - 20, y + R() * 40 - 20);
    g.stroke();
  }
  return mkTex(kit, cv, 2, 2);
}

function apronTexture(kit: LoungeKit): THREE.CanvasTexture {
  const [cv, g] = kit.canvas(256, 128);
  const R = rng(31);
  const bg = g.createLinearGradient(0, 0, 0, 128);
  bg.addColorStop(0, '#1a1210');
  bg.addColorStop(1, '#0a0706');
  g.fillStyle = bg;
  g.fillRect(0, 0, 256, 128);
  speckle(g, 256, 128, R, 1500, '255,230,200', 0.02, 0.06, 1);
  g.strokeStyle = '#d6a940';
  g.lineWidth = 2;
  g.strokeRect(6, 8, 244, 112);
  g.strokeStyle = 'rgba(214,169,64,0.55)';
  g.lineWidth = 1;
  g.strokeRect(11, 13, 234, 102);
  for (let i = 0; i < 2; i++) {
    const cx = 64 + i * 128;
    g.strokeStyle = '#d6a940';
    g.lineWidth = 2;
    g.beginPath();
    g.moveTo(cx, 20);
    g.lineTo(cx + 52, 64);
    g.lineTo(cx, 108);
    g.lineTo(cx - 52, 64);
    g.closePath();
    g.stroke();
    g.fillStyle = '#b98a50';
    g.beginPath();
    g.moveTo(cx, 36);
    g.lineTo(cx + 34, 64);
    g.lineTo(cx, 92);
    g.lineTo(cx - 34, 64);
    g.closePath();
    g.fill();
    g.fillStyle = '#2a1a10';
    g.beginPath();
    g.moveTo(cx, 46);
    g.lineTo(cx + 22, 64);
    g.lineTo(cx, 82);
    g.lineTo(cx - 22, 64);
    g.closePath();
    g.fill();
    g.fillStyle = '#e8c566';
    g.beginPath();
    g.arc(cx, 64, 6, 0, TAU);
    g.fill();
  }
  g.fillStyle = '#e8c566';
  for (const x of [0, 128, 256]) {
    g.beginPath();
    g.moveTo(x, 54);
    g.lineTo(x + 7, 64);
    g.lineTo(x, 74);
    g.lineTo(x - 7, 64);
    g.closePath();
    g.fill();
  }
  return mkTex(kit, cv);
}

function velvetTexture(kit: LoungeKit): THREE.CanvasTexture {
  const [cv, g] = kit.canvas(256, 256);
  const R = rng(13);
  g.fillStyle = '#c8c8c8';
  g.fillRect(0, 0, 256, 256);
  speckle(g, 256, 256, R, 14000, '255,255,255', 0.03, 0.12, 1);
  speckle(g, 256, 256, R, 14000, '0,0,0', 0.03, 0.14, 1);
  for (let i = 0; i < 18; i++) {
    const rg = g.createRadialGradient(R() * 256, R() * 256, 0, R() * 256, R() * 256, 60 + R() * 60);
    rg.addColorStop(0, 'rgba(255,255,255,0.05)');
    rg.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = rg;
    g.fillRect(0, 0, 256, 256);
  }
  return mkTex(kit, cv, 2, 2);
}

function woodTexture(kit: LoungeKit): THREE.CanvasTexture {
  const [cv, g] = kit.canvas(256, 256);
  const R = rng(21);
  g.fillStyle = '#3d2415';
  g.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 200; i++) {
    const x = R() * 256;
    const dark = R() < 0.55;
    g.strokeStyle = dark ? `rgba(15,6,2,${(0.12 + R() * 0.22).toFixed(3)})` : `rgba(150,90,50,${(0.06 + R() * 0.12).toFixed(3)})`;
    g.lineWidth = 0.6 + R() * 2.2;
    g.beginPath();
    g.moveTo(x, 0);
    g.bezierCurveTo(x + R() * 8 - 4, 85, x + R() * 8 - 4, 170, x + R() * 6 - 3, 256);
    g.stroke();
  }
  speckle(g, 256, 256, R, 3000, '0,0,0', 0.05, 0.15, 1);
  return mkTex(kit, cv);
}

function marbleTexture(kit: LoungeKit): THREE.CanvasTexture {
  const [cv, g] = kit.canvas(512, 512);
  const R = rng(41);
  g.fillStyle = '#ece8e0';
  g.fillRect(0, 0, 512, 512);
  for (let i = 0; i < 26; i++) {
    const x = R() * 512;
    const y = R() * 512;
    const gold = R() < 0.18;
    g.strokeStyle = gold ? 'rgba(196,150,60,0.4)' : `rgba(${70 + ((R() * 40) | 0)},${72 + ((R() * 40) | 0)},84,${(0.12 + R() * 0.26).toFixed(3)})`;
    g.lineWidth = 0.6 + R() * (gold ? 1.6 : 3.4);
    g.beginPath();
    g.moveTo(x, y);
    g.bezierCurveTo(x + R() * 160 - 80, y + R() * 160 - 80, x + R() * 220 - 110, y + R() * 220 - 110, x + R() * 300 - 150, y + R() * 300 - 150);
    g.stroke();
  }
  speckle(g, 512, 512, R, 6000, '120,120,130', 0.03, 0.1, 1);
  return mkTex(kit, cv);
}

function rugTexture(kit: LoungeKit): THREE.CanvasTexture {
  const W = 1024;
  const H = 732;
  const [cv, g] = kit.canvas(W, H);
  const R = rng(55);
  const RED = '#64101a';
  const NAVY = '#12214a';
  const GOLD = '#c9a24a';
  const IVORY = '#e6d8b4';
  g.fillStyle = RED;
  g.fillRect(0, 0, W, H);
  const field = (i0: number): [number, number, number, number] => [i0, i0, W - 2 * i0, H - 2 * i0];
  // border bands
  const band = (i0: number, i1: number, col: string): void => {
    g.fillStyle = col;
    g.fillRect(i0, i0, W - 2 * i0, H - 2 * i0);
    g.fillStyle = RED;
    g.fillRect(i1, i1, W - 2 * i1, H - 2 * i1);
  };
  band(0, 9, GOLD);
  band(9, 54, NAVY);
  band(54, 60, GOLD);
  band(60, 92, '#7a1620');
  band(92, 98, GOLD);
  // rosettes along the navy band
  const rosette = (x: number, y: number, r: number, col: string): void => {
    g.fillStyle = col;
    for (let i = 0; i < 4; i++) {
      g.save();
      g.translate(x, y);
      g.rotate((i * Math.PI) / 2);
      g.beginPath();
      g.ellipse(0, -r * 0.55, r * 0.28, r * 0.55, 0, 0, TAU);
      g.fill();
      g.restore();
    }
    g.fillStyle = IVORY;
    g.beginPath();
    g.arc(x, y, r * 0.2, 0, TAU);
    g.fill();
  };
  for (let x = 30; x < W - 20; x += 44) {
    rosette(x, 31, 13, GOLD);
    rosette(x, H - 31, 13, GOLD);
  }
  for (let y = 74; y < H - 60; y += 44) {
    rosette(31, y, 13, GOLD);
    rosette(W - 31, y, 13, GOLD);
  }
  g.fillStyle = IVORY;
  for (let x = 20; x < W - 20; x += 22) {
    g.fillRect(x, 74, 9, 3);
    g.fillRect(x, H - 77, 9, 3);
  }
  // field
  const f = field(98);
  const fg = g.createRadialGradient(W / 2, H / 2, 40, W / 2, H / 2, W * 0.5);
  fg.addColorStop(0, '#7e1520');
  fg.addColorStop(1, '#560d17');
  g.fillStyle = fg;
  g.fillRect(f[0], f[1], f[2], f[3]);
  // vines
  g.lineWidth = 2;
  for (let i = 0; i < 20; i++) {
    g.strokeStyle = `rgba(201,162,74,${(0.18 + R() * 0.2).toFixed(3)})`;
    const x = 120 + R() * (W - 240);
    const y = 120 + R() * (H - 240);
    g.beginPath();
    g.moveTo(x, y);
    g.bezierCurveTo(x + R() * 200 - 100, y + R() * 200 - 100, x + R() * 240 - 120, y + R() * 240 - 120, x + R() * 240 - 120, y + R() * 240 - 120);
    g.stroke();
  }
  const cx = W / 2;
  const cyy = H / 2;
  const inLoz = (x: number, y: number): boolean => Math.pow(Math.abs(x - cx) / 380, 1.3) + Math.pow(Math.abs(y - cyy) / 260, 1.3) < 1;
  const inCorner = (x: number, y: number): boolean => {
    const dx = Math.min(x - 98, W - 98 - x);
    const dy = Math.min(y - 98, H - 98 - y);
    return Math.hypot(dx, dy) < 190;
  };
  const cols = [GOLD, IVORY, '#2b3e7a', '#d9b45a'];
  for (let y = 128; y < H - 110; y += 46) {
    for (let x = 128 + (((y / 46) | 0) % 2) * 23; x < W - 110; x += 46) {
      if (inLoz(x, y) || inCorner(x, y)) continue;
      rosette(x, y, 10 + R() * 3, cols[(R() * cols.length) | 0]);
    }
  }
  // corner spandrels
  g.fillStyle = NAVY;
  g.strokeStyle = GOLD;
  g.lineWidth = 3;
  for (const sx of [0, 1]) {
    for (const sy of [0, 1]) {
      g.save();
      g.translate(sx ? W - 98 : 98, sy ? H - 98 : 98);
      g.scale(sx ? -1 : 1, sy ? -1 : 1);
      g.beginPath();
      g.moveTo(0, 0);
      g.lineTo(190, 0);
      g.quadraticCurveTo(70, 70, 0, 190);
      g.closePath();
      g.fill();
      g.stroke();
      g.fillStyle = GOLD;
      g.beginPath();
      g.arc(46, 46, 9, 0, TAU);
      g.fill();
      g.fillStyle = NAVY;
      g.restore();
    }
  }
  // central medallion
  const loz = (rx: number, ry: number, fill: string, stroke: string, lw: number): void => {
    g.beginPath();
    g.moveTo(cx - rx, cyy);
    g.quadraticCurveTo(cx, cyy - ry * 1.5, cx + rx, cyy);
    g.quadraticCurveTo(cx, cyy + ry * 1.5, cx - rx, cyy);
    g.closePath();
    g.fillStyle = fill;
    g.fill();
    g.strokeStyle = stroke;
    g.lineWidth = lw;
    g.stroke();
  };
  loz(372, 176, NAVY, GOLD, 6);
  loz(330, 150, '#5e0f19', IVORY, 2);
  loz(285, 124, NAVY, GOLD, 3);
  for (const s of [-1, 1]) {
    g.fillStyle = GOLD;
    g.beginPath();
    g.moveTo(cx + s * 372, cyy);
    g.lineTo(cx + s * 408, cyy - 14);
    g.lineTo(cx + s * 440, cyy);
    g.lineTo(cx + s * 408, cyy + 14);
    g.closePath();
    g.fill();
  }
  g.fillStyle = '#7e1520';
  g.strokeStyle = GOLD;
  g.lineWidth = 4;
  g.beginPath();
  g.arc(cx, cyy, 100, 0, TAU);
  g.fill();
  g.stroke();
  // eight-point star
  g.fillStyle = GOLD;
  g.beginPath();
  for (let i = 0; i < 16; i++) {
    const a = (i / 16) * TAU - Math.PI / 2;
    const r = i % 2 === 0 ? 86 : 38;
    if (i === 0) g.moveTo(cx + Math.cos(a) * r, cyy + Math.sin(a) * r);
    else g.lineTo(cx + Math.cos(a) * r, cyy + Math.sin(a) * r);
  }
  g.closePath();
  g.fill();
  g.fillStyle = NAVY;
  g.beginPath();
  g.arc(cx, cyy, 26, 0, TAU);
  g.fill();
  rosette(cx, cyy, 24, IVORY);
  // wool grain
  speckle(g, W, H, R, 24000, '255,230,200', 0.02, 0.07, 1);
  speckle(g, W, H, R, 24000, '0,0,0', 0.03, 0.09, 1);
  return kit.texture(cv);
}

function fringeTexture(kit: LoungeKit): THREE.CanvasTexture {
  const [cv, g] = kit.canvas(64, 512);
  const R = rng(61);
  g.clearRect(0, 0, 64, 512);
  for (let y = 1; y < 512; y += 4) {
    g.fillStyle = R() < 0.5 ? '#e9ddc0' : '#d8c9a2';
    g.fillRect(0, y, 64, 2.4);
  }
  return kit.texture(cv);
}

function radialTexture(kit: LoungeKit, rgb: string, a0: number, size = 128): THREE.CanvasTexture {
  const [cv, g] = kit.canvas(size, size);
  const h = size / 2;
  const rg = g.createRadialGradient(h, h, 0, h, h, h);
  rg.addColorStop(0, `rgba(${rgb},${a0})`);
  rg.addColorStop(0.22, `rgba(${rgb},${(a0 * 0.5).toFixed(3)})`);
  rg.addColorStop(0.55, `rgba(${rgb},${(a0 * 0.13).toFixed(3)})`);
  rg.addColorStop(1, `rgba(${rgb},0)`);
  g.fillStyle = rg;
  g.fillRect(0, 0, size, size);
  return kit.texture(cv);
}

function backlightTexture(kit: LoungeKit): THREE.CanvasTexture {
  const [cv, g] = kit.canvas(64, 256);
  g.fillStyle = '#3a1c06';
  g.fillRect(0, 0, 64, 256);
  const decks = [(1.38 - 1.0) / 1.55, (1.78 - 1.0) / 1.55, (2.18 - 1.0) / 1.55];
  for (const v of decks) {
    const y = (1 - v) * 256;
    const gr = g.createLinearGradient(0, y, 0, y - 62);
    gr.addColorStop(0, 'rgba(255,214,140,1)');
    gr.addColorStop(0.5, 'rgba(230,150,60,0.7)');
    gr.addColorStop(1, 'rgba(120,60,14,0)');
    g.fillStyle = gr;
    g.fillRect(0, y - 62, 64, 62);
  }
  const base = g.createLinearGradient(0, 256, 0, 190);
  base.addColorStop(0, 'rgba(255,200,120,0.9)');
  base.addColorStop(1, 'rgba(255,200,120,0)');
  g.fillStyle = base;
  g.fillRect(0, 190, 64, 66);
  return kit.texture(cv);
}

function clockFaceTexture(kit: LoungeKit): THREE.CanvasTexture {
  const [cv, g] = kit.canvas(256, 256);
  g.fillStyle = '#3a2214';
  g.fillRect(0, 0, 256, 256);
  g.fillStyle = '#c9a24a';
  g.beginPath();
  g.arc(128, 128, 120, 0, TAU);
  g.fill();
  const rg = g.createRadialGradient(118, 112, 8, 128, 128, 108);
  rg.addColorStop(0, '#fbf3dc');
  rg.addColorStop(1, '#e3d3a8');
  g.fillStyle = rg;
  g.beginPath();
  g.arc(128, 128, 108, 0, TAU);
  g.fill();
  g.strokeStyle = '#2a1a0c';
  g.lineWidth = 2;
  g.beginPath();
  g.arc(128, 128, 98, 0, TAU);
  g.stroke();
  const num = ['XII', 'I', 'II', 'III', 'IIII', 'V', 'VI', 'VII', 'VIII', 'IX', 'X', 'XI'];
  g.fillStyle = '#1a0f08';
  g.font = '700 17px "Times New Roman", serif';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * TAU - Math.PI / 2;
    g.fillText(num[i], 128 + Math.cos(a) * 80, 128 + Math.sin(a) * 80);
  }
  for (let i = 0; i < 60; i++) {
    const a = (i / 60) * TAU;
    g.lineWidth = i % 5 === 0 ? 2 : 1;
    g.beginPath();
    g.moveTo(128 + Math.cos(a) * 96, 128 + Math.sin(a) * 96);
    g.lineTo(128 + Math.cos(a) * 101, 128 + Math.sin(a) * 101);
    g.stroke();
  }
  g.strokeStyle = '#120a05';
  g.lineCap = 'round';
  g.lineWidth = 5;
  g.beginPath();
  g.moveTo(128, 128);
  g.lineTo(128 + Math.cos(-0.6) * 48, 128 + Math.sin(-0.6) * 48);
  g.stroke();
  g.lineWidth = 3;
  g.beginPath();
  g.moveTo(128, 128);
  g.lineTo(128 + Math.cos(-2.2) * 72, 128 + Math.sin(-2.2) * 72);
  g.stroke();
  g.fillStyle = '#c9a24a';
  g.beginPath();
  g.arc(128, 128, 6, 0, TAU);
  g.fill();
  return kit.texture(cv);
}

function globeTexture(kit: LoungeKit): THREE.CanvasTexture {
  const [cv, g] = kit.canvas(512, 256);
  const R = rng(71);
  g.fillStyle = '#9d8142';
  g.fillRect(0, 0, 512, 256);
  g.fillStyle = '#d9c07c';
  for (let i = 0; i < 16; i++) {
    const x = R() * 512;
    const y = 30 + R() * 190;
    g.beginPath();
    for (let k = 0; k < 9; k++) {
      const a = (k / 9) * TAU;
      const r = 14 + R() * 30;
      if (k === 0) g.moveTo(x + Math.cos(a) * r * 1.5, y + Math.sin(a) * r);
      else g.lineTo(x + Math.cos(a) * r * 1.5, y + Math.sin(a) * r);
    }
    g.closePath();
    g.fill();
  }
  g.strokeStyle = 'rgba(50,30,8,0.45)';
  g.lineWidth = 1;
  for (let x = 0; x <= 512; x += 32) {
    g.beginPath();
    g.moveTo(x, 0);
    g.lineTo(x, 256);
    g.stroke();
  }
  for (let y = 0; y <= 256; y += 32) {
    g.beginPath();
    g.moveTo(0, y);
    g.lineTo(512, y);
    g.stroke();
  }
  speckle(g, 512, 256, R, 4000, '60,35,10', 0.05, 0.15, 1);
  return kit.texture(cv);
}

/** chip textures: a colour-tintable body map and a white-spots emissive map (side strip in the bottom 20 %, caps above) */
function chipTextures(kit: LoungeKit): { map: THREE.CanvasTexture; em: THREE.CanvasTexture } {
  const [cv, g] = kit.canvas(256, 256);
  g.fillStyle = '#d8d8d8';
  g.fillRect(0, 0, 256, 256);
  g.fillStyle = '#b8b8b8';
  g.fillRect(0, 205, 256, 51);
  g.fillStyle = '#ececec';
  for (let i = 0; i < 6; i++) g.fillRect(i * (256 / 6) + 8, 207, 256 / 12, 47);
  g.save();
  g.translate(128, 96);
  g.scale(1, 0.75);
  g.fillStyle = '#c4c4c4';
  g.beginPath();
  g.arc(0, 0, 80, 0, TAU);
  g.fill();
  g.fillStyle = '#f0f0f0';
  g.beginPath();
  g.arc(0, 0, 54, 0, TAU);
  g.fill();
  g.fillStyle = '#cfcfcf';
  g.beginPath();
  g.arc(0, 0, 40, 0, TAU);
  g.fill();
  g.restore();
  const [cv2, e] = kit.canvas(256, 256);
  e.fillStyle = '#000';
  e.fillRect(0, 0, 256, 256);
  e.fillStyle = '#fff';
  for (let i = 0; i < 6; i++) e.fillRect(i * (256 / 6) + 8, 207, 256 / 12, 47);
  e.save();
  e.translate(128, 96);
  e.scale(1, 0.75);
  e.strokeStyle = '#fff';
  e.lineWidth = 9;
  e.beginPath();
  e.arc(0, 0, 100, 0, TAU);
  e.stroke();
  e.setLineDash([22, 14]);
  e.lineWidth = 13;
  e.beginPath();
  e.arc(0, 0, 68, 0, TAU);
  e.stroke();
  e.restore();
  return { map: kit.texture(cv), em: kit.texture(cv2) };
}

/** playing cards: face atlas (5 cells: A spades, K spades, Q hearts, 10 spades, 7 diamonds) and the red/gold back */
function cardTextures(kit: LoungeKit): { faces: THREE.CanvasTexture; back: THREE.CanvasTexture } {
  const CW = 200;
  const CH = 280;
  const [cv, g] = kit.canvas(CW * 5, CH);
  const defs: [string, number][] = [
    ['A', 0],
    ['K', 0],
    ['Q', 1],
    ['10', 0],
    ['7', 2],
  ];
  for (let i = 0; i < 5; i++) {
    const [rank, suit] = defs[i];
    const red = suit === 1 || suit === 2;
    const col = red ? '#b01626' : '#14141a';
    g.save();
    g.translate(i * CW, 0);
    g.fillStyle = '#f6f0e0';
    rrPath(g, 3, 3, CW - 6, CH - 6, 14);
    g.fill();
    g.strokeStyle = '#a89a78';
    g.lineWidth = 2;
    g.stroke();
    g.fillStyle = col;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.font = `700 ${rank === '10' ? 40 : 48}px "Times New Roman", serif`;
    g.fillText(rank, 32, 40);
    drawSuit(g, suit, 32, 84, 24);
    g.save();
    g.translate(CW, CH);
    g.rotate(Math.PI);
    g.font = `700 ${rank === '10' ? 40 : 48}px "Times New Roman", serif`;
    g.fillText(rank, 32, 40);
    drawSuit(g, suit, 32, 84, 24);
    g.restore();
    if (rank === 'A') {
      drawSuit(g, suit, CW / 2, CH / 2, 70);
    } else if (rank === 'K' || rank === 'Q') {
      g.strokeStyle = col;
      g.lineWidth = 3;
      g.strokeRect(58, 52, CW - 116, CH - 104);
      g.fillStyle = '#e9d9a8';
      g.fillRect(60, 54, CW - 120, CH - 108);
      g.fillStyle = col;
      g.font = '700 70px "Times New Roman", serif';
      g.fillText(rank, CW / 2, CH / 2);
      drawSuit(g, suit, CW / 2, CH / 2 - 52, 20);
      drawSuit(g, suit, CW / 2, CH / 2 + 52, 20);
    } else {
      const pos: number[][] =
        rank === '10'
          ? [[0.3, 0.2], [0.7, 0.2], [0.5, 0.31], [0.3, 0.4], [0.7, 0.4], [0.3, 0.6], [0.7, 0.6], [0.5, 0.69], [0.3, 0.8], [0.7, 0.8]]
          : [[0.3, 0.22], [0.7, 0.22], [0.5, 0.36], [0.3, 0.5], [0.7, 0.5], [0.3, 0.78], [0.7, 0.78]];
      for (const p of pos) drawSuit(g, suit, CW * (0.15 + p[0] * 0.7), CH * p[1], 22);
    }
    g.restore();
  }
  const [cb, h] = kit.canvas(CW, CH);
  h.fillStyle = '#f2ead4';
  rrPath(h, 3, 3, CW - 6, CH - 6, 14);
  h.fill();
  h.fillStyle = '#6e0f1c';
  rrPath(h, 14, 14, CW - 28, CH - 28, 8);
  h.fill();
  h.strokeStyle = '#d6a940';
  h.lineWidth = 3;
  rrPath(h, 20, 20, CW - 40, CH - 40, 6);
  h.stroke();
  h.save();
  rrPath(h, 26, 26, CW - 52, CH - 52, 4);
  h.clip();
  h.strokeStyle = 'rgba(214,169,64,0.6)';
  h.lineWidth = 1.5;
  for (let k = -CH; k < CW + CH; k += 20) {
    h.beginPath();
    h.moveTo(k, 0);
    h.lineTo(k + CH, CH);
    h.moveTo(k + CH, 0);
    h.lineTo(k, CH);
    h.stroke();
  }
  h.restore();
  h.fillStyle = '#6e0f1c';
  h.beginPath();
  h.arc(CW / 2, CH / 2, 40, 0, TAU);
  h.fill();
  h.strokeStyle = '#d6a940';
  h.lineWidth = 3;
  h.stroke();
  h.fillStyle = '#d6a940';
  h.beginPath();
  h.moveTo(CW / 2, CH / 2 - 26);
  h.lineTo(CW / 2 + 20, CH / 2);
  h.lineTo(CW / 2, CH / 2 + 26);
  h.lineTo(CW / 2 - 20, CH / 2);
  h.closePath();
  h.fill();
  return { faces: kit.texture(cv), back: kit.texture(cb) };
}

/* ------------------------------------------------------------------------------------------------ materials */
function makeMats(kit: LoungeKit) {
  const mk = (hex: number, rough: number, metal: number, em?: number, emI = 1): THREE.MeshStandardMaterial => {
    const m = kit.std(hex, rough, metal);
    if (em !== undefined) {
      m.emissive = new THREE.Color(em);
      m.emissiveIntensity = emI;
    }
    return m;
  };
  const withMap = (hex: number, rough: number, metal: number, map: THREE.Texture, em?: number, emI = 1): THREE.MeshStandardMaterial => {
    const m = mk(hex, rough, metal, em, emI);
    m.map = map;
    return m;
  };
  const glassish = (hex: number, opacity: number, em: number, emI: number): THREE.MeshStandardMaterial =>
    kit.own(new THREE.MeshStandardMaterial({ color: hex, roughness: 0.05, metalness: 0.1, transparent: true, opacity, side: THREE.DoubleSide, depthWrite: false, emissive: new THREE.Color(em), emissiveIntensity: emI }));
  const chips = chipTextures(kit);
  const cards = cardTextures(kit);
  const velvet = velvetTexture(kit);
  const wood = woodTexture(kit);
  const glowTex = radialTexture(kit, '255,255,255', 1);
  const poolTex = radialTexture(kit, '255,190,110', 0.5);
  return {
    gold: mk(0xe6bb4a, 0.26, 0.82, 0x553c10),
    brass: mk(0xc29a42, 0.34, 0.8, 0x3a2a0c),
    ebony: mk(0x0e0b0a, 0.22, 0.12, 0x060403),
    silver: mk(0xdfe3e8, 0.2, 0.85, 0x2c2e32),
    ivory: mk(0xf1e8d2, 0.6, 0, 0x201c14),
    black: mk(0x0b0b0e, 0.3, 0.2, 0x050506),
    felt: withMap(0xffffff, 0.96, 0, feltTexture(kit), 0x021a0e),
    rail: withMap(0xffffff, 0.5, 0.05, railTexture(kit), 0x2a0710),
    apron: withMap(0xffffff, 0.35, 0.25, apronTexture(kit), 0x0c0806),
    walnut: withMap(0xffffff, 0.5, 0.05, wood, 0x1c1008),
    marble: withMap(0xffffff, 0.2, 0.05, marbleTexture(kit), 0x1c1c1e),
    chair: withMap(0xffffff, 0.42, 0.05, chairLeatherTexture(kit), 0x0a0405),
    velvetWine: withMap(0x7a1830, 0.9, 0, velvet, 0x14040a),
    velvetGreen: withMap(0x0e5a44, 0.9, 0, velvet, 0x021208),
    glass: glassish(0xeef2ff, 0.26, 0x000000, 0),
    liquor: kit.own(new THREE.MeshStandardMaterial({ color: 0xc27a1c, roughness: 0.1, metalness: 0, emissive: new THREE.Color(0x7a3c08), emissiveIntensity: 0.7 })),
    champagne: mk(0xe8c870, 0.1, 0, 0x6a5018),
    greenGlass: mk(0x0f2e1c, 0.22, 0.15, 0x04120a),
    ice: mk(0xdff3ff, 0.3, 0.1, 0x20303a),
    cedar: mk(0x8a4a22, 0.6, 0, 0x2a1408),
    cigar: mk(0x6a4220, 0.8, 0, 0x1a0e06),
    ember: kit.own(new THREE.MeshBasicMaterial({ color: 0xff7a2a })),
    ash: mk(0x9a9a98, 0.9, 0),
    bottle: mk(0xffffff, 0.2, 0.25, 0x2a1606, 0.5),
    crystal: kit.own(new THREE.MeshStandardMaterial({ color: 0xf2ecff, roughness: 0.06, metalness: 0.15, transparent: true, opacity: 0.8, emissive: new THREE.Color(0x8f78d8), emissiveIntensity: 0.5, flatShading: true, depthWrite: false })),
    flame: kit.own(new THREE.MeshBasicMaterial({ color: 0xffd98a })),
    shade: kit.own(new THREE.MeshBasicMaterial({ color: 0xffd9a0, side: THREE.DoubleSide })),
    backlight: kit.own(new THREE.MeshBasicMaterial({ map: backlightTexture(kit), color: 0xffffff })),
    chip: kit.own(new THREE.MeshStandardMaterial({ color: 0xffffff, map: chips.map, emissive: new THREE.Color(0xffffff), emissiveMap: chips.em, emissiveIntensity: 0.6, roughness: 0.4 })),
    cardFace: withMap(0xffffff, 0.5, 0, cards.faces, 0x1a1a18, 0.6),
    cardBack: withMap(0xffffff, 0.5, 0, cards.back, 0x1a1a18, 0.6),
    rug: withMap(0xffffff, 0.97, 0, rugTexture(kit), 0x120406),
    fringe: kit.own(new THREE.MeshStandardMaterial({ map: fringeTexture(kit), roughness: 0.95, alphaTest: 0.5, side: THREE.DoubleSide, emissive: new THREE.Color(0x1a1608), emissiveIntensity: 0.5 })),
    clockFace: withMap(0xffffff, 0.5, 0, clockFaceTexture(kit), 0x2a2218, 0.6),
    globe: withMap(0xffffff, 0.35, 0.4, globeTexture(kit), 0x2a2010, 0.6),
    pot: mk(0x14224a, 0.25, 0.1, 0x04060e),
    soil: mk(0x1d130c, 1, 0),
    trunk: mk(0x4a3220, 0.9, 0),
    leaf: kit.own(new THREE.MeshStandardMaterial({ color: 0x2f7a3a, roughness: 0.65, side: THREE.DoubleSide, emissive: new THREE.Color(0x0a2410), emissiveIntensity: 0.6 })),
    pool: kit.own(new THREE.MeshBasicMaterial({ map: poolTex, color: 0xffffff, transparent: true, opacity: 0.55, depthWrite: false, blending: THREE.AdditiveBlending })),
    glowTex,
  };
}
type Mats = ReturnType<typeof makeMats>;

/* ------------------------------------------------------------------------------------------------ shared environment */
interface Env {
  kit: LoungeKit;
  root: THREE.Group;
  b: Builder;
  m: Mats;
  R: () => number;
  studs: THREE.Matrix4[];
  chips: { m: THREE.Matrix4; c: number }[];
  smokeSrc: number[][];
  glowLamp: number[];
  glowFlame: number[];
  glowCab: number[];
}
function addStud(E: Env, x: number, y: number, z: number, r: number): void {
  E.studs.push(mat4([x, y, z], [0, 0, 0], [r, r, r]));
}

/** glassware and small shared shapes */
const TUMBLER = lathe([[0, 0.006], [0.029, 0.006], [0.034, 0.085], [0.0315, 0.085], [0.027, 0.014], [0, 0.014]], 10);
const FLUTE = lathe([[0, 0], [0.026, 0], [0.003, 0.004], [0.003, 0.06], [0.02, 0.12], [0.02, 0.18], [0.0185, 0.18], [0.0185, 0.12], [0.0, 0.06]], 8);
const DECANTER = lathe([[0, 0], [0.07, 0], [0.085, 0.02], [0.085, 0.1], [0.05, 0.19], [0.022, 0.22], [0.022, 0.29], [0.03, 0.3], [0.03, 0.31], [0, 0.31]], 10);
const STOPPER = lathe([[0, 0.3], [0.024, 0.3], [0.03, 0.33], [0.016, 0.37], [0, 0.38]], 8);
const CUP_RING = lathe([[0, 0.0035], [0.046, 0.0035], [0.048, 0.012], [0.056, 0.014], [0.058, 0.008], [0.058, 0]], 14);

/* ------------------------------------------------------------------------------------------------ THE GRAND TABLE */
function buildTable(E: Env): void {
  const { kit, b, m } = E;
  const at: V3 = [TCX, 0, TCZ];
  const P = TS.P;
  // padded rail
  const railProf: number[][] = [
    [-0.045, 0.658], [0, 0.664], [0.012, 0.69], [0.02, 0.73], [0.012, 0.775], [-0.02, 0.805],
    [-0.07, 0.82], [-0.14, 0.826], [-0.21, 0.815], [-0.255, 0.793], [-0.278, 0.765], [-0.284, 0.745],
  ];
  let cumCrest = 0;
  for (let j = 0; j < 7; j++) cumCrest += Math.hypot(railProf[j + 1][0] - railProf[j][0], railProf[j + 1][1] - railProf[j][1]);
  const nT = Math.round(P / 0.28);
  const uT = P / nT;
  b.add(sweepStadium(TS, railProf, 28, uT, 0.28, cumCrest), m.rail, at);
  // polished gold inlay line along the rail
  const inlay: number[][] = [[-0.178, 0.817], [-0.181, 0.8225], [-0.19, 0.8245], [-0.199, 0.8205], [-0.202, 0.815]];
  b.add(sweepStadium(TS, inlay, 28, 1, 1), m.gold, at);
  // ebony + gold marquetry apron with gold beads
  const nA = Math.round(P / 0.32);
  b.add(sweepStadium(TS, [[-0.045, 0.5], [-0.045, 0.66]], 28, P / nA, 0.16), m.apron, at);
  b.add(sweepStadium(TS, [[-0.045, 0.498], [-0.034, 0.504], [-0.03, 0.514], [-0.034, 0.524], [-0.045, 0.53]], 28, 1, 1), m.gold, at);
  b.add(sweepStadium(TS, [[-0.045, 0.622], [-0.034, 0.628], [-0.03, 0.638], [-0.034, 0.648], [-0.045, 0.654]], 28, 1, 1), m.gold, at);
  b.add(flatStadium(TS, -0.045, 0.5, false, 28, () => [0, 0]), m.ebony, at);
  // felt
  b.add(
    flatStadium(TS, FELT_D, FELT_Y, true, 28, (x: number, z: number): number[] => [(x + FELT_A) / (2 * FELT_A), 1 - (z + FELT_B) / (2 * FELT_B)]),
    m.felt,
    at,
  );
  // carved pedestal base: base plate + three gold-ringed ebony columns
  const BP = mkStad(0.8, 0.32);
  b.add(sweepStadium(BP, [[0.03, 0], [0.03, 0.04], [0.012, 0.058], [-0.06, 0.064]], 20, 1, 1), m.ebony, at);
  b.add(flatStadium(BP, -0.06, 0.064, true, 20, () => [0, 0]), m.ebony, at);
  b.add(sweepStadium(BP, [[0.034, 0.01], [0.034, 0.03]], 20, 1, 1), m.gold, at);
  const column = lathe([[0, 0.06], [0.15, 0.06], [0.15, 0.09], [0.105, 0.12], [0.084, 0.15], [0.076, 0.3], [0.084, 0.42], [0.105, 0.46], [0.15, 0.485], [0.15, 0.5], [0, 0.5]], 14);
  const ringA = cy(0.093, 0.093, 0.03, 14);
  const ringB = cy(0.158, 0.158, 0.02, 14);
  for (const cxo of [-0.75, 0, 0.75]) {
    b.add(column, m.ebony, [TCX + cxo, 0, TCZ]);
    b.add(ringA, m.gold, [TCX + cxo, 0.2, TCZ]);
    b.add(ringA, m.gold, [TCX + cxo, 0.37, TCZ]);
    b.add(ringB, m.gold, [TCX + cxo, 0.075, TCZ]);
    b.add(ringB, m.gold, [TCX + cxo, 0.488, TCZ]);
  }
  // brass nail heads along the outer lip of the rail
  const nNail = Math.round(P / 0.06);
  for (let i = 0; i < nNail; i++) {
    const p = stadiumAt(TS, (i / nNail) * P, 0.0225);
    addStud(E, TCX + p.x, 0.73, TCZ + p.z, 0.0065);
  }
  // tufting buttons along the crest of the rail
  for (let k = 0; k < nT; k++) {
    const p = stadiumAt(TS, k * uT, -0.14);
    addStud(E, TCX + p.x, 0.8268, TCZ + p.z, 0.0105);
  }
  // recessed gold coasters (cup holders), one per seat
  for (let k = 0; k < 8; k++) {
    const p = stadiumAt(TS, seatS(k) + 0.38, -0.14);
    b.add(CUP_RING, m.gold, [TCX + p.x, 0.8245, TCZ + p.z]);
    b.add(cy(0.045, 0.045, 0.002, 14), m.ebony, [TCX + p.x, 0.8295, TCZ + p.z]);
  }
  kit.addCollider(TCX, TCZ, 2.9, 1.7);
}

/* ------------------------------------------------------------------------------------------------ chairs */
/** Pillowed tufted panel (front face only), facing +z; returns the geometry and the surface height function. */
function tuftedPanel(w: number, h: number, nx: number, ny: number, depth: number, btn: number[][]): { geo: THREE.BufferGeometry; zAt: (x: number, y: number) => number } {
  const zAt = (x: number, y: number): number => {
    const edge = Math.min(w / 2 - Math.abs(x), h / 2 - Math.abs(y));
    const e = Math.max(0, Math.min(1, edge / 0.07));
    let dm = 1e9;
    for (const q of btn) {
      const dd = Math.hypot(x - q[0], y - q[1]);
      if (dd < dm) dm = dd;
    }
    return depth * Math.sin((e * Math.PI) / 2) * (1 - 0.72 * Math.exp(-(dm * dm) / (0.045 * 0.045)));
  };
  const n = (nx + 1) * (ny + 1);
  const pos = new Float32Array(n * 3);
  const uv = new Float32Array(n * 2);
  for (let j = 0; j <= ny; j++) {
    for (let i = 0; i <= nx; i++) {
      const x = (i / nx - 0.5) * w;
      const y = (j / ny - 0.5) * h;
      const k = j * (nx + 1) + i;
      pos[k * 3] = x;
      pos[k * 3 + 1] = y;
      pos[k * 3 + 2] = zAt(x, y);
      uv[k * 2] = i / nx;
      uv[k * 2 + 1] = j / ny;
    }
  }
  const idx: number[] = [];
  for (let j = 0; j < ny; j++) {
    for (let i = 0; i < nx; i++) {
      const a = j * (nx + 1) + i;
      const b2 = a + 1;
      const c = a + (nx + 1);
      const d = c + 1;
      idx.push(a, b2, c, b2, d, c);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return { geo: g, zAt };
}

function buildChairs(E: Env): void {
  const { kit, root, m, R } = E;
  const cb = new Builder();
  const local: { p: V3; r: number }[] = [];
  // diamond tufting layout of the back
  const tuft: number[][] = [];
  for (let j = 0; j < 5; j++) {
    const y = (j - 2) * 0.12;
    if (j % 2 === 0) for (const x of [-0.18, 0, 0.18]) tuft.push([x, y]);
    else for (const x of [-0.09, 0.09]) tuft.push([x, y]);
  }
  const panel = tuftedPanel(0.5, 0.64, 13, 16, 0.085, tuft);
  const lean = -0.14;
  const panelM = mat4([0, 0.82, -0.3], [lean, 0, 0]);
  cb.add(panel.geo, m.chair, [0, 0.82, -0.3], [lean, 0, 0]);
  cb.add(new THREE.PlaneGeometry(0.5, 0.64).rotateY(Math.PI), m.chair, [0, 0.82, -0.304], [lean, 0, 0]);
  for (const q of tuft) {
    _v.set(q[0], q[1], panel.zAt(q[0], q[1]) + 0.003).applyMatrix4(panelM);
    local.push({ p: [_v.x, _v.y, _v.z], r: 0.0105 });
  }
  // seat with rolled arms
  cb.add(rbox(0.54, 0.11, 0.52, 0.04), m.chair, [0, 0.405, 0.01]);
  const arm = new THREE.CapsuleGeometry(0.036, 0.34, 2, 8).rotateX(Math.PI / 2);
  for (const sx of [-1, 1]) cb.add(arm, m.chair, [sx * 0.265, 0.645, 0.03]);
  // brass nail-head trim along the seat edge
  for (let i = -4; i <= 4; i++) local.push({ p: [i * 0.055, 0.378, 0.272], r: 0.0065 });
  for (const sx of [-1, 1]) for (let i = 0; i < 8; i++) local.push({ p: [sx * 0.272, 0.378, -0.2 + i * 0.06], r: 0.0065 });
  // gold frame: rail, turned front legs, raked back legs, arm posts, stiles, crest rail, finials
  cb.add(bx(0.5, 0.07, 0.46), m.gold, [0, 0.335, 0.0]);
  const leg = lathe([[0, 0], [0.018, 0], [0.025, 0.03], [0.019, 0.08], [0.034, 0.14], [0.021, 0.2], [0.029, 0.26], [0.02, 0.32], [0.033, 0.36], [0.03, 0.4]], 8);
  for (const sx of [-1, 1]) {
    cb.add(leg, m.gold, [sx * 0.225, 0, 0.21]);
    cb.between(m.gold, [sx * 0.225, 0, -0.235], [sx * 0.245, 0.38, -0.25], 0.021);
    cb.between(m.gold, [sx * 0.25, 0.4, 0.19], [sx * 0.25, 0.62, 0.19], 0.014);
    cb.between(m.gold, [sx * 0.27, 0.44, -0.255], [sx * 0.27, 1.16, -0.345], 0.017);
    cb.add(sph(0.03, 6, 4), m.gold, [sx * 0.27, 1.18, -0.348]);
  }
  cb.add(bx(0.58, 0.045, 0.05), m.gold, [0, 1.15, -0.34]);
  const leatherGeo = cb.take(m.chair);
  const goldGeo = cb.take(m.gold);
  if (!leatherGeo || !goldGeo) return;
  kit.own(leatherGeo);
  kit.own(goldGeo);

  const mats: THREE.Matrix4[] = [];
  const cols: number[] = [];
  const EMERALD = 0x0d6648;
  const OXBLOOD = 0x7a1623;
  for (let k = 0; k < 8; k++) {
    let x: number;
    let z: number;
    let yaw: number;
    if (k === 0) {
      x = SALON.cx;
      z = -14.9;
      yaw = Math.PI + 0.07;
    } else {
      const pull = k === 6 ? 0.68 : 0.43 + R() * 0.14;
      const p = stadiumAt(TS, seatS(k), pull);
      x = TCX + p.x;
      z = TCZ + p.z;
      yaw = Math.atan2(-p.nx, -p.nz) + (R() - 0.5) * 0.16 + (k === 6 ? 0.32 : 0);
    }
    CHAIR_POSE[k] = { x, z, yaw };
    const Mc = mat4([x, 0, z], [0, yaw, 0]);
    mats.push(Mc);
    cols.push(k === 0 || k === 4 ? EMERALD : OXBLOOD);
    for (const s of local) {
      _v.set(s.p[0], s.p[1], s.p[2]).applyMatrix4(Mc);
      addStud(E, _v.x, _v.y, _v.z, s.r);
    }
  }
  instanced(kit, root, leatherGeo, m.chair, mats, cols);
  instanced(kit, root, goldGeo, m.gold, mats);
}


/* ------------------------------------------------------------------------------------------------ the whale */
/** The rich, laughing whale from the main poker room has moved up here: he sits at the grand table (decorative for now). */
function seatWhale(E: Env): void {
  const { kit, root } = E;
  const pose = CHAIR_POSE[WHALE_SEAT];
  if (!pose) return;
  const whale = new THREE.Group();
  whale.position.set(pose.x + Math.sin(pose.yaw) * 0.05, SEAT_TOP + 0.005, pose.z + Math.cos(pose.yaw) * 0.05);
  whale.rotation.y = pose.yaw;
  whale.scale.setScalar(0.92);
  root.add(whale);
  new GLTFLoader().load(
    'assets/whale.glb',
    (gltf) => {
      let head: THREE.Object3D | null = null;
      let headY = 0;
      gltf.scene.traverse((o) => {
        const mesh = o as THREE.Mesh;
        if (mesh.isMesh) {
          mesh.castShadow = false;
          mesh.receiveShadow = false;
          kit.own(mesh.geometry);
          const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
          for (const mt of mats) kit.own(mt);
        }
        if (o.name === 'W_Head') {
          head = o;
          headY = o.position.y;
        }
        // the chips / cash baked into the model are replaced by the ones on the table
        if (/^(W_Chips|W_Cash|W_Bands)/.test(o.name)) o.visible = false;
      });
      whale.add(gltf.scene);
      const h = head as THREE.Object3D | null;
      kit.onUpdate((_dt: number, t: number): void => {
        if (h) h.position.y = headY + Math.sin(t * 11) * 0.004 * (0.6 + 0.4 * Math.sin(t * 1.7));
      });
    },
    undefined,
    () => {
      /* no whale if the model can't be loaded */
    },
  );
}

/* ------------------------------------------------------------------------------------------------ the table dressed mid-game */
const CHIP_COLS: number[] = [0xc4202e, 0x1b8a45, 0x24242c, 0x7a3aa8, 0xe0b030];

function seatAnchor(k: number, d: number, lam: number): { x: number; z: number; yaw: number } {
  const p = stadiumAt(TS, seatS(k), d);
  return { x: TCX + p.x + p.nz * lam, z: TCZ + p.z - p.nx * lam, yaw: Math.atan2(p.nx, p.nz) };
}

function buildDressing(E: Env): void {
  const { kit, root, b, m, R } = E;
  const CARD_Y = FELT_Y + 0.0015;
  // --- cards
  const cw = 0.075;
  const ch = 0.105;
  const base = new THREE.PlaneGeometry(cw, ch).rotateX(-Math.PI / 2);
  const faceXs: number[] = [-0.235, -0.135, -0.035, 0.085, 0.195];
  for (let i = 0; i < 5; i++) {
    const g = base.clone();
    const uv = g.getAttribute('uv') as THREE.BufferAttribute;
    for (let j = 0; j < uv.count; j++) uv.setX(j, (i + uv.getX(j)) / 5);
    b.add(g, m.cardFace, [TCX + faceXs[i], CARD_Y + 0.0003 * i, TCZ + 0.15 + (R() - 0.5) * 0.012], [0, (R() - 0.5) * 0.08, 0]);
  }
  for (const k of OCCUPIED) {
    const a = seatAnchor(k, -0.56, 0.1);
    for (let c = 0; c < 2; c++) {
      const s = c === 0 ? -1 : 1;
      b.push(a.x, 0, a.z, a.yaw);
      b.add(base, m.cardBack, [s * 0.03, CARD_Y + 0.0004 * c, 0], [0, s * 0.15, 0]);
      b.pop();
    }
  }
  // --- chips: instanced cylinders with edge spots, stack heights vary
  const stack = (x: number, z: number, n: number, col: number): void => {
    for (let i = 0; i < n; i++) {
      E.chips.push({
        m: mat4([x + (R() - 0.5) * 0.0024, FELT_Y + 0.0018 + i * 0.0036, z + (R() - 0.5) * 0.0024], [0, R() * TAU, 0]),
        c: col,
      });
    }
  };
  for (const k of OCCUPIED) {
    const order = CHIP_COLS.slice().sort((): number => R() - 0.5);
    for (let s = 0; s < 4; s++) {
      const a = seatAnchor(k, -0.38 - (s % 2) * 0.012, -0.37 + s * 0.11);
      stack(a.x, a.z, 2 + Math.floor(R() * 7), order[s]);
    }
  }
  const potC: number[][] = [[0, 0], [0.075, 0.03], [-0.07, 0.04], [0.04, -0.075], [-0.04, -0.07], [0.11, -0.04]];
  for (let i = 0; i < potC.length; i++) stack(TCX + potC[i][0], TCZ - 0.24 + potC[i][1], 4 + Math.floor(R() * 9), CHIP_COLS[(i + 1) % 5]);
  for (let i = 0; i < 5; i++) stack(TCX + (R() - 0.5) * 0.4, TCZ - 0.24 + (R() - 0.5) * 0.3, 1, CHIP_COLS[i]);
  // two gold plaques in the pot
  b.add(bx(0.07, 0.004, 0.045), m.gold, [TCX - 0.11, FELT_Y + 0.003, TCZ - 0.2], [0, 0.4, 0]);
  b.add(bx(0.07, 0.004, 0.045), m.gold, [TCX - 0.105, FELT_Y + 0.007, TCZ - 0.205], [0, 0.55, 0]);
  // --- dealer button (sits on its painted roundel)
  const db = { x: TCX - 0.3, z: TCZ + 0.32 };
  b.add(cy(0.036, 0.036, 0.009, 18), m.gold, [db.x, FELT_Y + 0.0045, db.z]);
  b.add(cy(0.027, 0.027, 0.0096, 18), m.ebony, [db.x, FELT_Y + 0.0048, db.z]);
  b.add(cy(0.019, 0.019, 0.0102, 14), m.gold, [db.x, FELT_Y + 0.0051, db.z]);
  // --- brass bell and the black-and-gold decks at the empty east seat
  const bell = seatAnchor(6, -0.5, -0.14);
  b.add(lathe([[0, 0], [0.03, 0], [0.035, 0.004], [0.03, 0.02], [0.022, 0.036], [0.012, 0.045], [0.004, 0.05], [0, 0.05]], 14), m.brass, [bell.x, FELT_Y, bell.z]);
  b.add(sph(0.007, 6, 4), m.gold, [bell.x, FELT_Y + 0.053, bell.z]);
  const dk = seatAnchor(6, -0.5, 0.16);
  for (let i = 0; i < 3; i++) {
    const yy = FELT_Y + 0.01 + i * 0.0205;
    b.add(bx(0.066, 0.02, 0.092), m.black, [dk.x, yy, dk.z], [0, dk.yaw + (i - 1) * 0.09, 0]);
    b.add(bx(0.0668, 0.007, 0.0928), m.gold, [dk.x, yy, dk.z], [0, dk.yaw + (i - 1) * 0.09, 0]);
  }
  // --- crystal tumblers with amber liquor on the coasters
  for (const k of [1, 3, 4, 5, 7]) {
    const p = stadiumAt(TS, seatS(k) + 0.38, -0.14);
    b.add(TUMBLER, m.glass, [TCX + p.x, 0.8305, TCZ + p.z]);
    b.add(cy(0.0265, 0.0285, 0.04, 10), m.liquor, [TCX + p.x, 0.8305 + 0.034, TCZ + p.z]);
  }
  // --- crystal ashtrays with resting cigars (seats 2 and 5), smoke sources
  const ashShape = lathe([[0, 0], [0.062, 0], [0.07, 0.006], [0.072, 0.026], [0.066, 0.03], [0.06, 0.026], [0.056, 0.012], [0, 0.01]], 14);
  for (const k of [2, 5]) {
    const a = seatAnchor(k, -0.44, 0.3);
    b.add(ashShape, m.glass, [a.x, FELT_Y, a.z]);
    const th = Math.PI / 2 - 0.2;
    const yaw = a.yaw + 0.5;
    const ax = -Math.sin(th) * Math.cos(yaw);
    const ay = Math.cos(th);
    const az = Math.sin(th) * Math.sin(yaw);
    const cxx = a.x;
    const cyy = FELT_Y + 0.036;
    const czz = a.z;
    b.add(cy(0.0095, 0.0095, 0.15, 8), m.cigar, [cxx, cyy, czz], [0, yaw, th]);
    b.add(cy(0.0099, 0.0099, 0.012, 8), m.gold, [cxx + ax * 0.03, cyy + ay * 0.03, czz + az * 0.03], [0, yaw, th]);
    const ex = cxx - ax * 0.078;
    const ey = cyy - ay * 0.078;
    const ez = czz - az * 0.078;
    b.add(cy(0.0102, 0.0102, 0.012, 8), m.ash, [cxx - ax * 0.07, cyy - ay * 0.07, czz - az * 0.07], [0, yaw, th]);
    b.add(sph(0.0085, 6, 4), m.ember, [ex, ey, ez]);
    E.smokeSrc.push([ex, ey + 0.012, ez]);
  }
  // chips geometry + instanced mesh
  const cg = new THREE.CylinderGeometry(0.024, 0.024, 0.0034, 10, 1);
  const cuv = cg.getAttribute('uv') as THREE.BufferAttribute;
  const cno = cg.getAttribute('normal') as THREE.BufferAttribute;
  for (let i = 0; i < cuv.count; i++) {
    if (Math.abs(cno.getY(i)) < 0.5) cuv.setY(i, cuv.getY(i) * 0.2);
    else cuv.setY(i, 0.25 + cuv.getY(i) * 0.75);
  }
  instanced(
    kit,
    root,
    kit.own(cg),
    m.chip,
    E.chips.map((c: { m: THREE.Matrix4; c: number }): THREE.Matrix4 => c.m),
    E.chips.map((c: { m: THREE.Matrix4; c: number }): number => c.c),
  );
}

/* ------------------------------------------------------------------------------------------------ rug, fringe, light pools */
function buildFloorDressing(E: Env): void {
  const { kit, root, m } = E;
  const rug = new THREE.Mesh(kit.own(new THREE.BoxGeometry(7, 0.008, 5)), m.rug);
  rug.position.set(TCX, 0.013, TCZ);
  rug.castShadow = false;
  rug.receiveShadow = false;
  root.add(rug);
  const fr = kit.own(new THREE.PlaneGeometry(0.16, 5).rotateX(-Math.PI / 2));
  for (const sx of [-1, 1]) {
    const f = new THREE.Mesh(fr, m.fringe);
    f.position.set(TCX + sx * (3.5 + 0.08), 0.0125, TCZ);
    f.castShadow = false;
    f.receiveShadow = false;
    root.add(f);
  }
  // painted pools of warm light (additive decals just above the floor / rug)
  const pg = kit.own(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2));
  const pool = (x: number, y: number, z: number, w: number, d: number): void => {
    const p = new THREE.Mesh(pg, m.pool);
    p.position.set(x, y, z);
    p.scale.set(w, 1, d);
    p.castShadow = false;
    p.receiveShadow = false;
    p.renderOrder = 2;
    root.add(p);
  };
  pool(TCX, 0.0195, TCZ, 7.4, 6.4);
  pool(-1.5, 0.02, -17.8, 3.4, 9.0);
  pool(-7, 0.02, -22.6, 7.0, 3.2);
}

/* ------------------------------------------------------------------------------------------------ the grand crystal chandelier */
interface Chandelier {
  grp: THREE.Group;
  crystals: THREE.InstancedMesh | null;
  n: number;
  halo: THREE.SpriteMaterial;
  flames: THREE.PointsMaterial;
}

function buildChandelier(E: Env): Chandelier {
  const { kit, m } = E;
  const grp = new THREE.Group();
  grp.position.set(TCX, SALON.h, TCZ);
  E.root.add(grp);
  const cb = new Builder();
  // ceiling rose, spindle and bottom finial
  cb.add(lathe([[0, -0.22], [0.05, -0.22], [0.12, -0.14], [0.2, -0.07], [0.32, -0.03], [0.32, 0], [0, 0]], 16), m.gold);
  cb.add(
    lathe([[0, -1.74], [0.03, -1.72], [0.075, -1.64], [0.04, -1.56], [0.11, -1.46], [0.05, -1.38], [0.14, -1.26], [0.06, -1.12], [0.09, -1.02], [0.04, -0.92], [0.022, -0.8], [0.022, -0.3], [0.04, -0.26], [0, -0.22]], 12),
    m.gold,
  );
  cb.add(sph(0.045, 8, 6), m.gold, [0, -1.76, 0]);
  const rings: number[][] = [
    [1.05, -0.98, 12, 0.14, 12],
    [0.72, -1.3, 8, 0.1, 8],
    [0.4, -1.52, 4, 0.06, 4],
  ];
  const flames: THREE.Matrix4[] = [];
  const flamePts: number[] = [];
  const cup = cy(0.034, 0.022, 0.03, 8);
  const candle = cy(0.017, 0.017, 0.11, 6);
  const torus = (R: number, t: number, ts: number): THREE.BufferGeometry => new THREE.TorusGeometry(R, t, 6, ts).rotateX(Math.PI / 2);
  rings.forEach((rg: number[], ri: number) => {
    const R = rg[0];
    const y = rg[1];
    const spokes = rg[2];
    const arch = rg[3];
    cb.add(torus(R, ri === 0 ? 0.02 : 0.016, 40), m.gold, [0, y, 0]);
    for (let s = 0; s < spokes; s++) {
      const a = (s / spokes) * TAU;
      let prev: V3 = [0, y + 0.1, 0];
      for (let k = 1; k <= 3; k++) {
        const f = k / 3;
        const r = R * f;
        const p: V3 = [Math.cos(a) * r, y + 0.1 * (1 - f) + arch * Math.sin(Math.PI * f), Math.sin(a) * r];
        cb.between(m.gold, prev, p, 0.011);
        prev = p;
      }
      const x = Math.cos(a) * R;
      const z = Math.sin(a) * R;
      cb.add(cup, m.gold, [x, y + 0.025, z]);
      cb.add(candle, m.ivory, [x, y + 0.095, z]);
      flames.push(mat4([x, y + 0.165, z], [0, 0, 0], [0.011, 0.028, 0.011]));
      flamePts.push(x, y + 0.2, z);
    }
  });
  cb.flush(kit, grp);
  // crystals: teardrop pendants, bead swags and strands, all one instanced mesh
  const drop = kit.own(lathe([[0, -0.5], [0.3, -0.33], [0.4, -0.1], [0.3, 0.15], [0, 0.5]], 5));
  const list: THREE.Matrix4[] = [];
  const add = (x: number, y: number, z: number, sx: number, sy: number): void => {
    list.push(mat4([x, y, z], [0, E.R() * TAU, 0], [sx, sy, sx]));
  };
  const ringDrops: number[][] = [[1.05, -0.98, 32], [0.72, -1.3, 24], [0.4, -1.52, 16]];
  for (const rd of ringDrops) {
    for (let k = 0; k < rd[2]; k++) {
      const a = ((k + 0.5) / rd[2]) * TAU;
      const len = 0.08 + E.R() * 0.05;
      add(Math.cos(a) * rd[0], rd[1] - 0.03 - len / 2, Math.sin(a) * rd[0], 0.032, len);
    }
  }
  const R1 = 1.05;
  const Y1 = -0.98;
  for (let i = 0; i < 12; i++) {
    const a0 = (i / 12) * TAU;
    const a1 = ((i + 1) / 12) * TAU;
    for (let k = 0; k < 6; k++) {
      const t = (k + 1) / 7;
      const x = R1 * ((1 - t) * Math.cos(a0) + t * Math.cos(a1));
      const z = R1 * ((1 - t) * Math.sin(a0) + t * Math.sin(a1));
      add(x, Y1 - 0.03 - 0.12 * Math.sin(Math.PI * t), z, 0.02, 0.024);
    }
    const am = (a0 + a1) / 2;
    const rm = R1 * Math.cos(Math.PI / 12);
    add(Math.cos(am) * rm, Y1 - 0.16 - 0.075, Math.sin(am) * rm, 0.034, 0.15);
  }
  for (let j = 0; j < 8; j++) {
    const a = ((j + 0.5) / 8) * TAU;
    for (let k = 0; k < 8; k++) {
      const t = (k + 1) / 9;
      const r = R1 * (1 - t) * (1 + 0.16 * Math.sin(Math.PI * t));
      add(Math.cos(a) * r, Y1 - 0.04 - t * 0.66, Math.sin(a) * r, 0.02, 0.026);
    }
  }
  add(0, -1.9, 0, 0.055, 0.24);
  const crystals = instanced(kit, grp, drop, m.crystal, list, list.map((): number => 0xffffff));
  instanced(kit, grp, kit.own(sph(1, 5, 3)), m.flame, flames);
  const g = kit.own(new THREE.BufferGeometry());
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(flamePts), 3));
  const fm = kit.own(new THREE.PointsMaterial({ map: m.glowTex, color: 0xffbb66, size: 0.42, sizeAttenuation: true, transparent: true, opacity: 0.85, depthWrite: false, blending: THREE.AdditiveBlending }));
  const pts = new THREE.Points(g, fm);
  pts.frustumCulled = false;
  grp.add(pts);
  const halo = kit.own(new THREE.SpriteMaterial({ map: m.glowTex, color: 0xffb868, transparent: true, opacity: 0.26, depthWrite: false, blending: THREE.AdditiveBlending }));
  const sp = new THREE.Sprite(halo);
  sp.scale.set(3.8, 3.8, 1);
  sp.position.set(0, -1.2, 0);
  grp.add(sp);
  return { grp, crystals, n: list.length, halo, flames: fm };
}

/* ------------------------------------------------------------------------------------------------ cigar smoke: one Points object, positions and fade colours rewritten each frame */
interface Smoke {
  pos: THREE.BufferAttribute;
  col: THREE.BufferAttribute;
  src: number[][];
  per: number;
}
function buildSmoke(E: Env): Smoke | null {
  const { kit, root, m } = E;
  if (E.smokeSrc.length === 0) return null;
  const per = 14;
  const n = per * E.smokeSrc.length;
  const g = kit.own(new THREE.BufferGeometry());
  const pos = new THREE.BufferAttribute(new Float32Array(n * 3), 3);
  const col = new THREE.BufferAttribute(new Float32Array(n * 3), 3);
  g.setAttribute('position', pos);
  g.setAttribute('color', col);
  const mat = kit.own(new THREE.PointsMaterial({ map: m.glowTex, size: 0.13, sizeAttenuation: true, transparent: true, vertexColors: true, depthWrite: false, blending: THREE.AdditiveBlending }));
  const pts = new THREE.Points(g, mat);
  pts.frustumCulled = false;
  root.add(pts);
  const sm: Smoke = { pos, col, src: E.smokeSrc, per };
  updateSmoke(sm, 0);
  return sm;
}
function updateSmoke(sm: Smoke, t: number): void {
  const pa = sm.pos.array as Float32Array;
  const ca = sm.col.array as Float32Array;
  for (let s = 0; s < sm.src.length; s++) {
    const o = sm.src[s];
    for (let i = 0; i < sm.per; i++) {
      const u = (t * 0.1 + i / sm.per + s * 0.37) % 1;
      const k = (s * sm.per + i) * 3;
      const sway = Math.sin(t * 0.9 + i * 1.7 + s * 2.3);
      pa[k] = o[0] + sway * 0.035 * u + u * 0.06;
      pa[k + 1] = o[1] + u * 0.6;
      pa[k + 2] = o[2] + Math.cos(t * 0.7 + i * 2.1 + s) * 0.03 * u;
      const f = Math.pow(Math.sin(Math.PI * u), 1.3) * 0.34;
      ca[k] = f;
      ca[k + 1] = f;
      ca[k + 2] = f * 1.02;
    }
  }
  sm.pos.needsUpdate = true;
  sm.col.needsUpdate = true;
}

/* ------------------------------------------------------------------------------------------------ small shared pieces */
const BOTTLE = lathe([[0, 0], [0.042, 0], [0.044, 0.01], [0.044, 0.2], [0.036, 0.235], [0.016, 0.27], [0.015, 0.325], [0, 0.325]], 6);
const BOTTLE_COLS: number[] = [0xb8741a, 0x1c1208, 0x1a4a2a, 0x7a1520, 0xd8b050, 0x5a3512, 0x203a5a];
const CHAMP_BOTTLE = lathe([[0, 0], [0.04, 0], [0.042, 0.01], [0.042, 0.2], [0.034, 0.25], [0.0145, 0.31], [0.0145, 0.37], [0.017, 0.375], [0.017, 0.385], [0, 0.385]], 10);
const SHADE_GEO = new THREE.CylinderGeometry(0.17, 0.26, 0.34, 14, 1, true);

/** silver ice bucket with ice and a champagne bottle (relative to the current builder frame) */
function champagneBucket(E: Env, x: number, y: number, z: number, tilt: number): void {
  const { b, m } = E;
  b.add(lathe([[0, 0], [0.1, 0], [0.13, 0.04], [0.16, 0.2], [0.17, 0.24], [0.155, 0.24], [0.145, 0.2], [0, 0.05]], 14), m.silver, [x, y, z]);
  b.add(cy(0.14, 0.14, 0.02, 12), m.ice, [x, y + 0.215, z]);
  const o: V3 = [x, y + 0.06, z];
  const r: V3 = [0, 0, tilt];
  b.add(CHAMP_BOTTLE, m.greenGlass, o, r);
  const along = (t: number): V3 => [o[0] - Math.sin(tilt) * t, o[1] + Math.cos(tilt) * t, o[2]];
  b.add(cy(0.0188, 0.0188, 0.1, 8), m.gold, along(0.335), r);
  b.add(cy(0.0432, 0.0432, 0.07, 10), m.ivory, along(0.12), r);
}

/** gold tripod stand holding an ice bucket with champagne, standing beside the table */
function champagneStand(E: Env, x: number, z: number): void {
  const { kit, b, m } = E;
  b.add(new THREE.TorusGeometry(0.12, 0.012, 5, 16).rotateX(Math.PI / 2), m.gold, [x, 0.72, z]);
  for (let i = 0; i < 3; i++) {
    const a = (i / 3) * TAU + 0.5;
    b.between(m.gold, [x + Math.cos(a) * 0.12, 0.72, z + Math.sin(a) * 0.12], [x + Math.cos(a) * 0.3, 0.0, z + Math.sin(a) * 0.3], 0.014);
    b.add(sph(0.02, 6, 4), m.gold, [x + Math.cos(a) * 0.3, 0.02, z + Math.sin(a) * 0.3]);
  }
  b.add(new THREE.TorusGeometry(0.21, 0.008, 4, 16).rotateX(Math.PI / 2), m.gold, [x, 0.3, z]);
  champagneBucket(E, x, 0.7, z, 0.12);
  kit.addCollider(x, z, 0.28, 0.28);
}

/* ------------------------------------------------------------------------------------------------ whisky / cigar display cabinets along the east wall */
function buildCabinets(E: Env): void {
  const { kit, root, b, m, R } = E;
  const W = 1.6;
  const D = 0.6;
  const X = -0.5; // centre x: back at -0.2 (1.2 m from the east wall), front at -0.8
  const zs: number[] = [-20.2, -18.6, -17.0, -15.4];
  const bottles: THREE.Matrix4[] = [];
  const bcols: number[] = [];
  const frontGlass = new THREE.PlaneGeometry(W - 0.1, 1.58);
  const backLight = new THREE.PlaneGeometry(W - 0.1, 1.55);
  const decks: number[] = [1.38, 1.78, 2.18];
  zs.forEach((zc: number, u: number) => {
    const frame = mat4([X, 0, zc], [0, -Math.PI / 2, 0]);
    b.push(X, 0, zc, -Math.PI / 2);
    // carcass
    b.add(bx(W + 0.04, 0.1, D + 0.04), m.walnut, [0, 0.05, 0]);
    b.add(bx(W, 0.86, D), m.walnut, [0, 0.53, 0]);
    b.add(bx(W + 0.04, 0.03, D + 0.04), m.walnut, [0, 0.975, 0]);
    for (const sx of [-1, 1]) {
      b.add(bx(0.05, 1.62, D), m.walnut, [sx * (W / 2 - 0.025), 1.8, 0]);
      const px = sx * W * 0.25;
      b.add(bx(W / 2 - 0.12, 0.62, 0.02), m.walnut, [px, 0.53, D / 2 + 0.008]);
      b.add(bx(W / 2 - 0.09, 0.012, 0.012), m.brass, [px, 0.53 + 0.325, D / 2 + 0.016]);
      b.add(bx(W / 2 - 0.09, 0.012, 0.012), m.brass, [px, 0.53 - 0.325, D / 2 + 0.016]);
      b.add(bx(0.012, 0.65, 0.012), m.brass, [px - (W / 4 - 0.045), 0.53, D / 2 + 0.016]);
      b.add(bx(0.012, 0.65, 0.012), m.brass, [px + (W / 4 - 0.045), 0.53, D / 2 + 0.016]);
      b.add(sph(0.018, 6, 4), m.gold, [sx * 0.05, 0.62, D / 2 + 0.03]);
    }
    b.add(bx(W, 1.62, 0.03), m.walnut, [0, 1.8, -D / 2 + 0.015]);
    b.add(backLight, m.backlight, [0, 1.775, -D / 2 + 0.04]);
    b.add(bx(W, 0.12, D + 0.02), m.walnut, [0, 2.61, 0]);
    b.add(bx(W + 0.08, 0.07, D + 0.08), m.walnut, [0, 2.7, 0]);
    b.add(bx(W + 0.09, 0.015, D + 0.09), m.brass, [0, 2.74, 0]);
    // glass front with brass mullions
    b.add(frontGlass, m.glass, [0, 1.78, D / 2 - 0.02]);
    for (const x of [-(W / 2 - 0.05), 0, W / 2 - 0.05]) b.add(bx(0.02, 1.6, 0.02), m.brass, [x, 1.78, D / 2 - 0.015]);
    b.add(bx(W - 0.08, 0.03, 0.02), m.brass, [0, 2.57, D / 2 - 0.015]);
    b.add(bx(W - 0.08, 0.03, 0.02), m.brass, [0, 0.995, D / 2 - 0.015]);
    // glass shelves
    for (const y of decks) {
      b.add(bx(W - 0.1, 0.014, D - 0.12), m.glass, [0, y, 0]);
      b.add(bx(W - 0.1, 0.014, 0.012), m.brass, [0, y, (D - 0.12) / 2]);
    }
    b.pop();
    if (u === 3) {
      // humidor: cedar cigar boxes with gold trim on every shelf
      b.push(X, 0, zc, -Math.PI / 2);
      for (const y of decks) {
        for (const x of [-0.5, 0, 0.5]) {
          b.add(bx(0.36, 0.08, 0.26), m.cedar, [x, y + 0.047, -0.03], [0, (R() - 0.5) * 0.1, 0]);
          b.add(bx(0.362, 0.012, 0.262), m.gold, [x, y + 0.058, -0.03], [0, 0, 0]);
          b.add(bx(0.3, 0.004, 0.2), m.ivory, [x, y + 0.0885, -0.03], [0, 0, 0]);
        }
      }
      b.pop();
    } else {
      decks.forEach((y: number, di: number) => {
        for (let i = 0; i < 6; i++) {
          const dec = (i + u + di) % 4 === 0;
          const sx = dec ? 1.55 : 1;
          const sy = (dec ? 0.92 : 0.9) + R() * 0.25;
          const loc = mat4([-0.65 + i * 0.26 + (R() - 0.5) * 0.04, y + 0.007, -0.04 + (R() - 0.5) * 0.08], [0, R() * TAU, 0], [sx, sy, sx]);
          bottles.push(frame.clone().multiply(loc));
          bcols.push(dec ? 0xd9a458 : BOTTLE_COLS[Math.floor(R() * BOTTLE_COLS.length)]);
        }
      });
    }
    _v.set(0, 1.8, D / 2 + 0.2).applyMatrix4(frame);
    E.glowCab.push(_v.x, _v.y, _v.z);
  });
  instanced(kit, root, kit.own(BOTTLE.clone()), m.bottle, bottles, bcols);
  // brass rolling ladder on a rail along the cabinets
  const railZ0 = -20.95;
  const railZ1 = -14.65;
  b.between(m.brass, [-0.97, 2.5, railZ0], [-0.97, 2.5, railZ1], 0.017);
  for (const z of [-20.9, -18.6, -16.3, -14.7]) b.between(m.brass, [-0.8, 2.5, z], [-0.97, 2.5, z], 0.012);
  const lz = -18.6;
  for (const sz of [-1, 1]) {
    b.between(m.brass, [-0.99, 2.48, lz + sz * 0.27], [-1.32, 0.02, lz + sz * 0.27], 0.017);
    b.add(cy(0.04, 0.04, 0.025, 10), m.gold, [-0.97, 2.5, lz + sz * 0.27], [Math.PI / 2, 0, 0]);
    b.add(sph(0.022, 6, 4), m.gold, [-1.32, 0.022, lz + sz * 0.27]);
  }
  for (let i = 0; i < 7; i++) {
    const t = 0.08 + i * 0.145;
    const x = -0.99 + (-1.32 + 0.99) * t;
    const y = 2.48 + (0.02 - 2.48) * t;
    b.between(m.walnut, [x, y, lz - 0.27], [x, y, lz + 0.27], 0.014);
  }
  kit.addCollider(-0.75, -17.8, 0.55, 3.2);
}

/* ------------------------------------------------------------------------------------------------ credenza, decanters, tray, globe and the grandfather clock */
interface Pendulum {
  pivot: THREE.Group;
}
function buildCredenza(E: Env): Pendulum {
  const { kit, root, b, m } = E;
  const cx = SALON.cx;
  const cz = -23.5;
  b.push(cx, 0, cz, 0);
  b.add(bx(3.5, 0.62, 0.5), m.walnut, [0, 0.54, 0]);
  b.add(bx(3.56, 0.03, 0.52), m.gold, [0, 0.225, 0]);
  const leg = lathe([[0, 0], [0.025, 0], [0.034, 0.03], [0.022, 0.08], [0.04, 0.13], [0.026, 0.19], [0.034, 0.22], [0, 0.225]], 8);
  for (const x of [-1.72, 0, 1.72]) for (const z of [-0.22, 0.22]) b.add(leg, m.gold, [x, 0, z]);
  b.add(bx(3.7, 0.05, 0.62), m.marble, [0, 0.905, 0]);
  b.add(bx(3.7, 0.012, 0.012), m.gold, [0, 0.875, 0.31]);
  for (const x of [-1.15, 0, 1.15]) {
    b.add(bx(1.0, 0.46, 0.016), m.walnut, [x, 0.54, 0.256]);
    b.add(bx(1.04, 0.012, 0.012), m.gold, [x, 0.54 + 0.24, 0.266]);
    b.add(bx(1.04, 0.012, 0.012), m.gold, [x, 0.54 - 0.24, 0.266]);
    b.add(bx(0.012, 0.49, 0.012), m.gold, [x - 0.52, 0.54, 0.266]);
    b.add(bx(0.012, 0.49, 0.012), m.gold, [x + 0.52, 0.54, 0.266]);
    b.add(sph(0.02, 6, 4), m.gold, [x + 0.42, 0.54, 0.285]);
  }
  const top = 0.93;
  // crystal decanters with whisky
  for (const x of [-1.45, -1.15, -0.85]) {
    b.add(DECANTER, m.glass, [x, top, -0.05]);
    b.add(STOPPER, m.glass, [x, top, -0.05]);
    b.add(cy(0.07, 0.08, 0.14, 10), m.liquor, [x, top + 0.09, -0.05]);
  }
  // silver tray with glasses
  b.add(rbox(0.52, 0.02, 0.34, 0.01), m.silver, [0.3, top + 0.01, 0.02]);
  b.add(bx(0.52, 0.03, 0.012), m.silver, [0.3, top + 0.025, 0.19]);
  b.add(bx(0.52, 0.03, 0.012), m.silver, [0.3, top + 0.025, -0.15]);
  b.add(bx(0.012, 0.03, 0.34), m.silver, [0.56, top + 0.025, 0.02]);
  b.add(bx(0.012, 0.03, 0.34), m.silver, [0.04, top + 0.025, 0.02]);
  for (let i = 0; i < 5; i++) {
    const gx = 0.12 + (i % 3) * 0.16;
    const gz = i < 3 ? -0.06 : 0.1;
    b.add(TUMBLER, m.glass, [gx, top + 0.02, gz]);
    if (i % 2 === 0) b.add(cy(0.0265, 0.0285, 0.035, 10), m.liquor, [gx, top + 0.02 + 0.031, gz]);
  }
  // antique brass globe on a stand
  b.add(cy(0.09, 0.105, 0.025, 14), m.brass, [1.35, top + 0.0125, 0]);
  b.add(cy(0.012, 0.012, 0.17, 8), m.brass, [1.35, top + 0.105, 0]);
  b.add(new THREE.TorusGeometry(0.158, 0.008, 5, 24), m.brass, [1.35, top + 0.31, 0]);
  b.add(sph(0.135, 16, 12), m.globe, [1.35, top + 0.31, 0], [0, 0, 0.41]);
  b.pop();
  kit.addCollider(cx, cz, 1.85, 0.32);

  // grandfather clock
  const kx = -10.4;
  const kz = -23.55;
  b.push(kx, 0, kz, 0);
  b.add(bx(0.58, 0.42, 0.36), m.walnut, [0, 0.21, 0]);
  b.add(bx(0.62, 0.04, 0.4), m.walnut, [0, 0.44, 0]);
  for (const sx of [-1, 1]) b.add(bx(0.035, 1.15, 0.28), m.walnut, [sx * 0.1925, 1.02, 0]);
  b.add(bx(0.42, 1.15, 0.03), m.walnut, [0, 1.02, -0.125]);
  b.add(bx(0.35, 1.0, 0.012), m.ebony, [0, 1.05, -0.104]);
  b.add(new THREE.PlaneGeometry(0.28, 0.96), m.glass, [0, 1.05, 0.146]);
  for (const sx of [-1, 1]) b.add(bx(0.03, 1.0, 0.02), m.walnut, [sx * 0.155, 1.05, 0.15]);
  b.add(bx(0.28, 0.03, 0.02), m.walnut, [0, 1.55, 0.15]);
  b.add(bx(0.28, 0.03, 0.02), m.walnut, [0, 0.55, 0.15]);
  b.add(bx(0.5, 0.52, 0.3), m.walnut, [0, 1.87, 0]);
  b.add(new THREE.PlaneGeometry(0.4, 0.4), m.clockFace, [0, 1.87, 0.152]);
  for (const sx of [-1, 1]) b.add(cy(0.022, 0.022, 0.5, 8), m.gold, [sx * 0.27, 1.87, 0.12]);
  b.add(bx(0.62, 0.06, 0.36), m.walnut, [0, 2.16, 0]);
  b.add(bx(0.4, 0.06, 0.3), m.walnut, [0, 2.22, 0]);
  b.add(sph(0.032, 8, 6), m.gold, [0, 2.29, 0]);
  for (const sx of [-1, 1]) b.add(sph(0.026, 6, 4), m.gold, [sx * 0.27, 2.2, 0.0]);
  b.pop();
  kit.addCollider(kx, kz, 0.31, 0.22);
  // swinging pendulum (a separate small group so it can be animated)
  const pivot = new THREE.Group();
  pivot.position.set(kx, 1.5, kz + 0.03);
  root.add(pivot);
  const pb = new Builder();
  pb.between(m.brass, [0, 0, 0], [0, -0.78, 0], 0.006);
  pb.add(cy(0.075, 0.075, 0.014, 16), m.gold, [0, -0.8, 0], [Math.PI / 2, 0, 0]);
  pb.add(cy(0.03, 0.03, 0.016, 12), m.brass, [0, -0.8, 0], [Math.PI / 2, 0, 0]);
  pb.flush(kit, pivot);
  return { pivot };
}

/* ------------------------------------------------------------------------------------------------ seating: wingbacks, side tables, lamps, chaise, candelabra */
function wingback(E: Env, x: number, z: number, yaw: number, mat: THREE.Material): void {
  const { kit, b, m } = E;
  b.push(x, 0, z, yaw);
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) b.add(cy(0.03, 0.022, 0.13, 8), m.gold, [sx * 0.3, 0.065, sz * 0.28]);
  b.add(rbox(0.76, 0.26, 0.74, 0.05), mat, [0, 0.25, 0]);
  b.add(rbox(0.6, 0.14, 0.58, 0.05), mat, [0, 0.45, 0.06]);
  b.add(rbox(0.74, 0.9, 0.16, 0.06), mat, [0, 0.83, -0.31], [-0.1, 0, 0]);
  for (const sx of [-1, 1]) {
    b.add(rbox(0.12, 0.56, 0.42, 0.05), mat, [sx * 0.34, 0.88, -0.14], [0, -sx * 0.16, 0]);
    b.add(rbox(0.12, 0.3, 0.64, 0.05), mat, [sx * 0.37, 0.56, 0.04]);
  }
  b.pop();
  const frame = mat4([x, 0, z], [0, yaw, 0]);
  for (let i = -6; i <= 6; i++) {
    _v.set(i * 0.055, 0.3, 0.375).applyMatrix4(frame);
    addStud(E, _v.x, _v.y, _v.z, 0.0065);
  }
  kit.addCollider(x, z, 0.5, 0.5);
}

function sideTable(E: Env, x: number, z: number, drink: boolean): void {
  const { kit, b, m } = E;
  b.add(cy(0.29, 0.29, 0.03, 18), m.marble, [x, 0.6, z]);
  b.add(cy(0.3, 0.3, 0.012, 18), m.gold, [x, 0.579, z]);
  b.between(m.gold, [x, 0.58, z], [x, 0.04, z], 0.024);
  for (let i = 0; i < 3; i++) {
    const a = (i / 3) * TAU + 0.3;
    b.between(m.gold, [x, 0.22, z], [x + Math.cos(a) * 0.22, 0.0, z + Math.sin(a) * 0.22], 0.015);
  }
  b.add(bx(0.2, 0.03, 0.14), m.black, [x - 0.08, 0.63, z - 0.03], [0, 0.4, 0]);
  b.add(bx(0.202, 0.008, 0.142), m.gold, [x - 0.08, 0.63, z - 0.03], [0, 0.4, 0]);
  if (drink) {
    b.add(TUMBLER, m.glass, [x + 0.1, 0.615, z + 0.06]);
    b.add(cy(0.0265, 0.0285, 0.04, 10), m.liquor, [x + 0.1, 0.615 + 0.034, z + 0.06]);
  }
  kit.addCollider(x, z, 0.3, 0.3);
}

function floorLamp(E: Env, x: number, z: number): void {
  const { kit, b, m } = E;
  b.add(cy(0.14, 0.16, 0.03, 14), m.gold, [x, 0.015, z]);
  b.add(cy(0.013, 0.013, 1.45, 6), m.gold, [x, 0.75, z]);
  b.add(sph(0.03, 8, 6), m.gold, [x, 0.45, z]);
  b.add(SHADE_GEO, m.shade, [x, 1.6, z]);
  b.add(sph(0.045, 8, 6), m.flame, [x, 1.52, z]);
  E.glowLamp.push(x, 1.6, z);
  kit.addCollider(x, z, 0.17, 0.17);
}

function buildChaise(E: Env): void {
  const { kit, b, m } = E;
  const cx = -13.35;
  const cz = -14.4;
  b.push(cx, 0, cz, Math.PI / 2);
  const mat = m.velvetWine;
  const leg = lathe([[0, 0], [0.02, 0], [0.03, 0.03], [0.02, 0.07], [0.034, 0.11], [0.03, 0.14]], 8);
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) b.add(leg, m.gold, [sx * 0.85, 0, sz * 0.33]);
  b.add(rbox(1.9, 0.26, 0.8, 0.05), mat, [0, 0.27, 0]);
  b.add(rbox(1.76, 0.13, 0.7, 0.05), mat, [0, 0.46, 0.02]);
  b.add(rbox(1.85, 0.42, 0.16, 0.07), mat, [0, 0.66, -0.31], [-0.1, 0, 0]);
  b.add(rbox(0.3, 0.5, 0.8, 0.1), mat, [0.8, 0.6, 0], [0, 0, -0.18]);
  b.add(new THREE.CapsuleGeometry(0.08, 0.5, 2, 8).rotateX(Math.PI / 2), mat, [-0.82, 0.58, 0.0]);
  b.add(rbox(0.5, 0.12, 0.28, 0.05), m.velvetGreen, [0.35, 0.58, -0.12], [0, 0.4, 0.12]);
  b.pop();
  const frame = mat4([cx, 0, cz], [0, Math.PI / 2, 0]);
  for (let i = -14; i <= 14; i++) {
    _v.set(i * 0.06, 0.22, 0.405).applyMatrix4(frame);
    addStud(E, _v.x, _v.y, _v.z, 0.0065);
  }
  kit.addCollider(cx, cz, 0.45, 1.0);
}

function buildCandelabra(E: Env, x: number, z: number): void {
  const { kit, b, m } = E;
  b.add(lathe([[0, 0], [0.16, 0], [0.16, 0.03], [0.08, 0.07], [0.03, 0.12], [0.03, 0.45], [0.06, 0.5], [0.03, 0.55], [0.025, 1.2], [0.05, 1.25], [0.025, 1.3]], 12), m.gold, [x, 0, z]);
  const cs: number[][] = [[0, 1.4, 0], [-0.17, 1.36, 0], [0.17, 1.36, 0], [-0.32, 1.28, 0], [0.32, 1.28, 0]];
  for (const c of cs) {
    if (c[0] !== 0) b.between(m.gold, [x, 1.1, z], [x + c[0], c[1] - 0.04, z + c[2]], 0.012);
    b.add(cy(0.03, 0.02, 0.03, 8), m.gold, [x + c[0], c[1] - 0.015, z + c[2]]);
    b.add(cy(0.0165, 0.0165, 0.17, 6), m.ivory, [x + c[0], c[1] + 0.085, z + c[2]]);
    b.add(sph(0.012, 5, 4), m.flame, [x + c[0], c[1] + 0.2, z + c[2]], [0, 0, 0], [1, 2.2, 1]);
    E.glowFlame.push(x + c[0], c[1] + 0.21, z + c[2]);
  }
  kit.addCollider(x, z, 0.2, 0.2);
}

function buildBust(E: Env, x: number, z: number): void {
  const { kit, b, m } = E;
  b.add(bx(0.6, 0.08, 0.6), m.marble, [x, 0.04, z]);
  b.add(bx(0.44, 0.74, 0.44), m.marble, [x, 0.45, z]);
  b.add(bx(0.54, 0.06, 0.54), m.marble, [x, 0.85, z]);
  b.add(bx(0.4, 0.012, 0.012), m.gold, [x, 0.3, z + 0.223]);
  const y0 = 0.88;
  b.add(sph(0.17, 12, 8), m.marble, [x, y0 + 0.1, z], [0, 0, 0], [1.05, 0.62, 0.6]);
  b.add(cy(0.05, 0.065, 0.14, 10), m.marble, [x, y0 + 0.22, z]);
  b.add(sph(0.1, 12, 10), m.marble, [x, y0 + 0.37, z], [0, 0, 0], [0.9, 1.2, 1.0]);
  b.add(bx(0.022, 0.05, 0.04), m.marble, [x, y0 + 0.36, z + 0.1]);
  b.add(new THREE.TorusGeometry(0.098, 0.008, 4, 14).rotateX(Math.PI / 2), m.gold, [x, y0 + 0.45, z]);
  kit.addCollider(x, z, 0.32, 0.32);
}

function buildBarCart(E: Env, x: number, z: number, yaw: number): void {
  const { kit, b, m } = E;
  b.push(x, 0, z, yaw);
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      b.between(m.brass, [sx * 0.4, 0.08, sz * 0.22], [sx * 0.4, 0.86, sz * 0.22], 0.012);
      b.add(cy(0.06, 0.06, 0.025, 12), m.gold, [sx * 0.4, 0.06, sz * 0.27], [Math.PI / 2, 0, 0]);
    }
  }
  b.add(rbox(0.88, 0.025, 0.52, 0.01), m.ebony, [0, 0.2, 0]);
  b.add(rbox(0.88, 0.025, 0.52, 0.01), m.ebony, [0, 0.82, 0]);
  b.add(bx(0.9, 0.012, 0.012), m.brass, [0, 0.835, 0.265]);
  b.add(bx(0.9, 0.012, 0.012), m.brass, [0, 0.835, -0.265]);
  for (const sz of [-1, 1]) b.between(m.brass, [-0.4, 0.86, sz * 0.22], [-0.54, 1.06, sz * 0.22], 0.012);
  b.between(m.brass, [-0.54, 1.06, -0.22], [-0.54, 1.06, 0.22], 0.012);
  champagneBucket(E, -0.2, 0.8325, 0.0, 0.1);
  for (let i = 0; i < 4; i++) {
    const gx = 0.1 + (i % 2) * 0.17;
    const gz = i < 2 ? -0.12 : 0.12;
    b.add(FLUTE, m.glass, [gx, 0.8325, gz]);
    b.add(cy(0.013, 0.017, 0.07, 8), m.champagne, [gx, 0.8325 + 0.075, gz]);
  }
  for (let i = 0; i < 3; i++) b.add(BOTTLE, m.greenGlass, [-0.25 + i * 0.2, 0.2125, (i % 2) * 0.08 - 0.04]);
  b.pop();
  kit.addCollider(x, z, 0.3, 0.46);
}

function buildPalm(E: Env, x: number, z: number, fronds: THREE.Matrix4[]): void {
  const { kit, b, m, R } = E;
  b.add(lathe([[0, 0], [0.17, 0], [0.2, 0.03], [0.25, 0.28], [0.27, 0.34], [0.25, 0.36], [0.2, 0.35], [0, 0.33]], 14), m.pot, [x, 0, z]);
  b.add(cy(0.265, 0.265, 0.025, 14), m.gold, [x, 0.325, z]);
  b.add(cy(0.22, 0.22, 0.02, 12), m.soil, [x, 0.345, z]);
  b.between(m.trunk, [x, 0.34, z], [x + 0.06, 1.35, z - 0.04], 0.04);
  for (let i = 0; i < 12; i++) {
    const yaw = (i / 12) * TAU + R() * 0.3;
    const tilt = 0.25 + R() * 0.5;
    const s = 0.85 + R() * 0.35;
    fronds.push(mat4([x + 0.06, 1.35, z - 0.04], [0, yaw, tilt], [s, s, s]));
  }
  kit.addCollider(x, z, 0.34, 0.34);
}

/** a palm frond: arching rachis with leaflets on both sides (double sided, lies along +x) */
function frondGeometry(): THREE.BufferGeometry {
  const pos: number[] = [];
  const n = 14;
  const rach = (t: number): number[] => [t * 1.15, 0.5 * t - 0.62 * t * t];
  for (let i = 1; i <= n; i++) {
    const t = i / (n + 1);
    const p = rach(t);
    const q = rach(t + 0.02);
    const tx = q[0] - p[0];
    const ty = q[1] - p[1];
    const tl = Math.hypot(tx, ty);
    const ux = tx / tl;
    const uy = ty / tl;
    const len = 0.34 * (1 - 0.55 * t) * Math.min(1, 0.4 + t * 2.5);
    for (const side of [-1, 1]) {
      pos.push(p[0] - ux * 0.03, p[1] - uy * 0.03, 0, p[0] + ux * 0.03, p[1] + uy * 0.03, 0);
      pos.push(p[0] + ux * 0.12, p[1] + uy * 0.12 - 0.07 * (1 - t) - 0.05, side * len);
    }
  }
  for (let i = 0; i <= 8; i++) {
    const a = rach(i / 9);
    const bb = rach((i + 1) / 9);
    pos.push(a[0], a[1] - 0.004, 0, bb[0], bb[1] - 0.004, 0, bb[0], bb[1] + 0.004, 0);
    pos.push(a[0], a[1] - 0.004, 0, bb[0], bb[1] + 0.004, 0, a[0], a[1] + 0.004, 0);
  }
  const nrm: number[] = [];
  for (let i = 0; i < pos.length / 3; i++) nrm.push(0, 1, 0);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(pos), 3));
  g.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(nrm), 3));
  return g;
}

/* ------------------------------------------------------------------------------------------------ assembly */
function glowPoints(E: Env, positions: number[], size: number, color: number, opacity: number): THREE.PointsMaterial | null {
  if (positions.length === 0) return null;
  const { kit, root, m } = E;
  const g = kit.own(new THREE.BufferGeometry());
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(positions), 3));
  const mat = kit.own(new THREE.PointsMaterial({ map: m.glowTex, color, size, sizeAttenuation: true, transparent: true, opacity, depthWrite: false, blending: THREE.AdditiveBlending }));
  const p = new THREE.Points(g, mat);
  p.frustumCulled = false;
  root.add(p);
  return mat;
}

export const buildSalonFurnish: LoungeBuilder = (kit: LoungeKit): void => {
  const root = kit.root;
  const m = makeMats(kit);
  const E: Env = {
    kit,
    root,
    b: new Builder(),
    m,
    R: rng(1861),
    studs: [],
    chips: [],
    smokeSrc: [],
    glowLamp: [],
    glowFlame: [],
    glowCab: [],
  };

  buildFloorDressing(E);
  buildTable(E);
  buildChairs(E);
  seatWhale(E);
  buildDressing(E);
  const chand = buildChandelier(E);
  buildCabinets(E);
  const clock = buildCredenza(E);

  // corners: wingbacks with side tables and floor lamps (NE, SE), chaise longue + candelabra (SW), plinth bust, palms
  wingback(E, -1.5, -22.9, Math.atan2(-5.5, 4.9), m.velvetGreen);
  wingback(E, -1.5, -12.7, Math.atan2(-5.5, -5.3), m.velvetGreen);
  sideTable(E, -2.75, -23.25, true);
  sideTable(E, -2.7, -12.4, false);
  floorLamp(E, -0.55, -23.4);
  floorLamp(E, -0.55, -12.3);
  buildChaise(E);
  buildCandelabra(E, -13.35, -12.5);
  buildBust(E, -12.1, -23.3);
  buildBarCart(E, -2.4, -16.0, -Math.PI / 2);
  champagneStand(E, -11.3, -16.5);
  const fronds: THREE.Matrix4[] = [];
  buildPalm(E, -9.8, -12.2, fronds);
  buildPalm(E, -4.2, -12.2, fronds);
  buildPalm(E, -13.6, -22.6, fronds);
  instanced(kit, root, kit.own(frondGeometry()), m.leaf, fronds);

  // all static geometry (one mesh per material) and the shared brass studs / buttons
  E.b.flush(kit, root);
  instanced(kit, root, kit.own(sph(1, 4, 2)), m.gold, E.studs);

  // fake glows: floor lamps, candle flames, backlit cabinets; cigar smoke
  const lampGlow = glowPoints(E, E.glowLamp, 1.7, 0xffc070, 0.42);
  const flameGlow = glowPoints(E, E.glowFlame, 0.3, 0xffb860, 0.8);
  const cabGlow = glowPoints(E, E.glowCab, 2.2, 0xffa850, 0.2);
  const smoke = buildSmoke(E);

  // lighting budget: 2 point lights (chandelier + display cabinets)
  const mkLight = (x: number, y: number, z: number, color: number, I: number, dist: number): THREE.PointLight => {
    const l = new THREE.PointLight(color, I, dist, 2);
    l.position.set(x, y, z);
    l.userData['lounge'] = true;
    l.castShadow = false;
    root.add(l);
    return l;
  };
  const lightMain = mkLight(TCX, 3.3, TCZ, 0xffc27a, 13, 10.5);
  const lightSide = mkLight(-1.6, 2.4, -19.2, 0xffa850, 10, 9);

  const ic = chand.crystals ? chand.crystals.instanceColor : null;
  kit.onUpdate((_dt: number, t: number): void => {
    const fl = 0.04 * Math.sin(t * 5.1) + 0.025 * Math.sin(t * 9.7 + 1);
    lightMain.intensity = 13 * (1 + fl);
    lightSide.intensity = 10 * (1 - fl * 0.8);
    m.crystal.emissiveIntensity = 0.5 + 0.18 * Math.sin(t * 1.3);
    chand.grp.rotation.z = 0.012 * Math.sin(t * 0.5);
    chand.grp.rotation.x = 0.01 * Math.sin(t * 0.37 + 1.7);
    chand.halo.opacity = 0.26 + 0.04 * Math.sin(t * 1.9);
    chand.flames.opacity = 0.82 + 0.1 * Math.sin(t * 6) + 0.05 * Math.sin(t * 11 + 2);
    if (ic) {
      const arr = ic.array as Float32Array;
      for (let i = 0; i < chand.n; i++) {
        const v = 0.72 + 0.28 * Math.sin(t * 2.1 + i * 1.913);
        arr[i * 3] = v;
        arr[i * 3 + 1] = v;
        arr[i * 3 + 2] = Math.min(1, v + 0.14);
      }
      ic.needsUpdate = true;
    }
    clock.pivot.rotation.z = 0.14 * Math.sin(t * Math.PI);
    if (flameGlow) flameGlow.opacity = 0.8 + 0.1 * Math.sin(t * 7.3) + 0.05 * Math.sin(t * 12.1 + 1);
    if (lampGlow) lampGlow.opacity = 0.42 + 0.03 * Math.sin(t * 1.3);
    if (cabGlow) cabGlow.opacity = 0.2 + 0.03 * Math.sin(t * 0.8);
    if (smoke) updateSmoke(smoke, t);
  });
};
