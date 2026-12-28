/**
 * Skill trees, Borderlands 2 style: three trees per character, six tiers each. Tier N opens once 5 x (N - 1)
 * points are spent in the tiers above it in the same tree; the last tier holds the one-point capstone.
 * Mostly a planner for now: of the skills, only Scary Bluff (through the Bluff stat, see
 * skillStats), Smooth Bluff (see hasSkill) and Hot Streak, Cold Blooded, Overkill (see skillBonus) are used by the poker game so far.
 */

import { PlayerStats, StatId, blankStats, capStats } from '../casino-floor/stats';

export type SkillIcon =
  | 'eye' | 'stare' | 'mouth' | 'shield' | 'crown' | 'coin' | 'mask' | 'flame' | 'chart' | 'star'
  | 'hand' | 'target' | 'ace' | 'deck' | 'sleeve' | 'spark' | 'swap' | 'stack' | 'smoke' | 'river'
  | 'bubble' | 'needle' | 'cash' | 'heart' | 'chain' | 'gun' | 'badge' | 'puppet' | 'whisper' | 'handshake' | 'wink' | 'skull' | 'snow';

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
  /** The skill raises this stat by perRank percent per rank. */
  stat?: StatId;
}

export interface SkillTreeBranch {
  id: string;
  name: string;
  tagline: string;
  color: string;
  icon: SkillIcon;
  /** The tree's own resource that its skills build and spend (e.g. Swagger), if it has one. */
  resource?: { name: string; text: string };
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
      resource: {
        name: 'Swagger',
        text: 'A meter from 0 to 100. Win pots without a showdown to fill it. Getting caught bluffing drains it. Spend it on Trash Talk, or fill it to become The Legend.',
      },
      skills: [
        { id: 'poker-face', name: 'Poker Face', tier: 1, col: 0, maxRank: 5, icon: 'mask', text: 'Win a pot without a showdown: +{v} Swagger.', perRank: 4, flavor: 'Nothing to see here.' },
        { id: 'scary-bluff', name: 'Scary Bluff', tier: 1, col: 2, maxRank: 5, icon: 'skull', stat: 'bluff', text: '+{v} Bluff. The higher your Bluff stat, the more often opponents fold when you bluff.', perRank: 2, unit: '%', flavor: 'Go on. Call it.' },
        { id: 'smooth-bluff', name: 'Smooth Bluff', tier: 2, col: 0, maxRank: 1, icon: 'wink', text: 'Bluffing the Tilt Monster doesn\u2019t fill his bar. A bluff is any bet or raise with a weak hand.', flavor: 'Who, me?' },
        { id: 'trash-talk', name: 'Trash Talk', tier: 2, col: 2, maxRank: 5, icon: 'mouth', text: 'Spend 20 Swagger to get in an opponent\u2019s head: {v} chance they fold to your next bet, no matter what they hold.', perRank: 12, unit: '%', flavor: 'You sure about that?' },
        { id: 'hot-streak', name: 'Hot Streak', tier: 3, col: 1, maxRank: 3, icon: 'flame', text: 'Every bluff that works adds +{v} Bluff, and it keeps adding up until you get caught.', perRank: 3, unit: '%', flavor: 'Can\u2019t stop now.' },
        { id: 'fear-tax', name: 'Fear Tax', tier: 4, col: 0, maxRank: 5, icon: 'coin', text: 'When someone folds to your raise, take an extra {v} of the pot straight out of their stack. Cha-ching.', perRank: 4, unit: '%' },
        { id: 'double-down', name: 'Double Down Bluff', tier: 4, col: 1, maxRank: 1, icon: 'chart', text: 'Got called? Raise again. If they fold now, you win double. If they call, you lose everything you put in.', flavor: 'In for a penny.' },
        { id: 'thick-skin', name: 'Thick Skin', tier: 4, col: 2, maxRank: 5, icon: 'shield', text: 'Getting caught bluffing drains {v} less Swagger and angers the Tilt Monster less.', perRank: 10, unit: '%' },
        { id: 'cold-blooded', name: 'Cold Blooded', tier: 5, col: 0, maxRank: 5, icon: 'snow', text: 'When you get caught bluffing, {v} chance that your Hot Streak survives.', perRank: 10, unit: '%', flavor: 'Not even a blink.' },
        { id: 'overkill', name: 'Overkill', tier: 5, col: 2, maxRank: 5, icon: 'star', text: 'Hot Streak can push your Bluff past its cap. Every 1% over it pays {v} extra chips on your next bluff that works, up to double.', perRank: 1, unit: '%', flavor: 'Was that necessary? Yes.' },
        { id: 'the-legend', name: 'The Legend', tier: 6, col: 1, maxRank: 1, icon: 'crown', capstone: true, text: 'At full Swagger, become The Legend: for three hands everyone believes you hold the nuts. The AIs panic and fold to anything, Little Fish might faint, and the Tilt Monster won\u2019t dare raise you. Then your Swagger empties.', flavor: 'They\u2019ll be talking about this one for years.' },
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

/**
 * Makes a saved plan fit the current trees: unknown skills go, ranks are capped at their maximum, and points that sit in a tier
 * that is no longer open (because a tree was redesigned) are refunded, deepest tier first.
 */
export function sanitize(skills: CharacterSkills, alloc: Allocation): Allocation {
  const out: Allocation = {};
  for (const tree of skills.trees) {
    for (const sk of tree.skills) {
      const r = Math.min(sk.maxRank, Math.max(0, Math.floor(alloc[sk.id] ?? 0)));
      if (r > 0) out[sk.id] = r;
    }
    for (let changed = true; changed; ) {
      changed = false;
      for (const sk of [...tree.skills].sort((x, y) => y.tier - x.tier)) {
        if (out[sk.id] > 0 && !tierOpen(tree, out, sk.tier)) {
          delete out[sk.id];
          changed = true;
        }
      }
    }
  }
  // never more than the budget
  let over = spent(skills, out) - skills.points;
  for (const tree of skills.trees) {
    for (const sk of [...tree.skills].sort((x, y) => y.tier - x.tier)) {
      while (over > 0 && out[sk.id] > 0 && canRemove(tree, out, sk)) {
        out[sk.id]--;
        if (out[sk.id] === 0) delete out[sk.id];
        over--;
      }
    }
  }
  return out;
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

/** Does this character have at least one point in the skill (in a plan that is valid for the current trees)? */
export function hasSkill(id: string, skillId: string): boolean {
  const skills = SKILL_TREES[id];
  return skills !== undefined && (sanitize(skills, loadAllocation(id))[skillId] ?? 0) > 0;
}

/** What the skill gives at the rank this character has in it: rank x perRank, 0 when not learned. */
export function skillBonus(id: string, skillId: string): number {
  const skills = SKILL_TREES[id];
  const skill = skills?.trees.flatMap((t) => t.skills).find((s) => s.id === skillId);
  return skill ? (sanitize(skills, loadAllocation(id))[skillId] ?? 0) * (skill.perRank ?? 0) : 0;
}

/** The stats this character's skill points add up to (capped). */
export function skillStats(id: string): PlayerStats {
  const out = { ...blankStats() };
  const skills = SKILL_TREES[id];
  if (!skills) return out;
  const alloc = sanitize(skills, loadAllocation(id));
  for (const tree of skills.trees) for (const s of tree.skills) if (s.stat) out[s.stat] += (alloc[s.id] ?? 0) * (s.perRank ?? 0);
  return capStats(out);
}

export function saveAllocation(id: string, alloc: Allocation): void {
  try {
    localStorage.setItem(KEY(id), JSON.stringify(alloc));
  } catch {
    /* not important */
  }
}
