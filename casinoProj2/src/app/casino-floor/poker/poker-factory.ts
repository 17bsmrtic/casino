import { PokerEvents, IPokerGame } from './poker-types';
import { PokerGame, PokerOptions } from './poker-game';
import { createAI } from './poker-ai';

/**
 * Builds the freeze-out tournament game with the five computer characters (Old Pug, the Tilt Monster, the Fox, All-In Allan, Little Fish) wired in.
 * The pace (think / deal / street / showdown / elimination pauses, 2 minute blind levels) comes from `defaultOptions()` in poker-game.ts;
 * nothing is overridden here. `options` exists for tests and tools.
 */
export function createPokerGame(events: PokerEvents, options?: Partial<PokerOptions>): IPokerGame {
  const ais = {
    pug: createAI('pug'),
    tilt: createAI('tilt'),
    fish: createAI('fish'),
    fox: createAI('fox'),
    allan: createAI('allan'),
  };
  return new PokerGame(events, ais, options);
}
