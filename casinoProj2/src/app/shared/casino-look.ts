import * as THREE from 'three';

/**
 * Shared look for the casino: the same dealer, blackjack table and room textures are
 * used by the walkable casino floor and by the 3D blackjack game, so they match.
 *
 * Everything here is built in metres (floor at y = 0, the felt surface at y = 0.9,
 * dealer ~1.75 m tall, facing +z). A scene can scale the returned groups.
 */

export type Own = <T extends { dispose(): void }>(obj: T) => T;

export const TABLE_HEIGHT = 0.9;
export const TABLE_A = 1.5; // felt half-width
export const TABLE_B = 0.95; // felt half-depth
export const RAIL_A = 1.62; // outer half-width of the padded rail
export const RAIL_B = 1.07;

export function makeCanvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  return [canvas, canvas.getContext('2d')!];
}

function tex(
  own: Own,
  canvas: HTMLCanvasElement,
  repeatX = 1,
  repeatY = 1,
  color = true,
  anisotropy = 8,
): THREE.CanvasTexture {
  const t = own(new THREE.CanvasTexture(canvas));
  if (color) t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = anisotropy;
  if (repeatX !== 1 || repeatY !== 1) {
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.repeat.set(repeatX, repeatY);
  }
  return t;
}

/* -------------------------------------------------------------------------- */
/*  Room textures                                                             */
/* -------------------------------------------------------------------------- */

/** 2 m carpet tile with a gold lattice. */
export function makeCarpetCanvas(): HTMLCanvasElement {
  const [carpet, c] = makeCanvas(512, 512);
  c.fillStyle = '#5a1f26';
  c.fillRect(0, 0, 512, 512);
  c.strokeStyle = 'rgba(210,169,79,0.3)';
  c.lineWidth = 4;
  c.beginPath();
  c.moveTo(256, 20);
  c.lineTo(492, 256);
  c.lineTo(256, 492);
  c.lineTo(20, 256);
  c.closePath();
  c.stroke();
  c.beginPath();
  c.arc(256, 256, 46, 0, Math.PI * 2);
  c.stroke();
  c.fillStyle = 'rgba(210,169,79,0.22)';
  for (const [x, y] of [[0, 0], [512, 0], [0, 512], [512, 512]]) {
    c.beginPath();
    c.arc(x, y, 34, 0, Math.PI * 2);
    c.fill();
  }
  return carpet;
}

/** Wallpaper above, wood panelling below (2 m wide, 4.6 m tall). */
export function makeWallCanvas(): HTMLCanvasElement {
  const [wall, w] = makeCanvas(512, 1024);
  w.fillStyle = '#6e2230';
  w.fillRect(0, 0, 512, 1024);
  w.fillStyle = 'rgba(210,169,79,0.16)';
  for (let y = 40; y < 600; y += 110) {
    for (let x = 70; x < 512; x += 170) {
      w.beginPath();
      w.moveTo(x, y - 34);
      w.quadraticCurveTo(x + 24, y, x, y + 34);
      w.quadraticCurveTo(x - 24, y, x, y - 34);
      w.fill();
    }
  }
  w.fillStyle = '#35201a';
  w.fillRect(0, 640, 512, 384);
  w.strokeStyle = 'rgba(0,0,0,0.35)';
  w.lineWidth = 6;
  w.strokeRect(24, 680, 464, 310);
  w.fillStyle = '#d2a94f';
  w.fillRect(0, 628, 512, 14);
  return wall;
}

export function makeCarpetTexture(own: Own, repeatX: number, repeatY: number, aniso = 8): THREE.CanvasTexture {
  return tex(own, makeCarpetCanvas(), repeatX, repeatY, true, aniso);
}

export function makeWallTexture(own: Own, repeatX: number, aniso = 8): THREE.CanvasTexture {
  return tex(own, makeWallCanvas(), repeatX, 1, true, aniso);
}

/* -------------------------------------------------------------------------- */
/*  Blackjack table                                                           */
/* -------------------------------------------------------------------------- */

function feltTextures(own: Own, aniso: number): { map: THREE.CanvasTexture; bump: THREE.CanvasTexture } {
  // woven cloth: fine noise plus a faint crosshatch
  const [canvas, g] = makeCanvas(256, 256);
  const img = g.createImageData(256, 256);
  for (let i = 0; i < 256 * 256; i++) {
    const x = i % 256;
    const y = (i / 256) | 0;
    const weave = (x % 4 < 2 ? 6 : 0) + (y % 4 < 2 ? 6 : 0);
    const v = 168 + Math.random() * 34 + weave;
    img.data[i * 4] = img.data[i * 4 + 1] = img.data[i * 4 + 2] = Math.min(255, v);
    img.data[i * 4 + 3] = 255;
  }
  g.putImageData(img, 0, 0);
  const map = tex(own, canvas, 5, 5, true, aniso);
  const bump = tex(own, canvas, 5, 5, false, aniso);
  return { map, bump };
}

export interface TableShell {
  group: THREE.Group;
  /** Materials, so a scene can reuse them for its own bits (brass, dark leather). */
  brass: THREE.MeshStandardMaterial;
  dark: THREE.MeshStandardMaterial;
}

/**
 * The blackjack table: textured felt, padded leather rail with brass inlay, skirt and base.
 * Metres; the felt surface is at y = TABLE_HEIGHT and the group origin is on the floor.
 */
export function createTableShell(own: Own, aniso = 8): TableShell {
  const group = new THREE.Group();

  const { map, bump } = feltTextures(own, aniso);
  const felt = own(
    new THREE.MeshStandardMaterial({ color: '#0f4a35', map, bumpMap: bump, bumpScale: 0.6, roughness: 1 }),
  );
  const leather = own(
    new THREE.MeshPhysicalMaterial({
      color: '#1c1311',
      roughness: 0.48,
      clearcoat: 0.35,
      clearcoatRoughness: 0.45,
    }),
  );
  const brass = own(new THREE.MeshStandardMaterial({ color: '#d2a94f', roughness: 0.3, metalness: 0.9 }));
  const dark = own(
    new THREE.MeshPhysicalMaterial({ color: '#1b1717', roughness: 0.4, clearcoat: 0.25, clearcoatRoughness: 0.5 }),
  );
  const wood = own(new THREE.MeshStandardMaterial({ color: '#3a2418', roughness: 0.45 }));

  const ellipse = (a: number, b: number) => {
    const s = new THREE.Shape();
    s.absellipse(0, 0, a, b, 0, Math.PI * 2, false, 0);
    return s;
  };
  const ring = (outerA: number, outerB: number, innerA: number, innerB: number) => {
    const s = ellipse(outerA, outerB);
    s.holes.push(new THREE.Path().absellipse(0, 0, innerA, innerB, 0, Math.PI * 2, false, 0));
    return s;
  };
  const slab = (
    shape: THREE.Shape,
    depth: number,
    y: number,
    mat: THREE.Material,
    bevel = 0,
    segments = 3,
  ): THREE.Mesh => {
    const geo = own(
      new THREE.ExtrudeGeometry(shape, {
        depth,
        bevelEnabled: bevel > 0,
        bevelThickness: bevel,
        bevelSize: bevel,
        bevelSegments: segments,
        curveSegments: 96,
      }),
    );
    const mesh = new THREE.Mesh(geo, mat);
    mesh.rotation.x = -Math.PI / 2;
    mesh.position.y = y;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    group.add(mesh);
    return mesh;
  };

  const top = TABLE_HEIGHT;

  // felt (its top is the playing surface)
  slab(ellipse(TABLE_A, TABLE_B), 0.05, top - 0.05, felt);

  // wooden core under the rail, so no gap shows between rail and skirt
  slab(ring(RAIL_A - 0.02, RAIL_B - 0.02, TABLE_A - 0.02, TABLE_B - 0.02), 0.06, top - 0.1, wood);

  // padded leather rail: rounded by a generous bevel
  slab(ring(RAIL_A - 0.04, RAIL_B - 0.04, TABLE_A + 0.04, TABLE_B + 0.04), 0.045, top - 0.07, leather, 0.04, 6);

  // brass inlay line between felt and rail, and a thin band round the outside
  slab(ring(TABLE_A + 0.012, TABLE_B + 0.012, TABLE_A - 0.002, TABLE_B - 0.002), 0.014, top - 0.004, brass);
  slab(ring(RAIL_A + 0.004, RAIL_B + 0.004, RAIL_A - 0.012, RAIL_B - 0.012), 0.025, top - 0.115, brass);

  // skirt, a brass plinth and the base plate
  slab(ellipse(1.42, 0.87), 0.68, 0.12, dark, 0.01, 2);
  // brass band round the skirt
  slab(ring(1.43, 0.88, 1.41, 0.86), 0.035, 0.42, brass);
  slab(ellipse(1.3, 0.78), 0.06, 0.06, brass);
  slab(ellipse(1.34, 0.82), 0.06, 0, dark);

  return { group, brass, dark };
}

/* -------------------------------------------------------------------------- */
/*  Dealer                                                                    */
/* -------------------------------------------------------------------------- */

export interface DealerModel {
  root: THREE.Group;
  head: THREE.Group;
  torso: THREE.Mesh;
  eyes: THREE.Object3D[];
  brows: THREE.Mesh[];
  mouth: THREE.Group;
  shirt: THREE.MeshStandardMaterial;
  skin: THREE.MeshStandardMaterial;
  headBaseY: number;
  shoulder: { x: number; y: number };
}

export function createDealer(own: Own): DealerModel {
  const std = (color: string, roughness = 0.8, metalness = 0) =>
    own(new THREE.MeshStandardMaterial({ color, roughness, metalness }));
  const skin = std('#e2b08a', 0.62);
  const shirt = std('#f4f0e6', 0.85);
  const vestMat = own(
    new THREE.MeshStandardMaterial({ color: '#1a1d1f', roughness: 0.55, side: THREE.DoubleSide }),
  );
  const trousers = std('#101214', 0.8);
  const shoe = std('#0b0b0c', 0.35);
  const hairMat = std('#1b1210', 0.55);
  const tie = std('#9e1f32', 0.55);
  const gold = std('#d2a94f', 0.3, 0.9);

  const root = new THREE.Group();
  const mesh = (geo: THREE.BufferGeometry, mat: THREE.Material, parent: THREE.Object3D = root): THREE.Mesh => {
    const m = new THREE.Mesh(own(geo), mat);
    parent.add(m);
    return m;
  };

  // legs, shoes, belt
  for (const side of [-1, 1]) {
    mesh(new THREE.CylinderGeometry(0.078, 0.064, 0.82, 16), trousers).position.set(side * 0.095, 0.47, 0);
    const s = mesh(new THREE.BoxGeometry(0.105, 0.07, 0.27), shoe);
    s.position.set(side * 0.095, 0.035, 0.045);
  }
  mesh(new THREE.CylinderGeometry(0.2, 0.2, 0.07, 28), trousers).position.y = 0.9;
  mesh(new THREE.BoxGeometry(0.045, 0.04, 0.01), gold).position.set(0, 0.93, 0.13);

  // torso: tapered, slightly flattened
  const torso = mesh(new THREE.CylinderGeometry(0.235, 0.2, 0.62, 32), shirt);
  torso.position.y = 1.2;
  torso.scale.z = 0.62;

  // vest: open-ended shell covering the front and sides, with a V where the shirt shows
  const vest = mesh(
    new THREE.CylinderGeometry(0.243, 0.207, 0.52, 32, 1, true, -2.35, 4.7),
    vestMat,
  );
  vest.position.y = 1.12;
  vest.scale.z = 0.64;
  for (let i = 0; i < 4; i++) {
    const b = mesh(new THREE.SphereGeometry(0.0085, 10, 8), gold);
    b.position.set(0, 0.95 + i * 0.1, 0.148 - i * 0.003 + 0.004);
  }
  // name tag
  const [tagCanvas, tg] = makeCanvas(128, 48);
  tg.fillStyle = '#d2a94f';
  tg.fillRect(0, 0, 128, 48);
  tg.fillStyle = '#2a1a0a';
  tg.font = '700 26px Georgia, serif';
  tg.textAlign = 'center';
  tg.textBaseline = 'middle';
  tg.fillText('DEALER', 64, 26);
  const tagTex = tex(own, tagCanvas);
  const tag = mesh(
    new THREE.PlaneGeometry(0.06, 0.0225),
    own(new THREE.MeshStandardMaterial({ map: tagTex, roughness: 0.4, metalness: 0.5 })),
  );
  tag.position.set(-0.1, 1.28, 0.1385);
  tag.rotation.y = -0.5;

  // shoulders, neck, collar, bow tie
  const shoulderLine = mesh(new THREE.CapsuleGeometry(0.06, 0.34, 6, 16), shirt);
  shoulderLine.rotation.z = Math.PI / 2;
  shoulderLine.position.y = 1.43;
  shoulderLine.scale.set(1, 1, 1.15);
  mesh(new THREE.CylinderGeometry(0.052, 0.058, 0.12, 16), skin).position.y = 1.56;
  const collar = mesh(new THREE.TorusGeometry(0.066, 0.016, 8, 24), shirt);
  collar.rotation.x = Math.PI / 2;
  collar.position.set(0, 1.5, 0.005);
  collar.scale.set(1, 1.15, 1);
  for (const side of [-1, 1]) {
    const wing = mesh(new THREE.ConeGeometry(0.034, 0.075, 12), tie);
    wing.rotation.z = (-side * Math.PI) / 2;
    wing.position.set(side * 0.04, 1.47, 0.1);
  }
  mesh(new THREE.SphereGeometry(0.018, 10, 8), tie).position.set(0, 1.47, 0.103);

  // head
  const head = new THREE.Group();
  head.position.set(0, 1.68, 0.012);
  root.add(head);
  const skull = mesh(new THREE.SphereGeometry(0.112, 32, 24), skin, head);
  skull.scale.set(0.93, 1.08, 1.0);
  const jaw = mesh(new THREE.SphereGeometry(0.075, 24, 16), skin, head);
  jaw.scale.set(1.0, 0.85, 0.95);
  jaw.position.set(0, -0.056, 0.022);
  const hairCap = mesh(new THREE.SphereGeometry(0.119, 28, 16, 0, Math.PI * 2, 0, Math.PI * 0.5), hairMat, head);
  hairCap.scale.set(0.96, 1.08, 1.04);
  hairCap.rotation.x = -0.35;
  hairCap.position.y = 0.012;
  const hairBack = mesh(new THREE.SphereGeometry(0.1, 20, 14), hairMat, head);
  hairBack.scale.set(1, 0.95, 0.85);
  hairBack.position.set(0, 0.012, -0.03);
  const eyes: THREE.Object3D[] = [];
  const brows: THREE.Mesh[] = [];
  const iris = std('#3b2a1c', 0.3);
  for (const side of [-1, 1]) {
    const ear = mesh(new THREE.SphereGeometry(0.024, 12, 10), skin, head);
    ear.scale.set(0.5, 1.2, 0.8);
    ear.position.set(side * 0.105, -0.004, -0.004);
    const sideburn = mesh(new THREE.BoxGeometry(0.012, 0.05, 0.02), hairMat, head);
    sideburn.position.set(side * 0.097, 0.015, 0.055);

    const eye = new THREE.Group();
    eye.position.set(side * 0.042, 0.02, 0.098);
    head.add(eye);
    const white = mesh(new THREE.SphereGeometry(0.0185, 14, 10), std('#fbfbf8', 0.3), eye);
    white.scale.z = 0.55;
    mesh(new THREE.SphereGeometry(0.0105, 12, 8), iris, eye).position.z = 0.0085;
    mesh(new THREE.SphereGeometry(0.0055, 10, 8), std('#050404', 0.2), eye).position.z = 0.0135;
    eyes.push(eye);

    const browGeo = new THREE.CapsuleGeometry(0.0045, 0.04, 3, 6);
    browGeo.rotateZ(Math.PI / 2);
    const brow = mesh(browGeo, hairMat, head);
    brow.position.set(side * 0.042, 0.056, 0.1);
    brow.userData['baseY'] = 0.056;
    brows.push(brow);

    const stache = mesh(new THREE.CapsuleGeometry(0.0095, 0.045, 4, 8), hairMat, head);
    stache.rotation.z = Math.PI / 2 - side * 0.28;
    stache.position.set(side * 0.024, -0.03, 0.106);
  }
  const nose = mesh(new THREE.SphereGeometry(0.016, 12, 10), skin, head);
  nose.scale.set(0.95, 1.3, 1.15);
  nose.position.set(0, -0.006, 0.112);

  const mouth = new THREE.Group();
  mouth.position.set(0, -0.056, 0.102);
  head.add(mouth);
  const smile = mesh(new THREE.TorusGeometry(0.03, 0.0045, 8, 18, Math.PI), std('#5a2020', 0.5), mouth);
  smile.rotation.z = Math.PI;

  root.traverse((o) => {
    if ((o as THREE.Mesh).isMesh) {
      o.castShadow = true;
      o.receiveShadow = true;
    }
  });

  return { root, head, torso, eyes, brows, mouth, shirt, skin, headBaseY: 1.68, shoulder: { x: 0.23, y: 1.43 } };
}

/* -------------------------------------------------------------------------- */
/*  Static arm pose                                                           */
/* -------------------------------------------------------------------------- */

/**
 * A posed, non-animated arm: shoulder -> elbow -> hand, solved once with two-bone IK.
 * Coordinates are in the parent group's space. `pole` is the direction the elbow bends towards.
 */
export function createStaticArm(
  own: Own,
  shirt: THREE.Material,
  skin: THREE.Material,
  shoulder: THREE.Vector3,
  hand: THREE.Vector3,
  pole: THREE.Vector3,
  upperLen = 0.34,
  foreLen = 0.36,
): THREE.Group {
  const group = new THREE.Group();
  const toHand = hand.clone().sub(shoulder);
  const dist = Math.min(toHand.length(), (upperLen + foreLen) * 0.999);
  const dir = toHand.clone().normalize();
  const a = (upperLen * upperLen - foreLen * foreLen + dist * dist) / (2 * dist);
  const h = Math.sqrt(Math.max(upperLen * upperLen - a * a, 0));
  const side = pole.clone().addScaledVector(dir, -pole.dot(dir)).normalize();
  const elbow = shoulder.clone().addScaledVector(dir, a).addScaledVector(side, h);
  const end = shoulder.clone().addScaledVector(dir, dist);

  const limb = (from: THREE.Vector3, to: THREE.Vector3, radius: number) => {
    const length = from.distanceTo(to);
    const m = new THREE.Mesh(own(new THREE.CylinderGeometry(radius, radius, 1, 14)), shirt);
    m.position.copy(from).lerp(to, 0.5);
    m.scale.set(1, length, 1);
    m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), to.clone().sub(from).normalize());
    m.castShadow = true;
    group.add(m);
  };
  limb(shoulder, elbow, 0.045);
  limb(elbow, end, 0.038);
  const joint = new THREE.Mesh(own(new THREE.SphereGeometry(0.047, 14, 10)), shirt);
  joint.position.copy(elbow);
  group.add(joint);
  const palm = new THREE.Mesh(own(new THREE.SphereGeometry(0.05, 16, 12)), skin);
  palm.position.copy(end);
  palm.castShadow = true;
  group.add(palm);
  return group;
}
