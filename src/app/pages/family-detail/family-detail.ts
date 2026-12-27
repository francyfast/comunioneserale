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
import { combineLatest } from 'rxjs';
import { ComunioneStore } from '../../comunione-store';
import {
  ImageCropper,
  ImageCropperRequest,
} from '../../components/image-cropper/image-cropper';
import { getInitials, loadImageFile } from '../../image-utils';
import {
  FAMILY_PHOTO_CROP,
  FIELD_LIMITS,
  Participant,
  ParticipantNode,
  STANDARD_INTOLERANCES,
} from '../../models';

@Component({
  selector: 'app-family-detail',
  imports: [RouterLink, ReactiveFormsModule, MatIconModule, ImageCropper],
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

  protected readonly familyId = signal('');
  protected readonly photoFailed = signal(false);
  protected readonly failedAvatars = signal<Record<string, boolean>>({});
  protected readonly standardIntolerances = STANDARD_INTOLERANCES;
  protected readonly fieldLimits = FIELD_LIMITS;

  protected readonly family = computed(() =>
    this.store.getFamilyById(this.familyId()),
  );

  protected readonly canEdit = computed(() =>
    this.store.canEditFamily(this.family()),
  );

  protected readonly isFamilyLinkMode = computed(
    () =>
      !this.store.isAdmin() &&
      this.store.hasValidFamilyLink(this.family()),
  );

  protected readonly isSharedLinkMode = computed(
    () =>
      !this.store.isAdmin() &&
      !this.store.hasValidFamilyLink(this.family()) &&
      this.store.hasValidSharedLink(),
  );

  protected readonly tree = computed<ParticipantNode[]>(() => {
    const fam = this.family();
    if (!fam) return [];
    return this.store.getParticipantTree(fam.id);
  });

  // Admin shareable family link modal state
  protected readonly shareModalOpen = signal(false);
  protected readonly isGeneratingLink = signal(false);
  protected readonly shareUrl = computed(() => {
    const fam = this.family();
    return fam ? this.store.getFamilyShareUrl(fam) : '';
  });
  protected readonly whatsAppShareUrl = computed(() => {
    const fam = this.family();
    const url = this.shareUrl();
    if (!fam || !url) return '';
    const msg = `Ciao! Qui puoi confermare la partecipazione e le preferenze per la famiglia ${fam.title}: ${url}`;
    return `https://wa.me/?text=${encodeURIComponent(msg)}`;
  });
  protected readonly canNativeShare =
    typeof navigator !== 'undefined' && typeof navigator.share === 'function';

  // Participant detail / edit modal state
  protected readonly activeParticipant = signal<Participant | null>(null);
  protected readonly isNewParticipantDetails = signal(false);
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
  protected readonly cropperRequest = signal<ImageCropperRequest | null>(null);
  private cropperTarget: 'participant' | 'family' = 'participant';

  constructor() {
    combineLatest([this.route.paramMap, this.route.queryParamMap])
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(([params, queryParams]) => {
        const famId = params.get('famId') || '';
        const key = queryParams.get('key') || '';
        this.familyId.set(famId);
        this.photoFailed.set(false);
        if (famId && key) {
          this.store.registerFamilyKey(famId, key);
        }
      });
  }

  protected onEscape(): void {
    if (this.cropperRequest()) {
      this.onCropperCancelled();
    } else if (this.shareModalOpen()) {
      this.closeShareModal();
    } else if (this.editFamilyModalOpen()) {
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

  protected async openShareModal(): Promise<void> {
    const fam = this.family();
    if (!fam || !this.store.isAdmin()) return;
    this.shareModalOpen.set(true);
    if (!fam.editToken) {
      this.isGeneratingLink.set(true);
      try {
        await this.store.ensureFamilyEditToken(fam.id, false);
      } finally {
        this.isGeneratingLink.set(false);
      }
    }
  }

  protected closeShareModal(): void {
    this.shareModalOpen.set(false);
  }

  protected async regenerateShareLink(): Promise<void> {
    const fam = this.family();
    if (!fam || !this.store.isAdmin() || this.isGeneratingLink()) return;
    this.isGeneratingLink.set(true);
    try {
      await this.store.ensureFamilyEditToken(fam.id, true);
    } finally {
      this.isGeneratingLink.set(false);
    }
  }

  protected async copyShareLink(): Promise<void> {
    const url = this.shareUrl();
    if (!url) return;
    try {
      await navigator.clipboard.writeText(url);
      this.store.showToast('Link copiato negli appunti', 'success');
    } catch {
      this.store.showToast(
        'Copia manuale: seleziona il link qui sopra',
        'info',
      );
    }
  }

  protected async nativeShareLink(): Promise<void> {
    const fam = this.family();
    const url = this.shareUrl();
    if (!fam || !url || !this.canNativeShare) return;
    try {
      await navigator.share({
        title: `Prima Comunione - ${fam.title}`,
        text: `Conferma la partecipazione e le preferenze per la famiglia ${fam.title}:`,
        url,
      });
    } catch {
      // User dismissed share sheet
    }
  }

  protected setAttendance(participant: Participant, attending: boolean): void {
    const fam = this.family();
    if (!fam || !this.canEdit() || participant.attending === attending) return;
    void this.store.toggleAttendance(fam.id, participant.id, attending);
  }

  protected openDetailModal(participant: Participant, isNew = false): void {
    this.activeParticipant.set(participant);
    this.isNewParticipantDetails.set(isNew);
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

    if (this.canEdit()) {
      this.detailForm.enable({ emitEvent: false });
    } else {
      this.detailForm.disable({ emitEvent: false });
    }
  }

  protected closeDetailModal(): void {
    this.activeParticipant.set(null);
    this.isNewParticipantDetails.set(false);
    this.confirmDeleteId.set(null);
    this.participantPhotoError.set(null);
  }

  protected async onParticipantPhotoSelected(event: Event): Promise<void> {
    if (!this.canEdit()) return;
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;

    this.isProcessingParticipantPhoto.set(true);
    this.participantPhotoError.set(null);
    try {
      const source = await loadImageFile(file);
      this.cropperTarget = 'participant';
      this.cropperRequest.set({
        source,
        title: this.activeParticipant()?.name || 'Foto partecipante',
        shape: 'circle',
        outputWidth: 160,
        outputHeight: 160,
        quality: 0.72,
        maxChars: FIELD_LIMITS.participantPhotoMax - 2000,
      });
    } catch (err) {
      this.participantPhotoError.set(
        err instanceof Error ? err.message : 'Errore nel caricamento foto.',
      );
    } finally {
      this.isProcessingParticipantPhoto.set(false);
    }
  }

  protected onCropperConfirmed(dataUrl: string): void {
    if (this.cropperTarget === 'participant') {
      this.participantPhotoDraft.set(dataUrl);
      this.detailForm.controls.photoUrlInput.setValue('');
      this.participantPhotoError.set(null);
    } else {
      this.familyPhotoDraft.set(dataUrl);
      this.editFamilyForm.controls.photoUrlInput.setValue('');
      this.familyPhotoError.set(null);
    }
    this.cropperRequest.set(null);
  }

  protected onCropperCancelled(): void {
    this.cropperRequest.set(null);
  }

  protected applyParticipantPhotoUrl(): void {
    if (!this.canEdit()) return;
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
    if (!this.canEdit()) return;
    this.participantPhotoDraft.set('');
    this.detailForm.controls.photoUrlInput.setValue('');
    this.participantPhotoError.set(null);
  }

  protected isIntoleranceSelected(item: string): boolean {
    return this.selectedIntolerances().includes(item);
  }

  protected toggleIntolerance(item: string, event: Event): void {
    if (!this.canEdit()) return;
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
    if (!participant || !fam || !this.canEdit() || this.isSavingParticipant()) {
      return;
    }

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
          photoUrl: this.canEdit() ? finalPhoto : undefined,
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
    if (!participant || !fam || !this.store.isAdmin()) return;

    if (this.confirmDeleteId() !== participant.id) {
      this.confirmDeleteId.set(participant.id);
      return;
    }

    await this.store.deleteParticipant(fam.id, participant.id);
    this.closeDetailModal();
  }

  protected openAddModal(parent: Participant | null): void {
    if (!this.canEdit()) return;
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
    if (!fam || !name || !this.canEdit() || this.isAddingParticipant()) return;

    this.isAddingParticipant.set(true);
    try {
      const created = await this.store.addParticipant(
        fam.id,
        name,
        this.addParent()?.id ?? '',
      );
      if (created) {
        this.closeAddModal();
        this.openDetailModal(created, true);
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
      const source = await loadImageFile(file);
      this.cropperTarget = 'family';
      this.cropperRequest.set({
        source,
        title: this.family()?.title || 'Foto famiglia',
        shape: 'rect',
        outputWidth: FAMILY_PHOTO_CROP.outputWidth,
        outputHeight: FAMILY_PHOTO_CROP.outputHeight,
        quality: FAMILY_PHOTO_CROP.quality,
        maxChars: FIELD_LIMITS.familyPhotoCropMax,
      });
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
