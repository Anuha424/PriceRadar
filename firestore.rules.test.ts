// Security test cases documenting the Dirty Dozen assertions for firestore.rules.
export interface DirtyDozenCase {
  id: number;
  name: string;
  operation: 'get' | 'list' | 'create' | 'update' | 'delete';
  path: string;
  expected: 'PERMISSION_DENIED';
  payload?: Record<string, unknown>;
}

export const DIRTY_DOZEN_CASES: DirtyDozenCase[] = [
  { id: 1, name: 'Cross-user profile read', operation: 'get', path: '/users/victim', expected: 'PERMISSION_DENIED' },
  { id: 2, name: 'Unverified email write', operation: 'create', path: '/users/u1', expected: 'PERMISSION_DENIED' },
  { id: 3, name: 'Owner spoof on tracked', operation: 'create', path: '/users/u1/tracked/p1', expected: 'PERMISSION_DENIED', payload: { ownerId: 'victim' } },
  { id: 4, name: 'Shadow field injection', operation: 'create', path: '/users/u1', expected: 'PERMISSION_DENIED', payload: { isAdmin: true } },
  { id: 5, name: 'Client-forged createdAt', operation: 'create', path: '/users/u1/tracked/p1', expected: 'PERMISSION_DENIED', payload: { createdAt: '2020-01-01T00:00:00Z' } },
  { id: 6, name: 'Oversized document ID', operation: 'create', path: `/users/u1/tracked/${'a'.repeat(160)}`, expected: 'PERMISSION_DENIED' },
  { id: 7, name: 'Non-HTTPS URL scheme', operation: 'create', path: '/users/u1/tracked/p1', expected: 'PERMISSION_DENIED', payload: { url: 'javascript:alert(1)' } },
  { id: 8, name: 'Invalid marketplace enum', operation: 'update', path: '/users/u1/tracked/p1', expected: 'PERMISSION_DENIED', payload: { marketplace: 'ebay' } },
  { id: 9, name: 'Negative currentPrice', operation: 'update', path: '/users/u1/tracked/p1', expected: 'PERMISSION_DENIED', payload: { currentPrice: -500 } },
  { id: 10, name: 'Orphaned alert rule', operation: 'create', path: '/users/u1/alerts/a1', expected: 'PERMISSION_DENIED', payload: { productId: 'missing' } },
  { id: 11, name: 'Mutating immutable ownerId', operation: 'update', path: '/users/u1/tracked/p1', expected: 'PERMISSION_DENIED', payload: { ownerId: 'other' } },
  { id: 12, name: 'Cross-user tracked list', operation: 'list', path: '/users/victim/tracked', expected: 'PERMISSION_DENIED' },
];
