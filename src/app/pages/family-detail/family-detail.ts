import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  computed,
  inject,
  signal,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import {
  FormControl,
  FormGroup,
  ReactiveFormsModule,
  Validators,
} from '@angular/forms';
import { MatIconModule } from '@angular/material/icon';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { ComunioneStore } from '../../comunione-store';
import {
  FIELD_LIMITS,
  Participant,
  ParticipantNode,
  STANDARD_INTOLERANCES,
} from '../../models';

@Component({
  selector: 'app-family-detail',
  imports: [RouterLink, ReactiveFormsModule, MatIconModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './family-detail.html',
  host: {
    '(document:keydown.escape)': 'onEscape()',
  },
})
export class FamilyDetail {
  protected readonly store = inject(ComunioneStore);
  private readonly route = inject(ActivatedRoute);
  private readonly destroyRef = inject(DestroyRef);

  protected readonly familyId = signal('conti');
  protected readonly photoFailed = signal(false);
  protected readonly standardIntolerances = STANDARD_INTOLERANCES;
  protected readonly fieldLimits = FIELD_LIMITS;

  protected readonly family = computed(
    () =>
      this.store.getFamilyById(this.familyId()) ??
      this.store.familiesWithStats()[0],
  );

  protected readonly tree = computed<ParticipantNode[]>(() => {
    const fam = this.family();
    if (!fam) return [];
    return this.store.getParticipantTree(fam.id);
  });

  protected readonly activeParticipant = signal<Participant | null>(null);
  protected readonly tempIsChild = signal(false);
  protected readonly selectedIntolerances = signal<string[]>([]);

  protected readonly detailForm = new FormGroup({
    vegetarian: new FormControl(false, { nonNullable: true }),
    otherIntolerances: new FormControl('', {
      nonNullable: true,
      validators: [Validators.maxLength(200)],
    }),
    notes: new FormControl('', {
      nonNullable: true,
      validators: [Validators.maxLength(FIELD_LIMITS.notesMax)],
    }),
  });

  protected readonly addModalOpen = signal(false);
  protected readonly addParent = signal<Participant | null>(null);
  protected readonly addNameControl = new FormControl('', {
    nonNullable: true,
    validators: [
      Validators.required,
      Validators.maxLength(FIELD_LIMITS.participantNameMax),
    ],
  });

  protected readonly confirmDeleteId = signal<string | null>(null);

  constructor() {
    this.route.paramMap
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((params) => {
        const fam = params.get('famId') || 'conti';
        this.familyId.set(fam);
        this.photoFailed.set(false);
      });
  }

  protected onEscape(): void {
    if (this.addModalOpen()) {
      this.closeAddModal();
    } else if (this.activeParticipant()) {
      this.closeDetailModal();
    }
  }

  protected toggleAttendance(participant: Participant, event: Event): void {
    const fam = this.family();
    if (!fam) return;
    const input = event.target as HTMLInputElement;
    void this.store.toggleAttendance(fam.id, participant.id, input.checked);
  }

  protected openDetailModal(participant: Participant): void {
    this.activeParticipant.set(participant);
    this.confirmDeleteId.set(null);
    this.tempIsChild.set(participant.isChild);

    const standardSet = new Set<string>(STANDARD_INTOLERANCES);
    this.selectedIntolerances.set(
      participant.intolerances.filter((item) => standardSet.has(item)),
    );
    const extras = participant.intolerances.filter(
      (item) => !standardSet.has(item),
    );

    this.detailForm.setValue({
      vegetarian: participant.vegetarian,
      otherIntolerances: extras.join(', '),
      notes: participant.notes,
    });
  }

  protected closeDetailModal(): void {
    this.activeParticipant.set(null);
    this.confirmDeleteId.set(null);
  }

  protected isIntoleranceSelected(item: string): boolean {
    return this.selectedIntolerances().includes(item);
  }

  protected toggleIntolerance(item: string, event: Event): void {
    const checked = (event.target as HTMLInputElement).checked;
    this.selectedIntolerances.update((current) => {
      if (checked) {
        return current.includes(item) ? current : [...current, item];
      }
      return current.filter((x) => x !== item);
    });
  }

  protected async saveDetails(): Promise<void> {
    const participant = this.activeParticipant();
    const fam = this.family();
    if (!participant || !fam) return;

    const raw = this.detailForm.getRawValue();
    const extras = raw.otherIntolerances
      .split(',')
      .map((s) => s.trim())
      .filter((s) => s.length > 0);

    await this.store.updateParticipantDetails(fam.id, participant.id, {
      isChild: this.tempIsChild(),
      vegetarian: raw.vegetarian,
      intolerances: [...this.selectedIntolerances(), ...extras],
      notes: raw.notes,
    });
    this.closeDetailModal();
  }

  protected async removeActiveParticipant(): Promise<void> {
    const participant = this.activeParticipant();
    const fam = this.family();
    if (!participant || !fam) return;

    if (this.confirmDeleteId() !== participant.id) {
      this.confirmDeleteId.set(participant.id);
      return;
    }

    await this.store.deleteParticipant(fam.id, participant.id);
    this.closeDetailModal();
  }

  protected openAddModal(parent: Participant | null): void {
    this.addParent.set(parent);
    this.addNameControl.setValue('');
    this.addModalOpen.set(true);
  }

  protected closeAddModal(): void {
    this.addModalOpen.set(false);
    this.addParent.set(null);
  }

  protected async confirmAddParticipant(): Promise<void> {
    const fam = this.family();
    const name = this.addNameControl.value.trim();
    if (!fam || !name) return;

    await this.store.addParticipant(fam.id, name, this.addParent()?.id ?? '');
    this.closeAddModal();
  }
}
