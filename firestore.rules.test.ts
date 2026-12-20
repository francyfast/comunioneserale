export const dirtyDozenCases = [
  { id: 1, name: 'Unauthenticated Create Family', expected: 'PERMISSION_DENIED' },
  { id: 2, name: 'Unverified Email Spoof', expected: 'PERMISSION_DENIED' },
  { id: 3, name: 'Owner Spoofing', expected: 'PERMISSION_DENIED' },
  { id: 4, name: 'Shadow Field Injection', expected: 'PERMISSION_DENIED' },
  { id: 5, name: 'Poisoned Document ID', expected: 'PERMISSION_DENIED' },
  { id: 6, name: 'Client-Side Timestamp Forgery', expected: 'PERMISSION_DENIED' },
  { id: 7, name: 'Orphan Participant Write', expected: 'PERMISSION_DENIED' },
  { id: 8, name: 'Cross-Owner Participant Read/Write', expected: 'PERMISSION_DENIED' },
  { id: 9, name: 'Array Bomb (Unbounded Intolerances)', expected: 'PERMISSION_DENIED' },
  { id: 10, name: 'Value Poisoning on Allowed Update Key', expected: 'PERMISSION_DENIED' },
  { id: 11, name: 'Immutable Field Tampering', expected: 'PERMISSION_DENIED' },
  { id: 12, name: 'Blanket List Query Scraping', expected: 'PERMISSION_DENIED' },
] as const;
