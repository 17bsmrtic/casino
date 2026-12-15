import * as THREE from 'three';
import { createDealer, createStaticArm, makeCanvas, Own } from '../shared/casino-look';
import { FRUITS, FruitId, SEGMENTS, SEGMENT_COUNT } from './fruit-wheel.models';

/**
 * The fruit wheel station: a lit upright wheel on a stand, a betting table in front of it
 * and a dealer standing between the two. Built in metres, facing +z, origin on the floor.
 * It is used both on the casino floor and in the fruit wheel game.
 */

export const WHEEL_RADIUS = 1.5;
export const WHEEL_CENTER = new THREE.Vector3(0, 2.5, -1.15);
export const TABLE_TOP = 0.95;
export const SEGMENT_ANGLE = (Math.PI * 2) / SEGMENT_COUNT;

export type LightMode = 'idle' | 'spin' | 'win';

export interface FruitStation {
  group: THREE.Group;
  /** Rotates about z; rotation.z = -R when the wheel has turned R radians clockwise. */
  wheel: THREE.Group;
  /** Where each fruit's betting circle is, in station space (on the table top). */
  spots: Record<FruitId, THREE.Vector3>;
  update(time: number, mode: LightMode): void;
  /** Swings the pointer's flapper as pegs pass. `speed` is the wheel speed in radians/second. */
  flap(angle: number, speed: number): void;
}

const EMOJI_FONT = '"Segoe UI Emoji","Apple Color Emoji","Noto Color Emoji",sans-serif';

function shadeHex(hex: string, amount: number): string {
  const n = parseInt(hex.slice(1), 16);
  const mix = (c: number) => Math.round(amount >= 0 ? c + (255 - c) * amount : c * (1 + amount));
  return `rgb(${mix((n >> 16) & 255)},${mix((n >> 8) & 255)},${mix(n & 255)})`;
}

function wheelFaceCanvas(): HTMLCanvasElement {
  const size = 2048;
  const [canvas, g] = makeCanvas(3072, 3072);
  g.scale(3072 / size, 3072 / size); // draw in 2048-unit coordinates, at 1.5x resolution
  const c = size / 2;
  const outer = c - 8;
  const rimInner = outer - 112; // coloured identification band
  const inner = 700; // pale centre disc; wedges only live in the outer band

  // 1. wedges: clean light background so the fruit stands out, coloured rim band per fruit
  SEGMENTS.forEach((id, i) => {
    const fruit = FRUITS.find((f) => f.id === id)!;
    const a0 = -Math.PI / 2 + i * SEGMENT_ANGLE;
    const a1 = a0 + SEGMENT_ANGLE;
    g.beginPath();
    g.arc(c, c, outer, a0, a1);
    g.arc(c, c, inner, a1, a0, true);
    g.closePath();
    g.fillStyle = i % 2 ? '#ffffff' : shadeHex(fruit.color, 0.88);
    g.fill();
    // coloured band at the rim
    g.beginPath();
    g.arc(c, c, outer, a0, a1);
    g.arc(c, c, rimInner, a1, a0, true);
    g.closePath();
    g.fillStyle = fruit.color;
    g.fill();
  });
  // bold wedge dividers
  g.strokeStyle = '#2a1a14';
  g.lineWidth = 5;
  for (let i = 0; i < SEGMENTS.length; i++) {
    const a = -Math.PI / 2 + i * SEGMENT_ANGLE;
    g.beginPath();
    g.moveTo(c + Math.cos(a) * inner, c + Math.sin(a) * inner);
    g.lineTo(c + Math.cos(a) * outer, c + Math.sin(a) * outer);
    g.stroke();
  }

  // 2. one big fruit per wedge, upright along its spoke, with a soft dark outline
  g.textAlign = 'center';
  g.textBaseline = 'alphabetic';
  g.font = `88px ${EMOJI_FONT}`;
  const iconRadius = rimInner - 78;
  SEGMENTS.forEach((id, i) => {
    const fruit = FRUITS.find((f) => f.id === id)!;
    const mid = (i + 0.5) * SEGMENT_ANGLE;
    // every glyph sits differently on its baseline, so centre each one by its measured bounds
    const m = g.measureText(fruit.emoji);
    const dy = (m.actualBoundingBoxAscent - m.actualBoundingBoxDescent) / 2;
    const dx = (m.actualBoundingBoxLeft - m.actualBoundingBoxRight) / 2;
    g.save();
    g.translate(c, c);
    g.rotate(mid);
    g.shadowColor = 'rgba(30,15,5,0.7)';
    g.shadowBlur = 8;
    g.fillText(fruit.emoji, dx, -iconRadius + dy);
    g.restore();
  });

  // outer rim ring
  g.beginPath();
  g.arc(c, c, outer - 3, 0, Math.PI * 2);
  g.strokeStyle = '#2a1a14';
  g.lineWidth = 8;
  g.stroke();

  // 3. pale centre with a gold ring
  const grad = g.createRadialGradient(c, c, 30, c, c, inner);
  grad.addColorStop(0, '#fffaf0');
  grad.addColorStop(1, '#eadcb6');
  g.beginPath();
  g.arc(c, c, inner, 0, Math.PI * 2);
  g.fillStyle = grad;
  g.fill();
  g.strokeStyle = '#d2a94f';
  g.lineWidth = 22;
  g.stroke();
  g.fillStyle = 'rgba(120,80,20,0.7)';
  g.font = `700 150px Georgia, serif`;
  for (const [text, ang] of [['FRUIT', Math.PI / 6], ['WHEEL', Math.PI / 6 + Math.PI]] as const) {
    g.save();
    g.translate(c, c);
    g.rotate(ang);
    g.fillText(text, 0, -330);
    g.restore();
  }
  return canvas;
}

function layoutCanvas(): HTMLCanvasElement {
  // 500 px per metre: the table top is 2.2 m x 0.9 m
  const [canvas, g] = makeCanvas(1100, 450);
  g.fillStyle = '#0f4a35';
  g.fillRect(0, 0, 1100, 450);
  g.strokeStyle = 'rgba(210,169,79,0.8)';
  g.lineWidth = 5;
  g.strokeRect(14, 14, 1072, 422);
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  FRUITS.forEach((fruit, i) => {
    const x = 190 + (i % 3) * 360;
    const y = i < 3 ? 125 : 325;
    g.beginPath();
    g.arc(x, y, 84, 0, Math.PI * 2);
    g.fillStyle = 'rgba(0,0,0,0.22)';
    g.fill();
    g.strokeStyle = fruit.color;
    g.lineWidth = 8;
    g.stroke();
    g.font = `66px ${EMOJI_FONT}`;
    g.fillStyle = '#fff';
    g.fillText(fruit.emoji, x, y - 14);
    g.fillStyle = '#d2a94f';
    g.font = '700 26px Georgia, serif';
    g.fillText(`${fruit.payout} to 1`, x, y + 50);
    g.fillStyle = 'rgba(250,246,236,0.85)';
    g.font = '600 25px Georgia, serif';
    g.fillText(fruit.name.toUpperCase(), x, y - 106);
  });
  return canvas;
}

export function spotLocal(index: number): THREE.Vector3 {
  // matches layoutCanvas: x = 190 + col*360 px, row z via 500 px/m, table centre z = 0.35
  const col = index % 3;
  const row = index < 3 ? 0 : 1;
  const x = (190 + col * 360 - 550) / 500;
  const z = 0.35 + ((row === 0 ? 125 : 325) - 225) / 500;
  return new THREE.Vector3(x, TABLE_TOP, z);
}

export function createFruitStation(own: Own, aniso = 8): FruitStation {
  const group = new THREE.Group();
  const std = (color: string, roughness = 0.6, metalness = 0) =>
    own(new THREE.MeshStandardMaterial({ color, roughness, metalness }));
  const mesh = (
    geo: THREE.BufferGeometry,
    mat: THREE.Material,
    parent: THREE.Object3D = group,
    shadow = true,
  ): THREE.Mesh => {
    const m = new THREE.Mesh(own(geo), mat);
    m.castShadow = shadow;
    m.receiveShadow = shadow;
    parent.add(m);
    return m;
  };
  const texture = (canvas: HTMLCanvasElement): THREE.CanvasTexture => {
    const t = own(new THREE.CanvasTexture(canvas));
    t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = aniso;
    return t;
  };

  const wood = std('#4a2c1a', 0.5);
  const brass = std('#d2a94f', 0.3, 0.9);
  const dark = own(
    new THREE.MeshPhysicalMaterial({ color: '#1b1717', roughness: 0.42, clearcoat: 0.25, clearcoatRoughness: 0.5 }),
  );
  const chrome = std('#d8dde2', 0.15, 1);

  /* ---- stand ---------------------------------------------------------- */
  const { x: wx, y: wy, z: wz } = WHEEL_CENTER;
  for (const side of [-1, 1]) {
    mesh(new THREE.BoxGeometry(0.22, wy + 0.1, 0.22), wood).position.set(side * 1.92, (wy + 0.1) / 2, wz - 0.1);
    mesh(new THREE.BoxGeometry(0.3, 0.12, 1.2), wood).position.set(side * 1.92, 0.06, wz + 0.2);
  }
  mesh(new THREE.BoxGeometry(4.1, 0.14, 0.2), wood).position.set(0, wy + 0.07, wz - 0.1);
  // axle housing
  const axle = mesh(new THREE.CylinderGeometry(0.09, 0.09, 0.26, 20), brass);
  axle.rotation.x = Math.PI / 2;
  axle.position.set(wx, wy, wz - 0.1);

  /* ---- wheel ---------------------------------------------------------- */
  const wheelHolder = new THREE.Group();
  wheelHolder.position.copy(WHEEL_CENTER);
  group.add(wheelHolder);
  const wheel = new THREE.Group();
  wheelHolder.add(wheel);

  const faceTex = texture(wheelFaceCanvas());
  const face = mesh(
    new THREE.CircleGeometry(WHEEL_RADIUS, 96),
    own(
      new THREE.MeshStandardMaterial({
        map: faceTex,
        emissiveMap: faceTex,
        emissive: new THREE.Color('#ffffff'),
        emissiveIntensity: 0.12,
        roughness: 0.5,
      }),
    ),
    wheel,
    false,
  );
  face.position.z = 0.04; // in front of the backing disc, whose front face is at z = 0.03
  const backing = mesh(new THREE.CylinderGeometry(WHEEL_RADIUS + 0.02, WHEEL_RADIUS + 0.02, 0.06, 64), dark, wheel, false);
  backing.rotation.x = Math.PI / 2;

  // lit spokes
  const spokeMat = own(new THREE.MeshBasicMaterial({ color: '#fffbe8' }));
  for (let i = 0; i < 6; i++) {
    const spoke = new THREE.Group();
    spoke.rotation.z = (i * Math.PI) / 3;
    wheel.add(spoke);
    const bar = mesh(new THREE.BoxGeometry(0.05, WHEEL_RADIUS * 0.5, 0.016), spokeMat, spoke, false);
    bar.position.set(0, WHEEL_RADIUS * 0.3, 0.052);
  }
  mesh(new THREE.SphereGeometry(0.12, 24, 16), chrome, wheel, false).position.z = 0.08;

  /* ---- frame, bulbs and pointer ---------------------------------------- */
  const frame = mesh(new THREE.TorusGeometry(WHEEL_RADIUS + 0.07, 0.09, 16, 160), wood, wheelHolder);
  frame.position.z = 0.02;
  const bulbGeo = own(new THREE.SphereGeometry(0.038, 10, 8));
  const bulbs: THREE.MeshBasicMaterial[] = [];
  for (let i = 0; i < SEGMENT_COUNT; i++) {
    const mat = own(new THREE.MeshBasicMaterial({ color: '#3a1a1a' }));
    bulbs.push(mat);
    const bulb = new THREE.Mesh(bulbGeo, mat);
    const a = i * SEGMENT_ANGLE;
    bulb.position.set(Math.sin(a) * (WHEEL_RADIUS + 0.07), Math.cos(a) * (WHEEL_RADIUS + 0.07), 0.12);
    wheelHolder.add(bulb);
  }

  const pointer = new THREE.Group();
  pointer.position.set(0, WHEEL_RADIUS + 0.26, 0.14);
  wheelHolder.add(pointer);
  const flapper = mesh(
    new THREE.ConeGeometry(0.11, 0.34, 3),
    own(new THREE.MeshStandardMaterial({ color: '#e0203a', emissive: '#c01030', emissiveIntensity: 0.6, roughness: 0.4 })),
    pointer,
    false,
  );
  flapper.rotation.z = Math.PI;
  flapper.position.y = -0.17;

  /* ---- table ---------------------------------------------------------- */
  const tableZ = 0.35;
  mesh(new THREE.BoxGeometry(2.2, TABLE_TOP - 0.06, 0.9), dark).position.set(0, (TABLE_TOP - 0.06) / 2, tableZ);
  mesh(new THREE.BoxGeometry(2.24, 0.025, 0.94), brass).position.set(0, TABLE_TOP - 0.2, tableZ);
  mesh(new THREE.BoxGeometry(2.34, 0.07, 1.04), dark).position.set(0, TABLE_TOP - 0.035, tableZ);
  const layout = mesh(
    new THREE.PlaneGeometry(2.2, 0.9),
    own(new THREE.MeshStandardMaterial({ map: texture(layoutCanvas()), roughness: 1 })),
    group,
    false,
  );
  layout.rotation.x = -Math.PI / 2;
  layout.position.set(0, TABLE_TOP + 0.001, tableZ);
  layout.receiveShadow = true;

  /* ---- dealer --------------------------------------------------------- */
  const dealer = createDealer(own);
  dealer.root.position.set(0, 0, -0.32);
  group.add(dealer.root);
  for (const side of [-1, 1]) {
    group.add(
      createStaticArm(
        own,
        dealer.shirt,
        dealer.skin,
        new THREE.Vector3(side * dealer.shoulder.x, dealer.shoulder.y, -0.32),
        new THREE.Vector3(side * 0.42, TABLE_TOP + 0.04, 0.12),
        new THREE.Vector3(side * 0.6, -0.6, -0.5),
      ),
    );
  }

  /* ---- spots ---------------------------------------------------------- */
  const spots = {} as Record<FruitId, THREE.Vector3>;
  FRUITS.forEach((f, i) => (spots[f.id] = spotLocal(i)));

  const palette = ['#ff3d5a', '#fffbe8', '#ffb347'];
  const off = new THREE.Color('#3a1a1a');
  const gold = new THREE.Color('#ffd36b');
  return {
    group,
    wheel,
    spots,
    update(time, mode) {
      const step = Math.floor(time * (mode === 'spin' ? 22 : 7));
      const flash = Math.floor(time * 5) % 2 === 0;
      for (let i = 0; i < bulbs.length; i++) {
        if (mode === 'win') bulbs[i].color.copy(flash ? gold : off);
        else if ((i + step) % 3 === 0) bulbs[i].color.set(palette[(i / 3 + (step >> 3)) % 3 | 0]);
        else bulbs[i].color.copy(off);
      }
    },
    flap(angle, speed) {
      const frac = ((angle / SEGMENT_ANGLE) % 1 + 1) % 1;
      const live = Math.min(1, speed / (SEGMENT_ANGLE * 3));
      pointer.rotation.z = 0.42 * (1 - frac) * live;
    },
  };
}
