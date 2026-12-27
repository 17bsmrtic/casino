/**
 * Court cards for the Chaos Casino deck: twelve double-ended figures drawn as
 * antique woodcuts with plain Canvas 2D paths. Deterministic, no assets.
 *
 * Design space is 300 x 520. One half-figure lives above a slanted sash through
 * (150, 260) and is drawn twice, the second time rotated by 180 degrees.
 * Heads have their own space: origin between the eyes and the ear, 100 units
 * from hairline to chin, looking to +x.
 */

type Pt = readonly [number, number];
/** Cubic bezier: start, two controls, end. */
type Bz = readonly [number, number, number, number, number, number, number, number];
type Taper = 'both' | 'out' | 'even';
type Pattern = 'lozenge' | 'scale' | 'stripe' | 'check' | 'floret' | 'ermine' | 'chevron' | 'dots';

interface Pen {
  readonly g: CanvasRenderingContext2D;
  readonly ink: string;
  readonly red: string;
  readonly paper: string;
  readonly brass: string;
  /** Skin and highlights: paper, a touch lighter. */
  readonly pale: string;
}

const TAU = Math.PI * 2;
const W = 300;
const H = 520;
const SLOPE = 0.22;

// ------------------------------------------------------------------ helpers

function mix(a: string, b: string, t: number): string {
  const pa = /^#([0-9a-f]{6})$/i.exec(a)?.[1];
  const pb = /^#([0-9a-f]{6})$/i.exec(b)?.[1];
  if (!pa || !pb) return a;
  const na = parseInt(pa, 16);
  const nb = parseInt(pb, 16);
  const ch = (s: number): number => Math.round(((na >> s) & 255) * (1 - t) + ((nb >> s) & 255) * t);
  return `rgb(${ch(16)},${ch(8)},${ch(0)})`;
}

const P = (d: string): Path2D => new Path2D(d);

function bzAt(b: Bz, t: number): Pt {
  const u = 1 - t;
  const c0 = u * u * u;
  const c1 = 3 * u * u * t;
  const c2 = 3 * u * t * t;
  const c3 = t * t * t;
  return [c0 * b[0] + c1 * b[2] + c2 * b[4] + c3 * b[6], c0 * b[1] + c1 * b[3] + c2 * b[5] + c3 * b[7]];
}

/** Unit normal of the curve at t. */
function bzNormal(b: Bz, t: number): Pt {
  const [x0, y0] = bzAt(b, Math.max(0, t - 0.02));
  const [x1, y1] = bzAt(b, Math.min(1, t + 0.02));
  const l = Math.hypot(x1 - x0, y1 - y0) || 1;
  return [-(y1 - y0) / l, (x1 - x0) / l];
}

function lerpBz(a: Bz, b: Bz, t: number): Bz {
  const m = (i: 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7): number => a[i] + (b[i] - a[i]) * t;
  return [m(0), m(1), m(2), m(3), m(4), m(5), m(6), m(7)];
}

const STEPS = 9;
const ENV: Readonly<Record<Taper, readonly number[]>> = {
  both: Array.from({ length: STEPS + 1 }, (_, i) => Math.pow(Math.max(0, Math.sin((Math.PI * i) / STEPS)), 0.7)),
  out: Array.from({ length: STEPS + 1 }, (_, i) => Math.pow(1 - i / STEPS, 0.75)),
  even: Array.from({ length: STEPS + 1 }, () => 1),
};

/** A burin stroke: swells in the middle, or runs out from a thick start. */
function addStroke(path: Path2D, b: Bz, w: number, taper: Taper): void {
  const env = ENV[taper];
  // Down one flank, then back up the other. Runs thousands of times, so no allocation.
  for (let k = 0; k < 2 * (STEPS + 1); k++) {
    const down = k <= STEPS;
    const i = down ? k : 2 * STEPS + 1 - k;
    const t = i / STEPS;
    const u = 1 - t;
    const x = u * u * u * b[0] + 3 * u * u * t * b[2] + 3 * u * t * t * b[4] + t * t * t * b[6];
    const y = u * u * u * b[1] + 3 * u * u * t * b[3] + 3 * u * t * t * b[5] + t * t * t * b[7];
    // Nudged off the ends, where a doubled control point has no tangent.
    const q = t < 0.02 ? 0.02 : t > 0.98 ? 0.98 : t;
    const v = 1 - q;
    const dx = v * v * (b[2] - b[0]) + 2 * v * q * (b[4] - b[2]) + q * q * (b[6] - b[4]);
    const dy = v * v * (b[3] - b[1]) + 2 * v * q * (b[5] - b[3]) + q * q * (b[7] - b[5]);
    const h = (((w * (env[i] ?? 1)) / 2 + 0.12) * (down ? 1 : -1)) / (Math.sqrt(dx * dx + dy * dy) || 1);
    if (k === 0) path.moveTo(x - dy * h, y + dx * h);
    else path.lineTo(x - dy * h, y + dx * h);
  }
  path.closePath();
}

function cut(p: Pen, color: string, w: number, strokes: readonly Bz[], taper: Taper = 'both'): void {
  const path = new Path2D();
  for (const s of strokes) addStroke(path, s, w, taper);
  p.g.fillStyle = color;
  p.g.fill(path);
}

/** n strokes swept from curve a to curve b: hair, folds, modelling. */
function flow(p: Pen, color: string, a: Bz, b: Bz, n: number, w: number, taper: Taper = 'both'): void {
  const path = new Path2D();
  for (let i = 0; i < n; i++) {
    const t = n === 1 ? 0.5 : i / (n - 1);
    const s = lerpBz(a, b, t);
    addStroke(path, s, w * (0.82 + 0.3 * Math.abs(Math.sin(i * 2.4))), taper);
  }
  p.g.fillStyle = color;
  p.g.fill(path);
}

function shape(p: Pen, path: Path2D, fill: string | null, line = 2.4, stroke = p.ink): void {
  if (fill) {
    p.g.fillStyle = fill;
    p.g.fill(path);
  }
  if (line > 0) {
    p.g.strokeStyle = stroke;
    p.g.lineWidth = line;
    p.g.stroke(path);
  }
}

function dot(p: Pen, x: number, y: number, r: number, fill: string, line = 0): void {
  const c = new Path2D();
  c.arc(x, y, r, 0, TAU);
  shape(p, c, fill, line);
}

/** Tapered tube with round ends: fingers, straps. */
function limb(p: Pen, b: Bz, w0: number, w1: number, fill: string, line = 2): void {
  const path = new Path2D();
  const n = 10;
  const back: Pt[] = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    const [x, y] = bzAt(b, t);
    const [nx, ny] = bzNormal(b, t);
    const h = (w0 + (w1 - w0) * t) / 2;
    if (i === 0) path.moveTo(x + nx * h, y + ny * h);
    else path.lineTo(x + nx * h, y + ny * h);
    back.push([x - nx * h, y - ny * h]);
  }
  const [ex, ey] = bzAt(b, 1);
  const [enx, eny] = bzNormal(b, 1);
  const a1 = Math.atan2(eny, enx);
  path.arc(ex, ey, w1 / 2, a1, a1 - Math.PI, true);
  for (const [x, y] of back.reverse()) path.lineTo(x, y);
  const [sx, sy] = bzAt(b, 0);
  const [snx, sny] = bzNormal(b, 0);
  const a0 = Math.atan2(-sny, -snx);
  path.arc(sx, sy, w0 / 2, a0, a0 - Math.PI, true);
  path.closePath();
  shape(p, path, fill, line);
}

function within(p: Pen, path: Path2D, draw: () => void): void {
  p.g.save();
  p.g.clip(path);
  draw();
  p.g.restore();
}

function at(p: Pen, x: number, y: number, rot: number, sx: number, sy: number, draw: () => void): void {
  p.g.save();
  p.g.translate(x, y);
  p.g.rotate(rot);
  p.g.scale(sx, sy);
  draw();
  p.g.restore();
}

/** Fill a shape with a printed textile; (ox, oy) anchors the repeat. */
function cloth(
  p: Pen, path: Path2D, kind: Pattern, base: string, col: string,
  o: { x: number; y: number; cell?: number; rot?: number; reach?: number; col2?: string },
): void {
  const c = o.cell ?? 18;
  const reach = o.reach ?? 110;
  const n = Math.ceil(reach / c);
  // Cloth on the body: skip repeats that fall off the card or below the seam.
  const onBody = o.y > 150;
  const cos = Math.cos(o.rot ?? 0);
  const sin = Math.sin(o.rot ?? 0);
  const hidden = (x: number, y: number): boolean => {
    const px = o.x + x * cos - y * sin;
    const py = o.y + x * sin + y * cos;
    return px < -c || px > W + c || py < 130 - c || py > 300 + c;
  };
  p.g.fillStyle = base;
  p.g.fill(path);
  within(p, path, () => {
    p.g.translate(o.x, o.y);
    p.g.rotate(o.rot ?? 0);
    const a = new Path2D();
    const b = new Path2D();
    const diamond = (q: Path2D, x: number, y: number, rx: number, ry: number): void => {
      q.moveTo(x, y - ry);
      q.lineTo(x + rx, y);
      q.lineTo(x, y + ry);
      q.lineTo(x - rx, y);
      q.closePath();
    };
    const disc = (q: Path2D, x: number, y: number, r: number): void => {
      q.moveTo(x + r, y);
      q.arc(x, y, r, 0, TAU);
    };
    if (kind === 'stripe') {
      for (let i = -n; i <= n; i++) {
        a.rect(i * c, -reach, c * 0.5, reach * 2);
        b.rect(i * c + c * 0.7, -reach, c * 0.1, reach * 2);
      }
    } else {
      for (let j = -n; j <= n; j++) {
        for (let i = -n; i <= n; i++) {
          const odd = (j & 1) !== 0;
          const x = (i + (odd ? 0.5 : 0)) * c;
          const y = j * c;
          if (onBody && hidden(x, kind === 'scale' || kind === 'check' ? y * 0.5 : y)) continue;
          if (kind === 'lozenge') {
            diamond(a, x, y, c * 0.42, c * 0.84);
            diamond(b, x, y, c * 0.14, c * 0.28);
          } else if (kind === 'check') {
            a.rect(i * c + (odd ? c / 2 : 0), j * c * 0.5, c / 2, c / 2);
          } else if (kind === 'dots') {
            disc(a, x, y * 0.86, c * 0.2);
          } else if (kind === 'scale') {
            const yy = y * 0.5;
            a.moveTo(x - c * 0.5, yy);
            a.quadraticCurveTo(x - c * 0.44, yy + c * 0.62, x, yy + c * 0.72);
            a.quadraticCurveTo(x + c * 0.44, yy + c * 0.62, x + c * 0.5, yy);
            b.moveTo(x, yy + c * 0.18);
            b.lineTo(x, yy + c * 0.52);
          } else if (kind === 'floret') {
            for (let k = 0; k < 4; k++) {
              const t = (k * TAU) / 4 + TAU / 8;
              disc(a, x + Math.cos(t) * c * 0.2, y + Math.sin(t) * c * 0.2, c * 0.17);
            }
            disc(b, x, y, c * 0.1);
            diamond(b, x + c * 0.5, y, c * 0.07, c * 0.2);
          } else if (kind === 'ermine') {
            a.moveTo(x, y - c * 0.36);
            a.quadraticCurveTo(x + c * 0.05, y, x + c * 0.17, y + c * 0.3);
            a.lineTo(x, y + c * 0.17);
            a.lineTo(x - c * 0.17, y + c * 0.3);
            a.quadraticCurveTo(x - c * 0.05, y, x, y - c * 0.36);
          } else {
            const xx = i * c;
            a.moveTo(xx - c / 2, y);
            a.lineTo(xx, y - c * 0.45);
            a.lineTo(xx + c / 2, y);
            a.lineTo(xx + c / 2, y + c * 0.42);
            a.lineTo(xx, y - c * 0.03);
            a.lineTo(xx - c / 2, y + c * 0.42);
            a.closePath();
          }
        }
      }
    }
    if (kind === 'scale') {
      p.g.strokeStyle = col;
      p.g.lineWidth = 1.7;
      p.g.stroke(a);
      p.g.stroke(b);
    } else {
      p.g.fillStyle = col;
      p.g.fill(a);
      p.g.fillStyle = o.col2 ?? base;
      p.g.fill(b);
    }
  });
}

/** Beads along a curve. */
function beads(p: Pen, b: Bz, n: number, r: number, fill: string, line = 1.5): void {
  for (let i = 0; i < n; i++) {
    const [x, y] = bzAt(b, n === 1 ? 0.5 : i / (n - 1));
    dot(p, x, y, r, fill, line);
  }
}

/** A plume: curved quill, combed barbs, notched edge. */
function plume(p: Pen, b: Bz, w: number, fill: string, line: string, seed: number): void {
  const n = 22;
  const l: Pt[] = [];
  const r: Pt[] = [];
  const barbs = new Path2D();
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    const [x, y] = bzAt(b, t);
    const [nx, ny] = bzNormal(b, t);
    const swell = Math.pow(Math.sin(Math.PI * Math.min(1, 0.06 + t * 0.9)), 0.6);
    const notch = (i + seed) % 5 === 0 ? 0.74 : 1;
    const h = w * swell * notch;
    const [fx, fy] = bzAt(b, Math.min(1, t + 0.1));
    l.push([fx + nx * h, fy + ny * h]);
    r.push([fx - nx * h * 0.8, fy - ny * h * 0.8]);
    if (i > 0 && i < n) {
      const k = 0.86;
      addStroke(barbs, [x, y, x + nx * h * 0.4, y + ny * h * 0.4, fx + nx * h * 0.7, fy + ny * h * 0.7, fx + nx * h * k, fy + ny * h * k], 1.7, 'out');
      addStroke(barbs, [x, y, x - nx * h * 0.35, y - ny * h * 0.35, fx - nx * h * 0.55, fy - ny * h * 0.55, fx - nx * h * 0.68, fy - ny * h * 0.68], 1.7, 'out');
    }
  }
  const path = new Path2D();
  path.moveTo(b[0], b[1]);
  for (const [x, y] of l) path.lineTo(x, y);
  for (const [x, y] of r.reverse()) path.lineTo(x, y);
  path.closePath();
  shape(p, path, fill, 2.2);
  p.g.fillStyle = line;
  p.g.fill(barbs);
  cut(p, line, 2.6, [b], 'out');
}

// -------------------------------------------------------------------- faces

type Mouth = 'smirk' | 'haughty' | 'stern' | 'wry';

interface Face {
  readonly female?: boolean;
  /** Gaze: -1 looks back, +1 looks ahead. */
  readonly gaze: number;
  /** Upper-lid droop, 0 open .. 1 heavy. */
  readonly lid: number;
  readonly mouth: Mouth;
  readonly patch?: boolean;
  readonly old?: boolean;
}

const FACE_M = 'M-31 -54 C-12 -62 20 -60 28 -45 C32 -36 31.5 -26 31 -19 C30.5 -13 27.5 -9 27.5 -4 C28 2 31 5 30 12 C29 20 25.5 25 24.5 31 C23.5 40 21 49 13 52 C5 55 -4 53 -11 48.5 C-21 42 -29 34 -32 22 C-36 8 -36 -22 -31 -54Z';
const FACE_F = 'M-29 -54 C-10 -62 18 -60 26 -45 C29.5 -35 29.5 -25 28.5 -17 C27.5 -11 26 -8 26.5 -3 C28 3 29 10 27 17 C25 27 20.5 36 15 42.5 C10.5 47.5 3 49.5 -3 46 C-14 40 -25 31 -29 18 C-33 4 -33 -22 -29 -54Z';

function eye(p: Pen, near: boolean, f: Face): void {
  const d = 0.9 + f.lid * 2.7;
  const top: Bz = near
    ? [-18, -3.5, -13, -13.5 + d, -3, -14.5 + d, 3, -3.5]
    : [13.5, -4, 16, -12.5 + d, 23, -13.5 + d, 26.5, -5];
  const low: Bz = near ? [-18, -3.5, -12, 1.8, -2, 1.8, 3, -3.5] : [13.5, -4, 17, 1, 23, 1, 26.5, -5];
  const ball = new Path2D();
  ball.moveTo(top[0], top[1]);
  ball.bezierCurveTo(top[2], top[3], top[4], top[5], top[6], top[7]);
  ball.bezierCurveTo(low[4], low[5], low[2], low[3], low[0], low[1]);
  shape(p, ball, p.pale, 0);
  const ix = (near ? -6.3 : 20.6) + f.gaze * (near ? 3.4 : 2.2);
  within(p, ball, () => {
    p.g.fillStyle = p.ink;
    p.g.beginPath();
    p.g.ellipse(ix, -6, near ? 4.4 : 3.6, 5, 0, 0, TAU);
    p.g.fill();
    dot(p, ix + 1.6, -7.4 + d * 0.55, 1.2, p.pale);
  });
  cut(p, p.ink, near ? 3.6 : 3.2, [top]);
  cut(p, p.ink, 1.2, [low]);
  // Lid crease and, for the queens, a painted corner.
  cut(p, p.ink, 1.3, [near ? [-16, -10 + d, -11, -17 + d, -2, -17 + d, 3, -10 + d] : [14.5, -10 + d, 17, -15.5 + d, 23, -16 + d, 26.5, -10.5 + d]]);
  if (f.female) {
    cut(p, p.ink, 2.6, near ? [[-14, -6.5, -17, -6, -20, -6.5, -23, -9]] : [[25, -6, 26.5, -6, 28, -7, 29, -9]], 'out');
  } else {
    cut(p, p.ink, 1, near ? [[-15, 3.5, -10, 7, -4, 7, 1, 4]] : [[15, 4, 18, 6.5, 22, 6.5, 25, 3.5]]);
  }
}

/** Three-quarter face, features only modelled by line. */
function face(p: Pen, f: Face): void {
  const fem = f.female === true;
  const skin = P(fem ? FACE_F : FACE_M);
  shape(p, skin, p.pale, 0);
  within(p, skin, () => {
    // Shadow side: cheek, jaw, temple.
    if (fem) {
      cut(p, p.ink, 1.1, [[-24, 21, -20, 31, -12, 38, -3, 42]]);
    } else {
      flow(p, p.ink, [-35, 4, -30, 6, -26, 8, -22, 9], [-9, 51, -6, 48, -4, 46, -2, 44], 14, 1.35, 'out');
      flow(p, p.ink, [-34, -34, -29, -33, -26, -32, -23, -30], [-35, -2, -30, -1, -26, 0, -23, 2], 9, 1.2, 'out');
      flow(p, p.ink, [31, 8, 28, 10, 26, 11, 24, 11], [25, 30, 23, 30, 22, 29, 21, 28], 6, 1.1, 'out');
    }
  });
  shape(p, skin, null, 2.4);

  if (f.patch) {
    cut(p, p.ink, 3.4, [[-33, -34, -14, -28, 6, -22, 30, -12]], 'even');
    shape(p, P('M10 -15 C15 -18 24 -18 29 -13 C30 -4 27 5 20 6 C13 5 10 -4 10 -15Z'), p.ink, 1);
    cut(p, p.paper, 1.2, [[13, -11, 14, -4, 16, 0, 19, 3], [17, -13, 18, -6, 20, -2, 23, 1]]);
  } else {
    eye(p, false, f);
  }
  eye(p, true, f);

  // Brows carry most of the expression.
  if (fem) {
    cut(p, p.ink, 2.5, [[4, -16, -3, -23, -12, -25, -21, -18]]);
    if (!f.patch) cut(p, p.ink, 2.2, [[13, -16.5, 18, -23, 24, -23, 29, -17]]);
  } else if (f.mouth === 'stern') {
    cut(p, p.ink, 5, [[6, -13, -2, -20, -13, -23, -23, -15]]);
    if (!f.patch) cut(p, p.ink, 4.6, [[12.5, -13, 18, -21, 25, -22, 31, -15]]);
    cut(p, p.ink, 1.4, [[8, -14, 7, -18, 7, -21, 8, -25], [12, -15, 12, -19, 12.5, -21, 13, -24]]);
  } else {
    cut(p, p.ink, 4, [[5, -14, -3, -20, -12, -22, -22, -15]]);
    if (!f.patch) cut(p, p.ink, 3.8, [[13, -17, 18, -25, 25, -25, 30, -18]]);
  }

  // Nose: one line from the brow to the tip, tucked under.
  if (fem) {
    cut(p, p.ink, 1.6, [[13, -14, 12, -6, 14.5, 3, 18.5, 10]]);
    cut(p, p.ink, 1.9, [[18.3, 9.5, 21, 13.5, 18, 17, 12.5, 15.8]]);
    cut(p, p.ink, 1.3, [[8.5, 11.5, 5.8, 13.5, 6.8, 16.8, 10, 16.4]]);
  } else {
    cut(p, p.ink, 2.1, [[11, -14, 11.5, -6, 17, 2, 21, 11]]);
    cut(p, p.ink, 2.4, [[20.8, 10.5, 24, 15.5, 20, 20, 13.5, 18]]);
    cut(p, p.ink, 1.7, [[8, 11, 4, 14, 5, 20, 10, 18.5]]);
    flow(p, p.ink, [10, -8, 8, -6, 7, -4, 6, -1], [13, 6, 11, 7, 10, 8, 9, 10], 5, 1, 'out');
  }

  if (fem) {
    // Painted cupid's-bow mouth.
    p.g.fillStyle = p.red;
    p.g.fill(P('M4 27.6 C7.5 25.6 10 23.4 12 23.4 C13.2 23.4 13.8 24.4 14.8 24.4 C15.8 24.4 16.5 23.6 17.5 23.8 C19.5 24.4 20.5 26 22 27.2 C20.5 31.5 17.5 33.6 13.8 33.6 C9.8 33.6 6.5 31.4 4 27.6Z'));
    cut(p, p.ink, 1.6, [f.mouth === 'haughty' ? [2.5, 28.6, 8, 26.8, 15, 28.8, 22.8, 27.4] : [2.5, 26.4, 8, 28.6, 15, 29.4, 23, 26]]);
    cut(p, p.ink, 1.1, [[8, 37, 11, 38.6, 14, 38.6, 17, 36.6]]);
  } else {
    if (f.mouth === 'smirk') {
      cut(p, p.ink, 2.6, [[-1, 26.5, 5, 32, 14, 32, 23, 30]]);
      cut(p, p.ink, 1.6, [[-3, 22.5, -5, 25, -4.5, 28, -2, 30]]);
    } else if (f.mouth === 'wry') {
      cut(p, p.ink, 2.6, [[1, 31.5, 8, 30, 15, 31.5, 24, 27.5]]);
    } else {
      cut(p, p.ink, 2.6, [[1, 32, 8, 29.5, 16, 29.5, 23, 31.5]]);
    }
    cut(p, p.ink, 1.6, [[7, 37, 11, 39, 15, 39, 18, 36.5]]);
    cut(p, p.ink, 1.2, [[7, 47, 10, 44, 14, 44, 17, 46]]);
  }
  if (f.old) {
    cut(p, p.ink, 1.5, [[2, 17, -3, 21, -5, 25, -5, 30]]);
    cut(p, p.ink, 1.1, [[-14, -31, -6, -34, 8, -34, 16, -31], [-10, -27, -4, -29.5, 6, -29.5, 12, -28]]);
    cut(p, p.ink, 1, [[-19, -5, -23, -4, -26, -2, -28, 1], [-19, -3, -22, 0, -24, 2, -25, 5]]);
  }
}

const PROFILE = 'M-26 -54 C-8 -62 14 -60 20 -48 C24 -40 25 -30 26.5 -21 C27 -17 24.5 -14 25 -10 C28 -4 34 4 37.5 11 C38.5 14.5 34 17.5 28.5 17.5 C28 20 29.5 22 31 25 C31 27.5 28.5 28.5 27 29 C29 30.5 30 33 28.5 35.5 C26.5 37 26 38 26.5 40 C28.5 45 27 52 20 54 C13 56 4 52 -4 47 C-14 41 -24 34 -28 22 C-32 6 -33 -24 -26 -54Z';

/** Profile head: the one-eyed courts. */
function profile(p: Pen, stern: boolean): void {
  const skin = P(PROFILE);
  shape(p, skin, p.pale, 0);
  within(p, skin, () => {
    flow(p, p.ink, [-31, 4, -24, 6, -19, 8, -14, 9], [-2, 51, 2, 48, 5, 46, 8, 45], 15, 1.35, 'out');
    flow(p, p.ink, [-31, -34, -25, -33, -21, -32, -16, -30], [-32, -2, -26, -1, -21, 0, -15, 2], 9, 1.2, 'out');
  });
  shape(p, skin, null, 2.4);
  // Eye seen side on: a wedge open to the front.
  const ball = P('M5 -4 C9 -11 15 -13 20 -11.5 C21.5 -8 21 -4.5 19 -2.5 C14 -1 9 -2 5 -4Z');
  shape(p, ball, p.pale, 0);
  within(p, ball, () => {
    p.g.fillStyle = p.ink;
    p.g.beginPath();
    p.g.ellipse(17.4, -6.4, 3.1, 4.9, 0.1, 0, TAU);
    p.g.fill();
    dot(p, 18, -8.4, 1.1, p.pale);
  });
  cut(p, p.ink, 3.4, [[3, -3, 8, -11, 14, -14.5, 21.5, -11.5]]);
  cut(p, p.ink, 1.3, [[5, -4, 10, -1, 15, -1, 19.5, -2.5]]);
  cut(p, p.ink, 1.2, [[4, -9, 8, -16, 13, -18, 20, -16]]);
  cut(p, p.ink, stern ? 5 : 4, [stern ? [25.5, -16, 18, -23, 8, -25, -2, -17] : [25, -19, 18, -27, 7, -28, -2, -19]]);
  cut(p, p.ink, 1.2, [[7, 3, 11, 6, 15, 6, 18, 3.5]]);
  // Nostril, mouth, chin.
  cut(p, p.ink, 1.8, [[24, 9, 20.5, 11, 20.5, 17, 25, 17]]);
  cut(p, p.ink, 1.8, [[27, 16.5, 29, 14.5, 31.5, 14.5, 33, 16]]);
  cut(p, p.ink, 2.5, [stern ? [29.5, 28.8, 24, 28, 18, 29, 12, 32] : [29.5, 28.8, 23, 30, 17, 28.5, 11, 24.5]]);
  if (!stern) cut(p, p.ink, 1.5, [[10, 20, 7.5, 23, 7.5, 27, 10, 29]]);
  cut(p, p.ink, 1.4, [[25, 37.5, 21, 39, 18, 38.5, 16, 36.5]]);
}

function neck(p: Pen, fem: boolean): void {
  const n = P(fem ? 'M-20 26 C-17 48 -20 66 -34 84 L30 84 C15 70 11 54 11 38Z' : 'M-28 26 C-25 50 -28 66 -40 84 L36 84 C20 70 15 56 15 40Z');
  shape(p, n, p.pale, 2.2);
  within(p, n, () => {
    flow(p, p.ink, [-26, 30, -14, 44, 0, 52, 16, 50], [-26, 46, -16, 60, -4, 66, 8, 66], 7, fem ? 1.5 : 2, 'both');
    flow(p, p.ink, [-28, 40, -24, 42, -20, 44, -17, 46], [-36, 84, -28, 80, -20, 78, -13, 78], 9, 1.3, 'out');
  });
}

// ----------------------------------------------------------- hair and beards

/** Page-boy hair for the jacks: back mass, drawn before the face. */
function bobBack(p: Pen, fill: string, line: string, side: boolean): void {
  const far = P('M18 -52 C36 -48 40 -20 38 4 C38 22 42 32 52 38 C44 48 30 48 22 38Z');
  if (!side) {
    shape(p, far, fill);
    within(p, far, () => flow(p, line, [26, -30, 34, -6, 32, 18, 46, 38], [18, -20, 24, 4, 24, 22, 32, 46], 4, 1.5));
  }
  const back = P('M-6 -60 C-40 -62 -52 -34 -52 -4 C-52 20 -55 34 -70 42 C-60 58 -34 58 -20 40 L-8 0Z');
  shape(p, back, fill);
  within(p, back, () => flow(p, line, [-20, -52, -54, -30, -44, 18, -64, 43], [-10, -40, -26, -10, -26, 26, -30, 52], 9, 1.7));
}

/** Front lock that covers the ear. */
function bobFront(p: Pen, fill: string, line: string): void {
  const lock = P('M-14 -58 C-22 -46 -24 -34 -24 -18 C-24 2 -25 20 -34 40 C-42 50 -58 50 -64 42 C-54 36 -51 16 -50 -6 C-50 -34 -38 -56 -14 -58Z');
  shape(p, lock, fill);
  within(p, lock, () => flow(p, line, [-26, -50, -48, -30, -44, 20, -58, 43], [-16, -50, -28, -30, -24, 10, -38, 44], 7, 1.8));
}

function moustache(p: Pen, fill: string, line: string, curl: number): void {
  const m = P(`M14 21 C8 21 0 24 -8 30 C-13 34 -19 ${34 - curl} -22 ${27 - curl} C-21 ${39 - curl * 0.3} -10 41 0 38 C6 36 11 32 14 29 C17 32 22 35 28 35 C35 35 38 ${31 - curl * 0.4} 38 ${25 - curl} C35 ${30 - curl * 0.5} 31 29 27 27 C22 23 18 21 14 21Z`);
  shape(p, m, fill, 1.8);
  within(p, m, () => {
    flow(p, line, [12, 23, 4, 26, -4, 32, -14, 34], [12, 28, 6, 33, -2, 37, -10, 38], 3, 1.2);
    flow(p, line, [16, 24, 21, 26, 26, 31, 33, 31], [16, 28, 20, 32, 24, 34, 28, 34], 2, 1.2);
  });
}

function beard(p: Pen, kind: number, fill: string, line: string): void {
  const top = 'M-38 -22 C-31 -14 -28 2 -22 10 C-15 18 -6 20 4 21 L24 21 C28 17 29 12 31 6 ';
  const body = [
    // Long and forked.
    'C37 20 37 42 34 58 C32 78 26 94 26 112 C16 104 12 92 8 82 C2 94 -8 106 -22 114 C-20 98 -30 84 -37 64 C-44 44 -46 6 -38 -22Z',
    // Trimmed, square, curled.
    'C36 20 37 38 33 50 C28 62 16 68 4 68 C-12 68 -28 60 -36 44 C-44 26 -45 0 -38 -22Z',
    '',
    // A great wash of a beard.
    'C40 18 47 40 47 62 C48 88 34 110 8 122 C-24 116 -50 94 -54 64 C-56 36 -48 2 -38 -22Z',
  ][kind] ?? '';
  const b = P(top + body);
  shape(p, b, fill);
  within(p, b, () => {
    if (kind === 0) {
      flow(p, line, [-39, -14, -38, 30, -34, 66, -18, 108], [4, 40, 2, 60, 2, 76, -12, 104], 9, 1.9);
      flow(p, line, [30, 14, 36, 40, 28, 70, 26, 108], [12, 42, 10, 60, 12, 80, 24, 104], 6, 1.9);
    } else if (kind === 1) {
      for (let j = 0; j < 4; j++) {
        for (let i = 0; i < 6; i++) {
          const x = -33 + i * 13 + (j % 2) * 6;
          const y = 15 + j * 14 - Math.max(0, -x) * 0.25 + (i < 2 ? -6 : 0);
          cut(p, line, 2, [[x - 5, y + 4, x - 6, y - 5, x + 5, y - 6, x + 5, y + 1], [x + 5, y, x + 5, y + 6, x - 1, y + 5, x, y + 1]]);
        }
      }
      flow(p, line, [-40, -18, -39, -8, -37, 0, -34, 8], [-33, -10, -31, 0, -28, 6, -25, 10], 3, 1.5);
    } else {
      flow(p, line, [-40, -14, -54, 30, -56, 76, -14, 110], [4, 40, -8, 66, 4, 90, 6, 120], 11, 2);
      flow(p, line, [32, 12, 48, 44, 48, 84, 16, 114], [12, 42, 20, 66, 10, 92, 8, 120], 7, 2);
    }
  });
  // Lower lip shows through the hair.
  p.g.fillStyle = p.pale;
  p.g.fill(P('M4 34 C10 32 18 32 22 34 C20 40 8 41 4 34Z'));
  cut(p, p.ink, 1.8, [[3, 34, 9, 40, 18, 40, 23, 34]]);
}

function kingHairBack(p: Pen, fill: string, line: string, side: boolean): void {
  const l = P('M-10 -58 C-44 -58 -50 -30 -48 0 C-47 24 -60 32 -62 50 C-54 64 -34 62 -22 44 L-10 0Z');
  shape(p, l, fill);
  within(p, l, () => flow(p, line, [-30, -50, -54, -20, -38, 20, -58, 48], [-14, -40, -30, -10, -26, 20, -32, 56], 7, 1.8));
  if (side) return;
  const r = P('M20 -52 C38 -48 38 -20 36 0 C36 16 44 22 48 34 C42 46 28 44 22 32Z');
  shape(p, r, fill);
  within(p, r, () => flow(p, line, [28, -30, 34, 0, 34, 14, 44, 34], [22, -20, 26, 4, 24, 20, 32, 40], 3, 1.6));
}

function sideburn(p: Pen, fill: string, line: string): void {
  const s = P('M-12 -56 C-24 -48 -27 -32 -28 -14 C-29 0 -33 10 -40 12 C-48 -2 -50 -36 -32 -54Z');
  shape(p, s, fill, 2.2);
  within(p, s, () => flow(p, line, [-30, -52, -46, -30, -44, -8, -40, 8], [-18, -50, -28, -34, -30, -14, -36, 4], 4, 1.7));
}

// ------------------------------------------------------------------ headgear

function crownBand(p: Pen, fill: string, gem: string, tall: number): void {
  const b = P(`M-46 -47 C-30 -35 20 -34 37 -49 L${39 + tall * 0.1} ${-49 - tall} C20 ${-34 - tall} -30 ${-35 - tall} ${-48 - tall * 0.1} ${-47 - tall}Z`);
  shape(p, b, fill, 2.6);
  const mid = tall / 2;
  for (let i = -2; i <= 2; i++) {
    const x = -4 + i * 17;
    const y = -38 - mid - Math.pow(Math.abs(i) / 2, 2) * 7;
    if (i % 2 === 0) {
      const d = P(`M${x} ${y - 5} L${x + 6} ${y} L${x} ${y + 5} L${x - 6} ${y}Z`);
      shape(p, d, gem, 1.4);
    } else {
      dot(p, x, y, 3, p.pale, 1.4);
    }
  }
}

function crown(p: Pen, kind: number): void {
  if (kind === 0) {
    // Tall open crown, five floriated points.
    shape(p, P('M-46 -60 C-30 -76 22 -76 39 -62 L44 -84 C20 -92 -30 -92 -52 -82Z'), p.red, 2);
    const o = P('M-48 -56 L-58 -96 C-50 -88 -44 -82 -39 -72 L-33 -101 C-26 -90 -20 -78 -16 -67 L-4 -106 L8 -67 C12 -78 18 -90 25 -101 L31 -72 C36 -82 42 -88 50 -96 L40 -57 C20 -42 -30 -42 -48 -56Z');
    shape(p, o, p.brass, 2.6);
    cut(p, p.ink, 1.6, [[-54, -84, -51, -74, -48, -66, -45, -58], [-32, -90, -31, -76, -30, -66, -28, -54], [-4, -96, -4, -80, -4, -66, -4, -52], [25, -90, 24, -76, 23, -66, 21, -54], [46, -84, 43, -74, 40, -66, 37, -58]]);
    for (const [x, y] of [[-58, -97], [-33, -102], [-4, -106], [25, -102], [50, -97]] as readonly Pt[]) dot(p, x, y, 4.4, p.pale, 2);
    crownBand(p, p.ink, p.red, 14);
  } else if (kind === 1) {
    // Closed imperial crown: two arches, velvet between, orb on top.
    const cap = P('M-44 -56 C-60 -90 -30 -100 -4 -97 C24 -100 52 -90 37 -57 C18 -46 -26 -46 -44 -56Z');
    shape(p, cap, p.red, 2.4);
    within(p, cap, () => flow(p, p.ink, [-38, -56, -52, -80, -30, -94, -8, -96], [-14, -50, -20, -70, -14, -86, -6, -96], 5, 1.7));
    within(p, cap, () => flow(p, p.ink, [32, -56, 46, -80, 26, -94, 0, -96], [6, -50, 12, -70, 8, -86, -2, -96], 5, 1.7));
    const arch = P('M-48 -58 C-68 -96 -34 -108 -4 -102 C28 -108 60 -96 41 -59 L32 -56 C46 -86 24 -96 1 -92 L1 -48 L-9 -48 L-9 -92 C-32 -96 -54 -86 -39 -55Z');
    shape(p, arch, p.brass, 2.4);
    beads(p, [-49, -64, -60, -92, -36, -101, -10, -98], 7, 2.6, p.pale, 1.2);
    beads(p, [41, -65, 52, -92, 28, -101, 2, -98], 7, 2.6, p.pale, 1.2);
    crownBand(p, p.pale, p.red, 13);
    dot(p, -4, -105, 6, p.brass, 2.2);
  } else if (kind === 2) {
    // Eastern crown: long bare rays, black cap.
    shape(p, P('M-42 -54 C-46 -82 -24 -90 -4 -90 C18 -90 40 -82 36 -55Z'), p.ink, 2);
    const ray = new Path2D();
    ray.moveTo(-48, -54);
    for (let i = 0; i < 7; i++) {
      const u = (i - 3) / 3;
      const y = -46 - u * u * 9;
      ray.lineTo(-4 + u * 45 - 6, y - 10);
      ray.lineTo(-4 + u * 60, y - 55 + Math.abs(u) * 12);
      ray.lineTo(-4 + u * 45 + 6, y - 10);
    }
    ray.lineTo(40, -55);
    ray.bezierCurveTo(20, -42, -30, -42, -48, -54);
    shape(p, ray, p.pale, 2.4);
    for (let i = 0; i < 7; i++) {
      const u = (i - 3) / 3;
      const y = -46 - u * u * 9;
      cut(p, p.ink, 2.6, [[-3 + u * 46, y - 10, -3 + u * 50, y - 24, -3 + u * 54, y - 36, -4 + u * 60, y - 50 + Math.abs(u) * 12]], 'out');
    }
    crownBand(p, p.brass, p.ink, 13);
  } else {
    // Soft cap bulging over a low coronet with an ermine roll.
    const cap = P('M-46 -58 C-78 -84 -50 -108 -8 -104 C36 -110 66 -88 40 -58 C20 -48 -28 -48 -46 -58Z');
    shape(p, cap, p.ink, 2.4);
    flow(p, p.paper, [-44, -62, -66, -82, -44, -98, -12, -100], [-12, -56, -16, -74, -14, -88, -8, -98], 5, 1.6);
    flow(p, p.paper, [38, -62, 56, -82, 34, -98, 0, -100], [4, -56, 8, -74, 6, -88, -4, -98], 5, 1.6);
    const pts = P('M-49 -56 L-54 -80 L-41 -70 L-34 -88 L-21 -68 L-4 -91 L13 -68 L26 -88 L33 -70 L46 -80 L40 -57 C20 -44 -28 -44 -49 -56Z');
    shape(p, pts, p.brass, 2.4);
    for (const [x, y] of [[-54, -81], [-34, -89], [-4, -92], [26, -89], [46, -81]] as readonly Pt[]) dot(p, x, y, 3.6, p.red, 1.7);
    const roll = P('M-50 -46 C-56 -56 -50 -64 -42 -61 C-24 -52 18 -52 34 -63 C43 -66 48 -57 42 -49 C22 -33 -30 -32 -50 -46Z');
    cloth(p, roll, 'ermine', p.pale, p.ink, { x: -4, y: -46, cell: 15, reach: 60 });
    shape(p, roll, null, 2.4);
  }
}

/** Queens' coronets sit higher and smaller than the kings' crowns. */
function coronet(p: Pen, x: number, y: number, s: number, fill: string, gem: string): void {
  at(p, x, y, 0, s, s, () => {
    const c = P('M-28 6 L-36 -20 L-22 -9 L-17 -30 L-7 -11 L0 -38 L7 -11 L17 -30 L22 -9 L36 -20 L28 6 C12 13 -12 13 -28 6Z');
    shape(p, c, fill, 2.6);
    for (const [a, b] of [[-36, -21], [-17, -31], [0, -39], [17, -31], [36, -21]] as readonly Pt[]) dot(p, a, b, 3.8, p.pale, 1.8);
    cut(p, p.ink, 1.8, [[-29, 0, -12, 7, 12, 7, 29, 0]], 'even');
    dot(p, 0, -5, 4.4, gem, 1.6);
    dot(p, -15, -5, 3, gem, 1.4);
    dot(p, 15, -5, 3, gem, 1.4);
  });
}

// --------------------------------------------------------------------- hands

function nail(p: Pen, x: number, y: number, rot: number): void {
  at(p, x, y, rot, 1, 1, () => cut(p, p.ink, 1.1, [[2.4, -2.6, -2, -2.8, -2, 2.8, 2.4, 2.6]]));
}

/** Fist round an upright shaft, knuckles outward. `held` draws in hand space. */
function grip(p: Pen, x: number, y: number, rot: number, s: number, held: () => void, thumb = true): void {
  at(p, x, y, rot, s, s, () => {
    shape(p, P('M8 -26 C20 -27 28 -17 29 -4 C30 12 26 24 27 46 L-3 46 C-3 32 -9 22 -12 10 L-10 -20Z'), p.pale, 2.2);
    flow(p, p.ink, [29, -4, 27, -4, 25, -3, 23, -2], [27, 42, 23, 42, 19, 41, 15, 40], 12, 1.2, 'out');
    held();
    const f = (y0: number, x1: number, w0: number, w1: number): void =>
      limb(p, [17, y0, 9, y0 - 3.4, -4, y0 - 2.6, x1, y0 + 1.4], w0, w1, p.pale, 2);
    f(17, -9, 9.6, 8);
    f(7.4, -12, 11, 9);
    f(-3.4, -13, 11.4, 9.4);
    f(-14.4, -12, 11.4, 9.2);
    // The fingers melt into the back of the hand; only the gaps are cut.
    p.g.fillStyle = p.pale;
    p.g.fill(P('M11 -24 C20 -25 27 -17 28 -5 L28 26 L12 25Z'));
    cut(p, p.ink, 2.4, [[9, -10.9, 13, -10.4, 18, -9.2, 23, -7], [9, 0.1, 13, 0.6, 18, 1.8, 23, 4], [9, 10.5, 13, 11, 18, 12.2, 22, 14.5], [9, 19.8, 13, 20.6, 16, 22.4, 18, 26]], 'out');
    cut(p, p.ink, 2.4, [[9, -26, 21, -28, 27, -18, 28.5, -8], [28.5, -8, 30.5, -4, 29, 2, 28, 5], [28, 4, 30, 9, 28, 14, 27, 17], [27, 16, 26, 26, 26.5, 36, 27, 46]], 'even');
    cut(p, p.ink, 1, [[-1, -17.5, 1, -16.5, 1, -13.5, 0, -12], [-1, -6.5, 1, -5, 1, -2, 0, 0], [0, 4.5, 2, 6, 2, 9, 1, 11]]);
    flow(p, p.ink, [27, -12, 25, -11, 23, -10, 21, -10], [27, 42, 23, 42, 19, 41, 15, 40], 13, 1.1, 'out');
    if (thumb) {
      limb(p, [15, -23, 8, -31, -4, -31, -13, -25.5], 11.6, 8.6, p.pale, 2);
      nail(p, -12.5, -26.5, -0.5);
      cut(p, p.ink, 1.1, [[2, -33, 1, -31, 1, -28, 2, -26]]);
    }
  });
}

/** Thumb and forefinger pinched at (-11, -21), the other fingers fanned. */
function pinch(p: Pen, x: number, y: number, rot: number, s: number, held: () => void, fem: boolean): void {
  const k = fem ? 0.86 : 1;
  at(p, x, y, rot, s, s, () => {
    limb(p, [13, 10, 24, 2, 30, -8, 29, -24], 9 * k, 6 * k, p.pale, 2);
    limb(p, [9, 6, 20, -6, 24, -18, 20, -35], 10 * k, 6.8 * k, p.pale, 2);
    limb(p, [4, 4, 13, -10, 15, -24, 9, -39], 10.4 * k, 7.2 * k, p.pale, 2);
    shape(p, P('M-11 46 C-11 32 -18 24 -17 11 C-15 0 -4 -4 6 -3 C16 -2 21 6 20 16 C19 28 15 34 15 46Z'), p.pale, 2.2);
    p.g.fillStyle = p.pale;
    p.g.fill(P('M2 -2 L18 6 L16 14 L-2 8Z'));
    flow(p, p.ink, [20, 14, 17, 15, 14, 16, 11, 17], [15, 45, 12, 44, 9, 43, 6, 42], 9, 1.1, 'out');
    cut(p, p.ink, 1.2, [[9, 4, 11, 8, 10, 13, 7, 17]]);
    held();
    limb(p, [-2, 6, 6, -11, 1, -25, -9.5, -24], 10.6 * k, 7.6 * k, p.pale, 2);
    p.g.fillStyle = p.pale;
    p.g.beginPath();
    p.g.ellipse(1.5, 11, 6, 5.4, 0, 0, TAU);
    p.g.fill();
    limb(p, [-10, 18, -21, 6, -22, -8, -13.5, -18], 12 * k, 8 * k, p.pale, 2);
    p.g.fillStyle = p.pale;
    p.g.beginPath();
    p.g.ellipse(-5.5, 23, 6, 7, 0.3, 0, TAU);
    p.g.fill();
    cut(p, p.ink, 1.5, [[-7, 13, -2, 18, -1, 25, -4, 32]]);
    nail(p, -14.5, -17, 2.2);
    cut(p, p.ink, 1.1, [[-20, -3, -18, -4, -16, -4, -14, -3], [0, -15, 2, -15, 4, -14, 5, -13]]);
  });
}

// ---------------------------------------------------------------- attributes

function cardBack(p: Pen, x: number, y: number, rot: number, w: number, h: number, col: string): void {
  at(p, x, y, rot, 1, 1, () => {
    const o = new Path2D();
    o.rect(-w / 2, -h / 2, w, h);
    shape(p, o, p.pale, 2.2);
    const i = new Path2D();
    i.rect(-w / 2 + 4.5, -h / 2 + 4.5, w - 9, h - 9);
    cloth(p, i, 'lozenge', col, p.pale, { x: 0, y: 0, cell: 9, reach: 40, col2: col });
    shape(p, i, null, 1.3);
  });
}

function sword(p: Pen): void {
  shape(p, P('M-9 -40 L-8 -166 L0 -182 L8 -166 L9 -40Z'), p.pale, 2.6);
  p.g.fillStyle = p.ink;
  p.g.fill(P('M0 -40 L0 -176 L6.5 -165 L7.5 -40Z'));
  cut(p, p.pale, 1.4, [[3.5, -48, 3.5, -80, 3.5, -110, 3.4, -150]]);
  shape(p, P('M-5 -40 L5 -40 L5 36 L-5 36Z'), p.ink, 1.6);
  shape(p, P('M-36 -48 C-28 -50 -20 -42 -8 -46 L8 -46 C20 -42 28 -50 36 -48 C40 -40 34 -34 28 -36 C20 -36 14 -34 6 -34 L-6 -34 C-14 -34 -20 -36 -28 -36 C-34 -34 -40 -40 -36 -48Z'), p.brass, 2.4);
  dot(p, 0, -40, 4, p.red, 1.4);
  dot(p, 0, 34, 8.5, p.brass, 2.4);
}

/** A horse pistol that does duty as a sceptre. */
function flintlock(p: Pen): void {
  // Stock runs from the fist up under the barrel.
  shape(p, P('M-9 34 L-9 -50 C-10 -62 -8 -72 -8 -84 L-8 -132 L9 -132 L11 -84 C14 -70 12 -56 9 -46 L9 34Z'), p.red, 2.6);
  flow(p, p.ink, [7, -40, 10, -60, 8, -84, 7, -126], [3, -40, 5, -60, 3, -84, 3, -126], 2, 2.2);
  // Barrel: polished steel, shaded down one side.
  shape(p, P('M-13 -76 L-11 -164 L6 -164 L5 -76Z'), p.pale, 2.6);
  p.g.fillStyle = p.ink;
  p.g.fill(P('M-1.5 -77 L-1 -163 L5 -163 L4 -77Z'));
  cut(p, p.ink, 1.3, [[-8.5, -82, -8.5, -110, -8, -130, -8, -158]]);
  shape(p, P('M-15 -164 C-15 -172 -13 -176 -14 -180 L9 -180 C8 -176 10 -172 10 -164Z'), p.brass, 2.6);
  for (const y of [-104, -132]) shape(p, P(`M-14 ${y} L12 ${y} L12 ${y + 8} L-14 ${y + 8}Z`), p.brass, 2);
  // Lock plate, cock with flint, frizzen.
  shape(p, P('M-10 -44 C-18 -46 -18 -72 -12 -84 L6 -84 C10 -72 10 -52 6 -44Z'), p.brass, 2.4);
  dot(p, -3, -62, 4.6, p.ink);
  shape(p, P('M-6 -56 C-18 -48 -34 -52 -36 -66 C-37 -74 -32 -80 -27 -82 L-22 -74 C-26 -70 -24 -62 -18 -62 C-12 -62 -8 -66 -4 -68Z'), p.pale, 2.4);
  shape(p, P('M-33 -80 L-24 -92 L-15 -86 L-23 -74Z'), p.ink, 1.6);
  shape(p, P('M-12 -86 C-20 -90 -24 -100 -22 -110 L-15 -108 C-16 -100 -12 -96 -9 -94Z'), p.pale, 2.2);
  // Trigger guard.
  p.g.strokeStyle = p.ink;
  p.g.lineWidth = 5.4;
  const guard = P('M10 -80 C32 -78 32 -46 9 -42');
  p.g.stroke(guard);
  p.g.strokeStyle = p.brass;
  p.g.lineWidth = 2;
  p.g.stroke(guard);
  cut(p, p.ink, 3.4, [[10, -66, 17, -66, 19, -60, 17, -54]], 'out');
}

/** The croupier's rake, carried like a halberd. */
function rake(p: Pen): void {
  shape(p, P('M-4 60 L-3.6 -152 L3.6 -152 L4 60Z'), p.brass, 2.2);
  p.g.fillStyle = p.ink;
  p.g.fill(P('M0.6 60 L0.6 -152 L3 -152 L3.4 60Z'));
  shape(p, P('M-38 -176 L38 -176 L38 -160 L10 -156 L7 -146 L-7 -146 L-10 -156 L-38 -160Z'), p.ink, 2.4);
  cut(p, p.paper, 1.7, [[-33, -170, -10, -171, 10, -171, 33, -170], [-30, -164, -12, -163, 12, -163, 30, -164]]);
  dot(p, 0, -140, 6, p.red, 2);
  shape(p, P('M-7 -44 L7 -44 L6 -34 L-6 -34Z'), p.red, 1.8);
}

/** Mace with a loaded die for a head. */
function dieMace(p: Pen): void {
  shape(p, P('M-5 60 L-4.4 -112 L4.4 -112 L5 60Z'), p.brass, 2.2);
  p.g.fillStyle = p.ink;
  p.g.fill(P('M1 60 L1 -112 L3.6 -112 L4 60Z'));
  shape(p, P('M-11 -106 C-8 -112 8 -112 11 -106 L6 -96 L-6 -96Z'), p.red, 2);
  dot(p, 0, -42, 7, p.red, 2);
  shape(p, P('M-26 -152 L0 -139 L0 -108 L-26 -121Z'), p.pale, 2.6);
  shape(p, P('M26 -152 L0 -139 L0 -108 L26 -121Z'), p.red, 2.6);
  shape(p, P('M0 -166 L26 -152 L0 -139 L-26 -152Z'), p.pale, 2.6);
  const pip = (x: number, y: number, a: number, b: number, r: number, c: string): void => {
    p.g.fillStyle = c;
    p.g.beginPath();
    p.g.ellipse(x, y, a, b, r, 0, TAU);
    p.g.fill();
  };
  pip(0, -152.5, 5.4, 3, 0, p.ink);
  for (const [x, y] of [[-20, -142], [-13, -130.5], [-6, -119]] as readonly Pt[]) pip(x, y, 2.8, 3.8, -0.3, p.ink);
  for (const [x, y] of [[7, -135], [19, -141], [7, -119], [19, -125]] as readonly Pt[]) pip(x, y, 2.5, 3.6, 0.3, p.pale);
}

/** Dagger through somebody else's card. */
function dagger(p: Pen): void {
  shape(p, P('M-8 -40 L-6 -118 L0 -134 L6 -118 L8 -40Z'), p.pale, 2.4);
  p.g.fillStyle = p.ink;
  p.g.fill(P('M0.5 -40 L0.5 -129 L4.6 -117 L6.4 -40Z'));
  cardBack(p, 1, -86, 0.34, 40, 56, p.red);
  // Blade lies over the card up to the slit, then vanishes behind it.
  shape(p, P('M-8 -40 L-6.9 -86 L6.9 -86 L8 -40Z'), p.pale, 2.2);
  p.g.fillStyle = p.ink;
  p.g.fill(P('M0.5 -40 L0.5 -86 L5.6 -86 L6.6 -40Z'));
  cut(p, p.ink, 3.6, [[-13, -85, -5, -87.5, 5, -87.5, 13, -85]]);
  shape(p, P('M-5 -40 L5 -40 L5 34 L-5 34Z'), p.ink, 1.6);
  shape(p, P('M-24 -44 C-10 -48 10 -48 24 -44 L22 -35 C10 -38 -10 -38 -22 -35Z'), p.brass, 2.2);
  dot(p, 0, 33, 7, p.brass, 2.2);
}

function openFan(p: Pen, r: number, a0: number, a1: number): void {
  const px = -8;
  const py = -10;
  const n = 9;
  const pt = (a: number, d: number): Pt => [px + Math.cos(a) * d, py + Math.sin(a) * d];
  const step = (a1 - a0) / n;
  const leaf = new Path2D();
  leaf.moveTo(...pt(a0, r * 0.42));
  leaf.lineTo(...pt(a0, r));
  for (let i = 0; i < n; i++) {
    const [cx, cy] = pt(a0 + step * (i + 0.5), r * 1.13);
    const [ex, ey] = pt(a0 + step * (i + 1), r);
    leaf.quadraticCurveTo(cx, cy, ex, ey);
  }
  leaf.lineTo(...pt(a1, r * 0.42));
  leaf.arc(px, py, r * 0.42, a1, a0, true);
  leaf.closePath();
  for (let i = 0; i <= n; i++) {
    const a = a0 + step * i;
    const [x, y] = pt(a, r * 0.46);
    cut(p, p.ink, 4.6, [[px, py, px, py, x, y, x, y]], 'even');
    cut(p, p.brass, 2.2, [[px, py, px, py, x, y, x, y]], 'even');
  }
  shape(p, leaf, p.ink, 2.4);
  for (let i = 0; i <= n; i++) {
    const a = a0 + step * i;
    const [x0, y0] = pt(a, r * 0.45);
    const [x1, y1] = pt(a, r * 0.97);
    cut(p, p.paper, 1.7, [[x0, y0, x0, y0, x1, y1, x1, y1]]);
    if (i < n) {
      const [dx, dy] = pt(a + step / 2, r * 0.83);
      dot(p, dx, dy, 4.6, p.paper);
      dot(p, dx, dy, 3.6, p.red);
      const [ex, ey] = pt(a + step / 2, r * 0.6);
      dot(p, ex, ey, 1.7, p.paper);
    }
  }
}

function rose(p: Pen): void {
  cut(p, p.ink, 5.2, [[14, 44, 2, 10, -14, -24, -14, -72]], 'even');
  cut(p, p.brass, 1.8, [[13, 42, 1.5, 10, -14, -24, -14, -70]], 'even');
  for (const s of [-1, 1] as const) {
    at(p, -14, -44 + s * 5, s * 0.5, s, 1, () => {
      const l = P('M0 0 C8 -14 22 -16 32 -8 C24 4 10 8 0 0Z');
      shape(p, l, p.ink, 2);
      cut(p, p.paper, 1.4, [[3, -1, 12, -6, 20, -8, 28, -7], [11, -4, 13, -8, 16, -11, 18, -12], [14, -4, 17, -2, 20, -1, 22, -1]]);
    });
  }
  at(p, -14, -88, 0, 1.12, 1.12, () => {
    shape(p, P('M-10 18 L-14 28 L-3 21 L0 30 L4 21 L14 28 L10 18Z'), p.ink, 1.4);
    shape(p, P('M0 -25 C10 -29 18 -21 19 -14 C28 -10 27 3 21 8 C20 18 8 23 0 20 C-8 23 -20 18 -21 8 C-27 3 -28 -10 -19 -14 C-18 -21 -10 -29 0 -25Z'), p.red, 2.6);
    const w = p.pale;
    cut(p, w, 2, [
      [-20, -8, -14, 6, 6, 8, 18, -10], [-18, 6, -8, 16, 12, 16, 20, 2], [-12, -16, -14, -4, 0, 2, 8, -6],
      [12, -16, 14, -8, 10, 0, 2, 1], [-7, -18, -2, -22, 6, -20, 7, -14], [-6, -12, -4, -6, 3, -6, 4, -13], [-14, 14, -6, 19, 4, 19, 10, 16],
    ]);
  });
}

function cigarette(p: Pen): void {
  const x0 = -36, y0 = 6, x1 = 22, y1 = -71;
  cut(p, p.ink, 6.6, [[x0, y0, x0, y0, x1, y1, x1, y1]], 'even');
  cut(p, p.brass, 1.8, [[-30, -2, -30, -2, 4, -47, 4, -47]], 'even');
  cut(p, p.ink, 9.6, [[4, -47, 4, -47, 23, -72, 23, -72]], 'even');
  cut(p, p.pale, 6, [[6, -50, 6, -50, 20, -68, 20, -68]], 'even');
  cut(p, p.red, 6.4, [[19.5, -67.5, 19.5, -67.5, 23, -72, 23, -72]], 'even');
  // Smoke, engraved as three parting ribbons.
  flow(p, p.ink, [24, -76, -4, -98, 46, -118, 12, -146], [24, -76, 16, -98, 60, -122, 30, -150], 4, 2.2);
  cut(p, p.ink, 2, [[12, -146, 2, -156, 14, -166, 20, -157], [30, -150, 26, -164, 42, -168, 42, -157]]);
}

function goblet(p: Pen): void {
  at(p, -11, -30, 0, 1, 1, () => {
    shape(p, P('M-4 34 L-3 -20 L3 -20 L4 34Z'), p.brass, 2.2);
    dot(p, 0, -20, 6.5, p.red, 2);
    const cup = P('M-27 -78 C-28 -50 -16 -30 0 -28 C16 -30 28 -50 27 -78Z');
    shape(p, cup, p.brass, 2.6);
    within(p, cup, () => {
      p.g.fillStyle = p.ink;
      p.g.fill(P('M8 -80 C10 -56 6 -38 0 -26 L30 -26 L30 -80Z'));
      cut(p, p.pale, 1.8, [[14, -74, 16, -56, 12, -42, 6, -34], [21, -74, 22, -60, 18, -48, 12, -40]]);
      cut(p, p.ink, 2, [[-26, -62, -14, -56, 0, -56, 8, -57], [-24, -54, -14, -48, 0, -48, 7, -49]], 'even');
    });
    p.g.beginPath();
    p.g.ellipse(0, -79, 27, 7.5, 0, 0, TAU);
    p.g.fillStyle = p.red;
    p.g.fill();
    p.g.strokeStyle = p.ink;
    p.g.lineWidth = 2.6;
    p.g.stroke();
    // One long drip down the side.
    shape(p, P('M-22 -75 C-22 -62 -23 -58 -20 -50 C-16 -48 -14 -52 -15 -58 L-13 -72Z'), p.red, 1.6);
  });
}

function coin(p: Pen, x: number, y: number, r: number, squash: number, rot: number): void {
  at(p, x, y, rot, squash, 1, () => {
    dot(p, 0, 0, r, p.brass, 2.6);
    dot(p, 0, 0, r * 0.7, p.pale, 1.6);
    // A little crown, not a pip.
    const u = r / 10;
    shape(p, P(`M${-4 * u} ${3 * u} L${-5 * u} ${-2.6 * u} L${-2 * u} ${-0.4 * u} L0 ${-4.4 * u} L${2 * u} ${-0.4 * u} L${5 * u} ${-2.6 * u} L${4 * u} ${3 * u}Z`), p.red, 1.2);
  });
}

// -------------------------------------------------------------------- bodies

function folds(p: Pen, path: Path2D, color: string, a: Bz, b: Bz, n: number, w: number): void {
  within(p, path, () => flow(p, color, a, b, n, w, 'out'));
}

/** Forearm rising from behind the sash to a cuff under the hand. */
function forearm(p: Pen, kind: Pattern, base: string, col: string, cuff: 'fur' | 'lace' | 'band', cell = 18): void {
  const s = P('M214 226 C200 250 194 280 196 330 L330 330 L326 262 C314 240 292 226 272 222Z');
  cloth(p, s, kind, base, col, { x: 250, y: 270, cell, rot: 0.12 });
  folds(p, s, p.ink, [206, 238, 214, 254, 220, 276, 222, 306], [282, 226, 282, 250, 276, 276, 262, 306], 4, 2.4);
  shape(p, s, null, 2.8);
  if (cuff === 'fur') {
    const c = P('M206 218 C212 208 268 206 282 214 C292 222 290 238 280 242 C260 247 226 249 208 244 C198 240 198 224 206 218Z');
    cloth(p, c, 'ermine', p.pale, p.ink, { x: 244, y: 230, cell: 15, reach: 60 });
    shape(p, c, null, 2.6);
  } else if (cuff === 'lace') {
    const c = P('M222 214 L268 212 C276 216 288 226 294 238 Q284 246 276 240 Q268 250 259 243 Q250 252 241 244 Q231 251 223 243 Q213 248 205 239 C208 228 214 220 222 214Z');
    shape(p, c, p.pale, 2.4);
    flow(p, p.ink, [228, 218, 222, 226, 217, 232, 213, 239], [264, 216, 272, 224, 278, 230, 284, 237], 9, 1.5, 'out');
    beads(p, [214, 243, 234, 249, 262, 249, 285, 241], 8, 1.6, p.ink, 0);
  } else {
    const c = P('M212 214 C230 209 260 208 278 212 L286 240 C262 247 226 248 204 243Z');
    shape(p, c, p.ink, 2.6);
    cut(p, p.brass, 2.4, [[211, 219, 230, 214, 260, 213, 278, 217], [206, 239, 228, 243, 262, 242, 284, 236]], 'even');
    beads(p, [215, 230, 232, 228, 258, 227, 276, 227], 5, 3.4, p.red, 1);
  }
}

function panelBand(p: Pen, x0: number, x1: number, top: number, spread: number, fill: string): void {
  const y1 = 320;
  shape(p, P(`M${x0} ${top} L${x1} ${top} L${x1 + spread} ${y1} L${x0 + spread} ${y1}Z`), fill, 2.2);
}

function kingBody(p: Pen, suit: number): void {
  const robe = P('M124 136 C74 158 28 172 10 204 C0 224 -10 262 -12 330 L312 330 C310 262 300 224 290 204 C272 172 226 158 176 136Z');
  const front = P('M112 156 L188 156 L206 330 L94 330Z');
  const ink = p.ink;
  const c = p.paper;
  if (suit === 0) {
    cloth(p, robe, 'floret', ink, c, { x: 150, y: 220, cell: 26, reach: 190, col2: p.red });
    cloth(p, front, 'chevron', p.red, c, { x: 150, y: 220, cell: 24, reach: 100 });
  } else if (suit === 1) {
    cloth(p, robe, 'stripe', p.red, ink, { x: 150, y: 220, cell: 22, rot: 0.14, reach: 210, col2: c });
    cloth(p, front, 'lozenge', c, ink, { x: 150, y: 220, cell: 19, reach: 100, col2: p.red });
  } else if (suit === 2) {
    cloth(p, robe, 'scale', c, ink, { x: 150, y: 200, cell: 22, reach: 190 });
    cloth(p, front, 'stripe', ink, p.red, { x: 145, y: 220, cell: 22, reach: 110, col2: c });
  } else {
    cloth(p, robe, 'lozenge', p.red, ink, { x: 150, y: 220, cell: 25, reach: 200, col2: c });
    cloth(p, front, 'floret', c, ink, { x: 150, y: 220, cell: 20, reach: 100, col2: p.red });
  }
  folds(p, robe, ink, [40, 176, 30, 210, 26, 240, 28, 290], [92, 176, 80, 210, 70, 240, 64, 290], 4, 5);
  shape(p, robe, null, 3);
  shape(p, front, null, 2.6);
  panelBand(p, 104, 116, 150, -18, p.brass);
  panelBand(p, 184, 196, 150, 18, p.brass);
  beads(p, [108, 160, 104, 190, 101, 220, 97, 262], 8, 2.4, ink, 0);
  beads(p, [192, 160, 196, 190, 199, 220, 203, 262], 8, 2.4, ink, 0);

  if (suit === 0 || suit === 3) {
    // Ermine cape.
    const cape = P('M124 134 C78 154 40 166 30 188 C42 212 84 220 118 214 L150 206 L182 214 C216 220 258 212 270 188 C260 166 222 154 176 134Z');
    cloth(p, cape, 'ermine', p.pale, ink, { x: 150, y: 186, cell: 23, reach: 130 });
    folds(p, cape, ink, [70, 160, 62, 176, 56, 190, 52, 206], [118, 160, 112, 180, 104, 196, 98, 212], 3, 2);
    folds(p, cape, ink, [230, 160, 238, 176, 244, 190, 248, 206], [182, 160, 188, 180, 196, 196, 202, 212], 3, 2);
    shape(p, cape, null, 2.8);
  } else if (suit === 1) {
    // Black shawl collar.
    const l = P('M124 134 C84 154 60 164 52 178 C70 200 96 220 126 238 C120 210 118 180 122 152Z');
    const r = P('M176 134 C216 154 240 164 248 178 C230 200 204 220 174 238 C180 210 182 180 178 152Z');
    for (const [s, k] of [[l, 1], [r, -1]] as const) {
      shape(p, s, ink, 2.6);
      const m = (x: number): number => (k === 1 ? x : 300 - x);
      within(p, s, () => flow(p, c, [m(108), 152, m(86), 162, m(76), 176, m(66), 186], [m(118), 160, m(112), 184, m(112), 204, m(116), 224], 6, 1.7));
    }
  } else {
    // Gorget and pauldrons.
    for (const k of [1, -1] as const) {
      const m = (x: number): number => (k === 1 ? x : 300 - x);
      const s = P(`M${m(120)} 139 C${m(76)} 156 ${m(26)} 168 ${m(14)} 202 C${m(40)} 216 ${m(76)} 216 ${m(102)} 202Z`);
      shape(p, s, ink, 2.8);
      within(p, s, () => flow(p, c, [m(104), 156, m(74), 160, m(46), 176, m(34), 206], [m(104), 196, m(88), 202, m(74), 208, m(58), 212], 5, 2.2));
      beads(p, [m(20), 203, m(44), 211, m(74), 211, m(98), 200], 7, 2.8, p.brass, 1.4);
    }
    shape(p, P('M116 144 C126 158 160 158 172 142 C180 150 188 156 194 158 L186 174 L150 186 L114 174 L106 158Z'), p.brass, 2.6);
    cut(p, ink, 1.8, [[112, 169, 130, 180, 170, 180, 188, 169], [109, 160, 130, 170, 170, 170, 191, 160]], 'even');
  }
}

function queenBody(p: Pen, suit: number): void {
  const ink = p.ink;
  const c = p.paper;
  const pick = <T,>(a: T, b: T, d: T, e: T): T => (suit === 0 ? a : suit === 1 ? b : suit === 2 ? d : e);
  // Bare shoulders.
  const skin = P('M117 163 C102 166 86 168 72 172 L74 214 L226 214 L228 172 C214 168 198 166 183 163Z');
  shape(p, skin, p.pale, 2.6);
  cut(p, ink, 1.4, [[118, 172, 128, 178, 138, 180, 146, 184], [182, 172, 172, 178, 162, 180, 154, 184]]);
  // Puffed sleeves.
  for (const k of [1, -1] as const) {
    const m = (x: number): number => (k === 1 ? x : 300 - x);
    const s = P(`M${m(84)} 168 C${m(46)} 158 ${m(8)} 184 ${m(6)} 224 C${m(4)} 262 ${m(26)} 300 ${m(60)} 300 C${m(92)} 290 ${m(100)} 210 ${m(84)} 168Z`);
    cloth(p, s, pick<Pattern>('dots', 'stripe', 'dots', 'scale'), pick(ink, c, p.red, c), pick(p.red, p.red, c, ink),
      { x: m(50), y: 220, cell: pick(24, 20, 20, 20), rot: pick(0, 0.25 * k, 0, 0), reach: 110, col2: pick(p.red, ink, ink, ink) });
    within(p, s, () => flow(p, suit === 0 ? c : ink, [m(78), 172, m(44), 180, m(24), 210, m(20), 260], [m(84), 176, m(76), 204, m(70), 240, m(60), 280], suit === 0 ? 6 : 4, 2.4, 'out'));
    shape(p, s, null, 2.8);
    const cap = P(`M${m(90)} 160 C${m(74)} 158 ${m(60)} 164 ${m(58)} 176 C${m(66)} 188 ${m(84)} 194 ${m(96)} 190Z`);
    shape(p, cap, pick(p.red, ink, ink, p.red), 2.4);
    cut(p, c, 1.8, [[m(88), 166, m(78), 166, m(70), 170, m(66), 176], [m(91), 176, m(84), 178, m(78), 180, m(73), 182]]);
  }
  // Bodice.
  const bod = P('M88 188 C104 178 128 182 150 196 C172 182 196 178 212 188 C210 220 204 250 204 330 L96 330 C96 250 90 220 88 188Z');
  cloth(p, bod, pick<Pattern>('stripe', 'floret', 'scale', 'lozenge'), pick(p.red, ink, ink, ink), pick(ink, p.red, c, p.red),
    { x: 150, y: 222, cell: pick(20, 24, 20, 22), reach: 120, col2: pick(c, c, c, c) });
  shape(p, bod, null, 2.8);
  // Lace edge at the neckline.
  const lace = P('M86 186 C104 174 130 179 150 193 C170 179 196 174 214 186 L212 198 C196 190 172 194 150 210 C128 194 104 190 88 198Z');
  shape(p, lace, p.pale, 2.2);
  beads(p, [92, 191, 108, 183, 130, 187, 149, 201], 7, 1.8, ink, 0);
  beads(p, [208, 191, 192, 183, 170, 187, 151, 201], 7, 1.8, ink, 0);
  shape(p, P('M142 212 L158 212 L164 330 L136 330Z'), pick(ink, c, p.brass, c), 2.2);
  beads(p, [150, 220, 150, 236, 150, 252, 150, 268], 4, 4, pick(p.brass, p.red, ink, ink), 1.4);
}

function queenJewels(p: Pen, suit: number): void {
  if (suit === 2) {
    // Everything she won, all at once.
    beads(p, [127, 157, 134, 169, 166, 169, 173, 157], 8, 3.8, p.pale, 1.8);
    beads(p, [113, 164, 124, 184, 176, 184, 187, 164], 12, 4.2, p.brass, 1.8);
    shape(p, P('M150 176 L161 189 L150 206 L139 189Z'), p.red, 2.4);
    cut(p, p.pale, 1.6, [[143, 189, 147, 184, 150, 181, 152, 180]]);
  } else if (suit === 1) {
    beads(p, [125, 157, 132, 169, 168, 169, 175, 157], 8, 4.1, p.pale, 1.8);
    dot(p, 150, 174, 6.5, p.red, 2);
    dot(p, 150, 184, 3.4, p.pale, 1.7);
  } else if (suit === 0) {
    shape(p, P('M123 146 C134 158 166 158 177 146 L177 156 C166 168 134 168 123 156Z'), p.ink, 1.8);
    shape(p, P('M150 158 L158 168 L150 184 L142 168Z'), p.red, 2);
  } else {
    cut(p, p.ink, 5, [[112, 158, 126, 184, 174, 184, 188, 158]], 'even');
    cut(p, p.brass, 2.4, [[112, 158, 126, 184, 174, 184, 188, 158]], 'even');
    dot(p, 150, 182, 9, p.brass, 2.4);
    dot(p, 150, 182, 4, p.ink);
  }
}

function jackBody(p: Pen, suit: number): void {
  const ink = p.ink;
  const c = p.paper;
  const pick = <T,>(a: T, b: T, d: T, e: T): T => (suit === 0 ? a : suit === 1 ? b : suit === 2 ? d : e);
  const torso = P('M112 150 C92 160 72 166 62 180 L72 330 L228 330 L238 180 C228 166 208 160 188 150Z');
  cloth(p, torso, pick<Pattern>('lozenge', 'stripe', 'floret', 'check'), pick(c, ink, c, p.red), pick(p.red, p.red, ink, ink),
    { x: 150, y: 220, cell: pick(24, 26, 24, 26), reach: 130, col2: pick(ink, c, p.red, c) });
  shape(p, torso, null, 2.8);
  // Slashed sleeves.
  for (const k of [1, -1] as const) {
    const m = (x: number): number => (k === 1 ? x : 300 - x);
    const s = P(`M${m(92)} 162 C${m(56)} 156 ${m(18)} 178 ${m(12)} 216 C${m(6)} 254 ${m(20)} 300 ${m(52)} 304 C${m(84)} 296 ${m(94)} 210 ${m(92)} 162Z`);
    shape(p, s, pick(ink, p.red, ink, c), 2.8);
    within(p, s, () => {
      const slit = pick(c, c, p.red, ink);
      const slit2 = pick(p.red, ink, c, p.red);
      cut(p, slit, 12, [[m(82), 168, m(62), 188, m(54), 226, m(60), 290], [m(60), 168, m(26), 192, m(20), 230, m(28), 280]]);
      cut(p, slit2, 5, [[m(82), 172, m(63), 192, m(56), 226, m(61), 280], [m(58), 172, m(27), 196, m(22), 230, m(29), 272]]);
      flow(p, pick(c, ink, c, ink), [m(74), 166, m(50), 184, m(40), 220, m(44), 280], [m(68), 166, m(42), 184, m(34), 220, m(38), 280], 2, 1.8);
    });
    const wing = P(`M${m(98)} 156 C${m(80)} 152 ${m(64)} 158 ${m(56)} 170 L${m(66)} 186 C${m(76)} 178 ${m(88)} 176 ${m(100)} 178Z`);
    shape(p, wing, pick(p.brass, ink, p.brass, p.brass), 2.4);
    flow(p, pick(ink, c, ink, ink), [m(93), 157, m(93), 164, m(94), 170, m(95), 176], [m(62), 166, m(65), 172, m(68), 176, m(70), 181], 6, 1.8);
  }
  // Placket and buttons.
  shape(p, P('M141 166 L159 166 L160 330 L140 330Z'), pick(ink, c, p.red, c), 2.2);
  beads(p, [150, 196, 150, 216, 150, 236, 150, 256], 4, 4.4, p.brass, 1.8);
}

function jackCollar(p: Pen, suit: number): void {
  if (suit === 0 || suit === 3) {
    shape(p, P('M160 150 C172 152 182 150 186 156 L152 178Z'), p.ink, 0);
    // Falling collar.
    for (const k of [1, -1] as const) {
      const m = (x: number): number => (k === 1 ? x : 300 - x);
      const s = P(`M${m(117)} 151 C${m(104)} 156 ${m(92)} 162 ${m(82)} 173 L${m(116)} 197 L${m(150)} 172 C${m(138)} 168 ${m(128)} 161 ${m(123)} 152 Q${m(120)} 148 ${m(117)} 151Z`);
      shape(p, s, p.pale, 2.6);
      cut(p, p.ink, 1.5, [[m(90), 172, m(100), 180, m(108), 186, m(116), 190], [m(116), 190, m(126), 183, m(136), 176, m(145), 170]], 'even');
      flow(p, p.ink, [m(116), 152, m(112), 160, m(108), 166, m(104), 172], [m(128), 160, m(126), 166, m(124), 172, m(122), 178], 4, 1.3, 'out');
    }
  } else {
    // Ruff: a figure-of-eight frill.
    const r = P('M96 152 C100 140 200 140 204 152 C214 160 210 178 196 182 C170 192 130 192 104 182 C90 178 86 160 96 152Z');
    shape(p, r, p.pale, 2.6);
    for (let i = 0; i < 11; i++) {
      const u = (i - 5) / 5;
      const x = 150 + u * 50;
      const y = 184 - u * u * 6;
      cut(p, p.ink, 2.2, [[150 + u * 26, 152, 150 + u * 40, 160, x + 5, y - 12, x, y]], 'both');
      shape(p, P(`M${x - 5} ${y - 7} C${x - 6} ${y + 5} ${x + 6} ${y + 5} ${x + 5} ${y - 7}`), null, 1.6);
    }
  }
}

// ------------------------------------------------------------------- figures

function king(p: Pen, suit: number): void {
  const { ink, paper } = p;
  const dark = suit === 0 || suit === 2;
  const hair = dark ? ink : suit === 1 ? p.brass : p.pale;
  const line = dark ? paper : ink;
  const s = 0.94;
  if (suit === 2) at(p, 146, 106, 0, s, s, () => neck(p, false));
  kingBody(p, suit);
  // Hearts looks away from his own pistol; the rest watch their hand.
  const dir = suit === 1 ? -1 : 1;
  at(p, 146, 106, 0, s * dir, s, () => {
    kingHairBack(p, hair, line, suit === 2);
    if (suit === 2) {
      profile(p, true);
      // Jutting goatee and swept moustache.
      const g = P('M-34 -14 C-26 4 -20 20 -8 29 C0 35 10 38 18 37 L28 39 C33 46 36 56 35 66 C33 82 28 94 22 104 C8 94 -6 80 -13 60 C-28 50 -40 24 -40 -4Z');
      shape(p, g, hair, 2.2);
      within(p, g, () => {
        flow(p, line, [-38, -6, -34, 20, -22, 44, -10, 60], [-32, -6, -24, 16, -14, 32, 4, 42], 3, 1.6);
        flow(p, line, [-10, 40, -6, 66, 6, 86, 21, 100], [28, 42, 33, 56, 32, 76, 23, 100], 8, 2);
      });
      const m = P('M29 19 C20 18 10 24 4 32 C-1 37 -8 36 -12 30 C-12 42 0 46 10 40 C18 36 26 32 33 25Z');
      shape(p, m, hair, 1.6);
      cut(p, line, 1.3, [[28, 22, 20, 24, 12, 32, 2, 38]]);
    } else {
      face(p, { gaze: suit === 1 ? -0.9 : 0.5, lid: 0.7, mouth: 'stern', old: true });
      beard(p, suit, hair, line);
      moustache(p, hair, line, suit === 1 ? 9 : 0);
    }
    if (suit === 2) at(p, 9, 0, -0.04, 1, 1, () => sideburn(p, hair, line));
    else sideburn(p, hair, line);
    crown(p, suit);
  });
  const sleeve: readonly [Pattern, string, string] =
    suit === 0 ? ['stripe', p.red, ink] : suit === 1 ? ['dots', ink, p.red] : suit === 2 ? ['dots', p.red, ink] : ['stripe', ink, paper];
  const held = [sword, flintlock, rake, dieMace][suit] ?? sword;
  grip(p, 246, 186, suit === 1 ? 0.06 : 0.03, 1.08, () => at(p, 0, 0, 0, 1, suit === 3 ? 1 : 0.91, () => held(p)));
  forearm(p, sleeve[0], sleeve[1], sleeve[2], suit === 2 ? 'band' : 'fur', 20);
}

function queenHairBack(p: Pen, suit: number): void {
  const { ink, paper } = p;
  if (suit === 0) {
    // Widow's veil over a high comb.
    const v = P('M-4 -92 C-46 -94 -62 -56 -62 -14 C-62 34 -74 64 -92 92 L-30 96 L30 92 L72 84 C56 60 48 30 46 -10 C46 -56 34 -92 -4 -92Z');
    shape(p, v, ink, 2.6);
    within(p, v, () => {
      flow(p, paper, [-30, -86, -66, -40, -50, 40, -84, 90], [-20, -70, -44, -20, -36, 40, -46, 92], 6, 1.5);
      flow(p, paper, [22, -84, 52, -40, 40, 30, 66, 82], [18, -60, 38, -20, 34, 36, 44, 82], 4, 1.5);
    });
    beads(p, [-61, -30, -60, 24, -72, 62, -90, 90], 12, 2.4, p.pale, 1);
    beads(p, [45, -30, 46, 20, 56, 56, 70, 82], 10, 2.4, p.pale, 1);
  } else if (suit === 1) {
    // Heart-shaped rolls.
    for (const k of [0, 1] as const) {
      const r = k === 0
        ? P('M-4 -60 C-14 -92 -58 -86 -62 -52 C-66 -22 -56 6 -44 24 C-36 34 -24 30 -20 20Z')
        : P('M4 -60 C14 -92 50 -84 52 -52 C54 -26 48 0 40 16 C34 24 26 22 22 12Z');
      shape(p, r, p.brass, 2.6);
    }
    flow(p, ink, [-8, -62, -28, -84, -58, -70, -50, 8], [-16, -52, -30, -56, -36, -40, -34, 20], 8, 2);
    flow(p, ink, [8, -62, 24, -82, 50, -66, 42, 4], [18, -52, 26, -56, 34, -40, 32, 12], 6, 2);
  } else if (suit === 2) {
    // Standing lace collar behind a dark chignon.
    const n = 13;
    const o = new Path2D();
    const c = (i: number, r: number): Pt => {
      const a = Math.PI * (0.86 + (i / n) * 1.28);
      return [-2 + Math.cos(a) * r, 34 + Math.sin(a) * r];
    };
    o.moveTo(...c(0, 40));
    o.lineTo(...c(0, 84));
    for (let i = 0; i < n; i++) {
      const [x1, y1] = c(i + 0.5, 101);
      const [x2, y2] = c(i + 1, 84);
      o.quadraticCurveTo(x1, y1, x2, y2);
    }
    o.lineTo(...c(n, 40));
    o.closePath();
    shape(p, o, p.pale, 2.6);
    for (let i = 0; i <= n; i++) {
      const [x0, y0] = c(i, 44);
      const [x1, y1] = c(i, 83);
      cut(p, ink, 1.8, [[x0, y0, x0, y0, x1, y1, x1, y1]]);
      if (i < n) {
        const [x2, y2] = c(i + 0.5, 80);
        dot(p, x2, y2, 4.6, p.red, 1.6);
        const [x3, y3] = c(i + 0.5, 64);
        dot(p, x3, y3, 2.2, ink);
      }
    }
    const h = P('M-4 -96 C-36 -98 -50 -74 -44 -50 C-46 -20 -44 6 -34 24 L30 14 C40 -10 40 -36 34 -52 C40 -78 24 -96 -4 -96Z');
    shape(p, h, ink, 2.4);
  } else {
    // Loose hair to the shoulders.
    const l = P('M-6 -62 C-46 -64 -56 -30 -54 4 C-52 36 -66 60 -82 86 C-62 100 -36 96 -22 84 L-10 20Z');
    const r = P('M10 -60 C40 -58 44 -26 42 6 C42 34 54 58 66 78 C50 92 30 90 20 78 L14 20Z');
    shape(p, l, p.red, 2.6);
    shape(p, r, p.red, 2.6);
    within(p, l, () => {
      flow(p, ink, [-20, -58, -60, -30, -42, 40, -78, 86], [-14, -30, -34, 0, -18, 50, -30, 90], 8, 2.6);
      flow(p, p.pale, [-24, -50, -54, -20, -38, 44, -70, 88], [-20, -30, -38, 0, -26, 50, -42, 92], 3, 1.5);
    });
    within(p, r, () => flow(p, ink, [28, -50, 48, -10, 34, 40, 62, 78], [18, -20, 26, 10, 22, 50, 28, 84], 6, 2.4));
  }
}

function queenHairFront(p: Pen, suit: number): void {
  const { ink, paper } = p;
  if (suit === 0) {
    // Parted hair, mantilla edge, spiked comb.
    const h = P('M6 -48 C-10 -44 -24 -34 -27 -8 C-29 4 -32 12 -36 18 C-46 -8 -44 -48 -20 -60 L16 -61 C30 -54 34 -30 31 -6 C29 -26 22 -42 6 -48Z');
    shape(p, h, ink, 2);
    within(p, h, () => {
      flow(p, paper, [2, -52, -20, -52, -36, -36, -36, 8], [2, -48, -16, -44, -28, -32, -30, 0], 4, 1.4);
      flow(p, paper, [10, -54, 24, -50, 32, -34, 31, -14], [10, -50, 20, -46, 28, -34, 30, -20], 2, 1.3);
    });
    const comb = P('M-42 -56 C-24 -64 18 -64 34 -56 L46 -86 L31 -76 L26 -100 L11 -79 L-3 -108 L-17 -79 L-32 -100 L-37 -76 L-52 -86Z');
    shape(p, comb, p.pale, 2.6);
    beads(p, [-38, -65, -20, -71, 12, -71, 31, -65], 7, 3, p.red, 1.4);
  } else if (suit === 1) {
    const h = P('M5 -46 C-12 -46 -25 -32 -27 -6 C-28 6 -30 14 -34 20 C-46 -4 -46 -44 -22 -58 C-10 -64 4 -60 6 -54 C10 -62 24 -58 28 -50 C35 -36 34 -18 31 -4 C29 -24 22 -42 5 -46Z');
    shape(p, h, p.brass, 2.2);
    within(p, h, () => {
      flow(p, ink, [3, -56, -20, -60, -40, -40, -37, 14], [3, -48, -16, -46, -27, -30, -30, 4], 6, 1.7);
      flow(p, ink, [8, -56, 24, -56, 34, -36, 32, -10], [8, -48, 20, -44, 28, -32, 30, -14], 4, 1.5);
    });
    beads(p, [-50, -64, -30, -42, 26, -42, 42, -62], 12, 3.8, p.pale, 1.7);
    coronet(p, -3, -68, 0.9, p.brass, p.red);
  } else if (suit === 2) {
    const h = P('M6 -50 C-12 -48 -24 -36 -27 -10 C-28 2 -30 10 -35 18 C-46 -6 -46 -44 -24 -60 L16 -61 C32 -54 34 -28 31 -6 C29 -28 24 -44 6 -50Z');
    shape(p, h, ink, 2);
    flow(p, paper, [8, -54, -14, -58, -34, -40, -36, 8], [8, -90, -30, -92, -42, -72, -40, -56], 7, 1.5);
    flow(p, paper, [12, -54, 24, -52, 31, -40, 31, -20], [6, -90, 26, -88, 34, -72, 30, -58], 5, 1.4);
    const tiara = P('M-44 -54 C-30 -66 20 -68 34 -56 C40 -70 38 -80 34 -84 C28 -78 22 -78 18 -86 C12 -78 4 -84 -4 -98 C-12 -84 -20 -78 -26 -86 C-30 -78 -38 -78 -44 -82 C-48 -76 -48 -66 -44 -54Z');
    shape(p, tiara, p.brass, 2.6);
    shape(p, P('M-4 -90 L4 -79 L-4 -67 L-12 -79Z'), p.red, 2);
    dot(p, -27, -71, 4.6, p.red, 1.7);
    dot(p, 18, -72, 4.4, p.red, 1.7);
    dot(p, -4, -100, 4.2, p.pale, 1.8);
  } else {
    const h = P('M4 -50 C-14 -48 -25 -34 -27 -8 C-28 10 -28 26 -34 44 C-50 20 -52 -44 -22 -60 L16 -60 C32 -52 36 -20 32 16 C30 -14 24 -44 4 -50Z');
    shape(p, h, p.red, 2.2);
    within(p, h, () => {
      flow(p, ink, [0, -56, -30, -56, -48, -20, -36, 40], [0, -50, -18, -46, -30, -20, -31, 24], 5, 2);
      flow(p, ink, [8, -56, 26, -52, 36, -24, 32, 8], [8, -50, 20, -46, 28, -28, 31, -6], 3, 1.6);
    });
    // Turban-like roll, coronet riding on it.
    const roll = P('M-48 -48 C-56 -62 -44 -76 -30 -74 C-16 -80 12 -80 24 -74 C38 -76 46 -62 38 -50 C20 -60 -30 -60 -48 -48Z');
    cloth(p, roll, 'stripe', p.pale, ink, { x: -4, y: -62, cell: 15, rot: 0.5, reach: 70, col2: ink });
    shape(p, roll, null, 2.6);
    coronet(p, -4, -78, 0.72, p.brass, ink);
  }
}

function queen(p: Pen, suit: number): void {
  const dir = suit === 1 || suit === 2 ? -1 : 1;
  const s = 0.92;
  const cx = 150;
  const cy = 104;
  // High collars and veils lie behind the shoulders.
  at(p, cx, cy, 0, s * dir, s, () => queenHairBack(p, suit));
  queenBody(p, suit);
  if (suit === 0 || suit === 3) {
    // ...and fall in front of them, leaving throat and chest clear.
    const sides = P('M0 0 H122 V140 C118 160 106 176 98 202 H0Z M300 0 H178 V140 C182 158 192 172 202 202 H300Z');
    within(p, sides, () => at(p, cx, cy, 0, s * dir, s, () => queenHairBack(p, suit)));
    cut(p, p.ink, 2.6, [[120, 146, 114, 166, 106, 178, 100, 192], [180, 146, 184, 162, 192, 174, 197, 184]], 'even');
  }
  at(p, cx, cy, 0, s * dir, s, () => {
    const n = P('M-20 26 C-17 46 -20 58 -40 66 L34 66 C16 58 11 50 11 38Z');
    p.g.fillStyle = p.pale;
    p.g.fill(n);
    cut(p, p.ink, 2.4, [[-20, 26, -17, 46, -20, 58, -42, 68], [11, 38, 11, 50, 16, 58, 36, 66]]);
    within(p, n, () => flow(p, p.ink, [-22, 34, -10, 46, 2, 52, 12, 48], [-24, 46, -14, 56, -4, 60, 6, 60], 5, 1.5));
  });
  queenJewels(p, suit);
  at(p, cx, cy, 0, s * dir, s, () => {
    face(p, {
      female: true,
      gaze: [0.8, -0.8, 0.2, 0.9][suit] ?? 0,
      lid: [0.9, 0.6, 1.3, 0.8][suit] ?? 1,
      mouth: suit === 1 || suit === 3 ? 'smirk' : 'haughty',
    });
    queenHairFront(p, suit);
    // Earring, and a beauty spot for diamonds.
    const ex = -34;
    if (suit !== 3) {
      dot(p, ex, 24, 3.4, p.brass, 1.6);
      shape(p, P(`M${ex} 28 C${ex + 7} 38 ${ex + 5} 46 ${ex} 46 C${ex - 5} 46 ${ex - 7} 38 ${ex} 28Z`), suit === 1 ? p.pale : p.red, 1.8);
    }
    if (suit === 2) dot(p, -4, 25, 1.6, p.ink);
  });
  const sl: readonly [Pattern, string, string] =
    suit === 0 ? ['dots', p.ink, p.red] : suit === 1 ? ['stripe', p.paper, p.red] : suit === 2 ? ['dots', p.red, p.paper] : ['stripe', p.paper, p.ink];
  if (suit === 0) pinch(p, 240, 182, 0.02, 1.02, () => openFan(p, 70, -Math.PI * 0.74, -Math.PI * 0.03), true);
  else pinch(p, 246, 182, 0.02, 1.04, () => (suit === 1 ? rose(p) : suit === 2 ? cigarette(p) : goblet(p)), true);
  forearm(p, sl[0], sl[1], sl[2], suit === 3 ? 'band' : 'lace', 20);
}

function cap(p: Pen, suit: number): void {
  const { ink, paper } = p;
  if (suit === 0) {
    // Flat black bonnet, one long cream plume sweeping back.
    const c = P('M-52 -42 C-66 -58 -52 -84 -14 -86 C22 -88 44 -74 38 -54 C36 -46 30 -42 24 -42 C0 -50 -28 -48 -52 -42Z');
    shape(p, c, ink, 2.6);
    flow(p, paper, [-50, -52, -46, -72, -16, -82, 14, -78], [-40, -50, -30, -62, -8, -68, 22, -64], 4, 1.8);
    shape(p, P('M-54 -40 C-34 -52 6 -54 31 -44 L32 -35 C6 -44 -32 -42 -52 -30Z'), p.red, 2.4);
    plume(p, [18, -58, 2, -106, -52, -104, -88, -50], 17, p.pale, ink, 1);
    dot(p, 18, -56, 6.5, p.brass, 2.2);
  } else if (suit === 1) {
    // Fat oxblood tam with two upright feathers.
    plume(p, [-26, -66, -40, -88, -52, -96, -78, -90], 11, p.pale, ink, 2);
    const c = P('M-46 -44 C-78 -58 -62 -92 -28 -88 C-8 -100 30 -96 38 -82 C58 -76 54 -50 36 -44 C14 -54 -24 -54 -46 -44Z');
    shape(p, c, p.red, 2.6);
    within(p, c, () => {
      cut(p, ink, 3, [[-40, -50, -52, -66, -44, -80, -28, -86], [-18, -54, -24, -70, -16, -84, -2, -92], [6, -54, 8, -70, 16, -84, 30, -88], [28, -50, 38, -60, 44, -68, 44, -76]], 'out');
      flow(p, p.pale, [-34, -52, -42, -64, -36, -76, -24, -82], [22, -54, 28, -64, 34, -74, 38, -80], 4, 1.5);
    });
    shape(p, P('M-49 -43 C-30 -56 16 -58 38 -47 L38 -33 C14 -42 -28 -40 -48 -28Z'), ink, 2.4);
    beads(p, [-42, -37, -24, -45, 14, -46, 34, -38], 8, 2.6, p.brass, 0);
    plume(p, [-20, -62, -30, -88, -12, -104, 16, -94], 10, p.pale, ink, 0);
    dot(p, -20, -62, 6, p.brass, 2.2);
  } else if (suit === 2) {
    // Broad cavalier hat, brim pinned up in front.
    plume(p, [-10, -76, -44, -112, -92, -84, -90, -28], 18, p.red, paper, 3);
    shape(p, P('M-37 -42 C-40 -84 -30 -98 -4 -96 C24 -98 32 -82 30 -42Z'), ink, 2.6);
    shape(p, P('M-37 -64 C-20 -58 12 -58 29 -65 L29 -54 C10 -46 -20 -46 -37 -52Z'), p.red, 2);
    const brim = P('M-78 -34 C-60 -52 -34 -50 -12 -44 C10 -40 34 -46 48 -78 C64 -62 56 -38 34 -32 C8 -28 -20 -40 -42 -34 C-56 -30 -68 -26 -78 -34Z');
    shape(p, brim, ink, 2.6);
    flow(p, paper, [-72, -35, -52, -46, -30, -44, -10, -39], [-60, -32, -46, -38, -28, -38, -8, -36], 2, 1.6);
    flow(p, paper, [2, -38, 24, -36, 44, -48, 50, -70], [10, -35, 30, -34, 50, -44, 54, -60], 3, 1.6);
    dot(p, 22, -58, 7, p.brass, 2.2);
  } else {
    // Pointed forester's hat with a long pheasant feather.
    const c = P('M-50 -42 C-46 -78 -22 -100 22 -94 C18 -80 30 -60 38 -44 C12 -54 -22 -54 -50 -42Z');
    shape(p, c, p.brass, 2.6);
    within(p, c, () => flow(p, ink, [-46, -46, -40, -76, -20, -94, 18, -92], [10, -50, 6, -64, 10, -80, 18, -90], 6, 1.9));
    const brim = P('M-60 -30 C-52 -56 -18 -62 6 -56 C26 -54 46 -46 58 -34 C36 -36 10 -46 -14 -44 C-34 -42 -46 -34 -60 -30Z');
    shape(p, brim, ink, 2.6);
    flow(p, paper, [-52, -36, -34, -52, -10, -54, 8, -52], [0, -50, 18, -48, 34, -42, 48, -37], 2, 1.7);
    plume(p, [-14, -56, -52, -78, -76, -90, -104, -96], 9, p.pale, ink, 2);
    dot(p, -14, -56, 5.5, p.red, 2);
  }
}

function jack(p: Pen, suit: number): void {
  const { ink, paper } = p;
  const hair = suit === 0 || suit === 3 ? ink : suit === 1 ? p.brass : p.pale;
  const line = suit === 0 || suit === 3 ? paper : ink;
  const dir = suit === 1 ? -1 : 1;
  jackBody(p, suit);
  const s = 0.94;
  at(p, 146, 106, 0, s * dir, s, () => {
    bobBack(p, hair, line, suit === 0);
    neck(p, false);
  });
  jackCollar(p, suit);
  at(p, 146, 106, 0, s * dir, s, () => {
    if (suit === 0) {
      profile(p, false);
      // Pencil moustache.
      cut(p, ink, 2.8, [[29, 20.5, 22, 21, 16, 24, 10, 21]]);
    } else {
      face(p, { gaze: suit === 1 ? -0.7 : 0.8, lid: suit === 2 ? 1.2 : 1, mouth: suit === 3 ? 'wry' : 'smirk', patch: suit === 3 });
      if (suit === 2) cut(p, ink, 2.6, [[13, 23.5, 7, 23.5, 1, 27, -6, 22], [15, 23.5, 20, 24, 25, 27, 31, 21]]);
      if (suit === 3) {
        // Stubble goatee.
        shape(p, P('M7 41 C10 39 16 39 18 41 C19 48 16 58 12 61 C8 57 5 48 7 41Z'), ink, 1);
      }
    }
    if (suit === 0) at(p, 11, 0, -0.03, 1, 1, () => bobFront(p, hair, line));
    else bobFront(p, hair, line);
    cap(p, suit);
  });
  const sl: readonly [Pattern, string, string] =
    suit === 0 ? ['stripe', ink, paper] : suit === 1 ? ['stripe', p.red, ink] : suit === 2 ? ['stripe', ink, p.red] : ['stripe', paper, ink];
  // The spare, up his sleeve.
  if (suit === 0) cardBack(p, 280, 208, 0.42, 32, 46, p.red);
  if (suit === 0) {
    pinch(p, 240, 184, -0.04, 1.08, () => cardBack(p, -14, -55, -0.16, 48, 70, p.red), false);
  } else if (suit === 1) {
    grip(p, 240, 184, -0.04, 1.08, () => {
      for (let i = 0; i < 4; i++) {
        const a = -0.72 + i * 0.44;
        cardBack(p, Math.sin(a) * 52, 20 - Math.cos(a) * 62, a, 42, 62, i % 2 === 0 ? ink : p.red);
      }
    }, false);
  } else if (suit === 2) {
    pinch(p, 246, 184, 0, 1.08, () => coin(p, -12, -42, 21, 1, 0), false);
    coin(p, 262, 88, 14, 0.62, 0.5);
    coin(p, 236, 52, 14, 0.36, -0.5);
    coin(p, 270, 26, 13, 0.85, 0.2);
  } else {
    grip(p, 246, 186, 0.04, 1.08, () => dagger(p));
  }
  forearm(p, sl[0], sl[1], sl[2], suit === 0 || suit === 2 ? 'lace' : 'band', 20);
}

/** Diagonal sash over the seam; symmetric under a half turn. */
function sash(p: Pen, rank: number, suit: number): void {
  const base = rank === 10 ? p.red : rank === 11 ? p.ink : suit % 2 === 0 ? p.red : p.ink;
  p.g.save();
  p.g.translate(W / 2, H / 2);
  p.g.rotate(Math.atan(SLOPE));
  const bar = (h: number, fill: string): void => {
    p.g.fillStyle = fill;
    p.g.fillRect(-190, -h, 380, h * 2);
  };
  bar(17.5, p.ink);
  bar(15, p.brass);
  bar(12, p.ink);
  bar(10.4, base);
  for (let i = -8; i <= 8; i++) {
    const x = i * 21;
    if (rank === 9) {
      shape(p, P(`M${x - 7} 0 L${x} -7 L${x + 7} 0 L${x} 7Z`), p.pale, 0);
      dot(p, x, 0, 2, base);
      dot(p, x + 10.5, 0, 1.8, p.pale);
    } else if (rank === 10) {
      dot(p, x, 0, 5.8, p.pale, 1.4);
      dot(p, x + 10.5, 0, 2.6, p.brass, 1);
    } else {
      shape(p, P(`M${x - 8.5} -5 L${x + 8.5} -5 L${x + 8.5} 5 L${x - 8.5} 5Z`), suit % 2 === 0 ? p.red : p.brass, 0);
      dot(p, x, 0, 2.8, p.pale);
    }
  }
  p.g.restore();
}

type Scratch = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;
let scratch: Scratch | null = null;

/** Transparent work sheet for one half-figure, kept between calls. */
function workSheet(w: number, h: number): CanvasRenderingContext2D | null {
  if (!scratch) {
    if (typeof document !== 'undefined') scratch = document.createElement('canvas').getContext('2d');
    else if (typeof OffscreenCanvas !== 'undefined') scratch = new OffscreenCanvas(1, 1).getContext('2d');
  }
  if (!scratch) return null;
  // Assigning the size also clears the sheet and resets its state.
  scratch.canvas.width = w;
  scratch.canvas.height = h;
  return scratch as CanvasRenderingContext2D;
}

/** The upper half-figure, clipped along the seam. Expects 300 x 520 space. */
function halfFigure(p: Pen, rank: number, suit: number, mirror: boolean): void {
  const g = p.g;
  g.save();
  g.lineJoin = 'round';
  g.lineCap = 'round';
  if (mirror) {
    g.translate(W, 0);
    g.scale(-1, 1);
  }
  g.beginPath();
  g.moveTo(0, -1);
  g.lineTo(W, -1);
  g.lineTo(W, H / 2 + (SLOPE * W) / 2);
  g.lineTo(0, H / 2 - (SLOPE * W) / 2);
  g.closePath();
  g.clip();
  if (rank === 11) king(p, suit);
  else if (rank === 10) queen(p, suit);
  else jack(p, suit);
  g.restore();
}

export function drawCourt(
  g: CanvasRenderingContext2D, rank: 9 | 10 | 11, suit: number,
  x: number, y: number, w: number, h: number,
  ink: string, accent: string, paper: string,
): void {
  const p: Pen = {
    g, ink, red: accent, paper,
    brass: mix('#b48a3c', paper, 0.12),
    pale: mix(paper, '#fff8e6', 0.42),
  };
  const s = ((Math.trunc(suit) % 4) + 4) % 4;
  // Red queens and jacks, and the king of hearts, are printed the other way round.
  const mirror = s === 1 || (s === 2 && rank !== 11);
  // Draw at the resolution the caller's transform will show it at.
  const m = g.getTransform();
  const pw = Math.max(1, Math.ceil(w * Math.hypot(m.a, m.b)));
  const ph = Math.max(1, Math.ceil(h * Math.hypot(m.c, m.d)));
  const cover = 0.57;
  const sheet = workSheet(pw, Math.ceil(ph * cover));
  if (sheet) {
    sheet.scale(pw / W, ph / H);
    halfFigure({ ...p, g: sheet }, rank, s, mirror);
  }

  g.save();
  g.beginPath();
  g.rect(x, y, w, h);
  g.clip();
  g.translate(x, y);
  g.scale(w / W, h / H);
  g.globalAlpha = 1;
  g.globalCompositeOperation = 'source-over';
  g.shadowColor = 'transparent';
  g.setLineDash([]);
  g.lineJoin = 'round';
  g.lineCap = 'round';
  for (let half = 0; half < 2; half++) {
    g.save();
    if (half === 1) {
      g.translate(W, H);
      g.rotate(Math.PI);
    }
    if (sheet) g.drawImage(sheet.canvas, 0, 0, W, (sheet.canvas.height / ph) * H);
    else halfFigure(p, rank, s, mirror);
    g.restore();
  }
  if (mirror) {
    g.translate(W, 0);
    g.scale(-1, 1);
  }
  sash(p, rank, s);
  g.strokeStyle = ink;
  g.lineWidth = 2.6;
  g.strokeRect(1.3, 1.3, W - 2.6, H - 2.6);
  g.restore();
}
