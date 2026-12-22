import { Injectable, inject } from '@angular/core';
import { Router } from '@angular/router';
import { LoadingService } from './loading.service';

/** Everything the casino floor needs before the player walks in (the heavy 3D models and the painting). */
const PRELOAD = [
  'assets/tilt.glb',
  'assets/pug.glb',
  'assets/fox.glb',
  'assets/fish.glb',
  'assets/allan.glb',
  'assets/whale.glb',
  'assets/dogs-poker.jpg',
];

/** Starts the game: shows the loading bar while the game downloads, then drops the player onto the casino floor. */
@Injectable({ providedIn: 'root' })
export class GameStartService {
  private readonly router = inject(Router);
  private readonly loading = inject(LoadingService);
  private starting = false;

  async start(): Promise<void> {
    if (this.starting) return;
    this.starting = true;
    this.loading.begin();

    // 5% for starting, 15% for the code of the casino floor, 70% for the downloads; the floor itself finishes the last part
    let codeDone = 0;
    const assetFraction = new Array<number>(PRELOAD.length).fill(0);
    const update = (): void => {
      const assets = assetFraction.reduce((a, b) => a + b, 0) / PRELOAD.length;
      this.loading.set(0.05 + 0.15 * codeDone + 0.7 * assets);
    };
    update();

    const code = import('../casino-floor/casino-floor.component').then(() => {
      codeDone = 1;
      update();
    });
    const assets = PRELOAD.map((url, i) =>
      this.download(url, (f) => {
        assetFraction[i] = f;
        update();
      }),
    );

    try {
      await Promise.all([code, ...assets]);
    } catch (error) {
      console.warn('Preloading failed, loading the game anyway', error);
    }
    this.loading.set(0.92);
    try {
      await this.router.navigateByUrl('/casino-floor');
    } catch {
      this.loading.finish();
    } finally {
      this.starting = false;
    }
    // the casino floor calls loading.finish() once its scene stands
  }

  /** Download a file into the browser cache and report how far it is (0..1). Failures just count as done. */
  private async download(url: string, onProgress: (fraction: number) => void): Promise<void> {
    try {
      const response = await fetch(url);
      const total = Number(response.headers.get('content-length')) || 0;
      if (!response.body || !total) {
        await response.arrayBuffer();
      } else {
        const reader = response.body.getReader();
        let got = 0;
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          got += value.length;
          onProgress(Math.min(0.99, got / total));
        }
      }
    } catch {
      // the scene loads the file itself later; a failed warm-up must not block the game
    }
    onProgress(1);
  }
}
