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
export type SeatId = 'pug' | 'tilt' | 'player' | 'fox' | 'fish';

/** Clockwise action order around the table (ascending physical chair index 0, 1, 4, 5, 8). */
export const SEAT_ORDER: readonly SeatId[] = ['pug', 'tilt', 'player', 'fox', 'fish'];
/** Physical chair index (0..8) of each participant at the poker table. */
export const SEAT_CHAIR: Readonly<Record<SeatId, number>> = { pug: 0, tilt: 1, player: 4, fox: 5, fish: 8 };
export const SEAT_NAME: Readonly<Record<SeatId, string>> = { pug: 'Old Pug', tilt: 'The Tilt Monster', player: 'You', fox: 'The Fox', fish: 'Little Fish' };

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

export const SMALL_BLIND = 1;
export const BIG_BLIND = 2;
export const MIN_BUY_IN = 50;
export const MAX_BUY_IN = 200;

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

export type Phase = 'away' | 'buyin' | 'dealing' | 'betting' | 'showdown' | 'between' | 'busted' | 'shooting';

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
  /** Shot dead by the Tilt Monster. Dead seats never play again until the human stands up and sits down again. true from the moment the shot is fired (see `shot`). */
  dead: boolean;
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
  /** The human ran out of chips and can rebuy or stand up. */
  busted(): void;
  /** The Tilt Monster's bar changed. `level` is the new value 0..1, `delta` the change (negative = he calmed down), `cause` who/what moved it (null = time passing), `reason` a short caption, e.g. "Beaten by You". */
  tilt(level: number, delta: number, cause: SeatId | null, reason: string): void;
  /** The kill sequence starts now (see KILL_TIMELINE). The game is frozen for `durationMs` (= KILL_MS). The victim's snapshot seat is already `dead`. */
  shot(shooter: SeatId, victim: SeatId, durationMs: number): void;
  /** Emitted once, KILL_MS after `shot`, when the victim was the human. The human is no longer seated: phase is 'away', the stack is lost, standUp() returns 0. The UI sends the player back to the start with the starting chips. */
  playerKilled(): void;
}

/* ---------------------------------------------------------------------- */
/*  The game object the HUD and the 3D scene talk to                      */
/* ---------------------------------------------------------------------- */

export interface IPokerGame {
  readonly minBuyIn: number;
  readonly maxBuyIn: number;
  /** Latest snapshot (same object shape as the `snapshot` event). */
  getSnapshot(): PokerSnapshot;
  /**
   * The human takes the empty chair with `buyIn` chips (the caller has already taken them out of the wallet).
   * The game then deals the first hand. Throws if buyIn is outside [minBuyIn, maxBuyIn].
   */
  sitDown(buyIn: number): void;
  /** Only valid while snapshot.toAct === 'player'. Illegal actions are repaired (e.g. a short raise becomes a call). */
  playerAct(action: PlayerAction): void;
  /** After busting (phase 'busted') the human can buy back in; same limits as sitDown. */
  rebuy(buyIn: number): void;
  /**
   * The human leaves the table. A hand in progress is folded. Returns the chips that go back to the wallet
   * (the stack, not counting chips already committed to the pot).
   */
  standUp(): number;
  dispose(): void;
}

export type PokerGameFactory = (events: PokerEvents) => IPokerGame;
