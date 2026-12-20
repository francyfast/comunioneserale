# Security Specification — Prima Comunione

## 1. Data Invariants
1. Every `/families/{familyId}` document belongs to a single verified `ownerId` matching `request.auth.uid`, with strict key allowlists and server timestamps (`request.time`).
2. Every `/families/{familyId}/participants/{participantId}` document MUST reference an existing parent `/families/{familyId}` document, and its `ownerId` MUST match both the parent family's `ownerId` and `request.auth.uid` (unless verified organizer admin).
3. `intolerances` is a strictly bounded list (`size() <= 15`) where non-empty lists validate the first element is a string of bounded length (`size() <= 60`).
4. `photoUrl` must use `https://` and be `<= 1000` characters.
5. `id`, `familyId`, `ownerId`, and `createdAt` are immutable after creation.
6. Only verified email accounts (`request.auth.token.email_verified == true`) may read or write user-owned records.
7. Admin privileges require `request.auth.token.email_verified == true` AND either the bootstrapped organizer email (`francyfloro@gmail.com`) or existence of `/admins/$(request.auth.uid)`.

## 2. The "Dirty Dozen" Adversarial Payloads
1. Unauthenticated Create Family -> `PERMISSION_DENIED`
2. Unverified Email Spoof -> `PERMISSION_DENIED`
3. Owner Spoofing -> `PERMISSION_DENIED`
4. Shadow Field Injection -> `PERMISSION_DENIED`
5. Poisoned Document ID -> `PERMISSION_DENIED`
6. Client-Side Timestamp Forgery -> `PERMISSION_DENIED`
7. Orphan Participant Write -> `PERMISSION_DENIED`
8. Cross-Owner Participant Read/Write -> `PERMISSION_DENIED`
9. Array Bomb (Unbounded Intolerances) -> `PERMISSION_DENIED`
10. Value Poisoning on Allowed Update Key -> `PERMISSION_DENIED`
11. Immutable Field Tampering -> `PERMISSION_DENIED`
12. Blanket List Query Scraping -> `PERMISSION_DENIED`
