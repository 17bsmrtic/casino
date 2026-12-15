import * as THREE from 'three';
import { makeCarpetTexture, makeWallTexture } from '../shared/casino-look';
import {
  createFruitStation,
  FruitStation,
  LightMode,
  SEGMENT_ANGLE,
  TABLE_TOP,
  WHEEL_CENTER,
  WHEEL_RADIUS,
} from './fruit-station';
import { FRUITS, FruitId } from './fruit-wheel.models';

const CHIP_COLORS: Record<number, string> = {
  10: '#9e1f32',
  50: '#1f3b63',
  100: '#232a26',
  500: '#5b2a7a',
};
const DENOMINATIONS = [500, 100, 50, 10];

const easeOutQuart = (t: number) => 1 - Math.pow(1 - t, 4);

export class FruitWheelScene {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.PerspectiveCamera(58, 1, 0.05, 60);
  private readonly loupe = new THREE.PerspectiveCamera(38, 2.75, 0.05, 20);
  private width = 1;
  private height = 1;
  private readonly clock = new THREE.Clock();
  private readonly owned: Array<{ dispose(): void }> = [];
  private readonly station: FruitStation;
  private readonly chipGroup = new THREE.Group();
  private readonly chipGeo: THREE.CylinderGeometry;
  private readonly chipMats = new Map<number, THREE.MeshStandardMaterial>();

  private raf = 0;
  private time = 0;
  private disposed = false;
  private aspect = 1.6;
  private mode: LightMode = 'idle';
  private celebrateUntil = 0;

  /** Total clockwise rotation of the wheel, in radians. */
  private angle = 0;
  private spin: { from: number; to: number; t: number; duration: number; done: () => void } | null = null;
  private speed = 0;
  private drift = true;

  private shownBets: Record<FruitId, number> | null = null;

  /** `readBets` is polled every frame; the chips are rebuilt whenever it returns a new object. */
  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly readBets: () => Record<FruitId, number>,
  ) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.shadowMap.enabled = true;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;

    const own = <T extends { dispose(): void }>(o: T): T => {
      this.owned.push(o);
      return o;
    };
    const aniso = this.renderer.capabilities.getMaxAnisotropy();
    this.chipGeo = own(new THREE.CylinderGeometry(0.05, 0.05, 0.009, 28));

    this.scene.background = new THREE.Color('#120709');
    this.scene.fog = new THREE.FogExp2('#120709', 0.035);

    // room: carpet and wallpaper like the casino floor
    const floor = new THREE.Mesh(
      own(new THREE.PlaneGeometry(40, 40)),
      own(new THREE.MeshStandardMaterial({ map: makeCarpetTexture(own, 20, 20, aniso), roughness: 1 })),
    );
    floor.rotation.x = -Math.PI / 2;
    floor.receiveShadow = true;
    this.scene.add(floor);
    const wall = new THREE.Mesh(
      own(new THREE.PlaneGeometry(24, 4.6)),
      own(new THREE.MeshStandardMaterial({ map: makeWallTexture(own, 12, aniso), roughness: 0.9 })),
    );
    wall.position.set(0, 2.3, -2.6);
    this.scene.add(wall);
    const brass = own(new THREE.MeshStandardMaterial({ color: '#d2a94f', roughness: 0.35, metalness: 0.8 }));
    const cornice = new THREE.Mesh(own(new THREE.BoxGeometry(24, 0.16, 0.12)), brass);
    cornice.position.set(0, 4.52, -2.55);
    this.scene.add(cornice);

    // lights
    this.scene.add(new THREE.HemisphereLight('#ffe2bd', '#3a1a1e', 1.5));
    const key = new THREE.SpotLight('#fff0d4', 90, 0, 0.7, 0.6, 2);
    key.position.set(0, 4.2, 2.4);
    key.target.position.set(0, 1.2, -0.3);
    key.castShadow = true;
    key.shadow.mapSize.set(1024, 1024);
    key.shadow.bias = -0.0005;
    this.scene.add(key, key.target);
    for (const [x, y, z, power] of [
      [-3, 3.4, 0.5, 40],
      [3, 3.4, 0.5, 40],
    ] as const) {
      const light = new THREE.PointLight('#ffd9a0', power, 0, 2);
      light.position.set(x, y, z);
      this.scene.add(light);
    }

    this.station = createFruitStation(own, aniso);
    this.scene.add(this.station.group);
    this.scene.add(this.chipGroup);

    // close-up of the wedges at the pointer, so the landing fruit is easy to read
    this.loupe.position.set(0, WHEEL_CENTER.y + WHEEL_RADIUS * 0.8, WHEEL_CENTER.z + 0.42);
    this.loupe.lookAt(0, WHEEL_CENTER.y + WHEEL_RADIUS * 0.84, WHEEL_CENTER.z);
    this.resize(canvas.clientWidth || 1, canvas.clientHeight || 1);
    this.animate();
  }

  resize(width: number, height: number): void {
    if (width < 1 || height < 1) return;
    this.renderer.setSize(width, height, false);
    this.width = width;
    this.height = height;
    this.aspect = width / height;
    this.camera.aspect = this.aspect;
    // pull back on narrow screens so the whole table still fits
    const back = Math.max(1, 1.6 / this.aspect);
    this.camera.position.set(0, 2.45 + (back - 1) * 0.4, 2.4 * back);
    this.camera.lookAt(0, 2.0, -0.6);
    this.camera.updateProjectionMatrix();
  }

  /** Puts a stack of chips on each fruit that has a bet. */
  setBets(bets: Record<FruitId, number>): void {
    this.chipGroup.clear();
    for (const fruit of FRUITS) {
      let amount = bets[fruit.id];
      if (amount <= 0) continue;
      const spot = this.station.spots[fruit.id];
      let stackIndex = 0;
      for (const value of DENOMINATIONS) {
        const count = Math.min(Math.floor(amount / value), 12);
        amount -= Math.floor(amount / value) * value;
        if (count === 0) continue;
        const stackX = spot.x + (stackIndex - 0.5) * 0.11;
        for (let j = 0; j < count; j++) {
          const chip = new THREE.Mesh(this.chipGeo, this.materialFor(value));
          chip.position.set(stackX, TABLE_TOP + 0.005 + j * 0.0095, spot.z + 0.045);
          chip.rotation.y = Math.random() * Math.PI;
          chip.castShadow = true;
          this.chipGroup.add(chip);
        }
        stackIndex++;
      }
    }
  }

  /** Spins until the pointer rests on segment `index`. */
  spinTo(index: number): Promise<void> {
    return new Promise((done) => {
      const jitter = (Math.random() - 0.5) * SEGMENT_ANGLE * 0.6;
      const target = -((index + 0.5) * SEGMENT_ANGLE + jitter);
      const turn = Math.PI * 2;
      const current = this.angle;
      const delta = ((((target - current) % turn) + turn) % turn) + turn * (5 + Math.floor(Math.random() * 2));
      this.spin = { from: current, to: current + delta, t: 0, duration: 6.5, done };
      this.mode = 'spin';
      this.drift = false;
    });
  }

  celebrate(): void {
    this.mode = 'win';
    this.celebrateUntil = this.time + 3;
  }

  dispose(): void {
    this.disposed = true;
    cancelAnimationFrame(this.raf);
    this.owned.forEach((o) => o.dispose());
    this.chipMats.forEach((m) => m.dispose());
    this.renderer.dispose();
  }

  private materialFor(value: number): THREE.MeshStandardMaterial {
    let mat = this.chipMats.get(value);
    if (!mat) {
      mat = new THREE.MeshStandardMaterial({ color: CHIP_COLORS[value] ?? '#888', roughness: 0.45 });
      this.chipMats.set(value, mat);
    }
    return mat;
  }

  private readonly animate = (): void => {
    if (this.disposed) return;
    this.raf = requestAnimationFrame(this.animate);
    const dt = Math.min(this.clock.getDelta(), 0.05);
    this.time += dt;

    const bets = this.readBets();
    if (bets !== this.shownBets) {
      this.shownBets = bets;
      this.setBets(bets);
    }

    const previous = this.angle;
    if (this.spin) {
      this.spin.t = Math.min(1, this.spin.t + dt / this.spin.duration);
      this.angle = this.spin.from + (this.spin.to - this.spin.from) * easeOutQuart(this.spin.t);
      if (this.spin.t >= 1) {
        const done = this.spin.done;
        this.spin = null;
        this.mode = 'idle';
        done();
      }
    } else {
      // gentle idle drift while waiting for bets
      if (this.drift) this.angle += dt * 0.05;
    }
    this.speed = dt > 0 ? (this.angle - previous) / dt : 0;
    this.station.wheel.rotation.z = -this.angle;
    this.station.flap(this.angle, this.spin ? this.speed : 0);

    if (this.mode === 'win' && this.time > this.celebrateUntil) this.mode = 'idle';
    this.station.update(this.time, this.mode);
    this.renderer.render(this.scene, this.camera);
    this.renderLoupe();
  };

  /** Draws the pointer close-up into the box the page frames with its `.loupe` element. */
  private renderLoupe(): void {
    const w = Math.min(352, this.width * 0.6);
    const h = 128;
    const x = (this.width - w) / 2;
    const y = this.height - 68 - h; // viewport origin is the bottom-left corner
    if (w < 80 || y < 0) return;
    this.loupe.aspect = w / h;
    this.loupe.updateProjectionMatrix();
    this.renderer.setScissorTest(true);
    this.renderer.setViewport(x, y, w, h);
    this.renderer.setScissor(x, y, w, h);
    this.renderer.clearDepth();
    this.renderer.render(this.scene, this.loupe);
    this.renderer.setScissorTest(false);
    this.renderer.setViewport(0, 0, this.width, this.height);
  }
}
