import { Injectable, signal } from '@angular/core';

/** The big loading screen that covers the title screen while the casino floor loads. It outlives the route change. */
@Injectable({ providedIn: 'root' })
export class LoadingService {
  readonly visible = signal(false);
  /** 0..1 */
  readonly progress = signal(0);
  /** True while the screen fades away. */
  readonly leaving = signal(false);

  private hideTimer: ReturnType<typeof setTimeout> | null = null;
  private fadeTimer: ReturnType<typeof setTimeout> | null = null;
  private safetyTimer: ReturnType<typeof setTimeout> | null = null;

  begin(): void {
    this.clearTimers();
    this.progress.set(0);
    this.leaving.set(false);
    this.visible.set(true);
    // never leave the player stuck behind a loading screen
    this.safetyTimer = setTimeout(() => this.finish(), 45000);
  }

  /** Progress only ever moves forward. */
  set(value: number): void {
    if (!this.visible()) return;
    this.progress.update((p) => Math.max(p, Math.min(1, value)));
  }

  finish(): void {
    if (!this.visible() || this.leaving()) return;
    if (this.safetyTimer) clearTimeout(this.safetyTimer);
    this.progress.set(1);
    this.fadeTimer = setTimeout(() => this.leaving.set(true), 350);
    this.hideTimer = setTimeout(() => this.visible.set(false), 950);
  }

  private clearTimers(): void {
    for (const t of [this.hideTimer, this.fadeTimer, this.safetyTimer]) if (t) clearTimeout(t);
    this.hideTimer = this.fadeTimer = this.safetyTimer = null;
  }
}
