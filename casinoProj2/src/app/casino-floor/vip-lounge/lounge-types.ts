/**
 * Shared contract for the VIP lounge builders. Everything is procedural (no external assets) and built with three.js.
 *
 * LOUNGE-LOCAL COORDINATES (metres): origin = middle of the lounge floor, y = 0 is the floor surface, +x east (right),
 * +z = towards the casino (the FRONT wall, which is shared with the casino's back wall and holds the entrance doorway),
 * -z = the far BACK wall. The room spans x in [-W/2, W/2], z in [-D/2, D/2], y in [0, H].
 * The player enters through the doorway in the front wall at x = doorX, walking in the -z direction.
 * The player's eye height is 1.7 m, so detail is judged at 1.7 m; people sit at 1.2 m.
 */
import * as THREE from 'three';

export const LOUNGE = {
  W: 28, // x extent
  D: 22, // z extent
  H: 5.4, // ceiling height
  doorX: -1.6, // doorway centre x on the front wall (z = +D/2)
  doorW: 2.4, // doorway clear width
  doorH: 1.95, // doorway clear height
} as const;

export interface LoungeKit {
  /** Add every object to this group (or to child groups of it). The group is placed at the lounge's floor centre. */
  readonly root: THREE.Group;
  /** Cached-free helpers: every material/geometry/texture you create MUST go through own() so it is disposed. */
  own<T extends { dispose(): void }>(obj: T): T;
  /** A MeshStandardMaterial registered with own(). */
  std(color: string | number, roughness?: number, metalness?: number): THREE.MeshStandardMaterial;
  /** A 2D canvas for procedural textures (keep to <= 1024 px on a side). */
  canvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D];
  /** CanvasTexture in sRGB with max anisotropy, registered with own(). */
  texture(canvas: HTMLCanvasElement, repeatX?: number, repeatY?: number): THREE.CanvasTexture;
  /** Solid footprint for walking: axis-aligned box centred (x, z) with half sizes hx, hz, in lounge-local coordinates. */
  addCollider(x: number, z: number, hx: number, hz: number): void;
  /** Register a per-frame callback (dt seconds since last frame, time = seconds since the lounge was built). */
  onUpdate(fn: (dt: number, time: number) => void): void;
  /** Maximum anisotropy of the renderer. */
  readonly maxAniso: number;
}

/**
 * LIGHT BUDGET (the casino already has ~15 point lights, so the lounge must be frugal):
 *  - shell:  at most 4 THREE.PointLight in total (give every one a FINITE `distance` of 9-13 m so they do not leak
 *            into the casino) and one dim HemisphereLight is NOT allowed (the casino already has one).
 *  - bar:    at most 2 PointLights.
 *  - decor:  at most 2 PointLights.
 *  Everything else must fake light with emissive materials (MeshBasicMaterial / emissive), glow sprites (additive
 *  planes with radial gradient canvases, depthWrite false) and light "pools" painted on the floor as transparent
 *  gradient decals. No shadow-casting lights. mesh.castShadow / receiveShadow = false everywhere in the lounge.
 *  Every PointLight must have `light.userData.lounge = true`.
 *
 * PERFORMANCE: use InstancedMesh for anything repeated (bottles, crystals, buttons, balusters, stools). Keep the
 * whole lounge under ~150k triangles and ~300 draw calls (merge static geometry where convenient with the same
 * material). No per-frame allocations in onUpdate callbacks.
 *
 * LOOK: a very expensive, exclusive private lounge in a luxury casino. Deep aubergine / royal purple velvet walls with
 * gold and brass trim, black marble floor with gold inlay and purple/gold rugs, dark walnut and ebony wood, antique
 * mirror, crystal, tufted velvet, candle light. DIM and moody (rich shadows, warm pools of light) but still readable.
 */
export interface LoungeBuilder {
  (kit: LoungeKit): void;
}

/**
 * The private poker salon behind the lounge's back wall (lounge-local coordinates, same origin and axes as above).
 * Its floor is level with the lounge floor (y = 0). It is entered through an opening in the lounge's back wall
 * (z = -D/2 = -11) at x = SALON.cx. Its own walls: front (shared with the lounge back wall, z = -11), back (z = -25),
 * west (x = -15) and east (x = 1).
 */
export const SALON = { cx: -7, minX: -15, maxX: 1, frontZ: -11, backZ: -25, h: 5.4, doorW: 2.6, doorH: 3.4 } as const;
