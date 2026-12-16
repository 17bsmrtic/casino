/**
 * VIP lounge SHELL: floor, walls, doorway, east windows + skyline, coffered ceiling, cove lighting,
 * columns, the (only) general lights, light pools, dust motes. Everything procedural.
 */
import * as THREE from 'three';
import { LOUNGE, LoungeBuilder, LoungeKit, SALON } from './lounge-types';

export const buildLoungeShell: LoungeBuilder = (kit: LoungeKit) => {
  const { W, D, H, doorX, doorW, doorH } = LOUNGE;
  const root = kit.root;
  const own = kit.own;
  const PI = Math.PI;
  const TAU = Math.PI * 2;

  // ---------- small helpers ----------
  let seed = 987654321;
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

  // ---------- shared materials ----------
  const gold = kit.std('#d9b04a', 0.3, 0.65);
  gold.emissive.set('#5a4210');
  gold.emissiveIntensity = 0.7;
  const walnut = kit.std('#3d2316', 0.45, 0.05);
  walnut.emissive.set('#1c0d06');
  walnut.emissiveIntensity = 0.6;
  const ebony = kit.std('#1a1112', 0.3, 0.1);
  ebony.emissive.set('#0d0708');
  ebony.emissiveIntensity = 0.6;
  const ivory = kit.std('#e6dfd0', 0.25, 0.05);
  ivory.emissive.set('#4a4438');
  ivory.emissiveIntensity = 0.5;
  const goldDS = kit.std('#d9b04a', 0.3, 0.65);
  goldDS.emissive.set('#5a4210');
  goldDS.emissiveIntensity = 0.7;
  goldDS.side = THREE.DoubleSide;
  const walnutDS = kit.std('#3d2316', 0.5, 0.05);
  walnutDS.emissive.set('#1c0d06');
  walnutDS.emissiveIntensity = 0.6;
  walnutDS.side = THREE.DoubleSide;

  // ---------- instanced box collector (trim, beams, rails...) ----------
  type Kind = 'gold' | 'walnut' | 'ebony' | 'ivory';
  const boxLists: Record<Kind, THREE.Matrix4[]> = { gold: [], walnut: [], ebony: [], ivory: [] };
  const IDQ = new THREE.Quaternion();
  /** Add a box (centre x,y,z, size sx,sy,sz) in wall-local space (wm) or world/root space (wm = null). */
  const ib = (kind: Kind, wm: THREE.Matrix4 | null, x: number, y: number, z: number, sx: number, sy: number, sz: number): void => {
    const m = new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), IDQ, new THREE.Vector3(sx, sy, sz));
    if (wm) m.premultiply(wm);
    boxLists[kind].push(m);
  };
  const flushBoxes = (): void => {
    const unit = own(new THREE.BoxGeometry(1, 1, 1));
    const mats: Record<Kind, THREE.Material> = { gold, walnut, ebony, ivory };
    (Object.keys(boxLists) as Kind[]).forEach((k) => {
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
  };

  // ---------- radial / linear gradient canvases ----------
  const radialTex = (stops: Array<[number, string]>, size = 128): THREE.CanvasTexture => {
    const [c, g] = kit.canvas(size, size);
    const gr = g.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
    stops.forEach((s) => gr.addColorStop(s[0], s[1]));
    g.fillStyle = gr;
    g.fillRect(0, 0, size, size);
    const t = kit.texture(c, 1, 1);
    return t;
  };
  // vertical gradient: bright at the bottom (v = 0), transparent at the top
  const glowStripTex = (): THREE.CanvasTexture => {
    const [c, g] = kit.canvas(16, 128);
    const gr = g.createLinearGradient(0, 128, 0, 0);
    gr.addColorStop(0, 'rgba(255,255,255,1)');
    gr.addColorStop(0.18, 'rgba(255,255,255,0.45)');
    gr.addColorStop(0.5, 'rgba(255,255,255,0.12)');
    gr.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = gr;
    g.fillRect(0, 0, 16, 128);
    return kit.texture(c, 1, 1);
  };

  // ---------- TEXTURE: black marble with white/gold veins (tile = 4 m) ----------
  const makeMarble = (): THREE.CanvasTexture => {
    const S = 1024;
    const [c, g] = kit.canvas(S, S);
    g.fillStyle = '#0a0810';
    g.fillRect(0, 0, S, S);
    for (let i = 0; i < 26; i++) {
      const cx = rnd() * S, cy = rnd() * S, r = rr(80, 260);
      for (const ox of [-S, 0, S]) for (const oy of [-S, 0, S]) {
        const gr = g.createRadialGradient(cx + ox, cy + oy, 0, cx + ox, cy + oy, r);
        gr.addColorStop(0, 'rgba(70,56,90,0.16)');
        gr.addColorStop(1, 'rgba(70,56,90,0)');
        g.fillStyle = gr;
        g.fillRect(cx + ox - r, cy + oy - r, r * 2, r * 2);
      }
    }
    const vein = (x0: number, y0: number, ang: number, len: number, w: number, col: string, alpha: number, branch: number): void => {
      const pts: number[] = [x0, y0];
      let x = x0, y = y0, a = ang;
      for (let s = 0; s < len; s++) {
        a += rr(-0.22, 0.22);
        x += Math.cos(a) * 7;
        y += Math.sin(a) * 7;
        pts.push(x, y);
        if (branch > 0 && rnd() < 0.035) vein(x, y, a + rr(-1.1, 1.1), rr(12, 45), w * 0.5, col, alpha * 0.8, branch - 1);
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
    for (let i = 0; i < 9; i++) vein(rnd() * S, rnd() * S, rr(0, TAU), rr(60, 130), rr(1.5, 3.2), '#ece6f2', rr(0.35, 0.6), 3);
    for (let i = 0; i < 7; i++) vein(rnd() * S, rnd() * S, rr(0, TAU), rr(50, 110), rr(1.2, 2.6), '#d4aa4a', rr(0.45, 0.75), 3);
    for (let i = 0; i < 14; i++) vein(rnd() * S, rnd() * S, rr(0, TAU), rr(20, 50), 0.8, '#bfb8cc', 0.3, 1);
    return tex(c, W / 4, D / 4);
  };

  // ---------- TEXTURE: velvet damask / tufted diamonds (repeat = 1.2 m) ----------
  const makeVelvet = (): THREE.CanvasTexture => {
    const S = 512;
    const [c, g] = kit.canvas(S, S);
    g.fillStyle = '#3f1560';
    g.fillRect(0, 0, S, S);
    // pillowy tufted diamonds (centres at odd parity grid points)
    for (let i = 0; i <= 4; i++) for (let j = 0; j <= 4; j++) {
      if ((i + j) % 2 !== 1) continue;
      const x = i * 128, y = j * 128;
      const gr = g.createRadialGradient(x, y, 0, x, y, 130);
      gr.addColorStop(0, 'rgba(120,56,170,0.38)');
      gr.addColorStop(0.6, 'rgba(90,36,130,0.14)');
      gr.addColorStop(1, 'rgba(40,10,60,0)');
      g.fillStyle = gr;
      g.fillRect(x - 130, y - 130, 260, 260);
    }
    // damask flourish inside each diamond
    g.save();
    for (let i = 0; i <= 4; i++) for (let j = 0; j <= 4; j++) {
      if ((i + j) % 2 !== 1) continue;
      g.save();
      g.translate(i * 128, j * 128);
      g.fillStyle = 'rgba(150,80,200,0.22)';
      g.strokeStyle = 'rgba(190,130,230,0.22)';
      g.lineWidth = 1.5;
      for (let k = 0; k < 4; k++) {
        g.rotate(PI / 2);
        g.beginPath();
        g.moveTo(0, 0);
        g.bezierCurveTo(14, -10, 30, -34, 6, -52);
        g.bezierCurveTo(-4, -36, -10, -18, 0, 0);
        g.fill();
        g.stroke();
      }
      g.beginPath();
      g.arc(0, 0, 5, 0, TAU);
      g.fill();
      g.restore();
    }
    g.restore();
    // tufting seams (diagonals)
    g.strokeStyle = 'rgba(20,4,34,0.7)';
    g.lineWidth = 2.5;
    for (let k = -4; k <= 4; k++) {
      g.beginPath(); g.moveTo(k * 256, 0); g.lineTo(k * 256 + 512, 512); g.stroke();
      g.beginPath(); g.moveTo(k * 256, 512); g.lineTo(k * 256 + 512, 0); g.stroke();
    }
    g.strokeStyle = 'rgba(160,100,210,0.16)';
    g.lineWidth = 1;
    for (let k = -4; k <= 4; k++) {
      g.beginPath(); g.moveTo(k * 256 + 3, 0); g.lineTo(k * 256 + 515, 512); g.stroke();
      g.beginPath(); g.moveTo(k * 256 + 3, 512); g.lineTo(k * 256 + 515, 0); g.stroke();
    }
    // buttons
    for (let i = 0; i <= 4; i++) for (let j = 0; j <= 4; j++) {
      if ((i + j) % 2 !== 0) continue;
      const x = i * 128, y = j * 128;
      g.fillStyle = '#1a0628';
      g.beginPath(); g.arc(x, y, 8, 0, TAU); g.fill();
      g.fillStyle = '#b8903a';
      g.beginPath(); g.arc(x - 1, y - 1, 4.5, 0, TAU); g.fill();
    }
    // velvet pile noise
    for (let i = 0; i < 9000; i++) {
      g.fillStyle = rnd() < 0.5 ? 'rgba(10,0,20,0.08)' : 'rgba(200,150,255,0.05)';
      g.fillRect(rnd() * S, rnd() * S, 2, 2);
    }
    return tex(c, 1 / 1.2, 1 / 1.2); // wall shape UVs are in metres
  };

  // ---------- TEXTURE: ceiling coffer cell (one cell = 3.5 x 3.667 m) ----------
  const makeCoffer = (): THREE.CanvasTexture => {
    const S = 512, SH = 640;
    const [c, g] = kit.canvas(S, SH);
    g.fillStyle = '#12061d';
    g.fillRect(0, 0, S, SH);
    const gr = g.createRadialGradient(S / 2, SH / 2, 10, S / 2, SH / 2, SH * 0.6);
    gr.addColorStop(0, 'rgba(70,26,100,0.55)');
    gr.addColorStop(1, 'rgba(18,6,29,0)');
    g.fillStyle = gr;
    g.fillRect(0, 0, S, SH);
    g.strokeStyle = '#d2a840';
    g.lineWidth = 6;
    g.strokeRect(62, 62, S - 124, SH - 124);
    g.lineWidth = 2;
    g.strokeRect(78, 78, S - 156, SH - 156);
    g.strokeRect(54, 54, S - 108, SH - 108);
    g.fillStyle = '#d2a840';
    for (const [x, y] of [[70, 70], [S - 70, 70], [70, SH - 70], [S - 70, SH - 70]]) {
      g.beginPath(); g.arc(x, y, 9, 0, TAU); g.fill();
    }
    g.save();
    g.translate(S / 2, SH / 2);
    g.strokeStyle = 'rgba(190,150,60,0.55)';
    g.fillStyle = 'rgba(150,110,40,0.3)';
    g.lineWidth = 2;
    for (let k = 0; k < 12; k++) {
      g.rotate(TAU / 12);
      g.beginPath();
      g.moveTo(0, -26);
      g.bezierCurveTo(26, -60, 20, -110, 0, -128);
      g.bezierCurveTo(-20, -110, -26, -60, 0, -26);
      g.fill();
      g.stroke();
    }
    g.beginPath(); g.arc(0, 0, 18, 0, TAU); g.stroke();
    g.beginPath(); g.arc(0, 0, 150, 0, TAU); g.stroke();
    g.restore();
    return tex(c, 8, 5);
  };

  // =====================================================================
  // FLOOR
  // =====================================================================
  const marbleTex = makeMarble();
  const floorMat = kit.std('#ffffff', 0.16, 0.05);
  floorMat.map = marbleTex;
  floorMat.emissive.set('#ffffff');
  floorMat.emissiveMap = marbleTex;
  floorMat.emissiveIntensity = 0.1;
  const floor = mesh(own(new THREE.PlaneGeometry(W, D)), floorMat, root);
  floor.rotation.x = -PI / 2;

  // gold inlay border (0.6 m in from the walls) : a broad band and a fine line
  {
    const ix = W / 2 - 0.6, iz = D / 2 - 0.6;
    const bands: Array<[number, number]> = [[0, 0.07], [0.2, 0.025]];
    bands.forEach((b) => {
      const ex = ix - b[0], ez = iz - b[0], t = b[1];
      ib('gold', null, 0, 0.006, ez, ex * 2 + t, 0.012, t);
      ib('gold', null, 0, 0.006, -ez, ex * 2 + t, 0.012, t);
      ib('gold', null, ex, 0.006, 0, t, 0.012, ez * 2 - t);
      ib('gold', null, -ex, 0.006, 0, t, 0.012, ez * 2 - t);
    });
  }

  // central medallion / compass rose (canvas painted, transparent)
  {
    const S = 1024, C = S / 2;
    const [c, g] = kit.canvas(S, S);
    g.lineJoin = 'round';
    const ring = (r: number, w: number, col: string): void => {
      g.strokeStyle = col; g.lineWidth = w; g.beginPath(); g.arc(C, C, r, 0, TAU); g.stroke();
    };
    ring(500, 10, '#d9b04a');
    ring(478, 3, '#d9b04a');
    ring(340, 8, '#d9b04a');
    ring(318, 3, '#b8903a');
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
    star(16, 470, 190, 'rgba(12,8,18,0.92)', '#d9b04a', 5, -PI / 2);
    star(8, 470, 150, 'rgba(217,176,74,0.9)', '#8a6a22', 3, -PI / 2);
    star(8, 300, 120, 'rgba(12,8,18,0.95)', '#d9b04a', 4, -PI / 2 + PI / 8);
    // small beads between the rings
    g.fillStyle = '#d9b04a';
    for (let i = 0; i < 48; i++) {
      const a = (i / 48) * TAU;
      g.beginPath(); g.arc(C + Math.cos(a) * 329, C + Math.sin(a) * 329, 5, 0, TAU); g.fill();
    }
    ring(90, 6, '#d9b04a');
    g.fillStyle = '#d9b04a';
    g.beginPath(); g.arc(C, C, 38, 0, TAU); g.fill();
    g.fillStyle = '#12091c';
    g.beginPath(); g.arc(C, C, 22, 0, TAU); g.fill();
    const mt = kit.texture(c, 1, 1);
    const mm = kit.std('#ffffff', 0.32, 0.4);
    mm.map = mt;
    mm.emissive.set('#8a6a22');
    mm.emissiveMap = mt;
    mm.emissiveIntensity = 0.45;
    mm.transparent = true;
    mm.depthWrite = false;
    mm.polygonOffset = true;
    mm.polygonOffsetFactor = -2;
    mm.polygonOffsetUnits = -2;
    const med = mesh(own(new THREE.PlaneGeometry(7, 7)), mm, root, 0, 0.009, 0);
    med.rotation.x = -PI / 2;
  }

  // purple runner carpet with gold borders: doorway (z = D/2) straight back to z = -3
  {
    const cw = 252, ch = 400;
    const [c, g] = kit.canvas(cw, ch);
    g.fillStyle = '#3a0e57';
    g.fillRect(0, 0, cw, ch);
    for (let i = 0; i < 6000; i++) {
      g.fillStyle = rnd() < 0.5 ? 'rgba(10,0,20,0.1)' : 'rgba(200,150,255,0.06)';
      g.fillRect(rnd() * cw, rnd() * ch, 2, 2);
    }
    g.fillStyle = '#4a1670';
    g.fillRect(34, 0, cw - 68, ch);
    g.fillStyle = '#c9a23e';
    g.fillRect(8, 0, 16, ch);
    g.fillRect(cw - 24, 0, 16, ch);
    g.fillRect(30, 0, 3, ch);
    g.fillRect(cw - 33, 0, 3, ch);
    g.strokeStyle = '#d9b04a';
    g.lineWidth = 3;
    const dia = (cy: number, rx: number, ry: number): void => {
      g.beginPath();
      g.moveTo(cw / 2, cy - ry); g.lineTo(cw / 2 + rx, cy); g.lineTo(cw / 2, cy + ry); g.lineTo(cw / 2 - rx, cy);
      g.closePath(); g.stroke();
    };
    for (const cy of [0, 200, 400]) {
      dia(cy, 78, 98);
      dia(cy, 56, 70);
      g.fillStyle = '#d9b04a';
      g.beginPath(); g.arc(cw / 2, cy, 9, 0, TAU); g.fill();
    }
    for (const cy of [100, 300]) {
      g.fillStyle = 'rgba(217,176,74,0.7)';
      for (let k = 0; k < 4; k++) {
        g.save(); g.translate(cw / 2, cy); g.rotate((k * PI) / 2);
        g.beginPath(); g.moveTo(0, -4); g.quadraticCurveTo(10, -18, 0, -32); g.quadraticCurveTo(-10, -18, 0, -4); g.fill();
        g.restore();
      }
    }
    const rt = tex(c, 1, 4);
    const rm = kit.std('#ffffff', 0.95, 0);
    rm.map = rt;
    rm.emissive.set('#ffffff');
    rm.emissiveMap = rt;
    rm.emissiveIntensity = 0.3;
    rm.polygonOffset = true;
    rm.polygonOffsetFactor = -3;
    rm.polygonOffsetUnits = -3;
    const run = mesh(own(new THREE.PlaneGeometry(2.2, 14)), rm, root, doorX, 0.014, D / 2 - 7);
    run.rotation.x = -PI / 2;
    ib('gold', null, doorX, 0.016, -3.0, 2.2, 0.012, 0.05);
  }

  // =====================================================================
  // WALLS
  // =====================================================================
  const velvetTex = makeVelvet();
  const velvetMat = kit.std('#ffffff', 0.88, 0);
  velvetMat.map = velvetTex;
  velvetMat.emissive.set('#ffffff');
  velvetMat.emissiveMap = velvetTex;
  velvetMat.emissiveIntensity = 0.28;

  const glowTex = glowStripTex();
  const mkGlow = (col: string, op: number): THREE.MeshBasicMaterial =>
    basic({ map: glowTex, color: col, transparent: true, opacity: op, blending: THREE.AdditiveBlending, depthWrite: false, fog: false });
  const glowAmber = mkGlow('#ffa24a', 0.55);
  const glowViolet = mkGlow('#b866ff', 0.55);
  const ledAmber = basic({ color: '#ffc477' });
  const ledViolet = basic({ color: '#d88aff' });
  const unitBox = own(new THREE.BoxGeometry(1, 1, 1));

  // tied-back / hanging drape geometry (local: outer edge at x = 0, floor at y = 0)
  const makeDrape = (w: number, h: number, tied: boolean, dir: number, folds: number): THREE.BufferGeometry => {
    const sx = 18, sy = 28;
    const geo = own(new THREE.PlaneGeometry(1, 1, sx, sy));
    const pos = geo.getAttribute('position') as THREE.BufferAttribute;
    for (let iy = 0; iy <= sy; iy++) {
      for (let ix = 0; ix <= sx; ix++) {
        const u = ix / sx, v = iy / sy;
        const y = h * (1 - v);
        const q = (y - 1.25) / 0.6;
        const pinch = tied ? 1 - 0.62 * Math.exp(-q * q) : 1;
        const amp = 0.04 + 0.05 * (1 - pinch) + 0.02 * v;
        const x = dir * u * w * pinch;
        const z = amp * Math.sin(u * folds * TAU + v * 0.8);
        pos.setXYZ(iy * (sx + 1) + ix, x, y, z);
      }
    }
    pos.needsUpdate = true;
    geo.computeVertexNormals();
    return geo;
  };
  const drapeMat = kit.std('#5b1a84', 0.85, 0);
  drapeMat.emissive.set('#2a0a40');
  drapeMat.emissiveIntensity = 0.55;
  drapeMat.side = THREE.DoubleSide;
  const curtainMat = kit.std('#5a1544', 0.85, 0);
  curtainMat.emissive.set('#2a0820');
  curtainMat.emissiveIntensity = 0.55;
  curtainMat.side = THREE.DoubleSide;

  interface WallOpts { door?: number; windows?: number[]; doorWidth?: number; doorHeight?: number; }
  const buildWall = (name: string, L: number, theta: number, px: number, pz: number, glowMat: THREE.MeshBasicMaterial, ledMat: THREE.MeshBasicMaterial, o: WallOpts): { g: THREE.Group; wm: THREE.Matrix4 } => {
    const g = new THREE.Group();
    g.name = name;
    g.position.set(px, 0, pz);
    g.rotation.y = theta;
    root.add(g);
    g.updateMatrix();
    const wm = g.matrix.clone();
    const hl = L / 2;
    const WR = 1.0, SILL = 0.3, SPRING = 3.6;

    // velvet wall surface as a shape with the openings cut out (UV = metres)
    const sh = new THREE.Shape();
    sh.moveTo(-hl, 0);
    const openings: Array<[number, number]> = [];
    if (o.door !== undefined) {
      const dw = o.doorWidth ?? doorW, dh = o.doorHeight ?? doorH;
      const a = o.door - dw / 2, b = o.door + dw / 2;
      sh.lineTo(a, 0); sh.lineTo(a, dh); sh.lineTo(b, dh); sh.lineTo(b, 0);
      openings.push([a - 0.2, b + 0.2]);
    }
    sh.lineTo(hl, 0); sh.lineTo(hl, H); sh.lineTo(-hl, H); sh.lineTo(-hl, 0);
    (o.windows || []).forEach((cx) => {
      const p = new THREE.Path();
      p.moveTo(cx - WR, SILL);
      p.lineTo(cx + WR, SILL);
      p.lineTo(cx + WR, SPRING);
      p.absarc(cx, SPRING, WR, 0, PI, false);
      p.lineTo(cx - WR, SILL);
      sh.holes.push(p);
      openings.push([cx - WR, cx + WR]);
    });
    mesh(own(new THREE.ShapeGeometry(sh, 24)), velvetMat, g);

    // solid spans between openings
    openings.sort((p, q) => p[0] - q[0]);
    const spans: Array<[number, number]> = [];
    let cur = -hl;
    openings.forEach((op) => { if (op[0] > cur + 0.01) spans.push([cur, op[0]]); cur = Math.max(cur, op[1]); });
    if (hl > cur + 0.01) spans.push([cur, hl]);

    spans.forEach((sp) => {
      const x0 = sp[0], x1 = sp[1], len = x1 - x0, mid = (x0 + x1) / 2;
      ib('walnut', wm, mid, 0.09, 0.04, len, 0.18, 0.08);          // skirting
      ib('gold', wm, mid, 0.185, 0.05, len, 0.016, 0.1);            // skirting fillet
      ib('walnut', wm, mid, 0.64, 0.03, len, 0.92, 0.06);           // dado
      ib('gold', wm, mid, 1.13, 0.055, len, 0.06, 0.11);            // chair rail
      const nP = Math.max(1, Math.round(len / 1.35));
      const pw = len / nP;
      for (let i = 0; i < nP; i++) {
        const cx = x0 + pw * (i + 0.5), w = pw - 0.3;
        if (w < 0.25) continue;
        ib('ebony', wm, cx, 0.64, 0.068, w, 0.7, 0.026);
        const gw = w + 0.04;
        ib('gold', wm, cx, 0.64 + 0.36, 0.08, gw, 0.022, 0.02);
        ib('gold', wm, cx, 0.64 - 0.36, 0.08, gw, 0.022, 0.02);
        ib('gold', wm, cx - gw / 2, 0.64, 0.08, 0.022, 0.72, 0.02);
        ib('gold', wm, cx + gw / 2, 0.64, 0.08, 0.022, 0.72, 0.02);
      }
      // tall raised panels with gold trim above the chair rail
      const nU = Math.max(1, Math.round(len / 3.2));
      const fw = len / nU;
      for (let i = 0; i < nU; i++) {
        const cx = x0 + fw * (i + 0.5), w = fw - 0.5;
        if (w < 0.3) continue;
        const y0 = 1.55, y1 = 4.4, hh = y1 - y0, cy = (y0 + y1) / 2, t = 0.04;
        ib('gold', wm, cx, y0, 0.02, w, t, 0.03);
        ib('gold', wm, cx, y1, 0.02, w, t, 0.03);
        ib('gold', wm, cx - w / 2, cy, 0.02, t, hh, 0.03);
        ib('gold', wm, cx + w / 2, cy, 0.02, t, hh, 0.03);
        const w2 = w - 0.16, hh2 = hh - 0.16, t2 = 0.016;
        ib('gold', wm, cx, y0 + 0.08, 0.012, w2, t2, 0.02);
        ib('gold', wm, cx, y1 - 0.08, 0.012, w2, t2, 0.02);
        ib('gold', wm, cx - w2 / 2, cy, 0.012, t2, hh2, 0.02);
        ib('gold', wm, cx + w2 / 2, cy, 0.012, t2, hh2, 0.02);
      }
    });

    // crown moulding, cornice and the ledge that hides the cove light
    ib('gold', wm, 0, H - 0.06, 0.06, L, 0.12, 0.12);
    ib('gold', wm, 0, H - 0.15, 0.035, L, 0.06, 0.07);
    ib('walnut', wm, 0, H - 0.59, 0.17, L, 0.06, 0.34);
    ib('walnut', wm, 0, H - 0.49, 0.32, L, 0.14, 0.04);
    ib('gold', wm, 0, H - 0.635, 0.31, L, 0.03, 0.08);
    ib('gold', wm, 0, H - 0.41, 0.32, L, 0.02, 0.06);
    const led = mesh(unitBox, ledMat, g, 0, H - 0.55, 0.2);
    led.scale.set(L - 0.4, 0.03, 0.05);
    const wg = mesh(own(new THREE.PlaneGeometry(L - 0.4, 0.45)), glowMat, g, 0, H - 0.45 + 0.225, 0.014);
    wg.renderOrder = 2;
    const cg = mesh(own(new THREE.PlaneGeometry(L - 0.4, 1.6)), glowMat, g, 0, H - 0.012, 0.8);
    cg.rotation.x = PI / 2;
    cg.renderOrder = 2;
    return { g, wm };
  };

  const frontW = buildWall('front', W, PI, 0, D / 2, glowAmber, ledAmber, { door: -doorX });
  const backW = buildWall('back', W, 0, 0, -D / 2, glowAmber, ledAmber, { door: SALON.cx, doorWidth: SALON.doorW, doorHeight: SALON.doorH });
  const westW = buildWall('west', D, PI / 2, -W / 2, 0, glowViolet, ledViolet, {});
  const winC = [-7.5, -4.5, -1.5, 1.5, 4.5, 7.5];
  const eastW = buildWall('east', D, -PI / 2, W / 2, 0, glowViolet, ledViolet, { windows: winC });
  void backW; void westW;

  // =====================================================================
  // FRONT WALL: grand doorway, plaque, tied-back drapes, threshold
  // =====================================================================
  {
    const dl = -doorX, a = dl - doorW / 2, b = dl + doorW / 2;
    const wm = frontW.wm, g = frontW.g;
    // architrave: gold fillet + walnut casing + lintel + cornice
    ib('gold', wm, a - 0.02, doorH / 2, 0.06, 0.04, doorH, 0.12);
    ib('gold', wm, b + 0.02, doorH / 2, 0.06, 0.04, doorH, 0.12);
    ib('walnut', wm, a - 0.11, (doorH + 0.14) / 2, 0.05, 0.14, doorH + 0.14, 0.1);
    ib('walnut', wm, b + 0.11, (doorH + 0.14) / 2, 0.05, 0.14, doorH + 0.14, 0.1);
    ib('walnut', wm, dl, doorH + 0.07, 0.05, doorW + 0.36, 0.14, 0.1);
    ib('gold', wm, dl, doorH + 0.02, 0.06, doorW + 0.08, 0.04, 0.12);
    ib('gold', wm, dl, doorH + 0.17, 0.08, doorW + 0.6, 0.06, 0.18);
    ib('gold', wm, dl, doorH + 0.23, 0.07, doorW + 0.46, 0.06, 0.15);
    ib('gold', wm, dl, doorH + 0.29, 0.06, 0.8, 0.08, 0.1);
    // deep reveal liners (the wall is thin; the opening leads to the casino)
    ib('walnut', wm, a + 0.01, doorH / 2, -0.15, 0.02, doorH, 0.3);
    ib('walnut', wm, b - 0.01, doorH / 2, -0.15, 0.02, doorH, 0.3);
    ib('walnut', wm, dl, doorH - 0.01, -0.15, doorW, 0.02, 0.3);
    // marble threshold strip with brass edges
    ib('ivory', wm, dl, 0.012, 0.0, doorW, 0.024, 0.5);
    ib('gold', wm, dl, 0.014, 0.265, doorW, 0.028, 0.03);
    ib('gold', wm, dl, 0.014, -0.265, doorW, 0.028, 0.03);
    // plaque
    const [pc, pg] = kit.canvas(512, 160);
    pg.fillStyle = '#1a0b24';
    pg.fillRect(0, 0, 512, 160);
    pg.strokeStyle = '#d9b04a';
    pg.lineWidth = 4;
    pg.strokeRect(10, 10, 492, 140);
    pg.lineWidth = 1.5;
    pg.strokeRect(18, 18, 476, 124);
    pg.fillStyle = '#e6c25e';
    pg.textAlign = 'center';
    pg.textBaseline = 'middle';
    pg.font = '600 58px Georgia, "Times New Roman", serif';
    pg.fillText('SALON PRIVÉ', 256, 66);
    pg.font = '300 22px Georgia, serif';
    pg.fillText('M E M B E R S   &   G U E S T S', 256, 116);
    const plM = basic({ map: kit.texture(pc, 1, 1), toneMapped: false });
    ib('gold', wm, dl, doorH + 0.58, 0.025, 1.0, 0.32, 0.03);
    mesh(own(new THREE.PlaneGeometry(0.92, 0.288)), plM, g, dl, doorH + 0.58, 0.045);
    // curtain rod, finials
    const rodGeo = own(new THREE.CylinderGeometry(0.025, 0.025, 1, 10));
    const rod = mesh(rodGeo, gold, g, dl, 3.4, 0.25);
    rod.rotation.z = PI / 2;
    rod.scale.y = 5.1;
    const ballGeo = own(new THREE.SphereGeometry(0.055, 12, 10));
    mesh(ballGeo, gold, g, dl - 2.55, 3.4, 0.25);
    mesh(ballGeo, gold, g, dl + 2.55, 3.4, 0.25);
    // tied-back drapes either side + tassels
    const dGeo = makeDrape(1.05, 3.35, true, 1, 5);
    const dGeo2 = makeDrape(1.05, 3.35, true, -1, 5);
    mesh(dGeo, drapeMat, g, dl - 2.4, 0, 0.2);   // outer edge x = dl - 2.4 = -0.8, hangs toward +x
    mesh(dGeo2, drapeMat, g, dl + 2.4, 0, 0.2);  // outer edge x = dl + 2.4 = 4.0, hangs toward -x
    const coneGeo = own(new THREE.CylinderGeometry(0.04, 0.012, 0.22, 10));
    const ballS = own(new THREE.SphereGeometry(0.03, 8, 8));
    [dl - 2.4 + 0.4, dl + 2.4 - 0.4].forEach((tx) => {
      mesh(ballGeo, gold, g, tx, 1.3, 0.32);
      mesh(coneGeo, gold, g, tx, 1.12, 0.32);
      mesh(ballS, gold, g, tx, 0.97, 0.32);
    });
  }

  // =====================================================================
  // EAST WALL: arched windows, skyline, mullions, curtains, faint glass
  // =====================================================================
  {
    const wm = eastW.wm, g = eastW.g;
    const SILL = 0.3, SPRING = 3.6;
    // glass (very faint) just behind the wall surface
    const shapes: THREE.Shape[] = winC.map((cx) => {
      const s = new THREE.Shape();
      s.moveTo(cx - 1, SILL); s.lineTo(cx + 1, SILL); s.lineTo(cx + 1, SPRING);
      s.absarc(cx, SPRING, 1, 0, PI, false);
      s.lineTo(cx - 1, SILL);
      return s;
    });
    const glassM = basic({ color: '#bfa8ff', transparent: true, opacity: 0.07, depthWrite: false, fog: false });
    const glass = mesh(own(new THREE.ShapeGeometry(shapes, 16)), glassM, g, 0, 0, -0.03);
    glass.renderOrder = 3;

    const archGeo = own(new THREE.TorusGeometry(1.04, 0.04, 8, 40, PI));
    const archGeo2 = own(new THREE.TorusGeometry(0.97, 0.018, 6, 36, PI));
    const revGeo = own(new THREE.CylinderGeometry(1, 1, 0.3, 28, 1, true, PI / 2, PI));
    revGeo.rotateX(PI / 2);
    const archI = new THREE.InstancedMesh(archGeo, gold, winC.length);
    const archI2 = new THREE.InstancedMesh(archGeo2, gold, winC.length);
    const revI = new THREE.InstancedMesh(revGeo, walnutDS, winC.length);
    winC.forEach((cx, i) => {
      const m1 = new THREE.Matrix4().makeTranslation(cx, SPRING, 0.03).premultiply(wm);
      const m2 = new THREE.Matrix4().makeTranslation(cx, SPRING, -0.06).premultiply(wm);
      const m3 = new THREE.Matrix4().makeTranslation(cx, SPRING, -0.15).premultiply(wm);
      archI.setMatrixAt(i, m1);
      archI2.setMatrixAt(i, m2);
      revI.setMatrixAt(i, m3);
      // jambs, sill, mullions
      ib('gold', wm, cx - 1.04, (SILL + SPRING) / 2, 0.03, 0.08, SPRING - SILL, 0.06);
      ib('gold', wm, cx + 1.04, (SILL + SPRING) / 2, 0.03, 0.08, SPRING - SILL, 0.06);
      ib('ivory', wm, cx, 0.26, 0.1, 2.3, 0.08, 0.3);
      ib('gold', wm, cx, 0.2, 0.12, 2.36, 0.03, 0.32);
      ib('gold', wm, cx, (SILL + 4.6) / 2, -0.06, 0.04, 4.6 - SILL, 0.04);
      ib('gold', wm, cx - 0.5, (SILL + SPRING) / 2, -0.06, 0.03, SPRING - SILL, 0.04);
      ib('gold', wm, cx + 0.5, (SILL + SPRING) / 2, -0.06, 0.03, SPRING - SILL, 0.04);
      ib('gold', wm, cx, SPRING, -0.06, 2.0, 0.04, 0.04);
      ib('gold', wm, cx, 1.3, -0.06, 2.0, 0.03, 0.04);
      ib('walnut', wm, cx - 0.99, (SILL + SPRING) / 2, -0.15, 0.02, SPRING - SILL, 0.3);
      ib('walnut', wm, cx + 0.99, (SILL + SPRING) / 2, -0.15, 0.02, SPRING - SILL, 0.3);
      ib('ivory', wm, cx, SILL - 0.01, -0.15, 2.0, 0.02, 0.3);
    });
    [archI, archI2, revI].forEach((im) => {
      im.instanceMatrix.needsUpdate = true;
      im.castShadow = false;
      im.receiveShadow = false;
      im.frustumCulled = false;
      root.add(im);
    });

    // heavy velvet curtains on alternate piers
    const cGeo = makeDrape(0.9, 4.7, false, 1, 4);
    const crod = own(new THREE.CylinderGeometry(0.02, 0.02, 1, 8));
    [-6, 0, 6].forEach((px) => {
      mesh(cGeo, curtainMat, g, px - 0.45, 0, 0.18);
      const r = mesh(crod, gold, g, px, 4.72, 0.18);
      r.rotation.z = PI / 2;
      r.scale.y = 1.1;
    });

    // night city skyline on a plane behind the glass (unlit)
    const SW = 1024, SH = 512;
    const [sc, sg] = kit.canvas(SW, SH);
    const sky = sg.createLinearGradient(0, 0, 0, SH);
    sky.addColorStop(0, '#04021a');
    sky.addColorStop(0.4, '#10083a');
    sky.addColorStop(0.68, '#2a1552');
    sky.addColorStop(0.84, '#5b3068');
    sky.addColorStop(1, '#2a1236');
    sg.fillStyle = sky;
    sg.fillRect(0, 0, SW, SH);
    for (let i = 0; i < 110; i++) {
      sg.fillStyle = 'rgba(255,255,255,' + rr(0.2, 0.8).toFixed(2) + ')';
      const s = rnd() < 0.15 ? 2 : 1;
      sg.fillRect(rnd() * SW, rnd() * SH * 0.5, s, s);
    }
    // moon: halo + crescent (cut out on a scratch canvas)
    const mx = 760, my = 84, mr = 30;
    const halo = sg.createRadialGradient(mx, my, 6, mx, my, 120);
    halo.addColorStop(0, 'rgba(255,240,200,0.35)');
    halo.addColorStop(1, 'rgba(255,240,200,0)');
    sg.fillStyle = halo;
    sg.fillRect(mx - 120, my - 120, 240, 240);
    const [mc, mg] = kit.canvas(80, 80);
    mg.fillStyle = '#fff3cf';
    mg.beginPath(); mg.arc(40, 40, mr, 0, TAU); mg.fill();
    mg.globalCompositeOperation = 'destination-out';
    mg.beginPath(); mg.arc(40 + 14, 40 - 6, mr * 0.88, 0, TAU); mg.fill();
    sg.drawImage(mc, mx - 40, my - 40);
    // building layers
    const winCols = ['#ffd89a', '#ffe9b8', '#fff6e0', '#ffc070', '#ffd89a', '#a9c6ff'];
    const layers: Array<{ col: string; hMin: number; hMax: number; wMin: number; wMax: number; lit: number; a: number }> = [
      { col: '#2c1752', hMin: 90, hMax: 190, wMin: 18, wMax: 48, lit: 0.3, a: 0.45 },
      { col: '#170c30', hMin: 110, hMax: 250, wMin: 24, wMax: 62, lit: 0.38, a: 0.75 },
      { col: '#0a0618', hMin: 70, hMax: 220, wMin: 30, wMax: 80, lit: 0.42, a: 0.95 },
    ];
    layers.forEach((L, li) => {
      let x = -rr(0, 20);
      while (x < SW) {
        const bw = rr(L.wMin, L.wMax), bh = rr(L.hMin, L.hMax);
        const top = SH - bh;
        sg.fillStyle = L.col;
        sg.fillRect(x, top, bw, bh);
        // spire / antenna with aircraft light
        if (rnd() < 0.18) {
          const ax = x + bw / 2;
          sg.fillRect(ax - 1, top - rr(14, 40), 2, 40);
          sg.fillStyle = 'rgba(255,40,40,0.95)';
          sg.beginPath(); sg.arc(ax, top - 14, 2, 0, TAU); sg.fill();
          const ag = sg.createRadialGradient(ax, top - 14, 0, ax, top - 14, 9);
          ag.addColorStop(0, 'rgba(255,60,60,0.5)');
          ag.addColorStop(1, 'rgba(255,60,60,0)');
          sg.fillStyle = ag;
          sg.fillRect(ax - 9, top - 23, 18, 18);
        }
        // lit windows
        for (let wy = top + 6; wy < SH - 4; wy += 7) {
          for (let wx = x + 4; wx < x + bw - 4; wx += 6) {
            if (rnd() < L.lit) {
              sg.globalAlpha = L.a * rr(0.5, 1);
              sg.fillStyle = winCols[(rnd() * winCols.length) | 0];
              sg.fillRect(wx, wy, 2.5, 3.5);
            }
          }
        }
        sg.globalAlpha = 1;
        x += bw + rr(-4, 8);
      }
      if (li < 2) {
        const hz = sg.createLinearGradient(0, SH * 0.55, 0, SH);
        hz.addColorStop(0, 'rgba(110,60,130,0)');
        hz.addColorStop(1, 'rgba(110,60,130,' + (li === 0 ? '0.35' : '0.22') + ')');
        sg.fillStyle = hz;
        sg.fillRect(0, SH * 0.55, SW, SH * 0.45);
      }
    });
    // a few distant aircraft lights in the sky
    for (let i = 0; i < 4; i++) {
      const ax = rr(80, 940), ay = rr(30, 160);
      sg.fillStyle = 'rgba(255,50,50,0.9)';
      sg.fillRect(ax, ay, 2, 2);
      sg.fillStyle = 'rgba(255,255,255,0.8)';
      sg.fillRect(ax + 7, ay + 1, 1.5, 1.5);
    }
    const skyM = basic({ map: kit.texture(sc, 1, 1), toneMapped: false, fog: false });
    const skyPlane = mesh(own(new THREE.PlaneGeometry(30, 15)), skyM, root, W / 2 + 5, 4, 0);
    skyPlane.rotation.y = -PI / 2;
  }

  // =====================================================================
  // CEILING: coffers, beams, gold bead, downlights
  // =====================================================================
  {
    const cofTex = makeCoffer();
    const cMat = kit.std('#ffffff', 0.55, 0.05);
    cMat.map = cofTex;
    cMat.emissive.set('#ffffff');
    cMat.emissiveMap = cofTex;
    cMat.emissiveIntensity = 0.3;
    const ceil = mesh(own(new THREE.PlaneGeometry(W, D)), cMat, root, 0, H, 0);
    ceil.rotation.x = PI / 2;
    const nx = 8, nz = 5;
    const px = W / nx, pz = D / nz;
    for (let k = 1; k < nz; k++) {
      const z = -D / 2 + k * pz;
      ib('ebony', null, 0, H - 0.14, z, W, 0.28, 0.4);
      ib('gold', null, 0, H - 0.29, z, W, 0.02, 0.26);
      ib('gold', null, 0, H - 0.25, z - 0.206, W, 0.03, 0.012);
      ib('gold', null, 0, H - 0.25, z + 0.206, W, 0.03, 0.012);
    }
    for (let k = 1; k < nx; k++) {
      const x = -W / 2 + k * px;
      ib('ebony', null, x, H - 0.1415, 0, 0.4, 0.283, D);
      ib('gold', null, x, H - 0.2935, 0, 0.26, 0.02, D);
      ib('gold', null, x - 0.206, H - 0.252, 0, 0.012, 0.03, D);
      ib('gold', null, x + 0.206, H - 0.252, 0, 0.012, 0.03, D);
    }
    // recessed downlight discs + glow sprites (instanced)
    const dlGeo = own(new THREE.CircleGeometry(0.1, 20));
    dlGeo.rotateX(PI / 2);
    const dlMat = basic({ color: '#fff0cc' });
    const glGeo = own(new THREE.PlaneGeometry(1.0, 1.0));
    glGeo.rotateX(PI / 2);
    const glTex = radialTex([[0, 'rgba(255,255,255,0.9)'], [0.25, 'rgba(255,255,255,0.35)'], [1, 'rgba(255,255,255,0)']], 64);
    const glMat = basic({ map: glTex, color: '#ffb470', transparent: true, opacity: 0.5, blending: THREE.AdditiveBlending, depthWrite: false, fog: false });
    const dlI = new THREE.InstancedMesh(dlGeo, dlMat, nx * nz);
    const glI = new THREE.InstancedMesh(glGeo, glMat, nx * nz);
    let n = 0;
    for (let i = 0; i < nx; i++) for (let j = 0; j < nz; j++) {
      const x = -W / 2 + px * (i + 0.5), z = -D / 2 + pz * (j + 0.5);
      dlI.setMatrixAt(n, new THREE.Matrix4().makeTranslation(x, H - 0.006, z));
      glI.setMatrixAt(n, new THREE.Matrix4().makeTranslation(x, H - 0.012, z));
      n++;
    }
    [dlI, glI].forEach((im) => { im.instanceMatrix.needsUpdate = true; im.castShadow = false; im.receiveShadow = false; im.frustumCulled = false; root.add(im); });
    glI.renderOrder = 2;
  }

  // =====================================================================
  // COLUMNS: 6 fluted dark-marble columns with gold bases and capitals
  // =====================================================================
  {
    const colX = [-11.5, 11.5];
    const colZ = [-6.6, 0, 6.6];
    const shaftH = H - 0.02 - 0.1 - 0.47 - 0.3;
    const shaftGeo = own(new THREE.CylinderGeometry(0.34, 0.38, shaftH, 72, 14, true));
    {
      const p = shaftGeo.getAttribute('position') as THREE.BufferAttribute;
      for (let i = 0; i < p.count; i++) {
        const x = p.getX(i), z = p.getZ(i);
        const ang = Math.atan2(z, x);
        const f = 1 - 0.06 * Math.abs(Math.sin(ang * 6));
        p.setX(i, x * f);
        p.setZ(i, z * f);
      }
      p.needsUpdate = true;
      shaftGeo.computeVertexNormals();
    }
    const plinthGeo = own(new THREE.BoxGeometry(1.0, 0.2, 1.0));
    const ringGeo = own(new THREE.TorusGeometry(0.4, 0.07, 10, 36));
    ringGeo.rotateX(PI / 2);
    const prof: THREE.Vector2[] = [
      [0.34, 0], [0.38, 0.03], [0.36, 0.07], [0.36, 0.11], [0.40, 0.16], [0.46, 0.24],
      [0.52, 0.32], [0.56, 0.40], [0.57, 0.44], [0.58, 0.47],
    ].map((q) => new THREE.Vector2(q[0], q[1]));
    const capGeo = own(new THREE.LatheGeometry(prof, 40));
    const abGeo = own(new THREE.BoxGeometry(1.1, 0.1, 1.1));
    const colMat = kit.std('#2a1a3a', 0.2, 0.1);
    colMat.emissive.set('#140a20');
    colMat.emissiveIntensity = 0.7;
    colMat.side = THREE.DoubleSide;
    const parts: Array<[THREE.BufferGeometry, THREE.Material, number]> = [
      [plinthGeo, walnut, 0.1],
      [ringGeo, gold, 0.27],
      [shaftGeo, colMat, 0.3 + shaftH / 2],
      [capGeo, goldDS, 0.3 + shaftH],
      [abGeo, gold, 0.3 + shaftH + 0.47 + 0.05],
    ];
    const total = colX.length * colZ.length;
    parts.forEach((pt) => {
      const im = new THREE.InstancedMesh(pt[0], pt[1], total);
      let k = 0;
      colX.forEach((x) => colZ.forEach((z) => {
        im.setMatrixAt(k++, new THREE.Matrix4().makeTranslation(x, pt[2], z));
      }));
      im.instanceMatrix.needsUpdate = true;
      im.castShadow = false;
      im.receiveShadow = false;
      im.frustumCulled = false;
      root.add(im);
    });
    colX.forEach((x) => colZ.forEach((z) => kit.addCollider(x, z, 0.45, 0.45)));
  }

  // =====================================================================
  // LIGHTS (max 4 point lights) + painted floor pools
  // =====================================================================
  {
    const AMB = '#ffb866', VIO = '#c27bff';
    const defs: Array<{ x: number; z: number; col: string; i: number; d: number }> = [
      { x: -7, z: 1.5, col: AMB, i: 14, d: 12 },
      { x: 4, z: 4, col: VIO, i: 14, d: 12 },
      { x: 9.5, z: -1, col: AMB, i: 12, d: 11 },
      { x: -8, z: -7, col: VIO, i: 12, d: 11 },
    ];
    const poolTex = radialTex([[0, 'rgba(255,255,255,0.85)'], [0.35, 'rgba(255,255,255,0.35)'], [0.7, 'rgba(255,255,255,0.1)'], [1, 'rgba(255,255,255,0)']], 128);
    const poolGeo = own(new THREE.PlaneGeometry(9.2, 9.2));
    poolGeo.rotateX(-PI / 2);
    const poolMats: Record<string, THREE.MeshBasicMaterial> = {};
    [AMB, VIO].forEach((c) => {
      poolMats[c] = basic({
        map: poolTex, color: c, transparent: true, opacity: 0.32, blending: THREE.AdditiveBlending,
        depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4, fog: false,
      });
    });
    defs.forEach((d) => {
      const l = new THREE.PointLight(d.col, d.i, d.d, 2);
      l.position.set(d.x, 4.2, d.z);
      l.castShadow = false;
      l.userData['lounge'] = true;
      root.add(l);
      const pool = mesh(poolGeo, poolMats[d.col], root, d.x, 0.02, d.z);
      pool.renderOrder = 1;
    });
  }

  // =====================================================================
  // FLOATING DUST MOTES
  // =====================================================================
  {
    const N = 60;
    const bx = new Float32Array(N), by = new Float32Array(N), bz = new Float32Array(N);
    const ph = new Float32Array(N), sp = new Float32Array(N), vy = new Float32Array(N);
    const arr = new Float32Array(N * 3);
    for (let i = 0; i < N; i++) {
      bx[i] = rr(-12.5, 12.5); by[i] = rr(0, 4.4); bz[i] = rr(-9.5, 9.5);
      ph[i] = rr(0, TAU); sp[i] = rr(0.1, 0.35); vy[i] = rr(0.01, 0.045);
      arr[i * 3] = bx[i]; arr[i * 3 + 1] = by[i] + 0.6; arr[i * 3 + 2] = bz[i];
    }
    const geo = own(new THREE.BufferGeometry());
    const attr = new THREE.Float32BufferAttribute(arr, 3);
    geo.setAttribute('position', attr);
    const dot = radialTex([[0, 'rgba(255,255,255,1)'], [0.4, 'rgba(255,255,255,0.5)'], [1, 'rgba(255,255,255,0)']], 32);
    const pm = own(new THREE.PointsMaterial({
      size: 0.06, map: dot, color: '#ffe0b0', transparent: true, opacity: 0.5,
      blending: THREE.AdditiveBlending, depthWrite: false, sizeAttenuation: true, fog: false,
    }));
    const pts = new THREE.Points(geo, pm);
    pts.frustumCulled = false;
    root.add(pts);
    kit.onUpdate((_dt: number, time: number) => {
      for (let i = 0; i < N; i++) {
        const a = time * sp[i] + ph[i];
        arr[i * 3] = bx[i] + Math.sin(a) * 0.45;
        arr[i * 3 + 1] = 0.6 + ((by[i] + time * vy[i]) % 4.4);
        arr[i * 3 + 2] = bz[i] + Math.cos(a * 0.8) * 0.45;
      }
      attr.array.set(arr);
      attr.needsUpdate = true;
    });
  }

  flushBoxes();
};
