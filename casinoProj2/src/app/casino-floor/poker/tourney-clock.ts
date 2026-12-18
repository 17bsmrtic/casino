import * as THREE from 'three';
import { BLIND_LEVELS, BLIND_LEVEL_MS, ENTRY_FEE, PRIZES, type BlindLevel, type PokerSnapshot, type TournamentState } from './poker-types';

/**
 * The tournament clock of the poker room: a dark board with amber / red seven-segment LED digits that shows the blind level, the
 * blinds, the next blinds and the time left in the level (the diegetic version of the HUD's blind display).
 *
 *   FREEZE-OUT          5 LEFT          1ST 700   2ND 300
 *   LEVEL       BLINDS                  NEXT LEVEL
 *    04         25 / 50                  01:12
 *   NEXT 40 / 80                         [status]
 *
 * One canvas texture, repainted only when something it shows has changed (about once per second for the countdown, a few times a
 * second while the "BLINDS UP" flash runs). No per-frame allocation: update() only compares a handful of numbers.
 * The countdown follows `levelEndsAt` (wall clock, Date.now()) or the frozen `remainingMs` while the clock is paused.
 */

const W = 1024;
const H = 448;
/** Board size in metres (the plane); the frame adds a little around it. */
export const CLOCK_W = 2.1;
export const CLOCK_H = (CLOCK_W * H) / W;

const AMBER = '#ffb52e';
const AMBER_DIM = '#b97d1c';
const AMBER_OFF = 'rgba(255,170,40,0.085)';
const RED = '#ff4030';
const RED_OFF = 'rgba(255,60,40,0.09)';
const FLASH_S = 2.8;

/** Segments a b c d e f g of each digit. */
const DIGITS: Readonly<Record<string, string>> = {
  '0': 'abcdef',
  '1': 'bc',
  '2': 'abdeg',
  '3': 'abcdg',
  '4': 'bcfg',
  '5': 'acdfg',
  '6': 'acdefg',
  '7': 'abc',
  '8': 'abcdefg',
  '9': 'abcdfg',
  '-': 'g',
};

function bar(g: CanvasRenderingContext2D, x0: number, y0: number, x1: number, y1: number, t: number): void {
  // a pointed bar along the centre line (x0, y0) .. (x1, y1), thickness t
  const dx = x1 - x0;
  const dy = y1 - y0;
  const len = Math.hypot(dx, dy) || 1;
  const ux = dx / len;
  const uy = dy / len;
  const nx = -uy * (t / 2);
  const ny = ux * (t / 2);
  const ex = ux * (t / 2);
  const ey = uy * (t / 2);
  g.beginPath();
  g.moveTo(x0, y0);
  g.lineTo(x0 + ex + nx, y0 + ey + ny);
  g.lineTo(x1 - ex + nx, y1 - ey + ny);
  g.lineTo(x1, y1);
  g.lineTo(x1 - ex - nx, y1 - ey - ny);
  g.lineTo(x0 + ex - nx, y0 + ey - ny);
  g.closePath();
  g.fill();
}

/** One segment of a digit cell (x, y = top-left, w x h cell). */
function segment(g: CanvasRenderingContext2D, name: string, x: number, y: number, w: number, h: number, t: number): void {
  const i = t * 0.62;
  const top = y + t / 2;
  const mid = y + h / 2;
  const bot = y + h - t / 2;
  const left = x + t / 2;
  const right = x + w - t / 2;
  switch (name) {
    case 'a':
      bar(g, left + i, top, right - i, top, t);
      break;
    case 'd':
      bar(g, left + i, bot, right - i, bot, t);
      break;
    case 'g':
      bar(g, left + i, mid, right - i, mid, t);
      break;
    case 'b':
      bar(g, right, top + i, right, mid - t * 0.3, t);
      break;
    case 'c':
      bar(g, right, mid + t * 0.3, right, bot - i, t);
      break;
    case 'e':
      bar(g, left, mid + t * 0.3, left, bot - i, t);
      break;
    default:
      bar(g, left, top + i, left, mid - t * 0.3, t); // f
  }
}

/** Width of a string in LED characters of height h. */
function ledWidth(text: string, h: number): number {
  let w = 0;
  for (let i = 0; i < text.length; i++) w += ledAdvance(text[i], h);
  return w - h * 0.12;
}

function ledAdvance(ch: string, h: number): number {
  if (ch === ':') return h * 0.3;
  if (ch === '/') return h * 0.46;
  if (ch === ' ') return h * 0.3;
  return h * 0.5 + h * 0.12;
}

/**
 * Draws seven-segment text. `x` is the left edge, the right edge or the centre depending on `align`; digits that are off glow
 * faintly (the ghost 8) so the board reads like a real LED display. Shrinks to `maxW` when the text is too wide.
 */
function led(
  g: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  h0: number,
  maxW: number,
  align: 'left' | 'right' | 'center',
  on: string,
  off: string,
  glow: number,
): void {
  let h = h0;
  const w0 = ledWidth(text, h);
  if (w0 > maxW) h = (h0 * maxW) / w0;
  const w = ledWidth(text, h);
  let cx = align === 'left' ? x : align === 'right' ? x - w : x - w / 2;
  const t = h * 0.13;
  const cw = h * 0.5;
  const yy = y + (h0 - h) / 2;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === ':') {
      g.fillStyle = on;
      g.shadowColor = on;
      g.shadowBlur = glow * h * 0.14;
      for (const f of [0.3, 0.7]) g.fillRect(cx + h * 0.09, yy + h * f - t * 0.5, t, t);
      g.shadowBlur = 0;
    } else if (ch === '/') {
      g.strokeStyle = on;
      g.lineWidth = t * 0.75;
      g.lineCap = 'round';
      g.shadowColor = on;
      g.shadowBlur = glow * h * 0.14;
      g.beginPath();
      g.moveTo(cx + h * 0.04, yy + h - t);
      g.lineTo(cx + h * 0.4, yy + t);
      g.stroke();
      g.shadowBlur = 0;
    } else if (ch !== ' ') {
      g.fillStyle = off;
      for (const s of 'abcdefg') segment(g, s, cx, yy, cw, h, t);
      const lit = DIGITS[ch] ?? '';
      if (lit) {
        g.fillStyle = on;
        g.shadowColor = on;
        g.shadowBlur = glow * h * 0.14;
        for (const s of lit) segment(g, s, cx, yy, cw, h, t);
        g.shadowBlur = 0;
      }
    }
    cx += ledAdvance(ch, h);
  }
}

const pad2 = (n: number): string => (n < 10 ? '0' + n : String(n));

export class TourneyClock {
  /** Hang this on the wall: the board faces +z, its centre is the group's origin. */
  readonly group = new THREE.Group();
  private readonly g: CanvasRenderingContext2D;
  private readonly tex: THREE.CanvasTexture;
  private readonly mat: THREE.MeshBasicMaterial;
  private readonly geoms: THREE.BufferGeometry[] = [];
  private readonly mats: THREE.Material[] = [];

  private tour: TournamentState | null = null;
  private phase: PokerSnapshot['phase'] = 'away';
  private flashT = 0;
  private flashLevel = 0;
  private seenLevel = 0;

  // what the canvas shows right now (compared every frame, no allocation)
  private shownLevel = -1;
  private shownSec = -2;
  private shownMode = -1;
  private shownFlash = -1;
  private shownLeft = -1;
  private shownRed = -1;

  constructor(maxAnisotropy = 4) {
    const canvas = document.createElement('canvas');
    canvas.width = W;
    canvas.height = H;
    const g = canvas.getContext('2d');
    if (!g) throw new Error('2D canvas context unavailable');
    this.g = g;
    this.tex = new THREE.CanvasTexture(canvas);
    this.tex.colorSpace = THREE.SRGBColorSpace;
    this.tex.anisotropy = Math.max(1, maxAnisotropy);
    this.mat = new THREE.MeshBasicMaterial({ map: this.tex, toneMapped: false, fog: false });

    const face = new THREE.Mesh(new THREE.PlaneGeometry(CLOCK_W, CLOCK_H), this.mat);
    this.geoms.push(face.geometry);
    face.position.z = 0.045;
    this.group.add(face);

    // a dark box behind the glass and a brass bezel round it
    const backMat = new THREE.MeshStandardMaterial({ color: '#0d0c0b', roughness: 0.6, metalness: 0.2 });
    const brass = new THREE.MeshStandardMaterial({ color: '#d2a94f', roughness: 0.3, metalness: 0.85 });
    this.mats.push(backMat, brass);
    const back = new THREE.Mesh(new THREE.BoxGeometry(CLOCK_W + 0.12, CLOCK_H + 0.12, 0.08), backMat);
    this.geoms.push(back.geometry);
    this.group.add(back);
    const bz = 0.05;
    const t = 0.05;
    const mk = (w: number, h: number, x: number, y: number): void => {
      const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, 0.07), brass);
      m.position.set(x, y, bz);
      this.geoms.push(m.geometry);
      this.group.add(m);
    };
    mk(CLOCK_W + 0.12 + t, t, 0, (CLOCK_H + 0.12) / 2);
    mk(CLOCK_W + 0.12 + t, t, 0, -(CLOCK_H + 0.12) / 2);
    mk(t, CLOCK_H + 0.12 + t, -(CLOCK_W + 0.12) / 2, 0);
    mk(t, CLOCK_H + 0.12 + t, (CLOCK_W + 0.12) / 2, 0);

    this.paint(0);
  }

  /** Latest game state: the tournament block of the snapshot (null / phase 'away' = nobody is playing: the board shows the entry fee). */
  apply(s: PokerSnapshot | null): void {
    if (!s || s.phase === 'away') {
      this.tour = null;
      this.phase = 'away';
      this.seenLevel = 0;
      return;
    }
    this.tour = s.tournament;
    this.phase = s.phase;
  }

  /** Event `blinds`: a blind level starts. Level 1 is the start of the tournament (no flash), every later one lights the board up. */
  onBlinds(level: BlindLevel): void {
    if (this.seenLevel > 0 && level.level > this.seenLevel) {
      this.flashT = FLASH_S;
      this.flashLevel = level.level;
    }
    this.seenLevel = level.level;
  }

  /** Back to the quiet board (the table was reset). */
  reset(): void {
    this.tour = null;
    this.phase = 'away';
    this.flashT = 0;
    this.seenLevel = 0;
  }

  /** Call every frame. */
  update(dt: number): void {
    if (this.flashT > 0) this.flashT = Math.max(0, this.flashT - dt);
    const t = this.tour;
    let sec = -1;
    let red = 0;
    if (t) {
      const last = t.next === null;
      if (!last) {
        const ms = t.paused || t.levelEndsAt === null ? t.remainingMs : Math.max(0, t.levelEndsAt - Date.now());
        sec = Math.ceil(ms / 1000);
        if (!t.paused && sec <= 15) red = 1;
      }
    }
    const mode = this.modeCode();
    const flash = this.flashT > 0 ? Math.floor(this.flashT * 6) + 1 : 0;
    const left = t ? t.playersLeft : -1;
    const level = t ? t.level : 0;
    if (level === this.shownLevel && sec === this.shownSec && mode === this.shownMode && flash === this.shownFlash && left === this.shownLeft && red === this.shownRed) return;
    this.shownLevel = level;
    this.shownSec = sec;
    this.shownMode = mode;
    this.shownFlash = flash;
    this.shownLeft = left;
    this.shownRed = red;
    this.paint(flash);
  }

  dispose(): void {
    this.group.removeFromParent();
    this.tex.dispose();
    this.mat.dispose();
    for (const m of this.mats) m.dispose();
    for (const geo of this.geoms) geo.dispose();
  }

  /** 0 idle board, 1 running, 2 paused, 3 finished, 4 last level running. */
  private modeCode(): number {
    const t = this.tour;
    if (!t) return 0;
    if (this.phase === 'finished') return 3;
    if (t.paused) return 2;
    return t.next === null ? 4 : 1;
  }

  private paint(flash: number): void {
    const g = this.g;
    const t = this.tour;
    const mode = this.modeCode();
    const lit = flash > 0 && flash % 2 === 0; // blinks about three times a second
    const glow = flash > 0 ? 1.8 : 1;

    // the glass: near black with a little vertical sheen
    const bg = g.createLinearGradient(0, 0, 0, H);
    bg.addColorStop(0, '#171310');
    bg.addColorStop(0.5, '#0c0a08');
    bg.addColorStop(1, '#050403');
    g.fillStyle = bg;
    g.fillRect(0, 0, W, H);
    g.strokeStyle = flash > 0 ? (lit ? '#ffe9a8' : '#ff9a2a') : 'rgba(210,169,79,0.55)';
    g.lineWidth = flash > 0 ? 10 : 4;
    g.strokeRect(10, 10, W - 20, H - 20);

    g.textBaseline = 'middle';
    const label = (text: string, x: number, y: number, size: number, color = AMBER_DIM, align: CanvasTextAlign = 'left'): void => {
      g.font = `700 ${size}px "Arial Black", "Helvetica Neue", Arial, sans-serif`;
      g.fillStyle = color;
      g.textAlign = align;
      g.fillText(text, x, y);
    };

    // top strip
    label("FREEZE-OUT", 44, 46, 30);
    const prizes = t ? t.prizes : PRIZES;
    label(`1ST ${prizes[0] ?? 0}    2ND ${prizes[1] ?? 0}`, W - 44, 46, 30, AMBER_DIM, 'right');
    if (t && this.phase !== 'finished') label(`${t.playersLeft} LEFT`, W / 2, 46, 30, AMBER, 'center');
    g.fillStyle = 'rgba(210,169,79,0.35)';
    g.fillRect(40, 78, W - 80, 3);

    // three panels: level, blinds, countdown
    label('LEVEL', 44, 112, 26);
    label('BLINDS', 262, 112, 26);
    label(mode === 4 ? 'FINAL LEVEL' : mode === 2 ? 'CLOCK STOPPED' : 'NEXT LEVEL IN', W - 44, 112, 26, AMBER_DIM, 'right');
    g.fillStyle = 'rgba(210,169,79,0.25)';
    g.fillRect(240, 96, 3, 190);
    g.fillRect(646, 96, 3, 190);

    // nobody playing: the board shows how the tournament will start
    const first = BLIND_LEVELS[0];
    const levelTxt = pad2(t ? t.level : first.level);
    const blindsTxt = t ? `${t.small}/${t.big}` : `${first.small}/${first.big}`;
    led(g, levelTxt, 138, 140, 138, 180, 'center', AMBER, AMBER_OFF, glow);
    led(g, blindsTxt, 444, 140, 138, 348, 'center', AMBER, AMBER_OFF, glow);

    let clockTxt = t ? '--:--' : `${pad2(Math.floor(BLIND_LEVEL_MS / 60000))}:${pad2(Math.floor(BLIND_LEVEL_MS / 1000) % 60)}`;
    let clockRed = false;
    if (t && t.next !== null) {
      const ms = t.paused || t.levelEndsAt === null ? t.remainingMs : Math.max(0, t.levelEndsAt - Date.now());
      const sec = Math.ceil(ms / 1000);
      clockTxt = `${pad2(Math.floor(sec / 60))}:${pad2(sec % 60)}`;
      clockRed = !t.paused && sec <= 15;
    }
    led(g, clockTxt, W - 56, 140, 138, 296, 'right', clockRed ? RED : AMBER, clockRed ? RED_OFF : AMBER_OFF, glow);

    // bottom row: the next blinds and the status
    g.fillStyle = 'rgba(210,169,79,0.25)';
    g.fillRect(40, 306, W - 80, 3);
    label('NEXT', 44, 366, 30);
    const nextLevel = t ? t.next : null;
    const second = nextLevel ?? (t ? null : BLIND_LEVELS[1]);
    const nextTxt = second ? `${second.small}/${second.big}` : '--/--';
    led(g, nextTxt, 150, 336, 62, 300, 'left', AMBER, AMBER_OFF, glow);

    let status: string;
    let statusColor = AMBER_DIM;
    if (flash > 0) {
      status = `BLINDS UP! LEVEL ${this.flashLevel}`;
      statusColor = lit ? '#fff1c4' : '#ff8a1e';
    } else if (!t) {
      status = `ENTRY ${ENTRY_FEE}`;
    } else if (mode === 3) {
      status = 'TOURNAMENT OVER';
      statusColor = AMBER;
    } else if (mode === 2) {
      status = 'PLAY GOES ON SOON';
    } else if (mode === 4) {
      status = 'LAST LEVEL: ALL IN';
      statusColor = RED;
    } else {
      status = 'TOP 2 PAID';
    }
    label(status, W - 44, 366, 32, statusColor, 'right');
    if (!t) label('SIT DOWN TO PLAY', W / 2, 410, 24, AMBER_DIM, 'center');

    this.tex.needsUpdate = true;
  }
}
