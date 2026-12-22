/**
 * The playable characters ("gamblers") shown on the character select screen.
 * Only The Rookie can be played for now; the rest are placeholders for future unlocks.
 */

/** How a locked character is shown in the 3D preview. */
export type Preview =
  | { kind: 'rookie' } // you: a stack of chips and two hole cards, since you play in first person
  | { kind: 'model'; url: string } // a rival from the table, shown as a dark silhouette while locked
  | { kind: 'mystery' }; // a brand-new character with no model yet: a glowing question mark

export interface Ability {
  /** e.g. "Passive", "Ability", "Branch". */
  slot: string;
  name: string;
  text: string;
}

export interface Gambler {
  id: string;
  name: string;
  /** Short line under the name, like Risk of Rain's subtitles. */
  title: string;
  /** Accent colour for the tile, the light on the pedestal and the panel. */
  color: string;
  locked: boolean;
  /** How it will be unlocked (shown while locked). */
  unlock?: string;
  description: string;
  /** 0..5 for the little stat bars. */
  stats: { aggression: number; luck: number; chaos: number; difficulty: number };
  abilities: Ability[];
  preview: Preview;
}

export const GAMBLERS: readonly Gambler[] = [
  {
    id: 'rookie',
    name: 'The Rookie',
    title: 'Fresh Meat',
    color: '#d3ad5e',
    locked: false,
    description:
      'Nobody at this table knows your name yet. No tricks up your sleeve, no reputation to protect: just your read, your nerve and whatever you pick up along the way.',
    stats: { aggression: 2, luck: 3, chaos: 1, difficulty: 1 },
    abilities: [
      { slot: 'Passive', name: 'Beginner\u2019s Luck', text: 'Nothing special. Every perk and item you find on a run is yours to combine.' },
      { slot: 'Ability', name: 'Keep Your Head Down', text: 'Plain old poker: check, call, raise, fold and go all-in.' },
      { slot: 'Branch', name: 'Skill tree', text: 'Coming soon.' },
    ],
    preview: { kind: 'rookie' },
  },
  {
    id: 'hustler',
    name: 'The Hustler',
    title: 'Smooth Operator',
    color: '#c9a24a',
    locked: true,
    unlock: 'Win a tournament without going to showdown in the final hand.',
    description: 'Reads people like a menu. Bluffs, cons and talks the table into folding.',
    stats: { aggression: 3, luck: 2, chaos: 2, difficulty: 3 },
    abilities: [
      { slot: 'Ability', name: 'Read', text: 'Once a hand, see whether an opponent is weak, medium or strong.' },
      { slot: 'Branch', name: 'Con Artist', text: 'Bluffing.' },
      { slot: 'Branch', name: 'Card Mechanic', text: 'Cheating.' },
      { slot: 'Branch', name: 'Smooth Talker', text: 'Manipulating the other players.' },
    ],
    preview: { kind: 'mystery' },
  },
  {
    id: 'degenerate',
    name: 'The Degenerate',
    title: 'One More Hand',
    color: '#e0503a',
    locked: true,
    unlock: 'Win 5 all-ins in a single run.',
    description: 'Lives on the edge of busting. Every all-in won makes the next one bigger.',
    stats: { aggression: 5, luck: 4, chaos: 3, difficulty: 2 },
    abilities: [{ slot: 'Ability', name: 'Hot Streak', text: 'All-in wins build a multiplier that resets when you lose one.' }],
    preview: { kind: 'mystery' },
  },
  {
    id: 'hitman',
    name: 'The Hitman',
    title: 'Professional Courtesy',
    color: '#9b2335',
    locked: true,
    unlock: 'Survive 3 shots from the Tilt Monster in one run.',
    description: 'Here for the money, stays for the violence. Turns the Tilt Monster\u2019s gun into a business.',
    stats: { aggression: 4, luck: 2, chaos: 5, difficulty: 4 },
    abilities: [{ slot: 'Ability', name: 'Contract', text: 'Once per table, choose who the Tilt Monster shoots next.' }],
    preview: { kind: 'mystery' },
  },
  {
    id: 'banker',
    name: 'The Banker',
    title: 'Compound Interest',
    color: '#5fa36b',
    locked: true,
    unlock: 'Finish a run with 5,000 chips banked.',
    description: 'Patient, boring and rich. Earns interest while everyone else gambles.',
    stats: { aggression: 1, luck: 2, chaos: 1, difficulty: 3 },
    abilities: [{ slot: 'Ability', name: 'Interest', text: 'Banked chips grow between tables.' }],
    preview: { kind: 'mystery' },
  },
  {
    id: 'fox',
    name: 'The Fox',
    title: 'Sticky Fingers',
    color: '#d9762b',
    locked: true,
    unlock: 'Catch the Fox stealing your cards 3 times.',
    description: 'Tall, shady and never where you left him. Your cards are his cards.',
    stats: { aggression: 3, luck: 3, chaos: 4, difficulty: 4 },
    abilities: [{ slot: 'Ability', name: 'Card Swap', text: 'Steal a hole card from another player and slip them one of yours.' }],
    preview: { kind: 'model', url: 'assets/fox.glb' },
  },
  {
    id: 'allan',
    name: 'All-In Allan',
    title: 'Daddy Needs New Shoes',
    color: '#c43c3c',
    locked: true,
    unlock: 'Bust All-In Allan 5 times.',
    description: 'Two moves: all-in or fold. He hasn\u2019t checked his bank balance since 1987.',
    stats: { aggression: 5, luck: 5, chaos: 4, difficulty: 2 },
    abilities: [{ slot: 'Ability', name: 'Shove', text: 'Pre-flop, every decent hand goes all-in.' }],
    preview: { kind: 'model', url: 'assets/allan.glb' },
  },
  {
    id: 'pug',
    name: 'Old Pug',
    title: 'Seen It All',
    color: '#b08a5a',
    locked: true,
    unlock: 'Win a heads-up against Old Pug.',
    description: 'Cardigan, coffee, cigarette. Watches you for forty years and remembers every hand.',
    stats: { aggression: 2, luck: 2, chaos: 1, difficulty: 5 },
    abilities: [{ slot: 'Ability', name: 'Old Reads', text: 'Learns how opponents play and punishes their habits.' }],
    preview: { kind: 'model', url: 'assets/pug.glb' },
  },
  {
    id: 'fish',
    name: 'Little Fish',
    title: 'Way Out of His Depth',
    color: '#4aa3c9',
    locked: true,
    unlock: 'Lose a pot to Little Fish holding 7-2.',
    description: 'Shaking, sweating and somehow still here. Nobody fears him, which is his whole trick.',
    stats: { aggression: 1, luck: 5, chaos: 2, difficulty: 5 },
    abilities: [{ slot: 'Ability', name: 'Too Small to Shoot', text: 'The Tilt Monster rarely bothers with him.' }],
    preview: { kind: 'model', url: 'assets/fish.glb' },
  },
  {
    id: 'whale',
    name: 'The Whale',
    title: 'Money Is No Object',
    color: '#6b7fd6',
    locked: true,
    unlock: 'Win a pot worth 1,000 chips.',
    description: 'Buys in big, plays loose and pays everyone off. Everybody wants a seat next to him.',
    stats: { aggression: 3, luck: 3, chaos: 2, difficulty: 3 },
    abilities: [{ slot: 'Ability', name: 'Deep Pockets', text: 'Starts every table with double chips.' }],
    preview: { kind: 'model', url: 'assets/whale.glb' },
  },
  {
    id: 'tilt',
    name: 'The Tilt Monster',
    title: 'Don\u2019t Tilt the Monster',
    color: '#ff3b1f',
    locked: true,
    unlock: 'Bust the Tilt Monster without anyone being shot.',
    description: 'A big angry brute with a pistol on the table and a temper on a hair trigger.',
    stats: { aggression: 5, luck: 1, chaos: 5, difficulty: 5 },
    abilities: [{ slot: 'Ability', name: 'Tilt', text: 'Every raise against him fills his bar. When it\u2019s full, someone gets shot.' }],
    preview: { kind: 'model', url: 'assets/tilt.glb' },
  },
];

const STORAGE_KEY = 'chaosCasino.gambler';

export function loadSelectedGambler(): string {
  try {
    const id = localStorage.getItem(STORAGE_KEY);
    if (id && GAMBLERS.some((g) => g.id === id && !g.locked)) return id;
  } catch {
    /* storage can be blocked; fall back to the default */
  }
  return 'rookie';
}

export function saveSelectedGambler(id: string): void {
  try {
    localStorage.setItem(STORAGE_KEY, id);
  } catch {
    /* not important */
  }
}
