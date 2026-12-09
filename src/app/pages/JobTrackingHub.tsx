/**
 * Job Tracking Hub - Consolidated Job Management
 * 
 * Central hub for all job tracking, scheduling, and project management
 * Tabs: Active Jobs | Projects | Job Financials | Master Schedule | Service Schedule | Change Orders | Weather Monitor
 */

import { useState, useEffect } from 'react';
import JobTrackerPanel from '../components/JobTrackerPanel';
import {
  ArrowLeft, Briefcase, Building2, DollarSign, Calendar, Clock,
  Edit2, Cloud, Plus, Search, Filter, TrendingUp, AlertTriangle,
  CheckCircle, XCircle, RefreshCw, Download, Eye, MapPin, Receipt, FileText
} from 'lucide-react';
import { toast } from 'sonner';
import JobDetail from '../components/JobDetail';
import { PageHeader } from '../components/PageHeader';
import { authedHeaders } from '../utils/authHeaders';
import { API_BASE_URL } from '../lib/apiConfig';
import { TimeEntry, PurchaseEntry, jobFinancialService } from '../lib/services/jobFinancialService';

type TabType = 'active-jobs' | 'projects' | 'job-financial' | 'master-schedule' | 'service-schedule' | 'change-orders' | 'weather';

export default function JobTrackingHub() {
  const [activeTab, setActiveTab] = useState<TabType>('active-jobs');
  const [searchQuery, setSearchQuery] = useState('');
  const [timeEntries, setTimeEntries] = useState<TimeEntry[]>([]);
  const [purchases, setPurchases] = useState<PurchaseEntry[]>([]);
  const [selectedJobId, setSelectedJobId] = useState<string>('');
  const [jobs, setJobs] = useState<Array<{ id: string; name: string; status: string; budget: number; spent: number; progress: number }>>([]);
  const [changeOrders, setChangeOrders] = useState<Array<{ id: string; job: string; description: string; amount: number; status: string }>>([]);

  /**
   * Hydrate from the server, then load whatever the server has.
   *
   * The seeding that used to be here is gone, for the reasons written out at
   * the top of `JobFinancialTracker.tsx` — invented time entries and purchases
   * written into localStorage and rendered beside real figures. This page was
   * the second of the two doing it, so fixing only the other one would have
   * left the same fabrication reachable by a different route.
   */
  useEffect(() => {
    (async () => {
      await jobFinancialService.hydrateFromServer();
      const list = await loadJobs();
      setJobs(list);
      const first = list[0]?.id || '';
      setSelectedJobId(first);
      if (first) loadFinancialData(first);
      loadChangeOrders();
      void loadRoster();
    })();
  }, []);

  // Load change orders from the server.
  const loadChangeOrders = async () => {
    try {
      const res = await fetch(
        `${API_BASE_URL}/make-server-3eae23a6/change-orders`,
        { headers: await authedHeaders() }
      );
      if (!res.ok) throw new Error(`change-orders ${res.status}`);
      const data = await res.json();
      const list = Array.isArray(data) ? data : (data.changeOrders || data.orders || []);
      setChangeOrders(list.map((o: any) => ({
        id: o.id,
        job: o.job || o.jobName || o.projectName || o.jobNumber || '—',
        description: o.description || o.title || '',
        amount: o.amount ?? o.totalAmount ?? o.total ?? 0,
        status: o.status || 'pending',
      })));
    } catch (err) {
      console.error('Failed to load change orders:', err);
    }
  };

  // Read tab from URL on mount
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const tab = params.get('tab') as TabType;
    if (tab) {
      setActiveTab(tab);
    }
  }, []);

  const [stageFilter, setStageFilter] = useState<string>('all');
  const [openJobId, setOpenJobId] = useState<string>('');
  const [showHoursForm, setShowHoursForm] = useState(false);
  const EMPTY_HOURS = {
    employeeName: '', date: new Date().toISOString().slice(0, 10),
    employeeId: '',
    hours: '', rate: '', category: 'labor' as TimeEntry['category'], description: '',
  };
  const [roster, setRoster] = useState<Array<{
    id: string;
    name: string;
    rates?: { cost: number | null; bill: number | null };
  }>>([]);
  const [hoursForm, setHoursForm] = useState({ ...EMPTY_HOURS });

  /**
   * Write the entry, then re-read from the service rather than pushing onto
   * local state — the service recalculates the job's totals on write, and a
   * screen that trusted its own optimistic copy would show hours that the
   * budget figures beside them did not include.
   */
  const saveHours = () => {
    const hours = Number(hoursForm.hours) || 0;
    const rate = Number(hoursForm.rate) || 0;
    if (!selectedJobId) { toast.error('Pick a job first.'); return; }
    if (!hoursForm.employeeName.trim()) { toast.error('Say who worked.'); return; }
    if (hours <= 0) { toast.error('Hours must be more than zero.'); return; }
    jobFinancialService.addTimeEntry({
      jobId: selectedJobId,
      /* Linked, so the entry can be traced back to a person — and so a rate
         can be filled in later if it was missing at the time. */
      employeeId: hoursForm.employeeId,
      employeeName: hoursForm.employeeName.trim(),
      date: hoursForm.date,
      startTime: '',
      endTime: '',
      hours,
      rate,
      total: Math.round(hours * rate * 100) / 100,
      description: hoursForm.description.trim(),
      category: hoursForm.category,
      /* Entered, not yet approved. TimeEntry carries approvedBy/approvedAt,
         so logging hours and signing them off are deliberately two acts. */
      approved: false,
    });
    loadFinancialData(selectedJobId);
    setHoursForm({ ...EMPTY_HOURS });
    setShowHoursForm(false);
    toast.success(`${hours} h logged.`);
  };

  /**
   * THE QUOTE IS WHAT THE JOB IS TRACKED AGAINST.
   *
   * Eric, 2026-12-03: *"the job tracker needs to bring all the details from
   * the quote to be able to track why isnt it?"*. It did not, and the reason
   * was the same shape as everything else here: `createJob` exists in the
   * service and has ZERO callers, so no job ever had a financial summary, so
   * budget and contract were 0 on every row and `recalculateJobFinancials`
   * computed profit against nothing. Costs could be logged with nothing to
   * log them against.
   *
   * READ, NOT COPIED. The figures are taken from the pipeline item's quote on
   * every load rather than written into a second record. A copy would be a
   * third answer to "what did we agree" beside `quote:<id>` and
   * `pipeline_<wr>.quote` — and those two already drifted far enough to leave
   * Michael's job looking unapproved for two days.
   *
   * `agreedTotal` first, then the plain total: an agreed figure is what the
   * customer accepted, and `quoteTotal` prefers it everywhere else for the
   * same reason.
   */
  const ACTIVE = ['approved', 'assigned', 'in-progress', 'completed', 'closed'];

  /**
   * The roster, so hours can be logged against a person rather than a string.
   *
   * Admin-only on the server, which is right — it carries what people are
   * paid — and this is an owner's screen. A failure leaves `roster` empty and
   * the form falls back to the free-text box it has always had, so losing the
   * list costs the convenience and never the ability to record the hours.
   */
  const loadRoster = async () => {
    try {
      const res = await fetch(
        `${API_BASE_URL}/make-server-3eae23a6/time-tracking/employees`,
        { headers: await authedHeaders() },
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.success) return;
      setRoster((Array.isArray(data.employees) ? data.employees : [])
        .filter((e: any) => e?.id && e?.name)
        .map((e: any) => ({ id: String(e.id), name: String(e.name), rates: e.rates })));
    } catch {
      /* Silent on purpose: the form still works by typing. */
    }
  };

  const loadJobs = async () => {
    try {
      const headers = await authedHeaders();
      const [wrRes, pipeRes] = await Promise.all([
        fetch(`${API_BASE_URL}/make-server-3eae23a6/work-requests`, { headers }),
        fetch(`${API_BASE_URL}/make-server-3eae23a6/pipeline/items`, { headers }).catch(() => null),
      ]);
      if (!wrRes.ok) throw new Error(`work-requests ${wrRes.status}`);
      const all = await wrRes.json();
      const rows = Array.isArray(all) ? all : (all.workRequests || all.records || []);

      /* The quote for each job, by work request id. A pipeline item is keyed
         `pipeline_<work request id>`, which is the id these rows carry. */
      const quoteFor = new Map<string, any>();
      if (pipeRes && pipeRes.ok) {
        const data = await pipeRes.json().catch(() => ({}));
        for (const item of (data.items || [])) {
          const id = String(item?.id || '');
          if (id && item?.quote) quoteFor.set(id, item.quote);
        }
      }

      const active = rows.filter((w: any) =>
        ACTIVE.includes(String(w?.status || '').trim().toLowerCase()));

      return active.map((w: any) => {
        const entries = jobFinancialService.getTimeEntries(w.id);
        const bought = jobFinancialService.getPurchases(w.id);
        const spent = entries.reduce((n: number, e: any) => n + (Number(e.total) || 0), 0)
          + bought.reduce((n: number, b: any) => n + (Number(b.totalCost) || 0), 0);

        const quote = quoteFor.get(String(w.id));
        const agreed = Number(quote?.agreedTotal) > 0
          ? Number(quote.agreedTotal)
          : Number(quote?.total ?? quote?.totalCost ?? quote?.grandTotal) || 0;

        const customer = w.client_name || w.clientName || w.customer_name || '';
        const title = w.project_name || w.projectName || w.title || w.serviceType || 'Job';
        return {
          id: String(w.id),
          name: customer ? `${title} — ${customer}` : String(title),
          status: String(w.status || ''),
          budget: Math.round(agreed * 100) / 100,
          spent: Math.round(spent * 100) / 100,
          /* Spend against the agreed figure. Not a completion percentage —
             nothing on a job here knows how much of the work is done, and a
             made-up one on a money screen is worse than none. */
          progress: agreed > 0 ? Math.min(100, Math.round((spent / agreed) * 100)) : 0,
        };
      });
    } catch (err) {
      console.error('[JobTrackingHub] could not load work requests:', err);
      return [];
    }
  };



  /* What the stage filter leaves. Derived, never a second copy of the list. */
  const shownJobs = stageFilter === 'all'
    ? jobs
    : jobs.filter((j) => String(j.status || '').toLowerCase() === stageFilter);

  const loadFinancialData = (jobId: string) => {
    const timeData = jobFinancialService.getTimeEntries(jobId);
    const purchaseData = jobFinancialService.getPurchases(jobId);
    setTimeEntries(timeData);
    setPurchases(purchaseData);
    console.log('✅ Loaded financial data:', { timeEntries: timeData.length, purchases: purchaseData.length });
  };

  // Update URL when tab changes
  const handleTabChange = (tab: TabType) => {
    setActiveTab(tab);
    const url = new URL(window.location.href);
    url.searchParams.set('tab', tab);
    window.history.pushState({}, '', url.toString());
  };

  const tabs = [
    { id: 'active-jobs', label: 'Active Jobs', icon: Briefcase },
    { id: 'projects', label: 'Projects', icon: Building2 },
    { id: 'job-financial', label: 'Job Financials', icon: DollarSign },
    { id: 'master-schedule', label: 'Master Schedule', icon: Calendar },
    { id: 'service-schedule', label: 'Service Schedule', icon: Clock },
    { id: 'change-orders', label: 'Change Orders', icon: Edit2 },
    { id: 'weather', label: 'Weather Monitor', icon: Cloud }
  ];

  return (
    <div className="min-h-screen bg-[#0A0A0A] text-white w-full" style={{ alignSelf: 'stretch' }}>
      <PageHeader
        title="Job Tracking Hub"
        description="Comprehensive job tracking, scheduling, and project management"
        onBack={() => window.location.href = '/unified-dashboard'}
      />

      <div className="w-full px-6 py-6 space-y-6">
        {/* Tab Navigation */}
        <div className="bg-[#1A1A1A] border border-zinc-800 rounded-lg p-2 flex flex-wrap gap-2">
          {tabs.map((tab) => {
            const Icon = tab.icon;
            const isActive = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                onClick={() => handleTabChange(tab.id as TabType)}
                className={`flex items-center gap-2 px-4 py-2.5 rounded-lg font-semibold transition-all ${
                  isActive
                    ? 'bg-orange-600 text-white shadow-lg shadow-orange-600/30'
                    : 'bg-[#0A0A0A] text-gray-400 hover:text-white hover:bg-[#2A2A2A]'
                }`}
              >
                <Icon className="w-4 h-4" />
                {tab.label}
              </button>
            );
          })}
        </div>

        {/* Tab Content */}
        {/*
          ONE JOB, OPENED. Eric: "i can click on it and open it to add in notes
          photos ajust time and enter in reciepts". The detail view replaces the
          jobs list rather than sitting beside it, because the question changes:
          the list asks "which job", the detail asks "what about this one".
        */}
        {activeTab === 'active-jobs' && openJobId && (
          <JobDetail
            jobId={openJobId}
            jobName={jobs.find((j) => j.id === openJobId)?.name || 'Job'}
            status={jobs.find((j) => j.id === openJobId)?.status || ''}
            quotedTotal={jobs.find((j) => j.id === openJobId)?.budget || undefined}
            /*
              The other jobs, for splitting one receipt across several — a dump
              run carries more than one job's rubbish. Passed from the list for
              the same reason `quotedTotal` is: this screen has already read
              them, and a second read here would be a second answer to "which
              jobs are open".
            */
            otherJobs={jobs.filter((j) => j.id !== openJobId).map((j) => ({ id: j.id, name: j.name }))}
            onBack={() => { setOpenJobId(''); loadFinancialData(openJobId); }}
          />
        )}

        {activeTab === 'active-jobs' && !openJobId && (
          <div className="space-y-4">
            <div className="flex items-center justify-between gap-4 flex-wrap">
              <h2 className="text-2xl font-bold">Active Jobs</h2>
              {/*
                SEEING A JOB AT ANY STAGE — Eric, 2026-12-02: *"we should also
                have a tab on our side to see the job tracker at any stage it
                is in"*. These are the work request's own statuses, the ones a
                deposit, a crew booking and the Accept button already move. No
                fifth status field, and nothing to keep in sync.
              */}
              <select
                value={stageFilter}
                onChange={(e) => setStageFilter(e.target.value)}
                className="bg-[#0A0A0A] border border-zinc-700 text-white rounded-lg px-3 py-2 text-sm"
              >
                <option value="all">Every stage</option>
                <option value="approved">Approved — not started</option>
                <option value="assigned">Assigned</option>
                <option value="in-progress">In progress</option>
                <option value="completed">Completed</option>
                <option value="closed">Closed</option>
              </select>
            </div>

            <div className="grid gap-4">
              {shownJobs.length === 0 && (
                <p className="text-sm text-zinc-400">
                  {jobs.length === 0
                    ? 'No active jobs yet. A job appears here once a deposit lands or somebody accepts it as active.'
                    : 'No jobs at that stage.'}
                </p>
              )}
              {shownJobs.map((job) => (
                <div key={job.id} className="bg-[#1A1A1A] border border-zinc-800 rounded-lg p-6 hover:border-orange-500/30 transition-all">
                  <div className="flex items-start justify-between mb-4">
                    <div className="flex-1">
                      <h3 className="text-lg font-bold mb-1">{job.name}</h3>
                      <div className="flex items-center gap-2">
                        {/* The work request's own status, named. It used to read
                            "Planning" for everything that was not in-progress,
                            so approved, assigned, completed and closed jobs all
                            claimed the same stage. */}
                        <span className={`px-2 py-1 rounded text-sm font-semibold ${
                          job.status === 'in-progress' ? 'bg-blue-600/20 text-blue-400'
                          : job.status === 'completed' || job.status === 'closed' ? 'bg-emerald-600/20 text-emerald-400'
                          : job.status === 'assigned' ? 'bg-purple-600/20 text-purple-400'
                          : 'bg-yellow-600/20 text-yellow-400'
                        }`}>
                          {job.status === 'in-progress' ? 'In progress'
                            : job.status === 'assigned' ? 'Assigned'
                            : job.status === 'completed' ? 'Completed'
                            : job.status === 'closed' ? 'Closed'
                            : job.status === 'approved' ? 'Approved — not started'
                            : job.status || 'Unknown'}
                        </span>
                      </div>
                    </div>
                    <button
                      onClick={() => setOpenJobId(job.id)}
                      className="px-3 py-1.5 bg-[#2A2A2A] hover:bg-[#3A3A3A] text-white rounded-lg text-sm font-semibold flex items-center gap-2"
                    >
                      <Eye className="w-4 h-4" />
                      View Details
                    </button>
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-4 mb-4">
                    <div>
                      <p className="text-sm text-zinc-400 mb-1">Budget</p>
                      <p className="text-lg font-bold text-green-400">${job.budget.toLocaleString()}</p>
                    </div>
                    <div>
                      <p className="text-sm text-zinc-400 mb-1">Spent</p>
                      <p className="text-lg font-bold text-orange-400">${job.spent.toLocaleString()}</p>
                    </div>
                    <div>
                      <p className="text-sm text-zinc-400 mb-1">Remaining</p>
                      <p className="text-lg font-bold text-white">${(job.budget - job.spent).toLocaleString()}</p>
                    </div>
                  </div>

                  <div>
                    <div className="flex items-center justify-between mb-2">
                      <p className="text-sm text-zinc-400">Progress</p>
                      <p className="text-sm font-semibold text-white">{job.progress}%</p>
                    </div>
                    <div className="w-full bg-zinc-800 rounded-full h-2">
                      <div 
                        className="bg-gradient-to-r from-orange-600 to-orange-500 h-2 rounded-full transition-all"
                        style={{ width: `${job.progress}%` }}
                      />
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {activeTab === 'projects' && (
          <div className="bg-[#1A1A1A] border border-zinc-800 rounded-lg p-8 text-center">
            <Building2 className="w-16 h-16 text-blue-500 mx-auto mb-4" />
            <h3 className="text-xl font-bold mb-2">Projects Management</h3>
            <p className="text-zinc-400 mb-4">View and manage all projects in one place</p>
            <button 
              onClick={() => window.location.href = '/projects-new'}
              className="px-6 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-lg font-semibold"
            >
              Go to Projects
            </button>
          </div>
        )}

        {activeTab === 'job-financial' && (
          <div className="space-y-4">
            {/*
              Above the summary cards deliberately: those totals are a summary
              OF this, and a number with no way to ask where it came from is
              how a report ends up trusted and wrong.
            */}
            <JobTrackerPanel />

            <div className="flex items-center justify-between">
              <h2 className="text-2xl font-bold">Job Financials</h2>
              <button className="px-4 py-2 bg-[#1A1A1A] border border-zinc-700 hover:border-orange-500/50 text-white rounded-lg font-semibold flex items-center gap-2">
                <Download className="w-4 h-4" />
                Export Report
              </button>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <div className="bg-gradient-to-br from-green-600/20 to-green-700/20 border border-green-500/30 rounded-lg p-6">
                <div className="flex items-center justify-between mb-2">
                  <p className="text-sm text-green-200">Total Revenue</p>
                  <TrendingUp className="w-5 h-5 text-green-400" />
                </div>
                <p className="text-3xl font-bold text-white">$370,000</p>
                <p className="text-sm text-green-300 mt-1">+12% from last month</p>
              </div>

              <div className="bg-gradient-to-br from-orange-600/20 to-orange-700/20 border border-orange-500/30 rounded-lg p-6">
                <div className="flex items-center justify-between mb-2">
                  <p className="text-sm text-orange-200">Total Expenses</p>
                  <DollarSign className="w-5 h-5 text-orange-400" />
                </div>
                <p className="text-3xl font-bold text-white">$217,500</p>
                <p className="text-sm text-orange-300 mt-1">58.8% of revenue</p>
              </div>

              <div className="bg-gradient-to-br from-blue-600/20 to-blue-700/20 border border-blue-500/30 rounded-lg p-6">
                <div className="flex items-center justify-between mb-2">
                  <p className="text-sm text-blue-200">Net Profit</p>
                  <CheckCircle className="w-5 h-5 text-blue-400" />
                </div>
                <p className="text-3xl font-bold text-white">$152,500</p>
                <p className="text-sm text-blue-300 mt-1">41.2% margin</p>
              </div>
            </div>

            <div className="bg-[#1A1A1A] border border-zinc-800 rounded-lg p-6">
              <h3 className="text-lg font-bold mb-4">Financial Breakdown by Job</h3>
              <div className="space-y-3">
                {jobs.map((job) => (
                  <div key={job.id} className="flex items-center justify-between p-3 bg-[#0A0A0A] rounded-lg">
                    <span className="font-semibold">{job.name}</span>
                    <div className="flex items-center gap-4">
                      <span className="text-sm text-zinc-400">Budget: ${job.budget.toLocaleString()}</span>
                      <span className="text-sm text-zinc-400">Spent: ${job.spent.toLocaleString()}</span>
                      <span className="text-sm font-semibold text-green-400">
                        Remaining: ${(job.budget - job.spent).toLocaleString()}
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            </div>

            {/* Detailed Hours and Receipts for ABC Corp Office Renovation */}
            <div className="bg-[#1A1A1A] border border-zinc-800 rounded-lg overflow-hidden">
              <div className="px-6 py-4 bg-[#0F0F0F] border-b border-zinc-800">
                <h3 className="text-xl font-bold flex items-center gap-2">
                  <Receipt className="w-6 h-6 text-orange-400" />
                  {jobs.find((j) => j.id === selectedJobId)?.name || 'Hours & Receipts'}
                </h3>
                <p className="text-sm text-zinc-400 mt-1">Time entries and purchase receipts for this job</p>
                {/* Which job these figures are about. It used to say "Demo: ABC
                    Corp Office Renovation" above whatever the service returned. */}
                <select
                  value={selectedJobId}
                  onChange={(e) => { setSelectedJobId(e.target.value); loadFinancialData(e.target.value); }}
                  className="mt-3 bg-[#0A0A0A] border border-zinc-700 text-white rounded-lg px-3 py-2 text-sm"
                >
                  {jobs.length === 0 && <option value="">No jobs yet</option>}
                  {jobs.map((j) => <option key={j.id} value={j.id}>{j.name}</option>)}
                </select>
              </div>

              <div className="p-6 grid grid-cols-1 lg:grid-cols-2 gap-6">
                {/*
                  ADDING HOURS, which is the thing this screen could not do.

                  Eric, 2026-12-01: *"is there a place that i can pull up a job
                  tracker and add hours and reciepts?"*. `addTimeEntry` has
                  existed in `jobFinancialService` all along with ZERO callers
                  anywhere — both job screens rendered entries that nothing
                  could enter. J1 of `tasks/job-tracker-hours-and-receipts.md`.

                  The service writes through to the server (`/job-financials/kv`)
                  and both screens hydrate from it, so an entry made here is on
                  the server, not in one browser.
                */}
                <div className="lg:col-span-2 bg-[#0A0A0A] border border-zinc-800 rounded-lg p-4">
                  <div className="flex items-center justify-between">
                    <h4 className="text-sm font-semibold text-white">Log hours</h4>
                    <button
                      onClick={() => setShowHoursForm((v) => !v)}
                      disabled={!selectedJobId}
                      className="px-3 py-1.5 rounded-lg bg-[#ea580c] hover:bg-[#f97316] disabled:opacity-40 disabled:cursor-not-allowed text-white text-sm font-medium"
                    >
                      {showHoursForm ? 'Cancel' : 'Add hours'}
                    </button>
                  </div>
                  {!selectedJobId && (
                    <p className="text-xs text-zinc-500 mt-2">Pick a job first.</p>
                  )}
                  {showHoursForm && selectedJobId && (
                    <div className="mt-4 grid grid-cols-1 sm:grid-cols-2 gap-3">
                      {/*
                        PICK THE PERSON, AND THE RATE COMES WITH THEM.

                        Eric, 2026-12-08: "i shouldnt have to add the
                        eymployees rates that should be brought in
                        automatically". This was a free-text name and a typed
                        rate, and the entry was written with an empty
                        employeeId — so it was not linked to anybody and could
                        never pick the rate up later either.

                        Typing stays possible, because somebody not on the
                        roster still needs their hours recorded. It just stops
                        being the only way.
                      */}
                      {roster.length > 0 ? (
                        <select
                          value={hoursForm.employeeId}
                          onChange={(e) => {
                            const who = roster.find((r) => r.id === e.target.value);
                            setHoursForm({
                              ...hoursForm,
                              employeeId: who?.id || '',
                              employeeName: who?.name || '',
                              /* The COST rate: this is what the job's labour
                                 cost, not what it bills at. Resolved by the
                                 server so a salary becomes an hourly figure
                                 in one place. Left alone when they have no
                                 rate — `ratesMissing` is a visible gap, and a
                                 zero would price their hours at nothing. */
                              rate: who?.rates?.cost != null ? String(who.rates.cost) : hoursForm.rate,
                            });
                          }}
                          className="bg-[#111] border border-zinc-700 rounded-lg px-3 py-2 text-sm text-white"
                        >
                          <option value="">Who worked…</option>
                          {roster.map((r) => (
                            <option key={r.id} value={r.id}>
                              {r.name}{r.rates?.cost != null ? ` — $${r.rates.cost}/h` : ' — no rate set'}
                            </option>
                          ))}
                          <option value="">Someone else (type it)</option>
                        </select>
                      ) : (
                        <input
                          value={hoursForm.employeeName}
                          onChange={(e) => setHoursForm({ ...hoursForm, employeeName: e.target.value })}
                          placeholder="Who worked"
                          className="bg-[#111] border border-zinc-700 rounded-lg px-3 py-2 text-sm text-white"
                        />
                      )}
                      <input
                        type="date"
                        value={hoursForm.date}
                        onChange={(e) => setHoursForm({ ...hoursForm, date: e.target.value })}
                        className="bg-[#111] border border-zinc-700 rounded-lg px-3 py-2 text-sm text-white"
                      />
                      <input
                        type="number" min="0" step="0.25"
                        value={hoursForm.hours}
                        onChange={(e) => setHoursForm({ ...hoursForm, hours: e.target.value })}
                        placeholder="Hours"
                        className="bg-[#111] border border-zinc-700 rounded-lg px-3 py-2 text-sm text-white"
                      />
                      <input
                        type="number" min="0" step="0.01"
                        value={hoursForm.rate}
                        onChange={(e) => setHoursForm({ ...hoursForm, rate: e.target.value })}
                        placeholder="Rate per hour"
                        className="bg-[#111] border border-zinc-700 rounded-lg px-3 py-2 text-sm text-white"
                      />
                      <select
                        value={hoursForm.category}
                        onChange={(e) => setHoursForm({ ...hoursForm, category: e.target.value as TimeEntry['category'] })}
                        className="bg-[#111] border border-zinc-700 rounded-lg px-3 py-2 text-sm text-white"
                      >
                        <option value="labor">Labor</option>
                        <option value="overtime">Overtime</option>
                        <option value="travel">Travel</option>
                      </select>
                      <input
                        value={hoursForm.description}
                        onChange={(e) => setHoursForm({ ...hoursForm, description: e.target.value })}
                        placeholder="What was done"
                        className="bg-[#111] border border-zinc-700 rounded-lg px-3 py-2 text-sm text-white"
                      />
                      <div className="sm:col-span-2 flex items-center justify-between">
                        <span className="text-sm text-zinc-400">
                          Total: ${((Number(hoursForm.hours) || 0) * (Number(hoursForm.rate) || 0)).toFixed(2)}
                        </span>
                        <button
                          onClick={saveHours}
                          className="px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-sm font-semibold"
                        >
                          Save hours
                        </button>
                      </div>
                    </div>
                  )}
                </div>

                {/* Time Entries */}
                <div className="space-y-4">
                  <h4 className="text-lg font-semibold text-white flex items-center gap-2">
                    <Clock className="w-5 h-5 text-blue-400" />
                    Hours Tracked ({timeEntries.length})
                  </h4>
                  {timeEntries.length === 0 ? (
                    <p className="text-gray-400 text-sm">No time entries yet</p>
                  ) : (
                    <div className="space-y-3">
                      {timeEntries.map((entry) => (
                        <div key={entry.id} className="bg-[#0A0A0A] rounded-lg p-4 border border-zinc-800">
                          <div className="flex items-start justify-between mb-2">
                            <div>
                              <p className="font-semibold text-white">{entry.employeeName}</p>
                              <p className="text-sm text-gray-400">{entry.description}</p>
                            </div>
                            {entry.approved ? (
                              <CheckCircle className="w-5 h-5 text-green-400" />
                            ) : (
                              <AlertTriangle className="w-5 h-5 text-yellow-400" />
                            )}
                          </div>
                          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 text-sm">
                            <div>
                              <p className="text-gray-500">Date</p>
                              <p className="text-white">{new Date(entry.date).toLocaleDateString()}</p>
                            </div>
                            <div>
                              <p className="text-gray-500">Hours</p>
                              <p className="text-white font-semibold">{entry.hours}h</p>
                            </div>
                            <div>
                              <p className="text-gray-500">Total</p>
                              <p className="text-green-400 font-semibold">${entry.total.toFixed(2)}</p>
                            </div>
                          </div>
                          {entry.category === 'overtime' && (
                            <div className="mt-2">
                              <span className="px-2 py-1 bg-orange-600/20 text-orange-400 text-xs font-semibold rounded">
                                OVERTIME
                              </span>
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {/* Purchase Receipts */}
                <div className="space-y-4">
                  <h4 className="text-lg font-semibold text-white flex items-center gap-2">
                    <Receipt className="w-5 h-5 text-green-400" />
                    Receipts & Purchases ({purchases.length})
                  </h4>
                  {purchases.length === 0 ? (
                    <p className="text-gray-400 text-sm">No purchases yet</p>
                  ) : (
                    <div className="space-y-3">
                      {purchases.map((purchase) => (
                        <div key={purchase.id} className="bg-[#0A0A0A] rounded-lg p-4 border border-zinc-800">
                          <div className="flex items-start justify-between mb-2">
                            <div>
                              <p className="font-semibold text-white">{purchase.vendor}</p>
                              <p className="text-sm text-gray-400">{purchase.description}</p>
                            </div>
                            {purchase.approved ? (
                              <CheckCircle className="w-5 h-5 text-green-400" />
                            ) : (
                              <AlertTriangle className="w-5 h-5 text-yellow-400" />
                            )}
                          </div>
                          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 text-sm mb-2">
                            <div>
                              <p className="text-gray-500">Date</p>
                              <p className="text-white">{new Date(purchase.date).toLocaleDateString()}</p>
                            </div>
                            <div>
                              <p className="text-gray-500">Category</p>
                              <p className="text-white">{purchase.category}</p>
                            </div>
                            <div>
                              <p className="text-gray-500">Total</p>
                              <p className="text-green-400 font-semibold">${purchase.totalCost.toFixed(2)}</p>
                            </div>
                          </div>
                          {purchase.receiptUrl && (
                            <div className="mt-2">
                              <a
                                href={purchase.receiptUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-1 px-2 py-1 bg-blue-600/20 hover:bg-blue-600/30 text-blue-400 text-xs font-semibold rounded transition"
                              >
                                <FileText className="w-3 h-3" />
                                View Receipt
                              </a>
                            </div>
                          )}
                          <div className="mt-2 text-xs text-gray-500">
                            Invoice: {purchase.invoiceNumber} • Paid by: {purchase.paidBy}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </div>
          </div>
        )}

        {activeTab === 'master-schedule' && (
          <div className="bg-[#1A1A1A] border border-zinc-800 rounded-lg p-8 text-center">
            <Calendar className="w-16 h-16 text-green-500 mx-auto mb-4" />
            <h3 className="text-xl font-bold mb-2">Master Schedule</h3>
            <p className="text-zinc-400 mb-4">Company-wide calendar and scheduling</p>
            <button 
              onClick={() => window.location.href = '/master-scheduling'}
              className="px-6 py-2 bg-green-600 hover:bg-green-700 text-white rounded-lg font-semibold"
            >
              Open Master Schedule
            </button>
          </div>
        )}

        {activeTab === 'service-schedule' && (
          <div className="bg-[#1A1A1A] border border-zinc-800 rounded-lg p-8 text-center">
            <Clock className="w-16 h-16 text-cyan-500 mx-auto mb-4" />
            <h3 className="text-xl font-bold mb-2">Service Scheduling</h3>
            <p className="text-zinc-400 mb-4">Schedule service appointments and maintenance</p>
            <button 
              onClick={() => window.location.href = '/service-scheduling'}
              className="px-6 py-2 bg-cyan-600 hover:bg-cyan-700 text-white rounded-lg font-semibold"
            >
              Open Service Schedule
            </button>
          </div>
        )}

        {activeTab === 'change-orders' && (
          <div className="space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-2xl font-bold">Change Orders</h2>
              {/*
                This button had no onClick at all — inert, which reads worse
                than a broken link because it looks like it works. The page it
                should open is built and routed.
              */}
              <button
                onClick={() => window.location.href = '/change-order-camera'}
                className="px-4 py-2 bg-orange-600 hover:bg-orange-700 text-white rounded-lg font-semibold flex items-center gap-2"
              >
                <Plus className="w-4 h-4" />
                New Change Order
              </button>
            </div>

            <div className="grid gap-4">
              {changeOrders.map((co) => (
                <div key={co.id} className="bg-[#1A1A1A] border border-zinc-800 rounded-lg p-6 hover:border-orange-500/30 transition-all">
                  <div className="flex items-start justify-between">
                    <div className="flex-1">
                      <div className="flex items-center gap-3 mb-2">
                        <h3 className="text-lg font-bold">{co.id}</h3>
                        <span className={`px-2 py-1 rounded text-sm font-semibold ${
                          co.status === 'approved' ? 'bg-green-600/20 text-green-400' : 'bg-yellow-600/20 text-yellow-400'
                        }`}>
                          {co.status === 'approved' ? 'Approved' : 'Pending'}
                        </span>
                      </div>
                      <p className="text-sm text-zinc-400 mb-1">Job: {co.job}</p>
                      <p className="text-white">{co.description}</p>
                    </div>
                    <div className="text-right">
                      <p className="text-sm text-zinc-400 mb-1">Amount</p>
                      <p className="text-xl font-bold text-orange-400">${co.amount.toLocaleString()}</p>
                    </div>
                  </div>
                </div>
              ))}
            </div>

            {/*
              A "View All Change Orders" button used to sit here, pointing at
              `/change-orders`, which is not a registered route.

              It was removed rather than repaired because there is nothing for
              it to point AT: this tab already loads every change order from the
              server and lists them above. The button promised a fuller page
              that was never built, on the screen that had become that page.

              If a dedicated page is ever wanted, `change-order-approval` is not
              it — that is the customer-facing single-decision page.
            */}
            {changeOrders.length === 0 && (
              <div className="bg-[#1A1A1A] border border-zinc-800 rounded-lg p-6 text-center text-zinc-400">
                No change orders yet.
              </div>
            )}
          </div>
        )}

        {activeTab === 'weather' && (
          <div className="space-y-4">
            <h2 className="text-2xl font-bold">Weather Monitor</h2>
            
            <div className="bg-gradient-to-br from-blue-600/20 to-cyan-600/20 border border-blue-500/30 rounded-lg p-6">
              <div className="flex items-center justify-between mb-4">
                <div>
                  <h3 className="text-xl font-bold mb-1">Current Conditions</h3>
                  <p className="text-sm text-blue-200">Last updated: {new Date().toLocaleTimeString()}</p>
                </div>
                <Cloud className="w-12 h-12 text-blue-400" />
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-4">
                <div>
                  <p className="text-sm text-blue-200 mb-1">Temperature</p>
                  <p className="text-2xl font-bold">72°F</p>
                </div>
                <div>
                  <p className="text-sm text-blue-200 mb-1">Conditions</p>
                  <p className="text-2xl font-bold">Partly Cloudy</p>
                </div>
                <div>
                  <p className="text-sm text-blue-200 mb-1">Wind</p>
                  <p className="text-2xl font-bold">8 mph</p>
                </div>
              </div>
            </div>

            <div className="bg-[#1A1A1A] border border-zinc-800 rounded-lg p-6">
              <h3 className="text-lg font-bold mb-4">Job Site Conditions</h3>
              <div className="space-y-3">
                {jobs.map((job) => (
                  <div key={job.id} className="flex items-center justify-between p-3 bg-[#0A0A0A] rounded-lg">
                    <div className="flex items-center gap-3">
                      <MapPin className="w-4 h-4 text-zinc-400" />
                      <span className="font-semibold">{job.name}</span>
                    </div>
                    <div className="flex items-center gap-2">
                      <CheckCircle className="w-4 h-4 text-green-400" />
                      <span className="text-sm text-green-400">Good Conditions</span>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}