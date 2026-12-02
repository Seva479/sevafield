import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  collection,
  doc,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import { signOut } from 'firebase/auth';
import {
  AlertTriangle,
  ArrowLeft,
  Bell,
  Briefcase,
  Camera,
  Car,
  CheckCircle2,
  ClipboardList,
  Clock,
  Database,
  Download,
  ExternalLink,
  FileSpreadsheet,
  FileText,
  GitBranch,
  History,
  IdCard,
  Layers,
  LogOut,
  Map as MapIcon,
  MapPin,
  Menu,
  Moon,
  Navigation,
  Plane,
  QrCode,
  RefreshCw,
  ShieldAlert,
  Sun,
  Type,
  Upload,
  Wallet,
  Calendar,
  ChevronRight,
  X,
} from 'lucide-react';
import { auth, db, requestPushToken } from '../lib/firebase';
import {
  ActivityLog,
  AttendanceRecord,
  Language,
  LeaveBalance,
  LeaveRequest,
  LocationPing,
  Organization,
  OrgMasterData,
  ProjectRecord,
  TaskItem,
  TransportBooking,
  TravelRequest,
  UserProfile,
  VehicleLog,
  WorkflowActivityRecord,
} from '../types';
import { t } from '../lib/i18n';
import { ReportComponent } from '../lib/reports';
import { resolveOrgMasterData } from '../lib/travelWorkflowDefaults';
import {
  buildApproxAddress,
  checkGeoPermission,
  evaluateGeofences,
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
import { watermarkPhoto } from '../lib/watermark';
import {
  dispatchOfflineCapableAction,
  generateDocId,
  processSyncQueue,
  subscribeSyncStatus,
} from '../lib/syncEngine';
import { getCachedRecord, setCachedRecord } from '../lib/offlineDb';
import { useOnlineStatus } from '../hooks/useOnlineStatus';
import { OfflineBanner } from './OfflineBanner';
import { OfflineMap, RoutePoint } from './OfflineMap';
import { CommentThread } from './CommentThread';
import { StaffIdCardModal } from './StaffIdCardModal';
import { QrScannerModal } from './QrScannerModal';
import { LanguageSelector } from './LanguageSelector';
import { OfflineSyncModal } from './OfflineSyncModal';
import { ReportExportPanel } from './ReportExportPanel';
import { TravelManagementModule } from './TravelManagementModule';
import { ActivityWorkflowModule } from './ActivityWorkflowModule';
import { IconLauncherGrid, LauncherTabBar, LauncherTileItem } from './IconLauncherGrid';

type StaffTab =
  | 'home'
  | 'reports'
  | 'reports_detail'
  | 'map'
  | 'more'
  | 'tasks'
  | 'activities'
  | 'workflow'
  | 'travel'
  | 'leaves'
  | 'attendance_history';

interface StaffAppProps {
  profile: UserProfile;
  org: Organization;
  lang: Language;
  onChangeLang: (lang: Language) => void;
  darkMode: boolean;
  onToggleDark: () => void;
  largeFont: boolean;
  onToggleLargeFont: () => void;
  pendingSiteQr?: string;
  onClearPendingSiteQr?: () => void;
  onBackToAdminDashboard?: () => void;
}

export const StaffApp: React.FC<StaffAppProps> = ({
  profile,
  org,
  lang,
  onChangeLang,
  darkMode,
  onToggleDark,
  largeFont,
  onToggleLargeFont,
  pendingSiteQr = '',
  onClearPendingSiteQr,
  onBackToAdminDashboard,
}) => {
  const isOnline = useOnlineStatus();
  const [activeTab, setActiveTab] = useState<StaffTab>('home');
  const [selectedReportComp, setSelectedReportComp] = useState<ReportComponent>('all');
  const [pendingSyncs, setPendingSyncs] = useState(0);
  const [isSyncing, setIsSyncing] = useState(false);
  const [syncError, setSyncError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  // Live collections
  const [attendance, setAttendance] = useState<AttendanceRecord[]>([]);
  const [pings, setPings] = useState<LocationPing[]>([]);
  const [activities, setActivities] = useState<ActivityLog[]>([]);
  const [tasks, setTasks] = useState<TaskItem[]>([]);
  const [leaves, setLeaves] = useState<LeaveRequest[]>([]);
  const [leaveBalance, setLeaveBalance] = useState<LeaveBalance | null>(null);
  const [vehicleLogs, setVehicleLogs] = useState<VehicleLog[]>([]);
  const [travelRequests, setTravelRequests] = useState<TravelRequest[]>([]);
  const [transportBookings, setTransportBookings] = useState<TransportBooking[]>([]);
  const [projects, setProjects] = useState<ProjectRecord[]>([]);
  const [workflowActivities, setWorkflowActivities] = useState<WorkflowActivityRecord[]>([]);
  const [orgMasterData, setOrgMasterData] = useState<OrgMasterData>(() =>
    resolveOrgMasterData(org.id, null)
  );

  // GPS & geofencing state
  const [gpsStatus, setGpsStatus] = useState<GeoFix | null>(null);
  const gpsStatusRef = useRef<GeoFix | null>(null);
  gpsStatusRef.current = gpsStatus;
  const [gpsError, setGpsError] = useState<string | null>(null);
  const [geoPermission, setGeoPermission] = useState<GeoPermissionState>('prompt');
  const [placeName, setPlaceName] = useState<string | null>(null);
  const [gpsRefreshing, setGpsRefreshing] = useState(false);
  const [attendanceBusy, setAttendanceBusy] = useState(false);
  const [nextPingSeconds, setNextPingSeconds] = useState(3600);
  const [showIdCard, setShowIdCard] = useState(false);
  const [showQrModal, setShowQrModal] = useState(false);
  const [qrInput, setQrInput] = useState('');
  const [showSyncModal, setShowSyncModal] = useState(false);
  const [mobileDrawerOpen, setMobileDrawerOpen] = useState(false);
  const lastPingSentRef = useRef<{ lat: number; lng: number; accuracy: number; at: number } | null>(null);
  const lastPlaceCoordsRef = useRef<{ lat: number; lng: number } | null>(null);
  const gpsMountAtRef = useRef<number>(Date.now());

  // Activity form
  const [actTitle, setActTitle] = useState('');
  const [actDesc, setActDesc] = useState('');
  const [actProgress, setActProgress] = useState(50);
  const [actStatus, setActStatus] = useState<'not_started' | 'in_progress' | 'completed'>('in_progress');
  const [actFiles, setActFiles] = useState<File[]>([]);
  const [actBusy, setActBusy] = useState(false);

  // Leave form
  const [leaveType, setLeaveType] = useState<'sick' | 'casual' | 'earned'>('casual');
  const [leaveFrom, setLeaveFrom] = useState(() => new Date().toISOString().slice(0, 10));
  const [leaveTo, setLeaveTo] = useState(() => new Date().toISOString().slice(0, 10));
  const [leaveReason, setLeaveReason] = useState('');
  const [leaveBusy, setLeaveBusy] = useState(false);

  // Vehicle form
  const [vehDate, setVehDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [vehNo, setVehNo] = useState('');
  const [vehStartOdo, setVehStartOdo] = useState('');
  const [vehEndOdo, setVehEndOdo] = useState('');
  const [vehPurpose, setVehPurpose] = useState('');
  const [vehFuelCost, setVehFuelCost] = useState('0');
  const [vehNextService, setVehNextService] = useState('');
  const [vehBusy, setVehBusy] = useState(false);

  // Task update drawer
  const [selectedTask, setSelectedTask] = useState<TaskItem | null>(null);
  const [taskStatus, setTaskStatus] = useState<'pending' | 'in_progress' | 'completed'>('in_progress');
  const [taskRemarks, setTaskRemarks] = useState('');
  const [taskPhotos, setTaskPhotos] = useState<File[]>([]);
  const [taskBusy, setTaskBusy] = useState(false);
  const [showSosConfirm, setShowSosConfirm] = useState(false);

  const showToastMsg = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(null), 4000);
  };

  // Subscribe to offline sync queue status and auto-drain on reconnect
  useEffect(() => {
    const unsub = subscribeSyncStatus((count, syncing, err) => {
      setPendingSyncs(count);
      setIsSyncing(syncing);
      setSyncError(err);
    });
    return unsub;
  }, []);

  const wasOnlineRef = useRef(isOnline);
  useEffect(() => {
    const cameBackOnline = !wasOnlineRef.current && isOnline;
    wasOnlineRef.current = isOnline;
    if (isOnline && (cameBackOnline || pendingSyncs > 0) && !isSyncing) {
      if (cameBackOnline) {
        void processSyncQueue();
      }
    }
  }, [isOnline, pendingSyncs, isSyncing]);

  useEffect(() => {
    if (isOnline) {
      void processSyncQueue();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [profile.uid]);

  // Load cached records immediately for offline resilience
  useEffect(() => {
    getCachedRecord<AttendanceRecord[]>(`att_${profile.uid}`).then((d) => d && setAttendance(d));
    getCachedRecord<TaskItem[]>(`tasks_${profile.uid}`).then((d) => d && setTasks(d));
    getCachedRecord<ActivityLog[]>(`act_${profile.uid}`).then((d) => d && setActivities(d));
    getCachedRecord<LeaveRequest[]>(`leaves_${profile.uid}`).then((d) => d && setLeaves(d));
    getCachedRecord<VehicleLog[]>(`veh_${profile.uid}`).then((d) => d && setVehicleLogs(d));
  }, [profile.uid]);

  // Firestore real-time subscriptions
  useEffect(() => {
    const getTsMillis = (ts: unknown, iso?: string) => {
      if (ts && typeof ts === 'object' && 'toMillis' in ts && typeof (ts as { toMillis: () => number }).toMillis === 'function') {
        return (ts as { toMillis: () => number }).toMillis();
      }
      return iso ? new Date(iso).getTime() : 0;
    };

    const qAtt = query(
      collection(db, 'attendance'),
      where('userId', '==', profile.uid),
      limit(50)
    );
    const u1 = onSnapshot(
      qAtt,
      (snap) => {
        const list = snap.docs
          .map((d) => ({ id: d.id, ...(d.data() as Omit<AttendanceRecord, 'id'>) }))
          .sort((a, b) => getTsMillis(b.timestamp, b.clientTimeIso) - getTsMillis(a.timestamp, a.clientTimeIso));
        setAttendance(list);
        void setCachedRecord(`att_${profile.uid}`, list);
      },
      (err) => console.warn('Attendance listener:', err.message)
    );

    const qPings = query(
      collection(db, 'locationPings'),
      where('userId', '==', profile.uid),
      limit(60)
    );
    const u2 = onSnapshot(
      qPings,
      (snap) => {
        const list = snap.docs
          .map((d) => ({ id: d.id, ...(d.data() as Omit<LocationPing, 'id'>) }))
          .sort((a, b) => getTsMillis(b.timestamp, b.clientTimeIso) - getTsMillis(a.timestamp, a.clientTimeIso));
        setPings(list);
      },
      (err) => console.warn('Pings listener:', err.message)
    );

    const qAct = query(
      collection(db, 'activities'),
      where('userId', '==', profile.uid),
      limit(40)
    );
    const u3 = onSnapshot(
      qAct,
      (snap) => {
        const list = snap.docs
          .map((d) => ({ id: d.id, ...(d.data() as Omit<ActivityLog, 'id'>) }))
          .sort((a, b) => getTsMillis(b.timestamp) - getTsMillis(a.timestamp));
        setActivities(list);
        void setCachedRecord(`act_${profile.uid}`, list);
      },
      (err) => console.warn('Activities listener:', err.message)
    );

    const qTasks = query(
      collection(db, 'tasks'),
      where('assignedTo', 'array-contains', profile.uid),
      limit(50)
    );
    const u4 = onSnapshot(
      qTasks,
      (snap) => {
        const list = snap.docs
          .map((d) => ({ id: d.id, ...(d.data() as Omit<TaskItem, 'id'>) }))
          .sort((a, b) => getTsMillis(b.createdAt) - getTsMillis(a.createdAt));
        setTasks(list);
        void setCachedRecord(`tasks_${profile.uid}`, list);
      },
      (err) => console.warn('Tasks listener:', err.message)
    );

    const qLeaves = query(
      collection(db, 'leaves'),
      where('userId', '==', profile.uid),
      limit(40)
    );
    const u5 = onSnapshot(
      qLeaves,
      (snap) => {
        const list = snap.docs
          .map((d) => ({ id: d.id, ...(d.data() as Omit<LeaveRequest, 'id'>) }))
          .sort((a, b) => getTsMillis(b.createdAt) - getTsMillis(a.createdAt));
        setLeaves(list);
        void setCachedRecord(`leaves_${profile.uid}`, list);
      },
      (err) => console.warn('Leaves listener:', err.message)
    );

    const u6 = onSnapshot(
      doc(db, 'leaveBalances', profile.uid),
      (snap) => {
        if (snap.exists()) {
          setLeaveBalance(snap.data() as LeaveBalance);
        }
      },
      (err) => console.warn('LeaveBalance listener:', err.message)
    );

    const qVeh = query(
      collection(db, 'vehicleLogs'),
      where('userId', '==', profile.uid),
      limit(40)
    );
    const u7 = onSnapshot(
      qVeh,
      (snap) => {
        const list = snap.docs
          .map((d) => ({ id: d.id, ...(d.data() as Omit<VehicleLog, 'id'>) }))
          .sort((a, b) => getTsMillis(b.createdAt) - getTsMillis(a.createdAt));
        setVehicleLogs(list);
        void setCachedRecord(`veh_${profile.uid}`, list);
      },
      (err) => console.warn('VehicleLogs listener:', err.message)
    );

    const qTravel = query(
      collection(db, 'travelRequests'),
      where('userId', '==', profile.uid),
      limit(80)
    );
    const u8 = onSnapshot(
      qTravel,
      (snap) => {
        setTravelRequests(
          snap.docs
            .map((d) => ({ id: d.id, ...(d.data() as Omit<TravelRequest, 'id'>) }))
            .sort((a, b) => getTsMillis(b.createdAt) - getTsMillis(a.createdAt))
        );
      },
      (err) => console.warn('TravelRequests listener:', err.message)
    );

    const qBookings = query(
      collection(db, 'transportBookings'),
      where('userId', '==', profile.uid),
      limit(80)
    );
    const u9 = onSnapshot(
      qBookings,
      (snap) => {
        setTransportBookings(
          snap.docs
            .map((d) => ({ id: d.id, ...(d.data() as Omit<TransportBooking, 'id'>) }))
            .sort((a, b) => getTsMillis(b.createdAt) - getTsMillis(a.createdAt))
        );
      },
      (err) => console.warn('TransportBookings listener:', err.message)
    );

    const qProjects = query(
      collection(db, 'projects'),
      where('assignedAgentIds', 'array-contains', profile.uid),
      limit(80)
    );
    const u10 = onSnapshot(
      qProjects,
      (snap) => {
        setProjects(
          snap.docs
            .map((d) => ({ id: d.id, ...(d.data() as Omit<ProjectRecord, 'id'>) }))
            .sort((a, b) => getTsMillis(b.createdAt) - getTsMillis(a.createdAt))
        );
      },
      (err) => console.warn('Projects listener:', err.message)
    );

    const qWorkflow = query(
      collection(db, 'workflowActivities'),
      where('agentId', '==', profile.uid),
      limit(120)
    );
    const u11 = onSnapshot(
      qWorkflow,
      (snap) => {
        setWorkflowActivities(
          snap.docs
            .map((d) => ({ id: d.id, ...(d.data() as Omit<WorkflowActivityRecord, 'id'>) }))
            .sort((a, b) => getTsMillis(b.createdAt) - getTsMillis(a.createdAt))
        );
      },
      (err) => console.warn('WorkflowActivities listener:', err.message)
    );

    const u12 = onSnapshot(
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
    };
  }, [profile.uid, org.id]);

  // Continuous Chrome/GPS geolocation watch + immediate acquisition on page load/refresh
  useEffect(() => {
    void checkGeoPermission().then(setGeoPermission);

    const applyFix = (fix: GeoFix) => {
      setGpsStatus((prev) => (shouldAcceptFix(prev, fix) ? fix : prev));
      setGpsError(null);
      setGeoPermission('granted');
    };

    const unsub = subscribeLivePosition(applyFix, (msg, denied) => {
      if (!gpsStatusRef.current) setGpsError(msg);
      if (denied) setGeoPermission('denied');
    });

    getCurrentPositionPromise(8000, 30, applyFix)
      .then(applyFix)
      .catch((err) => {
        void checkGeoPermission().then(setGeoPermission);
        if (!gpsStatusRef.current) {
          setGpsError((prevErr) => prevErr || (err instanceof Error ? err.message : 'Unable to acquire location.'));
        }
      });

    return unsub;
  }, []);

  // Resolve human-readable village/locality/road name when online (clearing stale label if coords moved)
  useEffect(() => {
    if (!gpsStatus) return;
    const prevCoords = lastPlaceCoordsRef.current;
    if (prevCoords && haversineDistanceMeters(prevCoords.lat, prevCoords.lng, gpsStatus.lat, gpsStatus.lng) >= 80) {
      setPlaceName(null);
    }
    lastPlaceCoordsRef.current = { lat: gpsStatus.lat, lng: gpsStatus.lng };

    let active = true;
    void reverseGeocodePlace(gpsStatus.lat, gpsStatus.lng).then((name) => {
      if (active && name) setPlaceName(name);
    });
    return () => {
      active = false;
    };
  }, [gpsStatus?.lat, gpsStatus?.lng]);

  // Automatically record & refine Current Location on login/refresh so Admin Map shows accurate coordinates
  useEffect(() => {
    if (!gpsStatus) return;
    const prev = lastPingSentRef.current;
    const now = Date.now();

    // Only wait 1.5s if we got an IP fallback while waiting for Chrome/GPS geolocation
    if (!prev && gpsStatus.source === 'ip' && now - gpsMountAtRef.current < 1500) {
      const waitTimer = setTimeout(() => {
        setGpsStatus((curr) => (curr ? { ...curr } : curr));
      }, 1500 - (now - gpsMountAtRef.current) + 50);
      return () => clearTimeout(waitTimer);
    }

    const shouldSendInitial = !prev;
    const accuracyImprovedSignificantly =
      !!prev &&
      ((gpsStatus.accuracy < prev.accuracy * 0.75 && gpsStatus.accuracy <= 250) ||
        (prev.accuracy > 250 && gpsStatus.accuracy <= 180));
    const movedSignificantly =
      !!prev &&
      haversineDistanceMeters(prev.lat, prev.lng, gpsStatus.lat, gpsStatus.lng) >= 25 &&
      now - prev.at >= 10000;

    if (!shouldSendInitial && !accuracyImprovedSignificantly && !movedSignificantly) {
      return;
    }

    lastPingSentRef.current = {
      lat: gpsStatus.lat,
      lng: gpsStatus.lng,
      accuracy: gpsStatus.accuracy,
      at: now,
    };

    void dispatchOfflineCapableAction({
      type: 'location_ping',
      orgId: org.id,
      userId: profile.uid,
      payload: {
        userId: profile.uid,
        userName: profile.name,
        orgId: org.id,
        reportingTo: profile.reportingTo,
        lat: gpsStatus.lat,
        lng: gpsStatus.lng,
        accuracy: gpsStatus.accuracy,
        status: isCheckedInRef.current ? 'active' : 'idle',
        clientTimeIso: new Date().toISOString(),
      },
    });
  }, [gpsStatus, org.id, profile.name, profile.reportingTo, profile.uid]);

  // Auto-open QR Check-In dialog when staff scans a Site Gate QR deep-link (?ngo=...&site=...)
  useEffect(() => {
    if (!pendingSiteQr) return;
    setQrInput(pendingSiteQr);
    setShowQrModal(true);
    onClearPendingSiteQr?.();
  }, [pendingSiteQr, onClearPendingSiteQr]);

  const handleRefreshGps = async () => {
    if (gpsRefreshing) return;
    setGpsRefreshing(true);
    try {
      const perm = await checkGeoPermission();
      setGeoPermission(perm);
      const fix = await getCurrentPositionPromise(8000, 30, (progFix) => {
        setGpsStatus((prev) => (shouldAcceptFix(prev, progFix) ? progFix : prev));
        setGpsError(null);
      });
      setGpsStatus((prev) => (shouldAcceptFix(prev, fix) ? fix : prev || fix));
      setGpsError(null);
      setGeoPermission('granted');
      const resolvedName = await reverseGeocodePlace(fix.lat, fix.lng);
      if (resolvedName) setPlaceName(resolvedName);
      showToastMsg(
        `Location updated: ${resolvedName ? `${resolvedName} · ` : ''}${formatCoords(fix.lat, fix.lng)} (±${fix.accuracy}m)`
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to read GPS location.';
      setGpsError(msg);
      showToastMsg(msg);
    } finally {
      setGpsRefreshing(false);
    }
  };

  const isCheckedIn = useMemo(() => {
    if (attendance.length === 0) return false;
    return attendance[0].type === 'check_in';
  }, [attendance]);

  const isCheckedInRef = useRef(isCheckedIn);
  isCheckedInRef.current = isCheckedIn;

  const geofenceStatus = useMemo(() => {
    if (!gpsStatus) return null;
    return evaluateGeofences(gpsStatus.lat, gpsStatus.lng, org.geofences || []);
  }, [gpsStatus, org.geofences]);

  const sendLocationPing = async (status: 'active' | 'idle' | 'sos' = 'active') => {
    let fix = gpsStatus;
    try {
      const freshFix = await getCurrentPositionPromise(8000, 30);
      if (!fix || shouldAcceptFix(fix, freshFix)) {
        fix = freshFix;
        setGpsStatus(freshFix);
      }
      setGpsError(null);
    } catch (err) {
      if (!fix) {
        const msg = err instanceof Error ? err.message : 'Location permission is required to send GPS ping.';
        setGpsError(msg);
        showToastMsg(msg);
        return;
      }
    }
    if (!fix) return;

    const res = await dispatchOfflineCapableAction({
      type: 'location_ping',
      orgId: org.id,
      userId: profile.uid,
      payload: {
        userId: profile.uid,
        userName: profile.name,
        orgId: org.id,
        reportingTo: profile.reportingTo,
        lat: fix.lat,
        lng: fix.lng,
        accuracy: fix.accuracy,
        status,
        clientTimeIso: new Date().toISOString(),
      },
    });
    setNextPingSeconds(3600);
    if (status === 'sos') {
      showToastMsg(t(lang, 'sosSent'));
    } else {
      showToastMsg(
        res.syncedImmediately
          ? `Location delivered (${formatCoords(fix.lat, fix.lng)}, ±${fix.accuracy}m).`
          : 'Offline: Location ping queued for sync.'
      );
    }
  };

  // Automatic 1-hour foreground location update using stable interval + ref
  useEffect(() => {
    const hourlyTimer = setInterval(() => {
      void sendLocationPing(isCheckedInRef.current ? 'active' : 'idle');
    }, 60 * 60 * 1000);

    const countdown = setInterval(() => {
      setNextPingSeconds((prev) => (prev <= 1 ? 3600 : prev - 1));
    }, 1000);

    return () => {
      clearInterval(hourlyTimer);
      clearInterval(countdown);
    };
  }, [profile.uid]);

  const handleAttendanceToggle = async (
    method: 'gps' | 'qr' = 'gps',
    qrSite?: { id: string; name: string; lat: number; lng: number }
  ) => {
    if (attendanceBusy) return;
    setAttendanceBusy(true);
    try {
      let fix = gpsStatus;
      try {
        const freshFix = await getCurrentPositionPromise(8000, 30);
        if (!fix || shouldAcceptFix(fix, freshFix)) {
          fix = freshFix;
          setGpsStatus(freshFix);
        }
        setGpsError(null);
      } catch (err) {
        if (!fix) {
          if (method === 'qr' && qrSite) {
            fix = { lat: qrSite.lat, lng: qrSite.lng, accuracy: 50, capturedAt: Date.now(), source: 'gps' };
          } else {
            const msg = err instanceof Error ? err.message : 'Enable Location/GPS access to Check In.';
            setGpsError(msg);
            showToastMsg(msg);
            return;
          }
        }
      }
      if (!fix) return;

      const resolvedPlace = placeName || (await reverseGeocodePlace(fix.lat, fix.lng).catch(() => null));
      if (resolvedPlace && !placeName) setPlaceName(resolvedPlace);

      const nextType: 'check_in' | 'check_out' = isCheckedIn ? 'check_out' : 'check_in';
      const evalGeo = evaluateGeofences(fix.lat, fix.lng, org.geofences || []);
      const siteId = qrSite?.id || evalGeo.insideSite?.id;
      const siteName = qrSite?.name || evalGeo.insideSite?.name;
      const address = qrSite
        ? `${qrSite.name} (${formatCoords(fix.lat, fix.lng)})`
        : buildApproxAddress(fix.lat, fix.lng, org.geofences || [], resolvedPlace);
      const finalMethod = !isOnline ? 'offline_sync' : method;
      const docId = generateDocId('att');
      const nowIso = new Date().toISOString();

      // Optimistic local state update so UI switches immediately offline or online
      const optimistic: AttendanceRecord = {
        id: docId,
        userId: profile.uid,
        userName: profile.name,
        orgId: org.id,
        reportingTo: profile.reportingTo,
        type: nextType,
        clientTimeIso: nowIso,
        lat: fix.lat,
        lng: fix.lng,
        accuracy: fix.accuracy,
        address,
        siteId,
        siteName,
        method: finalMethod,
        pendingSync: !isOnline,
      };
      setAttendance((prev) => {
        const next = [optimistic, ...prev];
        void setCachedRecord(`att_${profile.uid}`, next);
        return next;
      });

      const res = await dispatchOfflineCapableAction({
        type: 'attendance',
        orgId: org.id,
        userId: profile.uid,
        payload: {
          docId,
          ...optimistic,
        },
      });

      showToastMsg(
        res.syncedImmediately
          ? `${nextType === 'check_in' ? t(lang, 'checkedIn') : t(lang, 'checkedOut')} · ${address}`
          : `${nextType === 'check_in' ? t(lang, 'checkedIn') : t(lang, 'checkedOut')} (Saved offline, will auto-sync)`
      );
    } finally {
      setAttendanceBusy(false);
    }
  };

  const handleCreateActivity = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!actTitle.trim() || actBusy) return;
    setActBusy(true);
    try {
      let fix = gpsStatus;
      try {
        const freshFix = await getCurrentPositionPromise(6000, 30);
        if (!fix || shouldAcceptFix(fix, freshFix)) {
          fix = freshFix;
          setGpsStatus(freshFix);
        }
      } catch {
        // Use cached GPS fix if offline/unavailable
      }
      const siteName = fix ? evaluateGeofences(fix.lat, fix.lng, org.geofences).insideSite?.name : undefined;

      const watermarkedBlobs: { blob: Blob; filename: string }[] = [];
      for (const file of actFiles.slice(0, 3)) {
        const blob = await watermarkPhoto(file, {
          userName: profile.name,
          lat: fix?.lat,
          lng: fix?.lng,
          siteName,
        });
        watermarkedBlobs.push({ blob, filename: file.name });
      }

      const docId = generateDocId('act');
      const res = await dispatchOfflineCapableAction({
        type: 'activity',
        orgId: org.id,
        userId: profile.uid,
        payload: {
          docId,
          userId: profile.uid,
          userName: profile.name,
          orgId: org.id,
          reportingTo: profile.reportingTo,
          title: actTitle.trim(),
          description: actDesc.trim(),
          progress: actProgress,
          status: actStatus,
          lat: fix?.lat,
          lng: fix?.lng,
        },
        photoBlobs: watermarkedBlobs,
      });

      setActTitle('');
      setActDesc('');
      setActProgress(50);
      setActFiles([]);
      showToastMsg(
        res.syncedImmediately
          ? 'Activity logged with watermarked photos.'
          : 'Offline: Activity and watermarked photos queued for auto-upload.'
      );
    } finally {
      setActBusy(false);
    }
  };

  const handleUpdateTask = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedTask || taskBusy) return;
    setTaskBusy(true);
    try {
      const fix = gpsStatus;
      const watermarked: { blob: Blob; filename: string }[] = [];
      for (const file of taskPhotos.slice(0, 3)) {
        const blob = await watermarkPhoto(file, {
          userName: profile.name,
          lat: fix?.lat,
          lng: fix?.lng,
        });
        watermarked.push({ blob, filename: file.name });
      }

      const res = await dispatchOfflineCapableAction({
        type: 'task_update',
        orgId: org.id,
        userId: profile.uid,
        payload: {
          taskId: selectedTask.id,
          taskTitle: selectedTask.title,
          assignedBy: selectedTask.assignedBy,
          orgId: org.id,
          userId: profile.uid,
          userName: profile.name,
          reportingTo: profile.reportingTo,
          status: taskStatus,
          remarks: taskRemarks.trim(),
        },
        photoBlobs: watermarked,
      });

      setSelectedTask(null);
      setTaskPhotos([]);
      showToastMsg(
        res.syncedImmediately ? 'Task updated.' : 'Offline: Task update queued for sync.'
      );
    } finally {
      setTaskBusy(false);
    }
  };

  const handleApplyLeave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!leaveReason.trim() || leaveBusy) return;
    setLeaveBusy(true);
    try {
      const from = new Date(leaveFrom);
      const to = new Date(leaveTo);
      const diffDays = Math.max(1, Math.round((to.getTime() - from.getTime()) / 86400000) + 1);
      const docId = generateDocId('leave');

      const res = await dispatchOfflineCapableAction({
        type: 'leave_apply',
        orgId: org.id,
        userId: profile.uid,
        payload: {
          docId,
          userId: profile.uid,
          userName: profile.name,
          orgId: org.id,
          reportingTo: profile.reportingTo,
          type: leaveType,
          fromDate: leaveFrom,
          toDate: leaveTo,
          daysCount: diffDays,
          reason: leaveReason.trim(),
        },
      });
      setLeaveReason('');
      showToastMsg(
        res.syncedImmediately ? 'Leave application sent to Reporting Officer.' : 'Offline: Leave application queued.'
      );
    } finally {
      setLeaveBusy(false);
    }
  };

  const computedGpsDistanceKm = useMemo(() => {
    if (pings.length < 2) return 0;
    let totalMeters = 0;
    for (let i = 1; i < pings.length; i++) {
      totalMeters += haversineDistanceMeters(pings[i - 1].lat, pings[i - 1].lng, pings[i].lat, pings[i].lng);
    }
    return Number((totalMeters / 1000).toFixed(1));
  }, [pings]);

  const handleAutoFillOdoFromGps = () => {
    const start = Number(vehStartOdo) || 0;
    const dist = Math.max(computedGpsDistanceKm, 1);
    setVehEndOdo(String(Math.round(start + dist)));
  };

  const handleSaveVehicleLog = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!vehNo.trim() || !vehPurpose.trim() || vehBusy) return;
    const start = Number(vehStartOdo);
    const end = Number(vehEndOdo);
    if (end < start) {
      showToastMsg('End odometer must be greater than or equal to start odometer.');
      return;
    }
    setVehBusy(true);
    try {
      const docId = generateDocId('veh');
      const res = await dispatchOfflineCapableAction({
        type: 'vehicle_log',
        orgId: org.id,
        userId: profile.uid,
        payload: {
          docId,
          userId: profile.uid,
          userName: profile.name,
          orgId: org.id,
          reportingTo: profile.reportingTo,
          date: vehDate,
          vehicleNo: vehNo.trim().toUpperCase(),
          startOdo: start,
          endOdo: end,
          gpsDistanceKm: computedGpsDistanceKm,
          purpose: vehPurpose.trim(),
          fuelCost: Number(vehFuelCost) || 0,
          nextServiceOdo: vehNextService ? Number(vehNextService) : undefined,
        },
      });
      setVehPurpose('');
      setVehStartOdo(String(end));
      setVehEndOdo('');
      showToastMsg(
        res.syncedImmediately ? 'Vehicle trip logged.' : 'Offline: Vehicle log queued.'
      );
    } finally {
      setVehBusy(false);
    }
  };

  const handleEnablePush = async () => {
    const token = await requestPushToken();
    if (!token) {
      showToastMsg('Push notifications permission not granted or unsupported in this browser.');
      return;
    }
    await setDoc(doc(db, 'fcmTokens', profile.uid), {
      userId: profile.uid,
      orgId: org.id,
      token,
      updatedAt: serverTimestamp(),
    });
    showToastMsg('Push alerts enabled for this device.');
  };

  const handleRevokeOtherSessions = async () => {
    const nextVersion = (profile.sessionVersion || 1) + 1;
    localStorage.setItem(`kshetra_session_v_${profile.uid}`, String(nextVersion));
    await updateDoc(doc(db, 'users', profile.uid), {
      sessionVersion: nextVersion,
      updatedAt: serverTimestamp(),
    });
    showToastMsg('All other device sessions have been revoked.');
  };

  const routeTrailPoints: RoutePoint[] = useMemo(() => {
    return [...pings]
      .reverse()
      .slice(-15)
      .map((p) => ({
        lat: p.lat,
        lng: p.lng,
        label: p.clientTimeIso ? new Date(p.clientTimeIso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : 'Ping',
      }));
  }, [pings]);

  const formatCountdown = (secs: number) => {
    const m = Math.floor(secs / 60);
    const s = secs % 60;
    return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  };

  const openTasksCount = useMemo(
    () => tasks.filter((tk) => tk.status !== 'completed').length,
    [tasks]
  );

  const pendingTravelCount = useMemo(
    () => travelRequests.filter((tr) => tr.status === 'pending').length,
    [travelRequests]
  );

  const activeTopGroup = useMemo(() => {
    if (activeTab === 'reports' || activeTab === 'reports_detail') return 'reports';
    if (activeTab === 'map') return 'map';
    if (activeTab === 'more') return 'more';
    return 'home';
  }, [activeTab]);

  const openReportCategory = (comp: ReportComponent) => {
    setSelectedReportComp(comp);
    setActiveTab('reports_detail');
  };

  const staffMainTiles: LauncherTileItem[] = [
    {
      id: 'start_day',
      label: isCheckedIn
        ? lang === 'mr'
          ? 'दिवस संपवा (Check-Out)'
          : 'End Day / Check-Out'
        : lang === 'mr'
        ? 'दिवस सुरू करा (Check-In)'
        : 'Start Day / Check-In',
      sublabel: attendanceBusy ? 'GPS...' : isCheckedIn ? 'Active' : 'GPS Tap',
      icon: CheckCircle2,
      accent: isCheckedIn ? 'amber' : 'teal',
      onClick: () => void handleAttendanceToggle('gps'),
    },
    {
      id: 'qr_checkin',
      label: lang === 'mr' ? 'QR हजेरी' : 'QR Attendance',
      icon: QrCode,
      onClick: () => setShowQrModal(true),
    },
    {
      id: 'field_visit',
      label: lang === 'mr' ? 'क्षेत्रीय भेट / काम' : 'Field Visit / Work',
      badge: activities.length,
      icon: Briefcase,
      onClick: () => setActiveTab('activities'),
    },
    {
      id: 'my_tasks',
      label: t(lang, 'tasks'),
      badge: openTasksCount,
      icon: ClipboardList,
      onClick: () => setActiveTab('tasks'),
    },
    {
      id: 'workflow',
      label: t(lang, 'activityWorkflow'),
      badge: workflowActivities.length,
      icon: GitBranch,
      onClick: () => setActiveTab('workflow'),
    },
    {
      id: 'travel',
      label: t(lang, 'travelModule'),
      badge: pendingTravelCount,
      icon: Plane,
      onClick: () => setActiveTab('travel'),
    },
    {
      id: 'apply_leave',
      label: lang === 'mr' ? 'रजेसाठी अर्ज' : 'Apply For Leave',
      badge: leaves.length,
      icon: Calendar,
      onClick: () => setActiveTab('leaves'),
    },
    {
      id: 'vehicle_log',
      label: t(lang, 'vehicleLogbook'),
      badge: vehicleLogs.length,
      icon: Car,
      onClick: () => setActiveTab('more'),
    },
    {
      id: 'route_map',
      label: lang === 'mr' ? 'रूट नकाशा (GPS)' : 'Live Route Map',
      badge: routeTrailPoints.length,
      icon: MapIcon,
      accent: 'blue',
      onClick: () => setActiveTab('map'),
    },
    {
      id: 'attendance_history',
      label: lang === 'mr' ? 'हजेरी नोंदी' : 'Attendance History',
      badge: attendance.length,
      icon: History,
      onClick: () => setActiveTab('attendance_history'),
    },
    {
      id: 'my_reports',
      label: t(lang, 'myReports'),
      sublabel: 'Excel / Word / PDF',
      icon: FileSpreadsheet,
      onClick: () => setActiveTab('reports'),
    },
    {
      id: 'digital_id',
      label: t(lang, 'digitalIdCard'),
      icon: IdCard,
      onClick: () => setShowIdCard(true),
    },
    {
      id: 'ping_now',
      label: t(lang, 'pingNow'),
      sublabel: formatCountdown(nextPingSeconds),
      icon: Navigation,
      accent: 'blue',
      onClick: () => void sendLocationPing(isCheckedIn ? 'active' : 'idle'),
    },
    {
      id: 'gps_refresh',
      label: lang === 'mr' ? 'GPS रिफ्रेश करा' : 'Refresh Live GPS',
      icon: RefreshCw,
      accent: 'blue',
      onClick: () => void handleRefreshGps(),
    },
    {
      id: 'offline_sync',
      label: lang === 'mr' ? 'ऑफलाइन सिंक' : 'Offline Sync',
      badge: pendingSyncs,
      icon: Database,
      accent: 'blue',
      onClick: () => setShowSyncModal(true),
    },
    {
      id: 'sos_alert',
      label: lang === 'mr' ? 'आपत्कालीन मदत' : 'Emergency Alert',
      icon: ShieldAlert,
      accent: 'amber',
      onClick: () => setShowSosConfirm(true),
    },
  ];

  const staffReportTiles: LauncherTileItem[] = [
    {
      id: 'rep_all',
      label: t(lang, 'allComponents'),
      sublabel: 'Excel / Word / PDF',
      icon: Layers,
      onClick: () => openReportCategory('all'),
    },
    {
      id: 'rep_att',
      label: t(lang, 'attendanceReport'),
      badge: attendance.length,
      icon: CheckCircle2,
      onClick: () => openReportCategory('attendance'),
    },
    {
      id: 'rep_act',
      label: t(lang, 'activitiesReport'),
      badge: activities.length,
      icon: FileText,
      onClick: () => openReportCategory('activities'),
    },
    {
      id: 'rep_tasks',
      label: t(lang, 'tasksReport'),
      badge: tasks.length,
      icon: ClipboardList,
      onClick: () => openReportCategory('tasks'),
    },
    {
      id: 'rep_leaves',
      label: t(lang, 'leavesReport'),
      badge: leaves.length,
      icon: Calendar,
      onClick: () => openReportCategory('leaves'),
    },
    {
      id: 'rep_veh',
      label: t(lang, 'vehiclesReport'),
      badge: vehicleLogs.length,
      icon: Car,
      onClick: () => openReportCategory('vehicles'),
    },
    {
      id: 'rep_loc',
      label: t(lang, 'locationsReport'),
      badge: pings.length,
      icon: MapPin,
      accent: 'blue',
      onClick: () => openReportCategory('locations'),
    },
    {
      id: 'rep_pay',
      label: t(lang, 'payrollReport'),
      icon: Wallet,
      onClick: () => openReportCategory('payroll'),
    },
  ];

  const isDetailScreen =
    activeTab === 'tasks' ||
    activeTab === 'activities' ||
    activeTab === 'workflow' ||
    activeTab === 'travel' ||
    activeTab === 'leaves' ||
    activeTab === 'reports_detail' ||
    activeTab === 'attendance_history';

  const detailTitle = useMemo(() => {
    switch (activeTab) {
      case 'tasks':
        return t(lang, 'tasks');
      case 'activities':
        return t(lang, 'activities');
      case 'workflow':
        return t(lang, 'activityWorkflow');
      case 'travel':
        return t(lang, 'travelModule');
      case 'leaves':
        return t(lang, 'leaves');
      case 'reports_detail':
        return `${t(lang, 'myReports')} (Excel / Word / PDF)`;
      case 'attendance_history':
        return t(lang, 'todayHistory');
      default:
        return org.name;
    }
  }, [activeTab, lang, org.name]);

  return (
    <div className="min-h-screen bg-[#F5F7F8] dark:bg-[#090E16] text-slate-900 dark:text-slate-100 pb-20 lg:pb-10">
      {/* Crisp Emerald App Header + 5-Tab Segmented Bar (Zero Red) */}
      <header className="sticky top-0 z-30">
        <OfflineBanner
          isOnline={isOnline}
          pendingCount={pendingSyncs}
          isSyncing={isSyncing}
          lastError={syncError}
          lang={lang}
          onSyncNow={() => void processSyncQueue()}
          onOpenSyncModal={() => setShowSyncModal(true)}
        />
        <div className="no-print bg-[#0D5C4B] dark:bg-[#0A3D32] text-white">
          <div className="max-w-5xl mx-auto px-3 sm:px-5 h-14 flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 min-w-0">
              <button
                type="button"
                onClick={() => setMobileDrawerOpen(true)}
                className="min-h-[38px] min-w-[38px] flex items-center justify-center rounded-xl bg-white/10 hover:bg-white/20 text-white cursor-pointer shrink-0"
                aria-label="Open Menu"
              >
                <Menu className="w-5 h-5" />
              </button>
              <img
                src={org.logoUrl || '/icon.svg'}
                alt={org.name}
                referrerPolicy="no-referrer"
                className="w-8 h-8 rounded-lg object-cover bg-white border border-white/40 shrink-0"
              />
              <div className="min-w-0">
                <span className="text-sm sm:text-base font-bold truncate font-display block leading-tight">
                  {org.name}
                </span>
                <span className="text-[11px] text-teal-100/90 truncate block leading-tight">
                  {profile.name} · {isCheckedIn ? t(lang, 'checkedIn') : t(lang, 'checkedOut')}
                </span>
              </div>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              {onBackToAdminDashboard && (
                <button
                  type="button"
                  onClick={onBackToAdminDashboard}
                  className="min-h-[34px] px-2.5 rounded-lg bg-amber-400 hover:bg-amber-300 text-slate-950 text-xs font-bold cursor-pointer whitespace-nowrap"
                >
                  Admin
                </button>
              )}
              <div className="hidden sm:block text-slate-900">
                <LanguageSelector lang={lang} onChangeLang={onChangeLang} compact />
              </div>
              {pendingSyncs > 0 && (
                <button
                  type="button"
                  onClick={() => setShowSyncModal(true)}
                  className="min-h-[34px] px-2.5 flex items-center gap-1 rounded-lg bg-amber-400 text-slate-950 text-xs font-bold cursor-pointer"
                  title="Offline Data Sync"
                >
                  <Database className="w-3.5 h-3.5" />
                  <span className="font-mono tabular-nums">{pendingSyncs}</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => setShowIdCard(true)}
                className="min-h-[36px] px-2.5 flex items-center justify-center gap-1.5 rounded-xl bg-white/15 hover:bg-white/25 border border-white/25 text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
                aria-label="Digital ID Card"
                title={t(lang, 'digitalIdCard')}
              >
                <IdCard className="w-4 h-4 shrink-0" />
                <span className="hidden md:inline">ID Card</span>
              </button>
            </div>
          </div>
        </div>

        {/* 4-Tab Segmented Bar directly beneath header */}
        <LauncherTabBar
          activeTab={activeTopGroup}
          onSelectTab={(id) => {
            if (id === 'home') setActiveTab('home');
            else if (id === 'reports') setActiveTab('reports');
            else if (id === 'map') setActiveTab('map');
            else if (id === 'more') setActiveTab('more');
          }}
          tabs={[
            { id: 'home', label: lang === 'mr' ? 'मुख्य' : 'Main' },
            { id: 'reports', label: lang === 'mr' ? 'रिपोर्ट' : 'Report' },
            { id: 'map', label: lang === 'mr' ? 'नकाशा' : 'Map' },
            { id: 'more', label: lang === 'mr' ? 'अधिक' : 'More' },
          ]}
        />
      </header>

      {/* Slide-Out Menu Bar Drawer */}
      {mobileDrawerOpen && (
        <div className="no-print fixed inset-0 z-50 flex">
          <div
            className="fixed inset-0 bg-black/50 backdrop-blur-xs"
            onClick={() => setMobileDrawerOpen(false)}
          />
          <aside className="relative z-10 w-[82%] max-w-xs h-full bg-white dark:bg-slate-900 border-r border-slate-200 dark:border-slate-800 flex flex-col shadow-2xl">
            <div className="bg-[#0D5C4B] text-white px-4 pt-5 pb-4">
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-11 h-11 rounded-2xl bg-white/15 border border-white/25 overflow-hidden flex items-center justify-center font-bold text-sm shrink-0">
                    {profile.photoUrl ? (
                      <img src={profile.photoUrl} alt={profile.name} referrerPolicy="no-referrer" className="w-full h-full object-cover" />
                    ) : (
                      profile.name.slice(0, 2).toUpperCase()
                    )}
                  </div>
                  <div className="min-w-0">
                    <div className="font-bold text-sm truncate">{profile.name}</div>
                    <div className="text-[11px] text-teal-100 truncate">
                      {profile.designation || 'Field Staff'} · {org.name}
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setMobileDrawerOpen(false)}
                  className="min-h-[38px] min-w-[38px] rounded-xl bg-white/10 hover:bg-white/20 flex items-center justify-center cursor-pointer shrink-0"
                  aria-label="Close Menu"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <div className="mt-3 flex items-center justify-between text-[11px] bg-white/10 rounded-xl px-3 py-1.5">
                <span className="text-teal-50">{isCheckedIn ? t(lang, 'checkedIn') : t(lang, 'checkedOut')}</span>
                <span className="font-mono text-white/90">{profile.shiftLabel || '09:00 – 18:00'}</span>
              </div>
            </div>

            <nav className="flex-1 overflow-y-auto p-3 space-y-1">
              {[
                { id: 'home' as StaffTab, label: t(lang, 'home'), icon: Clock },
                { id: 'tasks' as StaffTab, label: t(lang, 'tasks'), icon: ClipboardList },
                { id: 'activities' as StaffTab, label: t(lang, 'activities'), icon: FileText },
                { id: 'workflow' as StaffTab, label: t(lang, 'activityWorkflow'), icon: GitBranch },
                { id: 'travel' as StaffTab, label: t(lang, 'travelModule'), icon: Plane },
                { id: 'leaves' as StaffTab, label: t(lang, 'leaves'), icon: Calendar },
                { id: 'reports' as StaffTab, label: t(lang, 'myReports'), icon: FileSpreadsheet },
                { id: 'map' as StaffTab, label: lang === 'mr' ? 'रूट नकाशा (GPS)' : 'Live Route Map', icon: MapIcon },
                { id: 'more' as StaffTab, label: `${t(lang, 'vehicles')} & ${t(lang, 'more')}`, icon: Car },
              ].map((item) => {
                const Icon = item.icon;
                const active = activeTab === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      setActiveTab(item.id);
                      setMobileDrawerOpen(false);
                    }}
                    className={`w-full min-h-[42px] px-3.5 rounded-xl flex items-center justify-between text-sm font-medium transition-colors cursor-pointer ${
                      active
                        ? 'bg-[#0F766E] text-white shadow-xs'
                        : 'text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
                    }`}
                  >
                    <span className="flex items-center gap-3 min-w-0">
                      <Icon className="w-4 h-4 shrink-0" />
                      <span className="truncate">{item.label}</span>
                    </span>
                    <ChevronRight className="w-4 h-4 opacity-50 shrink-0" />
                  </button>
                );
              })}
            </nav>

            <div className="p-3 border-t border-slate-200 dark:border-slate-800 space-y-2">
              <LanguageSelector lang={lang} onChangeLang={onChangeLang} fullWidth />
              <div className="grid grid-cols-2 gap-1.5">
                <button
                  type="button"
                  onClick={onToggleDark}
                  className="min-h-[38px] px-2.5 rounded-xl border border-slate-200 dark:border-slate-700 flex items-center justify-center gap-1.5 text-xs font-medium cursor-pointer"
                >
                  {darkMode ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
                  <span>{darkMode ? 'Light' : 'Dark'}</span>
                </button>
                <button
                  type="button"
                  onClick={onToggleLargeFont}
                  className="min-h-[38px] px-2.5 rounded-xl border border-slate-200 dark:border-slate-700 flex items-center justify-center gap-1.5 text-xs font-medium cursor-pointer"
                >
                  <Type className="w-3.5 h-3.5" />
                  <span>{largeFont ? 'Std Font' : 'Big Font'}</span>
                </button>
              </div>
              <button
                type="button"
                onClick={() => void signOut(auth)}
                className="w-full min-h-[40px] rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 px-3 flex items-center justify-center gap-2 text-xs font-semibold cursor-pointer"
              >
                <LogOut className="w-4 h-4" />
                <span>{t(lang, 'signOut')}</span>
              </button>
            </div>
          </aside>
        </div>
      )}

      {/* Toast Feedback */}
      {toast && (
        <div className="fixed top-28 right-4 z-50 max-w-sm rounded-xl bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 px-4 py-3 text-xs font-medium shadow-xl">
          {toast}
        </div>
      )}

      {/* Main Content Container */}
      <main className="max-w-5xl mx-auto px-3 sm:px-5 py-4 sm:py-5 space-y-4">
        {/* Geo-fencing Dynamic Prompts */}
        {geofenceStatus?.insideSite && !isCheckedIn && (
          <div className="rounded-xl border border-teal-300 dark:border-teal-800 bg-teal-50 dark:bg-teal-950/60 p-3.5 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <MapPin className="w-5 h-5 text-teal-700 dark:text-teal-400 shrink-0" />
              <div className="text-xs sm:text-sm">
                <span className="font-semibold">
                  {t(lang, 'geofencePrompt')} {geofenceStatus.insideSite.name}.
                </span>{' '}
                <span>{t(lang, 'geofenceAskCheckIn')}</span>
              </div>
            </div>
            <button
              type="button"
              onClick={() => void handleAttendanceToggle('gps')}
              className="min-h-[38px] rounded-xl bg-[#0F766E] px-4 py-1.5 text-xs font-semibold text-white cursor-pointer"
            >
              {t(lang, 'checkIn')}
            </button>
          </div>
        )}

        {isCheckedIn && geofenceStatus && !geofenceStatus.insideSite && org.geofences.length > 0 && (
          <div className="rounded-xl border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/60 p-3.5 flex items-center gap-2.5 text-xs sm:text-sm text-amber-900 dark:text-amber-100">
            <AlertTriangle className="w-5 h-5 text-amber-600 shrink-0" />
            <span>{t(lang, 'geofenceWarnOutside')}</span>
          </div>
        )}

        {/* Back Navigation Bar when inside any detail module */}
        {isDetailScreen && (
          <div className="no-print flex items-center justify-between gap-3 rounded-xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 px-3.5 py-2.5 shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
            <button
              type="button"
              onClick={() => setActiveTab(activeTab === 'reports_detail' ? 'reports' : 'home')}
              className="min-h-[36px] px-2.5 rounded-lg bg-teal-50 dark:bg-teal-950/50 text-teal-800 dark:text-teal-300 hover:bg-teal-100 dark:hover:bg-teal-900/60 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <ArrowLeft className="w-4 h-4" />
              <span>{activeTab === 'reports_detail' ? (lang === 'mr' ? 'रिपोर्ट मेनू' : 'Reports Menu') : (lang === 'mr' ? 'मुख्य मेनू' : 'Main Menu')}</span>
            </button>
            <div className="text-sm font-bold text-slate-900 dark:text-slate-100 truncate">
              {detailTitle}
            </div>
          </div>
        )}

        {/* MAIN LAUNCHER TAB (Clean 3/4-Col Icon Grid + Compact Live GPS & Attendance Bar) */}
        {activeTab === 'home' && (
          <div className="space-y-4">
            {/* Compact Live Status & One-Tap Attendance Strip */}
            <section className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 p-4 shadow-[0_1px_2px_rgba(15,23,42,0.04)] space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className={`w-2.5 h-2.5 rounded-full ${isCheckedIn ? 'bg-emerald-500' : 'bg-slate-400'}`} />
                    <h1 className="text-base sm:text-lg font-bold tracking-tight">
                      {isCheckedIn ? t(lang, 'checkedIn') : t(lang, 'checkedOut')}
                    </h1>
                    <span className="text-xs font-mono text-slate-500">
                      · {profile.shiftLabel || '09:00 – 18:00'}
                    </span>
                  </div>
                  <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-slate-600 dark:text-slate-300">
                    {gpsStatus ? (
                      <>
                        <span className="inline-flex items-center gap-1 font-medium truncate max-w-[260px] sm:max-w-md">
                          <MapPin className="w-3.5 h-3.5 text-teal-600 shrink-0" />
                          <span className="truncate">{placeName || formatCoords(gpsStatus.lat, gpsStatus.lng)}</span>
                        </span>
                        <span className="font-mono text-[11px] text-slate-400">
                          (±{gpsStatus.accuracy}m)
                        </span>
                        <a
                          href={getGoogleMapsUrl(gpsStatus.lat, gpsStatus.lng)}
                          target="_blank"
                          rel="noreferrer"
                          className="text-[11px] font-semibold text-teal-700 dark:text-teal-400 hover:underline inline-flex items-center gap-0.5"
                        >
                          <span>Maps</span>
                          <ExternalLink className="w-3 h-3" />
                        </a>
                      </>
                    ) : (
                      <span className="text-amber-600 dark:text-amber-400">GPS waiting...</span>
                    )}
                  </div>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => void handleRefreshGps()}
                    disabled={gpsRefreshing}
                    className="min-h-[40px] min-w-[40px] rounded-xl border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 flex items-center justify-center cursor-pointer"
                    title="Refresh GPS"
                    aria-label="Refresh GPS"
                  >
                    <RefreshCw className={`w-4 h-4 text-teal-700 dark:text-teal-400 ${gpsRefreshing ? 'animate-spin' : ''}`} />
                  </button>
                  <button
                    type="button"
                    disabled={attendanceBusy}
                    onClick={() => void handleAttendanceToggle('gps')}
                    className={`min-h-[40px] px-4 rounded-xl text-xs sm:text-sm font-bold text-white inline-flex items-center gap-2 cursor-pointer disabled:opacity-60 shadow-xs whitespace-nowrap ${
                      isCheckedIn
                        ? 'bg-slate-800 hover:bg-slate-900 dark:bg-amber-600 dark:hover:bg-amber-700'
                        : 'bg-[#0F766E] hover:bg-[#0D5C4B]'
                    }`}
                  >
                    <CheckCircle2 className="w-4 h-4" />
                    <span>
                      {attendanceBusy
                        ? t(lang, 'captureGps')
                        : isCheckedIn
                        ? t(lang, 'checkOut')
                        : t(lang, 'checkIn')}
                    </span>
                  </button>
                </div>
              </div>

              {(gpsError || geoPermission === 'denied') && (
                <div className="rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 px-3 py-2 text-xs text-amber-900 dark:text-amber-100 flex items-center justify-between gap-2">
                  <span>
                    {geoPermission === 'denied'
                      ? 'Location permission is blocked. Tap the Lock icon in your browser bar -> Permissions -> Allow Location, then click Retry.'
                      : gpsError}
                  </span>
                  <button
                    type="button"
                    onClick={() => void handleRefreshGps()}
                    className="font-semibold underline shrink-0 cursor-pointer"
                  >
                    Retry
                  </button>
                </div>
              )}
            </section>

            {/* Primary 3-Column Mobile / 4-Column Desktop Icon-Grid Launcher */}
            <IconLauncherGrid items={staffMainTiles} columnsClass="grid-cols-3 sm:grid-cols-4" />
          </div>
        )}

        {/* REPORT LAUNCHER TAB (Screenshot-2 Style: "Report For" Bar + Clean Report Icon Grid) */}
        {activeTab === 'reports' && (
          <div className="space-y-4">
            <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 px-4 py-3 flex flex-wrap items-center justify-between gap-3 shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
              <div className="flex items-center gap-2.5">
                <span className="text-xs sm:text-sm font-bold text-teal-700 dark:text-teal-400">
                  {lang === 'mr' ? 'रिपोर्ट प्रकार' : 'Report For'}
                </span>
                <span className="text-xs sm:text-sm font-semibold px-3 py-1.5 rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-800 dark:text-slate-100">
                  My Local Report — {profile.name}
                </span>
              </div>
              <button
                type="button"
                onClick={() => openReportCategory('all')}
                className="min-h-[36px] px-3.5 rounded-lg bg-[#0F766E] hover:bg-[#0D5C4B] text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Excel / Word / PDF</span>
              </button>
            </div>
            <IconLauncherGrid items={staffReportTiles} columnsClass="grid-cols-3 sm:grid-cols-4" />
          </div>
        )}

        {/* MAP TAB (Screenshot-3 Style: Numbered Route Pins 1..N + Teal-Blue Route Line, Zero Red) */}
        {activeTab === 'map' && (() => {
          const activeLoc = gpsStatus
            ? {
                lat: gpsStatus.lat,
                lng: gpsStatus.lng,
                accuracy: gpsStatus.accuracy,
                source:
                  gpsStatus.source === 'gps'
                    ? 'Live GPS'
                    : gpsStatus.source === 'ip'
                    ? 'Network IP Location'
                    : 'Chrome Live Location',
              }
            : pings[0]
            ? { lat: pings[0].lat, lng: pings[0].lng, accuracy: pings[0].accuracy, source: 'Last Logged Location' }
            : attendance[0]
            ? { lat: attendance[0].lat, lng: attendance[0].lng, accuracy: attendance[0].accuracy, source: 'Last Attendance Fix' }
            : null;

          return (
            <section className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 overflow-hidden shadow-[0_1px_3px_rgba(15,23,42,0.05)]">
              <div className="bg-[#0D5C4B] dark:bg-[#0A3D32] text-white px-4 py-3 flex flex-wrap items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="text-sm sm:text-base font-bold truncate">
                    {profile.name} ({routeTrailPoints.length} {lang === 'mr' ? 'लोकेशन पिन' : 'Route Pins'})
                  </div>
                  <div className="text-[11px] text-teal-100 font-mono truncate">
                    {activeLoc
                      ? `${activeLoc.source} · ${buildApproxAddress(activeLoc.lat, activeLoc.lng, org.geofences || [], placeName)}`
                      : `${new Date().toLocaleDateString()} · ${t(lang, 'nextPingIn')} ${formatCountdown(nextPingSeconds)}`}
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => void sendLocationPing(isCheckedIn ? 'active' : 'idle')}
                    className="min-h-[34px] px-3 rounded-lg bg-white/15 hover:bg-white/25 border border-white/25 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <Navigation className="w-3.5 h-3.5" />
                    <span>{t(lang, 'pingNow')}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleRefreshGps()}
                    disabled={gpsRefreshing}
                    className="min-h-[34px] px-3 rounded-lg bg-white text-[#0D5C4B] hover:bg-teal-50 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${gpsRefreshing ? 'animate-spin' : ''}`} />
                    <span>GPS</span>
                  </button>
                </div>
              </div>
              <div className="p-2 sm:p-3">
                <OfflineMap
                  center={
                    activeLoc
                      ? [activeLoc.lat, activeLoc.lng]
                      : org.geofences?.[0]
                      ? [org.geofences[0].lat, org.geofences[0].lng]
                      : undefined
                  }
                  autoTrackPoint={gpsStatus ? [gpsStatus.lat, gpsStatus.lng] : null}
                  geofences={org.geofences}
                  routePoints={routeTrailPoints}
                  markers={
                    activeLoc
                      ? [
                          {
                            userId: profile.uid,
                            name: `${profile.name} (${activeLoc.source})`,
                            lat: activeLoc.lat,
                            lng: activeLoc.lng,
                            accuracy: activeLoc.accuracy,
                            status: isCheckedIn ? 'checked_in' : 'off_duty',
                            lastUpdateLabel: activeLoc.accuracy ? `${activeLoc.source} (±${activeLoc.accuracy}m)` : activeLoc.source,
                          },
                        ]
                      : []
                  }
                  heightClass="h-[460px] sm:h-[540px]"
                  lang={lang}
                />
              </div>
            </section>
          );
        })()}

        {/* ATTENDANCE HISTORY DETAIL VIEW */}
        {activeTab === 'attendance_history' && (
          <section className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 p-5">
            <div className="flex items-center justify-between mb-4">
              <h2 className="text-base font-bold">{t(lang, 'todayHistory')}</h2>
              <span className="text-xs font-mono tabular-nums text-slate-500">
                {attendance.length} logs
              </span>
            </div>

            {attendance.length === 0 ? (
              <div className="py-10 text-center text-sm text-slate-500 dark:text-slate-400">
                {t(lang, 'noAttendance')}
              </div>
            ) : (
              <div className="divide-y divide-slate-100 dark:divide-slate-800">
                {attendance.slice(0, 20).map((rec) => {
                  const timeStr = rec.clientTimeIso
                    ? new Date(rec.clientTimeIso).toLocaleString([], {
                        day: '2-digit',
                        month: 'short',
                        hour: '2-digit',
                        minute: '2-digit',
                      })
                    : 'Synced';
                  return (
                    <div key={rec.id} className="py-3 flex items-center justify-between gap-3">
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 text-sm font-semibold">
                          <span
                            className={
                              rec.type === 'check_in'
                                ? 'text-teal-700 dark:text-teal-400'
                                : 'text-slate-700 dark:text-slate-300'
                            }
                          >
                            {rec.type === 'check_in' ? t(lang, 'checkIn') : t(lang, 'checkOut')}
                          </span>
                          <span className="text-slate-300 dark:text-slate-700">·</span>
                          <span className="text-xs font-mono text-slate-500">{rec.method.toUpperCase()}</span>
                        </div>
                        <div className="text-xs text-slate-500 dark:text-slate-400 truncate mt-0.5">
                          {rec.address || formatCoords(rec.lat, rec.lng)}
                        </div>
                      </div>
                      <div className="text-right shrink-0">
                        <div className="text-xs font-mono tabular-nums text-slate-700 dark:text-slate-300">
                          {timeStr}
                        </div>
                        {rec.pendingSync && (
                          <div className="text-[11px] text-amber-600 font-medium">Pending sync</div>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        )}

        {/* TASKS TAB */}
        {activeTab === 'tasks' && (
          <div className="space-y-4">
            <h1 className="text-lg font-bold">{t(lang, 'assignedTasks')}</h1>
            {tasks.length === 0 ? (
              <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-8 text-center text-sm text-slate-500">
                No tasks assigned yet.
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {tasks.map((task) => (
                  <div
                    key={task.id}
                    className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 flex flex-col justify-between"
                  >
                    <div>
                      <div className="flex items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
                        <span className="font-mono uppercase font-semibold text-amber-700 dark:text-amber-400">
                          {task.priority}
                        </span>
                        <span>
                          {t(lang, 'dueDate')}: <span className="font-mono">{task.dueDate}</span>
                        </span>
                      </div>
                      <h3 className="mt-1.5 text-base font-bold">{task.title}</h3>
                      {task.description && (
                        <p className="mt-1 text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
                          {task.description}
                        </p>
                      )}
                      <div className="mt-3 text-xs text-slate-500 dark:text-slate-400">
                        {t(lang, 'status')}:{' '}
                        <strong className="text-slate-900 dark:text-slate-100">
                          {task.status.replace('_', ' ')}
                        </strong>
                        {task.remarks && <span> · {task.remarks}</span>}
                      </div>

                      {task.photoUrls && task.photoUrls.length > 0 && (
                        <div className="mt-3 flex gap-2 overflow-x-auto">
                          {task.photoUrls.map((url, idx) => (
                            <img
                              key={idx}
                              src={url}
                              alt="Task attachment"
                              className="w-16 h-16 rounded-lg object-cover border border-slate-200 dark:border-slate-700"
                            />
                          ))}
                        </div>
                      )}
                    </div>

                    <div className="mt-4">
                      {task.status !== 'completed' && (
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedTask(task);
                            setTaskStatus(task.status === 'pending' ? 'in_progress' : 'completed');
                            setTaskRemarks(task.remarks || '');
                          }}
                          className="w-full min-h-[40px] rounded-xl bg-slate-900 dark:bg-emerald-600 text-white text-xs font-semibold cursor-pointer"
                        >
                          Update Status & Attach Photos
                        </button>
                      )}

                      <CommentThread
                        collectionPath={`tasks/${task.id}/comments`}
                        orgId={org.id}
                        currentUser={profile}
                        participants={[task.assignedBy, ...task.assignedTo]}
                        lang={lang}
                      />
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* ACTIVITIES TAB */}
        {activeTab === 'activities' && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
            <section className="lg:col-span-5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5">
              <h1 className="text-base font-bold mb-4">{t(lang, 'newActivity')}</h1>
              <form onSubmit={(e) => void handleCreateActivity(e)} className="space-y-3.5">
                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                    {t(lang, 'activityTitle')}
                  </label>
                  <input
                    type="text"
                    required
                    value={actTitle}
                    onChange={(e) => setActTitle(e.target.value)}
                    placeholder="Pipeline Trench Inspection"
                    className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3.5 py-2.5 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                    {t(lang, 'activityDesc')}
                  </label>
                  <textarea
                    rows={3}
                    value={actDesc}
                    onChange={(e) => setActDesc(e.target.value)}
                    className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3.5 py-2 text-sm"
                  />
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                      {t(lang, 'progressPct')} ({actProgress}%)
                    </label>
                    <input
                      type="range"
                      min={0}
                      max={100}
                      step={5}
                      value={actProgress}
                      onChange={(e) => setActProgress(Number(e.target.value))}
                      className="w-full accent-emerald-700"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                      {t(lang, 'status')}
                    </label>
                    <select
                      value={actStatus}
                      onChange={(e) => setActStatus(e.target.value as 'not_started' | 'in_progress' | 'completed')}
                      className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
                    >
                      <option value="not_started">{t(lang, 'notStarted')}</option>
                      <option value="in_progress">{t(lang, 'inProgress')}</option>
                      <option value="completed">{t(lang, 'completed')}</option>
                    </select>
                  </div>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                    {t(lang, 'photosLabel')}
                  </label>
                  <label className="flex items-center justify-center gap-2 rounded-xl border border-dashed border-slate-300 dark:border-slate-700 py-3 px-4 text-xs font-semibold text-slate-600 dark:text-slate-300 cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800">
                    <Camera className="w-4 h-4" />
                    <span>
                      {actFiles.length > 0 ? `${actFiles.length} photo(s) selected` : 'Capture / Choose 1–3 Photos'}
                    </span>
                    <input
                      type="file"
                      accept="image/*"
                      capture="environment"
                      multiple
                      className="hidden"
                      onChange={(e) => setActFiles(Array.from(e.target.files || []).slice(0, 3))}
                    />
                  </label>
                </div>
                <button
                  type="submit"
                  disabled={actBusy}
                  className="w-full min-h-[44px] rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-sm font-semibold inline-flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
                >
                  <Upload className="w-4 h-4" />
                  <span>{actBusy ? 'Watermarking & Saving...' : t(lang, 'submit')}</span>
                </button>
              </form>
            </section>

            <section className="lg:col-span-7 space-y-3">
              <h2 className="text-base font-bold">Recent Field Activities</h2>
              {activities.length === 0 ? (
                <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-8 text-center text-sm text-slate-500">
                  No activity entries logged yet.
                </div>
              ) : (
                activities.map((act) => (
                  <div
                    key={act.id}
                    className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5"
                  >
                    <div className="flex items-center justify-between text-xs text-slate-500">
                      <span className="font-semibold text-emerald-700 dark:text-emerald-400">
                        {act.status.replace('_', ' ')}
                      </span>
                      <span className="font-mono tabular-nums">{act.progress}%</span>
                    </div>
                    <h3 className="mt-1 text-base font-bold">{act.title}</h3>
                    {act.description && (
                      <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">{act.description}</p>
                    )}
                    {act.photoUrls && act.photoUrls.length > 0 && (
                      <div className="mt-3 grid grid-cols-3 gap-2">
                        {act.photoUrls.map((url, idx) => (
                          <a key={idx} href={url} target="_blank" rel="noreferrer">
                            <img
                              src={url}
                              alt={act.title}
                              className="w-full h-24 object-cover rounded-xl border border-slate-200 dark:border-slate-700"
                            />
                          </a>
                        ))}
                      </div>
                    )}
                  </div>
                ))
              )}
            </section>
          </div>
        )}

        {/* LEAVES TAB */}
        {activeTab === 'leaves' && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
            <div className="lg:col-span-5 space-y-5">
              {/* Balances */}
              <section className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5">
                <h2 className="text-sm font-bold mb-3">{t(lang, 'leaveBalance')}</h2>
                <div className="grid grid-cols-3 gap-3 text-center">
                  <div className="rounded-xl bg-slate-50 dark:bg-slate-800 p-3">
                    <div className="text-2xl font-bold font-mono tabular-nums">{leaveBalance?.sick ?? 8}</div>
                    <div className="text-[11px] text-slate-500 mt-0.5">{t(lang, 'sickLeave')}</div>
                  </div>
                  <div className="rounded-xl bg-slate-50 dark:bg-slate-800 p-3">
                    <div className="text-2xl font-bold font-mono tabular-nums">{leaveBalance?.casual ?? 10}</div>
                    <div className="text-[11px] text-slate-500 mt-0.5">{t(lang, 'casualLeave')}</div>
                  </div>
                  <div className="rounded-xl bg-slate-50 dark:bg-slate-800 p-3">
                    <div className="text-2xl font-bold font-mono tabular-nums">{leaveBalance?.earned ?? 12}</div>
                    <div className="text-[11px] text-slate-500 mt-0.5">{t(lang, 'earnedLeave')}</div>
                  </div>
                </div>
              </section>

              {/* Apply Leave Form */}
              <section className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5">
                <h2 className="text-base font-bold mb-3">{t(lang, 'applyLeave')}</h2>
                <form onSubmit={(e) => void handleApplyLeave(e)} className="space-y-3">
                  <div>
                    <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                      Leave Type
                    </label>
                    <select
                      value={leaveType}
                      onChange={(e) => setLeaveType(e.target.value as 'sick' | 'casual' | 'earned')}
                      className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
                    >
                      <option value="casual">{t(lang, 'casualLeave')}</option>
                      <option value="sick">{t(lang, 'sickLeave')}</option>
                      <option value="earned">{t(lang, 'earnedLeave')}</option>
                    </select>
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                        {t(lang, 'fromDate')}
                      </label>
                      <input
                        type="date"
                        required
                        value={leaveFrom}
                        onChange={(e) => setLeaveFrom(e.target.value)}
                        className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm font-mono"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                        {t(lang, 'toDate')}
                      </label>
                      <input
                        type="date"
                        required
                        value={leaveTo}
                        onChange={(e) => setLeaveTo(e.target.value)}
                        className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm font-mono"
                      />
                    </div>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                      {t(lang, 'reason')}
                    </label>
                    <textarea
                      rows={2}
                      required
                      value={leaveReason}
                      onChange={(e) => setLeaveReason(e.target.value)}
                      className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={leaveBusy}
                    className="w-full min-h-[44px] rounded-xl bg-slate-900 dark:bg-emerald-600 text-white text-sm font-semibold cursor-pointer"
                  >
                    {leaveBusy ? 'Submitting...' : t(lang, 'submit')}
                  </button>
                </form>
              </section>
            </div>

            <section className="lg:col-span-7 space-y-3">
              <h2 className="text-base font-bold">Leave History</h2>
              {leaves.length === 0 ? (
                <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-8 text-center text-sm text-slate-500">
                  No leave applications submitted.
                </div>
              ) : (
                leaves.map((lv) => (
                  <div
                    key={lv.id}
                    className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5"
                  >
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-mono uppercase font-semibold">{lv.type}</span>
                      <span
                        className={`font-semibold ${
                          lv.status === 'approved'
                            ? 'text-emerald-700 dark:text-emerald-400'
                            : lv.status === 'rejected'
                            ? 'text-rose-600'
                            : 'text-amber-600'
                        }`}
                      >
                        {t(lang, lv.status)}
                      </span>
                    </div>
                    <div className="mt-1 text-sm font-bold font-mono">
                      {lv.fromDate} → {lv.toDate} ({lv.daysCount}d)
                    </div>
                    <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">{lv.reason}</p>
                    {lv.approverRemarks && (
                      <p className="mt-1 text-xs text-slate-500">Officer note: {lv.approverRemarks}</p>
                    )}

                    <CommentThread
                      collectionPath={`leaves/${lv.id}/comments`}
                      orgId={org.id}
                      currentUser={profile}
                      participants={[lv.userId, lv.reportingTo]}
                      lang={lang}
                    />
                  </div>
                ))
              )}
            </section>
          </div>
        )}

        {/* MY REPORTS DETAIL EXPORT VIEW (Component-wise & Duration-wise Self Downloads) */}
        {activeTab === 'reports_detail' && (
          <ReportExportPanel
            mode="staff"
            lang={lang}
            org={org}
            currentUser={profile}
            staffList={[profile]}
            attendance={attendance}
            activities={activities}
            tasks={tasks}
            leaves={leaves}
            vehicles={vehicleLogs}
            locations={pings}
            initialComponent={selectedReportComp}
            onDownloaded={showToastMsg}
          />
        )}

        {/* MORE TAB (Quick Modules, Vehicle Logbook, Map, Settings, Security, Reports, APK Guide) */}
        {activeTab === 'more' && (
          <div className="space-y-5">
            {/* Quick Modules Access Strip */}
            <section className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 shadow-[0_1px_2px_rgba(15,23,42,0.04)] p-4">
              <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 dark:text-slate-500 mb-3">
                {lang === 'mr' ? 'इतर विभाग (Quick Access)' : 'Quick Module Access'}
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                <button
                  type="button"
                  onClick={() => setActiveTab('activities')}
                  className="group rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 hover:bg-emerald-50/60 dark:hover:bg-emerald-950/30 hover:border-emerald-300 dark:hover:border-emerald-800 p-3 text-left transition-colors cursor-pointer"
                >
                  <div className="flex items-center justify-between">
                    <ClipboardList className="w-4 h-4 text-emerald-700 dark:text-emerald-400" />
                    <span className="text-xs font-mono tabular-nums font-semibold text-slate-500">
                      {activities.length}
                    </span>
                  </div>
                  <div className="mt-2 text-xs font-semibold text-slate-900 dark:text-slate-100">
                    {t(lang, 'activities')}
                  </div>
                </button>
                <button
                  type="button"
                  onClick={() => setActiveTab('leaves')}
                  className="group rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 hover:bg-emerald-50/60 dark:hover:bg-emerald-950/30 hover:border-emerald-300 dark:hover:border-emerald-800 p-3 text-left transition-colors cursor-pointer"
                >
                  <div className="flex items-center justify-between">
                    <Calendar className="w-4 h-4 text-emerald-700 dark:text-emerald-400" />
                    <span className="text-xs font-mono tabular-nums font-semibold text-slate-500">
                      {leaves.length}
                    </span>
                  </div>
                  <div className="mt-2 text-xs font-semibold text-slate-900 dark:text-slate-100">
                    {t(lang, 'leaves')}
                  </div>
                </button>
                <button
                  type="button"
                  onClick={() => setActiveTab('workflow')}
                  className="group rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 hover:bg-emerald-50/60 dark:hover:bg-emerald-950/30 hover:border-emerald-300 dark:hover:border-emerald-800 p-3 text-left transition-colors cursor-pointer"
                >
                  <div className="flex items-center justify-between">
                    <GitBranch className="w-4 h-4 text-emerald-700 dark:text-emerald-400" />
                  </div>
                  <div className="mt-2 text-xs font-semibold text-slate-900 dark:text-slate-100">
                    {t(lang, 'activityWorkflow')}
                  </div>
                </button>
                <button
                  type="button"
                  onClick={() => setActiveTab('travel')}
                  className="group rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 hover:bg-emerald-50/60 dark:hover:bg-emerald-950/30 hover:border-emerald-300 dark:hover:border-emerald-800 p-3 text-left transition-colors cursor-pointer"
                >
                  <div className="flex items-center justify-between">
                    <Plane className="w-4 h-4 text-emerald-700 dark:text-emerald-400" />
                  </div>
                  <div className="mt-2 text-xs font-semibold text-slate-900 dark:text-slate-100">
                    {t(lang, 'travelModule')}
                  </div>
                </button>
              </div>
            </section>

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
            {/* Vehicle Logbook */}
            <section className="lg:col-span-7 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 shadow-[0_1px_2px_rgba(15,23,42,0.04)] p-5 space-y-4">
              <div className="flex items-center justify-between">
                <h2 className="text-base font-bold flex items-center gap-2">
                  <Car className="w-4 h-4 text-emerald-600" />
                  <span>{t(lang, 'vehicleLogbook')}</span>
                </h2>
                <button
                  type="button"
                  onClick={handleAutoFillOdoFromGps}
                  className="text-xs font-semibold text-emerald-700 dark:text-emerald-400 hover:underline cursor-pointer"
                >
                  {t(lang, 'autoFillGps')} (+{computedGpsDistanceKm} km)
                </button>
              </div>

              <form onSubmit={(e) => void handleSaveVehicleLog(e)} className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <input
                  type="date"
                  value={vehDate}
                  onChange={(e) => setVehDate(e.target.value)}
                  className="rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/60 dark:bg-slate-950 focus:bg-white dark:focus:bg-slate-950 px-3 py-2 text-sm font-mono"
                />
                <input
                  type="text"
                  required
                  placeholder={t(lang, 'vehicleNo')}
                  value={vehNo}
                  onChange={(e) => setVehNo(e.target.value.toUpperCase())}
                  className="rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/60 dark:bg-slate-950 focus:bg-white dark:focus:bg-slate-950 px-3 py-2 text-sm font-mono uppercase"
                />
                <input
                  type="number"
                  required
                  min={0}
                  placeholder={t(lang, 'startOdo')}
                  value={vehStartOdo}
                  onChange={(e) => setVehStartOdo(e.target.value)}
                  className="rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/60 dark:bg-slate-950 focus:bg-white dark:focus:bg-slate-950 px-3 py-2 text-sm font-mono"
                />
                <input
                  type="number"
                  required
                  min={0}
                  placeholder={t(lang, 'endOdo')}
                  value={vehEndOdo}
                  onChange={(e) => setVehEndOdo(e.target.value)}
                  className="rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/60 dark:bg-slate-950 focus:bg-white dark:focus:bg-slate-950 px-3 py-2 text-sm font-mono"
                />
                <input
                  type="number"
                  min={0}
                  placeholder={t(lang, 'fuelCost')}
                  value={vehFuelCost}
                  onChange={(e) => setVehFuelCost(e.target.value)}
                  className="rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/60 dark:bg-slate-950 focus:bg-white dark:focus:bg-slate-950 px-3 py-2 text-sm font-mono"
                />
                <input
                  type="number"
                  min={0}
                  placeholder={t(lang, 'nextServiceOdo')}
                  value={vehNextService}
                  onChange={(e) => setVehNextService(e.target.value)}
                  className="rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/60 dark:bg-slate-950 focus:bg-white dark:focus:bg-slate-950 px-3 py-2 text-sm font-mono"
                />
                <input
                  type="text"
                  required
                  placeholder={t(lang, 'purpose')}
                  value={vehPurpose}
                  onChange={(e) => setVehPurpose(e.target.value)}
                  className="sm:col-span-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/60 dark:bg-slate-950 focus:bg-white dark:focus:bg-slate-950 px-3 py-2 text-sm"
                />
                <button
                  type="submit"
                  disabled={vehBusy}
                  className="sm:col-span-2 min-h-[42px] rounded-xl bg-[#0F2922] hover:bg-emerald-950 dark:bg-emerald-600 dark:hover:bg-emerald-700 text-white text-sm font-semibold cursor-pointer"
                >
                  {vehBusy ? 'Saving...' : t(lang, 'save')}
                </button>
              </form>

              <div className="divide-y divide-slate-100 dark:divide-slate-800 pt-2">
                {vehicleLogs.slice(0, 8).map((v) => {
                  const serviceDueSoon =
                    typeof v.nextServiceOdo === 'number' && v.nextServiceOdo > 0 && v.endOdo >= v.nextServiceOdo - 200;
                  return (
                    <div key={v.id} className="py-2.5 flex items-center justify-between gap-2 text-xs">
                      <div>
                        <div className="font-semibold font-mono tabular-nums">
                          {v.vehicleNo} · {v.date}
                        </div>
                        <div className="text-slate-500">
                          {v.purpose} ({v.endOdo - v.startOdo} km)
                        </div>
                        {serviceDueSoon && (
                          <div className="text-amber-600 font-semibold mt-0.5">
                            Service Reminder: Due at {v.nextServiceOdo} km
                          </div>
                        )}
                      </div>
                      <div className="font-mono tabular-nums font-semibold">INR {v.fuelCost}</div>
                    </div>
                  );
                })}
              </div>
            </section>

            {/* Offline Map & Preferences */}
            <div className="lg:col-span-5 space-y-5">
              <section className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 shadow-[0_1px_2px_rgba(15,23,42,0.04)] p-5 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <h2 className="text-base font-bold">{t(lang, 'routeTrail')}</h2>
                  <button
                    type="button"
                    onClick={() => void handleRefreshGps()}
                    disabled={gpsRefreshing}
                    className="min-h-[32px] px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 text-emerald-600 ${gpsRefreshing ? 'animate-spin' : ''}`} />
                    <span>Refresh GPS</span>
                  </button>
                </div>
                <OfflineMap
                  center={
                    gpsStatus
                      ? [gpsStatus.lat, gpsStatus.lng]
                      : org.geofences?.[0]
                      ? [org.geofences[0].lat, org.geofences[0].lng]
                      : undefined
                  }
                  autoTrackPoint={gpsStatus ? [gpsStatus.lat, gpsStatus.lng] : null}
                  geofences={org.geofences}
                  routePoints={routeTrailPoints}
                  markers={
                    gpsStatus
                      ? [
                          {
                            userId: profile.uid,
                            name: profile.name,
                            lat: gpsStatus.lat,
                            lng: gpsStatus.lng,
                            accuracy: gpsStatus.accuracy,
                            status: isCheckedIn ? 'checked_in' : 'off_duty',
                            lastUpdateLabel: `Live (±${gpsStatus.accuracy}m)`,
                          },
                        ]
                      : []
                  }
                  heightClass="h-60"
                  lang={lang}
                />
              </section>

              <section className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 shadow-[0_1px_2px_rgba(15,23,42,0.04)] p-5 space-y-2.5">
                <h2 className="text-base font-bold mb-2">Reports &amp; Settings</h2>
                <button
                  type="button"
                  onClick={() => setActiveTab('reports')}
                  className="w-full min-h-[44px] rounded-xl bg-[#0F2922] hover:bg-emerald-950 text-white px-3.5 flex items-center justify-between text-sm font-semibold cursor-pointer"
                >
                  <span className="flex items-center gap-2">
                    <FileSpreadsheet className="w-4 h-4" />
                    <span>{t(lang, 'myReports')} (Excel / Word / PDF)</span>
                  </span>
                  <Download className="w-4 h-4" />
                </button>
                <LanguageSelector lang={lang} onChangeLang={onChangeLang} fullWidth />
                <button
                  type="button"
                  onClick={onToggleDark}
                  className="w-full min-h-[42px] rounded-xl border border-slate-200 dark:border-slate-800 px-3.5 flex items-center justify-between text-sm cursor-pointer"
                >
                  <span className="flex items-center gap-2">
                    {darkMode ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
                    <span>{t(lang, 'darkMode')}</span>
                  </span>
                  <span className="font-semibold">{darkMode ? 'On' : 'Off'}</span>
                </button>
                <button
                  type="button"
                  onClick={onToggleLargeFont}
                  className="w-full min-h-[42px] rounded-xl border border-slate-200 dark:border-slate-800 px-3.5 flex items-center justify-between text-sm cursor-pointer"
                >
                  <span className="flex items-center gap-2">
                    <Type className="w-4 h-4" />
                    <span>{t(lang, 'largeFont')}</span>
                  </span>
                  <span className="font-semibold">{largeFont ? 'Large' : 'Standard'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => void handleEnablePush()}
                  className="w-full min-h-[42px] rounded-xl border border-slate-200 dark:border-slate-800 px-3.5 flex items-center justify-between text-sm cursor-pointer"
                >
                  <span className="flex items-center gap-2">
                    <Bell className="w-4 h-4" />
                    <span>{t(lang, 'enablePush')}</span>
                  </span>
                  <span className="text-xs text-emerald-600 font-semibold">Activate</span>
                </button>
                <button
                  type="button"
                  onClick={() => setShowSyncModal(true)}
                  className="w-full min-h-[42px] rounded-xl border border-slate-200 dark:border-slate-800 px-3.5 flex items-center justify-between text-sm cursor-pointer"
                >
                  <span className="flex items-center gap-2">
                    <Database className="w-4 h-4 text-emerald-600" />
                    <span>Offline Data Sync</span>
                  </span>
                  <span className="text-xs font-semibold text-emerald-700 dark:text-emerald-400">
                    {pendingSyncs > 0 ? `${pendingSyncs} pending` : 'Manage'}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => void handleRevokeOtherSessions()}
                  className="w-full min-h-[42px] rounded-xl border border-amber-300 dark:border-amber-800 px-3.5 flex items-center justify-between text-sm text-amber-800 dark:text-amber-200 cursor-pointer"
                >
                  <span>{t(lang, 'revokeSessions')}</span>
                </button>
                <button
                  type="button"
                  onClick={() => void signOut(auth)}
                  className="w-full min-h-[42px] rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 px-3.5 flex items-center justify-center gap-2 text-sm font-semibold cursor-pointer"
                >
                  <LogOut className="w-4 h-4" />
                  <span>{t(lang, 'signOut')}</span>
                </button>
              </section>
            </div>
            </div>
          </div>
        )}

        {/* TRAVEL APPROVAL, LOG, VEHICLE & TRANSPORT FACILITY TAB */}
        {activeTab === 'travel' && (
          <TravelManagementModule
            org={org}
            profile={profile}
            team={[profile]}
            lang={lang}
            isSupervisorView={false}
            travelRequests={travelRequests}
            vehicleLogs={vehicleLogs}
            transportBookings={transportBookings}
            masterData={orgMasterData}
            onToast={showToastMsg}
          />
        )}

        {/* 5-STEP ACTIVITY WORKFLOW TAB */}
        {activeTab === 'workflow' && (
          <ActivityWorkflowModule
            org={org}
            profile={profile}
            team={[profile]}
            lang={lang}
            isSupervisorView={false}
            projects={projects}
            workflowActivities={workflowActivities}
            masterData={orgMasterData}
            onToast={showToastMsg}
          />
        )}
      </main>

      {/* Mobile Bottom Quick Bar */}
      <nav className="no-print lg:hidden fixed bottom-0 left-0 right-0 z-40 bg-white/95 dark:bg-slate-900/95 backdrop-blur-md border-t border-slate-200 dark:border-slate-800 grid grid-cols-4 h-15 pb-safe shadow-[0_-4px_20px_rgba(15,23,42,0.06)]">
        {[
          { id: 'home' as StaffTab, label: lang === 'mr' ? 'मुख्य' : 'Main', icon: Clock },
          { id: 'reports' as StaffTab, label: lang === 'mr' ? 'रिपोर्ट' : 'Report', icon: FileSpreadsheet },
          { id: 'map' as StaffTab, label: lang === 'mr' ? 'नकाशा' : 'Map', icon: MapIcon },
          { id: 'more' as StaffTab, label: lang === 'mr' ? 'अधिक' : 'More', icon: Menu },
        ].map((item) => {
          const Icon = item.icon;
          const active = activeTopGroup === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setActiveTab(item.id)}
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

      {/* QR Code Site Check-in Scanner Modal */}
      {showQrModal && (
        <QrScannerModal
          lang={lang}
          org={org}
          initialValue={qrInput}
          onConfirmSite={(matched) => {
            setShowQrModal(false);
            setQrInput('');
            void handleAttendanceToggle('qr', {
              id: matched.id,
              name: matched.name,
              lat: matched.lat,
              lng: matched.lng,
            });
          }}
          onClose={() => {
            setShowQrModal(false);
            setQrInput('');
          }}
        />
      )}

      {/* Task Status Update Modal */}
      {selectedTask && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-sm p-4">
          <form
            onSubmit={(e) => void handleUpdateTask(e)}
            className="w-full max-w-md rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 space-y-3.5"
          >
            <h3 className="text-base font-bold">{selectedTask.title}</h3>
            <div>
              <label className="block text-xs font-medium mb-1">{t(lang, 'status')}</label>
              <select
                value={taskStatus}
                onChange={(e) => setTaskStatus(e.target.value as 'pending' | 'in_progress' | 'completed')}
                className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
              >
                <option value="pending">{t(lang, 'pending')}</option>
                <option value="in_progress">{t(lang, 'inProgress')}</option>
                <option value="completed">{t(lang, 'completed')}</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">{t(lang, 'remarks')}</label>
              <textarea
                rows={3}
                value={taskRemarks}
                onChange={(e) => setTaskRemarks(e.target.value)}
                className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Attach Photos (Auto-Watermarked)</label>
              <input
                type="file"
                accept="image/*"
                multiple
                onChange={(e) => setTaskPhotos(Array.from(e.target.files || []).slice(0, 3))}
                className="w-full text-xs"
              />
            </div>
            <div className="flex gap-2 pt-2">
              <button
                type="button"
                onClick={() => setSelectedTask(null)}
                className="flex-1 min-h-[42px] rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-semibold cursor-pointer"
              >
                {t(lang, 'cancel')}
              </button>
              <button
                type="submit"
                disabled={taskBusy}
                className="flex-1 min-h-[42px] rounded-xl bg-emerald-700 text-white text-xs font-semibold cursor-pointer"
              >
                {taskBusy ? 'Saving...' : t(lang, 'save')}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Digital Staff ID Card Modal */}
      {showIdCard && (
        <StaffIdCardModal profile={profile} org={org} lang={lang} onClose={() => setShowIdCard(false)} />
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

      {/* Emergency Alert Confirmation Modal (Amber, Zero Red) */}
      {showSosConfirm && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 backdrop-blur-sm p-4">
          <div className="w-full max-w-sm rounded-2xl bg-white dark:bg-slate-900 border border-amber-200 dark:border-amber-900 p-5 space-y-4">
            <div className="flex items-center gap-2.5 text-amber-700 dark:text-amber-400">
              <ShieldAlert className="w-5 h-5" />
              <h3 className="text-base font-bold">{t(lang, 'sosButton')}</h3>
            </div>
            <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
              {t(lang, 'sosConfirm')}
            </p>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setShowSosConfirm(false)}
                className="flex-1 min-h-[40px] rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-semibold cursor-pointer"
              >
                {t(lang, 'cancel')}
              </button>
              <button
                type="button"
                onClick={() => {
                  setShowSosConfirm(false);
                  void sendLocationPing('sos');
                }}
                className="flex-1 min-h-[40px] rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-semibold cursor-pointer"
              >
                {t(lang, 'sosButton')}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
