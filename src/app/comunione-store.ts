import { isPlatformBrowser } from '@angular/common';
import {
  Injectable,
  PLATFORM_ID,
  computed,
  inject,
  signal,
} from '@angular/core';
import {
  User,
  onAuthStateChanged,
  signInWithPopup,
  signOut as firebaseSignOut,
} from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import {
  auth,
  db,
  googleProvider,
  handleFirestoreError,
  testFirestoreConnection,
} from './firebase';
import {
  FIELD_LIMITS,
  Family,
  FamilyWithStats,
  OperationType,
  Participant,
  ParticipantDetailsUpdate,
  ParticipantNode,
} from './models';
import { SEED_FAMILIES, SEED_PARTICIPANTS } from './seed-data';

const LOCAL_STORAGE_KEY = 'prima_comunione_state_v1';

interface LocalState {
  families: Family[];
  participants: Participant[];
}

export interface ToastMessage {
  text: string;
  tone: 'success' | 'error' | 'info';
}

@Injectable({ providedIn: 'root' })
export class ComunioneStore {
  private readonly platformId = inject(PLATFORM_ID);
  private readonly isBrowser = isPlatformBrowser(this.platformId);

  readonly authReady = signal(false);
  readonly currentUser = signal<User | null>(null);
  readonly isSigningIn = signal(false);
  readonly isLoadingCloud = signal(false);
  readonly isSeedingCloud = signal(false);
  readonly cloudHasData = signal(false);
  readonly toast = signal<ToastMessage | null>(null);

  readonly families = signal<Family[]>(this.cloneSeedFamilies());
  readonly participants = signal<Participant[]>(this.cloneSeedParticipants());

  private toastTimer: ReturnType<typeof setTimeout> | null = null;

  readonly isSignedIn = computed(() => this.currentUser() !== null);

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
    if (!this.isBrowser) {
      this.authReady.set(true);
      return;
    }

    this.restoreLocalState();
    void testFirestoreConnection();

    onAuthStateChanged(auth, (user) => {
      this.currentUser.set(user);
      this.authReady.set(true);
      if (user) {
        void this.loadCloudData(user);
      } else {
        this.cloudHasData.set(false);
        this.restoreLocalState();
      }
    });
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

  async signInWithGoogle(): Promise<void> {
    if (!this.isBrowser || this.isSigningIn()) return;
    this.isSigningIn.set(true);
    try {
      await signInWithPopup(auth, googleProvider);
      this.showToast('Accesso effettuato con Google', 'success');
    } catch (error) {
      console.error('Google Sign-In error:', error);
      this.showToast('Accesso non riuscito. Riprova.', 'error');
    } finally {
      this.isSigningIn.set(false);
    }
  }

  async signOut(): Promise<void> {
    if (!this.isBrowser) return;
    try {
      await firebaseSignOut(auth);
      this.cloudHasData.set(false);
      this.showToast('Sessione chiusa', 'info');
    } catch (error) {
      console.error('Sign-Out error:', error);
      this.showToast('Errore durante la disconnessione', 'error');
    }
  }

  async loadCloudData(user: User): Promise<void> {
    this.isLoadingCloud.set(true);
    const path = 'families';
    try {
      const famQuery = query(
        collection(db, path),
        where('ownerId', '==', user.uid),
        limit(50),
      );
      const famSnap = await getDocs(famQuery);
      if (famSnap.empty) {
        this.cloudHasData.set(false);
        return;
      }

      const loadedFamilies: Family[] = famSnap.docs.map((d) => {
        const data = d.data();
        return {
          id: String(data['id'] ?? d.id),
          title: String(data['title'] ?? ''),
          photoUrl: String(data['photoUrl'] ?? ''),
          searchKeywords: String(data['searchKeywords'] ?? ''),
          sortOrder: Number(data['sortOrder'] ?? 0),
          tilt: (data['tilt'] as Family['tilt']) ?? '-rotate-1',
          staggered: Boolean(data['staggered']),
          ownerId: String(data['ownerId'] ?? user.uid),
        };
      });

      const loadedParticipants: Participant[] = [];
      for (const fam of loadedFamilies) {
        const partPath = `families/${fam.id}/participants`;
        try {
          const partQuery = query(
            collection(db, partPath),
            where('ownerId', '==', user.uid),
            limit(50),
          );
          const partSnap = await getDocs(partQuery);
          for (const pd of partSnap.docs) {
            const pdata = pd.data();
            loadedParticipants.push({
              id: String(pdata['id'] ?? pd.id),
              familyId: String(pdata['familyId'] ?? fam.id),
              parentId: String(pdata['parentId'] ?? ''),
              name: String(pdata['name'] ?? ''),
              attending: Boolean(pdata['attending']),
              isChild: Boolean(pdata['isChild']),
              vegetarian: Boolean(pdata['vegetarian']),
              intolerances: Array.isArray(pdata['intolerances'])
                ? pdata['intolerances'].map((item) => String(item))
                : [],
              notes: String(pdata['notes'] ?? ''),
              sortOrder: Number(pdata['sortOrder'] ?? 0),
              ownerId: String(pdata['ownerId'] ?? user.uid),
            });
          }
        } catch (err) {
          handleFirestoreError(err, OperationType.LIST, partPath);
        }
      }

      this.families.set(loadedFamilies.sort((a, b) => a.sortOrder - b.sortOrder));
      this.participants.set(
        loadedParticipants.sort((a, b) => a.sortOrder - b.sortOrder),
      );
      this.cloudHasData.set(true);
      this.saveLocalState();
    } catch (error) {
      this.showToast('Impossibile leggere i dati dal cloud', 'error');
      handleFirestoreError(error, OperationType.LIST, path);
    } finally {
      this.isLoadingCloud.set(false);
    }
  }

  async seedWorkspaceToCloud(): Promise<void> {
    const user = this.currentUser();
    if (!user || this.isSeedingCloud()) return;
    if (this.cloudHasData()) return;

    this.isSeedingCloud.set(true);
    try {
      const famBatch = writeBatch(db);
      const currentFamilies = this.families();
      for (const fam of currentFamilies) {
        const famRef = doc(db, 'families', fam.id);
        famBatch.set(famRef, {
          id: fam.id,
          title: fam.title.slice(0, FIELD_LIMITS.familyTitleMax),
          photoUrl: fam.photoUrl.slice(0, FIELD_LIMITS.photoUrlMax),
          searchKeywords: fam.searchKeywords.slice(
            0,
            FIELD_LIMITS.searchKeywordsMax,
          ),
          sortOrder: Math.max(0, Math.round(fam.sortOrder)),
          tilt: fam.tilt,
          staggered: fam.staggered,
          ownerId: user.uid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
      await famBatch.commit();

      const partBatch = writeBatch(db);
      const currentParticipants = this.participants();
      for (const p of currentParticipants) {
        const partRef = doc(db, 'families', p.familyId, 'participants', p.id);
        partBatch.set(partRef, {
          id: p.id,
          familyId: p.familyId,
          parentId: p.parentId,
          name: p.name.slice(0, FIELD_LIMITS.participantNameMax),
          attending: p.attending,
          isChild: p.isChild,
          vegetarian: p.vegetarian,
          intolerances: this.sanitizeIntolerances(p.intolerances),
          notes: p.notes.slice(0, FIELD_LIMITS.notesMax),
          sortOrder: Math.max(0, Math.round(p.sortOrder)),
          ownerId: user.uid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
      await partBatch.commit();

      this.cloudHasData.set(true);
      this.showToast('Elenco famiglie salvato nel cloud', 'success');
    } catch (error) {
      this.showToast('Errore nel salvataggio iniziale nel cloud', 'error');
      handleFirestoreError(error, OperationType.WRITE, 'families');
    } finally {
      this.isSeedingCloud.set(false);
    }
  }

  async toggleAttendance(
    familyId: string,
    participantId: string,
    attending: boolean,
  ): Promise<void> {
    const previous = this.participants();
    this.participants.update((list) =>
      list.map((p) => (p.id === participantId ? { ...p, attending } : p)),
    );
    this.saveLocalState();

    const user = this.currentUser();
    if (!user || !this.cloudHasData()) return;

    const path = `families/${familyId}/participants/${participantId}`;
    try {
      await updateDoc(doc(db, 'families', familyId, 'participants', participantId), {
        attending,
        updatedAt: serverTimestamp(),
      });
    } catch (error) {
      this.participants.set(previous);
      this.saveLocalState();
      this.showToast('Errore nel salvataggio della presenza', 'error');
      handleFirestoreError(error, OperationType.UPDATE, path);
    }
  }

  async updateParticipantDetails(
    familyId: string,
    participantId: string,
    details: ParticipantDetailsUpdate,
  ): Promise<void> {
    const sanitizedIntols = this.sanitizeIntolerances(details.intolerances);
    const sanitizedNotes = details.notes.trim().slice(0, FIELD_LIMITS.notesMax);

    const previous = this.participants();
    this.participants.update((list) =>
      list.map((p) =>
        p.id === participantId
          ? {
              ...p,
              isChild: details.isChild,
              vegetarian: details.vegetarian,
              intolerances: sanitizedIntols,
              notes: sanitizedNotes,
            }
          : p,
      ),
    );
    this.saveLocalState();
    this.showToast('Preferenze salvate', 'success');

    const user = this.currentUser();
    if (!user || !this.cloudHasData()) return;

    const path = `families/${familyId}/participants/${participantId}`;
    try {
      await updateDoc(doc(db, 'families', familyId, 'participants', participantId), {
        isChild: details.isChild,
        vegetarian: details.vegetarian,
        intolerances: sanitizedIntols,
        notes: sanitizedNotes,
        updatedAt: serverTimestamp(),
      });
    } catch (error) {
      this.participants.set(previous);
      this.saveLocalState();
      this.showToast('Errore nel salvataggio delle preferenze', 'error');
      handleFirestoreError(error, OperationType.UPDATE, path);
    }
  }

  async addParticipant(
    familyId: string,
    name: string,
    parentId = '',
  ): Promise<void> {
    const trimmedName = name.trim().slice(0, FIELD_LIMITS.participantNameMax);
    if (!trimmedName) return;

    const existingInFamily = this.participants().filter(
      (p) => p.familyId === familyId,
    );
    const nextOrder =
      existingInFamily.reduce((max, p) => Math.max(max, p.sortOrder), -1) + 1;

    const newId = `p_${Date.now()}_${Math.floor(Math.random() * 1000)}`;
    const newParticipant: Participant = {
      id: newId,
      familyId,
      parentId,
      name: trimmedName,
      attending: true,
      isChild: Boolean(parentId),
      vegetarian: false,
      intolerances: [],
      notes: '',
      sortOrder: nextOrder,
      ownerId: this.currentUser()?.uid,
    };

    const previous = this.participants();
    const previousFamilies = this.families();
    const updatedKeywords = (
      (previousFamilies.find((f) => f.id === familyId)?.searchKeywords ?? '') +
      ' ' +
      trimmedName.toLowerCase()
    )
      .trim()
      .slice(0, FIELD_LIMITS.searchKeywordsMax);

    this.participants.update((list) => [...list, newParticipant]);
    this.families.update((list) =>
      list.map((f) =>
        f.id === familyId ? { ...f, searchKeywords: updatedKeywords } : f,
      ),
    );
    this.saveLocalState();
    this.showToast('Partecipante aggiunto', 'success');

    const user = this.currentUser();
    if (!user || !this.cloudHasData()) return;

    const path = `families/${familyId}/participants/${newId}`;
    try {
      await setDoc(doc(db, 'families', familyId, 'participants', newId), {
        id: newId,
        familyId,
        parentId,
        name: trimmedName,
        attending: true,
        isChild: Boolean(parentId),
        vegetarian: false,
        intolerances: [],
        notes: '',
        sortOrder: nextOrder,
        ownerId: user.uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      await updateDoc(doc(db, 'families', familyId), {
        searchKeywords: updatedKeywords,
        updatedAt: serverTimestamp(),
      });
    } catch (error) {
      this.participants.set(previous);
      this.families.set(previousFamilies);
      this.saveLocalState();
      this.showToast("Errore nell'aggiunta del partecipante", 'error');
      handleFirestoreError(error, OperationType.CREATE, path);
    }
  }

  async deleteParticipant(
    familyId: string,
    participantId: string,
  ): Promise<void> {
    const previous = this.participants();
    const toRemoveIds = new Set(
      previous
        .filter(
          (p) =>
            p.familyId === familyId &&
            (p.id === participantId || p.parentId === participantId),
        )
        .map((p) => p.id),
    );

    this.participants.update((list) => list.filter((p) => !toRemoveIds.has(p.id)));
    this.saveLocalState();
    this.showToast('Partecipante rimosso', 'info');

    const user = this.currentUser();
    if (!user || !this.cloudHasData()) return;

    for (const id of toRemoveIds) {
      const path = `families/${familyId}/participants/${id}`;
      try {
        await deleteDoc(doc(db, 'families', familyId, 'participants', id));
      } catch (error) {
        this.participants.set(previous);
        this.saveLocalState();
        this.showToast('Errore nella rimozione', 'error');
        handleFirestoreError(error, OperationType.DELETE, path);
      }
    }
  }

  showToast(text: string, tone: ToastMessage['tone'] = 'info'): void {
    this.toast.set({ text, tone });
    if (this.toastTimer) clearTimeout(this.toastTimer);
    this.toastTimer = setTimeout(() => {
      this.toast.set(null);
    }, 3000);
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

  private cloneSeedFamilies(): Family[] {
    return SEED_FAMILIES.map((f) => ({ ...f }));
  }

  private cloneSeedParticipants(): Participant[] {
    return SEED_PARTICIPANTS.map((p) => ({
      ...p,
      intolerances: [...p.intolerances],
    }));
  }

  private saveLocalState(): void {
    if (!this.isBrowser) return;
    try {
      const payload: LocalState = {
        families: this.families(),
        participants: this.participants(),
      };
      localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(payload));
    } catch {
      // Ignore storage quota errors in restricted iframe contexts.
    }
  }

  private restoreLocalState(): void {
    if (!this.isBrowser) return;
    try {
      const raw = localStorage.getItem(LOCAL_STORAGE_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw) as Partial<LocalState>;
      if (Array.isArray(parsed.families) && parsed.families.length > 0) {
        this.families.set(parsed.families);
      }
      if (Array.isArray(parsed.participants)) {
        this.participants.set(parsed.participants);
      }
    } catch {
      // Ignore corrupted local cache.
    }
  }
}
