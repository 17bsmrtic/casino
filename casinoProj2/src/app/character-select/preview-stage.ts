import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { Gambler } from './characters';

const SEAT_Y = 0.545; // the table characters' glTF origin is the seat of their chair

/**
 * The 3D part of the character select screen (Risk of Rain 2 style): the chosen gambler sits on a stool on a round
 * platform under a spotlight, in a dark smoky room. Drag to turn them; they slowly turn on their own.
 * Locked rivals are shown as dark silhouettes lit only by a coloured rim light; brand-new characters as a glowing "?".
 */
export class PreviewStage {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.PerspectiveCamera(32, 1, 0.05, 60);
  private readonly turntable = new THREE.Group();
  private readonly holder = new THREE.Group();
  private readonly stool = new THREE.Group();
  private readonly rim: THREE.SpotLight;
  private readonly key: THREE.SpotLight;
  private readonly ring: THREE.Mesh;
  private readonly ringMat: THREE.MeshBasicMaterial;
  private readonly silhouetteMat = new THREE.MeshStandardMaterial({ color: 0x08070a, roughness: 0.55, metalness: 0.1 });
  private readonly loader = new GLTFLoader();
  private readonly models = new Map<string, Promise<THREE.Object3D | null>>();
  private readonly disposables: { dispose(): void }[] = [];
  private readonly resizeObserver: ResizeObserver;
  private frame = 0;
  private last = 0;
  private time = 0;
  private showToken = 0;
  private spin = 0.35; // rad/s
  private dragging = false;
  private dragX = 0;
  private intro = 1; // 0..1, the "drop in" when a character is picked
  private flash = 0;
  private current: THREE.Object3D | null = null;
  private currentAnim: ((t: number) => void) | null = null;
  private disposed = false;

  constructor(private readonly canvas: HTMLCanvasElement) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: false });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    const bg = new THREE.Color('#0b0709');
    this.scene.background = bg;
    this.scene.fog = new THREE.FogExp2(bg, 0.16);

    this.camera.position.set(0, 1.55, 7.4);
    this.camera.lookAt(0, 0.98, 0);

    // ---- lights: dim room, a warm key spot from above-front, a coloured rim from behind
    this.scene.add(new THREE.HemisphereLight('#3a2a2e', '#050304', 0.55));
    this.key = new THREE.SpotLight('#ffe2b8', 60, 12, 0.42, 0.55, 1.6);
    this.key.position.set(1.2, 4.6, 2.6);
    this.key.target.position.set(0, 0.8, 0);
    this.key.castShadow = true;
    this.key.shadow.mapSize.set(1024, 1024);
    this.key.shadow.bias = -0.0005;
    this.scene.add(this.key, this.key.target);

    this.rim = new THREE.SpotLight('#d3ad5e', 80, 10, 0.6, 0.6, 1.4);
    this.rim.position.set(-0.6, 2.6, -2.8);
    this.rim.target.position.set(0, 0.9, 0);
    this.scene.add(this.rim, this.rim.target);

    // ---- the room: dark floor, a felt-green platform with a glowing edge, haze
    const floor = new THREE.Mesh(
      this.own(new THREE.CircleGeometry(14, 48)),
      this.own(new THREE.MeshStandardMaterial({ color: '#140c0e', roughness: 0.95 })),
    );
    floor.rotation.x = -Math.PI / 2;
    floor.receiveShadow = true;
    this.scene.add(floor);

    const platform = new THREE.Mesh(
      this.own(new THREE.CylinderGeometry(1.05, 1.12, 0.12, 64)),
      this.own(new THREE.MeshStandardMaterial({ color: '#15402a', roughness: 0.9 })),
    );
    platform.position.y = 0.06;
    platform.receiveShadow = true;
    this.scene.add(platform);

    const railMat = this.own(new THREE.MeshStandardMaterial({ color: '#2a1610', roughness: 0.5 }));
    const rail = new THREE.Mesh(this.own(new THREE.TorusGeometry(1.08, 0.045, 12, 80)), railMat);
    rail.rotation.x = -Math.PI / 2;
    rail.position.y = 0.12;
    this.scene.add(rail);

    this.ringMat = this.own(new THREE.MeshBasicMaterial({ color: '#d3ad5e', transparent: true, opacity: 0.7 }));
    this.ring = new THREE.Mesh(this.own(new THREE.RingGeometry(1.16, 1.2, 96)), this.ringMat);
    this.ring.rotation.x = -Math.PI / 2;
    this.ring.position.y = 0.005;
    this.scene.add(this.ring);

    // a soft pool of light on the floor under the spot
    const pool = new THREE.Mesh(
      this.own(new THREE.CircleGeometry(2.4, 48)),
      this.own(
        new THREE.MeshBasicMaterial({
          map: this.radialTexture('rgba(255,226,184,0.22)', 'rgba(255,226,184,0)'),
          transparent: true,
          depthWrite: false,
        }),
      ),
    );
    pool.rotation.x = -Math.PI / 2;
    pool.position.y = 0.002;
    this.scene.add(pool);

    // the bar stool the table characters sit on
    const wood = this.own(new THREE.MeshStandardMaterial({ color: '#3b2016', roughness: 0.6 }));
    const leather = this.own(new THREE.MeshStandardMaterial({ color: '#5c1418', roughness: 0.7 }));
    const brass = this.own(new THREE.MeshStandardMaterial({ color: '#b08a4a', roughness: 0.35, metalness: 0.8 }));
    const cushion = new THREE.Mesh(this.own(new THREE.CylinderGeometry(0.26, 0.24, 0.08, 32)), leather);
    cushion.position.y = SEAT_Y - 0.04;
    const post = new THREE.Mesh(this.own(new THREE.CylinderGeometry(0.035, 0.035, SEAT_Y - 0.2, 12)), brass);
    post.position.y = (SEAT_Y - 0.08 + 0.12) / 2 + 0.02;
    const foot = new THREE.Mesh(this.own(new THREE.CylinderGeometry(0.2, 0.24, 0.04, 32)), wood);
    foot.position.y = 0.14;
    const footRing = new THREE.Mesh(this.own(new THREE.TorusGeometry(0.17, 0.012, 8, 32)), brass);
    footRing.rotation.x = Math.PI / 2;
    footRing.position.y = 0.3;
    for (const m of [cushion, post, foot, footRing]) {
      m.castShadow = m.receiveShadow = true;
      this.stool.add(m);
    }
    this.turntable.add(this.stool, this.holder);
    this.scene.add(this.turntable);

    // drifting haze
    this.addDust();

    // ---- input: drag to turn
    canvas.addEventListener('pointerdown', this.onDown);
    window.addEventListener('pointermove', this.onMove);
    window.addEventListener('pointerup', this.onUp);

    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(canvas);
    this.resize();
    this.frame = requestAnimationFrame(this.loop);
  }

  /** Put a gambler on the stand. */
  show(g: Gambler): void {
    const token = ++this.showToken;
    this.setAccent(g.color, g.locked);
    this.intro = 0;
    this.flash = 1;
    this.clearCurrent();
    const p = g.preview;
    if (p.kind === 'rookie') {
      this.stool.visible = true;
      const r = this.makeRookie();
      this.mount(r.group, r.anim);
    } else if (p.kind === 'mystery') {
      this.stool.visible = false;
      const q = this.makeMystery(g.color);
      this.mount(q.group, q.anim);
    } else {
      this.stool.visible = true;
      void this.loadModel(p.url).then((model) => {
        if (token !== this.showToken || this.disposed) return;
        if (!model) {
          const q = this.makeMystery(g.color);
          this.stool.visible = false;
          this.mount(q.group, q.anim);
          return;
        }
        const copy = model.clone(true);
        const box = new THREE.Box3().setFromObject(copy);
        // the table characters' origin is their seat: they sit on the stool; anything standing goes on the floor
        const seated = box.min.y < -0.08;
        this.stool.visible = seated;
        copy.position.y = seated ? SEAT_Y : 0.12 - box.min.y;
        copy.traverse((o) => {
          const mesh = o as THREE.Mesh;
          if (!mesh.isMesh) return;
          mesh.castShadow = true;
          mesh.receiveShadow = true;
          if (g.locked) mesh.material = this.silhouetteMat;
        });
        this.mount(copy, null);
      });
    }
  }

  dispose(): void {
    this.disposed = true;
    cancelAnimationFrame(this.frame);
    this.resizeObserver.disconnect();
    this.canvas.removeEventListener('pointerdown', this.onDown);
    window.removeEventListener('pointermove', this.onMove);
    window.removeEventListener('pointerup', this.onUp);
    this.clearCurrent();
    for (const d of this.disposables) d.dispose();
    this.silhouetteMat.dispose();
    for (const p of this.models.values()) {
      void p.then((m) => m?.traverse((o) => disposeMesh(o)));
    }
    this.renderer.dispose();
  }

  // ------------------------------------------------------------------------------------------

  private mount(obj: THREE.Object3D, anim: ((t: number) => void) | null): void {
    this.current = obj;
    this.currentAnim = anim;
    this.holder.add(obj);
  }

  private clearCurrent(): void {
    if (!this.current) return;
    this.holder.remove(this.current);
    // models are cached and shared (clones share geometry); only the generated props are ours to free
    if (this.current.userData['ownsResources']) this.current.traverse((o) => disposeMesh(o));
    this.current = null;
    this.currentAnim = null;
  }

  private loadModel(url: string): Promise<THREE.Object3D | null> {
    let p = this.models.get(url);
    if (!p) {
      p = new Promise<THREE.Object3D | null>((resolve) => {
        this.loader.load(
          url,
          (gltf) => {
            // props baked into some models (their chips and cards at the table) are drawn by the table, not here
            gltf.scene.traverse((o) => {
              if (/^(Q_Chips|W_Chips|Q_Card)/.test(o.name)) o.visible = false;
            });
            resolve(gltf.scene);
          },
          undefined,
          () => resolve(null),
        );
      });
      this.models.set(url, p);
    }
    return p;
  }

  private setAccent(color: string, locked: boolean): void {
    const c = new THREE.Color(color);
    this.rim.color.copy(c);
    this.rim.intensity = locked ? 140 : 80;
    this.key.intensity = locked ? 6 : 60; // locked: no front light, just the outline
    this.ringMat.color.copy(c);
  }

  /** You play in first person, so the Rookie is a stack of chips and two face-down cards. */
  private makeRookie(): { group: THREE.Group; anim: (t: number) => void } {
    const g = new THREE.Group();
    g.userData['ownsResources'] = true;
    const chipTex = this.chipTexture('#b3261e');
    const edge = new THREE.MeshStandardMaterial({ color: '#b3261e', roughness: 0.5 });
    const face = new THREE.MeshStandardMaterial({ map: chipTex, roughness: 0.45 });
    const geo = new THREE.CylinderGeometry(0.11, 0.11, 0.022, 32);
    for (let i = 0; i < 14; i++) {
      const chip = new THREE.Mesh(geo, [edge, face, face]);
      chip.position.set(Math.sin(i * 1.7) * 0.006, SEAT_Y + 0.011 + i * 0.023, Math.cos(i * 2.3) * 0.006);
      chip.rotation.y = i * 0.9;
      chip.castShadow = chip.receiveShadow = true;
      g.add(chip);
    }
    const cardGeo = new THREE.BoxGeometry(0.25, 0.35, 0.004);
    const back = new THREE.MeshStandardMaterial({ map: this.cardBackTexture(), roughness: 0.6 });
    const cards = new THREE.Group();
    cards.position.y = 1.35;
    for (const [x, r] of [
      [-0.08, 0.12],
      [0.08, -0.12],
    ] as const) {
      const card = new THREE.Mesh(cardGeo, back);
      card.position.x = x;
      card.rotation.z = r;
      card.castShadow = true;
      cards.add(card);
    }
    g.add(cards);
    return {
      group: g,
      anim: (t: number) => {
        cards.position.y = 1.35 + Math.sin(t * 1.6) * 0.04;
        // keep the card backs turned towards the camera while the stand turns
        cards.rotation.y = -g.parent!.parent!.rotation.y + Math.sin(t * 0.7) * 0.35;
      },
    };
  }

  /** A brand-new character with no model yet: a big glowing question mark. */
  private makeMystery(color: string): { group: THREE.Group; anim: (t: number) => void } {
    const g = new THREE.Group();
    g.userData['ownsResources'] = true;
    const [canvas, ctx] = canvas2d(256, 256);
    ctx.font = 'bold 220px Georgia, serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.shadowColor = color;
    ctx.shadowBlur = 28;
    ctx.fillStyle = '#f3e9d2';
    ctx.fillText('?', 128, 140);
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false }));
    sprite.scale.set(1.1, 1.1, 1);
    sprite.position.y = 1.05;
    g.add(sprite);
    const glow = new THREE.PointLight(color, 6, 3, 2);
    glow.position.y = 1.0;
    g.add(glow);
    return {
      group: g,
      anim: (t: number) => {
        sprite.position.y = 1.05 + Math.sin(t * 1.4) * 0.06;
        glow.intensity = 5 + Math.sin(t * 3.1) * 1.5;
      },
    };
  }

  private addDust(): void {
    const n = 140;
    const pos = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2;
      const r = 0.3 + Math.random() * 2.4;
      pos[i * 3] = Math.cos(a) * r;
      pos[i * 3 + 1] = Math.random() * 3.2;
      pos[i * 3 + 2] = Math.sin(a) * r;
    }
    const geo = this.own(new THREE.BufferGeometry());
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    const mat = this.own(
      new THREE.PointsMaterial({
        size: 0.025,
        color: '#ffe2b8',
        transparent: true,
        opacity: 0.35,
        depthWrite: false,
        map: this.radialTexture('rgba(255,255,255,1)', 'rgba(255,255,255,0)'),
      }),
    );
    const dust = new THREE.Points(geo, mat);
    dust.name = 'dust';
    this.scene.add(dust);
  }

  private readonly loop = (now: number): void => {
    this.frame = requestAnimationFrame(this.loop);
    const dt = Math.min(0.05, this.last ? (now - this.last) / 1000 : 0);
    this.last = now;
    this.time += dt;

    if (!this.dragging) {
      // ease back to the idle turn after a drag
      this.spin += (0.35 - this.spin) * Math.min(1, dt * 1.5);
    }
    this.turntable.rotation.y += this.spin * dt;

    // drop-in when a character is picked: rise a little and settle
    this.intro = Math.min(1, this.intro + dt * 2.6);
    const e = 1 - Math.pow(1 - this.intro, 3);
    this.holder.position.y = (1 - e) * -0.25;
    this.holder.scale.setScalar(0.92 + 0.08 * e);
    this.flash = Math.max(0, this.flash - dt * 2.2);
    this.ringMat.opacity = 0.45 + 0.25 * Math.sin(this.time * 2) + this.flash * 0.5;

    this.currentAnim?.(this.time);

    const dust = this.scene.getObjectByName('dust');
    if (dust) dust.rotation.y += dt * 0.03;

    this.renderer.render(this.scene, this.camera);
  };

  private resize(): void {
    const w = this.canvas.clientWidth || 1;
    const h = this.canvas.clientHeight || 1;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    // keep the whole gambler in view on narrow screens
    this.camera.fov = w / h < 1 ? 40 : 27;
    this.camera.updateProjectionMatrix();
  }

  private readonly onDown = (e: PointerEvent): void => {
    this.dragging = true;
    this.dragX = e.clientX;
    this.spin = 0;
  };

  private readonly onMove = (e: PointerEvent): void => {
    if (!this.dragging) return;
    const dx = e.clientX - this.dragX;
    this.dragX = e.clientX;
    this.turntable.rotation.y += dx * 0.01;
    this.spin = dx * 0.6; // fling
  };

  private readonly onUp = (): void => {
    this.dragging = false;
  };

  private own<T extends { dispose(): void }>(o: T): T {
    this.disposables.push(o);
    return o;
  }

  private radialTexture(inner: string, outer: string): THREE.CanvasTexture {
    const [canvas, ctx] = canvas2d(128, 128);
    const grad = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
    grad.addColorStop(0, inner);
    grad.addColorStop(1, outer);
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 128, 128);
    return this.own(new THREE.CanvasTexture(canvas));
  }

  private chipTexture(color: string): THREE.CanvasTexture {
    const [canvas, ctx] = canvas2d(128, 128);
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(64, 64, 64, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#f2ead8';
    for (let i = 0; i < 8; i++) {
      ctx.save();
      ctx.translate(64, 64);
      ctx.rotate((i * Math.PI) / 4);
      ctx.fillRect(-8, -64, 16, 18);
      ctx.restore();
    }
    ctx.strokeStyle = '#f2ead8';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(64, 64, 36, 0, Math.PI * 2);
    ctx.stroke();
    const t = new THREE.CanvasTexture(canvas);
    t.colorSpace = THREE.SRGBColorSpace;
    return t;
  }

  private cardBackTexture(): THREE.CanvasTexture {
    const [canvas, ctx] = canvas2d(128, 180);
    ctx.fillStyle = '#efe8d8';
    ctx.fillRect(0, 0, 128, 180);
    ctx.fillStyle = '#8c1c18';
    ctx.fillRect(8, 8, 112, 164);
    ctx.strokeStyle = 'rgba(239,232,216,0.55)';
    ctx.lineWidth = 2;
    for (let i = -180; i < 180; i += 12) {
      ctx.beginPath();
      ctx.moveTo(8 + i, 8);
      ctx.lineTo(8 + i + 164, 172);
      ctx.moveTo(120 - i, 8);
      ctx.lineTo(120 - i - 164, 172);
      ctx.stroke();
    }
    ctx.strokeStyle = '#efe8d8';
    ctx.lineWidth = 3;
    ctx.strokeRect(14, 14, 100, 152);
    const t = new THREE.CanvasTexture(canvas);
    t.colorSpace = THREE.SRGBColorSpace;
    return t;
  }
}

function canvas2d(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return [c, c.getContext('2d')!];
}

function disposeMesh(o: THREE.Object3D): void {
  const mesh = o as THREE.Mesh & THREE.Sprite;
  if (mesh.geometry) mesh.geometry.dispose();
  const mats = Array.isArray(mesh.material) ? mesh.material : mesh.material ? [mesh.material] : [];
  for (const m of mats) {
    for (const v of Object.values(m)) if (v instanceof THREE.Texture) v.dispose();
    m.dispose();
  }
}
