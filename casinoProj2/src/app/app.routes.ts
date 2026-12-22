import { Routes } from '@angular/router';
import { MenuComponent } from './menu/menu.component';

export const routes: Routes = [
  { path: '', component: MenuComponent, title: 'Chaos Casino' },
  {
    path: 'characters',
    title: 'Choose your gambler',
    loadComponent: () =>
      import('./character-select/character-select.component').then((m) => m.CharacterSelectComponent),
  },
  {
    path: 'characters/:id/skills',
    title: 'Skill trees',
    loadComponent: () =>
      import('./character-select/skill-tree.component').then((m) => m.SkillTreeComponent),
  },
  {
    path: 'casino-floor',
    title: 'Casino floor',
    loadComponent: () =>
      import('./casino-floor/casino-floor.component').then((m) => m.CasinoFloorComponent),
  },
  {
    path: 'blackjack-3d',
    title: 'Blackjack 3D',
    loadComponent: () =>
      import('./blackjack-3d/blackjack-3d.component').then((m) => m.Blackjack3dComponent),
  },
  {
    path: 'fruit-wheel',
    title: 'Fruit wheel',
    loadComponent: () =>
      import('./fruit-wheel/fruit-wheel.component').then((m) => m.FruitWheelComponent),
  },
  {
    path: 'blackjack',
    title: 'Blackjack',
    loadComponent: () =>
      import('./blackjack/blackjack.component').then((m) => m.BlackjackComponent),
  },
  { path: '**', redirectTo: '' },
];
