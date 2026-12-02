import React, { useMemo, useState } from 'react';
import {
  deleteDoc,
  doc,
  serverTimestamp,
  setDoc,
  updateDoc,
} from 'firebase/firestore';
import {
  Briefcase,
  CheckCircle2,
  Database,
  Download,
  Edit3,
  FileSpreadsheet,
  FileText,
  FolderKanban,
  Layers,
  Plus,
  Search,
  Sparkles,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import {
  Language,
  Organization,
  OrgMasterData,
  ProjectRecord,
  UserProfile,
  WorkflowActivityRecord,
} from '../types';
import { db } from '../lib/firebase';
import { generateDocId } from '../lib/syncEngine';
import {
  buildWorkflowActivitiesReport,
  statusForWorkflowStep,
  WORKFLOW_STEPS,
} from '../lib/travelWorkflowDefaults';
import {
  downloadCsvFile,
  downloadExcelReport,
  downloadPdfReport,
  ExportContextMeta,
} from '../lib/reports';

interface ProjectDesignAdminPanelProps {
  org: Organization;
  profile: UserProfile;
  team: UserProfile[];
  lang: Language;
  projects: ProjectRecord[];
  workflowActivities: WorkflowActivityRecord[];
  masterData: OrgMasterData;
  onSaveMasterData: (next: OrgMasterData) => Promise<void>;
  onToast: (msg: string) => void;
}

type AdminSubTab = 'projects' | 'master_data';

const PAGE_SIZE = 8;

const PROJECT_STATUS_STYLE: Record<ProjectRecord['status'], string> = {
  planning: 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-700',
  active: 'bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800',
  on_hold: 'bg-amber-50 dark:bg-amber-950/50 text-amber-800 dark:text-amber-300 border border-amber-200 dark:border-amber-800',
  completed: 'bg-sky-50 dark:bg-sky-950/50 text-sky-700 dark:text-sky-300 border border-sky-200 dark:border-sky-800',
};

const PROJECT_STATUS_LABEL: Record<ProjectRecord['status'], string> = {
  planning: 'Planning',
  active: 'Active',
  on_hold: 'On Hold',
  completed: 'Completed',
};

export const ProjectDesignAdminPanel: React.FC<ProjectDesignAdminPanelProps> = ({
  org,
  profile,
  team,
  projects,
  workflowActivities,
  masterData,
  onSaveMasterData,
  onToast,
}) => {
  const [subTab, setSubTab] = useState<AdminSubTab>('projects');
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | ProjectRecord['status']>('all');
  const [page, setPage] = useState(1);

  // Add / Edit Project modal
  const [showProjectModal, setShowProjectModal] = useState(false);
  const [editingProject, setEditingProject] = useState<ProjectRecord | null>(null);
  const [pName, setPName] = useState('');
  const [pCode, setPCode] = useState('');
  const [pDescription, setPDescription] = useState('');
  const [pStatus, setPStatus] = useState<ProjectRecord['status']>('active');
  const [pStartDate, setPStartDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [pEndDate, setPEndDate] = useState('');
  const [pAssignedIds, setPAssignedIds] = useState<string[]>([]);
  const [projectSaving, setProjectSaving] = useState(false);

  // Delete confirmation modal
  const [deletingProject, setDeletingProject] = useState<ProjectRecord | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);

  // Project-wise Activity Design modal
  const [showDesignModal, setShowDesignModal] = useState(false);
  const [dProjectId, setDProjectId] = useState('');
  const [dActivityType, setDActivityType] = useState('');
  const [dOtherActivity, setDOtherActivity] = useState('');
  const [dTaskName, setDTaskName] = useState('');
  const [dActivityTitle, setDActivityTitle] = useState('');
  const [dAgentValue, setDAgentValue] = useState('');
  const [dWorkDesc, setDWorkDesc] = useState('');
  const [dOutput, setDOutput] = useState('');
  const [dOutcome, setDOutcome] = useState('');
  const [dMetrics, setDMetrics] = useState('');
  const [dStep, setDStep] = useState<1 | 2 | 3 | 4 | 5>(1);
  const [designSaving, setDesignSaving] = useState(false);

  // Sample data seeding state
  const [seedingSample, setSeedingSample] = useState(false);

  // Master data inputs
  const [newActivityType, setNewActivityType] = useState('');
  const [newOtherActivity, setNewOtherActivity] = useState('');
  const [newTaskItem, setNewTaskItem] = useState('');
  const [newExtraAgent, setNewExtraAgent] = useState('');
  const [masterSaving, setMasterSaving] = useState(false);

  // Directory of org members (ensure current admin/supervisor is included once)
  const assignableUsers = useMemo(() => {
    const map = new Map<string, UserProfile>();
    map.set(profile.uid, profile);
    team.forEach((m) => map.set(m.uid, m));
    return Array.from(map.values()).sort((a, b) => a.name.localeCompare(b.name));
  }, [team, profile]);

  const userNameById = useMemo(() => {
    const map = new Map<string, string>();
    assignableUsers.forEach((u) => map.set(u.uid, u.name));
    return map;
  }, [assignableUsers]);

  // Combined agent options for Activity Design (real staff + extra agents)
  const agentOptions = useMemo(() => {
    const list: { value: string; id: string; name: string; isTeamMember: boolean }[] = assignableUsers.map((u) => ({
      value: `uid::${u.uid}`,
      id: u.uid,
      name: `${u.name}${u.designation ? ` (${u.designation})` : ''}`,
      isTeamMember: true,
    }));
    masterData.extraAgents.forEach((name, idx) => {
      const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 40) || `agent_${idx + 1}`;
      list.push({
        value: `ext::${slug}::${name}`,
        id: `ext_${slug}`,
        name: `${name} (External Agent)`,
        isTeamMember: false,
      });
    });
    return list;
  }, [assignableUsers, masterData.extraAgents]);

  // Compute per-project metrics from workflowActivities
  const projectMetrics = useMemo(() => {
    const map = new Map<
      string,
      {
        activities: WorkflowActivityRecord[];
        count: number;
        progressPct: number;
        completedCount: number;
      }
    >();
    projects.forEach((p) => {
      const acts = workflowActivities.filter((a) => a.projectId === p.id);
      const count = acts.length;
      const completedCount = acts.filter((a) => a.workflowStep >= 5).length;
      const progressPct =
        count > 0
          ? Math.round(acts.reduce((acc, a) => acc + (a.workflowStep / 5) * 100, 0) / count)
          : p.status === 'completed'
          ? 100
          : 0;
      map.set(p.id, { activities: acts, count, progressPct, completedCount });
    });
    return map;
  }, [projects, workflowActivities]);

  const kpis = useMemo(() => {
    const totalProjects = projects.length;
    const activeProjects = projects.filter((p) => p.status === 'active').length;
    const designedActivities = workflowActivities.length;
    const agentSet = new Set<string>();
    projects.forEach((p) => (p.assignedAgentIds || []).forEach((id) => agentSet.add(id)));
    workflowActivities.forEach((a) => agentSet.add(a.agentId));
    return {
      totalProjects,
      activeProjects,
      designedActivities,
      assignedAgents: agentSet.size,
    };
  }, [projects, workflowActivities]);

  const filteredProjects = useMemo(() => {
    const q = search.trim().toLowerCase();
    return projects.filter((p) => {
      if (statusFilter !== 'all' && p.status !== statusFilter) return false;
      if (q) {
        const hay = `${p.name} ${p.code} ${p.description || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [projects, search, statusFilter]);

  const totalPages = Math.max(1, Math.ceil(filteredProjects.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const pageProjects = filteredProjects.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE);

  // Open Add / Edit Project modal
  const openAddProject = () => {
    setEditingProject(null);
    setPName('');
    setPCode(`PRJ-${String(projects.length + 1).padStart(3, '0')}`);
    setPDescription('');
    setPStatus('active');
    setPStartDate(new Date().toISOString().slice(0, 10));
    setPEndDate('');
    setPAssignedIds([profile.uid]);
    setShowProjectModal(true);
  };

  const openEditProject = (proj: ProjectRecord) => {
    setEditingProject(proj);
    setPName(proj.name);
    setPCode(proj.code);
    setPDescription(proj.description || '');
    setPStatus(proj.status);
    setPStartDate(proj.startDate || '');
    setPEndDate(proj.endDate || '');
    setPAssignedIds(Array.isArray(proj.assignedAgentIds) ? [...proj.assignedAgentIds] : []);
    setShowProjectModal(true);
  };

  const toggleAssignedAgent = (uid: string) => {
    setPAssignedIds((prev) =>
      prev.includes(uid) ? prev.filter((id) => id !== uid) : [...prev, uid]
    );
  };

  const handleSaveProject = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanName = pName.trim();
    const cleanCode = pCode.trim().toUpperCase();
    if (cleanName.length < 2) {
      onToast('Project name must be at least 2 characters.');
      return;
    }
    if (cleanCode.length < 2) {
      onToast('Project code must be at least 2 characters.');
      return;
    }
    setProjectSaving(true);
    try {
      const assigned = pAssignedIds.slice(0, 50);
      if (editingProject) {
        const updatePayload: Record<string, unknown> = {
          name: cleanName.slice(0, 140),
          code: cleanCode.slice(0, 32),
          description: pDescription.trim().slice(0, 1000),
          status: pStatus,
          startDate: pStartDate.trim().slice(0, 20),
          endDate: pEndDate.trim().slice(0, 20),
          assignedAgentIds: assigned,
          updatedAt: serverTimestamp(),
        };
        await updateDoc(doc(db, 'projects', editingProject.id), updatePayload);
        onToast(`Updated project "${cleanName}".`);
      } else {
        const id = generateDocId('prj');
        const createPayload: Record<string, unknown> = {
          orgId: org.id,
          reportingTo: profile.uid,
          name: cleanName.slice(0, 140),
          code: cleanCode.slice(0, 32),
          description: pDescription.trim().slice(0, 1000),
          status: pStatus,
          startDate: pStartDate.trim().slice(0, 20),
          endDate: pEndDate.trim().slice(0, 20),
          assignedAgentIds: assigned,
          createdBy: profile.uid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        };
        await setDoc(doc(db, 'projects', id), createPayload);
        onToast(`Created project "${cleanName}".`);
      }
      setShowProjectModal(false);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to save project.');
    } finally {
      setProjectSaving(false);
    }
  };

  const handleDeleteProject = async () => {
    if (!deletingProject) return;
    setDeleteBusy(true);
    try {
      await deleteDoc(doc(db, 'projects', deletingProject.id));
      onToast(`Deleted project "${deletingProject.name}".`);
      setDeletingProject(null);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to delete project.');
    } finally {
      setDeleteBusy(false);
    }
  };

  // Open Project-wise Activity Design Modal
  const openDesignModal = (projectId?: string) => {
    if (projects.length === 0) {
      onToast('Create a project first before designing project activities.');
      return;
    }
    const targetProject = projectId || projects[0].id;
    setDProjectId(targetProject);
    setDActivityType(masterData.activityTypes[0] || 'Field Work');
    setDOtherActivity('');
    setDTaskName(masterData.tasks[0] || 'Village Baseline Assessment');
    setDActivityTitle('');
    setDAgentValue(agentOptions[0]?.value || `uid::${profile.uid}`);
    setDWorkDesc('');
    setDOutput('');
    setDOutcome('');
    setDMetrics('');
    setDStep(1);
    setShowDesignModal(true);
  };

  const handleSaveDesignedActivity = async (e: React.FormEvent) => {
    e.preventDefault();
    const project = projects.find((p) => p.id === dProjectId);
    if (!project) {
      onToast('Select a valid project.');
      return;
    }
    const title = (dActivityTitle.trim() || dTaskName.trim()).slice(0, 160);
    if (title.length < 2) {
      onToast('Enter an activity or task name (min 2 characters).');
      return;
    }

    let agentId = profile.uid;
    let agentName = profile.name;
    let isTeamMember = true;

    if (dAgentValue.startsWith('uid::')) {
      const uid = dAgentValue.slice(5);
      const found = assignableUsers.find((u) => u.uid === uid);
      if (found) {
        agentId = found.uid;
        agentName = found.name;
        isTeamMember = true;
      }
    } else if (dAgentValue.startsWith('ext::')) {
      const parts = dAgentValue.split('::');
      agentId = `ext_${parts[1] || 'agent'}`;
      agentName = parts.slice(2).join('::') || 'External Agent';
      isTeamMember = false;
    }

    setDesignSaving(true);
    try {
      const id = generateDocId('wfa');
      const payload: Record<string, unknown> = {
        orgId: org.id,
        reportingTo: profile.uid,
        projectId: project.id,
        projectName: project.name.slice(0, 140),
        activityType: (dActivityType || 'Field Work').slice(0, 100),
        otherActivity: dOtherActivity.trim().slice(0, 120),
        taskName: (dTaskName || title).slice(0, 160),
        activityTitle: title,
        agentId,
        agentName: agentName.slice(0, 100),
        workDescription: dWorkDesc.trim().slice(0, 1500),
        output: dOutput.trim().slice(0, 1000),
        outcome: dOutcome.trim().slice(0, 1000),
        measurableMetrics: dMetrics.trim().slice(0, 600),
        workflowStep: dStep,
        status: statusForWorkflowStep(dStep),
        createdBy: profile.uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      await setDoc(doc(db, 'workflowActivities', id), payload);

      // Ensure real team agent is assigned to this project so they can view it in Staff view
      if (isTeamMember && !(project.assignedAgentIds || []).includes(agentId)) {
        const nextAssigned = Array.from(new Set([...(project.assignedAgentIds || []), agentId])).slice(0, 50);
        await updateDoc(doc(db, 'projects', project.id), {
          assignedAgentIds: nextAssigned,
          updatedAt: serverTimestamp(),
        }).catch(() => {});
      }

      onToast(`Activity "${title}" designed under ${project.name}.`);
      setShowDesignModal(false);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to save activity design.');
    } finally {
      setDesignSaving(false);
    }
  };

  // Download project-wise report (PDF / Excel / CSV)
  const handleDownloadProjectReport = (project: ProjectRecord, format: 'pdf' | 'excel' | 'csv') => {
    const acts = workflowActivities.filter((a) => a.projectId === project.id);
    if (acts.length === 0) {
      onToast(`No workflow activities found under "${project.name}" yet.`);
      return;
    }
    const report = buildWorkflowActivitiesReport(acts, `${project.name} (${project.code})`);
    const meta: ExportContextMeta = {
      orgName: org.name,
      orgCode: org.code,
      staffLabel: `${project.name} (${acts.length} activities)`,
      periodLabel: project.startDate
        ? `${project.startDate}${project.endDate ? ` to ${project.endDate}` : ' onwards'}`
        : 'Project Lifecycle',
    };
    const stamp = new Date().toISOString().slice(0, 10);
    const safeCode = project.code.replace(/[^a-zA-Z0-9_-]/g, '_');
    try {
      if (format === 'csv') {
        downloadCsvFile(`project-${safeCode}-${stamp}.csv`, report.headers, report.rows);
      } else if (format === 'excel') {
        downloadExcelReport({
          filename: `project-${safeCode}-${stamp}.xlsx`,
          meta,
          report,
        });
      } else {
        downloadPdfReport({
          filename: `project-${safeCode}-${stamp}.pdf`,
          meta,
          report,
        });
      }
      onToast(`Downloaded ${format.toUpperCase()} report for ${project.name}.`);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to generate project report.');
    }
  };

  // Load Sample Data helper (seeds realistic multi-tenant sample data for demo/onboarding)
  const handleSeedSampleData = async () => {
    setSeedingSample(true);
    try {
      const today = new Date();
      const iso = (offsetDays: number) => {
        const d = new Date(today.getTime() + offsetDays * 86400000);
        return d.toISOString().slice(0, 10);
      };
      const primaryAgent = team.find((m) => m.role === 'staff') || profile;
      const secondaryAgent = team.find((m) => m.uid !== primaryAgent.uid) || profile;
      const assignedPool = Array.from(new Set([profile.uid, primaryAgent.uid, secondaryAgent.uid]));

      const prj1Id = generateDocId('prj');
      const prj2Id = generateDocId('prj');

      await setDoc(doc(db, 'projects', prj1Id), {
        orgId: org.id,
        reportingTo: profile.uid,
        name: 'Rural Livelihood & Water Access',
        code: 'RLW-2026',
        description: 'Community watershed restoration, SHG micro-enterprise training, and clean water point audits across cluster villages.',
        status: 'active',
        startDate: iso(-30),
        endDate: iso(150),
        assignedAgentIds: assignedPool,
        createdBy: profile.uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      await setDoc(doc(db, 'projects', prj2Id), {
        orgId: org.id,
        reportingTo: profile.uid,
        name: 'Youth Skill & Digital Literacy',
        code: 'YSD-2026',
        description: 'Block-level vocational readiness workshops, digital ID enrollment, and rural placement counseling.',
        status: 'active',
        startDate: iso(-15),
        endDate: iso(120),
        assignedAgentIds: assignedPool,
        createdBy: profile.uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      const sampleWorkflows = [
        {
          projectId: prj1Id,
          projectName: 'Rural Livelihood & Water Access',
          activityType: 'Survey & Data Collection',
          otherActivity: 'Gram Sabha Coordination',
          taskName: 'Village Baseline Assessment',
          activityTitle: 'Cluster-A Household Water Access Baseline',
          agentId: primaryAgent.uid,
          agentName: primaryAgent.name,
          workDescription: 'Conducted door-to-door survey across 85 rural households capturing seasonal water availability and SHG membership.',
          output: 'Verified 85 household baseline forms and GIS map of 6 handpump locations.',
          outcome: 'Identified 2 priority hamlets requiring immediate borewell recharge intervention.',
          measurableMetrics: '85/85 households surveyed (100% coverage); 2 recharge sites approved by Gram Sabha',
          workflowStep: 5,
          status: statusForWorkflowStep(5),
        },
        {
          projectId: prj1Id,
          projectName: 'Rural Livelihood & Water Access',
          activityType: 'Training & Workshop',
          otherActivity: 'Beneficiary Verification',
          taskName: 'SHG Bookkeeping Training',
          activityTitle: 'Women SHG Micro-Credit & Ledger Workshop',
          agentId: secondaryAgent.uid,
          agentName: secondaryAgent.name,
          workDescription: 'Facilitated hands-on savings register and bank linkage session for 4 village self-help groups.',
          output: '42 SHG leaders trained with standardized passbook templates.',
          outcome: '3 SHG groups submitted complete revolving fund proposals within 7 days.',
          measurableMetrics: '42 participants trained; 94% attendance; 3 bank linkage applications filed',
          workflowStep: 4,
          status: statusForWorkflowStep(4),
        },
        {
          projectId: prj2Id,
          projectName: 'Youth Skill & Digital Literacy',
          activityType: 'Field Work',
          otherActivity: 'Documentation & Photography',
          taskName: 'Community Awareness Camp',
          activityTitle: 'Block Youth Digital Enrollment Drive',
          agentId: primaryAgent.uid,
          agentName: primaryAgent.name,
          workDescription: 'Mobilizing block youth cohort for digital literacy certification and local employer orientation.',
          output: 'Enrollment roster of 60 youth candidates in progress.',
          outcome: 'Target 80% course completion and placement readiness.',
          measurableMetrics: '60 youth enrolled; target >= 48 certified within 60 days',
          workflowStep: 2,
          status: statusForWorkflowStep(2),
        },
      ];

      for (const wf of sampleWorkflows) {
        await setDoc(doc(db, 'workflowActivities', generateDocId('wfa')), {
          orgId: org.id,
          reportingTo: profile.uid,
          ...wf,
          createdBy: profile.uid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }

      // Sample Travel Requests (1 Out of Field, 1 Other Metro City)
      await setDoc(doc(db, 'travelRequests', generateDocId('trv')), {
        travelCode: `TRV-${String(Math.floor(1000 + Math.random() * 9000))}`,
        userId: primaryAgent.uid,
        userName: primaryAgent.name,
        employeeCode: primaryAgent.uid.slice(0, 8).toUpperCase(),
        orgId: org.id,
        reportingTo: profile.uid,
        destinationType: 'out_of_field',
        destination: 'District Collectorate & Block Cluster-B',
        startDate: iso(2),
        endDate: iso(4),
        purpose: 'Submit watershed baseline findings and coordinate Gram Panchayat approvals.',
        transportMode: 'official_vehicle',
        approverId: profile.uid,
        approverName: profile.name,
        status: 'pending',
        isOutstation: true,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      await setDoc(doc(db, 'travelRequests', generateDocId('trv')), {
        travelCode: `TRV-${String(Math.floor(1000 + Math.random() * 9000))}`,
        userId: secondaryAgent.uid,
        userName: secondaryAgent.name,
        employeeCode: secondaryAgent.uid.slice(0, 8).toUpperCase(),
        orgId: org.id,
        reportingTo: profile.uid,
        destinationType: 'other_metro_city',
        destination: 'Mumbai Regional Donor Review Meet',
        startDate: iso(-5),
        endDate: iso(-3),
        purpose: 'Quarterly CSR partner presentation and annual impact review.',
        transportMode: 'train',
        approverId: profile.uid,
        approverName: profile.name,
        status: 'approved',
        isOutstation: true,
        approverRemarks: 'Approved for regional donor review.',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      // Sample Transport Booking
      const firstFac = masterData.transportFacilities[0];
      await setDoc(doc(db, 'transportBookings', generateDocId('tbk')), {
        orgId: org.id,
        reportingTo: profile.uid,
        userId: primaryAgent.uid,
        userName: primaryAgent.name,
        facilityType: firstFac?.type || 'official_vehicle',
        travelDate: iso(2),
        route: 'Head Office -> Block Cluster-B -> District Office',
        purpose: 'Watershed baseline verification and SHG training kit delivery.',
        vehicleAssigned: firstFac?.vehicleNo || 'MH-12-SF-1042',
        driverName: firstFac?.driverName || 'Ramesh Patil',
        driverPhone: firstFac?.driverPhone || '+91 98220 11204',
        availabilityStatus: 'booked',
        bookingStatus: 'confirmed',
        notes: 'Departure at 07:30 AM with survey kit.',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      onToast('Sample projects, workflow activities, travel requests & booking loaded.');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to load sample data.');
    } finally {
      setSeedingSample(false);
    }
  };

  // Master data list add/remove helper
  const handleUpdateMasterList = async (
    field: 'activityTypes' | 'otherActivities' | 'tasks' | 'extraAgents',
    action: 'add' | 'remove',
    value: string
  ) => {
    const clean = value.trim();
    if (!clean) return;
    const current = masterData[field];
    let nextList: string[];
    if (action === 'add') {
      if (current.some((item) => item.toLowerCase() === clean.toLowerCase())) {
        onToast(`"${clean}" already exists in list.`);
        return;
      }
      if (current.length >= 50) {
        onToast('Maximum 50 items allowed per master list.');
        return;
      }
      nextList = [...current, clean.slice(0, 100)];
    } else {
      nextList = current.filter((item) => item !== clean);
    }

    setMasterSaving(true);
    try {
      await onSaveMasterData({
        ...masterData,
        [field]: nextList,
      });
      if (action === 'add') {
        if (field === 'activityTypes') setNewActivityType('');
        if (field === 'otherActivities') setNewOtherActivity('');
        if (field === 'tasks') setNewTaskItem('');
        if (field === 'extraAgents') setNewExtraAgent('');
      }
    } finally {
      setMasterSaving(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* Header Bar */}
      <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4 sm:p-5 flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <FolderKanban className="w-5 h-5 text-emerald-700 dark:text-emerald-400" />
            <h1 className="text-lg font-bold tracking-tight">Project-Wise Activity Design &amp; Admin Panel</h1>
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Create projects, design structured activities with measurable outcomes, download project-wise reports, and manage dropdown master lists.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {projects.length === 0 && (
            <button
              type="button"
              disabled={seedingSample}
              onClick={() => void handleSeedSampleData()}
              className="min-h-[38px] px-3 rounded-lg border border-emerald-300 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-200 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer hover:bg-emerald-100 dark:hover:bg-emerald-950/70 disabled:opacity-50"
            >
              <Sparkles className="w-3.5 h-3.5" />
              <span>{seedingSample ? 'Loading...' : 'Load Sample Data'}</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => openDesignModal()}
            className="min-h-[38px] px-3 rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Layers className="w-3.5 h-3.5 text-emerald-600" />
            <span>Design Activity</span>
          </button>
          <button
            type="button"
            onClick={openAddProject}
            className="min-h-[38px] px-3.5 rounded-lg bg-[#0F2922] hover:bg-emerald-900 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Add Project</span>
          </button>
        </div>
      </div>

      {/* Sub-Navigation */}
      <div className="flex items-center gap-2 border-b border-slate-200 dark:border-slate-800 pb-2">
        <button
          type="button"
          onClick={() => setSubTab('projects')}
          className={`min-h-[38px] px-3.5 rounded-lg text-xs font-semibold inline-flex items-center gap-2 cursor-pointer transition-colors ${
            subTab === 'projects'
              ? 'bg-[#0F2922] text-white'
              : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
          }`}
        >
          <Briefcase className="w-3.5 h-3.5" />
          <span>Projects &amp; Activity Design ({projects.length})</span>
        </button>
        <button
          type="button"
          onClick={() => setSubTab('master_data')}
          className={`min-h-[38px] px-3.5 rounded-lg text-xs font-semibold inline-flex items-center gap-2 cursor-pointer transition-colors ${
            subTab === 'master_data'
              ? 'bg-[#0F2922] text-white'
              : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
          }`}
        >
          <Database className="w-3.5 h-3.5" />
          <span>Dropdown Master Lists</span>
        </button>
      </div>

      {subTab === 'projects' && (
        <div className="space-y-5">
          {/* KPI Summary Strip */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4">
              <div className="text-[11px] font-medium uppercase tracking-wider text-slate-500 dark:text-slate-400">
                Total Projects
              </div>
              <div className="mt-1 text-2xl font-bold font-mono tabular-nums">{kpis.totalProjects}</div>
            </div>
            <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4">
              <div className="text-[11px] font-medium uppercase tracking-wider text-slate-500 dark:text-slate-400">
                Active Projects
              </div>
              <div className="mt-1 text-2xl font-bold font-mono tabular-nums text-emerald-700 dark:text-emerald-400">
                {kpis.activeProjects}
              </div>
            </div>
            <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4">
              <div className="text-[11px] font-medium uppercase tracking-wider text-slate-500 dark:text-slate-400">
                Designed Activities
              </div>
              <div className="mt-1 text-2xl font-bold font-mono tabular-nums">{kpis.designedActivities}</div>
            </div>
            <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4">
              <div className="text-[11px] font-medium uppercase tracking-wider text-slate-500 dark:text-slate-400">
                Assigned Agents
              </div>
              <div className="mt-1 text-2xl font-bold font-mono tabular-nums">{kpis.assignedAgents}</div>
            </div>
          </div>

          {/* Search & Filter Bar */}
          <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4 flex flex-wrap items-center justify-between gap-3">
            <div className="relative flex-1 min-w-[220px]">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={(e) => {
                  setSearch(e.target.value);
                  setPage(1);
                }}
                placeholder="Search projects by name, code, or description..."
                className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 pl-9 pr-3 py-2 text-xs"
              />
            </div>
            <div className="flex items-center gap-2">
              <select
                value={statusFilter}
                onChange={(e) => {
                  setStatusFilter(e.target.value as 'all' | ProjectRecord['status']);
                  setPage(1);
                }}
                className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs font-medium"
              >
                <option value="all">All Statuses</option>
                <option value="planning">Planning</option>
                <option value="active">Active</option>
                <option value="on_hold">On Hold</option>
                <option value="completed">Completed</option>
              </select>
              {projects.length > 0 && (
                <button
                  type="button"
                  disabled={seedingSample}
                  onClick={() => void handleSeedSampleData()}
                  className="min-h-[34px] px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                  title="Add sample projects, activities & travel entries"
                >
                  <Sparkles className="w-3.5 h-3.5 text-emerald-600" />
                  <span className="hidden sm:inline">Add Sample</span>
                </button>
              )}
            </div>
          </div>

          {/* Project Management Table */}
          <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 text-[11px] uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    <th className="py-3 px-4 font-semibold">Project Name</th>
                    <th className="py-3 px-3 font-semibold text-right">Activities</th>
                    <th className="py-3 px-3 font-semibold">Assigned Agents</th>
                    <th className="py-3 px-3 font-semibold w-36">Progress</th>
                    <th className="py-3 px-3 font-semibold">Status</th>
                    <th className="py-3 px-4 font-semibold text-right">Actions &amp; Reports</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {pageProjects.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="py-10 px-4 text-center text-slate-500 dark:text-slate-400">
                        <p className="font-medium text-slate-700 dark:text-slate-200">
                          {projects.length === 0
                            ? 'No projects configured yet.'
                            : 'No projects match your current search or filter.'}
                        </p>
                        <p className="text-[11px] mt-1">
                          Click &ldquo;Add Project&rdquo; to create your first project or &ldquo;Load Sample Data&rdquo; to explore the complete workflow.
                        </p>
                      </td>
                    </tr>
                  ) : (
                    pageProjects.map((proj) => {
                      const stats = projectMetrics.get(proj.id) || {
                        activities: [],
                        count: 0,
                        progressPct: 0,
                        completedCount: 0,
                      };
                      const agentNames = (proj.assignedAgentIds || []).map(
                        (id) => userNameById.get(id) || id.slice(0, 8)
                      );
                      return (
                        <tr
                          key={proj.id}
                          className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40 transition-colors"
                        >
                          <td className="py-3.5 px-4 align-top">
                            <div className="font-semibold text-slate-900 dark:text-slate-100">
                              {proj.name}
                            </div>
                            <div className="text-[11px] text-slate-500 dark:text-slate-400 font-mono mt-0.5 flex flex-wrap items-center gap-2">
                              <span>{proj.code}</span>
                              {(proj.startDate || proj.endDate) && (
                                <span className="font-sans">
                                  · {proj.startDate || '—'} to {proj.endDate || 'Ongoing'}
                                </span>
                              )}
                            </div>
                            {proj.description && (
                              <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1 line-clamp-2 max-w-md">
                                {proj.description}
                              </p>
                            )}
                          </td>
                          <td className="py-3.5 px-3 align-top text-right font-mono tabular-nums">
                            <div className="font-bold text-slate-900 dark:text-slate-100">{stats.count}</div>
                            <div className="text-[10px] text-slate-400">
                              {stats.completedCount} reported
                            </div>
                          </td>
                          <td className="py-3.5 px-3 align-top">
                            <div className="flex items-center gap-1.5 text-slate-700 dark:text-slate-200">
                              <Users className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                              <span className="font-mono tabular-nums font-semibold">
                                {agentNames.length}
                              </span>
                            </div>
                            {agentNames.length > 0 && (
                              <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 max-w-[200px] truncate">
                                {agentNames.slice(0, 3).join(', ')}
                                {agentNames.length > 3 ? ` +${agentNames.length - 3}` : ''}
                              </div>
                            )}
                          </td>
                          <td className="py-3.5 px-3 align-top">
                            <div className="flex items-center justify-between text-[11px] font-mono tabular-nums mb-1">
                              <span>{stats.progressPct}%</span>
                            </div>
                            <div className="h-1.5 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                              <div
                                className="h-full rounded-full bg-emerald-600 transition-all"
                                style={{ width: `${Math.min(100, Math.max(0, stats.progressPct))}%` }}
                              />
                            </div>
                          </td>
                          <td className="py-3.5 px-3 align-top">
                            <span
                              className={`inline-flex items-center px-2 py-0.5 rounded-md text-[11px] font-semibold ${PROJECT_STATUS_STYLE[proj.status]}`}
                            >
                              {PROJECT_STATUS_LABEL[proj.status]}
                            </span>
                          </td>
                          <td className="py-3.5 px-4 align-top">
                            <div className="flex flex-wrap items-center justify-end gap-1.5">
                              <button
                                type="button"
                                onClick={() => openDesignModal(proj.id)}
                                className="px-2.5 py-1.5 rounded-lg border border-emerald-300 dark:border-emerald-800 bg-emerald-50/70 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-200 font-semibold inline-flex items-center gap-1 cursor-pointer hover:bg-emerald-100 dark:hover:bg-emerald-950/70"
                                title="Design an activity under this project"
                              >
                                <Plus className="w-3 h-3" />
                                <span>Activity</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => void handleDownloadProjectReport(proj, 'pdf')}
                                className="px-2 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 inline-flex items-center gap-1 font-medium cursor-pointer"
                                title="Download Project Report (PDF)"
                              >
                                <FileText className="w-3 h-3 text-rose-600" />
                                <span>PDF</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => void handleDownloadProjectReport(proj, 'excel')}
                                className="px-2 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 inline-flex items-center gap-1 font-medium cursor-pointer"
                                title="Download Project Report (Excel)"
                              >
                                <FileSpreadsheet className="w-3 h-3 text-emerald-600" />
                                <span>XLS</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => void handleDownloadProjectReport(proj, 'csv')}
                                className="px-2 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 inline-flex items-center gap-1 font-medium cursor-pointer"
                                title="Download Project Report (CSV)"
                              >
                                <Download className="w-3 h-3 text-sky-600" />
                                <span>CSV</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => openEditProject(proj)}
                                className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                                title="Edit Project"
                                aria-label={`Edit ${proj.name}`}
                              >
                                <Edit3 className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => setDeletingProject(proj)}
                                className="p-1.5 rounded-lg border border-rose-200 dark:border-rose-900 text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 cursor-pointer"
                                title="Delete Project"
                                aria-label={`Delete ${proj.name}`}
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>

            {filteredProjects.length > PAGE_SIZE && (
              <div className="px-4 py-3 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between text-xs text-slate-500">
                <span className="font-mono tabular-nums">
                  Page {safePage} of {totalPages} ({filteredProjects.length} projects)
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={safePage <= 1}
                    onClick={() => setPage((p) => Math.max(1, p - 1))}
                    className="px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 disabled:opacity-40 cursor-pointer"
                  >
                    Prev
                  </button>
                  <button
                    type="button"
                    disabled={safePage >= totalPages}
                    onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                    className="px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 disabled:opacity-40 cursor-pointer"
                  >
                    Next
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* MASTER DATA MANAGER TAB */}
      {subTab === 'master_data' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {(
            [
              {
                key: 'activityTypes' as const,
                title: 'Activity Types Dropdown',
                subtitle: 'Primary activity categories (e.g., Field Work, Client Meeting, Survey)',
                items: masterData.activityTypes,
                inputVal: newActivityType,
                setInputVal: setNewActivityType,
                placeholder: 'e.g., Community Audit',
              },
              {
                key: 'otherActivities' as const,
                title: 'Other Activities Dropdown',
                subtitle: 'Secondary / custom activity tags',
                items: masterData.otherActivities,
                inputVal: newOtherActivity,
                setInputVal: setNewOtherActivity,
                placeholder: 'e.g., Partner Coordination',
              },
              {
                key: 'tasks' as const,
                title: 'Predefined Tasks Dropdown',
                subtitle: 'Standardized field tasks available across projects',
                items: masterData.tasks,
                inputVal: newTaskItem,
                setInputVal: setNewTaskItem,
                placeholder: 'e.g., Beneficiary Impact Interview',
              },
              {
                key: 'extraAgents' as const,
                title: 'External Agents / Resource Persons',
                subtitle: 'Additional agents beyond registered SEVA FIELD staff',
                items: masterData.extraAgents,
                inputVal: newExtraAgent,
                setInputVal: setNewExtraAgent,
                placeholder: 'e.g., Dr. Meera Joshi (Consultant)',
              },
            ] as const
          ).map((card) => (
            <section
              key={card.key}
              className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4 space-y-3"
            >
              <div className="flex items-start justify-between gap-2">
                <div>
                  <h3 className="text-sm font-bold">{card.title}</h3>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">{card.subtitle}</p>
                </div>
                <span className="text-[11px] font-mono tabular-nums text-slate-500">
                  {card.items.length}/50
                </span>
              </div>

              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void handleUpdateMasterList(card.key, 'add', card.inputVal);
                }}
                className="flex gap-2"
              >
                <input
                  type="text"
                  value={card.inputVal}
                  onChange={(e) => card.setInputVal(e.target.value)}
                  placeholder={card.placeholder}
                  className="flex-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs"
                />
                <button
                  type="submit"
                  disabled={masterSaving || !card.inputVal.trim()}
                  className="px-3 py-2 rounded-lg bg-[#0F2922] hover:bg-emerald-900 text-white text-xs font-semibold inline-flex items-center gap-1 cursor-pointer disabled:opacity-40"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Add</span>
                </button>
              </form>

              <div className="flex flex-wrap gap-1.5 pt-1">
                {card.items.length === 0 ? (
                  <span className="text-xs text-slate-400">No entries yet.</span>
                ) : (
                  card.items.map((item) => (
                    <span
                      key={item}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs text-slate-700 dark:text-slate-200"
                    >
                      <span>{item}</span>
                      <button
                        type="button"
                        disabled={masterSaving}
                        onClick={() => void handleUpdateMasterList(card.key, 'remove', item)}
                        className="text-slate-400 hover:text-rose-600 cursor-pointer"
                        aria-label={`Remove ${item}`}
                      >
                        <X className="w-3 h-3" />
                      </button>
                    </span>
                  ))
                )}
              </div>
            </section>
          ))}
        </div>
      )}

      {/* ADD / EDIT PROJECT MODAL */}
      {showProjectModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-xs p-4">
          <form
            onSubmit={(e) => void handleSaveProject(e)}
            className="w-full max-w-lg max-h-[90vh] overflow-y-auto rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 sm:p-6 space-y-4 shadow-xl"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold">
                {editingProject ? 'Edit Project' : 'Add New Project'}
              </h3>
              <button
                type="button"
                onClick={() => setShowProjectModal(false)}
                className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="sm:col-span-2">
                <label className="block text-xs font-semibold mb-1">Project Name *</label>
                <input
                  type="text"
                  required
                  value={pName}
                  onChange={(e) => setPName(e.target.value)}
                  placeholder="e.g., Rural Livelihood & Water Access"
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">Project Code *</label>
                <input
                  type="text"
                  required
                  value={pCode}
                  onChange={(e) => setPCode(e.target.value)}
                  placeholder="PRJ-001"
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs font-mono uppercase"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-xs font-semibold mb-1">Status</label>
                <select
                  value={pStatus}
                  onChange={(e) => setPStatus(e.target.value as ProjectRecord['status'])}
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs"
                >
                  <option value="planning">Planning</option>
                  <option value="active">Active</option>
                  <option value="on_hold">On Hold</option>
                  <option value="completed">Completed</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">Start Date</label>
                <input
                  type="date"
                  value={pStartDate}
                  onChange={(e) => setPStartDate(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">Target End Date</label>
                <input
                  type="date"
                  value={pEndDate}
                  onChange={(e) => setPEndDate(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold mb-1">Project Scope &amp; Objectives</label>
              <textarea
                rows={3}
                value={pDescription}
                onChange={(e) => setPDescription(e.target.value)}
                placeholder="Describe target cluster, deliverables, and funding focus..."
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold mb-1.5">
                Assigned Agents ({pAssignedIds.length} selected)
              </label>
              <div className="max-h-40 overflow-y-auto rounded-lg border border-slate-200 dark:border-slate-700 divide-y divide-slate-100 dark:divide-slate-800">
                {assignableUsers.map((u) => {
                  const checked = pAssignedIds.includes(u.uid);
                  return (
                    <label
                      key={u.uid}
                      className="flex items-center justify-between px-3 py-2 text-xs cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800/50"
                    >
                      <span className="flex items-center gap-2 min-w-0">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleAssignedAgent(u.uid)}
                          className="rounded border-slate-300 text-emerald-700"
                        />
                        <span className="font-medium truncate">{u.name}</span>
                      </span>
                      <span className="text-[11px] text-slate-400 shrink-0">
                        {u.designation || u.role}
                      </span>
                    </label>
                  );
                })}
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
              <button
                type="button"
                onClick={() => setShowProjectModal(false)}
                className="px-4 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-semibold cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={projectSaving}
                className="px-4 py-2 rounded-lg bg-[#0F2922] hover:bg-emerald-900 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                <CheckCircle2 className="w-3.5 h-3.5" />
                <span>{projectSaving ? 'Saving...' : editingProject ? 'Save Changes' : 'Create Project'}</span>
              </button>
            </div>
          </form>
        </div>
      )}

      {/* PROJECT-WISE ACTIVITY DESIGN MODAL */}
      {showDesignModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-xs p-4">
          <form
            onSubmit={(e) => void handleSaveDesignedActivity(e)}
            className="w-full max-w-2xl max-h-[92vh] overflow-y-auto rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 sm:p-6 space-y-4 shadow-xl"
          >
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-base font-bold">Project-Wise Activity Design</h3>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  Link a project with activity category, predefined task, agent, and expected output/outcome KPIs.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowDesignModal(false)}
                className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold mb-1">Project Name Dropdown *</label>
                <select
                  required
                  value={dProjectId}
                  onChange={(e) => setDProjectId(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs"
                >
                  {projects.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} ({p.code})
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">Assigned Agent *</label>
                <select
                  required
                  value={dAgentValue}
                  onChange={(e) => setDAgentValue(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs"
                >
                  {agentOptions.map((a) => (
                    <option key={a.value} value={a.value}>
                      {a.name}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-xs font-semibold mb-1">Activity Type Dropdown *</label>
                <select
                  required
                  value={dActivityType}
                  onChange={(e) => setDActivityType(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs"
                >
                  {masterData.activityTypes.map((opt) => (
                    <option key={opt} value={opt}>
                      {opt}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">Other Activity Dropdown</label>
                <select
                  value={dOtherActivity}
                  onChange={(e) => setDOtherActivity(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs"
                >
                  <option value="">— None —</option>
                  {masterData.otherActivities.map((opt) => (
                    <option key={opt} value={opt}>
                      {opt}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">Task Dropdown *</label>
                <select
                  required
                  value={dTaskName}
                  onChange={(e) => setDTaskName(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs"
                >
                  {masterData.tasks.map((opt) => (
                    <option key={opt} value={opt}>
                      {opt}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="sm:col-span-2">
                <label className="block text-xs font-semibold mb-1">Activity / Task Title *</label>
                <input
                  type="text"
                  value={dActivityTitle}
                  onChange={(e) => setDActivityTitle(e.target.value)}
                  placeholder={`Defaults to "${dTaskName}" if left blank`}
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">Initial Workflow Step</label>
                <select
                  value={dStep}
                  onChange={(e) => setDStep(Number(e.target.value) as 1 | 2 | 3 | 4 | 5)}
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs"
                >
                  {WORKFLOW_STEPS.map((s) => (
                    <option key={s.step} value={s.step}>
                      Step {s.step}: {s.label}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold mb-1">Work Description</label>
              <textarea
                rows={2}
                value={dWorkDesc}
                onChange={(e) => setDWorkDesc(e.target.value)}
                placeholder="Detailed field execution instructions and scope..."
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold mb-1">Expected Output (Deliverable)</label>
                <textarea
                  rows={2}
                  value={dOutput}
                  onChange={(e) => setDOutput(e.target.value)}
                  placeholder="Tangible deliverable produced (e.g., 50 baseline forms, attendance register)..."
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">Expected Outcome (Impact)</label>
                <textarea
                  rows={2}
                  value={dOutcome}
                  onChange={(e) => setDOutcome(e.target.value)}
                  placeholder="Measurable community result / behavioral impact..."
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold mb-1">Measurable Metrics (KPI)</label>
              <input
                type="text"
                value={dMetrics}
                onChange={(e) => setDMetrics(e.target.value)}
                placeholder="e.g., >= 90% household coverage; 30 beneficiaries certified"
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs"
              />
            </div>

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
              <button
                type="button"
                onClick={() => setShowDesignModal(false)}
                className="px-4 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-semibold cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={designSaving}
                className="px-4 py-2 rounded-lg bg-[#0F2922] hover:bg-emerald-900 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                <CheckCircle2 className="w-3.5 h-3.5" />
                <span>{designSaving ? 'Saving...' : 'Save Activity Design'}</span>
              </button>
            </div>
          </form>
        </div>
      )}

      {/* DELETE PROJECT CONFIRMATION MODAL */}
      {deletingProject && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-xs p-4">
          <div className="w-full max-w-md rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 space-y-4 shadow-xl">
            <h3 className="text-base font-bold text-rose-700 dark:text-rose-400">Delete Project?</h3>
            <p className="text-xs text-slate-600 dark:text-slate-300">
              Are you sure you want to delete <strong>{deletingProject.name}</strong> ({deletingProject.code})? Existing workflow activity records will remain archived in the Activity Workflow log.
            </p>
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setDeletingProject(null)}
                className="px-3.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-semibold cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={deleteBusy}
                onClick={() => void handleDeleteProject()}
                className="px-3.5 py-2 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
              >
                {deleteBusy ? 'Deleting...' : 'Delete Project'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
