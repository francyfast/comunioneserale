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
  ImageCropper,
  ImageCropperRequest,
} from '../../components/image-cropper/image-cropper';
import { loadImageFile } from '../../image-utils';
import {
  EVENT_LOCATION,
  FIELD_LIMITS,
  FamilyWithStats,
  HERO_CHILDREN_URL,
} from '../../models';

@Component({
  selector: 'app-home',
  imports: [RouterLink, ReactiveFormsModule, MatIconModule, ImageCropper],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './home.html',
  host: {
    '(document:keydown.escape)': 'onEscape()',
  },
})
export class Home {
  protected readonly store = inject(ComunioneStore);
  private readonly route = inject(ActivatedRoute);
  private readonly destroyRef = inject(DestroyRef);

  protected readonly heroImageUrl = HERO_CHILDREN_URL;
  protected readonly location = EVENT_LOCATION;
  protected readonly fieldLimits = FIELD_LIMITS;
  protected readonly heroImageFailed = signal(false);
  protected readonly failedPhotos = signal<Record<string, boolean>>({});

  protected readonly searchControl = new FormControl('', { nonNullable: true });
  protected readonly searchQuery = signal('');

  // Admin modal for creating or editing a family (name + photo)
  protected readonly familyModalOpen = signal(false);
  protected readonly editingFamilyId = signal<string | null>(null);
  protected readonly familyPhotoDraft = signal('');
  protected readonly familyPhotoError = signal<string | null>(null);
  protected readonly isProcessingPhoto = signal(false);
  protected readonly isSavingFamily = signal(false);
  protected readonly confirmDeleteFamily = signal(false);
  protected readonly cropperRequest = signal<ImageCropperRequest | null>(null);
  protected readonly familyForm = new FormGroup({
    title: new FormControl('', {
      nonNullable: true,
      validators: [
        Validators.required,
        Validators.maxLength(FIELD_LIMITS.familyTitleMax),
      ],
    }),
    photoUrlInput: new FormControl('', { nonNullable: true }),
  });

  protected readonly invalidTokenNotice = computed(() => {
    const key = this.store.activeTokenKey();
    if (!key || this.store.isLoadingCloud() || !this.store.eventExists()) {
      return false;
    }
    return !this.store.linkedFamily();
  });

  protected readonly filteredFamilies = computed<FamilyWithStats[]>(() => {
    const query = this.searchQuery().trim().toLowerCase();
    const list = this.store.familiesWithStats();
    const filtered = !query
      ? list
      : list.filter((family) => {
          const hay = `${family.title} ${family.searchKeywords} ${family.participants
            .map((p) => p.name)
            .join(' ')}`.toLowerCase();
          return hay.includes(query);
        });

    const linkedId = this.store.linkedFamily()?.id;
    if (!linkedId) return filtered;
    return [...filtered].sort((a, b) => {
      if (a.id === linkedId) return -1;
      if (b.id === linkedId) return 1;
      return 0;
    });
  });

  constructor() {
    this.route.queryParamMap
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((queryParams) => {
        const key = queryParams.get('key') || '';
        if (key) {
          this.store.registerTokenKey(key);
        }
      });

    this.searchControl.valueChanges
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((value) => {
        this.searchQuery.set(value);
      });
  }

  protected onEscape(): void {
    if (this.cropperRequest()) {
      this.cropperRequest.set(null);
    } else if (this.familyModalOpen()) {
      this.closeFamilyModal();
    }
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

  protected isLinkedFamily(family: FamilyWithStats): boolean {
    return this.store.hasValidFamilyLink(family);
  }

  protected tiltClass(family: FamilyWithStats): string {
    if (this.isLinkedFamily(family)) {
      return 'rotate-0 z-10';
    }
    return `${family.tilt} hover:rotate-0`;
  }

  protected staggerClass(family: FamilyWithStats): string {
    if (this.isLinkedFamily(family)) return '';
    if (!family.staggered) return '';
    return family.sortOrder === 1
      ? 'mt-6 md:mt-0 lg:mt-6'
      : 'mt-4 md:mt-0 lg:mt-4';
  }

  protected openCreateFamilyModal(): void {
    if (!this.store.isAdmin()) return;
    this.editingFamilyId.set(null);
    this.confirmDeleteFamily.set(false);
    this.familyPhotoError.set(null);
    this.familyPhotoDraft.set('');
    this.familyForm.setValue({ title: '', photoUrlInput: '' });
    this.familyModalOpen.set(true);
  }

  protected openEditFamilyModal(
    family: FamilyWithStats,
    event: Event,
  ): void {
    event.preventDefault();
    event.stopPropagation();
    if (!this.store.isAdmin()) return;

    this.editingFamilyId.set(family.id);
    this.confirmDeleteFamily.set(false);
    this.familyPhotoError.set(null);
    this.familyPhotoDraft.set(family.photoUrl);
    this.familyForm.setValue({
      title: family.title,
      photoUrlInput: family.photoUrl.startsWith('https://')
        ? family.photoUrl
        : '',
    });
    this.familyModalOpen.set(true);
  }

  protected closeFamilyModal(): void {
    this.familyModalOpen.set(false);
    this.editingFamilyId.set(null);
    this.confirmDeleteFamily.set(false);
    this.familyPhotoError.set(null);
  }

  protected async onFamilyPhotoSelected(event: Event): Promise<void> {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;

    this.isProcessingPhoto.set(true);
    this.familyPhotoError.set(null);
    try {
      const source = await loadImageFile(file);
      this.cropperRequest.set({
        source,
        title: 'Foto famiglia',
        shape: 'rect',
        outputWidth: 640,
        outputHeight: 420,
        quality: 0.74,
        maxChars: FIELD_LIMITS.familyPhotoMax - 5000,
      });
    } catch (err) {
      this.familyPhotoError.set(
        err instanceof Error ? err.message : 'Errore nel caricamento foto.',
      );
    } finally {
      this.isProcessingPhoto.set(false);
    }
  }

  protected onFamilyPhotoCropped(dataUrl: string): void {
    this.familyPhotoDraft.set(dataUrl);
    this.familyForm.controls.photoUrlInput.setValue('');
    this.familyPhotoError.set(null);
    this.cropperRequest.set(null);
  }

  protected onCropperCancelled(): void {
    this.cropperRequest.set(null);
  }

  protected applyFamilyPhotoUrl(): void {
    const url = this.familyForm.controls.photoUrlInput.value.trim();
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
    this.familyForm.controls.photoUrlInput.setValue('');
    this.familyPhotoError.set(null);
  }

  protected async saveFamily(): Promise<void> {
    if (!this.store.isAdmin() || this.isSavingFamily()) return;
    const raw = this.familyForm.getRawValue();
    const title = raw.title.trim();
    if (!title) return;

    const urlDraft = raw.photoUrlInput.trim();
    const finalPhoto =
      urlDraft && urlDraft.startsWith('https://')
        ? urlDraft
        : this.familyPhotoDraft();

    this.isSavingFamily.set(true);
    try {
      const editingId = this.editingFamilyId();
      const ok = editingId
        ? await this.store.updateFamily(editingId, {
            title,
            photoUrl: finalPhoto,
          })
        : await this.store.addFamily(title, finalPhoto);

      if (ok) {
        if (editingId) {
          this.failedPhotos.update((prev) => {
            const next = { ...prev };
            delete next[editingId];
            return next;
          });
        }
        this.closeFamilyModal();
      }
    } finally {
      this.isSavingFamily.set(false);
    }
  }

  protected async deleteEditingFamily(): Promise<void> {
    const editingId = this.editingFamilyId();
    if (!editingId || !this.store.isAdmin()) return;

    if (!this.confirmDeleteFamily()) {
      this.confirmDeleteFamily.set(true);
      return;
    }

    const ok = await this.store.deleteFamily(editingId);
    if (ok) {
      this.closeFamilyModal();
    }
  }
}
