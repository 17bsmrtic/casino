/**
 * Skill trees, Borderlands 2 style: three trees per character, six tiers each. Tier N opens once 5 x (N - 1)
 * points are spent in the tiers above it in the same tree; the last tier holds the one-point capstone.
 * These are a planner for now: the points are not used by the poker game yet.
 */

export type SkillIcon =
  | 'eye' | 'stare' | 'mouth' | 'shield' | 'crown' | 'coin' | 'mask' | 'flame' | 'chart' | 'star'
  | 'hand' | 'target' | 'ace' | 'deck' | 'sleeve' | 'spark' | 'swap' | 'stack' | 'smoke' | 'river'
  | 'bubble' | 'needle' | 'cash' | 'heart' | 'chain' | 'gun' | 'badge' | 'puppet' | 'whisper' | 'handshake';

export interface Skill {
  id: string;
  name: string;
  /** 1..6 */
  tier: number;
  /** 0..2: where it sits in its tier row */
  col: number;
  maxRank: number;
  icon: SkillIcon;
  /** Flavour line shown in italics. */
  flavor?: string;
  /** What it does. `{v}` is replaced by the value at a rank (rank x perRank). */
  text: string;
  perRank?: number;
  /** Shown after the number, e.g. '%'. */
  unit?: string;
  capstone?: boolean;
}

export interface SkillTreeBranch {
  id: string;
  name: string;
  tagline: string;
  color: string;
  icon: SkillIcon;
  skills: Skill[];
}

export interface CharacterSkills {
  id: string;
  actionSkill: { name: string; icon: SkillIcon; text: string };
  /** Points to plan with: what a full run would earn. */
  points: number;
  trees: SkillTreeBranch[];
}

export const TIERS = 6;
export const POINTS_PER_TIER = 5;

export const HUSTLER_SKILLS: CharacterSkills = {
  id: 'hustler',
  actionSkill: {
    name: 'Read',
    icon: 'eye',
    text: 'Once a hand, see whether one opponent is holding something weak, medium or strong.',
  },
  points: 30,
  trees: [
    {
      id: 'con',
      name: 'Con Artist',
      tagline: 'Bluffing',
      color: '#d3ad5e',
      icon: 'mask',
      skills: [
        { id: 'poker-face', name: 'Poker Face', tier: 1, col: 0, maxRank: 5, icon: 'mask', text: 'Opponents misjudge your hand strength {v} more often.', perRank: 4, unit: '%', flavor: 'Nothing to see here.' },
        { id: 'cold-stare', name: 'Cold Stare', tier: 1, col: 2, maxRank: 5, icon: 'stare', text: 'Opponents are {v} more likely to fold to your raises.', perRank: 3, unit: '%' },
        { id: 'big-talker', name: 'Big Talker', tier: 2, col: 0, maxRank: 5, icon: 'mouth', text: 'Your all-ins make opponents {v} more likely to fold.', perRank: 4, unit: '%', flavor: 'All in. Obviously.' },
        { id: 'thick-skin', name: 'Thick Skin', tier: 2, col: 2, maxRank: 1, icon: 'shield', text: 'Getting caught bluffing no longer makes opponents call you more.' },
        { id: 'reputation', name: 'Reputation', tier: 3, col: 1, maxRank: 5, icon: 'crown', text: 'Each pot you win without a showdown gives +{v} fold chance for the rest of the run (up to 10 stacks).', perRank: 0.5, unit: '%', flavor: 'They\u2019ve heard about you.' },
        { id: 'fear-tax', name: 'Fear Tax', tier: 4, col: 0, maxRank: 5, icon: 'coin', text: 'When someone folds to your raise, take an extra {v} of the pot from their stack.', perRank: 4, unit: '%' },
        { id: 'read-the-room', name: 'Read the Room', tier: 4, col: 2, maxRank: 3, icon: 'eye', text: 'Read also shows one of their cards {v} of the time.', perRank: 15, unit: '%' },
        { id: 'snake-oil', name: 'Snake Oil', tier: 5, col: 0, maxRank: 5, icon: 'flame', text: 'Opponents believe you\u2019re holding a stronger hand {v} more often.', perRank: 3, unit: '%' },
        { id: 'momentum', name: 'Momentum', tier: 5, col: 2, maxRank: 5, icon: 'chart', text: 'Each pot won in a row gives +{v} fold chance. Resets when you lose one.', perRank: 2, unit: '%' },
        { id: 'long-con', name: 'The Long Con', tier: 6, col: 1, maxRank: 1, icon: 'star', capstone: true, text: 'Every fifth hand the whole table believes you have the nuts: they fold twice as often, and every fold pays your Fear Tax double.', flavor: 'Patience is a scam with good timing.' },
      ],
    },
    {
      id: 'mechanic',
      name: 'Card Mechanic',
      tagline: 'Cheating',
      color: '#d0463a',
      icon: 'ace',
      skills: [
        { id: 'quick-hands', name: 'Quick Hands', tier: 1, col: 0, maxRank: 5, icon: 'hand', text: 'Your chance of getting caught cheating is {v} lower.', perRank: 5, unit: '%', flavor: 'Faster than the eye.' },
        { id: 'marked-cards', name: 'Marked Cards', tier: 1, col: 2, maxRank: 5, icon: 'target', text: '{v} chance each hand to spot one opponent\u2019s marked card.', perRank: 4, unit: '%' },
        { id: 'sleeve-ace', name: 'Ace Up the Sleeve', tier: 2, col: 0, maxRank: 1, icon: 'sleeve', text: 'Start every table with an ace up your sleeve. Swap it for a hole card once.', flavor: 'It\u2019s always been there.' },
        { id: 'bottom-deal', name: 'Bottom Deal', tier: 2, col: 2, maxRank: 5, icon: 'deck', text: '{v} chance to be dealt a better starting hand.', perRank: 3, unit: '%' },
        { id: 'practiced', name: 'Practiced Hands', tier: 3, col: 1, maxRank: 5, icon: 'spark', text: 'Every cheat you get away with lowers your caught chance by {v} for the rest of the run.', perRank: 1, unit: '%' },
        { id: 'cold-deck', name: 'Cold Deck', tier: 4, col: 0, maxRank: 1, icon: 'swap', text: 'Once per table, swap the whole flop for three new cards.' },
        { id: 'deep-sleeves', name: 'Deep Sleeves', tier: 4, col: 2, maxRank: 3, icon: 'stack', text: 'Hold {v} extra card(s) up your sleeve.', perRank: 1 },
        { id: 'misdirection', name: 'Misdirection', tier: 5, col: 0, maxRank: 5, icon: 'smoke', text: 'When you\u2019re caught, {v} chance someone else takes the blame.', perRank: 8, unit: '%' },
        { id: 'second-deal', name: 'Second Deal', tier: 5, col: 2, maxRank: 5, icon: 'deck', text: '{v} chance to redraw a hole card you don\u2019t like.', perRank: 5, unit: '%' },
        { id: 'stacked-deck', name: 'Stacked Deck', tier: 6, col: 1, maxRank: 1, icon: 'river', capstone: true, text: 'Once per table, choose the river card.', flavor: 'The house always wins. You are the house.' },
      ],
    },
    {
      id: 'talker',
      name: 'Smooth Talker',
      tagline: 'Manipulation',
      color: '#a86ad6',
      icon: 'bubble',
      skills: [
        { id: 'small-talk', name: 'Small Talk', tier: 1, col: 0, maxRank: 5, icon: 'bubble', text: 'The Tilt Monster\u2019s bar fills {v} slower when you raise him.', perRank: 6, unit: '%', flavor: 'So, how about that weather?' },
        { id: 'needle', name: 'Needle', tier: 1, col: 2, maxRank: 5, icon: 'needle', text: 'Your taunts push an opponent\u2019s tilt {v} further.', perRank: 8, unit: '%' },
        { id: 'taunt', name: 'Taunt', tier: 2, col: 0, maxRank: 1, icon: 'whisper', text: 'Unlocks Taunt: once a hand, wind up one opponent so they play worse.' },
        { id: 'grease', name: 'Grease the Wheels', tier: 2, col: 2, maxRank: 5, icon: 'cash', text: 'Bribes cost {v} less.', perRank: 6, unit: '%' },
        { id: 'loyalty', name: 'Loyalty', tier: 3, col: 1, maxRank: 5, icon: 'heart', text: 'Characters you\u2019ve bribed are {v} less likely to bet against you.', perRank: 5, unit: '%', flavor: 'A friend in need is a friend you paid.' },
        { id: 'friends', name: 'Friends in Low Places', tier: 4, col: 0, maxRank: 5, icon: 'chain', text: '+{v} chips from every pot for each different character you\u2019ve bribed this run.', perRank: 1, unit: '%' },
        { id: 'instigator', name: 'Instigator', tier: 4, col: 2, maxRank: 5, icon: 'gun', text: 'The Tilt Monster is {v} more likely to shoot the player you last taunted.', perRank: 10, unit: '%' },
        { id: 'pit-boss', name: 'Pit Boss', tier: 5, col: 0, maxRank: 5, icon: 'badge', text: 'The Fox steals from other players instead of you {v} more often.', perRank: 12, unit: '%' },
        { id: 'human-shield', name: 'Human Shield', tier: 5, col: 2, maxRank: 1, icon: 'handshake', text: 'The first shot aimed at you each table hits your neighbour instead.' },
        { id: 'puppet-master', name: 'Puppet Master', tier: 6, col: 1, maxRank: 1, icon: 'puppet', capstone: true, text: 'Once per table, choose an opponent\u2019s next action.', flavor: 'Dance.' },
      ],
    },
  ],
};

export const SKILL_TREES: Readonly<Record<string, CharacterSkills>> = { hustler: HUSTLER_SKILLS };

/** Ranks spent per skill id. */
export type Allocation = Record<string, number>;

/** Points spent in a tree, optionally only in tiers above `belowTier`. */
export function treePoints(tree: SkillTreeBranch, alloc: Allocation, belowTier = TIERS + 1): number {
  let n = 0;
  for (const s of tree.skills) if (s.tier < belowTier) n += alloc[s.id] ?? 0;
  return n;
}

export function tierOpen(tree: SkillTreeBranch, alloc: Allocation, tier: number): boolean {
  return treePoints(tree, alloc, tier) >= (tier - 1) * POINTS_PER_TIER;
}

export function spent(skills: CharacterSkills, alloc: Allocation): number {
  return skills.trees.reduce((n, t) => n + treePoints(t, alloc), 0);
}

/** Can one rank be taken off this skill without stranding points in a deeper tier? */
export function canRemove(tree: SkillTreeBranch, alloc: Allocation, skill: Skill): boolean {
  if (!(alloc[skill.id] > 0)) return false;
  const next: Allocation = { ...alloc, [skill.id]: alloc[skill.id] - 1 };
  return tree.skills.every((s) => !(next[s.id] > 0) || tierOpen(tree, next, s.tier));
}

export function skillValue(skill: Skill, rank: number): string {
  if (skill.perRank === undefined) return '';
  const v = Math.round(skill.perRank * rank * 10) / 10;
  return `${v}${skill.unit ?? ''}`;
}

export function skillText(skill: Skill, rank: number): string {
  return skill.text.replace('{v}', skillValue(skill, Math.max(1, rank)));
}

const KEY = (id: string): string => `chaosCasino.skills.${id}`;

export function loadAllocation(id: string): Allocation {
  try {
    const raw = localStorage.getItem(KEY(id));
    if (raw) {
      const parsed = JSON.parse(raw) as unknown;
      if (parsed && typeof parsed === 'object') return parsed as Allocation;
    }
  } catch {
    /* ignore broken or blocked storage */
  }
  return {};
}

export function saveAllocation(id: string, alloc: Allocation): void {
  try {
    localStorage.setItem(KEY(id), JSON.stringify(alloc));
  } catch {
    /* not important */
  }
}
