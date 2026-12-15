export interface CasinoGame {
  id: string;
  name: string;
  description: string;
  /** A single character shown on the menu tile. */
  emblem: string;
  /** Route path, matching an entry in app.routes.ts. */
  path: string;
}

/**
 * Every game listed here appears in the menu.
 * To add a game: add an entry below, then add a route with the same path in app.routes.ts.
 */
export const GAMES: readonly CasinoGame[] = [
  {
    id: 'casino-floor',
    name: 'Casino floor',
    description: 'Walk around the casino in first person, then sit at the blackjack table or try the fruit wheel.',
    emblem: '♦',
    path: 'casino-floor',
  },
  {
    id: 'blackjack-3d',
    name: 'Blackjack 3D',
    description: 'Sit at a 3D table and play against a live dealer. Blackjack pays 3 to 2.',
    emblem: '♠',
    path: 'blackjack-3d',
  },
  {
    id: 'fruit-wheel',
    name: 'Fruit wheel',
    description: 'Bet on a fruit and spin the big wheel. The rarer the fruit, the bigger the payout.',
    emblem: '🍒',
    path: 'fruit-wheel',
  },
  {
    id: 'blackjack',
    name: 'Blackjack classic',
    description: 'The flat table view. Same rules, lighter on your graphics card.',
    emblem: '♥',
    path: 'blackjack',
  },
];
