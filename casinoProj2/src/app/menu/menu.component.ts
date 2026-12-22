import { ChangeDetectionStrategy, Component, HostListener, inject } from '@angular/core';
import { RouterLink } from '@angular/router';
import { GameStartService } from '../shared/game-start.service';

/** Title screen: Start Game shows a loading bar while the game downloads, then drops the player onto the casino floor. */
@Component({
  selector: 'app-menu',
  standalone: true,
  imports: [RouterLink],
  templateUrl: './menu.component.html',
  styleUrl: './menu.component.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class MenuComponent {
  private readonly game = inject(GameStartService);

  /** Enter also starts the game, as long as nothing else (a link, a button) has focus. */
  @HostListener('window:keydown.enter', ['$event'])
  protected onEnter(event: Event): void {
    const target = event.target as HTMLElement | null;
    if (target && target !== document.body && target.closest('a, button')) return;
    void this.game.start();
  }

  protected onStartClick(event: Event): void {
    event.preventDefault();
    void this.game.start();
  }
}
