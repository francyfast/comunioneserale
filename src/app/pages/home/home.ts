import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  computed,
  effect,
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
import { InstallAppButton } from '../../components/install-app-button/install-app-button';
import { loadImageFile } from '../../image-utils';
import {
  EVENT_LOCATION,
  FAMILY_PHOTO_CROP,
  FIELD_LIMITS,
  FamilyWithStats,
  HERO_PHOTO_CROP,
} from '../../models';

@Component({
  selector: 'app-home',
  imports: [
    RouterLink,
    ReactiveFormsModule,
    MatIconModule,
    ImageCropper,
    InstallAppButton,
  ],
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

  protected readonly heroImage = this.store.heroImage;
  protected readonly location = EVENT_LOCATION;
  protected readonly fieldLimits = FIELD_LIMITS;
  protected readonly heroImageFailed = signal(false);
  protected readonly failedPhotos = signal<Record<string, boolean>>({});

  protected readonly searchControl = new FormControl('', { nonNullable: true });
  protected readonly searchQuery = signal('');

  // Admin modal for the home cover image (URL or cropped upload)
  protected readonly heroModalOpen = signal(false);
  protected readonly heroPhotoDraft = signal('');
  protected readonly heroPhotoError = signal<string | null>(null);
  protected readonly isProcessingHeroPhoto = signal(false);
  protected readonly isSavingHero = signal(false);
  protected readonly heroUrlControl = new FormControl('', { nonNullable: true });

  // Admin modal for creating or editing a family (name + photo)
  protected readonly familyModalOpen = signal(false);
  protected readonly editingFamilyId = signal<string | null>(null);
  protected readonly familyPhotoDraft = signal('');
  protected readonly familyPhotoError = signal<string | null>(null);
  protected readonly isProcessingPhoto = signal(false);
  protected readonly isSavingFamily = signal(false);
  protected readonly confirmDeleteFamily = signal(false);
  protected readonly cropperRequest = signal<ImageCropperRequest | null>(null);
  private readonly cropperTarget = signal<'family' | 'hero'>('family');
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
    return !this.store.linkedFamily() && !this.store.hasValidSharedLink();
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

    // Retry the <img> whenever the cover image changes (e.g. another admin
    // saved a new one through the live Firestore listener).
    effect(() => {
      this.store.heroImage();
      this.heroImageFailed.set(false);
    });
  }

  protected onEscape(): void {
    if (this.cropperRequest()) {
      this.cropperRequest.set(null);
    } else if (this.heroModalOpen()) {
      this.closeHeroModal();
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

  // ---- Home cover image (admin) ----

  protected openHeroModal(): void {
    if (!this.store.isAdmin()) return;
    const stored = this.store.heroImageUrl();
    this.heroPhotoDraft.set(stored);
    this.heroUrlControl.setValue(stored.startsWith('https://') ? stored : '');
    this.heroPhotoError.set(null);
    this.heroModalOpen.set(true);
  }

  protected closeHeroModal(): void {
    this.heroModalOpen.set(false);
    this.heroPhotoError.set(null);
    this.heroPhotoDraft.set('');
    this.heroUrlControl.setValue('');
  }

  protected async onHeroPhotoSelected(event: Event): Promise<void> {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;

    this.isProcessingHeroPhoto.set(true);
    this.heroPhotoError.set(null);
    try {
      const source = await loadImageFile(file);
      this.cropperTarget.set('hero');
      this.cropperRequest.set({
        source,
        title: 'Foto di copertina',
        shape: 'rect',
        outputWidth: HERO_PHOTO_CROP.outputWidth,
        outputHeight: HERO_PHOTO_CROP.outputHeight,
        quality: HERO_PHOTO_CROP.quality,
        maxChars: FIELD_LIMITS.eventHeroPhotoCropMax,
      });
    } catch (err) {
      this.heroPhotoError.set(
        err instanceof Error ? err.message : 'Errore nel caricamento foto.',
      );
    } finally {
      this.isProcessingHeroPhoto.set(false);
    }
  }

  protected applyHeroPhotoUrl(): void {
    const url = this.heroUrlControl.value.trim();
    if (!url) return;
    if (!url.startsWith('https://')) {
      this.heroPhotoError.set("L'URL deve iniziare con https://");
      return;
    }
    this.heroPhotoError.set(null);
    this.heroPhotoDraft.set(url);
  }

  protected useDefaultHeroPhoto(): void {
    this.heroPhotoDraft.set('');
    this.heroUrlControl.setValue('');
    this.heroPhotoError.set(null);
  }

  protected async saveHeroImage(): Promise<void> {
    if (!this.store.isAdmin() || this.isSavingHero()) return;
    const urlInput = this.heroUrlControl.value.trim();
    if (urlInput && !urlInput.startsWith('https://')) {
      this.heroPhotoError.set("L'URL deve iniziare con https://");
      return;
    }
    const finalUrl = urlInput || this.heroPhotoDraft();
    this.isSavingHero.set(true);
    try {
      const ok = await this.store.updateHeroImage(finalUrl);
      if (ok) {
        this.closeHeroModal();
      }
    } finally {
      this.isSavingHero.set(false);
    }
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

  protected familyLinkQueryParams(
    family: FamilyWithStats,
  ): { key: string } | null {
    if (this.isLinkedFamily(family) && family.editToken) {
      return { key: family.editToken };
    }
    if (this.store.hasValidSharedLink()) {
      return { key: this.store.activeTokenKey() };
    }
    return null;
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
      this.cropperTarget.set('family');
      this.cropperRequest.set({
        source,
        title: 'Foto famiglia',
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
      this.isProcessingPhoto.set(false);
    }
  }

  protected onPhotoCropped(dataUrl: string): void {
    if (this.cropperTarget() === 'hero') {
      this.heroPhotoDraft.set(dataUrl);
      this.heroUrlControl.setValue('');
      this.heroPhotoError.set(null);
    } else {
      this.familyPhotoDraft.set(dataUrl);
      this.familyForm.controls.photoUrlInput.setValue('');
      this.familyPhotoError.set(null);
    }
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
