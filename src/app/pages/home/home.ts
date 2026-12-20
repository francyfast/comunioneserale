import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  computed,
  inject,
  signal,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormControl, ReactiveFormsModule } from '@angular/forms';
import { MatIconModule } from '@angular/material/icon';
import { RouterLink } from '@angular/router';
import { ComunioneStore } from '../../comunione-store';
import {
  EVENT_LOCATION,
  FamilyWithStats,
  HERO_CHILDREN_URL,
} from '../../models';

@Component({
  selector: 'app-home',
  imports: [RouterLink, ReactiveFormsModule, MatIconModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './home.html',
})
export class Home {
  protected readonly store = inject(ComunioneStore);
  private readonly destroyRef = inject(DestroyRef);

  protected readonly heroImageUrl = HERO_CHILDREN_URL;
  protected readonly location = EVENT_LOCATION;
  protected readonly heroImageFailed = signal(false);
  protected readonly failedPhotos = signal<Record<string, boolean>>({});

  protected readonly searchControl = new FormControl('', { nonNullable: true });
  protected readonly searchQuery = signal('');

  protected readonly filteredFamilies = computed<FamilyWithStats[]>(() => {
    const query = this.searchQuery().trim().toLowerCase();
    const list = this.store.familiesWithStats();
    if (!query) return list;
    return list.filter((family) => {
      const hay = `${family.title} ${family.searchKeywords} ${family.participants
        .map((p) => p.name)
        .join(' ')}`.toLowerCase();
      return hay.includes(query);
    });
  });

  constructor() {
    this.searchControl.valueChanges
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((value) => {
        this.searchQuery.set(value);
      });
  }

  protected markPhotoFailed(familyId: string): void {
    this.failedPhotos.update((prev) => ({ ...prev, [familyId]: true }));
  }

  protected clearSearch(): void {
    this.searchControl.setValue('');
  }

  protected statusLabel(family: FamilyWithStats): string {
    if (family.confirmedCount <= 0) return 'Da confermare';
    return family.confirmedCount === 1
      ? '1 confermato'
      : `${family.confirmedCount} confermati`;
  }

  protected tiltClass(family: FamilyWithStats): string {
    return `${family.tilt} hover:rotate-0`;
  }

  protected staggerClass(family: FamilyWithStats): string {
    if (!family.staggered) return '';
    return family.sortOrder === 1
      ? 'mt-6 md:mt-0 lg:mt-6'
      : 'mt-4 md:mt-0 lg:mt-4';
  }
}
