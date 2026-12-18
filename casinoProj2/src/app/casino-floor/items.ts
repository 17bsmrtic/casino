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
