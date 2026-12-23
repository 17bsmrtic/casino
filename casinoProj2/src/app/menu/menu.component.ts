import { ChangeDetectionStrategy, Component, HostListener, inject } from '@angular/core';
import { Router, RouterLink } from '@angular/router';

/** Title screen: Start Game (or Enter) goes to the character select; its Ready button loads the game. */
@Component({
  selector: 'app-menu',
  standalone: true,
  imports: [RouterLink],
  templateUrl: './menu.component.html',
  styleUrl: './menu.component.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class MenuComponent {
  private readonly router = inject(Router);

  /** Enter also starts, as long as nothing else (a link, a button) has focus. */
  @HostListener('window:keydown.enter', ['$event'])
  protected onEnter(event: Event): void {
    const target = event.target as HTMLElement | null;
    if (target && target !== document.body && target.closest('a, button')) return;
    void this.router.navigateByUrl('/characters');
  }
}
