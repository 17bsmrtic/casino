import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';

/** What one slot holds. Nothing can be collected yet, so every slot is empty for now. */
export interface InventorySlot {
  name: string;
  note?: string;
}

export const INVENTORY_SLOTS = 5;

interface Column {
  key: 'perks' | 'items' | 'curses';
  title: string;
  hint: string;
}

const COLUMNS: readonly Column[] = [
  { key: 'perks', title: 'Perks', hint: 'Lasting bonuses' },
  { key: 'items', title: 'Items', hint: 'Use them at the table' },
  { key: 'curses', title: 'Curses', hint: 'Bad luck you carry' },
];

/** The pause screen: an inventory with three columns (perks, items, curses) of five slots each. */
@Component({
  selector: 'app-inventory',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="back" (click)="close.emit()">
      <section class="panel" role="dialog" aria-modal="true" aria-label="Inventory" (click)="$event.stopPropagation()">
        <header>
          <h2>Inventory</h2>
          <button type="button" class="x" (click)="close.emit()">Close <kbd>Esc</kbd></button>
        </header>
        <div class="cols">
          @for (col of columns; track col.key) {
            <div class="col" [class]="'col ' + col.key">
              <h3>{{ col.title }}</h3>
              <p class="hint">{{ col.hint }}</p>
              <ol>
                @for (n of slotNumbers; track n) {
                  <li class="slot" [class.full]="!!slotOf(col.key, n)" [attr.aria-label]="col.title + ' slot ' + (n + 1) + ': ' + (slotOf(col.key, n)?.name ?? 'empty')">
                    @if (slotOf(col.key, n); as s) {
                      <span class="name">{{ s.name }}</span>
                      @if (s.note) { <span class="note">{{ s.note }}</span> }
                    } @else {
                      <span class="num">{{ n + 1 }}</span>
                    }
                  </li>
                }
              </ol>
              <p class="count">{{ countOf(col.key) }} / {{ max }}</p>
            </div>
          }
        </div>
      </section>
    </div>
  `,
  styles: `
    :host { position: absolute; inset: 0; z-index: 40; display: block; }
    .back { position: absolute; inset: 0; display: grid; place-items: center; padding: 1rem; background: rgba(6, 4, 3, 0.72); backdrop-filter: blur(3px); }
    .panel { width: min(52rem, 100%); max-height: 100%; overflow: auto; padding: 1.1rem 1.3rem 1.2rem; color: #f3ead6; background: linear-gradient(#1b130f, #120d0a); border: 1px solid #b9954a; border-radius: 14px; box-shadow: 0 18px 60px #000a; }
    header { display: flex; align-items: center; justify-content: space-between; gap: 1rem; margin-bottom: 0.9rem; }
    h2 { margin: 0; font: 400 1.7rem/1 'Bebas Neue', 'Oswald', Impact, sans-serif; letter-spacing: 0.12em; text-transform: uppercase; color: #e6c872; }
    .x { font: inherit; font-size: 0.85rem; color: #e8dcc0; background: transparent; border: 1px solid #6d5a33; border-radius: 8px; padding: 0.35rem 0.7rem; cursor: pointer; }
    .x:hover, .x:focus-visible { border-color: #e6c872; color: #fff; outline: none; }
    kbd { font: inherit; font-size: 0.72rem; margin-left: 0.3rem; padding: 0 0.3rem; border: 1px solid #6d5a33; border-radius: 4px; color: #b9a578; }
    .cols { display: grid; grid-template-columns: repeat(3, 1fr); gap: 0.9rem; }
    .col { padding: 0.7rem 0.7rem 0.6rem; background: #0f0a08; border: 1px solid #3a2c1c; border-radius: 10px; }
    .col h3 { margin: 0; font: 400 1.2rem/1.1 'Bebas Neue', 'Oswald', Impact, sans-serif; letter-spacing: 0.1em; text-transform: uppercase; }
    .perks h3 { color: #8fd18f; } .items h3 { color: #e6c872; } .curses h3 { color: #e0695f; }
    .hint { margin: 0.15rem 0 0.55rem; font-size: 0.72rem; color: #a69373; }
    ol { list-style: none; margin: 0; padding: 0; display: grid; gap: 0.4rem; }
    .slot { display: flex; flex-direction: column; justify-content: center; min-height: 2.9rem; padding: 0.35rem 0.6rem; border: 1px dashed #4a3a24; border-radius: 8px; background: #17100c; }
    .slot.full { border-style: solid; border-color: #b9954a; }
    .num { font-size: 0.8rem; color: #4f4130; }
    .name { font-weight: 600; font-size: 0.9rem; }
    .note { font-size: 0.72rem; color: #a69373; }
    .count { margin: 0.5rem 0 0; text-align: right; font-size: 0.72rem; color: #8a7857; }
    @media (max-width: 620px) {
      .cols { grid-template-columns: 1fr; gap: 0.6rem; }
      ol { grid-template-columns: repeat(5, 1fr); }
      .slot { min-height: 2.4rem; padding: 0.2rem; align-items: center; }
      .name { font-size: 0.7rem; text-align: center; } .note, .hint { display: none; }
    }
  `,
})
export class InventoryComponent {
  readonly perks = input<readonly (InventorySlot | null)[]>([]);
  readonly items = input<readonly (InventorySlot | null)[]>([]);
  readonly curses = input<readonly (InventorySlot | null)[]>([]);
  readonly close = output<void>();

  protected readonly columns = COLUMNS;
  protected readonly max = INVENTORY_SLOTS;
  protected readonly slotNumbers: readonly number[] = Array.from({ length: INVENTORY_SLOTS }, (_, i) => i);

  private listOf(key: Column['key']): readonly (InventorySlot | null)[] {
    return key === 'perks' ? this.perks() : key === 'items' ? this.items() : this.curses();
  }
  protected slotOf(key: Column['key'], n: number): InventorySlot | null {
    return this.listOf(key)[n] ?? null;
  }
  protected countOf(key: Column['key']): number {
    return this.listOf(key).slice(0, INVENTORY_SLOTS).filter((s) => s !== null).length;
  }
}
