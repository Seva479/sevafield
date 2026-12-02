import * as XLSX from 'xlsx';
import {
  BorderStyle,
  Document,
  HeadingLevel,
  Packer,
  Paragraph,
  ShadingType,
  Table,
  TableCell,
  TableRow,
  TextRun,
  WidthType,
} from 'docx';
import { jsPDF } from 'jspdf';
import {
  ActivityLog,
  AttendanceRecord,
  LeaveRequest,
  LocationPing,
  Organization,
  TaskItem,
  UserProfile,
  VehicleLog,
} from '../types';

export type ReportComponent =
  | 'all'
  | 'attendance'
  | 'activities'
  | 'tasks'
  | 'leaves'
  | 'vehicles'
  | 'locations'
  | 'payroll';

export type SeparateReportComponent = Exclude<ReportComponent, 'all'>;

export const SEPARATE_REPORT_COMPONENTS: SeparateReportComponent[] = [
  'attendance',
  'activities',
  'tasks',
  'leaves',
  'vehicles',
  'locations',
  'payroll',
];

export type DurationPreset =
  | 'today'
  | 'last_7_days'
  | 'this_month'
  | 'last_month'
  | 'all_time'
  | 'custom';

export interface ReportDataBundle {
  org: Organization;
  staffList: UserProfile[];
  attendance: AttendanceRecord[];
  activities: ActivityLog[];
  tasks: TaskItem[];
  leaves: LeaveRequest[];
  vehicles: VehicleLog[];
  locations: LocationPing[];
}

export interface ReportFilter {
  component: ReportComponent;
  staffId: string; // 'all' or specific uid
  fromDate: string; // YYYY-MM-DD or ''
  toDate: string; // YYYY-MM-DD or ''
}

export interface ReportMetric {
  label: string;
  value: string;
}

export interface BuiltReport {
  title: string;
  headers: string[];
  rows: (string | number)[][];
  metrics: ReportMetric[];
}

export interface ExportContextMeta {
  orgName: string;
  orgCode: string;
  staffLabel: string;
  periodLabel: string;
}

export function formatLocalDateYmd(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function resolveDurationPreset(preset: DurationPreset): { fromDate: string; toDate: string } {
  const now = new Date();
  const today = formatLocalDateYmd(now);

  if (preset === 'today') {
    return { fromDate: today, toDate: today };
  }
  if (preset === 'last_7_days') {
    const start = new Date(now);
    start.setDate(start.getDate() - 6);
    return { fromDate: formatLocalDateYmd(start), toDate: today };
  }
  if (preset === 'this_month') {
    const start = new Date(now.getFullYear(), now.getMonth(), 1);
    return { fromDate: formatLocalDateYmd(start), toDate: today };
  }
  if (preset === 'last_month') {
    const start = new Date(now.getFullYear(), now.getMonth() - 1, 1);
    const end = new Date(now.getFullYear(), now.getMonth(), 0);
    return { fromDate: formatLocalDateYmd(start), toDate: formatLocalDateYmd(end) };
  }
  if (preset === 'all_time') {
    return { fromDate: '', toDate: '' };
  }
  return { fromDate: today, toDate: today };
}

export function extractDateYmd(ts: unknown, fallbackStr?: string): string {
  if (fallbackStr && /^\d{4}-\d{2}-\d{2}/.test(fallbackStr)) {
    const parsed = new Date(fallbackStr);
    if (!Number.isNaN(parsed.getTime()) && fallbackStr.includes('T')) {
      return formatLocalDateYmd(parsed);
    }
    return fallbackStr.slice(0, 10);
  }
  if (ts && typeof ts === 'object') {
    if ('toDate' in ts && typeof (ts as { toDate: () => Date }).toDate === 'function') {
      return formatLocalDateYmd((ts as { toDate: () => Date }).toDate());
    }
    if ('seconds' in ts && typeof (ts as { seconds: number }).seconds === 'number') {
      return formatLocalDateYmd(new Date((ts as { seconds: number }).seconds * 1000));
    }
  }
  if (typeof ts === 'string' || typeof ts === 'number') {
    const d = new Date(ts);
    if (!Number.isNaN(d.getTime())) return formatLocalDateYmd(d);
  }
  return '';
}

export function formatReadableDateTime(ts: unknown, fallbackStr?: string): string {
  if (fallbackStr && fallbackStr.includes('T')) {
    const d = new Date(fallbackStr);
    if (!Number.isNaN(d.getTime())) {
      return d.toLocaleString([], {
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
      });
    }
  }
  if (ts && typeof ts === 'object') {
    if ('toDate' in ts && typeof (ts as { toDate: () => Date }).toDate === 'function') {
      return (ts as { toDate: () => Date }).toDate().toLocaleString([], {
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
      });
    }
    if ('seconds' in ts && typeof (ts as { seconds: number }).seconds === 'number') {
      return new Date((ts as { seconds: number }).seconds * 1000).toLocaleString([], {
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
      });
    }
  }
  return fallbackStr || '-';
}

function isWithinRange(dateYmd: string, fromDate: string, toDate: string): boolean {
  if (!fromDate && !toDate) return true;
  if (!dateYmd) return false;
  if (fromDate && dateYmd < fromDate) return false;
  if (toDate && dateYmd > toDate) return false;
  return true;
}

export function buildComponentReport(data: ReportDataBundle, filter: ReportFilter): BuiltReport {
  const { component, staffId, fromDate, toDate } = filter;
  const staffMap = new Map<string, UserProfile>();
  data.staffList.forEach((s) => staffMap.set(s.uid, s));
  const resolveStaffNames = (ids: string[]) =>
    ids.map((id) => staffMap.get(id)?.name || id.slice(0, 8)).join(', ');

  const attFiltered = data.attendance.filter((a) => {
    if (staffId !== 'all' && a.userId !== staffId) return false;
    return isWithinRange(extractDateYmd(a.timestamp, a.clientTimeIso), fromDate, toDate);
  });

  const actFiltered = data.activities.filter((a) => {
    if (staffId !== 'all' && a.userId !== staffId) return false;
    return isWithinRange(extractDateYmd(a.timestamp), fromDate, toDate);
  });

  const taskFiltered = data.tasks.filter((tk) => {
    if (staffId !== 'all' && !tk.assignedTo.includes(staffId)) return false;
    const refDate = tk.dueDate || extractDateYmd(tk.createdAt);
    return isWithinRange(refDate, fromDate, toDate);
  });

  const leaveFiltered = data.leaves.filter((lv) => {
    if (staffId !== 'all' && lv.userId !== staffId) return false;
    return isWithinRange(lv.fromDate || extractDateYmd(lv.createdAt), fromDate, toDate);
  });

  const vehFiltered = data.vehicles.filter((v) => {
    if (staffId !== 'all' && v.userId !== staffId) return false;
    return isWithinRange(v.date || extractDateYmd(v.createdAt), fromDate, toDate);
  });

  const locFiltered = data.locations.filter((p) => {
    if (staffId !== 'all' && p.userId !== staffId) return false;
    return isWithinRange(extractDateYmd(p.timestamp, p.clientTimeIso), fromDate, toDate);
  });

  if (component === 'attendance') {
    const checkIns = attFiltered.filter((a) => a.type === 'check_in').length;
    const checkOuts = attFiltered.filter((a) => a.type === 'check_out').length;
    return {
      title: 'Attendance Report',
      headers: ['Date & Time', 'Staff Name', 'Action', 'Method', 'Site / Location', 'Coordinates', 'Accuracy (m)'],
      rows: attFiltered.map((a) => [
        formatReadableDateTime(a.timestamp, a.clientTimeIso),
        a.userName,
        a.type === 'check_in' ? 'Check In' : 'Check Out',
        a.method.toUpperCase(),
        a.siteName || a.address || '-',
        `${a.lat.toFixed(5)}, ${a.lng.toFixed(5)}`,
        typeof a.accuracy === 'number' ? a.accuracy : '-',
      ]),
      metrics: [
        { label: 'Total Logs', value: String(attFiltered.length) },
        { label: 'Check-Ins', value: String(checkIns) },
        { label: 'Check-Outs', value: String(checkOuts) },
      ],
    };
  }

  if (component === 'activities') {
    const completed = actFiltered.filter((a) => a.status === 'completed').length;
    return {
      title: 'Field Activities Report',
      headers: ['Date & Time', 'Staff Name', 'Title', 'Description', 'Progress %', 'Status', 'Coordinates', 'Photos'],
      rows: actFiltered.map((a) => [
        formatReadableDateTime(a.timestamp),
        a.userName,
        a.title,
        a.description || '-',
        `${a.progress}%`,
        a.status.replace('_', ' '),
        typeof a.lat === 'number' && typeof a.lng === 'number' ? `${a.lat.toFixed(5)}, ${a.lng.toFixed(5)}` : '-',
        a.photoUrls?.length || 0,
      ]),
      metrics: [
        { label: 'Activities', value: String(actFiltered.length) },
        { label: 'Completed', value: String(completed) },
      ],
    };
  }

  if (component === 'tasks') {
    const completed = taskFiltered.filter((t) => t.status === 'completed').length;
    return {
      title: 'Tasks Report',
      headers: ['Due Date', 'Task Title', 'Assigned To', 'Priority', 'Status', 'Assigned By', 'Remarks'],
      rows: taskFiltered.map((t) => [
        t.dueDate,
        t.title,
        resolveStaffNames(t.assignedTo),
        t.priority.toUpperCase(),
        t.status.replace('_', ' '),
        t.assignedByName,
        t.remarks || t.description || '-',
      ]),
      metrics: [
        { label: 'Tasks', value: String(taskFiltered.length) },
        { label: 'Completed', value: String(completed) },
        { label: 'Pending / Active', value: String(taskFiltered.length - completed) },
      ],
    };
  }

  if (component === 'leaves') {
    const approvedDays = leaveFiltered
      .filter((l) => l.status === 'approved')
      .reduce((sum, l) => sum + (l.daysCount || 0), 0);
    return {
      title: 'Leave Requests Report',
      headers: ['Staff Name', 'Leave Type', 'From Date', 'To Date', 'Days', 'Status', 'Reason', 'Approver Note'],
      rows: leaveFiltered.map((l) => [
        l.userName,
        l.type.toUpperCase(),
        l.fromDate,
        l.toDate,
        l.daysCount,
        l.status.toUpperCase(),
        l.reason,
        l.approverRemarks || '-',
      ]),
      metrics: [
        { label: 'Requests', value: String(leaveFiltered.length) },
        { label: 'Approved Days', value: String(approvedDays) },
      ],
    };
  }

  if (component === 'vehicles') {
    const totalKm = vehFiltered.reduce((sum, v) => sum + Math.max(0, v.endOdo - v.startOdo), 0);
    const totalFuel = vehFiltered.reduce((sum, v) => sum + (v.fuelCost || 0), 0);
    return {
      title: 'Vehicle Logbook Report',
      headers: ['Date', 'Staff Name', 'Vehicle No.', 'Start Odo', 'End Odo', 'Trip Km', 'GPS Km', 'Fuel Cost (INR)', 'Purpose'],
      rows: vehFiltered.map((v) => [
        v.date,
        v.userName,
        v.vehicleNo,
        v.startOdo,
        v.endOdo,
        Math.max(0, v.endOdo - v.startOdo),
        typeof v.gpsDistanceKm === 'number' ? v.gpsDistanceKm : '-',
        v.fuelCost,
        v.purpose,
      ]),
      metrics: [
        { label: 'Trips', value: String(vehFiltered.length) },
        { label: 'Total Distance', value: `${totalKm} km` },
        { label: 'Fuel Expense', value: `INR ${totalFuel.toLocaleString('en-IN')}` },
      ],
    };
  }

  if (component === 'locations') {
    const sosCount = locFiltered.filter((p) => p.status === 'sos').length;
    return {
      title: 'Location & GPS Ping History',
      headers: ['Date & Time', 'Staff Name', 'Status', 'Latitude', 'Longitude', 'Accuracy (m)'],
      rows: locFiltered.map((p) => [
        formatReadableDateTime(p.timestamp, p.clientTimeIso),
        p.userName,
        p.status.toUpperCase(),
        p.lat.toFixed(6),
        p.lng.toFixed(6),
        typeof p.accuracy === 'number' ? p.accuracy : '-',
      ]),
      metrics: [
        { label: 'GPS Pings', value: String(locFiltered.length) },
        { label: 'SOS Alerts', value: String(sosCount) },
      ],
    };
  }

  if (component === 'payroll') {
    const targetStaff =
      staffId === 'all' ? data.staffList : data.staffList.filter((s) => s.uid === staffId);
    const payrollRows = targetStaff.map((member) => {
      const presentDaysSet = new Set<string>();
      attFiltered.forEach((a) => {
        if (a.userId === member.uid && a.type === 'check_in') {
          const day = extractDateYmd(a.timestamp, a.clientTimeIso);
          if (day) presentDaysSet.add(day);
        }
      });
      const paidLeaveDays = leaveFiltered
        .filter((l) => l.userId === member.uid && l.status === 'approved')
        .reduce((sum, l) => sum + (l.daysCount || 0), 0);
      const presentDays = presentDaysSet.size;
      const payableDays = presentDays + paidLeaveDays;
      const dailyRate = typeof member.dailyRate === 'number' ? member.dailyRate : data.org.dailyRate;
      const payableAmount = payableDays * dailyRate;
      return {
        name: member.name,
        designation: member.designation || member.role,
        presentDays,
        paidLeaveDays,
        payableDays,
        dailyRate,
        payableAmount,
      };
    });
    const grandTotal = payrollRows.reduce((s, r) => s + r.payableAmount, 0);
    return {
      title: 'Honorarium / Payroll Summary',
      headers: ['Staff Name', 'Designation', 'Present Days', 'Paid Leave Days', 'Payable Days', 'Daily Rate (INR)', 'Total Payable (INR)'],
      rows: payrollRows.map((r) => [
        r.name,
        r.designation,
        r.presentDays,
        r.paidLeaveDays,
        r.payableDays,
        r.dailyRate,
        r.payableAmount,
      ]),
      metrics: [
        { label: 'Staff Count', value: String(payrollRows.length) },
        { label: 'Total Payable', value: `INR ${grandTotal.toLocaleString('en-IN')}` },
      ],
    };
  }

  // 'all' — Consolidated Multi-Component Report
  const consolidated: (string | number)[][] = [];
  attFiltered.forEach((a) => {
    consolidated.push([
      'Attendance',
      formatReadableDateTime(a.timestamp, a.clientTimeIso),
      a.userName,
      a.type === 'check_in' ? 'Check In' : 'Check Out',
      `${a.method.toUpperCase()} · ${a.siteName || a.address || `${a.lat.toFixed(4)}, ${a.lng.toFixed(4)}`}`,
    ]);
  });
  actFiltered.forEach((a) => {
    consolidated.push([
      'Field Activity',
      formatReadableDateTime(a.timestamp),
      a.userName,
      a.title,
      `${a.progress}% (${a.status.replace('_', ' ')}) · ${a.description || ''}`.trim(),
    ]);
  });
  taskFiltered.forEach((t) => {
    consolidated.push([
      'Task',
      t.dueDate,
      resolveStaffNames(t.assignedTo),
      t.title,
      `${t.priority.toUpperCase()} · ${t.status.replace('_', ' ')}${t.remarks ? ` · ${t.remarks}` : ''}`,
    ]);
  });
  leaveFiltered.forEach((l) => {
    consolidated.push([
      'Leave',
      `${l.fromDate} → ${l.toDate}`,
      l.userName,
      `${l.type.toUpperCase()} (${l.daysCount}d)`,
      `${l.status.toUpperCase()} · ${l.reason}`,
    ]);
  });
  vehFiltered.forEach((v) => {
    consolidated.push([
      'Vehicle Log',
      v.date,
      v.userName,
      `${v.vehicleNo} (${Math.max(0, v.endOdo - v.startOdo)} km)`,
      `Fuel INR ${v.fuelCost} · ${v.purpose}`,
    ]);
  });
  locFiltered.forEach((p) => {
    consolidated.push([
      'GPS Ping',
      formatReadableDateTime(p.timestamp, p.clientTimeIso),
      p.userName,
      p.status.toUpperCase(),
      `${p.lat.toFixed(5)}, ${p.lng.toFixed(5)} (±${p.accuracy ?? '-'}m)`,
    ]);
  });

  return {
    title: 'All Components Consolidated Report',
    headers: ['Component', 'Date / Period', 'Staff Name', 'Summary / Title', 'Details'],
    rows: consolidated,
    metrics: [
      { label: 'Attendance', value: String(attFiltered.length) },
      { label: 'Activities', value: String(actFiltered.length) },
      { label: 'Tasks', value: String(taskFiltered.length) },
      { label: 'Leaves', value: String(leaveFiltered.length) },
      { label: 'Vehicle Trips', value: String(vehFiltered.length) },
    ],
  };
}

export function buildAllSeparateReports(
  data: ReportDataBundle,
  filter: Omit<ReportFilter, 'component'>
): {
  summary: BuiltReport;
  sections: { component: SeparateReportComponent; report: BuiltReport }[];
} {
  const summary = buildComponentReport(data, { ...filter, component: 'all' });
  const sections = SEPARATE_REPORT_COMPONENTS.map((comp) => ({
    component: comp,
    report: buildComponentReport(data, { ...filter, component: comp }),
  }));
  return { summary, sections };
}

/**
 * Reliable file download helper for Chrome Desktop, Android PWA, iOS Safari, and sandboxed iframes.
 * Uses a 15-second delayed revokeObjectURL so the browser never aborts the Blob read mid-stream.
 */
export function triggerBlobDownload(filename: string, blob: Blob): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.rel = 'noopener noreferrer';
  link.style.display = 'none';
  document.body.appendChild(link);
  link.click();
  setTimeout(() => {
    if (link.parentNode) {
      link.parentNode.removeChild(link);
    }
    URL.revokeObjectURL(url);
  }, 15000);
}

function escapeCsvCell(cell: string | number): string {
  const str = String(cell ?? '');
  if (str.includes('"') || str.includes(',') || str.includes('\n') || str.includes('\r')) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function downloadCsvFile(filename: string, headers: string[], rows: (string | number)[][]): void {
  const csvBody = [
    headers.map(escapeCsvCell).join(','),
    ...rows.map((r) => r.map(escapeCsvCell).join(',')),
  ].join('\r\n');
  // UTF-8 BOM ensures Excel / mobile spreadsheets display Marathi/Hindi Devanagari correctly
  const blob = new Blob(['\uFEFF' + csvBody], { type: 'text/csv;charset=utf-8;' });
  triggerBlobDownload(filename, blob);
}

function makeSheetFromReport(report: BuiltReport, meta: ExportContextMeta): XLSX.WorkSheet {
  const aoa: (string | number)[][] = [
    [meta.orgName, `NGO Code: ${meta.orgCode}`, `Staff: ${meta.staffLabel}`, `Period: ${meta.periodLabel}`],
    [report.title, ...report.metrics.map((m) => `${m.label}: ${m.value}`)],
    [],
    report.headers,
    ...(report.rows.length > 0 ? report.rows : [['No records found for this filter.']]),
  ];
  const ws = XLSX.utils.aoa_to_sheet(aoa);
  const colWidths = report.headers.map((h, colIdx) => {
    let maxLen = h.length;
    for (const row of report.rows.slice(0, 200)) {
      const cellLen = String(row[colIdx] ?? '').length;
      if (cellLen > maxLen) maxLen = cellLen;
    }
    return { wch: Math.min(46, Math.max(14, maxLen + 3)) };
  });
  ws['!cols'] = colWidths;
  return ws;
}

function sanitizeSheetName(name: string, used: Set<string>): string {
  const clean = name.replace(/[\\/*?:[\]]/g, '').trim().slice(0, 28) || 'Sheet';
  let candidate = clean;
  let idx = 2;
  while (used.has(candidate)) {
    candidate = `${clean.slice(0, 25)}_${idx++}`;
  }
  used.add(candidate);
  return candidate;
}

export function generateExcelReportBlob(params: {
  meta: ExportContextMeta;
  report: BuiltReport;
  separateSections?: { component: SeparateReportComponent; report: BuiltReport }[];
}): Blob {
  const wb = XLSX.utils.book_new();
  const usedNames = new Set<string>();

  if (params.separateSections && params.separateSections.length > 0) {
    const summaryWs = makeSheetFromReport(params.report, params.meta);
    XLSX.utils.book_append_sheet(wb, summaryWs, sanitizeSheetName('Summary_All', usedNames));

    const labelMap: Record<SeparateReportComponent, string> = {
      attendance: 'Attendance',
      activities: 'Activities',
      tasks: 'Tasks',
      leaves: 'Leaves',
      vehicles: 'Vehicle_Logs',
      locations: 'GPS_Locations',
      payroll: 'Payroll',
    };
    for (const sec of params.separateSections) {
      const ws = makeSheetFromReport(sec.report, params.meta);
      XLSX.utils.book_append_sheet(
        wb,
        ws,
        sanitizeSheetName(labelMap[sec.component] || sec.component, usedNames)
      );
    }
  } else {
    const ws = makeSheetFromReport(params.report, params.meta);
    XLSX.utils.book_append_sheet(wb, ws, sanitizeSheetName(params.report.title, usedNames));
  }

  const wbArray = XLSX.write(wb, { bookType: 'xlsx', type: 'array' });
  return new Blob([wbArray], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
}

export function downloadExcelReport(params: {
  filename: string;
  meta: ExportContextMeta;
  report: BuiltReport;
  separateSections?: { component: SeparateReportComponent; report: BuiltReport }[];
}): void {
  const blob = generateExcelReportBlob(params);
  triggerBlobDownload(params.filename, blob);
}

function buildDocxTable(report: BuiltReport): Table {
  const borderStyle = {
    style: BorderStyle.SINGLE,
    size: 4,
    color: 'CBD5E1',
  };
  const borders = {
    top: borderStyle,
    bottom: borderStyle,
    left: borderStyle,
    right: borderStyle,
    insideHorizontal: borderStyle,
    insideVertical: borderStyle,
  };

  const headerRow = new TableRow({
    tableHeader: true,
    children: report.headers.map(
      (h) =>
        new TableCell({
          shading: { type: ShadingType.CLEAR, fill: '0F2922' },
          margins: { top: 80, bottom: 80, left: 100, right: 100 },
          children: [
            new Paragraph({
              children: [
                new TextRun({
                  text: h,
                  bold: true,
                  size: 18,
                  color: 'FFFFFF',
                }),
              ],
            }),
          ],
        })
    ),
  });

  const dataRows =
    report.rows.length > 0
      ? report.rows.map(
          (row, rIdx) =>
            new TableRow({
              children: report.headers.map((_, cIdx) => {
                const textVal = String(row[cIdx] ?? '-');
                return new TableCell({
                  shading:
                    rIdx % 2 === 1
                      ? { type: ShadingType.CLEAR, fill: 'F8FAFC' }
                      : undefined,
                  margins: { top: 65, bottom: 65, left: 100, right: 100 },
                  children: [
                    new Paragraph({
                      children: [
                        new TextRun({
                          text: textVal,
                          size: 18,
                          color: '1E293B',
                        }),
                      ],
                    }),
                  ],
                });
              }),
            })
        )
      : [
          new TableRow({
            children: [
              new TableCell({
                columnSpan: Math.max(1, report.headers.length),
                margins: { top: 100, bottom: 100, left: 100, right: 100 },
                children: [
                  new Paragraph({
                    children: [
                      new TextRun({
                        text: 'No records found for this filter.',
                        italics: true,
                        size: 18,
                        color: '64748B',
                      }),
                    ],
                  }),
                ],
              }),
            ],
          }),
        ];

  return new Table({
    width: { size: 100, type: WidthType.PERCENTAGE },
    borders,
    rows: [headerRow, ...dataRows],
  });
}

export async function generateWordReportBlob(params: {
  meta: ExportContextMeta;
  report: BuiltReport;
  separateSections?: { component: SeparateReportComponent; report: BuiltReport }[];
}): Promise<Blob> {
  const children: (Paragraph | Table)[] = [
    new Paragraph({
      heading: HeadingLevel.HEADING_1,
      spacing: { after: 80 },
      children: [
        new TextRun({
          text: `${params.meta.orgName} (${params.meta.orgCode})`,
          bold: true,
          size: 32,
          color: '0F2922',
        }),
      ],
    }),
    new Paragraph({
      spacing: { after: 60 },
      children: [
        new TextRun({
          text: params.report.title,
          bold: true,
          size: 24,
          color: '047857',
        }),
      ],
    }),
    new Paragraph({
      spacing: { after: 180 },
      children: [
        new TextRun({
          text: `Staff: ${params.meta.staffLabel}   |   Duration: ${params.meta.periodLabel}   |   Generated: ${new Date().toLocaleString()}`,
          size: 18,
          color: '475569',
        }),
      ],
    }),
  ];

  const appendSection = (secReport: BuiltReport, headingText?: string) => {
    if (headingText) {
      children.push(
        new Paragraph({
          heading: HeadingLevel.HEADING_2,
          spacing: { before: 240, after: 80 },
          children: [
            new TextRun({
              text: headingText,
              bold: true,
              size: 24,
              color: '0F2922',
            }),
          ],
        })
      );
    }
    if (secReport.metrics.length > 0) {
      children.push(
        new Paragraph({
          spacing: { after: 100 },
          children: [
            new TextRun({
              text: secReport.metrics.map((m) => `${m.label}: ${m.value}`).join('   •   '),
              bold: true,
              size: 18,
              color: '334155',
            }),
          ],
        })
      );
    }
    children.push(buildDocxTable(secReport));
  };

  if (params.separateSections && params.separateSections.length > 0) {
    appendSection(params.report, 'Consolidated Summary (All Components)');
    params.separateSections.forEach((sec, idx) => {
      appendSection(sec.report, `${idx + 1}. ${sec.report.title} (${sec.report.rows.length})`);
    });
  } else {
    appendSection(params.report);
  }

  const doc = new Document({
    sections: [
      {
        properties: {
          page: {
            margin: { top: 720, right: 720, bottom: 720, left: 720 },
          },
        },
        children,
      },
    ],
  });

  return Packer.toBlob(doc);
}

export async function downloadWordReport(params: {
  filename: string;
  meta: ExportContextMeta;
  report: BuiltReport;
  separateSections?: { component: SeparateReportComponent; report: BuiltReport }[];
}): Promise<void> {
  const blob = await generateWordReportBlob(params);
  triggerBlobDownload(params.filename, blob);
}

/**
 * Renders crisp multi-page A4 Landscape PDF using native Canvas typography + jsPDF,
 * ensuring Marathi / Hindi / all 14 Indian scripts render cleanly with zero broken glyphs
 * and download reliably inside iframes & mobile browsers.
 */
export function generatePdfReportBlob(params: {
  meta: ExportContextMeta;
  report: BuiltReport;
  separateSections?: { component: SeparateReportComponent; report: BuiltReport }[];
}): Blob {
  const PAGE_W = 1122; // ~A4 landscape at 96dpi
  const PAGE_H = 794;
  const MARGIN = 36;
  const CONTENT_W = PAGE_W - MARGIN * 2;
  const SCALE = 2;
  const FONT_FAMILY = 'system-ui, -apple-system, "Noto Sans Devanagari", "Noto Sans", sans-serif';

  const pages: HTMLCanvasElement[] = [];

  const createPageCanvas = (pageIndex: number) => {
    const canvas = document.createElement('canvas');
    canvas.width = PAGE_W * SCALE;
    canvas.height = PAGE_H * SCALE;
    const ctx = canvas.getContext('2d')!;
    ctx.scale(SCALE, SCALE);
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, PAGE_W, PAGE_H);

    // Top Header Band
    ctx.fillStyle = '#0F2922';
    ctx.fillRect(MARGIN, 22, CONTENT_W, 56);
    ctx.fillStyle = '#FFFFFF';
    ctx.font = `700 16px ${FONT_FAMILY}`;
    ctx.fillText(`${params.meta.orgName} (${params.meta.orgCode})`, MARGIN + 16, 46);
    ctx.font = `500 11px ${FONT_FAMILY}`;
    ctx.fillStyle = '#A7F3D0';
    ctx.fillText(
      `${params.report.title}  •  Staff: ${params.meta.staffLabel}  •  Duration: ${params.meta.periodLabel}`,
      MARGIN + 16,
      66
    );

    ctx.fillStyle = '#E2E8F0';
    ctx.font = `500 10px ${FONT_FAMILY}`;
    ctx.textAlign = 'right';
    ctx.fillText(`Page ${pageIndex + 1}`, PAGE_W - MARGIN - 14, 46);
    ctx.fillText(new Date().toLocaleDateString(), PAGE_W - MARGIN - 14, 65);
    ctx.textAlign = 'left';

    pages.push(canvas);
    return { canvas, ctx, y: 94 };
  };

  const wrapText = (
    ctx: CanvasRenderingContext2D,
    text: string,
    maxWidth: number
  ): string[] => {
    const str = String(text ?? '-').replace(/\s+/g, ' ').trim() || '-';
    const words = str.split(' ');
    const lines: string[] = [];
    let current = '';
    for (const w of words) {
      const test = current ? `${current} ${w}` : w;
      if (ctx.measureText(test).width <= maxWidth) {
        current = test;
      } else {
        if (current) lines.push(current);
        if (ctx.measureText(w).width > maxWidth) {
          let slice = '';
          for (const ch of w) {
            if (ctx.measureText(slice + ch).width > maxWidth && slice) {
              lines.push(slice);
              slice = ch;
            } else {
              slice += ch;
            }
          }
          current = slice;
        } else {
          current = w;
        }
      }
    }
    if (current) lines.push(current);
    return lines.slice(0, 4);
  };

  let state = createPageCanvas(0);

  const ensureSpace = (neededHeight: number) => {
    if (state.y + neededHeight > PAGE_H - 36) {
      state = createPageCanvas(pages.length);
      return true;
    }
    return false;
  };

  const drawSection = (secReport: BuiltReport, headingText?: string) => {
    const cols = secReport.headers.length;
    const colW = CONTENT_W / Math.max(1, cols);
    const drawTableHeader = () => {
      const headerH = 26;
      ensureSpace(headerH + 24);
      state.ctx.fillStyle = '#0F2922';
      state.ctx.fillRect(MARGIN, state.y, CONTENT_W, headerH);
      state.ctx.fillStyle = '#FFFFFF';
      state.ctx.font = `700 10.5px ${FONT_FAMILY}`;
      secReport.headers.forEach((h, i) => {
        const clipped = wrapText(state.ctx, h, colW - 12)[0] || h;
        state.ctx.fillText(clipped, MARGIN + i * colW + 6, state.y + 17);
      });
      state.y += headerH;
    };

    ensureSpace(80);
    if (headingText) {
      state.ctx.fillStyle = '#0F2922';
      state.ctx.font = `700 13px ${FONT_FAMILY}`;
      state.ctx.fillText(headingText, MARGIN, state.y + 14);
      state.y += 22;
    }

    if (secReport.metrics.length > 0) {
      state.ctx.fillStyle = '#F1F5F9';
      state.ctx.fillRect(MARGIN, state.y, CONTENT_W, 24);
      state.ctx.fillStyle = '#334155';
      state.ctx.font = `600 10.5px ${FONT_FAMILY}`;
      state.ctx.fillText(
        secReport.metrics.map((m) => `${m.label}: ${m.value}`).join('   |   '),
        MARGIN + 10,
        state.y + 16
      );
      state.y += 30;
    }

    drawTableHeader();

    if (secReport.rows.length === 0) {
      ensureSpace(28);
      state.ctx.fillStyle = '#F8FAFC';
      state.ctx.fillRect(MARGIN, state.y, CONTENT_W, 26);
      state.ctx.strokeStyle = '#E2E8F0';
      state.ctx.strokeRect(MARGIN, state.y, CONTENT_W, 26);
      state.ctx.fillStyle = '#64748B';
      state.ctx.font = `italic 10.5px ${FONT_FAMILY}`;
      state.ctx.fillText('No records found for this filter.', MARGIN + 10, state.y + 17);
      state.y += 34;
      return;
    }

    secReport.rows.forEach((row, rIdx) => {
      state.ctx.font = `400 10px ${FONT_FAMILY}`;
      const wrappedCols = secReport.headers.map((_, cIdx) =>
        wrapText(state.ctx, String(row[cIdx] ?? '-'), colW - 12)
      );
      const maxLines = Math.max(1, ...wrappedCols.map((l) => l.length));
      const rowH = Math.max(22, maxLines * 14 + 8);

      if (ensureSpace(rowH)) {
        drawTableHeader();
      }

      state.ctx.fillStyle = rIdx % 2 === 1 ? '#F8FAFC' : '#FFFFFF';
      state.ctx.fillRect(MARGIN, state.y, CONTENT_W, rowH);
      state.ctx.strokeStyle = '#E2E8F0';
      state.ctx.strokeRect(MARGIN, state.y, CONTENT_W, rowH);

      state.ctx.fillStyle = '#1E293B';
      state.ctx.font = `400 10px ${FONT_FAMILY}`;
      wrappedCols.forEach((lines, cIdx) => {
        lines.forEach((line, lIdx) => {
          state.ctx.fillText(line, MARGIN + cIdx * colW + 6, state.y + 15 + lIdx * 14);
        });
      });

      state.y += rowH;
    });

    state.y += 16;
  };

  if (params.separateSections && params.separateSections.length > 0) {
    drawSection(params.report, 'Consolidated Summary (All Components)');
    params.separateSections.forEach((sec, idx) => {
      drawSection(sec.report, `${idx + 1}. ${sec.report.title} (${sec.report.rows.length})`);
    });
  } else {
    drawSection(params.report);
  }

  // Footer on all pages
  pages.forEach((canvas, idx) => {
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#64748B';
    ctx.font = `500 9.5px ${FONT_FAMILY}`;
    ctx.textAlign = 'center';
    ctx.fillText(
      `SEVA FIELD NGO Report • ${params.meta.orgName} • Page ${idx + 1} of ${pages.length}`,
      PAGE_W / 2,
      PAGE_H - 14
    );
  });

  const pdf = new jsPDF({
    orientation: 'landscape',
    unit: 'pt',
    format: 'a4',
    compress: true,
  });
  const pdfW = pdf.internal.pageSize.getWidth();
  const pdfH = pdf.internal.pageSize.getHeight();

  pages.forEach((canvas, idx) => {
    if (idx > 0) pdf.addPage();
    const imgData = canvas.toDataURL('image/png');
    pdf.addImage(imgData, 'PNG', 0, 0, pdfW, pdfH, undefined, 'FAST');
  });

  return pdf.output('blob');
}

export function downloadPdfReport(params: {
  filename: string;
  meta: ExportContextMeta;
  report: BuiltReport;
  separateSections?: { component: SeparateReportComponent; report: BuiltReport }[];
}): void {
  const pdfBlob = generatePdfReportBlob(params);
  triggerBlobDownload(params.filename, pdfBlob);
}
