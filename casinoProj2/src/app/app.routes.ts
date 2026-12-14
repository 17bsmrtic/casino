import { Routes } from '@angular/router';
import { MenuComponent } from './menu/menu.component';

export const routes: Routes = [
  { path: '', component: MenuComponent, title: 'Casino' },
  {
    path: 'blackjack-3d',
    title: 'Blackjack 3D',
    loadComponent: () =>
      import('./blackjack-3d/blackjack-3d.component').then((m) => m.Blackjack3dComponent),
  },
  {
    path: 'blackjack',
    title: 'Blackjack',
    loadComponent: () =>
      import('./blackjack/blackjack.component').then((m) => m.BlackjackComponent),
  },
  { path: '**', redirectTo: '' },
];
