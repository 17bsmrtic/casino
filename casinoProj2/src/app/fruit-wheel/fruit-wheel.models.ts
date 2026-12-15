export type FruitId = 'cherry' | 'lemon' | 'orange' | 'grape' | 'melon' | 'strawberry';

export interface Fruit {
  id: FruitId;
  name: string;
  emoji: string;
  /** Wedge colour on the wheel. */
  color: string;
  /** How many of the wheel's segments carry this fruit. */
  count: number;
  /** Pays this many chips for every chip staked (plus the stake back). */
  payout: number;
}

/**
 * Rarer fruits pay more. Payouts are set so the house keeps roughly 6-22% depending on the fruit:
 * return = count * (payout + 1) / 54.
 */
export const FRUITS: readonly Fruit[] = [
  { id: 'cherry', name: 'Cherry', emoji: '🍒', color: '#b3122f', count: 22, payout: 1 },
  { id: 'lemon', name: 'Lemon', emoji: '🍋', color: '#d9b81f', count: 14, payout: 2 },
  { id: 'orange', name: 'Orange', emoji: '🍊', color: '#e0701a', count: 8, payout: 5 },
  { id: 'grape', name: 'Grape', emoji: '🍇', color: '#6b2f9c', count: 5, payout: 9 },
  { id: 'melon', name: 'Watermelon', emoji: '🍉', color: '#1f8a4c', count: 3, payout: 16 },
  { id: 'strawberry', name: 'Strawberry', emoji: '🍓', color: '#d93a6e', count: 2, payout: 24 },
];

export const FRUIT_BY_ID: Readonly<Record<FruitId, Fruit>> = Object.fromEntries(
  FRUITS.map((f) => [f.id, f]),
) as Record<FruitId, Fruit>;

export const SEGMENT_COUNT = FRUITS.reduce((sum, f) => sum + f.count, 0); // 54

/** The wheel, clockwise from the pointer, with each fruit spread as evenly as possible. */
export const SEGMENTS: readonly FruitId[] = (() => {
  const keyed: Array<{ key: number; id: FruitId }> = [];
  FRUITS.forEach((fruit, fi) => {
    for (let k = 0; k < fruit.count; k++) {
      keyed.push({ key: (k + 0.5 + fi * 0.17) / fruit.count, id: fruit.id });
    }
  });
  keyed.sort((a, b) => a.key - b.key);
  return keyed.map((k) => k.id);
})();

export const EMPTY_BETS = (): Record<FruitId, number> => ({
  cherry: 0,
  lemon: 0,
  orange: 0,
  grape: 0,
  melon: 0,
  strawberry: 0,
});
