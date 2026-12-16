/**
 * PRIVATE POKER SALON shell: parquet floor with brass/marble inlay, oxblood tufted leather walls with emerald
 * velvet insets, gold pilasters and mouldings, grand portal (both faces), marble fireplace with animated fire,
 * coffered ceiling with a frescoed dome and cove glow, mirrors and sconces. Everything procedural.
 */
import * as THREE from 'three';
import { LoungeBuilder, LoungeKit, SALON } from './lounge-types';

export const buildSalonShell: LoungeBuilder = (kit: LoungeKit) => {
  const root = kit.root;
  const own = kit.own;
  const PI = Math.PI;
  const TAU = Math.PI * 2;
  const CX: number = SALON.cx;
  const MINX: number = SALON.minX;
  const MAXX: number = SALON.maxX;
  const FZ: number = SALON.frontZ;
  const BZ: number = SALON.backZ;
  const H: number = SALON.h;
  const DW: number = SALON.doorW;
  const DH: number = SALON.doorH;
  const CZ = (FZ + BZ) / 2; // -18, dome / table centre
  const HALF_DOOR = DW / 2; // 1.3

  // ---------- small helpers ----------
  let seed = 424242123;
  const rnd = (): number => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  const rr = (a: number, b: number): number => a + (b - a) * rnd();

  const mesh = (geo: THREE.BufferGeometry, mat: THREE.Material, parent: THREE.Object3D, x = 0, y = 0, z = 0): THREE.Mesh => {
    const m = new THREE.Mesh(geo, mat);
    m.position.set(x, y, z);
    m.castShadow = false;
    m.receiveShadow = false;
    parent.add(m);
    return m;
  };
  const tex = (c: HTMLCanvasElement, rx = 1, ry = 1): THREE.CanvasTexture => {
    const t = kit.texture(c, rx, ry);
    t.wrapS = THREE.RepeatWrapping;
    t.wrapT = THREE.RepeatWrapping;
    t.needsUpdate = true;
    return t;
  };
  const basic = (opts: THREE.MeshBasicMaterialParameters): THREE.MeshBasicMaterial => own(new THREE.MeshBasicMaterial(opts));
  const addMat = (map: THREE.Texture, color: string, opacity: number): THREE.MeshBasicMaterial =>
    basic({ map, color, transparent: true, opacity, blending: THREE.AdditiveBlending, depthWrite: false, fog: false });
  const decalMat = (m: THREE.MeshBasicMaterial, f: number): THREE.MeshBasicMaterial => {
    m.polygonOffset = true;
    m.polygonOffsetFactor = f;
    m.polygonOffsetUnits = f;
    return m;
  };
  const litMat = (map: THREE.Texture, rough: number, metal: number, emi: number): THREE.MeshStandardMaterial => {
    const m = kit.std('#ffffff', rough, metal);
    m.map = map;
    m.emissive.set('#ffffff');
    m.emissiveMap = map;
    m.emissiveIntensity = emi;
    return m;
  };

  // ---------- shared plain materials ----------
  const gold = kit.std('#d9b04a', 0.28, 0.7);
  gold.emissive.set('#5e4512');
  gold.emissiveIntensity = 0.75;
  const walnut = kit.std('#3a2013', 0.42, 0.05);
  walnut.emissive.set('#1c0d06');
  walnut.emissiveIntensity = 0.6;
  const ebony = kit.std('#150e0f', 0.28, 0.12);
  ebony.emissive.set('#0b0607');
  ebony.emissiveIntensity = 0.6;

  // ---------- instanced box + nail collectors ----------
  type Kind = 'gold' | 'walnut' | 'ebony' | 'white' | 'black';
  const boxLists: Record<Kind, THREE.Matrix4[]> = { gold: [], walnut: [], ebony: [], white: [], black: [] };
  const nailList: THREE.Matrix4[] = [];
  const IDQ = new THREE.Quaternion();
  /** Add a box (centre x,y,z, size sx,sy,sz) in wall-local space (wm given) or root space (wm = null). */
  const ib = (kind: Kind, wm: THREE.Matrix4 | null, x: number, y: number, z: number, sx: number, sy: number, sz: number): void => {
    const m = new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), IDQ, new THREE.Vector3(sx, sy, sz));
    if (wm) m.premultiply(wm);
    boxLists[kind].push(m);
  };
  const nail = (wm: THREE.Matrix4, u: number, y: number, d: number): void => {
    const m = new THREE.Matrix4().compose(new THREE.Vector3(u, y, d), IDQ, new THREE.Vector3(0.014, 0.014, 0.01));
    m.premultiply(wm);
    nailList.push(m);
  };

  // ---------- gradient canvases ----------
  const radialTex = (stops: Array<[number, string]>, size: number): THREE.CanvasTexture => {
    const [c, g] = kit.canvas(size, size);
    const gr = g.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
    stops.forEach((s: [number, string]) => gr.addColorStop(s[0], s[1]));
    g.fillStyle = gr;
    g.fillRect(0, 0, size, size);
    return kit.texture(c, 1, 1);
  };
  const glowTex = radialTex([[0, 'rgba(255,255,255,1)'], [0.18, 'rgba(255,255,255,0.55)'], [0.5, 'rgba(255,255,255,0.14)'], [1, 'rgba(255,255,255,0)']], 128);
  const poolTex = radialTex([[0, 'rgba(255,255,255,0.9)'], [0.35, 'rgba(255,255,255,0.38)'], [0.7, 'rgba(255,255,255,0.1)'], [1, 'rgba(255,255,255,0)']], 128);

  // ---------- planar geometry helpers (UVs in metres) ----------
  /** Wall-local plane (u horizontal, y vertical, facing +d). UV = (u / tu, (y - yBase) / tv). */
  const metricPlane = (u0: number, u1: number, y0: number, y1: number, tu: number, tv: number, yBase: number): THREE.BufferGeometry => {
    const geo = own(new THREE.PlaneGeometry(u1 - u0, y1 - y0));
    const pos = geo.getAttribute('position') as THREE.BufferAttribute;
    const uv = geo.getAttribute('uv') as THREE.BufferAttribute;
    const mu = (u0 + u1) / 2, my = (y0 + y1) / 2;
    for (let i = 0; i < pos.count; i++) {
      uv.setXY(i, (pos.getX(i) + mu) / tu, (pos.getY(i) + my - yBase) / tv);
    }
    uv.needsUpdate = true;
    geo.translate(mu, my, 0);
    return geo;
  };
  /** Horizontal plane facing up in root space, UV = world metres / tile. */
  const floorPlane = (x0: number, x1: number, z0: number, z1: number, tile: number): THREE.BufferGeometry => {
    const geo = own(new THREE.PlaneGeometry(x1 - x0, z1 - z0));
    geo.rotateX(-PI / 2);
    geo.translate((x0 + x1) / 2, 0, (z0 + z1) / 2);
    const pos = geo.getAttribute('position') as THREE.BufferAttribute;
    const uv = geo.getAttribute('uv') as THREE.BufferAttribute;
    for (let i = 0; i < pos.count; i++) uv.setXY(i, pos.getX(i) / tile, -pos.getZ(i) / tile);
    uv.needsUpdate = true;
    return geo;
  };

  // =====================================================================
  // TEXTURES
  // =====================================================================
  // herringbone parquet: one tile = 8 x 8 plank-widths = 0.96 m (plank 0.48 x 0.12 m)
  const makeParquet = (): THREE.CanvasTexture => {
    const S = 1024, U = S / 8;
    const [c, g] = kit.canvas(S, S);
    g.fillStyle = '#120a07';
    g.fillRect(0, 0, S, S);
    const walnutTones: string[] = ['#4b2b19', '#3f2415', '#563220', '#35200f', '#472714'];
    const ebonyTones: string[] = ['#17100e', '#1f1512', '#120c0b'];
    const seen = new Set<string>();
    const plank = (kind: string, ox: number, oy: number, w: number, h: number): void => {
      const wx = ((ox % 8) + 8) % 8, wy = ((oy % 8) + 8) % 8;
      const key = kind + wx + ',' + wy;
      if (seen.has(key)) return;
      seen.add(key);
      const dark = rnd() < 0.24;
      const tones = dark ? ebonyTones : walnutTones;
      const col = tones[Math.floor(rnd() * tones.length)];
      const horiz = w > h;
      for (const sx of [-8, 0, 8]) for (const sy of [-8, 0, 8]) {
        const x = (wx + sx) * U, y = (wy + sy) * U, pw = w * U, ph = h * U;
        if (x > S || y > S || x + pw < 0 || y + ph < 0) continue;
        g.fillStyle = col;
        g.fillRect(x + 1.5, y + 1.5, pw - 3, ph - 3);
        // grain
        g.lineWidth = 1;
        for (let i = 0; i < 7; i++) {
          g.strokeStyle = rnd() < 0.6 ? 'rgba(0,0,0,0.2)' : 'rgba(255,205,150,0.07)';
          g.beginPath();
          if (horiz) {
            const yy = y + 4 + rnd() * (ph - 8);
            g.moveTo(x + 3, yy); g.lineTo(x + pw - 3, yy + rr(-3, 3));
          } else {
            const xx = x + 4 + rnd() * (pw - 8);
            g.moveTo(xx, y + 3); g.lineTo(xx + rr(-3, 3), y + ph - 3);
          }
          g.stroke();
        }
        // bevel edges
        g.strokeStyle = 'rgba(255,225,180,0.10)';
        g.lineWidth = 2;
        g.strokeRect(x + 2.5, y + 2.5, pw - 5, ph - 5);
      }
    };
    for (let t = -12; t <= 12; t++) {
      for (let k = -4; k <= 4; k++) {
        plank('H', t + 4 * k, t - 4 * k, 4, 1);
        plank('V', t + 4 + 4 * k, t - 3 - 4 * k, 1, 4);
      }
    }
    return tex(c, 1, 1);
  };

  // veined marble: bg colour, cloud colour, vein colours (tileable, tile = 2 m)
  const makeMarble = (bg: string, cloud: string, veins: string[], nVeins: number): THREE.CanvasTexture => {
    const S = 512;
    const [c, g] = kit.canvas(S, S);
    g.fillStyle = bg;
    g.fillRect(0, 0, S, S);
    for (let i = 0; i < 16; i++) {
      const cx = rnd() * S, cy = rnd() * S, r = rr(60, 180);
      for (const ox of [-S, 0, S]) for (const oy of [-S, 0, S]) {
        const gr = g.createRadialGradient(cx + ox, cy + oy, 0, cx + ox, cy + oy, r);
        gr.addColorStop(0, cloud);
        gr.addColorStop(1, 'rgba(0,0,0,0)');
        g.fillStyle = gr;
        g.fillRect(cx + ox - r, cy + oy - r, r * 2, r * 2);
      }
    }
    const vein = (x0: number, y0: number, ang: number, len: number, w: number, col: string, alpha: number, branch: number): void => {
      const pts: number[] = [x0, y0];
      let x = x0, y = y0, a = ang;
      for (let s = 0; s < len; s++) {
        a += rr(-0.25, 0.25);
        x += Math.cos(a) * 6;
        y += Math.sin(a) * 6;
        pts.push(x, y);
        if (branch > 0 && rnd() < 0.04) vein(x, y, a + rr(-1.1, 1.1), rr(10, 36), w * 0.5, col, alpha * 0.8, branch - 1);
      }
      g.strokeStyle = col;
      g.globalAlpha = alpha;
      g.lineWidth = w;
      g.lineCap = 'round';
      g.lineJoin = 'round';
      for (const ox of [-S, 0, S]) for (const oy of [-S, 0, S]) {
        g.beginPath();
        g.moveTo(pts[0] + ox, pts[1] + oy);
        for (let i = 2; i < pts.length; i += 2) g.lineTo(pts[i] + ox, pts[i + 1] + oy);
        g.stroke();
      }
      g.globalAlpha = 1;
    };
    for (let i = 0; i < nVeins; i++) {
      const col = veins[i % veins.length];
      vein(rnd() * S, rnd() * S, rr(0, TAU), rr(40, 100), rr(1, 2.8), col, rr(0.35, 0.7), 3);
    }
    return tex(c, 1, 1);
  };

  // tufted oxblood leather (tile 1.2 m, diamonds 0.3 m)
  const makeLeather = (): THREE.CanvasTexture => {
    const S = 512;
    const [c, g] = kit.canvas(S, S);
    g.fillStyle = '#4a0c14';
    g.fillRect(0, 0, S, S);
    for (let i = 0; i <= 4; i++) for (let j = 0; j <= 4; j++) {
      if ((i + j) % 2 !== 1) continue;
      const x = i * 128, y = j * 128;
      const gr = g.createRadialGradient(x, y, 0, x, y, 125);
      gr.addColorStop(0, 'rgba(165,52,60,0.46)');
      gr.addColorStop(0.55, 'rgba(120,28,38,0.2)');
      gr.addColorStop(1, 'rgba(40,4,10,0)');
      g.fillStyle = gr;
      g.fillRect(x - 128, y - 128, 256, 256);
    }
    g.strokeStyle = 'rgba(18,2,6,0.8)';
    g.lineWidth = 3;
    for (let k = -4; k <= 4; k++) {
      g.beginPath(); g.moveTo(k * 256, 0); g.lineTo(k * 256 + 512, 512); g.stroke();
      g.beginPath(); g.moveTo(k * 256, 512); g.lineTo(k * 256 + 512, 0); g.stroke();
    }
    g.strokeStyle = 'rgba(200,100,100,0.16)';
    g.lineWidth = 1;
    for (let k = -4; k <= 4; k++) {
      g.beginPath(); g.moveTo(k * 256 + 3, 0); g.lineTo(k * 256 + 515, 512); g.stroke();
      g.beginPath(); g.moveTo(k * 256 + 3, 512); g.lineTo(k * 256 + 515, 0); g.stroke();
    }
    for (let i = 0; i <= 4; i++) for (let j = 0; j <= 4; j++) {
      if ((i + j) % 2 !== 0) continue;
      const x = i * 128, y = j * 128;
      g.fillStyle = '#12020a';
      g.beginPath(); g.arc(x, y, 9, 0, TAU); g.fill();
      const bg = g.createRadialGradient(x - 2, y - 2, 0, x, y, 6);
      bg.addColorStop(0, '#fff0b0');
      bg.addColorStop(0.5, '#d4a640');
      bg.addColorStop(1, '#7a5a1c');
      g.fillStyle = bg;
      g.beginPath(); g.arc(x, y, 5.5, 0, TAU); g.fill();
    }
    for (let i = 0; i < 9000; i++) {
      g.fillStyle = rnd() < 0.5 ? 'rgba(10,0,4,0.09)' : 'rgba(255,170,160,0.05)';
      g.fillRect(rnd() * S, rnd() * S, 2, 2);
    }
    return tex(c, 1, 1);
  };

  // walnut wainscot with raised panels (one panel per tile)
  const makeWainscot = (): THREE.CanvasTexture => {
    const W = 512, Hh = 384;
    const [c, g] = kit.canvas(W, Hh);
    g.fillStyle = '#3b2113';
    g.fillRect(0, 0, W, Hh);
    for (let i = 0; i < 120; i++) {
      g.strokeStyle = rnd() < 0.5 ? 'rgba(0,0,0,0.16)' : 'rgba(255,200,140,0.05)';
      g.lineWidth = rr(0.5, 1.6);
      const y = rnd() * Hh;
      g.beginPath(); g.moveTo(0, y); g.bezierCurveTo(W * 0.3, y + rr(-6, 6), W * 0.7, y + rr(-6, 6), W, y + rr(-4, 4)); g.stroke();
    }
    // raised panel
    const m = 34;
    g.fillStyle = '#4a2a18';
    g.fillRect(m, m, W - 2 * m, Hh - 2 * m);
    g.fillStyle = '#26140b';
    g.fillRect(m + 22, m + 22, W - 2 * m - 44, Hh - 2 * m - 44);
    g.fillStyle = '#573520';
    g.fillRect(m + 30, m + 30, W - 2 * m - 60, Hh - 2 * m - 60);
    g.strokeStyle = 'rgba(255,225,170,0.35)';
    g.lineWidth = 2;
    g.strokeRect(m + 0.5, m + 0.5, W - 2 * m, Hh - 2 * m);
    g.strokeStyle = 'rgba(0,0,0,0.6)';
    g.strokeRect(m + 22.5, m + 22.5, W - 2 * m - 44, Hh - 2 * m - 44);
    g.strokeStyle = '#c99a3a';
    g.lineWidth = 2;
    g.strokeRect(m + 14.5, m + 14.5, W - 2 * m - 28, Hh - 2 * m - 28);
    return tex(c, 1, 1);
  };

  // emerald velvet
  const makeEmerald = (): THREE.CanvasTexture => {
    const S = 256;
    const [c, g] = kit.canvas(S, S);
    const gr = g.createLinearGradient(0, 0, S, S);
    gr.addColorStop(0, '#0c4a35');
    gr.addColorStop(0.5, '#146048');
    gr.addColorStop(1, '#093a29');
    g.fillStyle = gr;
    g.fillRect(0, 0, S, S);
    for (let i = 0; i < 5000; i++) {
      g.fillStyle = rnd() < 0.5 ? 'rgba(0,18,10,0.1)' : 'rgba(120,255,190,0.045)';
      g.fillRect(rnd() * S, rnd() * S, 2, 2);
    }
    return tex(c, 1, 1);
  };

  // antique foxed mirror
  const makeMirror = (w: number, h: number): THREE.CanvasTexture => {
    const [c, g] = kit.canvas(w, h);
    const gr = g.createLinearGradient(0, 0, w, h);
    gr.addColorStop(0, '#4a5856');
    gr.addColorStop(0.45, '#8a9a96');
    gr.addColorStop(1, '#3a4846');
    g.fillStyle = gr;
    g.fillRect(0, 0, w, h);
    const band = g.createLinearGradient(0, h, w, 0);
    band.addColorStop(0.3, 'rgba(255,255,255,0)');
    band.addColorStop(0.5, 'rgba(255,245,220,0.22)');
    band.addColorStop(0.7, 'rgba(255,255,255,0)');
    g.fillStyle = band;
    g.fillRect(0, 0, w, h);
    for (let i = 0; i < 170; i++) {
      let x = rnd() * w, y = rnd() * h;
      if (rnd() < 0.6) { // push towards the edges
        if (rnd() < 0.5) x = rnd() < 0.5 ? rnd() * w * 0.15 : w - rnd() * w * 0.15;
        else y = rnd() < 0.5 ? rnd() * h * 0.15 : h - rnd() * h * 0.15;
      }
      const r = rr(4, 28);
      const sg = g.createRadialGradient(x, y, 0, x, y, r);
      sg.addColorStop(0, rnd() < 0.5 ? 'rgba(40,22,8,0.4)' : 'rgba(10,10,8,0.3)');
      sg.addColorStop(1, 'rgba(20,10,4,0)');
      g.fillStyle = sg;
      g.fillRect(x - r, y - r, r * 2, r * 2);
    }
    g.strokeStyle = 'rgba(255,255,255,0.1)';
    g.lineWidth = 1;
    for (let i = 0; i < 10; i++) {
      g.beginPath();
      const x = rnd() * w, y = rnd() * h;
      g.moveTo(x, y); g.lineTo(x + rr(-60, 60), y + rr(-60, 60)); g.stroke();
    }
    const vg = g.createRadialGradient(w / 2, h / 2, Math.min(w, h) * 0.3, w / 2, h / 2, Math.max(w, h) * 0.75);
    vg.addColorStop(0, 'rgba(20,12,6,0)');
    vg.addColorStop(1, 'rgba(20,12,6,0.6)');
    g.fillStyle = vg;
    g.fillRect(0, 0, w, h);
    return kit.texture(c, 1, 1);
  };

  // coffer cell
  const makeCoffer = (): THREE.CanvasTexture => {
    const S = 512;
    const [c, g] = kit.canvas(S, S);
    g.fillStyle = '#1b0a0d';
    g.fillRect(0, 0, S, S);
    const gr = g.createRadialGradient(S / 2, S / 2, 10, S / 2, S / 2, S * 0.65);
    gr.addColorStop(0, 'rgba(110,34,40,0.55)');
    gr.addColorStop(1, 'rgba(27,10,13,0)');
    g.fillStyle = gr;
    g.fillRect(0, 0, S, S);
    g.strokeStyle = '#c99a3a';
    g.lineWidth = 3;
    g.strokeRect(46, 46, S - 92, S - 92);
    g.lineWidth = 1.5;
    g.strokeRect(60, 60, S - 120, S - 120);
    g.save();
    g.translate(S / 2, S / 2);
    g.strokeStyle = 'rgba(200,155,60,0.55)';
    g.fillStyle = 'rgba(160,115,40,0.25)';
    g.lineWidth = 1.5;
    for (let k = 0; k < 8; k++) {
      g.rotate(TAU / 8);
      g.beginPath();
      g.moveTo(0, -18);
      g.bezierCurveTo(30, -50, 24, -110, 0, -140);
      g.bezierCurveTo(-24, -110, -30, -50, 0, -18);
      g.fill(); g.stroke();
    }
    g.beginPath(); g.arc(0, 0, 14, 0, TAU); g.stroke();
    g.restore();
    return tex(c, 1, 1);
  };

  // night-sky fresco (planar projection, centre = dome centre, canvas edge = dome rim radius)
  const makeFresco = (): THREE.CanvasTexture => {
    const S = 1024, C = S / 2;
    const [c, g] = kit.canvas(S, S);
    const bg = g.createRadialGradient(C, C, 0, C, C, C);
    bg.addColorStop(0, '#2a4486');
    bg.addColorStop(0.45, '#13245a');
    bg.addColorStop(0.85, '#070c26');
    bg.addColorStop(1, '#04061a');
    g.fillStyle = bg;
    g.fillRect(0, 0, S, S);
    // rays
    g.save();
    g.translate(C, C);
    for (let k = 0; k < 32; k++) {
      g.rotate(TAU / 32);
      g.fillStyle = k % 2 === 0 ? 'rgba(230,190,90,0.10)' : 'rgba(230,190,90,0.04)';
      g.beginPath(); g.moveTo(0, 0); g.lineTo(-26, -C * 0.92); g.lineTo(26, -C * 0.92); g.closePath(); g.fill();
    }
    g.restore();
    // clouds near rim
    for (let i = 0; i < 60; i++) {
      const a = rnd() * TAU, r = rr(0.62, 0.92) * C;
      const x = C + Math.cos(a) * r, y = C + Math.sin(a) * r, rad = rr(30, 80);
      const cg = g.createRadialGradient(x, y, 0, x, y, rad);
      cg.addColorStop(0, 'rgba(110,130,190,0.22)');
      cg.addColorStop(1, 'rgba(60,80,150,0)');
      g.fillStyle = cg;
      g.fillRect(x - rad, y - rad, rad * 2, rad * 2);
    }
    // stars
    const stars: number[] = [];
    for (let i = 0; i < 520; i++) {
      const a = rnd() * TAU, r = Math.sqrt(rnd()) * C * 0.88;
      const x = C + Math.cos(a) * r, y = C + Math.sin(a) * r, s = rr(0.8, 2.6);
      if (i < 9) stars.push(x, y);
      g.fillStyle = rnd() < 0.7 ? 'rgba(244,214,130,0.95)' : 'rgba(255,255,255,0.9)';
      g.beginPath(); g.arc(x, y, s, 0, TAU); g.fill();
      if (s > 2.1) {
        g.strokeStyle = 'rgba(255,230,160,0.7)';
        g.lineWidth = 1;
        g.beginPath(); g.moveTo(x - s * 3.4, y); g.lineTo(x + s * 3.4, y); g.moveTo(x, y - s * 3.4); g.lineTo(x, y + s * 3.4); g.stroke();
      }
    }
    g.strokeStyle = 'rgba(230,190,90,0.45)';
    g.lineWidth = 1.5;
    g.beginPath();
    for (let i = 0; i < stars.length; i += 2) {
      if (i === 0) g.moveTo(stars[i], stars[i + 1]); else g.lineTo(stars[i], stars[i + 1]);
    }
    g.stroke();
    // crescent moon
    g.fillStyle = '#f0d890';
    g.beginPath(); g.arc(C + 250, C - 270, 46, 0, TAU); g.fill();
    g.fillStyle = '#0e1a46';
    g.beginPath(); g.arc(C + 268, C - 282, 42, 0, TAU); g.fill();
    // gold rings and 12 medallions
    const ring = (r: number, w: number, col: string): void => {
      g.strokeStyle = col; g.lineWidth = w; g.beginPath(); g.arc(C, C, r, 0, TAU); g.stroke();
    };
    ring(C - 8, 12, '#d9b04a');
    ring(C - 30, 3, '#b8903a');
    ring(C * 0.8, 3, 'rgba(217,176,74,0.8)');
    ring(C * 0.74, 2, 'rgba(217,176,74,0.6)');
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * TAU, x = C + Math.cos(a) * C * 0.77, y = C + Math.sin(a) * C * 0.77;
      g.strokeStyle = '#d9b04a'; g.lineWidth = 2;
      g.beginPath(); g.arc(x, y, 13, 0, TAU); g.stroke();
      g.fillStyle = 'rgba(217,176,74,0.8)';
      g.beginPath(); g.arc(x, y, 4, 0, TAU); g.fill();
    }
    // central golden sun (chandelier hangs here)
    const sun = g.createRadialGradient(C, C, 0, C, C, 90);
    sun.addColorStop(0, 'rgba(255,230,150,0.95)');
    sun.addColorStop(0.5, 'rgba(230,180,70,0.6)');
    sun.addColorStop(1, 'rgba(200,140,40,0)');
    g.fillStyle = sun;
    g.fillRect(C - 90, C - 90, 180, 180);
    ring(60, 4, '#d9b04a');
    return kit.texture(c, 1, 1);
  };

  // gilded plaque
  const makePlaque = (): THREE.CanvasTexture => {
    const W = 1024, Hh = 320;
    const [c, g] = kit.canvas(W, Hh);
    const gr = g.createLinearGradient(0, 0, 0, Hh);
    gr.addColorStop(0, '#f3d98a');
    gr.addColorStop(0.5, '#cfa240');
    gr.addColorStop(1, '#8d6a22');
    g.fillStyle = gr;
    g.fillRect(0, 0, W, Hh);
    for (let i = 0; i < 160; i++) {
      g.strokeStyle = rnd() < 0.5 ? 'rgba(255,240,190,0.08)' : 'rgba(80,50,10,0.08)';
      const y = rnd() * Hh;
      g.beginPath(); g.moveTo(0, y); g.lineTo(W, y + rr(-3, 3)); g.stroke();
    }
    g.strokeStyle = '#4a3010';
    g.lineWidth = 6;
    g.strokeRect(22, 22, W - 44, Hh - 44);
    g.lineWidth = 2;
    g.strokeRect(36, 36, W - 72, Hh - 72);
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    const fit = (text: string, font: string, maxW: number, size: number): number => {
      let s = size;
      for (let i = 0; i < 40; i++) {
        g.font = font.replace('{s}', String(s));
        if (g.measureText(text).width <= maxW) break;
        s -= 3;
      }
      return s;
    };
    const f1 = 'bold {s}px Georgia, "Times New Roman", serif';
    const s1 = fit('THE SALON PRIVÉ', f1, W - 200, 118);
    g.font = f1.replace('{s}', String(s1));
    g.fillStyle = 'rgba(255,240,190,0.55)';
    g.fillText('THE SALON PRIVÉ', W / 2 + 2, 120 + 2);
    g.fillStyle = '#2e1a08';
    g.fillText('THE SALON PRIVÉ', W / 2, 120);
    g.strokeStyle = '#4a3010';
    g.lineWidth = 2;
    g.beginPath(); g.moveTo(170, 196); g.lineTo(W / 2 - 40, 196); g.moveTo(W / 2 + 40, 196); g.lineTo(W - 170, 196); g.stroke();
    g.fillStyle = '#4a3010';
    g.beginPath(); g.moveTo(W / 2, 184); g.lineTo(W / 2 + 12, 196); g.lineTo(W / 2, 208); g.lineTo(W / 2 - 12, 196); g.closePath(); g.fill();
    const f2 = 'italic {s}px Georgia, "Times New Roman", serif';
    const s2 = fit('High Stakes · By Invitation', f2, W - 260, 52);
    g.font = f2.replace('{s}', String(s2));
    g.fillStyle = '#2e1a08';
    g.fillText('High Stakes · By Invitation', W / 2, 249);
    return kit.texture(c, 1, 1);
  };

  // gold crest (salon-side tympanum): sunburst + spade + laurel arcs on transparent
  const makeCrest = (): THREE.CanvasTexture => {
    const W = 512, Hh = 320;
    const [c, g] = kit.canvas(W, Hh);
    g.translate(W / 2, Hh - 20);
    g.strokeStyle = '#d9b04a';
    g.fillStyle = '#d9b04a';
    g.lineWidth = 3;
    for (let k = 0; k < 15; k++) {
      const a = PI + (k / 14) * PI;
      g.beginPath(); g.moveTo(Math.cos(a) * 60, Math.sin(a) * 60); g.lineTo(Math.cos(a) * 250, Math.sin(a) * 250 * 0.95); g.stroke();
    }
    g.beginPath(); g.arc(0, 0, 54, PI, TAU); g.stroke();
    g.beginPath(); g.arc(0, 0, 262, PI, TAU); g.lineWidth = 5; g.stroke();
    g.fillStyle = '#d9b04a';
    g.beginPath();
    g.moveTo(0, -150);
    g.bezierCurveTo(70, -90, 70, -50, 30, -50);
    g.bezierCurveTo(14, -50, 8, -64, 8, -64);
    g.lineTo(18, -22);
    g.lineTo(-18, -22);
    g.lineTo(-8, -64);
    g.bezierCurveTo(-8, -64, -14, -50, -30, -50);
    g.bezierCurveTo(-70, -50, -70, -90, 0, -150);
    g.closePath();
    g.fill();
    return kit.texture(c, 1, 1);
  };

  // marble threshold (checker 0.3 m squares, 10 x 6) with gold frame
  const makeChecker = (): THREE.CanvasTexture => {
    const S = 80, NX = 10, NY = 6;
    const [c, g] = kit.canvas(S * NX, S * NY);
    for (let i = 0; i < NX; i++) for (let j = 0; j < NY; j++) {
      const white = (i + j) % 2 === 0;
      g.fillStyle = white ? '#ece8e0' : '#0b0a0d';
      g.fillRect(i * S, j * S, S, S);
      g.strokeStyle = white ? 'rgba(120,110,100,0.35)' : 'rgba(210,190,140,0.3)';
      g.lineWidth = 1.5;
      for (let k = 0; k < 3; k++) {
        const x = i * S + rnd() * S, y = j * S + rnd() * S;
        g.beginPath(); g.moveTo(x, y); g.bezierCurveTo(x + rr(-25, 25), y + rr(-25, 25), x + rr(-30, 30), y + rr(-30, 30), x + rr(-40, 40), y + rr(-40, 40)); g.stroke();
      }
    }
    g.strokeStyle = '#d9b04a';
    g.lineWidth = 7;
    g.strokeRect(3.5, 3.5, S * NX - 7, S * NY - 7);
    return kit.texture(c, 1, 1);
  };

  // floor medallion (transparent decal, radius 4.2 m across 8.4 m)
  const makeMedallion = (): THREE.CanvasTexture => {
    const S = 1024, C = S / 2;
    const [c, g] = kit.canvas(S, S);
    g.lineJoin = 'round';
    const ring = (r: number, w: number, col: string): void => {
      g.strokeStyle = col; g.lineWidth = w; g.beginPath(); g.arc(C, C, r, 0, TAU); g.stroke();
    };
    ring(500, 9, 'rgba(217,176,74,0.9)');
    ring(482, 3, 'rgba(217,176,74,0.8)');
    ring(400, 4, 'rgba(217,176,74,0.7)');
    ring(300, 7, 'rgba(217,176,74,0.8)');
    ring(284, 2, 'rgba(184,144,58,0.8)');
    const star = (pts: number, ro: number, ri: number, fill: string, stroke: string, lw: number, rot: number): void => {
      g.beginPath();
      for (let i = 0; i < pts * 2; i++) {
        const r = i % 2 === 0 ? ro : ri;
        const a = rot + (i * PI) / pts;
        const x = C + Math.cos(a) * r, y = C + Math.sin(a) * r;
        if (i === 0) g.moveTo(x, y); else g.lineTo(x, y);
      }
      g.closePath();
      g.fillStyle = fill; g.fill();
      g.strokeStyle = stroke; g.lineWidth = lw; g.stroke();
    };
    star(16, 396, 300, 'rgba(10,6,6,0.25)', 'rgba(217,176,74,0.75)', 3, -PI / 2);
    star(8, 280, 120, 'rgba(10,6,6,0.3)', 'rgba(217,176,74,0.85)', 4, -PI / 2);
    g.fillStyle = 'rgba(217,176,74,0.8)';
    for (let i = 0; i < 64; i++) {
      const a = (i / 64) * TAU;
      g.beginPath(); g.arc(C + Math.cos(a) * 441, C + Math.sin(a) * 441, 4, 0, TAU); g.fill();
    }
    return kit.texture(c, 1, 1);
  };

  // vertical-fluting stripe (for portal columns)
  const makeFlutes = (): THREE.CanvasTexture => {
    const [c, g] = kit.canvas(64, 16);
    const gr = g.createLinearGradient(0, 0, 64, 0);
    gr.addColorStop(0, '#5a4210');
    gr.addColorStop(0.18, '#f0d070');
    gr.addColorStop(0.5, '#c99a3a');
    gr.addColorStop(0.85, '#8a6620');
    gr.addColorStop(1, '#3a2808');
    g.fillStyle = gr;
    g.fillRect(0, 0, 64, 16);
    return tex(c, 1, 1);
  };

  // flame teardrop
  const makeFlame = (): THREE.CanvasTexture => {
    const [c, g] = kit.canvas(128, 256);
    const gr = g.createRadialGradient(64, 180, 4, 64, 170, 100);
    gr.addColorStop(0, 'rgba(255,250,210,1)');
    gr.addColorStop(0.3, 'rgba(255,190,70,0.95)');
    gr.addColorStop(0.65, 'rgba(255,100,20,0.55)');
    gr.addColorStop(1, 'rgba(255,60,0,0)');
    g.fillStyle = gr;
    g.fillRect(0, 0, 128, 256);
    g.globalCompositeOperation = 'destination-in';
    const mk = g.createLinearGradient(0, 0, 0, 256);
    mk.addColorStop(0, 'rgba(0,0,0,0)');
    mk.addColorStop(0.35, 'rgba(0,0,0,0.9)');
    mk.addColorStop(1, 'rgba(0,0,0,1)');
    g.fillStyle = mk;
    g.beginPath();
    g.moveTo(64, 4);
    g.bezierCurveTo(100, 90, 126, 150, 100, 214);
    g.bezierCurveTo(88, 244, 40, 244, 28, 214);
    g.bezierCurveTo(2, 150, 28, 90, 64, 4);
    g.closePath();
    g.fill();
    return kit.texture(c, 1, 1);
  };

  // =====================================================================
  // SHARED MATERIALS / GEOMETRY
  // =====================================================================
  const whiteTex = makeMarble('#e6e1d8', 'rgba(150,145,138,0.18)', ['#7d7a74', '#c9a24a', '#a8a49c'], 14);
  const blackTex = makeMarble('#0b0a0c', 'rgba(70,66,76,0.2)', ['#ece6f2', '#d4aa4a', '#9a96a6'], 14);
  const whiteMat = litMat(whiteTex, 0.18, 0.1, 0.28);
  const blackMat = litMat(blackTex, 0.16, 0.1, 0.18);
  const leatherTex = makeLeather();
  const leatherMat = litMat(leatherTex, 0.5, 0.05, 0.28);
  const leatherDS = litMat(leatherTex, 0.5, 0.05, 0.28);
  leatherDS.side = THREE.DoubleSide;
  const wainscotMat = litMat(makeWainscot(), 0.4, 0.05, 0.4);
  const emeraldMat = litMat(makeEmerald(), 0.85, 0, 0.32);
  const mirrorTexBay = makeMirror(512, 768);
  const mirrorMatBay = litMat(mirrorTexBay, 0.12, 0.7, 0.4);
  const unitBox = own(new THREE.BoxGeometry(1, 1, 1));
  const unitSphere = own(new THREE.SphereGeometry(1, 6, 4));
  const glowSpriteMat = (col: string, op: number): THREE.SpriteMaterial =>
    own(new THREE.SpriteMaterial({ map: glowTex, color: col, transparent: true, opacity: op, blending: THREE.AdditiveBlending, depthWrite: false, fog: false }));
  const boxMesh = (parent: THREE.Object3D, mat: THREE.Material, x: number, y: number, z: number, sx: number, sy: number, sz: number): THREE.Mesh => {
    const m = mesh(unitBox, mat, parent, x, y, z);
    m.scale.set(sx, sy, sz);
    return m;
  };

  // =====================================================================
  // FLOOR: parquet + inlay + medallion + light pools + marble threshold
  // =====================================================================
  let firePoolMat: THREE.MeshBasicMaterial | null = null;
  mesh(floorPlane(MINX, MAXX, BZ, FZ, 0.96), litMat(makeParquet(), 0.3, 0.08, 0.24), root, 0, 0, 0);
  {
    const inlayGold = kit.std('#d9b04a', 0.25, 0.75);
    inlayGold.emissive.set('#6a4e14');
    inlayGold.emissiveIntensity = 0.8;
    const bandW = litMat(whiteTex, 0.18, 0.1, 0.28);
    const bandB = litMat(blackTex, 0.16, 0.1, 0.18);
    [inlayGold, bandW, bandB].forEach((m: THREE.MeshStandardMaterial) => {
      m.polygonOffset = true;
      m.polygonOffsetFactor = -3;
      m.polygonOffsetUnits = -3;
    });
    const ringStrip = (i0: number, i1: number, mat: THREE.Material): void => {
      const y = 0.004;
      mesh(floorPlane(MINX + i0, MAXX - i0, BZ + i0, BZ + i1, 2), mat, root, 0, y, 0);
      mesh(floorPlane(MINX + i0, MAXX - i0, FZ - i1, FZ - i0, 2), mat, root, 0, y, 0);
      mesh(floorPlane(MINX + i0, MINX + i1, BZ + i1, FZ - i1, 2), mat, root, 0, y, 0);
      mesh(floorPlane(MAXX - i1, MAXX - i0, BZ + i1, FZ - i1, 2), mat, root, 0, y, 0);
    };
    ringStrip(0.5, 0.53, inlayGold);
    ringStrip(0.53, 0.78, bandW);
    ringStrip(0.78, 0.81, inlayGold);
    ringStrip(0.81, 0.93, bandB);
    ringStrip(0.93, 0.96, inlayGold);

    const medGeo = own(new THREE.PlaneGeometry(8.4, 8.4));
    medGeo.rotateX(-PI / 2);
    const medMat = decalMat(basic({ map: makeMedallion(), transparent: true, depthWrite: false, fog: false }), -4);
    const med = mesh(medGeo, medMat, root, CX, 0.007, CZ);
    med.renderOrder = 1;

    // warm light pools (additive decals, no lights)
    const pools: Array<{ x: number; z: number; s: number; col: string; op: number }> = [
      { x: CX, z: CZ, s: 12, col: '#ffb870', op: 0.34 },
      { x: -13.4, z: CZ, s: 7, col: '#ff8a3a', op: 0.3 },
      { x: CX, z: -12.8, s: 6.5, col: '#ffc890', op: 0.26 },
    ];
    pools.forEach((p: { x: number; z: number; s: number; col: string; op: number }, i: number) => {
      const geo = own(new THREE.PlaneGeometry(p.s, p.s));
      geo.rotateX(-PI / 2);
      const m = mesh(geo, decalMat(addMat(poolTex, p.col, p.op), -5), root, p.x, 0.012, p.z);
      m.renderOrder = 2;
      if (i === 1) firePoolMat = m.material as THREE.MeshBasicMaterial;
    });

    // checker marble threshold at the portal
    const thMat = decalMat(basic({ map: makeChecker(), color: '#ffffff' }), -6);
    const th = mesh(own(new THREE.PlaneGeometry(3.0, 1.8)), thMat, root, CX, 0.012, FZ - 0.6);
    th.rotation.x = -PI / 2;
    const tz = FZ - 0.6;
    ib('gold', null, CX, 0.014, tz + 0.915, 3.06, 0.012, 0.03);
    ib('gold', null, CX, 0.014, tz - 0.915, 3.06, 0.012, 0.03);
    ib('gold', null, CX - 1.515, 0.014, tz, 0.03, 0.012, 1.86);
    ib('gold', null, CX + 1.515, 0.014, tz, 0.03, 0.012, 1.86);
  }

  // =====================================================================
  // WALLS
  // =====================================================================
  interface Wall { g: THREE.Group; wm: THREE.Matrix4; L: number }
  const mkWall = (ox: number, oz: number, nx: number, nz: number, L: number): Wall => {
    const n = new THREE.Vector3(nx, 0, nz);
    const up = new THREE.Vector3(0, 1, 0);
    const t = new THREE.Vector3().crossVectors(up, n);
    const wm = new THREE.Matrix4().makeBasis(t, up, n);
    wm.setPosition(ox, 0, oz);
    const g = new THREE.Group();
    g.quaternion.setFromRotationMatrix(wm);
    g.position.set(ox, 0, oz);
    root.add(g);
    return { g, wm, L };
  };
  const wBack = mkWall(CX, BZ, 0, 1, 8);
  const wFront = mkWall(CX, FZ, 0, -1, 8);
  const wWest = mkWall(MINX, CZ, 1, 0, 7);
  const wEast = mkWall(MAXX, CZ, -1, 0, 7);

  const fabric = (w: Wall, u0: number, u1: number, y0: number, y1: number): void => {
    mesh(metricPlane(u0, u1, y0, y1, 1.2, 1.2, 0), leatherMat, w.g, 0, 0, 0.01);
  };

  /** Baseboard, wainscot, rails, frieze, dentils, crown moulding and nail rows over the span [u0, u1]. */
  const trimRun = (w: Wall, u0: number, u1: number, lower: boolean, tw: number): void => {
    const len = u1 - u0, uc = (u0 + u1) / 2;
    if (lower) {
      ib('ebony', w.wm, uc, 0.09, 0.04, len, 0.18, 0.08);
      mesh(metricPlane(u0, u1, 0.18, 1.1, tw, 0.92, 0.18), wainscotMat, w.g, 0, 0, 0.03);
      ib('walnut', w.wm, uc, 1.14, 0.055, len, 0.08, 0.11);
      ib('gold', w.wm, uc, 1.195, 0.06, len, 0.03, 0.12);
      for (let u = u0 + 0.05; u < u1; u += 0.09) nail(w.wm, u, 1.25, 0.015);
    }
    ib('gold', w.wm, uc, 4.55, 0.035, len, 0.035, 0.07);
    for (let u = u0 + 0.05; u < u1; u += 0.09) nail(w.wm, u, 4.8, 0.015);
    for (let u = u0 + 0.06; u < u1; u += 0.12) ib('gold', w.wm, u, 4.885, 0.06, 0.06, 0.05, 0.06);
    ib('walnut', w.wm, uc, 4.98, 0.09, len, 0.14, 0.18);
    ib('gold', w.wm, uc, 5.13, 0.12, len, 0.14, 0.24);
    ib('walnut', w.wm, uc, 5.28, 0.09, len, 0.16, 0.18);
    ib('gold', w.wm, uc, 5.38, 0.06, len, 0.04, 0.12);
  };

  const pilaster = (w: Wall, u: number): void => {
    ib('gold', w.wm, u, 2.45, 0.05, 0.28, 4.3, 0.1);
    ib('gold', w.wm, u, 0.15, 0.07, 0.38, 0.3, 0.14);
    ib('gold', w.wm, u, 4.72, 0.07, 0.4, 0.28, 0.14);
    for (let k = -2; k <= 2; k++) ib('ebony', w.wm, u + k * 0.05, 2.45, 0.103, 0.012, 4.2, 0.006);
  };

  const pushNail = (x: number, y: number, z: number): void => {
    nailList.push(new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), IDQ, new THREE.Vector3(0.014, 0.014, 0.014)));
  };
  const nailRect = (w: Wall, c: number, wi: number, y0: number, y1: number, off: number): void => {
    const a = c - wi / 2 - off, b = c + wi / 2 + off, lo = y0 - off, hi = y1 + off;
    for (let u = a; u <= b + 0.001; u += 0.07) { nail(w.wm, u, lo, 0.02); nail(w.wm, u, hi, 0.02); }
    for (let y = lo + 0.07; y < hi - 0.001; y += 0.07) { nail(w.wm, a, y, 0.02); nail(w.wm, b, y, 0.02); }
  };

  const insetPanel = (w: Wall, c: number, wi: number, y0: number, y1: number): void => {
    mesh(metricPlane(c - wi / 2, c + wi / 2, y0, y1, 1, 1, y0), emeraldMat, w.g, 0, 0, 0.03);
    const hi = y1 - y0, ym = (y0 + y1) / 2;
    ib('gold', w.wm, c, y1 + 0.025, 0.045, wi + 0.1, 0.05, 0.05);
    ib('gold', w.wm, c, y0 - 0.025, 0.045, wi + 0.1, 0.05, 0.05);
    ib('gold', w.wm, c - wi / 2 - 0.025, ym, 0.045, 0.05, hi, 0.05);
    ib('gold', w.wm, c + wi / 2 + 0.025, ym, 0.045, 0.05, hi, 0.05);
    ib('walnut', w.wm, c, y1 + 0.075, 0.04, wi + 0.2, 0.05, 0.04);
    ib('walnut', w.wm, c, y0 - 0.075, 0.04, wi + 0.2, 0.05, 0.04);
    for (const sx of [-1, 1]) for (const sy of [y0 - 0.075, y1 + 0.075]) ib('gold', w.wm, c + sx * (wi / 2 + 0.05), sy, 0.05, 0.09, 0.09, 0.05);
    nailRect(w, c, wi + 0.1, y0, y1, 0.12);
  };

  // cartouche crest shape (unit width) shared by mirrors
  const crestShape = new THREE.Shape();
  crestShape.moveTo(-0.5, 0);
  crestShape.bezierCurveTo(-0.45, 0.12, -0.2, 0.14, -0.1, 0.2);
  crestShape.bezierCurveTo(-0.06, 0.24, -0.03, 0.3, 0, 0.34);
  crestShape.bezierCurveTo(0.03, 0.3, 0.06, 0.24, 0.1, 0.2);
  crestShape.bezierCurveTo(0.2, 0.14, 0.45, 0.12, 0.5, 0);
  crestShape.lineTo(-0.5, 0);
  const crestGeo = own(new THREE.ExtrudeGeometry(crestShape, { depth: 0.04, bevelEnabled: false }));

  const mirrorFrame = (w: Wall, c: number, wi: number, y0: number, y1: number, mat: THREE.Material, bar: number, crest: boolean, dz = 0): void => {
    const hi = y1 - y0, ym = (y0 + y1) / 2;
    mesh(own(new THREE.PlaneGeometry(wi, hi)), mat, w.g, c, ym, 0.035 + dz);
    ib('gold', w.wm, c, y1 + bar / 2, 0.06 + dz, wi + 2 * bar, bar, 0.07);
    ib('gold', w.wm, c, y0 - bar / 2, 0.06 + dz, wi + 2 * bar, bar, 0.07);
    ib('gold', w.wm, c - wi / 2 - bar / 2, ym, 0.06 + dz, bar, hi, 0.07);
    ib('gold', w.wm, c + wi / 2 + bar / 2, ym, 0.06 + dz, bar, hi, 0.07);
    ib('ebony', w.wm, c, y1 - 0.012, 0.07 + dz, wi, 0.024, 0.02);
    ib('ebony', w.wm, c, y0 + 0.012, 0.07 + dz, wi, 0.024, 0.02);
    ib('ebony', w.wm, c - wi / 2 + 0.012, ym, 0.07 + dz, 0.024, hi, 0.02);
    ib('ebony', w.wm, c + wi / 2 - 0.012, ym, 0.07 + dz, 0.024, hi, 0.02);
    for (const sx of [-1, 1]) for (const sy of [y0 - bar / 2, y1 + bar / 2]) ib('gold', w.wm, c + sx * (wi / 2 + bar / 2), sy, 0.09 + dz, bar * 1.25, bar * 1.25, 0.05);
    if (crest) {
      const cm = mesh(crestGeo, gold, w.g, c, y1 + bar, 0.06 + dz);
      cm.scale.set(wi + 2 * bar, 1, 1);
    }
    if (dz === 0) nailRect(w, c, wi + 2 * bar, y0, y1, bar + 0.07);
  };

  // sconces: art-deco gold fan with emissive bulbs, wall glow and additive sprite (no lights)
  const bulbList: THREE.Matrix4[] = [];
  const sconceGlowGeo = own(new THREE.PlaneGeometry(1.7, 1.7));
  const sconceGlowMat = decalMat(addMat(glowTex, '#ffb060', 0.4), -3);
  const sconceSpriteMat = glowSpriteMat('#ffc477', 0.8);
  const sconce = (w: Wall, u: number, y: number): void => {
    const d0 = 0.06;
    ib('gold', w.wm, u, y, d0 + 0.015, 0.14, 0.5, 0.03);
    ib('gold', w.wm, u, y - 0.2, d0 + 0.04, 0.26, 0.04, 0.06);
    ib('gold', w.wm, u, y + 0.05, d0 + 0.07, 0.04, 0.42, 0.06);
    ib('gold', w.wm, u - 0.11, y, d0 + 0.05, 0.03, 0.32, 0.05);
    ib('gold', w.wm, u + 0.11, y, d0 + 0.05, 0.03, 0.32, 0.05);
    const bulbs: Array<[number, number]> = [[-0.11, 0.2], [0, 0.29], [0.11, 0.2]];
    bulbs.forEach((b: [number, number]) => {
      ib('gold', w.wm, u + b[0], y + b[1] - 0.04, d0 + 0.07, 0.07, 0.03, 0.07);
      const bm = new THREE.Matrix4().compose(new THREE.Vector3(u + b[0], y + b[1], d0 + 0.07), IDQ, new THREE.Vector3(0.04, 0.05, 0.04));
      bm.premultiply(w.wm);
      bulbList.push(bm);
    });
    const gl = mesh(sconceGlowGeo, sconceGlowMat, w.g, u, y + 0.15, 0.045);
    gl.renderOrder = 3;
    const sp = new THREE.Sprite(sconceSpriteMat);
    sp.position.set(u, y + 0.2, d0 + 0.14);
    sp.scale.set(0.8, 0.8, 1);
    w.g.add(sp);
  };

  type BayKind = 'inset' | 'mirror' | 'sconce' | 'none';
  const bay = (w: Wall, c: number, bw: number, kind: BayKind): void => {
    const wi = Math.min(bw - 0.7, 2.2);
    if (kind === 'inset') insetPanel(w, c, wi, 1.65, 4.05);
    else if (kind === 'sconce') {
      insetPanel(w, c, wi, 1.65, 4.05);
      sconce(w, c, 2.85);
    } else if (kind === 'mirror') mirrorFrame(w, c, Math.min(bw - 0.9, 1.8), 1.6, 4.05, mirrorMatBay, 0.12, true);
  };

  // ---- BACK WALL (z = -25) ----
  fabric(wBack, -8, 8, 0, H);
  trimRun(wBack, -8, 8, true, 1.3333);
  [-5.3333, -2.6667, 0, 2.6667, 5.3333].forEach((u: number) => pilaster(wBack, u));
  bay(wBack, -6.6667, 2.6667, 'sconce');
  bay(wBack, -4, 2.6667, 'mirror');
  bay(wBack, -1.3333, 2.6667, 'sconce');
  bay(wBack, 1.3333, 2.6667, 'sconce');
  bay(wBack, 4, 2.6667, 'mirror');
  bay(wBack, 6.6667, 2.6667, 'sconce');

  // ---- EAST WALL (x = 1) ----
  fabric(wEast, -7, 7, 0, H);
  trimRun(wEast, -7, 7, true, 1.4);
  [-4.2, -1.4, 1.4, 4.2].forEach((u: number) => pilaster(wEast, u));
  bay(wEast, -5.6, 2.8, 'sconce');
  bay(wEast, -2.8, 2.8, 'mirror');
  bay(wEast, 0, 2.8, 'inset');
  bay(wEast, 2.8, 2.8, 'mirror');
  bay(wEast, 5.6, 2.8, 'sconce');

  // ---- WEST WALL (x = -15), fireplace in the middle bay ----
  fabric(wWest, -7, 7, 0, H);
  trimRun(wWest, -7, 7, true, 1.25);
  [-4.5, -2, 2, 4.5].forEach((u: number) => pilaster(wWest, u));
  bay(wWest, -5.75, 2.5, 'inset');
  bay(wWest, -3.25, 2.5, 'inset');
  bay(wWest, 3.25, 2.5, 'inset');
  bay(wWest, 5.75, 2.5, 'inset');

  // ---- FRONT WALL (z = -11), built in pieces around the 2.6 x 3.4 opening ----
  fabric(wFront, HALF_DOOR, 8, 0, H);
  fabric(wFront, -8, -HALF_DOOR, 0, H);
  fabric(wFront, -HALF_DOOR, HALF_DOOR, DH, H);
  trimRun(wFront, 1.45, 8, true, 1.5);
  trimRun(wFront, -8, -1.45, true, 1.5);
  trimRun(wFront, -1.45, 1.45, false, 1.5);
  [-4.65, 4.65].forEach((u: number) => pilaster(wFront, u));
  bay(wFront, -6.325, 3.35, 'inset');
  bay(wFront, -3.5, 2.3, 'inset');
  bay(wFront, 3.5, 2.3, 'inset');
  bay(wFront, 6.325, 3.35, 'inset');

  // =====================================================================
  // PORTAL (both faces of the opening), doors, drapes, plaque
  // =====================================================================
  const wLounge = mkWall(CX, FZ, 0, 1, 8);
  const ellipseBand = (ao: number, bo: number, ai: number, bi: number): THREE.Shape => {
    const sh = new THREE.Shape();
    const N = 40;
    sh.moveTo(ao, 0);
    for (let i = 1; i <= N; i++) { const t = (i / N) * PI; sh.lineTo(ao * Math.cos(t), bo * Math.sin(t)); }
    sh.lineTo(-ai, 0);
    for (let i = N; i >= 0; i--) { const t = (i / N) * PI; sh.lineTo(ai * Math.cos(t), bi * Math.sin(t)); }
    sh.closePath();
    return sh;
  };
  const archGeo = own(new THREE.ExtrudeGeometry(ellipseBand(1.75, 1.25, 1.45, 1.05), { depth: 0.06, bevelEnabled: false }));
  const beadGeo = own(new THREE.ExtrudeGeometry(ellipseBand(1.45, 1.05, 1.38, 0.98), { depth: 0.09, bevelEnabled: false }));
  const keyShape = new THREE.Shape();
  keyShape.moveTo(-0.12, 0);
  keyShape.lineTo(0.12, 0);
  keyShape.lineTo(0.19, 0.4);
  keyShape.lineTo(-0.19, 0.4);
  keyShape.closePath();
  const keyGeo = own(new THREE.ExtrudeGeometry(keyShape, { depth: 0.12, bevelEnabled: false }));
  const fluteTex = makeFlutes();
  fluteTex.repeat.set(10, 1);
  const fluteMat = kit.std('#ffffff', 0.3, 0.6);
  fluteMat.map = fluteTex;
  fluteMat.emissive.set('#ffffff');
  fluteMat.emissiveMap = fluteTex;
  fluteMat.emissiveIntensity = 0.5;
  const colGeo = own(new THREE.CylinderGeometry(0.19, 0.19, 2.9, 24));
  const plaqueMat = litMat(makePlaque(), 0.3, 0.5, 0.6);
  const crestMat = decalMat(basic({ map: makeCrest(), transparent: true, depthWrite: false, fog: false }), -2);
  const spandrelGeo = metricPlane(-2.35, 2.35, DH, 4.72, 1, 1, DH);
  const plaqueGeo = own(new THREE.PlaneGeometry(1.5, 0.47));
  const crestGeo2 = own(new THREE.PlaneGeometry(1.5, 0.94));

  const portalSide = (w: Wall, lounge: boolean): void => {
    mesh(spandrelGeo, emeraldMat, w.g, 0, 0, 0.052);
    for (const s of [-1, 1]) {
      ib('walnut', w.wm, s * (HALF_DOOR + 0.075), DH / 2, 0.1, 0.15, DH, 0.1);
      ib('gold', w.wm, s * (HALF_DOOR + 0.012), DH / 2, 0.16, 0.024, DH, 0.02);
      // fluted column on a plinth with capital
      const cu = s * 2.1;
      mesh(colGeo, fluteMat, w.g, cu, 1.65, 0.26);
      ib('gold', w.wm, cu, 0.1, 0.26, 0.5, 0.2, 0.5);
      ib('walnut', w.wm, cu, 0.21, 0.26, 0.42, 0.04, 0.42);
      ib('gold', w.wm, cu, 3.25, 0.26, 0.5, 0.3, 0.5);
      ib('walnut', w.wm, cu, 3.43, 0.26, 0.58, 0.06, 0.58);
      ib('walnut', w.wm, s * 2.05, 4.06, 0.09, 0.5, 1.2, 0.08);
      ib('gold', w.wm, s * 2.05, 4.06, 0.14, 0.4, 1.1, 0.02);
    }
    ib('walnut', w.wm, 0, DH + 0.075, 0.1, 2 * (HALF_DOOR + 0.15), 0.15, 0.1);
    ib('gold', w.wm, 0, DH + 0.012, 0.16, DW, 0.024, 0.02);
    ib('walnut', w.wm, 0, 4.7, 0.09, 4.8, 0.04, 0.08);
    ib('gold', w.wm, 0, 4.78, 0.15, 5.0, 0.12, 0.2);
    const arch = mesh(archGeo, gold, w.g, 0, DH, 0.052);
    arch.renderOrder = 0;
    mesh(beadGeo, gold, w.g, 0, DH, 0.052);
    mesh(keyGeo, gold, w.g, 0, 4.3, 0.06);
    boxMesh(w.g, gold, 0, 4.55, 0.19, 0.14, 0.14, 0.04);
    if (lounge) {
      mesh(plaqueGeo, plaqueMat, w.g, 0, 3.93, 0.085);
      ib('gold', w.wm, 0, 3.93 + 0.255, 0.085, 1.56, 0.03, 0.03);
      ib('gold', w.wm, 0, 3.93 - 0.255, 0.085, 1.56, 0.03, 0.03);
      ib('gold', w.wm, -0.765, 3.93, 0.085, 0.03, 0.54, 0.03);
      ib('gold', w.wm, 0.765, 3.93, 0.085, 0.03, 0.54, 0.03);
    } else {
      const cr = mesh(crestGeo2, crestMat, w.g, 0, 3.4 + 0.5, 0.075);
      cr.renderOrder = 2;
    }
  };
  portalSide(wFront, false);
  portalSide(wLounge, true);

  // double leather doors standing open inside the salon (perpendicular to the front wall, beside the jambs)
  {
    const leafGeo = metricPlane(0, 1.3, 0.1, 3.3, 1.2, 1.2, 0);
    for (const s of [-1, 1]) {
      const xc = CX + s * 1.8;
      const lg = new THREE.Group();
      lg.position.set(xc, 0, FZ - 0.06);
      lg.rotation.y = PI / 2;
      root.add(lg);
      mesh(leafGeo, leatherDS, lg, 0, 0, 0);
      // frame, free-edge stile and handles (root space; local u -> world -z, local z -> world +x)
      const zc = FZ - 0.06 - 0.65;
      ib('gold', null, xc, 3.31, zc, 0.09, 0.04, 1.3);
      ib('gold', null, xc, 0.12, zc, 0.09, 0.04, 1.3);
      ib('gold', null, xc, 1.7, FZ - 1.36, 0.09, 3.2, 0.04);
      ib('gold', null, xc, 1.7, FZ - 0.07, 0.09, 3.2, 0.04);
      for (const f of [-1, 1]) {
        ib('gold', null, xc + f * 0.06, 1.5, FZ - 1.25, 0.025, 0.55, 0.03);
        const rects: Array<[number, number, number, number]> = [[0.1, 1.2, 0.2, 3.2], [0.35, 0.95, 0.6, 2.8]];
        rects.forEach((r: [number, number, number, number]) => {
          for (let u = r[0]; u <= r[1] + 0.001; u += 0.09) {
            for (const y of [r[2], r[3]]) pushNail(xc + f * 0.04, y, FZ - 0.06 - u);
          }
          for (let y = r[2] + 0.09; y < r[3] - 0.001; y += 0.09) {
            for (const u of [r[0], r[1]]) pushNail(xc + f * 0.04, y, FZ - 0.06 - u);
          }
        });
      }
      kit.addCollider(xc, FZ - 0.71, 0.06, 0.66);
    }
  }

  // velvet drapes tied back with gold tassels, lounge side
  {
    const makeDrape = (w: number, h: number, dir: number, folds: number): THREE.BufferGeometry => {
      const sx = 18, sy = 32;
      const geo = own(new THREE.PlaneGeometry(1, 1, sx, sy));
      const pos = geo.getAttribute('position') as THREE.BufferAttribute;
      for (let iy = 0; iy <= sy; iy++) {
        for (let ix = 0; ix <= sx; ix++) {
          const u = ix / sx, v = iy / sy;
          const y = h * (1 - v);
          const q = (y - 1.25) / 0.6;
          const pinch = 1 - 0.62 * Math.exp(-q * q);
          const amp = 0.04 + 0.05 * (1 - pinch) + 0.02 * v;
          pos.setXYZ(iy * (sx + 1) + ix, dir * u * w * pinch, y, amp * Math.sin(u * folds * TAU + v * 0.8));
        }
      }
      pos.needsUpdate = true;
      geo.computeVertexNormals();
      return geo;
    };
    const drapeMat = kit.std('#0f5a3e', 0.85, 0);
    drapeMat.emissive.set('#052a1c');
    drapeMat.emissiveIntensity = 0.6;
    drapeMat.side = THREE.DoubleSide;
    const ringGeo = own(new THREE.TorusGeometry(0.2, 0.012, 6, 20));
    ringGeo.rotateX(PI / 2);
    const tasselGeo = own(new THREE.CylinderGeometry(0.01, 0.045, 0.26, 8));
    const rodGeo = own(new THREE.CylinderGeometry(0.025, 0.025, 1.4, 8));
    rodGeo.rotateZ(PI / 2);
    for (const s of [-1, 1]) {
      const outer = s * 3.5;
      const dir = -s;
      mesh(makeDrape(1.05, 4.3, dir, 5), drapeMat, wLounge.g, outer, 0, 0.15);
      mesh(rodGeo, gold, wLounge.g, outer + dir * 0.55, 4.36, 0.16);
      for (const e of [-1, 1]) {
        const f = mesh(unitSphere, gold, wLounge.g, outer + dir * 0.55 + e * 0.72, 4.36, 0.16);
        f.scale.set(0.05, 0.05, 0.05);
      }
      const tx = outer + dir * 0.2;
      const ring = mesh(ringGeo, gold, wLounge.g, tx, 1.25, 0.17);
      ring.scale.set(0.9, 1, 0.55);
      const tb = mesh(unitSphere, gold, wLounge.g, tx, 1.14, 0.32);
      tb.scale.set(0.04, 0.04, 0.04);
      mesh(tasselGeo, gold, wLounge.g, tx, 0.98, 0.32);
    }
  }

  // =====================================================================
  // FIREPLACE (west wall, z = -18)
  // =====================================================================
  const flameTex = makeFlame();
  const flameMat = own(new THREE.SpriteMaterial({ map: flameTex, transparent: true, opacity: 0.95, blending: THREE.AdditiveBlending, depthWrite: false, fog: false }));
  const flameSprites: THREE.Sprite[] = [];
  const flameBaseU: number[] = [];
  const flamePhase: number[] = [];
  const candleFlames: THREE.Sprite[] = [];
  const candlePhase: number[] = [];
  let fireLight: THREE.PointLight | null = null;
  {
    const w = wWest;
    const wm = w.wm;
    // chimney breast (walnut) with gold fillets
    ib('walnut', wm, 0, 3.125, 0.15, 2.5, 3.45, 0.3);
    ib('gold', wm, -1.23, 3.125, 0.32, 0.05, 3.4, 0.04);
    ib('gold', wm, 1.23, 3.125, 0.32, 0.05, 3.4, 0.04);
    ib('gold', wm, 0, 4.82, 0.32, 2.5, 0.05, 0.04);
    // mirror
    const fmTex = makeMirror(512, 640);
    mirrorFrame(w, 0, 1.7, 1.75, 4.1, litMat(fmTex, 0.12, 0.7, 0.4), 0.14, true, 0.3);
    // marble surround
    for (const s of [-1, 1]) {
      ib('white', wm, s * 0.9, 0.65, 0.25, 0.5, 1.3, 0.5);
      ib('black', wm, s * 0.9, 0.65, 0.505, 0.3, 1.1, 0.01);
      ib('gold', wm, s * 0.665, 0.55, 0.51, 0.03, 1.0, 0.02);
      ib('ebony', wm, s * 0.64, 0.56, 0.25, 0.02, 1.0, 0.5);
    }
    ib('white', wm, 0, 1.175, 0.25, 2.3, 0.25, 0.5);
    ib('black', wm, 0, 1.175, 0.505, 1.9, 0.15, 0.01);
    ib('gold', wm, 0, 1.065, 0.51, 1.36, 0.03, 0.02);
    ib('ebony', wm, 0, 1.04, 0.25, 1.3, 0.02, 0.5);
    ib('white', wm, 0, 1.35, 0.3, 2.7, 0.1, 0.6);
    ib('gold', wm, 0, 1.285, 0.58, 2.6, 0.03, 0.04);
    ib('black', wm, 0, 0.03, 0.43, 2.3, 0.06, 0.86);
    ib('gold', wm, 0, 0.035, 0.865, 2.3, 0.04, 0.012);
    ib('black', wm, 0, 0.07, 0.25, 1.3, 0.02, 0.5);
    // firebox back (soot, glowing) and ember glow
    const sootMat = kit.std('#1a0d08', 0.9, 0);
    sootMat.emissive.set('#4a1604');
    sootMat.emissiveIntensity = 0.9;
    mesh(own(new THREE.PlaneGeometry(1.3, 1.02)), sootMat, w.g, 0, 0.55, 0.02);
    const logMat = kit.std('#2a1408', 0.9, 0);
    logMat.emissive.set('#a63a0a');
    logMat.emissiveIntensity = 0.8;
    const logGeo = own(new THREE.CylinderGeometry(0.06, 0.06, 0.9, 8));
    logGeo.rotateZ(PI / 2);
    mesh(logGeo, logMat, w.g, 0, 0.15, 0.2);
    mesh(logGeo, logMat, w.g, 0, 0.15, 0.36).rotation.y = 0.15;
    const lg3 = mesh(logGeo, logMat, w.g, 0, 0.27, 0.28);
    lg3.rotation.y = -0.2;
    lg3.scale.set(0.8, 1, 1);
    const emberSp = new THREE.Sprite(glowSpriteMat('#ff7a28', 0.9));
    emberSp.position.set(0, 0.3, 0.3);
    emberSp.scale.set(1.5, 0.9, 1);
    w.g.add(emberSp);
    // flames
    const fu: number[] = [-0.38, -0.18, 0.02, 0.22, 0.4];
    fu.forEach((u: number, i: number) => {
      const sp = new THREE.Sprite(flameMat);
      sp.position.set(u, 0.45, 0.26 + (i % 2) * 0.06);
      sp.scale.set(0.34, 0.6, 1);
      w.g.add(sp);
      flameSprites.push(sp);
      flameBaseU.push(u);
      flamePhase.push(i * 1.9);
    });
    // candelabra on the mantel
    const prof: THREE.Vector2[] = [
      new THREE.Vector2(0.001, 0), new THREE.Vector2(0.07, 0), new THREE.Vector2(0.07, 0.025), new THREE.Vector2(0.04, 0.045),
      new THREE.Vector2(0.025, 0.09), new THREE.Vector2(0.035, 0.15), new THREE.Vector2(0.02, 0.2), new THREE.Vector2(0.02, 0.27),
      new THREE.Vector2(0.001, 0.29),
    ];
    const baluster = own(new THREE.LatheGeometry(prof, 14));
    const candleGeo = own(new THREE.CylinderGeometry(0.014, 0.014, 0.12, 8));
    const candleMat = kit.std('#f2e8cf', 0.6, 0);
    candleMat.emissive.set('#8a7a50');
    candleMat.emissiveIntensity = 0.6;
    const candleGlow = glowSpriteMat('#ffb868', 0.65);
    for (const s of [-1, 1]) {
      const uc = s * 0.95, y0 = 1.4;
      mesh(baluster, gold, w.g, uc, y0, 0.3);
      ib('gold', wm, uc, y0 + 0.26, 0.3, 0.38, 0.02, 0.02);
      for (const o of [-0.18, 0, 0.18]) {
        ib('gold', wm, uc + o, y0 + 0.3, 0.3, 0.05, 0.03, 0.05);
        mesh(candleGeo, candleMat, w.g, uc + o, y0 + 0.375, 0.3);
        const fl = new THREE.Sprite(flameMat);
        fl.position.set(uc + o, y0 + 0.485, 0.3);
        fl.scale.set(0.07, 0.13, 1);
        w.g.add(fl);
        candleFlames.push(fl);
        candlePhase.push(rnd() * TAU);
        const gs = new THREE.Sprite(candleGlow);
        gs.position.set(uc + o, y0 + 0.5, 0.3);
        gs.scale.set(0.3, 0.3, 1);
        w.g.add(gs);
      }
    }
    kit.addCollider(MINX + 0.45, CZ, 0.45, 1.35);
    const fl = new THREE.PointLight('#ffa45a', 11, 10, 2);
    fl.position.set(MINX + 0.8, 1.1, CZ);
    fl.castShadow = false;
    fl.userData['lounge'] = true;
    root.add(fl);
    fireLight = fl;
  }
  kit.onUpdate((_dt: number, time: number) => {
    for (let i = 0; i < flameSprites.length; i++) {
      const p = flamePhase[i];
      const sy = 0.55 + 0.14 * Math.sin(time * 9 + p) + 0.07 * Math.sin(time * 17.3 + p * 2.1);
      const sx = 0.34 + 0.05 * Math.sin(time * 7.7 + p * 1.3);
      flameSprites[i].scale.set(sx, sy, 1);
      flameSprites[i].position.set(flameBaseU[i] + 0.03 * Math.sin(time * 5 + p), 0.12 + sy * 0.5, flameSprites[i].position.z);
    }
    for (let i = 0; i < candleFlames.length; i++) {
      const p = candlePhase[i];
      const sy = 0.13 + 0.025 * Math.sin(time * 11 + p) + 0.012 * Math.sin(time * 23 + p * 3);
      candleFlames[i].scale.set(0.07, sy, 1);
    }
    const fire = 0.5 + 0.5 * Math.sin(time * 13.1) * Math.sin(time * 7.3 + 1.3);
    const fl = fireLight;
    if (fl) fl.intensity = 10 + 2.5 * fire + 0.8 * Math.sin(time * 31);
    const fp = firePoolMat;
    if (fp) fp.opacity = 0.26 + 0.1 * fire;
  });

  // =====================================================================
  // CEILING: coffers, dome, cove glow, downlights
  // =====================================================================
  const DOME_R = 4.2;
  const DOME_RISE = 1.4;
  const CELL_X = (MAXX - MINX) / 7;
  const CELL_Z = (FZ - BZ) / 7;
  {
    const shape = new THREE.Shape();
    shape.moveTo(MINX, BZ);
    shape.lineTo(MAXX, BZ);
    shape.lineTo(MAXX, FZ);
    shape.lineTo(MINX, FZ);
    shape.closePath();
    const hole = new THREE.Path();
    hole.absarc(CX, CZ, DOME_R, 0, TAU, true);
    shape.holes.push(hole);
    const cg = own(new THREE.ShapeGeometry(shape, 64));
    cg.rotateX(PI / 2);
    cg.translate(0, H, 0);
    const cpos = cg.getAttribute('position') as THREE.BufferAttribute;
    const cuv = cg.getAttribute('uv') as THREE.BufferAttribute;
    for (let i = 0; i < cpos.count; i++) cuv.setXY(i, (cpos.getX(i) - MINX) / CELL_X, (cpos.getZ(i) - BZ) / CELL_Z);
    cuv.needsUpdate = true;
    const cmat = litMat(makeCoffer(), 0.7, 0.05, 0.6);
    cmat.side = THREE.DoubleSide;
    mesh(cg, cmat, root, 0, 0, 0);

    // coffer beams (clipped around the dome) + rosettes at crossings
    const RC = DOME_R + 0.5;
    const seg = (x0: number, z0: number, x1: number, z1: number): void => {
      const lx = Math.abs(x1 - x0), lz = Math.abs(z1 - z0);
      if (lx + lz < 0.05) return;
      const mx = (x0 + x1) / 2, mz = (z0 + z1) / 2;
      ib('walnut', null, mx, H - 0.05, mz, lx > lz ? lx : 0.24, 0.1, lx > lz ? 0.24 : lz);
      ib('gold', null, mx, H - 0.108, mz, lx > lz ? lx : 0.1, 0.03, lx > lz ? 0.1 : lz);
    };
    for (let i = 1; i <= 6; i++) {
      const x = MINX + i * CELL_X;
      const dx = Math.abs(x - CX);
      if (dx < RC) {
        const d2 = Math.sqrt(RC * RC - dx * dx);
        seg(x, BZ, x, CZ - d2);
        seg(x, CZ + d2, x, FZ);
      } else seg(x, BZ, x, FZ);
    }
    for (let j = 1; j <= 6; j++) {
      const z = BZ + j * CELL_Z;
      const dz = Math.abs(z - CZ);
      if (dz < RC) {
        const d2 = Math.sqrt(RC * RC - dz * dz);
        seg(MINX, z, CX - d2, z);
        seg(CX + d2, z, MAXX, z);
      } else seg(MINX, z, MAXX, z);
    }
    for (let i = 1; i <= 6; i++) for (let j = 1; j <= 6; j++) {
      const x = MINX + i * CELL_X, z = BZ + j * CELL_Z;
      if (Math.hypot(x - CX, z - CZ) < RC + 0.15) continue;
      ib('gold', null, x, H - 0.13, z, 0.2, 0.04, 0.2);
    }

    // dome (spherical cap rising above the ceiling plane, seen from inside)
    const rs = (DOME_R * DOME_R + DOME_RISE * DOME_RISE) / (2 * DOME_RISE);
    const thetaMax = Math.asin(DOME_R / rs);
    const dg = own(new THREE.SphereGeometry(rs, 72, 18, 0, TAU, 0, thetaMax));
    const dpos = dg.getAttribute('position') as THREE.BufferAttribute;
    const duv = dg.getAttribute('uv') as THREE.BufferAttribute;
    for (let i = 0; i < dpos.count; i++) duv.setXY(i, 0.5 + dpos.getX(i) / (2 * DOME_R), 0.5 - dpos.getZ(i) / (2 * DOME_R));
    duv.needsUpdate = true;
    const dmat = litMat(makeFresco(), 0.7, 0, 0.7);
    dmat.side = THREE.BackSide;
    mesh(dg, dmat, root, CX, H + DOME_RISE - rs, CZ);

    // annulus helper (faces down), UV is planar around the centre
    const annulus = (rIn: number, rOut: number): THREE.BufferGeometry => {
      const sh = new THREE.Shape();
      sh.absarc(0, 0, rOut, 0, TAU, false);
      const hl = new THREE.Path();
      hl.absarc(0, 0, rIn, 0, TAU, true);
      sh.holes.push(hl);
      const g2 = own(new THREE.ShapeGeometry(sh, 96));
      g2.rotateX(PI / 2);
      const p2 = g2.getAttribute('position') as THREE.BufferAttribute;
      const u2 = g2.getAttribute('uv') as THREE.BufferAttribute;
      for (let i = 0; i < p2.count; i++) u2.setXY(i, 0.5 + p2.getX(i) / (2 * rOut), 0.5 + p2.getZ(i) / (2 * rOut));
      u2.needsUpdate = true;
      return g2;
    };
    // mouldings around the dome
    const ringMesh = (r: number, tube: number, y: number, mat: THREE.Material): void => {
      const tg = own(new THREE.TorusGeometry(r, tube, 8, 120));
      tg.rotateX(PI / 2);
      mesh(tg, mat, root, CX, y, CZ);
    };
    ringMesh(DOME_R, 0.07, H - 0.01, gold);
    ringMesh(DOME_R + 0.22, 0.05, H - 0.04, gold);
    ringMesh(DOME_R + 0.5, 0.06, H - 0.07, gold);
    const wnMat = kit.std('#3a2013', 0.42, 0.05);
    wnMat.emissive.set('#1c0d06');
    wnMat.emissiveIntensity = 0.6;
    mesh(annulus(DOME_R + 0.05, DOME_R + 0.5), wnMat, root, CX, H - 0.03, CZ);
    const ledMat = basic({ color: '#ffd9a0' });
    ringMesh(DOME_R + 0.12, 0.025, H - 0.05, ledMat);
    // hidden cove glow (additive annulus, soft ring of light on the ceiling)
    const [cvC, cvG] = kit.canvas(512, 512);
    const cvGr = cvG.createRadialGradient(256, 256, 0, 256, 256, 256);
    cvGr.addColorStop(0, 'rgba(255,255,255,0)');
    cvGr.addColorStop(0.77, 'rgba(255,255,255,0)');
    cvGr.addColorStop(0.81, 'rgba(255,255,255,0.95)');
    cvGr.addColorStop(0.9, 'rgba(255,255,255,0.3)');
    cvGr.addColorStop(1, 'rgba(255,255,255,0)');
    cvG.fillStyle = cvGr;
    cvG.fillRect(0, 0, 512, 512);
    const coveMat = decalMat(addMat(kit.texture(cvC, 1, 1), '#ffc880', 0.6), -2);
    const cove = mesh(annulus(DOME_R + 0.5, 5.4), coveMat, root, CX, H - 0.09, CZ);
    cove.renderOrder = 2;
  }

  // recessed downlights (instanced emissive discs, glow planes)
  {
    const dl: THREE.Matrix4[] = [];
    const gl: THREE.Matrix4[] = [];
    for (let i = 0; i < 7; i++) for (let j = 0; j < 7; j++) {
      const x = MINX + (i + 0.5) * CELL_X, z = BZ + (j + 0.5) * CELL_Z;
      if (Math.hypot(x - CX, z - CZ) < DOME_R + 0.9) continue;
      dl.push(new THREE.Matrix4().makeTranslation(x, H - 0.012, z));
      gl.push(new THREE.Matrix4().makeTranslation(x, H - 0.1, z));
    }
    const discGeo = own(new THREE.CylinderGeometry(0.11, 0.11, 0.02, 16));
    const bezelGeo = own(new THREE.CylinderGeometry(0.16, 0.16, 0.012, 16));
    const glowGeo = own(new THREE.PlaneGeometry(1.3, 1.3));
    glowGeo.rotateX(PI / 2);
    const discMat = basic({ color: '#ffe6b8' });
    const mkInst = (geo: THREE.BufferGeometry, mat: THREE.Material, list: THREE.Matrix4[], order: number): void => {
      const im = new THREE.InstancedMesh(geo, mat, list.length);
      for (let i = 0; i < list.length; i++) im.setMatrixAt(i, list[i]);
      im.instanceMatrix.needsUpdate = true;
      im.castShadow = false;
      im.receiveShadow = false;
      im.frustumCulled = false;
      im.renderOrder = order;
      root.add(im);
    };
    mkInst(bezelGeo, gold, dl, 0);
    mkInst(discGeo, discMat, dl, 0);
    mkInst(glowGeo, decalMat(addMat(glowTex, '#ffb870', 0.5), -2), gl, 2);
  }

  // =====================================================================
  // LIGHTS (3 point lights in total: fire light above, table, entrance)
  // =====================================================================
  {
    const defs: Array<{ x: number; y: number; z: number; col: string; i: number; d: number }> = [
      { x: CX, y: 4.2, z: CZ, col: '#ffb870', i: 14, d: 12 },
      { x: CX, y: 3.8, z: -13.2, col: '#ffcf9a', i: 10, d: 10 },
    ];
    defs.forEach((d: { x: number; y: number; z: number; col: string; i: number; d: number }) => {
      const l = new THREE.PointLight(d.col, d.i, d.d, 2);
      l.position.set(d.x, d.y, d.z);
      l.castShadow = false;
      l.userData['lounge'] = true;
      root.add(l);
    });
  }

  // =====================================================================
  // FLUSH instanced trim
  // =====================================================================
  {
    const unit = unitBox;
    const mats: Record<Kind, THREE.Material> = { gold, walnut, ebony, white: whiteMat, black: blackMat };
    (Object.keys(boxLists) as Kind[]).forEach((k: Kind) => {
      const list = boxLists[k];
      if (!list.length) return;
      const im = new THREE.InstancedMesh(unit, mats[k], list.length);
      for (let i = 0; i < list.length; i++) im.setMatrixAt(i, list[i]);
      im.instanceMatrix.needsUpdate = true;
      im.castShadow = false;
      im.receiveShadow = false;
      im.frustumCulled = false;
      root.add(im);
    });
    const brass = kit.std('#d4aa4a', 0.25, 0.85);
    brass.emissive.set('#6a4e14');
    brass.emissiveIntensity = 0.7;
    const addInst = (geo: THREE.BufferGeometry, mat: THREE.Material, list: THREE.Matrix4[]): void => {
      if (!list.length) return;
      const im = new THREE.InstancedMesh(geo, mat, list.length);
      for (let i = 0; i < list.length; i++) im.setMatrixAt(i, list[i]);
      im.instanceMatrix.needsUpdate = true;
      im.castShadow = false;
      im.receiveShadow = false;
      im.frustumCulled = false;
      root.add(im);
    };
    addInst(unitSphere, brass, nailList);
    addInst(unitSphere, basic({ color: '#ffe2b0' }), bulbList);
  }
};
