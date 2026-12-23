import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
} from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { RouterLink } from '@angular/router';
import { ComunioneStore } from '../../comunione-store';

interface VisitSummaryRow {
  familyId: string;
  title: string;
  total: number;
  today: number;
  lastVisitMs: number | null;
}

@Component({
  selector: 'app-visits',
  imports: [RouterLink, MatIconModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './visits.html',
})
export class Visits {
  protected readonly store = inject(ComunioneStore);
  private readonly startOfTodayMs = startOfLocalDay();

  protected readonly rows = computed<VisitSummaryRow[]>(() => {
    const byFamily = new Map<string, VisitSummaryRow>();
    for (const family of this.store.families()) {
      byFamily.set(family.id, {
        familyId: family.id,
        title: family.title,
        total: 0,
        today: 0,
        lastVisitMs: null,
      });
    }

    let anonymousRow: VisitSummaryRow | null = null;

    for (const visit of this.store.visits()) {
      if (!visit.familyId) {
        anonymousRow ??= {
          familyId: '',
          title: 'Ospiti anonimi (senza link)',
          total: 0,
          today: 0,
          lastVisitMs: null,
        };
        this.addToRow(anonymousRow, visit.createdAtMs);
        continue;
      }
      let row = byFamily.get(visit.familyId);
      if (!row) {
        row = {
          familyId: visit.familyId,
          title: 'Nucleo rimosso',
          total: 0,
          today: 0,
          lastVisitMs: null,
        };
        byFamily.set(visit.familyId, row);
      }
      this.addToRow(row, visit.createdAtMs);
    }

    if (anonymousRow) {
      byFamily.set('', anonymousRow);
    }

    return [...byFamily.values()].sort((a, b) => {
      const lastDiff = (b.lastVisitMs ?? 0) - (a.lastVisitMs ?? 0);
      if (lastDiff !== 0) return lastDiff;
      return a.title.localeCompare(b.title, 'it');
    });
  });

  protected readonly totalVisits = computed(() => this.store.visits().length);
  protected readonly todayVisits = computed(
    () =>
      this.store
        .visits()
        .filter((visit) => visit.createdAtMs >= this.startOfTodayMs).length,
  );
  protected readonly familiesSeen = computed(
    () =>
      new Set(
        this.store
          .visits()
          .filter((visit) => Boolean(visit.familyId))
          .map((visit) => visit.familyId),
      ).size,
  );
  protected readonly familiesNeverSeen = computed(
    () => this.rows().filter((row) => row.total === 0).length,
  );

  constructor() {
    effect(() => {
      if (this.store.isAdmin() && this.store.eventExists()) {
        this.store.ensureVisitsListener();
      }
    });
  }

  protected openAdmin(): void {
    this.store.openAdminModal();
  }

  protected formatLast(ms: number | null): string {
    if (!ms) return 'Mai aperto';
    return new Intl.DateTimeFormat('it-IT', {
      day: '2-digit',
      month: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    }).format(ms);
  }

  private addToRow(row: VisitSummaryRow, createdAtMs: number): void {
    row.total += 1;
    if (createdAtMs >= this.startOfTodayMs) {
      row.today += 1;
    }
    if (row.lastVisitMs === null || createdAtMs > row.lastVisitMs) {
      row.lastVisitMs = createdAtMs;
    }
  }
}

function startOfLocalDay(): number {
  const date = new Date();
  date.setHours(0, 0, 0, 0);
  return date.getTime();
}
