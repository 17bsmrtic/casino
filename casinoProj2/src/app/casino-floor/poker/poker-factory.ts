import { PokerEvents, IPokerGame } from './poker-types';
import { PokerGame } from './poker-game';
import { createAI } from './poker-ai';

/** Builds a Texas Hold'em game with the four computer characters wired in. */
export function createPokerGame(events: PokerEvents): IPokerGame {
  const ais = {
    pug: createAI('pug'),
    whale: createAI('whale'),
    fish: createAI('fish'),
    fox: createAI('fox'),
  };
  // a longer pause between streets, so every bet has time to be pushed forward before the chips are swept in
  return new PokerGame(events, ais, { streetMs: 1700 });
}
