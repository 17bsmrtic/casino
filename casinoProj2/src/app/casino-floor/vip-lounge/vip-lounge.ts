import * as THREE from 'three';
import { LOUNGE, LoungeBuilder, LoungeKit } from './lounge-types';
import { buildLoungeShell } from './lounge-shell';
import { buildLoungeBar } from './lounge-bar';
import { buildLoungeDecor } from './lounge-decor';
import { buildSalonShell } from './salon-shell';
import { buildSalonFurnish } from './salon-furnish';

/** A walking obstacle in world coordinates (same shape as the casino floor's boxes). */
export interface LoungeBox {
  x: number;
  z: number;
  hx: number;
  hz: number;
}

/**
 * The VIP lounge: the second level of the casino. It owns one group (placed with its floor centre at
 * `(cx, floorY, cz)`), builds it from the three builders through a shared kit and keeps track of everything
 * it created so it can be disposed again.
 */
export class VipLounge {
  readonly root = new THREE.Group();
  /** Furniture footprints in world coordinates (filled in by build). */
  readonly colliders: LoungeBox[] = [];
  /** Every light the lounge added (filled in by build). */
  readonly lights: THREE.Light[] = [];
  /** Names of the builders that threw (empty when everything built). */
  readonly failures: string[] = [];

  private readonly owned: Array<{ dispose(): void }> = [];
  private readonly updaters: Array<(dt: number, time: number) => void> = [];
  private readonly baseIntensity = new Map<THREE.Light, number>();
  private glow = 1;

  constructor(
    private readonly cx: number,
    private readonly cz: number,
    private readonly floorY: number,
    private readonly maxAniso: number,
  ) {
    this.root.position.set(cx, floorY, cz);
    this.root.name = 'vip-lounge';
  }

  build(): void {
    const owned = this.owned;
    const kit: LoungeKit = {
      root: this.root,
      maxAniso: this.maxAniso,
      own: <T extends { dispose(): void }>(obj: T): T => {
        owned.push(obj);
        return obj;
      },
      std: (color, roughness = 0.8, metalness = 0) => {
        const m = new THREE.MeshStandardMaterial({ color, roughness, metalness });
        owned.push(m);
        return m;
      },
      canvas: (w, h) => {
        const c = document.createElement('canvas');
        c.width = w;
        c.height = h;
        return [c, c.getContext('2d')!];
      },
      texture: (canvas, repeatX = 1, repeatY = 1) => {
        const tex = new THREE.CanvasTexture(canvas);
        tex.colorSpace = THREE.SRGBColorSpace;
        tex.anisotropy = this.maxAniso;
        if (repeatX !== 1 || repeatY !== 1) {
          tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
          tex.repeat.set(repeatX, repeatY);
        }
        owned.push(tex);
        return tex;
      },
      addCollider: (x, z, hx, hz) => {
        this.colliders.push({ x: this.cx + x, z: this.cz + z, hx, hz });
      },
      onUpdate: (fn) => {
        this.updaters.push(fn);
      },
    };

    const builders: Array<[string, LoungeBuilder]> = [
      ['shell', buildLoungeShell],
      ['bar', buildLoungeBar],
      ['decor', buildLoungeDecor],
      ['salon', buildSalonShell],
      ['salon furniture', buildSalonFurnish],
    ];
    for (const [name, fn] of builders) {
      try {
        fn(kit);
      } catch (error) {
        this.failures.push(name);
        console.error(`VIP lounge: the ${name} could not be built`, error);
      }
    }

    this.root.traverse((o) => {
      if ((o as THREE.Light).isLight) {
        const light = o as THREE.Light;
        light.userData['lounge'] = true;
        this.lights.push(light);
        this.baseIntensity.set(light, light.intensity);
      }
    });
    // a world-space sanity check: the lounge never casts shadows (the casino's one shadow light would otherwise
    // have to render this whole room into its shadow map)
    this.root.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (mesh.isMesh) mesh.castShadow = false;
      // instanced meshes are culled by the bounds of all their instances, so the far side of the lounge is not drawn
      const inst = o as THREE.InstancedMesh;
      if (inst.isInstancedMesh) {
        inst.computeBoundingSphere();
        inst.frustumCulled = true;
      }
    });
  }

  /** Uploads every texture to the GPU now, so walking in for the first time does not stall. */
  prewarm(renderer: THREE.WebGLRenderer): void {
    const seen = new Set<THREE.Texture>();
    this.root.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh && !(o as THREE.Points).isPoints && !(o as THREE.Sprite).isSprite) return;
      const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      for (const m of mats) {
        if (!m) continue;
        for (const key of Object.keys(m)) {
          const v = (m as unknown as Record<string, unknown>)[key];
          if (v && (v as THREE.Texture).isTexture) seen.add(v as THREE.Texture);
        }
      }
    });
    const r = renderer as unknown as { initTexture?: (t: THREE.Texture) => void };
    if (typeof r.initTexture !== 'function') return;
    for (const t of seen) {
      try {
        r.initTexture(t);
      } catch {
        /* a texture that cannot be uploaded early is simply uploaded when first drawn */
      }
    }
  }

  /** Scales every lounge light (1 = as designed, 0 = off) without changing how many lights the scene has. */
  setGlow(f: number): void {
    f = Math.max(0, Math.min(1, f));
    if (Math.abs(f - this.glow) < 0.002) return;
    this.glow = f;
    for (const [light, base] of this.baseIntensity) light.intensity = base * f;
  }

  update(dt: number, time: number): void {
    for (const fn of this.updaters) fn(dt, time);
  }

  /** Size of the room, for the integrator's zone checks. */
  get size(): { w: number; d: number; h: number } {
    return { w: LOUNGE.W, d: LOUNGE.D, h: LOUNGE.H };
  }

  dispose(): void {
    this.root.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (mesh.isMesh || (o as THREE.Points).isPoints || (o as THREE.Line).isLine) {
        mesh.geometry?.dispose();
        const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
        for (const m of mats) {
          if (!m) continue;
          for (const key of Object.keys(m)) {
            const v = (m as unknown as Record<string, unknown>)[key];
            if (v && (v as THREE.Texture).isTexture) (v as THREE.Texture).dispose();
          }
          m.dispose();
        }
      }
    });
    for (const o of this.owned) o.dispose();
    this.owned.length = 0;
    this.updaters.length = 0;
    this.colliders.length = 0;
    this.lights.length = 0;
    this.baseIntensity.clear();
    this.root.removeFromParent();
  }
}
