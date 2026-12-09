/**
 * Job Financial Service
 * Real-time tracking of hours, purchases, materials, and vendors per job
 *
 * PERSISTENCE: THE SERVER. THE CACHE IS MEMORY, NOT DISK.
 *
 * It used to be `localStorage`, as a synchronous hot cache behind a sync public
 * API, mirrored to the server on every write. The server half was right and is
 * unchanged. The disk half was not: CodeQL raised
 * `js/clear-text-storage-of-sensitive-data` (high) on 2026-12-02 for writing
 * `employeeName` to browser storage in clear text, and it was correct to. An
 * employee's name, the hours they worked and what they were paid for them is
 * exactly what that rule exists for, and it was sitting unencrypted on whatever
 * machine happened to open the screen — including a shared office desktop.
 *
 * The alert was NEW rather than latent noise: `addTimeEntry` had no callers at
 * all until the job detail view gave it some, so nothing had ever flowed
 * through it. The feature is what made the exposure real.
 *
 * A `Map` keeps the API synchronous exactly as `localStorage` did — the reason
 * the cache existed — while `hydrateFromServer()` fills it on load and every
 * write still mirrors to `/job-financials/kv`. What is lost is survival across
 * a page reload without a round trip, which the hydrate already does anyway.
 *
 * NOTHING OUTSIDE THIS FILE READ THOSE KEYS; checked before the change.
 */

import { publicAnonKey } from '../../utils/supabase/info';
import { supabase } from '../../lib/supabase';
import { API_BASE_URL } from '../apiConfig';
/* Which way the money went. One rule, shared with the invoice and JobDetail —
   see the argument at the top of `lib/creditKind`. */
import { signedAmount } from '../creditKind';

const SERVER = `${API_BASE_URL}/make-server-3eae23a6`;

/**
 * The hot cache. Memory, so nothing sensitive is written to disk.
 *
 * Module scope rather than instance, because the service is a singleton and a
 * second instance sharing one server store but not one cache would read stale
 * values it had just written.
 */
const cache = new Map<string, unknown>();

/** Read a cached family. Shape is the caller's business, as it was. */
function cacheGet<T>(key: string, fallback: T): T {
  return cache.has(key) ? (cache.get(key) as T) : fallback;
}
/**
 * The signed-in user's token, not the publishable key.
 *
 * Was a module-level constant, so every call went out unauthenticated and
 * the auth wall answered 401 for these routes. Nothing threw; the data just
 * never arrived.
 */
async function jobFinAuthHeaders(): Promise<Record<string, string>> {
  const { data: { session } } = await supabase.auth.getSession();
  return {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${session?.access_token || publicAnonKey}`,
  };
}

export interface TimeEntry {
  id: string;
  jobId: string;
  employeeId: string;
  employeeName: string;
  date: string;
  startTime: string;
  endTime: string;
  hours: number;
  rate: number;
  total: number;
  description: string;
  category: 'labor' | 'overtime' | 'travel';
  approved: boolean;
  approvedBy?: string;
  approvedAt?: string;
}

export interface JobNote {
  id: string;
  jobId: string;
  text: string;
  by: string;
  at: string;
  /** A photo taken on site, already uploaded. */
  photoUrl?: string;
}

export interface PurchaseEntry {
  id: string;
  jobId: string;
  date: string;
  vendor: string;
  vendorId?: string;
  /**
   * Money out, or money back from the supplier.
   *
   * ABSENT MEANS 'purchase', and that is deliberate: every row already written
   * has no such field, and reading a missing one as anything else would
   * reinterpret costs that are already in a job's figures. `lib/creditKind`
   * holds the rule and the argument.
   *
   * `totalCost` stays a MAGNITUDE either way. A credit is 90 with
   * `kind: 'credit'`, never −90 — the sign must not be the thing that carries
   * the meaning, or nothing can tell a refund from a typed minus.
   */
  kind?: 'purchase' | 'credit';
  category: string;
  description: string;
  quantity: number;
  unitCost: number;
  totalCost: number;
  receiptUrl?: string;
  /**
   * Every photo of this receipt, when there is more than one — a second page,
   * the total on the back, three tickets from one trip. `receiptUrl` holds the
   * first and is left alone, so rows written before this and every screen that
   * reads that one field keep working.
   */
  receiptUrls?: string[];
  /**
   * Present when this row is one job's SHARE of a receipt covering several — a
   * dump run carrying three jobs' rubbish.
   *
   * `totalCost` above is still this job's own share, so every reader that adds
   * a job's purchases stays correct without being taught anything. That is why
   * the shares are separate rows rather than allocations on one record:
   * purchases live in each job's own bucket and four readers read it directly,
   * so a share a reader did not understand would be counted whole.
   * `lib/receiptSplit` holds the rule and the argument.
   *
   * Absent means the whole receipt is this job's, which is what every row
   * written before 2026-12-08 means.
   */
  splitOf?: {
    receiptId: string;
    receiptTotal: number;
    jobIds: string[];
  };
  /**
   * Documents on this receipt — a PDF dump ticket, a supplier's emailed
   * invoice. A `storage://` REF and never a url, because a receipt carries
   * what this company pays its suppliers: links are minted on the click and
   * last ten minutes, which is the rule `mediaSigning.ts` exists for.
   *
   * Photographs stay in `receiptUrls`. The two are not merged: a photo of a
   * skip is served from a public bucket and a supplier invoice must not be.
   */
  documents?: Array<{ ref: string; name: string }>;
  invoiceNumber?: string;
  paymentMethod: string;
  paidBy: string;
  approved: boolean;
  approvedBy?: string;
  approvedAt?: string;

  /*
   * WHAT THE PHOTOGRAPH SAID, kept beside what somebody typed.
   *
   * Eric, 2026-12-03: *"lets make sure reciept reader auto fills as much as
   * possible date tine store iteams and finacals credt or charge"*.
   *
   * All optional, because a receipt may be a faded thermal till roll and a
   * reader that invents a subtotal to fill a field is worse than one that
   * leaves it blank. Every one of these is also editable before saving — the
   * reading suggests, the person decides.
   *
   * NO CARD NUMBERS, not even the last four. A receipt usually prints them and
   * there is no question this screen needs to answer that requires them; the
   * one thing anybody asks later is whether it went on a card or on the
   * account, and `paymentMethod` already says that.
   */
  /** As printed on the receipt, 24h, e.g. "14:35". */
  time?: string;
  /** The branch, where a chain prints one — "Store #417", "Dartmouth". */
  storeNumber?: string;
  /** Before tax, as printed. */
  subtotal?: number;
  /** The tax line, as printed. */
  tax?: number;
  /** The line items read off it, in order. */
  lineItems?: Array<{ name: string; quantity?: number; price?: number }>;
}

export interface MaterialUsage {
  id: string;
  jobId: string;
  date: string;
  materialId: string;
  materialName: string;
  vendor: string;
  vendorId?: string;
  quantity: number;
  unit: string;
  unitCost: number;
  totalCost: number;
  category: string;
  usedBy: string;
  notes?: string;
}

export interface VendorTransaction {
  id: string;
  jobId: string;
  vendorId: string;
  vendorName: string;
  date: string;
  type: 'purchase' | 'material' | 'service';
  amount: number;
  description: string;
  invoiceNumber?: string;
  paymentStatus: 'pending' | 'paid' | 'overdue';
  paidDate?: string;
}

export interface JobFinancialSummary {
  jobId: string;
  jobNumber: string;
  jobName: string;
  customer: string;
  status: 'active' | 'completed' | 'on-hold' | 'cancelled';
  startDate: string;
  estimatedCompletionDate?: string;
  actualCompletionDate?: string;
  
  // Budget
  budgetedAmount: number;
  contractAmount: number;
  
  // Labor
  totalLaborHours: number;
  totalLaborCost: number;
  budgetedLaborCost: number;
  
  // Materials
  totalMaterialCost: number;
  budgetedMaterialCost: number;
  
  // Purchases
  totalPurchases: number;
  budgetedPurchases: number;
  
  // Vendors
  vendorTransactions: VendorTransaction[];
  totalVendorCosts: number;
  
  // Totals
  totalCosts: number;
  profitMargin: number;
  profitAmount: number;
  percentComplete: number;
  
  // Tracking
  lastUpdated: string;
  updatedBy: string;
}

export interface JobFolder {
  id: string;
  jobId: string;
  name: string;
  description?: string;
  documents: JobDocument[];
  createdAt: string;
  createdBy: string;
}

export interface JobDocument {
  id: string;
  folderId: string;
  type: 'receipt' | 'invoice' | 'timesheet' | 'report' | 'photo' | 'contract' | 'other';
  name: string;
  url?: string;
  uploadedAt: string;
  uploadedBy: string;
  size?: number;
}

export interface ActivityLog {
  id: string;
  jobId: string;
  timestamp: string;
  user: string;
  action: string;
  category: 'labor' | 'purchase' | 'material' | 'vendor' | 'budget' | 'status';
  description: string;
  amount?: number;
  metadata?: any;
}

class JobFinancialService {
  private storageKey = 'job_financials';
  private logsKey = 'job_activity_logs';
  private foldersKey = 'job_folders';

  // Write-through: update the synchronous in-memory cache and mirror to server.
  private write(key: string, value: any): void {
    try {
      cache.set(key, value);
    } catch (err) {
      console.error(`[jobFinancialService] cache write failed for ${key}:`, err);
    }
    // Fire-and-forget server persistence so the sync API is not blocked.
    // The header is resolved in a `then` rather than awaited, because this
    // caller is deliberately synchronous and must stay that way.
    jobFinAuthHeaders()
      .then((headers) => fetch(`${SERVER}/job-financials/kv`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ key, value }),
      }))
      .catch((err) =>
        console.error(`[jobFinancialService] server sync failed for ${key}:`, err),
      );
  }

  // Pull the full server snapshot into the in-memory cache. Call on app load
  // before reading so the sync getters return server-backed data.
  async hydrateFromServer(): Promise<void> {
    try {
      const res = await fetch(`${SERVER}/job-financials/snapshot`, {
        headers: await jobFinAuthHeaders(),
      });
      const json = await res.json();
      if (!json.success || !Array.isArray(json.entries)) {
        if (json.error) console.error('[jobFinancialService] hydrate failed:', json.error);
        return;
      }
      for (const entry of json.entries) {
        if (entry && typeof entry.key === 'string') {
          try {
            cache.set(entry.key, entry.value);
          } catch (err) {
            console.error(`[jobFinancialService] cache write failed for ${entry.key}:`, err);
          }
        }
      }
    } catch (err) {
      console.error('[jobFinancialService] Error hydrating from server:', err);
    }
  }

  // Get all job financials
  getAllJobs(): JobFinancialSummary[] {
    const data = cacheGet<JobFinancialSummary[] | null>(this.storageKey, null);
    /*
     * NO JOBS IS NO JOBS.
     *
     * This fell back to getDefaultJobs(), which returned two invented jobs —
     * ABC Corp Office Renovation and Downtown Restaurant HVAC Install —
     * with seeded hours and purchases against the first. The pages stopped
     * seeding on their own some time ago and said so in their comments, but
     * the service kept handing the same fiction back whenever storage was
     * empty, and the write-through mirrored it to the server as though
     * somebody had entered it. Deleted from production 2026-12-02.
     *
     * An empty tracker reads as empty now, which is the truth until somebody
     * logs an hour against a real job.
     */
    return data || [];
  }

  // Get single job
  getJob(jobId: string): JobFinancialSummary | null {
    const jobs = this.getAllJobs();
    return jobs.find(j => j.jobId === jobId) || null;
  }

  // Create new job tracking
  createJob(job: Partial<JobFinancialSummary>): JobFinancialSummary {
    const jobs = this.getAllJobs();
    const newJob: JobFinancialSummary = {
      jobId: job.jobId || `job_${Date.now()}`,
      jobNumber: job.jobNumber || `JOB-${Date.now()}`,
      jobName: job.jobName || '',
      customer: job.customer || '',
      status: 'active',
      startDate: new Date().toISOString(),
      budgetedAmount: job.budgetedAmount || 0,
      contractAmount: job.contractAmount || 0,
      totalLaborHours: 0,
      totalLaborCost: 0,
      budgetedLaborCost: job.budgetedLaborCost || 0,
      totalMaterialCost: 0,
      budgetedMaterialCost: job.budgetedMaterialCost || 0,
      totalPurchases: 0,
      budgetedPurchases: job.budgetedPurchases || 0,
      vendorTransactions: [],
      totalVendorCosts: 0,
      totalCosts: 0,
      profitMargin: 0,
      profitAmount: 0,
      percentComplete: 0,
      lastUpdated: new Date().toISOString(),
      updatedBy: 'Current User'
    };
    
    jobs.push(newJob);
    this.saveJobs(jobs);
    this.logActivity(newJob.jobId, 'Job created', 'status', `Job ${newJob.jobNumber} created`);
    
    return newJob;
  }

  // Update job
  updateJob(jobId: string, updates: Partial<JobFinancialSummary>): void {
    const jobs = this.getAllJobs();
    const index = jobs.findIndex(j => j.jobId === jobId);
    if (index !== -1) {
      jobs[index] = {
        ...jobs[index],
        ...updates,
        lastUpdated: new Date().toISOString()
      };
      this.saveJobs(jobs);
    }
  }

  // Time entries
  addTimeEntry(entry: Omit<TimeEntry, 'id'>): void {
    const timeEntry: TimeEntry = {
      ...entry,
      id: `time_${Date.now()}_${Math.random()}`
    };
    
    const entries = this.getTimeEntries(entry.jobId);
    entries.push(timeEntry);
    this.write(`time_entries_${entry.jobId}`, entries);
    
    // Update job totals
    this.recalculateJobFinancials(entry.jobId);
    this.logActivity(
      entry.jobId,
      'Time entry added',
      'labor',
      `${entry.hours} hours by ${entry.employeeName}`,
      entry.total
    );
  }

  getTimeEntries(jobId: string): TimeEntry[] {
    return cacheGet(`time_entries_${jobId}`, []);
  }

  /**
   * ADJUSTING AN ENTRY, which could not be done at all.
   *
   * Eric, 2026-12-02: *"ajust time"*. The service could only ever ADD — there
   * was no update and no delete for anything — so a mistyped 8 that should
   * have been 0.8 was permanent, and the job's cost carried it for ever.
   *
   * The total is recomputed here rather than trusted from the caller: hours
   * and rate are what somebody edits, and a total that disagreed with them
   * would be a third number nobody could explain.
   */
  updateTimeEntry(jobId: string, id: string, patch: Partial<TimeEntry>): void {
    const entries = this.getTimeEntries(jobId);
    const i = entries.findIndex((e) => e.id === id);
    if (i < 0) return;
    const next = { ...entries[i], ...patch, id, jobId };
    next.total = Math.round((Number(next.hours) || 0) * (Number(next.rate) || 0) * 100) / 100;
    entries[i] = next;
    this.write(`time_entries_${jobId}`, entries);
    this.recalculateJobFinancials(jobId);
    this.logActivity(jobId, 'Time entry adjusted', 'labor',
      `${next.hours} hours by ${next.employeeName}`, next.total);
  }

  deleteTimeEntry(jobId: string, id: string): void {
    const entries = this.getTimeEntries(jobId);
    const gone = entries.find((e) => e.id === id);
    if (!gone) return;
    this.write(`time_entries_${jobId}`, entries.filter((e) => e.id !== id));
    this.recalculateJobFinancials(jobId);
    this.logActivity(jobId, 'Time entry removed', 'labor',
      `${gone.hours} hours by ${gone.employeeName}`, gone.total);
  }

  /**
   * CORRECT A RECEIPT THAT IS ALREADY RECORDED.
   *
   * Eric, 2026-12-09: receipt 11780 on Michael's job went in as a purchase and
   * is a credit. Before this the only control on a recorded receipt was the
   * bin — and deleting a supplier's receipt to re-type it loses the photograph,
   * the invoice number, the reading and who paid, and leaves an activity log
   * saying a cost was removed when it was corrected.
   *
   * A receipt is a RECORD rather than an agreement, so it stays correctable —
   * the same rule as a time entry two methods above, which has always had
   * `updateTimeEntry`. Totals are recalculated here, so flipping a purchase to
   * a credit moves the job's figures in the same write.
   */
  updatePurchase(jobId: string, id: string, patch: Partial<PurchaseEntry>): void {
    const purchases = this.getPurchases(jobId);
    const i = purchases.findIndex((p) => p.id === id);
    if (i < 0) return;
    const was = purchases[i];
    /* The id and the job are not patchable: a receipt that could move job
       would leave the old job's total wrong, because only this one is
       recalculated. */
    const next: PurchaseEntry = { ...was, ...patch, id, jobId };
    /* A credit is stored POSITIVE with a direction — never as a negative
       number. `creditKind` holds the argument; this is the gate that keeps a
       typed minus from becoming the thing that carries the meaning. */
    next.totalCost = Math.round(Math.abs(Number(next.totalCost) || 0) * 100) / 100;
    next.quantity = Number(next.quantity) || 1;
    next.unitCost = next.quantity === 1
      ? next.totalCost
      : Math.round((next.totalCost / next.quantity) * 100) / 100;
    purchases[i] = next;
    this.write(`purchases_${jobId}`, purchases);
    this.recalculateJobFinancials(jobId);
    this.logActivity(
      jobId,
      next.kind === 'credit' && was.kind !== 'credit' ? 'Receipt corrected to a credit' : 'Receipt corrected',
      'material',
      `${next.vendor} — ${next.description}`,
      next.totalCost,
    );
  }

  deletePurchase(jobId: string, id: string): void {
    const purchases = this.getPurchases(jobId);
    const gone = purchases.find((p) => p.id === id);
    if (!gone) return;
    this.write(`purchases_${jobId}`, purchases.filter((p) => p.id !== id));
    this.recalculateJobFinancials(jobId);
    this.logActivity(jobId, 'Receipt removed', 'material', gone.description, gone.totalCost);
  }

  /**
   * NOTES — what happened on the job, in somebody's own words.
   *
   * Deliberately NOT the activity log. That is written by the system and reads
   * as an audit trail; a note is a person saying "the slab was wet so we moved
   * the pour to Thursday", and burying one in the other loses it.
   *
   * A note may carry a photo URL, uploaded through `/images/upload` the same
   * way a receipt is, because most of what a crew wants to record from a site
   * is a picture with a sentence attached.
   */
  getNotes(jobId: string): JobNote[] {
    return cacheGet(`notes_${jobId}`, []);
  }

  addNote(jobId: string, note: Omit<JobNote, 'id' | 'at'>): void {
    const notes = this.getNotes(jobId);
    notes.unshift({ ...note, id: `note_${Date.now()}_${Math.random()}`, at: new Date().toISOString() });
    this.write(`notes_${jobId}`, notes);
    this.logActivity(jobId, 'Note added', 'status', note.text.slice(0, 120));
  }

  deleteNote(jobId: string, id: string): void {
    const notes = this.getNotes(jobId);
    if (!notes.some((n) => n.id === id)) return;
    this.write(`notes_${jobId}`, notes.filter((n) => n.id !== id));
  }

  // Purchase entries
  addPurchase(entry: Omit<PurchaseEntry, 'id'>): void {
    const purchase: PurchaseEntry = {
      ...entry,
      id: `purchase_${Date.now()}_${Math.random()}`
    };
    
    const purchases = this.getPurchases(entry.jobId);
    purchases.push(purchase);
    this.write(`purchases_${entry.jobId}`, purchases);
    
    // Update job totals
    this.recalculateJobFinancials(entry.jobId);
    this.logActivity(
      entry.jobId,
      'Purchase recorded',
      'purchase',
      `${entry.description} from ${entry.vendor}`,
      entry.totalCost
    );
  }

  getPurchases(jobId: string): PurchaseEntry[] {
    return cacheGet(`purchases_${jobId}`, []);
  }

  // Material usage
  addMaterial(entry: Omit<MaterialUsage, 'id'>): void {
    const material: MaterialUsage = {
      ...entry,
      id: `material_${Date.now()}_${Math.random()}`
    };
    
    const materials = this.getMaterials(entry.jobId);
    materials.push(material);
    this.write(`materials_${entry.jobId}`, materials);
    
    // Update job totals
    this.recalculateJobFinancials(entry.jobId);
    this.logActivity(
      entry.jobId,
      'Material used',
      'material',
      `${entry.quantity} ${entry.unit} of ${entry.materialName}`,
      entry.totalCost
    );
  }

  getMaterials(jobId: string): MaterialUsage[] {
    return cacheGet(`materials_${jobId}`, []);
  }

  // Vendor transactions
  addVendorTransaction(transaction: Omit<VendorTransaction, 'id'>): void {
    const job = this.getJob(transaction.jobId);
    if (!job) return;
    
    const newTransaction: VendorTransaction = {
      ...transaction,
      id: `vendor_${Date.now()}_${Math.random()}`
    };
    
    job.vendorTransactions.push(newTransaction);
    this.updateJob(transaction.jobId, { vendorTransactions: job.vendorTransactions });
    this.recalculateJobFinancials(transaction.jobId);
  }

  getVendorTransactions(jobId: string): VendorTransaction[] {
    const job = this.getJob(jobId);
    return job?.vendorTransactions || [];
  }

  // Recalculate financials
  recalculateJobFinancials(jobId: string): void {
    const job = this.getJob(jobId);
    if (!job) return;
    
    const timeEntries = this.getTimeEntries(jobId);
    const purchases = this.getPurchases(jobId);
    const materials = this.getMaterials(jobId);
    
    // Labor totals
    const totalLaborHours = timeEntries.reduce((sum, e) => sum + e.hours, 0);
    const totalLaborCost = timeEntries.reduce((sum, e) => sum + e.total, 0);
    
    // Material totals
    const totalMaterialCost = materials.reduce((sum, m) => sum + m.totalCost, 0);
    
    /*
     * Purchase totals — AND CREDITS COME OFF, which this did not do.
     *
     * Eric, 2026-12-09: *"the reciept 11780 in micheals job is a credit we
     * need a way to make sure this is added correctly"*. The screens had
     * learned about credits the day before — `JobDetail` nets them with
     * `splitByKind`, the invoice has always counted a credit line against its
     * subtotal — but this function, which is what writes `totalCosts` and
     * therefore the profit on every job, still only ever added. A $500
     * supplier refund made the job look $1,000 worse than before it arrived:
     * $500 not taken off, and $500 put on.
     *
     * `signedAmount` reads `kind` and leaves a row without one as a purchase,
     * so every cost already recorded means exactly what it did yesterday.
     */
    const totalPurchases = Math.round(
      purchases.reduce((sum, p) => sum + signedAmount(p as any), 0) * 100,
    ) / 100;
    
    // Vendor totals
    const totalVendorCosts = job.vendorTransactions.reduce((sum, v) => sum + v.amount, 0);
    
    // Total costs
    const totalCosts = totalLaborCost + totalMaterialCost + totalPurchases;
    
    // Profit calculations
    const profitAmount = job.contractAmount - totalCosts;
    const profitMargin = job.contractAmount > 0 ? (profitAmount / job.contractAmount) * 100 : 0;
    
    this.updateJob(jobId, {
      totalLaborHours,
      totalLaborCost,
      totalMaterialCost,
      totalPurchases,
      totalVendorCosts,
      totalCosts,
      profitAmount,
      profitMargin
    });
  }

  // Activity logs
  logActivity(
    jobId: string,
    action: string,
    category: ActivityLog['category'],
    description: string,
    amount?: number,
    metadata?: any
  ): void {
    const logs = this.getActivityLogs(jobId);
    const log: ActivityLog = {
      id: `log_${Date.now()}_${Math.random()}`,
      jobId,
      timestamp: new Date().toISOString(),
      user: 'Current User',
      action,
      category,
      description,
      amount,
      metadata
    };
    
    logs.unshift(log); // Add to beginning
    this.write(`${this.logsKey}_${jobId}`, logs);
  }

  getActivityLogs(jobId: string): ActivityLog[] {
    return cacheGet(`${this.logsKey}_${jobId}`, []);
  }

  // Folders
  createFolder(jobId: string, name: string, description?: string): JobFolder {
    const folders = this.getFolders(jobId);
    const folder: JobFolder = {
      id: `folder_${Date.now()}`,
      jobId,
      name,
      description,
      documents: [],
      createdAt: new Date().toISOString(),
      createdBy: 'Current User'
    };
    
    folders.push(folder);
    this.write(`${this.foldersKey}_${jobId}`, folders);
    
    return folder;
  }

  getFolders(jobId: string): JobFolder[] {
    const data = cacheGet<JobFolder[] | null>(`${this.foldersKey}_${jobId}`, null);
    if (data) return data;
    
    // Create default folders
    const defaultFolders: JobFolder[] = [
      {
        id: 'folder_receipts',
        jobId,
        name: 'Receipts',
        description: 'Purchase receipts and expense documentation',
        documents: [],
        createdAt: new Date().toISOString(),
        createdBy: 'System'
      },
      {
        id: 'folder_timesheets',
        jobId,
        name: 'Timesheets',
        description: 'Employee time tracking records',
        documents: [],
        createdAt: new Date().toISOString(),
        createdBy: 'System'
      },
      {
        id: 'folder_invoices',
        jobId,
        name: 'Invoices',
        description: 'Vendor and supplier invoices',
        documents: [],
        createdAt: new Date().toISOString(),
        createdBy: 'System'
      },
      {
        id: 'folder_reports',
        jobId,
        name: 'Reports',
        description: 'Financial and progress reports',
        documents: [],
        createdAt: new Date().toISOString(),
        createdBy: 'System'
      }
    ];
    
    this.write(`${this.foldersKey}_${jobId}`, defaultFolders);
    return defaultFolders;
  }

  addDocument(jobId: string, folderId: string, document: Omit<JobDocument, 'id'>): void {
    const folders = this.getFolders(jobId);
    const folder = folders.find(f => f.id === folderId);
    
    if (folder) {
      const doc: JobDocument = {
        ...document,
        id: `doc_${Date.now()}_${Math.random()}`
      };
      folder.documents.push(doc);
      this.write(`${this.foldersKey}_${jobId}`, folders);
    }
  }

  // Reports data
  getJobReport(jobId: string): any {
    const job = this.getJob(jobId);
    if (!job) return null;
    
    return {
      summary: job,
      timeEntries: this.getTimeEntries(jobId),
      purchases: this.getPurchases(jobId),
      materials: this.getMaterials(jobId),
      vendorTransactions: this.getVendorTransactions(jobId),
      activityLog: this.getActivityLogs(jobId),
      folders: this.getFolders(jobId)
    };
  }

  // Helper methods
  private saveJobs(jobs: JobFinancialSummary[]): void {
    this.write(this.storageKey, jobs);
  }


}

export const jobFinancialService = new JobFinancialService();
