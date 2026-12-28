/**
 * Timed Texas Hold'em game loop, FREEZE-OUT TOURNAMENT edition. Drives HandEngine, the five injected AIs and the human through PokerEvents.
 * Plain TypeScript: no Angular / Three imports.
 *
 * Rules implemented here (see CONTRACT.md): everybody starts with STARTING_STACK, no rebuys / reloads, a blind clock (BLIND_LEVEL_MS
 * per level, frozen while nobody plays), eliminations with places, the Tilt Monster's shots (shot victims are looted, desperation shot
 * when he busts with 3+ players in, no shots heads-up), standUp = quit.
 */
import {
  ActionRecord, BLIND_LEVELS, BLIND_LEVEL_MS, BlindLevel, Card, EliminationKind, IPokerGame, KILL_MS, KILL_TIMELINE, PRIZES, PRIZE_POOL, Phase,
  PlayerAction, PokerAI, PokerEvents, PokerSnapshot, ENTRANTS, ENTRY_FEE, SEAT_NAME, SEAT_ORDER, STARTING_STACK, SeatId, SeatState, XRayState,
  ReadState, ReadStrength, SWAGGER_CAUGHT, SWAGGER_MAX, SWAGGER_WIN, suitOf,
  ShowdownResult, StandingRow, TILT_SEAT, TournamentContext, TournamentResult, TournamentState, blindLevelOf, cardName, prizeFor, rankOf,
} from './poker-types';
import { HandEngine, HandResults } from './poker-engine';
import { categoryOf, evaluate, preflopPercentile } from './poker-eval';
import { TILT, TiltMeter } from './poker-tilt';

export type AISeatId = Exclude<SeatId, 'player'>;

/** Optional hooks of the Tilt Monster's AI (agent B's `TiltAware` plus `setBerserk`). Called through a local cast so this file does not depend on it. */
type TiltHooks = Partial<{ setTilt(level: number): void; setBerserk(on: boolean): void }>;

export interface PokerOptions {
  /** Base AI "thinking" time; each wait is thinkMs +-10% (never below 0). */
  thinkMs: number;
  /** Pause after dealing before betting starts. */
  dealMs: number;
  /** Pause between streets (also between run-out streets). */
  streetMs: number;
  /** Pause showing the result of a hand. */
  showdownMs: number;
  /** Pause between a hand (or a kill) and the next deal. */
  nextHandMs: number;
  /** Pause after a hand in which somebody was eliminated (the bust-out reaction plays) before the next deal / the kill / the end screen. */
  eliminationMs: number;
  /** Length of a blind level in game time. */
  levelMs: number;
  /** Clock of the blind timer (injectable so tests can run with a fake clock). Must advance together with `schedule`. */
  now: () => number;
  rng: () => number;
  schedule: (fn: () => void, ms: number) => unknown;
  cancel: (handle: unknown) => void;
  /* ---- test hooks (undefined in production) ---- */
  /** Starting stacks per seat (default STARTING_STACK each). The tests use it to build scenarios; the total should stay PRIZE_POOL. */
  startStacks?: Partial<Record<SeatId, number>>;
  /** The button of the first hand (default random). */
  firstButton?: SeatId;
  /** Hands a stacked deck to the engine (HandEngine's `deckOverride` format) for the given hand; undefined = shuffle. */
  deck?: (handNumber: number, seats: SeatId[], button: SeatId) => Card[] | undefined;
}

export function defaultOptions(): PokerOptions {
  return {
    thinkMs: 2600, dealMs: 1400, streetMs: 1700, showdownMs: 4000, nextHandMs: 900, eliminationMs: 2200,
    levelMs: BLIND_LEVEL_MS,
    now: () => Date.now(),
    rng: Math.random,
    schedule: (fn, ms) => setTimeout(fn, ms),
    cancel: h => clearTimeout(h as ReturnType<typeof setTimeout>),
  };
}

/** Caption for a speech bubble: "Fold", "Check", "Call 6", "Raise to 12", "Bet 8", "All in 40". */
export function actionText(rec: ActionRecord, wasOpeningBet: boolean): string {
  if (rec.kind === 'fold') return 'Fold';
  if (rec.kind === 'check') return 'Check';
  if (rec.allIn) return `All in ${rec.to}`;
  if (rec.kind === 'call') return `Call ${rec.amount}`;
  if (rec.kind === 'raise') return wasOpeningBet ? `Bet ${rec.to}` : `Raise to ${rec.to}`;
  return rec.kind;
}

/**
 * How many chips each other seat took from `seat`'s hand investment (used for the desperation shot: the victim is the seat that took the
 * most). Rebuilds the pot slices exactly like HandEngine does and splits the chips of `seat` in every slice among the winners of the pot
 * that contains the slice. Meant for a seat that won nothing (ended the hand with 0 chips).
 */
export function chipsTakenFrom(eng: HandEngine, res: HandResults, seat: SeatId): Map<SeatId, number> {
  const taken = new Map<SeatId, number>();
  const views = eng.views();
  const me = views.find(v => v.seat === seat);
  if (!me) return taken;
  const levels = Array.from(new Set(views.map(v => v.total).filter(t => t > 0))).sort((a, b) => a - b);
  let prev = 0;
  let carry = 0;
  for (const lvl of levels) {
    const mine = Math.max(0, Math.min(me.total, lvl) - prev) + carry;
    carry = 0;
    const elig = views.filter(v => !v.folded && v.total >= lvl).map(v => v.seat);
    prev = lvl;
    if (elig.length === 0) { carry = mine; continue; }
    const pot = res.pots.find(p => p.eligible.length === elig.length && p.eligible.every(s => elig.includes(s)));
    if (!pot || pot.winners.length === 0 || mine === 0) continue;
    const share = mine / pot.winners.length;
    for (const w of pot.winners) if (w !== seat) taken.set(w, (taken.get(w) ?? 0) + share);
  }
  if (carry > 0 && res.pots.length) {
    const last = res.pots[res.pots.length - 1];
    for (const w of last.winners) if (w !== seat) taken.set(w, (taken.get(w) ?? 0) + carry / last.winners.length);
  }
  return taken;
}

const withArticle = (name: string): string => {
  const lower = name.charAt(0).toLowerCase() + name.slice(1);
  if (/^(Pair|Flush|Straight|Full house|Royal flush)/.test(name)) return 'a ' + lower;
  return lower; // "Two pair, ...", "Three of a kind, ...", "Four of a kind, ...", "Ace high"
};
const chips = (n: number): string => `${n} chip${n === 1 ? '' : 's'}`;
const ordinal = (n: number): string => {
  const m100 = n % 100;
  if (m100 >= 11 && m100 <= 13) return `${n}th`;
  return `${n}${['th', 'st', 'nd', 'rd'][n % 10 < 4 ? n % 10 : 0]}`;
};

type ArmorState = 'none' | 'ready' | 'broken';

/** The Fox's trick: with a bad starting hand he sometimes steals one of the human's hole cards (at most twice per tournament). */
export const FOX_SWAP_CHANCE = 0.4;
// export const FOX_SWAP_CHANCE = 0.5;
export const FOX_SWAP_MAX = 3;
/** Preflop percentile (0 = best hand, 1 = worst): hands worse than this count as bad. */
export const FOX_BAD_HAND = 0.62;
/** The game waits this long after the swap so the player can see the new card before the betting starts. */
export const FOX_SWAP_MS = 2600;

/** Fast-forward after the human folded: an AI's decision, the pause between streets, the result of the hand (contested / uncontested). */
export const SKIP_THINK_MS = 90;
export const SKIP_STREET_MS = 140;
export const SKIP_RESULT_MS = 1500;
export const SKIP_RESULT_UNCONTESTED_MS = 800;
/** An AI's thinking pause with instant AI turns on (0 = acts on the next tick). */
export const INSTANT_THINK_MS = 0;

interface KillPlan {
  victim: SeatId;
  kind: 'bar' | 'desperation';
}

export class PokerGame implements IPokerGame {
  readonly entryFee = ENTRY_FEE;

  private o: PokerOptions;
  private phase: Phase = 'away';
  private handNumber = 0;
  private engine: HandEngine | null = null;
  private stacks: Record<SeatId, number>;
  private button: SeatId = 'pug';
  private handLive = false; // a hand has been dealt and its result is still on display / in progress
  private thinking: SeatId | null = null;
  private lastAction: Record<SeatId, string> = this.blankActions();
  private revealed = new Set<SeatId>();
  private message = 'Take a seat to play.';
  /** Pending timers. Each remembers when it is due so a pause can stop it and a resume carry on from where it was. */
  private timers = new Map<number, { h: unknown; at: number; left: number; run: () => void }>();
  private timerSeq = 0;
  /** setPaused(true): no timer runs, the blind clock is stopped. */
  private paused = false;
  /** The pause stopped a running blind clock (it restarts on resume). */
  private pausedClock = false;
  private gen = 0;
  private disposed = false;

  /** Eliminated seats (busted or shot). Everybody else is "in". */
  private out = new Set<SeatId>();
  /** Seats shot by the Tilt Monster (a subset of `out`). Cleared by sitDown(); the human is removed when he leaves. */
  private dead = new Set<SeatId>();
  private placeOf: Record<SeatId, number | null> = this.blankPlaces();
  private humanPlace: number | null = null;
  private overFired = false;

  /* blind clock */
  private level = 1;
  private levelEndsAt = 0;
  private frozenRemaining: number;
  private clockRunning = false;
  private clockStarted = false;

  /* the current / last hand */
  private handPlayers: SeatId[] = [];
  private handStart: Record<SeatId, number> = this.blankPlaces() as unknown as Record<SeatId, number>;
  /** Set at the end of a hand in which the monster busted with 3+ players in: the winner of the pot he lost. */
  private desperationVictim: SeatId | null = null;

  private meter = new TiltMeter();
  /** The tilt seat's stack when the current hand started. */
  private tiltStart = 0;
  private killVictim: SeatId | null = null;
  /** The human's body armor: stops one shot per tournament, repaired by the next sitDown(). */
  private armor: ArmorState = 'none';
  /**
   * The Avoidance perk: one AI, drawn at random for each tournament, stays out of every hand the human is in (checks when
   * it is free, otherwise folds). Secret: it is not in the snapshot.
   */
  private avoider: AISeatId | null = null;
  /** X-Ray Glasses (item): worn this tournament, uses left, and whose cards were seen in which hand. */
  private xrayOwned = false;
  private xrayLeft = 0;
  private xrayPeek: { seat: SeatId; hand: number } | null = null;
  /** Bosses are immune to the player's perks: Avoidance never picks them. */
  static readonly BOSSES: readonly AISeatId[] = ['tilt'];
  /** The shot that the armor stopped (the game is frozen for KILL_MS like for a real shot). */
  private blockedPlan: KillPlan | null = null;
  /** How many times the Fox has stolen a card in this tournament. */
  private foxSwaps = 0;
  /** Fast-forward after folding is switched on (setFastForward). */
  private fastForward = true;
  /** The human folded in the current hand. */
  private humanFolded = false;
  /** Instant AI turns are switched on (setInstantAi). */
  private instantAi = false;
  /** Read (the Hustler's action skill): owned this tournament, and what was read this hand. */
  private readOwned = false;
  private readPeek: { hand: number; seat: SeatId; strength: ReadStrength } | null = null;
  /** Swagger (the Hustler): kept this tournament (null = the character has none). */
  private swagger: number | null = null;
  /** The human bet or raised in the current hand (for "caught bluffing"). */
  private humanAggressive = false;
  /** Smooth Bluff (Con Artist skill): the human's bluffs don't fill the Tilt Monster's bar. */
  private smoothBluff = false;
  /** The human's Bluff stat, 0..1: how often an AI that would have stayed in folds to a bluff instead. */
  private bluffStat = 0;
  /** Hot Streak (Con Artist skill): Bluff gained per bluff that works, 0..1 (0 = not learned), the streak, and the most Bluff can reach. */
  private streakStep = 0;
  private streak = 0;
  private bluffCap = 1;
  /** Cold Blooded: chance (0..1) that being caught doesn't end the streak. Overkill: share of the winnings per 100% of Bluff above the cap, e.g. 5 = 5% per 1%. */
  private coldBlooded = 0;
  private overkillStep = 0;
  /** The human's latest bet or raise of this hand was made with a weak hand (weak in the sense of Read). */
  private humanBluffing = false;
  /** Smooth Bluff was already announced in this hand. */
  private smoothTold = false;

  constructor(private events: PokerEvents, private ais: Record<AISeatId, PokerAI>, options?: Partial<PokerOptions>) {
    this.o = { ...defaultOptions(), ...(options ?? {}) };
    this.frozenRemaining = this.o.levelMs;
    this.stacks = this.freshStacks();
    this.meter.onChange = c => { if (!this.disposed) this.events.tilt(c.level, c.delta, c.cause, c.reason); };
  }

  private freshStacks(): Record<SeatId, number> {
    const st = this.o.startStacks ?? {};
    const r = {} as Record<SeatId, number>;
    for (const s of SEAT_ORDER) r[s] = Math.max(0, Math.floor(st[s] ?? STARTING_STACK));
    return r;
  }

  /* ------------------------------ IPokerGame ------------------------------ */

  getSnapshot(): PokerSnapshot { return this.buildSnapshot(); }

  useXray(): SeatId | null {
    const eng = this.engine;
    if (!this.canUseXray() || !eng) return null;
    const seen = this.xrayTargets();
    const seat = seen[Math.min(seen.length - 1, Math.floor(this.o.rng() * seen.length))];
    this.xrayLeft--;
    this.xrayPeek = { seat, hand: this.handNumber };
    this.emitSnapshot();
    return seat;
  }

  /** Opponents still in the hand (not folded) whose cards the glasses could show. */
  private xrayTargets(): SeatId[] {
    const eng = this.engine;
    if (!eng) return [];
    return eng.seats.filter(s => s !== 'player' && !eng.seatView(s).folded);
  }

  private canUseXray(): boolean {
    const eng = this.engine;
    return (
      this.xrayLeft > 0 && !this.paused && this.handLive && eng !== null && !eng.isOver && this.phase === 'betting' && eng.street === 'preflop' &&
      eng.has('player') && !eng.seatView('player').folded && this.xrayTargets().length > 0
    );
  }

  sitDown(options?: { armor?: boolean; avoidance?: boolean; xray?: boolean; read?: boolean; swagger?: boolean; smoothBluff?: boolean; bluff?: number; hotStreak?: number; coldBlooded?: number; overkill?: number; bluffCap?: number }): void {
    if (this.disposed) throw new Error('game disposed');
    if (this.phase !== 'away' && this.phase !== 'finished') throw new Error('already seated');
    // a completely fresh tournament
    this.gen++;
    this.cancelAll();
    this.out.clear();
    this.dead.clear();
    this.placeOf = this.blankPlaces();
    this.humanPlace = null;
    this.overFired = false;
    this.killVictim = null;
    this.blockedPlan = null;
    this.armor = options?.armor ? 'ready' : 'none'; // a new tournament repairs the armor
    this.avoider = null; // drawn below, once we know who is in this tournament
    this.xrayOwned = options?.xray === true; // the glasses recharge for every tournament
    this.xrayLeft = this.xrayOwned ? 1 : 0;
    this.xrayPeek = null;
    this.readOwned = options?.read === true;
    this.readPeek = null;
    this.swagger = options?.swagger ? 0 : null;
    this.smoothBluff = options?.smoothBluff === true;
    this.bluffStat = Math.max(0, Math.min(1, (options?.bluff ?? 0) / 100));
    this.streakStep = Math.max(0, (options?.hotStreak ?? 0) / 100);
    this.coldBlooded = Math.max(0, Math.min(1, (options?.coldBlooded ?? 0) / 100));
    this.overkillStep = Math.max(0, options?.overkill ?? 0);
    this.streak = 0;
    this.bluffCap = Math.max(0, Math.min(1, (options?.bluffCap ?? 100) / 100));
    this.paused = false;
    this.pausedClock = false;
    this.foxSwaps = 0;
    this.desperationVictim = null;
    this.stacks = this.freshStacks();
    // test hook: seats that start with no chips are not in the tournament (they take the worst places)
    let seed = ENTRANTS;
    for (const s of SEAT_ORDER) if (this.stacks[s] <= 0 && s !== 'player') { this.out.add(s); this.placeOf[s] = seed--; }
    if (options?.avoidance) {
      const ais = SEAT_ORDER.filter((s): s is AISeatId => s !== 'player' && !this.out.has(s) && !PokerGame.BOSSES.includes(s));
      this.avoider = ais.length > 0 ? ais[Math.min(ais.length - 1, Math.floor(this.o.rng() * ais.length))] : null;
    }
    this.level = 1;
    this.clockStarted = false;
    this.clockRunning = false;
    this.frozenRemaining = this.o.levelMs;
    const prevLevel = this.meter.level;
    this.meter.reset(TILT.startLevel);
    if (prevLevel !== this.meter.level) this.events.tilt(this.meter.level, this.meter.level - prevLevel, null, 'New game');
    this.handNumber = 0;
    this.handLive = false;
    this.engine = null;
    this.thinking = null;
    this.revealed.clear();
    this.button = this.o.firstButton ?? SEAT_ORDER[Math.min(SEAT_ORDER.length - 1, Math.floor(this.o.rng() * SEAT_ORDER.length))];
    this.startHand();
  }

  playerAct(action: PlayerAction): void {
    if (this.disposed || this.paused || this.phase !== 'betting' || !this.engine || this.engine.toAct !== 'player') return;
    const legal = this.engine.legalActions('player');
    this.act('player', action, legal.isOpeningBet);
    if (this.engine.has('player') && this.engine.seatView('player').folded) this.humanFolded = true;
    this.proceed();
  }

  setInstantAi(on: boolean): void {
    this.instantAi = on;
  }

  setFastForward(on: boolean): void {
    if (this.fastForward === on) return;
    this.fastForward = on;
    if (!this.disposed && this.phase !== 'away') this.emitSnapshot();
  }

  /** The rest of this hand plays out at speed: the human folded and fast-forward is on. */
  private skipping(): boolean {
    // only the betting and the result: a shot (phase 'shooting') and eliminations keep their normal pace
    return this.fastForward && this.humanFolded && this.handLive && (this.phase === 'betting' || this.phase === 'showdown');
  }

  /** Leaving the table = quitting the tournament. Always returns 0 (no prize, nothing is paid back). */
  standUp(): number {
    if (this.disposed) return 0;
    if (this.phase === 'away') return 0;
    // the human is being shot: the sequence plays out and playerKilled() follows on time
    if (this.killVictim === 'player') return 0;
    this.gen++;
    this.cancelAll();
    this.paused = false;
    this.pausedClock = false;
    this.resetToAway();
    this.emitSnapshot();
    return 0;
  }

  dispose(): void {
    this.disposed = true;
    this.gen++;
    this.cancelAll();
  }

  /* ------------------------------ timers ------------------------------ */

  private later(ms: number, fn: () => void): void {
    const g = this.gen;
    const id = ++this.timerSeq;
    const t = {
      h: null as unknown,
      at: 0,
      left: Math.max(0, ms),
      run: () => {
        this.timers.delete(id);
        if (g !== this.gen || this.disposed) return;
        fn();
      },
    };
    this.timers.set(id, t);
    if (!this.paused) this.arm(t);
  }
  private arm(t: { h: unknown; at: number; left: number; run: () => void }): void {
    t.at = this.o.now() + t.left;
    t.h = this.o.schedule(t.run, t.left);
  }
  private cancelAll(): void {
    for (const t of this.timers.values()) if (t.h !== null) this.o.cancel(t.h);
    this.timers.clear();
  }

  setPaused(on: boolean): void {
    if (this.disposed || on === this.paused) return;
    this.paused = on;
    if (on) {
      const now = this.o.now();
      for (const t of this.timers.values()) {
        if (t.h === null) continue;
        this.o.cancel(t.h);
        t.h = null;
        t.left = Math.max(0, t.at - now);
      }
      if (this.clockRunning) {
        this.freezeClock();
        this.pausedClock = true;
      }
    } else {
      for (const t of this.timers.values()) if (t.h === null) this.arm(t);
      if (this.pausedClock) {
        this.pausedClock = false;
        this.resumeClock();
      }
    }
    if (this.phase !== 'away') this.emitSnapshot();
  }
  private thinkDelay(): number {
    const j = 1 + (this.o.rng() * 2 - 1) * 0.1;
    // the jitter draw happens either way, so the AI's random choices do not depend on the fast-forward switch
    if (this.instantAi) return INSTANT_THINK_MS;
    return this.skipping() ? SKIP_THINK_MS : Math.max(0, this.o.thinkMs * j);
  }

  /* ------------------------------ blind clock ------------------------------ */

  private get lastLevel(): boolean { return this.level >= BLIND_LEVELS.length; }

  /** Stops the clock (kill sequence, end of the tournament, nobody at the table). Keeps the (possibly negative) remainder. */
  private freezeClock(): void {
    if (!this.clockRunning) return;
    this.frozenRemaining = this.levelEndsAt - this.o.now();
    this.clockRunning = false;
  }
  private resumeClock(): void {
    if (this.clockRunning || !this.clockStarted) return;
    this.levelEndsAt = this.o.now() + this.frozenRemaining;
    this.clockRunning = true;
  }
  /** Milliseconds left in the current level (>= 0; 0 on the last level). */
  private remainingMs(): number {
    if (this.lastLevel) return 0;
    const r = this.clockRunning ? this.levelEndsAt - this.o.now() : this.frozenRemaining;
    return Math.max(0, r);
  }

  /** At the start of a hand: starts the clock (first hand) or moves up as many levels as the clock says. Returns true when the level is new. */
  private applyClock(): boolean {
    if (!this.clockStarted) {
      this.clockStarted = true;
      this.level = 1;
      this.levelEndsAt = this.o.now() + this.o.levelMs;
      this.clockRunning = true;
      return true;
    }
    this.resumeClock();
    let changed = false;
    const t = this.o.now();
    while (this.level < BLIND_LEVELS.length && t >= this.levelEndsAt) {
      this.level++;
      this.levelEndsAt += this.o.levelMs;
      changed = true;
    }
    return changed;
  }

  /* ------------------------------ hand flow ------------------------------ */

  private blankActions(): Record<SeatId, string> {
    const r = {} as Record<SeatId, string>;
    for (const s of SEAT_ORDER) r[s] = '';
    return r;
  }
  private blankPlaces(): Record<SeatId, number | null> {
    const r = {} as Record<SeatId, number | null>;
    for (const s of SEAT_ORDER) r[s] = null;
    return r;
  }

  /** Seats still in the tournament, in SEAT_ORDER order. */
  private inSeats(): SeatId[] { return SEAT_ORDER.filter(s => !this.out.has(s)); }

  private get seated(): boolean { return this.phase !== 'away' && this.phase !== 'finished'; }

  /** The button moves to the next seat still in, clockwise. */
  private rotateButton(): void {
    const n = SEAT_ORDER.length;
    const inn = this.inSeats();
    let i = SEAT_ORDER.indexOf(this.button);
    for (let k = 0; k < n; k++) {
      i = (i + 1) % n;
      if (inn.includes(SEAT_ORDER[i])) { this.button = SEAT_ORDER[i]; return; }
    }
  }

  /** The button never rests on a seat that left: step back so the next rotation lands on the natural next seat. */
  private unstickButton(): void {
    if (!this.out.has(this.button)) return;
    const n = SEAT_ORDER.length;
    const inn = this.inSeats();
    let i = SEAT_ORDER.indexOf(this.button);
    for (let k = 0; k < n; k++) {
      i = (i - 1 + n) % n;
      if (inn.includes(SEAT_ORDER[i])) { this.button = SEAT_ORDER[i]; return; }
    }
  }

  private syncStacks(): void {
    if (!this.engine) return;
    for (const s of this.engine.seats) this.stacks[s] = this.engine.stackOf(s);
  }

  private startHand(): void {
    const players = this.inSeats().filter(s => this.stacks[s] > 0);
    if (players.length < 2) { // cannot happen (busts are processed after every hand); stay safe anyway
      this.finishTournament();
      return;
    }
    if (!players.includes(this.button)) this.rotateButton();
    if (!players.includes(this.button)) this.button = players[0];
    this.handNumber++;
    const newLevel = this.applyClock();
    const lv = blindLevelOf(this.level);
    this.lastAction = this.blankActions();
    this.revealed.clear();
    this.thinking = null;
    this.desperationVictim = null;
    this.handPlayers = players;
    for (const s of SEAT_ORDER) this.handStart[s] = players.includes(s) ? this.stacks[s] : 0;
    for (const s of players) if (s !== 'player') { try { this.ais[s as AISeatId].newHand?.(); } catch { /* ignore */ } }
    this.tiltStart = this.stacks[TILT_SEAT];
    const deck = this.o.deck ? this.o.deck(this.handNumber, players, this.button) : undefined;
    this.engine = new HandEngine(players.map(s => ({ seat: s, stack: this.stacks[s] })), this.button, this.o.rng, deck, { small: lv.small, big: lv.big });
    this.engine.start();
    this.handLive = true;
    this.humanFolded = false;
    this.humanAggressive = false;
    this.humanBluffing = false;
    this.smoothTold = false;
    this.phase = 'dealing';
    this.message = 'Dealing...';
    if (newLevel) {
      const next = this.level < BLIND_LEVELS.length ? blindLevelOf(this.level + 1) : null;
      this.events.dealer(this.level === 1 ? `Blinds are ${lv.small}/${lv.big}.` : `Blinds are now ${lv.small}/${lv.big}.`);
      this.events.blinds(lv, next);
    }
    this.events.dealt(this.button, this.handNumber);
    this.events.dealer('Cards in the air.');
    this.later(this.o.dealMs, () => {
      if (this.tryFoxSwap()) return;
      this.phase = 'betting';
      this.proceed();
    });
    this.emitSnapshot();
  }

  /**
   * The Fox's trick. Before the first bet, if the Fox holds a bad hand and still has swaps left, there is a small chance that he steals a random
   * hole card of the human and gives him his worse card instead. Returns true when it happened (the game then waits FOX_SWAP_MS and carries on).
   */
  private tryFoxSwap(): boolean {
    const eng = this.engine;
    if (!eng || this.disposed || this.foxSwaps >= FOX_SWAP_MAX) return false;
    if (!eng.has('fox') || !eng.has('player') || !this.handPlayers.includes('fox') || !this.handPlayers.includes('player')) return false;
    const mine = eng.holeOf('fox');
    if (preflopPercentile(mine[0], mine[1]) < FOX_BAD_HAND) return false;
    if (this.o.rng() >= FOX_SWAP_CHANCE) return false;
    const foxIdx: 0 | 1 = rankOf(mine[0]) <= rankOf(mine[1]) ? 0 : 1; // he gives away his worse card
    const humanIdx: 0 | 1 = this.o.rng() < 0.5 ? 0 : 1;
    const [given, taken] = eng.swapHole('fox', foxIdx, 'player', humanIdx);
    this.foxSwaps++;
    this.message = 'The Fox swaps one of your cards with his!';
    this.events.dealer('The Fox slips a card out of your hand.');
    this.events.cardSwap?.('fox', 'player', taken, given);
    this.later(FOX_SWAP_MS, () => {
      this.phase = 'betting';
      this.proceed();
    });
    this.emitSnapshot();
    return true;
  }

  /** Decides what happens next: finish, reveal a street, or ask somebody to act. Always ends with a snapshot or a schedule. */
  private proceed(): void {
    const eng = this.engine;
    if (!eng || this.disposed) return;
    if (eng.isOver) { this.finishHand(); return; }
    const who = eng.toAct;
    if (who === null) {
      this.thinking = null;
      this.message = eng.street === 'river' ? 'Showdown...' : 'Next card...';
      this.later(this.skipping() ? SKIP_STREET_MS : this.o.streetMs, () => this.advanceStreet());
      this.emitSnapshot();
      return;
    }
    if (who === 'player') {
      this.thinking = null;
      this.message = 'Your turn';
      this.emitSnapshot();
      return;
    }
    this.thinking = who;
    this.message = `Waiting for ${SEAT_NAME[who]}...`;
    this.later(this.thinkDelay(), () => this.aiTurn(who));
    this.emitSnapshot();
  }

  private advanceStreet(): void {
    const eng = this.engine;
    if (!eng || eng.isOver) return;
    const r = eng.nextStreet();
    if (!r) { this.finishHand(); return; }
    const names = r.cards.map(cardName).join(' ');
    this.events.board(r.street, r.cards);
    this.events.dealer(r.street === 'flop' ? `Flop: ${names}` : r.street === 'turn' ? `Turn: ${names}` : `River: ${names}`);
    this.proceed();
  }

  /** True while the Tilt Monster has a full bar but no bullets (two players left). */
  private isBerserk(): boolean {
    return this.seated && this.inSeats().length === 2 && !this.out.has(TILT_SEAT) && this.meter.full;
  }

  private tournamentContext(seat: SeatId): TournamentContext {
    const players = this.handPlayers;
    const stacks = players.map(s => ({ seat: s, stack: this.handStart[s] }))
      .sort((a, b) => b.stack - a.stack || SEAT_ORDER.indexOf(a.seat) - SEAT_ORDER.indexOf(b.seat));
    const total = stacks.reduce((a, x) => a + x.stack, 0);
    const mine = this.handStart[seat];
    const next = this.level < BLIND_LEVELS.length ? blindLevelOf(this.level + 1) : null;
    const ctx: TournamentContext = {
      level: this.level,
      playersLeft: players.length,
      paidPlaces: PRIZES.length,
      avgStack: players.length ? total / players.length : 0,
      largestStack: stacks.length ? stacks[0].stack : 0,
      myRank: 1 + stacks.filter(x => x.stack > mine).length,
      stacks,
      msToNextLevel: next ? this.remainingMs() : 0,
      nextBigBlind: next ? next.big : null,
      headsUp: players.length === 2,
    };
    if (seat === TILT_SEAT && players.length === 2 && this.meter.full) ctx.berserk = true;
    return ctx;
  }

  private aiTurn(seat: SeatId): void {
    const eng = this.engine;
    if (!eng || eng.toAct !== seat) return;
    this.thinking = null;
    const ctx = eng.buildContext(seat);
    const tctx = this.tournamentContext(seat);
    ctx.tournament = tctx;
    let action: PlayerAction;
    try {
      if (seat === TILT_SEAT) {
        const t = this.ais['tilt'] as TiltHooks;
        if (typeof t.setTilt === 'function') t.setTilt(this.meter.level);
        if (typeof t.setBerserk === 'function') t.setBerserk(tctx.berserk === true);
      }
      action = this.ais[seat as AISeatId].decide(ctx);
    } catch { action = { kind: ctx.legal.canCheck ? 'check' : 'fold' }; }
    // Avoidance perk: the chosen AI wants nothing to do with the human. While he is still in the hand it never puts
    // a chip in: it checks when that is free and folds to any bet.
    if (seat === this.avoider && eng.has('player') && !eng.seatView('player').folded) {
      action = { kind: ctx.legal.canCheck ? 'check' : 'fold' };
    }
    // Bluff stat: facing the human's bluff, a player who would have called or raised sometimes loses his nerve
    if (this.bluffNow() > 0 && this.humanBluffing && ctx.lastAggressor === 'player' && !ctx.legal.canCheck && action.kind !== 'fold' && this.o.rng() < this.bluffNow()) {
      action = { kind: 'fold' };
    }
    this.act(seat, action, ctx.legal.isOpeningBet);
    this.proceed();
  }

  private act(seat: SeatId, action: PlayerAction, wasOpening: boolean): void {
    const eng = this.engine!;
    const lastAggr = eng.buildContext(seat).lastAggressor; // who was the aggressor before this action
    const weak = seat === 'player' && this.handStrength('player') === 'weak'; // judged on the board he acted on
    const rec = eng.applyAction(seat, action);
    if (seat === 'player' && rec.kind === 'raise') {
      this.humanAggressive = true;
      this.humanBluffing = weak;
    }
    const text = actionText(rec, wasOpening);
    this.lastAction[seat] = text;
    this.events.action(seat, rec, text);
    this.tiltOnAction(seat, rec, lastAggr);
  }

  /* ------------------------------ tilt meter ------------------------------ */

  private nameOf(s: SeatId): string { return s === 'player' ? 'You' : SEAT_NAME[s]; }

  /** Smooth Bluff: `cause` is the human and what the Tilt Monster is about to resent is a bluff, so it does not count. */
  private smoothedOver(cause: SeatId): boolean {
    if (!this.smoothBluff || cause !== 'player' || !this.humanBluffing) return false;
    if (!this.smoothTold) {
      this.smoothTold = true;
      this.events.smoothBluff?.();
    }
    return true;
  }

  /** Bar changes caused by a single action: being re-raised and being bullied off a pot. */
  private tiltOnAction(seat: SeatId, rec: ActionRecord, lastAggr: SeatId | null): void {
    const eng = this.engine;
    if (!eng || !eng.has(TILT_SEAT)) return;
    const t = eng.seatView(TILT_SEAT);
    if (seat === TILT_SEAT) {
      if (rec.kind === 'fold' && rec.street !== 'preflop' && t.total > 0 && lastAggr && lastAggr !== TILT_SEAT && !this.smoothedOver(lastAggr)) {
        this.meter.add(TILT.foldAfterInvest, lastAggr, `Bullied off the pot by ${this.nameOf(lastAggr)}`);
      }
    } else if (rec.kind === 'raise' && !t.folded && !this.smoothedOver(seat)) {
      if (lastAggr === TILT_SEAT) this.meter.add(TILT.reraised, seat, `Raised by ${this.nameOf(seat)}`);
      else this.meter.add(TILT.pressure, seat, `Pushed around by ${this.nameOf(seat)}`);
    }
  }

  /** Bar changes caused by the end of a hand (showdown losses, wins, time passing). */
  private tiltOnHandResult(res: HandResults): void {
    const eng = this.engine;
    if (!eng) return;
    if (eng.has(TILT_SEAT)) {
      const v = eng.seatView(TILT_SEAT);
      if (v.total > 0) {
        const got = res.winners.find(w => w.seat === TILT_SEAT)?.won ?? 0;
        const net = got - v.total;
        const sd = res.showdown.find(r => r.seat === TILT_SEAT);
        const main = res.winners.filter(w => w.seat !== TILT_SEAT).sort((a, b) => b.won - a.won)[0];
        // a bluff that got there (the human ended up with a real hand) is an ordinary loss for him
        const angers = net < 0 && main !== undefined && !(main.seat === 'player' && this.humanBluffing && this.handStrength('player') === 'weak' && this.smoothedOver('player'));
        if (net < 0 && sd && main && angers) {
          const lost = -net;
          let d = TILT.loseBase + TILT.loseScale * Math.min(1, lost / Math.max(TILT.loseMinStack, this.tiltStart));
          const strong = categoryOf(evaluate([sd.hole[0], sd.hole[1], ...eng.board])) >= 2;
          if (strong) d *= TILT.badBeatMult;
          this.meter.add(d, main.seat, `${strong ? 'Bad beat by' : 'Beaten by'} ${this.nameOf(main.seat)}`);
          if (v.allIn) this.meter.add(TILT.allInLossExtra, main.seat, `Lost an all-in to ${this.nameOf(main.seat)}`);
        } else if (net < 0 && !sd && main && -net >= TILT.lostPotMinChips && angers) {
          const d = TILT.lostPotBase + TILT.lostPotScale * Math.min(1, -net / Math.max(TILT.loseMinStack, this.tiltStart));
          this.meter.add(d, main.seat, `Lost a pot to ${this.nameOf(main.seat)}`);
        } else if (net > 0) {
          const k = Math.max(TILT.winScaleMin, Math.min(TILT.winScaleMax, net / TILT.winRefChips));
          this.meter.calm(TILT.winCalm * k, 'Won a pot', TILT_SEAT);
        }
      }
    }
    this.meter.calm(TILT.handCalm, 'Cooling off');
    this.meter.decayContributions();
  }

  private finishHand(): void {
    const eng = this.engine!;
    const res = eng.results!;
    this.thinking = null;
    this.syncStacks();
    for (const r of res.showdown) this.revealed.add(r.seat);
    // desperation: the monster lost his last chip with 3+ players in at the start of the hand. He lives on and shoots the winner of the pot.
    this.desperationVictim = null;
    if (eng.has(TILT_SEAT) && this.stacks[TILT_SEAT] <= 0 && this.handPlayers.length >= 3) {
      const taken = chipsTakenFrom(eng, res, TILT_SEAT);
      let best: SeatId | null = null;
      let bestV = -1;
      for (const s of SEAT_ORDER) {
        const v = taken.get(s) ?? 0;
        if (s !== TILT_SEAT && v > bestV + 1e-9 && this.stacks[s] > 0) { best = s; bestV = v; }
      }
      if (best === null || bestV <= 0) { // fallback: whoever won the most
        const w = res.winners.filter(x => x.seat !== TILT_SEAT).sort((a, b) => b.won - a.won || SEAT_ORDER.indexOf(a.seat) - SEAT_ORDER.indexOf(b.seat))[0];
        best = w ? w.seat : null;
      }
      this.desperationVictim = best;
    }
    if (this.desperationVictim) {
      // the bar overflows because of the man who took his last chips (the usual showdown-loss increments are replaced by this one)
      this.meter.add(1, this.desperationVictim, `Busted by ${this.nameOf(this.desperationVictim)}`);
      this.meter.decayContributions();
    } else this.tiltOnHandResult(res);
    this.swaggerOnHandResult(res);
    this.streakOnHandResult(res);
    this.phase = 'showdown';
    this.message = this.resultMessage(res.winners, res.showdown, res.uncontested);
    if (!res.uncontested) this.events.dealer('Showdown');
    this.events.handComplete(res.winners.map(w => ({ seat: w.seat, won: w.won })), res.showdown.map(s => ({ ...s })));
    this.events.dealer(this.dealerResultLine(res.winners, res.uncontested));
    const skip = this.skipping();
    const resultMs = res.uncontested
      ? Math.min(this.o.showdownMs, Math.round(this.o.showdownMs * 0.4), skip ? SKIP_RESULT_UNCONTESTED_MS : Infinity)
      : Math.min(this.o.showdownMs, skip ? SKIP_RESULT_MS : Infinity);
    this.later(resultMs, () => this.afterHand());
    this.emitSnapshot();
  }

  /* ------------------------------ eliminations ------------------------------ */

  /**
   * The result of the hand has been shown. Busted seats leave (worst place first), then the tournament ends or the Tilt Monster may shoot,
   * otherwise the next hand follows.
   */
  private afterHand(): void {
    this.phase = 'between';
    this.revealed.clear();
    const desp = this.desperationVictim;
    this.desperationVictim = null;
    // 1. busts. The monster who busted with 3+ players in is NOT eliminated (desperation shot).
    const busted = this.handPlayers
      .filter(s => this.stacks[s] <= 0 && !(desp !== null && s === TILT_SEAT))
      .sort((a, b) => this.handStart[a] - this.handStart[b] || SEAT_ORDER.indexOf(a) - SEAT_ORDER.indexOf(b));
    let place = this.inSeats().length;
    const toAnnounce: Array<{ seat: SeatId; place: number }> = [];
    for (const s of busted) {
      this.out.add(s);
      this.placeOf[s] = place;
      if (s === 'player') this.humanPlace = place;
      toAnnounce.push({ seat: s, place });
      place--;
    }
    this.unstickButton();
    for (const b of toAnnounce) {
      this.events.dealer(`${this.nameOf(b.seat) === 'You' ? 'You are' : SEAT_NAME[b.seat] + ' is'} out in ${ordinal(b.place)} place.`);
      this.events.eliminated(b.seat, b.place, prizeFor(b.place), 'bust');
    }
    const left = this.inSeats();
    if (busted.length) {
      const last = toAnnounce[toAnnounce.length - 1];
      this.message = last.seat === 'player' ? `You are out in ${ordinal(last.place)} place.` : `${SEAT_NAME[last.seat]} is out in ${ordinal(last.place)} place.`;
    }
    // 2. the end of the tournament for the human (out, or the last one standing)
    if (this.out.has('player') || left.length <= 1) {
      if (busted.length) {
        this.emitSnapshot();
        this.later(this.o.eliminationMs, () => this.finishTournament());
      } else this.finishTournament();
      return;
    }
    // 3. the monster's shot
    const plan = this.planKill(left, desp);
    if (plan) {
      if (busted.length) {
        this.emitSnapshot();
        this.later(this.o.eliminationMs, () => this.startKill(plan));
      } else this.startKill(plan);
      return;
    }
    this.continueAfterHand(busted.length > 0);
  }

  /** Who (if anybody) the monster shoots after this hand. Heads-up there are no bullets; the bar just stays full (berserk). */
  private planKill(left: SeatId[], desp: SeatId | null): KillPlan | null {
    if (!left.includes(TILT_SEAT)) { // cannot happen while the human plays; keep the meter sane anyway
      if (this.meter.pending) this.meter.afterKill();
      return null;
    }
    if (desp !== null && left.includes(desp) && desp !== TILT_SEAT) return { victim: desp, kind: 'desperation' };
    if (left.length <= 2) return null;
    if (this.meter.pending) {
      const v = this.meter.resolveVictim(left, this.o.rng);
      if (v && left.includes(v) && v !== TILT_SEAT) return { victim: v, kind: 'bar' };
      this.meter.afterKill();
    }
    return null;
  }

  /* ------------------------------ the kill ------------------------------ */

  /** The monster shoots. Eliminates the victim, freezes the game (and the blind clock) for KILL_MS and loots the stack at KILL_TIMELINE.down. */
  private startKill(plan: KillPlan): void {
    const victim = plan.victim;
    if (victim === 'player' && this.armor === 'ready') {
      // the body armor takes the bullet: the sequence plays out, but nobody dies and nothing is looted
      this.armor = 'broken';
      this.blockedPlan = plan;
      this.freezeClock();
      this.thinking = null;
      this.phase = 'shooting';
      this.message = 'Your body armor stops the bullet! It is broken now.';
      this.events.shot(TILT_SEAT, victim, KILL_MS, true);
      this.emitSnapshot();
      this.later(KILL_TIMELINE.holster, () => { if (this.meter.pending || this.meter.level !== TILT.afterKill) { this.meter.afterKill(); this.emitSnapshot(); } });
      this.later(KILL_MS, () => this.endKill());
      return;
    }
    const place = this.inSeats().length;
    this.killVictim = victim;
    this.dead.add(victim);
    this.out.add(victim);
    this.placeOf[victim] = place;
    if (victim === 'player') this.humanPlace = place;
    this.unstickButton();
    this.freezeClock();
    this.thinking = null;
    this.phase = 'shooting';
    this.message = plan.kind === 'desperation'
      ? `${SEAT_NAME[TILT_SEAT]} is bust and takes it out on ${victim === 'player' ? 'you' : SEAT_NAME[victim]}!`
      : victim === 'player' ? `${SEAT_NAME[TILT_SEAT]} is aiming at you!` : `${SEAT_NAME[TILT_SEAT]} blows his top at ${SEAT_NAME[victim]}!`;
    this.events.eliminated(victim, place, victim === 'player' ? 0 : prizeFor(place), 'shot');
    this.events.shot(TILT_SEAT, victim, KILL_MS);
    this.emitSnapshot();
    this.later(KILL_TIMELINE.down, () => this.loot(victim));
    this.later(KILL_TIMELINE.holster, () => { if (this.meter.pending || this.meter.level !== TILT.afterKill) { this.meter.afterKill(); this.emitSnapshot(); } });
    this.later(KILL_MS, () => this.endKill());
  }

  /** The monster takes the victim's whole stack. */
  private loot(victim: SeatId): void {
    const amount = this.stacks[victim];
    this.stacks[victim] = 0;
    this.stacks[TILT_SEAT] += amount;
    this.events.loot(TILT_SEAT, victim, amount);
    this.emitSnapshot();
  }

  private endKill(): void {
    const blocked = this.blockedPlan;
    if (blocked) {
      this.blockedPlan = null;
      if (this.meter.pending || this.meter.level !== TILT.afterKill) this.meter.afterKill();
      this.resumeClock();
      if (blocked.kind === 'desperation') {
        // the monster had lost his last chip and the bullet that was meant to save him was stopped: he is out like anybody who busts
        const place = this.inSeats().length;
        this.out.add(TILT_SEAT);
        this.placeOf[TILT_SEAT] = place;
        this.unstickButton();
        this.events.dealer(`${SEAT_NAME[TILT_SEAT]} is out in ${ordinal(place)} place.`);
        this.events.eliminated(TILT_SEAT, place, prizeFor(place), 'bust');
        this.message = `${SEAT_NAME[TILT_SEAT]} is out in ${ordinal(place)} place.`;
        this.emitSnapshot();
        if (this.inSeats().length <= 1) { this.later(this.o.eliminationMs, () => this.finishTournament()); return; }
        this.continueAfterHand(true);
        return;
      }
      this.continueAfterHand(false);
      return;
    }
    const victim = this.killVictim;
    this.killVictim = null;
    if (this.meter.pending || this.meter.level !== TILT.afterKill) this.meter.afterKill();
    if (victim === 'player') {
      this.resetToAway();
      this.emitSnapshot();
      this.events.playerKilled();
      return;
    }
    this.resumeClock();
    if (this.inSeats().length <= 1 || this.out.has('player')) { this.finishTournament(); return; }
    this.continueAfterHand(false);
  }

  private continueAfterHand(afterElimination: boolean): void {
    this.phase = 'between';
    this.message = 'Next hand...';
    this.later(afterElimination ? this.o.eliminationMs : this.o.nextHandMs, () => { this.rotateButton(); this.startHand(); });
    this.emitSnapshot();
  }

  /* ------------------------------ the end ------------------------------ */

  /** The tournament is over for the human (won, busted) - or, defensively, for everybody. Fires tournamentOver once. */
  private finishTournament(): void {
    if (this.overFired) return;
    this.overFired = true;
    this.gen++;
    this.cancelAll();
    this.freezeClock();
    this.thinking = null;
    this.revealed.clear();
    this.handLive = false;
    const alive = this.inSeats();
    if (alive.length === 1) this.placeOf[alive[0]] = 1;
    if (alive.includes('player') && alive.length === 1) this.humanPlace = 1;
    const rows: StandingRow[] = [];
    for (const s of SEAT_ORDER) {
      if (!this.out.has(s)) continue;
      const p = this.placeOf[s] ?? alive.length + 1;
      rows.push({ seat: s, place: p, prize: this.dead.has(s) && s === 'player' ? 0 : prizeFor(p), how: this.dead.has(s) ? 'shot' : 'bust' });
    }
    if (alive.length === 1) {
      rows.push({ seat: alive[0], place: 1, prize: prizeFor(1), how: 'winner' });
    } else {
      alive.slice().sort((a, b) => this.stacks[b] - this.stacks[a] || SEAT_ORDER.indexOf(a) - SEAT_ORDER.indexOf(b))
        .forEach((s, i) => rows.push({ seat: s, place: i + 1, prize: 0, how: 'alive' }));
    }
    rows.sort((a, b) => a.place - b.place || SEAT_ORDER.indexOf(a.seat) - SEAT_ORDER.indexOf(b.seat));
    const me = rows.find(r => r.seat === 'player');
    const humanPlace = me ? me.place : alive.length + 1;
    this.humanPlace = humanPlace;
    const humanHow: EliminationKind | 'winner' = me && me.how === 'winner' ? 'winner' : me && me.how === 'shot' ? 'shot' : 'bust';
    const result: TournamentResult = {
      standings: rows,
      humanPlace,
      humanPrize: humanHow === 'shot' ? 0 : prizeFor(humanPlace),
      humanHow,
      winner: alive.length === 1 ? alive[0] : null,
      handsPlayed: this.handNumber,
    };
    this.phase = 'finished';
    if (alive.length === 1) {
      this.events.dealer(alive[0] === 'player' ? 'You win the tournament!' : `${SEAT_NAME[alive[0]]} wins the tournament.`);
      this.message = alive[0] === 'player' ? 'You win the tournament!' : `${SEAT_NAME[alive[0]]} wins the tournament.`;
    } else {
      this.message = `You finished ${ordinal(humanPlace)}.`;
    }
    this.emitSnapshot();
    this.events.tournamentOver(result);
  }

  /** Back to the empty table: the human is gone (quit or killed). Everything but the AI bodies of the shot is reset; sitDown() does the rest. */
  private resetToAway(): void {
    this.foxSwaps = 0;
    this.killVictim = null;
    this.blockedPlan = null;
    this.desperationVictim = null;
    this.dead.delete('player');
    const keep = new Set(this.dead);
    this.out = new Set(keep);
    const kept = this.placeOf;
    this.placeOf = this.blankPlaces();
    for (const s of keep) this.placeOf[s] = kept[s]; // the shot keep their (final) place while the table is empty
    this.humanPlace = null;
    this.stacks = this.freshStacks();
    for (const s of keep) this.stacks[s] = 0;
    this.freezeClock();
    this.level = 1;
    this.clockStarted = false;
    this.clockRunning = false;
    this.frozenRemaining = this.o.levelMs;
    this.thinking = null;
    this.handLive = false;
    this.engine = null;
    this.handPlayers = [];
    this.revealed.clear();
    this.phase = 'away';
    this.message = 'Take a seat to play.';
  }

  private dealerResultLine(winners: Array<{ seat: SeatId; won: number }>, uncontested: boolean): string {
    void uncontested;
    if (winners.length === 1) {
      const w = winners[0].seat;
      return w === 'player' ? 'You take the pot.' : `${SEAT_NAME[w]} takes the pot.`;
    }
    return `Split pot: ${winners.map(w => SEAT_NAME[w.seat]).join(' and ')}.`;
  }

  private resultMessage(winners: Array<{ seat: SeatId; won: number }>, showdown: ShowdownResult[], uncontested: boolean): string {
    const bySeat = new Map(showdown.map(s => [s.seat, s] as const));
    // the best hand's winner is named; side-pot-only winners are ignored in the headline
    const top = winners.slice().sort((a, b) => b.won - a.won)[0];
    if (!top) return 'Hand complete.';
    const hand = bySeat.get(top.seat);
    const suffix = !uncontested && hand ? ` with ${withArticle(hand.handName)}` : '';
    if (winners.length > 1 && !uncontested && winners.every(w => w.won === winners[0].won)) {
      return `Split pot: ${winners.map(w => SEAT_NAME[w.seat]).join(' and ')} share ${chips(winners.reduce((a, w) => a + w.won, 0))}${suffix}`;
    }
    if (top.seat === 'player') return `You won ${chips(top.won)}${suffix}`;
    return `${SEAT_NAME[top.seat]} won ${chips(top.won)}${suffix}`;
  }

  /* ------------------------------ snapshots ------------------------------ */

  private tournamentState(): TournamentState {
    const lv: BlindLevel = blindLevelOf(this.level);
    const next = this.level < BLIND_LEVELS.length ? blindLevelOf(this.level + 1) : null;
    const running = this.clockRunning && next !== null;
    const playersLeft = this.inSeats().length;
    const active = this.phase !== 'away' && this.phase !== 'finished';
    return {
      level: lv.level,
      small: lv.small,
      big: lv.big,
      next,
      levelMs: this.o.levelMs,
      remainingMs: this.remainingMs(),
      levelEndsAt: running ? this.levelEndsAt : null,
      paused: !this.clockRunning,
      playersLeft,
      entrants: ENTRANTS,
      entryFee: ENTRY_FEE,
      prizes: PRIZES,
      prizePool: PRIZE_POOL,
      headsUp: active && playersLeft === 2,
      humanPlace: this.humanPlace,
    };
  }

  private buildSnapshot(): PokerSnapshot {
    const eng = this.engine;
    const inHandPhase = this.handLive && eng !== null;
    const seats: SeatState[] = SEAT_ORDER.map(seat => {
      if (this.out.has(seat)) {
        // eliminated; a shot victim still shows his stack until the monster loots it (see `loot`)
        return {
          seat, name: SEAT_NAME[seat], stack: this.stacks[seat], bet: 0, folded: false, allIn: false, inHand: false,
          isButton: false, hole: null, thinking: false, lastAction: '', dead: this.dead.has(seat), out: true, place: this.placeOf[seat],
        };
      }
      const v = inHandPhase && eng!.has(seat) ? eng!.seatView(seat) : null;
      let hole: [Card, Card] | null = null;
      if (v && eng) {
        if (seat === 'player' && (this.phase === 'dealing' || this.phase === 'betting' || this.phase === 'showdown')) hole = eng.holeOf(seat);
        else if (this.phase === 'showdown' && this.revealed.has(seat)) hole = eng.holeOf(seat);
      }
      const live = v !== null && (this.phase === 'dealing' || this.phase === 'betting' || this.phase === 'showdown');
      return {
        seat,
        name: SEAT_NAME[seat],
        stack: v && eng && !eng.isOver ? v.stack : this.stacks[seat],
        bet: v && live && this.phase !== 'showdown' ? v.bet : 0,
        folded: live && v!.folded,
        allIn: live && v!.allIn && v!.stack === 0,
        inHand: live && !v!.folded,
        isButton: this.phase !== 'away' && seat === this.button,
        hole,
        thinking: this.thinking === seat,
        lastAction: this.lastAction[seat],
        dead: false,
        out: false,
        place: this.placeOf[seat], // only the winner of a finished tournament has one
      };
    });
    let legal = null;
    let toCall = 0;
    const toAct = this.phase === 'betting' && eng ? eng.toAct : null;
    if (toAct === 'player' && eng) { legal = eng.legalActions('player'); toCall = legal.callAmount; }
    const tstate = this.tournamentState();
    return {
      phase: this.phase,
      handNumber: this.handNumber,
      street: eng ? eng.street : 'preflop',
      board: eng && this.handLive ? eng.board : [],
      pot: eng && this.handLive ? eng.pot : 0,
      seats,
      button: this.button,
      toAct,
      legal,
      toCall,
      message: this.message,
      tilt: this.meter.level,
      tiltTarget: this.meter.target && !this.out.has(this.meter.target) ? this.meter.target : null,
      tiltBerserk: this.isBerserk(),
      armor: this.armor,
      xray: this.xrayState(),
      skipping: this.skipping(),
      read: this.readState(),
      swagger: this.swagger,
      hotStreak: this.streakStep > 0 ? { count: this.streak, bluff: this.bluffPercent(), overkill: Math.round(this.overkillNow() * 100) } : null,
      paused: this.paused,
      tournament: tstate,
    };
  }

  /* ------------------------------ Read & Swagger (the Hustler) ------------------------------ */

  /** Opponents the human could Read right now (empty when Read can't be used). */
  private readTargets(): SeatId[] {
    const eng = this.engine;
    if (!this.readOwned || this.paused || !eng || !this.handLive || this.phase !== 'betting') return [];
    if (!eng.has('player') || eng.seatView('player').folded) return [];
    if (this.readPeek && this.readPeek.hand === this.handNumber) return [];
    return eng.seats.filter(x => x !== 'player' && !eng.seatView(x).folded);
  }

  useRead(seat: SeatId): ReadStrength | null {
    if (this.disposed || !this.readTargets().includes(seat)) return null;
    const strength = this.handStrength(seat);
    this.readPeek = { hand: this.handNumber, seat, strength };
    this.emitSnapshot();
    return strength;
  }

  /**
   * How a hand looks right now. Before the flop: by starting-hand rank (top 20% strong, top 50% medium). After it: two pair or
   * better that uses his own cards is strong, a pair made with his own cards is medium, the rest (nothing, or only the board) weak.
   */
  private handStrength(seat: SeatId): ReadStrength {
    const eng = this.engine!;
    const hole = eng.holeOf(seat);
    const board = eng.board;
    if (board.length < 3) {
      const p = preflopPercentile(hole[0], hole[1]);
      return p < 0.2 ? 'strong' : p < 0.5 ? 'medium' : 'weak';
    }
    const cat = categoryOf(evaluate([...hole, ...board]));
    const boardCat = board.length >= 5 ? categoryOf(evaluate(board)) : boardPairCategory(board);
    if (cat > boardCat && cat >= 2) return 'strong';
    if (cat > boardCat && cat === 1) return 'medium';
    // a flush draw (four to a flush with one of his cards) still counts for something before the river
    if (board.length < 5) {
      const n = [0, 0, 0, 0];
      for (const c of [...hole, ...board]) n[suitOf(c)]++;
      if (n.some((k, su) => k >= 4 && (suitOf(hole[0]) === su || suitOf(hole[1]) === su))) return 'medium';
    }
    return 'weak';
  }

  private readState(): ReadState {
    const p = this.readPeek;
    const live = p !== null && p.hand === this.handNumber && this.handLive;
    const targets = this.readTargets();
    return {
      owned: this.readOwned,
      canUse: targets.length > 0,
      targets,
      seat: live ? p!.seat : null,
      strength: live ? p!.strength : null,
    };
  }

  /** Swagger at the end of a hand: a pot won without a showdown fills it, getting caught bluffing drains it. */
  private swaggerOnHandResult(res: HandResults): void {
    const eng = this.engine;
    if (this.swagger === null || !eng || !eng.has('player')) return;
    const won = res.winners.some(w => w.seat === 'player' && w.won > 0);
    if (res.uncontested && won) {
      this.changeSwagger(SWAGGER_WIN, 'Won without a showdown');
      return;
    }
    const mine = res.showdown.find(r => r.seat === 'player');
    if (!res.uncontested && mine && !won && this.humanAggressive) {
      const cat = categoryOf(evaluate([...mine.hole, ...eng.board]));
      if (cat <= 1) this.changeSwagger(-SWAGGER_CAUGHT, 'Caught bluffing');
    }
  }

  /** The Bluff stat right now, 0..1: what he sat down with plus the streak, capped. */
  private bluffNow(): number {
    return Math.min(this.bluffCap, this.bluffStat + this.streak * this.streakStep);
  }

  private bluffPercent(): number {
    return Math.round(this.bluffNow() * 1000) / 10;
  }

  /** Overkill: what the Bluff above the cap pays right now, as a share of the winnings (0..1). */
  private overkillNow(): number {
    const over = this.bluffStat + this.streak * this.streakStep - this.bluffCap;
    return over > 1e-9 ? Math.min(1, over * this.overkillStep) : 0;
  }

  /**
   * Hot Streak at the end of a hand: a bluff everybody folded to adds one (and Overkill pays for the Bluff above the cap he bluffed
   * with), losing a showdown with the weak hand he bluffed with ends it, unless Cold Blooded saves it.
   */
  private streakOnHandResult(res: HandResults): void {
    const eng = this.engine;
    if (this.streakStep <= 0 || !this.humanBluffing || !eng || !eng.has('player')) return;
    const won = res.winners.find(w => w.seat === 'player')?.won ?? 0;
    if (res.uncontested && won > 0) {
      const share = this.overkillNow();
      this.streak++;
      this.events.hotStreak?.(this.streak, this.bluffPercent(), 'up');
      // only what the others put in counts, not his own bet coming back; the house pays, nobody loses chips
      const chips = Math.ceil((won - eng.seatView('player').total) * share - 1e-9);
      if (chips > 0) {
        this.stacks['player'] += chips;
        this.events.overkill?.(chips);
      }
    } else if (this.streak > 0 && won <= 0 && res.showdown.some(r => r.seat === 'player') && this.handStrength('player') === 'weak') {
      const saved = this.coldBlooded > 0 && this.o.rng() < this.coldBlooded;
      if (!saved) this.streak = 0;
      this.events.hotStreak?.(this.streak, this.bluffPercent(), saved ? 'saved' : 'caught');
    }
  }

  private changeSwagger(delta: number, reason: string): void {
    if (this.swagger === null) return;
    const before = this.swagger;
    this.swagger = Math.max(0, Math.min(SWAGGER_MAX, before + delta));
    if (this.swagger !== before) this.events.swagger?.(this.swagger, this.swagger - before, reason);
  }

  private xrayState(): XRayState {
    const eng = this.engine;
    const p = this.xrayPeek;
    const live = p !== null && p.hand === this.handNumber && eng !== null && this.handLive && eng.has(p.seat);
    return {
      owned: this.xrayOwned,
      left: this.xrayLeft,
      canUse: this.canUseXray(),
      seat: live ? p!.seat : null,
      hole: live ? eng!.holeOf(p!.seat) : null,
    };
  }

  private emitSnapshot(): void {
    if (this.disposed) return;
    this.events.snapshot(this.buildSnapshot());
  }
}

/** Category (0 nothing, 1 pair, 2 two pair, 3 trips) of 3-4 board cards on their own. */
function boardPairCategory(board: readonly Card[]): number {
  const n = new Map<number, number>();
  for (const c of board) n.set(rankOf(c), (n.get(rankOf(c)) ?? 0) + 1);
  const counts = [...n.values()];
  if (counts.some(k => k >= 3)) return 3;
  const pairs = counts.filter(k => k === 2).length;
  return pairs >= 2 ? 2 : pairs === 1 ? 1 : 0;
}
