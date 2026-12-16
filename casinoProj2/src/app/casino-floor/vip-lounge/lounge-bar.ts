/**
 * THE VELVET ROOM - bar, back-bar and bartender for the VIP lounge.
 * Everything procedural (canvas textures + primitives). Lounge-local coordinates (see lounge-types.ts).
 * Zone used: x in [-4, 11], z in [-11, -3.8].
 */
import * as THREE from 'three';
import { LOUNGE, LoungeBuilder, LoungeKit } from './lounge-types';

export const buildLoungeBar: LoungeBuilder = (kit: LoungeKit) => {
  const H = LOUNGE.H;
  const PI = Math.PI;
  const TAU = Math.PI * 2;
  const root = new THREE.Group();
  root.name = 'LoungeBar';
  kit.root.add(root);
  const own = <T extends { dispose(): void }>(o: T): T => kit.own(o);

  // ---------------------------------------------------------------- helpers
  let seed = 90210;
  const rnd = (): number => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  const smooth01 = (x: number): number => {
    const t = x < 0 ? 0 : x > 1 ? 1 : x;
    return t * t * (3 - 2 * t);
  };
  const clamp = (x: number, a: number, b: number): number => (x < a ? a : x > b ? b : x);
  /** Mesh with an owned geometry. */
  const put = (geo: THREE.BufferGeometry, mat: THREE.Material, x: number, y: number, z: number, parent: THREE.Object3D = root): THREE.Mesh => {
    const m = new THREE.Mesh(own(geo), mat);
    m.position.set(x, y, z);
    m.castShadow = false;
    m.receiveShadow = false;
    parent.add(m);
    return m;
  };
  /** Mesh that shares an already owned geometry. */
  const mk = (geo: THREE.BufferGeometry, mat: THREE.Material, parent: THREE.Object3D = root): THREE.Mesh => {
    const m = new THREE.Mesh(geo, mat);
    m.castShadow = false;
    m.receiveShadow = false;
    parent.add(m);
    return m;
  };
  const basic = (color: number | string, extra: THREE.MeshBasicMaterialParameters = {}): THREE.MeshBasicMaterial =>
    own(new THREE.MeshBasicMaterial({ color, ...extra }));
  const dummy = new THREE.Object3D();
  const instanced = (
    geo: THREE.BufferGeometry,
    mat: THREE.Material,
    count: number,
    fill: (o: THREE.Object3D, i: number) => void,
    parent: THREE.Object3D = root,
  ): THREE.InstancedMesh => {
    const im = new THREE.InstancedMesh(own(geo), mat, count);
    for (let i = 0; i < count; i++) {
      dummy.position.set(0, 0, 0);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.set(1, 1, 1);
      fill(dummy, i);
      dummy.updateMatrix();
      im.setMatrixAt(i, dummy.matrix);
    }
    im.instanceMatrix.needsUpdate = true;
    im.castShadow = false;
    im.receiveShadow = false;
    im.frustumCulled = false;
    parent.add(im);
    return im;
  };
  const rep = (t: THREE.CanvasTexture): THREE.CanvasTexture => {
    t.wrapS = THREE.RepeatWrapping;
    t.wrapT = THREE.RepeatWrapping;
    return t;
  };

  // ---------------------------------------------------------------- materials
  const brass = kit.std(0xc8a24a, 0.28, 0.75);
  brass.emissive.set(0x2e2009);
  const gold = kit.std(0xe0b84e, 0.25, 0.8);
  gold.emissive.set(0x3a2a0a);
  const ebony = kit.std(0x15100f, 0.35, 0.15);
  const walnut = kit.std(0x3a2113, 0.55, 0.05);
  const blackGloss = kit.std(0x0a0a0c, 0.2, 0.3);
  const steel = kit.std(0xb9bcc2, 0.25, 0.8);
  steel.emissive.set(0x1c1d20);

  // ---------------------------------------------------------------- canvas textures
  const marbleCanvas = (): HTMLCanvasElement => {
    const [c, g] = kit.canvas(1024, 512);
    g.fillStyle = '#0a090c';
    g.fillRect(0, 0, 1024, 512);
    for (let i = 0; i < 60; i++) {
      const x = rnd() * 1024, y = rnd() * 512, r = 60 + rnd() * 160;
      const gr = g.createRadialGradient(x, y, 0, x, y, r);
      gr.addColorStop(0, 'rgba(70,62,80,0.20)');
      gr.addColorStop(1, 'rgba(70,62,80,0)');
      g.fillStyle = gr;
      g.fillRect(x - r, y - r, r * 2, r * 2);
    }
    for (let v = 0; v < 20; v++) {
      let x = rnd() * 1024, y = rnd() * 512, a = rnd() * TAU;
      const main = v < 12;
      g.strokeStyle = 'rgba(' + Math.floor(190 + rnd() * 50) + ',' + Math.floor(150 + rnd() * 40) + ',' + Math.floor(60 + rnd() * 40) + ',' + (0.3 + rnd() * 0.5).toFixed(2) + ')';
      g.lineWidth = main ? 0.8 + rnd() * 2.2 : 0.5 + rnd();
      g.beginPath();
      g.moveTo(x, y);
      const steps = main ? 46 : 18;
      for (let s = 0; s < steps; s++) {
        a += (rnd() - 0.5) * 0.9;
        x += Math.cos(a) * (9 + rnd() * 14);
        y += Math.sin(a) * (9 + rnd() * 14);
        g.lineTo(x, y);
      }
      g.stroke();
    }
    return c;
  };
  const marbleC = marbleCanvas();
  const marbleBarTex = rep(kit.texture(marbleC, 0.5, 1));
  const marbleBackTex = rep(kit.texture(marbleC, 5, 1));
  const marbleBar = kit.std(0xffffff, 0.12, 0.25);
  marbleBar.map = marbleBarTex;
  const marbleBack = kit.std(0xffffff, 0.12, 0.25);
  marbleBack.map = marbleBackTex;

  /** leather: mode 0 = stitches run along v (cylinder), mode 1 = stitches run along u (torus). */
  const leatherCanvas = (mode: number): HTMLCanvasElement => {
    const [c, g] = kit.canvas(256, 256);
    g.fillStyle = '#4a1838';
    g.fillRect(0, 0, 256, 256);
    for (let i = 0; i < 2600; i++) {
      g.fillStyle = rnd() < 0.5 ? 'rgba(255,200,230,0.06)' : 'rgba(0,0,0,0.12)';
      g.fillRect(rnd() * 256, rnd() * 256, 1.6, 1.6);
    }
    g.strokeStyle = 'rgba(0,0,0,0.35)';
    g.lineWidth = 5;
    g.setLineDash([]);
    for (const f of [0.22, 0.78]) {
      g.beginPath();
      if (mode === 0) { g.moveTo(f * 256 + 3, 0); g.lineTo(f * 256 + 3, 256); } else { g.moveTo(0, f * 256 + 3); g.lineTo(256, f * 256 + 3); }
      g.stroke();
    }
    g.strokeStyle = '#d9b36a';
    g.lineWidth = 2;
    g.setLineDash([10, 7]);
    for (const f of [0.22, 0.78]) {
      g.beginPath();
      if (mode === 0) { g.moveTo(f * 256, 0); g.lineTo(f * 256, 256); } else { g.moveTo(0, f * 256); g.lineTo(256, f * 256); }
      g.stroke();
    }
    return c;
  };
  const leatherCylMat = kit.std(0xffffff, 0.5, 0.05);
  leatherCylMat.map = rep(kit.texture(leatherCanvas(0), 1, 30));
  const leatherTorMat = kit.std(0xffffff, 0.5, 0.05);
  leatherTorMat.map = rep(kit.texture(leatherCanvas(1), 2.7, 1));

  const flutedCanvas = (): HTMLCanvasElement => {
    const [c, g] = kit.canvas(512, 256);
    const n = 32, w = 512 / n;
    for (let i = 0; i < n; i++) {
      const gr = g.createLinearGradient(i * w, 0, (i + 1) * w, 0);
      gr.addColorStop(0, '#1a0d07');
      gr.addColorStop(0.45, '#5a331c');
      gr.addColorStop(0.6, '#6b3d22');
      gr.addColorStop(1, '#1a0d07');
      g.fillStyle = gr;
      g.fillRect(i * w, 0, w + 0.5, 256);
    }
    for (let i = 0; i < 160; i++) {
      g.fillStyle = 'rgba(0,0,0,0.10)';
      g.fillRect(rnd() * 512, 0, 1, 256);
    }
    return c;
  };
  const flutedC = flutedCanvas();
  const flutedStraight = kit.std(0xffffff, 0.5, 0.05);
  flutedStraight.map = rep(kit.texture(flutedC, 6.6, 1));
  const flutedArc = kit.std(0xffffff, 0.5, 0.05);
  flutedArc.map = rep(kit.texture(flutedC, 1.3, 1));
  const flutedEnd = kit.std(0xffffff, 0.5, 0.05);
  flutedEnd.map = rep(kit.texture(flutedC, 0.85, 1));
  // the customer side of the bar faces away from every light, so the walnut glows a little by itself
  for (const m of [flutedStraight, flutedArc, flutedEnd]) {
    m.emissive.set(0xffffff);
    m.emissiveMap = m.map;
    m.emissiveIntensity = 0.55;
  }

  const doorCanvas = (): HTMLCanvasElement => {
    const [c, g] = kit.canvas(256, 256);
    g.fillStyle = '#35190d';
    g.fillRect(0, 0, 256, 256);
    for (let i = 0; i < 90; i++) {
      g.strokeStyle = rnd() < 0.5 ? 'rgba(120,70,35,0.22)' : 'rgba(0,0,0,0.25)';
      g.lineWidth = 1 + rnd() * 2;
      const y = rnd() * 256;
      g.beginPath();
      g.moveTo(0, y);
      g.bezierCurveTo(80, y + (rnd() - 0.5) * 14, 170, y + (rnd() - 0.5) * 14, 256, y + (rnd() - 0.5) * 8);
      g.stroke();
    }
    g.strokeStyle = '#d6ae4c';
    g.lineWidth = 5;
    g.strokeRect(12, 12, 232, 232);
    g.lineWidth = 2;
    g.strokeRect(26, 26, 204, 204);
    g.fillStyle = '#d6ae4c';
    for (const [x, y] of [[12, 12], [244, 12], [12, 244], [244, 244]]) {
      g.beginPath();
      g.arc(x, y, 7, 0, TAU);
      g.fill();
    }
    return c;
  };
  const doorMat = kit.std(0xffffff, 0.5, 0.1);
  doorMat.map = kit.texture(doorCanvas());

  const slatCanvas = (): HTMLCanvasElement => {
    const [c, g] = kit.canvas(256, 256);
    g.fillStyle = '#080605';
    g.fillRect(0, 0, 256, 256);
    for (let i = 0; i < 8; i++) {
      g.fillStyle = i % 2 ? '#3b2415' : '#47291a';
      g.fillRect(i * 32 + 2, 0, 28, 256);
    }
    return c;
  };
  const slatMat = kit.std(0xffffff, 0.6, 0.05);
  slatMat.map = rep(kit.texture(slatCanvas(), 6, 3));

  const mirrorCanvas = (): HTMLCanvasElement => {
    const [c, g] = kit.canvas(1024, 1024);
    const bg = g.createLinearGradient(0, 0, 1024, 1024);
    bg.addColorStop(0, '#4a4034');
    bg.addColorStop(0.5, '#2e2a2a');
    bg.addColorStop(1, '#3b3228');
    g.fillStyle = bg;
    g.fillRect(0, 0, 1024, 1024);
    // diagonal reflection streaks
    for (let i = 0; i < 7; i++) {
      const x0 = -300 + i * 220 + rnd() * 60, w = 25 + rnd() * 70;
      g.fillStyle = 'rgba(255,240,215,' + (0.025 + rnd() * 0.04).toFixed(3) + ')';
      g.beginPath();
      g.moveTo(x0, 0);
      g.lineTo(x0 + w, 0);
      g.lineTo(x0 + w + 700, 1024);
      g.lineTo(x0 + 700, 1024);
      g.closePath();
      g.fill();
    }
    // foxing spots (more toward edges)
    for (let i = 0; i < 90; i++) {
      const a = rnd() * TAU, rr = 330 + rnd() * 260;
      const x = 512 + Math.cos(a) * rr, y = 512 + Math.sin(a) * rr, r = 4 + rnd() * 22;
      const gr = g.createRadialGradient(x, y, 0, x, y, r);
      gr.addColorStop(0, 'rgba(20,14,8,' + (0.15 + rnd() * 0.35).toFixed(2) + ')');
      gr.addColorStop(1, 'rgba(20,14,8,0)');
      g.fillStyle = gr;
      g.fillRect(x - r, y - r, r * 2, r * 2);
    }
    // vignette
    const vg = g.createRadialGradient(512, 512, 250, 512, 512, 760);
    vg.addColorStop(0, 'rgba(0,0,0,0)');
    vg.addColorStop(1, 'rgba(0,0,0,0.55)');
    g.fillStyle = vg;
    g.fillRect(0, 0, 1024, 1024);
    // bevel
    g.strokeStyle = 'rgba(255,245,225,0.35)';
    g.lineWidth = 6;
    g.strokeRect(10, 10, 1004, 1004);
    g.strokeStyle = 'rgba(0,0,0,0.5)';
    g.lineWidth = 8;
    g.strokeRect(20, 20, 984, 984);
    return c;
  };
  const mirrorMat = kit.std(0xffffff, 0.15, 0.3);
  const mirrorTex = kit.texture(mirrorCanvas());
  mirrorMat.map = mirrorTex;
  mirrorMat.emissive.set(0xffffff);
  mirrorMat.emissiveMap = mirrorTex;
  mirrorMat.emissiveIntensity = 0.5;

  const glowCanvas = (): HTMLCanvasElement => {
    const [c, g] = kit.canvas(128, 128);
    const gr = g.createRadialGradient(64, 64, 0, 64, 64, 64);
    gr.addColorStop(0, 'rgba(255,255,255,1)');
    gr.addColorStop(0.35, 'rgba(255,255,255,0.35)');
    gr.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = gr;
    g.fillRect(0, 0, 128, 128);
    return c;
  };
  const glowTex = kit.texture(glowCanvas());
  const stripGlowCanvas = (): HTMLCanvasElement => {
    const [c, g] = kit.canvas(16, 128);
    const gr = g.createLinearGradient(0, 128, 0, 0);
    gr.addColorStop(0, 'rgba(255,255,255,0.9)');
    gr.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = gr;
    g.fillRect(0, 0, 16, 128);
    return c;
  };
  const stripGlowTex = kit.texture(stripGlowCanvas());
  const addGlow = (color: number, opacity: number): THREE.MeshBasicMaterial =>
    basic(color, { map: glowTex, transparent: true, opacity, blending: THREE.AdditiveBlending, depthWrite: false });

  // ================================================================= THE BAR COUNTER
  const BX0 = -3.5, XC = 9.2, ZC = -6.6, BR = 0.8;
  const XM = (BX0 + XC) / 2, XL = XC - BX0; // straight section centre / length
  const regionShape = (zA: number, zB: number, x0: number, cx: number, cz: number, r: number): THREE.Shape => {
    const s = new THREE.Shape();
    const a1 = Math.asin(clamp((zA - cz) / r, -1, 1));
    const a2 = Math.asin(clamp((zB - cz) / r, -1, 1));
    s.moveTo(x0, -zA);
    const N = 20;
    for (let i = 0; i <= N; i++) {
      const a = a1 + ((a2 - a1) * i) / N;
      s.lineTo(cx + r * Math.cos(a), -(cz + r * Math.sin(a)));
    }
    s.lineTo(x0, -zB);
    s.closePath();
    return s;
  };
  const slab = (shape: THREE.Shape, y0: number, y1: number): THREE.ExtrudeGeometry => {
    const g = new THREE.ExtrudeGeometry(shape, { depth: y1 - y0, bevelEnabled: false, curveSegments: 1 });
    g.rotateX(-PI / 2);
    g.translate(0, y0, 0);
    return g;
  };
  put(slab(regionShape(-5.9, -7.3, BX0 + 0.1, XC, ZC, 0.7), 0, 0.1), blackGloss, 0, 0, 0); // recessed plinth
  put(slab(regionShape(-5.8, -7.4, BX0, XC, ZC, BR), 0.1, 1.0), ebony, 0, 0, 0); // body
  put(slab(regionShape(-6.5, -7.4, BX0, XC, ZC, BR), 1.0, 1.03), blackGloss, 0, 0, 0); // working-side ebony top
  put(slab(regionShape(-5.8, -6.5, BX0, XC, ZC, BR), 1.0, 1.06), marbleBar, 0, 0, 0); // marble customer slab

  // brass inlay lines on the ebony working surface
  put(new THREE.BoxGeometry(XL - 0.3, 0.003, 0.012), brass, XM, 1.0315, -6.58);
  put(new THREE.BoxGeometry(XL - 0.3, 0.003, 0.012), brass, XM, 1.0315, -7.32);

  // fluted walnut front
  put(new THREE.PlaneGeometry(XL, 0.845), flutedStraight, XM, 0.5525, -5.792);
  put(new THREE.CylinderGeometry(BR + 0.008, BR + 0.008, 0.845, 48, 1, true, 0, PI), flutedArc, XC, 0.5525, ZC);
  const endPlane = put(new THREE.PlaneGeometry(1.6, 0.845), flutedEnd, BX0 - 0.008, 0.5525, ZC);
  endPlane.rotation.y = -PI / 2;
  // brass trim bands (front straight + around the curve)
  const trimBand = (y: number, h: number): void => {
    put(new THREE.BoxGeometry(XL, h, 0.02), brass, XM, y, -5.797);
    put(new THREE.CylinderGeometry(BR + 0.013, BR + 0.013, h, 48, 1, true, 0, PI), brass, XC, y, ZC);
    const e = put(new THREE.BoxGeometry(1.6, h, 0.02), brass, BX0 - 0.013, y, ZC);
    e.rotation.y = PI / 2;
  };
  trimBand(0.985, 0.022);
  trimBand(0.12, 0.022);
  // vertical gold trim bands on the straight front
  const vBands = [-3.2, -0.8, 1.6, 4.0, 6.4, 8.8];
  instanced(new THREE.BoxGeometry(0.03, 0.845, 0.02), gold, vBands.length, (o, i) => o.position.set(vBands[i], 0.5525, -5.797));
  // marble edge brass lip
  put(new THREE.BoxGeometry(XL, 0.008, 0.012), brass, XM, 1.0605, -6.499);

  // leather padded armrest roll
  const armCyl = new THREE.CylinderGeometry(0.07, 0.07, XL, 20, 1);
  armCyl.rotateZ(PI / 2);
  put(armCyl, leatherCylMat, XM, 1.06, -5.835);
  const armTor = new THREE.TorusGeometry(0.765, 0.07, 14, 24, PI / 2);
  armTor.rotateX(PI / 2);
  put(armTor, leatherTorMat, XC, 1.06, ZC);
  put(new THREE.SphereGeometry(0.07, 14, 10), leatherTorMat, XC + 0.765, 1.06, ZC);
  put(new THREE.SphereGeometry(0.07, 14, 10), leatherCylMat, BX0, 1.06, -5.835);

  // LED strips at the base (amber) + violet line above the plinth
  const ledAmber = basic(0xffa63d);
  const ledViolet = basic(0xa45cff);
  put(new THREE.BoxGeometry(XL - 0.1, 0.028, 0.012), ledAmber, XM + 0.05, 0.085, -5.895);
  put(new THREE.CylinderGeometry(0.705, 0.705, 0.028, 40, 1, true, 0, PI), ledAmber, XC, 0.085, ZC);
  put(new THREE.BoxGeometry(XL - 0.1, 0.008, 0.01), ledViolet, XM + 0.05, 0.142, -5.79);

  // floor light pools (additive decals)
  const poolMatA = addGlow(0xff9a30, 0.55);
  const poolA = put(new THREE.PlaneGeometry(17, 3.4), poolMatA, 3.4, 0.014, -5.5);
  poolA.rotation.x = -PI / 2;
  const poolMatV = addGlow(0x8f4cff, 0.35);
  const poolV = put(new THREE.PlaneGeometry(16, 2.2), poolMatV, 3.4, 0.013, -9.7);
  poolV.rotation.x = -PI / 2;
  // soft glow on the marble top
  const topGlow = put(new THREE.PlaneGeometry(14, 0.9), addGlow(0xffb55a, 0.25), 3.1, 1.064, -6.15);
  topGlow.rotation.x = -PI / 2;

  // duckboard for the bartender
  put(new THREE.BoxGeometry(5.2, 0.02, 1.9), slatMat, 3.3, 0.01, -8.55);
  put(new THREE.BoxGeometry(5.26, 0.012, 0.03), brass, 3.3, 0.016, -7.595);

  // brass foot rail with posts and arm brackets
  const RAILZ = -5.5, RAILY = 0.25;
  const railGeo = new THREE.CylinderGeometry(0.03, 0.03, XL, 18);
  railGeo.rotateZ(PI / 2);
  put(railGeo, brass, XM, RAILY, RAILZ);
  const railArc = new THREE.TorusGeometry(1.1, 0.03, 12, 32, PI / 2);
  railArc.rotateX(PI / 2);
  put(railArc, brass, XC, RAILY, ZC);
  put(new THREE.SphereGeometry(0.03, 10, 8), brass, XC + 1.1, RAILY, ZC);
  put(new THREE.SphereGeometry(0.036, 10, 8), brass, BX0, RAILY, RAILZ);
  const postX = [-3.1, -0.4, 2.3, 5.0, 7.7];
  instanced(new THREE.CylinderGeometry(0.016, 0.02, RAILY, 8), brass, postX.length, (o, i) => o.position.set(postX[i], RAILY / 2, RAILZ));
  const armGeo = new THREE.CylinderGeometry(0.012, 0.012, 0.3, 8);
  armGeo.rotateX(PI / 2);
  instanced(armGeo, brass, postX.length, (o, i) => o.position.set(postX[i], RAILY, RAILZ - 0.15));
  instanced(new THREE.CylinderGeometry(0.035, 0.04, 0.012, 14), brass, postX.length, (o, i) => o.position.set(postX[i], 0.006, RAILZ));
  instanced(new THREE.CylinderGeometry(0.03, 0.03, 0.01, 12), brass, postX.length, (o, i) => {
    o.position.set(postX[i], RAILY, RAILZ - 0.3);
    o.rotation.x = PI / 2;
  });

  // ---------------------------------------------------------------- working side: sink, tap
  const sinkMat = kit.std(0x2a2c31, 0.3, 0.7);
  put(new THREE.BoxGeometry(0.7, 0.004, 0.42), sinkMat, -1.6, 1.0325, -7.0);
  put(new THREE.BoxGeometry(0.76, 0.008, 0.03), steel, -1.6, 1.034, -6.775);
  put(new THREE.BoxGeometry(0.76, 0.008, 0.03), steel, -1.6, 1.034, -7.225);
  put(new THREE.BoxGeometry(0.03, 0.008, 0.42), steel, -1.97, 1.034, -7.0);
  put(new THREE.BoxGeometry(0.03, 0.008, 0.42), steel, -1.23, 1.034, -7.0);
  put(new THREE.CylinderGeometry(0.014, 0.018, 0.2, 10), brass, -1.6, 1.13, -7.25);
  const spout = new THREE.TorusGeometry(0.07, 0.01, 8, 14, PI);
  put(spout, brass, -1.6, 1.23, -7.18).rotation.y = PI / 2;
  put(new THREE.CylinderGeometry(0.016, 0.016, 0.07, 8), brass, -1.6, 1.185, -7.11);

  // pendant lamps
  const pendX = [-0.9, 2.6, 6.1, 9.0];
  const shadeGeo = own(new THREE.LatheGeometry([
    new THREE.Vector2(0.19, 0), new THREE.Vector2(0.18, 0.02), new THREE.Vector2(0.15, 0.09), new THREE.Vector2(0.1, 0.15),
    new THREE.Vector2(0.04, 0.19), new THREE.Vector2(0.025, 0.21),
  ], 24));
  const shadeMat = own(new THREE.MeshStandardMaterial({ color: 0xc8a24a, roughness: 0.3, metalness: 0.75, emissive: new THREE.Color(0x2e2009), side: THREE.DoubleSide }));
  const shadeInner = basic(0xffd9a0, { side: THREE.BackSide });
  const bulbGeo = own(new THREE.SphereGeometry(0.04, 12, 8));
  const bulbMat = basic(0xfff0cc);
  const sprMat = own(new THREE.SpriteMaterial({ map: glowTex, color: 0xffb765, transparent: true, opacity: 0.8, blending: THREE.AdditiveBlending, depthWrite: false }));
  const cordGeo = own(new THREE.CylinderGeometry(0.004, 0.004, H - 3.0, 5));
  const canopyGeo = own(new THREE.CylinderGeometry(0.06, 0.08, 0.03, 14));
  const downGlowMat = addGlow(0xffb35a, 0.4);
  const downGlowGeo = own(new THREE.PlaneGeometry(1.8, 1.0));
  for (let i = 0; i < pendX.length; i++) {
    const px = pendX[i], pz = -6.5;
    const g = new THREE.Group();
    g.position.set(px, 2.8, pz);
    root.add(g);
    mk(shadeGeo, shadeMat, g);
    const inner = mk(shadeGeo, shadeInner, g);
    inner.scale.setScalar(0.985);
    mk(bulbGeo, bulbMat, g).position.y = 0.075;
    const spr = new THREE.Sprite(sprMat);
    spr.scale.set(0.9, 0.9, 1);
    spr.position.y = 0.0;
    g.add(spr);
    mk(cordGeo, ebony).position.set(px, (3.0 + H) / 2, pz);
    mk(canopyGeo, brass).position.set(px, H - 0.015, pz);
    const dg = mk(downGlowGeo, downGlowMat);
    dg.rotation.x = -PI / 2;
    dg.position.set(px, 1.066 + i * 0.0005, -6.15);
  }

  // ================================================================= BAR STOOLS
  const SN = 8;
  const stoolX: number[] = [];
  for (let i = 0; i < SN; i++) stoolX.push(-2.5 + (i * 12) / 7);
  const SZ = -4.9;
  instanced(new THREE.CylinderGeometry(0.27, 0.28, 0.025, 28), blackGloss, SN, (o, i) => o.position.set(stoolX[i], 0.0125, SZ));
  instanced(new THREE.CylinderGeometry(0.24, 0.25, 0.012, 28), brass, SN, (o, i) => o.position.set(stoolX[i], 0.031, SZ));
  instanced(new THREE.CylinderGeometry(0.032, 0.04, 0.6, 14), brass, SN, (o, i) => o.position.set(stoolX[i], 0.33, SZ));
  const ringGeo = new THREE.TorusGeometry(0.2, 0.012, 8, 28);
  ringGeo.rotateX(PI / 2);
  instanced(ringGeo, brass, SN, (o, i) => o.position.set(stoolX[i], 0.3, SZ));
  const spokeGeo = new THREE.CylinderGeometry(0.008, 0.008, 0.17, 6);
  spokeGeo.rotateZ(PI / 2);
  instanced(spokeGeo, brass, SN * 3, (o, i) => {
    const s = Math.floor(i / 3), a = (i % 3) * (TAU / 3) + 0.4;
    o.position.set(stoolX[s] + 0.115 * Math.cos(a), 0.3, SZ + 0.115 * Math.sin(a));
    o.rotation.y = -a;
  });
  instanced(new THREE.CylinderGeometry(0.075, 0.05, 0.05, 14), brass, SN, (o, i) => o.position.set(stoolX[i], 0.635, SZ));
  // seat: lathe, with pleat texture
  const seatCanvas = (): HTMLCanvasElement => {
    const [c, g] = kit.canvas(512, 128);
    const bg = g.createLinearGradient(0, 0, 0, 128);
    bg.addColorStop(0, '#2a0d3d');
    bg.addColorStop(1, '#4a1a68');
    g.fillStyle = bg;
    g.fillRect(0, 0, 512, 128);
    for (let i = 0; i < 12; i++) {
      const x = (i / 12) * 512;
      const gr = g.createLinearGradient(x - 16, 0, x + 16, 0);
      gr.addColorStop(0, 'rgba(0,0,0,0)');
      gr.addColorStop(0.5, 'rgba(0,0,0,0.5)');
      gr.addColorStop(1, 'rgba(0,0,0,0)');
      g.fillStyle = gr;
      g.fillRect(x - 16, 0, 32, 128);
    }
    for (let i = 0; i < 3000; i++) {
      g.fillStyle = rnd() < 0.5 ? 'rgba(200,150,255,0.06)' : 'rgba(0,0,0,0.08)';
      g.fillRect(rnd() * 512, rnd() * 128, 2, 2);
    }
    return c;
  };
  const seatMat = kit.std(0xffffff, 0.85, 0.0);
  seatMat.map = kit.texture(seatCanvas());
  seatMat.emissive.set(0x1a0a28);
  const seatGeo = new THREE.LatheGeometry([
    new THREE.Vector2(0.001, 0), new THREE.Vector2(0.25, 0), new THREE.Vector2(0.285, 0.02), new THREE.Vector2(0.292, 0.06),
    new THREE.Vector2(0.275, 0.105), new THREE.Vector2(0.2, 0.125), new THREE.Vector2(0.1, 0.13), new THREE.Vector2(0.001, 0.128),
  ], 36);
  instanced(seatGeo, seatMat, SN, (o, i) => o.position.set(stoolX[i], 0.65, SZ));
  const pipeGeo = new THREE.TorusGeometry(0.288, 0.008, 6, 36);
  pipeGeo.rotateX(PI / 2);
  instanced(pipeGeo, gold, SN, (o, i) => o.position.set(stoolX[i], 0.68, SZ));
  const pipeGeo2 = new THREE.TorusGeometry(0.272, 0.007, 6, 36);
  pipeGeo2.rotateX(PI / 2);
  instanced(pipeGeo2, gold, SN, (o, i) => o.position.set(stoolX[i], 0.755, SZ));
  instanced(new THREE.SphereGeometry(0.014, 8, 6), gold, SN * 5, (o, i) => {
    const s = Math.floor(i / 5), k = i % 5;
    if (k === 0) o.position.set(stoolX[s], 0.779, SZ);
    else {
      const a = (k - 1) * (PI / 2) + PI / 4;
      o.position.set(stoolX[s] + 0.13 * Math.cos(a), 0.775, SZ + 0.13 * Math.sin(a));
    }
  });
  for (let i = 0; i < SN; i++) kit.addCollider(stoolX[i], SZ, 0.28, 0.28);
  kit.addCollider(3.25, -8.2, 7.3, 3.2);

  // ================================================================= BACK-BAR
  const BBX = 3.75, BBW = 13.5;
  put(new THREE.BoxGeometry(BBW, 0.1, 0.7), blackGloss, BBX, 0.05, -10.65);
  put(new THREE.BoxGeometry(BBW, 0.9, 0.76), walnut, BBX, 0.55, -10.62);
  const doorGeo = own(new THREE.BoxGeometry(0.86, 0.82, 0.02));
  const nDoors = 15;
  const doors = new THREE.InstancedMesh(doorGeo, doorMat, nDoors);
  for (let i = 0; i < nDoors; i++) {
    dummy.position.set(BBX - BBW / 2 + 0.45 + i * 0.9, 0.56, -10.23);
    dummy.rotation.set(0, 0, 0);
    dummy.scale.set(1, 1, 1);
    dummy.updateMatrix();
    doors.setMatrixAt(i, dummy.matrix);
  }
  doors.instanceMatrix.needsUpdate = true;
  doors.frustumCulled = false;
  root.add(doors);
  instanced(new THREE.CylinderGeometry(0.009, 0.009, 0.16, 8), brass, nDoors, (o, i) => {
    o.position.set(BBX - BBW / 2 + 0.45 + i * 0.9 + (i % 2 ? -0.37 : 0.37), 0.74, -10.205);
  });
  put(new THREE.BoxGeometry(BBW + 0.06, 0.06, 0.84), marbleBack, BBX, 1.03, -10.58);
  put(new THREE.BoxGeometry(BBW + 0.06, 0.012, 0.01), brass, BBX, 0.994, -10.158);
  put(new THREE.BoxGeometry(BBW, 0.2, 0.03), marbleBack, BBX, 1.16, -10.985);
  // violet glow beneath the cabinet toe
  put(new THREE.BoxGeometry(BBW - 0.2, 0.01, 0.01), ledViolet, BBX, 0.105, -10.29);

  // mirror panels + gold pilasters
  const PIL0 = -2.9, PSTEP = 3.325;
  const mirrorGeo = own(new THREE.PlaneGeometry(PSTEP - 0.14, 3.24));
  for (let i = 0; i < 4; i++) mk(mirrorGeo, mirrorMat).position.set(PIL0 + PSTEP * (i + 0.5), 2.88, -10.965);
  instanced(new THREE.BoxGeometry(0.14, 3.4, 0.06), gold, 5, (o, i) => o.position.set(PIL0 + PSTEP * i, 2.9, -10.95));
  instanced(new THREE.BoxGeometry(0.012, 3.15, 0.01), ledViolet, 10, (o, i) => {
    const p = Math.floor(i / 2);
    o.position.set(PIL0 + PSTEP * p + (i % 2 ? 0.082 : -0.082), 2.88, -10.915);
  });
  put(new THREE.BoxGeometry(13.7, 0.14, 0.1), gold, BBX + 0.0, 4.57, -10.93);
  put(new THREE.BoxGeometry(13.9, 0.04, 0.15), gold, BBX, 4.665, -10.915);
  put(new THREE.BoxGeometry(13.7, 0.08, 0.08), gold, BBX, 1.24, -10.94);
  put(new THREE.BoxGeometry(13.3, 0.012, 0.02), ledViolet, BBX, 4.495, -10.9);

  // ---- glowing shelves
  const SHELF_Y = [1.7, 2.35, 3.0, 3.65];
  const shelfGlass = own(new THREE.MeshStandardMaterial({ color: 0xbfe0ff, roughness: 0.05, metalness: 0, transparent: true, opacity: 0.28, depthWrite: false }));
  const ledShelf = basic(0xffc27a);
  const shelfGlowMat = own(new THREE.MeshBasicMaterial({ color: 0xffa843, map: stripGlowTex, transparent: true, opacity: 0.5, blending: THREE.AdditiveBlending, depthWrite: false }));
  const shelfGlowGeo = own(new THREE.PlaneGeometry(13.2, 0.7));
  for (let t = 0; t < 4; t++) {
    const y = SHELF_Y[t];
    put(new THREE.BoxGeometry(13.2, 0.018, 0.3), shelfGlass, BBX, y, -10.8);
    put(new THREE.BoxGeometry(13.2, 0.024, 0.01), gold, BBX, y, -10.65);
    put(new THREE.BoxGeometry(13.0, 0.008, 0.01), ledShelf, BBX, y - 0.016, -10.68);
    mk(shelfGlowGeo, shelfGlowMat).position.set(BBX, y + 0.36, -10.93);
  }
  // brass upright supports in front of the pilasters
  instanced(new THREE.CylinderGeometry(0.007, 0.007, 2.15, 6), brass, 5, (o, i) => o.position.set(PIL0 + PSTEP * i, 2.7, -10.66));

  // ---- bottles (InstancedMesh per silhouette)
  type Prof = Array<[number, number]>;
  interface BType { prof: Prof; r: number; labY: number; labH: number; labR: number; cols: number[]; w: number[] }
  const types: BType[] = [
    { prof: [[0.001, 0], [0.043, 0], [0.045, 0.012], [0.045, 0.19], [0.037, 0.222], [0.016, 0.255], [0.017, 0.31], [0.001, 0.31]], r: 0.045, labY: 0.1, labH: 0.1, labR: 0.047, cols: [0xcfe3ea, 0x2a73c4, 0xd9a441, 0x7b3fb0, 0x1f6a3a, 0xe8e0c0], w: [0.1, 0.35, 0.2, 0.4, 0.45] },
    { prof: [[0.001, 0], [0.07, 0], [0.075, 0.014], [0.075, 0.13], [0.062, 0.17], [0.026, 0.19], [0.024, 0.225], [0.001, 0.225]], r: 0.075, labY: 0.08, labH: 0.08, labR: 0.077, cols: [0xb9651b, 0x8a4310, 0xd08a2c], w: [0.1, 0.2, 0.25, 0.3, 0.1] },
    { prof: [[0.001, 0], [0.037, 0], [0.039, 0.01], [0.039, 0.2], [0.032, 0.23], [0.014, 0.272], [0.014, 0.325], [0.001, 0.325]], r: 0.039, labY: 0.1, labH: 0.09, labR: 0.041, cols: [0x1d4a26, 0x6a1620, 0x34461f], w: [0.3, 0.15, 0.05, 0.0, 0.0] },
    { prof: [[0.001, 0], [0.047, 0], [0.05, 0.012], [0.05, 0.18], [0.04, 0.23], [0.019, 0.285], [0.019, 0.325], [0.001, 0.325]], r: 0.05, labY: 0.1, labH: 0.1, labR: 0.052, cols: [0x2a5a2a, 0x3a4a1c], w: [0.3, 0.1, 0.1, 0.0, 0.0] },
    { prof: [[0.001, 0], [0.062, 0], [0.072, 0.02], [0.075, 0.1], [0.06, 0.19], [0.026, 0.23], [0.022, 0.262], [0.001, 0.262]], r: 0.075, labY: 0.09, labH: 0.09, labR: 0.077, cols: [0xb8651b, 0xa04a14, 0xc9782a], w: [0.1, 0.2, 0.2, 0.1, 0.35] },
  ];
  // weights per tier [spirit, decanter, wine, champagne, cognac]
  const tierW: number[][] = [[0.2, 0.1, 0.3, 0.3, 0.1], [0.35, 0.2, 0.15, 0.1, 0.2], [0.4, 0.25, 0.05, 0.1, 0.2], [0.35, 0.3, 0, 0, 0.35]];
  const labelCols = [0xe9dcb8, 0xc9a24a, 0x15110f, 0xf2efe6, 0x7a1e2e];
  interface Slot { x: number; y: number; z: number; rot: number; c: number; l: number }
  const slots: Slot[][] = types.map(() => []);
  let bottleTotal = 0;
  for (let t = 0; t < 4; t++) {
    let x = -2.75 + rnd() * 0.1;
    const xMax = t === 3 ? 5.15 : 10.2;
    for (let guard = 0; guard < 200 && x < xMax && bottleTotal < 250; guard++) {
      let pick = rnd(), ty = 0;
      for (let k = 0; k < 5; k++) { pick -= tierW[t][k]; if (pick <= 0) { ty = k; break; } ty = k; }
      const bt = types[ty];
      x += bt.r;
      slots[ty].push({ x, y: SHELF_Y[t] + 0.009, z: -10.8 + (rnd() - 0.5) * 0.03, rot: rnd() * TAU, c: Math.floor(rnd() * bt.cols.length), l: Math.floor(rnd() * labelCols.length) });
      bottleTotal++;
      x += bt.r + 0.018 + rnd() * 0.06 + (rnd() < 0.08 ? 0.12 : 0);
    }
  }
  const bottleMat = kit.std(0xffffff, 0.12, 0.1);
  bottleMat.emissive.set(0x24160a);
  const labelMat = kit.std(0xffffff, 0.6, 0.1);
  labelMat.emissive.set(0x1c1710);
  const tmpCol = new THREE.Color();
  const stopperSlots: Slot[] = [];
  const foilSlots: Slot[] = [];
  for (let ty = 0; ty < 5; ty++) {
    const list = slots[ty], n = list.length, bt = types[ty];
    if (n === 0) continue;
    const pts = bt.prof.map((p) => new THREE.Vector2(p[0], p[1]));
    const body = instanced(new THREE.LatheGeometry(pts, 10), bottleMat, n, (o, i) => {
      o.position.set(list[i].x, list[i].y, list[i].z);
      o.rotation.y = list[i].rot;
    });
    const lg = new THREE.CylinderGeometry(bt.labR, bt.labR, bt.labH, 10, 1, true);
    lg.translate(0, bt.labY, 0);
    const lab = instanced(lg, labelMat, n, (o, i) => {
      o.position.set(list[i].x, list[i].y, list[i].z);
      o.rotation.y = list[i].rot;
    });
    for (let i = 0; i < n; i++) {
      body.setColorAt(i, tmpCol.set(bt.cols[list[i].c]));
      lab.setColorAt(i, tmpCol.set(labelCols[list[i].l]));
      if (ty === 4) stopperSlots.push(list[i]);
      if (ty === 3) foilSlots.push(list[i]);
    }
    if (body.instanceColor) body.instanceColor.needsUpdate = true;
    if (lab.instanceColor) lab.instanceColor.needsUpdate = true;
  }
  if (stopperSlots.length) {
    const crystal = own(new THREE.MeshStandardMaterial({ color: 0xe8f2ff, roughness: 0.05, metalness: 0.1, transparent: true, opacity: 0.8, emissive: new THREE.Color(0x30343a) }));
    instanced(new THREE.OctahedronGeometry(0.036, 1), crystal, stopperSlots.length, (o, i) => {
      o.position.set(stopperSlots[i].x, stopperSlots[i].y + 0.29, stopperSlots[i].z);
      o.scale.set(1, 1.15, 1);
    });
  }
  if (foilSlots.length) {
    const foilGeo = new THREE.CylinderGeometry(0.0215, 0.049, 0.13, 10, 1);
    foilGeo.translate(0, 0.265, 0);
    instanced(foilGeo, gold, foilSlots.length, (o, i) => o.position.set(foilSlots[i].x, foilSlots[i].y, foilSlots[i].z));
  }

  // ---- crystal glasses on the top shelf (right half)
  const glassMat = own(new THREE.MeshStandardMaterial({ color: 0xf2f6ff, roughness: 0.05, metalness: 0.1, transparent: true, opacity: 0.5, depthWrite: false, side: THREE.DoubleSide, emissive: new THREE.Color(0x2a2c34) }));
  const wineGlassGeo = new THREE.LatheGeometry([
    new THREE.Vector2(0.03, 0), new THREE.Vector2(0.03, 0.004), new THREE.Vector2(0.005, 0.011), new THREE.Vector2(0.004, 0.08),
    new THREE.Vector2(0.03, 0.105), new THREE.Vector2(0.037, 0.15), new THREE.Vector2(0.031, 0.195), new THREE.Vector2(0.03, 0.2),
  ], 8);
  const gx: number[] = [];
  for (let x = 5.5; x < 10.2; x += 0.115) gx.push(x);
  instanced(wineGlassGeo, glassMat, gx.length * 2, (o, i) => {
    const row = i % 2;
    o.position.set(gx[Math.floor(i / 2)] + row * 0.055, SHELF_Y[3] + 0.009, -10.8 + (row ? -0.07 : 0.06));
  });
  // champagne coupe tower on the bar top
  const coupeGeo = own(new THREE.LatheGeometry([
    new THREE.Vector2(0.03, 0), new THREE.Vector2(0.03, 0.004), new THREE.Vector2(0.006, 0.012), new THREE.Vector2(0.006, 0.07),
    new THREE.Vector2(0.03, 0.085), new THREE.Vector2(0.055, 0.108), new THREE.Vector2(0.06, 0.125),
  ], 12));
  const TWX = 7.9, TWZ = -6.15;
  put(new THREE.CylinderGeometry(0.3, 0.31, 0.014, 26), gold, TWX, 1.067, TWZ);
  const towerPos: number[][] = [];
  for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) towerPos.push([a * 0.14, 0, b * 0.14]);
  for (let a = 0; a < 2; a++) for (let b = 0; b < 2; b++) towerPos.push([(a - 0.5) * 0.14, 0.075, (b - 0.5) * 0.14]);
  towerPos.push([0, 0.15, 0]);
  instanced(coupeGeo, glassMat, towerPos.length, (o, i) => o.position.set(TWX + towerPos[i][0], 1.074 + towerPos[i][1], TWZ + towerPos[i][2]));
  const towerGlow = put(new THREE.PlaneGeometry(1.2, 1.2), addGlow(0xffd9a0, 0.3), TWX, 1.07, TWZ);
  towerGlow.rotation.x = -PI / 2;

  // ---- ornate gold espresso machine (on the back-bar top)
  const em = new THREE.Group();
  em.position.set(8.9, 1.06, -10.55);
  root.add(em);
  put(new THREE.BoxGeometry(0.84, 0.04, 0.5), blackGloss, 0, 0.02, 0, em);
  put(new THREE.BoxGeometry(0.76, 0.36, 0.46), gold, 0, 0.22, 0, em);
  const emDome = new THREE.CylinderGeometry(0.14, 0.14, 0.76, 18);
  emDome.rotateZ(PI / 2);
  put(emDome, gold, 0, 0.4, 0, em);
  put(new THREE.SphereGeometry(0.03, 10, 8), gold, 0, 0.57, 0, em);
  const gauge = new THREE.CylinderGeometry(0.05, 0.05, 0.012, 18);
  gauge.rotateX(PI / 2);
  put(gauge, basic(0xfff1d0), -0.2, 0.3, 0.236, em);
  put(gauge.clone(), basic(0xfff1d0), 0.2, 0.3, 0.236, em);
  put(new THREE.BoxGeometry(0.2, 0.012, 0.002), brass, -0.2, 0.3, 0.243, em);
  for (const sx of [-0.15, 0.15]) {
    put(new THREE.CylinderGeometry(0.045, 0.04, 0.06, 12), steel, sx, 0.15, 0.17, em);
    put(new THREE.BoxGeometry(0.03, 0.02, 0.17), blackGloss, sx, 0.13, 0.28, em);
  }
  put(new THREE.BoxGeometry(0.6, 0.015, 0.12), steel, 0, 0.055, 0.2, em);
  put(new THREE.BoxGeometry(0.78, 0.02, 0.02), brass, 0, 0.405, 0.235, em);
  put(new THREE.BoxGeometry(0.03, 0.03, 0.015), basic(0xff8a2a), 0.32, 0.3, 0.236, em);

  // ---- ice bucket with champagne
  const bucketGeo = new THREE.LatheGeometry([
    new THREE.Vector2(0.001, 0), new THREE.Vector2(0.09, 0), new THREE.Vector2(0.115, 0.02), new THREE.Vector2(0.14, 0.22),
    new THREE.Vector2(0.15, 0.24), new THREE.Vector2(0.138, 0.24), new THREE.Vector2(0.12, 0.2), new THREE.Vector2(0.001, 0.2),
  ], 22);
  const bucketMat = own(new THREE.MeshStandardMaterial({ color: 0xc8a24a, roughness: 0.25, metalness: 0.75, emissive: new THREE.Color(0x2e2009), side: THREE.DoubleSide }));
  put(bucketGeo, bucketMat, 5.6, 1.06, -10.45);
  const bucketIce = put(new THREE.SphereGeometry(0.125, 12, 8), kit.std(0xdff1fa, 0.2, 0.0), 5.6, 1.255, -10.45);
  bucketIce.scale.set(1, 0.35, 1);
  const bucketBottle = put(new THREE.LatheGeometry(types[3].prof.map((p) => new THREE.Vector2(p[0], p[1])), 10), kit.std(0x2a5a2a, 0.12, 0.1), 5.6, 1.15, -10.45);
  bucketBottle.rotation.z = 0.12;
  put(new THREE.CylinderGeometry(0.0215, 0.049, 0.13, 10, 1), gold, 5.6, 1.15 + 0.265, -10.45).rotation.z = 0.12;
  const iceCube = own(new THREE.BoxGeometry(0.04, 0.04, 0.04));
  const iceMat = own(new THREE.MeshStandardMaterial({ color: 0xe6f6ff, roughness: 0.05, metalness: 0.1, transparent: true, opacity: 0.7 }));
  for (let i = 0; i < 7; i++) {
    const c = mk(iceCube, iceMat);
    c.position.set(5.6 + (rnd() - 0.5) * 0.17, 1.27 + rnd() * 0.02, -10.45 + (rnd() - 0.5) * 0.17);
    c.rotation.set(rnd(), rnd(), rnd());
  }

  // ---- cocktail station (working-side counter)
  put(new THREE.BoxGeometry(1.0, 0.012, 0.36), ebony, 4.85, 1.036, -7.0);
  put(new THREE.BoxGeometry(1.02, 0.006, 0.012), brass, 4.85, 1.043, -6.82);
  put(new THREE.BoxGeometry(1.02, 0.006, 0.012), brass, 4.85, 1.043, -7.18);
  const jiggerGeo = own(new THREE.LatheGeometry([
    new THREE.Vector2(0.001, 0), new THREE.Vector2(0.018, 0), new THREE.Vector2(0.022, 0.02), new THREE.Vector2(0.034, 0.06),
    new THREE.Vector2(0.034, 0.064), new THREE.Vector2(0.032, 0.064), new THREE.Vector2(0.02, 0.022), new THREE.Vector2(0.001, 0.004),
  ], 12));
  const jiggerMat = own(new THREE.MeshStandardMaterial({ color: 0xc8a24a, roughness: 0.25, metalness: 0.75, emissive: new THREE.Color(0x2e2009), side: THREE.DoubleSide }));
  mk(jiggerGeo, jiggerMat).position.set(4.5, 1.042, -7.05);
  const j2 = mk(jiggerGeo, jiggerMat);
  j2.position.set(4.6, 1.106, -7.05);
  j2.rotation.x = PI;
  const strainer = put(new THREE.TorusGeometry(0.05, 0.004, 6, 20), steel, 4.95, 1.045, -6.95);
  strainer.rotation.x = PI / 2;
  put(new THREE.CylinderGeometry(0.048, 0.048, 0.003, 18), steel, 4.95, 1.044, -6.95);
  put(new THREE.BoxGeometry(0.1, 0.006, 0.014), steel, 5.05, 1.045, -6.95);
  const spoon = new THREE.CylinderGeometry(0.003, 0.003, 0.26, 6);
  spoon.rotateZ(PI / 2);
  put(spoon, brass, 5.0, 1.044, -7.12).rotation.y = 0.2;
  put(new THREE.SphereGeometry(0.01, 8, 6), brass, 5.13, 1.046, -7.15);
  const bitMat = kit.std(0x3a1e0e, 0.3, 0.1);
  instanced(new THREE.CylinderGeometry(0.02, 0.022, 0.09, 10), bitMat, 3, (o, i) => o.position.set(5.2 + i * 0.05, 1.087, -6.88));
  instanced(new THREE.CylinderGeometry(0.0205, 0.0205, 0.03, 10), kit.std(0xf0e6cc, 0.5, 0.0), 3, (o, i) => o.position.set(5.2 + i * 0.05, 1.087, -6.88));
  instanced(new THREE.CylinderGeometry(0.009, 0.012, 0.025, 8), kit.std(0xeeeeee, 0.4, 0.2), 3, (o, i) => o.position.set(5.2 + i * 0.05, 1.145, -6.88));

  // ---- sign
  put(new THREE.BoxGeometry(6.1, 0.66, 0.03), kit.std(0x2a0f3a, 0.9, 0.0), BBX, 5.03, -10.975);
  put(new THREE.BoxGeometry(6.16, 0.025, 0.045), gold, BBX, 5.375, -10.965);
  put(new THREE.BoxGeometry(6.16, 0.025, 0.045), gold, BBX, 4.69, -10.965);
  put(new THREE.BoxGeometry(0.025, 0.7, 0.045), gold, BBX - 3.07, 5.03, -10.965);
  put(new THREE.BoxGeometry(0.025, 0.7, 0.045), gold, BBX + 3.07, 5.03, -10.965);
  {
    const [sc, sg] = kit.canvas(1024, 104);
    sg.clearRect(0, 0, 1024, 104);
    const text = 'The Velvet Room';
    const fam = '"Brush Script MT","Snell Roundhand","Segoe Script","Lucida Handwriting",cursive';
    let fs = 78;
    sg.font = 'italic ' + fs + 'px ' + fam;
    while (sg.measureText(text).width > 1024 * 0.8 && fs > 20) {
      fs -= 2;
      sg.font = 'italic ' + fs + 'px ' + fam;
    }
    sg.textAlign = 'center';
    sg.textBaseline = 'middle';
    sg.shadowColor = '#ff9d2e';
    sg.shadowBlur = 22;
    sg.fillStyle = '#ffcf6a';
    sg.fillText(text, 512, 54);
    sg.shadowBlur = 8;
    sg.fillText(text, 512, 54);
    sg.shadowBlur = 0;
    const gr = sg.createLinearGradient(0, 20, 0, 90);
    gr.addColorStop(0, '#fff3c4');
    gr.addColorStop(0.5, '#f0c050');
    gr.addColorStop(1, '#c58a24');
    sg.fillStyle = gr;
    sg.fillText(text, 512, 54);
    const signMat = basic(0xffffff, { map: kit.texture(sc), transparent: true, depthWrite: false });
    put(new THREE.PlaneGeometry(5.5, 0.56), signMat, BBX, 5.03, -10.945);
    const sg2 = put(new THREE.PlaneGeometry(8, 1.6), addGlow(0xff9a3a, 0.28), BBX, 5.03, -10.955);
    sg2.renderOrder = 1;
  }

  // ================================================================= THE BARTENDER
  const MX = 3.3, MZ = -7.75, MY = 0.02;
  const man = new THREE.Group();
  man.name = 'Bartender';
  man.position.set(MX, MY, MZ);
  root.add(man);
  const skinM = kit.std(0xdca07a, 0.55, 0.0);
  const shirtM = kit.std(0xf4f1ea, 0.7, 0.0);
  const vestM = kit.std(0x121014, 0.4, 0.15);
  vestM.side = THREE.DoubleSide;
  const trouserM = kit.std(0x141216, 0.7, 0.0);
  const shoeM = kit.std(0x050505, 0.25, 0.3);
  const hairM = kit.std(0x15100e, 0.4, 0.2);
  const apronM = kit.std(0x2a1d28, 0.8, 0.0);
  const darkM = kit.std(0x120c0c, 0.6, 0.0);
  const goldM = gold;

  // legs, shoes, pelvis, apron
  const legGeo = own(new THREE.CapsuleGeometry(0.075, 0.7, 4, 10));
  const shoeGeo = own(new THREE.BoxGeometry(0.1, 0.07, 0.27));
  for (const sx of [-0.095, 0.095]) {
    mk(legGeo, trouserM, man).position.set(sx, 0.47, 0);
    mk(shoeGeo, shoeM, man).position.set(sx, 0.045, 0.045);
  }
  const pelvis = put(new THREE.CylinderGeometry(0.165, 0.17, 0.14, 18), trouserM, 0, 0.86, 0, man);
  pelvis.scale.z = 0.65;
  put(new THREE.BoxGeometry(0.34, 0.5, 0.012), apronM, 0, 0.72, 0.124, man);
  put(new THREE.BoxGeometry(0.34, 0.012, 0.014), goldM, 0, 0.965, 0.126, man);
  put(new THREE.BoxGeometry(0.1, 0.09, 0.008), kit.std(0x3a2a38, 0.8, 0), 0, 0.62, 0.132, man);

  // torso (pivot at the hips)
  const torso = new THREE.Group();
  torso.name = 'torso';
  torso.position.set(0, 0.92, 0);
  man.add(torso);
  const chest = put(new THREE.CylinderGeometry(0.18, 0.15, 0.52, 20), shirtM, 0, 0.26, 0, torso);
  chest.scale.z = 0.62;
  const vest = put(new THREE.CylinderGeometry(0.18, 0.157, 0.46, 20, 1, true, -2.1, 4.2), vestM, 0, 0.24, 0, torso);
  vest.scale.z = 0.62;
  const waistBand = put(new THREE.CylinderGeometry(0.16, 0.16, 0.05, 20), apronM, 0, 0.035, 0, torso);
  waistBand.scale.z = 0.66;
  // shirt front V
  const vShape = new THREE.Shape();
  vShape.moveTo(-0.075, 0.47);
  vShape.lineTo(0.075, 0.47);
  vShape.lineTo(0, 0.27);
  vShape.closePath();
  put(new THREE.ShapeGeometry(vShape), shirtM, 0, 0, 0.1135, torso);
  // gold buttons (instanced) + watch chain
  instanced(new THREE.SphereGeometry(0.0105, 8, 6), goldM, 5, (o, i) => {
    const y = 0.07 + i * 0.07;
    const rad = 0.157 + (0.023 * (y - 0.01)) / 0.46 + 0.006;
    o.position.set(0, y, rad * 0.62 + 0.007);
  }, torso);
  const chain = put(new THREE.TorusGeometry(0.05, 0.0035, 6, 16, PI), goldM, -0.055, 0.25, 0.12, torso);
  chain.rotation.z = PI;
  put(new THREE.SphereGeometry(0.012, 8, 6), goldM, -0.055, 0.198, 0.122, torso);
  put(new THREE.SphereGeometry(0.0085, 8, 6), goldM, -0.105, 0.253, 0.112, torso);
  // collar + bow tie
  const collarGeo = new THREE.TorusGeometry(0.053, 0.014, 6, 18);
  collarGeo.rotateX(PI / 2);
  put(collarGeo, shirtM, 0, 0.515, 0, torso);
  const wingGeo = own(new THREE.ConeGeometry(0.028, 0.056, 8));
  const wl = mk(wingGeo, darkM, torso);
  wl.position.set(-0.03, 0.5, 0.108);
  wl.rotation.z = -PI / 2;
  const wr2 = mk(wingGeo, darkM, torso);
  wr2.position.set(0.03, 0.5, 0.108);
  wr2.rotation.z = PI / 2;
  put(new THREE.SphereGeometry(0.0125, 8, 6), darkM, 0, 0.5, 0.113, torso);

  // neck + head
  const neck = new THREE.Group();
  neck.name = 'neck';
  neck.position.set(0, 0.5, 0);
  torso.add(neck);
  put(new THREE.CylinderGeometry(0.045, 0.05, 0.1, 12), skinM, 0, 0.04, 0, neck);
  const head = new THREE.Group();
  head.name = 'head';
  head.position.set(0, 0.075, 0);
  neck.add(head);
  const face = new THREE.Group();
  face.position.set(0, 0.115, 0);
  head.add(face);
  const skull = put(new THREE.SphereGeometry(0.105, 28, 20), skinM, 0, 0, 0, face);
  skull.scale.set(0.92, 1.13, 1.0);
  const jaw = put(new THREE.SphereGeometry(0.07, 18, 12), skinM, 0, -0.07, 0.025, face);
  jaw.scale.set(0.95, 0.8, 0.9);
  for (const sx of [-1, 1]) {
    const ear = put(new THREE.SphereGeometry(0.02, 10, 8), skinM, sx * 0.097, -0.005, -0.006, face);
    ear.scale.set(0.5, 1.1, 0.8);
  }
  const nose = put(new THREE.SphereGeometry(0.018, 10, 8), skinM, 0, -0.012, 0.1, face);
  nose.scale.set(0.9, 1.15, 1.2);
  // eyes (groups so they can blink by scaling)
  const eyeWhiteGeo = own(new THREE.SphereGeometry(0.0155, 12, 10));
  const irisGeo = own(new THREE.SphereGeometry(0.0085, 10, 8));
  const eyeWhiteM = kit.std(0xf8f6f2, 0.3, 0.0);
  const irisM = kit.std(0x3a2314, 0.3, 0.0);
  const eyes: THREE.Group[] = [];
  for (const sx of [-1, 1]) {
    const eg = new THREE.Group();
    eg.position.set(sx * 0.04, 0.018, 0.086);
    face.add(eg);
    mk(eyeWhiteGeo, eyeWhiteM, eg);
    mk(irisGeo, irisM, eg).position.set(0, 0, 0.0105);
    eyes.push(eg);
    const brow = put(new THREE.BoxGeometry(0.036, 0.0075, 0.01), hairM, sx * 0.041, 0.05, 0.088, face);
    brow.rotation.z = -sx * 0.14;
    // friendly cheek tint
    const cheek = put(new THREE.SphereGeometry(0.02, 8, 6), kit.std(0xd88a6c, 0.6, 0), sx * 0.062, -0.03, 0.078, face);
    cheek.scale.set(1, 0.7, 0.35);
  }
  // smile + moustache
  const smileGeo = new THREE.TorusGeometry(0.02, 0.0028, 6, 12, PI);
  put(smileGeo, kit.std(0x7a2b2b, 0.5, 0), 0, -0.05, 0.0925, face).rotation.z = PI;
  const mouGeo = own(new THREE.CapsuleGeometry(0.007, 0.034, 4, 8));
  const mL = mk(mouGeo, hairM, face);
  mL.position.set(-0.019, -0.034, 0.099);
  mL.rotation.z = PI / 2 + 0.25;
  const mR = mk(mouGeo, hairM, face);
  mR.position.set(0.019, -0.034, 0.099);
  mR.rotation.z = PI / 2 - 0.25;
  // slicked-back hair
  const hair = put(new THREE.SphereGeometry(0.112, 28, 16, 0, TAU, 0, PI * 0.5), hairM, 0, 0.004, -0.008, face);
  hair.scale.set(0.92, 1.13, 1.0);
  hair.rotation.x = -0.55;
  for (const sx of [-1, 1]) put(new THREE.BoxGeometry(0.01, 0.04, 0.03), hairM, sx * 0.09, 0.02, 0.02, face);

  // arms
  interface Arm { sh: THREE.Group; el: THREE.Group; wr: THREE.Group; hold: THREE.Group }
  const upperGeo = own(new THREE.CapsuleGeometry(0.043, 0.2, 4, 10));
  const foreGeo = own(new THREE.CapsuleGeometry(0.036, 0.17, 4, 10));
  const palmGeo = own(new THREE.CapsuleGeometry(0.028, 0.05, 4, 8));
  const thumbGeo = own(new THREE.CapsuleGeometry(0.0115, 0.032, 4, 6));
  const fingerGeo = own(new THREE.CapsuleGeometry(0.0085, 0.03, 3, 6));
  const rollGeo = own(new THREE.TorusGeometry(0.047, 0.013, 6, 14));
  rollGeo.rotateX(PI / 2);
  const shoulderGeo = own(new THREE.SphereGeometry(0.066, 12, 10));
  const elbowGeo = own(new THREE.SphereGeometry(0.039, 10, 8));
  const buildArm = (side: number, name: string): Arm => {
    const sh = new THREE.Group();
    sh.name = 'shoulder' + name;
    sh.position.set(side * 0.235, 0.465, 0);
    torso.add(sh);
    mk(shoulderGeo, shirtM, sh);
    mk(upperGeo, shirtM, sh).position.y = -0.145;
    mk(rollGeo, shirtM, sh).position.y = -0.262;
    const el = new THREE.Group();
    el.name = 'elbow' + name;
    el.position.set(0, -0.29, 0);
    sh.add(el);
    mk(elbowGeo, skinM, el);
    mk(foreGeo, skinM, el).position.y = -0.125;
    const wr = new THREE.Group();
    wr.name = 'wrist' + name;
    wr.position.set(0, -0.247, 0);
    el.add(wr);
    const palm = mk(palmGeo, skinM, wr);
    palm.position.y = -0.05;
    palm.scale.set(1.15, 1, 0.7);
    const th = mk(thumbGeo, skinM, wr);
    th.position.set(-side * 0.03, -0.045, 0.012);
    th.rotation.z = -side * 0.3;
    for (let f = 0; f < 3; f++) {
      const fg = mk(fingerGeo, skinM, wr);
      fg.position.set(side * (-0.012 + f * 0.014), -0.105, 0.006);
    }
    const hold = new THREE.Group();
    hold.position.set(0, -0.075, 0.02);
    wr.add(hold);
    return { sh, el, wr, hold };
  };
  const armL = buildArm(1, 'L'); // his left hand is at +x (he faces +z)
  const armR = buildArm(-1, 'R');

  // ---- animated props
  const glassHeld = new THREE.Group();
  armL.hold.add(glassHeld);
  const hg = mk(wineGlassGeo, glassMat, glassHeld);
  hg.position.set(0, -0.06, 0.03);
  hg.scale.setScalar(1.15);
  const clothHeld = new THREE.Group();
  armR.hold.add(clothHeld);
  const clothMesh = put(new THREE.BoxGeometry(0.15, 0.004, 0.11), kit.std(0xfdfbf6, 0.9, 0), 0, 0.02, 0.05, clothHeld);
  clothMesh.rotation.x = 0.25;
  const shakerGeo = own(new THREE.LatheGeometry([
    new THREE.Vector2(0.001, 0), new THREE.Vector2(0.03, 0), new THREE.Vector2(0.034, 0.02), new THREE.Vector2(0.04, 0.11),
    new THREE.Vector2(0.037, 0.13), new THREE.Vector2(0.03, 0.145), new THREE.Vector2(0.03, 0.18), new THREE.Vector2(0.012, 0.205),
    new THREE.Vector2(0.012, 0.222), new THREE.Vector2(0.02, 0.228), new THREE.Vector2(0.001, 0.234),
  ], 14));
  const shakerMat = kit.std(0xd8dade, 0.18, 0.85);
  shakerMat.emissive.set(0x202226);
  const shakerHeld = new THREE.Group();
  armR.hold.add(shakerHeld);
  mk(shakerGeo, shakerMat, shakerHeld).position.set(0, -0.08, 0);
  const shakerParked = mk(shakerGeo, shakerMat, root);
  const SKX = MX - 0.22, SKY = MY + 1.01, SKZ = MZ + 0.5;
  shakerParked.position.set(SKX, SKY, SKZ);
  // coupe + liquid + pour stream
  const coupe = new THREE.Group();
  root.add(coupe);
  mk(coupeGeo, glassMat, coupe);
  const liquid = put(new THREE.CylinderGeometry(0.052, 0.04, 0.012, 14), basic(0xf3d79a), 0, 0.105, 0, coupe);
  liquid.scale.y = 0.001;
  const stream = put(new THREE.CylinderGeometry(0.004, 0.004, 0.1, 6), basic(0xf3d79a), 0, 0, 0, root);
  stream.visible = false;
  coupe.visible = false;
  glassHeld.visible = false;
  clothHeld.visible = false;
  shakerHeld.visible = false;

  // ================================================================= LIGHTS
  const lightA = new THREE.PointLight(0xffb066, 14, 9, 2);
  lightA.position.set(3.3, 3.0, -7.0);
  lightA.userData['lounge'] = true;
  lightA.castShadow = false;
  root.add(lightA);
  const lightB = new THREE.PointLight(0xc79bff, 10, 9, 2);
  lightB.position.set(3.75, 2.7, -9.4);
  lightB.userData['lounge'] = true;
  lightB.castShadow = false;
  root.add(lightB);

  // ================================================================= ANIMATION
  const L1 = 0.29, L2 = 0.322;
  const qT = new THREE.Quaternion(), qS = new THREE.Quaternion(), qE = new THREE.Quaternion(), qQ = new THREE.Quaternion(), qTilt = new THREE.Quaternion();
  const AX = new THREE.Vector3(1, 0, 0);

  /** Planar two-bone IK in the torso's sagittal plane; (y, z) are in the man's local frame, az = inward abduction. */
  const solveArm = (arm: Arm, side: number, y: number, z: number, az: number, lean: number): void => {
    const c = Math.cos(lean), s = Math.sin(lean);
    const py = y - 0.92;
    const ly = py * c + z * s;
    const lz = -py * s + z * c;
    const dy = ly - 0.465, dz = lz;
    const k = Math.cos(az);
    const l1 = L1 * k, l2 = L2 * k;
    const d = Math.sqrt(dy * dy + dz * dz);
    const maxD = (l1 + l2) * 0.998, minD = Math.abs(l1 - l2) + 0.03;
    const dd = d > maxD ? maxD : d < minD ? minD : d;
    const cb = clamp((dd * dd - l1 * l1 - l2 * l2) / (2 * l1 * l2), -1, 1);
    const beta = Math.acos(cb);
    const phiT = Math.atan2(dz, -dy);
    const phi1 = phiT - Math.atan2(l2 * Math.sin(beta), l1 + l2 * Math.cos(beta));
    arm.sh.rotation.set(-phi1, 0, side < 0 ? az : -az);
    arm.el.rotation.set(-beta, 0, 0);
  };
  /** Keep a held prop world-upright (plus an extra tilt about x). */
  const uprightHolder = (arm: Arm, holder: THREE.Object3D, tilt: number): void => {
    qT.setFromEuler(torso.rotation);
    qS.setFromEuler(arm.sh.rotation);
    qE.setFromEuler(arm.el.rotation);
    qQ.copy(qT).multiply(qS).multiply(qE).invert();
    qTilt.setFromAxisAngle(AX, tilt);
    holder.quaternion.copy(qQ).multiply(qTilt);
  };
  const sample3 = (keys: number[], t: number, out: number[]): void => {
    const n = keys.length / 4;
    let i = 0;
    while (i < n - 2 && t >= keys[(i + 1) * 4]) i++;
    const a = i * 4, b = a + 4;
    const span = keys[b] - keys[a];
    const u = span > 0 ? smooth01((t - keys[a]) / span) : 1;
    out[0] = keys[a + 1] + (keys[b + 1] - keys[a + 1]) * u;
    out[1] = keys[a + 2] + (keys[b + 2] - keys[a + 2]) * u;
    out[2] = keys[a + 3] + (keys[b + 3] - keys[a + 3]) * u;
  };
  const sample1 = (keys: number[], t: number): number => {
    const n = keys.length / 2;
    let i = 0;
    while (i < n - 2 && t >= keys[(i + 1) * 2]) i++;
    const a = i * 2, b = a + 2;
    const span = keys[b] - keys[a];
    const u = span > 0 ? smooth01((t - keys[a]) / span) : 1;
    return keys[a + 1] + (keys[b + 1] - keys[a + 1]) * u;
  };
  // keys: time, y (man-local height), z (forward), inward abduction
  const keysL = [
    0, 1.12, 0.32, 0.45, 4.3, 1.12, 0.32, 0.45, 5.0, 1.04, 0.45, 0.2, 10.8, 1.04, 0.45, 0.2,
    11.3, 1.1, 0.4, 0.5, 12.0, 1.06, 0.56, 0.5, 12.5, 1.1, 0.45, 0.4, 13.3, 0.98, 0.28, 0.35, 14.0, 1.12, 0.32, 0.45,
  ];
  const keysR = [
    0, 1.08, 0.32, 0.45, 4.3, 1.08, 0.32, 0.45, 5.0, 1.1, 0.5, 0.0, 5.7, 1.1, 0.5, 0.0,
    6.4, 1.4, 0.26, -0.15, 9.5, 1.4, 0.26, -0.15, 10.1, 1.2, 0.38, 0.3, 11.0, 1.2, 0.38, 0.3,
    11.6, 1.1, 0.5, 0.0, 12.3, 1.1, 0.5, 0.0, 12.9, 0.98, 0.28, 0.35, 13.6, 0.98, 0.28, 0.35, 14.0, 1.08, 0.32, 0.45,
  ];
  const leanKeys = [0, 0.12, 4.6, 0.12, 5.2, 0.3, 5.9, 0.3, 6.4, 0.1, 9.5, 0.1, 10.0, 0.25, 11.0, 0.28, 11.8, 0.32, 12.3, 0.15, 12.8, 0.5, 13.4, 0.5, 14.0, 0.12];
  const yawKeys = [0, 0, 12.3, 0, 12.9, -0.26, 13.5, -0.26, 14.0, 0];
  const ampKeys = [0, 0, 0.7, 0.55, 4.0, 0.55, 4.9, 0, 14.0, 0];
  const pitchKeys = [0, 0.05, 4.4, 0.05, 5.0, 0.25, 5.7, 0.3, 6.4, 0.05, 9.6, 0.05, 10.1, 0.35, 11.0, 0.3, 11.8, 0.2, 12.4, 0.0, 13.0, 0.35, 13.5, 0.35, 14.0, 0.05];
  const oL = [0, 0, 0], oR = [0, 0, 0];
  const SHAKE_W = TAU * 3.6;

  kit.onUpdate((_dt: number, time: number) => {
    const ct = time - Math.floor(time / 14) * 14;

    // --- torso / body
    const lean = sample1(leanKeys, ct);
    const shEnv = smooth01((ct - 6.3) / 0.35) * (1 - smooth01((ct - 9.4) / 0.35));
    const sw = Math.sin(SHAKE_W * ct);
    torso.position.y = 0.92 + 0.003 * Math.sin(time * 1.7) + 0.01 * shEnv * Math.abs(sw);
    torso.rotation.set(lean, 0.1 * shEnv * Math.sin(SHAKE_W * ct * 0.5), 0.07 * shEnv * sw);
    man.rotation.y = 0.035 * Math.sin(time * 0.37);

    // --- arms
    sample3(keysL, ct, oL);
    sample3(keysR, ct, oR);
    const pw = smooth01(ct / 0.6) * (1 - smooth01((ct - 4.2) / 0.6));
    const pourEnv = smooth01((ct - 9.95) / 0.45) * (1 - smooth01((ct - 10.85) / 0.4));
    oR[0] += 0.07 * shEnv * sw + 0.015 * pw * Math.sin(ct * 9);
    oR[1] += 0.03 * shEnv * Math.cos(SHAKE_W * ct) + 0.012 * pw * Math.cos(ct * 9);
    oL[0] += 0.006 * pw * Math.sin(ct * 5);
    solveArm(armL, 1, oL[0], oL[1], oL[2], lean);
    solveArm(armR, -1, oR[0], oR[1], oR[2], lean);

    // --- props held in the hands
    const glassS = smooth01(ct / 0.4) * (1 - smooth01((ct - 4.4) / 0.4));
    glassHeld.visible = glassS > 0.01;
    clothHeld.visible = glassS > 0.01;
    glassHeld.scale.setScalar(glassS > 0.001 ? glassS : 0.001);
    clothHeld.scale.setScalar(glassS > 0.001 ? glassS : 0.001);
    hg.rotation.y = ct * 2.2;
    clothMesh.rotation.y = 0.5 * Math.sin(ct * 9);
    uprightHolder(armL, glassHeld, 0);
    uprightHolder(armR, clothHeld, 0.1);
    const heldOn = ct >= 5.7 && ct < 11.6;
    shakerHeld.visible = heldOn;
    shakerParked.visible = !heldOn;
    if (heldOn) uprightHolder(armR, shakerHeld, 0.28 * shEnv * sw + 1.15 * pourEnv);

    // --- coupe
    const cx = MX - 0.05;
    let zl = 0.5, cs = 0, lq = 0;
    if (ct < 2.0) {
      zl = 1.62;
      cs = 1 - smooth01((ct - 1.4) / 0.5);
      lq = 1;
    } else if (ct >= 9.6) {
      cs = smooth01((ct - 9.6) / 0.3);
      if (ct < 11.4) zl = 0.5;
      else if (ct < 12.0) zl = 0.5 + 0.14 * smooth01((ct - 11.4) / 0.6);
      else {
        const u = clamp((ct - 12.0) / 1.3, 0, 1);
        zl = 0.64 + 0.98 * (1 - (1 - u) * (1 - u));
      }
      lq = smooth01((ct - 10.4) / 0.6);
    }
    coupe.visible = cs > 0.01;
    if (coupe.visible) {
      const yl = 1.01 + 0.03 * smooth01((zl - 1.18) / 0.12);
      coupe.position.set(cx, MY + yl, MZ + zl);
      coupe.scale.setScalar(cs);
      liquid.scale.y = lq > 0.001 ? lq : 0.001;
      stream.visible = pourEnv > 0.55 && ct < 11.0;
      stream.position.set(cx, MY + yl + 0.19, MZ + zl);
    } else {
      stream.visible = false;
    }

    // --- head: look around, nod, bow toward the door
    const amp = sample1(ampKeys, ct);
    const yaw = sample1(yawKeys, ct) + amp * Math.sin(ct * 1.3);
    const pitch = sample1(pitchKeys, ct) + 0.1 * (amp / 0.55) * Math.sin(ct * 0.8);
    neck.rotation.set(pitch * 0.35, yaw * 0.35, 0);
    head.rotation.set(pitch * 0.65, yaw * 0.65, 0.04 * Math.sin(ct * 0.8) * (amp / 0.55));

    // --- blink
    const bp = (time % 3.7) / 0.16;
    const blink = bp < 1 ? 1 - 0.93 * Math.sin(bp * PI) : 1;
    eyes[0].scale.y = blink;
    eyes[1].scale.y = blink;

    // --- gentle ambience flicker
    sprMat.opacity = 0.8 + 0.04 * Math.sin(time * 3.1);
    lightA.intensity = 14 + 0.5 * Math.sin(time * 2.3);
    poolMatA.opacity = 0.52 + 0.04 * Math.sin(time * 0.7);
  });
};
