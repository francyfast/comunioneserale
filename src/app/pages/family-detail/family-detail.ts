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
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { ComunioneStore } from '../../comunione-store';
import { compressImageFile, getInitials } from '../../image-utils';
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
  private readonly router = inject(Router);
  private readonly destroyRef = inject(DestroyRef);

  protected readonly familyId = signal('conti');
  protected readonly photoFailed = signal(false);
  protected readonly failedAvatars = signal<Record<string, boolean>>({});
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

  // Participant detail / edit modal state
  protected readonly activeParticipant = signal<Participant | null>(null);
  protected readonly tempIsChild = signal(false);
  protected readonly selectedIntolerances = signal<string[]>([]);
  protected readonly participantPhotoDraft = signal('');
  protected readonly participantPhotoError = signal<string | null>(null);
  protected readonly isProcessingParticipantPhoto = signal(false);
  protected readonly isSavingParticipant = signal(false);

  protected readonly detailForm = new FormGroup({
    name: new FormControl('', {
      nonNullable: true,
      validators: [
        Validators.required,
        Validators.maxLength(FIELD_LIMITS.participantNameMax),
      ],
    }),
    photoUrlInput: new FormControl('', { nonNullable: true }),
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

  // Add participant modal state (wrapped in FormGroup so ngSubmit prevents native reload!)
  protected readonly addModalOpen = signal(false);
  protected readonly addParent = signal<Participant | null>(null);
  protected readonly isAddingParticipant = signal(false);
  protected readonly addForm = new FormGroup({
    name: new FormControl('', {
      nonNullable: true,
      validators: [
        Validators.required,
        Validators.maxLength(FIELD_LIMITS.participantNameMax),
      ],
    }),
  });

  // Family edit modal state (Admin)
  protected readonly editFamilyModalOpen = signal(false);
  protected readonly familyPhotoDraft = signal('');
  protected readonly familyPhotoError = signal<string | null>(null);
  protected readonly isProcessingFamilyPhoto = signal(false);
  protected readonly isSavingFamily = signal(false);
  protected readonly confirmDeleteFamily = signal(false);
  protected readonly editFamilyForm = new FormGroup({
    title: new FormControl('', {
      nonNullable: true,
      validators: [
        Validators.required,
        Validators.maxLength(FIELD_LIMITS.familyTitleMax),
      ],
    }),
    photoUrlInput: new FormControl('', { nonNullable: true }),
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
    if (this.editFamilyModalOpen()) {
      this.closeEditFamilyModal();
    } else if (this.addModalOpen()) {
      this.closeAddModal();
    } else if (this.activeParticipant()) {
      this.closeDetailModal();
    }
  }

  protected initials(name: string): string {
    return getInitials(name);
  }

  protected markAvatarFailed(participantId: string): void {
    this.failedAvatars.update((prev) => ({ ...prev, [participantId]: true }));
  }

  protected setAttendance(participant: Participant, attending: boolean): void {
    const fam = this.family();
    if (!fam || participant.attending === attending) return;
    void this.store.toggleAttendance(fam.id, participant.id, attending);
  }

  protected openDetailModal(participant: Participant): void {
    this.activeParticipant.set(participant);
    this.confirmDeleteId.set(null);
    this.tempIsChild.set(participant.isChild);
    this.participantPhotoError.set(null);
    const currentPhoto = participant.photoUrl ?? '';
    this.participantPhotoDraft.set(currentPhoto);

    const standardSet = new Set<string>(STANDARD_INTOLERANCES);
    this.selectedIntolerances.set(
      participant.intolerances.filter((item) => standardSet.has(item)),
    );
    const extras = participant.intolerances.filter(
      (item) => !standardSet.has(item),
    );

    this.detailForm.setValue({
      name: participant.name,
      photoUrlInput: currentPhoto.startsWith('https://') ? currentPhoto : '',
      vegetarian: participant.vegetarian,
      otherIntolerances: extras.join(', '),
      notes: participant.notes,
    });
  }

  protected closeDetailModal(): void {
    this.activeParticipant.set(null);
    this.confirmDeleteId.set(null);
    this.participantPhotoError.set(null);
  }

  protected async onParticipantPhotoSelected(event: Event): Promise<void> {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;

    this.isProcessingParticipantPhoto.set(true);
    this.participantPhotoError.set(null);
    try {
      const dataUrl = await compressImageFile(file, {
        maxWidth: 160,
        maxHeight: 160,
        quality: 0.72,
        cropSquare: true,
        maxChars: FIELD_LIMITS.participantPhotoMax - 2000,
      });
      this.participantPhotoDraft.set(dataUrl);
      this.detailForm.controls.photoUrlInput.setValue('');
    } catch (err) {
      this.participantPhotoError.set(
        err instanceof Error ? err.message : 'Errore nel caricamento foto.',
      );
    } finally {
      this.isProcessingParticipantPhoto.set(false);
    }
  }

  protected applyParticipantPhotoUrl(): void {
    const url = this.detailForm.controls.photoUrlInput.value.trim();
    if (!url) return;
    if (!url.startsWith('https://')) {
      this.participantPhotoError.set("L'URL deve iniziare con https://");
      return;
    }
    this.participantPhotoError.set(null);
    this.participantPhotoDraft.set(url);
  }

  protected clearParticipantPhoto(): void {
    this.participantPhotoDraft.set('');
    this.detailForm.controls.photoUrlInput.setValue('');
    this.participantPhotoError.set(null);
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
    if (!participant || !fam || this.isSavingParticipant()) return;

    this.isSavingParticipant.set(true);
    try {
      const raw = this.detailForm.getRawValue();
      const extras = raw.otherIntolerances
        .split(',')
        .map((s) => s.trim())
        .filter((s) => s.length > 0);

      const urlDraft = raw.photoUrlInput.trim();
      const finalPhoto =
        urlDraft && urlDraft.startsWith('https://')
          ? urlDraft
          : this.participantPhotoDraft();

      const ok = await this.store.updateParticipantDetails(
        fam.id,
        participant.id,
        {
          name: this.store.isAdmin() ? raw.name : undefined,
          photoUrl: this.store.isAdmin() ? finalPhoto : undefined,
          isChild: this.tempIsChild(),
          vegetarian: raw.vegetarian,
          intolerances: [...this.selectedIntolerances(), ...extras],
          notes: raw.notes,
        },
      );

      if (ok) {
        this.failedAvatars.update((prev) => {
          const next = { ...prev };
          delete next[participant.id];
          return next;
        });
        this.closeDetailModal();
      }
    } finally {
      this.isSavingParticipant.set(false);
    }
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
    this.addForm.reset({ name: '' });
    this.addModalOpen.set(true);
  }

  protected closeAddModal(): void {
    this.addModalOpen.set(false);
    this.addParent.set(null);
  }

  protected async confirmAddParticipant(): Promise<void> {
    const fam = this.family();
    const name = this.addForm.controls.name.value.trim();
    if (!fam || !name || this.isAddingParticipant()) return;

    this.isAddingParticipant.set(true);
    try {
      const ok = await this.store.addParticipant(
        fam.id,
        name,
        this.addParent()?.id ?? '',
      );
      if (ok) {
        this.closeAddModal();
      }
    } finally {
      this.isAddingParticipant.set(false);
    }
  }

  protected openEditFamilyModal(): void {
    const fam = this.family();
    if (!fam || !this.store.isAdmin()) return;

    this.confirmDeleteFamily.set(false);
    this.familyPhotoError.set(null);
    this.familyPhotoDraft.set(fam.photoUrl);
    this.editFamilyForm.setValue({
      title: fam.title,
      photoUrlInput: fam.photoUrl.startsWith('https://') ? fam.photoUrl : '',
    });
    this.editFamilyModalOpen.set(true);
  }

  protected closeEditFamilyModal(): void {
    this.editFamilyModalOpen.set(false);
    this.confirmDeleteFamily.set(false);
    this.familyPhotoError.set(null);
  }

  protected async onFamilyPhotoSelected(event: Event): Promise<void> {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;

    this.isProcessingFamilyPhoto.set(true);
    this.familyPhotoError.set(null);
    try {
      const dataUrl = await compressImageFile(file, {
        maxWidth: 640,
        maxHeight: 420,
        quality: 0.74,
        cropSquare: false,
        maxChars: FIELD_LIMITS.familyPhotoMax - 5000,
      });
      this.familyPhotoDraft.set(dataUrl);
      this.editFamilyForm.controls.photoUrlInput.setValue('');
    } catch (err) {
      this.familyPhotoError.set(
        err instanceof Error ? err.message : 'Errore nel caricamento foto.',
      );
    } finally {
      this.isProcessingFamilyPhoto.set(false);
    }
  }

  protected applyFamilyPhotoUrl(): void {
    const url = this.editFamilyForm.controls.photoUrlInput.value.trim();
    if (!url) return;
    if (!url.startsWith('https://')) {
      this.familyPhotoError.set("L'URL deve iniziare con https://");
      return;
    }
    this.familyPhotoError.set(null);
    this.familyPhotoDraft.set(url);
  }

  protected clearFamilyPhoto(): void {
    this.familyPhotoDraft.set('');
    this.editFamilyForm.controls.photoUrlInput.setValue('');
    this.familyPhotoError.set(null);
  }

  protected async saveFamilyChanges(): Promise<void> {
    const fam = this.family();
    if (!fam || !this.store.isAdmin() || this.isSavingFamily()) return;

    const raw = this.editFamilyForm.getRawValue();
    const title = raw.title.trim();
    if (!title) return;

    const urlDraft = raw.photoUrlInput.trim();
    const finalPhoto =
      urlDraft && urlDraft.startsWith('https://')
        ? urlDraft
        : this.familyPhotoDraft();

    this.isSavingFamily.set(true);
    try {
      const ok = await this.store.updateFamily(fam.id, {
        title,
        photoUrl: finalPhoto,
      });
      if (ok) {
        this.photoFailed.set(false);
        this.closeEditFamilyModal();
      }
    } finally {
      this.isSavingFamily.set(false);
    }
  }

  protected async removeCurrentFamily(): Promise<void> {
    const fam = this.family();
    if (!fam || !this.store.isAdmin()) return;

    if (!this.confirmDeleteFamily()) {
      this.confirmDeleteFamily.set(true);
      return;
    }

    const ok = await this.store.deleteFamily(fam.id);
    if (ok) {
      this.closeEditFamilyModal();
      void this.router.navigate(['/']);
    }
  }
}
