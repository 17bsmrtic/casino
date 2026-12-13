import { Routes } from '@angular/router';
import { MenuComponent } from './menu/menu.component';

export const routes: Routes = [
  { path: '', component: MenuComponent, title: 'Casino' },
  {
    path: 'blackjack',
    title: 'Blackjack',
    loadComponent: () =>
      import('./blackjack/blackjack.component').then((m) => m.BlackjackComponent),
  },
  { path: '**', redirectTo: '' },
];
