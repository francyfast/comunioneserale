export const dirtyDozenCases = [
  { id: 1, name: 'Unauthenticated read/list on shared families', expected: 'PERMISSION_DENIED' },
  { id: 2, name: 'Unverified email spoofing admin', expected: 'PERMISSION_DENIED' },
  { id: 3, name: 'Non-admin creating or deleting event doc', expected: 'PERMISSION_DENIED' },
  { id: 4, name: 'Non-admin creating or deleting family doc', expected: 'PERMISSION_DENIED' },
  { id: 5, name: 'Shadow field injection on participant', expected: 'PERMISSION_DENIED' },
  { id: 6, name: 'Poisoned document ID', expected: 'PERMISSION_DENIED' },
  { id: 7, name: 'Client-side timestamp forgery', expected: 'PERMISSION_DENIED' },
  { id: 8, name: 'Orphan participant write to missing family', expected: 'PERMISSION_DENIED' },
  { id: 9, name: 'createdBy / updatedBy UID spoofing', expected: 'PERMISSION_DENIED' },
  { id: 10, name: 'Array bomb on intolerances (> 15 items)', expected: 'PERMISSION_DENIED' },
  { id: 11, name: 'Value poisoning on allowed update key', expected: 'PERMISSION_DENIED' },
  { id: 12, name: 'Immutable field tampering (familyId/eventId)', expected: 'PERMISSION_DENIED' },
] as const;
