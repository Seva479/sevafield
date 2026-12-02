import {
  OrgMasterData,
  TransportFacilityItem,
  TravelRequest,
  VehicleLog,
  WorkflowActivityRecord,
  WorkflowStatus,
} from '../types';
import { BuiltReport } from './reports';

export const DEFAULT_ACTIVITY_TYPES: string[] = [
  'Field Work',
  'Client Meeting',
  'Community Survey',
  'Training Workshop',
  'Site Inspection',
  'Awareness Drive',
  'Stakeholder Review',
];

export const DEFAULT_OTHER_ACTIVITIES: string[] = [
  'Gram Sabha Coordination',
  'Beneficiary Verification',
  'Partner Onboarding',
  'Follow-up Documentation',
  'District Office Liaison',
];

export const DEFAULT_PREDEFINED_TASKS: string[] = [
  'Household Baseline Survey',
  'Water & Soil Quality Audit',
  'Village Committee Briefing',
  'Training Attendance & Feedback',
  'Impact Assessment Interview',
  'Monthly Progress Documentation',
];

export const DEFAULT_TRANSPORT_FACILITIES: TransportFacilityItem[] = [
  {
    id: 'fac_suv_01',
    name: 'Field Utility SUV (7-Seater)',
    type: 'official_vehicle',
    vehicleNo: 'MH-12-SF-4021',
    driverName: 'Rajesh Shinde',
    driverPhone: '+91 98220 41205',
    availability: 'available',
  },
  {
    id: 'fac_cab_01',
    name: 'Outstation Sedan Cab',
    type: 'cab',
    vehicleNo: 'MH-14-CT-8890',
    driverName: 'Sandeep Patil',
    driverPhone: '+91 97654 22190',
    availability: 'available',
  },
  {
    id: 'fac_bus_01',
    name: 'State Express / Intercity Bus Desk',
    type: 'bus',
    vehicleNo: 'MSRTC-BOOKING',
    driverName: 'Transport Desk',
    driverPhone: '+91 98111 30012',
    availability: 'available',
  },
  {
    id: 'fac_train_01',
    name: 'Rail Reservation Desk',
    type: 'train',
    vehicleNo: 'IRCTC-DESK',
    driverName: 'Travel Coordinator',
    driverPhone: '+91 98111 30014',
    availability: 'available',
  },
  {
    id: 'fac_flight_01',
    name: 'Metro Air Travel Desk',
    type: 'flight',
    vehicleNo: 'AIR-DESK-01',
    driverName: 'Travel Coordinator',
    driverPhone: '+91 98111 30015',
    availability: 'available',
  },
];

export function resolveOrgMasterData(orgId: string, docData?: Partial<OrgMasterData> | null): OrgMasterData {
  return {
    orgId,
    activityTypes:
      docData?.activityTypes && docData.activityTypes.length > 0
        ? docData.activityTypes
        : [...DEFAULT_ACTIVITY_TYPES],
    otherActivities:
      docData?.otherActivities && docData.otherActivities.length > 0
        ? docData.otherActivities
        : [...DEFAULT_OTHER_ACTIVITIES],
    tasks:
      docData?.tasks && docData.tasks.length > 0 ? docData.tasks : [...DEFAULT_PREDEFINED_TASKS],
    extraAgents: docData?.extraAgents ? [...docData.extraAgents] : [],
    transportFacilities:
      docData?.transportFacilities && docData.transportFacilities.length > 0
        ? docData.transportFacilities
        : DEFAULT_TRANSPORT_FACILITIES.map((f) => ({ ...f })),
    updatedAt: docData?.updatedAt,
  };
}

export const WORKFLOW_STEPS: {
  step: 1 | 2 | 3 | 4 | 5;
  status: WorkflowStatus;
  label: string;
  shortLabel: string;
}[] = [
  { step: 1, status: 'assigned', label: 'Activity Assigned', shortLabel: '1. Assigned' },
  { step: 2, status: 'in_progress', label: 'Agent Works on Task', shortLabel: '2. Working' },
  { step: 3, status: 'output_ready', label: 'Output Generated', shortLabel: '3. Output' },
  { step: 4, status: 'outcome_measured', label: 'Outcome Measured', shortLabel: '4. Outcome' },
  { step: 5, status: 'reported', label: 'Report Generated', shortLabel: '5. Reported' },
];

export function statusForWorkflowStep(step: 1 | 2 | 3 | 4 | 5): WorkflowStatus {
  const found = WORKFLOW_STEPS.find((s) => s.step === step);
  return found ? found.status : 'assigned';
}

export function labelForWorkflowStep(step: number): string {
  const found = WORKFLOW_STEPS.find((s) => s.step === step);
  return found ? `Step ${found.step}: ${found.label}` : 'Step 1: Activity Assigned';
}

export function formatTransportMode(mode: string): string {
  switch (mode) {
    case 'official_vehicle':
      return 'Official Vehicle';
    case 'cab':
      return 'Cab / Taxi';
    case 'bus':
      return 'Bus';
    case 'train':
      return 'Train';
    case 'flight':
      return 'Flight';
    case 'two_wheeler':
      return 'Two-Wheeler';
    default:
      return mode;
  }
}

export function formatDestinationType(destType: string): string {
  return destType === 'other_metro_city' ? 'Other Metro City' : 'Out of Field';
}

export function buildTravelLogReport(records: TravelRequest[]): BuiltReport {
  const approved = records.filter((r) => r.status === 'approved').length;
  const pending = records.filter((r) => r.status === 'pending').length;
  const outstation = records.filter((r) => r.isOutstation).length;
  return {
    title: 'Travel Log & Outstation Report',
    headers: [
      'Travel ID',
      'Employee Name',
      'Employee ID',
      'Destination Type',
      'Destination',
      'Start Date',
      'End Date',
      'Mode',
      'Outstation',
      'Purpose',
      'Approver',
      'Status',
    ],
    rows: records.map((r) => [
      r.travelCode,
      r.userName,
      r.employeeCode,
      formatDestinationType(r.destinationType),
      r.destination,
      r.startDate,
      r.endDate,
      formatTransportMode(r.transportMode),
      r.isOutstation ? 'Yes (Outstation)' : 'No',
      r.purpose,
      r.approverName,
      r.status.toUpperCase(),
    ]),
    metrics: [
      { label: 'Total Travels', value: String(records.length) },
      { label: 'Approved', value: String(approved) },
      { label: 'Pending', value: String(pending) },
      { label: 'Outstation Trips', value: String(outstation) },
    ],
  };
}

export function buildVehicleLogReport(logs: VehicleLog[]): BuiltReport {
  const totalKm = logs.reduce((acc, l) => acc + Math.max(0, l.endOdo - l.startOdo), 0);
  const totalFuel = logs.reduce((acc, l) => acc + (l.fuelCost || 0), 0);
  return {
    title: 'Vehicle Usage & Mileage Log Report',
    headers: [
      'Date',
      'Vehicle No',
      'Driver Name',
      'Logged By',
      'Destination',
      'Start KM',
      'End KM',
      'Distance (km)',
      'Fuel Cost (INR)',
      'Purpose',
      'Maintenance Notes',
    ],
    rows: logs.map((l) => [
      l.date,
      l.vehicleNo,
      l.driverName || l.userName,
      l.userName,
      l.destination || 'Field Route',
      l.startOdo,
      l.endOdo,
      Math.max(0, l.endOdo - l.startOdo),
      l.fuelCost,
      l.purpose,
      l.maintenanceNotes || '',
    ]),
    metrics: [
      { label: 'Total Trips', value: String(logs.length) },
      { label: 'Total Distance', value: `${totalKm.toLocaleString('en-IN')} km` },
      { label: 'Total Fuel', value: `INR ${totalFuel.toLocaleString('en-IN')}` },
      {
        label: 'Avg Cost / km',
        value: totalKm > 0 ? `INR ${(totalFuel / totalKm).toFixed(2)}` : 'INR 0.00',
      },
    ],
  };
}

export function buildWorkflowActivitiesReport(
  records: WorkflowActivityRecord[],
  projectLabel = 'All Projects'
): BuiltReport {
  const reportedCount = records.filter((r) => r.workflowStep === 5).length;
  const avgProgress =
    records.length > 0
      ? Math.round(records.reduce((acc, r) => acc + (r.workflowStep / 5) * 100, 0) / records.length)
      : 0;
  return {
    title: `Activity Workflow Report — ${projectLabel}`,
    headers: [
      'Project',
      'Activity / Task Name',
      'Activity Type',
      'Other Activity',
      'Task',
      'Agent',
      'Work Description',
      'Output',
      'Outcome',
      'Measurable Metrics (KPI)',
      'Workflow Stage',
    ],
    rows: records.map((r) => [
      r.projectName,
      r.activityTitle,
      r.activityType,
      r.otherActivity || '—',
      r.taskName,
      r.agentName,
      r.workDescription || '—',
      r.output || '—',
      r.outcome || '—',
      r.measurableMetrics || '—',
      labelForWorkflowStep(r.workflowStep),
    ]),
    metrics: [
      { label: 'Activities', value: String(records.length) },
      { label: 'Reported (Step 5)', value: String(reportedCount) },
      { label: 'Avg Completion', value: `${avgProgress}%` },
      { label: 'Scope', value: projectLabel },
    ],
  };
}
