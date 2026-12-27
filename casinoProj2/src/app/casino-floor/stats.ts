/**
 * The player's stats: percentage boosts, all +0% at the start, shown on the Stats sheet of the pause menu. Skills with a `stat`
 * raise them (skillStats in skill-trees.ts). The poker game uses Bluff; it does not read the four luck stats yet.
 */
export type StatId = 'preflopLuck' | 'flopLuck' | 'turnLuck' | 'riverLuck' | 'bluff';

export interface StatDef {
  id: StatId;
  name: string;
  text: string;
  /** Drawing in a 64 x 28 box: outlines in bone, `lit` filled in red. */
  sketch: string;
  lit: string;
}

export interface StatGroup {
  title: string;
  stats: readonly StatDef[];
}

/** Percentages, e.g. 5 = +5%. */
export type PlayerStats = Readonly<Record<StatId, number>>;

/** A roughly drawn board card, slot 0..4. */
const card = (i: number): string => {
  const x = 2.5 + i * 12.2;
  const lean = [0.6, -0.5, 0.9, -0.7, 0.4][i];
  return `M${x} ${5 + lean}l9.4 ${-lean * 1.4}l.5 17.4l-9.6 ${lean}Z`;
};
const cards = (...slots: number[]): string => slots.map(card).join('');

export const STATS: readonly StatGroup[] = [
  {
    title: 'Luck',
    stats: [
      {
        id: 'preflopLuck',
        name: 'Preflop Luck',
        text: 'Better odds of a good starting hand',
        sketch: 'M33 5l12 2.6l-4 18.6l-12.2-2.8Z',
        lit: 'M17.5 6.6l12-2.4l3.8 18.8l-12.2 2.6Z',
      },
      { id: 'flopLuck', name: 'Flop Luck', text: 'Better odds of hitting the flop', sketch: cards(3, 4), lit: cards(0, 1, 2) },
      { id: 'turnLuck', name: 'Turn Luck', text: 'Better odds that the turn helps you', sketch: cards(0, 1, 2, 4), lit: cards(3) },
      { id: 'riverLuck', name: 'River Luck', text: 'Better odds that the river helps you', sketch: cards(0, 1, 2, 3), lit: cards(4) },
    ],
  },
  {
    title: 'Nerve',
    stats: [
      {
        id: 'bluff',
        name: 'Bluff',
        text: 'They fold to your bluffs more often',
        sketch: 'M12 7C23 2 41 3 52 6.5C53 17 44 25 32.5 21.5C21 25.5 11.5 18 12 7Z',
        lit: 'M18 11.5l10 2.5c-2 3.5-8 3-10-2.5ZM46 11l-10 3c2 3.5 8 2.5 10-3Z',
      },
    ],
  },
];

export const blankStats = (): PlayerStats => ({ preflopLuck: 0, flopLuck: 0, turnLuck: 0, riverLuck: 0, bluff: 0 });

/** No stat goes above this many percent, wherever the boosts come from. The one number to change when balancing. */
export const STAT_CAP = 40;

/** Applies the cap: every total of boosts goes through here before it is shown or used. */
export function capStats(stats: PlayerStats): PlayerStats {
  const out = { ...stats };
  for (const id of Object.keys(out) as StatId[]) out[id] = Math.min(STAT_CAP, out[id]);
  return out;
}

export const statLabel = (value: number): string => `${value < 0 ? '\u2212' : '+'}${Math.abs(Math.round(value * 10) / 10)}%`;
