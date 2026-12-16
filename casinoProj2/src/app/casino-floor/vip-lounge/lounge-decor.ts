/**
 * VIP lounge FURNITURE + DECOR: seating islands, rugs, chandeliers, gallery wall art, sconces, grand piano,
 * plants, champagne tower, sculpture, coat-check lectern and fake light pools. Everything is procedural.
 * Local frame: origin = floor centre, +x east, +z front wall (door), y up. Pieces are authored facing local +z
 * and placed with a yaw (rotation about y: local +z maps to world (sin yaw, cos yaw)).
 */
import * as THREE from 'three';
import { LOUNGE, LoungeBuilder, LoungeKit } from './lounge-types';

const TAU = Math.PI * 2;
type V3 = number[];

function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/* ------------------------------------------------------------------------------------------------ geometry */
const bx = (w: number, h: number, d: number) => new THREE.BoxGeometry(w, h, d);
const cy = (rt: number, rb: number, h: number, seg = 12, open = false) => new THREE.CylinderGeometry(rt, rb, h, seg, 1, open);
const sph = (r: number, ws = 10, hs = 8) => new THREE.SphereGeometry(r, ws, hs);
const lathe = (pts: number[][], seg = 16) => new THREE.LatheGeometry(pts.map((p) => new THREE.Vector2(p[0], p[1])), seg);
/** flat ring lying in the XZ plane */
const ring = (R: number, t: number, rs = 6, ts = 24) => new THREE.TorusGeometry(R, t, rs, ts).rotateX(Math.PI / 2);

/** Soft rounded box: BoxGeometry with remapped vertices (keeps the box UVs, smooth normals). */
function rbox(w: number, h: number, d: number, r: number): THREE.BufferGeometry {
  const g = new THREE.BoxGeometry(1, 1, 1, 4, 4, 4);
  const H = [w / 2, h / 2, d / 2];
  const rr = Math.min(r, H[0] * 0.95, H[1] * 0.95, H[2] * 0.95);
  const pos = g.attributes['position'] as THREE.BufferAttribute;
  const nor = g.attributes['normal'] as THREE.BufferAttribute;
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
    n += ng.attributes['position'].count;
  }
  const pos = new Float32Array(n * 3);
  const nor = new Float32Array(n * 3);
  const uv = new Float32Array(n * 2);
  let o = 0;
  for (const p of parts) {
    pos.set(p.attributes['position'].array as Float32Array, o * 3);
    if (p.attributes['normal']) nor.set(p.attributes['normal'].array as Float32Array, o * 3);
    if (p.attributes['uv']) uv.set(p.attributes['uv'].array as Float32Array, o * 2);
    o += p.attributes['position'].count;
    p.dispose();
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  out.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  out.computeBoundingSphere();
  return out;
}

const UP = new THREE.Vector3(0, 1, 0);
const _col = new THREE.Color();

/** Collects geometry per material (merged into one mesh each) plus instance matrices and glow-point positions. */
class Builder {
  private groups = new Map<THREE.Material, { g: THREE.BufferGeometry; m: THREE.Matrix4 }[]>();
  readonly inst = new Map<string, { m: THREE.Matrix4; c: number }[]>();
  readonly pts = new Map<string, number[]>();
  private base = new THREE.Matrix4();
  private stack: THREE.Matrix4[] = [];
  private q = new THREE.Quaternion();
  private e = new THREE.Euler(0, 0, 0, 'YXZ');
  private v = new THREE.Vector3();
  private s = new THREE.Vector3();
  private d = new THREE.Vector3();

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
  private local(p: V3, r: V3, s: V3): THREE.Matrix4 {
    this.e.set(r[0], r[1], r[2]);
    this.q.setFromEuler(this.e);
    this.v.set(p[0], p[1], p[2]);
    this.s.set(s[0], s[1], s[2]);
    return new THREE.Matrix4().compose(this.v, this.q, this.s).premultiply(this.base);
  }
  add(g: THREE.BufferGeometry, mat: THREE.Material, p: V3 = [0, 0, 0], r: V3 = [0, 0, 0], s: V3 = [1, 1, 1]): this {
    let l = this.groups.get(mat);
    if (!l) {
      l = [];
      this.groups.set(mat, l);
    }
    l.push({ g, m: this.local(p, r, s) });
    return this;
  }
  /** Thin cylinder (unit geometry g = cylinder radius 1 / height 1) between two local points. */
  between(g: THREE.BufferGeometry, mat: THREE.Material, a: V3, b: V3, radius: number): this {
    this.d.set(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
    const len = this.d.length();
    if (len < 1e-6) return this;
    this.d.multiplyScalar(1 / len);
    this.q.setFromUnitVectors(UP, this.d);
    this.v.set((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2);
    this.s.set(radius, len, radius);
    const m = new THREE.Matrix4().compose(this.v, this.q, this.s).premultiply(this.base);
    let l = this.groups.get(mat);
    if (!l) {
      l = [];
      this.groups.set(mat, l);
    }
    l.push({ g, m });
    return this;
  }
  instance(name: string, p: V3, r: V3 = [0, 0, 0], s: V3 = [1, 1, 1], color = 0xffffff): this {
    let l = this.inst.get(name);
    if (!l) {
      l = [];
      this.inst.set(name, l);
    }
    l.push({ m: this.local(p, r, s), c: color });
    return this;
  }
  stud(p: V3, r = 0.012): this {
    return this.instance('stud', p, [0, 0, 0], [r, r, r]);
  }
  point(name: string, x: number, y: number, z: number): this {
    let l = this.pts.get(name);
    if (!l) {
      l = [];
      this.pts.set(name, l);
    }
    this.v.set(x, y, z).applyMatrix4(this.base);
    l.push(this.v.x, this.v.y, this.v.z);
    return this;
  }
  flush(kit: LoungeKit, parent: THREE.Object3D): void {
    this.groups.forEach((list, mat) => {
      const mesh = new THREE.Mesh(kit.own(mergeInto(list)), mat);
      mesh.castShadow = false;
      mesh.receiveShadow = false;
      parent.add(mesh);
    });
    this.groups.clear();
  }
}

function makeInstanced(
  kit: LoungeKit,
  parent: THREE.Object3D,
  geo: THREE.BufferGeometry,
  mat: THREE.Material,
  list: { m: THREE.Matrix4; c: number }[] | undefined,
  useColor = false,
): THREE.InstancedMesh | null {
  if (!list || list.length === 0) return null;
  const im = new THREE.InstancedMesh(geo, mat, list.length);
  for (let i = 0; i < list.length; i++) {
    im.setMatrixAt(i, list[i].m);
    if (useColor) im.setColorAt(i, _col.setHex(list[i].c));
  }
  im.instanceMatrix.needsUpdate = true;
  if (useColor && im.instanceColor) im.instanceColor.needsUpdate = true;
  im.frustumCulled = false;
  im.castShadow = false;
  im.receiveShadow = false;
  kit.own(im);
  parent.add(im);
  return im;
}

function makePoints(
  kit: LoungeKit,
  parent: THREE.Object3D,
  positions: number[] | undefined,
  map: THREE.Texture,
  color: number,
  size: number,
  opacity: number,
): THREE.PointsMaterial | null {
  if (!positions || positions.length === 0) return null;
  const g = kit.own(new THREE.BufferGeometry());
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(positions), 3));
  const m = kit.own(
    new THREE.PointsMaterial({
      map,
      color,
      size,
      sizeAttenuation: true,
      transparent: true,
      opacity,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    }),
  );
  const p = new THREE.Points(g, m);
  p.frustumCulled = false;
  parent.add(p);
  return m;
}

/** lattice of tufting buttons (matches the 128px tuft texture: buttons at (0,0) and (.5,.5) of every tile) */
function tuftLattice(rx: number, ry: number): number[][] {
  const out: number[][] = [];
  for (let i = 1; i < rx; i++) for (let j = 1; j < ry; j++) out.push([i, j]);
  for (let i = 0; i < rx; i++) for (let j = 0; j < ry; j++) out.push([i + 0.5, j + 0.5]);
  return out;
}

/* ------------------------------------------------------------------------------------------------ paintings */
type Ctx2 = CanvasRenderingContext2D;

function paintRoulette(g: Ctx2, w: number, h: number) {
  const R = rng(11);
  const bg = g.createLinearGradient(0, 0, w, h);
  bg.addColorStop(0, '#1a0610');
  bg.addColorStop(1, '#4a1030');
  g.fillStyle = bg;
  g.fillRect(0, 0, w, h);
  for (let i = 0; i < 90; i++) {
    g.strokeStyle = `rgba(${(120 + R() * 100) | 0},${(20 + R() * 40) | 0},${(50 + R() * 60) | 0},0.16)`;
    g.lineWidth = 2 + R() * 10;
    g.beginPath();
    const x = R() * w, y = R() * h;
    g.moveTo(x, y);
    g.bezierCurveTo(x + R() * 300 - 150, y + R() * 300 - 150, x + R() * 400 - 200, y + R() * 400 - 200, x + R() * 400 - 200, y + R() * 400 - 200);
    g.stroke();
  }
  const cx = w * 0.5, cy2 = h * 0.52, r = Math.min(w, h) * 0.43;
  g.fillStyle = '#b8902f';
  g.beginPath(); g.arc(cx, cy2, r * 1.05, 0, TAU); g.fill();
  g.fillStyle = '#25100a';
  g.beginPath(); g.arc(cx, cy2, r * 1.0, 0, TAU); g.fill();
  const n = 37;
  for (let k = 0; k < n; k++) {
    const a0 = (k / n) * TAU, a1 = ((k + 1) / n) * TAU;
    g.fillStyle = k === 0 ? '#1d6b3a' : k % 2 ? '#a3101e' : '#0d0d10';
    g.beginPath();
    g.arc(cx, cy2, r * 0.92, a0, a1);
    g.arc(cx, cy2, r * 0.56, a1, a0, true);
    g.closePath();
    g.fill();
    g.fillStyle = '#e9d29a';
    g.beginPath(); g.arc(cx + Math.cos((a0 + a1) / 2) * r * 0.97, cy2 + Math.sin((a0 + a1) / 2) * r * 0.97, r * 0.012, 0, TAU); g.fill();
  }
  const hub = g.createRadialGradient(cx - r * 0.1, cy2 - r * 0.1, 2, cx, cy2, r * 0.5);
  hub.addColorStop(0, '#f6e2a0'); hub.addColorStop(1, '#8a6420');
  g.fillStyle = hub;
  g.beginPath(); g.arc(cx, cy2, r * 0.5, 0, TAU); g.fill();
  g.strokeStyle = '#5a3d10'; g.lineWidth = 4;
  for (let k = 0; k < 8; k++) { g.beginPath(); g.moveTo(cx, cy2); g.lineTo(cx + Math.cos(k * TAU / 8) * r * 0.5, cy2 + Math.sin(k * TAU / 8) * r * 0.5); g.stroke(); }
  g.fillStyle = '#e8c566';
  g.beginPath(); g.arc(cx, cy2, r * 0.12, 0, TAU); g.fill();
  g.fillStyle = '#fbfbf4';
  g.beginPath(); g.arc(cx + r * 0.72, cy2 - r * 0.4, r * 0.035, 0, TAU); g.fill();
  g.strokeStyle = 'rgba(255,225,150,0.35)'; g.lineWidth = 3;
  for (let k = 0; k < 6; k++) { g.beginPath(); g.arc(cx, cy2, r * (1.1 + k * 0.05), 0.2 + k * 0.4, 1.0 + k * 0.4); g.stroke(); }
  for (let i = 0; i < 40; i++) { g.fillStyle = `rgba(240,200,90,${0.4 + R() * 0.5})`; g.fillRect(R() * w, R() * h, 4 + R() * 12, 3 + R() * 9); }
}

function paintCards(g: Ctx2, w: number, h: number) {
  const R = rng(23);
  const bg = g.createLinearGradient(0, 0, 0, h);
  bg.addColorStop(0, '#0c3a3c'); bg.addColorStop(1, '#17142e');
  g.fillStyle = bg; g.fillRect(0, 0, w, h);
  for (let i = 0; i < 9; i++) { g.fillStyle = `rgba(${(60 + R() * 80) | 0},${(120 + R() * 80) | 0},${(120 + R() * 60) | 0},0.12)`; g.beginPath(); g.arc(R() * w, R() * h, 40 + R() * 160, 0, TAU); g.fill(); }
  const suits = ['♠', '♥', '♦', '♣', '♠'];
  for (let k = 0; k < 5; k++) {
    g.save();
    g.translate(w * 0.5, h * 0.86);
    g.rotate((k - 2) * 0.27);
    const cw = w * 0.4, ch = h * 0.5;
    g.shadowColor = 'rgba(0,0,0,0.5)'; g.shadowBlur = 16;
    g.fillStyle = '#f2e9d0';
    g.beginPath(); (g as any).roundRect ? (g as any).roundRect(-cw / 2, -ch, cw, ch, 18) : g.rect(-cw / 2, -ch, cw, ch); g.fill();
    g.shadowBlur = 0;
    g.strokeStyle = '#c9a24a'; g.lineWidth = 5; g.strokeRect(-cw / 2 + 10, -ch + 10, cw - 20, ch - 20);
    g.fillStyle = k % 2 ? '#a3101e' : '#16141c';
    g.textAlign = 'center'; g.textBaseline = 'middle';
    g.font = `${cw * 0.55}px serif`; g.fillText(suits[k], 0, -ch * 0.5);
    g.font = `${cw * 0.18}px serif`; g.fillText(suits[k], -cw * 0.3, -ch * 0.88); g.fillText(suits[k], cw * 0.3, -ch * 0.12);
    g.restore();
  }
  for (let i = 0; i < 50; i++) { g.fillStyle = `rgba(235,195,90,${0.3 + R() * 0.6})`; g.fillRect(R() * w, R() * h * 0.6, 3 + R() * 10, 3 + R() * 10); }
  g.strokeStyle = 'rgba(235,195,90,0.7)'; g.lineWidth = 3;
  for (let k = 0; k < 4; k++) { g.beginPath(); g.moveTo(0, h * (0.1 + k * 0.1)); g.lineTo(w, h * (0.02 + k * 0.1)); g.stroke(); }
}

function paintCity(g: Ctx2, w: number, h: number) {
  const R = rng(37);
  const sky = g.createLinearGradient(0, 0, 0, h * 0.7);
  sky.addColorStop(0, '#120a2e'); sky.addColorStop(0.55, '#4a1b5e'); sky.addColorStop(1, '#e0743a');
  g.fillStyle = sky; g.fillRect(0, 0, w, h);
  g.fillStyle = 'rgba(255,240,200,0.9)'; g.beginPath(); g.arc(w * 0.78, h * 0.16, h * 0.06, 0, TAU); g.fill();
  const halo = g.createRadialGradient(w * 0.78, h * 0.16, 2, w * 0.78, h * 0.16, h * 0.3);
  halo.addColorStop(0, 'rgba(255,230,170,0.35)'); halo.addColorStop(1, 'rgba(255,230,170,0)');
  g.fillStyle = halo; g.fillRect(0, 0, w, h);
  const base = h * 0.68;
  for (let layer = 0; layer < 2; layer++) {
    let x = -10;
    while (x < w) {
      const bw = 30 + R() * 70, bh = h * (0.18 + R() * (layer ? 0.3 : 0.22));
      g.fillStyle = layer ? '#0f0a22' : '#1c1233';
      g.fillRect(x, base - bh, bw, bh);
      for (let wy = base - bh + 8; wy < base - 6; wy += 13)
        for (let wx = x + 5; wx < x + bw - 6; wx += 11)
          if (R() < 0.38) { g.fillStyle = R() < 0.8 ? 'rgba(255,205,110,0.9)' : 'rgba(255,140,200,0.85)'; g.fillRect(wx, wy, 5, 7); }
      x += bw + R() * 6;
    }
  }
  const water = g.createLinearGradient(0, base, 0, h);
  water.addColorStop(0, '#2a1840'); water.addColorStop(1, '#0a0618');
  g.fillStyle = water; g.fillRect(0, base, w, h - base);
  for (let i = 0; i < 160; i++) { g.fillStyle = R() < 0.7 ? 'rgba(255,200,110,0.35)' : 'rgba(255,120,190,0.3)'; g.fillRect(R() * w, base + R() * (h - base), 2 + R() * 3, 6 + R() * 28); }
  for (let i = 0; i < 70; i++) { g.strokeStyle = `rgba(255,255,255,${0.03 + R() * 0.07})`; g.lineWidth = 4 + R() * 6; g.beginPath(); const y = R() * h; g.moveTo(0, y); g.lineTo(w, y + R() * 30 - 15); g.stroke(); }
}

function paintField(g: Ctx2, w: number, h: number) {
  const R = rng(51);
  const bg = g.createLinearGradient(0, 0, w, h);
  bg.addColorStop(0, '#3a0b2a'); bg.addColorStop(1, '#14103a');
  g.fillStyle = bg; g.fillRect(0, 0, w, h);
  const blocks: [number, number, string][] = [[0.04, 0.36, 'rgba(176,52,70,0.8)'], [0.42, 0.28, 'rgba(226,150,60,0.75)'], [0.74, 0.2, 'rgba(70,40,130,0.8)']];
  g.filter = 'blur(10px)';
  for (const [y0, hh, c] of blocks) { g.fillStyle = c; g.fillRect(w * 0.08, h * y0, w * 0.84, h * hh); }
  g.filter = 'none';
  for (let s = 0; s < 36; s++) {
    const cx = R() * w, cy2 = R() * h; let a = R() * TAU, r = 4;
    g.strokeStyle = `rgba(${(180 + R() * 70) | 0},${(120 + R() * 100) | 0},${(120 + R() * 130) | 0},0.5)`; g.lineWidth = 2 + R() * 6;
    g.beginPath(); g.moveTo(cx, cy2);
    for (let k = 0; k < 40; k++) { a += 0.28; r += 2.2; g.lineTo(cx + Math.cos(a) * r, cy2 + Math.sin(a) * r); }
    g.stroke();
  }
  for (let i = 0; i < 28; i++) { g.fillStyle = `rgba(240,200,90,${0.5 + R() * 0.5})`; const s = 8 + R() * 26; g.fillRect(R() * w, R() * h, s, s * (0.5 + R())); }
  g.strokeStyle = '#e8c566'; g.lineWidth = 4; g.beginPath(); g.moveTo(w * 0.08, h * 0.4); g.lineTo(w * 0.92, h * 0.4); g.stroke();
}

function paintHorse(g: Ctx2, w: number, h: number) {
  const R = rng(63);
  const sky = g.createLinearGradient(0, 0, 0, h);
  sky.addColorStop(0, '#2a1250'); sky.addColorStop(0.6, '#d8703c'); sky.addColorStop(1, '#f2b45a');
  g.fillStyle = sky; g.fillRect(0, 0, w, h);
  g.fillStyle = 'rgba(255,235,180,0.8)'; g.beginPath(); g.arc(w * 0.2, h * 0.52, h * 0.16, 0, TAU); g.fill();
  g.fillStyle = '#1a0c22'; g.fillRect(0, h * 0.82, w, h * 0.18);
  g.strokeStyle = 'rgba(255,230,170,0.35)'; g.lineWidth = 3;
  for (let i = 0; i < 18; i++) { const y = h * (0.3 + R() * 0.5); g.beginPath(); g.moveTo(w * (0.02 + R() * 0.2), y); g.lineTo(w * (0.25 + R() * 0.2), y); g.stroke(); }
  g.save(); g.translate(w * 0.52, h * 0.5); const u = w * 0.5;
  g.fillStyle = '#12091c'; g.strokeStyle = '#12091c'; g.lineCap = 'round'; g.lineJoin = 'round';
  g.save(); g.rotate(-0.08); g.beginPath(); g.ellipse(0, 0, u * 0.3, u * 0.12, 0, 0, TAU); g.fill(); g.restore();
  g.beginPath(); g.moveTo(u * 0.22, -u * 0.06); g.quadraticCurveTo(u * 0.34, -u * 0.22, u * 0.4, -u * 0.34); g.lineTo(u * 0.5, -u * 0.3); g.quadraticCurveTo(u * 0.4, -u * 0.12, u * 0.3, u * 0.06); g.closePath(); g.fill();
  g.save(); g.translate(u * 0.5, -u * 0.32); g.rotate(0.55); g.beginPath(); g.ellipse(u * 0.05, 0, u * 0.11, u * 0.045, 0, 0, TAU); g.fill(); g.restore();
  g.lineWidth = u * 0.035;
  const legs: number[][] = [[0.2, 0.08, 0.38, 0.2, 0.5, 0.17], [0.16, 0.08, 0.3, 0.26, 0.42, 0.3], [-0.2, 0.06, -0.38, 0.16, -0.5, 0.3], [-0.24, 0.05, -0.36, 0.2, -0.28, 0.32]];
  for (const l of legs) { g.beginPath(); g.moveTo(u * l[0], u * l[1]); g.lineTo(u * l[2], u * l[3]); g.lineTo(u * l[4], u * l[5]); g.stroke(); }
  g.lineWidth = u * 0.05; g.beginPath(); g.moveTo(-u * 0.28, -u * 0.04); g.bezierCurveTo(-u * 0.5, -u * 0.12, -u * 0.6, u * 0.04, -u * 0.72, u * 0.1); g.stroke();
  g.fillStyle = '#e8c566'; g.beginPath(); g.arc(u * 0.05, -u * 0.17, u * 0.045, 0, TAU); g.fill();
  g.fillStyle = '#7a2a90'; g.fillRect(-u * 0.02, -u * 0.13, u * 0.14, u * 0.07);
  g.restore();
}

function paintFigure(g: Ctx2, w: number, h: number) {
  const R = rng(77);
  const bg = g.createLinearGradient(0, 0, w, h);
  bg.addColorStop(0, '#f0b070'); bg.addColorStop(0.5, '#c8506a'); bg.addColorStop(1, '#3a1450');
  g.fillStyle = bg; g.fillRect(0, 0, w, h);
  for (let i = 0; i < 12; i++) { g.fillStyle = `rgba(255,${(180 + R() * 60) | 0},${(120 + R() * 60) | 0},0.1)`; g.fillRect(0, R() * h, w, 10 + R() * 40); }
  g.fillStyle = '#1b0b26';
  g.beginPath();
  g.moveTo(0, h);
  g.lineTo(0, h * 0.78);
  g.bezierCurveTo(w * 0.08, h * 0.74, w * 0.14, h * 0.62, w * 0.2, h * 0.6);
  g.bezierCurveTo(w * 0.3, h * 0.56, w * 0.36, h * 0.6, w * 0.44, h * 0.5);
  g.bezierCurveTo(w * 0.52, h * 0.4, w * 0.6, h * 0.42, w * 0.64, h * 0.52);
  g.bezierCurveTo(w * 0.7, h * 0.66, w * 0.8, h * 0.62, w * 0.9, h * 0.72);
  g.bezierCurveTo(w * 0.95, h * 0.76, w * 0.98, h * 0.8, w, h * 0.82);
  g.lineTo(w, h);
  g.closePath(); g.fill();
  g.beginPath(); g.arc(w * 0.17, h * 0.52, h * 0.065, 0, TAU); g.fill();
  g.strokeStyle = 'rgba(245,205,110,0.9)'; g.lineWidth = 4;
  g.beginPath(); g.moveTo(w * 0.2, h * 0.6); g.bezierCurveTo(w * 0.3, h * 0.56, w * 0.36, h * 0.6, w * 0.44, h * 0.5); g.bezierCurveTo(w * 0.52, h * 0.4, w * 0.6, h * 0.42, w * 0.64, h * 0.52); g.stroke();
  for (let i = 0; i < 26; i++) { g.fillStyle = `rgba(245,205,110,${0.4 + R() * 0.5})`; g.fillRect(R() * w, R() * h * 0.5, 3 + R() * 9, 3 + R() * 9); }
}

function paintGoldLeaf(g: Ctx2, w: number, h: number) {
  const R = rng(91);
  const bg = g.createLinearGradient(0, 0, w, h);
  bg.addColorStop(0, '#0b1030'); bg.addColorStop(1, '#2a1048');
  g.fillStyle = bg; g.fillRect(0, 0, w, h);
  for (let i = 0; i < 260; i++) {
    const t = R(); const x = t * w, y = (1 - t) * h + (R() - 0.5) * h * 0.55;
    const s = 10 + R() * 46;
    const gr = g.createLinearGradient(x, y, x + s, y + s);
    gr.addColorStop(0, '#f6dc86'); gr.addColorStop(1, '#a8791e');
    g.fillStyle = gr; g.globalAlpha = 0.55 + R() * 0.45;
    g.beginPath(); g.moveTo(x, y); g.lineTo(x + s, y + R() * s * 0.4); g.lineTo(x + s * (0.6 + R() * 0.4), y + s); g.lineTo(x - R() * s * 0.3, y + s * 0.7); g.closePath(); g.fill();
  }
  g.globalAlpha = 1;
  g.strokeStyle = 'rgba(235,195,90,0.55)'; g.lineWidth = 2;
  for (let i = 0; i < 22; i++) { const x = R() * w, y = R() * h * 0.5; g.beginPath(); g.moveTo(x, y); g.lineTo(x + R() * 4 - 2, y + 30 + R() * 150); g.stroke(); }
  for (let i = 0; i < 5; i++) { g.strokeStyle = `rgba(150,110,255,${0.15 + R() * 0.2})`; g.lineWidth = 10 + R() * 20; g.beginPath(); g.moveTo(0, R() * h); g.bezierCurveTo(w * 0.3, R() * h, w * 0.6, R() * h, w, R() * h); g.stroke(); }
}

function paintSwirl(g: Ctx2, w: number, h: number) {
  const R = rng(105);
  g.fillStyle = '#1b0f3a'; g.fillRect(0, 0, w, h);
  const pal = ['#2e8f9a', '#6a3fb0', '#e0b04a', '#c24a7a', '#14355e', '#f0dcae'];
  g.lineCap = 'round';
  for (let i = 0; i < 3600; i++) {
    const x = R() * w, y = R() * h;
    const a = Math.sin(x * 0.011 + Math.cos(y * 0.007) * 2) * 2.2 + Math.cos(y * 0.013) * 1.6;
    const pi = Math.floor(((Math.sin(x * 0.006) + Math.cos(y * 0.008) + 2) / 4) * pal.length + R() * 1.1) % pal.length;
    g.strokeStyle = pal[pi]; g.globalAlpha = 0.55 + R() * 0.4; g.lineWidth = 3 + R() * 6;
    g.beginPath(); g.moveTo(x, y); g.lineTo(x + Math.cos(a) * 22, y + Math.sin(a) * 22); g.stroke();
  }
  g.globalAlpha = 1;
}

/* ================================================================================================ BUILD */
export const buildLoungeDecor: LoungeBuilder = (kit: LoungeKit) => {
  const H = LOUNGE.H;
  const root = kit.root;
  const b = new Builder();
  const rand = rng(2024);

  /* ---------------------------------------------------------------- materials */
  const mk = (hex: number, rough: number, metal: number, em?: number, emI = 1) => {
    const m = kit.std(hex, rough, metal);
    if (em !== undefined) {
      m.emissive = new THREE.Color(em);
      m.emissiveIntensity = emI;
    }
    return m;
  };
  const gold = mk(0xe2b84e, 0.3, 0.85, 0x4a3510, 1);
  const goldDark = mk(0xa57f2c, 0.4, 0.8, 0x2a1c06, 1);
  const brass = mk(0xc29a42, 0.32, 0.8, 0x3a2a0c, 1);
  const silver = mk(0xd8dce2, 0.22, 0.9, 0x2a2c30, 1);
  const ebony = mk(0x0c0b0e, 0.16, 0.1, 0x040405, 1);
  const walnut = mk(0x3b2314, 0.5, 0.05, 0x120a05, 1);
  const ivory = mk(0xf1e8d2, 0.6, 0, 0x201c14, 1);
  const paper = mk(0xe9e0c8, 0.85, 0);
  const soil = mk(0x1d130c, 1, 0);
  const trunk = mk(0x4a3220, 0.9, 0);
  const stemGreen = mk(0x2c5a2a, 0.8, 0);
  const bottleGreen = mk(0x0f2e1c, 0.22, 0.15);
  const satinGold = mk(0xb98a2e, 0.38, 0.3, 0x2a1d08, 1);
  const feltDark = mk(0x16100c, 0.9, 0);
  const bookA = mk(0x5a1420, 0.6, 0);
  const bookB = mk(0x14264a, 0.6, 0);
  const bookC = mk(0x1c4a30, 0.6, 0);
  const cigarBrown = mk(0x6a4220, 0.8, 0);
  const glass = kit.own(new THREE.MeshStandardMaterial({ color: 0xeef2ff, roughness: 0.05, metalness: 0.1, transparent: true, opacity: 0.3, side: THREE.DoubleSide, depthWrite: false }));
  const champagneGlass = kit.own(new THREE.MeshStandardMaterial({ color: 0xfff1cc, roughness: 0.05, metalness: 0.1, transparent: true, opacity: 0.42, side: THREE.DoubleSide, depthWrite: false, emissive: new THREE.Color(0x3a2c10), emissiveIntensity: 0.5 }));
  const whisky = kit.own(new THREE.MeshStandardMaterial({ color: 0xc27a1c, roughness: 0.1, metalness: 0, emissive: new THREE.Color(0x7a3c08), emissiveIntensity: 0.7 }));
  const crystalSculpt = kit.own(new THREE.MeshStandardMaterial({ color: 0xdcd0ff, roughness: 0.06, metalness: 0.2, transparent: true, opacity: 0.62, emissive: new THREE.Color(0x7a64c8), emissiveIntensity: 0.55, flatShading: true, depthWrite: false }));
  const lampGlow = kit.own(new THREE.MeshBasicMaterial({ color: 0xffc468 }));
  const flameMat = kit.own(new THREE.MeshBasicMaterial({ color: 0xffd98a }));
  const leafMat = kit.own(new THREE.MeshStandardMaterial({ color: 0x2f7a3a, roughness: 0.65, side: THREE.DoubleSide }));
  const leafyMat = kit.own(new THREE.MeshStandardMaterial({ color: 0x24602c, roughness: 0.85, flatShading: true }));
  const petalMat = kit.own(new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.6, emissive: new THREE.Color(0x2a2030), emissiveIntensity: 0.5 }));
  const chipMat = kit.own(new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.45 }));

  /* ---------------------------------------------------------------- shared canvases / textures */
  const glowTex = (() => {
    const [cv, g] = kit.canvas(128, 128);
    const gr = g.createRadialGradient(64, 64, 0, 64, 64, 64);
    gr.addColorStop(0, 'rgba(255,255,255,1)');
    gr.addColorStop(0.22, 'rgba(255,255,255,0.5)');
    gr.addColorStop(0.55, 'rgba(255,255,255,0.13)');
    gr.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = gr;
    g.fillRect(0, 0, 128, 128);
    return kit.texture(cv);
  })();
  const poolTex = (() => {
    const [cv, g] = kit.canvas(128, 128);
    const gr = g.createRadialGradient(64, 64, 0, 64, 64, 64);
    gr.addColorStop(0, 'rgba(255,196,120,0.5)');
    gr.addColorStop(0.45, 'rgba(255,150,70,0.2)');
    gr.addColorStop(1, 'rgba(255,120,40,0)');
    g.fillStyle = gr;
    g.fillRect(0, 0, 128, 128);
    return kit.texture(cv);
  })();
  const washTex = (() => {
    const [cv, g] = kit.canvas(16, 64);
    const gr = g.createLinearGradient(0, 0, 0, 64);
    gr.addColorStop(0, 'rgba(255,205,130,0.42)');
    gr.addColorStop(1, 'rgba(255,205,130,0)');
    g.fillStyle = gr;
    g.fillRect(0, 0, 16, 64);
    return kit.texture(cv);
  })();
  const poolMat = kit.own(new THREE.MeshBasicMaterial({ map: poolTex, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, opacity: 0.8, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }));
  const washMat = kit.own(new THREE.MeshBasicMaterial({ map: washTex, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 }));

  // grey tuft pattern: puffed diamonds, creases, button dimples (lattice: buttons at (0,0) and (.5,.5) per tile)
  const tuftCv = (() => {
    const [cv, g] = kit.canvas(128, 128);
    g.fillStyle = '#9c9c9c';
    g.fillRect(0, 0, 128, 128);
    for (const c of [[64, 0], [0, 64], [128, 64], [64, 128]]) {
      g.save();
      g.beginPath();
      g.moveTo(c[0] - 64, c[1]); g.lineTo(c[0], c[1] - 64); g.lineTo(c[0] + 64, c[1]); g.lineTo(c[0], c[1] + 64);
      g.closePath();
      g.clip();
      const gr = g.createRadialGradient(c[0], c[1], 2, c[0], c[1], 58);
      gr.addColorStop(0, '#f4f4f4'); gr.addColorStop(0.6, '#cfcfcf'); gr.addColorStop(1, '#7a7a7a');
      g.fillStyle = gr;
      g.fillRect(0, 0, 128, 128);
      g.restore();
    }
    g.strokeStyle = '#3c3c3c'; g.lineWidth = 3;
    for (const s of [[0, 0, 64, 64], [64, 64, 128, 0], [0, 128, 64, 64], [64, 64, 128, 128]]) { g.beginPath(); g.moveTo(s[0], s[1]); g.lineTo(s[2], s[3]); g.stroke(); }
    for (const c of [[0, 0], [128, 0], [64, 64], [0, 128], [128, 128]]) {
      const gr = g.createRadialGradient(c[0], c[1], 0, c[0], c[1], 9);
      gr.addColorStop(0, '#202020'); gr.addColorStop(0.7, '#444'); gr.addColorStop(1, 'rgba(70,70,70,0)');
      g.fillStyle = gr; g.beginPath(); g.arc(c[0], c[1], 9, 0, TAU); g.fill();
    }
    return cv;
  })();
  const tuftTexCache = new Map<string, THREE.CanvasTexture>();
  const tuftTex = (rx: number, ry: number) => {
    const key = rx + 'x' + ry;
    let t = tuftTexCache.get(key);
    if (!t) {
      t = kit.texture(tuftCv, rx, ry);
      t.wrapS = t.wrapT = THREE.RepeatWrapping;
      t.repeat.set(rx, ry);
      t.needsUpdate = true;
      tuftTexCache.set(key, t);
    }
    return t;
  };
  /** velvet (sheen) or leather (clearcoat) upholstery, optionally tufted with rx x ry diamonds over a box face */
  const fabric = (hex: number, o: { rx?: number; ry?: number; leather?: boolean; dbl?: boolean } = {}) => {
    const col = new THREE.Color(hex);
    const p: any = { color: col, roughness: o.leather ? 0.4 : 0.93, metalness: 0, side: o.dbl ? THREE.DoubleSide : THREE.FrontSide };
    if (o.rx) {
      const t = tuftTex(o.rx, o.ry || 1);
      p.map = t; p.bumpMap = t; p.bumpScale = 2.2;
      col.multiplyScalar(1.4);
    }
    if (o.leather) { p.clearcoat = 0.35; p.clearcoatRoughness = 0.35; }
    else { p.sheen = 1; p.sheenRoughness = 0.45; p.sheenColor = new THREE.Color(hex).lerp(new THREE.Color(0xffffff), 0.4); }
    return kit.own(new THREE.MeshPhysicalMaterial(p));
  };

  const marbleCanvas = (dark: boolean, seed: number) => {
    const [cv, g] = kit.canvas(512, 512);
    const R = rng(seed);
    g.fillStyle = dark ? '#0b0b10' : '#eeeae2';
    g.fillRect(0, 0, 512, 512);
    for (let i = 0; i < 12; i++) {
      const gr = g.createRadialGradient(R() * 512, R() * 512, 0, R() * 512, R() * 512, 120 + R() * 160);
      gr.addColorStop(0, dark ? 'rgba(60,60,80,0.18)' : 'rgba(150,150,170,0.16)');
      gr.addColorStop(1, 'rgba(0,0,0,0)');
      g.fillStyle = gr; g.fillRect(0, 0, 512, 512);
    }
    for (let i = 0; i < 20; i++) {
      let x = R() * 512, y = R() * 512, a = R() * TAU;
      const gold1 = R() < 0.45;
      g.strokeStyle = dark ? (gold1 ? 'rgba(214,176,92,0.55)' : 'rgba(235,235,245,0.32)') : gold1 ? 'rgba(180,140,60,0.4)' : 'rgba(80,80,95,0.32)';
      g.lineWidth = 0.6 + R() * 2.2;
      g.beginPath(); g.moveTo(x, y);
      for (let k = 0; k < 7; k++) {
        a += (R() - 0.5) * 1.2;
        const nx = x + Math.cos(a) * (30 + R() * 50), ny = y + Math.sin(a) * (30 + R() * 50);
        g.quadraticCurveTo(x + (R() - 0.5) * 40, y + (R() - 0.5) * 40, nx, ny);
        x = nx; y = ny;
      }
      g.stroke();
    }
    return cv;
  };
  const marbleBlack = kit.own(new THREE.MeshStandardMaterial({ map: kit.texture(marbleCanvas(true, 5)), color: 0xdddddd, roughness: 0.14, metalness: 0.12 }));
  const marbleWhite = kit.own(new THREE.MeshStandardMaterial({ map: kit.texture(marbleCanvas(false, 9)), roughness: 0.16, metalness: 0.05 }));

  /* ---------------------------------------------------------------- upholstery themes */
  const velvetViolet = 0x3d1760;
  const sofaVel = { tuft: fabric(velvetViolet, { rx: 6, ry: 2 }), plain: fabric(velvetViolet) };
  const bqTuft = fabric(0x35124f, { rx: 3, ry: 2 });
  const bqPlain = fabric(0x35124f);
  const wingVel = { tuft: fabric(0x6a1f4a, { rx: 2, ry: 3 }), plain: fabric(0x6a1f4a) };
  const oxSofa = { tuft: fabric(0x4a1016, { rx: 6, ry: 2, leather: true }), plain: fabric(0x4a1016, { leather: true }) };
  const plumLeather = { tuft: fabric(0x3a1030, { rx: 2, ry: 3, leather: true }), plain: fabric(0x3a1030, { leather: true }) };
  const ottomanM = { tuft: fabric(0x3a1030, { rx: 6, ry: 2, leather: true }), plain: fabric(0x3a1030, { leather: true }) };
  const barrelVel = { tuft: fabric(0x1f2c66, { rx: 6, ry: 2, dbl: true }), plain: fabric(0x1f2c66) };
  const barrelLeather = { tuft: fabric(0x3b0d12, { rx: 6, ry: 2, leather: true, dbl: true }), plain: fabric(0x3b0d12, { leather: true }) };
  const stoolVel = fabric(0x5a1d6e);

  /* ---------------------------------------------------------------- tiny helpers */
  const UNIT_CYL = cy(1, 1, 1, 6);
  const LEG = [[0, 0], [0.7, 0], [0.9, 0.06], [0.55, 0.2], [0.8, 0.34], [0.45, 0.52], [0.7, 0.7], [0.95, 0.86], [0.7, 1], [0, 1]];
  function turnedLeg(x: number, z: number, h: number, r: number) {
    b.add(lathe(LEG.map((p) => [p[0] * r, p[1] * h]), 8), gold, [x, 0, z]);
  }
  function tuftButtons(rx: number, ry: number, w: number, h: number, cx: number, cy0: number, z: number, size = 0.011) {
    for (const [i, j] of tuftLattice(rx, ry)) b.stud([cx - w / 2 + (i / rx) * w, cy0 - h / 2 + (j / ry) * h, z], size);
  }
  function pool(x: number, z: number, size: number) {
    b.add(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), poolMat, [x, 0.019, z], [0, 0, 0], [size, 1, size]);
  }
  function candle(x: number, y: number, z: number, h = 0.12) {
    b.add(cy(0.018, 0.018, h, 8), ivory, [x, y + h / 2, z]);
    b.instance('flame', [x, y + h + 0.015, z], [0, 0, 0], [0.011, 0.022, 0.011]);
    b.point('candle', x, y + h + 0.06, z);
  }
  function candleHolder(x: number, y: number, z: number, h = 0.13) {
    b.add(lathe([[0, 0], [0.04, 0], [0.04, 0.01], [0.015, 0.03], [0.012, 0.09], [0.026, 0.1], [0.026, 0.11], [0, 0.11]], 10), gold, [x, y, z]);
    candle(x, y + 0.11, z, h);
  }
  function book(x: number, y: number, z: number, yaw: number, w: number, hh: number, d: number, mat: THREE.Material) {
    b.add(bx(w, hh, d), mat, [x, y + hh / 2, z], [0, yaw, 0]);
    b.add(bx(w * 0.96, hh * 0.8, d * 0.96), paper, [x + Math.cos(yaw) * 0.002, y + hh / 2, z], [0, yaw, 0]);
    b.add(bx(w + 0.002, hh * 0.1, d * 0.2), gold, [x, y + hh * 0.5, z], [0, yaw, 0]);
  }
  const COUPE = [[0, 0], [0.03, 0], [0.032, 0.004], [0.01, 0.008], [0.004, 0.02], [0.004, 0.055], [0.012, 0.062], [0.03, 0.07], [0.046, 0.085], [0.05, 0.096], [0.0485, 0.096], [0.044, 0.087], [0.028, 0.074], [0.01, 0.067], [0, 0.066]];
  const coupe = (x: number, y: number, z: number) => b.instance('coupe', [x, y, z]);
  function decanter(x: number, y: number, z: number) {
    b.add(lathe([[0, 0], [0.05, 0], [0.065, 0.03], [0.06, 0.1], [0.025, 0.15], [0.02, 0.2], [0.027, 0.212], [0.02, 0.215], [0, 0.215]], 12), glass, [x, y, z]);
    b.add(lathe([[0, 0.004], [0.045, 0.004], [0.058, 0.03], [0.054, 0.095], [0, 0.1]], 12), whisky, [x, y, z]);
    b.add(sph(0.022, 8, 6), glass, [x, y + 0.238, z]);
  }
  function iceBucket(x: number, y: number, z: number) {
    b.add(lathe([[0, 0], [0.07, 0], [0.09, 0.03], [0.12, 0.2], [0.126, 0.22], [0.112, 0.22], [0.1, 0.19], [0, 0.18]], 16), silver, [x, y, z]);
    b.add(cy(0.104, 0.104, 0.012, 14), glass, [x, y + 0.19, z]);
    for (const [dx, dz, tz, tx] of [[-0.03, 0.01, 0.2, 0.08], [0.04, -0.02, -0.18, -0.06]]) {
      b.add(lathe([[0, 0], [0.038, 0], [0.04, 0.02], [0.04, 0.17], [0.035, 0.22], [0.016, 0.26], [0.016, 0.31], [0.02, 0.315], [0.02, 0.325], [0, 0.325]], 10), bottleGreen, [x + dx, y + 0.12, z + dz], [tx, 0, tz]);
      b.add(cy(0.0215, 0.0215, 0.075, 10), gold, [x + dx - 0.285 * Math.sin(tz), y + 0.12 + 0.285 * Math.cos(tz) * Math.cos(tx), z + dz + 0.285 * Math.cos(tz) * Math.sin(tx)], [tx, 0, tz]);
    }
  }
  function ashtray(x: number, y: number, z: number) {
    b.add(lathe([[0, 0], [0.06, 0], [0.07, 0.01], [0.075, 0.026], [0.068, 0.028], [0.06, 0.012], [0, 0.012]], 14), goldDark, [x, y, z]);
    b.add(cy(0.008, 0.008, 0.13, 6).rotateZ(Math.PI / 2), cigarBrown, [x + 0.01, y + 0.03, z], [0, 0.4, 0.12]);
  }
  function cigarBox(x: number, y: number, z: number, yaw: number) {
    b.add(bx(0.22, 0.05, 0.14), walnut, [x, y + 0.025, z], [0, yaw, 0]);
    b.add(bx(0.222, 0.012, 0.142), gold, [x, y + 0.03, z], [0, yaw, 0]);
    b.add(bx(0.02, 0.025, 0.006), gold, [x + Math.cos(yaw) * 0, y + 0.05, z + 0.071 * Math.cos(yaw)], [0, yaw, 0]);
  }

  /* ---------------------------------------------------------------- rugs */
  function rugTexture(w: number, h: number, pal: { bg: string; field: string; accent: string }, round: boolean, seed: number) {
    const [cv, g] = kit.canvas(w, h);
    const R = rng(seed);
    const m = Math.min(w, h);
    const fr = m * 0.035;
    const GOLD = '#c9a24a', IVORY = '#ece2c6';
    g.fillStyle = '#e4d8ba';
    g.fillRect(0, 0, w, h);
    g.strokeStyle = 'rgba(110,90,60,0.5)'; g.lineWidth = 1;
    if (round) {
      for (let k = 0; k < 360; k++) { const a = (k / 360) * TAU; g.beginPath(); g.moveTo(w / 2 + Math.cos(a) * (m / 2 - fr), h / 2 + Math.sin(a) * (m / 2 - fr)); g.lineTo(w / 2 + Math.cos(a) * (m / 2 - R() * 2), h / 2 + Math.sin(a) * (m / 2 - R() * 2)); g.stroke(); }
    } else {
      for (let i = 0; i < w; i += 3) { g.beginPath(); g.moveTo(i, 0); g.lineTo(i + R() * 2, fr); g.moveTo(i, h); g.lineTo(i + R() * 2, h - fr); g.stroke(); }
      for (let i = 0; i < h; i += 3) { g.beginPath(); g.moveTo(0, i); g.lineTo(fr, i + R() * 2); g.moveTo(w, i); g.lineTo(w - fr, i + R() * 2); g.stroke(); }
    }
    const shape = (i: number) => {
      g.beginPath();
      if (round) g.arc(w / 2, h / 2, m / 2 - i, 0, TAU);
      else g.rect(i, i, w - 2 * i, h - 2 * i);
    };
    shape(fr); g.fillStyle = pal.bg; g.fill();
    const bandLine = (i: number, lw: number, c: string) => { shape(i); g.lineWidth = lw; g.strokeStyle = c; g.stroke(); };
    bandLine(fr + m * 0.012, m * 0.012, GOLD);
    const b0 = fr + m * 0.04, b1 = fr + m * 0.13;
    shape(b0); g.fillStyle = pal.field; g.fill();
    shape(b1); g.fillStyle = pal.bg; g.fill();
    bandLine(b0, m * 0.007, IVORY); bandLine(b1, m * 0.01, GOLD); bandLine(b1 + m * 0.014, m * 0.004, IVORY);
    // border motifs
    const mid = (b0 + b1) / 2, ds = m * 0.026;
    const diamond = (x: number, y: number, c: string) => { g.fillStyle = c; g.beginPath(); g.moveTo(x, y - ds); g.lineTo(x + ds * 0.7, y); g.lineTo(x, y + ds); g.lineTo(x - ds * 0.7, y); g.closePath(); g.fill(); };
    if (round) {
      const N = 56; for (let k = 0; k < N; k++) { const a = (k / N) * TAU; diamond(w / 2 + Math.cos(a) * (m / 2 - mid), h / 2 + Math.sin(a) * (m / 2 - mid), k % 2 ? GOLD : pal.accent); }
    } else {
      const st = m * 0.075;
      for (let x = b1; x < w - b1 + 1; x += st) { const c = ((x / st) | 0) % 2 ? GOLD : pal.accent; diamond(x, mid, c); diamond(x, h - mid, c); }
      for (let y = b1; y < h - b1 + 1; y += st) { const c = ((y / st) | 0) % 2 ? GOLD : pal.accent; diamond(mid, y, c); diamond(w - mid, y, c); }
    }
    // field + lattice
    const c0 = b1 + m * 0.03;
    g.save(); shape(c0); g.fillStyle = pal.field; g.fill(); g.clip();
    g.strokeStyle = 'rgba(201,162,74,0.16)'; g.lineWidth = 2;
    const sp = m * 0.09;
    for (let k = -h; k < w + h; k += sp) { g.beginPath(); g.moveTo(k, 0); g.lineTo(k + h, h); g.moveTo(k, h); g.lineTo(k + h, 0); g.stroke(); }
    if (!round) { g.fillStyle = pal.accent; g.globalAlpha = 0.55; for (const [cx, cy0] of [[c0, c0], [w - c0, c0], [c0, h - c0], [w - c0, h - c0]]) { g.beginPath(); g.arc(cx, cy0, m * 0.2, 0, TAU); g.fill(); } g.globalAlpha = 1; }
    g.restore();
    // medallion
    const cx = w / 2, cy0 = h / 2;
    const rx = round ? m * 0.3 : (w - 2 * c0) * 0.3, ry = round ? m * 0.3 : (h - 2 * c0) * 0.3;
    const ell = (sx: number, sy: number) => { g.beginPath(); g.ellipse(cx, cy0, rx * sx, ry * sy, 0, 0, TAU); };
    ell(1, 1); g.fillStyle = pal.bg; g.fill(); g.lineWidth = m * 0.012; g.strokeStyle = GOLD; g.stroke();
    ell(0.88, 0.88); g.lineWidth = m * 0.004; g.strokeStyle = IVORY; g.stroke();
    g.beginPath();
    for (let k = 0; k < 32; k++) { const a = (k / 32) * TAU, s = k % 2 ? 0.52 : 0.84; g.lineTo(cx + Math.cos(a) * rx * s, cy0 + Math.sin(a) * ry * s); }
    g.closePath(); g.fillStyle = pal.accent; g.fill(); g.lineWidth = m * 0.004; g.strokeStyle = GOLD; g.stroke();
    ell(0.3, 0.3); g.fillStyle = pal.field; g.fill(); g.lineWidth = m * 0.008; g.strokeStyle = GOLD; g.stroke();
    ell(0.12, 0.12); g.fillStyle = IVORY; g.fill();
    return cv;
  }
  function rug(cx: number, cz: number, w: number, d: number, pal: { bg: string; field: string; accent: string }, seed: number, round = false) {
    const px = round ? 512 : 512;
    const py = round ? 512 : Math.max(256, Math.min(768, Math.round((512 * d) / w)));
    const tex = kit.texture(rugTexture(px, py, pal, round, seed));
    const mat = kit.own(new THREE.MeshStandardMaterial({ map: tex, roughness: 1, metalness: 0 }));
    if (round) {
      b.add(cy(w / 2 + 0.02, w / 2 + 0.02, 0.006, 40), ivory, [cx, 0.0045, cz]);
      b.add(cy(w / 2, w / 2, 0.012, 48), mat, [cx, 0.009, cz]);
    } else {
      b.add(bx(w + 0.04, 0.006, d + 0.04), ivory, [cx, 0.0045, cz]);
      b.add(bx(w, 0.012, d), mat, [cx, 0.009, cz]);
    }
  }

  /* ---------------------------------------------------------------- seating pieces (authored facing +z) */
  type Theme = { tuft: THREE.Material; plain: THREE.Material };

  function chesterfield(U: Theme, w = 2.1) {
    const iw = w - 0.44;
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) turnedLeg(sx * (w / 2 - 0.1), sz * 0.36, 0.12, 0.032);
    b.add(rbox(w, 0.2, 0.93, 0.02), U.plain, [0, 0.22, 0]);
    b.add(bx(w - 0.02, 0.012, 0.94), gold, [0, 0.122, 0]);
    for (let i = 0; i < 3; i++) b.add(rbox(iw / 3 - 0.008, 0.14, 0.7, 0.045), U.plain, [(i - 1) * (iw / 3), 0.385, 0.1]);
    b.add(bx(iw, 0.5, 0.2), U.tuft, [0, 0.57, -0.37]);
    b.add(cy(0.1, 0.1, iw + 0.04, 14).rotateZ(Math.PI / 2), U.plain, [0, 0.82, -0.37]);
    tuftButtons(Math.round(iw / 0.277), 2, iw, 0.5, 0, 0.57, -0.262);
    for (const s of [-1, 1]) {
      const x = s * (w / 2 - 0.11);
      b.add(rbox(0.22, 0.5, 0.93, 0.03), U.plain, [x, 0.57, 0]);
      b.add(cy(0.115, 0.115, 0.93, 14).rotateX(Math.PI / 2), U.plain, [x, 0.82, 0]);
      for (let k = 0; k < 9; k++) b.stud([x + Math.cos((k / 9) * TAU) * 0.075, 0.82 + Math.sin((k / 9) * TAU) * 0.075, 0.468], 0.011);
      b.stud([x, 0.82, 0.468], 0.016);
    }
    const n = Math.floor((w - 0.5) / 0.075);
    for (let i = 0; i <= n; i++) b.stud([-(w / 2 - 0.25) + (i * (w - 0.5)) / n, 0.21, 0.467], 0.01);
  }

  function wingback(U: Theme) {
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) turnedLeg(sx * 0.34, sz * 0.34, 0.12, 0.03);
    b.add(rbox(0.82, 0.2, 0.82, 0.02), U.plain, [0, 0.22, 0]);
    b.add(bx(0.8, 0.012, 0.82), gold, [0, 0.122, 0]);
    b.add(rbox(0.5, 0.14, 0.62, 0.045), U.plain, [0, 0.385, 0.07]);
    b.add(bx(0.5, 0.66, 0.16), U.tuft, [0, 0.65, -0.34]);
    b.add(rbox(0.62, 0.1, 0.2, 0.04), U.plain, [0, 1.0, -0.33]);
    tuftButtons(2, 3, 0.5, 0.66, 0, 0.65, -0.256, 0.01);
    for (const s of [-1, 1]) {
      b.add(rbox(0.1, 0.62, 0.46, 0.035), U.plain, [s * 0.3, 0.63, -0.17], [0, s * -0.1, 0]);
      b.add(rbox(0.14, 0.26, 0.64, 0.04), U.plain, [s * 0.35, 0.45, 0.07]);
      b.add(cy(0.075, 0.075, 0.64, 12).rotateX(Math.PI / 2), U.plain, [s * 0.35, 0.585, 0.07]);
      for (let k = 0; k < 3; k++) b.stud([s * 0.35, 0.36 + k * 0.07, 0.392], 0.01);
    }
    for (let i = 0; i < 11; i++) b.stud([-0.3 + i * 0.06, 0.21, 0.415], 0.009);
  }

  /** round barrel chair: sh = seat height, bh = back height above the seat */
  function barrel(U: Theme, sh: number, bh: number, r = 0.4) {
    for (let k = 0; k < 4; k++) { const a = k * (TAU / 4) + Math.PI / 4; b.add(lathe(LEG.map((p) => [p[0] * 0.026, p[1] * 0.1]), 8), gold, [Math.cos(a) * r * 0.75, 0, Math.sin(a) * r * 0.75]); }
    b.add(cy(r * 0.92, r * 0.92, sh - 0.2, 24), U.plain, [0, 0.1 + (sh - 0.2) / 2 + 0.0, 0]);
    b.add(cy(r * 0.82, r * 0.82, 0.1, 24), U.plain, [0, sh - 0.05, 0.02]);
    b.add(ring(r * 0.93, 0.011, 6, 28), gold, [0, 0.1 + 0.02, 0]);
    b.add(ring(r * 0.93, 0.011, 6, 28), gold, [0, sh - 0.1, 0]);
    // wrap-around back (open cylinder over ~230 degrees, behind the sitter)
    b.add(new THREE.CylinderGeometry(r, r * 1.04, bh + 0.2, 28, 1, true, Math.PI - 2.0, 4.0), U.tuft, [0, sh - 0.1 + (bh + 0.2) / 2, 0]);
  }

  function ottoman(U: Theme, w: number, d: number) {
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) turnedLeg(sx * (w / 2 - 0.1), sz * (d / 2 - 0.1), 0.1, 0.03);
    b.add(rbox(w, 0.34, d, 0.04), U.tuft, [0, 0.27, 0]);
    b.add(bx(w - 0.02, 0.012, d - 0.02), gold, [0, 0.1, 0]);
    const rx = Math.round(w / 0.277), rz = 2;
    for (const [i, j] of tuftLattice(rx, rz)) b.stud([-w / 2 + (i / rx) * w, 0.442, -d / 2 + (j / rz) * d], 0.011);
    for (const sz of [-1, 1]) for (let i = 0; i <= Math.floor((w - 0.2) / 0.07); i++) b.stud([-(w / 2 - 0.1) + i * 0.07, 0.2, sz * (d / 2 + 0.003)], 0.009);
  }

  /** pedestal table: lathe base, rim ring, skirt. sx stretches into an oval */
  function pedestalTable(x: number, z: number, R: number, h: number, top: THREE.Material, sx = 1) {
    const k = R / 0.55, v = h / 0.45;
    const pts = [[0, 0], [0.19 * k, 0], [0.19 * k, 0.012 * v], [0.12 * k, 0.04 * v], [0.05 * k, 0.08 * v], [0.05 * k, 0.11 * v], [0.075 * k, 0.14 * v], [0.05 * k, 0.17 * v], [0.05 * k, 0.32 * v], [0.1 * k, 0.36 * v], [0.17 * k, 0.4 * v], [0.17 * k, 0.405 * v], [0, 0.405 * v]];
    b.add(lathe(pts, 16), gold, [x, 0, z], [0, 0, 0], [sx, 1, 1]);
    b.add(cy(R * 0.95, R * 0.95, 0.03, 28), gold, [x, h - 0.055, z], [0, 0, 0], [sx, 1, 1]);
    b.add(cy(R, R, 0.04, 36), top, [x, h - 0.02, z], [0, 0, 0], [sx, 1, 1]);
    b.add(ring(R, 0.011, 6, 40), gold, [x, h - 0.02, z], [0, 0, 0], [sx, 1, 1]);
  }
  function stool(x: number, z: number) {
    b.add(cy(0.19, 0.19, 0.08, 20), stoolVel, [x, 0.43, z]);
    b.add(ring(0.19, 0.01, 6, 24), gold, [x, 0.39, z]);
    for (let k = 0; k < 4; k++) {
      const a = k * (TAU / 4) + 0.5;
      b.between(UNIT_CYL, gold, [x + Math.cos(a) * 0.16, 0.39, z + Math.sin(a) * 0.16], [x + Math.cos(a) * 0.2, 0, z + Math.sin(a) * 0.2], 0.014);
    }
    b.add(ring(0.185, 0.006, 5, 24), gold, [x, 0.14, z]);
  }

  /* ================================================================ ISLANDS */
  const PAL = {
    a: { bg: '#2a0f3f', field: '#3b1a57', accent: '#6a2a78' },
    b: { bg: '#1d0c33', field: '#2c1450', accent: '#7a2f58' },
    c: { bg: '#3a1230', field: '#4d1c42', accent: '#8a5a22' },
    d: { bg: '#161a3a', field: '#232552', accent: '#6a3a8a' },
    e: { bg: '#1a0b2e', field: '#2a1245', accent: '#7a5a1a' },
  };

  /** (a) west banquette */
  function islandBanquette() {
    rug(-11.5, -5.5, 3.6, 7.9, PAL.a, 31);
    pool(-11.6, -5.5, 6.8);
    const N = 10, z0 = -9, L = 7, segLen = L / N, zc = -5.5;
    const xb = (z: number) => -13.46 + 0.4 * Math.pow((z - zc) / 3.5, 2);
    const dxb = (z: number) => (0.8 * (z - zc)) / 12.25;
    const frame = (z: number, fn: () => void) => {
      const f = dxb(z), len = Math.sqrt(1 + f * f);
      b.push(xb(z) + (1 / len) * 0.45, 0, z + (-f / len) * 0.45, Math.atan2(1, -f));
      fn();
      b.pop();
    };
    for (let i = 0; i < N; i++) {
      const z = z0 + segLen * (i + 0.5);
      frame(z, () => {
        const sw = segLen + 0.05;
        b.add(rbox(sw, 0.24, 0.88, 0.02), bqPlain, [0, 0.18, 0]);
        b.add(bx(sw - 0.02, 0.014, 0.86), gold, [0, 0.066, 0]);
        b.add(rbox(sw - 0.03, 0.15, 0.62, 0.045), bqPlain, [0, 0.375, 0.1]);
        b.add(bx(sw, 0.55, 0.18), bqTuft, [0, 0.575, -0.34]);
        b.add(rbox(sw, 0.08, 0.2, 0.035), bqPlain, [0, 0.87, -0.34]);
        b.add(bx(sw - 0.04, 0.01, 0.01), gold, [0, 0.305, 0.443]);
        b.add(bx(sw, 0.01, 0.012), gold, [0, 0.835, -0.24]);
        tuftButtons(3, 2, sw, 0.55, 0, 0.575, -0.246, 0.011);
        for (let k = 0; k < 5; k++) b.stud([(k - 2) * (sw / 5), 0.18, 0.443], 0.01);
      });
    }
    for (const z of [z0 - 0.02, z0 + L + 0.02]) frame(z, () => b.add(rbox(0.16, 0.6, 0.9, 0.05), bqPlain, [0, 0.6, 0]).add(bx(0.17, 0.012, 0.9), gold, [0, 0.31, 0]));
    kit.addCollider(-12.7, -5.5, 0.8, 3.5);
    // cocktail tables, stools and little things
    for (const z of [-7.6, -5.5, -3.4]) {
      pedestalTable(-11.75, z, 0.32, 0.58, marbleWhite);
      kit.addCollider(-11.75, z, 0.36, 0.36);
    }
    candleHolder(-11.75, 0.58, -7.6, 0.09);
    decanter(-11.85, 0.58, -5.45);
    coupe(-11.62, 0.58, -5.6);
    cigarBox(-11.78, 0.58, -3.45, 0.3);
    ashtray(-11.55, 0.58, -3.3);
    stool(-10.9, -6.55);
    stool(-10.9, -4.45);
  }

  /** (b) centre-west island */
  function islandB() {
    rug(-6.85, 2.0, 5.5, 5.0, PAL.b, 47);
    pool(-7, 2, 7.5);
    pedestalTable(-7, 2, 0.55, 0.45, marbleBlack);
    iceBucket(-6.8, 0.45, 1.9);
    candleHolder(-7.28, 0.45, 2.2, 0.1);
    candle(-7.12, 0.45, 2.35, 0.08);
    candle(-7.38, 0.45, 2.04, 0.07);
    coupe(-7.25, 0.45, 1.68);
    coupe(-6.5, 0.45, 1.72);
    book(-6.62, 0.45, 2.3, 0.4, 0.2, 0.025, 0.14, bookA);
    book(-6.62, 0.475, 2.3, 0.55, 0.19, 0.022, 0.13, bookB);
    b.push(-7, 0, 0.6, 0); chesterfield(sofaVel); b.pop();
    b.push(-7, 0, 3.4, Math.PI); chesterfield(sofaVel); b.pop();
    b.push(-8.95, 0, 2, Math.PI / 2); wingback(wingVel); b.pop();
    b.push(-5.05, 0, 2, -Math.PI / 2); wingback(wingVel); b.pop();
    kit.addCollider(-7, 2, 0.6, 0.6);
    kit.addCollider(-7, 0.6, 1.05, 0.5);
    kit.addCollider(-7, 3.4, 1.05, 0.5);
    kit.addCollider(-8.95, 2, 0.45, 0.45);
    kit.addCollider(-5.05, 2, 0.45, 0.45);
  }

  /** (c) centre-east island: oxblood leather sofa, plum chair, long ottoman */
  function islandC() {
    rug(4.5, 1.0, 5.6, 4.4, PAL.c, 59);
    pool(4.5, 1, 7.5);
    pedestalTable(4.5, 1.0, 0.5, 0.45, marbleBlack, 1.45);
    decanter(4.2, 0.45, 0.95);
    coupe(4.75, 0.45, 1.15);
    coupe(4.9, 0.45, 0.8);
    candleHolder(4.55, 0.45, 1.25, 0.1);
    cigarBox(4.85, 0.45, 1.0, 0.2);
    b.push(4.5, 0, -0.7, 0); chesterfield(oxSofa); b.pop();
    b.push(4.5, 0, 2.55, 0); ottoman(ottomanM, 1.7, 0.6); b.pop();
    b.push(2.4, 0, 1.0, Math.PI / 2); wingback(plumLeather); b.pop();
    b.push(6.6, 0, 1.0, -Math.PI / 2); wingback({ tuft: fabric(0x4a1016, { rx: 2, ry: 3, leather: true }), plain: oxSofa.plain }); b.pop();
    kit.addCollider(4.5, 1, 0.8, 0.5);
    kit.addCollider(4.5, -0.7, 1.05, 0.5);
    kit.addCollider(4.5, 2.55, 0.9, 0.32);
    kit.addCollider(2.4, 1, 0.45, 0.45);
    kit.addCollider(6.6, 1, 0.45, 0.45);
  }

  /** (d) east-window lounge: four low velvet barrel chairs facing the windows + side tables */
  function islandD() {
    rug(11.65, 3.8, 2.8, 6.4, PAL.d, 71);
    pool(11.6, 3.8, 6.5);
    for (const z of [1.5, 3.1, 4.5, 6.1]) {
      b.push(11.6, 0, z, Math.PI / 2); barrel(barrelVel, 0.38, 0.4, 0.4); b.pop();
      kit.addCollider(11.6, z, 0.42, 0.42);
    }
    for (const z of [2.3, 5.3]) {
      pedestalTable(11.7, z, 0.26, 0.5, marbleBlack);
      kit.addCollider(11.7, z, 0.3, 0.3);
    }
    candleHolder(11.7, 0.5, 2.3, 0.08);
    decanter(11.75, 0.5, 5.3);
    coupe(11.55, 0.5, 5.4);
    ashtray(11.6, 0.5, 2.45);
  }

  /** (e) private card table */
  function islandE() {
    const cx = 8, cz = 6;
    rug(cx, cz, 4.2, 4.2, PAL.e, 83, true);
    pool(cx, cz, 6.2);
    // felt: canvas with betting arcs
    const [fcv, fg] = kit.canvas(512, 512);
    const fr = rng(7);
    fg.fillStyle = '#0d4a2a'; fg.fillRect(0, 0, 512, 512);
    for (let i = 0; i < 2500; i++) { fg.fillStyle = `rgba(${fr() < 0.5 ? 0 : 255},${(120 + fr() * 100) | 0},${(60 + fr() * 40) | 0},0.05)`; fg.fillRect(fr() * 512, fr() * 512, 2, 2); }
    fg.strokeStyle = 'rgba(214,176,92,0.8)'; fg.lineWidth = 3;
    for (const r of [210, 150]) { fg.beginPath(); fg.arc(256, 256, r, 0, TAU); fg.stroke(); }
    fg.lineWidth = 2;
    for (let k = 0; k < 6; k++) { const a = (k / 6) * TAU + 0.26; fg.beginPath(); fg.arc(256 + Math.cos(a) * 180, 256 + Math.sin(a) * 180, 24, 0, TAU); fg.stroke(); }
    fg.fillStyle = 'rgba(214,176,92,0.85)'; fg.font = '34px serif'; fg.textAlign = 'center'; fg.textBaseline = 'middle'; fg.fillText('♠ ♥ ♦ ♣', 256, 256);
    const felt = kit.own(new THREE.MeshStandardMaterial({ map: kit.texture(fcv), roughness: 0.95, metalness: 0 }));
    b.add(lathe([[0, 0], [0.5, 0], [0.5, 0.03], [0.42, 0.07], [0.16, 0.16], [0.1, 0.26], [0.1, 0.5], [0.2, 0.58], [0.4, 0.62], [0.4, 0.66], [0, 0.66]], 24), walnut, [cx, 0, cz]);
    b.add(ring(0.42, 0.012, 6, 32), gold, [cx, 0.1, cz]);
    b.add(cy(1.02, 0.98, 0.14, 40), walnut, [cx, 0.69, cz]);
    b.add(cy(0.95, 0.95, 0.02, 40), felt, [cx, 0.75, cz]);
    b.add(ring(0.985, 0.07, 8, 48), feltDark, [cx, 0.755, cz], [0, 0, 0], [1, 0.75, 1]);
    b.add(ring(1.075, 0.014, 6, 56), gold, [cx, 0.72, cz]);
    for (let k = 0; k < 8; k++) { const a = (k / 8) * TAU; b.between(UNIT_CYL, gold, [cx + Math.cos(a) * 1.0, 0.72, cz + Math.sin(a) * 1.0], [cx + Math.cos(a) * 1.075, 0.72, cz + Math.sin(a) * 1.075], 0.008); }
    // chips (stacks), cards, dice
    const chipCols = [0x5b2a86, 0x151515, 0xd4af37, 0xf0e8d0, 0x8a1620];
    const stacks = [[0.45, 0.1], [0.52, 0.2], [0.34, -0.3], [-0.45, 0.35], [-0.2, 0.55], [0.1, -0.55]];
    stacks.forEach((s, si) => {
      const n = 4 + (si % 4) * 2;
      for (let k = 0; k < n; k++) b.instance('chip', [cx + s[0], 0.76 + 0.0017 + k * 0.0035, cz + s[1]], [0, 0, 0], [1, 1, 1], k === n - 1 ? 0xd4af37 : chipCols[si % chipCols.length]);
    });
    for (const [x, z, col] of [[-0.55, -0.25, 0xd4af37], [-0.5, -0.31, 0x5b2a86], [0.2, 0.32, 0xf0e8d0]]) b.instance('chip', [cx + x, 0.7617, cz + z], [0, 0.5, 0], [1, 1, 1], col);
    const cardMat = kit.own(new THREE.MeshStandardMaterial({ color: 0xf2ead4, roughness: 0.5 }));
    const mkCard = (suit: string, red: boolean) => {
      const [cv, g] = kit.canvas(64, 90);
      g.fillStyle = '#f4ecd6'; g.fillRect(0, 0, 64, 90);
      g.strokeStyle = '#c9a24a'; g.lineWidth = 2; g.strokeRect(3, 3, 58, 84);
      g.fillStyle = red ? '#a3101e' : '#17141c'; g.textAlign = 'center'; g.textBaseline = 'middle';
      g.font = '40px serif'; g.fillText(suit, 32, 48); g.font = '16px serif'; g.fillText(red ? 'A' : 'K', 12, 14); g.fillText(red ? 'A' : 'K', 52, 76);
      return kit.own(new THREE.MeshStandardMaterial({ map: kit.texture(cv), roughness: 0.5 }));
    };
    const faceR = mkCard('♥', true), faceB = mkCard('♠', false);
    const faceGeo = new THREE.PlaneGeometry(0.062, 0.088).rotateX(-Math.PI / 2);
    const fan = (x: number, z: number, base: number, mat: THREE.Material) => {
      for (let k = 0; k < 3; k++) {
        const a = base + (k - 1) * 0.28, px = cx + x + Math.sin(a) * 0.03 * k, pz = cz + z + Math.cos(a) * 0.01 * k;
        b.add(bx(0.063, 0.0016, 0.089), cardMat, [px, 0.7608 + k * 0.0018, pz], [0, a, 0]);
        b.add(faceGeo, mat, [px, 0.7608 + k * 0.0018 + 0.0009, pz], [0, a, 0]);
      }
    };
    fan(-0.15, -0.4, 0.4, faceR);
    fan(0.28, 0.4, -0.6, faceB);
    b.add(rbox(0.02, 0.02, 0.02, 0.004), ivory, [cx + 0.0, 0.77, cz + 0.12], [0, 0.4, 0]);
    b.add(rbox(0.02, 0.02, 0.02, 0.004), ivory, [cx + 0.035, 0.77, cz + 0.15], [0, 1.1, 0]);
    coupe(cx - 0.62, 0.76, cz - 0.1);
    decanter(cx - 0.28, 0.76, cz + 0.62);
    for (let k = 0; k < 4; k++) {
      const a = Math.PI / 4 + (k * Math.PI) / 2, px = cx + Math.sin(a) * 1.55, pz = cz + Math.cos(a) * 1.55;
      b.push(px, 0, pz, a + Math.PI); barrel(barrelLeather, 0.46, 0.5, 0.36); b.pop();
    }
    kit.addCollider(cx, cz, 1.15, 1.15);
  }

  /* ================================================================ CHANDELIERS */
  const crystalMat = kit.own(new THREE.MeshStandardMaterial({ color: 0xf2ecff, roughness: 0.06, metalness: 0.15, transparent: true, opacity: 0.78, emissive: new THREE.Color(0x8f78d8), emissiveIntensity: 0.5, flatShading: true, depthWrite: false }));
  const dropGeo = kit.own(new THREE.OctahedronGeometry(1, 0));
  const unitSphere = kit.own(sph(1, 6, 4));
  const chand: { grp: THREE.Group; im: THREE.InstancedMesh | null; n: number; halo: THREE.SpriteMaterial; flames: THREE.PointsMaterial | null; phase: number }[] = [];

  function chandelier(cx: number, cz: number, phase: number) {
    const grp = new THREE.Group();
    grp.position.set(cx, H, cz);
    root.add(grp);
    const cb = new Builder();
    cb.add(lathe([[0.05, -0.11], [0.08, -0.09], [0.2, -0.03], [0.2, 0], [0.05, 0]], 16), gold);
    cb.add(cy(0.012, 0.012, 0.6, 6), gold, [0, -0.41, 0]);
    cb.add(lathe([[0, -1.5], [0.035, -1.48], [0.075, -1.4], [0.04, -1.33], [0.105, -1.24], [0.05, -1.17], [0.14, -1.05], [0.06, -0.92], [0.08, -0.82], [0.035, -0.74], [0, -0.7]], 14), gold);
    const rings: [number, number, number, number][] = [[0.9, -0.95, 8, 0.12], [0.62, -1.2, 6, 0.08], [0.36, -1.42, 4, 0.05]];
    const flames: { m: THREE.Matrix4; c: number }[] = [];
    const flamePts: number[] = [];
    const tq = new THREE.Quaternion(), te = new THREE.Euler(), tp = new THREE.Vector3(), ts = new THREE.Vector3();
    rings.forEach(([R, y, spokes, arch], ri) => {
      cb.add(ring(R, ri === 0 ? 0.02 : 0.016, 6, 48), gold, [0, y, 0]);
      cb.add(ring(R * 0.97, 0.006, 5, 48), goldDark, [0, y - 0.035, 0]);
      for (let s = 0; s < spokes; s++) {
        const a = (s / spokes) * TAU + ri * 0.4;
        let prev: V3 = [Math.cos(a) * 0.09, y + 0.08, Math.sin(a) * 0.09];
        for (let k = 1; k <= 4; k++) {
          const f = k / 4, r = 0.09 + (R - 0.09) * f;
          const p: V3 = [Math.cos(a) * r, y + 0.08 * (1 - f) + arch * Math.sin(Math.PI * f), Math.sin(a) * r];
          cb.between(UNIT_CYL, gold, prev, p, 0.011);
          prev = p;
        }
      }
      if (ri < 2) {
        const nc = ri === 0 ? 8 : 6;
        for (let k = 0; k < nc; k++) {
          const a = ((k + 0.5) / nc) * TAU, x = Math.cos(a) * R, z = Math.sin(a) * R;
          cb.add(cy(0.034, 0.022, 0.03, 8), gold, [x, y + 0.025, z]);
          cb.add(cy(0.017, 0.017, 0.11, 8), ivory, [x, y + 0.095, z]);
          tp.set(x, y + 0.165, z); ts.set(0.012, 0.026, 0.012); tq.identity();
          flames.push({ m: new THREE.Matrix4().compose(tp, tq, ts), c: 0xffffff });
          flamePts.push(x, y + 0.19, z);
        }
      }
    });
    cb.add(sph(0.05, 8, 6), gold, [0, -1.52, 0]);
    // crystals
    const drops: { m: THREE.Matrix4; c: number }[] = [];
    const addDrop = (x: number, y: number, z: number, sx: number, sy: number) => {
      tp.set(x, y, z); te.set(0, rand() * TAU, 0); tq.setFromEuler(te); ts.set(sx, sy, sx);
      drops.push({ m: new THREE.Matrix4().compose(tp, tq, ts), c: 0xffffff });
    };
    const ringDrops: [number, number, number][] = [[0.9, -0.95, 36], [0.62, -1.2, 28], [0.36, -1.42, 20]];
    for (const [R, y, n] of ringDrops) for (let k = 0; k < n; k++) {
      const a = (k / n) * TAU, sy = 0.06 + rand() * 0.04;
      addDrop(Math.cos(a) * R, y - 0.04 - sy, Math.sin(a) * R, 0.024, sy);
    }
    for (let k = 0; k < 8; k++) {
      const a1 = (k / 8) * TAU, a2 = ((k + 1) / 8) * TAU;
      for (const t of [0.25, 0.5, 0.75]) {
        const x = 0.9 * ((1 - t) * Math.cos(a1) + t * Math.cos(a2)), z = 0.9 * ((1 - t) * Math.sin(a1) + t * Math.sin(a2));
        addDrop(x, -0.99 - 0.11 * Math.sin(Math.PI * t), z, 0.02, 0.034);
      }
    }
    addDrop(0, -1.58, 0, 0.045, 0.1);
    cb.flush(kit, grp);
    const im = makeInstanced(kit, grp, dropGeo, crystalMat, drops, true);
    makeInstanced(kit, grp, unitSphere, flameMat, flames);
    const fm = makePoints(kit, grp, flamePts, glowTex, 0xffbb66, 0.4, 0.85);
    const halo = kit.own(new THREE.SpriteMaterial({ map: glowTex, color: 0xffb868, transparent: true, opacity: 0.3, depthWrite: false, blending: THREE.AdditiveBlending }));
    const sp = new THREE.Sprite(halo);
    sp.scale.set(3.6, 3.6, 1);
    sp.position.set(0, -1.15, 0);
    grp.add(sp);
    pool(cx, cz, 6);
    chand.push({ grp, im, n: drops.length, halo, flames: fm, phase });
  }

  /* ================================================================ WALL ART + SCONCES */
  const WALL_X = -LOUNGE.W / 2, FRONT_Z = LOUNGE.D / 2;
  function paintingArt() {
    type Art = { wall: 'W' | 'F'; c: number; w: number; h: number; paint: (g: Ctx2, w: number, h: number) => void };
    const arts: Art[] = [
      { wall: 'W', c: -8.2, w: 1.3, h: 1.0, paint: paintRoulette },
      { wall: 'W', c: -5.5, w: 2.4, h: 1.4, paint: paintCity },
      { wall: 'W', c: -2.7, w: 1.0, h: 1.4, paint: paintCards },
      { wall: 'W', c: 1.0, w: 1.2, h: 1.6, paint: paintField },
      { wall: 'W', c: 4.2, w: 2.0, h: 1.3, paint: paintHorse },
      { wall: 'W', c: 7.8, w: 1.5, h: 1.0, paint: paintFigure },
      { wall: 'F', c: -8, w: 1.5, h: 1.1, paint: paintGoldLeaf },
      { wall: 'F', c: 5, w: 1.6, h: 1.1, paint: paintSwirl },
    ];
    const yc = 2.05, fw = 0.09;
    for (const a of arts) {
      const s = Math.min(400, 1024 / Math.max(a.w, a.h));
      const [cv, g] = kit.canvas(Math.round(a.w * s), Math.round(a.h * s));
      a.paint(g, cv.width, cv.height);
      const tex = kit.texture(cv);
      const pm = kit.own(new THREE.MeshStandardMaterial({ map: tex, roughness: 0.62, metalness: 0, emissive: new THREE.Color(0xffffff), emissiveMap: tex, emissiveIntensity: 0.2 }));
      const mesh = new THREE.Mesh(kit.own(new THREE.PlaneGeometry(a.w, a.h)), pm);
      mesh.castShadow = false; mesh.receiveShadow = false;
      if (a.wall === 'W') { mesh.position.set(WALL_X + 0.042, yc, a.c); mesh.rotation.y = Math.PI / 2; b.push(WALL_X, yc, a.c, Math.PI / 2); }
      else { mesh.position.set(a.c, yc, FRONT_Z - 0.042); mesh.rotation.y = Math.PI; b.push(a.c, yc, FRONT_Z, Math.PI); }
      root.add(mesh);
      const w = a.w, h = a.h;
      b.add(bx(w + 2 * fw, fw, 0.05), gold, [0, h / 2 + fw / 2, 0.055]);
      b.add(bx(w + 2 * fw, fw, 0.05), gold, [0, -h / 2 - fw / 2, 0.055]);
      b.add(bx(fw, h, 0.05), gold, [w / 2 + fw / 2, 0, 0.055]);
      b.add(bx(fw, h, 0.05), gold, [-w / 2 - fw / 2, 0, 0.055]);
      b.add(bx(w + 0.02, 0.03, 0.04), goldDark, [0, h / 2 - 0.015, 0.064]);
      b.add(bx(w + 0.02, 0.03, 0.04), goldDark, [0, -h / 2 + 0.015, 0.064]);
      b.add(bx(0.03, h - 0.06, 0.04), goldDark, [w / 2 - 0.015, 0, 0.064]);
      b.add(bx(0.03, h - 0.06, 0.04), goldDark, [-w / 2 + 0.015, 0, 0.064]);
      for (const sx of [-1, 1]) for (const sy of [-1, 1]) b.stud([sx * (w / 2 + fw / 2), sy * (h / 2 + fw / 2), 0.082], 0.02);
      const yl = h / 2 + fw + 0.11, ll = Math.min(0.7, w * 0.55);
      b.add(bx(0.05, 0.06, 0.015), brass, [0, yl, 0.037]);
      b.add(bx(0.02, 0.02, 0.2), brass, [0, yl, 0.13]);
      b.add(cy(0.026, 0.026, ll, 10).rotateZ(Math.PI / 2), brass, [0, yl, 0.235]);
      b.add(bx(ll * 0.9, 0.006, 0.025), lampGlow, [0, yl - 0.03, 0.235]);
      b.add(new THREE.PlaneGeometry(1, 1), washMat, [0, h / 2 - h * 0.25, 0.0455], [0, 0, 0], [w * 0.86, h * 0.5, 1]);
      b.pop();
    }
    // picture rail along the west wall
    b.push(WALL_X, 0, 0, Math.PI / 2);
    b.add(bx(19.6, 0.05, 0.03), gold, [0, 3.2, 0.015]);
    b.add(bx(19.6, 0.012, 0.045), goldDark, [0, 3.235, 0.0225]);
    b.pop();
  }

  const fanGeo = (() => {
    const sh = new THREE.Shape();
    sh.moveTo(0.07, 0);
    const N = 14;
    for (let k = 0; k <= N; k++) { const a = (k * Math.PI) / N, r = k % 2 === 0 ? 0.27 : 0.22; sh.lineTo(r * Math.cos(a) * 0.9, 0.04 + r * Math.sin(a)); }
    sh.lineTo(-0.07, 0);
    sh.closePath();
    return new THREE.ExtrudeGeometry(sh, { depth: 0.018, bevelEnabled: false, curveSegments: 4 });
  })();
  function sconces() {
    const place = (wall: 'W' | 'F', pos: number) => {
      if (wall === 'W') b.push(WALL_X, 2.4, pos, Math.PI / 2); else b.push(pos, 2.4, FRONT_Z, Math.PI);
      b.add(fanGeo, gold, [0, -0.13, 0.004]);
      b.add(bx(0.05, 0.2, 0.012), goldDark, [0, 0.0, 0.024]);
      for (let k = 0; k < 5; k++) { const a = Math.PI * (0.18 + (k * 0.64) / 4); b.between(UNIT_CYL, goldDark, [0, -0.09, 0.024], [Math.cos(a) * 0.2, -0.09 + Math.sin(a) * 0.24, 0.024], 0.004); }
      b.add(cy(0.046, 0.032, 0.2, 10), lampGlow, [0, 0.06, 0.07]);
      b.add(cy(0.05, 0.05, 0.014, 10), gold, [0, 0.168, 0.07]);
      b.add(cy(0.036, 0.036, 0.014, 10), gold, [0, -0.046, 0.07]);
      b.add(bx(0.03, 0.03, 0.05), gold, [0, 0.0, 0.042]);
      b.point('sconce', 0, 0.06, 0.12);
      b.pop();
    };
    for (const z of [-9.9, -7.08, -3.75, -0.9, 2.4, 6.1, 9.4]) place('W', z);
    for (const x of [-10.4, -5.6, 2.7, 7.4]) place('F', x);
  }

  /* ================================================================ GRAND PIANO */
  function piano() {
    const keyCv = (() => {
      const [cv, g] = kit.canvas(1024, 128);
      g.fillStyle = '#f4efe2'; g.fillRect(0, 0, 1024, 128);
      const kw = 1024 / 52;
      g.strokeStyle = '#3a3630'; g.lineWidth = 1.5;
      for (let i = 0; i <= 52; i++) { g.beginPath(); g.moveTo(i * kw, 0); g.lineTo(i * kw, 128); g.stroke(); }
      g.fillStyle = '#0b0b0d';
      for (let i = 0; i < 51; i++) { const n = (i + 5) % 7; if (n === 0 || n === 1 || n === 3 || n === 4 || n === 5) g.fillRect((i + 1) * kw - kw * 0.3, 0, kw * 0.6, 78); }
      return cv;
    })();
    const keyMat = kit.own(new THREE.MeshStandardMaterial({ map: kit.texture(keyCv), roughness: 0.35 }));
    const deskVel = fabric(0x1a0f2a);
    const P = (s: number, x: number, y: number) => [x * s, 0.1 + (y - 0.1) * s];
    const shp = (s: number) => {
      const sh = new THREE.Shape();
      let p = P(s, -0.75, -0.9); sh.moveTo(p[0], p[1]);
      p = P(s, 0.75, -0.9); sh.lineTo(p[0], p[1]);
      p = P(s, 0.75, -0.2); sh.lineTo(p[0], p[1]);
      const c1 = P(s, 0.75, 0.5), c2 = P(s, 0.35, 1.0), e1 = P(s, -0.2, 1.05);
      sh.bezierCurveTo(c1[0], c1[1], c2[0], c2[1], e1[0], e1[1]);
      const c3 = P(s, -0.5, 1.08), c4 = P(s, -0.7, 1.1), e2 = P(s, -0.75, 1.1);
      sh.bezierCurveTo(c3[0], c3[1], c4[0], c4[1], e2[0], e2[1]);
      sh.closePath();
      return sh;
    };
    b.push(-10.5, 0, 4, -0.5);
    b.add(new THREE.ExtrudeGeometry(shp(1), { depth: 0.26, bevelEnabled: true, bevelThickness: 0.01, bevelSize: 0.01, bevelSegments: 2, curveSegments: 20 }).rotateX(-Math.PI / 2), ebony, [0, 0.72, 0]);
    b.add(new THREE.ExtrudeGeometry(shp(0.9), { depth: 0.004, bevelEnabled: false, curveSegments: 20 }).rotateX(-Math.PI / 2), goldDark, [0, 0.9955, 0]);
    // lid, hinged along the bass side, propped half open
    b.add(new THREE.ExtrudeGeometry(shp(1.0), { depth: 0.03, bevelEnabled: true, bevelThickness: 0.004, bevelSize: 0.004, bevelSegments: 1, curveSegments: 20 }).rotateX(-Math.PI / 2).translate(0.75, 0, 0), ebony, [-0.75, 1.0, 0], [0, 0, 0.55]);
    b.between(UNIT_CYL, brass, [0.36, 0.996, -0.4], [0.36, 1.64, -0.4], 0.008);
    b.add(bx(1.4, 0.04, 0.26), ebony, [0, 0.745, 0.77]);
    b.add(new THREE.PlaneGeometry(1.22, 0.15).rotateX(-Math.PI / 2), keyMat, [0, 0.7655, 0.78]);
    for (const s of [-1, 1]) b.add(bx(0.09, 0.1, 0.28), ebony, [s * 0.68, 0.78, 0.77]);
    b.add(bx(1.3, 0.2, 0.05), ebony, [0, 0.86, 0.6]);
    b.add(bx(1.26, 0.012, 0.012), gold, [0, 0.8, 0.88]);
    b.add(bx(0.62, 0.34, 0.014), ebony, [0, 1.16, 0.55], [-0.3, 0, 0]);
    b.add(bx(0.56, 0.2, 0.004), goldDark, [0, 1.16, 0.557], [-0.3, 0, 0]);
    // legs, lyre, pedals
    for (const [x, z] of [[-0.66, 0.78], [0.66, 0.78], [-0.45, -0.95]]) {
      b.add(lathe([[0, 0], [0.04, 0], [0.045, 0.03], [0.04, 0.2], [0.06, 0.4], [0.05, 0.6], [0.07, 0.72], [0, 0.72]], 10), ebony, [x, 0, z]);
      b.add(sph(0.028, 8, 6), gold, [x, 0.028, z]);
    }
    for (const s of [-1, 1]) b.between(UNIT_CYL, gold, [s * 0.13, 0.7, 0.55], [s * 0.13, 0.1, 0.64], 0.017);
    b.add(bx(0.34, 0.05, 0.14), brass, [0, 0.085, 0.65]);
    for (const x of [-0.1, 0, 0.1]) b.add(bx(0.05, 0.012, 0.16), gold, [x, 0.105, 0.74]);
    b.add(bx(0.28, 0.02, 0.02), gold, [0, 0.45, 0.6]);
    // bench
    b.add(rbox(0.9, 0.1, 0.4, 0.03), deskVel, [0, 0.5, 1.45]);
    b.add(bx(0.92, 0.012, 0.42), gold, [0, 0.445, 1.45]);
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) turnedLeg(sx * 0.4, 1.45 + sz * 0.16, 0.45, 0.032);
    // candelabra
    b.add(lathe([[0, 0], [0.07, 0], [0.07, 0.012], [0.03, 0.04], [0.016, 0.1], [0.02, 0.2], [0.012, 0.26], [0, 0.26]], 12), gold, [0.58, 0.9995, 0.45]);
    for (const dx of [-0.1, 0, 0.1]) {
      if (dx !== 0) b.between(UNIT_CYL, gold, [0.58, 1.17, 0.45], [0.58 + dx, 1.23, 0.45], 0.007);
      b.add(cy(0.016, 0.012, 0.02, 8), gold, [0.58 + dx, dx === 0 ? 1.26 : 1.235, 0.45]);
      candle(0.58 + dx, dx === 0 ? 1.27 : 1.245, 0.45, 0.1);
    }
    b.pop();
    pool(-10.7, 4.3, 5.2);
    kit.addCollider(-10.75, 4.15, 1.0, 1.55);
  }

  /* ================================================================ PLANTS, TABLE, SCULPTURE, LECTERN, VASES */
  const frondGeo = (() => {
    const g = new THREE.PlaneGeometry(0.3, 1, 2, 8);
    const p = g.attributes['position'] as THREE.BufferAttribute;
    for (let i = 0; i < p.count; i++) {
      const xn = p.getX(i) / 0.15, t = p.getY(i) + 0.5;
      const wv = Math.sin(Math.PI * Math.min(1, 0.1 + 0.9 * t)) * 0.12;
      p.setXYZ(i, xn * wv, -0.45 * t * t + Math.abs(xn) * 0.04 * (1 - t * 0.6), t);
    }
    g.computeVertexNormals();
    return kit.own(g);
  })();
  function planter(x: number, z: number, r: number, h: number) {
    b.add(lathe([[0, 0], [r * 0.72, 0], [r * 0.78, 0.03], [r * 0.92, h * 0.3], [r, h * 0.85], [r * 1.08, h * 0.88], [r * 1.08, h], [r * 0.94, h], [r * 0.94, h - 0.02], [0, h - 0.02]], 20), gold, [x, 0, z]);
    b.add(cy(r * 0.92, r * 0.92, 0.03, 16), soil, [x, h - 0.025, z]);
  }
  function palm(x: number, z: number, seed: number) {
    const rr = rng(seed);
    planter(x, z, 0.3, 0.55);
    const stems: [number, number, number][] = [[0.05, 0.02, 1.8], [0.2, -0.1, 1.5], [-0.17, -0.12, 1.65]];
    for (const [lx, lz, hh] of stems) {
      const top: V3 = [x + lx, 0.5 + hh, z + lz];
      b.between(UNIT_CYL, trunk, [x, 0.5, z], top, 0.03);
      for (let k = 0; k < 8; k++) {
        const pitch = 0.95 - k * 0.19, sc = 0.9 + rr() * 0.35;
        b.instance('frond', top, [-pitch, k * 2.4 + rr() * 0.5, 0], [1.2 * sc, 1, 1.4 * sc]);
      }
    }
    kit.addCollider(x, z, 0.35, 0.35);
  }
  function orchid(x: number, z: number, seed: number) {
    const rr = rng(seed);
    b.add(lathe([[0, 0], [0.2, 0], [0.2, 0.03], [0.15, 0.06], [0.14, 0.7], [0.18, 0.76], [0.18, 0.8], [0, 0.8]], 20), marbleBlack, [x, 0, z]);
    b.add(ring(0.185, 0.012, 5, 28), gold, [x, 0.8, z]);
    b.add(ring(0.205, 0.012, 5, 28), gold, [x, 0.035, z]);
    b.add(cy(0.17, 0.17, 0.2, 18), gold, [x, 0.9, z]);
    b.add(cy(0.15, 0.15, 0.02, 14), soil, [x, 1.0, z]);
    const cols = [0xf6efe3, 0xe9b6d0, 0xb78be0, 0xf6efe3];
    for (const s of [-1, 1]) {
      const pts: V3[] = [[0, 0, 0], [0.02 * s, 0.38, 0.0], [0.12 * s, 0.7, 0.04], [0.3 * s, 0.85, 0.06], [0.46 * s, 0.82, 0.04]];
      for (let k = 0; k < pts.length - 1; k++) b.between(UNIT_CYL, stemGreen, [x + pts[k][0], 1.0 + pts[k][1], z + pts[k][2]], [x + pts[k + 1][0], 1.0 + pts[k + 1][1], z + pts[k + 1][2]], 0.007);
      for (let k = 0; k < 9; k++) {
        const f = 0.45 + (k / 9) * 0.55, i0 = Math.min(3, Math.floor(f * 4)), t = f * 4 - i0;
        const px = x + pts[i0][0] + (pts[i0 + 1][0] - pts[i0][0]) * t, py = 1.0 + pts[i0][1] + (pts[i0 + 1][1] - pts[i0][1]) * t, pz = z + pts[i0][2] + (pts[i0 + 1][2] - pts[i0][2]) * t;
        b.instance('flower', [px, py, pz + 0.02], [0, rr() * TAU, 0.3], [0.036, 0.03, 0.014], cols[k % cols.length]);
        b.instance('flower', [px + 0.01, py + 0.03, pz - 0.02], [0, rr() * TAU, -0.3], [0.03, 0.026, 0.012], cols[(k + 1) % cols.length]);
      }
    }
    for (let k = 0; k < 5; k++) b.instance('frond', [x, 1.0, z], [-0.5, k * 1.26 + rr() * 0.3, 0], [1.6, 1, 0.38]);
    kit.addCollider(x, z, 0.35, 0.35);
  }
  function topiary(x: number, z: number, seed: number) {
    const rr = rng(seed);
    planter(x, z, 0.28, 0.5);
    b.between(UNIT_CYL, trunk, [x, 0.5, z], [x, 1.85, z], 0.024);
    const ball = (cy0: number, R: number, n: number) => {
      b.add(sph(R * 0.92, 12, 9), leafyMat, [x, cy0, z]);
      for (let i = 0; i < n; i++) {
        const yy = 1 - (2 * (i + 0.5)) / n, r2 = Math.sqrt(1 - yy * yy), th = i * 2.39996;
        b.instance('leafy', [x + Math.cos(th) * r2 * R, cy0 + yy * R, z + Math.sin(th) * r2 * R], [rr() * 3, rr() * 3, 0], [R * 0.3, R * 0.26, R * 0.3]);
      }
    };
    ball(1.4, 0.3, 70);
    ball(1.92, 0.18, 36);
    kit.addCollider(x, z, 0.35, 0.35);
  }
  function floorVase(x: number, z: number, seed: number) {
    const rr = rng(seed);
    b.add(lathe([[0, 0], [0.13, 0], [0.15, 0.02], [0.2, 0.2], [0.17, 0.4], [0.12, 0.55], [0.11, 0.62], [0.15, 0.72], [0.16, 0.74], [0, 0.74]], 18), ivory, [x, 0, z]);
    b.add(ring(0.16, 0.012, 5, 24), gold, [x, 0.73, z]);
    b.add(ring(0.152, 0.01, 5, 24), gold, [x, 0.04, z]);
    b.add(lathe([[0.04, 0.26], [0.2, 0.26], [0.205, 0.3], [0.04, 0.3]], 18), gold, [x, 0.0, z]);
    const cols = [0xf5ecd9, 0xb78be0, 0xe9a8c0, 0xf5ecd9];
    for (let i = 0; i < 30; i++) {
      const a = rr() * TAU, rad = Math.sqrt(rr()) * 0.24, hh = 1.0 + (0.25 - rad) * 0.9 + rr() * 0.12;
      const fx = x + Math.cos(a) * rad, fz = z + Math.sin(a) * rad;
      if (i % 3 === 0) b.between(UNIT_CYL, stemGreen, [x, 0.74, z], [fx, hh, fz], 0.006);
      b.instance('flower', [fx, hh, fz], [rr() * 3, rr() * 3, 0], [0.05, 0.045, 0.05], cols[i % cols.length]);
    }
    for (let i = 0; i < 12; i++) { const a = (i / 12) * TAU, rad = 0.17; b.instance('leafy', [x + Math.cos(a) * rad, 0.95 + rr() * 0.12, z + Math.sin(a) * rad], [rr() * 3, rr() * 3, 0], [0.07, 0.04, 0.07]); }
    kit.addCollider(x, z, 0.3, 0.3);
  }

  function champagneTable() {
    const cx = 3.2, cz = 7.5, top = 0.78;
    b.add(lathe([[0, 0], [0.78, 0], [0.8, 0.02], [0.7, 0.35], [0.65, 0.62], [0.62, 0.75], [0.64, 0.77], [0.6, 0.78], [0, 0.78]], 28), satinGold, [cx, 0, cz]);
    b.add(ring(0.79, 0.012, 5, 40), gold, [cx, 0.025, cz]);
    b.add(ring(0.64, 0.018, 6, 36), goldDark, [cx, 0.74, cz]);
    b.add(cy(0.34, 0.34, 0.012, 28), gold, [cx, top + 0.006, cz]);
    const s = 0.105;
    for (let L = 0; L < 4; L++) {
      const n = 4 - L, y = top + 0.012 + L * 0.088;
      for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) coupe(cx + (i - (n - 1) / 2) * s, y, cz + (j - (n - 1) / 2) * s);
    }
    for (let k = 0; k < 5; k++) { const a = 0.4 + k * 0.5; coupe(cx + Math.cos(a) * 0.45, top, cz + Math.sin(a) * 0.45 + 0.1); }
    b.point('candle', cx, top + 0.45, cz);
    b.add(bx(0.25, 0.15, 0.012), gold, [cx, 0.885, 7.92], [-0.25, 0, 0]);
    const [cv, g] = kit.canvas(256, 128);
    g.fillStyle = '#14081f'; g.fillRect(0, 0, 256, 128);
    g.strokeStyle = '#d9b24e'; g.lineWidth = 4; g.strokeRect(6, 6, 244, 116);
    g.fillStyle = '#e8c566'; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.font = '28px serif'; g.fillText('RESERVE CUVÉE', 128, 42);
    g.font = '15px serif'; g.fillText('complimentary for members', 128, 78);
    g.fillText('♠   ♥   ♦   ♣', 128, 102);
    const sm = kit.own(new THREE.MeshStandardMaterial({ map: kit.texture(cv), roughness: 0.5, emissive: new THREE.Color(0xffffff), emissiveIntensity: 0.12 }));
    const sign = new THREE.Mesh(kit.own(new THREE.PlaneGeometry(0.22, 0.11)), sm);
    sign.position.set(cx, 0.8856, 7.9305);
    sign.rotation.x = -0.25;
    root.add(sign);
    pool(cx, cz, 4.2);
    kit.addCollider(cx, cz, 0.7, 0.7);
  }

  function sculpture() {
    const x = 12.4, z = -1.6;
    b.add(bx(0.9, 0.95, 0.9), marbleBlack, [x, 0.475, z]);
    b.add(bx(1.0, 0.05, 1.0), gold, [x, 0.95, z]);
    b.add(bx(0.96, 0.04, 0.96), gold, [x, 0.03, z]);
    b.add(cy(0.38, 0.38, 0.04, 8), goldDark, [x, 0.99, z]);
    const spec = [[0, 0, 1.05, 0, 0], [0.12, 0.06, 0.8, 0.28, -0.3], [-0.12, 0.08, 0.72, -0.25, 0.3], [0.06, -0.14, 0.62, 0.35, 0.25], [-0.1, -0.1, 0.55, -0.3, -0.35], [0.18, -0.06, 0.4, 0.1, -0.6], [-0.2, 0.05, 0.38, 0.0, 0.6], [0.0, 0.18, 0.46, -0.5, 0.0]];
    for (const [dx, dz, hh, rx, rz] of spec) {
      const r = 0.045 + hh * 0.03;
      b.add(cy(r, r, hh, 6).translate(0, hh / 2, 0), crystalSculpt, [x + dx, 1.01, z + dz], [rx, 0, rz]);
      b.add(new THREE.ConeGeometry(r, r * 1.6, 6).translate(0, hh + r * 0.8, 0), crystalSculpt, [x + dx, 1.01, z + dz], [rx, 0, rz]);
    }
    b.point('sculpt', x, 1.5, z);
    pool(x, z, 3.4);
    kit.addCollider(x, z, 0.5, 0.5);
  }

  function lectern() {
    b.push(1.2, 0, 9.3, -Math.PI / 2);
    b.add(lathe([[0, 0], [0.2, 0], [0.2, 0.02], [0.09, 0.06], [0.04, 0.12], [0.04, 0.8], [0.07, 0.86], [0.07, 0.9], [0, 0.9]], 16), brass);
    b.add(cy(0.14, 0.14, 0.015, 16), brass, [0, 0.78, 0]);
    b.add(bx(0.48, 0.03, 0.36), brass, [0, 0.95, 0], [0.42, 0, 0]);
    b.add(bx(0.36, 0.03, 0.26), bookA, [0, 0.975, 0.011], [0.42, 0, 0]);
    b.add(bx(0.33, 0.02, 0.23), paper, [0, 0.993, 0.016], [0.42, 0, 0]);
    b.add(bx(0.48, 0.02, 0.015), gold, [0, 0.885, 0.168], [0.42, 0, 0]);
    b.add(lathe([[0, 0], [0.045, 0], [0.05, 0.008], [0.035, 0.04], [0.012, 0.055], [0.01, 0.06], [0, 0.06]], 12), gold, [0.08, 0.7875, 0.06]);
    b.pop();
    kit.addCollider(1.2, 9.3, 0.3, 0.3);
  }

  /* ================================================================ BUILD ALL */
  islandBanquette();
  islandB();
  islandC();
  islandD();
  islandE();
  piano();
  champagneTable();
  sculpture();
  lectern();
  palm(-12.7, 9.9, 3);
  palm(12.8, 9.9, 4);
  palm(-4.5, 6.2, 5);
  orchid(-12.7, -10.2, 6);
  orchid(0.9, 5.7, 7);
  topiary(12.8, -3.4, 8);
  topiary(-4.5, -2.6, 9);
  floorVase(-3.8, 10.3, 12);
  floorVase(2.9, 10.3, 13);
  paintingArt();
  sconces();
  chandelier(-6, 0, 0.3);
  chandelier(4, 2, 2.1);
  chandelier(9, -2, 4.0);

  b.flush(kit, root);

  /* instanced extras */
  makeInstanced(kit, root, kit.own(sph(1, 5, 3)), gold, b.inst.get('stud'));
  makeInstanced(kit, root, unitSphere, flameMat, b.inst.get('flame'));
  makeInstanced(kit, root, kit.own(lathe(COUPE, 14)), champagneGlass, b.inst.get('coupe'));
  makeInstanced(kit, root, kit.own(cy(0.0195, 0.0195, 0.0034, 10)), chipMat, b.inst.get('chip'), true);
  makeInstanced(kit, root, frondGeo, leafMat, b.inst.get('frond'));
  makeInstanced(kit, root, unitSphere, petalMat, b.inst.get('flower'), true);
  makeInstanced(kit, root, unitSphere, leafyMat, b.inst.get('leafy'));
  const candleGlow = makePoints(kit, root, b.pts.get('candle'), glowTex, 0xffb860, 0.3, 0.7);
  const sconceGlow = makePoints(kit, root, b.pts.get('sconce'), glowTex, 0xffb050, 0.9, 0.8);
  const sculptGlow = makePoints(kit, root, b.pts.get('sculpt'), glowTex, 0xa890ff, 2.2, 0.28);

  /* lights (budget: 2) */
  const mkLight = (x: number, y: number, z: number, I: number) => {
    const l = new THREE.PointLight(0xffb866, I, 9, 2);
    l.position.set(x, y, z);
    l.userData['lounge'] = true;
    l.castShadow = false;
    root.add(l);
    return l;
  };
  const lightB = mkLight(-7, 1.6, 2, 10);
  const lightD = mkLight(11, 1.7, 3.8, 9);

  /* animation: flicker, chandelier sway + twinkle */
  kit.onUpdate((dt: number, t: number) => {
    const fl = 0.04 * Math.sin(t * 5.1) + 0.025 * Math.sin(t * 9.7 + 1);
    lightB.intensity = 10 * (1 + fl);
    lightD.intensity = 9 * (1 - fl * 0.8);
    if (candleGlow) candleGlow.opacity = 0.7 + 0.12 * Math.sin(t * 7.3) + 0.06 * Math.sin(t * 12.1 + 1);
    if (sconceGlow) sconceGlow.opacity = 0.8 + 0.05 * Math.sin(t * 1.7);
    if (sculptGlow) sculptGlow.opacity = 0.28 + 0.06 * Math.sin(t * 0.9);
    crystalMat.emissiveIntensity = 0.5 + 0.14 * Math.sin(t * 1.3);
    for (let c = 0; c < chand.length; c++) {
      const ch = chand[c], ph = ch.phase;
      ch.grp.rotation.z = 0.012 * Math.sin(t * 0.5 + ph);
      ch.grp.rotation.x = 0.01 * Math.sin(t * 0.37 + ph * 1.7);
      ch.halo.opacity = 0.3 + 0.04 * Math.sin(t * 1.9 + ph);
      if (ch.flames) ch.flames.opacity = 0.82 + 0.1 * Math.sin(t * 6 + ph) + 0.05 * Math.sin(t * 11 + ph * 2);
      const ic = ch.im ? ch.im.instanceColor : null;
      if (ch.im && ic) {
        const arr = ic.array as Float32Array;
        for (let i = 0; i < ch.n; i++) {
          const v = 0.7 + 0.3 * Math.sin(t * 2.1 + i * 1.913 + ph);
          arr[i * 3] = v;
          arr[i * 3 + 1] = v;
          arr[i * 3 + 2] = Math.min(1, v + 0.12);
        }
        ic.needsUpdate = true;
      }
    }
  });
};
