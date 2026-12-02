// Dirty Dozen Security Validation Matrix for firestore.rules
// Verifies schema boundaries, tenant isolation, and state-machine invariants.

export interface DirtyPayloadCase {
  id: number;
  name: string;
  collection: string;
  operation: 'create' | 'update' | 'get' | 'list';
  payload: Record<string, unknown>;
  expectedResult: 'PERMISSION_DENIED';
  enforcingRule: string;
}

export const DIRTY_DOZEN_CASES: DirtyPayloadCase[] = [
  {
    id: 1,
    name: 'Shadow Field Injection on User Profile',
    collection: 'users',
    operation: 'create',
    payload: { name: 'Attacker', role: 'staff', orgId: 'org_1', isAdmin: true },
    expectedResult: 'PERMISSION_DENIED',
    enforcingRule: 'isValidUserProfile -> data.keys().hasOnly(...)',
  },
  {
    id: 2,
    name: 'Self-Assigned Supervisor Role on Existing Org',
    collection: 'users',
    operation: 'create',
    payload: { name: 'Attacker', role: 'supervisor', orgId: 'existing_org_not_owned' },
    expectedResult: 'PERMISSION_DENIED',
    enforcingRule: 'getAfter(organizations/orgId).data.createdBy == request.auth.uid',
  },
  {
    id: 3,
    name: 'Privilege Escalation via Profile Update',
    collection: 'users',
    operation: 'update',
    payload: { role: 'admin' },
    expectedResult: 'PERMISSION_DENIED',
    enforcingRule: 'affectedKeys().hasOnly([name, designation, photoUrl, shiftLabel, sessionVersion, updatedAt])',
  },
  {
    id: 4,
    name: 'Cross-Tenant Attendance Write',
    collection: 'attendance',
    operation: 'create',
    payload: { userId: 'u1', orgId: 'foreign_org', type: 'check_in' },
    expectedResult: 'PERMISSION_DENIED',
    enforcingRule: 'isSameOrg(incoming().orgId)',
  },
  {
    id: 5,
    name: 'Identity Spoofing on Activity Log',
    collection: 'activities',
    operation: 'create',
    payload: { userId: 'victim_uid', orgId: 'org_1', title: 'Spoof' },
    expectedResult: 'PERMISSION_DENIED',
    enforcingRule: 'incoming().userId == request.auth.uid',
  },
  {
    id: 6,
    name: 'Client Timestamp Forgery on Attendance',
    collection: 'attendance',
    operation: 'create',
    payload: { timestamp: '2026-01-01T00:00:00Z' },
    expectedResult: 'PERMISSION_DENIED',
    enforcingRule: 'incoming().timestamp == request.time',
  },
  {
    id: 7,
    name: 'Terminal State Tampering on Approved Leave',
    collection: 'leaves',
    operation: 'update',
    payload: { status: 'pending', daysCount: 1 },
    expectedResult: 'PERMISSION_DENIED',
    enforcingRule: "existing().status == 'pending'",
  },
  {
    id: 8,
    name: 'Staff Self-Approving Leave Request',
    collection: 'leaves',
    operation: 'update',
    payload: { status: 'approved' },
    expectedResult: 'PERMISSION_DENIED',
    enforcingRule: 'isOrgSupervisor(existing().orgId)',
  },
  {
    id: 9,
    name: 'Oversized Document ID / Payload Poisoning',
    collection: 'tasks',
    operation: 'create',
    payload: { title: 'A'.repeat(5000) },
    expectedResult: 'PERMISSION_DENIED',
    enforcingRule: 'isValidId(taskId) && data.title.size() <= 160',
  },
  {
    id: 10,
    name: 'Cross-User PII Private Info Read',
    collection: 'users/other/private',
    operation: 'get',
    payload: {},
    expectedResult: 'PERMISSION_DENIED',
    enforcingRule: 'isOwner(userId) || isOrgSupervisor(existing().orgId)',
  },
  {
    id: 11,
    name: 'Orphaned Vehicle Log for Non-Existent Org',
    collection: 'vehicleLogs',
    operation: 'create',
    payload: { orgId: 'ghost_org', userId: 'u1' },
    expectedResult: 'PERMISSION_DENIED',
    enforcingRule: 'orgExists(incoming().orgId)',
  },
  {
    id: 12,
    name: 'Unverified Email Admin Spoof',
    collection: 'organizations',
    operation: 'list',
    payload: { tokenEmail: 'seva.ecology@gmail.com', email_verified: false },
    expectedResult: 'PERMISSION_DENIED',
    enforcingRule: 'isVerified() checks request.auth.token.email_verified == true',
  },
];
