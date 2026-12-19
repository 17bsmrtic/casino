/** Items and perks come in four tiers. Each tier has its own border colour. */
export type Tier = 'common' | 'uncommon' | 'rare' | 'legendary';

export const TIERS: Readonly<Record<Tier, { label: string; color: string }>> = {
  common: { label: 'Common', color: '#9a9a9a' }, // grey
  uncommon: { label: 'Uncommon', color: '#4caf50' }, // green
  rare: { label: 'Rare', color: '#3d8bff' }, // blue
  legendary: { label: 'Legendary', color: '#e6b422' }, // gold
};

export type ItemKind = 'perk' | 'item' | 'curse';

export interface ItemDef {
  id: string;
  name: string;
  tier: Tier;
  kind: ItemKind;
  /** What it does, in one or two sentences. */
  description: string;
  /** Picture, relative to the site root. */
  image: string;
}

/** Common item: stops one of the Tilt Monster's bullets per tournament. */
export const BODY_ARMOR: ItemDef = {
  id: 'body-armor',
  name: 'Body Armor',
  tier: 'common',
  kind: 'item',
  description: 'Blocks one shot from the Tilt Monster, then breaks. It is repaired when you start the next tournament, but only stops one shot per tournament.',
  image: 'assets/items/body-armor.svg',
};

/** Common perk: one random opponent at each tournament wants nothing to do with you. */
export const AVOIDANCE: ItemDef = {
  id: 'avoidance',
  name: 'Avoidance',
  tier: 'common',
  kind: 'perk',
  description:
    'One random player at the tournament table avoids every hand you are in: they only check or fold while you are still in the hand. You are not told who it is, and a new player is picked each time you sit down for a tournament. Bosses like the Tilt Monster are immune.',
  image: 'assets/items/avoidance.png',
};

/** Uncommon item: once per tournament, a secret look at one opponent's cards before the flop. */
export const XRAY_GLASSES: ItemDef = {
  id: 'xray-glasses',
  name: 'X-Ray Glasses',
  tier: 'uncommon',
  kind: 'item',
  description:
    "Once per tournament, put them on before the flop (button or X key) to see one random opponent's hole cards for that hand. Only you see them. They recharge when you start the next tournament.",
  image: 'assets/items/xray-glasses.svg',
};
