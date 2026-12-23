# Security Specification — Prima Comunione (Centralized Shared Database)

## 1. Data Invariants
1. `/events/{eventId}` is the single master source of truth. Only verified organizer admins (`isAdmin()`) can create, update, or delete the event document.
2. Reading or listing `/events/{eventId}/families/{familyId}` and `/events/{eventId}/participants/{participantId}` requires a verified Google account (`email_verified == true`), matching `resource.data.eventId == eventId`, and `accessMode == 'shared'` on the parent event document.
3. Only `isAdmin()` can create or delete `/events/{eventId}/families/{familyId}`. Verified participants can update `searchKeywords` and audit metadata (`updatedBy`, `updatedAt`) when adding guests, while admins can update all mutable family fields.
4. Every `/events/{eventId}/participants/{participantId}` document MUST reference an existing parent family document (`exists(/databases/$(database)/documents/events/$(eventId)/families/$(familyId))`).
5. Verified users can create participants (`createdBy == request.auth.uid`, `updatedBy == request.auth.uid`), update RSVP/dietary/note fields (`updatedBy == request.auth.uid`), and delete participants they created (`existing().createdBy == request.auth.uid`) or any participant if `isAdmin()`.
6. `intolerances` is strictly bounded (`size() <= 15`, non-empty first element string `1..60` chars), `notes` `<= 500` chars, `photoUrl` starts with `https://`.
7. `id`, `eventId`, `familyId`, `parentId`, `organizerUid`, `createdBy`, and `createdAt` are immutable after creation. All timestamps MUST match `request.time`.
8. The optional `heroImageUrl` field on `/events/{eventId}` (home cover image set from the Admin area) accepts only `https://` links (8..1000 chars) or base64 JPEG/PNG/WebP data URLs up to 320000 chars. Along with `title` and `dateLabel`, it is the only mutable field on the event document; every other key is immutable on update.
9. `/events/{eventId}/visits/{visitId}` is an append-only access log for the admin summary. `familyId` is either an existing family id (`exists(.../families/$(familyId))`) or the empty string for anonymous visitors. Documents carry `createdAt == request.time` and can never be updated or deleted by clients. The log stores only `familyId`, a truncated `userAgent` (<= 300 chars) and the server timestamp — no credentials, tokens, names or IP-derived identifiers.

## 2. The "Dirty Dozen" Adversarial Payloads
1. Unauthenticated read/list on `/events/prima-comunione/families` -> `PERMISSION_DENIED`
2. Unverified email spoofing `francyfloro@gmail.com` with `email_verified: false` -> `PERMISSION_DENIED`
3. Non-admin creating or deleting `/events/prima-comunione` -> `PERMISSION_DENIED`
4. Non-admin creating or deleting a family document -> `PERMISSION_DENIED`
5. Shadow field injection (`isAdmin: true`) on participant create/update -> `PERMISSION_DENIED`
6. Poisoned document ID (`bad$id!chars`) -> `PERMISSION_DENIED`
7. Client-side timestamp forgery (`createdAt != request.time`) -> `PERMISSION_DENIED`
8. Orphan participant write pointing to a missing `familyId` -> `PERMISSION_DENIED`
9. `createdBy` or `updatedBy` spoofing to another user's UID -> `PERMISSION_DENIED`
10. Array bomb (50 entries in `intolerances`) -> `PERMISSION_DENIED`
11. Value poisoning (`attending: "yes"` string instead of boolean) -> `PERMISSION_DENIED`
12. Immutable field tampering (`familyId` or `eventId` changed on update) -> `PERMISSION_DENIED`
