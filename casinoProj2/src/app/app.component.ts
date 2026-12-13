import { Component } from '@angular/core';
import { RouterOutlet } from '@angular/router';
import { BlackjackComponent } from './blackjack/blackjack.component';
import { MenuComponent } from './menu/menu.component';

@Component({
  selector: 'app-root',
  imports: [BlackjackComponent, MenuComponent, RouterOutlet],
  templateUrl: './app.component.html',
  styleUrl: './app.component.css'
})
export class AppComponent {
  title = 'casinoProj2';
}
