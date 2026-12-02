export type Language =
  | 'en'
  | 'mr'
  | 'hi'
  | 'bn'
  | 'te'
  | 'ta'
  | 'gu'
  | 'kn'
  | 'ml'
  | 'pa'
  | 'or'
  | 'as'
  | 'ur'
  | 'sa'
  | 'kok'
  | 'mai'
  | 'ne'
  | 'sd'
  | 'ks'
  | 'doi'
  | 'mni'
  | 'sat'
  | 'brx';

export type UserRole = 'staff' | 'supervisor' | 'admin';

export interface GeofenceSite {
  id: string;
  name: string;
  lat: number;
  lng: number;
  radiusMeters: number;
  qrSecret?: string;
}

export interface LeavePolicy {
  sick: number;
  casual: number;
  earned: number;
}

export interface Organization {
  id: string;
  name: string;
  code: string;
  tagline?: string;
  logoUrl?: string;
  coverPhotoUrl?: string;
  coordinatorEmail?: string;
  dailyRate: number;
  overtimeRate?: number;
  lateGraceMinutes?: number;
  leavePolicy: LeavePolicy;
  geofences: GeofenceSite[];
  createdBy: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface OrgCodeEntry {
  code: string;
  orgId: string;
  orgName: string;
  tagline?: string;
  logoUrl?: string;
  coverPhotoUrl?: string;
  coordinatorEmail?: string;
  supervisorId: string;
}

export interface UserProfile {
  uid: string;
  name: string;
  role: UserRole;
  orgId: string;
  reportingTo: string;
  designation?: string;
  photoUrl?: string;
  shiftLabel?: string;
  dailyRate?: number;
  sessionVersion: number;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface UserPrivateInfo {
  email: string;
  phone?: string;
  address?: string;
  orgId: string;
  updatedAt?: unknown;
}

export interface StaffInvite {
  id: string;
  email: string;
  name: string;
  orgId: string;
  reportingTo: string;
  role: 'staff' | 'supervisor';
  designation?: string;
  photoUrl?: string;
  shiftLabel?: string;
  phone?: string;
  dailyRate: number;
  createdBy: string;
  createdAt?: unknown;
}

export interface AttendanceRecord {
  id: string;
  userId: string;
  userName: string;
  orgId: string;
  reportingTo: string;
  type: 'check_in' | 'check_out';
  timestamp?: unknown;
  clientTimeIso?: string;
  lat: number;
  lng: number;
  accuracy?: number;
  address?: string;
  siteId?: string;
  siteName?: string;
  method: 'gps' | 'qr' | 'offline_sync';
  pendingSync?: boolean;
}

export interface LocationPing {
  id: string;
  userId: string;
  userName: string;
  orgId: string;
  reportingTo: string;
  lat: number;
  lng: number;
  accuracy?: number;
  status: 'active' | 'idle' | 'sos';
  timestamp?: unknown;
  clientTimeIso?: string;
  pendingSync?: boolean;
}

export interface ActivityLog {
  id: string;
  userId: string;
  userName: string;
  orgId: string;
  reportingTo: string;
  title: string;
  description?: string;
  progress: number;
  status: 'not_started' | 'in_progress' | 'completed';
  photoUrls: string[];
  lat?: number;
  lng?: number;
  timestamp?: unknown;
  updatedAt?: unknown;
  pendingSync?: boolean;
}

export interface TaskItem {
  id: string;
  orgId: string;
  assignedTo: string[];
  assignedBy: string;
  assignedByName: string;
  title: string;
  description?: string;
  dueDate: string;
  priority: 'low' | 'medium' | 'high' | 'urgent';
  status: 'pending' | 'in_progress' | 'completed';
  remarks?: string;
  photoUrls: string[];
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface CommentItem {
  id: string;
  orgId: string;
  userId: string;
  userName: string;
  userRole: UserRole;
  participants: string[];
  text: string;
  createdAt?: unknown;
}

export interface LeaveRequest {
  id: string;
  userId: string;
  userName: string;
  orgId: string;
  reportingTo: string;
  type: 'sick' | 'casual' | 'earned';
  fromDate: string;
  toDate: string;
  daysCount: number;
  reason: string;
  status: 'pending' | 'approved' | 'rejected';
  approvedBy?: string;
  approverRemarks?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface LeaveBalance {
  userId: string;
  orgId: string;
  reportingTo: string;
  sick: number;
  casual: number;
  earned: number;
  updatedAt?: unknown;
}

export interface VehicleLog {
  id: string;
  userId: string;
  userName: string;
  orgId: string;
  reportingTo: string;
  date: string;
  vehicleNo: string;
  driverName?: string;
  destination?: string;
  startOdo: number;
  endOdo: number;
  gpsDistanceKm?: number;
  purpose: string;
  fuelCost: number;
  nextServiceOdo?: number;
  maintenanceNotes?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
  pendingSync?: boolean;
}

export interface NotificationItem {
  id: string;
  orgId: string;
  targetUserId: string;
  senderId: string;
  senderName: string;
  type: 'attendance' | 'location' | 'task' | 'leave' | 'activity' | 'sos' | 'travel';
  title: string;
  message: string;
  read: boolean;
  lat?: number;
  lng?: number;
  createdAt?: unknown;
}

export interface AuditLog {
  id: string;
  orgId: string;
  reportingTo: string;
  actorId: string;
  actorName: string;
  action: string;
  entityType: string;
  entityId: string;
  summary: string;
  timestamp?: unknown;
}

export type SyncActionType =
  | 'attendance'
  | 'location_ping'
  | 'activity'
  | 'task_update'
  | 'leave_apply'
  | 'vehicle_log';

export interface PendingSyncItem {
  id: string;
  type: SyncActionType;
  orgId: string;
  userId: string;
  payload: Record<string, unknown>;
  photoBlobIds?: string[];
  createdAtIso: string;
  retryCount: number;
  lastError?: string;
}

export type TravelDestinationType = 'out_of_field' | 'other_metro_city';

export interface TravelRequest {
  id: string;
  travelCode: string;
  userId: string;
  userName: string;
  employeeCode: string;
  orgId: string;
  reportingTo: string;
  destinationType: TravelDestinationType;
  destination: string;
  startDate: string;
  endDate: string;
  purpose: string;
  transportMode: 'official_vehicle' | 'cab' | 'bus' | 'train' | 'flight' | 'two_wheeler';
  approverId: string;
  approverName: string;
  status: 'pending' | 'approved' | 'rejected';
  isOutstation: boolean;
  approverRemarks?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface TransportFacilityItem {
  id: string;
  name: string;
  type: 'cab' | 'bus' | 'train' | 'flight' | 'official_vehicle';
  vehicleNo: string;
  driverName: string;
  driverPhone: string;
  availability: 'available' | 'booked' | 'maintenance';
}

export interface TransportBooking {
  id: string;
  orgId: string;
  reportingTo: string;
  userId: string;
  userName: string;
  facilityType: 'cab' | 'bus' | 'train' | 'flight' | 'official_vehicle';
  travelDate: string;
  route: string;
  purpose: string;
  vehicleAssigned: string;
  driverName: string;
  driverPhone?: string;
  availabilityStatus: 'available' | 'booked' | 'in_use' | 'maintenance';
  bookingStatus: 'pending' | 'confirmed' | 'completed' | 'cancelled';
  notes?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface ProjectRecord {
  id: string;
  orgId: string;
  reportingTo: string;
  name: string;
  code: string;
  description?: string;
  status: 'planning' | 'active' | 'on_hold' | 'completed';
  startDate?: string;
  endDate?: string;
  assignedAgentIds: string[];
  createdBy: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export type WorkflowStatus = 'assigned' | 'in_progress' | 'output_ready' | 'outcome_measured' | 'reported';

export interface WorkflowActivityRecord {
  id: string;
  orgId: string;
  reportingTo: string;
  projectId: string;
  projectName: string;
  activityType: string;
  otherActivity?: string;
  taskName: string;
  activityTitle: string;
  agentId: string;
  agentName: string;
  workDescription: string;
  output: string;
  outcome: string;
  measurableMetrics: string;
  workflowStep: 1 | 2 | 3 | 4 | 5;
  status: WorkflowStatus;
  createdBy: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface OrgMasterData {
  orgId: string;
  activityTypes: string[];
  otherActivities: string[];
  tasks: string[];
  extraAgents: string[];
  transportFacilities: TransportFacilityItem[];
  updatedAt?: unknown;
}

export interface GeneratedWorkflowReport {
  id: string;
  title: string;
  projectFilter: string;
  generatedAtIso: string;
  recordCount: number;
  records: WorkflowActivityRecord[];
}
