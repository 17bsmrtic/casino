import { ChangeDetectionStrategy, Component, HostListener, OnInit, computed, inject, input, output, signal } from '@angular/core';
import { DomSanitizer, SafeHtml } from '@angular/platform-browser';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { GAMBLERS } from './characters';
import { SKILL_ICONS } from './skill-icons';
import {
  Allocation,
  CharacterSkills,
  POINTS_PER_TIER,
  SKILL_TREES,
  Skill,
  SkillIcon,
  SkillTreeBranch,
  TIERS,
  canRemove,
  loadAllocation,
  sanitize,
  saveAllocation,
  skillText,
  skillValue,
  spent,
  tierOpen,
  treePoints,
} from './skill-trees';

interface Hover {
  tree: SkillTreeBranch;
  skill: Skill;
}

/** A character's three skill trees, laid out like Borderlands 2: tiers open as you put points into a tree. */
@Component({
  selector: 'app-skill-tree',
  standalone: true,
  imports: [RouterLink],
  templateUrl: './skill-tree.component.html',
  styleUrl: './skill-tree.component.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class SkillTreeComponent implements OnInit {
  private readonly router = inject(Router);
  private readonly sanitizer = inject(DomSanitizer);

  private readonly routeId = inject(ActivatedRoute).snapshot.paramMap.get('id');
  /** Shown on top of another screen (the pause menu): Back closes it instead of navigating, Esc is left to the host. */
  readonly embedded = input(false);
  /** Whose trees (default: the route's id, else the Hustler). */
  readonly characterId = input<string | null>(null);
  /** Back was pressed while embedded. */
  readonly closed = output<void>();
  private readonly id = computed(() => this.characterId() ?? this.routeId ?? 'hustler');

  protected readonly tiers = Array.from({ length: TIERS }, (_, i) => i + 1);
  protected readonly cols = [0, 1, 2];
  protected readonly perTier = POINTS_PER_TIER;
  protected readonly data = computed<CharacterSkills>(() => SKILL_TREES[this.id()] ?? SKILL_TREES['hustler']);
  protected readonly gambler = computed(() => GAMBLERS.find((g) => g.id === this.data().id) ?? GAMBLERS[0]);
  protected readonly alloc = signal<Allocation>({});
  protected readonly hover = signal<Hover | null>(null);
  protected readonly left = computed(() => this.data().points - spent(this.data(), this.alloc()));
  private readonly iconCache = new Map<string, SafeHtml>();

  ngOnInit(): void {
    this.alloc.set(sanitize(this.data(), loadAllocation(this.data().id)));
  }

  protected icon(name: SkillIcon): SafeHtml {
    let s = this.iconCache.get(name);
    if (!s) {
      s = this.sanitizer.bypassSecurityTrustHtml(
        `<svg viewBox="0 0 32 32" width="100%" height="100%" fill="currentColor" aria-hidden="true" style="display:block"><path d="${SKILL_ICONS[name]}" /></svg>`,
      );
      this.iconCache.set(name, s);
    }
    return s;
  }

  protected skillAt(tree: SkillTreeBranch, tier: number, col: number): Skill | undefined {
    return tree.skills.find((s) => s.tier === tier && s.col === col);
  }

  protected rank(skill: Skill): number {
    return this.alloc()[skill.id] ?? 0;
  }

  protected points(tree: SkillTreeBranch): number {
    return treePoints(tree, this.alloc());
  }

  protected open(tree: SkillTreeBranch, tier: number): boolean {
    return tierOpen(tree, this.alloc(), tier);
  }

  /** 0..1 how far down the tree the invested points reach (capstone tier = full). */
  protected fill(tree: SkillTreeBranch): number {
    return Math.min(1, this.points(tree) / ((TIERS - 1) * POINTS_PER_TIER));
  }

  protected canAdd(tree: SkillTreeBranch, skill: Skill): boolean {
    return this.left() > 0 && this.rank(skill) < skill.maxRank && this.open(tree, skill.tier);
  }

  protected canTake(tree: SkillTreeBranch, skill: Skill): boolean {
    return canRemove(tree, this.alloc(), skill);
  }

  protected add(tree: SkillTreeBranch, skill: Skill): void {
    if (!this.canAdd(tree, skill)) return;
    this.commit({ ...this.alloc(), [skill.id]: this.rank(skill) + 1 });
  }

  protected remove(tree: SkillTreeBranch, skill: Skill, event?: Event): void {
    event?.preventDefault();
    if (!this.canTake(tree, skill)) return;
    const next = { ...this.alloc(), [skill.id]: this.rank(skill) - 1 };
    if (next[skill.id] <= 0) delete next[skill.id];
    this.commit(next);
  }

  protected click(tree: SkillTreeBranch, skill: Skill, event: MouseEvent): void {
    if (event.shiftKey) this.remove(tree, skill);
    else this.add(tree, skill);
  }

  protected resetTree(tree: SkillTreeBranch): void {
    const next = { ...this.alloc() };
    for (const s of tree.skills) delete next[s.id];
    this.commit(next);
  }

  protected resetAll(): void {
    this.commit({});
  }

  private commit(next: Allocation): void {
    this.alloc.set(next);
    saveAllocation(this.data().id, next);
  }

  // ---- tooltip text
  protected current(skill: Skill): string {
    const r = this.rank(skill);
    return r > 0 && skill.perRank !== undefined ? skillValue(skill, r) : '';
  }

  protected next(skill: Skill): string {
    const r = this.rank(skill);
    return r < skill.maxRank && skill.perRank !== undefined ? skillValue(skill, r + 1) : '';
  }

  /** Tooltip text with the tree's resource name (Swagger) picked out. */
  protected highlight(text: string, tree: SkillTreeBranch): string {
    const esc = text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    const res = tree.resource?.name;
    return res ? esc.split(res).join(`<b>${res}</b>`) : esc;
  }

  protected describe(skill: Skill): string {
    return skillText(skill, this.rank(skill));
  }

  protected needs(tree: SkillTreeBranch, tier: number): number {
    return Math.max(0, (tier - 1) * POINTS_PER_TIER - treePoints(tree, this.alloc(), tier));
  }

  @HostListener('window:keydown.escape')
  protected onEscape(): void {
    if (!this.embedded()) this.back();
  }

  protected back(): void {
    if (this.embedded()) this.closed.emit();
    else void this.router.navigateByUrl('/characters');
  }
}
