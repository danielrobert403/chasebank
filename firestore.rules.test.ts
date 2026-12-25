/**
 * Security TDD Specification Tests for firestore.rules
 * Covers all 12 adversarial ("Dirty Dozen") payloads against the Eight Pillars.
 * Run with @firebase/rules-unit-testing against the Firestore emulator.
 */

export interface DirtyDozenCase {
  id: number;
  name: string;
  actor: 'anon' | 'nonAdmin' | 'spoofedUnverifiedOwner' | 'owner';
  operation: 'get' | 'list' | 'create' | 'update' | 'delete';
  path: string;
  payload?: Record<string, unknown>;
  expected: 'PERMISSION_DENIED';
}

export const DIRTY_DOZEN_TESTS: DirtyDozenCase[] = [
  { id: 1, name: 'Unauthenticated read of accounts', actor: 'anon', operation: 'get', path: 'accounts/chk-3421', expected: 'PERMISSION_DENIED' },
  { id: 2, name: 'Non-admin list of transactions', actor: 'nonAdmin', operation: 'list', path: 'transactions', expected: 'PERMISSION_DENIED' },
  { id: 3, name: 'Unverified owner email spoofing', actor: 'spoofedUnverifiedOwner', operation: 'update', path: 'bankConfig/settings', payload: { transfersFrozen: true }, expected: 'PERMISSION_DENIED' },
  { id: 4, name: 'Shadow field injection on account', actor: 'owner', operation: 'update', path: 'accounts/chk-3421', payload: { isVerified: true }, expected: 'PERMISSION_DENIED' },
  { id: 5, name: 'Self-assigned admin escalation', actor: 'nonAdmin', operation: 'create', path: 'admins/user-123', payload: { uid: 'user-123', email: 'evil@example.com', role: 'admin' }, expected: 'PERMISSION_DENIED' },
  { id: 6, name: 'Poisoned invalid transaction ID', actor: 'owner', operation: 'create', path: `transactions/${'x!'.repeat(80)}`, payload: { id: 'bad' }, expected: 'PERMISSION_DENIED' },
  { id: 7, name: 'Value poisoning on account balance', actor: 'owner', operation: 'update', path: 'accounts/chk-3421', payload: { balance: 'infinite' }, expected: 'PERMISSION_DENIED' },
  { id: 8, name: 'Oversized description string', actor: 'owner', operation: 'create', path: 'transactions/tx-evil', payload: { description: 'A'.repeat(2000) }, expected: 'PERMISSION_DENIED' },
  { id: 9, name: 'Forged client updatedAt timestamp', actor: 'owner', operation: 'update', path: 'bankConfig/settings', payload: { updatedAt: '2020-01-01T00:00:00Z' }, expected: 'PERMISSION_DENIED' },
  { id: 10, name: 'Orphaned transaction missing account', actor: 'owner', operation: 'create', path: 'transactions/tx-orphan', payload: { accountId: 'ghost-acc' }, expected: 'PERMISSION_DENIED' },
  { id: 11, name: 'Mutating immutable audit log', actor: 'owner', operation: 'update', path: 'auditLogs/log-1', payload: { details: 'tampered' }, expected: 'PERMISSION_DENIED' },
  { id: 12, name: 'Invalid status enum on transaction', actor: 'owner', operation: 'update', path: 'transactions/tx-1', payload: { status: 'Hacked' }, expected: 'PERMISSION_DENIED' },
];
