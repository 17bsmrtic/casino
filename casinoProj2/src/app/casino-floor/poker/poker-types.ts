/**
 * Shared contract for the casino-floor Texas Hold'em game.
 * Nothing in here depends on Angular or Three.js, so the engine and the AIs can be unit-tested in plain Node.
 */

/** 0..51. rank = card % 13 (0 = '2' ... 8 = '10', 9 = 'J', 10 = 'Q', 11 = 'K', 12 = 'A'); suit = floor(card / 13) (0 spades, 1 hearts, 2 diamonds, 3 clubs). */
export type Card = number;

export const rankOf = (c: Card): number => c % 13;
export const suitOf = (c: Card): number => Math.floor(c / 13);
export const RANK_CHARS = '23456789TJQKA';
export const SUIT_CHARS = '♠♥♦♣';
export const cardName = (c: Card): string => RANK_CHARS[rankOf(c)] + SUIT_CHARS[suitOf(c)];
export const isRedSuit = (c: Card): boolean => suitOf(c) === 1 || suitOf(c) === 2;

/** The whale left for the VIP salon; the Tilt Monster took the chair left of the pug. */
export type SeatId = 'pug' | 'tilt' | 'player' | 'fox' | 'allan' | 'fish';

/** Clockwise action order around the table (ascending physical chair index 0, 1, 4, 5, 7, 8). */
export const SEAT_ORDER: readonly SeatId[] = ['pug', 'tilt', 'player', 'fox', 'allan', 'fish'];
/** Physical chair index (0..8) of each participant at the poker table. */
export const SEAT_CHAIR: Readonly<Record<SeatId, number>> = { pug: 0, tilt: 1, player: 4, fox: 5, allan: 7, fish: 8 };
export const SEAT_NAME: Readonly<Record<SeatId, string>> = { pug: 'Old Pug', tilt: 'The Tilt Monster', player: 'You', fox: 'The Fox', allan: 'All-In Allan', fish: 'Little Fish' };

/** The seat that owns the pistol and the tilt meter. */
export const TILT_SEAT: SeatId = 'tilt';

/**
 * The kill sequence. When the tilt meter has overflowed and the hand is over, the game emits `shot(shooter, victim, KILL_MS)`
 * and then does NOTHING for KILL_MS milliseconds (no timers, no new hand). The 3D scene plays the sequence in that time.
 * All times are milliseconds after the `shot` event.
 */
export const KILL_MS = 8200;
export const KILL_TIMELINE = {
  /** the shooter's hand starts reaching for the pistol on the table */
  grab: 0,
  /** the pistol is in his hand and rising; the chair swivels / body turns towards the victim */
  aim: 1300,
  /** the gun is levelled at the victim (hold, a beat of silence); the victim reacts (fear) */
  hold: 2500,
  /** BANG: muzzle flash, recoil, the victim is hit and starts to die */
  fire: 3500,
  /** the victim is on the floor, dead and still */
  down: 6200,
  /** the shooter lowers the gun and puts it back on the table; calm-down */
  holster: 6400,
} as const;

/** Blinds of the headless/cash helpers and the engine's defaults. The tournament uses BLIND_LEVELS. */
export const SMALL_BLIND = 1;
export const BIG_BLIND = 2;

/* ---------------------------------------------------------------------- */
/*  Tournament rules                                                       */
/* ---------------------------------------------------------------------- */

/** What the player pays (from the wallet) to sit down. Every character starts with STARTING_STACK. */
export const ENTRY_FEE = 200;
export const STARTING_STACK = 200;
export const ENTRANTS = 6;
/** Total chips in play for the whole tournament (never changes: conservation is tested). */
export const PRIZE_POOL = ENTRY_FEE * ENTRANTS;
/** Prize for 1st, 2nd... place. Sums to PRIZE_POOL. Everybody else gets 0. Quitting forfeits any prize. */
export const PRIZES: readonly number[] = [800, 400];
export const prizeFor = (place: number): number => PRIZES[place - 1] ?? 0;

/** A blind level lasts this long (milliseconds of game time; the clock is frozen during a kill and while nobody is playing). */
export const BLIND_LEVEL_MS = 120_000;
export interface BlindLevel {
  level: number;
  small: number;
  big: number;
}
/** No antes. The last level is a sudden-death hyper level (500/1000) that keeps the tournament finite. */
export const BLIND_LEVELS: readonly BlindLevel[] = [
  { level: 1, small: 2, big: 4 },
  { level: 2, small: 4, big: 8 },
  { level: 3, small: 5, big: 10 },
  { level: 4, small: 8, big: 16 },
  { level: 5, small: 10, big: 20 },
  { level: 6, small: 15, big: 30 },
  { level: 7, small: 20, big: 40 },
  { level: 8, small: 25, big: 50 },
  { level: 9, small: 30, big: 60 },
  { level: 10, small: 40, big: 80 },
  { level: 11, small: 50, big: 100 },
  { level: 12, small: 60, big: 120 },
  { level: 13, small: 80, big: 160 },
  { level: 14, small: 100, big: 200 },
  { level: 15, small: 150, big: 300 },
  { level: 16, small: 200, big: 400 },
  { level: 17, small: 300, big: 600 },
  { level: 18, small: 500, big: 1000 },
];
export const blindLevelOf = (n: number): BlindLevel => BLIND_LEVELS[Math.max(1, Math.min(BLIND_LEVELS.length, Math.floor(n))) - 1];

export type Street = 'preflop' | 'flop' | 'turn' | 'river';

/** 'raise' also means an opening bet. `to` is the TOTAL this player will have put in on the current street after the action ("raise to"). */
export type ActionKind = 'fold' | 'check' | 'call' | 'raise';
export interface PlayerAction {
  kind: ActionKind;
  to?: number;
}

export interface LegalActions {
  canCheck: boolean;
  /** Extra chips needed to call (already capped at the player's stack). 0 when canCheck. */
  callAmount: number;
  canRaise: boolean;
  /** Smallest legal "raise to" total (or opening bet) - may equal maxRaiseTo when the player is short (all-in). */
  minRaiseTo: number;
  /** All-in "raise to" total for this street. */
  maxRaiseTo: number;
  /** True when nobody has bet yet this street, so a raise is really a "bet". */
  isOpeningBet: boolean;
}

export type LoggedKind = 'sb' | 'bb' | ActionKind;
export interface ActionRecord {
  seat: SeatId;
  street: Street;
  kind: LoggedKind;
  /** Total bet on the street after this action (for 'raise', 'sb', 'bb', 'call'). */
  to: number;
  /** Chips this action added to the pot. */
  amount: number;
  allIn: boolean;
}

export type PositionName = 'sb' | 'bb' | 'early' | 'middle' | 'late' | 'button';

export interface OpponentView {
  seat: SeatId;
  stack: number;
  /** Chips this opponent has put in on the current street. */
  bet: number;
  folded: boolean;
  allIn: boolean;
}

/** Everything an AI is allowed to know when it is asked to act. */
export interface DecisionContext {
  seat: SeatId;
  hole: [Card, Card];
  board: Card[];
  street: Street;
  /** Chips in the middle right now, including bets already made this street. */
  pot: number;
  stack: number;
  /** Chips this player has already put in on this street. */
  myBet: number;
  /** Highest bet on this street. */
  currentBet: number;
  legal: LegalActions;
  smallBlind: number;
  bigBlind: number;
  position: PositionName;
  /** Players still in the hand (including me). */
  playersInHand: number;
  /** Players who still have to act after me this street (not folded, not all-in). */
  playersYetToAct: number;
  opponents: OpponentView[];
  /** Every action so far this hand, in order (blinds first). */
  history: ActionRecord[];
  preflopRaiser: SeatId | null;
  /** Number of raises (including the blind as the first bet) made preflop so far. */
  preflopRaises: number;
  /** The last player to bet/raise on this street, or null. */
  lastAggressor: SeatId | null;
  /** Raises made this street so far. */
  raisesThisStreet: number;
  /** True if this player was the last aggressor on the previous street. */
  wasAggressorLastStreet: boolean;
  /** A random number generator in [0,1) the AI should use for all its randomness. */
  rng: () => number;
  /** Tournament situation; undefined in the headless cash helpers. */
  tournament?: TournamentContext;
}

/** What an AI may know about the tournament when it acts (blinds themselves are in smallBlind / bigBlind). */
export interface TournamentContext {
  level: number;
  /** Players still in the tournament (not eliminated, not shot), including me. */
  playersLeft: number;
  /** How many places pay (PRIZES.length). */
  paidPlaces: number;
  /** Average stack of the players still in (chips at the table, behind + this hand's bets of everybody). */
  avgStack: number;
  largestStack: number;
  /** 1 = chip leader among the players still in. */
  myRank: number;
  /** Everybody still in with their stack at the start of this hand (me included), largest first. */
  stacks: Array<{ seat: SeatId; stack: number }>;
  msToNextLevel: number;
  /** Big blind of the next level, or null on the last level. */
  nextBigBlind: number | null;
  headsUp: boolean;
  /** Only ever true for the Tilt Monster's own context: the bar is full but heads-up has no bullets, so he goes berserk. */
  berserk?: boolean;
}

export interface PokerAI {
  /** Pure and synchronous. The game itself adds the human-looking "thinking" delay. */
  decide(ctx: DecisionContext): PlayerAction;
  /** Optional hook called when a new hand starts (for per-hand state such as a bluff decision). */
  newHand?(): void;
}

/* ---------------------------------------------------------------------- */
/*  What the game tells the UI / 3D scene                                  */
/* ---------------------------------------------------------------------- */

/** 'away': nobody plays (before sitDown / after standUp). 'finished': the tournament is over for the human (won, busted or shot); sitDown() starts a new one. */
export type Phase = 'away' | 'dealing' | 'betting' | 'showdown' | 'between' | 'shooting' | 'finished';

export interface SeatState {
  seat: SeatId;
  name: string;
  /** Chips behind (not counting the street bet). */
  stack: number;
  /** Chips put in on the current street. */
  bet: number;
  folded: boolean;
  allIn: boolean;
  /** Still holding cards in this hand. */
  inHand: boolean;
  isButton: boolean;
  /** Shown only for the human player, and for everyone at showdown; otherwise null. */
  hole: [Card, Card] | null;
  /** True while an AI is "thinking" about its move. */
  thinking: boolean;
  /** Short caption of what this seat last did this hand, e.g. "Raise 12", "Fold", "Check". */
  lastAction: string;
  /** Shot dead by the Tilt Monster (implies `out`). true from the moment the shot is fired (see `shot`) until a new tournament starts. */
  dead: boolean;
  /** Eliminated from the tournament (busted or shot). Out seats hold no chips, take no part in hands and leave the table. */
  out: boolean;
  /** Final place (1 = winner) once `out`, and 1 for the winner when the tournament is over; otherwise null. */
  place: number | null;
}

export type EliminationKind = 'bust' | 'shot' | 'quit';

export interface TournamentState {
  level: number;
  small: number;
  big: number;
  /** The next level, or null on the last one. */
  next: BlindLevel | null;
  levelMs: number;
  /** Milliseconds left in this level at the moment of the snapshot (frozen while `paused`). 0 on the last level. */
  remainingMs: number;
  /** Wall-clock (`now()`) time at which the level ends, or null while paused / on the last level. The HUD counts down locally from this. */
  levelEndsAt: number | null;
  paused: boolean;
  playersLeft: number;
  entrants: number;
  entryFee: number;
  prizes: readonly number[];
  prizePool: number;
  /** Two players left: no shots, the Tilt Monster goes berserk instead. */
  headsUp: boolean;
  /** The human's final place once he is out of the tournament (or won it), else null. */
  humanPlace: number | null;
}

export interface PokerSnapshot {
  phase: Phase;
  handNumber: number;
  street: Street;
  board: Card[];
  /** Chips collected so far, including this street's bets. */
  pot: number;
  seats: SeatState[];
  button: SeatId;
  toAct: SeatId | null;
  /** Present only while it is the human's turn. */
  legal: LegalActions | null;
  /** Chips the human must pay to call (convenience copy of legal.callAmount). */
  toCall: number;
  /** Human-readable status line for the HUD. */
  message: string;
  /** The Tilt Monster's anger, 0 (calm) .. 1 (the bar is full: somebody is about to die). */
  tilt: number;
  /** Who the Tilt Monster is currently angriest at (who last raised his bar), or null. */
  tiltTarget: SeatId | null;
  /** The bar is full but it is heads-up: no bullets, he plays like a maniac instead. */
  tiltBerserk: boolean;
  /** The human's body armor (item): 'none' = not worn this tournament, 'ready' = it will stop the next shot, 'broken' = it already stopped one. */
  armor: 'none' | 'ready' | 'broken';
  /** The human's X-Ray Glasses (item). */
  xray: XRayState;
  /** The human folded this hand and fast-forward is on: the rest of the hand plays out at speed (the view speeds its animations up too). */
  skipping: boolean;
  /** The Hustler's action skill Read. */
  read: ReadState;
  /** The Hustler's Swagger, 0..100; null when the character has no Swagger. */
  swagger: number | null;
  /** The Hustler's Hot Streak skill: bluffs that worked since he was last caught, and his Bluff stat (percent) with it; null without the skill. */
  hotStreak: { count: number; bluff: number; /** Overkill skill: the bonus (percent of the winnings) the next bluff that works pays; 0 below the Bluff cap. */ overkill: number } | null;
  /** The game is paused (pause menu): no timers run and the blind clock is stopped. */
  paused: boolean;
  tournament: TournamentState;
}

/** What Read tells you about an opponent's hand. */
export type ReadStrength = 'weak' | 'medium' | 'strong';

/** Read (the Hustler's action skill): once a hand, see how strong one opponent's hand is right now. */
export interface ReadState {
  /** The character has Read. */
  owned: boolean;
  /** It can be used right now (the human is in the hand, not folded, hasn't read this hand, somebody is in it with him). */
  canUse: boolean;
  /** Opponents in the hand who can be read (empty when it can't be used). */
  targets: SeatId[];
  /** Whom he read this hand and what he learned (null outside that hand). */
  seat: SeatId | null;
  strength: ReadStrength | null;
}

/** Swagger: +SWAGGER_WIN for a pot won without a showdown, -SWAGGER_CAUGHT when caught bluffing (bet or raised, then lost a showdown with one pair or less). */
export const SWAGGER_MAX = 100;
export const SWAGGER_WIN = 10;
export const SWAGGER_CAUGHT = 15;

/** X-Ray Glasses: once per tournament, before the flop, the human secretly sees one random opponent's hole cards. */
export interface XRayState {
  /** Worn this tournament. */
  owned: boolean;
  /** Uses left this tournament (0 or 1). */
  left: number;
  /** They can be used right now (the human is in a hand, before the flop, and somebody is in it with him). */
  canUse: boolean;
  /** Whose cards he saw this hand, and the cards (only the human's HUD shows them; null outside that hand). */
  seat: SeatId | null;
  hole: [Card, Card] | null;
}

export interface ShowdownResult {
  seat: SeatId;
  hole: [Card, Card];
  /** e.g. "Two pair, Kings and Fours". */
  handName: string;
  /** Chips won across all pots (0 if lost). */
  won: number;
}

export interface PokerEvents {
  /** Fired after every state change. Always a fresh object. */
  snapshot(s: PokerSnapshot): void;
  /** A player acted. `text` is the caption for the speech bubble, e.g. "Raise to 12". */
  action(seat: SeatId, record: ActionRecord, text: string): void;
  /** The dealer speaks (e.g. "How much would you like to buy in for?"). */
  dealer(text: string): void;
  /** New cards hit the board ('flop' = 3 cards at once). */
  board(street: Street, cards: Card[]): void;
  /** Hole cards have just been dealt (a new hand began). */
  dealt(button: SeatId, handNumber: number): void;
  /** The hand ended. `showdown` is empty when everyone else folded. */
  handComplete(winners: Array<{ seat: SeatId; won: number }>, showdown: ShowdownResult[]): void;
  /**
   * A player left the tournament. `how`: 'bust' (lost his last chips: fired when the hand's result has been shown, the seat then leaves the table),
   * 'shot' (fired together with `shot`; the victim's chips are looted by the Tilt Monster later, see `loot`), 'quit' (human stood up; not emitted, standUp() just returns).
   * `place` 1 = winner (the winner is NOT announced here: see tournamentOver). `prize` is what the place pays (0 for the human who quit or got shot).
   */
  eliminated(seat: SeatId, place: number, prize: number, how: EliminationKind): void;
  /** A blind level starts (also level 1 right after sitDown). Fired just before the hand it applies to is dealt. */
  blinds(level: BlindLevel, next: BlindLevel | null): void;
  /** The Tilt Monster takes the shot victim's whole stack. Fired at KILL_TIMELINE.down after `shot`; snapshots from then on show the moved chips. */
  loot(shooter: SeatId, victim: SeatId, amount: number): void;
  /**
   * The Fox's trick: before the first bet of a hand he steals one of the human's hole cards and swaps it for one of his own.
   * `taken` = the card he took from the human, `given` = the card the human got instead. The snapshot's `hole` already shows the new hand.
   * Fired while the game waits ~FOX_SWAP_MS before the betting starts. Optional for listeners.
   */
  cardSwap?(thief: SeatId, victim: SeatId, taken: Card, given: Card): void;
  /** The human's Swagger changed (new level 0..100, the change, and why, e.g. "Won without a showdown"). */
  swagger?(level: number, delta: number, reason: string): void;
  /** The Hustler's Smooth Bluff skill just kept a bluff from angering the Tilt Monster (at most once per hand). */
  smoothBluff?(): void;
  /** Hot Streak: a bluff worked ('up'), he was caught and it ended ('caught'), or Cold Blooded kept it alive ('saved'); the streak and Bluff (percent) now. */
  hotStreak?(count: number, bluff: number, how: 'up' | 'caught' | 'saved'): void;
  /** Overkill paid bonus chips for a bluff that worked. */
  overkill?(chips: number): void;
  /** The tournament is over for the human: he won, busted out, or was shot. Fired exactly once per tournament (never on standUp). The wallet is credited by the UI from `humanPrize`. */
  tournamentOver(result: TournamentResult): void;
  /** The Tilt Monster's bar changed. `level` is the new value 0..1, `delta` the change (negative = he calmed down), `cause` who/what moved it (null = time passing), `reason` a short caption, e.g. "Beaten by You". */
  tilt(level: number, delta: number, cause: SeatId | null, reason: string): void;
  /** The kill sequence starts now (see KILL_TIMELINE). The game is frozen for `durationMs` (= KILL_MS). The victim's snapshot seat is already `dead`, unless `blocked` is true: the human's body armor stops this bullet, nobody dies and the armor is 'broken'. */
  shot(shooter: SeatId, victim: SeatId, durationMs: number, blocked?: boolean): void;
  /** Emitted once, KILL_MS after `shot`, when the victim was the human. The human is no longer seated: phase is 'away', the stack is lost, standUp() returns 0. The UI sends the player back to the start with the starting chips. */
  playerKilled(): void;
}

export interface StandingRow {
  seat: SeatId;
  place: number;
  prize: number;
  how: EliminationKind | 'winner' | 'alive';
}
export interface TournamentResult {
  /** Best place first. 'alive' rows (players still in when the human went out) are ranked by chip count and `prize` is 0 for them. */
  standings: StandingRow[];
  humanPlace: number;
  /** Chips to credit to the wallet (0 unless the human finished in a paid place by busting out as 2nd or by winning). */
  humanPrize: number;
  humanHow: EliminationKind | 'winner';
  winner: SeatId | null;
  handsPlayed: number;
}

/* ---------------------------------------------------------------------- */
/*  The game object the HUD and the 3D scene talk to                      */
/* ---------------------------------------------------------------------- */

export interface IPokerGame {
  /** The wallet cost of a tournament (ENTRY_FEE); the caller takes it out of the wallet before sitDown(). */
  readonly entryFee: number;
  /** Latest snapshot (same object shape as the `snapshot` event). */
  getSnapshot(): PokerSnapshot;
  /**
   * Starts a new tournament: the human takes the chair, all six start with STARTING_STACK, level 1 begins, the first hand is dealt.
   * Valid when phase is 'away' or 'finished' (play again); throws otherwise.
   */
  sitDown(options?: { armor?: boolean; avoidance?: boolean; xray?: boolean; read?: boolean; swagger?: boolean; smoothBluff?: boolean; bluff?: number; hotStreak?: number; coldBlooded?: number; overkill?: number; bluffCap?: number }): void;
  /** Read (see ReadState) one opponent: returns what his hand looks like, or null when it can't be used now. */
  useRead(seat: SeatId): ReadStrength | null;
  /** Pauses / resumes the whole game: timers stop where they are and carry on from there, the blind clock stops too. */
  setPaused(on: boolean): void;
  /** Puts the X-Ray Glasses on (see XRayState): returns whose cards the human now sees, or null when they can't be used now. */
  useXray(): SeatId | null;
  /** Only valid while snapshot.toAct === 'player'. Illegal actions are repaired (e.g. a short raise becomes a call). */
  playerAct(action: PlayerAction): void;
  /**
   * Fast-forward after folding (on by default): once the human has folded, the AIs act at once, streets follow without pauses and the
   * result is shown briefly, so the next hand of the human comes quickly. Shots and eliminations still play at normal speed.
   */
  setFastForward(on: boolean): void;
  /** Instant AI turns (off by default): the AIs act with (almost) no thinking pause, in every hand. */
  setInstantAi(on: boolean): void;
  /**
   * The human leaves the tournament and the table: a hand in progress is folded, the buy-in is forfeit (no prize, no events except a snapshot).
   * Always returns 0 (kept for the old cash-out call sites). Safe in every phase, including 'finished' and 'away'.
   */
  standUp(): number;
  dispose(): void;
}

export type PokerGameFactory = (events: PokerEvents) => IPokerGame;
