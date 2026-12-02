import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { sendPasswordResetEmail, signOut } from 'firebase/auth';
import { getDownloadURL, ref, uploadBytes } from 'firebase/storage';
import QRCode from 'qrcode';
import {
  ArrowLeft,
  Bell,
  Building2,
  Calendar,
  Car,
  Check,
  CheckCircle2,
  ChevronRight,
  ClipboardList,
  Copy,
  CreditCard,
  Database,
  Download,
  Edit3,
  ExternalLink,
  Eye,
  EyeOff,
  FileSpreadsheet,
  FileText,
  FolderKanban,
  GitBranch,
  HardDrive,
  History,
  KeyRound,
  Layers,
  LayoutDashboard,
  LocateFixed,
  LogOut,
  Mail,
  Map as MapIcon,
  MapPin,
  Menu,
  Moon,
  Plane,
  Plus,
  Printer,
  QrCode,
  RefreshCw,
  ShieldAlert,
  Smartphone,
  Sun,
  Trash2,
  Type,
  Upload,
  UserPlus,
  Users,
  Wallet,
  X,
} from 'lucide-react';
import {
  auth,
  db,
  encodeEmailInviteId,
  FIREBASE_AUTH_PROVIDERS_URL,
  formatStaffLoginDisplay,
  generateEasyStaffPassword,
  getPublicAppOrigin,
  handleFirestoreError,
  normalizeStaffLoginEmail,
  OperationType,
  provisionUserAccount,
  STAFF_SYNTHETIC_DOMAIN,
  storage,
} from '../lib/firebase';
import {
  checkGeoPermission,
  formatCoords,
  GeoFix,
  GeoPermissionState,
  getCurrentPositionPromise,
  getGoogleMapsUrl,
  haversineDistanceMeters,
  reverseGeocodePlace,
  shouldAcceptFix,
  subscribeLivePosition,
} from '../lib/geo';
import {
  ActivityLog,
  AttendanceRecord,
  AuditLog,
  GeofenceSite,
  Language,
  LeaveBalance,
  LeaveRequest,
  LocationPing,
  NotificationItem,
  Organization,
  OrgMasterData,
  ProjectRecord,
  StaffInvite,
  TaskItem,
  TransportBooking,
  TravelRequest,
  UserProfile,
  VehicleLog,
  WorkflowActivityRecord,
} from '../types';
import { t } from '../lib/i18n';
import { resolveOrgMasterData } from '../lib/travelWorkflowDefaults';
import { createNotificationAndAudit, generateDocId, processSyncQueue, subscribeSyncStatus } from '../lib/syncEngine';
import { useOnlineStatus } from '../hooks/useOnlineStatus';
import { OfflineBanner } from './OfflineBanner';
import { PWAInstallButton } from './PWAInstallButton';
import { MapStaffMarker, OfflineMap, RoutePoint } from './OfflineMap';
import { CommentThread } from './CommentThread';
import { LanguageSelector } from './LanguageSelector';
import { OfflineSyncModal } from './OfflineSyncModal';
import { ReportExportPanel } from './ReportExportPanel';
import { TravelManagementModule } from './TravelManagementModule';
import { ActivityWorkflowModule } from './ActivityWorkflowModule';
import { ProjectDesignAdminPanel } from './ProjectDesignAdminPanel';
import {
  downloadCsvFile,
  downloadExcelReport,
  downloadPdfReport,
  downloadWordReport,
  ReportComponent,
} from '../lib/reports';
import { AppQrShareModal } from './AppQrShareModal';
import { AppPublishGuideModal } from './AppPublishGuideModal';
import { StaffIdCardModal } from './StaffIdCardModal';
import { IconLauncherGrid, LauncherTabBar, LauncherTileItem } from './IconLauncherGrid';
import { GoogleDriveBackupPanel } from './GoogleDriveBackupPanel';
import { blobToCompactDataUrl, resizeBrandingImage } from '../lib/watermark';

type SupSection =
  | 'overview'
  | 'map_view'
  | 'admin_menu'
  | 'team'
  | 'tasks'
  | 'activities'
  | 'leaves'
  | 'travel'
  | 'workflow'
  | 'projects'
  | 'reports'
  | 'reports_detail'
  | 'payroll'
  | 'vehicles'
  | 'settings'
  | 'google_drive';

interface SupervisorDashboardProps {
  profile: UserProfile;
  org: Organization;
  lang: Language;
  onChangeLang: (lang: Language) => void;
  darkMode: boolean;
  onToggleDark: () => void;
  largeFont: boolean;
  onToggleLargeFont: () => void;
  isSuperAdmin?: boolean;
  onBackToSuperAdmin?: () => void;
  onSwitchToStaffView?: () => void;
}

export const SupervisorDashboard: React.FC<SupervisorDashboardProps> = ({
  profile,
  org,
  lang,
  onChangeLang,
  darkMode,
  onToggleDark,
  largeFont,
  onToggleLargeFont,
  isSuperAdmin = false,
  onBackToSuperAdmin,
  onSwitchToStaffView,
}) => {
  const isOnline = useOnlineStatus();
  const isAdminRole = profile.role === 'admin' || Boolean(isSuperAdmin);
  const [section, setSection] = useState<SupSection>('overview');
  const [selectedReportComp, setSelectedReportComp] = useState<ReportComponent>('all');
  const [selectedReportStaffId, setSelectedReportStaffId] = useState<string>('all');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [pendingSyncs, setPendingSyncs] = useState(0);
  const [isSyncing, setIsSyncing] = useState(false);
  const [syncError, setSyncError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  // Organization datasets
  const [team, setTeam] = useState<UserProfile[]>([]);
  const [pendingInvites, setPendingInvites] = useState<StaffInvite[]>([]);
  const [attendance, setAttendance] = useState<AttendanceRecord[]>([]);
  const [pings, setPings] = useState<LocationPing[]>([]);
  const [activities, setActivities] = useState<ActivityLog[]>([]);
  const [tasks, setTasks] = useState<TaskItem[]>([]);
  const [leaves, setLeaves] = useState<LeaveRequest[]>([]);
  const [balances, setBalances] = useState<Record<string, LeaveBalance>>({});
  const [vehicleLogs, setVehicleLogs] = useState<VehicleLog[]>([]);
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLog[]>([]);
  const [travelRequests, setTravelRequests] = useState<TravelRequest[]>([]);
  const [transportBookings, setTransportBookings] = useState<TransportBooking[]>([]);
  const [projects, setProjects] = useState<ProjectRecord[]>([]);
  const [workflowActivities, setWorkflowActivities] = useState<WorkflowActivityRecord[]>([]);
  const [orgMasterData, setOrgMasterData] = useState<OrgMasterData>(() =>
    resolveOrgMasterData(org.id, null)
  );

  // UI states
  const [showNotifs, setShowNotifs] = useState(false);
  const [selectedTrailUser, setSelectedTrailUser] = useState<string>('');
  const [taskViewMode, setTaskViewMode] = useState<'list' | 'kanban'>('list');
  const [showAssignTaskModal, setShowAssignTaskModal] = useState(false);
  const [expandedTaskId, setExpandedTaskId] = useState<string | null>(null);

  // Assign task form
  const [tTitle, setTTitle] = useState('');
  const [tDesc, setTDesc] = useState('');
  const [tDueDate, setTDueDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [tPriority, setTPriority] = useState<'low' | 'medium' | 'high' | 'urgent'>('medium');
  const [tAssignees, setTAssignees] = useState<string[]>([]);

  // Payroll filters
  const [payrollMonth, setPayrollMonth] = useState(() => new Date().toISOString().slice(0, 7));

  // Vehicle filters
  const [vehFilterUser, setVehFilterUser] = useState<string>('all');
  const [vehFrom, setVehFrom] = useState('');
  const [vehTo, setVehTo] = useState('');

  // Org settings state
  const [editDailyRate, setEditDailyRate] = useState(String(org.dailyRate));
  const [editOvertimeRate, setEditOvertimeRate] = useState(String(org.overtimeRate || 100));
  const [editGraceMins, setEditGraceMins] = useState(String(org.lateGraceMinutes || 15));
  const [siteName, setSiteName] = useState('');
  const [siteLat, setSiteLat] = useState('18.5204');
  const [siteLng, setSiteLng] = useState('73.8567');
  const [siteRadius, setSiteRadius] = useState('250');
  const [qrPreview, setQrPreview] = useState<{ name: string; url: string; secret: string; code?: string } | null>(null);

  // Add Staff modal state (creates Login ID + Admin-set Password + Per-Day Salary)
  const [showAddStaffModal, setShowAddStaffModal] = useState(false);
  const [staffName, setStaffName] = useState('');
  const [staffEmail, setStaffEmail] = useState('');
  const [staffPassword, setStaffPassword] = useState('');
  const [showStaffPassword, setShowStaffPassword] = useState(true);
  const [staffAllowGoogleOnly, setStaffAllowGoogleOnly] = useState(false);
  const [staffRole, setStaffRole] = useState<'staff' | 'supervisor'>('staff');
  const [staffDesignation, setStaffDesignation] = useState('Field Worker');
  const [staffPhone, setStaffPhone] = useState('');
  const [staffShift, setStaffShift] = useState('09:00 – 18:00');
  const [staffDailyRate, setStaffDailyRate] = useState(String(org.dailyRate));
  const [staffPhotoFile, setStaffPhotoFile] = useState<File | null>(null);
  const [staffPhotoPreview, setStaffPhotoPreview] = useState('');
  const [staffSaving, setStaffSaving] = useState(false);
  const [staffFormError, setStaffFormError] = useState<string | null>(null);
  const [createdCredentials, setCreatedCredentials] = useState<{
    name: string;
    loginId: string;
    password: string;
    role: string;
  } | null>(null);

  // Edit Staff Salary & Details modal
  const [editingStaff, setEditingStaff] = useState<UserProfile | null>(null);
  const [editStaffName, setEditStaffName] = useState('');
  const [editStaffEmail, setEditStaffEmail] = useState('');
  const [editStaffPhone, setEditStaffPhone] = useState('');
  const [editStaffAddress, setEditStaffAddress] = useState('');
  const [editStaffHasPrivateDoc, setEditStaffHasPrivateDoc] = useState(false);
  const [editStaffDesignation, setEditStaffDesignation] = useState('');
  const [editStaffRole, setEditStaffRole] = useState<'staff' | 'supervisor'>('staff');
  const [editStaffShift, setEditStaffShift] = useState('09:00 – 18:00');
  const [editStaffRate, setEditStaffRate] = useState('');
  const [editStaffPhotoFile, setEditStaffPhotoFile] = useState<File | null>(null);
  const [editStaffPhotoPreview, setEditStaffPhotoPreview] = useState('');
  const [editStaffPhotoRemoved, setEditStaffPhotoRemoved] = useState(false);
  const [editStaffBusy, setEditStaffBusy] = useState(false);
  const [editStaffPwBusy, setEditStaffPwBusy] = useState(false);

  // Digital ID Card inspection + direct photo upload
  const [idCardStaff, setIdCardStaff] = useState<UserProfile | null>(null);
  const [idCardPhotoBusy, setIdCardPhotoBusy] = useState(false);

  // Remove Staff confirmation modal
  const [removingStaff, setRemovingStaff] = useState<UserProfile | null>(null);
  const [removingBusy, setRemovingBusy] = useState(false);

  // Admin / Supervisor live login location + Offline Sync + QR/APK modals
  const [adminGps, setAdminGps] = useState<GeoFix | null>(null);
  const adminGpsRef = useRef<GeoFix | null>(null);
  adminGpsRef.current = adminGps;
  const [adminPlaceName, setAdminPlaceName] = useState<string | null>(null);
  const [adminGpsError, setAdminGpsError] = useState<string | null>(null);
  const [adminGeoPerm, setAdminGeoPerm] = useState<GeoPermissionState>('prompt');
  const [adminGpsBusy, setAdminGpsBusy] = useState(false);
  const [mapFocusCenter, setMapFocusCenter] = useState<[number, number] | null>(null);
  const adminPlaceCoordsRef = useRef<{ lat: number; lng: number } | null>(null);
  const [showSyncModal, setShowSyncModal] = useState(false);
  const [showAppGuide, setShowAppGuide] = useState(false);
  const [appQrModal, setAppQrModal] = useState<{
    title: string;
    ngoCode?: string;
    siteCode?: string;
    subtitle?: string;
  } | null>(null);

  const showToastMsg = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(null), 4000);
  };

  useEffect(() => {
    const unsub = subscribeSyncStatus((count, syncing, err) => {
      setPendingSyncs(count);
      setIsSyncing(syncing);
      setSyncError(err);
    });
    return unsub;
  }, []);

  // Continuous live Chrome/GPS watch + immediate acquisition on page load/refresh
  useEffect(() => {
    void checkGeoPermission().then(setAdminGeoPerm);

    const applyAdminFix = (fix: GeoFix) => {
      setAdminGps((prev) => (shouldAcceptFix(prev, fix) ? fix : prev));
      setAdminGpsError(null);
      setAdminGeoPerm('granted');
    };

    const unsub = subscribeLivePosition(applyAdminFix, (msg, denied) => {
      if (!adminGpsRef.current) setAdminGpsError(msg);
      if (denied) setAdminGeoPerm('denied');
    });

    getCurrentPositionPromise(8000, 30, applyAdminFix)
      .then(applyAdminFix)
      .catch((err) => {
        void checkGeoPermission().then(setAdminGeoPerm);
        if (!adminGpsRef.current) {
          setAdminGpsError((prevErr) => prevErr || (err instanceof Error ? err.message : 'Unable to capture current location.'));
        }
      });

    return unsub;
  }, []);

  useEffect(() => {
    if (!adminGps) return;
    const prevCoords = adminPlaceCoordsRef.current;
    if (prevCoords && haversineDistanceMeters(prevCoords.lat, prevCoords.lng, adminGps.lat, adminGps.lng) >= 80) {
      setAdminPlaceName(null);
    }
    adminPlaceCoordsRef.current = { lat: adminGps.lat, lng: adminGps.lng };

    let active = true;
    void reverseGeocodePlace(adminGps.lat, adminGps.lng).then((name) => {
      if (active && name) setAdminPlaceName(name);
    });
    return () => {
      active = false;
    };
  }, [adminGps?.lat, adminGps?.lng]);

  const handleRefreshAdminGps = async () => {
    if (adminGpsBusy) return;
    setAdminGpsBusy(true);
    try {
      const perm = await checkGeoPermission();
      setAdminGeoPerm(perm);
      const fix = await getCurrentPositionPromise(8000, 30, (progFix) => {
        setAdminGps((prev) => (shouldAcceptFix(prev, progFix) ? progFix : prev));
        setAdminGpsError(null);
      });
      setAdminGps(fix);
      setAdminGpsError(null);
      setAdminGeoPerm('granted');
      setMapFocusCenter([fix.lat, fix.lng]);
      const resolved = await reverseGeocodePlace(fix.lat, fix.lng);
      if (resolved) setAdminPlaceName(resolved);
      showToastMsg(
        `Current Location: ${resolved ? `${resolved} · ` : ''}${formatCoords(fix.lat, fix.lng)} (±${fix.accuracy}m)`
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to capture current GPS location.';
      setAdminGpsError(msg);
      showToastMsg(msg);
    } finally {
      setAdminGpsBusy(false);
    }
  };

  // Firestore real-time queries scoped to this supervisor's team/org
  useEffect(() => {
    const getTsMillis = (ts: unknown, iso?: string) => {
      if (ts && typeof ts === 'object' && 'toMillis' in ts && typeof (ts as { toMillis: () => number }).toMillis === 'function') {
        return (ts as { toMillis: () => number }).toMillis();
      }
      return iso ? new Date(iso).getTime() : 0;
    };

    const scopeField = isSuperAdmin ? 'orgId' : 'reportingTo';
    const scopeValue = isSuperAdmin ? org.id : profile.uid;

    const qUsers = query(collection(db, 'users'), where(scopeField, '==', scopeValue));
    const u1 = onSnapshot(qUsers, (snap) => {
      setTeam(snap.docs.map((d) => d.data() as UserProfile));
    });

    const qAtt = query(
      collection(db, 'attendance'),
      where(scopeField, '==', scopeValue),
      limit(500)
    );
    const u2 = onSnapshot(qAtt, (snap) => {
      setAttendance(
        snap.docs
          .map((d) => ({ id: d.id, ...(d.data() as Omit<AttendanceRecord, 'id'>) }))
          .sort((a, b) => getTsMillis(b.timestamp, b.clientTimeIso) - getTsMillis(a.timestamp, a.clientTimeIso))
      );
    });

    const qPings = query(
      collection(db, 'locationPings'),
      where(scopeField, '==', scopeValue),
      limit(500)
    );
    const u3 = onSnapshot(qPings, (snap) => {
      setPings(
        snap.docs
          .map((d) => ({ id: d.id, ...(d.data() as Omit<LocationPing, 'id'>) }))
          .sort((a, b) => getTsMillis(b.timestamp, b.clientTimeIso) - getTsMillis(a.timestamp, a.clientTimeIso))
      );
    });

    const qAct = query(
      collection(db, 'activities'),
      where(scopeField, '==', scopeValue),
      limit(80)
    );
    const u4 = onSnapshot(qAct, (snap) => {
      setActivities(
        snap.docs
          .map((d) => ({ id: d.id, ...(d.data() as Omit<ActivityLog, 'id'>) }))
          .sort((a, b) => getTsMillis(b.timestamp) - getTsMillis(a.timestamp))
      );
    });

    const qTasks = query(
      collection(db, 'tasks'),
      where(isSuperAdmin ? 'orgId' : 'assignedBy', '==', isSuperAdmin ? org.id : profile.uid),
      limit(100)
    );
    const u5 = onSnapshot(qTasks, (snap) => {
      setTasks(
        snap.docs
          .map((d) => ({ id: d.id, ...(d.data() as Omit<TaskItem, 'id'>) }))
          .sort((a, b) => getTsMillis(b.createdAt) - getTsMillis(a.createdAt))
      );
    });

    const qLeaves = query(
      collection(db, 'leaves'),
      where(scopeField, '==', scopeValue),
      limit(100)
    );
    const u6 = onSnapshot(qLeaves, (snap) => {
      setLeaves(
        snap.docs
          .map((d) => ({ id: d.id, ...(d.data() as Omit<LeaveRequest, 'id'>) }))
          .sort((a, b) => getTsMillis(b.createdAt) - getTsMillis(a.createdAt))
      );
    });

    const qBal = query(collection(db, 'leaveBalances'), where(scopeField, '==', scopeValue));
    const u7 = onSnapshot(qBal, (snap) => {
      const map: Record<string, LeaveBalance> = {};
      snap.docs.forEach((d) => {
        const b = d.data() as LeaveBalance;
        map[b.userId] = b;
      });
      setBalances(map);
    });

    const qVeh = query(
      collection(db, 'vehicleLogs'),
      where(scopeField, '==', scopeValue),
      limit(120)
    );
    const u8 = onSnapshot(qVeh, (snap) => {
      setVehicleLogs(
        snap.docs
          .map((d) => ({ id: d.id, ...(d.data() as Omit<VehicleLog, 'id'>) }))
          .sort((a, b) => getTsMillis(b.createdAt) - getTsMillis(a.createdAt))
      );
    });

    const qNotifs = query(
      collection(db, 'notifications'),
      where(isSuperAdmin ? 'orgId' : 'targetUserId', '==', isSuperAdmin ? org.id : profile.uid),
      limit(60)
    );
    const u9 = onSnapshot(qNotifs, (snap) => {
      setNotifications(
        snap.docs
          .map((d) => ({ id: d.id, ...(d.data() as Omit<NotificationItem, 'id'>) }))
          .sort((a, b) => getTsMillis(b.createdAt) - getTsMillis(a.createdAt))
      );
    });

    const qAudit = query(
      collection(db, 'auditLogs'),
      where(scopeField, '==', scopeValue),
      limit(80)
    );
    const u10 = onSnapshot(qAudit, (snap) => {
      setAuditLogs(
        snap.docs
          .map((d) => ({ id: d.id, ...(d.data() as Omit<AuditLog, 'id'>) }))
          .sort((a, b) => getTsMillis(b.timestamp) - getTsMillis(a.timestamp))
      );
    });

    const qInvites = query(
      collection(db, 'staffInvites'),
      where(scopeField, '==', scopeValue),
      limit(60)
    );
    const u11 = onSnapshot(
      qInvites,
      (snap) => {
        setPendingInvites(
          snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<StaffInvite, 'id'>) }))
        );
      },
      () => setPendingInvites([])
    );

    const qTravel = query(
      collection(db, 'travelRequests'),
      where(scopeField, '==', scopeValue),
      limit(150)
    );
    const u12 = onSnapshot(
      qTravel,
      (snap) => {
        setTravelRequests(
          snap.docs
            .map((d) => ({ id: d.id, ...(d.data() as Omit<TravelRequest, 'id'>) }))
            .filter((r) => r.orgId === org.id)
            .sort((a, b) => getTsMillis(b.createdAt) - getTsMillis(a.createdAt))
        );
      },
      () => setTravelRequests([])
    );

    const qBookings = query(
      collection(db, 'transportBookings'),
      where(scopeField, '==', scopeValue),
      limit(150)
    );
    const u13 = onSnapshot(
      qBookings,
      (snap) => {
        setTransportBookings(
          snap.docs
            .map((d) => ({ id: d.id, ...(d.data() as Omit<TransportBooking, 'id'>) }))
            .filter((r) => r.orgId === org.id)
            .sort((a, b) => getTsMillis(b.createdAt) - getTsMillis(a.createdAt))
        );
      },
      () => setTransportBookings([])
    );

    const qProjects = query(
      collection(db, 'projects'),
      where(scopeField, '==', scopeValue),
      limit(120)
    );
    const u14 = onSnapshot(
      qProjects,
      (snap) => {
        setProjects(
          snap.docs
            .map((d) => ({ id: d.id, ...(d.data() as Omit<ProjectRecord, 'id'>) }))
            .filter((p) => p.orgId === org.id)
            .sort((a, b) => getTsMillis(b.createdAt) - getTsMillis(a.createdAt))
        );
      },
      () => setProjects([])
    );

    const qWorkflow = query(
      collection(db, 'workflowActivities'),
      where(scopeField, '==', scopeValue),
      limit(200)
    );
    const u15 = onSnapshot(
      qWorkflow,
      (snap) => {
        setWorkflowActivities(
          snap.docs
            .map((d) => ({ id: d.id, ...(d.data() as Omit<WorkflowActivityRecord, 'id'>) }))
            .filter((w) => w.orgId === org.id)
            .sort((a, b) => getTsMillis(b.createdAt) - getTsMillis(a.createdAt))
        );
      },
      () => setWorkflowActivities([])
    );

    const u16 = onSnapshot(
      doc(db, 'orgMasterData', org.id),
      (snap) => {
        setOrgMasterData(
          resolveOrgMasterData(
            org.id,
            snap.exists() ? (snap.data() as Partial<OrgMasterData>) : null
          )
        );
      },
      () => setOrgMasterData(resolveOrgMasterData(org.id, null))
    );

    return () => {
      u1();
      u2();
      u3();
      u4();
      u5();
      u6();
      u7();
      u8();
      u9();
      u10();
      u11();
      u12();
      u13();
      u14();
      u15();
      u16();
    };
  }, [profile.uid, org.id, isSuperAdmin]);

  const unreadNotifCount = useMemo(() => notifications.filter((n) => !n.read).length, [notifications]);

  // Compute today's attendance KPI
  const todayStr = new Date().toISOString().slice(0, 10);
  const presentTodayCount = useMemo(() => {
    const activeIds = new Set<string>();
    attendance.forEach((a) => {
      const dateIso = a.clientTimeIso ? a.clientTimeIso.slice(0, 10) : '';
      if (dateIso === todayStr && a.type === 'check_in') {
        activeIds.add(a.userId);
      }
    });
    return activeIds.size;
  }, [attendance, todayStr]);

  const pendingTasksCount = useMemo(
    () => tasks.filter((tk) => tk.status !== 'completed').length,
    [tasks]
  );

  const pendingLeavesCount = useMemo(
    () => leaves.filter((lv) => lv.status === 'pending').length,
    [leaves]
  );

  // Build map markers from latest timestamp across pings, attendance, and activities per staff
  const staffMapMarkers: MapStaffMarker[] = useMemo(() => {
    const getTsMillis = (ts: unknown, iso?: string) => {
      if (ts && typeof ts === 'object' && 'toMillis' in ts && typeof (ts as { toMillis: () => number }).toMillis === 'function') {
        return (ts as { toMillis: () => number }).toMillis();
      }
      return iso ? new Date(iso).getTime() : 0;
    };

    const latestByUser = new Map<
      string,
      { lat: number; lng: number; accuracy?: number; tsMs: number; timeIso: string; isSos: boolean }
    >();

    const consider = (
      userId: string,
      lat: number | undefined,
      lng: number | undefined,
      accuracy: number | undefined,
      tsMs: number,
      timeIso: string,
      isSos: boolean
    ) => {
      if (
        typeof lat !== 'number' ||
        typeof lng !== 'number' ||
        !Number.isFinite(lat) ||
        !Number.isFinite(lng) ||
        (Math.abs(lat) < 0.0001 && Math.abs(lng) < 0.0001)
      ) {
        return;
      }
      const existing = latestByUser.get(userId);
      if (!existing) {
        latestByUser.set(userId, { lat, lng, accuracy, tsMs, timeIso, isSos });
        return;
      }
      // Within 3 minutes, don't let a coarse (>300m) or unverified reading overwrite a sharp (<=100m) fix
      const nearInTime = Math.abs(tsMs - existing.tsMs) <= 180_000;
      const existingSharp = typeof existing.accuracy === 'number' && existing.accuracy <= 100;
      const nextCoarse = typeof accuracy !== 'number' || accuracy > 300;
      if (nearInTime && existingSharp && nextCoarse && !isSos) {
        return;
      }
      if (
        tsMs > existing.tsMs ||
        (tsMs === existing.tsMs && (accuracy ?? 9999) < (existing.accuracy ?? 9999)) ||
        (nearInTime && typeof accuracy === 'number' && typeof existing.accuracy === 'number' && accuracy <= 80 && existing.accuracy > 250)
      ) {
        latestByUser.set(userId, { lat, lng, accuracy, tsMs, timeIso, isSos });
      }
    };

    pings.forEach((p) => {
      const tsMs = getTsMillis(p.timestamp, p.clientTimeIso);
      consider(
        p.userId,
        p.lat,
        p.lng,
        p.accuracy,
        tsMs,
        p.clientTimeIso || (tsMs ? new Date(tsMs).toISOString() : ''),
        p.status === 'sos'
      );
    });

    attendance.forEach((a) => {
      const tsMs = getTsMillis(a.timestamp, a.clientTimeIso);
      consider(
        a.userId,
        a.lat,
        a.lng,
        a.accuracy,
        tsMs,
        a.clientTimeIso || (tsMs ? new Date(tsMs).toISOString() : ''),
        false
      );
    });

    activities.forEach((act) => {
      const tsMs = getTsMillis(act.timestamp);
      consider(act.userId, act.lat, act.lng, undefined, tsMs, tsMs ? new Date(tsMs).toISOString() : '', false);
    });

    const markers: MapStaffMarker[] = [];
    latestByUser.forEach((loc, userId) => {
      // For the currently logged-in Admin/Supervisor, prioritize their live device/calibrated GPS over stale history
      if (userId === profile.uid && adminGps) return;

      const member = team.find((m) => m.uid === userId);
      const latestAtt = attendance.find((a) => a.userId === userId);
      const isCheckedIn = latestAtt?.type === 'check_in';
      const ageMs = loc.tsMs ? Date.now() - loc.tsMs : 0;
      const isStale = ageMs > 75 * 60 * 1000;

      let status: MapStaffMarker['status'] = 'off_duty';
      if (loc.isSos) status = 'sos';
      else if (isCheckedIn && isStale) status = 'offline';
      else if (isCheckedIn) status = 'checked_in';

      const timeStr = loc.timeIso
        ? new Date(loc.timeIso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
        : 'Synced';

      markers.push({
        userId,
        name: member?.name || latestAtt?.userName || 'Staff',
        lat: loc.lat,
        lng: loc.lng,
        accuracy: loc.accuracy,
        status,
        lastUpdateLabel: loc.accuracy ? `${timeStr} (±${loc.accuracy}m)` : timeStr,
      });
    });

    if (adminGps) {
      const sourceLabel =
        adminGps.source === 'gps'
          ? 'Live GPS'
          : adminGps.source === 'ip'
          ? 'Network Location'
          : 'Chrome Live Location';
      markers.unshift({
        userId: profile.uid,
        name: `${profile.name} (My Current Location)`,
        lat: adminGps.lat,
        lng: adminGps.lng,
        accuracy: adminGps.accuracy,
        status: 'checked_in',
        lastUpdateLabel: `${sourceLabel} (±${adminGps.accuracy}m)`,
      });
    }

    return markers;
  }, [team, pings, attendance, activities, adminGps, profile.uid, profile.name]);

  const routeTrailPoints: RoutePoint[] = useMemo(() => {
    if (!selectedTrailUser) return [];
    return pings
      .filter((p) => p.userId === selectedTrailUser)
      .slice(0, 20)
      .reverse()
      .map((p) => ({
        lat: p.lat,
        lng: p.lng,
        label: p.clientTimeIso
          ? new Date(p.clientTimeIso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
          : 'Ping',
      }));
  }, [pings, selectedTrailUser]);

  const handleMarkAllRead = async () => {
    const unread = notifications.filter((n) => !n.read);
    if (unread.length === 0) return;
    const batch = writeBatch(db);
    unread.forEach((n) => {
      batch.update(doc(db, 'notifications', n.id), { read: true });
    });
    await batch.commit();
  };

  const handleAssignTask = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!tTitle.trim() || tAssignees.length === 0) {
      showToastMsg('Enter task title and select at least one staff member.');
      return;
    }
    const taskId = generateDocId('task');
    try {
      await setDoc(doc(db, 'tasks', taskId), {
        orgId: org.id,
        assignedTo: tAssignees,
        assignedBy: profile.uid,
        assignedByName: profile.name,
        title: tTitle.trim(),
        description: tDesc.trim(),
        dueDate: tDueDate,
        priority: tPriority,
        status: 'pending',
        remarks: '',
        photoUrls: [],
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      for (const uid of tAssignees) {
        await createNotificationAndAudit({
          orgId: org.id,
          reportingTo: profile.uid,
          targetUserId: uid,
          senderId: profile.uid,
          senderName: profile.name,
          notifType: 'task',
          title: `New Task: ${tTitle.trim()}`,
          message: `${profile.name} assigned "${tTitle.trim()}" (Due ${tDueDate}).`,
          auditAction: 'TASK_ASSIGNED',
          entityType: 'tasks',
          entityId: taskId,
        });
      }

      setTTitle('');
      setTDesc('');
      setTAssignees([]);
      setShowAssignTaskModal(false);
      showToastMsg('Task assigned and staff notified.');
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, `tasks/${taskId}`);
    }
  };

  const handleLeaveDecision = async (lv: LeaveRequest, decision: 'approved' | 'rejected') => {
    const remarks = window.prompt(
      decision === 'approved' ? 'Optional approval note:' : 'Reason for rejection:',
      ''
    );
    if (remarks === null) return;

    const batch = writeBatch(db);
    batch.update(doc(db, 'leaves', lv.id), {
      status: decision,
      approvedBy: profile.uid,
      approverRemarks: remarks.trim(),
      updatedAt: serverTimestamp(),
    });

    if (decision === 'approved') {
      const bal = balances[lv.userId];
      if (bal) {
        const currentVal = bal[lv.type] ?? 0;
        const nextVal = Math.max(0, currentVal - lv.daysCount);
        batch.update(doc(db, 'leaveBalances', lv.userId), {
          [lv.type]: nextVal,
          updatedAt: serverTimestamp(),
        });
      }
    }

    await batch.commit();
    await createNotificationAndAudit({
      orgId: org.id,
      reportingTo: profile.uid,
      targetUserId: lv.userId,
      senderId: profile.uid,
      senderName: profile.name,
      notifType: 'leave',
      title: `Leave ${decision.toUpperCase()}`,
      message: `Your ${lv.type} leave (${lv.fromDate} to ${lv.toDate}) was ${decision}.`,
      auditAction: decision === 'approved' ? 'LEAVE_APPROVED' : 'LEAVE_REJECTED',
      entityType: 'leaves',
      entityId: lv.id,
    });
    showToastMsg(`Leave request ${decision}.`);
  };

  // Monthly Attendance-Based Payment Sheet calculation
  const payrollRows = useMemo(() => {
    const [yr, mo] = payrollMonth.split('-').map(Number);
    const daysInMonth = yr && mo ? new Date(yr, mo, 0).getDate() : 30;
    const staffList = team.filter((m) => m.uid !== profile.uid || team.length === 1);

    return staffList.map((member) => {
      const presentDates = new Set<string>();
      const checkInTimesByDay = new Map<string, string[]>();

      attendance.forEach((a) => {
        if (a.userId !== member.uid || !a.clientTimeIso) return;
        if (a.clientTimeIso.startsWith(payrollMonth)) {
          const day = a.clientTimeIso.slice(0, 10);
          if (a.type === 'check_in') {
            presentDates.add(day);
          }
          const arr = checkInTimesByDay.get(day) || [];
          arr.push(a.clientTimeIso);
          checkInTimesByDay.set(day, arr);
        }
      });

      let approvedLeaveDays = 0;
      leaves.forEach((lv) => {
        if (lv.userId === member.uid && lv.status === 'approved' && lv.fromDate.startsWith(payrollMonth)) {
          approvedLeaveDays += lv.daysCount;
        }
      });

      const presentDays = presentDates.size;
      const absentDays = Math.max(0, daysInMonth - presentDays - approvedLeaveDays);
      const payableDays = presentDays + approvedLeaveDays;
      const staffRate = typeof member.dailyRate === 'number' ? member.dailyRate : org.dailyRate;
      const basePay = payableDays * staffRate;
      const totalPayable = basePay;

      return {
        uid: member.uid,
        name: member.name,
        designation: member.designation || member.role,
        presentDays,
        approvedLeaveDays,
        absentDays,
        dailyRate: staffRate,
        hasCustomRate: typeof member.dailyRate === 'number' && member.dailyRate !== org.dailyRate,
        totalPayable,
      };
    });
  }, [team, attendance, leaves, payrollMonth, org.dailyRate, profile.uid]);

  const handleExportPayroll = async (format: 'csv' | 'excel' | 'word' | 'pdf') => {
    const headers = [
      'Staff Name',
      'Designation',
      'Month',
      'Present Days',
      'Leave Days',
      'Absent Days',
      'Daily Rate (INR)',
      'Total Payable (INR)',
    ];
    const rows = payrollRows.map((r) => [
      r.name,
      r.designation,
      payrollMonth,
      r.presentDays,
      r.approvedLeaveDays,
      r.absentDays,
      r.dailyRate,
      r.totalPayable,
    ]);
    const base = `SEVA_FIELD_Payroll_${org.code}_${payrollMonth}`;
    const totalPayableSum = payrollRows.reduce((sum, r) => sum + r.totalPayable, 0);
    const reportObj = {
      title: `Honorarium / Payroll Sheet (${payrollMonth})`,
      headers,
      rows,
      metrics: [
        { label: 'Staff Count', value: String(payrollRows.length) },
        { label: 'Total Payable', value: `INR ${totalPayableSum.toLocaleString('en-IN')}` },
      ],
    };
    const meta = {
      orgName: org.name,
      orgCode: org.code,
      staffLabel: 'All Staff',
      periodLabel: payrollMonth,
    };

    if (format === 'excel') {
      downloadExcelReport({ filename: `${base}.xlsx`, meta, report: reportObj });
    } else if (format === 'word') {
      await downloadWordReport({ filename: `${base}.docx`, meta, report: reportObj });
    } else if (format === 'pdf') {
      downloadPdfReport({ filename: `${base}.pdf`, meta, report: reportObj });
    } else {
      downloadCsvFile(`${base}.csv`, headers, rows);
    }
    showToastMsg(`Downloaded Payroll (${format.toUpperCase()}).`);
  };

  const filteredVehicleLogs = useMemo(() => {
    return vehicleLogs.filter((v) => {
      if (vehFilterUser !== 'all' && v.userId !== vehFilterUser) return false;
      if (vehFrom && v.date < vehFrom) return false;
      if (vehTo && v.date > vehTo) return false;
      return true;
    });
  }, [vehicleLogs, vehFilterUser, vehFrom, vehTo]);

  const handleSaveOrgRates = async (e: React.FormEvent) => {
    e.preventDefault();
    await updateDoc(doc(db, 'organizations', org.id), {
      dailyRate: Math.max(0, Number(editDailyRate) || 0),
      overtimeRate: Math.max(0, Number(editOvertimeRate) || 0),
      lateGraceMinutes: Math.max(0, Number(editGraceMins) || 0),
      updatedAt: serverTimestamp(),
    });
    showToastMsg('Organization payroll rates updated.');
  };

  const handleAddGeofence = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!siteName.trim()) return;
    const newSite: GeofenceSite = {
      id: generateDocId('site'),
      name: siteName.trim(),
      lat: Number(siteLat) || 18.5204,
      lng: Number(siteLng) || 73.8567,
      radiusMeters: Math.max(50, Number(siteRadius) || 250),
      qrSecret: `${org.code}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`,
    };
    const nextSites = [...(org.geofences || []), newSite];
    await updateDoc(doc(db, 'organizations', org.id), {
      geofences: nextSites,
      updatedAt: serverTimestamp(),
    });
    setSiteName('');
    showToastMsg(`Added geo-fence site "${newSite.name}".`);
  };

  const handleRemoveGeofence = async (siteId: string) => {
    const nextSites = (org.geofences || []).filter((g) => g.id !== siteId);
    await updateDoc(doc(db, 'organizations', org.id), {
      geofences: nextSites,
      updatedAt: serverTimestamp(),
    });
    showToastMsg('Site removed.');
  };

  const handleShowSiteQr = (site: GeofenceSite) => {
    const secret = site.qrSecret || site.id;
    setAppQrModal({
      title: `${site.name} — Gate QR Check-In`,
      ngoCode: org.code,
      siteCode: secret,
      subtitle: 'Scan on ANY phone camera to open SEVA FIELD directly at this project site.',
    });
  };

  const handleRevokeStaffSession = async (member: UserProfile) => {
    await updateDoc(doc(db, 'users', member.uid), {
      sessionVersion: (member.sessionVersion || 1) + 1,
      updatedAt: serverTimestamp(),
    });
    showToastMsg(`Revoked active sessions for ${member.name}.`);
  };

  const handlePhotoFileSelection = (
    file: File | undefined,
    setFile: (f: File | null) => void,
    setPreview: (s: string) => void
  ) => {
    if (!file) return;
    setFile(file);
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') setPreview(reader.result);
    };
    reader.readAsDataURL(file);
  };

  const uploadStaffAvatar = async (orgId: string, uidKey: string, file: File): Promise<string> => {
    const resized = await resizeBrandingImage(file, 280, 280);
    try {
      const storageRef = ref(storage, `orgs/${orgId}/staff/${uidKey}_${Date.now()}.jpg`);
      const uploadPromise = uploadBytes(storageRef, resized, { contentType: 'image/jpeg' }).then(
        () => getDownloadURL(storageRef)
      );
      const timeoutPromise = new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error('Storage upload timed out')), 5000)
      );
      return await Promise.race([uploadPromise, timeoutPromise]);
    } catch (storageErr) {
      console.warn('Firebase Storage unavailable for staff photo, encoding compact Data URL:', storageErr);
      return await blobToCompactDataUrl(resized, 130000);
    }
  };

  const handleDirectIdCardPhotoUpload = async (member: UserProfile, file: File) => {
    if (idCardPhotoBusy) return;
    setIdCardPhotoBusy(true);
    try {
      const uploadedUrl = await uploadStaffAvatar(org.id, member.uid, file);
      await updateDoc(doc(db, 'users', member.uid), {
        photoUrl: uploadedUrl,
        updatedAt: serverTimestamp(),
      });
      setIdCardStaff((prev) => (prev && prev.uid === member.uid ? { ...prev, photoUrl: uploadedUrl } : prev));
      setEditingStaff((prev) => (prev && prev.uid === member.uid ? { ...prev, photoUrl: uploadedUrl } : prev));
      if (editingStaff?.uid === member.uid) {
        setEditStaffPhotoFile(null);
        setEditStaffPhotoPreview(uploadedUrl);
        setEditStaffPhotoRemoved(false);
      }
      showToastMsg(`Updated ID card photo for ${member.name}.`);
    } catch (err) {
      showToastMsg(err instanceof Error ? err.message : 'Failed to upload staff photo.');
    } finally {
      setIdCardPhotoBusy(false);
    }
  };

  const openAddStaffModal = () => {
    setStaffName('');
    setStaffEmail('');
    setStaffPassword('');
    setShowStaffPassword(true);
    setStaffAllowGoogleOnly(false);
    setStaffRole('staff');
    setStaffDesignation('Field Worker');
    setStaffPhone('');
    setStaffShift('09:00 – 18:00');
    setStaffDailyRate(String(org.dailyRate));
    setStaffPhotoFile(null);
    setStaffPhotoPreview('');
    setStaffFormError(null);
    setShowAddStaffModal(true);
  };

  const handleCreateStaff = async (e: React.FormEvent) => {
    e.preventDefault();
    if (staffSaving) return;
    const cleanName = staffName.trim();
    const rawIdentifier = staffEmail.trim().toLowerCase();
    const cleanEmail = normalizeStaffLoginEmail(rawIdentifier);
    const cleanPass = staffPassword.trim();
    if (cleanName.length < 2 || !cleanEmail || !cleanEmail.includes('@')) {
      setStaffFormError('Full name and a Login ID (Mobile No., Staff ID, or Email) are required.');
      return;
    }
    if (!staffAllowGoogleOnly && cleanPass.length < 6) {
      setStaffFormError(
        'Enter an Admin Password (minimum 6 characters) so this staff member can open the app directly with your password.'
      );
      return;
    }
    if (staffAllowGoogleOnly && !rawIdentifier.includes('@')) {
      setStaffFormError('Google Sign-In mode requires a full Gmail / email address with "@".');
      return;
    }

    setStaffSaving(true);
    setStaffFormError(null);
    try {
      const defaultSupervisor =
        team.find((m) => m.role === 'supervisor')?.uid || profile.uid;
      const rateNum = Math.max(0, Number(staffDailyRate) || org.dailyRate);

      if (staffAllowGoogleOnly && cleanPass.length === 0) {
        const inviteId = encodeEmailInviteId(cleanEmail);
        const isDesignatedCoord =
          !!org.coordinatorEmail && cleanEmail === org.coordinatorEmail.toLowerCase();
        const inviteRole: 'staff' | 'supervisor' =
          staffRole === 'supervisor' && isDesignatedCoord ? 'supervisor' : 'staff';
        const reportingUid = isSuperAdmin ? defaultSupervisor : profile.uid;
        const invitePhotoUrl = staffPhotoFile ? await uploadStaffAvatar(org.id, inviteId, staffPhotoFile) : '';
        await setDoc(doc(db, 'staffInvites', inviteId), {
          email: cleanEmail,
          name: cleanName,
          orgId: org.id,
          reportingTo: reportingUid,
          role: inviteRole,
          designation: staffDesignation.trim() || (inviteRole === 'supervisor' ? 'Coordinator' : 'Field Worker'),
          photoUrl: invitePhotoUrl,
          shiftLabel: staffShift.trim() || '09:00 – 18:00',
          phone: staffPhone.trim(),
          dailyRate: rateNum,
          createdBy: profile.uid,
          createdAt: serverTimestamp(),
        });
        setShowAddStaffModal(false);
        showToastMsg(
          staffRole === 'supervisor' && !isDesignatedCoord
            ? `Pre-registered ${cleanName} (${cleanEmail}) at INR ${rateNum}/day as Field Staff for Google Sign-In. Promote to Coordinator after first login.`
            : `Pre-registered ${cleanName} (${cleanEmail}) at INR ${rateNum}/day. They can click "Continue with Google" to join automatically.`
        );
        return;
      }

      const { uid: newUid } = await provisionUserAccount({
        email: cleanEmail,
        password: cleanPass,
        displayName: cleanName,
      });

      const uploadedPhotoUrl = staffPhotoFile
        ? await uploadStaffAvatar(org.id, newUid, staffPhotoFile)
        : '';

      const reportingUid = isSuperAdmin
        ? staffRole === 'supervisor'
          ? newUid
          : defaultSupervisor
        : profile.uid;

      const batch = writeBatch(db);
      batch.set(doc(db, 'users', newUid), {
        uid: newUid,
        name: cleanName,
        role: staffRole,
        orgId: org.id,
        reportingTo: reportingUid,
        designation: staffDesignation.trim() || (staffRole === 'supervisor' ? 'Coordinator' : 'Field Worker'),
        photoUrl: uploadedPhotoUrl,
        shiftLabel: staffShift.trim() || '09:00 – 18:00',
        dailyRate: rateNum,
        sessionVersion: 1,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      batch.set(doc(db, 'users', newUid, 'private', 'info'), {
        email: cleanEmail,
        phone: staffPhone.trim(),
        orgId: org.id,
        updatedAt: serverTimestamp(),
      });
      batch.set(doc(db, 'leaveBalances', newUid), {
        userId: newUid,
        orgId: org.id,
        reportingTo: reportingUid,
        sick: org.leavePolicy?.sick ?? 8,
        casual: org.leavePolicy?.casual ?? 10,
        earned: org.leavePolicy?.earned ?? 12,
        updatedAt: serverTimestamp(),
      });
      const auditId = generateDocId('audit');
      batch.set(doc(db, 'auditLogs', auditId), {
        orgId: org.id,
        reportingTo: reportingUid,
        actorId: profile.uid,
        actorName: profile.name,
        action: 'STAFF_PROVISIONED',
        entityType: 'users',
        entityId: newUid,
        summary: `${profile.name} created ${staffRole} account for ${cleanName} (${cleanEmail}) at INR ${rateNum}/day.`,
        timestamp: serverTimestamp(),
      });

      await batch.commit();
      setShowAddStaffModal(false);
      const displayId = formatStaffLoginDisplay(cleanEmail);
      setCreatedCredentials({
        name: cleanName,
        loginId: displayId,
        password: cleanPass,
        role: staffRole === 'supervisor' ? 'NGO Coordinator' : 'Field Staff',
      });
      showToastMsg(`Added ${cleanName} (Login ID: ${displayId}) at INR ${rateNum}/day.`);
    } catch (err) {
      setStaffFormError(err instanceof Error ? err.message : 'Could not create staff login.');
    } finally {
      setStaffSaving(false);
    }
  };

  const openEditStaffModal = (member: UserProfile) => {
    setEditingStaff(member);
    setEditStaffName(member.name);
    setEditStaffEmail('');
    setEditStaffPhone('');
    setEditStaffAddress('');
    setEditStaffHasPrivateDoc(false);
    setEditStaffDesignation(member.designation || '');
    setEditStaffRole(member.role === 'supervisor' ? 'supervisor' : 'staff');
    setEditStaffShift(member.shiftLabel || '09:00 – 18:00');
    setEditStaffRate(String(typeof member.dailyRate === 'number' ? member.dailyRate : org.dailyRate));
    setEditStaffPhotoFile(null);
    setEditStaffPhotoPreview(member.photoUrl || '');
    setEditStaffPhotoRemoved(false);

    void getDoc(doc(db, 'users', member.uid, 'private', 'info'))
      .then((snap) => {
        if (snap.exists()) {
          const data = snap.data() as { email?: string; phone?: string; address?: string };
          setEditStaffHasPrivateDoc(true);
          setEditStaffEmail(data.email || '');
          setEditStaffPhone(data.phone || '');
          setEditStaffAddress(data.address || '');
        }
      })
      .catch(() => {});
  };

  const handleUpdateStaff = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingStaff || editStaffBusy) return;
    const rateNum = Math.max(0, Number(editStaffRate) || 0);
    const updatedName = editStaffName.trim() || editingStaff.name;
    setEditStaffBusy(true);
    try {
      const nextPhotoUrl = editStaffPhotoFile
        ? await uploadStaffAvatar(org.id, editingStaff.uid, editStaffPhotoFile)
        : editStaffPhotoRemoved
          ? ''
          : editingStaff.photoUrl || '';

      await updateDoc(doc(db, 'users', editingStaff.uid), {
        name: updatedName,
        designation: editStaffDesignation.trim() || editingStaff.designation || 'Field Worker',
        role: editingStaff.role === 'admin' ? 'admin' : editStaffRole,
        photoUrl: nextPhotoUrl,
        shiftLabel: editStaffShift.trim() || '09:00 – 18:00',
        dailyRate: rateNum,
        updatedAt: serverTimestamp(),
      });

      const cleanEmail = normalizeStaffLoginEmail(editStaffEmail);
      if (cleanEmail) {
        const privRef = doc(db, 'users', editingStaff.uid, 'private', 'info');
        if (editStaffHasPrivateDoc) {
          await updateDoc(privRef, {
            email: cleanEmail,
            phone: editStaffPhone.trim(),
            address: editStaffAddress.trim(),
            updatedAt: serverTimestamp(),
          });
        } else {
          await setDoc(privRef, {
            email: cleanEmail,
            phone: editStaffPhone.trim(),
            address: editStaffAddress.trim(),
            orgId: org.id,
            updatedAt: serverTimestamp(),
          });
        }
      }

      await createNotificationAndAudit({
        orgId: org.id,
        reportingTo: editingStaff.reportingTo || profile.uid,
        targetUserId: editingStaff.uid,
        senderId: profile.uid,
        senderName: profile.name,
        notifType: 'leave',
        title: 'Staff Profile Updated',
        message: `${profile.name} updated details for ${updatedName} (INR ${rateNum}/day).`,
        auditAction: 'STAFF_UPDATED',
        entityType: 'users',
        entityId: editingStaff.uid,
      }).catch(() => {});

      setEditingStaff(null);
      showToastMsg(`Updated ${updatedName} (INR ${rateNum}/day).`);
    } catch (err) {
      showToastMsg(err instanceof Error ? err.message : 'Failed to update staff.');
    } finally {
      setEditStaffBusy(false);
    }
  };

  const handleSendStaffPasswordReset = async () => {
    const cleanEmail = editStaffEmail.trim();
    if (
      !cleanEmail ||
      !cleanEmail.includes('@') ||
      cleanEmail.toLowerCase().endsWith(`@${STAFF_SYNTHETIC_DOMAIN}`) ||
      editStaffPwBusy
    ) {
      showToastMsg('Password reset email only works for real email addresses. For Mobile/Staff IDs, remove and re-add with a new Admin password.');
      return;
    }
    setEditStaffPwBusy(true);
    try {
      await sendPasswordResetEmail(auth, cleanEmail);
      showToastMsg(`Password reset email sent to ${cleanEmail}.`);
    } catch (err) {
      showToastMsg(err instanceof Error ? err.message : 'Could not send password reset email.');
    } finally {
      setEditStaffPwBusy(false);
    }
  };

  const handleConfirmRemoveStaff = async () => {
    if (!removingStaff || removingBusy) return;
    setRemovingBusy(true);
    const target = removingStaff;
    try {
      const privSnap = await getDoc(doc(db, 'users', target.uid, 'private', 'info')).catch(() => null);
      const staffEmail =
        privSnap && privSnap.exists()
          ? String((privSnap.data() as { email?: string }).email || '').trim().toLowerCase()
          : '';

      if (staffEmail) {
        await deleteDoc(doc(db, 'staffInvites', encodeEmailInviteId(staffEmail))).catch(() => {});
      }
      await deleteDoc(doc(db, 'users', target.uid, 'private', 'info')).catch(() => {});
      await deleteDoc(doc(db, 'leaveBalances', target.uid)).catch(() => {});
      await deleteDoc(doc(db, 'users', target.uid));

      await setDoc(doc(db, 'auditLogs', generateDocId('audit')), {
        orgId: org.id,
        reportingTo: profile.uid,
        actorId: profile.uid,
        actorName: profile.name,
        action: 'STAFF_REMOVED',
        entityType: 'users',
        entityId: target.uid,
        summary: `${profile.name} removed staff member ${target.name} (${staffEmail || target.uid}).`,
        timestamp: serverTimestamp(),
      }).catch(() => {});

      setRemovingStaff(null);
      showToastMsg(`Removed ${target.name} from ${org.name}.`);
    } catch (err) {
      showToastMsg(err instanceof Error ? err.message : 'Failed to remove staff member.');
    } finally {
      setRemovingBusy(false);
    }
  };

  const handleSaveMasterData = async (next: OrgMasterData) => {
    try {
      await setDoc(doc(db, 'orgMasterData', org.id), {
        orgId: org.id,
        activityTypes: next.activityTypes,
        otherActivities: next.otherActivities,
        tasks: next.tasks,
        extraAgents: next.extraAgents,
        transportFacilities: next.transportFacilities,
        updatedAt: serverTimestamp(),
      });
      showToastMsg('Master configuration updated.');
    } catch (err) {
      showToastMsg(err instanceof Error ? err.message : 'Failed to save master data.');
    }
  };

  const pendingTravelsCount = useMemo(
    () => travelRequests.filter((tr) => tr.status === 'pending').length,
    [travelRequests]
  );

  const navGroups: {
    group: string;
    items: { id: SupSection; label: string; icon: React.ComponentType<{ className?: string }>; badge?: number }[];
  }[] = [
    {
      group: 'Operations',
      items: [
        { id: 'overview', label: t(lang, 'map'), icon: LayoutDashboard },
        { id: 'team', label: t(lang, 'teamStaff'), icon: Users },
        { id: 'tasks', label: t(lang, 'tasks'), icon: ClipboardList, badge: pendingTasksCount },
        { id: 'activities', label: t(lang, 'activities'), icon: FileText },
      ],
    },
    {
      group: 'Programs & Travel',
      items: [
        { id: 'projects', label: t(lang, 'projectDesign'), icon: FolderKanban },
        { id: 'workflow', label: t(lang, 'activityWorkflow'), icon: GitBranch },
        { id: 'travel', label: t(lang, 'travelModule'), icon: Plane, badge: pendingTravelsCount },
        { id: 'leaves', label: t(lang, 'leaves'), icon: Calendar, badge: pendingLeavesCount },
      ],
    },
    {
      group: 'Finance & Admin',
      items: [
        { id: 'reports', label: t(lang, 'reports'), icon: FileSpreadsheet },
        ...(isAdminRole
          ? [
              {
                id: 'google_drive' as SupSection,
                label: lang === 'mr' ? 'Google Drive बॅकअप' : 'Google Drive Backup',
                icon: HardDrive,
              },
            ]
          : []),
        { id: 'payroll', label: t(lang, 'payroll'), icon: Wallet },
        { id: 'vehicles', label: t(lang, 'vehicles'), icon: Car },
        { id: 'settings', label: t(lang, 'orgSettings'), icon: Building2 },
      ],
    },
  ];

  const navItems = navGroups.flatMap((g) => g.items);

  const activeSupTopGroup = useMemo(() => {
    if (section === 'reports' || section === 'reports_detail') return 'reports';
    if (section === 'map_view') return 'map_view';
    if (
      section === 'admin_menu' ||
      section === 'settings' ||
      section === 'payroll' ||
      section === 'team' ||
      section === 'google_drive'
    ) {
      return 'admin_menu';
    }
    return 'overview';
  }, [section]);

  const openSupReport = (comp: ReportComponent) => {
    setSelectedReportComp(comp);
    setSection('reports_detail');
  };

  const supMainTiles: LauncherTileItem[] = [
    {
      id: 'sup_team',
      label: t(lang, 'teamStaff'),
      sublabel: `${presentTodayCount}/${team.length} present`,
      badge: team.length,
      icon: Users,
      onClick: () => setSection('team'),
    },
    {
      id: 'sup_tasks',
      label: t(lang, 'tasks'),
      badge: pendingTasksCount,
      icon: ClipboardList,
      onClick: () => setSection('tasks'),
    },
    {
      id: 'sup_assign_task',
      label: t(lang, 'assignTask'),
      icon: Plus,
      onClick: () => setShowAssignTaskModal(true),
    },
    {
      id: 'sup_add_staff',
      label: t(lang, 'addStaff'),
      icon: UserPlus,
      onClick: openAddStaffModal,
    },
    {
      id: 'sup_activities',
      label: t(lang, 'activities'),
      badge: activities.length,
      icon: FileText,
      onClick: () => setSection('activities'),
    },
    {
      id: 'sup_workflow',
      label: t(lang, 'activityWorkflow'),
      badge: workflowActivities.length,
      icon: GitBranch,
      onClick: () => setSection('workflow'),
    },
    {
      id: 'sup_travel',
      label: t(lang, 'travelModule'),
      badge: pendingTravelsCount,
      icon: Plane,
      onClick: () => setSection('travel'),
    },
    {
      id: 'sup_leaves',
      label: t(lang, 'leaves'),
      badge: pendingLeavesCount,
      icon: Calendar,
      onClick: () => setSection('leaves'),
    },
    {
      id: 'sup_projects',
      label: t(lang, 'projectDesign'),
      badge: projects.length,
      icon: FolderKanban,
      onClick: () => setSection('projects'),
    },
    {
      id: 'sup_map',
      label: lang === 'mr' ? 'रूट नकाशा (Live GPS)' : 'Live Route Map',
      badge: staffMapMarkers.length,
      icon: MapIcon,
      accent: 'blue',
      onClick: () => setSection('map_view'),
    },
    {
      id: 'sup_vehicles',
      label: t(lang, 'vehicles'),
      badge: vehicleLogs.length,
      icon: Car,
      onClick: () => setSection('vehicles'),
    },
    {
      id: 'sup_payroll',
      label: t(lang, 'payroll'),
      icon: Wallet,
      onClick: () => setSection('payroll'),
    },
    {
      id: 'sup_reports',
      label: t(lang, 'reports'),
      sublabel: 'Excel / Word / PDF',
      icon: FileSpreadsheet,
      onClick: () => setSection('reports'),
    },
    {
      id: 'sup_settings',
      label: t(lang, 'orgSettings'),
      icon: Building2,
      onClick: () => setSection('settings'),
    },
    ...(isAdminRole
      ? [
          {
            id: 'sup_google_drive',
            label: lang === 'mr' ? 'Google Drive बॅकअप' : 'Google Drive Backup',
            sublabel: 'Excel / JSON / PDF',
            icon: HardDrive,
            accent: 'blue' as const,
            onClick: () => setSection('google_drive'),
          },
          {
            id: 'sup_app_qr',
            label: t(lang, 'openAppQr'),
            icon: QrCode,
            onClick: () =>
              setAppQrModal({
                title: `${org.name} — ${t(lang, 'openAppQr')}`,
                ngoCode: org.code,
                subtitle: 'Scan on ANY phone camera to open SEVA FIELD directly.',
              }),
          },
        ]
      : []),
    {
      id: 'sup_sync',
      label: lang === 'mr' ? 'ऑफलाइन सिंक' : 'Offline Sync',
      badge: pendingSyncs,
      icon: Database,
      accent: 'blue',
      onClick: () => setShowSyncModal(true),
    },
  ];

  const supReportTiles: LauncherTileItem[] = [
    {
      id: 'sr_all',
      label: t(lang, 'allComponents'),
      sublabel: 'All Staff Summary',
      icon: Layers,
      onClick: () => openSupReport('all'),
    },
    {
      id: 'sr_att',
      label: t(lang, 'attendanceReport'),
      badge: attendance.length,
      icon: CheckCircle2,
      onClick: () => openSupReport('attendance'),
    },
    {
      id: 'sr_act',
      label: t(lang, 'activitiesReport'),
      badge: activities.length,
      icon: FileText,
      onClick: () => openSupReport('activities'),
    },
    {
      id: 'sr_tasks',
      label: t(lang, 'tasksReport'),
      badge: tasks.length,
      icon: ClipboardList,
      onClick: () => openSupReport('tasks'),
    },
    {
      id: 'sr_leaves',
      label: t(lang, 'leavesReport'),
      badge: leaves.length,
      icon: Calendar,
      onClick: () => openSupReport('leaves'),
    },
    {
      id: 'sr_veh',
      label: t(lang, 'vehiclesReport'),
      badge: vehicleLogs.length,
      icon: Car,
      onClick: () => openSupReport('vehicles'),
    },
    {
      id: 'sr_loc',
      label: t(lang, 'locationsReport'),
      badge: pings.length,
      icon: MapPin,
      accent: 'blue',
      onClick: () => openSupReport('locations'),
    },
    {
      id: 'sr_pay',
      label: t(lang, 'payrollReport'),
      icon: Wallet,
      onClick: () => openSupReport('payroll'),
    },
  ];

  const supAdminTiles: LauncherTileItem[] = [
    {
      id: 'sa_add_staff',
      label: t(lang, 'addStaff'),
      icon: UserPlus,
      onClick: openAddStaffModal,
    },
    {
      id: 'sa_team',
      label: t(lang, 'teamStaff'),
      badge: team.length,
      icon: Users,
      onClick: () => setSection('team'),
    },
    {
      id: 'sa_projects',
      label: t(lang, 'projectDesign'),
      badge: projects.length,
      icon: FolderKanban,
      onClick: () => setSection('projects'),
    },
    {
      id: 'sa_settings',
      label: t(lang, 'orgSettings'),
      icon: Building2,
      onClick: () => setSection('settings'),
    },
    {
      id: 'sa_payroll',
      label: t(lang, 'payroll'),
      icon: Wallet,
      onClick: () => setSection('payroll'),
    },
    ...(isAdminRole
      ? [
          {
            id: 'sa_google_drive',
            label: lang === 'mr' ? 'Google Drive बॅकअप' : 'Google Drive Backup',
            sublabel: 'Save to Admin Drive',
            icon: HardDrive,
            accent: 'blue' as const,
            onClick: () => setSection('google_drive'),
          },
          {
            id: 'sa_qr',
            label: t(lang, 'openAppQr'),
            icon: QrCode,
            onClick: () =>
              setAppQrModal({
                title: `${org.name} — ${t(lang, 'openAppQr')}`,
                ngoCode: org.code,
                subtitle: 'Scan on ANY phone camera to open SEVA FIELD directly.',
              }),
          },
          {
            id: 'sa_apk',
            label: t(lang, 'playStoreGuide'),
            icon: Smartphone,
            onClick: () => setShowAppGuide(true),
          },
        ]
      : []),
    {
      id: 'sa_sync',
      label: 'Offline Sync',
      badge: pendingSyncs,
      icon: Database,
      accent: 'blue',
      onClick: () => setShowSyncModal(true),
    },
    ...(onSwitchToStaffView
      ? [
          {
            id: 'sa_staff_view',
            label: 'Staff View',
            icon: CreditCard,
            accent: 'blue' as const,
            onClick: onSwitchToStaffView,
          },
        ]
      : []),
    {
      id: 'sa_theme',
      label: darkMode ? 'Light Mode' : 'Dark Mode',
      icon: darkMode ? Sun : Moon,
      accent: 'slate',
      onClick: onToggleDark,
    },
    {
      id: 'sa_font',
      label: largeFont ? 'Standard Font' : 'Large Font',
      icon: Type,
      accent: 'slate',
      onClick: onToggleLargeFont,
    },
    {
      id: 'sa_signout',
      label: t(lang, 'signOut'),
      icon: LogOut,
      accent: 'slate',
      onClick: () => void signOut(auth),
    },
  ];

  const isSupDetailView =
    section !== 'overview' &&
    section !== 'reports' &&
    section !== 'map_view' &&
    section !== 'admin_menu';

  const selectedTrailUserName = useMemo(() => {
    if (!selectedTrailUser) return lang === 'mr' ? 'सर्व स्टाफ' : 'All Staff Live';
    return team.find((m) => m.uid === selectedTrailUser)?.name || 'Staff Route';
  }, [selectedTrailUser, team, lang]);

  return (
    <div className="min-h-screen bg-[#F5F7F8] dark:bg-[#090E16] text-slate-900 dark:text-slate-100 flex flex-col">
      {/* Slide-Out Drawer Backdrop */}
      {mobileMenuOpen && (
        <div
          className="no-print fixed inset-0 z-40 bg-slate-950/50 backdrop-blur-xs"
          onClick={() => setMobileMenuOpen(false)}
        />
      )}

      {/* Slide-Out Navigation Drawer (Accessible from Menu Button on all screens) */}
      <aside
        className={`no-print fixed inset-y-0 left-0 z-50 w-[82%] max-w-xs bg-white dark:bg-slate-900 border-r border-slate-200/80 dark:border-slate-800 flex flex-col transition-transform duration-200 shadow-2xl ${
          mobileMenuOpen ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        <div className="h-15 px-4 bg-[#0D5C4B] text-white flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <img
              src={org.logoUrl || '/icon.svg'}
              alt={org.name}
              referrerPolicy="no-referrer"
              className="w-8 h-8 rounded-lg object-cover bg-white border border-white/30 shrink-0"
            />
            <div className="min-w-0">
              <div className="font-bold text-sm truncate font-display leading-tight">{org.name}</div>
              <div className="text-[11px] text-teal-100 truncate font-mono">{org.code}</div>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setMobileMenuOpen(false)}
            className="min-h-[36px] min-w-[36px] rounded-xl bg-white/10 hover:bg-white/20 flex items-center justify-center cursor-pointer"
            aria-label="Close Menu"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <nav className="flex-1 px-3 py-4 space-y-5 overflow-y-auto">
          {navGroups.map((group) => (
            <div key={group.group} className="space-y-1">
              <div className="px-3 pb-1 text-[11px] font-semibold text-slate-400 dark:text-slate-500 tracking-wide">
                {group.group}
              </div>
              {group.items.map((item) => {
                const Icon = item.icon;
                const active = section === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      setSection(item.id);
                      setMobileMenuOpen(false);
                    }}
                    className={`w-full min-h-[40px] px-3 rounded-xl flex items-center justify-between gap-2 text-[13px] font-medium cursor-pointer ${
                      active
                        ? 'bg-[#0F766E] text-white shadow-xs'
                        : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100/80 dark:hover:bg-slate-800/70 hover:text-slate-900 dark:hover:text-white'
                    }`}
                  >
                    <span className="flex items-center gap-2.5 min-w-0">
                      <Icon className={`w-4 h-4 shrink-0 ${active ? 'text-teal-100' : 'text-teal-700/80 dark:text-teal-400'}`} />
                      <span className="truncate">{item.label}</span>
                    </span>
                    {typeof item.badge === 'number' && item.badge > 0 && (
                      <span
                        className={`text-[11px] font-mono tabular-nums font-semibold shrink-0 ${
                          active ? 'text-teal-100' : 'text-amber-600 dark:text-amber-400'
                        }`}
                      >
                        {item.badge}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          ))}

          {/* Quiet Tools & App Sharing */}
          <div className="pt-3 border-t border-slate-200/80 dark:border-slate-800 space-y-1">
            {isAdminRole && (
              <>
                <div className="px-3 pb-1 text-[11px] font-semibold text-slate-400 dark:text-slate-500 tracking-wide">
                  App &amp; Tools
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setMobileMenuOpen(false);
                    setAppQrModal({
                      title: `${org.name} — ${t(lang, 'openAppQr')}`,
                      ngoCode: org.code,
                      subtitle: 'Scan on ANY phone camera to open SEVA FIELD directly.',
                    });
                  }}
                  className="w-full min-h-[38px] px-3 rounded-xl text-slate-600 dark:text-slate-300 hover:bg-slate-100/80 dark:hover:bg-slate-800/70 flex items-center gap-2.5 text-xs font-medium cursor-pointer"
                >
                  <QrCode className="w-4 h-4 text-teal-600 shrink-0" />
                  <span className="truncate">{t(lang, 'openAppQr')}</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMobileMenuOpen(false);
                    setShowAppGuide(true);
                  }}
                  className="w-full min-h-[38px] px-3 rounded-xl text-slate-600 dark:text-slate-300 hover:bg-slate-100/80 dark:hover:bg-slate-800/70 flex items-center gap-2.5 text-xs font-medium cursor-pointer"
                >
                  <Smartphone className="w-4 h-4 text-teal-600 shrink-0" />
                  <span className="truncate">{t(lang, 'playStoreGuide')}</span>
                </button>
                <div className="pt-1 px-1">
                  <PWAInstallButton
                    lang={lang}
                    compact
                    onOpenQrShare={() =>
                      setAppQrModal({
                        title: `${org.name} — ${t(lang, 'openAppQr')}`,
                        ngoCode: org.code,
                      })
                    }
                  />
                </div>
              </>
            )}
            <div className="space-y-2 pt-2">
              <LanguageSelector lang={lang} onChangeLang={onChangeLang} fullWidth />
            </div>
          </div>
        </nav>

        {/* Compact Sidebar Account & Display Footer */}
        <div className="p-3 border-t border-slate-200/80 dark:border-slate-800 space-y-2 text-xs bg-slate-50/50 dark:bg-slate-950/30">
          <div className="flex items-center justify-between gap-2 px-1">
            <div className="min-w-0">
              <div className="font-semibold text-slate-800 dark:text-slate-100 truncate">{profile.name}</div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                {isSuperAdmin ? 'Super Admin' : 'Admin / Coordinator'}
              </div>
            </div>
            <div className="flex items-center gap-1 shrink-0">
              <button
                type="button"
                onClick={onToggleDark}
                className="min-h-[32px] min-w-[32px] rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 flex items-center justify-center hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                title={darkMode ? 'Switch to Light Mode' : 'Switch to Dark Mode'}
                aria-label="Toggle Theme"
              >
                {darkMode ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
              </button>
              <button
                type="button"
                onClick={onToggleLargeFont}
                className={`min-h-[32px] min-w-[32px] rounded-lg border flex items-center justify-center cursor-pointer ${
                  largeFont
                    ? 'border-teal-500 bg-teal-50 dark:bg-teal-950/40 text-teal-700 dark:text-teal-300'
                    : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800'
                }`}
                title="Toggle Large Font"
                aria-label="Toggle Large Font"
              >
                <Type className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          <div className="flex items-center gap-1.5">
            {onSwitchToStaffView && (
              <button
                type="button"
                onClick={onSwitchToStaffView}
                className="flex-1 min-h-[36px] px-2.5 rounded-xl bg-white dark:bg-slate-900 hover:bg-teal-50 dark:hover:bg-teal-950/30 text-teal-800 dark:text-teal-300 border border-slate-200 dark:border-slate-700 flex items-center justify-center gap-1.5 font-semibold cursor-pointer whitespace-nowrap"
              >
                <Users className="w-3.5 h-3.5 shrink-0" />
                <span>Staff View</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => void signOut(auth)}
              className={`${onSwitchToStaffView ? 'px-2.5' : 'w-full px-3'} min-h-[36px] rounded-xl text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 flex items-center justify-center gap-1.5 font-semibold cursor-pointer whitespace-nowrap`}
              title={t(lang, 'signOut')}
            >
              <LogOut className="w-3.5 h-3.5 shrink-0" />
              <span>{t(lang, 'signOut')}</span>
            </button>
          </div>
        </div>
      </aside>

      {/* Main Content Shell */}
      <div className="flex-1 min-w-0 flex flex-col">
        <header className="sticky top-0 z-30">
          <div className="no-print">
            <OfflineBanner
              isOnline={isOnline}
              pendingCount={pendingSyncs}
              isSyncing={isSyncing}
              lastError={syncError}
              lang={lang}
              onSyncNow={() => void processSyncQueue()}
              onOpenSyncModal={() => setShowSyncModal(true)}
            />
          </div>

          {/* Deep Emerald-Teal App Bar (Zero Red) */}
          <div className="no-print bg-[#0D5C4B] dark:bg-[#0A3D32] text-white">
            <div className="max-w-5xl mx-auto px-3 sm:px-5 h-14 flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5 min-w-0">
                <button
                  type="button"
                  onClick={() => setMobileMenuOpen(true)}
                  className="min-h-[38px] min-w-[38px] flex items-center justify-center rounded-xl bg-white/10 hover:bg-white/20 text-white cursor-pointer shrink-0"
                  aria-label="Open Menu"
                >
                  <Menu className="w-5 h-5" />
                </button>
                {onBackToSuperAdmin && (
                  <button
                    type="button"
                    onClick={onBackToSuperAdmin}
                    className="min-h-[34px] px-2.5 rounded-lg bg-white/15 hover:bg-white/25 border border-white/25 text-xs font-semibold inline-flex items-center gap-1 cursor-pointer shrink-0 whitespace-nowrap"
                    title={t(lang, 'allNgos')}
                  >
                    <ArrowLeft className="w-3.5 h-3.5" />
                    <span className="hidden sm:inline">{t(lang, 'allNgos')}</span>
                  </button>
                )}
                <img
                  src={org.logoUrl || '/icon.svg'}
                  alt={org.name}
                  referrerPolicy="no-referrer"
                  className="w-8 h-8 rounded-lg object-cover bg-white border border-white/40 shrink-0"
                />
                <div className="min-w-0">
                  <div className="text-sm sm:text-base font-bold truncate font-display leading-tight">
                    {org.name}
                  </div>
                  <div className="text-[11px] text-teal-100/90 truncate leading-tight">
                    {isSuperAdmin ? 'Super Admin' : 'Admin'} · {org.code}
                  </div>
                </div>
              </div>

              <div className="flex items-center gap-1.5 shrink-0">
                {pendingSyncs > 0 && (
                  <button
                    type="button"
                    onClick={() => setShowSyncModal(true)}
                    className="min-h-[34px] px-2.5 rounded-lg bg-amber-400 text-slate-950 text-xs font-bold inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
                    title="Pending Offline Syncs"
                  >
                    <Database className="w-3.5 h-3.5" />
                    <span className="font-mono tabular-nums">{pendingSyncs}</span>
                  </button>
                )}
                <div className="hidden sm:block text-slate-900">
                  <LanguageSelector lang={lang} onChangeLang={onChangeLang} compact />
                </div>
                <button
                  type="button"
                  onClick={() => setShowNotifs(!showNotifs)}
                  className="relative min-h-[36px] min-w-[36px] inline-flex items-center justify-center rounded-xl bg-white/15 hover:bg-white/25 border border-white/25 text-white cursor-pointer"
                  aria-label="Notifications"
                >
                  <Bell className="w-4 h-4" />
                  {unreadNotifCount > 0 && (
                    <span className="absolute -top-1 -right-1 min-w-[18px] h-[18px] px-1 rounded-full bg-amber-400 text-slate-950 text-[10px] font-extrabold flex items-center justify-center font-mono">
                      {unreadNotifCount}
                    </span>
                  )}
                </button>
              </div>
            </div>
          </div>

          {/* 4-Tab Segmented Bar: Main | Report | Map | Admin */}
          <LauncherTabBar
            activeTab={activeSupTopGroup}
            onSelectTab={(id) => {
              if (id === 'overview') setSection('overview');
              else if (id === 'reports') setSection('reports');
              else if (id === 'map_view') setSection('map_view');
              else if (id === 'admin_menu') setSection('admin_menu');
            }}
            tabs={[
              { id: 'overview', label: lang === 'mr' ? 'मुख्य' : 'Main' },
              { id: 'reports', label: lang === 'mr' ? 'रिपोर्ट' : 'Report' },
              { id: 'map_view', label: lang === 'mr' ? 'नकाशा' : 'Map' },
              { id: 'admin_menu', label: lang === 'mr' ? 'अॅडमिन' : 'Admin' },
            ]}
          />
        </header>

        {toast && (
          <div className="no-print fixed top-28 right-4 z-50 max-w-sm rounded-xl bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 px-4 py-3 text-xs font-medium shadow-xl">
            {toast}
          </div>
        )}

        {/* Notifications Drawer */}
        {showNotifs && (
          <div className="no-print fixed right-4 top-28 z-50 w-80 sm:w-96 max-h-[75vh] bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl shadow-2xl flex flex-col overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <span className="text-sm font-bold">{t(lang, 'notifications')}</span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => void handleMarkAllRead()}
                  className="text-xs font-semibold text-teal-700 dark:text-teal-400 cursor-pointer"
                >
                  {t(lang, 'markAllRead')}
                </button>
                <button type="button" onClick={() => setShowNotifs(false)} className="p-1 cursor-pointer">
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>
            <div className="flex-1 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800">
              {notifications.length === 0 ? (
                <div className="p-6 text-center text-xs text-slate-500">No notifications yet.</div>
              ) : (
                notifications.map((n) => (
                  <div
                    key={n.id}
                    className={`p-3.5 text-xs ${
                      !n.read ? 'bg-teal-50/50 dark:bg-teal-950/30' : ''
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 font-semibold">
                      <span className={n.type === 'sos' ? 'text-amber-700 dark:text-amber-400 flex items-center gap-1' : ''}>
                        {n.type === 'sos' && <ShieldAlert className="w-3.5 h-3.5" />}
                        {n.title}
                      </span>
                      {!n.read && (
                        <button
                          type="button"
                          onClick={() => void updateDoc(doc(db, 'notifications', n.id), { read: true })}
                          className="text-[11px] text-teal-700 dark:text-teal-400 cursor-pointer"
                        >
                          Read
                        </button>
                      )}
                    </div>
                    <p className="mt-1 text-slate-600 dark:text-slate-300">{n.message}</p>
                  </div>
                ))
              )}
            </div>
          </div>
        )}

        <main className="flex-1 px-3 sm:px-5 py-4 sm:py-5 pb-20 lg:pb-8 max-w-5xl w-full mx-auto space-y-4">
          {/* Back Navigation Bar when inside any detail module */}
          {isSupDetailView && (
            <div className="no-print flex items-center justify-between gap-3 rounded-xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 px-3.5 py-2.5 shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
              <button
                type="button"
                onClick={() => setSection(section === 'reports_detail' ? 'reports' : 'overview')}
                className="min-h-[36px] px-2.5 rounded-lg bg-teal-50 dark:bg-teal-950/50 text-teal-800 dark:text-teal-300 hover:bg-teal-100 dark:hover:bg-teal-900/60 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <ArrowLeft className="w-4 h-4" />
                <span>{section === 'reports_detail' ? (lang === 'mr' ? 'रिपोर्ट मेनू' : 'Reports Menu') : (lang === 'mr' ? 'मुख्य मेनू' : 'Main Menu')}</span>
              </button>
              <div className="text-sm font-bold text-slate-900 dark:text-slate-100 truncate">
                {section === 'reports_detail'
                  ? `${t(lang, 'reports')} (Excel / Word / PDF)`
                  : navItems.find((n) => n.id === section)?.label || org.name}
              </div>
            </div>
          )}

          {/* MAIN LAUNCHER TAB (Overview) */}
          {section === 'overview' && (
            <div className="space-y-4">
              {/* Compact Organization Quick Bar + KPI Strip */}
              <section className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 p-4 shadow-[0_1px_2px_rgba(15,23,42,0.04)] space-y-3.5">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-3 min-w-0">
                    <img
                      src={org.logoUrl || '/icon.svg'}
                      alt={org.name}
                      referrerPolicy="no-referrer"
                      className="w-11 h-11 rounded-xl object-cover bg-white border border-slate-200 dark:border-slate-700 shrink-0"
                    />
                    <div className="min-w-0">
                      <h1 className="text-base sm:text-lg font-bold tracking-tight truncate">{org.name}</h1>
                      <button
                        type="button"
                        onClick={() => {
                          navigator.clipboard?.writeText(org.code);
                          showToastMsg(`Copied invite code ${org.code}`);
                        }}
                        className="inline-flex items-center gap-1 text-[11px] font-mono text-teal-700 dark:text-teal-400 hover:underline cursor-pointer"
                      >
                        <span>Code: {org.code}</span>
                        <Copy className="w-3 h-3" />
                      </button>
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => setShowAssignTaskModal(true)}
                      className="min-h-[36px] px-3 rounded-xl border border-teal-200 dark:border-teal-800 bg-teal-50/70 dark:bg-teal-950/40 text-teal-800 dark:text-teal-300 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>{t(lang, 'assignTask')}</span>
                    </button>
                    <button
                      type="button"
                      onClick={openAddStaffModal}
                      className="min-h-[36px] px-3.5 rounded-xl bg-[#0F766E] hover:bg-[#0D5C4B] text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                    >
                      <UserPlus className="w-3.5 h-3.5" />
                      <span>{t(lang, 'addStaff')}</span>
                    </button>
                  </div>
                </div>

                {/* Compact 4-Stat Strip */}
                <div className="grid grid-cols-4 gap-2 pt-2 border-t border-slate-100 dark:border-slate-800 text-center">
                  <button type="button" onClick={() => setSection('team')} className="rounded-xl py-1.5 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer">
                    <div className="text-base sm:text-lg font-bold font-mono tabular-nums text-teal-700 dark:text-teal-400">
                      {presentTodayCount}/{team.length}
                    </div>
                    <div className="text-[10px] sm:text-[11px] text-slate-500 truncate">{t(lang, 'presentToday')}</div>
                  </button>
                  <button type="button" onClick={() => setSection('tasks')} className="rounded-xl py-1.5 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer">
                    <div className="text-base sm:text-lg font-bold font-mono tabular-nums text-slate-900 dark:text-white">
                      {pendingTasksCount}
                    </div>
                    <div className="text-[10px] sm:text-[11px] text-slate-500 truncate">{t(lang, 'pendingTasks')}</div>
                  </button>
                  <button type="button" onClick={() => setSection('travel')} className="rounded-xl py-1.5 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer">
                    <div className="text-base sm:text-lg font-bold font-mono tabular-nums text-blue-700 dark:text-blue-400">
                      {pendingTravelsCount + pendingLeavesCount}
                    </div>
                    <div className="text-[10px] sm:text-[11px] text-slate-500 truncate">Approvals</div>
                  </button>
                  <button type="button" onClick={() => setSection('projects')} className="rounded-xl py-1.5 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer">
                    <div className="text-base sm:text-lg font-bold font-mono tabular-nums text-slate-900 dark:text-white">
                      {projects.length}
                    </div>
                    <div className="text-[10px] sm:text-[11px] text-slate-500 truncate">Projects</div>
                  </button>
                </div>
              </section>

              {/* Primary 3-Col Mobile / 4-Col Desktop Icon-Grid Launcher */}
              <IconLauncherGrid items={supMainTiles} columnsClass="grid-cols-3 sm:grid-cols-4" />
            </div>
          )}

          {/* REPORT LAUNCHER TAB (Screenshot-2 Style: "Report For" Staff Dropdown + Clean Report Icon Grid) */}
          {section === 'reports' && (
            <div className="space-y-4">
              <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 px-4 py-3 flex flex-wrap items-center justify-between gap-3 shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
                <div className="flex flex-wrap items-center gap-2.5 flex-1 min-w-[220px]">
                  <label className="text-xs sm:text-sm font-bold text-teal-700 dark:text-teal-400 whitespace-nowrap">
                    {lang === 'mr' ? 'रिपोर्ट निवडा' : 'Report For'}
                  </label>
                  <select
                    value={selectedReportStaffId}
                    onChange={(e) => setSelectedReportStaffId(e.target.value)}
                    className="flex-1 max-w-xs min-h-[38px] rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-1.5 text-xs sm:text-sm font-semibold text-slate-800 dark:text-slate-100"
                  >
                    <option value="all">{t(lang, 'allStaff')} (All Staff Summary)</option>
                    {team.map((m) => (
                      <option key={m.uid} value={m.uid}>
                        {m.name} ({m.designation || 'Staff'})
                      </option>
                    ))}
                  </select>
                </div>
                <button
                  type="button"
                  onClick={() => openSupReport('all')}
                  className="min-h-[36px] px-3.5 rounded-lg bg-[#0F766E] hover:bg-[#0D5C4B] text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Excel / Word / PDF</span>
                </button>
              </div>
              <IconLauncherGrid items={supReportTiles} columnsClass="grid-cols-3 sm:grid-cols-4" />
            </div>
          )}

          {/* ADMIN LAUNCHER TAB */}
          {section === 'admin_menu' && (
            <IconLauncherGrid items={supAdminTiles} columnsClass="grid-cols-3 sm:grid-cols-4" />
          )}

          {/* DEDICATED MAP TAB (Screenshot-3 Style: Emerald Header + Numbered Route Pins 1..N + Live Staff List) */}
          {section === 'map_view' && (
            <>
              <section className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 overflow-hidden shadow-[0_1px_3px_rgba(15,23,42,0.05)]">
                <div className="bg-[#0D5C4B] dark:bg-[#0A3D32] text-white px-4 py-3 flex flex-wrap items-center justify-between gap-3">
                  <div className="min-w-0">
                    <h2 className="text-sm sm:text-base font-bold truncate">
                      {selectedTrailUserName} ({routeTrailPoints.length > 0 ? `${routeTrailPoints.length} Route Pins` : `${staffMapMarkers.length} Live Pins`})
                    </h2>
                    <p className="text-[11px] text-teal-100 font-mono">
                      {new Date().toLocaleDateString()} · {org.name}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <select
                      value={selectedTrailUser}
                      onChange={(e) => setSelectedTrailUser(e.target.value)}
                      className="min-h-[34px] rounded-lg border border-white/25 bg-white/15 text-white px-2.5 py-1 text-xs font-semibold [&>option]:text-slate-900"
                    >
                      <option value="">All Staff Live Pins</option>
                      {team.map((m) => (
                        <option key={m.uid} value={m.uid}>
                          {m.name} (Route Trail)
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      onClick={() => void handleRefreshAdminGps()}
                      disabled={adminGpsBusy}
                      className="min-h-[34px] px-3 rounded-lg bg-white text-[#0D5C4B] hover:bg-teal-50 font-bold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                      title="Locate where you logged in from"
                    >
                      <RefreshCw className={`w-3.5 h-3.5 ${adminGpsBusy ? 'animate-spin' : ''}`} />
                      <span>My GPS</span>
                    </button>
                  </div>
                </div>
                <div className="p-2 sm:p-3">
                  <OfflineMap
                    center={
                      mapFocusCenter
                        ? mapFocusCenter
                        : adminGps
                        ? [adminGps.lat, adminGps.lng]
                        : org.geofences?.[0]
                        ? [org.geofences[0].lat, org.geofences[0].lng]
                        : undefined
                    }
                    focusPoint={mapFocusCenter}
                    autoTrackPoint={!selectedTrailUser && adminGps ? [adminGps.lat, adminGps.lng] : null}
                    markers={staffMapMarkers}
                    geofences={org.geofences}
                    routePoints={routeTrailPoints}
                    heightClass="h-[460px] sm:h-[540px]"
                    lang={lang}
                  />
                </div>
              </section>

              {/* Live Login & Current Field Locations Summary */}
              <section className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="min-w-0">
                    <h2 className="text-sm font-bold flex items-center gap-1.5">
                      <MapPin className="w-4 h-4 text-emerald-600 shrink-0" />
                      <span>Current Login &amp; Live Staff Locations</span>
                    </h2>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 break-words">
                      {adminGps ? (
                        <>
                          {adminPlaceName && (
                            <span className="font-semibold text-emerald-700 dark:text-emerald-400 mr-1.5">
                              {adminPlaceName} ·
                            </span>
                          )}
                          <span className="font-mono">
                            {formatCoords(adminGps.lat, adminGps.lng)} (±{adminGps.accuracy}m)
                          </span>
                        </>
                      ) : adminGeoPerm === 'denied' ? (
                        'Location permission is blocked. Allow Location in browser settings and click My Current GPS.'
                      ) : (
                        adminGpsError || 'Acquiring your current coordinates...'
                      )}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    {adminGps && (
                      <a
                        href={getGoogleMapsUrl(adminGps.lat, adminGps.lng)}
                        target="_blank"
                        rel="noreferrer"
                        className="min-h-[34px] px-2.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-semibold inline-flex items-center gap-1 hover:bg-slate-50 dark:hover:bg-slate-800"
                      >
                        <ExternalLink className="w-3.5 h-3.5 text-emerald-600" />
                        <span>{t(lang, 'openInMaps')}</span>
                      </a>
                    )}
                    <button
                      type="button"
                      onClick={() => setShowSyncModal(true)}
                      className="min-h-[34px] px-3 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800"
                    >
                      <Database className="w-3.5 h-3.5 text-emerald-600" />
                      <span>Offline Sync{pendingSyncs > 0 ? ` (${pendingSyncs})` : ''}</span>
                    </button>
                  </div>
                </div>

                {staffMapMarkers.length === 0 ? (
                  <div className="text-xs text-slate-500 py-2">
                    No active location pins yet. Pins appear automatically as soon as staff or admins log in with GPS enabled.
                  </div>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                    {staffMapMarkers.map((m) => (
                      <div
                        key={m.userId}
                        className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 p-3 flex items-start justify-between gap-2 text-xs"
                      >
                        <div className="min-w-0">
                          <div className="font-semibold text-slate-900 dark:text-slate-100 truncate">{m.name}</div>
                          <div className="font-mono text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                            {formatCoords(m.lat, m.lng)}
                          </div>
                          <div className="text-[11px] text-emerald-700 dark:text-emerald-400 mt-0.5">
                            {m.lastUpdateLabel}
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            setMapFocusCenter([m.lat, m.lng]);
                            if (m.userId !== profile.uid) {
                              setSelectedTrailUser(m.userId);
                            }
                          }}
                          className="shrink-0 px-2.5 py-1 rounded-lg bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-[11px] font-semibold cursor-pointer hover:bg-slate-100 dark:hover:bg-slate-800"
                        >
                          Focus
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </section>

              {/* Recent Attendance Feed */}
              <section className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden">
                <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
                  <h2 className="text-sm font-bold">Recent Field Check-Ins & Check-Outs</h2>
                  <span className="text-xs font-mono text-slate-400">{attendance.length} records</span>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-50 dark:bg-slate-800/60 text-slate-500 dark:text-slate-400">
                      <tr>
                        <th className="py-2.5 px-4 font-semibold">Staff</th>
                        <th className="py-2.5 px-4 font-semibold">Action</th>
                        <th className="py-2.5 px-4 font-semibold">Location / Site</th>
                        <th className="py-2.5 px-4 font-semibold">Method</th>
                        <th className="py-2.5 px-4 font-semibold text-right">Time</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                      {attendance.slice(0, 10).map((a) => (
                        <tr key={a.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                          <td className="py-2.5 px-4 font-medium">{a.userName}</td>
                          <td className="py-2.5 px-4">
                            <span
                              className={
                                a.type === 'check_in'
                                  ? 'text-emerald-700 dark:text-emerald-400 font-semibold'
                                  : 'text-slate-600 dark:text-slate-300 font-semibold'
                              }
                            >
                              {a.type === 'check_in' ? 'Check In' : 'Check Out'}
                            </span>
                          </td>
                          <td className="py-2.5 px-4 text-slate-500 truncate max-w-[260px]">
                            {a.address || `${a.lat}, ${a.lng}`}
                          </td>
                          <td className="py-2.5 px-4 font-mono uppercase">{a.method}</td>
                          <td className="py-2.5 px-4 text-right font-mono tabular-nums">
                            {a.clientTimeIso
                              ? new Date(a.clientTimeIso).toLocaleString([], {
                                  month: 'short',
                                  day: '2-digit',
                                  hour: '2-digit',
                                  minute: '2-digit',
                                })
                              : 'Synced'}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>
            </>
          )}

          {/* TEAM & STAFF ROSTER WITH INDIVIDUAL PER-DAY SALARY */}
          {section === 'team' && (
            <section className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="text-base font-bold">{t(lang, 'teamStaff')} — {org.name}</h2>
                  <p className="text-xs text-slate-500">
                    Add staff via Google Sign-In pre-registration (leave password blank) or Email/Password, and set each member&apos;s per-day salary.
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      const joinUrl = `${getPublicAppOrigin()}/?ngo=${encodeURIComponent(org.code)}`;
                      const shareText = `${org.name} — SEVA FIELD Staff 1-Tap Login:\n${joinUrl}\n(Open link in Chrome/browser -> Click "Continue with Google" using your Gmail)`;
                      navigator.clipboard?.writeText(shareText);
                      showToastMsg(`Copied 1-Tap Staff Join Link for ${org.code}!`);
                    }}
                    className="min-h-[40px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3.5 py-2 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800"
                  >
                    <Copy className="w-3.5 h-3.5" />
                    <span>Copy 1-Tap Staff Link</span>
                  </button>
                  {isAdminRole && (
                    <button
                      type="button"
                      onClick={() =>
                        setAppQrModal({
                          title: `${org.name} — Staff Join & App QR`,
                          ngoCode: org.code,
                          subtitle: 'Scan on ANY phone camera to open SEVA FIELD with this NGO ready.',
                        })
                      }
                      className="min-h-[40px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3.5 py-2 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800"
                    >
                      <QrCode className="w-3.5 h-3.5" />
                      <span>Staff Join QR</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={openAddStaffModal}
                    className="min-h-[40px] rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white px-4 py-2 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <UserPlus className="w-4 h-4" />
                    <span>{t(lang, 'addStaff')}</span>
                  </button>
                </div>
              </div>

              <div className="rounded-xl border border-emerald-200 dark:border-emerald-900/60 bg-emerald-50/70 dark:bg-emerald-950/20 px-4 py-3 text-xs text-emerald-950 dark:text-emerald-100 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <strong>1-Tap Staff Access:</strong> Share the <strong>1-Tap Staff Link</strong> or <strong>Staff Join QR</strong>. When staff open it and tap <strong>Continue with Google</strong>, they join <strong>{org.name}</strong> automatically without typing any code or password.
                </div>
                <button
                  type="button"
                  onClick={() => {
                    navigator.clipboard?.writeText(org.code);
                    showToastMsg(`Copied Invite Code ${org.code}`);
                  }}
                  className="font-mono font-bold px-2.5 py-1 rounded-lg bg-white dark:bg-slate-900 border border-emerald-300 dark:border-emerald-800 inline-flex items-center gap-1 cursor-pointer shrink-0"
                >
                  <span>{org.code}</span>
                  <Copy className="w-3 h-3" />
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4">
                  <div className="text-xs text-slate-500">Total Members</div>
                  <div className="mt-1 text-xl font-bold font-mono">{team.length}</div>
                </div>
                <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4">
                  <div className="text-xs text-slate-500">Custom Per-Day Salaries</div>
                  <div className="mt-1 text-xl font-bold font-mono">
                    {team.filter((m) => typeof m.dailyRate === 'number' && m.dailyRate !== org.dailyRate).length}
                  </div>
                </div>
                <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4">
                  <div className="text-xs text-slate-500">NGO Default Daily Rate</div>
                  <div className="mt-1 text-xl font-bold font-mono">INR {org.dailyRate}</div>
                </div>
              </div>

              <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden">
                {team.length === 0 ? (
                  <div className="p-10 text-center space-y-3">
                    <Users className="w-8 h-8 mx-auto text-emerald-700 dark:text-emerald-400" />
                    <div className="text-sm font-semibold">No Staff Added Yet</div>
                    <p className="text-xs text-slate-500 max-w-md mx-auto">
                      Click &ldquo;{t(lang, 'addStaff')}&rdquo; to create login credentials and set a custom per-day salary for each staff member.
                    </p>
                    <button
                      type="button"
                      onClick={openAddStaffModal}
                      className="min-h-[38px] rounded-xl bg-emerald-700 text-white px-4 text-xs font-semibold cursor-pointer"
                    >
                      {t(lang, 'addStaff')}
                    </button>
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="bg-slate-50 dark:bg-slate-800/60 text-slate-500">
                        <tr>
                          <th className="py-3 px-4 font-semibold">Staff Name</th>
                          <th className="py-3 px-4 font-semibold">Role &amp; Designation</th>
                          <th className="py-3 px-4 font-semibold">Shift</th>
                          <th className="py-3 px-4 font-semibold text-right">{t(lang, 'staffDailyRate')}</th>
                          <th className="py-3 px-4 font-semibold text-right">Actions</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                        {team.map((m) => {
                          const effRate = typeof m.dailyRate === 'number' ? m.dailyRate : org.dailyRate;
                          const isCustom = typeof m.dailyRate === 'number' && m.dailyRate !== org.dailyRate;
                          return (
                            <tr key={m.uid} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                              <td className="py-3 px-4">
                                <div className="flex items-center gap-2.5">
                                  <img
                                    src={m.photoUrl || '/src/assets/images/staff_avatar_default_1794831034957.jpg'}
                                    alt={m.name}
                                    referrerPolicy="no-referrer"
                                    className="w-9 h-9 rounded-xl object-cover border border-slate-200 dark:border-slate-700 shrink-0"
                                  />
                                  <div className="min-w-0">
                                    <div className="font-semibold text-slate-900 dark:text-slate-100">{m.name}</div>
                                    <div className="text-[11px] font-mono text-slate-400">ID: {m.uid.slice(0, 10)}</div>
                                  </div>
                                </div>
                              </td>
                              <td className="py-3 px-4">
                                <div className="font-medium">{m.designation || m.role}</div>
                                <div
                                  className={`mt-0.5 inline-block text-[10px] font-semibold px-2 py-0.5 rounded-md ${
                                    m.role === 'staff'
                                      ? 'bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300'
                                      : 'bg-amber-50 dark:bg-amber-950/50 text-amber-800 dark:text-amber-300'
                                  }`}
                                >
                                  {m.role === 'staff' ? 'User App (Field Staff)' : 'Admin Dashboard (Coordinator)'}
                                </div>
                              </td>
                              <td className="py-3 px-4 font-mono text-slate-600 dark:text-slate-300">
                                {m.shiftLabel || '09:00 – 18:00'}
                              </td>
                              <td className="py-3 px-4 text-right font-mono tabular-nums">
                                <div className="font-bold text-slate-900 dark:text-slate-100">
                                  INR {effRate.toLocaleString('en-IN')}
                                </div>
                                <div className="text-[10px] text-slate-400">
                                  {isCustom ? 'Custom Staff Rate' : 'NGO Default'}
                                </div>
                              </td>
                              <td className="py-3 px-4 text-right">
                                <div className="inline-flex flex-wrap items-center justify-end gap-1.5">
                                  {m.role === 'supervisor' && m.uid !== profile.uid && (
                                    <button
                                      type="button"
                                      onClick={() => {
                                        const nextSupervisor =
                                          team.find((x) => x.role === 'supervisor' && x.uid !== m.uid)?.uid ||
                                          profile.uid;
                                        void updateDoc(doc(db, 'users', m.uid), {
                                          role: 'staff',
                                          reportingTo: m.reportingTo === m.uid ? nextSupervisor : m.reportingTo,
                                          updatedAt: serverTimestamp(),
                                        }).then(() => {
                                          showToastMsg(`${m.name} switched to Field Staff (User App) interface.`);
                                        });
                                      }}
                                      className="min-h-[30px] px-2.5 rounded-lg bg-emerald-700 text-white font-semibold cursor-pointer"
                                    >
                                      Set as User App
                                    </button>
                                  )}
                                  <button
                                    type="button"
                                    onClick={() => setIdCardStaff(m)}
                                    className="min-h-[30px] px-2.5 rounded-lg border border-emerald-300 dark:border-emerald-800 text-emerald-800 dark:text-emerald-300 font-semibold inline-flex items-center gap-1 hover:bg-emerald-50 dark:hover:bg-emerald-950/40 cursor-pointer"
                                    title="View Digital ID Card & Upload Photo"
                                  >
                                    <CreditCard className="w-3 h-3" />
                                    <span>ID Card</span>
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => openEditStaffModal(m)}
                                    className="min-h-[30px] px-2.5 rounded-lg border border-slate-300 dark:border-slate-700 font-semibold inline-flex items-center gap-1 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                                  >
                                    <Edit3 className="w-3 h-3" />
                                    <span>Edit</span>
                                  </button>
                                  {m.uid !== profile.uid && (
                                    <button
                                      type="button"
                                      onClick={() => void handleRevokeStaffSession(m)}
                                      className="min-h-[30px] px-2.5 rounded-lg border border-amber-300 dark:border-amber-800 text-amber-800 dark:text-amber-300 font-semibold cursor-pointer"
                                    >
                                      Revoke
                                    </button>
                                  )}
                                  {m.uid !== profile.uid && m.role !== 'admin' && (
                                    <button
                                      type="button"
                                      onClick={() => setRemovingStaff(m)}
                                      className="min-h-[30px] px-2.5 rounded-lg border border-rose-300 dark:border-rose-800 text-rose-700 dark:text-rose-300 font-semibold inline-flex items-center gap-1 hover:bg-rose-50 dark:hover:bg-rose-950/40 cursor-pointer"
                                      title="Remove Staff Member"
                                    >
                                      <Trash2 className="w-3 h-3" />
                                      <span>Remove</span>
                                    </button>
                                  )}
                                </div>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>

              {pendingInvites.length > 0 && (
                <div className="rounded-xl bg-amber-50/70 dark:bg-amber-950/20 border border-amber-200 dark:border-amber-900/60 p-4 space-y-2.5">
                  <div className="text-xs font-bold text-amber-900 dark:text-amber-200">
                    Pre-Registered Staff (Waiting for Google Sign-In)
                  </div>
                  <div className="divide-y divide-amber-200/70 dark:divide-amber-900/50 text-xs">
                    {pendingInvites.map((inv) => (
                      <div key={inv.id} className="py-2 flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <span className="font-semibold text-slate-900 dark:text-slate-100">{inv.name}</span>{' '}
                          <span className="font-mono text-slate-500">({inv.email})</span>
                          <div className="text-[11px] text-slate-500">
                            {inv.designation || inv.role} · INR {inv.dailyRate}/day
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => void deleteDoc(doc(db, 'staffInvites', inv.id))}
                          className="rounded-lg border border-rose-300 dark:border-rose-800 px-2.5 py-1 text-rose-700 dark:text-rose-300 font-semibold cursor-pointer"
                        >
                          Remove
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </section>
          )}

          {/* TASKS BOARD */}
          {section === 'tasks' && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-1 p-1 bg-slate-200/60 dark:bg-slate-800 rounded-xl">
                  <button
                    type="button"
                    onClick={() => setTaskViewMode('list')}
                    className={`px-3 py-1.5 text-xs font-semibold rounded-lg cursor-pointer ${
                      taskViewMode === 'list' ? 'bg-white dark:bg-slate-900 shadow-sm' : 'text-slate-500'
                    }`}
                  >
                    List View
                  </button>
                  <button
                    type="button"
                    onClick={() => setTaskViewMode('kanban')}
                    className={`px-3 py-1.5 text-xs font-semibold rounded-lg cursor-pointer ${
                      taskViewMode === 'kanban' ? 'bg-white dark:bg-slate-900 shadow-sm' : 'text-slate-500'
                    }`}
                  >
                    Kanban View
                  </button>
                </div>

                <button
                  type="button"
                  onClick={() => setShowAssignTaskModal(true)}
                  className="min-h-[40px] rounded-xl bg-[#0F2922] text-white px-4 py-2 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Plus className="w-4 h-4" />
                  <span>{t(lang, 'assignTask')}</span>
                </button>
              </div>

              {taskViewMode === 'kanban' ? (
                <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                  {(['pending', 'in_progress', 'completed'] as const).map((colStatus) => {
                    const colTasks = tasks.filter((tk) => tk.status === colStatus);
                    return (
                      <div
                        key={colStatus}
                        className="rounded-xl bg-slate-100/70 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-3.5 space-y-3"
                      >
                        <div className="flex items-center justify-between text-xs font-bold uppercase text-slate-600 dark:text-slate-300">
                          <span>{colStatus.replace('_', ' ')}</span>
                          <span className="font-mono">{colTasks.length}</span>
                        </div>
                        {colTasks.map((tk) => (
                          <div
                            key={tk.id}
                            className="rounded-xl bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 p-3.5 space-y-2"
                          >
                            <div className="flex items-center justify-between text-[11px] text-slate-500">
                              <span className="uppercase font-mono font-semibold text-amber-600">{tk.priority}</span>
                              <span className="font-mono">{tk.dueDate}</span>
                            </div>
                            <div className="text-sm font-bold">{tk.title}</div>
                            <div className="text-xs text-slate-500">
                              Assigned:{' '}
                              {tk.assignedTo
                                .map((uid) => team.find((m) => m.uid === uid)?.name || uid.slice(0, 6))
                                .join(', ')}
                            </div>
                            <button
                              type="button"
                              onClick={() => setExpandedTaskId(expandedTaskId === tk.id ? null : tk.id)}
                              className="text-xs font-semibold text-emerald-700 dark:text-emerald-400 cursor-pointer"
                            >
                              {expandedTaskId === tk.id ? 'Hide Discussion' : 'Open Discussion'}
                            </button>
                            {expandedTaskId === tk.id && (
                              <CommentThread
                                collectionPath={`tasks/${tk.id}/comments`}
                                orgId={org.id}
                                currentUser={profile}
                                participants={[tk.assignedBy, ...tk.assignedTo]}
                                lang={lang}
                              />
                            )}
                          </div>
                        ))}
                      </div>
                    );
                  })}
                </div>
              ) : (
                <div className="space-y-3">
                  {tasks.map((tk) => (
                    <div
                      key={tk.id}
                      className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <div className="text-xs text-slate-500">
                            <span className="font-mono uppercase text-amber-600 font-semibold">{tk.priority}</span> · Due{' '}
                            <span className="font-mono">{tk.dueDate}</span> · Status:{' '}
                            <strong className="text-slate-900 dark:text-slate-100">{tk.status.replace('_', ' ')}</strong>
                          </div>
                          <h3 className="text-base font-bold mt-0.5">{tk.title}</h3>
                          <p className="text-xs text-slate-600 dark:text-slate-300 mt-1">{tk.description}</p>
                        </div>
                        <div className="text-xs text-right text-slate-500">
                          <div>
                            {tk.assignedTo
                              .map((uid) => team.find((m) => m.uid === uid)?.name || uid.slice(0, 6))
                              .join(', ')}
                          </div>
                          <button
                            type="button"
                            onClick={() => setExpandedTaskId(expandedTaskId === tk.id ? null : tk.id)}
                            className="mt-1 text-emerald-700 dark:text-emerald-400 font-semibold cursor-pointer"
                          >
                            {expandedTaskId === tk.id ? 'Hide Comments' : 'Comments & Photos'}
                          </button>
                        </div>
                      </div>
                      {expandedTaskId === tk.id && (
                        <div className="mt-3">
                          {tk.photoUrls?.length > 0 && (
                            <div className="flex gap-2 mb-2">
                              {tk.photoUrls.map((url, idx) => (
                                <a key={idx} href={url} target="_blank" rel="noreferrer">
                                  <img src={url} alt="Task photo" className="w-20 h-20 object-cover rounded-lg border" />
                                </a>
                              ))}
                            </div>
                          )}
                          <CommentThread
                            collectionPath={`tasks/${tk.id}/comments`}
                            orgId={org.id}
                            currentUser={profile}
                            participants={[tk.assignedBy, ...tk.assignedTo]}
                            lang={lang}
                          />
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* ACTIVITIES FEED */}
          {section === 'activities' && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {activities.length === 0 ? (
                <div className="col-span-full rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-8 text-center text-sm text-slate-500">
                  No field activities logged yet.
                </div>
              ) : (
                activities.map((act) => (
                  <div
                    key={act.id}
                    className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 space-y-2.5"
                  >
                    <div className="flex items-center justify-between text-xs text-slate-500">
                      <span className="font-semibold text-slate-900 dark:text-slate-100">{act.userName}</span>
                      <span className="font-mono">
                        {act.status.replace('_', ' ')} · {act.progress}%
                      </span>
                    </div>
                    <h3 className="text-base font-bold">{act.title}</h3>
                    {act.description && (
                      <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">{act.description}</p>
                    )}
                    {act.photoUrls && act.photoUrls.length > 0 && (
                      <div className="grid grid-cols-3 gap-2 pt-1">
                        {act.photoUrls.map((url, idx) => (
                          <a key={idx} href={url} target="_blank" rel="noreferrer">
                            <img
                              src={url}
                              alt={act.title}
                              className="w-full h-24 object-cover rounded-lg border border-slate-200 dark:border-slate-700"
                            />
                          </a>
                        ))}
                      </div>
                    )}
                  </div>
                ))
              )}
            </div>
          )}

          {/* LEAVES APPROVAL */}
          {section === 'leaves' && (
            <div className="space-y-4">
              {leaves.length === 0 ? (
                <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-8 text-center text-sm text-slate-500">
                  No leave applications found.
                </div>
              ) : (
                leaves.map((lv) => (
                  <div
                    key={lv.id}
                    className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-4">
                      <div>
                        <div className="text-xs text-slate-500">
                          <strong className="text-slate-900 dark:text-slate-100">{lv.userName}</strong> ·{' '}
                          <span className="uppercase font-mono">{lv.type}</span> ·{' '}
                          <span className="font-mono">
                            {lv.fromDate} → {lv.toDate} ({lv.daysCount}d)
                          </span>
                        </div>
                        <p className="mt-1.5 text-sm">{lv.reason}</p>
                      </div>

                      {lv.status === 'pending' ? (
                        <div className="flex items-center gap-2 shrink-0">
                          <button
                            type="button"
                            onClick={() => void handleLeaveDecision(lv, 'approved')}
                            className="min-h-[38px] rounded-xl bg-emerald-700 text-white px-3.5 text-xs font-semibold inline-flex items-center gap-1 cursor-pointer"
                          >
                            <Check className="w-3.5 h-3.5" />
                            <span>{t(lang, 'approve')}</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleLeaveDecision(lv, 'rejected')}
                            className="min-h-[38px] rounded-xl border border-rose-300 text-rose-700 dark:text-rose-400 px-3.5 text-xs font-semibold cursor-pointer"
                          >
                            {t(lang, 'reject')}
                          </button>
                        </div>
                      ) : (
                        <span
                          className={`text-xs font-bold uppercase ${
                            lv.status === 'approved' ? 'text-emerald-700 dark:text-emerald-400' : 'text-rose-600'
                          }`}
                        >
                          {lv.status}
                        </span>
                      )}
                    </div>

                    <CommentThread
                      collectionPath={`leaves/${lv.id}/comments`}
                      orgId={org.id}
                      currentUser={profile}
                      participants={[lv.userId, profile.uid]}
                      lang={lang}
                    />
                  </div>
                ))
              )}
            </div>
          )}

          {/* PAYMENT SHEET (ATTENDANCE-BASED) */}
          {section === 'payroll' && (
            <section className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="text-base font-bold">{t(lang, 'payroll')} — {org.name}</h2>
                  <p className="text-xs text-slate-500">
                    Default NGO Rate: <span className="font-mono font-semibold">INR {org.dailyRate}</span> · Grace:{' '}
                    <span className="font-mono">{org.lateGraceMinutes || 15} mins</span> (Per-staff salaries applied where set)
                  </p>
                </div>
                <div className="no-print flex flex-wrap items-center gap-2">
                  <input
                    type="month"
                    value={payrollMonth}
                    onChange={(e) => setPayrollMonth(e.target.value)}
                    className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-1.5 text-xs font-mono"
                  />
                  <button
                    type="button"
                    onClick={() => void handleExportPayroll('excel')}
                    className="min-h-[36px] rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white px-3 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>Excel</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleExportPayroll('word')}
                    className="min-h-[36px] rounded-lg bg-blue-700 hover:bg-blue-800 text-white px-3 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>Word</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleExportPayroll('pdf')}
                    className="min-h-[36px] rounded-lg bg-[#0F2922] hover:bg-emerald-950 text-white px-3 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>PDF</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleExportPayroll('csv')}
                    className="min-h-[36px] rounded-lg border border-slate-300 dark:border-slate-700 px-3 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>CSV</span>
                  </button>
                </div>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 dark:bg-slate-800/60 text-slate-500">
                    <tr>
                      <th className="py-2.5 px-3 font-semibold">Staff</th>
                      <th className="py-2.5 px-3 font-semibold text-right">Present</th>
                      <th className="py-2.5 px-3 font-semibold text-right">Leave (Paid)</th>
                      <th className="py-2.5 px-3 font-semibold text-right">Absent</th>
                      <th className="py-2.5 px-3 font-semibold text-right">Per-Day Rate (INR)</th>
                      <th className="py-2.5 px-3 font-semibold text-right">Payable (INR)</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {payrollRows.map((row) => {
                      const memberObj = team.find((m) => m.uid === row.uid);
                      return (
                        <tr key={row.uid}>
                          <td className="py-2.5 px-3">
                            <div className="font-semibold">{row.name}</div>
                            <div className="text-[11px] text-slate-500">{row.designation}</div>
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono tabular-nums">{row.presentDays}</td>
                          <td className="py-2.5 px-3 text-right font-mono tabular-nums">{row.approvedLeaveDays}</td>
                          <td className="py-2.5 px-3 text-right font-mono tabular-nums">{row.absentDays}</td>
                          <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                            <span>{row.dailyRate}</span>
                            {row.hasCustomRate && (
                              <span className="ml-1 text-[10px] text-emerald-700 dark:text-emerald-400 font-sans font-semibold">
                                (Custom)
                              </span>
                            )}
                            {memberObj && (
                              <button
                                type="button"
                                onClick={() => openEditStaffModal(memberObj)}
                                className="no-print ml-1.5 text-[10px] underline text-slate-500 hover:text-slate-900 dark:hover:text-slate-100 cursor-pointer"
                              >
                                Edit
                              </button>
                            )}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono tabular-nums font-bold">
                            {row.totalPayable.toLocaleString('en-IN')}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </section>
          )}

          {/* VEHICLE LOGBOOK */}
          {section === 'vehicles' && (
            <section className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <h2 className="text-base font-bold">{t(lang, 'vehicleLogbook')}</h2>
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <select
                    value={vehFilterUser}
                    onChange={(e) => setVehFilterUser(e.target.value)}
                    className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5"
                  >
                    <option value="all">All Staff</option>
                    {team.map((m) => (
                      <option key={m.uid} value={m.uid}>
                        {m.name}
                      </option>
                    ))}
                  </select>
                  <input
                    type="date"
                    value={vehFrom}
                    onChange={(e) => setVehFrom(e.target.value)}
                    className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5 font-mono"
                  />
                  <input
                    type="date"
                    value={vehTo}
                    onChange={(e) => setVehTo(e.target.value)}
                    className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5 font-mono"
                  />
                </div>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 dark:bg-slate-800/60 text-slate-500">
                    <tr>
                      <th className="py-2.5 px-3 font-semibold">Date</th>
                      <th className="py-2.5 px-3 font-semibold">Staff</th>
                      <th className="py-2.5 px-3 font-semibold">Vehicle</th>
                      <th className="py-2.5 px-3 font-semibold">Purpose</th>
                      <th className="py-2.5 px-3 font-semibold text-right">Distance</th>
                      <th className="py-2.5 px-3 font-semibold text-right">Fuel (INR)</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {filteredVehicleLogs.map((v) => (
                      <tr key={v.id}>
                        <td className="py-2.5 px-3 font-mono">{v.date}</td>
                        <td className="py-2.5 px-3 font-medium">{v.userName}</td>
                        <td className="py-2.5 px-3 font-mono">{v.vehicleNo}</td>
                        <td className="py-2.5 px-3">{v.purpose}</td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                          {v.endOdo - v.startOdo} km
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums">{v.fuelCost}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          )}

          {/* ORGANIZATION, GEOFENCES, TEAM & AUDIT LOG */}
          {section === 'settings' && (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
              {/* Payroll Policy & Org Invite */}
              <section className="lg:col-span-5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 space-y-4">
                <h2 className="text-base font-bold">Organization Policy & Rates</h2>
                <div className="rounded-xl bg-slate-50 dark:bg-slate-800/60 p-3 text-xs flex items-center justify-between">
                  <span>Staff Invite Code:</span>
                  <span className="font-mono font-bold text-sm">{org.code}</span>
                </div>
                <form onSubmit={(e) => void handleSaveOrgRates(e)} className="space-y-3 text-xs">
                  <div>
                    <label className="block font-medium mb-1">Daily Wage Rate (INR)</label>
                    <input
                      type="number"
                      value={editDailyRate}
                      onChange={(e) => setEditDailyRate(e.target.value)}
                      className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 font-mono"
                    />
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block font-medium mb-1">Overtime Rate/hr</label>
                      <input
                        type="number"
                        value={editOvertimeRate}
                        onChange={(e) => setEditOvertimeRate(e.target.value)}
                        className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 font-mono"
                      />
                    </div>
                    <div>
                      <label className="block font-medium mb-1">Late Grace (mins)</label>
                      <input
                        type="number"
                        value={editGraceMins}
                        onChange={(e) => setEditGraceMins(e.target.value)}
                        className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 font-mono"
                      />
                    </div>
                  </div>
                  <button
                    type="submit"
                    className="w-full min-h-[40px] rounded-xl bg-[#0F2922] text-white font-semibold cursor-pointer"
                  >
                    {t(lang, 'save')}
                  </button>
                </form>
              </section>

              {/* Geo-fenced Sites & QR Codes */}
              <section className="lg:col-span-7 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 space-y-4">
                <h2 className="text-base font-bold flex items-center gap-2">
                  <MapPin className="w-4 h-4 text-emerald-600" />
                  <span>Geo-fenced Sites & QR Check-In Points</span>
                </h2>
                <form onSubmit={(e) => void handleAddGeofence(e)} className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
                  <input
                    type="text"
                    required
                    placeholder="Site Name"
                    value={siteName}
                    onChange={(e) => setSiteName(e.target.value)}
                    className="col-span-2 sm:col-span-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-2"
                  />
                  <input
                    type="number"
                    step="any"
                    required
                    placeholder="Lat"
                    value={siteLat}
                    onChange={(e) => setSiteLat(e.target.value)}
                    className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-2 font-mono"
                  />
                  <input
                    type="number"
                    step="any"
                    required
                    placeholder="Lng"
                    value={siteLng}
                    onChange={(e) => setSiteLng(e.target.value)}
                    className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-2 font-mono"
                  />
                  <input
                    type="number"
                    min={50}
                    required
                    placeholder="Radius (m)"
                    value={siteRadius}
                    onChange={(e) => setSiteRadius(e.target.value)}
                    className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-2 font-mono"
                  />
                  <div className="col-span-2 sm:col-span-4 flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        void getCurrentPositionPromise(8000, 30)
                          .then((fix) => {
                            setSiteLat(String(fix.lat));
                            setSiteLng(String(fix.lng));
                            showToastMsg(`Captured current GPS (${fix.lat}, ${fix.lng}, ±${fix.accuracy}m)`);
                          })
                          .catch((err) => {
                            showToastMsg(err instanceof Error ? err.message : 'Unable to read GPS.');
                          });
                      }}
                      className="min-h-[38px] px-3.5 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800"
                    >
                      <LocateFixed className="w-3.5 h-3.5 text-emerald-600" />
                      <span>Use My GPS</span>
                    </button>
                    <button
                      type="submit"
                      className="flex-1 min-h-[38px] rounded-xl bg-emerald-700 text-white font-semibold cursor-pointer"
                    >
                      Add Geo-Fence Site
                    </button>
                  </div>
                </form>

                <div className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
                  {(org.geofences || []).map((site) => (
                    <div key={site.id} className="py-2.5 flex items-center justify-between gap-3">
                      <div>
                        <div className="font-semibold">{site.name}</div>
                        <div className="text-slate-500 font-mono">
                          {site.lat}, {site.lng} · {site.radiusMeters}m · QR: {site.qrSecret || site.id}
                        </div>
                      </div>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => void handleShowSiteQr(site)}
                          className="p-1.5 rounded-lg border border-slate-300 dark:border-slate-700 cursor-pointer"
                          title="Show Site QR"
                        >
                          <QrCode className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleRemoveGeofence(site.id)}
                          className="p-1.5 rounded-lg text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 cursor-pointer"
                          title="Delete Site"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </section>

              {/* Team Management & Session Revocation */}
              <section className="lg:col-span-6 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <h2 className="text-base font-bold flex items-center gap-2">
                    <Users className="w-4 h-4" />
                    <span>Field Team &amp; Salaries</span>
                  </h2>
                  <button
                    type="button"
                    onClick={openAddStaffModal}
                    className="min-h-[32px] px-3 rounded-lg bg-emerald-700 text-white text-xs font-semibold inline-flex items-center gap-1 cursor-pointer"
                  >
                    <UserPlus className="w-3.5 h-3.5" />
                    <span>{t(lang, 'addStaff')}</span>
                  </button>
                </div>
                <div className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
                  {team.map((m) => (
                    <div key={m.uid} className="py-2.5 flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2.5 min-w-0">
                        <img
                          src={m.photoUrl || '/src/assets/images/staff_avatar_default_1794831034957.jpg'}
                          alt={m.name}
                          referrerPolicy="no-referrer"
                          className="w-8 h-8 rounded-lg object-cover border border-slate-200 dark:border-slate-700 shrink-0"
                        />
                        <div className="min-w-0">
                          <div className="font-semibold truncate">{m.name}</div>
                          <div className="text-slate-500 truncate">
                            {m.designation || m.role} · INR {typeof m.dailyRate === 'number' ? m.dailyRate : org.dailyRate}/day · v{m.sessionVersion}
                          </div>
                        </div>
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => setIdCardStaff(m)}
                          className="rounded-lg border border-emerald-300 dark:border-emerald-800 px-2.5 py-1 text-emerald-800 dark:text-emerald-300 font-semibold inline-flex items-center gap-1 cursor-pointer"
                        >
                          <CreditCard className="w-3 h-3" />
                          <span>ID Card</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => openEditStaffModal(m)}
                          className="rounded-lg border border-slate-300 dark:border-slate-700 px-2.5 py-1 font-semibold cursor-pointer"
                        >
                          Edit
                        </button>
                        {m.uid !== profile.uid && (
                          <button
                            type="button"
                            onClick={() => void handleRevokeStaffSession(m)}
                            className="rounded-lg border border-amber-300 dark:border-amber-800 px-2.5 py-1 text-amber-800 dark:text-amber-300 font-semibold cursor-pointer"
                          >
                            Revoke
                          </button>
                        )}
                        {m.uid !== profile.uid && m.role !== 'admin' && (
                          <button
                            type="button"
                            onClick={() => setRemovingStaff(m)}
                            className="rounded-lg border border-rose-300 dark:border-rose-800 px-2.5 py-1 text-rose-700 dark:text-rose-300 font-semibold inline-flex items-center gap-1 cursor-pointer hover:bg-rose-50 dark:hover:bg-rose-950/40"
                          >
                            <Trash2 className="w-3 h-3" />
                            <span>Remove</span>
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </section>

              {/* Audit Log */}
              <section className="lg:col-span-6 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 space-y-3">
                <h2 className="text-base font-bold flex items-center gap-2">
                  <History className="w-4 h-4" />
                  <span>{t(lang, 'auditLog')}</span>
                </h2>
                <div className="max-h-72 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800 text-xs">
                  {auditLogs.map((log) => (
                    <div key={log.id} className="py-2">
                      <div className="flex items-center justify-between text-[11px] text-slate-400 font-mono">
                        <span>{log.action}</span>
                        <span>{log.actorName}</span>
                      </div>
                      <div className="text-slate-700 dark:text-slate-200 mt-0.5">{log.summary}</div>
                    </div>
                  ))}
                </div>
              </section>
            </div>
          )}

          {/* COMPONENT-WISE & DURATION-WISE REPORTS DETAIL SECTION */}
          {section === 'reports_detail' && (
            <ReportExportPanel
              mode="admin"
              lang={lang}
              org={org}
              currentUser={profile}
              staffList={team}
              attendance={attendance}
              activities={activities}
              tasks={tasks}
              leaves={leaves}
              vehicles={vehicleLogs}
              locations={pings}
              initialComponent={selectedReportComp}
              initialStaffId={selectedReportStaffId}
              onDownloaded={showToastMsg}
              onOpenDriveBackup={isAdminRole ? () => setSection('google_drive') : undefined}
            />
          )}

          {/* TRAVEL APPROVAL, TRAVEL LOG, VEHICLE LOG & TRANSPORT FACILITY MODULE */}
          {section === 'travel' && (
            <TravelManagementModule
              org={org}
              profile={profile}
              team={team}
              lang={lang}
              isSupervisorView={true}
              travelRequests={travelRequests}
              vehicleLogs={vehicleLogs}
              transportBookings={transportBookings}
              masterData={orgMasterData}
              onSaveMasterData={handleSaveMasterData}
              onToast={showToastMsg}
            />
          )}

          {/* 5-STEP ACTIVITY WORKFLOW & REPORT MODULE */}
          {section === 'workflow' && (
            <ActivityWorkflowModule
              org={org}
              profile={profile}
              team={team}
              lang={lang}
              isSupervisorView={true}
              projects={projects}
              workflowActivities={workflowActivities}
              masterData={orgMasterData}
              onToast={showToastMsg}
            />
          )}

          {/* PROJECT-WISE ACTIVITY DESIGN & MASTER DATA ADMIN PANEL */}
          {section === 'projects' && (
            <ProjectDesignAdminPanel
              org={org}
              profile={profile}
              team={team}
              lang={lang}
              projects={projects}
              workflowActivities={workflowActivities}
              masterData={orgMasterData}
              onSaveMasterData={handleSaveMasterData}
              onToast={showToastMsg}
            />
          )}

          {/* ADMIN GOOGLE DRIVE BACKUP & SAVE MODULE */}
          {section === 'google_drive' && isAdminRole && (
            <GoogleDriveBackupPanel
              org={org}
              profile={profile}
              lang={lang}
              staffList={team}
              attendance={attendance}
              activities={activities}
              tasks={tasks}
              leaves={leaves}
              vehicles={vehicleLogs}
              locations={pings}
              travelRequests={travelRequests}
              transportBookings={transportBookings}
              projects={projects}
              workflowActivities={workflowActivities}
              auditLogs={auditLogs}
              onToast={showToastMsg}
            />
          )}
        </main>

        {/* Mobile Bottom Quick Bar */}
        <nav className="no-print lg:hidden fixed bottom-0 left-0 right-0 z-30 bg-white/95 dark:bg-slate-900/95 backdrop-blur-md border-t border-slate-200 dark:border-slate-800 grid grid-cols-4 h-15 pb-safe shadow-[0_-4px_20px_rgba(15,23,42,0.06)]">
          {[
            { id: 'overview' as SupSection, label: lang === 'mr' ? 'मुख्य' : 'Main', icon: LayoutDashboard },
            { id: 'reports' as SupSection, label: lang === 'mr' ? 'रिपोर्ट' : 'Report', icon: FileSpreadsheet },
            { id: 'map_view' as SupSection, label: lang === 'mr' ? 'नकाशा' : 'Map', icon: MapIcon },
            { id: 'admin_menu' as SupSection, label: lang === 'mr' ? 'अॅडमिन' : 'Admin', icon: Building2 },
          ].map((item) => {
            const Icon = item.icon;
            const active = activeSupTopGroup === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setSection(item.id)}
                className={`relative flex flex-col items-center justify-center min-h-[44px] cursor-pointer transition-colors ${
                  active ? 'text-[#0F766E] dark:text-teal-400 font-semibold' : 'text-slate-500 dark:text-slate-400'
                }`}
              >
                {active && <span className="absolute top-0 w-7 h-0.5 rounded-full bg-[#0F766E]" />}
                <Icon className="w-5 h-5" />
                <span className="text-[10px] mt-0.5 truncate max-w-[64px]">{item.label}</span>
              </button>
            );
          })}
        </nav>
      </div>

      {/* Assign Task Modal */}
      {showAssignTaskModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-sm p-4">
          <form
            onSubmit={(e) => void handleAssignTask(e)}
            className="w-full max-w-md rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 space-y-3.5"
          >
            <h3 className="text-base font-bold">{t(lang, 'assignTask')}</h3>
            <input
              type="text"
              required
              placeholder="Task title"
              value={tTitle}
              onChange={(e) => setTTitle(e.target.value)}
              className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
            />
            <textarea
              rows={2}
              placeholder="Instructions & checklist"
              value={tDesc}
              onChange={(e) => setTDesc(e.target.value)}
              className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
            />
            <div className="grid grid-cols-2 gap-3 text-xs">
              <div>
                <label className="block mb-1 font-medium">{t(lang, 'dueDate')}</label>
                <input
                  type="date"
                  value={tDueDate}
                  onChange={(e) => setTDueDate(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 font-mono"
                />
              </div>
              <div>
                <label className="block mb-1 font-medium">{t(lang, 'priority')}</label>
                <select
                  value={tPriority}
                  onChange={(e) => setTPriority(e.target.value as 'low' | 'medium' | 'high' | 'urgent')}
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                >
                  <option value="low">Low</option>
                  <option value="medium">Medium</option>
                  <option value="high">High</option>
                  <option value="urgent">Urgent</option>
                </select>
              </div>
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Assign to Staff</label>
              <div className="max-h-32 overflow-y-auto border border-slate-200 dark:border-slate-800 rounded-xl p-2 space-y-1 text-xs">
                {team.map((m) => (
                  <label key={m.uid} className="flex items-center gap-2 py-1 px-1.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={tAssignees.includes(m.uid)}
                      onChange={(e) => {
                        setTAssignees((prev) =>
                          e.target.checked ? [...prev, m.uid] : prev.filter((id) => id !== m.uid)
                        );
                      }}
                    />
                    <span>{m.name}</span>
                  </label>
                ))}
              </div>
            </div>
            <div className="flex gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowAssignTaskModal(false)}
                className="flex-1 min-h-[42px] rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-semibold cursor-pointer"
              >
                {t(lang, 'cancel')}
              </button>
              <button
                type="submit"
                className="flex-1 min-h-[42px] rounded-xl bg-emerald-700 text-white text-xs font-semibold cursor-pointer"
              >
                Assign Task
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Add Staff Modal (Provision Email/Password + Per-Day Salary) */}
      {showAddStaffModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 backdrop-blur-sm p-4 overflow-y-auto">
          <form
            onSubmit={(e) => void handleCreateStaff(e)}
            className="w-full max-w-lg rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 space-y-3.5 my-8"
          >
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <KeyRound className="w-4 h-4 text-emerald-600" />
                <h3 className="text-base font-bold">{t(lang, 'addStaff')} — {org.name}</h3>
              </div>
              <button
                type="button"
                onClick={() => setShowAddStaffModal(false)}
                className="p-1.5 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {staffFormError && (
              <div className="rounded-xl border border-rose-200 dark:border-rose-900 bg-rose-50 dark:bg-rose-950/60 p-3 text-xs text-rose-800 dark:text-rose-200 space-y-2">
                <div>{staffFormError}</div>
                {staffFormError.includes('Email/Password sign-in is disabled') && (
                  <a
                    href={FIREBASE_AUTH_PROVIDERS_URL}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1.5 rounded-lg bg-rose-700 hover:bg-rose-800 text-white px-3 py-1.5 font-semibold"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                    <span>Enable Email/Password in Firebase Console</span>
                  </a>
                )}
              </div>
            )}

            {/* Staff Photo Upload (Admin) */}
            <div className="flex items-center gap-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 p-3">
              <img
                src={staffPhotoPreview || '/src/assets/images/staff_avatar_default_1794831034957.jpg'}
                alt="Staff photo preview"
                className="w-14 h-14 rounded-xl object-cover border border-emerald-600/40 bg-white shrink-0"
              />
              <div className="min-w-0 flex-1 space-y-1.5">
                <div className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                  Staff ID Card Photo (Optional)
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <label className="inline-flex items-center gap-1.5 rounded-lg bg-[#0F2922] hover:bg-emerald-800 text-white px-3 py-1.5 text-[11px] font-semibold cursor-pointer">
                    <Upload className="w-3.5 h-3.5" />
                    <span>{staffPhotoFile ? 'Change Photo' : 'Upload Photo'}</span>
                    <input
                      type="file"
                      accept="image/*"
                      onChange={(e) => {
                        handlePhotoFileSelection(
                          e.target.files?.[0],
                          setStaffPhotoFile,
                          setStaffPhotoPreview
                        );
                        e.target.value = '';
                      }}
                      className="hidden"
                    />
                  </label>
                  {staffPhotoPreview && (
                    <button
                      type="button"
                      onClick={() => {
                        setStaffPhotoFile(null);
                        setStaffPhotoPreview('');
                      }}
                      className="rounded-lg border border-slate-300 dark:border-slate-700 px-2.5 py-1 text-[11px] font-semibold text-slate-600 dark:text-slate-300 cursor-pointer"
                    >
                      Clear
                    </button>
                  )}
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <div>
                <label className="block font-medium mb-1">{t(lang, 'fullName')}</label>
                <input
                  type="text"
                  required
                  placeholder="e.g. Sunita Jadhav"
                  value={staffName}
                  onChange={(e) => setStaffName(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block font-medium mb-1">{t(lang, 'staffDailyRate')}</label>
                <input
                  type="number"
                  min={0}
                  required
                  value={staffDailyRate}
                  onChange={(e) => setStaffDailyRate(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm font-mono font-bold"
                />
              </div>
              <div>
                <label className="block font-medium mb-1">
                  {staffAllowGoogleOnly ? 'Gmail / Email Address' : 'Login ID (Mobile No., Staff ID, or Email)'}
                </label>
                <input
                  type={staffAllowGoogleOnly ? 'email' : 'text'}
                  required
                  placeholder={staffAllowGoogleOnly ? 'staff@gmail.com' : 'e.g. 9876543210 or sunita01'}
                  value={staffEmail}
                  onChange={(e) => setStaffEmail(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
                />
              </div>
              {!staffAllowGoogleOnly && (
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="block font-medium">Admin Password (Required)</label>
                    <button
                      type="button"
                      onClick={() => {
                        setStaffPassword(generateEasyStaffPassword());
                        setShowStaffPassword(true);
                      }}
                      className="text-[11px] font-semibold text-emerald-700 dark:text-emerald-400 hover:underline cursor-pointer"
                    >
                      Auto-Generate
                    </button>
                  </div>
                  <div className="relative">
                    <input
                      type={showStaffPassword ? 'text' : 'password'}
                      required
                      minLength={6}
                      placeholder="Min 6 chars (e.g. seva2025)"
                      value={staffPassword}
                      onChange={(e) => setStaffPassword(e.target.value)}
                      className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 pl-3 pr-9 py-2 text-sm font-mono"
                    />
                    <button
                      type="button"
                      onClick={() => setShowStaffPassword((p) => !p)}
                      aria-label={showStaffPassword ? 'Hide password' : 'Show password'}
                      className="absolute right-2 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
                    >
                      {showStaffPassword ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                    </button>
                  </div>
                </div>
              )}
              <div>
                <label className="block font-medium mb-1">Role (App Interface)</label>
                <select
                  value={staffRole}
                  onChange={(e) => setStaffRole(e.target.value as 'staff' | 'supervisor')}
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
                >
                  <option value="staff">Field Staff (User / Check-In App)</option>
                  <option value="supervisor">NGO Coordinator (Admin Dashboard)</option>
                </select>
              </div>
              <div>
                <label className="block font-medium mb-1">{t(lang, 'designation')}</label>
                <input
                  type="text"
                  placeholder="e.g. Community Mobilizer"
                  value={staffDesignation}
                  onChange={(e) => setStaffDesignation(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block font-medium mb-1">{t(lang, 'phone')}</label>
                <input
                  type="tel"
                  placeholder="+91 ..."
                  value={staffPhone}
                  onChange={(e) => setStaffPhone(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm font-mono"
                />
              </div>
              <div>
                <label className="block font-medium mb-1">Shift Timing</label>
                <input
                  type="text"
                  value={staffShift}
                  onChange={(e) => setStaffShift(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm font-mono"
                />
              </div>
            </div>

            {!staffAllowGoogleOnly ? (
              <div className="rounded-lg bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900 px-3 py-2 text-[11px] text-emerald-900 dark:text-emerald-200">
                Staff will open the app directly with <strong>{staffEmail.trim() || 'this Login ID'}</strong> and the exact password you set above (no Gmail password or email verification needed).
              </div>
            ) : (
              <p className="text-[11px] text-amber-700 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/40 rounded-lg px-3 py-2">
                Google Sign-In Invite: <strong>{staffEmail.trim() || 'this staff member'}</strong> must sign in via <strong>Continue with Google</strong> using their Gmail password.
              </p>
            )}

            <label className="flex items-center gap-2 text-[11px] text-slate-500 dark:text-slate-400 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={staffAllowGoogleOnly}
                onChange={(e) => {
                  setStaffAllowGoogleOnly(e.target.checked);
                  if (e.target.checked) setStaffPassword('');
                }}
                className="rounded border-slate-300"
              />
              <span>Or use Google Sign-In invite instead (requires staff to know their Gmail password)</span>
            </label>

            <div className="flex gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowAddStaffModal(false)}
                className="flex-1 min-h-[42px] rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-semibold cursor-pointer"
              >
                {t(lang, 'cancel')}
              </button>
              <button
                type="submit"
                disabled={staffSaving}
                className="flex-1 min-h-[42px] rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold cursor-pointer disabled:opacity-60"
              >
                {staffSaving ? 'Creating Account...' : t(lang, 'addStaff')}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Created Staff Credentials Copy Modal */}
      {createdCredentials && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 backdrop-blur-sm p-4">
          <div className="w-full max-w-md rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold flex items-center gap-2 text-emerald-700 dark:text-emerald-400">
                <CheckCircle2 className="w-5 h-5" />
                <span>Staff Login Ready</span>
              </h3>
              <button
                type="button"
                onClick={() => setCreatedCredentials(null)}
                className="p-1.5 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-xs text-slate-600 dark:text-slate-300">
              Share these exact details with <strong>{createdCredentials.name}</strong> ({createdCredentials.role}). They can open the app immediately using this password — no email password needed:
            </p>
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 p-3.5 space-y-2 text-xs font-mono">
              <div className="flex justify-between gap-2">
                <span className="text-slate-500">Login ID:</span>
                <span className="font-bold select-all">{createdCredentials.loginId}</span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-slate-500">Password:</span>
                <span className="font-bold text-emerald-700 dark:text-emerald-400 select-all">
                  {createdCredentials.password}
                </span>
              </div>
            </div>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => {
                  const msg = `SEVA FIELD Login (${org.name})\nName: ${createdCredentials.name}\nApp Link: ${getPublicAppOrigin()}\nLogin ID: ${createdCredentials.loginId}\nPassword: ${createdCredentials.password}`;
                  void navigator.clipboard.writeText(msg);
                  showToastMsg('Copied login details to clipboard!');
                }}
                className="flex-1 min-h-[42px] rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <Copy className="w-3.5 h-3.5" />
                <span>Copy Login Details</span>
              </button>
              <button
                type="button"
                onClick={() => setCreatedCredentials(null)}
                className="min-h-[42px] px-4 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-semibold cursor-pointer"
              >
                Done
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Edit Staff Salary & Full Details Modal */}
      {editingStaff && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 backdrop-blur-sm p-4 overflow-y-auto">
          <form
            onSubmit={(e) => void handleUpdateStaff(e)}
            className="w-full max-w-lg rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 space-y-3.5 my-8"
          >
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-base font-bold truncate">Edit Staff Details — {editingStaff.name}</h3>
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() => setIdCardStaff(editingStaff)}
                  className="min-h-[30px] px-2.5 rounded-lg border border-emerald-300 dark:border-emerald-800 text-emerald-800 dark:text-emerald-300 text-xs font-semibold inline-flex items-center gap-1 cursor-pointer hover:bg-emerald-50 dark:hover:bg-emerald-950/40"
                >
                  <CreditCard className="w-3.5 h-3.5" />
                  <span>ID Card</span>
                </button>
                <button
                  type="button"
                  onClick={() => setEditingStaff(null)}
                  className="p-1.5 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            {/* Admin Staff Photo Upload / Change */}
            <div className="flex items-center gap-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 p-3">
              <img
                src={
                  editStaffPhotoRemoved
                    ? '/src/assets/images/staff_avatar_default_1794831034957.jpg'
                    : editStaffPhotoPreview || '/src/assets/images/staff_avatar_default_1794831034957.jpg'
                }
                alt={editingStaff.name}
                referrerPolicy="no-referrer"
                className="w-14 h-14 rounded-xl object-cover border border-emerald-600/40 bg-white shrink-0"
              />
              <div className="min-w-0 flex-1 space-y-1.5">
                <div className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                  Staff Photo (Digital ID Card)
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <label className="inline-flex items-center gap-1.5 rounded-lg bg-[#0F2922] hover:bg-emerald-800 text-white px-3 py-1.5 text-[11px] font-semibold cursor-pointer">
                    <Upload className="w-3.5 h-3.5" />
                    <span>{editStaffPhotoPreview && !editStaffPhotoRemoved ? 'Change Photo' : 'Upload Photo'}</span>
                    <input
                      type="file"
                      accept="image/*"
                      onChange={(e) => {
                        setEditStaffPhotoRemoved(false);
                        handlePhotoFileSelection(
                          e.target.files?.[0],
                          setEditStaffPhotoFile,
                          setEditStaffPhotoPreview
                        );
                        e.target.value = '';
                      }}
                      className="hidden"
                    />
                  </label>
                  {(editStaffPhotoPreview || editingStaff.photoUrl) && !editStaffPhotoRemoved && (
                    <button
                      type="button"
                      onClick={() => {
                        setEditStaffPhotoFile(null);
                        setEditStaffPhotoPreview('');
                        setEditStaffPhotoRemoved(true);
                      }}
                      className="rounded-lg border border-rose-300 dark:border-rose-800 px-2.5 py-1 text-[11px] font-semibold text-rose-700 dark:text-rose-300 cursor-pointer"
                    >
                      Remove Photo
                    </button>
                  )}
                </div>
              </div>
            </div>

            <div className="space-y-3 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium mb-1">{t(lang, 'fullName')}</label>
                  <input
                    type="text"
                    required
                    value={editStaffName}
                    onChange={(e) => setEditStaffName(e.target.value)}
                    className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block font-medium mb-1">{t(lang, 'staffDailyRate')}</label>
                  <input
                    type="number"
                    min={0}
                    required
                    value={editStaffRate}
                    onChange={(e) => setEditStaffRate(e.target.value)}
                    className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm font-mono font-bold"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium mb-1">Login ID / Email</label>
                  <div className="flex gap-1.5">
                    <input
                      type="text"
                      placeholder="staff@ngo.org or Mobile ID"
                      value={formatStaffLoginDisplay(editStaffEmail)}
                      onChange={(e) => setEditStaffEmail(e.target.value)}
                      className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
                    />
                    {editStaffEmail.trim() && (
                      <button
                        type="button"
                        onClick={() => {
                          void navigator.clipboard.writeText(formatStaffLoginDisplay(editStaffEmail));
                          showToastMsg('Copied Login ID.');
                        }}
                        className="px-2.5 rounded-xl border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                        title="Copy Login ID"
                      >
                        <Copy className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>
                <div>
                  <label className="block font-medium mb-1">{t(lang, 'phone')}</label>
                  <input
                    type="tel"
                    placeholder="+91 ..."
                    value={editStaffPhone}
                    onChange={(e) => setEditStaffPhone(e.target.value)}
                    className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm font-mono"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium mb-1">Role (App Interface)</label>
                  <select
                    value={editStaffRole}
                    disabled={editingStaff.role === 'admin'}
                    onChange={(e) => setEditStaffRole(e.target.value as 'staff' | 'supervisor')}
                    className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm disabled:opacity-60"
                  >
                    <option value="staff">Field Staff (User / Check-In App)</option>
                    <option value="supervisor">NGO Coordinator (Admin Dashboard)</option>
                  </select>
                </div>
                <div>
                  <label className="block font-medium mb-1">{t(lang, 'designation')}</label>
                  <input
                    type="text"
                    value={editStaffDesignation}
                    onChange={(e) => setEditStaffDesignation(e.target.value)}
                    className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium mb-1">Shift Timing</label>
                  <input
                    type="text"
                    value={editStaffShift}
                    onChange={(e) => setEditStaffShift(e.target.value)}
                    className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm font-mono"
                  />
                </div>
                <div>
                  <label className="block font-medium mb-1">Address / Base Location</label>
                  <input
                    type="text"
                    placeholder="Village / Taluka / City"
                    value={editStaffAddress}
                    onChange={(e) => setEditStaffAddress(e.target.value)}
                    className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
                  />
                </div>
              </div>

              {editStaffEmail.trim().includes('@') && !editStaffEmail.trim().toLowerCase().endsWith(`@${STAFF_SYNTHETIC_DOMAIN}`) && (
                <div className="pt-1">
                  <button
                    type="button"
                    disabled={editStaffPwBusy}
                    onClick={() => void handleSendStaffPasswordReset()}
                    className="w-full min-h-[38px] rounded-xl border border-slate-300 dark:border-slate-700 px-3 text-xs font-semibold inline-flex items-center justify-center gap-2 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer disabled:opacity-60"
                  >
                    <Mail className="w-3.5 h-3.5 text-emerald-600" />
                    <span>
                      {editStaffPwBusy ? 'Sending Reset Link...' : `Send Password Reset Link (${editStaffEmail.trim()})`}
                    </span>
                  </button>
                </div>
              )}
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                If this staff member forgot their password or does not know their email password, click <strong>Remove</strong> below and re-add them in <strong>Add Staff</strong> with a new Mobile/Staff ID &amp; Admin Password.
              </p>
            </div>

            <div className="flex flex-wrap gap-2 pt-2">
              {editingStaff.uid !== profile.uid && editingStaff.role !== 'admin' && (
                <button
                  type="button"
                  onClick={() => {
                    const target = editingStaff;
                    setEditingStaff(null);
                    setRemovingStaff(target);
                  }}
                  className="min-h-[42px] px-3.5 rounded-xl border border-rose-300 dark:border-rose-800 text-rose-700 dark:text-rose-300 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer hover:bg-rose-50 dark:hover:bg-rose-950/40"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Remove</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => setEditingStaff(null)}
                className="flex-1 min-h-[42px] rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-semibold cursor-pointer"
              >
                {t(lang, 'cancel')}
              </button>
              <button
                type="submit"
                disabled={editStaffBusy}
                className="flex-1 min-h-[42px] rounded-xl bg-[#0F2922] text-white text-xs font-semibold cursor-pointer disabled:opacity-60"
              >
                {editStaffBusy ? 'Saving...' : t(lang, 'save')}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Remove Staff Confirmation Modal */}
      {removingStaff && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 backdrop-blur-sm p-4">
          <div className="w-full max-w-md rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 space-y-4">
            <div className="flex items-start gap-3">
              <div className="p-2.5 rounded-xl bg-rose-100 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300 shrink-0">
                <Trash2 className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-base font-bold">Remove Staff Member?</h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 leading-relaxed">
                  Are you sure you want to remove <strong>{removingStaff.name}</strong> ({removingStaff.designation || removingStaff.role}) from{' '}
                  <strong>{org.name}</strong>? Their profile, login access, and leave balance for this organization will be deleted.
                </p>
              </div>
            </div>
            <div className="flex gap-2 pt-1">
              <button
                type="button"
                disabled={removingBusy}
                onClick={() => setRemovingStaff(null)}
                className="flex-1 min-h-[42px] rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-semibold cursor-pointer"
              >
                {t(lang, 'cancel')}
              </button>
              <button
                type="button"
                disabled={removingBusy}
                onClick={() => void handleConfirmRemoveStaff()}
                className="flex-1 min-h-[42px] rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold cursor-pointer disabled:opacity-60"
              >
                {removingBusy ? 'Removing...' : 'Remove Staff'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Site / Staff Join QR Preview Modal */}
      {qrPreview && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-sm p-4">
          <div className="w-full max-w-sm rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 text-center space-y-3">
            <h3 className="text-base font-bold">{qrPreview.name}</h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Scan with phone camera or SEVA FIELD scanner to open app directly.
            </p>
            <img src={qrPreview.url} alt="QR Code" className="mx-auto rounded-xl border p-2 bg-white w-52 h-52" />
            {qrPreview.code && (
              <div className="text-xs font-mono font-bold text-emerald-700 dark:text-emerald-400">
                Code: {qrPreview.code}
              </div>
            )}
            <div className="font-mono text-[11px] font-semibold break-all text-slate-600 dark:text-slate-300 bg-slate-50 dark:bg-slate-800 rounded-lg p-2">
              {qrPreview.secret}
            </div>
            <div className="grid grid-cols-3 gap-2">
              <button
                type="button"
                onClick={() => {
                  navigator.clipboard?.writeText(qrPreview.secret);
                  showToastMsg('Copied QR link to clipboard!');
                }}
                className="min-h-[40px] rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-semibold inline-flex items-center justify-center gap-1 cursor-pointer"
              >
                <Copy className="w-3.5 h-3.5" />
                <span>Copy</span>
              </button>
              <a
                href={qrPreview.url}
                download={`${(qrPreview.code || 'seva-field-qr').replace(/[^a-zA-Z0-9_-]/g, '_')}.png`}
                className="min-h-[40px] rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-semibold inline-flex items-center justify-center gap-1 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Save PNG</span>
              </a>
              <button
                type="button"
                onClick={() => setQrPreview(null)}
                className="min-h-[40px] rounded-xl bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 text-xs font-semibold cursor-pointer"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Offline Data Sync Modal */}
      {showSyncModal && (
        <OfflineSyncModal
          isOnline={isOnline}
          isSyncing={isSyncing}
          lastError={syncError}
          lang={lang}
          onSyncComplete={showToastMsg}
          onClose={() => setShowSyncModal(false)}
        />
      )}

      {/* Cross-Device App / Site QR Modal */}
      {appQrModal && (
        <AppQrShareModal
          title={appQrModal.title}
          ngoCode={appQrModal.ngoCode}
          siteCode={appQrModal.siteCode}
          subtitle={appQrModal.subtitle}
          onClose={() => setAppQrModal(null)}
        />
      )}

      {/* Play Store & APK Download Guide Modal (Admin Only) */}
      {isAdminRole && showAppGuide && (
        <AppPublishGuideModal
          lang={lang}
          onClose={() => setShowAppGuide(false)}
          onOpenQrShare={() =>
            setAppQrModal({
              title: `${org.name} — ${t(lang, 'openAppQr')}`,
              ngoCode: org.code,
            })
          }
        />
      )}

      {/* Admin Staff Digital ID Card Modal (with Photo Upload) */}
      {idCardStaff && (
        <StaffIdCardModal
          profile={idCardStaff}
          org={org}
          lang={lang}
          photoUploading={idCardPhotoBusy}
          onUploadPhoto={(file) => void handleDirectIdCardPhotoUpload(idCardStaff, file)}
          onClose={() => setIdCardStaff(null)}
        />
      )}
    </div>
  );
};
