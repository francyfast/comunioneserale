import { isPlatformBrowser } from '@angular/common';
import {
  DestroyRef,
  Injectable,
  PLATFORM_ID,
  computed,
  inject,
  signal,
} from '@angular/core';
import {
  Unsubscribe,
  collection,
  deleteDoc,
  doc,
  getCountFromServer,
  getDoc,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import {
  db,
  handleFirestoreError,
  testFirestoreConnection,
} from './firebase';
import {
  EventPhoto,
  FIELD_LIMITS,
  Family,
  FamilyUpdate,
  FamilyVisit,
  FamilyWithStats,
  HERO_CHILDREN_URL,
  NewEventPhotoInput,
  OperationType,
  Participant,
  ParticipantDetailsUpdate,
  ParticipantNode,
  SHARED_EVENT_ID,
  TiltPreset,
  generateUuid,
} from './models';
import { SEED_FAMILIES, SEED_PARTICIPANTS } from './seed-data';

export interface ToastMessage {
  text: string;
  tone: 'success' | 'error' | 'info';
}

// Placeholder UI-only Admin password requested by the user (not real security).
const ADMIN_UI_PASSWORD = 'caneegatto';
const TILT_ROTATION: TiltPreset[] = [
  '-rotate-2',
  'rotate-2',
  'rotate-1',
  '-rotate-1',
];

@Injectable({ providedIn: 'root' })
export class ComunioneStore {
  private readonly platformId = inject(PLATFORM_ID);
  private readonly destroyRef = inject(DestroyRef);
  private readonly isBrowser = isPlatformBrowser(this.platformId);

  readonly isLoadingCloud = signal(true);
  readonly isSeedingCloud = signal(false);
  readonly eventExists = signal<boolean | null>(null);
  readonly cloudError = signal<string | null>(null);
  readonly toast = signal<ToastMessage | null>(null);

  // In-memory UI-only admin & per-family link-key state (zero localStorage)
  readonly isAdmin = signal(false);
  readonly adminModalOpen = signal(false);
  readonly adminError = signal<string | null>(null);
  readonly unlockedFamilyKeys = signal<Record<string, string>>({});
  readonly activeTokenKey = signal('');

  // Strictly populated from centralized Firestore listeners (no localStorage, no local fallback)
  readonly families = signal<Family[]>([]);
  readonly participants = signal<Participant[]>([]);
  readonly photos = signal<EventPhoto[]>([]);
  readonly photosError = signal<string | null>(null);
  // True while the (lazily attached) photos listener waits for its first snapshot.
  readonly photosLoading = signal(false);
  // Number of shared photos shown on the home page without downloading the
  // whole metadata collection: aggregation count until the album is opened.
  private readonly photoCountFallback = signal(0);
  private readonly photosAttached = signal(false);
  readonly photoCount = computed(() =>
    this.photosAttached() ? this.photos().length : this.photoCountFallback(),
  );

  // Admin-only visit log: one document per family-link session.
  readonly visits = signal<FamilyVisit[]>([]);
  readonly visitsLoading = signal(false);
  readonly visitsError = signal<string | null>(null);

  // Admin-editable home cover image, stored on the shared event document.
  // Empty string means "use the built-in default image".
  readonly heroImageUrl = signal('');
  readonly heroImage = computed(
    () => this.heroImageUrl().trim() || HERO_CHILDREN_URL,
  );
  readonly isSavingHeroImage = signal(false);

  // Shared edit token stored on the event document: lets anyone with the
  // general link edit all families (RSVPs, photo, preferences, add
  // participants) without unlocking Admin-only actions.
  readonly sharedEditToken = signal('');

  private unsubFamilies: Unsubscribe | null = null;
  private unsubParticipants: Unsubscribe | null = null;
  private unsubPhotos: Unsubscribe | null = null;
  private unsubEvent: Unsubscribe | null = null;
  private unsubVisits: Unsubscribe | null = null;
  // The album listener is attached only after the user opens the memories
  // page, then stays alive for the whole session (no re-reads on re-entry).
  private photosRequested = false;
  // Same lazy strategy for the admin visit log.
  private visitsRequested = false;
  // One visit per family per browser session, even across route changes.
  private readonly recordedVisitFamilies = new Set<string>();
  private toastTimer: ReturnType<typeof setTimeout> | null = null;

  private readonly actorId = computed(() =>
    this.isAdmin()
      ? 'admin-ui'
      : this.hasValidSharedLink()
        ? 'shared-link'
        : 'family-link',
  );

  readonly familiesWithStats = computed<FamilyWithStats[]>(() => {
    const allParticipants = this.participants();
    return [...this.families()]
      .sort((a, b) => a.sortOrder - b.sortOrder)
      .map((family) => {
        const list = allParticipants
          .filter((p) => p.familyId === family.id)
          .sort((a, b) => a.sortOrder - b.sortOrder);
        const confirmedCount = list.filter((p) => p.attending).length;
        return {
          ...family,
          participants: list,
          confirmedCount,
          totalCount: list.length,
        };
      });
  });

  readonly confirmedParticipants = computed(() => {
    const familyMap = new Map(this.families().map((f) => [f.id, f]));
    return this.participants()
      .filter((p) => p.attending)
      .map((p) => ({
        ...p,
        familyTitle: familyMap.get(p.familyId)?.title ?? '',
        familyOrder: familyMap.get(p.familyId)?.sortOrder ?? 999,
      }))
      .sort((a, b) => {
        if (a.familyOrder !== b.familyOrder) return a.familyOrder - b.familyOrder;
        return a.sortOrder - b.sortOrder;
      });
  });

  readonly totalConfirmed = computed(() => this.confirmedParticipants().length);
  readonly adultsConfirmed = computed(
    () => this.confirmedParticipants().filter((p) => !p.isChild).length,
  );
  readonly childrenConfirmed = computed(
    () => this.confirmedParticipants().filter((p) => p.isChild).length,
  );
  readonly vegetarianConfirmed = computed(
    () => this.confirmedParticipants().filter((p) => p.vegetarian).length,
  );
  readonly intolerantConfirmed = computed(
    () =>
      this.confirmedParticipants().filter((p) => p.intolerances.length > 0)
        .length,
  );

  constructor() {
    this.destroyRef.onDestroy(() => {
      this.stopCloudListeners();
      if (this.toastTimer) {
        clearTimeout(this.toastTimer);
        this.toastTimer = null;
      }
    });

    if (!this.isBrowser) {
      this.isLoadingCloud.set(false);
      return;
    }

    void testFirestoreConnection();
    void this.connectToCentralDatabase();
  }

  readonly linkedFamily = computed<FamilyWithStats | undefined>(() => {
    const key = this.activeTokenKey();
    if (!key) return undefined;
    return this.familiesWithStats().find(
      (f) => Boolean(f.editToken) && f.editToken === key,
    );
  });

  registerTokenKey(key: string): void {
    const cleanedKey = key.trim();
    if (!cleanedKey) return;
    this.activeTokenKey.set(cleanedKey);
  }

  registerFamilyKey(familyId: string, key: string): void {
    const cleanedKey = key.trim();
    if (!familyId || !cleanedKey) return;
    this.activeTokenKey.set(cleanedKey);
    this.unlockedFamilyKeys.update((prev) => ({
      ...prev,
      [familyId]: cleanedKey,
    }));
  }

  readonly hasValidSharedLink = computed(() => {
    const token = this.sharedEditToken();
    return Boolean(token) && this.activeTokenKey() === token;
  });

  hasValidFamilyLink(family: Family | undefined): boolean {
    if (!family || !family.editToken) return false;
    return (
      this.unlockedFamilyKeys()[family.id] === family.editToken ||
      this.activeTokenKey() === family.editToken
    );
  }

  canEditFamily(family: Family | undefined): boolean {
    if (!family) return false;
    return (
      this.isAdmin() ||
      this.hasValidSharedLink() ||
      this.hasValidFamilyLink(family)
    );
  }

  getFamilyShareUrl(family: Family): string {
    if (!family.editToken) return '';
    const origin = this.isBrowser ? window.location.origin : '';
    return `${origin}/?key=${encodeURIComponent(family.editToken)}`;
  }

  getSharedEditUrl(): string {
    const token = this.sharedEditToken();
    if (!token) return '';
    const origin = this.isBrowser ? window.location.origin : '';
    return `${origin}/?key=${encodeURIComponent(token)}`;
  }

  getFamilyById(familyId: string): FamilyWithStats | undefined {
    return this.familiesWithStats().find((f) => f.id === familyId);
  }

  getParticipantTree(familyId: string): ParticipantNode[] {
    const list = this.participants()
      .filter((p) => p.familyId === familyId)
      .sort((a, b) => a.sortOrder - b.sortOrder);

    const roots = list.filter((p) => !p.parentId);
    const childrenMap = new Map<string, Participant[]>();
    for (const p of list) {
      if (!p.parentId) continue;
      const group = childrenMap.get(p.parentId) ?? [];
      group.push(p);
      childrenMap.set(p.parentId, group);
    }

    return roots.map((root) => ({
      ...root,
      children: childrenMap.get(root.id) ?? [],
    }));
  }

  canDeleteParticipant(): boolean {
    return this.isAdmin();
  }

  openAdminModal(): void {
    this.adminError.set(null);
    this.adminModalOpen.set(true);
  }

  closeAdminModal(): void {
    this.adminError.set(null);
    this.adminModalOpen.set(false);
  }

  loginAdmin(password: string): boolean {
    if (password.trim() === ADMIN_UI_PASSWORD) {
      this.isAdmin.set(true);
      this.adminError.set(null);
      this.adminModalOpen.set(false);
      this.showToast('Modalità Admin attivata', 'success');
      return true;
    }
    this.adminError.set('Password non corretta.');
    return false;
  }

  logoutAdmin(): void {
    this.isAdmin.set(false);
    this.adminError.set(null);
    this.adminModalOpen.set(false);
    // Visit log is admin-only data: drop the listener and the cached rows.
    if (this.unsubVisits) {
      this.unsubVisits();
      this.unsubVisits = null;
    }
    this.visitsRequested = false;
    this.visits.set([]);
    this.visitsLoading.set(false);
    this.showToast('Modalità Admin disattivata', 'info');
  }

  async retryConnection(): Promise<void> {
    if (!this.isBrowser) return;
    await this.connectToCentralDatabase();
  }

  private stopCloudListeners(): void {
    if (this.unsubFamilies) {
      this.unsubFamilies();
      this.unsubFamilies = null;
    }
    if (this.unsubParticipants) {
      this.unsubParticipants();
      this.unsubParticipants = null;
    }
    if (this.unsubPhotos) {
      this.unsubPhotos();
      this.unsubPhotos = null;
    }
    this.photosAttached.set(false);
    this.photosLoading.set(false);
    if (this.unsubEvent) {
      this.unsubEvent();
      this.unsubEvent = null;
    }
    if (this.unsubVisits) {
      this.unsubVisits();
      this.unsubVisits = null;
    }
    this.visitsLoading.set(false);
  }

  private extractErrorCode(error: unknown): string {
    return typeof error === 'object' && error !== null && 'code' in error
      ? String((error as { code?: unknown }).code ?? '')
      : '';
  }

  private logHandledError(
    error: unknown,
    operationType: OperationType,
    path: string,
  ): void {
    try {
      handleFirestoreError(error, operationType, path);
    } catch {
      // Logged cleanly by handleFirestoreError and surfaced via toast/signal.
    }
  }

  private async connectToCentralDatabase(): Promise<void> {
    this.stopCloudListeners();
    this.isLoadingCloud.set(true);
    this.cloudError.set(null);
    const eventPath = `events/${SHARED_EVENT_ID}`;

    try {
      const eventSnap = await getDoc(doc(db, 'events', SHARED_EVENT_ID));
      if (!eventSnap.exists()) {
        this.eventExists.set(false);
        this.families.set([]);
        this.participants.set([]);
        this.heroImageUrl.set('');
        this.sharedEditToken.set('');
        this.isLoadingCloud.set(false);
        return;
      }

      const eventData = eventSnap.data();
      this.heroImageUrl.set(String(eventData?.['heroImageUrl'] ?? ''));
      this.sharedEditToken.set(String(eventData?.['sharedEditToken'] ?? ''));
      this.eventExists.set(true);
      this.attachLiveListeners();
      void this.refreshPhotoCount();
    } catch (error) {
      this.isLoadingCloud.set(false);
      const code = this.extractErrorCode(error);
      this.cloudError.set(
        code === 'permission-denied'
          ? "Accesso negato dal database: pubblica le regole Firestore nella console del progetto 'primacomunioneserale' (database 'comunionedb')."
          : 'Impossibile connettersi al database online in questo momento.',
      );
      this.logHandledError(error, OperationType.GET, eventPath);
    }
  }

  private attachLiveListeners(): void {
    this.stopCloudListeners();
    let familiesLoaded = false;
    let participantsLoaded = false;

    const markReadyIfBothLoaded = () => {
      if (familiesLoaded && participantsLoaded) {
        this.isLoadingCloud.set(false);
      }
    };

    const eventPath = `events/${SHARED_EVENT_ID}`;
    this.unsubEvent = onSnapshot(
      doc(db, 'events', SHARED_EVENT_ID),
      (snapshot) => {
        if (!snapshot.exists()) return;
        const data = snapshot.data();
        this.heroImageUrl.set(String(data?.['heroImageUrl'] ?? ''));
        this.sharedEditToken.set(String(data?.['sharedEditToken'] ?? ''));
      },
      (error) => {
        this.logHandledError(error, OperationType.GET, eventPath);
      },
    );

    const familiesPath = `events/${SHARED_EVENT_ID}/families`;
    const familiesQuery = query(
      collection(db, familiesPath),
      where('eventId', '==', SHARED_EVENT_ID),
      limit(50),
    );

    this.unsubFamilies = onSnapshot(
      familiesQuery,
      (snapshot) => {
        const list: Family[] = snapshot.docs.map((d) => {
          const data = d.data();
          return {
            id: String(data['id'] ?? d.id),
            eventId: String(data['eventId'] ?? SHARED_EVENT_ID),
            title: String(data['title'] ?? ''),
            photoUrl: String(data['photoUrl'] ?? ''),
            searchKeywords: String(data['searchKeywords'] ?? ''),
            editToken: String(data['editToken'] ?? ''),
            sortOrder: Number(data['sortOrder'] ?? 0),
            tilt: (data['tilt'] as Family['tilt']) ?? '-rotate-1',
            staggered: Boolean(data['staggered']),
            createdBy: String(data['createdBy'] ?? ''),
            updatedBy: String(data['updatedBy'] ?? ''),
          };
        });
        this.families.set(list.sort((a, b) => a.sortOrder - b.sortOrder));
        familiesLoaded = true;
        markReadyIfBothLoaded();
      },
      (error) => {
        this.isLoadingCloud.set(false);
        this.cloudError.set('Errore nella sincronizzazione dei nuclei familiari.');
        this.logHandledError(error, OperationType.LIST, familiesPath);
      },
    );

    const participantsPath = `events/${SHARED_EVENT_ID}/participants`;
    const participantsQuery = query(
      collection(db, participantsPath),
      where('eventId', '==', SHARED_EVENT_ID),
      limit(500),
    );

    this.unsubParticipants = onSnapshot(
      participantsQuery,
      (snapshot) => {
        const list: Participant[] = snapshot.docs.map((d) => {
          const data = d.data();
          return {
            id: String(data['id'] ?? d.id),
            eventId: String(data['eventId'] ?? SHARED_EVENT_ID),
            familyId: String(data['familyId'] ?? ''),
            parentId: String(data['parentId'] ?? ''),
            name: String(data['name'] ?? ''),
            photoUrl: String(data['photoUrl'] ?? ''),
            attending: Boolean(data['attending']),
            isChild: Boolean(data['isChild']),
            vegetarian: Boolean(data['vegetarian']),
            intolerances: Array.isArray(data['intolerances'])
              ? data['intolerances'].map((item) => String(item))
              : [],
            notes: String(data['notes'] ?? ''),
            sortOrder: Number(data['sortOrder'] ?? 0),
            createdBy: String(data['createdBy'] ?? ''),
            updatedBy: String(data['updatedBy'] ?? ''),
          };
        });
        this.participants.set(list.sort((a, b) => a.sortOrder - b.sortOrder));
        participantsLoaded = true;
        markReadyIfBothLoaded();
      },
      (error) => {
        this.isLoadingCloud.set(false);
        this.cloudError.set('Errore nella sincronizzazione dei partecipanti.');
        this.logHandledError(error, OperationType.LIST, participantsPath);
      },
    );

    if (this.photosRequested) {
      this.attachPhotosListener();
    }
    if (this.visitsRequested && this.isAdmin()) {
      this.attachVisitsListener();
    }
  }

  private buildPhotosQuery() {
    return query(
      collection(db, `events/${SHARED_EVENT_ID}/photos`),
      where('eventId', '==', SHARED_EVENT_ID),
      limit(500),
    );
  }

  /**
   * Album metadata is only needed on the memories page. Attaching lazily (and
   * keeping the listener alive afterwards) avoids downloading up to 500 docs
   * on every home/home-page visit, while still avoiding re-reads on re-entry.
   */
  ensurePhotosListener(): void {
    this.photosRequested = true;
    if (!this.isBrowser || this.unsubPhotos || !this.eventExists()) return;
    this.attachPhotosListener();
  }

  private attachPhotosListener(): void {
    if (this.unsubPhotos) return;
    const photosPath = `events/${SHARED_EVENT_ID}/photos`;
    this.photosError.set(null);
    this.photosLoading.set(true);
    this.unsubPhotos = onSnapshot(
      this.buildPhotosQuery(),
      (snapshot) => {
        const list: EventPhoto[] = snapshot.docs.map((d) => {
          const data = d.data();
          const created = data['createdAt'] as { toMillis?: () => number } | undefined;
          const createdAtMs =
            created && typeof created.toMillis === 'function'
              ? created.toMillis()
              : Number(data['createdAtMs'] ?? 0);
          return {
            id: String(data['id'] ?? d.id),
            eventId: String(data['eventId'] ?? SHARED_EVENT_ID),
            familyId: String(data['familyId'] ?? ''),
            participantId: String(data['participantId'] ?? ''),
            authorName: String(data['authorName'] ?? ''),
            subjectKey: String(data['subjectKey'] ?? ''),
            sequence: Number(data['sequence'] ?? 1),
            originalUrl: String(data['originalUrl'] ?? ''),
            thumbUrl: String(data['thumbUrl'] ?? data['originalUrl'] ?? ''),
            downloadUrl: String(data['downloadUrl'] ?? data['originalUrl'] ?? ''),
            publicId: String(data['publicId'] ?? ''),
            caption: String(data['caption'] ?? ''),
            width: Number(data['width'] ?? 0),
            height: Number(data['height'] ?? 0),
            createdBy: String(data['createdBy'] ?? ''),
            createdAtMs,
          };
        });
        this.photos.set(
          list.sort((a, b) => {
            if (b.createdAtMs !== a.createdAtMs) return b.createdAtMs - a.createdAtMs;
            return b.sequence - a.sequence;
          }),
        );
        this.photosError.set(null);
        this.photosAttached.set(true);
        this.photosLoading.set(false);
      },
      (error) => {
        const code = this.extractErrorCode(error);
        this.photosError.set(
          code === 'permission-denied'
            ? 'Aggiorna le regole Firestore su comunionedb per abilitare la galleria foto.'
            : 'Errore nella sincronizzazione delle foto ricordo.',
        );
        this.photosLoading.set(false);
        this.logHandledError(error, OperationType.LIST, photosPath);
      },
    );
  }

  /**
   * Cheap photo counter for pages that do not need the whole album
   * (aggregation costs ~1 read per 1,000 documents).
   */
  async refreshPhotoCount(): Promise<void> {
    if (!this.isBrowser || !this.eventExists() || this.photosAttached()) return;
    try {
      const snapshot = await getCountFromServer(this.buildPhotosQuery());
      this.photoCountFallback.set(snapshot.data().count);
    } catch {
      // Non-critical: the home page falls back to the copy without a count.
    }
  }

  // ---- Family visit log (admin only) ----

  /** Attaches the visit log listener once per session, for admins only. */
  ensureVisitsListener(): void {
    if (!this.isAdmin()) return;
    this.visitsRequested = true;
    if (!this.isBrowser || this.unsubVisits || !this.eventExists()) return;
    this.attachVisitsListener();
  }

  private attachVisitsListener(): void {
    if (this.unsubVisits || !this.isAdmin()) return;
    const visitsPath = `events/${SHARED_EVENT_ID}/visits`;
    this.visitsError.set(null);
    this.visitsLoading.set(true);
    this.unsubVisits = onSnapshot(
      query(
        collection(db, visitsPath),
        where('eventId', '==', SHARED_EVENT_ID),
        limit(2000),
      ),
      (snapshot) => {
        const list: FamilyVisit[] = snapshot.docs.map((d) => {
          const data = d.data();
          const created = data['createdAt'] as
            | { toMillis?: () => number }
            | undefined;
          const createdAtMs =
            created && typeof created.toMillis === 'function'
              ? created.toMillis()
              : Number(data['createdAtMs'] ?? 0);
          return {
            id: String(data['id'] ?? d.id),
            eventId: String(data['eventId'] ?? SHARED_EVENT_ID),
            familyId: String(data['familyId'] ?? ''),
            userAgent: String(data['userAgent'] ?? ''),
            createdAtMs,
          };
        });
        this.visits.set(list.sort((a, b) => b.createdAtMs - a.createdAtMs));
        this.visitsError.set(null);
        this.visitsLoading.set(false);
      },
      (error) => {
        const code = this.extractErrorCode(error);
        this.visitsError.set(
          code === 'permission-denied'
            ? 'Aggiorna le regole Firestore su comunionedb per leggere il registro accessi.'
            : 'Errore nella sincronizzazione del registro accessi.',
        );
        this.visitsLoading.set(false);
        this.logHandledError(error, OperationType.LIST, visitsPath);
      },
    );
  }

  /**
   * Logs one visit per browser session. An empty familyId means an anonymous
   * visitor who opened the app without a personal link. Silent on purpose:
   * guests must never see errors caused by this bookkeeping.
   */
  async recordVisit(familyId = ''): Promise<void> {
    if (!this.isBrowser || !this.eventExists()) return;
    const dedupeKey = familyId || '__anonymous__';
    if (this.recordedVisitFamilies.has(dedupeKey)) return;
    this.recordedVisitFamilies.add(dedupeKey);
    if (familyId && !this.families().some((family) => family.id === familyId)) {
      return;
    }

    const visitId = generateUuid();
    const userAgent =
      typeof navigator === 'undefined'
        ? ''
        : navigator.userAgent.slice(0, FIELD_LIMITS.visitUserAgentMax);

    try {
      await setDoc(doc(db, 'events', SHARED_EVENT_ID, 'visits', visitId), {
        id: visitId,
        eventId: SHARED_EVENT_ID,
        familyId,
        userAgent,
        createdAt: serverTimestamp(),
      });
    } catch (error) {
      this.logHandledError(
        error,
        OperationType.CREATE,
        `events/${SHARED_EVENT_ID}/visits/${visitId}`,
      );
    }
  }

  async initializeSharedDatabase(): Promise<void> {
    if (!this.isBrowser || this.isSeedingCloud() || this.eventExists()) return;

    const actor = this.actorId();
    this.isSeedingCloud.set(true);
    try {
      const eventRef = doc(db, 'events', SHARED_EVENT_ID);
      await setDoc(eventRef, {
        id: SHARED_EVENT_ID,
        title: 'Prima Comunione',
        dateLabel: '17 Maggio · Ore 10:30',
        organizerUid: actor,
        accessMode: 'shared',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      const famIdMap = new Map<string, string>();
      const famBatch = writeBatch(db);
      for (const fam of SEED_FAMILIES) {
        const uuid = generateUuid();
        famIdMap.set(fam.id, uuid);
        const famRef = doc(db, 'events', SHARED_EVENT_ID, 'families', uuid);
        famBatch.set(famRef, {
          id: uuid,
          eventId: SHARED_EVENT_ID,
          title: fam.title.slice(0, FIELD_LIMITS.familyTitleMax),
          photoUrl: fam.photoUrl.slice(0, FIELD_LIMITS.familyPhotoMax),
          searchKeywords: fam.searchKeywords.slice(
            0,
            FIELD_LIMITS.searchKeywordsMax,
          ),
          editToken: generateUuid(),
          sortOrder: Math.max(0, Math.round(fam.sortOrder)),
          tilt: fam.tilt,
          staggered: fam.staggered,
          createdBy: actor,
          updatedBy: actor,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
      await famBatch.commit();

      const partIdMap = new Map<string, string>();
      for (const p of SEED_PARTICIPANTS) {
        partIdMap.set(p.id, generateUuid());
      }

      const partBatch = writeBatch(db);
      for (const p of SEED_PARTICIPANTS) {
        const uuid = partIdMap.get(p.id)!;
        const mappedFamilyId = famIdMap.get(p.familyId) ?? p.familyId;
        const mappedParentId = p.parentId
          ? (partIdMap.get(p.parentId) ?? '')
          : '';
        const partRef = doc(
          db,
          'events',
          SHARED_EVENT_ID,
          'participants',
          uuid,
        );
        partBatch.set(partRef, {
          id: uuid,
          eventId: SHARED_EVENT_ID,
          familyId: mappedFamilyId,
          parentId: mappedParentId,
          name: p.name.slice(0, FIELD_LIMITS.participantNameMax),
          attending: p.attending,
          isChild: p.isChild,
          vegetarian: p.vegetarian,
          intolerances: this.sanitizeIntolerances(p.intolerances),
          notes: p.notes.slice(0, FIELD_LIMITS.notesMax),
          sortOrder: Math.max(0, Math.round(p.sortOrder)),
          createdBy: actor,
          updatedBy: actor,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
      await partBatch.commit();

      this.eventExists.set(true);
      this.attachLiveListeners();
      this.showToast('Database condiviso inizializzato online', 'success');
    } catch (error) {
      this.showToast(
        "Errore durante l'inizializzazione del database condiviso",
        'error',
      );
      this.logHandledError(
        error,
        OperationType.WRITE,
        `events/${SHARED_EVENT_ID}`,
      );
    } finally {
      this.isSeedingCloud.set(false);
    }
  }

  async ensureFamilyEditToken(
    familyId: string,
    regenerate = false,
  ): Promise<string | null> {
    if (!this.isAdmin() || !this.eventExists()) return null;

    const current = this.families().find((f) => f.id === familyId);
    if (!current) return null;

    if (!regenerate && current.editToken) {
      return current.editToken;
    }

    const token = generateUuid();
    const path = `events/${SHARED_EVENT_ID}/families/${familyId}`;
    try {
      await updateDoc(
        doc(db, 'events', SHARED_EVENT_ID, 'families', familyId),
        {
          editToken: token,
          updatedBy: this.actorId(),
          updatedAt: serverTimestamp(),
        },
      );
      this.showToast(
        regenerate
          ? 'Nuovo link generato (il precedente non è più valido)'
          : 'Link di modifica generato',
        'success',
      );
      return token;
    } catch (error) {
      const code = this.extractErrorCode(error);
      this.showToast(
        code === 'permission-denied'
          ? 'Permesso negato: aggiorna le regole Firestore su comunionedb'
          : 'Errore nella generazione del link',
        'error',
      );
      this.logHandledError(error, OperationType.UPDATE, path);
      return null;
    }
  }

  async ensureSharedEditToken(regenerate = false): Promise<string | null> {
    if (!this.isAdmin() || !this.eventExists()) return null;

    const current = this.sharedEditToken();
    if (!regenerate && current) {
      return current;
    }

    const token = generateUuid();
    const path = `events/${SHARED_EVENT_ID}`;
    try {
      await updateDoc(doc(db, 'events', SHARED_EVENT_ID), {
        sharedEditToken: token,
        updatedAt: serverTimestamp(),
      });
      this.sharedEditToken.set(token);
      this.showToast(
        regenerate
          ? 'Nuovo link condiviso generato (il precedente non è più valido)'
          : 'Link di modifica condiviso generato',
        'success',
      );
      return token;
    } catch (error) {
      const code = this.extractErrorCode(error);
      this.showToast(
        code === 'permission-denied'
          ? 'Permesso negato: pubblica le regole Firestore aggiornate con deploy.ps1 -WithRules'
          : 'Errore nella generazione del link condiviso',
        'error',
      );
      this.logHandledError(error, OperationType.UPDATE, path);
      return null;
    }
  }

  async addFamily(title: string, photoUrl = ''): Promise<boolean> {
    if (!this.isAdmin() || !this.eventExists()) return false;

    const trimmedTitle = title.trim().slice(0, FIELD_LIMITS.familyTitleMax);
    if (!trimmedTitle) return false;

    const cleanedPhoto = this.sanitizePhotoUrl(
      photoUrl,
      FIELD_LIMITS.familyPhotoMax,
    );
    const existing = this.families();
    const nextOrder =
      existing.reduce((max, f) => Math.max(max, f.sortOrder), -1) + 1;
    const newId = generateUuid();
    const actor = this.actorId();
    const path = `events/${SHARED_EVENT_ID}/families/${newId}`;

    try {
      await setDoc(doc(db, 'events', SHARED_EVENT_ID, 'families', newId), {
        id: newId,
        eventId: SHARED_EVENT_ID,
        title: trimmedTitle,
        photoUrl: cleanedPhoto,
        searchKeywords: trimmedTitle
          .toLowerCase()
          .slice(0, FIELD_LIMITS.searchKeywordsMax),
        editToken: generateUuid(),
        sortOrder: nextOrder,
        tilt: TILT_ROTATION[nextOrder % TILT_ROTATION.length],
        staggered: nextOrder % 2 === 1,
        createdBy: actor,
        updatedBy: actor,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      this.showToast('Nucleo familiare aggiunto', 'success');
      return true;
    } catch (error) {
      const code = this.extractErrorCode(error);
      this.showToast(
        code === 'permission-denied'
          ? 'Permesso negato: aggiorna le regole Firestore su comunionedb'
          : "Errore nell'aggiunta del nucleo familiare",
        'error',
      );
      this.logHandledError(error, OperationType.CREATE, path);
      return false;
    }
  }

  async updateFamily(
    familyId: string,
    update: FamilyUpdate,
  ): Promise<boolean> {
    if (!this.isAdmin() || !this.eventExists()) return false;

    const current = this.families().find((f) => f.id === familyId);
    if (!current) return false;

    const trimmedTitle = update.title
      .trim()
      .slice(0, FIELD_LIMITS.familyTitleMax);
    if (!trimmedTitle) return false;

    const cleanedPhoto = this.sanitizePhotoUrl(
      update.photoUrl,
      FIELD_LIMITS.familyPhotoMax,
    );
    const mergedKeywords = `${current.searchKeywords} ${trimmedTitle.toLowerCase()}`
      .trim()
      .slice(0, FIELD_LIMITS.searchKeywordsMax);
    const path = `events/${SHARED_EVENT_ID}/families/${familyId}`;

    try {
      await updateDoc(
        doc(db, 'events', SHARED_EVENT_ID, 'families', familyId),
        {
          title: trimmedTitle,
          photoUrl: cleanedPhoto,
          searchKeywords: mergedKeywords,
          updatedBy: this.actorId(),
          updatedAt: serverTimestamp(),
        },
      );
      this.showToast('Nucleo familiare aggiornato', 'success');
      return true;
    } catch (error) {
      const code = this.extractErrorCode(error);
      this.showToast(
        code === 'permission-denied'
          ? 'Permesso negato: aggiorna le regole Firestore su comunionedb'
          : "Errore nell'aggiornamento del nucleo familiare",
        'error',
      );
      this.logHandledError(error, OperationType.UPDATE, path);
      return false;
    }
  }

  async deleteFamily(familyId: string): Promise<boolean> {
    if (!this.isAdmin() || !this.eventExists()) return false;

    const members = this.participants().filter((p) => p.familyId === familyId);
    for (const member of members) {
      const pPath = `events/${SHARED_EVENT_ID}/participants/${member.id}`;
      try {
        await deleteDoc(
          doc(db, 'events', SHARED_EVENT_ID, 'participants', member.id),
        );
      } catch (error) {
        this.showToast('Errore nella rimozione di un partecipante', 'error');
        this.logHandledError(error, OperationType.DELETE, pPath);
        return false;
      }
    }

    const fPath = `events/${SHARED_EVENT_ID}/families/${familyId}`;
    try {
      await deleteDoc(doc(db, 'events', SHARED_EVENT_ID, 'families', familyId));
      this.showToast('Nucleo familiare rimosso', 'info');
      return true;
    } catch (error) {
      const code = this.extractErrorCode(error);
      this.showToast(
        code === 'permission-denied'
          ? 'Permesso negato: aggiorna le regole Firestore su comunionedb'
          : 'Errore nella rimozione del nucleo familiare',
        'error',
      );
      this.logHandledError(error, OperationType.DELETE, fPath);
      return false;
    }
  }

  /**
   * Updates the home cover image stored on the shared event document.
   * Pass an empty string to restore the built-in default image.
   */
  async updateHeroImage(url: string): Promise<boolean> {
    if (!this.isAdmin() || !this.eventExists()) return false;

    const trimmed = url.trim();
    const cleaned = this.sanitizePhotoUrl(
      trimmed,
      FIELD_LIMITS.eventHeroPhotoMax,
    );
    if (trimmed && !cleaned) {
      this.showToast(
        "Foto di copertina non valida: usa un link https:// o un'immagine JPEG/PNG/WebP",
        'error',
      );
      return false;
    }

    const path = `events/${SHARED_EVENT_ID}`;
    this.isSavingHeroImage.set(true);
    try {
      await updateDoc(doc(db, 'events', SHARED_EVENT_ID), {
        heroImageUrl: cleaned,
        updatedAt: serverTimestamp(),
      });
      this.heroImageUrl.set(cleaned);
      this.showToast(
        cleaned
          ? 'Foto di copertina aggiornata'
          : 'Foto di copertina ripristinata',
        'success',
      );
      return true;
    } catch (error) {
      const code = this.extractErrorCode(error);
      this.showToast(
        code === 'permission-denied'
          ? 'Permesso negato: pubblica le regole Firestore aggiornate con deploy.ps1 -WithRules'
          : 'Errore nel salvataggio della foto di copertina',
        'error',
      );
      this.logHandledError(error, OperationType.UPDATE, path);
      return false;
    } finally {
      this.isSavingHeroImage.set(false);
    }
  }

  private assertCanEditFamily(familyId: string): boolean {
    const fam = this.families().find((f) => f.id === familyId);
    if (!this.canEditFamily(fam)) {
      this.showToast(
        'Sola lettura: apri un link di modifica valido o accedi come Admin',
        'info',
      );
      return false;
    }
    return true;
  }

  async toggleAttendance(
    familyId: string,
    participantId: string,
    attending: boolean,
  ): Promise<void> {
    if (!this.eventExists()) {
      this.showToast('Database online non ancora pronto', 'error');
      return;
    }
    if (!this.assertCanEditFamily(familyId)) return;

    const path = `events/${SHARED_EVENT_ID}/participants/${participantId}`;
    try {
      await updateDoc(
        doc(db, 'events', SHARED_EVENT_ID, 'participants', participantId),
        {
          attending,
          updatedBy: this.actorId(),
          updatedAt: serverTimestamp(),
        },
      );
      this.showToast(
        attending ? 'Partecipazione confermata (Sì)' : 'Partecipazione impostata su No',
        'success',
      );
    } catch (error) {
      this.showToast('Errore nel salvataggio della presenza', 'error');
      this.logHandledError(error, OperationType.UPDATE, path);
    }
  }

  async updateParticipantDetails(
    familyId: string,
    participantId: string,
    details: ParticipantDetailsUpdate,
  ): Promise<boolean> {
    if (!this.eventExists()) {
      this.showToast('Database online non ancora pronto', 'error');
      return false;
    }
    if (!this.assertCanEditFamily(familyId)) return false;

    const current = this.participants().find((p) => p.id === participantId);
    const sanitizedIntols = this.sanitizeIntolerances(details.intolerances);
    const sanitizedNotes = details.notes.trim().slice(0, FIELD_LIMITS.notesMax);
    const payload: Record<string, unknown> = {
      isChild: details.isChild,
      vegetarian: details.vegetarian,
      intolerances: sanitizedIntols,
      notes: sanitizedNotes,
      updatedBy: this.actorId(),
      updatedAt: serverTimestamp(),
    };

    if (this.isAdmin() && details.name !== undefined) {
      const trimmedName = details.name
        .trim()
        .slice(0, FIELD_LIMITS.participantNameMax);
      if (trimmedName && trimmedName !== current?.name) {
        payload['name'] = trimmedName;
      }
    }

    let photoChanged = false;
    if (details.photoUrl !== undefined) {
      const cleanedPhoto = this.sanitizePhotoUrl(
        details.photoUrl,
        FIELD_LIMITS.participantPhotoMax,
      );
      if (cleanedPhoto !== (current?.photoUrl ?? '')) {
        payload['photoUrl'] = cleanedPhoto;
        photoChanged = true;
      }
    }

    const path = `events/${SHARED_EVENT_ID}/participants/${participantId}`;

    try {
      await updateDoc(
        doc(db, 'events', SHARED_EVENT_ID, 'participants', participantId),
        payload,
      );
      this.showToast('Modifiche salvate online', 'success');
      return true;
    } catch (error) {
      const code = this.extractErrorCode(error);
      this.showToast(
        code === 'permission-denied' && photoChanged
          ? 'Permesso negato per la foto: aggiorna le regole Firestore su comunionedb'
          : 'Errore nel salvataggio delle preferenze',
        'error',
      );
      this.logHandledError(error, OperationType.UPDATE, path);
      return false;
    }
  }

  async addParticipant(
    familyId: string,
    name: string,
    parentId = '',
  ): Promise<Participant | null> {
    if (!this.eventExists()) {
      this.showToast('Database online non ancora pronto', 'error');
      return null;
    }
    if (!this.assertCanEditFamily(familyId)) return null;

    const trimmedName = name.trim().slice(0, FIELD_LIMITS.participantNameMax);
    if (!trimmedName) return null;

    const existingInFamily = this.participants().filter(
      (p) => p.familyId === familyId,
    );
    const nextOrder =
      existingInFamily.reduce((max, p) => Math.max(max, p.sortOrder), -1) + 1;

    const actor = this.actorId();
    const newId = generateUuid();
    const isChild = Boolean(parentId);
    const updatedKeywords = (
      (this.families().find((f) => f.id === familyId)?.searchKeywords ?? '') +
      ' ' +
      trimmedName.toLowerCase()
    )
      .trim()
      .slice(0, FIELD_LIMITS.searchKeywordsMax);

    const path = `events/${SHARED_EVENT_ID}/participants/${newId}`;
    try {
      await setDoc(doc(db, 'events', SHARED_EVENT_ID, 'participants', newId), {
        id: newId,
        eventId: SHARED_EVENT_ID,
        familyId,
        parentId,
        name: trimmedName,
        attending: true,
        isChild,
        vegetarian: false,
        intolerances: [],
        notes: '',
        sortOrder: nextOrder,
        createdBy: actor,
        updatedBy: actor,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      await updateDoc(doc(db, 'events', SHARED_EVENT_ID, 'families', familyId), {
        searchKeywords: updatedKeywords,
        updatedBy: actor,
        updatedAt: serverTimestamp(),
      });
      this.showToast('Partecipante aggiunto: completa foto e dettagli', 'success');
      return {
        id: newId,
        eventId: SHARED_EVENT_ID,
        familyId,
        parentId,
        name: trimmedName,
        photoUrl: '',
        attending: true,
        isChild,
        vegetarian: false,
        intolerances: [],
        notes: '',
        sortOrder: nextOrder,
        createdBy: actor,
        updatedBy: actor,
      };
    } catch (error) {
      const code = this.extractErrorCode(error);
      this.showToast(
        code === 'permission-denied'
          ? 'Permesso negato: verifica le regole Firestore su comunionedb'
          : "Errore nell'aggiunta del partecipante",
        'error',
      );
      this.logHandledError(error, OperationType.CREATE, path);
      return null;
    }
  }

  async deleteParticipant(
    familyId: string,
    participantId: string,
  ): Promise<void> {
    if (!this.isAdmin() || !this.eventExists()) return;

    const toRemoveIds = this.participants()
      .filter(
        (p) =>
          p.familyId === familyId &&
          (p.id === participantId || p.parentId === participantId),
      )
      .map((p) => p.id);

    for (const id of toRemoveIds) {
      const path = `events/${SHARED_EVENT_ID}/participants/${id}`;
      try {
        await deleteDoc(doc(db, 'events', SHARED_EVENT_ID, 'participants', id));
      } catch (error) {
        this.showToast('Errore nella rimozione del partecipante', 'error');
        this.logHandledError(error, OperationType.DELETE, path);
        return;
      }
    }
    this.showToast('Partecipante rimosso', 'info');
  }

  canDeletePhoto(photo: EventPhoto): boolean {
    if (this.isAdmin()) return true;
    if (!photo.familyId) return false;
    const fam = this.families().find((f) => f.id === photo.familyId);
    return this.hasValidFamilyLink(fam);
  }

  getNextPhotoSequence(subjectKey: string): number {
    const normalized = subjectKey.trim().toLowerCase();
    const maxSeq = this.photos()
      .filter((p) => p.subjectKey.trim().toLowerCase() === normalized)
      .reduce((max, p) => Math.max(max, p.sequence), 0);
    return maxSeq + 1;
  }

  async addEventPhoto(input: NewEventPhotoInput): Promise<boolean> {
    if (!this.eventExists()) {
      this.showToast('Database online non ancora pronto', 'error');
      return false;
    }

    const photoId = generateUuid();
    const actor = this.isAdmin()
      ? 'admin-ui'
      : input.familyId
        ? 'family-link'
        : 'guest';
    const path = `events/${SHARED_EVENT_ID}/photos/${photoId}`;

    try {
      await setDoc(doc(db, 'events', SHARED_EVENT_ID, 'photos', photoId), {
        id: photoId,
        eventId: SHARED_EVENT_ID,
        familyId: input.familyId,
        participantId: input.participantId,
        authorName: input.authorName.trim().slice(0, FIELD_LIMITS.photoAuthorMax),
        subjectKey: input.subjectKey.trim().toLowerCase().slice(0, 128),
        sequence: Math.max(1, Math.round(input.sequence)),
        originalUrl: input.originalUrl.slice(0, FIELD_LIMITS.photoExternalUrlMax),
        thumbUrl: input.thumbUrl.slice(0, FIELD_LIMITS.photoExternalUrlMax),
        downloadUrl: input.downloadUrl.slice(0, FIELD_LIMITS.photoExternalUrlMax),
        publicId: input.publicId.slice(0, FIELD_LIMITS.photoPublicIdMax),
        caption: input.caption.trim().slice(0, FIELD_LIMITS.photoCaptionMax),
        width: Math.max(0, Math.round(input.width)),
        height: Math.max(0, Math.round(input.height)),
        createdBy: actor,
        createdAt: serverTimestamp(),
      });
      if (!this.photosAttached()) {
        this.photoCountFallback.update((count) => count + 1);
      }
      return true;
    } catch (error) {
      const code = this.extractErrorCode(error);
      this.showToast(
        code === 'permission-denied'
          ? 'Permesso negato: aggiorna le regole Firestore su comunionedb per salvare le foto'
          : 'Errore nel salvataggio del riferimento foto',
        'error',
      );
      this.logHandledError(error, OperationType.CREATE, path);
      return false;
    }
  }

  async deleteEventPhoto(photo: EventPhoto): Promise<boolean> {
    if (!this.canDeletePhoto(photo) || !this.eventExists()) return false;
    const path = `events/${SHARED_EVENT_ID}/photos/${photo.id}`;
    try {
      await deleteDoc(doc(db, 'events', SHARED_EVENT_ID, 'photos', photo.id));
      if (!this.photosAttached()) {
        this.photoCountFallback.update((count) => Math.max(0, count - 1));
      }
      this.showToast('Foto rimossa dal collage', 'info');
      return true;
    } catch (error) {
      this.showToast('Errore nella rimozione della foto', 'error');
      this.logHandledError(error, OperationType.DELETE, path);
      return false;
    }
  }

  showToast(text: string, tone: ToastMessage['tone'] = 'info'): void {
    this.toast.set({ text, tone });
    if (this.toastTimer) clearTimeout(this.toastTimer);
    this.toastTimer = setTimeout(() => {
      this.toast.set(null);
    }, 3500);
  }

  private sanitizePhotoUrl(raw: string, maxDataChars: number): string {
    const trimmed = raw.trim();
    if (!trimmed) return '';
    if (trimmed.startsWith('https://')) {
      return trimmed.slice(0, 1000);
    }
    if (
      /^data:image\/(jpeg|jpg|png|webp);base64,/i.test(trimmed) &&
      trimmed.length <= maxDataChars
    ) {
      return trimmed;
    }
    return '';
  }

  private sanitizeIntolerances(values: string[]): string[] {
    const seen = new Set<string>();
    const result: string[] = [];
    for (const raw of values) {
      const cleaned = raw.trim().slice(0, FIELD_LIMITS.intoleranceItemMax);
      if (!cleaned) continue;
      const key = cleaned.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      result.push(cleaned);
      if (result.length >= FIELD_LIMITS.intolerancesMaxItems) break;
    }
    return result;
  }
}
