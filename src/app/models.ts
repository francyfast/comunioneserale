export type TiltPreset = '-rotate-2' | '-rotate-1' | 'rotate-1' | 'rotate-2';

export type SummaryGroup =
  | 'totale'
  | 'adulti'
  | 'bambini'
  | 'vegetariani'
  | 'intolleranti';

export const SHARED_EVENT_ID = 'prima-comunione';

export const EVENT_LOCATION = {
  name: 'Agriturismo Le Grotte',
  subtitle: 'Ricevimento e pranzo della Prima Comunione',
  mapsUrl:
    'https://www.google.com/maps/search/?api=1&query=Agriturismo+Le+Grotte+40.9267755,14.1143808',
} as const;

export function generateUuid(): string {
  if (
    typeof globalThis !== 'undefined' &&
    globalThis.crypto &&
    typeof globalThis.crypto.randomUUID === 'function'
  ) {
    return globalThis.crypto.randomUUID();
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

export interface Family {
  id: string;
  eventId?: string;
  title: string;
  photoUrl: string;
  searchKeywords: string;
  editToken?: string;
  sortOrder: number;
  tilt: TiltPreset;
  staggered: boolean;
  createdBy?: string;
  updatedBy?: string;
}

export interface FamilyUpdate {
  title: string;
  photoUrl: string;
}

export interface Participant {
  id: string;
  eventId?: string;
  familyId: string;
  parentId: string;
  name: string;
  photoUrl?: string;
  attending: boolean;
  isChild: boolean;
  vegetarian: boolean;
  intolerances: string[];
  notes: string;
  sortOrder: number;
  createdBy?: string;
  updatedBy?: string;
}

export interface ParticipantNode extends Participant {
  children: Participant[];
}

export interface FamilyWithStats extends Family {
  participants: Participant[];
  confirmedCount: number;
  totalCount: number;
}

export interface ParticipantDetailsUpdate {
  name?: string;
  photoUrl?: string;
  isChild: boolean;
  vegetarian: boolean;
  intolerances: string[];
  notes: string;
}

export interface EventPhoto {
  id: string;
  eventId: string;
  familyId: string;
  participantId: string;
  authorName: string;
  subjectKey: string;
  sequence: number;
  originalUrl: string;
  thumbUrl: string;
  downloadUrl: string;
  publicId: string;
  caption: string;
  width: number;
  height: number;
  createdBy: string;
  createdAtMs: number;
}

export interface FamilyVisit {
  id: string;
  eventId: string;
  familyId: string;
  userAgent: string;
  createdAtMs: number;
}

export interface NewEventPhotoInput {
  familyId: string;
  participantId: string;
  authorName: string;
  subjectKey: string;
  sequence: number;
  originalUrl: string;
  thumbUrl: string;
  downloadUrl: string;
  publicId: string;
  caption: string;
  width: number;
  height: number;
}

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export const FIELD_LIMITS = {
  familyTitleMax: 100,
  familyPhotoMax: 350000,
  // Client-side caps for NEW uploads (existing documents may be larger and
  // stay readable: the sanitizer keeps using the *_Max values above).
  familyPhotoCropMax: 150000,
  eventHeroPhotoMax: 320000,
  eventHeroPhotoCropMax: 180000,
  participantPhotoMax: 200000,
  photoUrlMax: 350000,
  searchKeywordsMax: 300,
  participantNameMax: 120,
  intolerancesMaxItems: 15,
  intoleranceItemMax: 60,
  notesMax: 500,
  idMax: 64,
  photoAuthorMax: 100,
  photoCaptionMax: 240,
  photoExternalUrlMax: 1000,
  photoPublicIdMax: 240,
  visitUserAgentMax: 300,
} as const;

export const STANDARD_INTOLERANCES = [
  'Lattosio',
  'Paprika',
  'Glutine',
  'Frutta a guscio',
] as const;

export const WATERCOLOR_BG_URL =
  'https://lh3.googleusercontent.com/aida/ALJJyrDw0dDtf4nnDwKvmEWBi6N-YEKEsyeG_yW7HsGTxWJQY4LG8NvrWL5EHDtRqCqzLVRXnKImNHfxa1aDCZWujbn5hgpeyK-f590TWnjJAz-frYte1VdsvDYxXrkOvf_uaCSjAnstrpybC-4QdUbqTgKILhORiiZsPV6MJftKea9KxpGsecxrH0TvtS6eXyZlr4Mb3RPD0ypMRW7eCMcSnf1GzaC7Nj5m5SC1BR_JdtOr46sSfKgO_uAU';

// Default cover image for the home page. Used until an admin saves a custom
// heroImageUrl on the shared event document (see `events/{SHARED_EVENT_ID}`).
export const HERO_CHILDREN_URL =
  'https://lh3.googleusercontent.com/aida/ALJJyrAQ1Jr_bWL7jhJN2XK7mqOS5SKUn_hFes0CYU-9qufhoYDJyNEFhMbjtVKB-lat9auqlxtt7hBFhrv7fctxOlrmOMa6LeWCL9yoj2IwXgp8458oSqnWi6uMRgrnYO8Bgc7B_NPnmpJ7kFqtErbzqG0QurGzAI_7Rv_P6EK8Uf_1Q3sA5TiAdJJidmVi9BQfV8F9OCMev3R_NdPrAkjHw8TefqoLFb_rNRBFpy6dgrY4xgGQDQ94wew';

// Hero photo crop geometry (16:9). Tuned for mobile screens: 1024 px wide is
// already ≥2× the rendered width, while keeping the base64 payload small.
export const HERO_PHOTO_CROP = {
  outputWidth: 1024,
  outputHeight: 576,
  quality: 0.7,
} as const;

// Family card crop geometry (~1.52:1, same as the 640×420 used before but
// sized for the largest card at 2× DPR).
export const FAMILY_PHOTO_CROP = {
  outputWidth: 560,
  outputHeight: 368,
  quality: 0.7,
} as const;
