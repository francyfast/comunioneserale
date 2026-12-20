import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  signal,
} from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { RouterLink } from '@angular/router';
import { ComunioneStore } from '../../comunione-store';
import { getInitials } from '../../image-utils';
import { SummaryGroup } from '../../models';

const GROUP_TITLES: Record<SummaryGroup, string> = {
  totale: 'Totale Partecipanti',
  adulti: 'Adulti',
  bambini: 'Bambini',
  vegetariani: 'Vegetariani',
  intolleranti: 'Intolleranti',
};

@Component({
  selector: 'app-summary',
  imports: [RouterLink, MatIconModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './summary.html',
})
export class Summary {
  protected readonly store = inject(ComunioneStore);
  protected readonly selectedGroup = signal<SummaryGroup>('totale');

  protected readonly groupHeading = computed(
    () => `Elenco: ${GROUP_TITLES[this.selectedGroup()]}`,
  );

  protected readonly filteredParticipants = computed(() => {
    const group = this.selectedGroup();
    const list = this.store.confirmedParticipants();
    switch (group) {
      case 'adulti':
        return list.filter((p) => !p.isChild);
      case 'bambini':
        return list.filter((p) => p.isChild);
      case 'vegetariani':
        return list.filter((p) => p.vegetarian);
      case 'intolleranti':
        return list.filter((p) => p.intolerances.length > 0);
      default:
        return list;
    }
  });

  protected selectGroup(group: SummaryGroup): void {
    this.selectedGroup.set(group);
  }

  protected primaryTagLabel(item: {
    intolerances: string[];
    vegetarian: boolean;
    isChild: boolean;
  }): string {
    if (item.intolerances.length > 0) {
      return `No ${item.intolerances.join(', ')}`;
    }
    if (item.vegetarian) return 'Vegetariano';
    return item.isChild ? 'Bambino' : 'Adulto';
  }

  protected primaryTagKind(item: {
    intolerances: string[];
    vegetarian: boolean;
  }): 'intol' | 'veg' | 'default' {
    if (item.intolerances.length > 0) return 'intol';
    if (item.vegetarian) return 'veg';
    return 'default';
  }

  protected readonly failedAvatars = signal<Record<string, boolean>>({});

  protected markAvatarFailed(participantId: string): void {
    this.failedAvatars.update((prev) => ({ ...prev, [participantId]: true }));
  }

  protected initials(name: string): string {
    return getInitials(name);
  }

  protected countLabel(count: number): string {
    return count === 1 ? '1 nome' : `${count} nomi`;
  }
}
