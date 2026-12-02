# Security Specification — KshetraOps Multi-Tenant Field Operations PWA

## 1. Data Invariants

1. **Tenant Isolation (`orgId`)**: Every domain document (`users`, `attendance`, `locationPings`, `activities`, `tasks`, `leaves`, `leaveBalances`, `vehicleLogs`, `notifications`, `auditLogs`, `fcmTokens`) belongs to an existing `organizations/{orgId}` document and cannot be moved to another `orgId` after creation.
2. **Email Verification Gate**: All authenticated read/write operations require `request.auth.token.email_verified == true`.
3. **PII Split Collection**: User PII (`email`, `phone`, `address`) is isolated in `users/{userId}/private/info` and is readable only by the profile owner, the org's supervisor/admin, or the bootstrapped admin.
4. **Role & Privilege Integrity**: Users joining an organization can only register with `role == 'staff'`. Only creating a new organization in the same atomic transaction (`getAfter`) permits `role == 'supervisor' | 'admin'`. Users cannot self-promote `role` on update.
5. **Server Timestamp Integrity**: `createdAt`, `updatedAt`, and `timestamp` fields are enforced to equal `request.time` via `serverTimestamp()` on creation and updates.
6. **Terminal State Locking**: Once a leave request reaches `approved` or `rejected`, or a task reaches `completed`, non-admin users cannot overwrite or reopen it.
7. **Zero Client-Delegated List Queries**: Every `allow list` rule evaluates `resource.data` against `request.auth.uid` (no `get()`/`exists()` inside `allow list` and no blanket `isSignedIn()` list rules).

## 2. The "Dirty Dozen" Adversarial Payloads

1. **Shadow Field Injection (Users)**: Creating `/users/{uid}` with extra field `{ isAdmin: true }`. -> **DENIED** (`hasOnly` check).
2. **Self-Promotion on Join (Users)**: Creating `/users/{uid}` with `role: 'admin'` for an existing org not created by caller. -> **DENIED**.
3. **Role Escalation Update (Users)**: Staff updating their own `/users/{uid}` `{ role: 'supervisor' }`. -> **DENIED** (immutability + `affectedKeys().hasOnly()`).
4. **Cross-Tenant Attendance Spoofing**: Creating `/attendance/{id}` with `orgId: 'other_org'` where user belongs to `'org_a'`. -> **DENIED** (`isSameOrg` check).
5. **Identity Spoofing on Activity**: Creating `/activities/{id}` with `userId: 'victim_uid'` != `request.auth.uid`. -> **DENIED** (`incoming().userId == request.auth.uid`).
6. **Client Timestamp Forgery**: Creating `/attendance/{id}` with `timestamp: Timestamp.fromDate(yesterday)` instead of `request.time`. -> **DENIED**.
7. **Terminal Leave Tampering**: Staff updating `/leaves/{id}` after `status == 'approved'` to change `daysCount` or `status`. -> **DENIED** (terminal state lock).
8. **Staff Self-Approving Leave**: Staff updating `/leaves/{id}` `{ status: 'approved' }`. -> **DENIED** (only supervisor/admin action branch).
9. **Resource Poisoning (Oversized ID)**: Accessing `/tasks/aaaa...(200 chars)` or injecting a 50KB description. -> **DENIED** (`isValidId` + `.size()` guards).
10. **PII Blanket Read**: Non-supervisor staff reading `/users/{otherUid}/private/info`. -> **DENIED**.
11. **Orphaned Record Creation**: Creating `/vehicleLogs/{id}` referencing a non-existent `orgId`. -> **DENIED** (`orgExists` check).
12. **Unverified Email Spoof**: Request with matching admin email where `email_verified: false`. -> **DENIED**.
