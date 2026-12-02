import React, { useMemo, useState } from 'react';
import {
  deleteDoc,
  doc,
  serverTimestamp,
  setDoc,
  updateDoc,
} from 'firebase/firestore';
import {
  ArrowRight,
  CheckCircle2,
  Download,
  Edit3,
  FileBarChart2,
  FileSpreadsheet,
  FileText,
  Layers,
  Plus,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import {
  GeneratedWorkflowReport,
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

interface ActivityWorkflowModuleProps {
  org: Organization;
  profile: UserProfile;
  team: UserProfile[];
  lang: Language;
  isSupervisorView: boolean;
  projects: ProjectRecord[];
  workflowActivities: WorkflowActivityRecord[];
  masterData: OrgMasterData;
  onToast: (msg: string) => void;
}

const PAGE_SIZE = 8;

export const ActivityWorkflowModule: React.FC<ActivityWorkflowModuleProps> = ({
  org,
  profile,
  team,
  isSupervisorView,
  projects,
  workflowActivities,
  masterData,
  onToast,
}) => {
  // Filters
  const [search, setSearch] = useState('');
  const [projectFilter, setProjectFilter] = useState<string>('all');
  const [typeFilter, setTypeFilter] = useState<string>('all');
  const [stepFilter, setStepFilter] = useState<number>(0); // 0 = all
  const [page, setPage] = useState(1);

  // Selected workflow for live 5-step inspection
  const [selectedId, setSelectedId] = useState<string>('');

  // Modal state for Create / Edit Workflow Activity
  const [showModal, setShowModal] = useState(false);
  const [editing, setEditing] = useState<WorkflowActivityRecord | null>(null);
  const [fProjectId, setFProjectId] = useState('');
  const [fActivityType, setFActivityType] = useState('');
  const [fOtherActivity, setFOtherActivity] = useState('');
  const [fTaskName, setFTaskName] = useState('');
  const [fActivityTitle, setFActivityTitle] = useState('');
  const [fAgentId, setFAgentId] = useState(profile.uid);
  const [fWorkDesc, setFWorkDesc] = useState('');
  const [fOutput, setFOutput] = useState('');
  const [fOutcome, setFOutcome] = useState('');
  const [fMetrics, setFMetrics] = useState('');
  const [fStep, setFStep] = useState<1 | 2 | 3 | 4 | 5>(1);
  const [saving, setSaving] = useState(false);

  // Generated reports history (with direct Download Report links)
  const [generatedReports, setGeneratedReports] = useState<GeneratedWorkflowReport[]>([]);

  // Combine org team + extra master agents
  const agentOptions = useMemo(() => {
    const list: { id: string; name: string; roleLabel: string }[] = team.map((m) => ({
      id: m.uid,
      name: m.name,
      roleLabel: m.designation || m.role,
    }));
    if (!list.some((a) => a.id === profile.uid)) {
      list.unshift({ id: profile.uid, name: profile.name, roleLabel: profile.designation || profile.role });
    }
    masterData.extraAgents.forEach((agentName, idx) => {
      const slug = `ext_agent_${idx + 1}`;
      if (!list.some((a) => a.name.toLowerCase() === agentName.toLowerCase())) {
        list.push({ id: slug, name: agentName, roleLabel: 'Resource Agent' });
      }
    });
    return list;
  }, [team, profile, masterData.extraAgents]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return workflowActivities.filter((item) => {
      if (projectFilter !== 'all' && item.projectId !== projectFilter) return false;
      if (typeFilter !== 'all' && item.activityType !== typeFilter) return false;
      if (stepFilter > 0 && item.workflowStep !== stepFilter) return false;
      if (q) {
        const hay = `${item.activityTitle} ${item.projectName} ${item.activityType} ${item.otherActivity || ''} ${item.taskName} ${item.agentName} ${item.workDescription} ${item.output} ${item.outcome} ${item.measurableMetrics}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [workflowActivities, search, projectFilter, typeFilter, stepFilter]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const paged = filtered.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);

  const focusedWorkflow =
    workflowActivities.find((w) => w.id === selectedId) || filtered[0] || workflowActivities[0] || null;

  const openModal = (item?: WorkflowActivityRecord) => {
    if (item) {
      setEditing(item);
      setFProjectId(item.projectId);
      setFActivityType(item.activityType);
      setFOtherActivity(item.otherActivity || '');
      setFTaskName(item.taskName);
      setFActivityTitle(item.activityTitle);
      setFAgentId(item.agentId);
      setFWorkDesc(item.workDescription);
      setFOutput(item.output);
      setFOutcome(item.outcome);
      setFMetrics(item.measurableMetrics);
      setFStep(item.workflowStep);
    } else {
      setEditing(null);
      setFProjectId(projects[0]?.id || 'general_ops');
      setFActivityType(masterData.activityTypes[0] || 'Field Work');
      setFOtherActivity('');
      setFTaskName(masterData.tasks[0] || 'Household Baseline Survey');
      setFActivityTitle('');
      setFAgentId(isSupervisorView ? agentOptions[0]?.id || profile.uid : profile.uid);
      setFWorkDesc('');
      setFOutput('');
      setFOutcome('');
      setFMetrics('');
      setFStep(1);
    }
    setShowModal(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving || !fActivityTitle.trim()) return;
    setSaving(true);
    try {
      const selectedProj = projects.find((p) => p.id === fProjectId);
      const projectName = selectedProj ? selectedProj.name : 'General Field Operations';
      const selectedAgent = agentOptions.find((a) => a.id === fAgentId) || {
        id: profile.uid,
        name: profile.name,
      };
      const status = statusForWorkflowStep(fStep);

      if (editing) {
        await updateDoc(doc(db, 'workflowActivities', editing.id), {
          projectId: selectedProj?.id || editing.projectId,
          projectName,
          activityType: fActivityType || 'Field Work',
          otherActivity: fOtherActivity.trim().slice(0, 120),
          taskName: fTaskName || 'Field Task',
          activityTitle: fActivityTitle.trim().slice(0, 160),
          ...(isSupervisorView
            ? {
                agentId: selectedAgent.id,
                agentName: selectedAgent.name,
              }
            : {}),
          workDescription: fWorkDesc.trim().slice(0, 1500),
          output: fOutput.trim().slice(0, 1000),
          outcome: fOutcome.trim().slice(0, 1000),
          measurableMetrics: fMetrics.trim().slice(0, 600),
          workflowStep: fStep,
          status,
          updatedAt: serverTimestamp(),
        });
        onToast(`Updated workflow "${fActivityTitle.trim()}".`);
      } else {
        const wfId = generateDocId('wfa');
        const reportingTo = profile.reportingTo || profile.uid;
        await setDoc(doc(db, 'workflowActivities', wfId), {
          orgId: org.id,
          reportingTo,
          projectId: selectedProj?.id || 'general_ops',
          projectName,
          activityType: fActivityType || 'Field Work',
          otherActivity: fOtherActivity.trim().slice(0, 120),
          taskName: fTaskName || 'Field Task',
          activityTitle: fActivityTitle.trim().slice(0, 160),
          agentId: selectedAgent.id,
          agentName: selectedAgent.name,
          workDescription: fWorkDesc.trim().slice(0, 1500),
          output: fOutput.trim().slice(0, 1000),
          outcome: fOutcome.trim().slice(0, 1000),
          measurableMetrics: fMetrics.trim().slice(0, 600),
          workflowStep: fStep,
          status,
          createdBy: profile.uid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        setSelectedId(wfId);
        onToast(`Created activity workflow "${fActivityTitle.trim()}".`);
      }
      setShowModal(false);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to save workflow activity.');
    } finally {
      setSaving(false);
    }
  };

  const handleAdvanceStep = async (item: WorkflowActivityRecord, nextStep: 1 | 2 | 3 | 4 | 5) => {
    try {
      await updateDoc(doc(db, 'workflowActivities', item.id), {
        workflowStep: nextStep,
        status: statusForWorkflowStep(nextStep),
        updatedAt: serverTimestamp(),
      });
      onToast(`Moved "${item.activityTitle}" to Step ${nextStep}.`);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Could not update workflow step.');
    }
  };

  const handleDelete = async (item: WorkflowActivityRecord) => {
    try {
      await deleteDoc(doc(db, 'workflowActivities', item.id));
      onToast(`Deleted workflow "${item.activityTitle}".`);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Could not delete workflow.');
    }
  };

  // Report Compilation & Download
  const handleGenerateReport = async () => {
    const scopeProj =
      projectFilter === 'all'
        ? 'All Projects'
        : projects.find((p) => p.id === projectFilter)?.name || 'Filtered Project';
    const report: GeneratedWorkflowReport = {
      id: generateDocId('rep'),
      title: `Activity Workflow Report — ${scopeProj}`,
      projectFilter: scopeProj,
      generatedAtIso: new Date().toISOString(),
      recordCount: filtered.length,
      records: [...filtered],
    };
    setGeneratedReports((prev) => [report, ...prev.slice(0, 9)]);

    // Automatically advance any Step 4 ("Outcome Measured") records in scope to Step 5 ("Report Generated")
    const step4Items = filtered.filter((r) => r.workflowStep === 4);
    for (const item of step4Items) {
      void updateDoc(doc(db, 'workflowActivities', item.id), {
        workflowStep: 5,
        status: 'reported',
        updatedAt: serverTimestamp(),
      }).catch(() => {});
    }

    onToast(`Compiled report with ${filtered.length} activities. Use the Download Report links below.`);
  };

  const triggerReportDownload = (report: GeneratedWorkflowReport, format: 'pdf' | 'excel' | 'csv') => {
    const built = buildWorkflowActivitiesReport(report.records, report.projectFilter);
    const meta: ExportContextMeta = {
      orgName: org.name,
      orgCode: org.code,
      staffLabel: isSupervisorView ? 'All Assigned Agents' : profile.name,
      periodLabel: `Generated ${new Date(report.generatedAtIso).toLocaleString()}`,
    };
    const stamp = report.generatedAtIso.slice(0, 10);
    if (format === 'pdf') {
      downloadPdfReport({
        filename: `activity-workflow-${org.code}-${stamp}.pdf`,
        meta,
        report: built,
      });
    } else if (format === 'excel') {
      downloadExcelReport({
        filename: `activity-workflow-${org.code}-${stamp}.xlsx`,
        meta,
        report: built,
      });
    } else {
      downloadCsvFile(`activity-workflow-${org.code}-${stamp}.csv`, built.headers, built.rows);
    }
    onToast(`Downloaded ${format.toUpperCase()} report.`);
  };

  return (
    <div className="space-y-5">
      {/* Header + Primary Actions */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold text-slate-900 dark:text-slate-100">
            Activity Workflow &amp; Outcome Tracker
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Track Activity → Agent → Work → Output → Outcome → Measurable Metrics and compile downloadable reports.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void handleGenerateReport()}
            className="min-h-[40px] px-4 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
          >
            <FileBarChart2 className="w-4 h-4" />
            <span>Generate Report</span>
          </button>
          <button
            type="button"
            onClick={() => openModal()}
            className="min-h-[40px] px-4 rounded-xl bg-[#0F2922] hover:bg-emerald-950 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            <span>Log Workflow Activity</span>
          </button>
        </div>
      </div>

      {/* 5-Step Workflow Visualization Banner */}
      <section className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4 sm:p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="text-xs font-semibold text-slate-700 dark:text-slate-200">
            {focusedWorkflow
              ? `Active Pipeline: ${focusedWorkflow.activityTitle} (${focusedWorkflow.agentName})`
              : '5-Step Activity Execution Pipeline'}
          </div>
          {focusedWorkflow && (
            <div className="text-[11px] font-mono text-emerald-700 dark:text-emerald-400 font-semibold">
              Step {focusedWorkflow.workflowStep} of 5 · {Math.round((focusedWorkflow.workflowStep / 5) * 100)}%
            </div>
          )}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-5 gap-2">
          {WORKFLOW_STEPS.map((st) => {
            const currentStep = focusedWorkflow?.workflowStep || 1;
            const completed = focusedWorkflow ? st.step < currentStep : false;
            const active = focusedWorkflow ? st.step === currentStep : st.step === 1;
            const countAtStep = workflowActivities.filter((w) => w.workflowStep === st.step).length;
            return (
              <button
                key={st.step}
                type="button"
                onClick={() => {
                  if (focusedWorkflow) {
                    void handleAdvanceStep(focusedWorkflow, st.step);
                  } else {
                    setStepFilter((prev) => (prev === st.step ? 0 : st.step));
                  }
                }}
                className={`rounded-xl border p-3 text-left transition-colors cursor-pointer ${
                  active
                    ? 'bg-[#0F2922] border-[#0F2922] text-white'
                    : completed
                      ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800 text-emerald-900 dark:text-emerald-200'
                      : 'bg-slate-50 dark:bg-slate-950/60 border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                }`}
              >
                <div className="flex items-center justify-between text-[11px] font-mono">
                  <span>STEP {st.step}</span>
                  <span>{countAtStep}</span>
                </div>
                <div className="mt-1 text-xs font-bold leading-snug">{st.label}</div>
              </button>
            );
          })}
        </div>
      </section>

      {/* Generated Reports Banner with Direct Download Report Links (PDF / Excel / CSV) */}
      {generatedReports.length > 0 && (
        <section className="rounded-xl bg-emerald-50/80 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800 p-4 space-y-2.5">
          <div className="flex items-center justify-between">
            <div className="text-xs font-bold text-emerald-900 dark:text-emerald-200 flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 text-emerald-600" />
              <span>Compiled Workflow Reports Ready for Download</span>
            </div>
            <button
              type="button"
              onClick={() => setGeneratedReports([])}
              className="text-[11px] text-slate-500 hover:text-slate-800 dark:hover:text-slate-200 cursor-pointer"
            >
              Clear List
            </button>
          </div>
          <div className="divide-y divide-emerald-200/70 dark:divide-emerald-900/60">
            {generatedReports.map((rep) => (
              <div key={rep.id} className="py-2 flex flex-wrap items-center justify-between gap-2 text-xs">
                <div>
                  <div className="font-semibold text-slate-900 dark:text-slate-100">{rep.title}</div>
                  <div className="text-[11px] text-slate-500">
                    {rep.recordCount} activities · Generated {new Date(rep.generatedAtIso).toLocaleTimeString()}
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => triggerReportDownload(rep, 'pdf')}
                    className="min-h-[32px] px-3 rounded-lg bg-[#0F2922] text-white text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer"
                  >
                    <Download className="w-3 h-3" />
                    <span>Download PDF</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => triggerReportDownload(rep, 'excel')}
                    className="min-h-[32px] px-3 rounded-lg bg-emerald-700 text-white text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer"
                  >
                    <FileSpreadsheet className="w-3 h-3" />
                    <span>Download Excel</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => triggerReportDownload(rep, 'csv')}
                    className="min-h-[32px] px-3 rounded-lg border border-emerald-400 dark:border-emerald-700 text-emerald-900 dark:text-emerald-200 text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer"
                  >
                    <FileText className="w-3 h-3" />
                    <span>CSV</span>
                  </button>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Filter Bar */}
      <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4 flex flex-wrap items-center gap-2.5">
        <div className="relative flex-1 min-w-[200px]">
          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            placeholder="Search activity, agent, work, output, outcome, KPI..."
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(1);
            }}
            className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 pl-8 pr-3 py-2 text-xs"
          />
        </div>
        <select
          value={projectFilter}
          onChange={(e) => {
            setProjectFilter(e.target.value);
            setPage(1);
          }}
          className="rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs"
        >
          <option value="all">All Projects</option>
          {projects.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
        <select
          value={typeFilter}
          onChange={(e) => {
            setTypeFilter(e.target.value);
            setPage(1);
          }}
          className="rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs"
        >
          <option value="all">All Activity Types</option>
          {masterData.activityTypes.map((at) => (
            <option key={at} value={at}>
              {at}
            </option>
          ))}
        </select>
        <select
          value={stepFilter}
          onChange={(e) => {
            setStepFilter(Number(e.target.value));
            setPage(1);
          }}
          className="rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs"
        >
          <option value={0}>All Steps (1–5)</option>
          {WORKFLOW_STEPS.map((s) => (
            <option key={s.step} value={s.step}>
              Step {s.step}: {s.label}
            </option>
          ))}
        </select>
      </div>

      {/* Activities Table */}
      <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden">
        {paged.length === 0 ? (
          <div className="p-10 text-center space-y-2">
            <Layers className="w-8 h-8 mx-auto text-slate-300 dark:text-slate-700" />
            <div className="text-sm font-semibold">No Activity Workflows Logged</div>
            <p className="text-xs text-slate-500">
              Click &ldquo;Log Workflow Activity&rdquo; or design project activities in Project Design to begin tracking Work, Output, Outcome, and KPIs.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 dark:bg-slate-800/60 text-slate-500">
                <tr>
                  <th className="py-3 px-4 font-semibold">Activity &amp; Project</th>
                  <th className="py-3 px-4 font-semibold">Agent</th>
                  <th className="py-3 px-4 font-semibold">Work Description</th>
                  <th className="py-3 px-4 font-semibold">Output</th>
                  <th className="py-3 px-4 font-semibold">Outcome &amp; Metrics (KPI)</th>
                  <th className="py-3 px-4 font-semibold">Stage</th>
                  <th className="py-3 px-4 font-semibold text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {paged.map((item) => {
                  const isFocused = focusedWorkflow?.id === item.id;
                  const nextStep = (item.workflowStep < 5 ? item.workflowStep + 1 : 5) as 1 | 2 | 3 | 4 | 5;
                  return (
                    <tr
                      key={item.id}
                      onClick={() => setSelectedId(item.id)}
                      className={`cursor-pointer transition-colors ${
                        isFocused
                          ? 'bg-emerald-50/60 dark:bg-emerald-950/25'
                          : 'hover:bg-slate-50 dark:hover:bg-slate-800/40'
                      }`}
                    >
                      <td className="py-3 px-4 max-w-[210px]">
                        <div className="font-bold text-slate-900 dark:text-slate-100">{item.activityTitle}</div>
                        <div className="text-[11px] text-emerald-700 dark:text-emerald-400 font-medium">
                          {item.projectName}
                        </div>
                        <div className="text-[11px] text-slate-400">
                          {item.activityType} · {item.taskName}
                          {item.otherActivity ? ` · ${item.otherActivity}` : ''}
                        </div>
                      </td>
                      <td className="py-3 px-4 font-semibold whitespace-nowrap">{item.agentName}</td>
                      <td className="py-3 px-4 max-w-[180px] text-slate-600 dark:text-slate-300">
                        {item.workDescription || '—'}
                      </td>
                      <td className="py-3 px-4 max-w-[170px] text-slate-700 dark:text-slate-200">
                        {item.output || '—'}
                      </td>
                      <td className="py-3 px-4 max-w-[200px]">
                        <div className="text-slate-800 dark:text-slate-100">{item.outcome || '—'}</div>
                        {item.measurableMetrics && (
                          <div className="mt-0.5 text-[11px] font-mono text-emerald-700 dark:text-emerald-400">
                            KPI: {item.measurableMetrics}
                          </div>
                        )}
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap">
                        <span
                          className={`inline-flex items-center px-2 py-0.5 rounded-md text-[11px] font-semibold ${
                            item.workflowStep === 5
                              ? 'bg-emerald-100 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-300'
                              : item.workflowStep >= 3
                                ? 'bg-sky-100 dark:bg-sky-950/60 text-sky-800 dark:text-sky-300'
                                : 'bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300'
                          }`}
                        >
                          {WORKFLOW_STEPS[item.workflowStep - 1]?.shortLabel || `Step ${item.workflowStep}`}
                        </span>
                      </td>
                      <td
                        className="py-3 px-4 text-right whitespace-nowrap"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <div className="inline-flex items-center gap-1.5">
                          {item.workflowStep < 5 && (
                            <button
                              type="button"
                              onClick={() => void handleAdvanceStep(item, nextStep)}
                              className="px-2 py-1 rounded-lg bg-[#0F2922] text-white text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer"
                              title={`Advance to Step ${nextStep}`}
                            >
                              <span>Step {nextStep}</span>
                              <ArrowRight className="w-3 h-3" />
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => openModal(item)}
                            className="p-1.5 rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                            title="Edit Workflow"
                          >
                            <Edit3 className="w-3.5 h-3.5" />
                          </button>
                          {(isSupervisorView || (item.createdBy === profile.uid && item.workflowStep === 1)) && (
                            <button
                              type="button"
                              onClick={() => void handleDelete(item)}
                              className="p-1.5 rounded-lg border border-rose-200 dark:border-rose-900 text-rose-600 hover:bg-rose-50 cursor-pointer"
                              title="Delete Workflow"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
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

        {totalPages > 1 && (
          <div className="px-4 py-3 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between text-xs">
            <span className="text-slate-500">
              Page {page} of {totalPages} ({filtered.length} activities)
            </span>
            <div className="flex gap-1.5">
              <button
                type="button"
                disabled={page <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                className="px-3 py-1 rounded-lg border border-slate-300 dark:border-slate-700 disabled:opacity-40 cursor-pointer"
              >
                Prev
              </button>
              <button
                type="button"
                disabled={page >= totalPages}
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                className="px-3 py-1 rounded-lg border border-slate-300 dark:border-slate-700 disabled:opacity-40 cursor-pointer"
              >
                Next
              </button>
            </div>
          </div>
        )}
      </div>

      {/* ==================== MODAL: CREATE / EDIT WORKFLOW ACTIVITY ==================== */}
      {showModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 backdrop-blur-sm p-4 overflow-y-auto">
          <form
            onSubmit={(e) => void handleSave(e)}
            className="w-full max-w-2xl rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 space-y-4 my-8"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold">
                {editing ? 'Update Activity Workflow' : 'Log Structured Activity Workflow'}
              </h3>
              <button type="button" onClick={() => setShowModal(false)} className="p-1.5 cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <div>
                <label className="block font-medium mb-1">Project Name</label>
                <select
                  value={fProjectId}
                  onChange={(e) => setFProjectId(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
                >
                  {projects.length === 0 && <option value="general_ops">General Field Operations</option>}
                  {projects.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} ({p.code})
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block font-medium mb-1">Assigned Agent</label>
                <select
                  value={fAgentId}
                  disabled={!isSupervisorView}
                  onChange={(e) => setFAgentId(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm disabled:opacity-60"
                >
                  {agentOptions.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name} ({a.roleLabel})
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block font-medium mb-1">Activity Type Dropdown</label>
                <select
                  value={fActivityType}
                  onChange={(e) => setFActivityType(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
                >
                  {masterData.activityTypes.map((at) => (
                    <option key={at} value={at}>
                      {at}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block font-medium mb-1">Other Activity Dropdown (Optional)</label>
                <select
                  value={fOtherActivity}
                  onChange={(e) => setFOtherActivity(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
                >
                  <option value="">None / Not Applicable</option>
                  {masterData.otherActivities.map((oa) => (
                    <option key={oa} value={oa}>
                      {oa}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block font-medium mb-1">Task Dropdown</label>
                <select
                  value={fTaskName}
                  onChange={(e) => setFTaskName(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
                >
                  {masterData.tasks.map((tk) => (
                    <option key={tk} value={tk}>
                      {tk}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block font-medium mb-1">Workflow Step (1–5)</label>
                <select
                  value={fStep}
                  onChange={(e) => setFStep(Number(e.target.value) as 1 | 2 | 3 | 4 | 5)}
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
                >
                  {WORKFLOW_STEPS.map((st) => (
                    <option key={st.step} value={st.step}>
                      Step {st.step}: {st.label}
                    </option>
                  ))}
                </select>
              </div>

              <div className="sm:col-span-2">
                <label className="block font-medium mb-1">Activity / Task Name</label>
                <input
                  type="text"
                  required
                  placeholder="e.g. Clean Drinking Water Baseline Survey — Ward 4"
                  value={fActivityTitle}
                  onChange={(e) => setFActivityTitle(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
                />
              </div>

              <div className="sm:col-span-2">
                <label className="block font-medium mb-1">Work Description</label>
                <textarea
                  rows={2}
                  placeholder="Detailed description of the work executed by the agent..."
                  value={fWorkDesc}
                  onChange={(e) => setFWorkDesc(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
                />
              </div>

              <div>
                <label className="block font-medium mb-1">Output (Tangible Deliverable)</label>
                <textarea
                  rows={2}
                  placeholder="e.g. 120 household forms & 15 water sample test reports"
                  value={fOutput}
                  onChange={(e) => setFOutput(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block font-medium mb-1">Outcome (Measurable Impact)</label>
                <textarea
                  rows={2}
                  placeholder="e.g. 95% village households mapped for safe water filter installation"
                  value={fOutcome}
                  onChange={(e) => setFOutcome(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block font-medium mb-1">Measurable Metrics (KPI)</label>
                <input
                  type="text"
                  placeholder="e.g. 120/125 households surveyed (96%), 14/15 sources tested compliant"
                  value={fMetrics}
                  onChange={(e) => setFMetrics(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm font-mono"
                />
              </div>
            </div>

            <div className="flex gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowModal(false)}
                className="flex-1 min-h-[42px] rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-semibold cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving}
                className="flex-1 min-h-[42px] rounded-xl bg-[#0F2922] hover:bg-emerald-900 text-white text-xs font-semibold cursor-pointer disabled:opacity-60"
              >
                {saving ? 'Saving...' : editing ? 'Update Workflow' : 'Save Activity Workflow'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
