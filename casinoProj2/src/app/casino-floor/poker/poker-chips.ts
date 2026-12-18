import * as THREE from 'three';
import {
  CHIP_R,
  CHIP_H,
  DENOMS,
  breakdown,
  layoutColumns,
  layoutChips,
  pileExtents,
  chipStackHeight,
  rnd,
  type PileLayout,
  type ColumnSpec,
} from './chip-layout';

export { CHIP_R, CHIP_H, DENOMS, breakdown, chipStackHeight, type PileLayout };

/** Edge-spot width in metres (rectangular spots, 6 per chip). */
const SPOT_W = 0.0135;
/** Bevel (rounded edge) radius in metres. */
const BEVEL = 0.0012;
const SEGMENTS = 48;
const BEVEL_STEPS = 4;
/** max instances per denomination (a pile never holds more than a dozen of one kind for amounts up to the 1000 prize pool; the rest is head room). */
const CAPACITY = [100, 100, 100, 100, 100, 100];

interface DenomStyle {
  base: string;
  spot: string;
  spot2: string;
  inner: string;
  text: string;
  ring: string;
}

const STYLES: DenomStyle[] = [
  { base: '#e2a417', spot: '#fff4cf', spot2: '#7a4a05', inner: '#f3c53c', text: '#3b2200', ring: '#fff0b0' }, // 1000 (yellow)
  { base: '#5a2a8f', spot: '#f2eef8', spot2: '#f2eef8', inner: '#7b46b0', text: '#ffffff', ring: '#e9ddf5' }, // 500 (purple)
  { base: '#16161a', spot: '#f1efe6', spot2: '#d4af37', inner: '#2e2e36', text: '#e9cf80', ring: '#d4af37' }, // 100 (black)
  { base: '#17794a', spot: '#f2f0e6', spot2: '#f2f0e6', inner: '#2e9a63', text: '#ffffff', ring: '#e8f1ea' }, // 25 (green)
  { base: '#b3131f', spot: '#f4f1e6', spot2: '#f4f1e6', inner: '#d02d39', text: '#ffffff', ring: '#f4e3e0' }, // 5 (red)
  { base: '#ece9de', spot: '#2a58b5', spot2: '#2a58b5', inner: '#faf8f0', text: '#2a58b5', ring: '#2a58b5' }, // 1 (white)
];

/** What is printed on the chip face. */
const chipLabel = (value: number): string => (value >= 1000 ? `${Math.floor(value / 1000)}K` : String(value));

function makeCanvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const g = c.getContext('2d');
  if (!g) throw new Error('2D canvas context unavailable');
  return [c, g];
}

/** Per-pixel grain so flat colour reads as moulded clay composite. */
function addGrain(g: CanvasRenderingContext2D, w: number, h: number, amp: number, seed: number): void {
  try {
    const img = g.getImageData(0, 0, w, h);
    const d = img.data;
    let s = (seed * 2654435761) >>> 0;
    for (let i = 0; i < d.length; i += 4) {
      s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
      const n = ((s >>> 8) / 16777216 - 0.5) * amp;
      d[i] = Math.max(0, Math.min(255, d[i] + n));
      d[i + 1] = Math.max(0, Math.min(255, d[i + 1] + n));
      d[i + 2] = Math.max(0, Math.min(255, d[i + 2] + n));
    }
    g.putImageData(img, 0, 0);
  } catch {
    /* grain is optional */
  }
}

/** Soft light / dark mottling blobs. */
function addMottle(g: CanvasRenderingContext2D, size: number, seed: number): void {
  for (let i = 0; i < 900; i++) {
    const x = rnd(seed, i, 1) * size;
    const y = rnd(seed, i, 2) * size;
    const r = 2 + rnd(seed, i, 3) * 7;
    g.fillStyle = rnd(seed, i, 4) > 0.5 ? 'rgba(255,255,255,0.035)' : 'rgba(0,0,0,0.035)';
    g.beginPath();
    g.arc(x, y, r, 0, Math.PI * 2);
    g.fill();
  }
}

/** Top / bottom face: planar mapping, canvas centre = chip centre, canvas edge = chip radius. */
function paintFace(st: DenomStyle, label: string, size: number, seed: number): HTMLCanvasElement {
  const [cv, g] = makeCanvas(size, size);
  const s = size / 2;
  g.fillStyle = st.base;
  g.fillRect(0, 0, size, size);
  addMottle(g, size, seed);

  // edge spots (alternating colours), running off the rim so they notch the face perimeter
  const w = (SPOT_W / (2 * CHIP_R)) * size;
  for (let k = 0; k < 6; k++) {
    g.save();
    g.translate(s, s);
    g.rotate(-k * (Math.PI / 3));
    g.fillStyle = k % 2 ? st.spot2 : st.spot;
    g.fillRect(-w / 2, 0.8 * s, w, 0.3 * s);
    g.strokeStyle = 'rgba(0,0,0,0.28)';
    g.lineWidth = 1.5;
    g.strokeRect(-w / 2, 0.8 * s, w, 0.3 * s);
    g.restore();
  }

  // thin inlay ring
  g.strokeStyle = st.ring;
  g.lineWidth = 0.022 * s;
  g.beginPath();
  g.arc(s, s, 0.745 * s, 0, Math.PI * 2);
  g.stroke();
  g.strokeStyle = 'rgba(0,0,0,0.25)';
  g.lineWidth = 1.2;
  g.beginPath();
  g.arc(s, s, 0.76 * s, 0, Math.PI * 2);
  g.stroke();

  // small diamonds between the spots, in the band outside the inner circle
  g.fillStyle = st.ring;
  for (let k = 0; k < 6; k++) {
    const a = k * (Math.PI / 3) + Math.PI / 6;
    const cx = s + Math.sin(a) * 0.675 * s;
    const cy = s + Math.cos(a) * 0.675 * s;
    const q = 0.036 * s;
    g.beginPath();
    g.moveTo(cx, cy - q * 1.25);
    g.lineTo(cx + q, cy);
    g.lineTo(cx, cy + q * 1.25);
    g.lineTo(cx - q, cy);
    g.closePath();
    g.fill();
  }

  // lighter inner circle
  const grad = g.createRadialGradient(s, s * 0.92, 0.05 * s, s, s, 0.6 * s);
  grad.addColorStop(0, st.inner);
  grad.addColorStop(1, st.inner);
  g.fillStyle = grad;
  g.beginPath();
  g.arc(s, s, 0.6 * s, 0, Math.PI * 2);
  g.fill();
  g.strokeStyle = st.ring;
  g.lineWidth = 0.014 * s;
  g.beginPath();
  g.arc(s, s, 0.6 * s, 0, Math.PI * 2);
  g.stroke();

  // denomination text, fitted to the inner circle
  const font = (px: number): string => `bold ${px}px "Arial Black", "Helvetica Neue", Arial, sans-serif`;
  g.font = font(100);
  const w100 = Math.max(1, g.measureText(label).width);
  const fs = Math.min(0.78 * s, (0.95 * s * 100) / w100);
  g.font = font(fs);
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillStyle = 'rgba(0,0,0,0.35)';
  g.fillText(label, s, s + fs * 0.04 + 0.012 * s);
  g.fillStyle = st.text;
  g.fillText(label, s, s + fs * 0.04);

  addGrain(g, size, size, 12, seed);
  return cv;
}

/** Side wall: covers two spot periods; texture.repeat.x = 3 completes the 6 spots. Spot centres at u=0 and 0.5. */
function paintSide(st: DenomStyle, seed: number): HTMLCanvasElement {
  const W = 512;
  const H = 64;
  const [cv, g] = makeCanvas(W, H);
  g.fillStyle = st.base;
  g.fillRect(0, 0, W, H);
  const periodM = (2 * Math.PI * CHIP_R) / 6;
  const w = (SPOT_W / periodM) * (W / 2);
  for (let k = 0; k < 2; k++) {
    const cx = k * (W / 2);
    g.fillStyle = k ? st.spot2 : st.spot;
    for (const off of [0, W]) g.fillRect(cx + off - w / 2, 0, w, H);
    g.fillStyle = 'rgba(0,0,0,0.25)';
    for (const off of [0, W]) {
      g.fillRect(cx + off - w / 2, 0, 1.5, H);
      g.fillRect(cx + off + w / 2 - 1.5, 0, 1.5, H);
    }
  }
  // soft darkening toward the top / bottom bevel lines
  const shade = g.createLinearGradient(0, 0, 0, H);
  shade.addColorStop(0, 'rgba(0,0,0,0.18)');
  shade.addColorStop(0.2, 'rgba(0,0,0,0)');
  shade.addColorStop(0.8, 'rgba(0,0,0,0)');
  shade.addColorStop(1, 'rgba(0,0,0,0.22)');
  g.fillStyle = shade;
  g.fillRect(0, 0, W, H);
  addGrain(g, W, H, 12, seed + 50);
  return cv;
}

interface ProfilePt {
  r: number;
  y: number;
  nr: number;
  ny: number;
  v: number;
}

/**
 * Bevelled chip: one BufferGeometry with 3 groups: 0 = side wall (cylindrical UV, u around, v up),
 * 1 = top face + upper bevel and 2 = bottom face + lower bevel (planar UVs, so spots wrap over the bevel).
 */
function buildChipGeometry(): THREE.BufferGeometry {
  const R = CHIP_R;
  const H = CHIP_H;
  const b = BEVEL;
  const pos: number[] = [];
  const nor: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];
  const geo = new THREE.BufferGeometry();

  const addSection = (profile: ProfilePt[], planar: boolean, matIndex: number): void => {
    const startIdx = idx.length;
    const base = pos.length / 3;
    for (const p of profile) {
      for (let i = 0; i <= SEGMENTS; i++) {
        const a = (i / SEGMENTS) * Math.PI * 2;
        const sa = Math.sin(a);
        const ca = Math.cos(a);
        pos.push(p.r * sa, p.y, p.r * ca);
        nor.push(p.nr * sa, p.ny, p.nr * ca);
        if (planar) uv.push(0.5 + (p.r * sa) / (2 * R), 0.5 - (p.r * ca) / (2 * R));
        else uv.push(i / SEGMENTS, p.v);
      }
    }
    const stride = SEGMENTS + 1;
    const pushTri = (a: number, bb: number, c: number): void => {
      const ax = pos[a * 3], ay = pos[a * 3 + 1], az = pos[a * 3 + 2];
      const ux = pos[bb * 3] - ax, uy = pos[bb * 3 + 1] - ay, uz = pos[bb * 3 + 2] - az;
      const vx = pos[c * 3] - ax, vy = pos[c * 3 + 1] - ay, vz = pos[c * 3 + 2] - az;
      const cx = uy * vz - uz * vy, cy = uz * vx - ux * vz, cz = ux * vy - uy * vx;
      if (cx * cx + cy * cy + cz * cz < 1e-18) return; // degenerate (centre fan)
      const dot =
        cx * (nor[a * 3] + nor[bb * 3] + nor[c * 3]) +
        cy * (nor[a * 3 + 1] + nor[bb * 3 + 1] + nor[c * 3 + 1]) +
        cz * (nor[a * 3 + 2] + nor[bb * 3 + 2] + nor[c * 3 + 2]);
      if (dot >= 0) idx.push(a, bb, c);
      else idx.push(a, c, bb);
    };
    for (let j = 0; j < profile.length - 1; j++) {
      for (let i = 0; i < SEGMENTS; i++) {
        const a = base + j * stride + i;
        const bb = a + 1;
        const c = a + stride;
        const d = c + 1;
        pushTri(a, bb, c);
        pushTri(bb, d, c);
      }
    }
    geo.addGroup(startIdx, idx.length - startIdx, matIndex);
  };

  const rim = (sign: number): ProfilePt[] => {
    const pts: ProfilePt[] = [
      { r: 0, y: sign * (H / 2), nr: 0, ny: sign, v: 0 },
      { r: R - b, y: sign * (H / 2), nr: 0, ny: sign, v: 0 },
    ];
    for (let s = 1; s <= BEVEL_STEPS; s++) {
      const t = (s / BEVEL_STEPS) * (Math.PI / 2);
      pts.push({
        r: R - b + b * Math.sin(t),
        y: sign * (H / 2 - b + b * Math.cos(t)),
        nr: Math.sin(t),
        ny: sign * Math.cos(t),
        v: 0,
      });
    }
    return pts;
  };

  addSection(
    [
      { r: R, y: H / 2 - b, nr: 1, ny: 0, v: 1 },
      { r: R, y: -H / 2 + b, nr: 1, ny: 0, v: 0 },
    ],
    false,
    0,
  );
  addSection(rim(1), true, 1);
  addSection(rim(-1), true, 2);

  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.setIndex(idx);
  geo.computeBoundingSphere();
  geo.computeBoundingBox();
  return geo;
}

/** Shared chip geometry + textured materials; build once per scene, dispose with the scene. */
export class ChipSet {
  readonly geo: THREE.BufferGeometry;
  /** per DENOMS entry: [side, top, bottom] */
  readonly materials: THREE.Material[][] = [];
  private readonly textures: THREE.Texture[] = [];

  constructor(maxAnisotropy = 4) {
    this.geo = buildChipGeometry();
    for (let d = 0; d < DENOMS.length; d++) {
      const st = STYLES[d];
      const face = new THREE.CanvasTexture(paintFace(st, chipLabel(DENOMS[d]), 512, d + 1));
      const side = new THREE.CanvasTexture(paintSide(st, d + 1));
      for (const t of [face, side]) {
        t.colorSpace = THREE.SRGBColorSpace;
        t.anisotropy = Math.max(1, maxAnisotropy);
        t.needsUpdate = true;
        this.textures.push(t);
      }
      side.wrapS = THREE.RepeatWrapping;
      side.wrapT = THREE.ClampToEdgeWrapping;
      side.repeat.set(3, 1);
      const mk = (map: THREE.Texture): THREE.MeshStandardMaterial =>
        new THREE.MeshStandardMaterial({ map, roughness: 0.45, metalness: 0 });
      const faceMat = mk(face);
      this.materials.push([mk(side), faceMat, faceMat]);
    }
  }

  makeChipMesh(denomIndex: number): THREE.Mesh {
    const m = new THREE.Mesh(this.geo, this.materials[denomIndex]);
    m.castShadow = false;
    m.receiveShadow = false;
    return m;
  }

  dispose(): void {
    this.geo.dispose();
    const mats = new Set<THREE.Material>();
    for (const row of this.materials) for (const m of row) mats.add(m);
    mats.forEach((m) => m.dispose());
    for (const t of this.textures) t.dispose();
  }
}

/** The pile's chips on the table: one InstancedMesh per denomination, re-filled on set(). */
export class ChipPile {
  readonly group = new THREE.Group();
  private readonly meshes: THREE.InstancedMesh[] = [];
  private _amount = 0;
  private cols: ColumnSpec[] = [];
  private readonly mat = new THREE.Matrix4();
  private readonly quat = new THREE.Quaternion();
  private readonly euler = new THREE.Euler();
  private readonly pos = new THREE.Vector3();
  private readonly one = new THREE.Vector3(1, 1, 1);
  private readonly counts: number[] = DENOMS.map(() => 0);

  constructor(
    set: ChipSet,
    private readonly layout: PileLayout,
    private readonly seed = 1,
  ) {
    for (let d = 0; d < DENOMS.length; d++) {
      const im = new THREE.InstancedMesh(set.geo, set.materials[d], CAPACITY[d]);
      im.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      im.count = 0;
      im.visible = false;
      im.frustumCulled = false;
      im.castShadow = false;
      im.receiveShadow = false;
      this.meshes.push(im);
      this.group.add(im);
    }
    this.group.visible = false;
  }

  get amount(): number {
    return this._amount;
  }

  set(amount: number): void {
    const v = Number.isFinite(amount) ? Math.max(0, Math.floor(amount)) : 0;
    if (v === this._amount) return;
    this._amount = v;
    this.cols = layoutColumns(v, this.layout, this.seed);
    const chips = layoutChips(v, this.layout, this.seed, this.cols);
    const n = this.counts;
    n.fill(0);
    for (const c of chips) {
      const im = this.meshes[c.denom];
      if (n[c.denom] >= CAPACITY[c.denom]) continue;
      this.euler.set(c.tiltX, c.yaw, c.tiltZ, 'YXZ');
      this.quat.setFromEuler(this.euler);
      this.pos.set(c.x, c.y, c.z);
      this.mat.compose(this.pos, this.quat, this.one);
      im.setMatrixAt(n[c.denom]++, this.mat);
    }
    for (let d = 0; d < this.meshes.length; d++) {
      const im = this.meshes[d];
      im.count = n[d];
      im.visible = n[d] > 0;
      im.instanceMatrix.needsUpdate = true;
    }
    this.group.visible = v > 0;
  }

  /** Group-local top-centre of the tallest column (where a hand grabs). */
  getTopPosition(out: THREE.Vector3): THREE.Vector3 {
    const e = pileExtents(this.cols);
    return out.set(e.top[0], e.top[1], e.top[2]);
  }

  /** Group-local point at the front (+z) edge of the pile, at half chip height. */
  getFrontPosition(out: THREE.Vector3): THREE.Vector3 {
    const e = pileExtents(this.cols);
    return out.set(e.front[0], e.front[1], e.front[2]);
  }
}

/** The few chips held between thumb and fingers while moving them. Origin = the pinch point. */
export class ChipCarry {
  readonly group = new THREE.Group();
  private readonly pool: THREE.Mesh[][] = DENOMS.map(() => []);
  private _amount = 0;
  private static readonly PER_COL = 6;
  private static readonly MAX_COLS_PER_DENOM = 4;

  constructor(private readonly set_: ChipSet) {
    this.group.visible = false;
  }

  get amount(): number {
    return this._amount;
  }

  set(amount: number): void {
    const v = Number.isFinite(amount) ? Math.max(0, Math.floor(amount)) : 0;
    if (v === this._amount) return;
    this._amount = v;
    const counts = breakdown(v);
    const cols: { d: number; n: number }[] = [];
    for (let d = 0; d < DENOMS.length; d++) {
      let n = Math.min(counts[d], ChipCarry.PER_COL * ChipCarry.MAX_COLS_PER_DENOM);
      while (n > 0) {
        const c = Math.min(ChipCarry.PER_COL, n);
        cols.push({ d, n: c });
        n -= c;
      }
    }
    const used = DENOMS.map(() => 0);
    const spacing = CHIP_R * 2 + 0.004;
    cols.forEach((col, ci) => {
      const cx = (ci - (cols.length - 1) / 2) * spacing;
      for (let i = 0; i < col.n; i++) {
        const pool = this.pool[col.d];
        let m = pool[used[col.d]];
        if (!m) {
          m = this.set_.makeChipMesh(col.d);
          pool.push(m);
          this.group.add(m);
        }
        used[col.d]++;
        m.visible = true;
        m.position.set(
          cx + (rnd(3, col.d, ci, i, 1) - 0.5) * 0.0016,
          (i - (col.n - 1) / 2) * CHIP_H * 1.01,
          (rnd(3, col.d, ci, i, 2) - 0.5) * 0.0016,
        );
        m.rotation.set(0, (rnd(3, col.d, ci, i, 3) - 0.5) * 0.25, 0);
      }
    });
    for (let d = 0; d < DENOMS.length; d++) {
      for (let k = used[d]; k < this.pool[d].length; k++) this.pool[d][k].visible = false;
    }
    this.group.visible = v > 0;
  }
}
