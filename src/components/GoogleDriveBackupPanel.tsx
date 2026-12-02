import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CalendarRange,
  CheckCircle2,
  Cloud,
  CloudUpload,
  Database,
  ExternalLink,
  FileDown,
  FileJson,
  FileSpreadsheet,
  FileText,
  FolderOpen,
  HardDrive,
  LogOut,
  RefreshCw,
  ShieldCheck,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import {
  ActivityLog,
  AttendanceRecord,
  AuditLog,
  Language,
  LeaveRequest,
  LocationPing,
  Organization,
  ProjectRecord,
  TaskItem,
  TransportBooking,
  TravelRequest,
  UserProfile,
  VehicleLog,
  WorkflowActivityRecord,
} from '../types';
import {
  buildAllSeparateReports,
  DurationPreset,
  ExportContextMeta,
  formatLocalDateYmd,
  generateExcelReportBlob,
  generatePdfReportBlob,
  generateWordReportBlob,
  resolveDurationPreset,
} from '../lib/reports';
import {
  connectGoogleDrive,
  deleteDriveFile,
  disconnectGoogleDrive,
  DriveFileItem,
  DriveFolderInfo,
  DriveSession,
  ensureOrgDriveFolder,
  formatDriveFileSize,
  getOrgDriveFolderName,
  listOrgDriveFiles,
  subscribeDriveSession,
  uploadBlobToDrive,
} from '../lib/googleDrive';

type BackupFormat = 'excel' | 'json' | 'word' | 'pdf';

interface PendingUploadAction {
  format: BackupFormat;
  fileName: string;
  mimeType: string;
  title: string;
  description: string;
}

interface GoogleDriveBackupPanelProps {
  org: Organization;
  profile: UserProfile;
  lang: Language;
  staffList: UserProfile[];
  attendance: AttendanceRecord[];
  activities: ActivityLog[];
  tasks: TaskItem[];
  leaves: LeaveRequest[];
  vehicles: VehicleLog[];
  locations: LocationPing[];
  travelRequests: TravelRequest[];
  transportBookings: TransportBooking[];
  projects: ProjectRecord[];
  workflowActivities: WorkflowActivityRecord[];
  auditLogs: AuditLog[];
  onToast?: (msg: string) => void;
}

export const GoogleDriveBackupPanel: React.FC<GoogleDriveBackupPanelProps> = ({
  org,
  profile,
  lang,
  staffList,
  attendance,
  activities,
  tasks,
  leaves,
  vehicles,
  locations,
  travelRequests,
  transportBookings,
  projects,
  workflowActivities,
  auditLogs,
  onToast,
}) => {
  const [driveSession, setDriveSession] = useState<DriveSession | null>(null);
  const [connecting, setConnecting] = useState(false);
  const [folder, setFolder] = useState<DriveFolderInfo | null>(null);
  const [files, setFiles] = useState<DriveFileItem[]>([]);
  const [loadingFiles, setLoadingFiles] = useState(false);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Filter state for Excel/Word/PDF report uploads
  const initialRange = useMemo(() => resolveDurationPreset('this_month'), []);
  const [preset, setPreset] = useState<DurationPreset>('this_month');
  const [fromDate, setFromDate] = useState(initialRange.fromDate);
  const [toDate, setToDate] = useState(initialRange.toDate);
  const [staffId, setStaffId] = useState<string>('all');

  // Mandatory explicit confirmation dialogs before any Drive write or delete
  const [pendingUpload, setPendingUpload] = useState<PendingUploadAction | null>(null);
  const [pendingDelete, setPendingDelete] = useState<DriveFileItem | null>(null);

  useEffect(() => {
    return subscribeDriveSession((sess) => {
      setDriveSession(sess);
      if (!sess) {
        setFolder(null);
        setFiles([]);
      }
    });
  }, []);

  const refreshDriveFolderAndFiles = useCallback(async () => {
    setLoadingFiles(true);
    setErrorMsg(null);
    try {
      const targetFolder = await ensureOrgDriveFolder(org.name, org.code);
      setFolder(targetFolder);
      const list = await listOrgDriveFiles(targetFolder.id);
      setFiles(list);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to load Google Drive folder.';
      setErrorMsg(msg);
    } finally {
      setLoadingFiles(false);
    }
  }, [org.name, org.code]);

  useEffect(() => {
    if (driveSession?.accessToken) {
      void refreshDriveFolderAndFiles();
    }
  }, [driveSession?.accessToken, refreshDriveFolderAndFiles]);

  const handleConnectDrive = async () => {
    setConnecting(true);
    setErrorMsg(null);
    try {
      const sess = await connectGoogleDrive();
      onToast?.(
        lang === 'mr'
          ? `Google Drive कनेक्ट झाले (${sess.email})`
          : `Google Drive connected (${sess.email})`
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to connect Google Drive.';
      setErrorMsg(msg);
    } finally {
      setConnecting(false);
    }
  };

  const handlePresetChange = (next: DurationPreset) => {
    setPreset(next);
    if (next !== 'custom') {
      const resolved = resolveDurationPreset(next);
      setFromDate(resolved.fromDate);
      setToDate(resolved.toDate);
    }
  };

  const selectedStaffDisplay = useMemo(() => {
    if (staffId === 'all') return 'All Staff';
    return staffList.find((s) => s.uid === staffId)?.name || 'Staff';
  }, [staffId, staffList]);

  const selectedStaffSlug = useMemo(() => {
    if (staffId === 'all') return 'AllStaff';
    const found = staffList.find((s) => s.uid === staffId);
    return (found?.name || 'Staff').replace(/[^a-zA-Z0-9_-]/g, '_');
  }, [staffId, staffList]);

  const periodTag = useMemo(
    () => (fromDate || toDate ? `${fromDate || 'Start'}_to_${toDate || 'End'}` : 'AllTime'),
    [fromDate, toDate]
  );

  const exportMeta: ExportContextMeta = useMemo(
    () => ({
      orgName: org.name,
      orgCode: org.code,
      staffLabel: selectedStaffDisplay,
      periodLabel: fromDate || toDate ? `${fromDate || 'Start'} to ${toDate || 'Present'}` : 'All Time',
    }),
    [org.name, org.code, selectedStaffDisplay, fromDate, toDate]
  );

  const totalRecordCount =
    staffList.length +
    attendance.length +
    activities.length +
    tasks.length +
    leaves.length +
    vehicles.length +
    locations.length +
    travelRequests.length +
    transportBookings.length +
    projects.length +
    workflowActivities.length;

  const requestUploadConfirmation = (format: BackupFormat) => {
    const stamp = formatLocalDateYmd(new Date());
    const baseName = `SEVA_FIELD_${org.code}_${selectedStaffSlug}_${periodTag}_${stamp}`;

    if (format === 'excel') {
      setPendingUpload({
        format: 'excel',
        fileName: `${baseName}_AllReports.xlsx`,
        mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        title: lang === 'mr' ? 'संपूर्ण NGO Excel बॅकअप (.xlsx)' : 'Complete NGO Excel Workbook (.xlsx)',
        description:
          lang === 'mr'
            ? 'सारांश + सर्व ७ स्वतंत्र शीट्स (हजेरी, अ‍ॅक्टिव्हिटी, टास्क, रजा, वाहन, GPS, वेतन) तुमच्या Google Drive फोल्डरमध्ये सेव्ह होतील.'
            : 'Saves a multi-sheet Excel workbook (Summary + Attendance, Activities, Tasks, Leaves, Vehicle Logs, GPS Locations, and Payroll) to your NGO Google Drive folder.',
      });
      return;
    }

    if (format === 'json') {
      setPendingUpload({
        format: 'json',
        fileName: `SEVA_FIELD_${org.code}_FullDataBackup_${stamp}.json`,
        mimeType: 'application/json',
        title: lang === 'mr' ? 'पूर्ण NGO डेटा बॅकअप (.json)' : 'Complete NGO Full Data Snapshot (.json)',
        description:
          lang === 'mr'
            ? `संस्थेचे सर्व ${totalRecordCount} रेकॉर्ड्स (स्टाफ, हजेरी, अ‍ॅक्टिव्हिटी, टास्क, प्रवास, प्रोजेक्ट्स, वर्कफ्लो, लॉग्स) सुरक्षित JSON फाईल म्हणून सेव्ह होतील.`
            : `Saves a full structured snapshot of all ${totalRecordCount} organization records (team, attendance, activities, tasks, leaves, vehicles, GPS, travel, transport, projects, workflow, audit logs).`,
      });
      return;
    }

    if (format === 'word') {
      setPendingUpload({
        format: 'word',
        fileName: `${baseName}_Report.docx`,
        mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        title: lang === 'mr' ? 'संपूर्ण NGO Word रिपोर्ट (.docx)' : 'Complete NGO Word Report (.docx)',
        description:
          lang === 'mr'
            ? 'सर्व घटकांचा सुबक Word डॉक्युमेंट रिपोर्ट तुमच्या Google Drive फोल्डरमध्ये सेव्ह होईल.'
            : 'Saves a formatted Word document containing all components and section tables to your NGO Google Drive folder.',
      });
      return;
    }

    setPendingUpload({
      format: 'pdf',
      fileName: `${baseName}_Report.pdf`,
      mimeType: 'application/pdf',
      title: lang === 'mr' ? 'संपूर्ण NGO PDF रिपोर्ट (.pdf)' : 'Complete NGO PDF Report (.pdf)',
      description:
        lang === 'mr'
          ? 'मराठी व इंग्रजी सपोर्टसह A4 Landscape PDF रिपोर्ट तुमच्या Google Drive फोल्डरमध्ये सेव्ह होईल.'
          : 'Saves a print-ready A4 Landscape PDF report (with Marathi/Devanagari support) to your NGO Google Drive folder.',
    });
  };

  const executeConfirmedUpload = async () => {
    if (!pendingUpload) return;
    const action = pendingUpload;
    setPendingUpload(null);
    setBusyAction(`upload_${action.format}`);
    setErrorMsg(null);

    try {
      const targetFolder = folder || (await ensureOrgDriveFolder(org.name, org.code));
      if (!folder) setFolder(targetFolder);

      let blob: Blob;

      if (action.format === 'json') {
        const snapshot = {
          exportedAt: new Date().toISOString(),
          exportedBy: {
            uid: profile.uid,
            name: profile.name,
            email: driveSession?.email || '',
            role: profile.role,
          },
          organization: org,
          counts: {
            staff: staffList.length,
            attendance: attendance.length,
            activities: activities.length,
            tasks: tasks.length,
            leaves: leaves.length,
            vehicles: vehicles.length,
            locations: locations.length,
            travelRequests: travelRequests.length,
            transportBookings: transportBookings.length,
            projects: projects.length,
            workflowActivities: workflowActivities.length,
            auditLogs: auditLogs.length,
          },
          data: {
            staffList,
            attendance,
            activities,
            tasks,
            leaves,
            vehicles,
            locations,
            travelRequests,
            transportBookings,
            projects,
            workflowActivities,
            auditLogs,
          },
        };
        blob = new Blob([JSON.stringify(snapshot, null, 2)], {
          type: 'application/json;charset=utf-8',
        });
      } else {
        const allBundle = buildAllSeparateReports(
          {
            org,
            staffList,
            attendance,
            activities,
            tasks,
            leaves,
            vehicles,
            locations,
          },
          { staffId, fromDate, toDate }
        );

        if (action.format === 'excel') {
          blob = generateExcelReportBlob({
            meta: exportMeta,
            report: allBundle.summary,
            separateSections: allBundle.sections,
          });
        } else if (action.format === 'word') {
          blob = await generateWordReportBlob({
            meta: exportMeta,
            report: allBundle.summary,
            separateSections: allBundle.sections,
          });
        } else {
          blob = generatePdfReportBlob({
            meta: exportMeta,
            report: allBundle.summary,
            separateSections: allBundle.sections,
          });
        }
      }

      const uploaded = await uploadBlobToDrive({
        folderId: targetFolder.id,
        fileName: action.fileName,
        blob,
        mimeType: action.mimeType,
      });

      setFiles((prev) => [uploaded, ...prev.filter((f) => f.id !== uploaded.id)]);
      onToast?.(
        lang === 'mr'
          ? `Google Drive वर सेव्ह झाले: ${uploaded.name}`
          : `Saved to Google Drive: ${uploaded.name}`
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Google Drive upload failed.';
      setErrorMsg(msg);
      onToast?.(msg);
    } finally {
      setBusyAction(null);
    }
  };

  const executeConfirmedDelete = async () => {
    if (!pendingDelete) return;
    const target = pendingDelete;
    setPendingDelete(null);
    setBusyAction(`delete_${target.id}`);
    setErrorMsg(null);

    try {
      await deleteDriveFile(target.id);
      setFiles((prev) => prev.filter((f) => f.id !== target.id));
      onToast?.(
        lang === 'mr'
          ? `Google Drive मधून फाईल हटवली: ${target.name}`
          : `Deleted from Google Drive: ${target.name}`
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to delete file from Google Drive.';
      setErrorMsg(msg);
      onToast?.(msg);
    } finally {
      setBusyAction(null);
    }
  };

  const expectedFolderName = getOrgDriveFolderName(org.name, org.code);

  const durationOptions: { id: DurationPreset; label: string }[] = [
    { id: 'today', label: lang === 'mr' ? 'आज' : 'Today' },
    { id: 'last_7_days', label: lang === 'mr' ? 'मागील ७ दिवस' : 'Last 7 Days' },
    { id: 'this_month', label: lang === 'mr' ? 'हा महिना' : 'This Month' },
    { id: 'last_month', label: lang === 'mr' ? 'मागील महिना' : 'Last Month' },
    { id: 'all_time', label: lang === 'mr' ? 'सर्व कालावधी' : 'All Time' },
    { id: 'custom', label: lang === 'mr' ? 'कस्टम' : 'Custom' },
  ];

  return (
    <div className="space-y-4">
      {/* Header Banner */}
      <section className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 overflow-hidden shadow-[0_1px_3px_rgba(15,23,42,0.05)]">
        <div className="bg-[#0D5C4B] dark:bg-[#0A3D32] text-white px-5 py-4 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-white/15 border border-white/25 flex items-center justify-center shrink-0">
              <HardDrive className="w-5 h-5 text-white" />
            </div>
            <div className="min-w-0">
              <h2 className="text-base sm:text-lg font-bold tracking-tight truncate">
                {lang === 'mr'
                  ? 'Google Drive बॅकअप व सेव्ह (Admin)'
                  : 'Admin Google Drive Backup & Save'}
              </h2>
              <p className="text-xs text-teal-100/90 truncate">
                {org.name} ({org.code}) · {lang === 'mr' ? 'प्रत्येक NGO चा स्वतंत्र Drive फोल्डर' : 'Private NGO Folder in Your Own Google Drive'}
              </p>
            </div>
          </div>

          {driveSession && (
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                disabled={loadingFiles}
                onClick={() => void refreshDriveFolderAndFiles()}
                className="min-h-[36px] px-3 rounded-xl bg-white/15 hover:bg-white/25 border border-white/25 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${loadingFiles ? 'animate-spin' : ''}`} />
                <span>{lang === 'mr' ? 'रिफ्रेश' : 'Refresh'}</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  disconnectGoogleDrive();
                  onToast?.(
                    lang === 'mr'
                      ? 'Google Drive सेशन डिस्कनेक्ट केले.'
                      : 'Google Drive session disconnected.'
                  );
                }}
                className="min-h-[36px] px-3 rounded-xl bg-white/10 hover:bg-white/20 border border-white/20 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <LogOut className="w-3.5 h-3.5" />
                <span>{lang === 'mr' ? 'डिस्कनेक्ट' : 'Disconnect'}</span>
              </button>
            </div>
          )}
        </div>

        <div className="p-5 space-y-4">
          {errorMsg && (
            <div className="rounded-xl border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 px-4 py-3 text-xs text-amber-900 dark:text-amber-100 flex items-start gap-2.5">
              <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
              <div className="flex-1">{errorMsg}</div>
              <button
                type="button"
                onClick={() => setErrorMsg(null)}
                className="p-0.5 cursor-pointer shrink-0"
                aria-label="Dismiss error"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {!driveSession ? (
            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 p-5 sm:p-6 flex flex-col md:flex-row md:items-center justify-between gap-5">
              <div className="space-y-2 max-w-xl">
                <div className="inline-flex items-center gap-1.5 text-xs font-bold text-[#0F766E] dark:text-teal-400">
                  <ShieldCheck className="w-4 h-4" />
                  <span>
                    {lang === 'mr'
                      ? 'प्रत्येक NGO Admin साठी स्वतंत्र व सुरक्षित Google Drive स्टोरेज'
                      : 'Dedicated & Isolated Google Drive Storage Per NGO Admin'}
                  </span>
                </div>
                <p className="text-sm text-slate-700 dark:text-slate-200 leading-relaxed">
                  {lang === 'mr'
                    ? `तुमच्या स्वतःच्या Gmail ने Google Drive कनेक्ट करा. अ‍ॅप तुमच्या Drive मध्ये "${expectedFolderName}" नावाचे स्वतंत्र फोल्डर तयार करेल आणि केवळ या अ‍ॅपद्वारे तयार केलेले Excel, Word, PDF व पूर्ण डेटा बॅकअप तिथे सुरक्षित सेव्ह करेल.`
                    : `Connect your own Gmail Google Drive. SEVA FIELD will create a dedicated folder "${expectedFolderName}" in your Drive and only access files created by this app—never touching your personal Drive files.`}
                </p>
                <div className="flex flex-wrap items-center gap-3 pt-1 text-[11px] text-slate-500 dark:text-slate-400">
                  <span className="inline-flex items-center gap-1">
                    <CheckCircle2 className="w-3.5 h-3.5 text-teal-600" />
                    <span>Excel (.xlsx) + 7 Sheets</span>
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <CheckCircle2 className="w-3.5 h-3.5 text-teal-600" />
                    <span>Full NGO JSON Backup</span>
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <CheckCircle2 className="w-3.5 h-3.5 text-teal-600" />
                    <span>Word (.docx) &amp; PDF (.pdf)</span>
                  </span>
                </div>
              </div>

              <div className="shrink-0">
                {/* Official Google Sign-In Button Styling */}
                <button
                  type="button"
                  disabled={connecting}
                  onClick={() => void handleConnectDrive()}
                  className="min-h-[46px] px-5 rounded-xl bg-white hover:bg-slate-50 active:bg-slate-100 text-slate-800 border border-slate-300 shadow-sm text-sm font-semibold inline-flex items-center justify-center gap-3 cursor-pointer disabled:opacity-60 transition-colors"
                >
                  <svg
                    version="1.1"
                    xmlns="http://www.w3.org/2000/svg"
                    viewBox="0 0 48 48"
                    className="w-5 h-5 shrink-0"
                    aria-hidden="true"
                  >
                    <path
                      fill="#EA4335"
                      d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
                    />
                    <path
                      fill="#4285F4"
                      d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"
                    />
                    <path
                      fill="#FBBC05"
                      d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"
                    />
                    <path
                      fill="#34A853"
                      d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"
                    />
                  </svg>
                  <span>
                    {connecting
                      ? lang === 'mr'
                        ? 'कनेक्ट होत आहे...'
                        : 'Connecting...'
                      : lang === 'mr'
                      ? 'Sign in with Google — Drive कनेक्ट करा'
                      : 'Sign in with Google to Connect Drive'}
                  </span>
                </button>
              </div>
            </div>
          ) : (
            <div className="space-y-5">
              {/* Connected Account & Folder Strip */}
              <div className="rounded-xl border border-teal-200 dark:border-teal-900 bg-teal-50/70 dark:bg-teal-950/30 p-3.5 flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-9 h-9 rounded-xl bg-[#0F766E] text-white flex items-center justify-center shrink-0">
                    <Cloud className="w-4 h-4" />
                  </div>
                  <div className="min-w-0">
                    <div className="text-xs font-bold text-slate-900 dark:text-slate-100 truncate">
                      {lang === 'mr' ? 'कनेक्टेड Google खाते:' : 'Connected Google Account:'}{' '}
                      <span className="text-[#0F766E] dark:text-teal-300 font-mono">
                        {driveSession.email}
                      </span>
                    </div>
                    <div className="text-[11px] text-slate-600 dark:text-slate-300 flex items-center gap-1.5 truncate mt-0.5">
                      <FolderOpen className="w-3.5 h-3.5 text-teal-700 dark:text-teal-400 shrink-0" />
                      <span className="truncate font-medium">
                        {folder?.name || expectedFolderName}
                      </span>
                    </div>
                  </div>
                </div>

                {folder?.webViewLink && (
                  <a
                    href={folder.webViewLink}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="min-h-[36px] px-3.5 rounded-xl bg-white dark:bg-slate-900 border border-teal-300 dark:border-teal-800 text-[#0D5C4B] dark:text-teal-300 hover:bg-teal-50 dark:hover:bg-slate-800 text-xs font-bold inline-flex items-center gap-1.5 shrink-0"
                  >
                    <FolderOpen className="w-3.5 h-3.5" />
                    <span>{lang === 'mr' ? 'Google Drive फोल्डर उघडा' : 'Open Folder in Drive'}</span>
                    <ExternalLink className="w-3 h-3" />
                  </a>
                )}
              </div>

              {/* Filter Bar for Report Backups */}
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40 p-3.5 grid grid-cols-1 md:grid-cols-12 gap-3">
                <div className="md:col-span-8 space-y-2">
                  <label className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                    <CalendarRange className="w-3.5 h-3.5" />
                    <span>
                      {lang === 'mr' ? 'रिपोर्ट कालावधी (Excel / Word / PDF साठी)' : 'Report Period (For Excel / Word / PDF)'}
                    </span>
                  </label>
                  <div className="flex flex-wrap gap-1.5">
                    {durationOptions.map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => handlePresetChange(opt.id)}
                        className={`min-h-[32px] px-2.5 rounded-lg text-xs font-medium border cursor-pointer ${
                          preset === opt.id
                            ? 'bg-[#0F766E] text-white border-[#0F766E]'
                            : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                  {preset === 'custom' && (
                    <div className="grid grid-cols-2 gap-2 pt-1">
                      <input
                        type="date"
                        value={fromDate}
                        onChange={(e) => setFromDate(e.target.value)}
                        className="min-h-[36px] rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 text-xs font-mono"
                      />
                      <input
                        type="date"
                        value={toDate}
                        onChange={(e) => setToDate(e.target.value)}
                        className="min-h-[36px] rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 text-xs font-mono"
                      />
                    </div>
                  )}
                </div>

                <div className="md:col-span-4 space-y-2">
                  <label className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                    <Users className="w-3.5 h-3.5" />
                    <span>{lang === 'mr' ? 'स्टाफ निवडा' : 'Select Staff'}</span>
                  </label>
                  <select
                    value={staffId}
                    onChange={(e) => setStaffId(e.target.value)}
                    className="w-full min-h-[38px] rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 text-xs font-semibold"
                  >
                    <option value="all">
                      {lang === 'mr' ? `सर्व स्टाफ (${staffList.length})` : `All Staff (${staffList.length})`}
                    </option>
                    {staffList.map((m) => (
                      <option key={m.uid} value={m.uid}>
                        {m.name} ({m.designation || m.role})
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {/* 4 One-Click Save to Google Drive Action Cards */}
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                <button
                  type="button"
                  disabled={!!busyAction}
                  onClick={() => requestUploadConfirmation('excel')}
                  className="text-left rounded-xl border border-teal-200 dark:border-teal-900 bg-white dark:bg-slate-900 hover:bg-teal-50/50 dark:hover:bg-teal-950/30 p-4 space-y-2 transition-colors cursor-pointer disabled:opacity-60"
                >
                  <div className="w-9 h-9 rounded-lg bg-teal-50 dark:bg-teal-950 text-[#0F766E] dark:text-teal-300 flex items-center justify-center">
                    <FileSpreadsheet className="w-5 h-5" />
                  </div>
                  <div className="text-xs font-bold text-slate-900 dark:text-slate-100">
                    {busyAction === 'upload_excel'
                      ? 'Saving Excel...'
                      : lang === 'mr'
                      ? 'Excel बॅकअप सेव्ह करा (.xlsx)'
                      : 'Save Excel Workbook (.xlsx)'}
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">
                    Summary + 7 separate sheets directly in Drive
                  </div>
                </button>

                <button
                  type="button"
                  disabled={!!busyAction}
                  onClick={() => requestUploadConfirmation('json')}
                  className="text-left rounded-xl border border-blue-200 dark:border-blue-900 bg-white dark:bg-slate-900 hover:bg-blue-50/50 dark:hover:bg-blue-950/30 p-4 space-y-2 transition-colors cursor-pointer disabled:opacity-60"
                >
                  <div className="w-9 h-9 rounded-lg bg-blue-50 dark:bg-blue-950 text-blue-700 dark:text-blue-300 flex items-center justify-center">
                    <FileJson className="w-5 h-5" />
                  </div>
                  <div className="text-xs font-bold text-slate-900 dark:text-slate-100">
                    {busyAction === 'upload_json'
                      ? 'Saving Full Backup...'
                      : lang === 'mr'
                      ? 'पूर्ण डेटा बॅकअप (.json)'
                      : 'Full NGO Data Backup (.json)'}
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">
                    All {totalRecordCount} records across all modules
                  </div>
                </button>

                <button
                  type="button"
                  disabled={!!busyAction}
                  onClick={() => requestUploadConfirmation('word')}
                  className="text-left rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800/60 p-4 space-y-2 transition-colors cursor-pointer disabled:opacity-60"
                >
                  <div className="w-9 h-9 rounded-lg bg-blue-50 dark:bg-blue-950 text-blue-700 dark:text-blue-300 flex items-center justify-center">
                    <FileText className="w-5 h-5" />
                  </div>
                  <div className="text-xs font-bold text-slate-900 dark:text-slate-100">
                    {busyAction === 'upload_word'
                      ? 'Saving Word...'
                      : lang === 'mr'
                      ? 'Word रिपोर्ट सेव्ह करा (.docx)'
                      : 'Save Word Report (.docx)'}
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">
                    Formatted multi-section NGO document
                  </div>
                </button>

                <button
                  type="button"
                  disabled={!!busyAction}
                  onClick={() => requestUploadConfirmation('pdf')}
                  className="text-left rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800/60 p-4 space-y-2 transition-colors cursor-pointer disabled:opacity-60"
                >
                  <div className="w-9 h-9 rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-800 dark:text-slate-200 flex items-center justify-center">
                    <FileDown className="w-5 h-5" />
                  </div>
                  <div className="text-xs font-bold text-slate-900 dark:text-slate-100">
                    {busyAction === 'upload_pdf'
                      ? 'Saving PDF...'
                      : lang === 'mr'
                      ? 'PDF रिपोर्ट सेव्ह करा (.pdf)'
                      : 'Save PDF Report (.pdf)'}
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">
                    Print-ready A4 PDF with Marathi support
                  </div>
                </button>
              </div>
            </div>
          )}
        </div>
      </section>

      {/* Saved Files in Admin's Google Drive Folder */}
      {driveSession && (
        <section className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 p-5 space-y-3 shadow-[0_1px_2px_rgba(15,23,42,0.04)]">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Database className="w-4 h-4 text-[#0F766E]" />
              <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                {lang === 'mr'
                  ? `तुमच्या Google Drive मधील सेव्ह फाईल्स (${files.length})`
                  : `Saved Backups in Your NGO Drive Folder (${files.length})`}
              </h3>
            </div>
            {loadingFiles && (
              <span className="text-xs text-slate-500 font-medium">Loading...</span>
            )}
          </div>

          {files.length === 0 ? (
            <div className="rounded-xl border border-dashed border-slate-300 dark:border-slate-700 p-6 text-center text-xs text-slate-500 dark:text-slate-400">
              {lang === 'mr'
                ? 'अद्याप या NGO फोल्डरमध्ये कोणताही बॅकअप सेव्ह केलेला नाही. वरील कोणत्याही पर्यायावर क्लिक करून तुमचा पहिला बॅकअप Google Drive मध्ये सेव्ह करा.'
                : 'No backup files saved in this NGO folder yet. Choose Excel, JSON, Word, or PDF above to save your first backup to Google Drive.'}
            </div>
          ) : (
            <div className="divide-y divide-slate-100 dark:divide-slate-800 border border-slate-200/80 dark:border-slate-800 rounded-xl overflow-hidden">
              {files.map((file) => (
                <div
                  key={file.id}
                  className="px-3.5 py-3 flex flex-wrap items-center justify-between gap-3 bg-white dark:bg-slate-900 hover:bg-slate-50/70 dark:hover:bg-slate-800/40"
                >
                  <div className="min-w-0 flex-1">
                    <div className="text-xs sm:text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                      {file.name}
                    </div>
                    <div className="text-[11px] text-slate-500 font-mono mt-0.5 flex flex-wrap items-center gap-2">
                      <span>{formatDriveFileSize(file.size)}</span>
                      <span>·</span>
                      <span>
                        {file.modifiedTime
                          ? new Date(file.modifiedTime).toLocaleString()
                          : 'Just now'}
                      </span>
                    </div>
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    {file.webViewLink && (
                      <a
                        href={file.webViewLink}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="min-h-[34px] px-3 rounded-lg bg-teal-50 dark:bg-teal-950/60 border border-teal-200 dark:border-teal-800 text-[#0D5C4B] dark:text-teal-300 text-xs font-semibold inline-flex items-center gap-1"
                      >
                        <span>{lang === 'mr' ? 'उघडा' : 'Open'}</span>
                        <ExternalLink className="w-3 h-3" />
                      </a>
                    )}
                    <button
                      type="button"
                      disabled={busyAction === `delete_${file.id}`}
                      onClick={() => setPendingDelete(file)}
                      className="min-h-[34px] px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-amber-50 dark:hover:bg-amber-950/40 text-slate-600 dark:text-slate-300 hover:text-amber-800 dark:hover:text-amber-300 text-xs font-semibold inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                      title={lang === 'mr' ? 'Drive मधून हटवा' : 'Delete from Google Drive'}
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span className="hidden sm:inline">
                        {lang === 'mr' ? 'हटवा' : 'Delete'}
                      </span>
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      {/* Explicit Confirmation Modal Before Uploading to Google Drive */}
      {pendingUpload && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/55 backdrop-blur-xs p-4">
          <div className="w-full max-w-md rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden">
            <div className="bg-[#0D5C4B] text-white px-5 py-3.5 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 font-bold text-sm">
                <CloudUpload className="w-4 h-4" />
                <span>
                  {lang === 'mr' ? 'Google Drive सेव्ह पुष्टी करा' : 'Confirm Save to Google Drive'}
                </span>
              </div>
              <button
                type="button"
                onClick={() => setPendingUpload(null)}
                className="p-1 rounded-lg hover:bg-white/15 cursor-pointer"
                aria-label="Close"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-3 text-xs">
              <div className="font-bold text-sm text-slate-900 dark:text-slate-100">
                {pendingUpload.title}
              </div>
              <p className="text-slate-600 dark:text-slate-300 leading-relaxed">
                {pendingUpload.description}
              </p>

              <div className="rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 p-3 space-y-1.5 font-mono text-[11px]">
                <div className="flex justify-between gap-2">
                  <span className="text-slate-500">Account:</span>
                  <span className="font-semibold text-slate-800 dark:text-slate-200 truncate">
                    {driveSession?.email}
                  </span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-slate-500">Folder:</span>
                  <span className="font-semibold text-slate-800 dark:text-slate-200 truncate">
                    {folder?.name || expectedFolderName}
                  </span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-slate-500">File:</span>
                  <span className="font-semibold text-[#0F766E] dark:text-teal-300 truncate">
                    {pendingUpload.fileName}
                  </span>
                </div>
              </div>

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setPendingUpload(null)}
                  className="min-h-[40px] px-4 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 cursor-pointer"
                >
                  {lang === 'mr' ? 'रद्द करा' : 'Cancel'}
                </button>
                <button
                  type="button"
                  onClick={() => void executeConfirmedUpload()}
                  className="min-h-[40px] px-4 rounded-xl bg-[#0F766E] hover:bg-[#0D5C4B] text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <CloudUpload className="w-4 h-4" />
                  <span>{lang === 'mr' ? 'पुष्टी करा व Drive मध्ये सेव्ह करा' : 'Confirm & Save to Drive'}</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Explicit Confirmation Modal Before Deleting a File from Google Drive */}
      {pendingDelete && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/55 backdrop-blur-xs p-4">
          <div className="w-full max-w-md rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden">
            <div className="bg-amber-600 text-white px-5 py-3.5 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 font-bold text-sm">
                <AlertTriangle className="w-4 h-4" />
                <span>
                  {lang === 'mr' ? 'Google Drive फाईल हटवायची का?' : 'Delete File from Google Drive?'}
                </span>
              </div>
              <button
                type="button"
                onClick={() => setPendingDelete(null)}
                className="p-1 rounded-lg hover:bg-white/15 cursor-pointer"
                aria-label="Close"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-3 text-xs">
              <p className="text-slate-700 dark:text-slate-200 leading-relaxed">
                {lang === 'mr'
                  ? 'तुम्हाला खालील बॅकअप फाईल तुमच्या Google Drive मधून कायमस्वरूपी हटवायची आहे का? ही क्रिया पूर्ववत करता येणार नाही.'
                  : 'Are you sure you want to permanently delete the following backup file from your Google Drive? This action cannot be undone.'}
              </p>

              <div className="rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 p-3 font-mono text-[11px] font-semibold text-amber-950 dark:text-amber-100 break-all">
                {pendingDelete.name}
              </div>

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setPendingDelete(null)}
                  className="min-h-[40px] px-4 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 cursor-pointer"
                >
                  {lang === 'mr' ? 'रद्द करा' : 'Cancel'}
                </button>
                <button
                  type="button"
                  onClick={() => void executeConfirmedDelete()}
                  className="min-h-[40px] px-4 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Trash2 className="w-4 h-4" />
                  <span>{lang === 'mr' ? 'होय, कायमचे हटवा' : 'Confirm Delete'}</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
