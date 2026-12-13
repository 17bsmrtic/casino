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
    id: 'blackjack',
    name: 'Blackjack',
    description: 'Beat the dealer to 21. Blackjack pays 3 to 2.',
    emblem: '♠',
    path: 'blackjack',
  },
];
