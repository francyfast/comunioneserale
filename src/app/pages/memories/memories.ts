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
import {
  buildCloudinaryDisplayUrl,
  buildCloudinaryDownloadUrl,
  buildCloudinaryThumbUrl,
  isCloudinaryConfigured,
  uploadOriginalToCloudinary,
} from '../../cloudinary-config';
import { ComunioneStore } from '../../comunione-store';
import { EventPhoto, FIELD_LIMITS, generateUuid } from '../../models';

interface UploadQueueItem {
  localId: string;
  file: File;
  previewUrl: string;
  sizeLabel: string;
  status: 'pending' | 'uploading' | 'done' | 'error';
  progress: number;
  statusText: string;
  errorText: string;
}

interface FilterChip {
  key: string;
  label: string;
  count: number;
}

@Component({
  selector: 'app-memories',
  imports: [RouterLink, ReactiveFormsModule, MatIconModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './memories.html',
  host: {
    '(document:keydown)': 'onKeyDown($event)',
  },
})
export class Memories {
  protected readonly store = inject(ComunioneStore);
  private readonly route = inject(ActivatedRoute);
  private readonly destroyRef = inject(DestroyRef);

  protected readonly fieldLimits = FIELD_LIMITS;
  protected readonly cloudinaryReady = isCloudinaryConfigured();

  // Filtering
  protected readonly selectedFilter = signal<string>('all');
  protected readonly failedThumbs = signal<Record<string, boolean>>({});

  // Lightbox
  protected readonly activePhotoId = signal<string | null>(null);
  protected readonly confirmDeleteId = signal<string | null>(null);

  // Upload modal
  protected readonly uploadModalOpen = signal(false);
  protected readonly uploadQueue = signal<UploadQueueItem[]>([]);
  protected readonly isUploadingBatch = signal(false);
  protected readonly uploadError = signal<string | null>(null);
  protected readonly uploadForm = new FormGroup({
    familyId: new FormControl('', { nonNullable: true }),
    participantId: new FormControl('', { nonNullable: true }),
    guestName: new FormControl('', {
      nonNullable: true,
      validators: [Validators.maxLength(FIELD_LIMITS.photoAuthorMax)],
    }),
    caption: new FormControl('', {
      nonNullable: true,
      validators: [Validators.maxLength(FIELD_LIMITS.photoCaptionMax)],
    }),
  });

  protected readonly selectedFormFamilyId = signal('');

  protected readonly linkedFamily = computed(() => this.store.linkedFamily());

  protected readonly availableParticipants = computed(() => {
    const famId = this.linkedFamily()?.id || this.selectedFormFamilyId();
    if (!famId) return [];
    return this.store
      .participants()
      .filter((p) => p.familyId === famId)
      .sort((a, b) => a.sortOrder - b.sortOrder);
  });

  protected readonly filterChips = computed<FilterChip[]>(() => {
    const all = this.store.photos();
    const map = new Map<string, FilterChip>();
    const famMap = new Map(this.store.families().map((f) => [f.id, f.title]));

    for (const photo of all) {
      const key = photo.familyId
        ? `fam:${photo.familyId}`
        : `guest:${photo.authorName.trim().toLowerCase()}`;
      const label = photo.familyId
        ? famMap.get(photo.familyId) || photo.authorName
        : photo.authorName || 'Ospite';
      const existing = map.get(key);
      if (existing) {
        existing.count += 1;
      } else {
        map.set(key, { key, label, count: 1 });
      }
    }

    return Array.from(map.values()).sort((a, b) => b.count - a.count);
  });

  protected readonly filteredPhotos = computed<EventPhoto[]>(() => {
    const filter = this.selectedFilter();
    const all = this.store.photos();
    if (filter === 'all') return all;
    if (filter.startsWith('fam:')) {
      const famId = filter.slice(4);
      return all.filter((p) => p.familyId === famId);
    }
    if (filter.startsWith('guest:')) {
      const guestKey = filter.slice(6);
      return all.filter(
        (p) =>
          !p.familyId && p.authorName.trim().toLowerCase() === guestKey,
      );
    }
    return all;
  });

  protected readonly activePhotoIndex = computed(() => {
    const id = this.activePhotoId();
    if (!id) return -1;
    return this.filteredPhotos().findIndex((p) => p.id === id);
  });

  protected readonly activePhoto = computed<EventPhoto | null>(() => {
    const idx = this.activePhotoIndex();
    if (idx < 0) return null;
    return this.filteredPhotos()[idx] ?? null;
  });

  protected readonly activeDisplayUrl = computed(() => {
    const photo = this.activePhoto();
    if (!photo) return '';
    return buildCloudinaryDisplayUrl(photo.originalUrl);
  });

  protected readonly pendingCount = computed(
    () =>
      this.uploadQueue().filter(
        (item) => item.status === 'pending' || item.status === 'error',
      ).length,
  );

  protected readonly uploadedCount = computed(
    () => this.uploadQueue().filter((item) => item.status === 'done').length,
  );

  constructor() {
    this.store.ensurePhotosListener();

    this.route.queryParamMap
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((params) => {
        const key = params.get('key') || '';
        if (key) {
          this.store.registerTokenKey(key);
        }
      });

    this.uploadForm.controls.familyId.valueChanges
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((famId) => {
        this.selectedFormFamilyId.set(famId);
        this.uploadForm.controls.participantId.setValue('');
      });

    effect(() => {
      const linked = this.linkedFamily();
      if (linked && !this.store.isAdmin()) {
        this.selectedFormFamilyId.set(linked.id);
      }
    });

    this.destroyRef.onDestroy(() => {
      this.revokeQueuePreviews(this.uploadQueue());
    });
  }

  protected onKeyDown(event: KeyboardEvent): void {
    if (event.key === 'Escape') {
      if (this.activePhotoId()) {
        this.closeLightbox();
      } else if (this.uploadModalOpen() && !this.isUploadingBatch()) {
        this.closeUploadModal();
      }
      return;
    }

    if (this.activePhotoId()) {
      if (event.key === 'ArrowRight') {
        this.showNextPhoto();
      } else if (event.key === 'ArrowLeft') {
        this.showPrevPhoto();
      }
    }
  }

  protected familyTitleFor(photo: EventPhoto): string {
    if (!photo.familyId) return '';
    return (
      this.store.families().find((f) => f.id === photo.familyId)?.title ?? ''
    );
  }

  protected markThumbFailed(photoId: string): void {
    this.failedThumbs.update((prev) => ({ ...prev, [photoId]: true }));
  }

  protected selectFilter(key: string): void {
    this.selectedFilter.set(key);
    this.activePhotoId.set(null);
  }

  protected openLightbox(photo: EventPhoto): void {
    this.confirmDeleteId.set(null);
    this.activePhotoId.set(photo.id);
  }

  protected closeLightbox(): void {
    this.confirmDeleteId.set(null);
    this.activePhotoId.set(null);
  }

  protected showPrevPhoto(): void {
    const list = this.filteredPhotos();
    const idx = this.activePhotoIndex();
    if (list.length <= 1 || idx < 0) return;
    this.confirmDeleteId.set(null);
    const prevIdx = (idx - 1 + list.length) % list.length;
    this.activePhotoId.set(list[prevIdx].id);
  }

  protected showNextPhoto(): void {
    const list = this.filteredPhotos();
    const idx = this.activePhotoIndex();
    if (list.length <= 1 || idx < 0) return;
    this.confirmDeleteId.set(null);
    const nextIdx = (idx + 1) % list.length;
    this.activePhotoId.set(list[nextIdx].id);
  }

  protected async removeActivePhoto(): Promise<void> {
    const photo = this.activePhoto();
    if (!photo || !this.store.canDeletePhoto(photo)) return;
    if (this.confirmDeleteId() !== photo.id) {
      this.confirmDeleteId.set(photo.id);
      return;
    }
    const ok = await this.store.deleteEventPhoto(photo);
    if (ok) {
      this.closeLightbox();
    }
  }

  protected openUploadModal(): void {
    this.uploadError.set(null);
    const linked = this.linkedFamily();
    if (linked) {
      this.uploadForm.controls.familyId.setValue(linked.id);
      this.selectedFormFamilyId.set(linked.id);
    } else if (!this.store.isAdmin()) {
      this.uploadForm.controls.familyId.setValue('');
      this.selectedFormFamilyId.set('');
    }
    this.uploadForm.controls.participantId.setValue('');
    this.uploadModalOpen.set(true);
  }

  protected closeUploadModal(): void {
    if (this.isUploadingBatch()) return;
    this.revokeQueuePreviews(this.uploadQueue());
    this.uploadQueue.set([]);
    this.uploadError.set(null);
    this.uploadForm.controls.caption.setValue('');
    this.uploadModalOpen.set(false);
  }

  protected onFilesSelected(event: Event): void {
    const input = event.target as HTMLInputElement;
    const files = Array.from(input.files ?? []);
    input.value = '';
    if (files.length === 0) return;

    const added: UploadQueueItem[] = files.map((file) => ({
      localId: generateUuid(),
      file,
      previewUrl: URL.createObjectURL(file),
      sizeLabel: this.formatFileSize(file.size),
      status: 'pending',
      progress: 0,
      statusText: '',
      errorText: '',
    }));

    this.uploadError.set(null);
    this.uploadQueue.update((prev) => [...prev, ...added]);
  }

  protected removeQueueItem(localId: string): void {
    if (this.isUploadingBatch()) return;
    const item = this.uploadQueue().find((q) => q.localId === localId);
    if (item) {
      URL.revokeObjectURL(item.previewUrl);
    }
    this.uploadQueue.update((prev) => prev.filter((q) => q.localId !== localId));
  }

  protected async startUpload(): Promise<void> {
    if (this.isUploadingBatch()) return;

    if (!this.cloudinaryReady) {
      this.uploadError.set(
        'Cloudinary non è ancora collegato: inserisci cloudName e uploadPreset in src/app/cloudinary-config.ts.',
      );
      return;
    }

    const queue = this.uploadQueue();
    const toUpload = queue.filter(
      (item) => item.status === 'pending' || item.status === 'error',
    );
    if (toUpload.length === 0) {
      this.uploadError.set('Seleziona almeno una foto dal tuo dispositivo.');
      return;
    }

    const attribution = this.resolveAttribution();
    if (!attribution) {
      this.uploadError.set(
        'Inserisci il tuo nome (oppure entra dal tuo link famiglia) per firmare il ricordo.',
      );
      return;
    }

    const caption = this.uploadForm.controls.caption.value.trim();
    this.uploadError.set(null);
    this.isUploadingBatch.set(true);

    let nextSequence = this.store.getNextPhotoSequence(attribution.subjectKey);
    let savedCount = 0;

    try {
      for (const item of toUpload) {
        this.patchQueueItem(item.localId, {
          status: 'uploading',
          progress: 5,
          statusText: '',
          errorText: '',
        });

        try {
          const uploaded = await uploadOriginalToCloudinary(
            item.file,
            (pct) => {
              this.patchQueueItem(item.localId, { progress: pct });
            },
            (statusText) => {
              this.patchQueueItem(item.localId, { statusText });
            },
          );

          const ok = await this.store.addEventPhoto({
            familyId: attribution.familyId,
            participantId: attribution.participantId,
            authorName: attribution.authorName,
            subjectKey: attribution.subjectKey,
            sequence: nextSequence,
            originalUrl: uploaded.secureUrl,
            thumbUrl: buildCloudinaryThumbUrl(uploaded.secureUrl),
            downloadUrl: buildCloudinaryDownloadUrl(uploaded.secureUrl),
            publicId: uploaded.publicId,
            caption,
            width: uploaded.width,
            height: uploaded.height,
          });

          if (ok) {
            nextSequence += 1;
            savedCount += 1;
            const optimizedNote = uploaded.wasOptimized
              ? `Ottimizzata (${this.formatFileSize(uploaded.originalBytes)} → ${this.formatFileSize(uploaded.bytes)})`
              : '';
            this.patchQueueItem(item.localId, {
              status: 'done',
              progress: 100,
              statusText: optimizedNote,
              errorText: '',
            });
          } else {
            this.patchQueueItem(item.localId, {
              status: 'error',
              errorText: 'Foto caricata ma salvataggio nel database non riuscito.',
            });
          }
        } catch (err) {
          this.patchQueueItem(item.localId, {
            status: 'error',
            errorText:
              err instanceof Error
                ? err.message
                : 'Errore durante il caricamento.',
          });
        }
      }

      if (savedCount > 0) {
        this.store.showToast(
          savedCount === 1
            ? 'Foto aggiunta al collage dei ricordi!'
            : `${savedCount} foto aggiunte al collage dei ricordi!`,
          'success',
        );
      }

      const remainingErrors = this.uploadQueue().some(
        (q) => q.status === 'error',
      );
      if (!remainingErrors && savedCount > 0) {
        this.isUploadingBatch.set(false);
        this.closeUploadModal();
        return;
      }
    } finally {
      this.isUploadingBatch.set(false);
    }
  }

  protected photoCountLabel(count: number): string {
    return count === 1 ? '1 ricordo' : `${count} ricordi`;
  }

  private resolveAttribution(): {
    familyId: string;
    participantId: string;
    authorName: string;
    subjectKey: string;
  } | null {
    const raw = this.uploadForm.getRawValue();
    const linked = this.linkedFamily();
    const familyId =
      !this.store.isAdmin() && linked ? linked.id : raw.familyId.trim();

    if (familyId) {
      const fam = this.store.families().find((f) => f.id === familyId);
      const participant = raw.participantId
        ? this.store.participants().find((p) => p.id === raw.participantId)
        : undefined;
      if (participant) {
        return {
          familyId,
          participantId: participant.id,
          authorName: participant.name,
          subjectKey: `part:${participant.id}`,
        };
      }
      const famName = fam?.title || 'Famiglia';
      return {
        familyId,
        participantId: '',
        authorName: famName,
        subjectKey: `fam:${familyId}`,
      };
    }

    const guestName = raw.guestName.trim();
    if (!guestName) return null;
    return {
      familyId: '',
      participantId: '',
      authorName: guestName,
      subjectKey: `guest:${guestName.toLowerCase()}`,
    };
  }

  private patchQueueItem(
    localId: string,
    patch: Partial<UploadQueueItem>,
  ): void {
    this.uploadQueue.update((prev) =>
      prev.map((item) =>
        item.localId === localId ? { ...item, ...patch } : item,
      ),
    );
  }

  private revokeQueuePreviews(items: UploadQueueItem[]): void {
    for (const item of items) {
      URL.revokeObjectURL(item.previewUrl);
    }
  }

  private formatFileSize(bytes: number): string {
    if (bytes < 1024 * 1024) {
      return `${Math.max(1, Math.round(bytes / 1024))} KB`;
    }
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  }
}
