/**
 * Original vintage playing cards for the Chaos Casino poker table, drawn with Canvas 2D.
 * Everything (ranks, suits, ornaments, ageing) is vector paths and seeded noise: no fonts, no images, no Math.random.
 */
import { Card, isRedSuit, rankOf, suitOf } from './poker-types';
import { drawCourt } from './court-art';

export const CARD_ASPECT = 88 / 63;

type G = CanvasRenderingContext2D;

const W = 512;
const H = 715;
const CORNER = 24;
const TAU = Math.PI * 2;

const INK = '#15100d';
const RED = '#8e1212';
const BRASS = '#9a7433';
const PAPER = '#eadcbd';

/* Layout. The index column is left of the frame, so pips and courts can never touch it. */
const INDEX_CX = 73;
const INDEX_W = 112;
const RANK_TOP = 25;
const RANK_H = 136;
const INDEX_SUIT_H = 104;
const INDEX_SUIT_CY = 225;
interface Box { readonly x: number; readonly y: number; readonly w: number; readonly h: number }
const FRAME: Box = { x: 139, y: 52, w: W - 278, h: H - 104 };
/** Courts are drawn for a 300 x 520 box; a shorter, slightly wider frame keeps their faces from being stretched. */
const COURT_FRAME: Box = { x: 135, y: 117, w: W - 270, h: H - 234 };

/* ---------------------------------------------------------------------- */
/*  Small helpers                                                          */
/* ---------------------------------------------------------------------- */

function rng(seed: number): () => number {
  let a = (seed * 2654435761) >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function makeCanvas(w: number, h: number): [HTMLCanvasElement, G] {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const g = c.getContext('2d');
  if (!g) throw new Error('Canvas 2D is not available');
  return [c, g];
}

/** Runs the same drawing twice, the second time turned 180 degrees about the card centre. */
function twice(g: G, draw: () => void): void {
  draw();
  g.save();
  g.translate(W, H);
  g.rotate(Math.PI);
  draw();
  g.restore();
}

function polyline(g: G, n: number, at: (t: number) => [number, number]): void {
  for (let i = 0; i <= n; i++) {
    const [x, y] = at(i / n);
    if (i === 0) g.moveTo(x, y);
    else g.lineTo(x, y);
  }
}

/* ---------------------------------------------------------------------- */
/*  Suits                                                                  */
/* ---------------------------------------------------------------------- */

/** Adds a suit (0 spade, 1 heart, 2 diamond, 3 club) of total height `size`, centred on cx, cy, to a new path. */
export function suitPath(g: CanvasRenderingContext2D, suit: number, cx: number, cy: number, size: number): void {
  const X = (v: number): number => cx + v * size;
  const Y = (v: number): number => cy + v * size;
  const c = (a: number, b: number, d: number, e: number, x: number, y: number): void =>
    g.bezierCurveTo(X(a), Y(b), X(d), Y(e), X(x), Y(y));
  g.beginPath();
  if (suit === 1) {
    g.moveTo(X(0), Y(0.5));
    c(-0.07, 0.34, -0.5, 0.1, -0.5, -0.2);
    c(-0.5, -0.39, -0.38, -0.5, -0.25, -0.5);
    c(-0.12, -0.5, -0.03, -0.41, 0, -0.27);
    c(0.03, -0.41, 0.12, -0.5, 0.25, -0.5);
    c(0.38, -0.5, 0.5, -0.39, 0.5, -0.2);
    c(0.5, 0.1, 0.07, 0.34, 0, 0.5);
    g.closePath();
  } else if (suit === 2) {
    g.moveTo(X(0), Y(-0.5));
    c(0.08, -0.31, 0.24, -0.12, 0.38, 0);
    c(0.24, 0.12, 0.08, 0.31, 0, 0.5);
    c(-0.08, 0.31, -0.24, 0.12, -0.38, 0);
    c(-0.24, -0.12, -0.08, -0.31, 0, -0.5);
    g.closePath();
  } else if (suit === 0) {
    g.moveTo(X(0), Y(-0.5));
    c(0.07, -0.32, 0.47, -0.12, 0.47, 0.14);
    c(0.47, 0.29, 0.36, 0.36, 0.26, 0.36);
    c(0.16, 0.36, 0.09, 0.31, 0.05, 0.24);
    c(0.06, 0.37, 0.11, 0.45, 0.21, 0.5);
    g.lineTo(X(-0.21), Y(0.5));
    c(-0.11, 0.45, -0.06, 0.37, -0.05, 0.24);
    c(-0.09, 0.31, -0.16, 0.36, -0.26, 0.36);
    c(-0.36, 0.36, -0.47, 0.29, -0.47, 0.14);
    c(-0.47, -0.12, -0.07, -0.32, 0, -0.5);
    g.closePath();
  } else {
    const r = 0.232;
    const lobes: readonly (readonly [number, number])[] = [[0, -0.268], [-0.262, 0.105], [0.262, 0.105]];
    for (const [lx, ly] of lobes) {
      g.moveTo(X(lx + r), Y(ly));
      g.arc(X(lx), Y(ly), r * size, 0, TAU);
      g.closePath();
    }
    // the waist that joins the lobes, and the flared foot (both clockwise, like the lobes)
    g.moveTo(X(-0.075), Y(-0.1));
    g.lineTo(X(0.075), Y(-0.1));
    c(0.07, -0.02, 0.1, 0.02, 0.17, 0.02);
    g.lineTo(X(0.17), Y(0.17));
    c(0.1, 0.17, 0.05, 0.19, 0.05, 0.23);
    c(0.06, 0.37, 0.11, 0.45, 0.21, 0.5);
    g.lineTo(X(-0.21), Y(0.5));
    c(-0.11, 0.45, -0.06, 0.37, -0.05, 0.23);
    c(-0.05, 0.19, -0.1, 0.17, -0.17, 0.17);
    g.lineTo(X(-0.17), Y(0.02));
    c(-0.1, 0.02, -0.07, -0.02, -0.075, -0.1);
    g.closePath();
  }
}

function fillSuit(g: G, suit: number, cx: number, cy: number, size: number, turned = false): void {
  g.save();
  g.translate(cx, cy);
  if (turned) g.rotate(Math.PI);
  suitPath(g, suit, 0, 0, size);
  g.fill();
  g.restore();
}

/* ---------------------------------------------------------------------- */
/*  Rank glyphs: a fat slab-serif drawn for this deck, 100 units tall      */
/* ---------------------------------------------------------------------- */

interface Glyph { w: number; d: readonly string[] }

const SIX =
  'M71 22C71 8 59 0 42 0C16 0 0 20 0 52C0 82 14 100 38 100C62 100 76 87 76 67C76 48 64 36 48 36C38 36 31 40 27 46C27 24 31 11 42 11C45 11 47 12 49 13C45 15 43 19 43 23C43 30 49 35 57 35C65 35 71 30 71 22Z' +
  'M26 66C26 53 30 47 38 47C46 47 50 54 50 67C50 82 46 89 38 89C30 89 26 81 26 66Z';

const GLYPHS: readonly Glyph[] = [
  { w: 76, d: ['M3 30C3 12 18 0 38 0C60 0 74 11 74 29C74 45 62 53 46 62C36 68 28 73 25 78C34 74 44 78 52 80C60 82 65 79 66 70H76C76 90 70 100 58 100C46 100 38 92 26 92C18 92 14 95 12 100H0C0 78 14 66 30 54C42 45 48 39 48 28C48 17 43 11 35 11C29 11 25 13 24 15C29 17 32 21 32 27C32 35 26 40 18 40C9 40 3 36 3 30Z'] },
  { w: 75, d: ['M3 26C4 10 18 0 37 0C58 0 70 10 70 25C70 37 62 45 51 48C65 51 75 59 75 73C75 90 59 100 36 100C15 100 1 90 1 75C1 66 7 60 15 60C23 60 29 65 29 73C29 79 26 83 22 85C25 88 30 89 34 89C43 89 47 83 47 72C47 59 41 54 26 54V43C39 43 44 37 44 26C44 16 40 11 33 11C29 11 26 12 24 14C28 16 31 20 31 26C31 33 25 38 17 38C9 38 3 33 3 26Z'] },
  { w: 78, d: ['M38 0H62V62H78V75H62V88H72V100H28V88H38V75H0V62ZM38 62V24L14 62Z'] },
  { w: 74, d: ['M9 0H66C66 14 60 20 48 20H19L18 40C23 36 30 34 38 34C60 34 74 46 74 66C74 88 58 100 35 100C14 100 1 90 1 76C1 67 7 61 15 61C23 61 29 66 29 74C29 79 26 83 22 85C25 88 29 89 33 89C42 89 46 82 46 67C46 52 42 45 33 45C26 45 21 48 18 53H7Z'] },
  { w: 76, d: [SIX] },
  { w: 73, d: ['M0 36V0H10V5C18 0 26 0 34 3C46 7 54 6 60 0H72C74 22 64 36 56 50C49 63 47 78 47 100H17C17 76 26 58 40 44C48 36 54 30 57 24C48 28 40 27 30 24C20 21 13 25 10 36Z'] },
  { w: 76, d: ['M38 0C58 0 72 10 72 25C72 36 64 43 54 47C67 52 76 60 76 73C76 90 60 100 38 100C15 100 0 90 0 73C0 60 9 52 22 48C12 43 4 36 4 25C4 10 18 0 38 0ZM38 11C30 11 27 17 27 25C27 34 31 40 40 43C46 40 49 34 49 25C49 17 46 11 38 11ZM35 54C28 57 25 63 25 72C25 83 29 89 38 89C47 89 51 83 51 73C51 63 45 58 35 54Z'] },
  { w: 76, d: ['@' + SIX] },
  { w: 100, d: ['M0 24C9 22 15 13 16 0H31V88H40V100H0V88H8V33H0Z', 'M72 0C91 0 100 18 100 50C100 82 91 100 72 100C53 100 44 82 44 50C44 18 53 0 72 0ZM72 11C64 11 61.5 21 61.5 50C61.5 79 64 89 72 89C80 89 82.5 79 82.5 50C82.5 21 80 11 72 11Z'] },
  { w: 70, d: ['M22 0H70V12H61V68C61 90 48 100 30 100C12 100 0 90 0 76C0 66 7 60 15 60C24 60 30 66 30 74C30 80 27 83 24 85C26 88 28 89 30 89C35 89 36 84 36 74V12H22Z'] },
  { w: 84, d: ['M40 0C65 0 80 18 80 47C80 76 65 94 40 94C15 94 0 76 0 47C0 18 15 0 40 0ZM40 11C29 11 26 22 26 47C26 72 29 83 40 83C51 83 54 72 54 47C54 22 51 11 40 11Z', 'M32 70C46 62 58 70 63 82C66 90 72 90 75 81L84 84C83 99 73 108 61 105C48 102 46 84 34 83Z'] },
  { w: 88, d: ['M0 0H42V12H34V42L57 12H50V0H85V12H76L54 39L79 88H88V100H48V88H53L39 57L34 63V88H42V100H0V88H9V12H0Z'] },
  { w: 88, d: ['M33 0H56L80 88H88V100H46V88H54L51 75H26L22 88H31V100H0V88H8ZM29 63H48L39.5 27Z'] },
];

const glyphCache = new Map<number, Path2D[]>();

function glyphPaths(rank: number): Path2D[] {
  let p = glyphCache.get(rank);
  if (!p) {
    p = GLYPHS[rank].d.map((d) => {
      if (!d.startsWith('@')) return new Path2D(d);
      const turned = new Path2D(); // the nine is the six turned over
      turned.addPath(new Path2D(d.slice(1)), new DOMMatrix([-1, 0, 0, -1, 76, 100]));
      return turned;
    });
    glyphCache.set(rank, p);
  }
  return p;
}

function drawIndex(g: G, rank: number, suit: number, ink: string): void {
  const glyph = GLYPHS[rank];
  const sy = RANK_H / 100;
  const sx = Math.min(1.42, INDEX_W / glyph.w);
  g.save();
  g.translate(INDEX_CX - (glyph.w * sx) / 2, RANK_TOP);
  g.scale(sx, sy);
  g.fillStyle = ink;
  g.strokeStyle = ink;
  g.lineWidth = 1.4;
  g.lineJoin = 'round';
  for (const p of glyphPaths(rank)) {
    g.fill(p, 'evenodd');
    g.stroke(p);
  }
  g.restore();
  g.fillStyle = ink;
  fillSuit(g, suit, INDEX_CX, INDEX_SUIT_CY, INDEX_SUIT_H);
}

/* ---------------------------------------------------------------------- */
/*  Frame, pips, aces                                                      */
/* ---------------------------------------------------------------------- */

function drawFrame(g: G, ink: string, { x, y, w, h }: Box): void {
  g.strokeStyle = ink;
  g.globalAlpha = 0.88;
  g.lineWidth = 3.4;
  g.strokeRect(x, y, w, h);
  g.globalAlpha = 0.6;
  g.lineWidth = 1.2;
  // the inner hairline steps back round a small bead in every corner
  const i = 7;
  const s = 13;
  const l = x + i;
  const r = x + w - i;
  const t = y + i;
  const b = y + h - i;
  g.beginPath();
  g.moveTo(l + s, t);
  g.lineTo(r - s, t);
  g.arc(r, t, s, Math.PI, Math.PI / 2, true);
  g.lineTo(r, b - s);
  g.arc(r, b, s, -Math.PI / 2, Math.PI, true);
  g.lineTo(l + s, b);
  g.arc(l, b, s, 0, -Math.PI / 2, true);
  g.lineTo(l, t + s);
  g.arc(l, t, s, Math.PI / 2, 0, true);
  g.stroke();
  g.fillStyle = ink;
  g.beginPath();
  for (const [cx, cy] of [[l, t], [r, t], [r, b], [l, b]] as const) {
    g.moveTo(cx + 5, cy);
    g.arc(cx + (cx === l ? 2 : -2), cy + (cy === t ? 2 : -2), 3.2, 0, TAU);
  }
  g.fill();
  g.globalAlpha = 1;
}

/** Pip positions: column -1/0/1, row -1..1 (lower half is printed upside down, as on real cards). */
const T = 1 / 3;
const PIPS: readonly (readonly (readonly [number, number])[])[] = [
  [[0, -1], [0, 1]],
  [[0, -1], [0, 0], [0, 1]],
  [[-1, -1], [1, -1], [-1, 1], [1, 1]],
  [[-1, -1], [1, -1], [0, 0], [-1, 1], [1, 1]],
  [[-1, -1], [1, -1], [-1, 0], [1, 0], [-1, 1], [1, 1]],
  [[-1, -1], [1, -1], [0, -0.5], [-1, 0], [1, 0], [-1, 1], [1, 1]],
  [[-1, -1], [1, -1], [0, -0.5], [-1, 0], [1, 0], [0, 0.5], [-1, 1], [1, 1]],
  [[-1, -1], [1, -1], [-1, -T], [1, -T], [0, 0], [-1, T], [1, T], [-1, 1], [1, 1]],
  [[-1, -1], [1, -1], [0, -2 * T], [-1, -T], [1, -T], [-1, T], [1, T], [0, 2 * T], [-1, 1], [1, 1]],
];

function drawPips(g: G, rank: number, suit: number, ink: string): void {
  g.fillStyle = ink;
  const size = rank <= 1 ? 98 : rank <= 4 ? 82 : rank <= 6 ? 77 : rank === 7 ? 69 : 72;
  const reach = rank <= 1 ? 196 : rank <= 4 ? 200 : rank === 7 ? 225 : 216;
  for (const [c, r] of PIPS[rank]) fillSuit(g, suit, W / 2 + c * 60, H / 2 + r * reach, size, r > 0.01);
}

/** One tapering scroll: a spiral drawn as a filled ribbon. */
function scroll(g: G, x: number, y: number, r: number, turns: number, start: number, dir: number, fat: number): void {
  const n = 40;
  const spine = (t: number, off: number): [number, number] => {
    const rad = r * (1 - t) ** 1.25 + 1.5 + off;
    const a = start + dir * turns * TAU * t;
    return [x + Math.cos(a) * rad, y + Math.sin(a) * rad];
  };
  const thick = (t: number): number => fat * Math.sin(Math.PI * Math.min(1, t * 0.9 + 0.06)) + 0.6;
  g.beginPath();
  polyline(g, n, (t) => spine(t, thick(t) / 2));
  for (let i = n; i >= 0; i--) {
    const [px, py] = spine(i / n, -thick(i / n) / 2);
    g.lineTo(px, py);
  }
  g.closePath();
  g.fill();
  const [ex, ey] = spine(1, 0);
  g.beginPath();
  g.arc(ex, ey, fat * 0.75, 0, TAU);
  g.fill();
}

function leaf(g: G, x: number, y: number, len: number, angle: number, fat = 0.3): void {
  g.save();
  g.translate(x, y);
  g.rotate(angle);
  g.beginPath();
  g.moveTo(0, 0);
  g.quadraticCurveTo(len * 0.45, -len * fat, len, 0);
  g.quadraticCurveTo(len * 0.45, len * fat, 0, 0);
  g.fill();
  g.restore();
}

/** Mirror-symmetric spray of scrollwork, centred on x, growing towards -y. */
function spray(g: G, x: number, y: number, s: number): void {
  g.save();
  g.translate(x, y);
  g.scale(s, s);
  for (const m of [1, -1]) {
    g.save();
    g.scale(m, 1);
    scroll(g, 27, -9, 19, 1.35, Math.PI * 0.75, 1, 5);
    scroll(g, 62, 3, 14, 1.3, Math.PI * 1.1, 1, 4);
    leaf(g, 12, -22, 25, -1.15);
    leaf(g, 45, -20, 21, -0.55);
    leaf(g, 72, -9, 19, -0.2);
    leaf(g, 8, 6, 24, 0.35, 0.22);
    g.restore();
  }
  leaf(g, 0, -14, 40, -Math.PI / 2, 0.26);
  g.beginPath();
  g.arc(0, -4, 5, 0, TAU);
  g.fill();
  g.restore();
}

function die(g: G, x: number, y: number, s: number, angle: number, face: string, dots: string): void {
  g.save();
  g.translate(x, y);
  g.rotate(angle);
  g.beginPath();
  g.roundRect(-s / 2, -s / 2, s, s, s * 0.17);
  g.fillStyle = face;
  g.fill();
  g.lineWidth = s * 0.06;
  g.strokeStyle = dots;
  g.stroke();
  g.fillStyle = dots;
  g.beginPath();
  for (const [dx, dy] of [[-1, -1], [1, -1], [0, 0], [-1, 1], [1, 1]] as const) {
    g.moveTo(dx * s * 0.25 + s * 0.1, dy * s * 0.25);
    g.arc(dx * s * 0.25, dy * s * 0.25, s * 0.1, 0, TAU);
  }
  g.fill();
  g.restore();
}

function crown(g: G, x: number, y: number, s: number): void {
  g.save();
  g.translate(x, y);
  g.scale(s, s);
  g.beginPath();
  g.moveTo(-0.42, 0.3);
  g.lineTo(-0.52, -0.22);
  g.quadraticCurveTo(-0.34, -0.02, -0.24, -0.08);
  g.quadraticCurveTo(-0.1, -0.16, 0, -0.42);
  g.quadraticCurveTo(0.1, -0.16, 0.24, -0.08);
  g.quadraticCurveTo(0.34, -0.02, 0.52, -0.22);
  g.lineTo(0.42, 0.3);
  g.quadraticCurveTo(0, 0.2, -0.42, 0.3);
  g.closePath();
  for (const [px, py, r] of [[-0.54, -0.3, 0.09], [0, -0.5, 0.11], [0.54, -0.3, 0.09]] as const) {
    g.moveTo(px + r, py);
    g.arc(px, py, r, 0, TAU);
  }
  g.fill();
  g.restore();
}

/** The little engraved device in the heart of each ace. */
function aceDevice(g: G, suit: number, ink: string): void {
  g.fillStyle = PAPER;
  g.strokeStyle = PAPER;
  g.lineWidth = 3;
  if (suit === 0) {
    // crown over a die
    crown(g, 0, -20, 46);
    die(g, 0, 26, 40, Math.PI / 4, PAPER, ink);
  } else if (suit === 1) {
    // keyhole in a burst of rays
    for (let i = 0; i < 20; i++) {
      const a = (i / 20) * TAU;
      leaf(g, Math.cos(a) * 27, -22 + Math.sin(a) * 27, i % 2 ? 11 : 20, a, 0.16);
    }
    g.beginPath();
    g.arc(0, -22, 22, 0, TAU);
    g.fill();
    g.fillStyle = ink;
    g.beginPath();
    g.arc(0, -28, 7.5, 0, TAU);
    g.moveTo(0, -30);
    g.lineTo(8, -8);
    g.lineTo(-8, -8);
    g.fill();
  } else if (suit === 2) {
    // eight-pointed star
    for (let i = 0; i < 8; i++) leaf(g, 0, 0, i % 2 ? 27 : 52 - (i % 4) * 7, (i * TAU) / 8 - Math.PI / 2, 0.17);
    g.fillStyle = ink;
    g.beginPath();
    g.arc(0, 0, 7, 0, TAU);
    g.fill();
    g.fillStyle = PAPER;
    g.beginPath();
    g.arc(0, 0, 3.4, 0, TAU);
    g.fill();
  } else {
    // horseshoe
    g.lineWidth = 12;
    g.beginPath();
    g.moveTo(-16, 32);
    g.bezierCurveTo(-34, -2, -24, -24, 0, -24);
    g.bezierCurveTo(24, -24, 34, -2, 16, 32);
    g.stroke();
    g.fillStyle = ink;
    for (const [x, y] of [[-21, 18], [-24, 0], [-14, -17], [14, -17], [24, 0], [21, 18]] as const) {
      g.beginPath();
      g.arc(x, y, 2.3, 0, TAU);
      g.fill();
    }
  }
}

function drawAce(g: G, suit: number, ink: string): void {
  const size = suit === 2 ? 270 : suit === 1 ? 200 : suit === 3 ? 204 : 218;
  g.save();
  g.translate(W / 2, H / 2);
  g.fillStyle = ink;
  suitPath(g, suit, 0, 0, size);
  g.fill();
  // engraved inner outline: the same shape, printed smaller and knocked out
  if (suit !== 3) {
    g.strokeStyle = PAPER;
    g.lineWidth = 2.6;
    suitPath(g, suit, 0, suit === 0 ? 3 : suit === 1 ? -4 : 0, size * 0.84);
    if (suit !== 0) g.stroke();
    else {
      g.save();
      g.beginPath();
      g.rect(-size, -size, size * 2, size * 1.19);
      g.clip();
      suitPath(g, 0, 0, 3, size * 0.84);
      g.stroke();
      g.restore();
    }
  } else {
    g.strokeStyle = PAPER;
    g.lineWidth = 2.6;
    for (const [lx, ly, a] of [[0, -0.268, -Math.PI / 2], [-0.262, 0.105, Math.PI * 0.86], [0.262, 0.105, Math.PI * 0.14]] as const) {
      g.beginPath();
      g.arc(lx * size, ly * size, size * 0.193, a - 1.75, a + 1.75);
      g.stroke();
    }
  }
  if (suit === 3) g.translate(0, 3);
  else if (suit === 0) g.translate(0, 14);
  aceDevice(g, suit, ink);
  g.restore();
  twice(g, () => {
    g.fillStyle = ink;
    spray(g, W / 2, 158, 1.02);
    g.globalAlpha = 0.75;
    g.fillRect(W / 2 - 78, 180, 156, 1.6);
    g.globalAlpha = 1;
  });
}

/* ---------------------------------------------------------------------- */
/*  Paper and ageing                                                       */
/* ---------------------------------------------------------------------- */

const SHEET_W = W + 160;
const SHEET_H = H + 160;

let paperSheet: HTMLCanvasElement | undefined;
let wearSheet: HTMLCanvasElement | undefined;
let edgeSheet: HTMLCanvasElement | undefined;

/** Smooth value noise on a coarse grid, bilinear with smoothstep. */
function noiseGrid(seed: number, cell: number): (x: number, y: number) => number {
  const r = rng(seed);
  const n = Math.ceil(Math.max(SHEET_W, SHEET_H) / cell) + 2;
  const v = new Float32Array(n * n);
  for (let i = 0; i < v.length; i++) v[i] = r() - 0.5;
  return (x, y) => {
    const fx = x / cell;
    const fy = y / cell;
    const ix = fx | 0;
    const iy = fy | 0;
    let u = fx - ix;
    let w = fy - iy;
    u = u * u * (3 - 2 * u);
    w = w * w * (3 - 2 * w);
    const k = iy * n + ix;
    return (v[k] * (1 - u) + v[k + 1] * u) * (1 - w) + (v[k + n] * (1 - u) + v[k + n + 1] * u) * w;
  };
}

/** Aged stock, larger than a card so that every card can take a different cut of it. Made once. */
function paper(): HTMLCanvasElement {
  if (paperSheet) return paperSheet;
  const [c, g] = makeCanvas(SHEET_W, SHEET_H);
  const img = g.createImageData(SHEET_W, SHEET_H);
  const d = img.data;
  const big = noiseGrid(11, 150);
  const mid = noiseGrid(12, 38);
  const small = noiseGrid(13, 7);
  const r = rng(14);
  for (let y = 0, i = 0; y < SHEET_H; y++) {
    for (let x = 0; x < SHEET_W; x++, i += 4) {
      const tone = big(x, y) * 20 + mid(x, y) * 11 + small(x, y) * 6 + (r() - 0.5) * 8;
      const warm = mid(y % SHEET_W, x) * 9;
      d[i] = 234 + tone * 0.8;
      d[i + 1] = 220 + tone - warm * 0.3;
      d[i + 2] = 188 + tone * 1.25 - warm;
      d[i + 3] = 255;
    }
  }
  g.putImageData(img, 0, 0);
  // fibres
  g.lineWidth = 0.8;
  for (let i = 0; i < 850; i++) {
    const x = r() * SHEET_W;
    const y = r() * SHEET_H;
    const a = r() * TAU;
    const l = 5 + r() * 16;
    g.strokeStyle = r() < 0.55 ? 'rgba(98,66,30,0.16)' : 'rgba(255,248,226,0.34)';
    g.beginPath();
    g.moveTo(x, y);
    g.quadraticCurveTo(x + Math.cos(a) * l * 0.5 + r() * 5, y + Math.sin(a) * l * 0.5 + r() * 5, x + Math.cos(a) * l, y + Math.sin(a) * l);
    g.stroke();
  }
  // foxing
  for (let i = 0; i < 80; i++) {
    g.fillStyle = `rgba(112,70,28,${0.1 + r() * 0.16})`;
    g.beginPath();
    g.arc(r() * SHEET_W, r() * SHEET_H, 0.6 + r() * 1.7, 0, TAU);
    g.fill();
  }
  paperSheet = c;
  return c;
}

/** Transparent sheet of paper-coloured specks and rubs; laid over the print it reads as worn ink. */
function wear(): HTMLCanvasElement {
  if (wearSheet) return wearSheet;
  const [c, g] = makeCanvas(SHEET_W, SHEET_H);
  const r = rng(29);
  g.fillStyle = PAPER;
  for (let i = 0; i < 5200; i++) {
    g.globalAlpha = 0.12 + r() * 0.4;
    const s = 0.5 + r() * r() * 2;
    g.fillRect(r() * SHEET_W, r() * SHEET_H, s, s * (0.6 + r()));
  }
  g.strokeStyle = PAPER;
  for (let i = 0; i < 130; i++) {
    const x = r() * SHEET_W;
    const y = r() * SHEET_H;
    const a = r() * TAU;
    const l = 12 + r() * 60;
    g.globalAlpha = 0.12 + r() * 0.25;
    g.lineWidth = 0.4 + r() * 0.8;
    g.beginPath();
    g.moveTo(x, y);
    g.lineTo(x + Math.cos(a) * l, y + Math.sin(a) * l);
    g.stroke();
  }
  wearSheet = c;
  return c;
}

/** Grime that gathers along the edges and corners of a handled card. */
function edges(): HTMLCanvasElement {
  if (edgeSheet) return edgeSheet;
  const [c, g] = makeCanvas(W, H);
  for (let i = 0; i < 16; i++) {
    g.strokeStyle = `rgba(88,54,22,${0.006 + 0.0022 * i})`;
    g.lineWidth = 2 * (34 - i * 2.05);
    g.beginPath();
    g.roundRect(0, 0, W, H, CORNER);
    g.stroke();
  }
  g.strokeStyle = 'rgba(62,38,18,0.5)';
  g.lineWidth = 3.4;
  g.beginPath();
  g.roundRect(0, 0, W, H, CORNER);
  g.stroke();
  for (const [x, y] of [[0, 0], [W, 0], [0, H], [W, H]] as const) {
    const q = g.createRadialGradient(x, y, 4, x, y, 92);
    q.addColorStop(0, 'rgba(84,52,24,0.2)');
    q.addColorStop(1, 'rgba(84,52,24,0)');
    g.fillStyle = q;
    g.fillRect(x - 92, y - 92, 184, 184);
  }
  edgeSheet = c;
  return c;
}

function layPaper(g: G, r: () => number): void {
  g.save();
  g.translate(W / 2, H / 2);
  g.scale(r() < 0.5 ? -1 : 1, r() < 0.5 ? -1 : 1);
  g.drawImage(paper(), -W / 2 - r() * 160, -H / 2 - r() * 160);
  g.restore();
}

function stains(g: G, r: () => number): void {
  const n = 2 + Math.floor(r() * 3);
  for (let i = 0; i < n; i++) {
    const x = r() * W;
    const y = r() * H;
    const rad = 50 + r() * 120;
    const a = 0.05 + r() * 0.09;
    const q = g.createRadialGradient(x, y, rad * 0.1, x, y, rad);
    q.addColorStop(0, `rgba(122,78,32,${a})`);
    q.addColorStop(0.72, `rgba(122,78,32,${a * 0.75})`);
    q.addColorStop(1, 'rgba(122,78,32,0)');
    g.fillStyle = q;
    g.fillRect(x - rad, y - rad, rad * 2, rad * 2);
  }
  if (r() < 0.3) {
    // part of the ring left by a glass, broken and faint
    const x = r() * W;
    const y = r() < 0.5 ? H * r() * 0.2 : H * (1 - r() * 0.2);
    const rad = 105 + r() * 40;
    let a = r() * TAU;
    for (let k = 0; k < 5; k++) {
      const len = 0.35 + r() * 0.8;
      g.strokeStyle = `rgba(104,58,24,${0.07 + r() * 0.08})`;
      g.lineWidth = 2 + r() * 5;
      g.beginPath();
      g.arc(x, y, rad + r() * 2, a, a + len);
      g.stroke();
      a += len + r() * 0.3;
    }
  }
}

function crease(g: G, r: () => number, light: string): void {
  let x: number;
  let y: number;
  let ex: number;
  let ey: number;
  if (r() < 0.75) {
    // dog-eared corner: only the two corners without an index
    const right = r() < 0.5;
    const s = 46 + r() * 60;
    const k = 0.7 + r() * 0.7;
    x = right ? W - s : 0;
    y = right ? 0 : H - s * k;
    ex = right ? W : s;
    ey = right ? s * k : H;
  } else {
    y = H * (0.42 + r() * 0.16);
    ey = y + (r() - 0.5) * 60;
    x = r() < 0.5 ? 0 : W;
    ex = x === 0 ? 90 + r() * 170 : W - 90 - r() * 170;
  }
  const mx = (x + ex) / 2 + (r() - 0.5) * 9;
  const my = (y + ey) / 2 + (r() - 0.5) * 9;
  for (const [o, style, lw] of [[0, 'rgba(72,44,20,0.34)', 1.3], [1.4, light, 1.1]] as const) {
    g.strokeStyle = style;
    g.lineWidth = lw;
    g.beginPath();
    g.moveTo(x + o, y + o);
    g.quadraticCurveTo(mx + o, my + o, ex + o, ey + o);
    g.stroke();
  }
}

/** Cuts the sheet to a rounded card with a barely uneven edge and a few nicks. */
function trim(g: G, r: () => number): void {
  g.globalCompositeOperation = 'destination-in';
  g.fillStyle = '#000';
  g.beginPath();
  g.roundRect(0.5, 0.5, W - 1, H - 1, CORNER);
  g.fill();
  g.globalCompositeOperation = 'destination-out';
  const nicks = 9 + Math.floor(r() * 8);
  for (let i = 0; i < nicks; i++) {
    const side = Math.floor(r() * 4);
    const along = 0.06 + r() * 0.88;
    const deep = 1 + r() * r() * 3.6;
    const wide = 3 + r() * 9;
    const x = side === 0 ? 0 : side === 1 ? W : along * W;
    const y = side === 2 ? 0 : side === 3 ? H : along * H;
    // a shallow, ragged bite
    g.beginPath();
    for (let j = 0; j <= 6; j++) {
      const u = (j / 3 - 1) * wide;
      const v = j === 0 || j === 6 ? -2 : deep * (0.35 + 0.65 * r());
      const px = side === 0 ? v : side === 1 ? W - v : x + u;
      const py = side === 2 ? v : side === 3 ? H - v : y + u;
      if (j === 0) g.moveTo(px, py);
      else g.lineTo(px, py);
    }
    g.closePath();
    g.fill();
  }
  g.globalCompositeOperation = 'source-over';
}

function overlayWear(g: G, r: () => number, alpha: number, x: number, y: number, w: number, h: number): void {
  g.globalAlpha = alpha;
  g.drawImage(wear(), r() * (SHEET_W - w), r() * (SHEET_H - h), w, h, x, y, w, h);
  g.globalAlpha = 1;
}

/* ---------------------------------------------------------------------- */
/*  Public drawing                                                         */
/* ---------------------------------------------------------------------- */

export function drawCardFace(card: Card): HTMLCanvasElement {
  const [canvas, g] = makeCanvas(W, H);
  const r = rng(card + 101);
  const rank = rankOf(card);
  const suit = suitOf(card);
  const ink = isRedSuit(card) ? RED : INK;

  layPaper(g, r);
  stains(g, r);

  const box = rank >= 9 && rank <= 11 ? COURT_FRAME : FRAME;
  drawFrame(g, ink, box);
  if (rank === 12) drawAce(g, suit, ink);
  else if (rank >= 9) {
    const m = 9;
    drawCourt(g, rank as 9 | 10 | 11, suit, box.x + m, box.y + m, box.w - 2 * m, box.h - 2 * m, INK, isRedSuit(card) ? RED : BRASS, PAPER);
  } else drawPips(g, rank, suit, ink);

  // the big picture may be rubbed; the indices get a lighter touch, printed after it
  overlayWear(g, r, 0.8, box.x - 2, box.y - 2, box.w + 4, box.h + 4);
  twice(g, () => drawIndex(g, rank, suit, ink));
  overlayWear(g, r, 0.35, 10, 20, 126, 264);
  overlayWear(g, r, 0.35, W - 136, H - 284, 126, 264);

  crease(g, r, 'rgba(255,250,232,0.5)');
  if (r() < 0.4) crease(g, r, 'rgba(255,250,232,0.4)');
  g.drawImage(edges(), 0, 0);
  trim(g, r);
  return canvas;
}

/* ---------------------------------------------------------------------- */
/*  Back                                                                   */
/* ---------------------------------------------------------------------- */

const CREAM_LINE = '#e6d3a8';
const BACK_BRASS = '#c0944a';
const BACK_RED = '#641012';
const BACK_DEEP = '#3d090b';

/** Closed guilloche ring: `strands` phase-shifted waves round an ellipse. `lobes` must be even for half-turn symmetry. */
function guilloche(g: G, rx: number, ry: number, amp: number, lobes: number, strands: number): void {
  g.beginPath();
  for (let s = 0; s < strands; s++) {
    const ph = (s / strands) * TAU;
    polyline(g, lobes * 14, (t) => {
      const a = t * TAU;
      const k = amp * Math.sin(lobes * a + ph);
      return [Math.cos(a) * (rx + k), Math.sin(a) * (ry + k)];
    });
  }
  g.stroke();
}

export function drawCardBack(): HTMLCanvasElement {
  const [canvas, g] = makeCanvas(W, H);
  const r = rng(977);
  layPaper(g, r);
  stains(g, r);

  // printed panel
  const m = 27;
  g.fillStyle = BACK_RED;
  g.beginPath();
  g.roundRect(m, m, W - 2 * m, H - 2 * m, 11);
  g.fill();

  g.save();
  g.translate(W / 2, H / 2);
  const hw = W / 2 - m;
  const hh = H / 2 - m;

  // border: woven waves between rules
  const b0 = 9;
  const b1 = 43;
  const mid = (b0 + b1) / 2;
  g.lineWidth = 1.5;
  g.strokeStyle = CREAM_LINE;
  g.globalAlpha = 0.85;
  const wave = (len: number, periods: number, at: (u: number, v: number) => [number, number]): void => {
    for (let s = 0; s < 4; s++) {
      polyline(g, periods * 14, (t) => at((t - 0.5) * 2 * len, 12.5 * Math.sin(t * periods * TAU + (s * TAU) / 4)));
    }
  };
  const lx = hw - b1 - 2;
  const ly = hh - b1 - 2;
  g.beginPath();
  for (const s of [1, -1]) {
    wave(lx, 8, (u, v) => [u * s, (-hh + mid + v) * s]);
    wave(ly, 13, (u, v) => [(-hw + mid + v) * s, u * s]);
  }
  g.stroke();
  g.globalAlpha = 1;
  for (const [o, lw, col] of [[b0 - 3, 3.2, CREAM_LINE], [b1, 2.6, CREAM_LINE], [b1 + 6, 1.4, BACK_BRASS]] as const) {
    g.strokeStyle = col;
    g.lineWidth = lw;
    g.strokeRect(-hw + o, -hh + o, 2 * (hw - o), 2 * (hh - o));
  }
  // corner blocks
  for (const sx of [1, -1]) {
    for (const sy of [1, -1]) {
      const cx = sx * (hw - mid);
      const cy = sy * (hh - mid);
      g.fillStyle = BACK_DEEP;
      g.fillRect(cx - 17, cy - 17, 34, 34);
      g.strokeStyle = CREAM_LINE;
      g.lineWidth = 2;
      g.strokeRect(cx - 17, cy - 17, 34, 34);
      g.fillStyle = BACK_BRASS;
      suitPath(g, 2, cx, cy, 27);
      g.fill();
    }
  }

  // field: a chain net of mirrored waves with a seed in every link
  const fx = hw - b1 - 7;
  const fy = hh - b1 - 7;
  g.save();
  g.beginPath();
  g.rect(-fx, -fy, 2 * fx, 2 * fy);
  g.clip();
  const step = 34;
  const k = TAU / 68;
  for (const [amp, lw, a] of [[17, 1.9, 0.8], [11, 1, 0.55], [5, 0.9, 0.4]] as const) {
    g.strokeStyle = CREAM_LINE;
    g.lineWidth = lw;
    g.globalAlpha = a;
    g.beginPath();
    for (let c = -6; c <= 6; c++) {
      const sgn = c % 2 === 0 ? 1 : -1;
      polyline(g, 130, (t) => {
        const y = (t - 0.5) * 2 * fy;
        return [c * step + sgn * amp * Math.cos(k * y), y];
      });
    }
    g.stroke();
  }
  g.globalAlpha = 0.95;
  g.fillStyle = BACK_BRASS;
  for (let c = -6; c <= 6; c++) {
    for (let j = -9; j <= 9; j++) {
      // links are widest half-way between two strands that bow apart
      if ((Math.abs(c) + Math.abs(j)) % 2 === 0) continue;
      suitPath(g, 2, (c + 0.5) * step, j * 34, 13);
      if (c < 6) g.fill();
    }
  }
  g.globalAlpha = 1;
  g.restore();

  // medallion
  const rx = 138;
  const ry = 196;
  g.fillStyle = BACK_DEEP;
  g.beginPath();
  g.ellipse(0, 0, rx + 17, ry + 17, 0, 0, TAU);
  g.fill();
  g.strokeStyle = CREAM_LINE;
  g.lineWidth = 3;
  g.stroke();
  g.lineWidth = 1.3;
  g.globalAlpha = 0.9;
  guilloche(g, rx, ry, 11, 36, 4);
  g.globalAlpha = 1;
  g.strokeStyle = BACK_BRASS;
  g.lineWidth = 2;
  for (const o of [-16, -21]) {
    g.beginPath();
    g.ellipse(0, 0, rx + o, ry + o, 0, 0, TAU);
    g.stroke();
  }
  g.restore();

  // double-ended emblem: crowned spades foot to foot, scrollwork, a pair of dice across the middle
  twice(g, () => {
    g.save();
    g.translate(W / 2, H / 2);
    g.fillStyle = CREAM_LINE;
    suitPath(g, 0, 0, -86, 124);
    g.fill();
    g.save();
    g.beginPath();
    g.rect(-70, -160, 140, 100);
    g.clip();
    g.strokeStyle = BACK_DEEP;
    g.lineWidth = 2.2;
    suitPath(g, 0, 0, -84, 100);
    g.stroke();
    g.restore();
    g.fillStyle = BACK_BRASS;
    crown(g, 0, -153, 30);
    g.fillStyle = CREAM_LINE;
    for (const s of [1, -1]) {
      g.save();
      g.scale(s, 1);
      // a vine climbing the side of the oval: big scroll, small scroll, leaves on the stem
      g.strokeStyle = CREAM_LINE;
      g.lineWidth = 2.6;
      g.beginPath();
      g.moveTo(103, 0);
      g.bezierCurveTo(108, -44, 98, -92, 60, -130);
      g.stroke();
      scroll(g, 82, -43, 17, 1.4, 0, -1, 5);
      scroll(g, 77, -89, 12, 1.3, 0.2, -1, 4);
      leaf(g, 104, -14, 24, -2.45, 0.28);
      leaf(g, 101, -62, 21, -2.6, 0.28);
      leaf(g, 76, -114, 24, -2.95, 0.28);
      leaf(g, 60, -130, 22, -2.4, 0.3);
      g.restore();
    }
    g.fillStyle = BACK_BRASS;
    suitPath(g, 2, 86, 0, 20);
    g.fill();
    g.restore();
  });
  twice(g, () => die(g, W / 2 - 33, H / 2, 48, 0.42, CREAM_LINE, BACK_DEEP));

  overlayWear(g, r, 0.75, 0, 0, W, H);
  crease(g, r, 'rgba(240,222,184,0.4)');
  g.drawImage(edges(), 0, 0);
  trim(g, r);
  return canvas;
}
