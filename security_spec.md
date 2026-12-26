# Security Specification & Payload-First TDD (`security_spec.md`)

## 1. Data Invariants
1. **Organization Membership Master Gate**: No user can read, list, create, update, or delete `/orgs/{orgId}/items`, `/orgs/{orgId}/sessions`, `/orgs/{orgId}/settings`, or `/orgs/{orgId}/priceHistory` unless they are an authenticated, email-verified active member at `/orgs/{orgId}/members/$(request.auth.uid)` with the required RBAC permission (or org admin / bootstrap admin).
2. **Self-Assigned Role Prevention**: When joining an organization via `/orgs/{orgId}/members/{memberUid}`:
   - Only the organization's `ownerUid` (verified via `get(/orgs/{orgId}).data.ownerUid == request.auth.uid`) or an existing `isOrgAdmin(orgId)` can grant `isAdmin: true` or arbitrary permissions.
   - An invited user creating their own member doc MUST reference a valid pending invite in `/invites/{inviteId}` whose `invitedEmail` matches `request.auth.token.email.lower()`, matching `role`, `isAdmin`, and `permissions` verbatim.
3. **PII Isolation**: `/users/{userId}` containing user email is strictly readable/writable only by `request.auth.uid == userId`. `/invites/{inviteId}` is readable only by the verified recipient email or the inviting organization's admin.
4. **Immutable Ownership & Timestamps**: `ownerUid`, `createdByUid`, and `createdAt` cannot be modified after creation. `createdAt` and `updatedAt` must equal `request.time`.
5. **Terminal State Locking**: Once an `AuditSessionDoc` reaches `status == 'completed'`, non-admin employees cannot alter or delete it; only `isOrgAdmin(orgId)` may reopen, modify, or delete completed audit records.
6. **Price Audit Trail Immutability**: `/orgs/{orgId}/priceHistory/{entryId}` is append-only (no `update` or `delete` by non-admins).
7. **Strict Key & Size Bounds**: Every document checks `keys().hasAll(...)` and `keys().hasOnly(...)`, and every string/array enforces `.size()` limits to prevent shadow fields and payload exhaustion.

## 2. "Dirty Dozen" Attack Payloads (Must All Return PERMISSION_DENIED)
1. **Unauthenticated Item Read**: `get(/orgs/org1/items/item_1)` with `auth = null` -> DENIED.
2. **Unverified Email Write**: Authenticated user with `email_verified = false` attempts `create(/orgs/org1)` -> DENIED.
3. **Cross-Tenant Item Injection**: Authenticated member of `org1` attempts `create(/orgs/org2/items/item_1)` -> DENIED.
4. **Self-Escalated Admin Membership**: Non-owner user creates `/orgs/org1/members/attackerUid` with `isAdmin: true` without a valid admin-signed invite -> DENIED.
5. **Shadow Field Injection**: Valid member creates an `InventoryItem` with extra ghost field `isVerified: true` -> DENIED (`keys().hasOnly(...)`).
6. **ID Poisoning**: Creating `/orgs/org1/items/bad$id/with/../../junk` or `id.size() > 128` -> DENIED (`isValidId`).
7. **Spoofed Created Timestamp**: Creating an item with backdated `createdAt: "2020-01-01T00:00:00Z"` instead of `request.time` -> DENIED.
8. **Audit Tampering After Completion**: Non-admin employee attempts `update` on a `status: 'completed'` session in `/orgs/org1/sessions/sess_1` -> DENIED.
9. **Unauthorized Price History Deletion**: Non-admin employee attempts `delete` on `/orgs/org1/priceHistory/ph_1` -> DENIED.
10. **PII Harvesting (`users` list/get)**: Authenticated user A attempts `get(/users/userB)` or `list(/users)` -> DENIED.
11. **Invite Hijacking**: User B (`bob@gmail.com`) attempts to read/accept `/invites/inv_alice` addressed to `alice@gmail.com` -> DENIED.
12. **Unbounded Array Exhaustion**: Attempting to write `records` with `> 1500` items or `permissions` with `> 30` items -> DENIED.
