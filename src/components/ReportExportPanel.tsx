import React, { useEffect, useMemo, useState } from 'react';
import {
  CalendarRange,
  CloudUpload,
  Download,
  FileDown,
  FileSpreadsheet,
  FileText,
  Layers,
  Users,
} from 'lucide-react';
import {
  ActivityLog,
  AttendanceRecord,
  Language,
  LeaveRequest,
  LocationPing,
  Organization,
  TaskItem,
  UserProfile,
  VehicleLog,
} from '../types';
import { t } from '../lib/i18n';
import {
  buildAllSeparateReports,
  buildComponentReport,
  downloadCsvFile,
  downloadExcelReport,
  downloadPdfReport,
  downloadWordReport,
  DurationPreset,
  ExportContextMeta,
  ReportComponent,
  resolveDurationPreset,
  SeparateReportComponent,
} from '../lib/reports';

interface ReportExportPanelProps {
  mode: 'admin' | 'staff';
  lang: Language;
  org: Organization;
  currentUser: UserProfile;
  staffList: UserProfile[];
  attendance: AttendanceRecord[];
  activities: ActivityLog[];
  tasks: TaskItem[];
  leaves: LeaveRequest[];
  vehicles: VehicleLog[];
  locations: LocationPing[];
  initialComponent?: ReportComponent;
  initialStaffId?: string;
  onDownloaded?: (msg: string) => void;
  onOpenDriveBackup?: () => void;
}

export const ReportExportPanel: React.FC<ReportExportPanelProps> = ({
  mode,
  lang,
  org,
  currentUser,
  staffList,
  attendance,
  activities,
  tasks,
  leaves,
  vehicles,
  locations,
  initialComponent,
  initialStaffId,
  onDownloaded,
  onOpenDriveBackup,
}) => {
  const initialRange = useMemo(() => resolveDurationPreset('this_month'), []);
  const [component, setComponent] = useState<ReportComponent>(initialComponent || 'all');
  const [preset, setPreset] = useState<DurationPreset>('this_month');
  const [fromDate, setFromDate] = useState<string>(initialRange.fromDate);
  const [toDate, setToDate] = useState<string>(initialRange.toDate);
  const [staffId, setStaffId] = useState<string>(
    mode === 'staff' ? currentUser.uid : initialStaffId || 'all'
  );
  const [exportBusy, setExportBusy] = useState<string | null>(null);

  useEffect(() => {
    if (initialComponent) {
      setComponent(initialComponent);
    }
  }, [initialComponent]);

  useEffect(() => {
    if (mode === 'admin' && initialStaffId) {
      setStaffId(initialStaffId);
    }
  }, [mode, initialStaffId]);

  const effectiveStaffId = mode === 'staff' ? currentUser.uid : staffId;

  const handlePresetChange = (next: DurationPreset) => {
    setPreset(next);
    if (next !== 'custom') {
      const resolved = resolveDurationPreset(next);
      setFromDate(resolved.fromDate);
      setToDate(resolved.toDate);
    }
  };

  const dataBundle = useMemo(
    () => ({
      org,
      staffList: mode === 'staff' ? [currentUser] : staffList,
      attendance,
      activities,
      tasks,
      leaves,
      vehicles,
      locations,
    }),
    [org, mode, currentUser, staffList, attendance, activities, tasks, leaves, vehicles, locations]
  );

  const allBundle = useMemo(
    () =>
      buildAllSeparateReports(dataBundle, {
        staffId: effectiveStaffId,
        fromDate,
        toDate,
      }),
    [dataBundle, effectiveStaffId, fromDate, toDate]
  );

  const report = useMemo(() => {
    if (component === 'all') return allBundle.summary;
    return (
      allBundle.sections.find((s) => s.component === component)?.report ||
      buildComponentReport(dataBundle, {
        component,
        staffId: effectiveStaffId,
        fromDate,
        toDate,
      })
    );
  }, [component, allBundle, dataBundle, effectiveStaffId, fromDate, toDate]);

  const componentOptions: { id: ReportComponent; label: string }[] = [
    { id: 'all', label: t(lang, 'allComponents') },
    { id: 'attendance', label: t(lang, 'attendanceReport') },
    { id: 'activities', label: t(lang, 'activitiesReport') },
    { id: 'tasks', label: t(lang, 'tasksReport') },
    { id: 'leaves', label: t(lang, 'leavesReport') },
    { id: 'vehicles', label: t(lang, 'vehiclesReport') },
    { id: 'locations', label: t(lang, 'locationsReport') },
    { id: 'payroll', label: t(lang, 'payrollReport') },
  ];

  const durationOptions: { id: DurationPreset; label: string }[] = [
    { id: 'today', label: t(lang, 'today') },
    { id: 'last_7_days', label: t(lang, 'last7Days') },
    { id: 'this_month', label: t(lang, 'thisMonth') },
    { id: 'last_month', label: t(lang, 'lastMonth') },
    { id: 'all_time', label: t(lang, 'allTime') },
    { id: 'custom', label: t(lang, 'customRange') },
  ];

  const selectedStaffName = useMemo(() => {
    if (effectiveStaffId === 'all') return 'AllStaff';
    const found = staffList.find((s) => s.uid === effectiveStaffId) || currentUser;
    return found.name.replace(/[^a-zA-Z0-9_-]/g, '_');
  }, [effectiveStaffId, staffList, currentUser]);

  const selectedStaffDisplay = useMemo(() => {
    if (effectiveStaffId === 'all') return 'All Staff';
    const found = staffList.find((s) => s.uid === effectiveStaffId) || currentUser;
    return found.name;
  }, [effectiveStaffId, staffList, currentUser]);

  const periodTag = useMemo(
    () => (fromDate || toDate ? `${fromDate || 'start'}_to_${toDate || 'end'}` : 'AllTime'),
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

  const runExport = async (
    format: 'excel' | 'word' | 'pdf' | 'csv',
    targetComponent: ReportComponent = component
  ) => {
    const busyKey = `${format}_${targetComponent}`;
    setExportBusy(busyKey);
    try {
      const isAll = targetComponent === 'all';
      const targetReport = isAll
        ? allBundle.summary
        : allBundle.sections.find((s) => s.component === targetComponent)?.report || report;
      const separateSections = isAll ? allBundle.sections : undefined;
      const baseName = `SEVA_FIELD_${org.code}_${targetComponent}_${selectedStaffName}_${periodTag}`;

      if (format === 'excel') {
        downloadExcelReport({
          filename: `${baseName}.xlsx`,
          meta: exportMeta,
          report: targetReport,
          separateSections,
        });
        onDownloaded?.(
          isAll
            ? `Excel (.xlsx) downloaded with Summary + all 7 separate sheets.`
            : `Excel downloaded: ${targetReport.title} (${targetReport.rows.length} rows).`
        );
      } else if (format === 'word') {
        await downloadWordReport({
          filename: `${baseName}.docx`,
          meta: exportMeta,
          report: targetReport,
          separateSections,
        });
        onDownloaded?.(
          isAll
            ? `Word (.docx) downloaded with all components & separate sections.`
            : `Word downloaded: ${targetReport.title} (${targetReport.rows.length} rows).`
        );
      } else if (format === 'pdf') {
        downloadPdfReport({
          filename: `${baseName}.pdf`,
          meta: exportMeta,
          report: targetReport,
          separateSections,
        });
        onDownloaded?.(
          isAll
            ? `PDF downloaded with all components & separate sections.`
            : `PDF downloaded: ${targetReport.title} (${targetReport.rows.length} rows).`
        );
      } else {
        downloadCsvFile(`${baseName}.csv`, targetReport.headers, targetReport.rows);
        onDownloaded?.(`CSV downloaded: ${targetReport.title} (${targetReport.rows.length} rows).`);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Report export failed.';
      onDownloaded?.(`Download error: ${msg}`);
    } finally {
      setExportBusy(null);
    }
  };

  const handleDownloadAllSeparateFiles = async (format: 'excel' | 'word' | 'pdf') => {
    const busyKey = `batch_${format}`;
    setExportBusy(busyKey);
    try {
      const nonEmpty = allBundle.sections.filter((s) => s.report.rows.length > 0);
      const targets = nonEmpty.length > 0 ? nonEmpty : allBundle.sections;
      for (let i = 0; i < targets.length; i++) {
        const sec = targets[i];
        const baseName = `SEVA_FIELD_${org.code}_${sec.component}_${selectedStaffName}_${periodTag}`;
        if (format === 'excel') {
          downloadExcelReport({ filename: `${baseName}.xlsx`, meta: exportMeta, report: sec.report });
        } else if (format === 'word') {
          await downloadWordReport({ filename: `${baseName}.docx`, meta: exportMeta, report: sec.report });
        } else {
          downloadPdfReport({ filename: `${baseName}.pdf`, meta: exportMeta, report: sec.report });
        }
        if (i < targets.length - 1) {
          await new Promise((r) => setTimeout(r, 320));
        }
      }
      onDownloaded?.(`Downloaded ${targets.length} separate ${format.toUpperCase()} report files.`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Separate batch export failed.';
      onDownloaded?.(`Download error: ${msg}`);
    } finally {
      setExportBusy(null);
    }
  };

  const componentLabelMap: Record<SeparateReportComponent, string> = {
    attendance: t(lang, 'attendanceReport'),
    activities: t(lang, 'activitiesReport'),
    tasks: t(lang, 'tasksReport'),
    leaves: t(lang, 'leavesReport'),
    vehicles: t(lang, 'vehiclesReport'),
    locations: t(lang, 'locationsReport'),
    payroll: t(lang, 'payrollReport'),
  };

  return (
    <section className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4 sm:p-5 space-y-4">
      <div className="no-print flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
        <div>
          <h2 className="text-base font-bold flex items-center gap-2">
            <FileSpreadsheet className="w-4 h-4 text-emerald-600" />
            <span>{mode === 'admin' ? t(lang, 'reports') : t(lang, 'myReports')}</span>
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            {mode === 'admin'
              ? 'Download All Components (multi-sheet / multi-section) or Separate Component reports in Excel, Word & PDF.'
              : 'Download your own field reports (All Components or Separate) in Excel, Word & PDF.'}
          </p>
        </div>

        {/* Direct Download Buttons: Excel (.xlsx), Word (.docx), PDF (.pdf), CSV */}
        <div className="grid grid-cols-2 sm:flex sm:flex-wrap items-center gap-2 w-full lg:w-auto">
          <button
            type="button"
            disabled={!!exportBusy}
            onClick={() => void runExport('excel')}
            className="min-h-[42px] px-3.5 rounded-xl bg-emerald-700 hover:bg-emerald-800 disabled:opacity-60 text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap shadow-xs"
          >
            <FileSpreadsheet className="w-4 h-4" />
            <span>{exportBusy === `excel_${component}` ? 'Exporting...' : 'Excel (.xlsx)'}</span>
          </button>
          <button
            type="button"
            disabled={!!exportBusy}
            onClick={() => void runExport('word')}
            className="min-h-[42px] px-3.5 rounded-xl bg-blue-700 hover:bg-blue-800 disabled:opacity-60 text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap shadow-xs"
          >
            <FileText className="w-4 h-4" />
            <span>{exportBusy === `word_${component}` ? 'Exporting...' : 'Word (.docx)'}</span>
          </button>
          <button
            type="button"
            disabled={!!exportBusy}
            onClick={() => void runExport('pdf')}
            className="min-h-[42px] px-3.5 rounded-xl bg-[#0F2922] hover:bg-emerald-950 disabled:opacity-60 text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap shadow-xs"
          >
            <FileDown className="w-4 h-4" />
            <span>{exportBusy === `pdf_${component}` ? 'Exporting...' : 'PDF (.pdf)'}</span>
          </button>
          <button
            type="button"
            disabled={!!exportBusy}
            onClick={() => void runExport('csv')}
            className="min-h-[42px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-60 text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5" />
            <span>CSV</span>
          </button>
          {mode === 'admin' && onOpenDriveBackup && (
            <button
              type="button"
              onClick={onOpenDriveBackup}
              className="col-span-2 sm:col-span-1 min-h-[42px] px-3.5 rounded-xl bg-[#0F766E] hover:bg-[#0D5C4B] text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap shadow-xs"
            >
              <CloudUpload className="w-4 h-4" />
              <span>{lang === 'mr' ? 'Google Drive सेव्ह' : 'Save to Drive'}</span>
            </button>
          )}
        </div>
      </div>

      {/* Component Selector */}
      <div className="no-print space-y-1.5">
        <label className="block text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
          1. {t(lang, 'componentLabel')}
        </label>
        <div className="flex flex-wrap gap-1.5">
          {componentOptions.map((opt) => {
            const active = component === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                onClick={() => setComponent(opt.id)}
                className={`min-h-[36px] px-3 rounded-xl text-xs font-semibold border transition-colors cursor-pointer whitespace-nowrap ${
                  active
                    ? 'bg-[#0F2922] text-white border-[#0F2922]'
                    : 'bg-slate-50 dark:bg-slate-950 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800'
                }`}
              >
                {opt.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Duration & Staff Filter Row */}
      <div className="no-print grid grid-cols-1 md:grid-cols-12 gap-3 pt-1">
        <div className={mode === 'admin' ? 'md:col-span-8 space-y-1.5' : 'md:col-span-12 space-y-1.5'}>
          <label className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
            <CalendarRange className="w-3.5 h-3.5" />
            <span>2. {t(lang, 'durationLabel')}</span>
          </label>
          <div className="flex flex-wrap gap-1.5">
            {durationOptions.map((opt) => {
              const active = preset === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => handlePresetChange(opt.id)}
                  className={`min-h-[34px] px-2.5 rounded-lg text-xs font-medium border transition-colors cursor-pointer whitespace-nowrap ${
                    active
                      ? 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-200 border-emerald-400 dark:border-emerald-700 font-semibold'
                      : 'bg-white dark:bg-slate-950 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700'
                  }`}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>
          <div className="grid grid-cols-2 gap-2 pt-1">
            <div>
              <label className="block text-[11px] text-slate-500 mb-0.5">{t(lang, 'fromDate')}</label>
              <input
                type="date"
                value={fromDate}
                onChange={(e) => {
                  setPreset('custom');
                  setFromDate(e.target.value);
                }}
                className="w-full min-h-[38px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-1.5 text-xs font-mono"
              />
            </div>
            <div>
              <label className="block text-[11px] text-slate-500 mb-0.5">{t(lang, 'toDate')}</label>
              <input
                type="date"
                value={toDate}
                onChange={(e) => {
                  setPreset('custom');
                  setToDate(e.target.value);
                }}
                className="w-full min-h-[38px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-1.5 text-xs font-mono"
              />
            </div>
          </div>
        </div>

        {mode === 'admin' && (
          <div className="md:col-span-4 space-y-1.5">
            <label className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
              <Users className="w-3.5 h-3.5" />
              <span>3. {t(lang, 'selectStaff')}</span>
            </label>
            <select
              value={staffId}
              onChange={(e) => setStaffId(e.target.value)}
              className="w-full min-h-[40px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs font-medium"
            >
              <option value="all">{t(lang, 'allStaff')} ({staffList.length})</option>
              {staffList.map((m) => (
                <option key={m.uid} value={m.uid}>
                  {m.name} ({m.designation || m.role})
                </option>
              ))}
            </select>
          </div>
        )}
      </div>

      {/* Metrics Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-5 gap-2.5 pt-1">
        {report.metrics.map((m) => (
          <div
            key={m.label}
            className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 px-3 py-2.5"
          >
            <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">{m.label}</div>
            <div className="text-base font-bold font-mono tabular-nums mt-0.5">{m.value}</div>
          </div>
        ))}
      </div>

      {/* Preview Table */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 overflow-hidden">
        {report.rows.length === 0 ? (
          <div className="p-8 text-center text-xs text-slate-500 dark:text-slate-400">
            No records match this component and duration. Try selecting <strong>This Month</strong> or <strong>All Time</strong>.
          </div>
        ) : (
          <div className="overflow-x-auto max-h-[360px]">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 dark:bg-slate-800/70 text-slate-500 dark:text-slate-300 sticky top-0">
                <tr>
                  {report.headers.map((h) => (
                    <th key={h} className="py-2.5 px-3 font-semibold whitespace-nowrap">
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {report.rows.slice(0, 120).map((row, idx) => (
                  <tr key={idx} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                    {row.map((cell, cIdx) => (
                      <td
                        key={cIdx}
                        className="py-2 px-3 text-slate-700 dark:text-slate-200 max-w-[240px] truncate tabular-nums"
                        title={String(cell)}
                      >
                        {cell}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {report.rows.length > 120 && (
          <div className="no-print px-3 py-2 bg-slate-50 dark:bg-slate-800/50 border-t border-slate-200 dark:border-slate-800 text-[11px] text-slate-500">
            Showing first 120 of {report.rows.length} rows in preview. Downloaded Excel / Word / PDF contains all {report.rows.length} rows.
          </div>
        )}
      </div>

      {/* Separate Component Quick Downloads (Individual Component-wise Excel / Word / PDF) */}
      <div className="no-print rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 p-3.5 sm:p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Layers className="w-4 h-4 text-emerald-600 shrink-0" />
            <div>
              <div className="text-xs font-bold text-slate-900 dark:text-slate-100">
                Separate Component Downloads (स्वतंत्र घटकनिहाय डाउनलोड)
              </div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400">
                Download each component individually or export all active separate files at once.
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              disabled={!!exportBusy}
              onClick={() => void handleDownloadAllSeparateFiles('excel')}
              className="min-h-[34px] px-2.5 rounded-lg bg-emerald-50 dark:bg-emerald-950/60 border border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-200 text-[11px] font-semibold cursor-pointer whitespace-nowrap disabled:opacity-50"
            >
              {exportBusy === 'batch_excel' ? 'Exporting...' : 'All Separate Excel'}
            </button>
            <button
              type="button"
              disabled={!!exportBusy}
              onClick={() => void handleDownloadAllSeparateFiles('word')}
              className="min-h-[34px] px-2.5 rounded-lg bg-blue-50 dark:bg-blue-950/60 border border-blue-200 dark:border-blue-800 text-blue-800 dark:text-blue-200 text-[11px] font-semibold cursor-pointer whitespace-nowrap disabled:opacity-50"
            >
              {exportBusy === 'batch_word' ? 'Exporting...' : 'All Separate Word'}
            </button>
            <button
              type="button"
              disabled={!!exportBusy}
              onClick={() => void handleDownloadAllSeparateFiles('pdf')}
              className="min-h-[34px] px-2.5 rounded-lg bg-slate-200/80 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 text-slate-800 dark:text-slate-100 text-[11px] font-semibold cursor-pointer whitespace-nowrap disabled:opacity-50"
            >
              {exportBusy === 'batch_pdf' ? 'Exporting...' : 'All Separate PDF'}
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-2">
          {allBundle.sections.map((sec) => (
            <div
              key={sec.component}
              className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 px-3 py-2.5 flex items-center justify-between gap-2"
            >
              <div className="min-w-0">
                <div className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                  {componentLabelMap[sec.component]}
                </div>
                <div className="text-[11px] font-mono text-slate-500">
                  {sec.report.rows.length} row(s)
                </div>
              </div>
              <div className="flex items-center gap-1 shrink-0">
                <button
                  type="button"
                  disabled={!!exportBusy}
                  onClick={() => void runExport('excel', sec.component)}
                  className="min-h-[32px] px-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-semibold cursor-pointer disabled:opacity-50"
                  title="Download Excel (.xlsx)"
                >
                  XLS
                </button>
                <button
                  type="button"
                  disabled={!!exportBusy}
                  onClick={() => void runExport('word', sec.component)}
                  className="min-h-[32px] px-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-[11px] font-semibold cursor-pointer disabled:opacity-50"
                  title="Download Word (.docx)"
                >
                  DOC
                </button>
                <button
                  type="button"
                  disabled={!!exportBusy}
                  onClick={() => void runExport('pdf', sec.component)}
                  className="min-h-[32px] px-2 rounded-lg bg-slate-800 hover:bg-slate-900 dark:bg-slate-700 text-white text-[11px] font-semibold cursor-pointer disabled:opacity-50"
                  title="Download PDF (.pdf)"
                >
                  PDF
                </button>
              </div>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
};
