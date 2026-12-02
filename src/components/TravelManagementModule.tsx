import React, { useMemo, useState } from 'react';
import {
  deleteDoc,
  doc,
  serverTimestamp,
  setDoc,
  updateDoc,
} from 'firebase/firestore';
import {
  ArrowUpDown,
  Bus,
  Car,
  Check,
  CheckCircle2,
  Download,
  Edit3,
  FileSpreadsheet,
  FileText,
  MapPin,
  Plane,
  Plus,
  Search,
  Trash2,
  X,
  XCircle,
} from 'lucide-react';
import {
  Language,
  Organization,
  OrgMasterData,
  TransportBooking,
  TransportFacilityItem,
  TravelDestinationType,
  TravelRequest,
  UserProfile,
  VehicleLog,
} from '../types';
import { db } from '../lib/firebase';
import { createNotificationAndAudit, generateDocId } from '../lib/syncEngine';
import {
  buildTravelLogReport,
  buildVehicleLogReport,
  formatDestinationType,
  formatTransportMode,
} from '../lib/travelWorkflowDefaults';
import {
  downloadCsvFile,
  downloadExcelReport,
  downloadPdfReport,
  ExportContextMeta,
} from '../lib/reports';

type TravelSubTab = 'approval' | 'travel_log' | 'vehicle_log' | 'transport_facility';

interface TravelManagementModuleProps {
  org: Organization;
  profile: UserProfile;
  team: UserProfile[];
  lang: Language;
  isSupervisorView: boolean;
  travelRequests: TravelRequest[];
  vehicleLogs: VehicleLog[];
  transportBookings: TransportBooking[];
  masterData: OrgMasterData;
  onSaveMasterData?: (next: OrgMasterData) => Promise<void>;
  onToast: (msg: string) => void;
}

const PAGE_SIZE = 8;

const STATUS_BADGE: Record<string, string> = {
  approved: 'bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800',
  confirmed: 'bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800',
  completed: 'bg-sky-50 dark:bg-sky-950/50 text-sky-700 dark:text-sky-300 border border-sky-200 dark:border-sky-800',
  available: 'bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800',
  pending: 'bg-amber-50 dark:bg-amber-950/50 text-amber-800 dark:text-amber-300 border border-amber-200 dark:border-amber-800',
  booked: 'bg-amber-50 dark:bg-amber-950/50 text-amber-800 dark:text-amber-300 border border-amber-200 dark:border-amber-800',
  in_use: 'bg-amber-50 dark:bg-amber-950/50 text-amber-800 dark:text-amber-300 border border-amber-200 dark:border-amber-800',
  rejected: 'bg-rose-50 dark:bg-rose-950/50 text-rose-700 dark:text-rose-300 border border-rose-200 dark:border-rose-800',
  cancelled: 'bg-rose-50 dark:bg-rose-950/50 text-rose-700 dark:text-rose-300 border border-rose-200 dark:border-rose-800',
  maintenance: 'bg-rose-50 dark:bg-rose-950/50 text-rose-700 dark:text-rose-300 border border-rose-200 dark:border-rose-800',
};

export const TravelManagementModule: React.FC<TravelManagementModuleProps> = ({
  org,
  profile,
  team,
  isSupervisorView,
  travelRequests,
  vehicleLogs,
  transportBookings,
  masterData,
  onSaveMasterData,
  onToast,
}) => {
  const [subTab, setSubTab] = useState<TravelSubTab>('approval');

  // Approver options
  const approvers = useMemo(() => {
    const sups = team.filter((m) => m.role === 'supervisor' || m.role === 'admin');
    if (sups.length > 0) return sups;
    return [
      {
        uid: profile.reportingTo || profile.uid,
        name: profile.role === 'staff' ? 'Reporting Officer' : profile.name,
        role: 'supervisor' as const,
        orgId: org.id,
        reportingTo: profile.reportingTo || profile.uid,
        sessionVersion: 1,
      },
    ];
  }, [team, profile, org.id]);

  // ========== TAB 1 & 2: TRAVEL APPROVAL & TRAVEL LOG STATE ==========
  const [showTravelModal, setShowTravelModal] = useState(false);
  const [reqEmployeeUid, setReqEmployeeUid] = useState(profile.uid);
  const [reqEmployeeCode, setReqEmployeeCode] = useState(profile.uid.slice(0, 8).toUpperCase());
  const [reqDestType, setReqDestType] = useState<TravelDestinationType>('out_of_field');
  const [reqDestination, setReqDestination] = useState('');
  const [reqStartDate, setReqStartDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [reqEndDate, setReqEndDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [reqPurpose, setReqPurpose] = useState('');
  const [reqMode, setReqMode] = useState<TravelRequest['transportMode']>('official_vehicle');
  const [reqApproverId, setReqApproverId] = useState(approvers[0]?.uid || profile.reportingTo || profile.uid);
  const [reqIsOutstation, setReqIsOutstation] = useState(true);
  const [travelSaving, setTravelSaving] = useState(false);

  // Filters & sorting for Travel Approval & Travel Log
  const [travelSearch, setTravelSearch] = useState('');
  const [travelStatusFilter, setTravelStatusFilter] = useState<'all' | 'pending' | 'approved' | 'rejected'>('all');
  const [travelDestFilter, setTravelDestFilter] = useState<'all' | TravelDestinationType>('all');
  const [travelDateFilter, setTravelDateFilter] = useState('');
  const [outstationOnly, setOutstationOnly] = useState(false);
  const [travelSortAsc, setTravelSortAsc] = useState(false);
  const [travelPage, setTravelPage] = useState(1);

  // Approval action modal
  const [reviewingTravel, setReviewingTravel] = useState<TravelRequest | null>(null);
  const [reviewRemarks, setReviewRemarks] = useState('');
  const [reviewBusy, setReviewBusy] = useState(false);

  // ========== TAB 3: VEHICLE LOG STATE ==========
  const [showVehModal, setShowVehModal] = useState(false);
  const [editingVehicle, setEditingVehicle] = useState<VehicleLog | null>(null);
  const [vDate, setVDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [vNumber, setVNumber] = useState('');
  const [vDriver, setVDriver] = useState(profile.name);
  const [vDestination, setVDestination] = useState('');
  const [vStartKm, setVStartKm] = useState('');
  const [vEndKm, setVEndKm] = useState('');
  const [vPurpose, setVPurpose] = useState('');
  const [vFuelCost, setVFuelCost] = useState('0');
  const [vMaintenance, setVMaintenance] = useState('');
  const [vehBusy, setVehBusy] = useState(false);
  const [vehSearch, setVehSearch] = useState('');
  const [vehPage, setVehPage] = useState(1);

  // ========== TAB 4: TRANSPORT FACILITY STATE ==========
  const [showBookingModal, setShowBookingModal] = useState(false);
  const [editingBooking, setEditingBooking] = useState<TransportBooking | null>(null);
  const [bFacilityType, setBFacilityType] = useState<TransportBooking['facilityType']>('cab');
  const [bDate, setBDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [bRoute, setBRoute] = useState('');
  const [bPurpose, setBPurpose] = useState('');
  const [bVehicleAssigned, setBVehicleAssigned] = useState('');
  const [bDriverName, setBDriverName] = useState('');
  const [bDriverPhone, setBDriverPhone] = useState('');
  const [bAvailStatus, setBAvailStatus] = useState<TransportBooking['availabilityStatus']>('booked');
  const [bBookingStatus, setBBookingStatus] = useState<TransportBooking['bookingStatus']>('pending');
  const [bNotes, setBNotes] = useState('');
  const [bookingBusy, setBookingBusy] = useState(false);
  const [bookingSearch, setBookingSearch] = useState('');
  const [bookingPage, setBookingPage] = useState(1);

  // Add / Edit / Delete facility state (Admin / Supervisor)
  const [showAddFacilityModal, setShowAddFacilityModal] = useState(false);
  const [editingFacility, setEditingFacility] = useState<TransportFacilityItem | null>(null);
  const [deletingFacility, setDeletingFacility] = useState<TransportFacilityItem | null>(null);
  const [facilityBusy, setFacilityBusy] = useState(false);
  const [fName, setFName] = useState('');
  const [fType, setFType] = useState<TransportFacilityItem['type']>('cab');
  const [fVehicleNo, setFVehicleNo] = useState('');
  const [fDriverName, setFDriverName] = useState('');
  const [fDriverPhone, setFDriverPhone] = useState('');
  const [fAvail, setFAvail] = useState<TransportFacilityItem['availability']>('available');

  // ========== COMPUTED LISTS ==========
  const filteredTravels = useMemo(() => {
    const q = travelSearch.trim().toLowerCase();
    const list = travelRequests.filter((r) => {
      if (travelStatusFilter !== 'all' && r.status !== travelStatusFilter) return false;
      if (travelDestFilter !== 'all' && r.destinationType !== travelDestFilter) return false;
      if (travelDateFilter && r.startDate < travelDateFilter && r.endDate < travelDateFilter) return false;
      if (subTab === 'travel_log' && outstationOnly && !r.isOutstation) return false;
      if (q) {
        const hay = `${r.travelCode} ${r.userName} ${r.employeeCode} ${r.destination} ${r.purpose} ${r.approverName}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
    return [...list].sort((a, b) =>
      travelSortAsc ? a.startDate.localeCompare(b.startDate) : b.startDate.localeCompare(a.startDate)
    );
  }, [travelRequests, travelSearch, travelStatusFilter, travelDestFilter, travelDateFilter, subTab, outstationOnly, travelSortAsc]);

  const travelTotalPages = Math.max(1, Math.ceil(filteredTravels.length / PAGE_SIZE));
  const pagedTravels = filteredTravels.slice((travelPage - 1) * PAGE_SIZE, travelPage * PAGE_SIZE);

  const filteredVehicles = useMemo(() => {
    const q = vehSearch.trim().toLowerCase();
    return vehicleLogs.filter((l) => {
      if (!q) return true;
      const hay = `${l.vehicleNo} ${l.driverName || ''} ${l.userName} ${l.destination || ''} ${l.purpose} ${l.maintenanceNotes || ''}`.toLowerCase();
      return hay.includes(q);
    });
  }, [vehicleLogs, vehSearch]);

  const vehTotalPages = Math.max(1, Math.ceil(filteredVehicles.length / PAGE_SIZE));
  const pagedVehicles = filteredVehicles.slice((vehPage - 1) * PAGE_SIZE, vehPage * PAGE_SIZE);

  const vehicleStats = useMemo(() => {
    const totalKm = filteredVehicles.reduce((s, v) => s + Math.max(0, v.endOdo - v.startOdo), 0);
    const totalFuel = filteredVehicles.reduce((s, v) => s + (v.fuelCost || 0), 0);
    const maintCount = filteredVehicles.filter((v) => (v.maintenanceNotes || '').trim().length > 0).length;
    return { totalKm, totalFuel, maintCount };
  }, [filteredVehicles]);

  const filteredBookings = useMemo(() => {
    const q = bookingSearch.trim().toLowerCase();
    return transportBookings.filter((b) => {
      if (!q) return true;
      const hay = `${b.userName} ${b.facilityType} ${b.route} ${b.vehicleAssigned} ${b.driverName} ${b.bookingStatus}`.toLowerCase();
      return hay.includes(q);
    });
  }, [transportBookings, bookingSearch]);

  const bookingTotalPages = Math.max(1, Math.ceil(filteredBookings.length / PAGE_SIZE));
  const pagedBookings = filteredBookings.slice((bookingPage - 1) * PAGE_SIZE, bookingPage * PAGE_SIZE);

  // ========== HANDLERS: TRAVEL APPROVAL & LOG ==========
  const openNewTravelModal = () => {
    setReqEmployeeUid(profile.uid);
    setReqEmployeeCode(profile.uid.slice(0, 8).toUpperCase());
    setReqDestType('out_of_field');
    setReqDestination('');
    setReqStartDate(new Date().toISOString().slice(0, 10));
    setReqEndDate(new Date().toISOString().slice(0, 10));
    setReqPurpose('');
    setReqMode('official_vehicle');
    setReqApproverId(approvers[0]?.uid || profile.reportingTo || profile.uid);
    setReqIsOutstation(true);
    setShowTravelModal(true);
  };

  const handleCreateTravelRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    if (travelSaving || !reqDestination.trim() || !reqPurpose.trim()) return;
    if (reqEndDate < reqStartDate) {
      onToast('End date must be on or after start date.');
      return;
    }
    setTravelSaving(true);
    try {
      const selectedEmp = team.find((m) => m.uid === reqEmployeeUid) || profile;
      const selectedApprover = approvers.find((a) => a.uid === reqApproverId) || approvers[0];
      const docId = generateDocId('trv');
      const travelCode = `TRV-${new Date().getFullYear().toString().slice(-2)}${String(
        Math.floor(1000 + Math.random() * 9000)
      )}`;
      const reportingTo = selectedEmp.reportingTo || profile.reportingTo || profile.uid;

      await setDoc(doc(db, 'travelRequests', docId), {
        travelCode,
        userId: selectedEmp.uid,
        userName: selectedEmp.name,
        employeeCode: (reqEmployeeCode.trim() || selectedEmp.uid.slice(0, 8).toUpperCase()).slice(0, 40),
        orgId: org.id,
        reportingTo,
        destinationType: reqDestType,
        destination: reqDestination.trim().slice(0, 160),
        startDate: reqStartDate,
        endDate: reqEndDate,
        purpose: reqPurpose.trim().slice(0, 600),
        transportMode: reqMode,
        approverId: selectedApprover?.uid || reportingTo,
        approverName: selectedApprover?.name || 'Reporting Officer',
        status: 'pending',
        isOutstation: reqIsOutstation,
        approverRemarks: '',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      await createNotificationAndAudit({
        orgId: org.id,
        reportingTo,
        targetUserId: selectedApprover?.uid || reportingTo,
        senderId: profile.uid,
        senderName: profile.name,
        notifType: 'travel',
        title: `Travel Approval Request (${travelCode})`,
        message: `${selectedEmp.name} requested ${formatDestinationType(reqDestType)} travel to ${reqDestination.trim()} (${reqStartDate} to ${reqEndDate}).`,
        auditAction: 'TRAVEL_REQUEST_CREATED',
        entityType: 'travelRequests',
        entityId: docId,
      }).catch(() => {});

      setShowTravelModal(false);
      onToast(`Travel request ${travelCode} submitted for approval.`);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Could not submit travel request.');
    } finally {
      setTravelSaving(false);
    }
  };

  const handleReviewTravel = async (decision: 'approved' | 'rejected') => {
    if (!reviewingTravel || reviewBusy) return;
    setReviewBusy(true);
    try {
      await updateDoc(doc(db, 'travelRequests', reviewingTravel.id), {
        status: decision,
        approverRemarks: reviewRemarks.trim().slice(0, 500),
        updatedAt: serverTimestamp(),
      });
      await createNotificationAndAudit({
        orgId: org.id,
        reportingTo: reviewingTravel.reportingTo,
        targetUserId: reviewingTravel.userId,
        senderId: profile.uid,
        senderName: profile.name,
        notifType: 'travel',
        title: `Travel Request ${decision === 'approved' ? 'Approved' : 'Rejected'}`,
        message: `${reviewingTravel.travelCode} (${reviewingTravel.destination}) was ${decision} by ${profile.name}.`,
        auditAction: decision === 'approved' ? 'TRAVEL_APPROVED' : 'TRAVEL_REJECTED',
        entityType: 'travelRequests',
        entityId: reviewingTravel.id,
      }).catch(() => {});
      setReviewingTravel(null);
      setReviewRemarks('');
      onToast(`Travel ${reviewingTravel.travelCode} marked ${decision}.`);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to update travel status.');
    } finally {
      setReviewBusy(false);
    }
  };

  const handleToggleOutstation = async (req: TravelRequest) => {
    try {
      await updateDoc(doc(db, 'travelRequests', req.id), {
        isOutstation: !req.isOutstation,
        updatedAt: serverTimestamp(),
      });
      onToast(`${req.travelCode} ${!req.isOutstation ? 'marked as Outstation' : 'unmarked from Outstation'}.`);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Could not update outstation flag.');
    }
  };

  const handleDeleteTravel = async (req: TravelRequest) => {
    try {
      await deleteDoc(doc(db, 'travelRequests', req.id));
      onToast(`Deleted travel entry ${req.travelCode}.`);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Could not delete travel entry.');
    }
  };

  // ========== HANDLERS: VEHICLE LOG ==========
  const openVehicleModal = (log?: VehicleLog) => {
    if (log) {
      setEditingVehicle(log);
      setVDate(log.date);
      setVNumber(log.vehicleNo);
      setVDriver(log.driverName || log.userName);
      setVDestination(log.destination || '');
      setVStartKm(String(log.startOdo));
      setVEndKm(String(log.endOdo));
      setVPurpose(log.purpose);
      setVFuelCost(String(log.fuelCost));
      setVMaintenance(log.maintenanceNotes || '');
    } else {
      setEditingVehicle(null);
      setVDate(new Date().toISOString().slice(0, 10));
      setVNumber('');
      setVDriver(profile.name);
      setVDestination('');
      setVStartKm('');
      setVEndKm('');
      setVPurpose('');
      setVFuelCost('0');
      setVMaintenance('');
    }
    setShowVehModal(true);
  };

  const handleSaveVehicleLog = async (e: React.FormEvent) => {
    e.preventDefault();
    if (vehBusy) return;
    const startOdo = Number(vStartKm);
    const endOdo = Number(vEndKm);
    const fuelCost = Math.max(0, Number(vFuelCost) || 0);
    if (!vNumber.trim() || Number.isNaN(startOdo) || Number.isNaN(endOdo) || endOdo < startOdo) {
      onToast('Enter valid vehicle number and odometer readings (End KM >= Start KM).');
      return;
    }
    setVehBusy(true);
    try {
      if (editingVehicle) {
        await updateDoc(doc(db, 'vehicleLogs', editingVehicle.id), {
          date: vDate,
          vehicleNo: vNumber.trim().toUpperCase().slice(0, 32),
          driverName: vDriver.trim().slice(0, 100),
          destination: vDestination.trim().slice(0, 160),
          startOdo,
          endOdo,
          purpose: vPurpose.trim().slice(0, 300),
          fuelCost,
          maintenanceNotes: vMaintenance.trim().slice(0, 500),
          updatedAt: serverTimestamp(),
        });
        onToast(`Updated vehicle log for ${vNumber.trim().toUpperCase()}.`);
      } else {
        const logId = generateDocId('veh');
        const reportingTo = profile.reportingTo || profile.uid;
        await setDoc(doc(db, 'vehicleLogs', logId), {
          userId: profile.uid,
          userName: profile.name,
          orgId: org.id,
          reportingTo,
          date: vDate,
          vehicleNo: vNumber.trim().toUpperCase().slice(0, 32),
          driverName: vDriver.trim().slice(0, 100),
          destination: vDestination.trim().slice(0, 160),
          startOdo,
          endOdo,
          purpose: vPurpose.trim().slice(0, 300),
          fuelCost,
          maintenanceNotes: vMaintenance.trim().slice(0, 500),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        onToast(`Logged vehicle trip (${endOdo - startOdo} km).`);
      }
      setShowVehModal(false);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to save vehicle log.');
    } finally {
      setVehBusy(false);
    }
  };

  const handleDeleteVehicleLog = async (log: VehicleLog) => {
    try {
      await deleteDoc(doc(db, 'vehicleLogs', log.id));
      onToast(`Removed vehicle log (${log.vehicleNo}).`);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Could not delete vehicle log.');
    }
  };

  // ========== HANDLERS: TRANSPORT FACILITY & BOOKINGS ==========
  const openBookingModal = (booking?: TransportBooking, prefillFacility?: TransportFacilityItem) => {
    if (booking) {
      setEditingBooking(booking);
      setBFacilityType(booking.facilityType);
      setBDate(booking.travelDate);
      setBRoute(booking.route);
      setBPurpose(booking.purpose);
      setBVehicleAssigned(booking.vehicleAssigned);
      setBDriverName(booking.driverName);
      setBDriverPhone(booking.driverPhone || '');
      setBAvailStatus(booking.availabilityStatus);
      setBBookingStatus(booking.bookingStatus);
      setBNotes(booking.notes || '');
    } else {
      setEditingBooking(null);
      setBFacilityType(prefillFacility?.type || 'cab');
      setBDate(new Date().toISOString().slice(0, 10));
      setBRoute('');
      setBPurpose('');
      setBVehicleAssigned(prefillFacility?.vehicleNo || '');
      setBDriverName(prefillFacility?.driverName || '');
      setBDriverPhone(prefillFacility?.driverPhone || '');
      setBAvailStatus('booked');
      setBBookingStatus(isSupervisorView ? 'confirmed' : 'pending');
      setBNotes('');
    }
    setShowBookingModal(true);
  };

  const handleSaveBooking = async (e: React.FormEvent) => {
    e.preventDefault();
    if (bookingBusy || !bRoute.trim() || !bPurpose.trim()) return;
    setBookingBusy(true);
    try {
      if (editingBooking) {
        await updateDoc(doc(db, 'transportBookings', editingBooking.id), {
          facilityType: bFacilityType,
          travelDate: bDate,
          route: bRoute.trim().slice(0, 200),
          purpose: bPurpose.trim().slice(0, 400),
          vehicleAssigned: bVehicleAssigned.trim().slice(0, 100),
          driverName: bDriverName.trim().slice(0, 100),
          driverPhone: bDriverPhone.trim().slice(0, 30),
          availabilityStatus: bAvailStatus,
          bookingStatus: bBookingStatus,
          notes: bNotes.trim().slice(0, 500),
          updatedAt: serverTimestamp(),
        });
        onToast('Transport booking updated.');
      } else {
        const bookingId = generateDocId('trn');
        const reportingTo = profile.reportingTo || profile.uid;
        await setDoc(doc(db, 'transportBookings', bookingId), {
          orgId: org.id,
          reportingTo,
          userId: profile.uid,
          userName: profile.name,
          facilityType: bFacilityType,
          travelDate: bDate,
          route: bRoute.trim().slice(0, 200),
          purpose: bPurpose.trim().slice(0, 400),
          vehicleAssigned: (bVehicleAssigned.trim() || 'Pending Assignment').slice(0, 100),
          driverName: (bDriverName.trim() || 'Pending Assignment').slice(0, 100),
          driverPhone: bDriverPhone.trim().slice(0, 30),
          availabilityStatus: bAvailStatus,
          bookingStatus: isSupervisorView ? bBookingStatus : 'pending',
          notes: bNotes.trim().slice(0, 500),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        onToast('Transport booking request saved.');
      }
      setShowBookingModal(false);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to save transport booking.');
    } finally {
      setBookingBusy(false);
    }
  };

  const handleToggleFacilityStatus = async (fac: TransportFacilityItem) => {
    if (!onSaveMasterData) return;
    const cycle: TransportFacilityItem['availability'][] = ['available', 'booked', 'maintenance'];
    const nextAvail = cycle[(cycle.indexOf(fac.availability) + 1) % cycle.length];
    const nextFacilities = masterData.transportFacilities.map((f) =>
      f.id === fac.id ? { ...f, availability: nextAvail } : f
    );
    await onSaveMasterData({ ...masterData, transportFacilities: nextFacilities });
    onToast(`${fac.name} status set to ${nextAvail}.`);
  };

  const openFacilityModal = (fac?: TransportFacilityItem) => {
    if (fac) {
      setEditingFacility(fac);
      setFName(fac.name);
      setFType(fac.type);
      setFVehicleNo(fac.vehicleNo);
      setFDriverName(fac.driverName);
      setFDriverPhone(fac.driverPhone || '');
      setFAvail(fac.availability);
    } else {
      setEditingFacility(null);
      setFName('');
      setFType('cab');
      setFVehicleNo('');
      setFDriverName('');
      setFDriverPhone('');
      setFAvail('available');
    }
    setShowAddFacilityModal(true);
  };

  const handleSaveFacility = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!onSaveMasterData || !fName.trim() || facilityBusy) return;
    setFacilityBusy(true);
    try {
      if (editingFacility) {
        const updated: TransportFacilityItem = {
          ...editingFacility,
          name: fName.trim(),
          type: fType,
          vehicleNo: fVehicleNo.trim() || 'TBD',
          driverName: fDriverName.trim() || 'Transport Desk',
          driverPhone: fDriverPhone.trim(),
          availability: fAvail,
        };
        const nextFacilities = masterData.transportFacilities.map((f) =>
          f.id === editingFacility.id ? updated : f
        );
        await onSaveMasterData({
          ...masterData,
          transportFacilities: nextFacilities,
        });
        setShowAddFacilityModal(false);
        setEditingFacility(null);
        onToast(`Updated transport facility "${updated.name}".`);
      } else {
        const item: TransportFacilityItem = {
          id: generateDocId('fac'),
          name: fName.trim(),
          type: fType,
          vehicleNo: fVehicleNo.trim() || 'TBD',
          driverName: fDriverName.trim() || 'Transport Desk',
          driverPhone: fDriverPhone.trim(),
          availability: fAvail,
        };
        await onSaveMasterData({
          ...masterData,
          transportFacilities: [...masterData.transportFacilities, item],
        });
        setShowAddFacilityModal(false);
        onToast(`Added transport facility "${item.name}".`);
      }
      setFName('');
      setFVehicleNo('');
      setFDriverName('');
      setFDriverPhone('');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to save transport facility.');
    } finally {
      setFacilityBusy(false);
    }
  };

  const handleConfirmDeleteFacility = async () => {
    if (!onSaveMasterData || !deletingFacility || facilityBusy) return;
    const target = deletingFacility;
    setFacilityBusy(true);
    try {
      const nextFacilities = masterData.transportFacilities.filter((f) => f.id !== target.id);
      await onSaveMasterData({
        ...masterData,
        transportFacilities: nextFacilities,
      });
      setDeletingFacility(null);
      onToast(`Deleted transport facility "${target.name}".`);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to delete transport facility.');
    } finally {
      setFacilityBusy(false);
    }
  };

  // ========== EXPORTS ==========
  const exportMeta: ExportContextMeta = {
    orgName: org.name,
    orgCode: org.code,
    staffLabel: isSupervisorView ? 'All Organization Staff' : profile.name,
    periodLabel: travelDateFilter ? `From ${travelDateFilter}` : 'All Dates',
  };

  const handleExportTravelLog = (format: 'csv' | 'excel' | 'pdf') => {
    const built = buildTravelLogReport(filteredTravels);
    const stamp = new Date().toISOString().slice(0, 10);
    if (format === 'csv') {
      downloadCsvFile(`travel-log-${org.code}-${stamp}.csv`, built.headers, built.rows);
    } else if (format === 'excel') {
      downloadExcelReport({
        filename: `travel-log-${org.code}-${stamp}.xlsx`,
        meta: exportMeta,
        report: built,
      });
    } else {
      downloadPdfReport({
        filename: `travel-log-${org.code}-${stamp}.pdf`,
        meta: exportMeta,
        report: built,
      });
    }
    onToast(`Downloaded Travel Log (${format.toUpperCase()}).`);
  };

  const handleExportVehicleLog = (format: 'csv' | 'pdf') => {
    const built = buildVehicleLogReport(filteredVehicles);
    const stamp = new Date().toISOString().slice(0, 10);
    if (format === 'csv') {
      downloadCsvFile(`vehicle-log-${org.code}-${stamp}.csv`, built.headers, built.rows);
    } else {
      downloadPdfReport({
        filename: `vehicle-log-${org.code}-${stamp}.pdf`,
        meta: exportMeta,
        report: built,
      });
    }
    onToast(`Downloaded Vehicle Log (${format.toUpperCase()}).`);
  };

  return (
    <div className="space-y-5">
      {/* Header + 4-Tab Segmented Navigation */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold text-slate-900 dark:text-slate-100">
            Travel Approval &amp; Transport Management
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Out-of-field &amp; metro city approvals, outstation travel logs, vehicle mileage &amp; transport facility bookings.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1 p-1 rounded-xl bg-slate-200/70 dark:bg-slate-800">
          {(
            [
              { id: 'approval', label: 'Travel Approval', icon: Plane },
              { id: 'travel_log', label: 'Travel Log', icon: MapPin },
              { id: 'vehicle_log', label: 'Vehicle Log', icon: Car },
              { id: 'transport_facility', label: 'Transport Facility', icon: Bus },
            ] as const
          ).map((item) => {
            const Icon = item.icon;
            const active = subTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setSubTab(item.id)}
                className={`min-h-[38px] px-3 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap ${
                  active
                    ? 'bg-[#0F2922] text-white shadow-xs'
                    : 'text-slate-700 dark:text-slate-300 hover:bg-white/60 dark:hover:bg-slate-700/60'
                }`}
              >
                <Icon className="w-3.5 h-3.5 shrink-0" />
                <span>{item.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* ==================== SUB-TAB 1: TRAVEL APPROVAL ==================== */}
      {subTab === 'approval' && (
        <div className="space-y-4">
          {/* KPI Summary Row */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4">
              <div className="text-xs text-slate-500">Total Requests</div>
              <div className="mt-1 text-2xl font-bold font-mono tabular-nums">{travelRequests.length}</div>
            </div>
            <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4">
              <div className="text-xs text-slate-500">Pending Approval</div>
              <div className="mt-1 text-2xl font-bold font-mono tabular-nums text-amber-600">
                {travelRequests.filter((r) => r.status === 'pending').length}
              </div>
            </div>
            <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4">
              <div className="text-xs text-slate-500">Approved</div>
              <div className="mt-1 text-2xl font-bold font-mono tabular-nums text-emerald-600">
                {travelRequests.filter((r) => r.status === 'approved').length}
              </div>
            </div>
            <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4">
              <div className="text-xs text-slate-500">Metro City Trips</div>
              <div className="mt-1 text-2xl font-bold font-mono tabular-nums">
                {travelRequests.filter((r) => r.destinationType === 'other_metro_city').length}
              </div>
            </div>
          </div>

          {/* Filter & Action Toolbar */}
          <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4 flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2 flex-1 min-w-[240px]">
              <div className="relative flex-1 min-w-[180px] max-w-xs">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  placeholder="Search employee, destination, ID..."
                  value={travelSearch}
                  onChange={(e) => {
                    setTravelSearch(e.target.value);
                    setTravelPage(1);
                  }}
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 pl-8 pr-3 py-2 text-xs"
                />
              </div>
              <select
                value={travelDestFilter}
                onChange={(e) => {
                  setTravelDestFilter(e.target.value as 'all' | TravelDestinationType);
                  setTravelPage(1);
                }}
                className="rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs"
              >
                <option value="all">All Destinations</option>
                <option value="out_of_field">Out of Field</option>
                <option value="other_metro_city">Other Metro City</option>
              </select>
              <select
                value={travelStatusFilter}
                onChange={(e) => {
                  setTravelStatusFilter(e.target.value as 'all' | 'pending' | 'approved' | 'rejected');
                  setTravelPage(1);
                }}
                className="rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs"
              >
                <option value="all">All Status</option>
                <option value="pending">Pending</option>
                <option value="approved">Approved</option>
                <option value="rejected">Rejected</option>
              </select>
              <input
                type="date"
                value={travelDateFilter}
                onChange={(e) => {
                  setTravelDateFilter(e.target.value);
                  setTravelPage(1);
                }}
                className="rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs font-mono"
                title="Filter from travel date"
              />
            </div>

            <button
              type="button"
              onClick={openNewTravelModal}
              className="min-h-[40px] px-4 rounded-xl bg-[#0F2922] hover:bg-emerald-900 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
            >
              <Plus className="w-4 h-4" />
              <span>Request Travel Approval</span>
            </button>
          </div>

          {/* Requests Table */}
          <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden">
            {pagedTravels.length === 0 ? (
              <div className="p-10 text-center space-y-2">
                <Plane className="w-8 h-8 mx-auto text-slate-300 dark:text-slate-700" />
                <div className="text-sm font-semibold">No Travel Requests Found</div>
                <p className="text-xs text-slate-500">
                  Submit an out-of-field or metro city travel approval request to get started.
                </p>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 dark:bg-slate-800/60 text-slate-500">
                    <tr>
                      <th className="py-3 px-4 font-semibold">Travel ID</th>
                      <th className="py-3 px-4 font-semibold">Employee</th>
                      <th className="py-3 px-4 font-semibold">Destination</th>
                      <th className="py-3 px-4 font-semibold">
                        <button
                          type="button"
                          onClick={() => setTravelSortAsc((p) => !p)}
                          className="inline-flex items-center gap-1 cursor-pointer hover:text-slate-900 dark:hover:text-white"
                        >
                          <span>Dates</span>
                          <ArrowUpDown className="w-3 h-3" />
                        </button>
                      </th>
                      <th className="py-3 px-4 font-semibold">Mode &amp; Approver</th>
                      <th className="py-3 px-4 font-semibold">Purpose</th>
                      <th className="py-3 px-4 font-semibold">Status</th>
                      <th className="py-3 px-4 font-semibold text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {pagedTravels.map((req) => (
                      <tr key={req.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                        <td className="py-3 px-4 font-mono font-semibold text-slate-800 dark:text-slate-200 whitespace-nowrap">
                          {req.travelCode}
                        </td>
                        <td className="py-3 px-4">
                          <div className="font-semibold text-slate-900 dark:text-slate-100">{req.userName}</div>
                          <div className="text-[11px] font-mono text-slate-400">ID: {req.employeeCode}</div>
                        </td>
                        <td className="py-3 px-4">
                          <div className="font-medium text-slate-900 dark:text-slate-100">{req.destination}</div>
                          <div className="text-[11px] text-slate-500">
                            {formatDestinationType(req.destinationType)}
                            {req.isOutstation ? ' · Outstation' : ''}
                          </div>
                        </td>
                        <td className="py-3 px-4 font-mono tabular-nums whitespace-nowrap">
                          {req.startDate} → {req.endDate}
                        </td>
                        <td className="py-3 px-4">
                          <div className="font-medium">{formatTransportMode(req.transportMode)}</div>
                          <div className="text-[11px] text-slate-500">Approver: {req.approverName}</div>
                        </td>
                        <td className="py-3 px-4 max-w-[200px]">
                          <div className="line-clamp-2 text-slate-600 dark:text-slate-300">{req.purpose}</div>
                          {req.approverRemarks && (
                            <div className="text-[11px] text-emerald-700 dark:text-emerald-400 mt-0.5">
                              Note: {req.approverRemarks}
                            </div>
                          )}
                        </td>
                        <td className="py-3 px-4 whitespace-nowrap">
                          <span className={`inline-flex items-center px-2 py-0.5 rounded-md text-[11px] font-semibold uppercase ${STATUS_BADGE[req.status]}`}>
                            {req.status}
                          </span>
                        </td>
                        <td className="py-3 px-4 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1.5">
                            {isSupervisorView && req.status === 'pending' && (
                              <button
                                type="button"
                                onClick={() => {
                                  setReviewingTravel(req);
                                  setReviewRemarks('');
                                }}
                                className="min-h-[30px] px-2.5 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-[11px] font-semibold cursor-pointer"
                              >
                                Review
                              </button>
                            )}
                            {(isSupervisorView || (req.userId === profile.uid && req.status === 'pending')) && (
                              <button
                                type="button"
                                onClick={() => void handleDeleteTravel(req)}
                                className="p-1.5 rounded-lg border border-rose-200 dark:border-rose-900 text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 cursor-pointer"
                                title="Delete Request"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            {travelTotalPages > 1 && (
              <div className="px-4 py-3 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between text-xs">
                <span className="text-slate-500">
                  Page {travelPage} of {travelTotalPages} ({filteredTravels.length} entries)
                </span>
                <div className="flex gap-1.5">
                  <button
                    type="button"
                    disabled={travelPage <= 1}
                    onClick={() => setTravelPage((p) => Math.max(1, p - 1))}
                    className="px-3 py-1 rounded-lg border border-slate-300 dark:border-slate-700 disabled:opacity-40 cursor-pointer"
                  >
                    Prev
                  </button>
                  <button
                    type="button"
                    disabled={travelPage >= travelTotalPages}
                    onClick={() => setTravelPage((p) => Math.min(travelTotalPages, p + 1))}
                    className="px-3 py-1 rounded-lg border border-slate-300 dark:border-slate-700 disabled:opacity-40 cursor-pointer"
                  >
                    Next
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* ==================== SUB-TAB 2: TRAVEL LOG ==================== */}
      {subTab === 'travel_log' && (
        <div className="space-y-4">
          <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4 flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2 flex-1 min-w-[220px]">
              <div className="relative flex-1 min-w-[180px] max-w-xs">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  placeholder="Search Travel ID, staff, destination..."
                  value={travelSearch}
                  onChange={(e) => {
                    setTravelSearch(e.target.value);
                    setTravelPage(1);
                  }}
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 pl-8 pr-3 py-2 text-xs"
                />
              </div>
              <label className="inline-flex items-center gap-2 rounded-xl border border-slate-300 dark:border-slate-700 px-3 py-2 text-xs font-medium cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={outstationOnly}
                  onChange={(e) => {
                    setOutstationOnly(e.target.checked);
                    setTravelPage(1);
                  }}
                  className="rounded border-slate-300"
                />
                <span>Outstation Trips Only</span>
              </label>
              <select
                value={travelStatusFilter}
                onChange={(e) => setTravelStatusFilter(e.target.value as 'all' | 'pending' | 'approved' | 'rejected')}
                className="rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs"
              >
                <option value="all">All Status</option>
                <option value="approved">Approved</option>
                <option value="pending">Pending</option>
                <option value="rejected">Rejected</option>
              </select>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => handleExportTravelLog('csv')}
                className="min-h-[38px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-semibold inline-flex items-center gap-1.5 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                <span>CSV</span>
              </button>
              <button
                type="button"
                onClick={() => handleExportTravelLog('excel')}
                className="min-h-[38px] px-3 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <FileSpreadsheet className="w-3.5 h-3.5" />
                <span>Excel</span>
              </button>
              <button
                type="button"
                onClick={() => handleExportTravelLog('pdf')}
                className="min-h-[38px] px-3 rounded-xl bg-[#0F2922] hover:bg-emerald-950 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <FileText className="w-3.5 h-3.5" />
                <span>PDF</span>
              </button>
            </div>
          </div>

          <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 dark:bg-slate-800/60 text-slate-500">
                  <tr>
                    <th className="py-3 px-4 font-semibold">Travel ID</th>
                    <th className="py-3 px-4 font-semibold">Employee Name</th>
                    <th className="py-3 px-4 font-semibold">Destination</th>
                    <th className="py-3 px-4 font-semibold">Travel Dates</th>
                    <th className="py-3 px-4 font-semibold">Purpose</th>
                    <th className="py-3 px-4 font-semibold">Outstation</th>
                    <th className="py-3 px-4 font-semibold">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {pagedTravels.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="py-8 text-center text-slate-400">
                        No filed travel records match your filter.
                      </td>
                    </tr>
                  ) : (
                    pagedTravels.map((req) => (
                      <tr key={req.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                        <td className="py-3 px-4 font-mono font-bold whitespace-nowrap">{req.travelCode}</td>
                        <td className="py-3 px-4 font-semibold">{req.userName}</td>
                        <td className="py-3 px-4">
                          <div>{req.destination}</div>
                          <div className="text-[11px] text-slate-400">{formatDestinationType(req.destinationType)}</div>
                        </td>
                        <td className="py-3 px-4 font-mono tabular-nums whitespace-nowrap">
                          {req.startDate} → {req.endDate}
                        </td>
                        <td className="py-3 px-4 max-w-[240px] text-slate-600 dark:text-slate-300">{req.purpose}</td>
                        <td className="py-3 px-4 whitespace-nowrap">
                          <label className="inline-flex items-center gap-2 cursor-pointer select-none">
                            <input
                              type="checkbox"
                              checked={req.isOutstation}
                              onChange={() => void handleToggleOutstation(req)}
                              className="rounded border-slate-300"
                            />
                            <span className={req.isOutstation ? 'font-semibold text-amber-700 dark:text-amber-300' : 'text-slate-400'}>
                              {req.isOutstation ? 'Outstation' : 'Local'}
                            </span>
                          </label>
                        </td>
                        <td className="py-3 px-4 whitespace-nowrap">
                          <span className={`inline-flex items-center px-2 py-0.5 rounded-md text-[11px] font-semibold uppercase ${STATUS_BADGE[req.status]}`}>
                            {req.status}
                          </span>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* ==================== SUB-TAB 3: VEHICLE LOG ==================== */}
      {subTab === 'vehicle_log' && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4">
              <div className="text-xs text-slate-500">Total Mileage Tracked</div>
              <div className="mt-1 text-2xl font-bold font-mono tabular-nums">
                {vehicleStats.totalKm.toLocaleString('en-IN')} km
              </div>
            </div>
            <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4">
              <div className="text-xs text-slate-500">Total Fuel Spend</div>
              <div className="mt-1 text-2xl font-bold font-mono tabular-nums">
                INR {vehicleStats.totalFuel.toLocaleString('en-IN')}
              </div>
            </div>
            <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4">
              <div className="text-xs text-slate-500">Logs with Maintenance Notes</div>
              <div className="mt-1 text-2xl font-bold font-mono tabular-nums">{vehicleStats.maintCount}</div>
            </div>
          </div>

          <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4 flex flex-wrap items-center justify-between gap-3">
            <div className="relative flex-1 min-w-[200px] max-w-sm">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                placeholder="Search vehicle no, driver, destination..."
                value={vehSearch}
                onChange={(e) => {
                  setVehSearch(e.target.value);
                  setVehPage(1);
                }}
                className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 pl-8 pr-3 py-2 text-xs"
              />
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => handleExportVehicleLog('csv')}
                className="min-h-[38px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                <span>CSV</span>
              </button>
              <button
                type="button"
                onClick={() => handleExportVehicleLog('pdf')}
                className="min-h-[38px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <FileText className="w-3.5 h-3.5" />
                <span>PDF</span>
              </button>
              <button
                type="button"
                onClick={() => openVehicleModal()}
                className="min-h-[38px] px-4 rounded-xl bg-[#0F2922] hover:bg-emerald-900 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                <span>Add Vehicle Log</span>
              </button>
            </div>
          </div>

          <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 dark:bg-slate-800/60 text-slate-500">
                  <tr>
                    <th className="py-3 px-4 font-semibold">Date</th>
                    <th className="py-3 px-4 font-semibold">Vehicle &amp; Driver</th>
                    <th className="py-3 px-4 font-semibold">Destination &amp; Purpose</th>
                    <th className="py-3 px-4 font-semibold text-right">Start → End KM</th>
                    <th className="py-3 px-4 font-semibold text-right">Mileage (km)</th>
                    <th className="py-3 px-4 font-semibold">Maintenance Notes</th>
                    <th className="py-3 px-4 font-semibold text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {pagedVehicles.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="py-8 text-center text-slate-400">
                        No vehicle logs recorded yet.
                      </td>
                    </tr>
                  ) : (
                    pagedVehicles.map((log) => {
                      const km = Math.max(0, log.endOdo - log.startOdo);
                      const canEdit = isSupervisorView || log.userId === profile.uid;
                      return (
                        <tr key={log.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                          <td className="py-3 px-4 font-mono whitespace-nowrap">{log.date}</td>
                          <td className="py-3 px-4">
                            <div className="font-mono font-bold text-slate-900 dark:text-slate-100">{log.vehicleNo}</div>
                            <div className="text-[11px] text-slate-500">Driver: {log.driverName || log.userName}</div>
                          </td>
                          <td className="py-3 px-4 max-w-[220px]">
                            <div className="font-medium">{log.destination || 'Field Route'}</div>
                            <div className="text-[11px] text-slate-500 line-clamp-1">{log.purpose}</div>
                          </td>
                          <td className="py-3 px-4 text-right font-mono tabular-nums whitespace-nowrap">
                            {log.startOdo} → {log.endOdo}
                          </td>
                          <td className="py-3 px-4 text-right font-mono font-bold tabular-nums text-emerald-700 dark:text-emerald-400 whitespace-nowrap">
                            {km} km
                            {log.fuelCost > 0 && (
                              <div className="text-[10px] font-normal text-slate-400">Fuel: INR {log.fuelCost}</div>
                            )}
                          </td>
                          <td className="py-3 px-4 max-w-[180px] text-slate-600 dark:text-slate-300">
                            {log.maintenanceNotes || '—'}
                          </td>
                          <td className="py-3 px-4 text-right whitespace-nowrap">
                            {canEdit && (
                              <div className="inline-flex items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => openVehicleModal(log)}
                                  className="p-1.5 rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                                  title="Edit Vehicle Log"
                                >
                                  <Edit3 className="w-3.5 h-3.5" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => void handleDeleteVehicleLog(log)}
                                  className="p-1.5 rounded-lg border border-rose-200 dark:border-rose-900 text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 cursor-pointer"
                                  title="Delete Vehicle Log"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            )}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
            {vehTotalPages > 1 && (
              <div className="px-4 py-3 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between text-xs">
                <span className="text-slate-500">Page {vehPage} of {vehTotalPages}</span>
                <div className="flex gap-1.5">
                  <button
                    type="button"
                    disabled={vehPage <= 1}
                    onClick={() => setVehPage((p) => Math.max(1, p - 1))}
                    className="px-3 py-1 rounded-lg border border-slate-300 dark:border-slate-700 disabled:opacity-40 cursor-pointer"
                  >
                    Prev
                  </button>
                  <button
                    type="button"
                    disabled={vehPage >= vehTotalPages}
                    onClick={() => setVehPage((p) => Math.min(vehTotalPages, p + 1))}
                    className="px-3 py-1 rounded-lg border border-slate-300 dark:border-slate-700 disabled:opacity-40 cursor-pointer"
                  >
                    Next
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* ==================== SUB-TAB 4: TRANSPORT FACILITY ==================== */}
      {subTab === 'transport_facility' && (
        <div className="space-y-4">
          {/* Available Fleet & Booking Desks */}
          <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-bold">Available Transport Facilities (Cab, Bus, Train, Flight, Fleet)</h3>
                <p className="text-xs text-slate-500">
                  Check live availability, assigned vehicle &amp; driver details, or submit a booking request.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {isSupervisorView && onSaveMasterData && (
                  <button
                    type="button"
                    onClick={() => openFacilityModal()}
                    className="min-h-[36px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Add Facility</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => openBookingModal()}
                  className="min-h-[36px] px-3.5 rounded-xl bg-[#0F2922] hover:bg-emerald-900 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>New Booking Request</span>
                </button>
              </div>
            </div>

            {masterData.transportFacilities.length === 0 ? (
              <div className="rounded-xl border border-dashed border-slate-300 dark:border-slate-700 p-6 text-center space-y-2">
                <div className="text-xs text-slate-500">No transport facilities listed yet.</div>
                {isSupervisorView && onSaveMasterData && (
                  <button
                    type="button"
                    onClick={() => openFacilityModal()}
                    className="min-h-[36px] px-3.5 rounded-xl bg-[#0F766E] hover:bg-[#0D5C4B] text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Add First Facility</span>
                  </button>
                )}
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                {masterData.transportFacilities.map((fac) => (
                  <div
                    key={fac.id}
                    className="rounded-xl border border-slate-200 dark:border-slate-800 p-3.5 flex flex-col justify-between gap-3 bg-slate-50/50 dark:bg-slate-950/40"
                  >
                    <div className="space-y-1">
                      <div className="flex items-start justify-between gap-2">
                        <div className="font-semibold text-sm text-slate-900 dark:text-slate-100">{fac.name}</div>
                        <span className={`px-2 py-0.5 rounded-md text-[10px] font-semibold uppercase shrink-0 ${STATUS_BADGE[fac.availability]}`}>
                          {fac.availability}
                        </span>
                      </div>
                      <div className="text-xs text-slate-500">
                        {formatTransportMode(fac.type)} · <span className="font-mono">{fac.vehicleNo}</span>
                      </div>
                      <div className="text-xs text-slate-600 dark:text-slate-300">
                        Driver/Desk: <strong>{fac.driverName}</strong>
                        {fac.driverPhone ? ` (${fac.driverPhone})` : ''}
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => openBookingModal(undefined, fac)}
                        className="flex-1 min-w-[92px] min-h-[34px] rounded-lg bg-[#0F766E] hover:bg-[#0D5C4B] text-white text-xs font-semibold cursor-pointer"
                      >
                        Book Now
                      </button>
                      {isSupervisorView && onSaveMasterData && (
                        <>
                          <button
                            type="button"
                            onClick={() => void handleToggleFacilityStatus(fac)}
                            className="min-h-[34px] px-2.5 rounded-lg border border-slate-300 dark:border-slate-700 text-[11px] font-semibold cursor-pointer hover:bg-slate-100 dark:hover:bg-slate-800"
                            title="Cycle Availability Status"
                          >
                            Status
                          </button>
                          <button
                            type="button"
                            onClick={() => openFacilityModal(fac)}
                            className="min-h-[34px] px-2.5 rounded-lg border border-teal-200 dark:border-teal-800 bg-teal-50/70 dark:bg-teal-950/40 text-teal-800 dark:text-teal-300 hover:bg-teal-100 dark:hover:bg-teal-900/50 text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer"
                            title="Edit Facility"
                            aria-label={`Edit ${fac.name}`}
                          >
                            <Edit3 className="w-3.5 h-3.5" />
                            <span>Edit</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => setDeletingFacility(fac)}
                            className="min-h-[34px] px-2 rounded-lg border border-amber-200 dark:border-amber-800 bg-amber-50/70 dark:bg-amber-950/40 text-amber-800 dark:text-amber-300 hover:bg-amber-100 dark:hover:bg-amber-900/50 text-[11px] font-semibold inline-flex items-center justify-center cursor-pointer"
                            title="Delete Facility"
                            aria-label={`Delete ${fac.name}`}
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Booking History Table */}
          <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden">
            <div className="p-4 border-b border-slate-100 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
              <h3 className="text-sm font-bold">Transport Booking History</h3>
              <div className="relative w-full sm:w-64">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  placeholder="Search bookings, route, driver..."
                  value={bookingSearch}
                  onChange={(e) => {
                    setBookingSearch(e.target.value);
                    setBookingPage(1);
                  }}
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 pl-8 pr-3 py-1.5 text-xs"
                />
              </div>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 dark:bg-slate-800/60 text-slate-500">
                  <tr>
                    <th className="py-3 px-4 font-semibold">Date</th>
                    <th className="py-3 px-4 font-semibold">Requester</th>
                    <th className="py-3 px-4 font-semibold">Facility &amp; Route</th>
                    <th className="py-3 px-4 font-semibold">Assigned Vehicle &amp; Driver</th>
                    <th className="py-3 px-4 font-semibold">Availability</th>
                    <th className="py-3 px-4 font-semibold">Booking Status</th>
                    <th className="py-3 px-4 font-semibold text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {pagedBookings.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="py-8 text-center text-slate-400">
                        No transport bookings found.
                      </td>
                    </tr>
                  ) : (
                    pagedBookings.map((b) => (
                      <tr key={b.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                        <td className="py-3 px-4 font-mono whitespace-nowrap">{b.travelDate}</td>
                        <td className="py-3 px-4 font-semibold">{b.userName}</td>
                        <td className="py-3 px-4">
                          <div className="font-medium">{formatTransportMode(b.facilityType)} · {b.route}</div>
                          <div className="text-[11px] text-slate-500">{b.purpose}</div>
                        </td>
                        <td className="py-3 px-4">
                          <div className="font-mono font-semibold">{b.vehicleAssigned || 'Pending'}</div>
                          <div className="text-[11px] text-slate-500">
                            {b.driverName || 'Unassigned'} {b.driverPhone ? `· ${b.driverPhone}` : ''}
                          </div>
                        </td>
                        <td className="py-3 px-4 whitespace-nowrap">
                          <span className={`px-2 py-0.5 rounded-md text-[10px] font-semibold uppercase ${STATUS_BADGE[b.availabilityStatus]}`}>
                            {b.availabilityStatus.replace('_', ' ')}
                          </span>
                        </td>
                        <td className="py-3 px-4 whitespace-nowrap">
                          <span className={`px-2 py-0.5 rounded-md text-[10px] font-semibold uppercase ${STATUS_BADGE[b.bookingStatus]}`}>
                            {b.bookingStatus}
                          </span>
                        </td>
                        <td className="py-3 px-4 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1.5">
                            {isSupervisorView && (
                              <button
                                type="button"
                                onClick={() => openBookingModal(b)}
                                className="px-2.5 py-1 rounded-lg border border-slate-300 dark:border-slate-700 text-[11px] font-semibold cursor-pointer hover:bg-slate-100 dark:hover:bg-slate-800"
                              >
                                Manage
                              </button>
                            )}
                            {(isSupervisorView || (b.userId === profile.uid && b.bookingStatus === 'pending')) && (
                              <button
                                type="button"
                                onClick={() =>
                                  void deleteDoc(doc(db, 'transportBookings', b.id)).then(() =>
                                    onToast('Booking deleted.')
                                  )
                                }
                                className="p-1.5 rounded-lg border border-rose-200 dark:border-rose-900 text-rose-600 hover:bg-rose-50 cursor-pointer"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
            {bookingTotalPages > 1 && (
              <div className="px-4 py-3 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between text-xs">
                <span className="text-slate-500">Page {bookingPage} of {bookingTotalPages}</span>
                <div className="flex gap-1.5">
                  <button
                    type="button"
                    disabled={bookingPage <= 1}
                    onClick={() => setBookingPage((p) => Math.max(1, p - 1))}
                    className="px-3 py-1 rounded-lg border border-slate-300 dark:border-slate-700 disabled:opacity-40 cursor-pointer"
                  >
                    Prev
                  </button>
                  <button
                    type="button"
                    disabled={bookingPage >= bookingTotalPages}
                    onClick={() => setBookingPage((p) => Math.min(bookingTotalPages, p + 1))}
                    className="px-3 py-1 rounded-lg border border-slate-300 dark:border-slate-700 disabled:opacity-40 cursor-pointer"
                  >
                    Next
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* ==================== MODAL: NEW TRAVEL APPROVAL REQUEST ==================== */}
      {showTravelModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 backdrop-blur-sm p-4 overflow-y-auto">
          <form
            onSubmit={(e) => void handleCreateTravelRequest(e)}
            className="w-full max-w-lg rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 space-y-4 my-8"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold">Request Travel Approval</h3>
              <button type="button" onClick={() => setShowTravelModal(false)} className="p-1.5 cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <div>
                <label className="block font-medium mb-1">Employee Name</label>
                {isSupervisorView && team.length > 0 ? (
                  <select
                    value={reqEmployeeUid}
                    onChange={(e) => {
                      setReqEmployeeUid(e.target.value);
                      setReqEmployeeCode(e.target.value.slice(0, 8).toUpperCase());
                    }}
                    className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
                  >
                    {team.map((m) => (
                      <option key={m.uid} value={m.uid}>
                        {m.name} ({m.designation || m.role})
                      </option>
                    ))}
                  </select>
                ) : (
                  <input
                    type="text"
                    readOnly
                    value={profile.name}
                    className="w-full rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-sm"
                  />
                )}
              </div>
              <div>
                <label className="block font-medium mb-1">Employee ID</label>
                <input
                  type="text"
                  required
                  value={reqEmployeeCode}
                  onChange={(e) => setReqEmployeeCode(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm font-mono"
                />
              </div>
              <div>
                <label className="block font-medium mb-1">Destination Type</label>
                <select
                  value={reqDestType}
                  onChange={(e) => setReqDestType(e.target.value as TravelDestinationType)}
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
                >
                  <option value="out_of_field">Out of Field</option>
                  <option value="other_metro_city">Other Metro City</option>
                </select>
              </div>
              <div>
                <label className="block font-medium mb-1">Destination City / Site</label>
                <input
                  type="text"
                  required
                  placeholder="e.g. Mumbai / District HQ"
                  value={reqDestination}
                  onChange={(e) => setReqDestination(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block font-medium mb-1">Start Date</label>
                <input
                  type="date"
                  required
                  value={reqStartDate}
                  onChange={(e) => setReqStartDate(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm font-mono"
                />
              </div>
              <div>
                <label className="block font-medium mb-1">End Date</label>
                <input
                  type="date"
                  required
                  value={reqEndDate}
                  onChange={(e) => setReqEndDate(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm font-mono"
                />
              </div>
              <div>
                <label className="block font-medium mb-1">Mode of Transport</label>
                <select
                  value={reqMode}
                  onChange={(e) => setReqMode(e.target.value as TravelRequest['transportMode'])}
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
                >
                  <option value="official_vehicle">Official Vehicle</option>
                  <option value="cab">Cab / Taxi</option>
                  <option value="bus">Bus</option>
                  <option value="train">Train</option>
                  <option value="flight">Flight</option>
                  <option value="two_wheeler">Two-Wheeler</option>
                </select>
              </div>
              <div>
                <label className="block font-medium mb-1">Approver</label>
                <select
                  value={reqApproverId}
                  onChange={(e) => setReqApproverId(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
                >
                  {approvers.map((a) => (
                    <option key={a.uid} value={a.uid}>
                      {a.name}
                    </option>
                  ))}
                </select>
              </div>
              <div className="sm:col-span-2">
                <label className="block font-medium mb-1">Purpose of Travel</label>
                <textarea
                  rows={2}
                  required
                  placeholder="Describe project meeting, donor review, or outstation field visit..."
                  value={reqPurpose}
                  onChange={(e) => setReqPurpose(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
                />
              </div>
              <label className="sm:col-span-2 inline-flex items-center gap-2 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={reqIsOutstation}
                  onChange={(e) => setReqIsOutstation(e.target.checked)}
                  className="rounded border-slate-300"
                />
                <span>Mark this trip as Outstation in Travel Log</span>
              </label>
            </div>
            <div className="flex gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowTravelModal(false)}
                className="flex-1 min-h-[42px] rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-semibold cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={travelSaving}
                className="flex-1 min-h-[42px] rounded-xl bg-[#0F2922] hover:bg-emerald-900 text-white text-xs font-semibold cursor-pointer disabled:opacity-60"
              >
                {travelSaving ? 'Submitting...' : 'Submit Approval Request'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* ==================== MODAL: REVIEW TRAVEL REQUEST ==================== */}
      {reviewingTravel && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 backdrop-blur-sm p-4">
          <div className="w-full max-w-md rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold">Review Travel Request — {reviewingTravel.travelCode}</h3>
              <button type="button" onClick={() => setReviewingTravel(null)} className="p-1.5 cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 p-3.5 text-xs space-y-1">
              <div><strong>Employee:</strong> {reviewingTravel.userName} ({reviewingTravel.employeeCode})</div>
              <div><strong>Destination:</strong> {reviewingTravel.destination} ({formatDestinationType(reviewingTravel.destinationType)})</div>
              <div><strong>Dates:</strong> {reviewingTravel.startDate} to {reviewingTravel.endDate}</div>
              <div><strong>Mode:</strong> {formatTransportMode(reviewingTravel.transportMode)}</div>
              <div><strong>Purpose:</strong> {reviewingTravel.purpose}</div>
            </div>
            <div className="text-xs">
              <label className="block font-medium mb-1">Approver Remarks (Optional)</label>
              <input
                type="text"
                placeholder="e.g. Approved with official cab reimbursement"
                value={reviewRemarks}
                onChange={(e) => setReviewRemarks(e.target.value)}
                className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
              />
            </div>
            <div className="flex gap-2">
              <button
                type="button"
                disabled={reviewBusy}
                onClick={() => void handleReviewTravel('rejected')}
                className="flex-1 min-h-[42px] rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-60"
              >
                <XCircle className="w-4 h-4" />
                <span>Reject</span>
              </button>
              <button
                type="button"
                disabled={reviewBusy}
                onClick={() => void handleReviewTravel('approved')}
                className="flex-1 min-h-[42px] rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-60"
              >
                <CheckCircle2 className="w-4 h-4" />
                <span>Approve</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ==================== MODAL: ADD / EDIT VEHICLE LOG ==================== */}
      {showVehModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 backdrop-blur-sm p-4 overflow-y-auto">
          <form
            onSubmit={(e) => void handleSaveVehicleLog(e)}
            className="w-full max-w-lg rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 space-y-4 my-8"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold">
                {editingVehicle ? `Edit Vehicle Log — ${editingVehicle.vehicleNo}` : 'New Vehicle Log Entry'}
              </h3>
              <button type="button" onClick={() => setShowVehModal(false)} className="p-1.5 cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <div>
                <label className="block font-medium mb-1">Vehicle Number</label>
                <input
                  type="text"
                  required
                  placeholder="MH-12-AB-1234"
                  value={vNumber}
                  onChange={(e) => setVNumber(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm font-mono uppercase"
                />
              </div>
              <div>
                <label className="block font-medium mb-1">Driver Name</label>
                <input
                  type="text"
                  required
                  value={vDriver}
                  onChange={(e) => setVDriver(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block font-medium mb-1">Trip Date</label>
                <input
                  type="date"
                  required
                  value={vDate}
                  onChange={(e) => setVDate(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm font-mono"
                />
              </div>
              <div>
                <label className="block font-medium mb-1">Destination</label>
                <input
                  type="text"
                  required
                  placeholder="e.g. Baramati Cluster"
                  value={vDestination}
                  onChange={(e) => setVDestination(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block font-medium mb-1">Start KM</label>
                <input
                  type="number"
                  required
                  min={0}
                  value={vStartKm}
                  onChange={(e) => setVStartKm(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm font-mono"
                />
              </div>
              <div>
                <label className="block font-medium mb-1">End KM</label>
                <input
                  type="number"
                  required
                  min={0}
                  value={vEndKm}
                  onChange={(e) => setVEndKm(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm font-mono"
                />
              </div>
              <div>
                <label className="block font-medium mb-1">Fuel Cost (INR)</label>
                <input
                  type="number"
                  min={0}
                  value={vFuelCost}
                  onChange={(e) => setVFuelCost(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm font-mono"
                />
              </div>
              <div>
                <label className="block font-medium mb-1">Purpose</label>
                <input
                  type="text"
                  required
                  placeholder="Field visit / material delivery"
                  value={vPurpose}
                  onChange={(e) => setVPurpose(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block font-medium mb-1">Maintenance Notes (Optional)</label>
                <textarea
                  rows={2}
                  placeholder="Tire pressure checked, oil change due at 45,000 km..."
                  value={vMaintenance}
                  onChange={(e) => setVMaintenance(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
                />
              </div>
            </div>
            <div className="flex gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowVehModal(false)}
                className="flex-1 min-h-[42px] rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-semibold cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={vehBusy}
                className="flex-1 min-h-[42px] rounded-xl bg-[#0F2922] text-white text-xs font-semibold cursor-pointer disabled:opacity-60"
              >
                {vehBusy ? 'Saving...' : editingVehicle ? 'Update Log' : 'Save Vehicle Log'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* ==================== MODAL: TRANSPORT BOOKING ==================== */}
      {showBookingModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 backdrop-blur-sm p-4 overflow-y-auto">
          <form
            onSubmit={(e) => void handleSaveBooking(e)}
            className="w-full max-w-lg rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 space-y-4 my-8"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold">
                {editingBooking ? 'Manage Transport Booking' : 'Transport Booking Request'}
              </h3>
              <button type="button" onClick={() => setShowBookingModal(false)} className="p-1.5 cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <div>
                <label className="block font-medium mb-1">Transport Type</label>
                <select
                  value={bFacilityType}
                  onChange={(e) => setBFacilityType(e.target.value as TransportBooking['facilityType'])}
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
                >
                  <option value="cab">Cab / Taxi</option>
                  <option value="official_vehicle">Official Vehicle</option>
                  <option value="bus">Bus</option>
                  <option value="train">Train</option>
                  <option value="flight">Flight</option>
                </select>
              </div>
              <div>
                <label className="block font-medium mb-1">Travel Date</label>
                <input
                  type="date"
                  required
                  value={bDate}
                  onChange={(e) => setBDate(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm font-mono"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block font-medium mb-1">Route (Pickup → Drop)</label>
                <input
                  type="text"
                  required
                  placeholder="e.g. Pune Office → Nashik Project Center"
                  value={bRoute}
                  onChange={(e) => setBRoute(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block font-medium mb-1">Purpose</label>
                <input
                  type="text"
                  required
                  placeholder="Field inspection / Training team transfer"
                  value={bPurpose}
                  onChange={(e) => setBPurpose(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block font-medium mb-1">Assigned Vehicle / Ticket Ref</label>
                <input
                  type="text"
                  placeholder="MH-12-SF-4021 or PNR"
                  value={bVehicleAssigned}
                  onChange={(e) => setBVehicleAssigned(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm font-mono"
                />
              </div>
              <div>
                <label className="block font-medium mb-1">Driver / Coordinator Name</label>
                <input
                  type="text"
                  placeholder="Driver name"
                  value={bDriverName}
                  onChange={(e) => setBDriverName(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block font-medium mb-1">Driver Phone</label>
                <input
                  type="tel"
                  placeholder="+91 ..."
                  value={bDriverPhone}
                  onChange={(e) => setBDriverPhone(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm font-mono"
                />
              </div>
              {isSupervisorView && (
                <div>
                  <label className="block font-medium mb-1">Booking Status</label>
                  <select
                    value={bBookingStatus}
                    onChange={(e) => setBBookingStatus(e.target.value as TransportBooking['bookingStatus'])}
                    className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
                  >
                    <option value="pending">Pending</option>
                    <option value="confirmed">Confirmed</option>
                    <option value="completed">Completed</option>
                    <option value="cancelled">Cancelled</option>
                  </select>
                </div>
              )}
              <div className="sm:col-span-2">
                <label className="block font-medium mb-1">Notes</label>
                <input
                  type="text"
                  placeholder="Pickup timing or luggage instructions"
                  value={bNotes}
                  onChange={(e) => setBNotes(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
                />
              </div>
            </div>
            <div className="flex gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowBookingModal(false)}
                className="flex-1 min-h-[42px] rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-semibold cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={bookingBusy}
                className="flex-1 min-h-[42px] rounded-xl bg-[#0F2922] text-white text-xs font-semibold cursor-pointer disabled:opacity-60"
              >
                {bookingBusy ? 'Saving...' : editingBooking ? 'Update Booking' : 'Submit Booking'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* ==================== MODAL: ADD / EDIT TRANSPORT FACILITY (ADMIN) ==================== */}
      {showAddFacilityModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 backdrop-blur-sm p-4">
          <form
            onSubmit={(e) => void handleSaveFacility(e)}
            className="w-full max-w-md rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 space-y-4"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold">
                {editingFacility ? 'Edit Transport Facility' : 'Add Transport Facility'}
              </h3>
              <button
                type="button"
                onClick={() => {
                  setShowAddFacilityModal(false);
                  setEditingFacility(null);
                }}
                className="p-1.5 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="space-y-3 text-xs">
              <div>
                <label className="block font-medium mb-1">Facility Name</label>
                <input
                  type="text"
                  required
                  placeholder="e.g. Bolero Field Jeep #2"
                  value={fName}
                  onChange={(e) => setFName(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium mb-1">Type</label>
                  <select
                    value={fType}
                    onChange={(e) => setFType(e.target.value as TransportFacilityItem['type'])}
                    className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
                  >
                    <option value="official_vehicle">Official Vehicle</option>
                    <option value="cab">Cab</option>
                    <option value="bus">Bus</option>
                    <option value="train">Train</option>
                    <option value="flight">Flight</option>
                  </select>
                </div>
                <div>
                  <label className="block font-medium mb-1">Availability</label>
                  <select
                    value={fAvail}
                    onChange={(e) => setFAvail(e.target.value as TransportFacilityItem['availability'])}
                    className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
                  >
                    <option value="available">Available</option>
                    <option value="booked">Booked</option>
                    <option value="maintenance">Maintenance</option>
                  </select>
                </div>
              </div>
              <div>
                <label className="block font-medium mb-1">Vehicle Number / Desk Code</label>
                <input
                  type="text"
                  placeholder="MH-12-XX-0001"
                  value={fVehicleNo}
                  onChange={(e) => setFVehicleNo(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm font-mono"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium mb-1">Driver Name</label>
                  <input
                    type="text"
                    placeholder="Driver name"
                    value={fDriverName}
                    onChange={(e) => setFDriverName(e.target.value)}
                    className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block font-medium mb-1">Driver Phone</label>
                  <input
                    type="tel"
                    placeholder="+91 ..."
                    value={fDriverPhone}
                    onChange={(e) => setFDriverPhone(e.target.value)}
                    className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm font-mono"
                  />
                </div>
              </div>
            </div>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => {
                  setShowAddFacilityModal(false);
                  setEditingFacility(null);
                }}
                className="flex-1 min-h-[40px] rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-semibold cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={facilityBusy}
                className="flex-1 min-h-[40px] rounded-xl bg-[#0F766E] hover:bg-[#0D5C4B] text-white text-xs font-semibold cursor-pointer inline-flex items-center justify-center gap-1 disabled:opacity-60"
              >
                <Check className="w-3.5 h-3.5" />
                <span>{facilityBusy ? 'Saving...' : editingFacility ? 'Update Facility' : 'Add Facility'}</span>
              </button>
            </div>
          </form>
        </div>
      )}

      {/* ==================== MODAL: CONFIRM DELETE TRANSPORT FACILITY ==================== */}
      {deletingFacility && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 backdrop-blur-sm p-4">
          <div className="w-full max-w-sm rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 space-y-4 shadow-xl">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-base font-bold text-slate-900 dark:text-slate-100">
                Delete Transport Facility?
              </h3>
              <button
                type="button"
                onClick={() => setDeletingFacility(null)}
                className="p-1.5 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 p-3 text-xs space-y-1">
              <div className="font-bold text-slate-900 dark:text-slate-100">{deletingFacility.name}</div>
              <div className="text-slate-600 dark:text-slate-300">
                {formatTransportMode(deletingFacility.type)} · <span className="font-mono">{deletingFacility.vehicleNo}</span>
              </div>
            </div>
            <p className="text-xs text-slate-600 dark:text-slate-300">
              This will permanently remove this transport facility from your organization list.
            </p>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setDeletingFacility(null)}
                className="flex-1 min-h-[40px] rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-semibold cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={facilityBusy}
                onClick={() => void handleConfirmDeleteFacility()}
                className="flex-1 min-h-[40px] rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-60"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>{facilityBusy ? 'Deleting...' : 'Confirm Delete'}</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
