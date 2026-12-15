import * as THREE from 'three';

/* -------------------------------------------------------------------------- */
/*  Public API                                                                */
/* -------------------------------------------------------------------------- */

export interface FloorCallbacks {
  /** Text to show when the player can interact with something, or null. */
  onPrompt(text: string | null): void;
  /** True while the mouse is captured for looking around. */
  onLock(locked: boolean): void;
}

/* -------------------------------------------------------------------------- */
/*  World constants (metres; the floor is y = 0)                              */
/* -------------------------------------------------------------------------- */

const EYE_HEIGHT = 1.65;
const PLAYER_RADIUS = 0.35;
const WALK_SPEED = 3.2;
const RUN_SPEED = 5.6;
const BOUNDS = { minX: -10.2, maxX: 10.2, minZ: -12.6, maxZ: 7.4 };

const ROOM = { halfW: 12, backZ: -14, frontZ: 8, height: 4.6 };
const TABLE_POS = new THREE.Vector3(0, 0, -6);
const SEAT_POS = new THREE.Vector3(0, 0, -4.45);
const DEALER_POS = new THREE.Vector3(0, 0, -7.2);
const SIT_POS = new THREE.Vector3(0, 1.3, -4.6);

const UPPER_ARM = 0.34;
const FORE_ARM = 0.36;
const START_POS = new THREE.Vector3(0, EYE_HEIGHT, 5.6);

interface Box {
  x: number;
  z: number;
  hx: number;
  hz: number;
}

interface Arm {
  shoulder: THREE.Vector3;
  rest: THREE.Vector3;
  pole: THREE.Vector3;
  target: THREE.Vector3;
  upper: THREE.Mesh;
  fore: THREE.Mesh;
  hand: THREE.Mesh;
}

const v3 = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
const clamp = THREE.MathUtils.clamp;
const easeInOut = (t: number) => (t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2);

function makeCanvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  return [canvas, canvas.getContext('2d')!];
}

function drawArcText(
  g: CanvasRenderingContext2D,
  text: string,
  cx: number,
  cy: number,
  radius: number,
  spacing: number,
): void {
  const chars = [...text];
  const widths = chars.map((ch) => g.measureText(ch).width);
  const total = widths.reduce((sum, w) => sum + w + spacing, 0) - spacing;
  let angle = -Math.PI / 2 - total / radius / 2;
  chars.forEach((ch, i) => {
    const mid = angle + widths[i] / radius / 2;
    g.save();
    g.translate(cx + Math.cos(mid) * radius, cy + Math.sin(mid) * radius);
    g.rotate(mid + Math.PI / 2);
    g.fillText(ch, 0, 0);
    g.restore();
    angle += (widths[i] + spacing) / radius;
  });
}

/* -------------------------------------------------------------------------- */
/*  The scene                                                                 */
/* -------------------------------------------------------------------------- */

export class CasinoFloorScene {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.PerspectiveCamera(70, 1, 0.05, 80);
  private readonly clock = new THREE.Clock();
  private readonly owned: Array<{ dispose(): void }> = [];
  private readonly colliders: Box[] = [];

  private raf = 0;
  private time = 0;
  private disposed = false;

  // player
  private readonly pos = START_POS.clone();
  private yaw = 0;
  private pitch = -0.04;
  private bobPhase = 0;
  private readonly keys = new Set<string>();
  private locked = false;
  private dragging = false;
  private lastX = 0;
  private lastY = 0;
  private readonly touchMove = new THREE.Vector2();
  private readonly touches = new Map<number, { role: 'move' | 'look'; x: number; y: number }>();
  private prompt: string | null = null;
  private sit: { t: number; from: THREE.Vector3; yaw: number; pitch: number; done: () => void } | null = null;

  // moving props
  private readonly slotScreens: THREE.MeshStandardMaterial[] = [];
  private roulette?: THREE.Object3D;

  // dealer
  private arms!: { left: Arm; right: Arm };
  private torso!: THREE.Mesh;
  private head!: THREE.Group;
  private eyes: THREE.Object3D[] = [];
  private waveLeft = 0;
  private waved = false;
  private blinkIn = 3;
  private blinkLeft = 0;

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly cb: FloorCallbacks,
  ) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.shadowMap.enabled = true;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.scene.background = new THREE.Color('#120709');
    this.scene.fog = new THREE.FogExp2('#120709', 0.014);

    this.buildRoom();
    this.buildLights();
    this.buildSigns();
    this.buildSlots();
    this.buildPillars();
    this.buildRoulette();
    this.buildBlackjackTable(TABLE_POS, 0, true);
    this.buildBlackjackTable(v3(6.8, 0, -5.2), -0.4, false);
    this.buildDealer();

    canvas.addEventListener('pointerdown', this.onPointerDown);
    window.addEventListener('pointermove', this.onPointerMove);
    window.addEventListener('pointerup', this.onPointerUp);
    window.addEventListener('pointercancel', this.onPointerUp);
    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
    window.addEventListener('blur', this.onBlur);
    document.addEventListener('mousemove', this.onMouseMove);
    document.addEventListener('pointerlockchange', this.onLockChange);

    this.resize(canvas.clientWidth || 1, canvas.clientHeight || 1);
    this.animate();
  }

  /* ---------------------------------------------------------------------- */
  /*  Public methods                                                        */
  /* ---------------------------------------------------------------------- */

  resize(width: number, height: number): void {
    if (this.disposed || width < 1 || height < 1) return;
    this.renderer.setSize(width, height, false);
    this.camera.aspect = width / height;
    this.camera.fov = width / height < 1 ? 80 : 70;
    this.camera.updateProjectionMatrix();
  }

  /** True when the player is standing close enough to sit at the table. */
  canSit(): boolean {
    return this.prompt !== null && !this.sit;
  }

  /** Walks the camera into the seat. Resolves when the player is seated. */
  sitDown(): Promise<void> {
    if (this.sit) return Promise.resolve();
    this.keys.clear();
    this.touchMove.set(0, 0);
    if (document.pointerLockElement === this.canvas) document.exitPointerLock();
    this.cb.onPrompt(null);
    this.prompt = null;
    this.yaw = Math.atan2(Math.sin(this.yaw), Math.cos(this.yaw));
    return new Promise((done) => {
      this.sit = { t: 0, from: this.pos.clone(), yaw: this.yaw, pitch: this.pitch, done };
    });
  }

  dispose(): void {
    this.disposed = true;
    cancelAnimationFrame(this.raf);
    this.canvas.removeEventListener('pointerdown', this.onPointerDown);
    window.removeEventListener('pointermove', this.onPointerMove);
    window.removeEventListener('pointerup', this.onPointerUp);
    window.removeEventListener('pointercancel', this.onPointerUp);
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keyup', this.onKeyUp);
    window.removeEventListener('blur', this.onBlur);
    document.removeEventListener('mousemove', this.onMouseMove);
    document.removeEventListener('pointerlockchange', this.onLockChange);
    if (document.pointerLockElement === this.canvas) document.exitPointerLock();
    this.scene.traverse((obj) => {
      if (obj instanceof THREE.Mesh) obj.geometry.dispose();
    });
    this.owned.forEach((o) => o.dispose());
    this.renderer.dispose();
  }

  /* ---------------------------------------------------------------------- */
  /*  Input                                                                 */
  /* ---------------------------------------------------------------------- */

  private readonly onKeyDown = (e: KeyboardEvent): void => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(e.code)) e.preventDefault();
    this.keys.add(e.code);
  };

  private readonly onKeyUp = (e: KeyboardEvent): void => {
    this.keys.delete(e.code);
  };

  private readonly onBlur = (): void => {
    this.keys.clear();
    this.touches.clear();
    this.touchMove.set(0, 0);
    this.dragging = false;
  };

  private readonly onLockChange = (): void => {
    this.locked = document.pointerLockElement === this.canvas;
    this.cb.onLock(this.locked);
  };

  private readonly onMouseMove = (e: MouseEvent): void => {
    if (!this.locked || this.sit) return;
    this.yaw -= e.movementX * 0.0022;
    this.pitch = clamp(this.pitch - e.movementY * 0.0022, -1.2, 1.2);
  };

  private readonly onPointerDown = (e: PointerEvent): void => {
    if (this.sit) return;
    if (e.pointerType === 'touch') {
      const rect = this.canvas.getBoundingClientRect();
      const role = e.clientX - rect.left < rect.width / 2 ? 'move' : 'look';
      this.touches.set(e.pointerId, { role, x: e.clientX, y: e.clientY });
      return;
    }
    this.dragging = true;
    this.lastX = e.clientX;
    this.lastY = e.clientY;
    try {
      const request = this.canvas.requestPointerLock() as unknown;
      if (request instanceof Promise) request.catch(() => undefined);
    } catch {
      // pointer lock is not available here; dragging still turns the view
    }
  };

  private readonly onPointerMove = (e: PointerEvent): void => {
    if (this.sit) return;
    if (e.pointerType === 'touch') {
      const t = this.touches.get(e.pointerId);
      if (!t) return;
      if (t.role === 'move') {
        this.touchMove.set(clamp((e.clientX - t.x) / 60, -1, 1), clamp((e.clientY - t.y) / 60, -1, 1));
      } else {
        this.yaw -= (e.clientX - t.x) * 0.005;
        this.pitch = clamp(this.pitch - (e.clientY - t.y) * 0.005, -1.2, 1.2);
        t.x = e.clientX;
        t.y = e.clientY;
      }
      return;
    }
    if (this.dragging && !this.locked) {
      this.yaw -= (e.clientX - this.lastX) * 0.004;
      this.pitch = clamp(this.pitch - (e.clientY - this.lastY) * 0.004, -1.2, 1.2);
      this.lastX = e.clientX;
      this.lastY = e.clientY;
    }
  };

  private readonly onPointerUp = (e: PointerEvent): void => {
    if (e.pointerType === 'touch') {
      const t = this.touches.get(e.pointerId);
      if (t?.role === 'move') this.touchMove.set(0, 0);
      this.touches.delete(e.pointerId);
      return;
    }
    this.dragging = false;
  };

  /* ---------------------------------------------------------------------- */
  /*  Loop                                                                  */
  /* ---------------------------------------------------------------------- */

  private readonly animate = (): void => {
    if (this.disposed) return;
    this.raf = requestAnimationFrame(this.animate);
    const dt = Math.min(this.clock.getDelta(), 0.05);
    this.time += dt;
    this.stepPlayer(dt);
    this.stepDealer(dt);
    this.stepProps();
    this.renderer.render(this.scene, this.camera);
  };

  private stepPlayer(dt: number): void {
    if (this.sit) {
      this.sit.t = Math.min(1, this.sit.t + dt / 1.1);
      const e = easeInOut(this.sit.t);
      this.pos.lerpVectors(this.sit.from, SIT_POS, e);
      this.yaw = THREE.MathUtils.lerp(this.sit.yaw, 0, e);
      this.pitch = THREE.MathUtils.lerp(this.sit.pitch, -0.42, e);
      if (this.sit.t >= 1) {
        const done = this.sit.done;
        this.sit.done = () => undefined;
        done();
      }
    } else {
      this.movePlayer(dt);
      this.updatePrompt();
    }
    this.camera.position.copy(this.pos);
    this.camera.position.y += Math.sin(this.bobPhase) * 0.022;
    this.camera.rotation.set(this.pitch, this.yaw, 0, 'YXZ');
  }

  private movePlayer(dt: number): void {
    const k = this.keys;
    let forward =
      (k.has('KeyW') || k.has('ArrowUp') ? 1 : 0) - (k.has('KeyS') || k.has('ArrowDown') ? 1 : 0) - this.touchMove.y;
    let right = (k.has('KeyD') ? 1 : 0) - (k.has('KeyA') ? 1 : 0) + this.touchMove.x;
    this.yaw += ((k.has('ArrowLeft') ? 1 : 0) - (k.has('ArrowRight') ? 1 : 0)) * 1.8 * dt;

    const len = Math.hypot(forward, right);
    if (len > 1) {
      forward /= len;
      right /= len;
    }
    const speed = k.has('ShiftLeft') || k.has('ShiftRight') ? RUN_SPEED : WALK_SPEED;
    const dx = (-Math.sin(this.yaw) * forward + Math.cos(this.yaw) * right) * speed * dt;
    const dz = (-Math.cos(this.yaw) * forward - Math.sin(this.yaw) * right) * speed * dt;
    this.tryMove(dx, 0);
    this.tryMove(0, dz);

    if (len > 0.05) this.bobPhase += speed * dt * 2.4;
    else this.bobPhase *= 0.9;
  }

  private tryMove(dx: number, dz: number): void {
    const nx = clamp(this.pos.x + dx, BOUNDS.minX, BOUNDS.maxX);
    const nz = clamp(this.pos.z + dz, BOUNDS.minZ, BOUNDS.maxZ);
    for (const b of this.colliders) {
      const cx = clamp(nx, b.x - b.hx, b.x + b.hx);
      const cz = clamp(nz, b.z - b.hz, b.z + b.hz);
      if ((nx - cx) ** 2 + (nz - cz) ** 2 < PLAYER_RADIUS * PLAYER_RADIUS) return;
    }
    this.pos.x = nx;
    this.pos.z = nz;
  }

  private updatePrompt(): void {
    const near = Math.abs(this.pos.x - SEAT_POS.x) < 1.4 && Math.abs(this.pos.z - SEAT_POS.z) < 1.3;
    const text = near ? 'Press E to sit down and play blackjack' : null;
    if (text !== this.prompt) {
      this.prompt = text;
      this.cb.onPrompt(text);
    }
  }

  private stepProps(): void {
    this.slotScreens.forEach((m, i) => {
      m.emissiveIntensity = 0.8 + 0.2 * Math.sin(this.time * 3 + i * 1.7);
    });
    if (this.roulette) this.roulette.rotation.y += 0.012;
  }

  /* ---------------------------------------------------------------------- */
  /*  Dealer                                                                */
  /* ---------------------------------------------------------------------- */

  private stepDealer(dt: number): void {
    const breathe = Math.sin(this.time * 1.7);
    this.torso.scale.y = 1 + breathe * 0.008;

    // the dealer greets you once, when you come close
    const dist = Math.hypot(this.pos.x - DEALER_POS.x, this.pos.z - DEALER_POS.z);
    if (dist < 7 && !this.waved) {
      this.waved = true;
      this.waveLeft = 2.4;
    }
    this.waveLeft = Math.max(0, this.waveLeft - dt);

    // look at the player
    const headWorld = v3(DEALER_POS.x, 1.68, DEALER_POS.z);
    const dx = this.camera.position.x - headWorld.x;
    const dy = this.camera.position.y - headWorld.y;
    const dz = this.camera.position.z - headWorld.z;
    const yaw = clamp(Math.atan2(dx, dz), -1, 1);
    const pitch = clamp(Math.atan2(-dy, Math.hypot(dx, dz)), -0.4, 0.5);
    const k = Math.min(1, dt * 5);
    this.head.rotation.y += (yaw - this.head.rotation.y) * k;
    this.head.rotation.x += (pitch - this.head.rotation.x) * k;

    this.blinkIn -= dt;
    if (this.blinkIn <= 0) {
      this.blinkLeft = 0.12;
      this.blinkIn = 2.5 + Math.random() * 3;
    }
    this.blinkLeft = Math.max(0, this.blinkLeft - dt);
    this.eyes.forEach((e) => (e.scale.y = this.blinkLeft > 0 ? 0.1 : 1));

    // arms: hands rest on the felt; one waves when greeting
    const { left, right } = this.arms;
    const sway = Math.sin(this.time * 0.9);
    left.target.set(left.rest.x + sway * 0.03, left.rest.y, left.rest.z + Math.cos(this.time * 0.9) * 0.02);
    if (this.waveLeft > 0) {
      right.target.set(right.rest.x - 0.12 + Math.sin(this.time * 9) * 0.07, 1.62, right.rest.z - 0.1);
    } else {
      right.target.set(right.rest.x - sway * 0.03, right.rest.y, right.rest.z - Math.cos(this.time * 0.9) * 0.02);
    }
    this.solveArm(left);
    this.solveArm(right);
  }

  private solveArm(arm: Arm): void {
    const s = arm.shoulder;
    const toTarget = arm.target.clone().sub(s);
    const dist = toTarget.length() || 1;
    const dir = toTarget.clone().divideScalar(dist);
    const reach = clamp(dist, Math.abs(UPPER_ARM - FORE_ARM) + 0.02, (UPPER_ARM + FORE_ARM) * 0.999);
    const hand = s.clone().addScaledVector(dir, reach);

    const a = (UPPER_ARM * UPPER_ARM - FORE_ARM * FORE_ARM + reach * reach) / (2 * reach);
    const h = Math.sqrt(Math.max(UPPER_ARM * UPPER_ARM - a * a, 0));
    const pole = arm.pole.clone();
    pole.addScaledVector(dir, -pole.dot(dir));
    if (pole.lengthSq() < 1e-6) pole.set(0, -1, 0);
    pole.normalize();
    const elbow = s.clone().addScaledVector(dir, a).addScaledVector(pole, h);

    this.placeLimb(arm.upper, s, elbow);
    this.placeLimb(arm.fore, elbow, hand);
    arm.hand.position.copy(hand);
  }

  private placeLimb(mesh: THREE.Mesh, from: THREE.Vector3, to: THREE.Vector3): void {
    const dir = to.clone().sub(from);
    const len = dir.length() || 0.001;
    mesh.position.copy(from).addScaledVector(dir, 0.5);
    mesh.scale.set(1, len, 1);
    mesh.quaternion.setFromUnitVectors(v3(0, 1, 0), dir.divideScalar(len));
  }

  private buildDealer(): void {
    const skin = this.std('#e0ac84', 0.7);
    const shirt = this.std('#f1ede2', 0.85);
    const vest = this.std('#16191a', 0.7);
    const trousers = this.std('#101214', 0.8);
    const hair = this.std('#1b1210', 0.6);
    const tie = this.std('#9e1f32', 0.6);

    const body = new THREE.Group();
    body.position.copy(DEALER_POS);
    this.scene.add(body);

    for (const side of [-1, 1]) {
      this.add(new THREE.BoxGeometry(0.15, 0.85, 0.17), trousers, body).position.set(side * 0.09, 0.425, 0);
    }
    this.torso = this.add(new THREE.CylinderGeometry(0.23, 0.2, 0.65, 24), shirt, body);
    this.torso.position.y = 1.175;
    this.torso.scale.z = 0.62;
    for (const side of [-1, 1]) {
      const panel = this.add(new THREE.BoxGeometry(0.15, 0.55, 0.02), vest, body);
      panel.position.set(side * 0.1, 1.15, 0.125);
      panel.rotation.y = side * 0.3;
    }
    this.add(new THREE.CylinderGeometry(0.055, 0.06, 0.1, 12), skin, body).position.y = 1.55;
    for (const side of [-1, 1]) {
      const wing = this.add(new THREE.ConeGeometry(0.035, 0.08, 10), tie, body);
      wing.rotation.z = (-side * Math.PI) / 2;
      wing.position.set(side * 0.04, 1.47, 0.12);
    }
    this.add(new THREE.SphereGeometry(0.02, 8, 6), tie, body).position.set(0, 1.47, 0.125);

    this.head = new THREE.Group();
    this.head.position.set(0, 1.68, 0.01);
    body.add(this.head);
    this.add(new THREE.SphereGeometry(0.115, 24, 18), skin, this.head);
    const cap = this.add(new THREE.SphereGeometry(0.122, 20, 12, 0, Math.PI * 2, 0, Math.PI * 0.52), hair, this.head);
    cap.rotation.x = -0.4;
    cap.position.y = 0.008;
    for (const side of [-1, 1]) {
      this.add(new THREE.SphereGeometry(0.025, 10, 8), skin, this.head).position.set(side * 0.115, 0, 0);
      const eye = new THREE.Group();
      eye.position.set(side * 0.042, 0.02, 0.103);
      this.head.add(eye);
      const white = this.add(new THREE.SphereGeometry(0.019, 10, 8), this.std('#ffffff', 0.4), eye, false);
      white.scale.z = 0.5;
      this.add(new THREE.SphereGeometry(0.01, 8, 6), this.std('#15110f', 0.3), eye, false).position.z = 0.008;
      this.eyes.push(eye);
      const brow = this.add(new THREE.BoxGeometry(0.045, 0.008, 0.01), hair, this.head, false);
      brow.position.set(side * 0.042, 0.055, 0.104);
      const stache = this.add(new THREE.CapsuleGeometry(0.008, 0.04, 3, 6), hair, this.head, false);
      stache.rotation.z = Math.PI / 2 - side * 0.25;
      stache.position.set(side * 0.022, -0.03, 0.108);
    }
    this.add(new THREE.SphereGeometry(0.017, 8, 6), skin, this.head).position.set(0, -0.005, 0.116);
    const smile = this.add(
      new THREE.TorusGeometry(0.03, 0.004, 6, 14, Math.PI),
      this.std('#5a2020', 0.6),
      this.head,
      false,
    );
    smile.rotation.z = Math.PI;
    smile.position.set(0, -0.056, 0.102);

    const makeArm = (side: 1 | -1): Arm => {
      const limb = (radius: number) => this.add(new THREE.CylinderGeometry(radius, radius, 1, 10), shirt);
      this.add(new THREE.SphereGeometry(0.062, 12, 10), shirt, body).position.set(side * 0.23, 1.42, 0);
      const rest = v3(side * 0.3, 0.95, -6.78);
      return {
        shoulder: v3(side * 0.23, 1.42, DEALER_POS.z),
        rest,
        pole: v3(side * 0.5, -1, -0.2),
        target: rest.clone(),
        upper: limb(0.045),
        fore: limb(0.038),
        hand: this.add(new THREE.SphereGeometry(0.05, 12, 10), skin),
      };
    };
    this.arms = { left: makeArm(1), right: makeArm(-1) };
    this.colliders.push({ x: DEALER_POS.x, z: DEALER_POS.z, hx: 0.4, hz: 0.3 });
  }

  /* ---------------------------------------------------------------------- */
  /*  Building helpers                                                      */
  /* ---------------------------------------------------------------------- */

  private own<T extends { dispose(): void }>(obj: T): T {
    this.owned.push(obj);
    return obj;
  }

  private std(color: string, roughness = 0.8, metalness = 0): THREE.MeshStandardMaterial {
    return this.own(new THREE.MeshStandardMaterial({ color, roughness, metalness }));
  }

  private add(
    geo: THREE.BufferGeometry,
    mat: THREE.Material | THREE.Material[],
    parent: THREE.Object3D = this.scene,
    shadows = true,
  ): THREE.Mesh {
    const mesh = new THREE.Mesh(geo, mat);
    mesh.castShadow = shadows;
    mesh.receiveShadow = shadows;
    parent.add(mesh);
    return mesh;
  }

  private texture(canvas: HTMLCanvasElement, repeatX = 1, repeatY = 1): THREE.CanvasTexture {
    const tex = this.own(new THREE.CanvasTexture(canvas));
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = this.renderer.capabilities.getMaxAnisotropy();
    if (repeatX !== 1 || repeatY !== 1) {
      tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
      tex.repeat.set(repeatX, repeatY);
    }
    return tex;
  }

  /* ---------------------------------------------------------------------- */
  /*  Room                                                                  */
  /* ---------------------------------------------------------------------- */

  private buildRoom(): void {
    const width = ROOM.halfW * 2;
    const depth = ROOM.frontZ - ROOM.backZ;
    const midZ = (ROOM.frontZ + ROOM.backZ) / 2;

    // carpet: 2 m tile with a gold lattice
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
    const floor = this.add(
      new THREE.PlaneGeometry(width, depth),
      this.own(new THREE.MeshStandardMaterial({ map: this.texture(carpet, width / 2, depth / 2), roughness: 1 })),
      this.scene,
      false,
    );
    floor.receiveShadow = true;
    floor.rotation.x = -Math.PI / 2;
    floor.position.set(0, 0, midZ);

    // walls: wallpaper above, wood panelling below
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
    const wallMat = (repeat: number) =>
      this.own(new THREE.MeshStandardMaterial({ map: this.texture(wall, repeat, 1), roughness: 0.9 }));
    const wallAt = (len: number, x: number, z: number, rotY: number) => {
      const m = this.add(new THREE.PlaneGeometry(len, ROOM.height), wallMat(len / 2), this.scene, false);
      m.position.set(x, ROOM.height / 2, z);
      m.rotation.y = rotY;
    };
    wallAt(width, 0, ROOM.backZ, 0);
    wallAt(width, 0, ROOM.frontZ, Math.PI);
    wallAt(depth, -ROOM.halfW, midZ, Math.PI / 2);
    wallAt(depth, ROOM.halfW, midZ, -Math.PI / 2);

    // coffered ceiling with recessed lights
    const [ceil, cg] = makeCanvas(256, 256);
    cg.fillStyle = '#1d0f10';
    cg.fillRect(0, 0, 256, 256);
    cg.strokeStyle = 'rgba(210,169,79,0.35)';
    cg.lineWidth = 6;
    cg.strokeRect(10, 10, 236, 236);
    const ceiling = this.add(
      new THREE.PlaneGeometry(width, depth),
      this.own(new THREE.MeshStandardMaterial({ map: this.texture(ceil, width / 3, depth / 3), roughness: 1 })),
      this.scene,
      false,
    );
    ceiling.rotation.x = Math.PI / 2;
    ceiling.position.set(0, ROOM.height, midZ);

    const discGeo = this.own(new THREE.CircleGeometry(0.2, 20));
    discGeo.rotateX(Math.PI / 2);
    const discs = new THREE.InstancedMesh(
      discGeo,
      this.own(new THREE.MeshBasicMaterial({ color: '#ffe3b0' })),
      7 * 7,
    );
    const m4 = new THREE.Matrix4();
    let n = 0;
    for (let x = -9; x <= 9; x += 3) {
      for (let z = -12; z <= 6; z += 3) {
        m4.setPosition(x, ROOM.height - 0.01, z);
        discs.setMatrixAt(n++, m4);
      }
    }
    this.scene.add(discs);

    // brass cornice and skirting
    const brass = this.std('#d2a94f', 0.35, 0.8);
    const strip = (len: number, x: number, z: number, rotY: number, y: number, h: number) => {
      const m = this.add(new THREE.BoxGeometry(len, h, 0.1), brass, this.scene, false);
      m.position.set(x, y, z);
      m.rotation.y = rotY;
    };
    for (const y of [ROOM.height - 0.08]) {
      strip(width, 0, ROOM.backZ + 0.05, 0, y, 0.16);
      strip(width, 0, ROOM.frontZ - 0.05, 0, y, 0.16);
      strip(depth, -ROOM.halfW + 0.05, midZ, Math.PI / 2, y, 0.16);
      strip(depth, ROOM.halfW - 0.05, midZ, Math.PI / 2, y, 0.16);
    }

    // double doors on the front wall
    const door = this.std('#2a1a14', 0.6);
    for (const side of [-1, 1]) {
      const leaf = this.add(new THREE.BoxGeometry(0.95, 2.5, 0.08), door, this.scene, false);
      leaf.position.set(side * 0.5, 1.25, ROOM.frontZ - 0.06);
      const handle = this.add(new THREE.CylinderGeometry(0.02, 0.02, 0.4, 8), brass, this.scene, false);
      handle.position.set(side * 0.12, 1.15, ROOM.frontZ - 0.14);
    }
    this.add(new THREE.BoxGeometry(2.2, 0.12, 0.12), brass, this.scene, false).position.set(0, 2.56, ROOM.frontZ - 0.06);
  }

  private buildLights(): void {
    this.scene.add(new THREE.HemisphereLight('#ffe2bd', '#3a1a1e', 1.7));

    const spot = new THREE.SpotLight('#fff0d4', 110, 0, 0.75, 0.6, 2);
    spot.position.set(0, 4.2, -5.2);
    spot.target.position.set(0, 0.9, -6);
    spot.castShadow = true;
    spot.shadow.mapSize.set(1024, 1024);
    spot.shadow.bias = -0.0005;
    this.scene.add(spot, spot.target);

    const warm = '#ffd9a0';
    const spots: Array<[number, number, number, number]> = [
      [-6, 3.6, -1, 70],
      [6, 3.6, -1, 70],
      [0, 3.6, 3.5, 70],
      [-6, 3.4, -9.5, 60],
      [6, 3.4, -9.5, 60],
    ];
    for (const [x, y, z, power] of spots) {
      const light = new THREE.PointLight(warm, power, 0, 2);
      light.position.set(x, y, z);
      this.scene.add(light);
    }

    // chandeliers
    const brass = this.std('#d2a94f', 0.35, 0.8);
    const glow = this.own(new THREE.MeshBasicMaterial({ color: '#ffe6b8' }));
    const bulbGeo = this.own(new THREE.SphereGeometry(0.06, 10, 8));
    for (const z of [0.5, -9.5]) {
      const group = new THREE.Group();
      group.position.set(0, 3.7, z);
      this.scene.add(group);
      this.add(new THREE.CylinderGeometry(0.01, 0.01, 0.9, 6), brass, group, false).position.y = 0.65;
      const ring = this.add(new THREE.TorusGeometry(0.5, 0.025, 8, 32), brass, group, false);
      ring.rotation.x = Math.PI / 2;
      for (let i = 0; i < 10; i++) {
        const a = (i / 10) * Math.PI * 2;
        const bulb = new THREE.Mesh(bulbGeo, glow);
        bulb.position.set(Math.cos(a) * 0.5, 0.08, Math.sin(a) * 0.5);
        group.add(bulb);
      }
    }
  }

  private buildSigns(): void {
    // neon on the back wall
    const [neon, g] = makeCanvas(1024, 256);
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.font = '700 170px Georgia, serif';
    g.shadowColor = '#ff4f7a';
    g.shadowBlur = 40;
    g.fillStyle = '#ffd6e0';
    g.fillText('CASINO', 512, 135);
    g.shadowBlur = 16;
    g.fillText('CASINO', 512, 135);
    const sign = this.add(
      new THREE.PlaneGeometry(5, 1.25),
      this.own(new THREE.MeshBasicMaterial({ map: this.texture(neon), transparent: true })),
      this.scene,
      false,
    );
    sign.position.set(0, 3.8, ROOM.backZ + 0.04);

    // sign hanging over the blackjack table
    const [hang, h] = makeCanvas(768, 192);
    h.fillStyle = '#16191a';
    h.fillRect(0, 0, 768, 192);
    h.strokeStyle = '#d2a94f';
    h.lineWidth = 10;
    h.strokeRect(12, 12, 744, 168);
    h.fillStyle = '#d2a94f';
    h.textAlign = 'center';
    h.textBaseline = 'middle';
    h.font = '700 92px Georgia, serif';
    h.fillText('BLACKJACK', 384, 82);
    h.fillStyle = '#faf6ec';
    h.font = '400 38px Georgia, serif';
    h.fillText('pays 3 to 2', 384, 146);
    const hanging = this.add(
      new THREE.PlaneGeometry(1.8, 0.45),
      this.own(new THREE.MeshBasicMaterial({ map: this.texture(hang), side: THREE.DoubleSide })),
      this.scene,
      false,
    );
    hanging.position.set(0, 2.6, -6);
    const brass = this.std('#d2a94f', 0.35, 0.8);
    for (const side of [-1, 1]) {
      this.add(new THREE.CylinderGeometry(0.008, 0.008, 1.8, 6), brass, this.scene, false).position.set(side * 0.85, 3.7, -6);
    }
  }

  private buildPillars(): void {
    const marble = this.std('#d9d2c4', 0.35);
    const brass = this.std('#d2a94f', 0.35, 0.8);
    for (const [x, z] of [[-7.5, 1.5], [7.5, 1.5], [-7.5, -9.5], [7.5, -9.5]]) {
      const group = new THREE.Group();
      group.position.set(x, 0, z);
      this.scene.add(group);
      this.add(new THREE.BoxGeometry(0.8, 0.25, 0.8), brass, group).position.y = 0.125;
      this.add(new THREE.CylinderGeometry(0.28, 0.3, ROOM.height - 0.5, 20), marble, group).position.y = ROOM.height / 2;
      this.add(new THREE.BoxGeometry(0.8, 0.25, 0.8), brass, group).position.y = ROOM.height - 0.125;
      this.colliders.push({ x, z, hx: 0.4, hz: 0.4 });
    }
  }

  /* ---------------------------------------------------------------------- */
  /*  Slot machines                                                         */
  /* ---------------------------------------------------------------------- */

  private buildSlots(): void {
    const symbols = ['7', 'BAR', '♦', '♠', '♥', '★'];
    const titles = ['LUCKY SEVENS', 'GOLD RUSH', 'DIAMOND JACKPOT', 'ROYAL FLUSH', 'HIGH ROLLER', 'WILD STARS'];
    const colors = ['#d2a94f', '#7fd0ff', '#ff6b8a', '#9be28b', '#ffb347', '#c9a0ff'];
    const screens: THREE.MeshStandardMaterial[] = titles.map((title, i) => {
      const [canvas, g] = makeCanvas(256, 192);
      g.fillStyle = '#0b0b12';
      g.fillRect(0, 0, 256, 192);
      g.fillStyle = colors[i];
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.font = '700 26px Georgia, serif';
      g.fillText(title, 128, 28);
      for (let r = 0; r < 3; r++) {
        g.fillStyle = '#faf6ec';
        g.fillRect(24 + r * 76, 58, 68, 90);
        g.fillStyle = r === 1 || symbols[(i + r) % 6] === '♦' || symbols[(i + r) % 6] === '♥' ? '#a31526' : '#16191a';
        g.font = '700 44px Georgia, serif';
        g.fillText(symbols[(i * 2 + r * 3) % symbols.length], 58 + r * 76, 104);
      }
      const tex = this.texture(canvas);
      const mat = this.own(
        new THREE.MeshStandardMaterial({ map: tex, emissive: '#ffffff', emissiveMap: tex, emissiveIntensity: 0.9, roughness: 0.4 }),
      );
      this.slotScreens.push(mat);
      return mat;
    });

    const bodies = ['#5a1220', '#1f3b63', '#232a26', '#5b2a7a'].map((c) => this.std(c, 0.45, 0.2));
    const brass = this.std('#d2a94f', 0.3, 0.8);
    const dark = this.std('#16191a', 0.6);
    const seat = this.std('#7a1d2e', 0.7);
    const redBtn = this.own(new THREE.MeshStandardMaterial({ color: '#d63a3a', emissive: '#d63a3a', emissiveIntensity: 0.5 }));
    const lampMats = colors.map((c) => this.own(new THREE.MeshBasicMaterial({ color: c })));

    const bodyGeo = this.own(new THREE.BoxGeometry(0.78, 1.75, 0.6));
    const capGeo = this.own(new THREE.BoxGeometry(0.82, 0.2, 0.64));
    const screenGeo = this.own(new THREE.PlaneGeometry(0.56, 0.42));
    const deckGeo = this.own(new THREE.BoxGeometry(0.78, 0.08, 0.36));
    const btnGeo = this.own(new THREE.CylinderGeometry(0.035, 0.035, 0.03, 12));
    const lampGeo = this.own(new THREE.BoxGeometry(0.5, 0.1, 0.08));
    const stoolGeo = this.own(new THREE.CylinderGeometry(0.17, 0.17, 0.08, 16));
    const stemGeo = this.own(new THREE.CylinderGeometry(0.03, 0.03, 0.42, 8));

    let index = 0;
    for (const side of [-1, 1]) {
      for (let z = -12.6; z <= 5.4; z += 1.3) {
        const machine = new THREE.Group();
        machine.position.set(side * 11.5, 0, z);
        machine.rotation.y = side === -1 ? Math.PI / 2 : -Math.PI / 2;
        this.scene.add(machine);

        const bodyMat = bodies[index % bodies.length];
        this.add(bodyGeo, bodyMat, machine, false).position.y = 0.875;
        this.add(capGeo, brass, machine, false).position.y = 1.85;
        const lamp = new THREE.Mesh(lampGeo, lampMats[index % lampMats.length]);
        lamp.position.set(0, 2.0, 0.28);
        machine.add(lamp);
        const screen = new THREE.Mesh(screenGeo, screens[index % screens.length]);
        screen.position.set(0, 1.32, 0.302);
        machine.add(screen);
        const deck = this.add(deckGeo, dark, machine, false);
        deck.position.set(0, 0.92, 0.38);
        deck.rotation.x = -0.25;
        for (let b = -1; b <= 1; b++) {
          const btn = new THREE.Mesh(btnGeo, redBtn);
          btn.position.set(b * 0.16, 0.97, 0.4);
          machine.add(btn);
        }
        this.add(stemGeo, dark, machine, false).position.set(0, 0.21, 0.85);
        this.add(stoolGeo, seat, machine, false).position.set(0, 0.46, 0.85);
        index++;
      }
    }
  }

  /* ---------------------------------------------------------------------- */
  /*  Tables                                                                */
  /* ---------------------------------------------------------------------- */

  private buildRoulette(): void {
    const group = new THREE.Group();
    group.position.set(-6.8, 0, -4.8);
    group.rotation.y = 0.4;
    this.scene.add(group);

    const wood = this.std('#3a2418', 0.5);
    const brass = this.std('#d2a94f', 0.3, 0.8);

    // betting layout
    const [layout, g] = makeCanvas(1024, 420);
    g.fillStyle = '#14513b';
    g.fillRect(0, 0, 1024, 420);
    g.strokeStyle = 'rgba(250,246,236,0.85)';
    g.lineWidth = 4;
    const cellW = 62;
    const cellH = 82;
    const x0 = 200;
    const y0 = 60;
    for (let col = 0; col < 12; col++) {
      for (let row = 0; row < 3; row++) {
        const number = col * 3 + (3 - row);
        const red = [1, 3, 5, 7, 9, 12, 14, 16, 18, 19, 21, 23, 25, 27, 30, 32, 34, 36].includes(number);
        g.fillStyle = red ? '#a31526' : '#16191a';
        g.fillRect(x0 + col * cellW, y0 + row * cellH, cellW, cellH);
        g.strokeRect(x0 + col * cellW, y0 + row * cellH, cellW, cellH);
        g.fillStyle = '#faf6ec';
        g.font = '700 30px Georgia, serif';
        g.textAlign = 'center';
        g.textBaseline = 'middle';
        g.fillText(String(number), x0 + col * cellW + cellW / 2, y0 + row * cellH + cellH / 2);
      }
    }
    g.fillStyle = '#1f7a3f';
    g.fillRect(x0 - 70, y0, 70, cellH * 3);
    g.strokeRect(x0 - 70, y0, 70, cellH * 3);
    g.fillStyle = '#faf6ec';
    g.fillText('0', x0 - 35, y0 + (cellH * 3) / 2);

    this.add(new THREE.BoxGeometry(2.7, 0.8, 1.3), wood, group).position.y = 0.4;
    const felt = this.add(
      new THREE.PlaneGeometry(2.5, 1.02),
      this.own(new THREE.MeshStandardMaterial({ map: this.texture(layout), roughness: 1 })),
      group,
      false,
    );
    felt.rotation.x = -Math.PI / 2;
    felt.position.y = 0.802;
    this.add(new THREE.BoxGeometry(2.8, 0.06, 1.4), brass, group).position.y = 0.78;

    // spinning wheel
    const [wheel, w] = makeCanvas(512, 512);
    w.translate(256, 256);
    for (let i = 0; i < 37; i++) {
      w.fillStyle = i === 0 ? '#1f7a3f' : i % 2 ? '#a31526' : '#16191a';
      w.beginPath();
      w.moveTo(0, 0);
      w.arc(0, 0, 250, (i / 37) * Math.PI * 2, ((i + 1) / 37) * Math.PI * 2);
      w.fill();
    }
    w.fillStyle = '#d2a94f';
    w.beginPath();
    w.arc(0, 0, 150, 0, Math.PI * 2);
    w.fill();
    w.fillStyle = '#3a2418';
    w.beginPath();
    w.arc(0, 0, 120, 0, Math.PI * 2);
    w.fill();
    const wheelMat = this.own(new THREE.MeshStandardMaterial({ map: this.texture(wheel), roughness: 0.4 }));
    const bowl = this.add(new THREE.CylinderGeometry(0.34, 0.3, 0.08, 40), [wood, wheelMat, wood], group);
    bowl.position.set(0.95, 0.86, 0);
    this.roulette = bowl;
    this.add(new THREE.CylinderGeometry(0.34, 0.34, 0.02, 40), brass, group, false).position.set(0.95, 0.81, 0);

    this.colliders.push({ x: -6.8, z: -4.8, hx: 1.5, hz: 0.85 });
  }

  private chipMaterials(color: string): THREE.Material[] {
    const [top, g] = makeCanvas(128, 128);
    g.fillStyle = color;
    g.fillRect(0, 0, 128, 128);
    g.strokeStyle = '#f3eee0';
    g.lineWidth = 6;
    g.beginPath();
    g.arc(64, 64, 44, 0, Math.PI * 2);
    g.stroke();
    g.fillStyle = '#f3eee0';
    for (let i = 0; i < 6; i++) {
      g.save();
      g.translate(64, 64);
      g.rotate((i / 6) * Math.PI * 2);
      g.fillRect(-7, -62, 14, 16);
      g.restore();
    }
    const [side, s] = makeCanvas(64, 8);
    s.fillStyle = color;
    s.fillRect(0, 0, 64, 8);
    s.fillStyle = '#f3eee0';
    s.fillRect(0, 0, 14, 8);
    const sideTex = this.texture(side, 3, 1);
    const topTex = this.texture(top);
    return [
      this.own(new THREE.MeshStandardMaterial({ map: sideTex, roughness: 0.45 })),
      this.own(new THREE.MeshStandardMaterial({ map: topTex, roughness: 0.45 })),
      this.own(new THREE.MeshStandardMaterial({ map: topTex, roughness: 0.45 })),
    ];
  }

  private cardMaterials(rank: string, suit: string, faceUp: boolean): THREE.Material[] {
    const edge = this.std('#e8e2d2', 0.8);
    const [canvas, g] = makeCanvas(128, 180);
    if (faceUp) {
      g.fillStyle = '#faf6ec';
      g.fillRect(0, 0, 128, 180);
      g.fillStyle = suit === '♥' || suit === '♦' ? '#a31526' : '#16191a';
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.font = '700 30px Georgia, serif';
      g.fillText(rank, 22, 26);
      g.font = '700 70px Georgia, serif';
      g.fillText(suit, 64, 94);
    } else {
      g.fillStyle = '#faf6ec';
      g.fillRect(0, 0, 128, 180);
      g.fillStyle = '#9e1f32';
      g.fillRect(8, 8, 112, 164);
      g.strokeStyle = 'rgba(250,246,236,0.5)';
      g.lineWidth = 2;
      for (let i = -180; i < 180; i += 16) {
        g.beginPath();
        g.moveTo(i, 0);
        g.lineTo(i + 180, 180);
        g.stroke();
      }
    }
    const tex = this.texture(canvas);
    const face = this.own(new THREE.MeshStandardMaterial({ map: tex, roughness: 0.55 }));
    return [edge, edge, face, face, edge, edge];
  }

  private buildBlackjackTable(at: THREE.Vector3, rotY: number, hero: boolean): void {
    const group = new THREE.Group();
    group.position.copy(at);
    group.rotation.y = rotY;
    this.scene.add(group);

    const felt = this.std('#14513b', 1);
    const wood = this.std('#3a2418', 0.5);
    const dark = this.std('#16191a', 0.6);
    const brass = this.std('#d2a94f', 0.3, 0.8);

    const ellipse = (a: number, b: number) => {
      const shape = new THREE.Shape();
      shape.absellipse(0, 0, a, b, 0, Math.PI * 2, false, 0);
      return shape;
    };
    const slab = (shape: THREE.Shape, depth: number, y: number, mat: THREE.Material) => {
      const geo = new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: false, curveSegments: 64 });
      const mesh = this.add(geo, mat, group);
      mesh.rotation.x = -Math.PI / 2;
      mesh.position.y = y;
      return mesh;
    };

    slab(ellipse(1.5, 0.95), 0.1, 0.8, felt);
    const rim = ellipse(1.62, 1.07);
    rim.holes.push(new THREE.Path().absellipse(0, 0, 1.5, 0.95, 0, Math.PI * 2, false, 0));
    slab(rim, 0.14, 0.83, wood);
    slab(ellipse(1.4, 0.85), 0.72, 0.08, dark);
    slab(ellipse(1.2, 0.72), 0.08, 0, brass);

    // printed markings
    const [marks, g] = makeCanvas(1536, 972);
    g.textAlign = 'center';
    g.textBaseline = 'alphabetic';
    g.fillStyle = 'rgba(210,169,79,0.9)';
    g.font = '600 64px Georgia, serif';
    drawArcText(g, 'BLACKJACK PAYS 3 TO 2', 768, 1228, 768, 12);
    g.fillStyle = 'rgba(250,246,236,0.75)';
    g.font = '400 40px Georgia, serif';
    drawArcText(g, 'Dealer must stand on all 17s', 768, 1228, 700, 6);
    g.strokeStyle = 'rgba(210,169,79,0.8)';
    g.lineWidth = 6;
    for (const [x, z] of [[-0.78, 0.5], [0, 0.6], [0.78, 0.5]]) {
      g.beginPath();
      g.arc(768 + x * 512, ((z + 0.95) / 1.9) * 972, 56, 0, Math.PI * 2);
      g.stroke();
    }
    const markings = this.add(
      new THREE.PlaneGeometry(3, 1.9),
      this.own(new THREE.MeshStandardMaterial({ map: this.texture(marks), transparent: true, roughness: 1 })),
      group,
      false,
    );
    markings.rotation.x = -Math.PI / 2;
    markings.position.y = 0.902;

    // chip rack, chips and cards
    this.add(new THREE.BoxGeometry(1.3, 0.04, 0.26), dark, group).position.set(0, 0.92, -0.78);
    const chipGeo = this.own(new THREE.CylinderGeometry(0.024, 0.024, 0.0042, 24));
    const colors = ['#9e1f32', '#1f3b63', '#232a26', '#5b2a7a'];
    colors.forEach((color, i) => {
      const mats = this.chipMaterials(color);
      for (const col of [0, 1]) {
        const x = -0.5 + (i * 2 + col) * 0.14;
        for (let j = 0; j < 6; j++) {
          const chip = new THREE.Mesh(chipGeo, mats);
          chip.position.set(x, 0.945 + j * 0.0044, -0.78);
          chip.castShadow = true;
          group.add(chip);
        }
      }
    });

    if (hero) {
      const mats = this.chipMaterials('#232a26');
      for (let j = 0; j < 4; j++) {
        const chip = new THREE.Mesh(chipGeo, mats);
        chip.position.set(0, 0.9 + 0.0021 + j * 0.0044, 0.6);
        chip.castShadow = true;
        group.add(chip);
      }
      const cardGeo = this.own(new THREE.BoxGeometry(0.063, 0.0008, 0.089));
      const place = (rank: string, suit: string, faceUp: boolean, x: number, z: number, yaw: number, y: number) => {
        const card = new THREE.Mesh(cardGeo, this.cardMaterials(rank, suit, faceUp));
        card.position.set(x, y, z);
        card.rotation.y = yaw;
        card.castShadow = true;
        group.add(card);
      };
      place('K', '♠', true, -0.04, -0.4, 0.05, 0.9012);
      place('', '', false, 0.04, -0.4, -0.03, 0.9012);
      place('A', '♥', true, -0.03, 0.28, 0.1, 0.9012);
      place('9', '♣', true, 0.03, 0.28, -0.08, 0.9022);
    } else {
      // a closed table
      const [closed, c] = makeCanvas(512, 128);
      c.fillStyle = '#16191a';
      c.fillRect(0, 0, 512, 128);
      c.strokeStyle = '#d2a94f';
      c.lineWidth = 6;
      c.strokeRect(6, 6, 500, 116);
      c.fillStyle = '#d2a94f';
      c.textAlign = 'center';
      c.textBaseline = 'middle';
      c.font = '700 54px Georgia, serif';
      c.fillText('TABLE CLOSED', 256, 66);
      const sign = this.add(
        new THREE.PlaneGeometry(0.5, 0.125),
        this.own(new THREE.MeshBasicMaterial({ map: this.texture(closed), side: THREE.DoubleSide })),
        group,
        false,
      );
      sign.position.set(0, 1.02, 0.2);
    }

    // solid for walking: the table plus a little room around it
    const cos = Math.abs(Math.cos(rotY));
    const sin = Math.abs(Math.sin(rotY));
    const hx = 1.62 * cos + 1.07 * sin;
    const hz = 1.62 * sin + 1.07 * cos;
    this.colliders.push({ x: at.x, z: at.z, hx: hx + 0.05, hz: hz + 0.05 });
  }
}
