# Security Specification (Firestore Rules TDD)

## 1. Data Invariants
1. All bank data (`bankConfig`, `accounts`, `transactions`, `pendingTransfers`, `alerts`, `auditLogs`, `supportMessages`) is readable and writable **only** by the verified bootstrapped owner (`danielrobert1702@gmail.com` with `email_verified == true`) or an explicitly granted admin in `/admins/{uid}`.
2. Unauthenticated users and non-admin Google accounts cannot read, list, create, update, or delete any document.
3. Every single-document operation (`get`, `create`, `update`, `delete`) validates its path ID with `isValidId()` (`^[a-zA-Z0-9_\-]+$`, max 128 chars).
4. Every `create` and `update` enforces strict keys (`hasAll` + `hasOnly` on create, `affectedKeys().hasOnly(...)` on update), strict types, numeric bounds, enum values, and `.size()` caps on every string.
5. Every `auditLogs` entry is immutable (no updates or deletes by standard flows; only owner/admin can delete if needed for cleanup? Actually immutable: `allow update, delete: if false;`).
6. Every timestamp (`createdAt`, `updatedAt`) must equal `request.time`.
7. A `transaction` cannot be created referencing a non-existent account (`existsAfter` check).
8. Only the bootstrapped owner can grant or revoke `/admins/{uid}` roles.

## 2. The "Dirty Dozen" Adversarial Payloads
1. **Unauthenticated read of `/accounts/chk-3421`** -> `PERMISSION_DENIED`.
2. **Non-admin verified user lists `/transactions`** -> `PERMISSION_DENIED`.
3. **Spoofed email claim (`email: 'danielrobert1702@gmail.com'`, `email_verified: false`) writes `/bankConfig/settings`** -> `PERMISSION_DENIED`.
4. **Shadow field (`isVerified: true`) injected on `/accounts/chk-3421` create/update** -> `PERMISSION_DENIED`.
5. **Non-owner attempts to self-assign `/admins/{uid}` with `role: 'admin'`** -> `PERMISSION_DENIED`.
6. **Oversized document ID (200 chars with invalid symbols) on `/transactions/{badId}`** -> `PERMISSION_DENIED`.
7. **Value poisoning (`balance: 'lots'`) on `/accounts/chk-3421` update** -> `PERMISSION_DENIED`.
8. **Oversized string (2000 chars in `description`) on `/transactions/tx-evil`** -> `PERMISSION_DENIED`.
9. **Client-forged timestamp (`updatedAt: new Date(0)`) on `/bankConfig/settings`** -> `PERMISSION_DENIED`.
10. **Orphaned transaction referencing missing `accountId: 'ghost-acc'`** -> `PERMISSION_DENIED`.
11. **Mutating an immutable audit log entry `/auditLogs/log-1`** -> `PERMISSION_DENIED`.
12. **Invalid transaction status enum (`status: 'Hacked'`) on `/transactions/tx-1`** -> `PERMISSION_DENIED`.

## 3. Test Runner
See `firestore.rules.test.ts` for executable emulator verification cases covering all 12 payloads.
