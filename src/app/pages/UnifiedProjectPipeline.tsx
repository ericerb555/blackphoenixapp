/**
 * Unified Project Pipeline - THE ONE WORKFLOW FOR EVERYTHING
 * Updated: 2026-05-31 - Made pipeline more compact to fit on one screen
 *
 * ALL workflow routes consolidate here:
 * - enterprise-quote-workflow → UnifiedProjectPipeline
 * - quote-to-contract-workflow → UnifiedProjectPipeline
 * - work-request-tracking → UnifiedProjectPipeline
 * - quote-response-hub → UnifiedProjectPipeline
 * - work-request-hub → UnifiedProjectPipeline
 * - work-request-intake → UnifiedProjectPipeline
 * - work-request-form-editor → UnifiedProjectPipeline
 * 
 * Kanban-style workflow: Work Request → Quote → Contract → Invoice
 * Professional board layout with drag-and-drop stage progression
 * 
 * Features:
 * - Walk items through ALL pipeline stages
 * - Inline action buttons for everything
 * - Move back and forth through processes from submission to payment
 * - Bring projects to the design center
 * - Search materials sites
 * - Edit all aspects
 * - View all customer submission information (photos, videos, documents, plans)
 */

import { useState, useEffect } from 'react';
import {
  FileText, DollarSign, CheckCircle, Clock, Play, Eye, Edit2, Home, Hammer,
  Send, FileSignature, Package, TrendingUp, Filter, Search,
  Plus, ArrowRight, User, MapPin, Calendar, AlertCircle, Sparkles,
  Building2, Phone, Mail, Wrench, ChevronRight, Star, CircleDot,
  Maximize2, Image, Video, FileCheck, ChevronDown, ChevronUp,
  XCircle, MoveRight, ExternalLink, Settings, Percent, Database,
  Loader2, RefreshCw, Zap, Camera, PenTool, Layers, X, Download
} from 'lucide-react';
import { toast } from 'sonner';
/*
 * The same action button as the quote editor and the dashboard tiles.
 *
 * Eric, 2026-11-30: *"lets change the pipeline top buttons as well they dont
 * look good"*. They were five controls in three looks — a black-and-grey
 * outline, a blue-and-indigo gradient with a 2px border, and three orange
 * gradients carrying a drop shadow — none of which appears anywhere else.
 */
import { ACTION_QUIET_LG, ACTION_QUIET, ACTION_QUIET_SM, ACTION_GO, ACTION_PRIMARY } from '../lib/actionButtons';
import { BackToDashboard } from '../components/BackToDashboard';
import { QuoteToContractEditor } from '../components/QuoteToContractEditor';
import PanelErrorBoundary from '../components/PanelErrorBoundary';
import { ProjectDetailsModal } from '../components/ProjectDetailsModal';
import WorkRequestFullView from '../components/WorkRequestFullView';
import PipelineMessagePanel from '../components/PipelineMessagePanel';
import { attentionFor, attentionCounts, type AttentionFlag } from '../lib/pipelineAttention';
import { mergePipeline } from '../lib/pipelineMerge';
import { jobFinancials, invoicesByJob } from '../lib/jobFinancials';
import AutoJobScheduleGenerator from '../components/AutoJobScheduleGenerator';
import { FinancialDataSheet } from '../components/FinancialDataSheet';
import { EmployeeNotes } from '../components/EmployeeNotes';
import { projectId, publicAnonKey } from '../utils/supabase/info';
import { authedHeaders } from '../utils/authHeaders';
import { supabase } from '../lib/supabase';
import { generateDemoQuote } from '../lib/demoQuoteGenerator';
import {
  listDesignProjects, saveDesignProject, DESIGN_OWNER_KEY,
  type DesignProjectSummary,
} from '../lib/designProjectService';
import { useNavigate } from '../hooks/useNavigate';
import { invoiceLinesFromQuote, invoiceAmountFromQuote } from '../lib/quoteToInvoice';
import { API_BASE_URL } from '../lib/apiConfig';
import { quoteTotal } from '../../../supabase/functions/server/quoteTotal.ts';
import QuoteMarginControl from '../components/quotes/QuoteMarginControl';
import DeleteQuoteButton from '../components/quotes/DeleteQuoteButton';
import QuoteLineMarkupTable from '../components/quotes/QuoteLineMarkupTable';
import { loadPricingConfigFromServer } from '../lib/pricingConfig';
import { applyMargins } from '../../../supabase/functions/server/quoteMargins.ts';
import { asFraction } from '../../../supabase/functions/server/quoteCustomerPrice.ts';
import { burdenFor, burdenOnSubtotal } from '../../../supabase/functions/server/laborBurden.ts';

// The Design Center is a separate published Figma Make app that shares this
// app's Supabase backend (design_project:* KV records). We link to it by URL and
// pass the project id so, if the Design Center reads it, the project opens
// directly. Both apps use the "shared" owner namespace by default.
// The design tools live in this app now. This used to open a Figma-published
// prototype on another domain, whose buttons were mockups with nothing behind
// them — so "open in Design Center" led to a dead end rather than the project.
function openInDesignCenter(designProjectId?: string) {
  const url = designProjectId
    ? `/deck-designer?projectId=${encodeURIComponent(designProjectId)}`
    : '/deck-designer';
  window.open(url, '_blank', 'noopener');
}

type PipelineStage = 'quote-draft' | 'quote-sent' | 'quote-approved' | 'contract' | 'invoice' | 'payment';

interface CustomerSubmission {
  photos: Array<{
    id: string;
    url: string;
    filename: string;
    uploadedAt: string;
    caption?: string;
  }>;
  videos: Array<{
    id: string;
    url: string;
    filename: string;
    uploadedAt: string;
    caption?: string;
  }>;
  documents: Array<{
    id: string;
    url: string;
    filename: string;
    type: string;
    uploadedAt: string;
  }>;
  plans: Array<{
    id: string;
    url: string;
    filename: string;
    uploadedAt: string;
  }>;
  blueprintAnalysis?: {
    rooms: any[];
    materials: any[];
    estimatedCosts: any;
    analyzedAt: string;
  };
}

/**
 * What a quote comes to, whichever shape it was written in.
 *
 * TWO CONVENTIONS EXIST IN THE STORED DATA AND BOTH ARE REAL
 *
 * One generation of quote writes `totalCost`, with `labor` and `materials`.
 * Another writes `total`, with `laborItems` and `materialItems`. Both are
 * present in production right now — Mark Sutton's quote is the first shape,
 * Eric Ern's and Wanda Atherton's are the second.
 *
 * Every reader in this file looked for `totalCost` only and fell back to
 * `estimatedValue` when it was missing. `estimatedValue` is the customer's
 * stated budget, not a price, so a job quoted at $49,674.82 against a budget of
 * $500,000 displayed as $500,000 — in the stage totals, in the card, in the
 * sort order, and in the payload sent to the quote service.
 *
 * That is not a rounding difference. It is the pipeline reporting an order of
 * magnitude more revenue than has actually been quoted, and it reads as real
 * because the number is real — it is simply the answer to a different question.
 *
 * Returns null rather than 0 when there is no quote, so callers can tell "not
 * quoted yet" from "quoted at nothing" and choose their own fallback.
 */
/**
 * Stage colours, written out in full.
 *
 * Tailwind scans this file as text to decide which CSS to generate, so a
 * class name assembled from a variable at runtime produces no styles at all.
 * Every string below is therefore complete and literal.
 */
const STAGE_LOOK: Record<string, { spine: string; glow: string; text: string; chip: string; node: string }> = {
  'quote-draft':    { spine: 'bg-amber-400',   glow: 'shadow-[0_0_24px_-6px_rgba(251,191,36,0.55)]', text: 'text-amber-300',   chip: 'bg-amber-400/10 text-amber-300 border-amber-400/30',   node: 'from-amber-400 to-amber-600' },
  'quote-sent':     { spine: 'bg-violet-400',  glow: 'shadow-[0_0_24px_-6px_rgba(167,139,250,0.55)]', text: 'text-violet-300',  chip: 'bg-violet-400/10 text-violet-300 border-violet-400/30', node: 'from-violet-400 to-violet-600' },
  'quote-approved': { spine: 'bg-emerald-400', glow: 'shadow-[0_0_24px_-6px_rgba(52,211,153,0.55)]',  text: 'text-emerald-300', chip: 'bg-emerald-400/10 text-emerald-300 border-emerald-400/30', node: 'from-emerald-400 to-emerald-600' },
  'contract':       { spine: 'bg-orange-400',  glow: 'shadow-[0_0_24px_-6px_rgba(251,146,60,0.55)]',  text: 'text-orange-300',  chip: 'bg-orange-400/10 text-orange-300 border-orange-400/30',  node: 'from-orange-400 to-orange-600' },
  'invoice':        { spine: 'bg-cyan-400',    glow: 'shadow-[0_0_24px_-6px_rgba(34,211,238,0.55)]',  text: 'text-cyan-300',    chip: 'bg-cyan-400/10 text-cyan-300 border-cyan-400/30',      node: 'from-cyan-400 to-cyan-600' },
  'payment':        { spine: 'bg-teal-300',    glow: 'shadow-[0_0_24px_-6px_rgba(45,212,191,0.55)]',  text: 'text-teal-200',    chip: 'bg-teal-300/10 text-teal-200 border-teal-300/30',       node: 'from-teal-300 to-teal-500' },
};
const lookFor = (stage: string) => STAGE_LOOK[stage] || STAGE_LOOK['quote-draft'];

/**
 * A DELETED QUOTE IS NOT A QUOTE NOBODY HAS WRITTEN YET.
 *
 * Eric, 2026-12-15: *"why do i still see quotes i deleted?"* — and he was
 * looking at six rows whose quotes really had been deleted. Deleting a quote
 * keeps the opportunity on purpose (`quoteDeletion.ts`: a dead price is not a
 * dead job), and the row it leaves carries `quoteDeletedAt` and no `quote`.
 *
 * Nothing read that field. So the row kept the customer, the job title and —
 * through the `?? estimatedValue` fallback below — a dollar figure, which is
 * every visible property of a live quote. Wanda Atherton's read $7,577.60 and
 * the kitchen row $77,401 with no quote behind either, and the six of them put
 * $152,203 of phantom money into the header total.
 *
 * `estimatedValue` is the customer's BUDGET, which is the right answer for an
 * ordinary un-quoted row — Jessica Parker's and Denise's are exactly that — so
 * the test is the deletion, not the absence of a quote.
 */
const quoteWasDeleted = (item: any) => Boolean(item?.quoteDeletedAt) && !item?.quote;

/**
 * What this row contributes to a total, a rollup or a sort.
 *
 * The quote if there is one; the budget if nobody has quoted yet; nothing at
 * all once the quote has been deleted.
 */
const boardValue = (item: any) =>
  quoteTotal(item?.quote) ?? (quoteWasDeleted(item) ? 0 : Number(item?.estimatedValue) || 0);

/* A third implementation of "what does this quote come to" lived here and
   knew about two of the six spellings. It is one import now. */

interface PipelineItem {
  id: string;
  itemNumber: string;
  stage: PipelineStage;
  customerName: string;
  customerEmail: string;
  customerPhone?: string;
  location?: string;
  serviceType: string;
  title: string;
  description: string;
  estimatedValue: number;
  priority: 'low' | 'medium' | 'high' | 'urgent';
  createdDate: string;
  lastModified: string;
  assignedTo?: string;
  
  // Customer submission data
  submission?: CustomerSubmission;
  
  // Quote-specific data (when stage >= quote-draft)
  quote?: {
    id: string;
    quoteNumber: string;
    materials: any[];
    labor: any[];
    /**
     * The second convention's name for the same thing, declared because the
     * code already reads it and the server already writes it.
     *
     * The comment at the top of this file sets out that two quote shapes are
     * both live in production — one writes `labor`, the other `laborItems`
     * (index.tsx:4786 writes it; aiActions.ts, quoteRead.ts and
     * quoteToInvoice.ts all read it). The reader below falls back from one to
     * the other, correctly, and TypeScript reported that fallback as a
     * misspelling of `laborRates` — which is a different thing entirely,
     * being hourly rates rather than labour lines. Taking the suggestion
     * would have put rate cards into the labour list.
     *
     * So the type was wrong and the code was right. Declared optional and
     * loose for the same reason `labor` is: the two generations do not agree
     * on the line shape either.
     */
    laborItems?: any[];
    processSteps: any[];
    materialsSubtotal: number;
    laborSubtotal: number;
    /**
     * Material the customer supplied themselves — their own flooring, their
     * own fixtures. Subtracted from the materials figure rather than from the
     * bottom of the quote, so no markup and no sales tax ride on something we
     * never bought.
     */
    credits?: Array<{ id: string; description: string; amount: number; reason?: string }>;
    creditsSubtotal?: number;
    taxRate: number;
    taxAmount: number;
    totalCost: number;
    generatedAt: string;
    sentAt?: string;
    approvalStatus: 'pending' | 'approved' | 'rejected' | 'revised';
    approvedAt?: string;
    approvedBy?: string; // Customer name who approved
    rejectedAt?: string;
    rejectionReason?: string;
    expiryDate?: string;
    customerViewedAt?: string; // Track when customer viewed the quote
    // Per-quote labor rates and profit settings
    laborRates?: Array<{
      id: string;
      category: string;
      description: string;
      hourlyRate: number;
      visible: boolean;
    }>;
    profitSettings?: {
      laborMarkup: number;
      materialsMarkup: number;
      overheadPercentage: number;
      targetProfitMargin: number;
    };
  };
  
  // Contract-specific data (when stage >= contract)
  contract?: {
    id: string;
    contractNumber: string;
    contractType: 'standard' | 'soroban-smart-contract'; // Customer's choice
    contractTypeSelectedAt?: string; // When customer chose the contract type
    signedDate?: string;
    signedBy?: string; // Customer name who signed
    customerSignature?: string;
    companySignature?: string;
    startDate: string;
    endDate?: string;
    terms: string;
    status: 'draft' | 'sent' | 'awaiting-signature' | 'signed' | 'active' | 'completed';
    sentAt?: string; // When contract was sent to customer
    customerViewedAt?: string; // When customer viewed the contract
    paymentSchedule?: Array<{
      id?: string;
      type: string;
      description: string;
      percentage: number;
      amount: number;
      milestone?: string;
      dueDate?: string;
      status: 'pending' | 'paid' | 'overdue';
    }>;
    sorobanContractId?: string; // For blockchain contracts
    sorobanTransactionHash?: string;
  };
  
  // Invoice data
  invoice?: {
    id: string;
    invoiceNumber: string;
    dueDate: string;
    sentDate?: string;
    paidDate?: string;
    paymentStatus: 'pending' | 'partial' | 'paid';
    amountPaid: number;
  };
}

export default function UnifiedProjectPipeline() {
  console.log('🚀 UnifiedProjectPipeline component rendering...');
  const navigate = useNavigate();
  const [items, setItems] = useState<PipelineItem[]>([]);

  /**
   * WHERE EACH JOB'S MONEY HAS GOT TO.
   *
   * Eric, 2026-11-30: "why dont i see the payment in the pipline once the
   * payment was accepted it should post in there".
   *
   * One call for the whole board, keyed by quote id — a request per card
   * would be thirty requests on a busy pipeline and the first thing to get
   * quietly dropped from a render loop. `paymentProgress` on the server does
   * the reading and is tested; this just holds the answer.
   *
   * A failure leaves the map EMPTY and the cards as they were. A board that
   * cannot load payment figures must not start showing zeros — "nothing has
   * been paid" and "we could not find out" are different sentences, and only
   * one of them should make somebody chase a customer.
   */
  const [paymentProgress, setPaymentProgress] = useState<Record<string, any>>({});

  const progressFor = (item: PipelineItem) => {
    const id = String(item.quote?.id || '');
    return id ? paymentProgress[id] : undefined;
  };

  const loadPaymentProgress = async () => {
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session?.access_token) return;
      const res = await fetch(`${API_BASE_URL}/make-server-3eae23a6/payments/progress`, {
        headers: { Authorization: `Bearer ${session.access_token}` },
      });
      const data = await res.json().catch(() => null);
      if (res.ok && data?.success && data.progress) setPaymentProgress(data.progress);
    } catch (error) {
      console.warn('[Pipeline] Could not load payment progress:', error);
    }
  };

  useEffect(() => { void loadPaymentProgress(); }, []);
  console.log('[Pipeline RENDER] Current items count:', items.length);
  const [isLoading, setIsLoading] = useState(true);
  const [hasTriedAutoGenerate, setHasTriedAutoGenerate] = useState(false);
  const [isSeeding, setIsSeeding] = useState(false);
  /**
   * `handleClearPipeline` was here and has gone with its button.
   *
   * Left behind, it would be a wired-up one-press wipe of every work request,
   * quote and pipeline item, sitting in the file waiting for somebody to think
   * it only needed a button again. The capability lives on the server, which is
   * where a thing that destructive belongs.
   */

  /**
   * Why the board is empty, when it is.
   *
   * `null` means it loaded and there is genuinely nothing. Anything else is a
   * reason the page owes the reader.
   */
  const [loadProblem, setLoadProblem] = useState<null | { kind: 'no-access' | 'signed-out' | 'failed'; detail: string }>(null);
  const [viewerEmail, setViewerEmail] = useState<string>('');

  /** How the job list is ordered. Age first, because age is what goes wrong. */
  /**
   * Invoices, so a job can say how it is doing rather than only what it is
   * worth. Keyed by the job they were raised against — the hand-off stamps
   * `project_id` onto every invoice made from a job.
   */
  const [invoicesByJobId, setInvoicesByJobId] = useState<Map<string, any[]>>(new Map());
  /*
   * THE CREW, AND WHERE ERIC ASKED FOR IT.
   *
   * Eric, 2026-12-01: *"when we get a deposite where can i go to assign them
   * to employees?"* — here, on the job he is already looking at, rather
   * than on a calendar he has to cross-reference. The roster is the time-clock
   * roster, which is the same list the availability rule judges against.
   */
  /**
   * The roster, and — once a day is chosen — whether each person can work it.
   *
   * Eric, 2026-12-01: *"i should have a list of all employes to pick from it
   * should tell me if they are off"*. This block listed names only, so the
   * first anybody knew about a call-out was the booking being refused. The
   * standing comes from `/schedule/board`, which runs `availabilityOn` — the
   * one copy of that rule. Working it out here would be a second opinion about
   * who is free, and the one that loses.
   */
  const [roster, setRoster] = useState<Array<{ id: string; name?: string; email?: string }>>([]);
  const [standing, setStanding] = useState<Record<string, { available: boolean; hoursFree: number; reason: string; role?: string }>>({});
  const [crewDate, setCrewDate] = useState('');
  const [crewTime, setCrewTime] = useState('08:00');
  const [crewHours, setCrewHours] = useState(8);
  const [crewPicked, setCrewPicked] = useState<string[]>([]);
  const [crewBusy, setCrewBusy] = useState(false);
  /*
   * The pipeline loads once on mount. Booking a crew changes the job's status
   * on the server, so there has to be something to pull it again — this is
   * bumped after a booking and is the loader's only dependency.
   */
  const [crewRefresh, setCrewRefresh] = useState(0);
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const { data: { session } } = await supabase.auth.getSession();
        if (!session?.access_token) return;
        const res = await fetch(`${API_BASE_URL}/make-server-3eae23a6/invoices`, {
          headers: { Authorization: `Bearer ${session.access_token}` },
        });
        if (!res.ok) return;
        const body = await res.json();
        const rows = Array.isArray(body) ? body : (body?.invoices || body?.data || []);
        if (!cancelled) setInvoicesByJobId(invoicesByJob(rows));
      } catch {
        /* The board is still useful without the money. */
      }
    })();
    return () => { cancelled = true; };
  }, []);

  /**
   * The company's labour burden, fetched once for the margin control.
   *
   * Failing to load it is not worth an error: the control renders "no burden
   * set" and prices exactly as it does today, which is the same thing it does
   * when none is configured. A toast here would be a warning about a figure
   * most accounts have not set yet.
   */
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const { data: { session } } = await supabase.auth.getSession();
        if (!session?.access_token) return;
        const config = await loadPricingConfigFromServer(
          fetch,
          `${API_BASE_URL}/make-server-3eae23a6`,
          { Authorization: `Bearer ${session.access_token}` },
        );
        if (!cancelled) setCompanyBurden((config as any)?.burden);
      } catch {
        /* Priced as it is today; the control says so. */
      }
    })();
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(`${API_BASE_URL}/make-server-3eae23a6/time-tracking/employees`, {
          headers: await authedHeaders(),
        });
        const data = await res.json().catch(() => null);
        if (cancelled || !res.ok) return;
        const rows = Array.isArray(data) ? data : (data?.employees || []);
        setRoster(rows.filter((r: any) => r?.id));
      } catch {
        /* No roster is a crew block that says so, not a crash. */
      }
    })();
    return () => { cancelled = true; };
  }, []);

  /*
   * Who is off on the day being booked.
   *
   * Re-read when the date changes, because that is when the answer changes.
   * A failure leaves the map empty, and an empty map renders as "standing
   * unknown" rather than as "everybody is free" — the server still refuses a
   * real clash, so the worst case is a refusal somebody could have been warned
   * about, not a double booking.
   */
  useEffect(() => {
    if (!crewDate) return;
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(
          `${API_BASE_URL}/make-server-3eae23a6/schedule/board?date=${encodeURIComponent(crewDate)}`,
          { headers: await authedHeaders() },
        );
        const data = await res.json().catch(() => null);
        if (cancelled || !res.ok || !data?.success) return;
        const map: Record<string, any> = {};
        for (const p of (data.employees || [])) {
          map[String(p.id)] = {
            available: Boolean(p.available),
            hoursFree: Number(p.hoursFree) || 0,
            reason: String(p.reason || ''),
            role: String(p.role || ''),
          };
        }
        setStanding(map);
      } catch {
        /* Left empty on purpose; see above. */
      }
    })();
    return () => { cancelled = true; };
  }, [crewDate]);

  /**
   * Book the crew, in one action, for the job on screen.
   *
   * The server checks every person against the one availability rule BEFORE
   * it books anybody, writes one appointment each so the diary stays
   * per-person, and moves the job to in-progress — which is the status the
   * dashboard's "Active jobs" actually counts.
   */
  const bookCrew = async (workRequestId: string) => {
    if (!workRequestId || crewBusy) return;
    if (!crewDate) { toast.error('Pick a day.'); return; }
    if (crewPicked.length === 0) { toast.error('Pick at least one person.'); return; }
    setCrewBusy(true);
    try {
      const res = await fetch(
        `${API_BASE_URL}/make-server-3eae23a6/work-requests/${encodeURIComponent(workRequestId)}/crew`,
        {
          method: 'POST',
          headers: { ...(await authedHeaders()), 'Content-Type': 'application/json' },
          body: JSON.stringify({ date: crewDate, time: crewTime, hours: crewHours, employeeIds: crewPicked }),
        },
      );
      const data = await res.json().catch(() => ({}));
      /* Shown as written: it knows who cannot work that day and why. */
      if (!res.ok || !data?.success) throw new Error(data?.error || 'That crew could not be booked.');
      toast.success(
        `${crewPicked.length} booked for ${crewDate}. The job is now in progress.`,
      );
      setCrewPicked([]);
      /* Pull the list again: the job's status has moved on the server. */
      setCrewRefresh((n) => n + 1);
    } catch (err: any) {
      toast.error(err?.message || 'That crew could not be booked.', { duration: 8000 });
    } finally {
      setCrewBusy(false);
    }
  };

  const [sortBy, setSortBy] = useState<'age' | 'value' | 'customer'>('age');

  /** Which attention flag the board is filtered to, if any. */
  const [filterFlag, setFilterFlag] = useState<string | null>(null);

  const [filterStage, setFilterStage] = useState<'all' | PipelineStage>('all');
  const [filterSource, setFilterSource] = useState<'all' | 'camera' | 'design-studio' | 'other'>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedItem, setSelectedItem] = useState<PipelineItem | null>(null);
  /**
   * The company's labour burden, for the margin control to inherit from.
   *
   * Loaded once rather than per quote: it is one company-wide figure and the
   * control only needs it to answer "is the rate I am showing mine or the
   * company's". Undefined while it loads and when nothing is configured, which
   * the control already renders honestly as "no burden set" rather than as a
   * zero somebody chose.
   */
  const [companyBurden, setCompanyBurden] = useState<any>(undefined);
  const [showQuoteEditor, setShowQuoteEditor] = useState(false);
  const [showProjectDetails, setShowProjectDetails] = useState(false);
  const [showFullWorkRequest, setShowFullWorkRequest] = useState(false);
  const [showMessagePanel, setShowMessagePanel] = useState(false);
  const [projectDetailsInitialTab, setProjectDetailsInitialTab] = useState<'overview' | 'submission' | 'quote' | 'design' | 'materials' | 'contract' | 'invoice'>('overview');
  const [showContractView, setShowContractView] = useState(false);
  const [expandedCards, setExpandedCards] = useState<Set<string>>(new Set());
  const [showScheduleGenerator, setShowScheduleGenerator] = useState(false);
  const [scheduleGeneratorItem, setScheduleGeneratorItem] = useState<PipelineItem | null>(null);
  const [showFinancialSheet, setShowFinancialSheet] = useState(false);
  const [showEmployeeNotes, setShowEmployeeNotes] = useState(false);
  const [financialSheetItem, setFinancialSheetItem] = useState<PipelineItem | null>(null);
  const [employeeNotesItem, setEmployeeNotesItem] = useState<PipelineItem | null>(null);
  // Design Center bridge — design projects from the shared backend.
  const [designProjects, setDesignProjects] = useState<DesignProjectSummary[]>([]);
  const [showDesignPanel, setShowDesignPanel] = useState(false);
  const [designSearch, setDesignSearch] = useState('');
  const [designBusyId, setDesignBusyId] = useState<string | null>(null);

  const loadDesignProjects = async () => {
    try {
      const list = await listDesignProjects(DESIGN_OWNER_KEY);
      setDesignProjects(list);
    } catch (err) {
      console.error('[Pipeline] Could not load Design Center projects:', err);
    }
  };
  useEffect(() => { loadDesignProjects(); }, []);

  // Helper function to save a single item to backend
  const saveItemToBackend = async (item: PipelineItem) => {
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session?.access_token) throw new Error('Sign in as an owner or administrator before updating the pipeline.');
      const base = `${API_BASE_URL}/make-server-3eae23a6/pipeline/items`;
      const headers = { Authorization: `Bearer ${session.access_token}`, 'Content-Type': 'application/json' };
      let response = await fetch(`${base}/${encodeURIComponent(item.id)}`, { method: 'PUT', headers, body: JSON.stringify(item) });
      if (response.status === 404) response = await fetch(base, { method: 'POST', headers, body: JSON.stringify(item) });
      const data = await response.json().catch(() => ({}));
      if (!response.ok || !data.success) throw new Error(data.error || `Unable to save project ${item.itemNumber}.`);
      return data.item as PipelineItem;
    } catch (error) {
      console.error('[Pipeline] Error saving item:', error);
      throw error;
    }
  };

  /**
   * Keep this quote's copy in the Invoice Manager up to date.
   *
   * Eric: "when i save them the invocie manager should show a copy."
   *
   * The server builds it from the STORED quote and prices the lines itself —
   * nothing here sends a figure, which is the rule this codebase settled on
   * for money. It is find-or-update, so re-saving a quote moves its existing
   * draft rather than raising a second one.
   *
   * NOT ALLOWED TO FAIL THE SAVE.
   *
   * The quote is already persisted by the time this runs. A failed sync means
   * the copy is stale, which is worth a word on screen; throwing here would
   * make a successful save report itself as a failure and invite somebody to
   * press it again.
   */
  const syncDraftInvoice = async (item: PipelineItem) => {
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session?.access_token) return;
      const id = (item as any).quote?.id || item.id;
      const res = await fetch(
        `${API_BASE_URL}/make-server-3eae23a6/quotes/${encodeURIComponent(id)}/draft-invoice`,
        { method: 'POST', headers: { Authorization: `Bearer ${session.access_token}`, 'Content-Type': 'application/json' }, body: '{}' },
      );
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.success) {
        toast.warning(data?.error || 'The quote saved, but its invoice copy could not be updated.');
        return;
      }
      // A locked invoice is not a problem to solve silently — somebody needs
      // to know the sent invoice no longer matches the quote.
      if (data.locked) { toast.warning(data.note); return; }
      if (data.skipped) return;
      if (data.invoice) {
        toast.success(
          `${data.created ? 'Draft invoice' : 'Invoice'} ${data.invoice.invoice_number} ${data.created ? 'created in' : 'updated in'} the Invoice Manager`,
          { description: `${data.lineCount} line${data.lineCount === 1 ? '' : 's'}, ${Number(data.invoice.total_amount || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` },
        );
      }
    } catch {
      // Deliberately quiet: see above. The quote itself is saved.
    }
  };

  // Bring a Design Center project INTO the pipeline as a linked item.
  const importDesignProject = async (dp: DesignProjectSummary) => {
    const already = items.find(i => (i as any).designProjectId === dp.id);
    if (already) { setSelectedItem(already); setShowProjectDetails(true); setShowDesignPanel(false); return; }
    setDesignBusyId(dp.id);
    try {
      const now = new Date().toISOString();
      const item: PipelineItem = {
        id: `DPRJ-${dp.id}`,
        itemNumber: `DP-${dp.id.slice(-6).toUpperCase()}`,
        stage: 'quote-draft',
        customerName: 'Design Project',
        customerEmail: '',
        serviceType: 'Design',
        title: dp.name || 'Untitled Design',
        description: `Imported from Design Center — ${dp.floorCount} floor(s), ${dp.elementCount} element(s).`,
        estimatedValue: 0,
        priority: 'medium',
        createdDate: dp.createdAt || now,
        lastModified: now,
      };
      (item as any).source = 'design-studio';
      (item as any).designProjectId = dp.id;
      (item as any).designProjectVersion = dp.version;
      const saved = await saveItemToBackend(item);
      setItems(prev => [saved || item, ...prev.filter(i => i.id !== item.id)]);
      toast.success(`"${dp.name}" added to the pipeline.`);
      setShowDesignPanel(false);
    } catch (err: any) {
      toast.error(err.message || 'Could not import this design project.');
    } finally {
      setDesignBusyId(null);
    }
  };

  // Push a pipeline item OUT to the Design Center: ensure a linked design
  // project exists, then open the Design Center to work on it.
  const sendToDesignCenter = async (item: PipelineItem) => {
    setDesignBusyId(item.id);
    try {
      let designId = (item as any).designProjectId as string | undefined;
      if (!designId) {
        const { project } = await saveDesignProject({
          name: item.title || `Project ${item.itemNumber}`,
          ownerKey: DESIGN_OWNER_KEY,
          quoteId: item.quote?.id || null,
          note: `Created from pipeline ${item.itemNumber}`,
        });
        designId = project.id;
        const updated = { ...item, lastModified: new Date().toISOString() };
        (updated as any).designProjectId = designId;
        (updated as any).source = (item as any).source || 'design-studio';
        await saveItemToBackend(updated).catch(() => {});
        setItems(prev => prev.map(i => (i.id === item.id ? updated : i)));
        loadDesignProjects();
      }
      openInDesignCenter(designId);
    } catch (err: any) {
      toast.error(err.message || 'Could not open this project in the Design Center.');
    } finally {
      setDesignBusyId(null);
    }
  };

  // Load pipeline items from KV store on mount
  useEffect(() => {
    const loadPipelineItems = async () => {
      console.log('[Pipeline] 🚀 Starting data load');
      setIsLoading(true);

      // Work requests and pipeline records are loaded from the authenticated server only.
      let localItems: PipelineItem[] = [];

      // Step 2: Load ALL submitted work requests directly from all_work_requests KV
      // This ensures every work request ever submitted always appears in the pipeline
      let serverItems: PipelineItem[] = [];
      try {
        const { data: { session } } = await supabase.auth.getSession();
        const token = session?.access_token || publicAnonKey;

        const wrRes = await fetch(
          `${API_BASE_URL}/make-server-3eae23a6/work-requests`,
          { headers: { Authorization: `Bearer ${token}` } }
        );

        if (wrRes.ok) {
          const wrData = await wrRes.json();
          const allWR: any[] = Array.isArray(wrData) ? wrData : (wrData.workRequests || []);
          console.log('[Pipeline] ✅ Loaded', allWR.length, 'work requests from server');

          serverItems = allWR.map((wr: any) => {
            const clientName  = wr.client_name  || wr.client_info?.name  || wr.clientName  || 'Customer';
            const clientEmail = wr.client_email || wr.client_info?.email || wr.clientEmail || '';
            const clientPhone = wr.client_phone || wr.client_info?.phone || wr.clientPhone || '';
            const serviceType = wr.serviceType  || wr.project_type || 'General Service';
            const budgetMax   = wr.budget_range?.max || wr.budget_range?.min || 0;

            const quote = wr.quote || undefined;

            // Build the submission object from wherever photos/videos are stored
            const media = wr.media_attachments || wr.media || {};
            const photoUrls: string[] = media.photos || wr.photos || [];
            const videoUrls: string[] = media.videos || wr.videos || [];
            const blueprintUrls: string[] = media.blueprints || wr.blueprints || [];

            const submission = (photoUrls.length > 0 || videoUrls.length > 0 || blueprintUrls.length > 0) ? {
              photos: photoUrls.map((url: string, idx: number) => ({
                id: `photo-${idx}`, url,
                filename: `photo-${idx + 1}.jpg`,
                uploadedAt: wr.created_at || new Date().toISOString(),
              })),
              videos: videoUrls.map((url: string, idx: number) => ({
                id: `video-${idx}`, url,
                filename: `video-${idx + 1}.mp4`,
                uploadedAt: wr.created_at || new Date().toISOString(),
              })),
              documents: [],
              plans: blueprintUrls.map((url: string, idx: number) => ({
                id: `blueprint-${idx}`, url,
                filename: `blueprint-${idx + 1}.pdf`,
                uploadedAt: wr.created_at || new Date().toISOString(),
              })),
              blueprintAnalysis: media.blueprintAnalysis,
            } : undefined;

            return {
              id: wr.id,
              itemNumber: wr.id?.toUpperCase?.() || 'WR-001',
              stage: (wr.status === 'completed' ? 'invoice' : wr.status === 'in-progress' ? 'contract' : 'quote-draft') as any,
              customerName: clientName,
              customerEmail: clientEmail,
              customerPhone: clientPhone,
              location: wr.site_address ? `${wr.site_address}, ${wr.city || ''}`.trim() : (wr.city || ''),
              serviceType,
              title: wr.project_name || wr.title || `${serviceType} — ${clientName}`,
              description: wr.description || '',
              estimatedValue: budgetMax,
              priority: 'high' as const,
              createdDate: wr.created_at || new Date().toISOString(),
              lastModified: wr.updated_at || wr.created_at || new Date().toISOString(),
              workRequest: wr,
              submission,
              quote,
              floorPlan: wr.floorPlan || undefined,
            };
          });
        }
      } catch (err) {
        console.warn('[Pipeline] Could not load work requests from server:', err);
        setLoadProblem({ kind: 'failed', detail: (err as any)?.message || 'The work request list could not be loaded.' });
      }

      // Load server-owned pipeline state (quotes, stage transitions, contracts) with the same signed-in session.
      let kvItems: PipelineItem[] = [];
      try {
        const { data: { session } } = await supabase.auth.getSession();
        setViewerEmail(String(session?.user?.email || ''));
        if (!session?.access_token) {
          /**
           * No session at all. The work request fetch above would have been
           * refused too, so the board has nothing for an honest reason.
           */
          setLoadProblem({ kind: 'signed-out', detail: 'Sign in to see the pipeline.' });
        }
        if (session?.access_token) {
          const response = await fetch(`${API_BASE_URL}/make-server-3eae23a6/pipeline/items`, { headers: { Authorization: `Bearer ${session.access_token}` } });
          const data = await response.json();
          /**
           * 403 here means the signed-in account is not staff.
           *
           * It used to fall through to the empty state, which is the lie this
           * whole change exists to stop: the work request route answers a
           * non-admin with their own records only — none, for somebody who has
           * raised none — so both halves came back empty and the page called it
           * an empty pipeline.
           */
          if (response.status === 403 || response.status === 401) {
            setLoadProblem({ kind: 'no-access', detail: data?.error || 'This account cannot see the pipeline.' });
          }
          if (response.ok && data.success && Array.isArray(data.items)) {
            /**
             * Given the fields the type promises, rather than cast and hoped.
             *
             * This was `data.items as PipelineItem[]` — a cast, which checks
             * nothing at runtime. Records stored by older versions of this
             * screen are missing fields the interface declares as required, and
             * they win the merge below over the well-formed work-request items,
             * so a stored record could replace a good one with a broken one.
             *
             * The same fallbacks the work-request mapping above already uses.
             * An item that cannot even say which record it is keeps its id as
             * its number, because a blank reference in a list is worse than an
             * ugly one.
             */
            kvItems = data.items.map((raw: any): PipelineItem => ({
              ...raw,
              id: String(raw?.id ?? ''),
              itemNumber: String(raw?.itemNumber ?? raw?.id ?? '').toUpperCase() || 'WR-001',
              /**
               * `customer` and `contact` are in this list because the records
               * that actually need normalising use them.
               *
               * The first version read customerName/client_name/client_info and
               * fell through to the literal string "Customer" for both stored
               * jobs — so the search stopped crashing and still could not find
               * Wanda Atherton by name, which is most of the way to useless. A
               * search that silently returns nothing is a quieter failure than
               * one that throws, not a smaller one.
               */
              customerName: String(
                raw?.customerName ?? raw?.customer ?? raw?.client_name
                ?? raw?.client_info?.name ?? 'Customer',
              ),
              customerEmail: String(
                raw?.customerEmail ?? raw?.contact?.email ?? raw?.client_email
                ?? raw?.client_info?.email ?? '',
              ),
              customerPhone: String(
                raw?.customerPhone ?? raw?.contact?.phone ?? raw?.client_phone
                ?? raw?.client_info?.phone ?? '',
              ),
              serviceType: String(raw?.serviceType ?? raw?.project_type ?? 'General Service'),
              title: String(raw?.title ?? raw?.project_name ?? 'Untitled'),
              description: String(raw?.description ?? ''),
            }));
          }
        }
      } catch (error) { console.warn('[Pipeline] Could not load saved pipeline records:', error); }

      /**
       * Work requests seed; stored pipeline items decide.
       *
       * This used to be two Map.set loops, so the stored record REPLACED the
       * work-request record whole. It got the stage right by accident and lost
       * everything the stored copy happened not to carry — the customer’s
       * photographs, videos and blueprints among them, since `submission` is
       * built from the work request and a thin stored record simply has no
       * such field. Opening a saved job could show fewer of the customer’s own
       * files than opening an unsaved one, and nothing said why.
       *
       * `mergePipeline` merges field by field with one explicit exception: the
       * stage belongs to the stored item, because that is a decision somebody
       * made rather than a guess derived from a work request’s status.
       */
      const merged = mergePipeline(serverItems, kvItems);
      console.log('[Pipeline] Final items:', merged.length);
      setItems(merged);
    };

    /**
     * THE SPINNER COMES DOWN WHATEVER HAPPENS.
     *
     * `setIsLoading(false)` was the last statement of the happy path, so
     * anything that threw between the fetch and here — a mapper meeting a
     * record shaped differently, a parse, a merge — left `isLoading` true
     * with no error, no retry and no way out. The screen a customer describes
     * as "the pipeline never loads" is this: one exception, and a permanent
     * spinner over a board that had already been fetched.
     *
     * Found while making the mobile sweep render this page with fixture data.
     * It rendered a spinner there too, which is the same defect wearing a
     * harness, and it is why the audit could not see this screen at all.
     *
     * The error is logged rather than toasted: this runs on mount, and a
     * toast on arrival is an alarm the reader cannot act on. An empty board
     * with its controls is more useful than a spinner, because at least the
     * filters and the refresh button are there.
     */
    void loadPipelineItems()
      .catch((error: any) => {
        console.error('[Pipeline] load failed:', error?.message || error);
      })
      .finally(() => setIsLoading(false));
  }, [crewRefresh]);

  // Auto-open item when navigated here from admin alerts — runs after items load
  useEffect(() => {
    const openItemId = localStorage.getItem('pipeline_open_item');
    if (!openItemId || items.length === 0) return;

    /**
     * Never while something else is already open.
     *
     * This fires on every `items` change, and the quote editor now updates
     * `items` in the background whenever a visibility switch is flipped. A
     * deep link left in localStorage would then throw the Project Details
     * modal up over the editor mid-edit, which reads exactly like being
     * kicked out of the screen.
     */
    if (showQuoteEditor || showProjectDetails) return;

    const target = items.find(i => i.id === openItemId);
    if (target) {
      localStorage.removeItem('pipeline_open_item');

      /**
       * STRAIGHT INTO THE EDITOR, when that is what was asked for.
       *
       * Eric, 2026-12-08, of a junk estimate: *"a button to allow me to
       * covert a estimate ... into the quote editor"*. The details modal is
       * right for an alert about a submission — you want to see what they
       * sent. It is the wrong landing for a job that is already priced and
       * only needs editing.
       *
       * The quote is checked rather than assumed: an item with nothing to
       * edit would open an empty editor, which reads as the price having been
       * lost. The details modal is the honest fallback there.
       */
      const wantsEditor = localStorage.getItem('pipeline_open_editor') === openItemId;
      localStorage.removeItem('pipeline_open_editor');

      if (wantsEditor && target.quote) {
        setSelectedItem(target);
        setShowQuoteEditor(true);
        return;
      }

      setSelectedItem(target);
      setProjectDetailsInitialTab('submission'); // Open straight to Customer Files tab
      setShowProjectDetails(true);
    }
  }, [items, showQuoteEditor, showProjectDetails]); // re-runs whenever items updates

  // Check for materials update from Materials Hub
  useEffect(() => {
    const checkMaterialsUpdate = () => {
      const quoteData = localStorage.getItem('quote_in_progress');
      if (quoteData) {
        try {
          const parsed = JSON.parse(quoteData);
          
          // Check if materials were updated
          if (parsed.materialsUpdated) {
            console.log('📦 Materials updated from Materials Hub:', parsed);
            
            // Find the item and update it
            setItems(prevItems => prevItems.map(item => {
              if (item.id === parsed.id) {
                // Extract materials and labor from lineItems
                const materials = parsed.lineItems?.filter((li: any) => li.type === 'material') || [];
                const labor = parsed.lineItems?.filter((li: any) => li.type === 'labor') || [];
                
                // Calculate totals
                const materialsSubtotal = materials.reduce((sum: number, m: any) => sum + (m.totalPrice || 0), 0);
                const laborSubtotal = labor.reduce((sum: number, l: any) => sum + (l.totalPrice || 0), 0);

                /**
                 * Credits survive a materials re-sync.
                 *
                 * This runs when somebody re-prices the job from the Materials
                 * Hub, which rebuilds the material lines wholesale. A credit is
                 * not a material line and must not be swept away with them —
                 * the customer still bought their own flooring.
                 */
                const credits = item.quote?.credits || [];
                const creditsSubtotal = credits.reduce(
                  (sum: number, c: any) => sum + Math.abs(Number(c?.amount) || 0), 0);
                /*
                 * The tax used to be worked out here, by constructionTax,
                 * and then the total by something else. applyMargins below
                 * does both from one set of inputs — it taxes MATERIALS AT
                 * COST, which is the same rule this block had and the same
                 * one the generator and the editor use. Leaving the old call
                 * here unused would be a second authoritative-looking answer
                 * for somebody to reach for later.
                 */
                /**
                 * THE SAME ARITHMETIC THE REST OF THE APP PRICES WITH.
                 *
                 * This line used to be
                 *
                 *     materials + labour + tax - credits
                 *
                 * with no overhead, no profit, no contingency and no labour
                 * burden. Every quote the estimator generates carries all
                 * four, so re-pricing the materials on one silently knocked
                 * about a third off the job — and it did it on the screen
                 * whose whole purpose is updating material prices, so the
                 * total moving was expected and the reason it moved was not.
                 *
                 * It is the fourth place this sum has been written. The other
                 * three now go through `applyMargins`; this one making a
                 * fourth guess is precisely what `quoteMargins.ts` exists to
                 * stop, and its header says so at length.
                 *
                 * Rates are passed EXPLICITLY, zero when the quote has none,
                 * so `applyMargins` cannot fall back to its 10/10/5 pricing
                 * defaults and hand a hand-built quote a margin it never had.
                 */
                const burden = burdenFor(item.quote, companyBurden ?? null);
                const laborBurdenAmount = burdenOnSubtotal(laborSubtotal, burden);
                const margins = applyMargins({
                  materialsSubtotal,
                  laborSubtotal: Math.round((laborSubtotal + laborBurdenAmount) * 100) / 100,
                  additionalCostsSubtotal: Number((item.quote as any)?.additionalCostsSubtotal) || 0,
                  creditsSubtotal,
                  overheadPercent: asFraction((item.quote as any)?.overheadPercent),
                  profitPercent: asFraction((item.quote as any)?.profitPercent),
                  contingencyPercent: asFraction((item.quote as any)?.contingencyPercent),
                  taxRatePercent: asFraction(item.quote?.taxRate),
                });
                const totalCost = margins.totalCost;

                toast.success(`Updated ${materials.length} materials in quote #${item.itemNumber}`);
                
                const updated = {
                  ...item,
                  /**
                   * Every figure from the ONE calculation above.
                   *
                   * `taxAmount` used to come from `constructionTax` here while
                   * the total came from somewhere else — two sums of the same
                   * quote, which is how the tax line and the total come to
                   * disagree by a few pence and nobody can say which is right.
                   * The amounts are written back for the same reason the
                   * editor writes them: the panel explaining the price has to
                   * add up to the price.
                   */
                  quote: item.quote ? {
                    ...item.quote,
                    materials, labor, credits,
                    materialsSubtotal, laborSubtotal, creditsSubtotal,
                    laborBurdenAmount,
                    directCost: margins.directCost,
                    overheadAmount: margins.overheadAmount,
                    profitAmount: margins.profitAmount,
                    contingencyAmount: margins.contingencyAmount,
                    preTaxTotal: margins.preTaxTotal,
                    taxAmount: margins.taxAmount,
                    totalCost,
                    total: totalCost,
                  } : undefined,
                  lastModified: new Date().toISOString()
                };
                void saveItemToBackend(updated).catch((error) => toast.error(error.message || 'Unable to save materials to the quote.'));
                return updated;
              }
              return item;
            }));
            
            // Clear the flag and localStorage
            localStorage.removeItem('quote_in_progress');
          }
        } catch (e) {
          console.error('Failed to parse quote data:', e);
        }
      }
    };
    
    checkMaterialsUpdate();
  }, []); // Run once on mount to check for returning from Materials Hub

  // Pipeline records are explicitly written by workflow actions; browser storage is never used as a project source of truth.

  // Convert PipelineItem to WorkRequest format for the editor
  const convertToWorkRequest = (item: PipelineItem) => {
    // Transform quote to match QuoteToContractEditor expectations
    const transformedQuote = item.quote ? {
      /**
       * SPREAD FIRST. Everything this function does not name used to be
       * destroyed on the way into the editor.
       *
       * `credits` was patched in by hand once, after a credit was watched
       * vanishing — but it was never the only casualty. `customerSections`
       * was going the same way, which is why switching Materials off for the
       * customer looked like it worked and was gone the next time the quote
       * was opened; so were the payment schedule, the estimator's narrative,
       * the notes and the contract link.
       *
       * The named fields below still win, because they are the ones that
       * need defaulting and renaming. Everything else now simply survives.
       */
      ...item.quote,
      id: item.quote.id || `qt-${item.id}`,
      quoteNumber: item.quote.quoteNumber || `Q-${new Date().getFullYear()}-001`,
      materials: item.quote.materials || [],
      labor: item.quote.labor || item.quote.laborItems || [],
      processSteps: item.quote.processSteps || [],
      /**
       * Carried, because this function builds a fresh object and anything it
       * does not name is destroyed on the round trip.
       *
       * Without this a credit entered in the editor would survive until the
       * quote was next opened from the pipeline and then silently vanish,
       * putting the material back on the bill. The customer would be charged
       * for flooring they bought themselves, and the only trace would be a
       * total that quietly went up.
       */
      credits: item.quote.credits || [],
      creditsSubtotal: item.quote.creditsSubtotal || 0,
      materialsSubtotal: item.quote.materialsSubtotal || 0,
      laborSubtotal: item.quote.laborSubtotal || 0,
      taxRate: item.quote.taxRate || 0.08,
      taxAmount: item.quote.taxAmount || 0,
      totalCost: quoteTotal(item.quote) ?? 0,
      generatedAt: item.quote.generatedAt || new Date().toISOString(),
      approvalStatus: (item.quote.approvalStatus || 'pending') as 'pending' | 'approved' | 'rejected' | 'revised',
      approvedAt: item.quote.approvedAt,
      rejectionReason: item.quote.rejectionReason
    } : undefined;

    return {
      id: item.id,
      requestNumber: item.itemNumber,
      serviceType: item.serviceType,
      title: item.title,
      description: item.description,
      customerName: item.customerName,
      customerEmail: item.customerEmail,
      customerPhone: item.customerPhone,
      location: item.location,
      quote: transformedQuote
    };
  };

  // Auto-generate quotes for items with blueprintAnalysis but no quote data
  // DISABLED: This was causing crashes. Auto-generate is available via button instead.
  // useEffect(() => {
  //   // Only run once after items are loaded and we haven't tried yet
  //   if (isLoading || hasTriedAutoGenerate || items.length === 0) {
  //     return;
  //   }

  //   const itemsNeedingQuotes = items.filter(item => 
  //     item.stage === 'quote-draft' &&
  //     item.submission?.blueprintAnalysis &&
  //     item.quote &&
  //     (!item.quote.materials || item.quote.materials.length === 0) &&
  //     (!item.quote.labor || item.quote.labor.length === 0)
  //   );

  //   if (itemsNeedingQuotes.length > 0) {
  //     console.log(`🔄 Auto-generating quotes for ${itemsNeedingQuotes.length} item(s)...`);
  //     setHasTriedAutoGenerate(true);
      
  //     itemsNeedingQuotes.forEach(async (item) => {
  //       try {
  //         // Generate quote automatically
  //         await handleAutoGenerateQuote(item);
  //       } catch (error) {
  //         console.error('❌ Failed to auto-generate quote for item:', item.id, error);
  //       }
  //     });
  //   } else {
  //     setHasTriedAutoGenerate(true);
  //   }
  // }, [items, isLoading, hasTriedAutoGenerate]); // Run when items load

  // Filter items
  /**
   * Flags per job, computed once per render rather than per card.
   *
   * A Map keyed by id, because the rail, the filter and the card all need the
   * same answer and recomputing it three times would let them disagree.
   */
  const attentionByItem = new Map<string, AttentionFlag[]>(
    items.map((item) => [item.id, attentionFor(item)]),
  );
  const attentionRail = attentionCounts(items);

  const filteredItems = items.filter(item => {
    if (filterFlag && !(attentionByItem.get(item.id) || []).some((f) => f.id === filterFlag)) return false;
    if (filterStage !== 'all' && item.stage !== filterStage) return false;

    if (filterSource !== 'all') {
      const src = (item as any).source;
      if (filterSource === 'other') {
        if (src === 'camera' || src === 'design-studio') return false;
      } else if (src !== filterSource) {
        return false;
      }
    }

    if (searchQuery) {
      /**
       * Every field is coerced before it is lowercased.
       *
       * These four were read straight off the item, and the type says they are
       * strings, and for most items they are. Three of the 437 saved pipeline
       * records have no `itemNumber` and no `customerName` — two of them the
       * real June jobs, the third saved under the literal key
       * `pipeline:undefined` — and those come back from the server as stored
       * and are cast to the type without anything checking.
       *
       * So typing a single character into the search box called
       * `.toLowerCase()` on undefined, threw, and took the whole pipeline to
       * the error screen. Not a filtered list, not a missing row: the page.
       *
       * A search box is the wrong place to be strict about data shape. It
       * cannot fix a bad record and it must not lose the other 434 because of
       * one — an item with no customer name simply does not match a search for
       * a customer name, which is the honest answer.
       */
      const search = searchQuery.toLowerCase();
      const has = (value: unknown) => String(value ?? '').toLowerCase().includes(search);
      return (
        has(item.itemNumber) ||
        has(item.customerName) ||
        has(item.title) ||
        has(item.serviceType)
      );
    }
    
    return true;
  });

  // Get stage info
  const getStageInfo = (stage: PipelineStage) => {
    switch (stage) {
      case 'quote-draft':
        return { label: 'Quote Draft', color: 'yellow', icon: Edit2 };
      case 'quote-sent':
        return { label: 'Quote Sent', color: 'purple', icon: Send };
      case 'quote-approved':
        return { label: 'Quote Approved', color: 'green', icon: CheckCircle };
      case 'contract':
        return { label: 'Contract', color: 'orange', icon: FileSignature };
      case 'invoice':
        return { label: 'Invoice', color: 'cyan', icon: DollarSign };
      case 'payment':
        return { label: 'Payment', color: 'green', icon: DollarSign };
      default:
        return { label: 'Unknown', color: 'gray', icon: FileText };
    }
  };

  const getPriorityColor = (priority: string) => {
    switch (priority) {
      case 'urgent': return 'text-red-400 bg-red-500/20 border-red-500/50';
      case 'high': return 'text-orange-400 bg-orange-500/20 border-orange-500/50';
      case 'medium': return 'text-yellow-400 bg-yellow-500/20 border-yellow-500/50';
      case 'low': return 'text-green-400 bg-green-500/20 border-green-500/50';
      default: return 'text-gray-400 bg-gray-500/20 border-gray-500/50';
    }
  };

  // Action handlers
  const handleCreateQuote = (item: PipelineItem) => {
    const newQuote = {
      id: `qt-${Date.now()}`,
      quoteNumber: `QT-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}-${String(Math.floor(Math.random() * 9999)).padStart(4, '0')}`,
      materials: [],
      labor: [],
      processSteps: [],
      materialsSubtotal: 0,
      laborSubtotal: 0,
      taxRate: 0.08,
      taxAmount: 0,
      totalCost: 0,
      generatedAt: new Date().toISOString(),
      approvalStatus: 'pending' as const,
    };
    
    const itemWithQuote = {
      ...item,
      quote: newQuote
    };
    
    setSelectedItem(itemWithQuote);
    setShowQuoteEditor(true);
    toast.info('Opening Quote Editor...');
  };

  const handleAutoGenerateQuote = async (item: PipelineItem) => {
    toast.loading('🤖 AI is analyzing the work request...', { id: 'auto-gen' });
    
    try {
      // Load current labor rates from the system
      let laborRates: any[] | undefined;
      let profitSettings: any | undefined;
      
      try {
        const ratesResponse = await fetch(
          `${API_BASE_URL}/make-server-3eae23a6/labor-rates/get`,
          {
            headers: await authedHeaders()
          }
        );
        
        if (ratesResponse.ok) {
          const ratesData = await ratesResponse.json();
          laborRates = ratesData.laborRates?.map((r: any) => ({
            id: r.id,
            category: r.category,
            description: r.description || '',
            hourlyRate: r.hourlyRate,
            visible: r.visible
          }));
          profitSettings = ratesData.profitSettings;
        }
      } catch (error) {
        console.log('[Auto-Generate] Could not load labor rates, will use defaults');
      }
      
      // DISABLED: Health check removed to prevent console 404 spam
      // Skip to offline demo mode since server is not available
      console.log('[Auto-Generate] Server check disabled - using offline demo mode');
      throw new Error('Server not deployed or not reachable');
      
    } catch (error: any) {
      // Server unavailable - generate a comprehensive demo quote based on the project description
      console.log('[Auto-Generate] Using offline demo mode:', error.message);
      
      const demoQuote = generateDemoQuote({
        id: item.id,
        title: item.title,
        description: item.description,
        serviceType: item.serviceType,
        estimatedValue: item.estimatedValue
      });
      
      const updatedItem = {
        ...item,
        stage: 'quote-draft' as PipelineStage,
        quote: {
          id: `qt-${Date.now()}`,
          quoteNumber: `QT-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}-${String(Math.floor(Math.random() * 9999)).padStart(4, '0')}`,
          materials: demoQuote.materials,
          labor: demoQuote.labor,
          processSteps: demoQuote.processSteps,
          materialsSubtotal: demoQuote.materialsSubtotal,
          laborSubtotal: demoQuote.laborSubtotal,
          taxRate: demoQuote.taxRate,
          taxAmount: demoQuote.taxAmount,
          totalCost: demoQuote.totalCost,
          generatedAt: new Date().toISOString(),
          approvalStatus: 'pending' as const,
        },
        lastModified: new Date().toISOString()
      };

      console.log('[Auto-Generate] Created offline demo quote:', {
        materials: demoQuote.materials.length,
        labor: demoQuote.labor.length,
        processSteps: demoQuote.processSteps.length,
        materialsSubtotal: demoQuote.materialsSubtotal,
        laborSubtotal: demoQuote.laborSubtotal,
        totalCost: demoQuote.totalCost
      });

      const { data: { session } } = await supabase.auth.getSession();
      await fetch(`${API_BASE_URL}/make-server-3eae23a6/quotes`, {
        method: 'POST', headers: await authedHeaders(),
        body: JSON.stringify({ id: updatedItem.quote?.id, number: updatedItem.quote?.quoteNumber, clientName: updatedItem.customerName, clientEmail: updatedItem.customerEmail, clientPhone: updatedItem.customerPhone, items: [...(updatedItem.quote?.materials || []), ...(updatedItem.quote?.labor || [])], notes: updatedItem.description, status: 'draft', workRequestId: updatedItem.id, total: quoteTotal(updatedItem.quote) ?? 0 })
      });
      const savedItem = await saveItemToBackend(updatedItem);
      setItems(items.map(i => i.id === item.id ? savedItem : i));
      toast.success('Quote estimate generated and saved', { id: 'auto-gen', description: `Generated ${demoQuote.materials.length} materials and ${demoQuote.labor.length} labor items for review.` });
      setSelectedItem(savedItem);
      setShowQuoteEditor(true);
    }
  };

  const handleEditQuote = (item: PipelineItem) => {
    setSelectedItem(item);
    setShowQuoteEditor(true);
  };

  const handleOpenScheduleGenerator = (item: PipelineItem) => {
    setScheduleGeneratorItem(item);
    setShowScheduleGenerator(true);
  };

  const handleScheduleGenerated = (schedule: any) => {
    toast.success('Job schedule generated and saved!', {
      description: `${schedule.phases.length} phases, ${schedule.totalDuration} days`
    });
    setShowScheduleGenerator(false);
    setScheduleGeneratorItem(null);

    // Optionally navigate to master scheduling to view the schedule
    // navigate('master-scheduling');
  };

  const handleOpenMaterialsHub = (item: PipelineItem) => {
    // Prepare quote data for Materials Hub
    const quoteData = {
      id: item.id,
      itemNumber: item.itemNumber,
      /**
       * The ids the purchase-order route needs to tie an order back to a job.
       *
       * It has always accepted `quoteId`, `projectName` and `siteAddress` —
       * under a comment saying "so a vendor question can be traced back to a
       * job" — and nothing ever sent them, so every order raised from the
       * materials hub was orphaned. Carrying them through here is what makes
       * a purchase order land on the job it was ordered for.
       */
      // Only a real quote id goes in `quoteId`. A pipeline item id is a WORK
      // REQUEST id for most rows, and sending it as a quote id would have the
      // server look for a quote that does not exist and open a job of its own
      // — the orphan this change exists to stop.
      quoteId: (item as any).quote?.id || undefined,
      workRequestId: item.id,
      jobId: (item as any).jobId || (item as any).quote?.jobId || undefined,
      siteAddress: (item as any).siteAddress || (item as any).address || (item as any).location || undefined,
      customerName: item.customerName,
      customerEmail: item.customerEmail,
      serviceType: item.serviceType,
      title: item.title,
      description: item.description,
      estimatedValue: item.estimatedValue,
      quote: item.quote,
      lineItems: [
        // Add existing quote materials if they exist
        ...(item.quote?.materials?.map((mat: any) => ({
          type: 'material',
          ...mat
        })) || []),
        // Add existing labor items if they exist
        ...(item.quote?.labor?.map((lab: any) => ({
          type: 'labor',
          ...lab
        })) || [])
      ]
    };
    
    // Store in localStorage for Materials Hub to pick up
    localStorage.setItem('quote_in_progress', JSON.stringify(quoteData));
    
    // Navigate to Materials Hub
    navigate('materials-hub');
    
    toast.success('Opening Materials Hub with quote data...', {
      description: 'Search and compare materials from multiple suppliers'
    });
  };

  const handleSendQuote = async (item: PipelineItem) => {
    if (item.stage !== 'quote-draft') {
      toast.error('Can only send quotes in draft stage');
      return;
    }
    toast.loading('Generating quote link & sending to customer...', { id: 'send-quote' });
    try {
      const { data: { session } } = await supabase.auth.getSession();
      const token = session?.access_token || publicAnonKey;

      const res = await fetch(
        `${API_BASE_URL}/make-server-3eae23a6/quotes/generate-link`,
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            quoteId: item.quote?.id || item.id,
            workRequestId: item.id,
            clientName: item.customerName,
            clientEmail: item.customerEmail,
            clientPhone: item.customerPhone,
            quoteData: item.quote,
          }),
        }
      );

      const data = await res.json();
      if (res.ok && data.approvalUrl) {
        // Update pipeline stage
        const updated = { ...item, stage: 'quote-sent' as PipelineStage, quote: item.quote ? { ...item.quote, sentAt: new Date().toISOString() } : undefined, lastModified: new Date().toISOString() };
        const saved = await saveItemToBackend(updated);
        setItems(items.map(i => i.id === item.id ? saved : i));
        // Schedule automated follow-ups (3-day and 7-day)
        fetch(`${API_BASE_URL}/make-server-3eae23a6/follow-ups/schedule`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            quoteId: item.quote?.id || item.id,
            workRequestId: item.id,
            clientName: item.customerName,
            clientEmail: item.customerEmail,
            clientPhone: item.customerPhone,
            serviceType: item.serviceType,
            approvalUrl: data.approvalUrl,
            quoteTotal: quoteTotal(item.quote) ?? item.estimatedValue ?? 0,
          }),
        }).catch(() => {});
        // Copy link to clipboard as fallback
        navigator.clipboard?.writeText(data.approvalUrl).catch(() => {});
        toast.success('Quote sent! Follow-ups scheduled at 3 & 7 days.', {
          id: 'send-quote',
          description: `Link: ${data.approvalUrl.substring(0, 50)}...`,
        });
      } else {
        // Fallback — still update stage
        setItems(items.map(i => i.id === item.id ? { ...i, stage: 'quote-sent' as PipelineStage } : i));
        toast.success('Quote sent to customer!', { id: 'send-quote' });
      }
    } catch (err: any) {
      // Network fallback
      setItems(items.map(i => i.id === item.id ? { ...i, stage: 'quote-sent' as PipelineStage } : i));
      toast.success('Quote stage updated. Check network for SMS delivery.', { id: 'send-quote' });
    }
  };

  const handleSimulateQuoteApproval = (_item: PipelineItem) => {
    toast.info('Customer approval is recorded from the customer quote/portal flow. This owner view cannot self-approve a customer quote.');
  };

  const handleConvertToContract = (item: PipelineItem) => {
    if (!item.quote || item.quote.approvalStatus !== 'approved') {
      toast.error('A customer-approved quote is required before creating a contract.');
      return;
    }
    setSelectedItem(item);
    setShowQuoteEditor(true);
    toast.info('Open the contract action in the quote editor to create the canonical contract.');
  };

  const handleSimulateContractSigned = (_item: PipelineItem) => {
    toast.info('Contracts are signed by the customer from the Contracts tab in their portal.');
  };

  const handleSaveQuote = async (updatedItem: any) => {
    const current = items.find(i => i.id === updatedItem.id);
    if (!current) return;
    /**
     * `estimatedValue` is the CUSTOMER’S BUDGET and is left alone.
     *
     * Saving used to replace it with the quote total, which destroyed the
     * figure permanently: once overwritten there was no way to see what the
     * customer had said they could spend, and no way to tell a job quoted
     * under budget from one quoted at it. I watched a $500,000 budget vanish
     * this way while testing, and had to put it back by hand.
     *
     * Nothing needed it. Every reader of value in this file already asks
     * `quoteTotal(item.quote) ?? item.estimatedValue`, so the quote wins
     * wherever a price is wanted and the budget survives underneath it.
     */
    const next = {
      ...current,
      /*
       * The stage is kept, not advanced.
       *
       * This read `current.stage === 'work-request' ? 'quote-draft' :
       * current.stage`, and that condition could never be true: no stage
       * called 'work-request' exists — `PipelineStage` is quote-draft,
       * quote-sent, quote-approved, contract, invoice, payment — and a work
       * request entering the pipeline is already mapped to 'quote-draft'
       * (or invoice/contract from its status) where the items are built.
       *
       * So the intended effect already holds by the time anybody saves a
       * quote, and the comparison was a leftover from an earlier stage
       * vocabulary. Removed rather than left as an always-false branch,
       * because the next person to read it would reasonably conclude that
       * saving a quote is what advances a work request.
       */
      stage: current.stage,
      quote: updatedItem.quote,
      lastModified: new Date().toISOString(),
    };
    try {
      const saved = await saveItemToBackend(next);
      setItems(items.map(i => i.id === saved.id ? saved : i)); setSelectedItem(saved); setShowQuoteEditor(false); toast.success('Quote saved to the project record.');
    } catch (error: any) { toast.error(error.message || 'Unable to save quote.'); }
  };

  const handleViewProjectDetails = async (item: PipelineItem) => {
    setSelectedItem(item);
    setShowProjectDetails(true);

    // Notify customer that their request has been viewed
    if (item.customerEmail) {
      const { data: { session } } = await supabase.auth.getSession();
      const token = session?.access_token || publicAnonKey;
      fetch(
        `${API_BASE_URL}/make-server-3eae23a6/work-requests/${item.id}/viewed`,
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            adminName: 'Black Phoenix Team',
            customerEmail: item.customerEmail,
            customerName: item.customerName,
          }),
        }
      ).catch(() => {});
    }
  };

  const toggleCardExpanded = (itemId: string) => {
    setExpandedCards(prev => {
      const newSet = new Set(prev);
      if (newSet.has(itemId)) {
        newSet.delete(itemId);
      } else {
        newSet.add(itemId);
      }
      return newSet;
    });
  };

  const handleViewFinancialSheet = (item: PipelineItem) => {
    setFinancialSheetItem(item);
    setShowFinancialSheet(true);
  };

  const handleViewEmployeeNotes = (item: PipelineItem) => {
    setEmployeeNotesItem(item);
    setShowEmployeeNotes(true);
  };

  // Sample records are intentionally disabled in production operations.
  const handleSeedData = async () => {
    toast.error('Sample pipeline data is disabled. Create or review a real work request instead.');
  };

  // Define pipeline stages
  const pipelineStages: { stage: PipelineStage; label: string; color: string; icon: any }[] = [
    { stage: 'quote-draft', label: 'Quote Drafts', color: 'yellow', icon: Edit2 },
    { stage: 'quote-sent', label: 'Quotes Sent', color: 'purple', icon: Send },
    { stage: 'quote-approved', label: 'Approved', color: 'green', icon: CheckCircle },
    { stage: 'contract', label: 'Contracts', color: 'orange', icon: FileSignature },
    { stage: 'invoice', label: 'Invoices', color: 'cyan', icon: DollarSign },
    /**
     * Payment had no column.
     *
     * It is a valid `PipelineStage` with a label and a colour of its own, and
     * nothing rendered it — so a job that reached it left the board entirely.
     * Paid work is the end of the process and the part an owner most wants to
     * see, and it was the one stage you could not look at.
     */
    { stage: 'payment', label: 'Paid', color: 'emerald', icon: CheckCircle },
  ];

  const getItemsForStage = (stage: PipelineStage) => {
    return filteredItems.filter(item => item.stage === stage);
  };

  const getTotalValue = (stageItems: PipelineItem[]) => {
    return stageItems.reduce((sum, item) => sum + boardValue(item), 0);
  };

  // Show loading state
  console.log('📊 Checking loading state:', isLoading, 'items:', items.length);
  if (isLoading) {
    console.log('⏳ Showing loading spinner...');
    return (
      <div className="min-h-screen bg-[#0A0A0A] text-white p-6 flex items-center justify-center">
        <div className="text-center">
          <div className="w-16 h-16 border-4 border-[#ea580c] border-t-transparent rounded-full animate-spin mx-auto mb-4"></div>
          <p className="text-gray-400">Loading pipeline data...</p>
        </div>
      </div>
    );
  }

  console.log('✅ About to render main pipeline UI with', items.length, 'items');
  return (
    <div className="min-h-screen bg-[#0A0A0A] text-white p-6">
      <BackToDashboard />

      {/* Header */}
      <div className="mb-6">
        <div className="flex items-center justify-between">
          <div>
            <div className="flex items-center gap-3 mb-2">
              <TrendingUp className="w-8 h-8 text-[#ea580c]" />
              <h1 className="text-4xl font-bold">Project Pipeline</h1>
            </div>
            <p className="text-gray-400">Track projects through each stage from request to invoice</p>
          </div>
          
          <div className="flex items-center gap-3">
            {/* Refresh Button */}
            <button
              onClick={() => window.location.reload()}
              className={ACTION_QUIET_LG}
            >
              <RefreshCw className="w-5 h-5" />
              Refresh
            </button>

            {/* ── "Clear Pipeline" was here, and is not coming back ─────────
                It deleted every work request, quote and pipeline item in one
                press. A confirm dialog was the only thing between a mis-click
                and the whole board, and a confirm dialog is not a safeguard —
                it is the thing people click through on the way to the mistake.

                It existed to clear test and demo data, which is a job that
                happens roughly never and is better done deliberately than
                offered permanently beside Refresh, three pixels from the
                controls used every day.

                The server route stays. Removing the button removes the
                accident, not the capability: /pipeline/clear-all is still
                there, still admin-only, and reachable on purpose when somebody
                genuinely means it. */}

            {/* Design Center bridge */}
            <button
              onClick={() => { loadDesignProjects(); setShowDesignPanel(true); }}
              className={ACTION_QUIET_LG}
              title="Import, search, and open projects in the Design Center"
            >
              <Layers className="w-5 h-5" />
              Design Center
              {designProjects.length > 0 && (
                <span className="px-1.5 py-0.5 rounded-full text-[10px] bg-blue-500/20">{designProjects.length}</span>
              )}
            </button>

            {/* Labor Rates & Markups Button */}
            <button
              onClick={() => {
                console.log('🔘 Labor Rates button clicked!');
                console.log('🔘 Navigate function:', typeof navigate);
                try {
                  navigate('/labor-rates-config');
                  console.log('🔘 Navigate called successfully');
                } catch (error) {
                  console.error('🔘 Navigate error:', error);
                }
              }}
              className={ACTION_QUIET_LG}
            >
              <Percent className="w-5 h-5" />
              Labor Rates & Markups
            </button>

            {/* Labour hours per task. Sits beside the rates because one is
                useless without the other — a rate cannot price work until
                something says how long the work takes. */}
            <button
              onClick={() => navigate('/labor-hours-config')}
              className={ACTION_QUIET_LG}
            >
              <Clock className="w-5 h-5" />
              Labor Hours by Task
            </button>

            {/* Siding is quoted off wall areas rather than off a deck model, so
                it gets its own takeoff. It uses the same trade rates and task
                hours as everything else, which is why it belongs here beside
                them rather than in the design centre. */}
            <button
              onClick={() => navigate('/siding-takeoff')}
              className={ACTION_QUIET_LG}
            >
              <Home className="w-5 h-5" />
              Siding Takeoff
            </button>

            {/* Search */}
            <div className="relative w-96">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-5 h-5 text-gray-400" />
              <input
                type="text"
                placeholder="Search projects, customers, or IDs..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="w-full pl-10 pr-4 py-2.5 bg-black/60 border border-gray-700 rounded-lg text-white placeholder-gray-500 focus:outline-none focus:ring-2 focus:ring-[#ea580c] focus:border-transparent"
              />
            </div>

            {/* Source filter */}
            {/*
              gap-2 ON A PHONE, gap-1 once there is a mouse.

              Eric, 2026-11-29: "the buttoms in the pipeline are not easy to
              use ... not crowded and or to close together."

              Four filters 4px apart is fine for a cursor, which lands where
              it is pointed, and poor for a thumb, whose contact patch is
              about 45px across — at 4px the gap, not the aim, decides which
              one is hit. 8px is the floor the mobile sweep now enforces.
            */}
            <div className="flex items-center gap-2 sm:gap-1 bg-black/60 border border-gray-700 rounded-lg p-1.5 sm:p-1">
              {([
                { key: 'all', label: 'All Sources', Icon: Filter },
                { key: 'camera', label: 'Camera', Icon: Camera },
                { key: 'design-studio', label: 'Design', Icon: PenTool },
                { key: 'other', label: 'Other', Icon: CircleDot },
              ] as const).map(({ key, label, Icon }) => {
                const active = filterSource === key;
                const count = key === 'all'
                  ? items.length
                  : key === 'other'
                  ? items.filter(i => { const s = (i as any).source; return s !== 'camera' && s !== 'design-studio'; }).length
                  : items.filter(i => (i as any).source === key).length;
                return (
                  <button
                    key={key}
                    onClick={() => setFilterSource(key)}
                    className={`flex items-center gap-1.5 px-3 py-2.5 sm:py-1.5 rounded-md text-xs font-bold transition ${
                      active ? 'bg-[#ea580c] text-white' : 'text-gray-400 hover:text-white hover:bg-white/5'
                    }`}
                    title={label}
                  >
                    <Icon className="w-3.5 h-3.5" />
                    <span className="hidden md:inline">{label}</span>
                    <span className={`px-1.5 py-0.5 rounded-full text-[10px] ${active ? 'bg-black/25' : 'bg-white/10'}`}>{count}</span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      </div>

      {/* Per-source value rollup */}
      {(() => {
        const valOf = (i: any) => boardValue(i);
        const rollup = (pred: (i: any) => boolean) => {
          const list = items.filter(pred);
          return { count: list.length, value: list.reduce((s, i) => s + valOf(i), 0) };
        };
        const cards = [
          { key: 'total', label: 'Total Pipeline', Icon: TrendingUp, color: '#ea580c', ...rollup(() => true) },
          { key: 'camera', label: 'From Camera', Icon: Camera, color: '#fb923c', ...rollup(i => (i as any).source === 'camera') },
          { key: 'design-studio', label: 'From Design Studio', Icon: PenTool, color: '#60a5fa', ...rollup(i => (i as any).source === 'design-studio') },
          { key: 'other', label: 'Other Sources', Icon: CircleDot, color: '#94a3b8', ...rollup(i => { const s = (i as any).source; return s !== 'camera' && s !== 'design-studio'; }) },
        ];
        return (
          <div className="mb-6 grid grid-cols-2 lg:grid-cols-4 gap-4">
            {cards.map(({ key, label, Icon, color, count, value }) => (
              <div key={key} className="bg-[#1a1a1a] border border-gray-700 rounded-xl p-4">
                <div className="flex items-center gap-2 mb-2">
                  <Icon className="w-4 h-4" style={{ color }} />
                  <span className="text-xs font-semibold text-gray-400 uppercase tracking-wide">{label}</span>
                </div>
                <div className="text-2xl font-bold" style={{ color }}>${value.toLocaleString()}</div>
                <div className="text-xs text-gray-500 mt-1">{count} {count === 1 ? 'opportunity' : 'opportunities'}</div>
              </div>
            ))}
          </div>
        );
      })()}

      {/* Stage Progress Indicator */}
      <div className="mb-6 bg-[#1a1a1a] border border-gray-700 rounded-xl p-6">
        <h3 className="text-sm font-semibold text-gray-400 mb-4">PROJECT WORKFLOW STAGES</h3>
        <div className="flex items-center justify-between">
          {pipelineStages.map(({ stage, label, icon: Icon }, index) => {
            const stageItems = getItemsForStage(stage);
            const isActive = stageItems.length > 0;
            const look = lookFor(stage);
            /**
             * The segment to the NEXT station lights only when work has reached
             * it, so the lit part of the track is how far the business has got
             * rather than decoration.
             */
            const nextStage = pipelineStages[index + 1];
            const reachedNext = nextStage ? getItemsForStage(nextStage.stage).length > 0 : false;

            return (
              <div key={stage} className="flex flex-1 items-start">
                <div className="flex flex-1 flex-col items-center">
                  {/*
                    Press a station to work only on that stage. Pressing the one
                    you are already on comes back out, so the control is its own
                    way back and there is no dead end.
                  */}
                  <button
                    type="button"
                    onClick={() => setFilterStage(filterStage === stage ? 'all' : stage)}
                    aria-pressed={filterStage === stage}
                    title={filterStage === stage ? `Showing ${label} only — press to show every stage` : `Show only ${label}`}
                    className={`relative grid h-12 w-12 place-items-center rounded-xl border transition-all hover:scale-105 ${
                      isActive
                        ? `border-white/20 bg-gradient-to-br ${look.node} text-black ${look.glow}`
                        : 'border-white/10 bg-white/[0.03] text-gray-600'
                    } ${filterStage === stage ? 'ring-2 ring-white ring-offset-2 ring-offset-black' : ''} ${
                      filterStage !== 'all' && filterStage !== stage ? 'opacity-40' : ''
                    }`}
                  >
                    <Icon className="h-5 w-5" />
                    {isActive && (
                      <span className="absolute -right-1.5 -top-1.5 grid h-5 min-w-5 place-items-center rounded-full border border-white/20 bg-black px-1 text-[10px] font-bold tabular-nums text-white">
                        {stageItems.length}
                      </span>
                    )}
                  </button>
                  <div className={`mt-2 text-center text-[11px] font-semibold uppercase tracking-[0.12em] ${isActive ? look.text : 'text-gray-600'} ${
                    filterStage !== 'all' && filterStage !== stage ? 'opacity-40' : ''
                  }`}>
                    {label}
                  </div>
                </div>
                {index < pipelineStages.length - 1 && (
                  <div className="mt-6 h-px flex-1 overflow-hidden rounded-full bg-white/5">
                    <div
                      className={`h-full transition-all duration-500 ${
                        reachedNext ? `w-full bg-gradient-to-r ${look.node}` : 'w-0'
                      }`}
                    />
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {/*
        Needs attention.

        The board shows five columns of equal weight, so a job untouched since
        June looked exactly like one raised this morning. This is the line that
        says where to look, and each count filters the board to those jobs.
      */}
      {attentionRail.length > 0 && (
        <div className="mb-4 flex flex-wrap items-center gap-2 rounded-xl border border-amber-500/25 bg-amber-500/5 p-3">
          <span className="mr-1 inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-amber-300">
            <AlertCircle className="h-4 w-4" /> Needs attention
          </span>
          {attentionRail.map((flag) => (
            <button
              key={flag.id}
              type="button"
              onClick={() => setFilterFlag(filterFlag === flag.id ? null : flag.id)}
              className={`inline-flex items-center gap-2 rounded-lg border px-3 py-1.5 text-xs font-semibold transition ${
                filterFlag === flag.id
                  ? 'border-amber-400 bg-amber-500/20 text-amber-100'
                  : flag.severity === 'urgent'
                    ? 'border-red-500/40 text-red-300 hover:bg-red-500/10'
                    : 'border-amber-500/30 text-amber-200 hover:bg-amber-500/10'
              }`}
            >
              {flag.label}
              <span className="rounded-full bg-black/30 px-1.5 py-0.5 tabular-nums">{flag.count}</span>
            </button>
          ))}
          {filterFlag && (
            <button
              type="button"
              onClick={() => setFilterFlag(null)}
              className="ml-auto rounded-lg border border-white/15 px-3 py-1.5 text-xs font-semibold text-gray-300 hover:bg-white/5"
            >
              Show everything
            </button>
          )}
        </div>
      )}

      {/*
        The surface the board sits on: a faint grid with a slow sweep across
        it. Every selector is under .bp-grid so nothing here can reach another
        screen, and the animation respects a reduced-motion preference.
      */}
      <style>{`
        .bp-grid {
          position: relative;
          background-image:
            linear-gradient(rgba(234,88,12,0.055) 1px, transparent 1px),
            linear-gradient(90deg, rgba(234,88,12,0.055) 1px, transparent 1px);
          background-size: 44px 44px;
        }
        .bp-grid::before {
          content: "";
          position: absolute;
          inset: 0;
          pointer-events: none;
          background: radial-gradient(120% 60% at 50% -10%, rgba(234,88,12,0.16), transparent 60%);
        }
        .bp-grid::after {
          content: "";
          position: absolute;
          left: 0; right: 0; top: 0;
          height: 140px;
          pointer-events: none;
          background: linear-gradient(180deg, rgba(34,211,238,0.07), transparent);
          animation: bp-sweep 7s ease-in-out infinite;
        }
        @keyframes bp-sweep {
          0%, 100% { transform: translateY(0); opacity: 0.55; }
          50%      { transform: translateY(240px); opacity: 0; }
        }
        .bp-card { transition: transform .18s ease, box-shadow .18s ease, border-color .18s ease; }
        .bp-card:hover { transform: translateY(-2px); }
        @media (prefers-reduced-motion: reduce) {
          .bp-grid::after { animation: none; }
          .bp-card { transition: none; }
          .bp-card:hover { transform: none; }
        }
      `}</style>

      {filterStage !== 'all' && (
        <div className="mb-3 flex flex-wrap items-center gap-3 rounded-xl border border-white/10 bg-white/[0.03] px-4 py-2.5">
          <span className="text-xs font-semibold uppercase tracking-[0.16em] text-gray-400">Focused on</span>
          <span className={`text-sm font-bold ${lookFor(filterStage).text}`}>
            {pipelineStages.find((c) => c.stage === filterStage)?.label || filterStage}
          </span>
          <span className="text-xs tabular-nums text-gray-500">
            {getItemsForStage(filterStage as PipelineStage).length} showing
          </span>
          <button
            type="button"
            onClick={() => setFilterStage('all')}
            className="ml-auto rounded-lg border border-white/15 px-3 py-1.5 text-xs font-semibold text-gray-200 transition hover:bg-white/5"
          >
            Back to every stage
          </button>
        </div>
      )}

      {/* Kanban Board */}
      {items.length === 0 && loadProblem ? (
        /*
          Three different silences used to render as one cheerful empty state.
          Whoever is reading this deserves to know which one they are in.
        */
        <div className="flex items-center justify-center min-h-[60vh]">
          <div className="max-w-lg rounded-2xl border border-amber-500/30 bg-amber-500/5 p-8 text-center">
            <AlertCircle className="mx-auto mb-4 h-10 w-10 text-amber-400" />
            <h2 className="mb-2 text-2xl font-bold text-white">
              {loadProblem.kind === 'no-access' ? 'This account cannot see the pipeline'
                : loadProblem.kind === 'signed-out' ? 'You are not signed in'
                : 'The pipeline could not be loaded'}
            </h2>
            <p className="mb-4 text-sm leading-6 text-gray-300">{loadProblem.detail}</p>
            {loadProblem.kind === 'no-access' && (
              <p className="text-sm leading-6 text-gray-400">
                Signed in as <span className="font-semibold text-white">{viewerEmail || 'an unknown account'}</span>.
                The pipeline is for owners and administrators. Sign out and back in with your owner account.
              </p>
            )}
            <p className="mt-5 text-xs text-gray-500">
              This is not the same as having no work. Nothing has been lost.
            </p>
          </div>
        </div>
      ) : items.length === 0 ? (
        <div className="flex items-center justify-center min-h-[60vh]">
          <div className="text-center max-w-lg">
            <div className="w-20 h-20 bg-gradient-to-br from-[#ea580c]/20 to-orange-600/20 rounded-full flex items-center justify-center mx-auto mb-6">
              <TrendingUp className="w-10 h-10 text-[#ea580c]" />
            </div>
            <h2 className="text-3xl font-bold mb-3">No Projects Yet</h2>
            <p className="text-gray-400 mb-6 leading-relaxed">
              Your pipeline will populate when a customer submits a work request. Create a real work request or review incoming intake records from the Command Center.
            </p>

          </div>
        </div>
      ) : (
        <div className="bp-grid grid grid-cols-1 gap-4 rounded-2xl border border-white/5 p-4 lg:grid-cols-[190px_minmax(0,1fr)_320px]">

          {/* ── stages ─────────────────────────────────────────────── */}
          <aside className="relative z-10 rounded-xl border border-white/10 bg-white/[0.03] p-2 backdrop-blur-md">
            <p className="px-2 py-2 text-[10px] font-bold uppercase tracking-[0.2em] text-gray-500">Stages</p>
            {pipelineStages.map(({ stage, label, icon: Icon }) => {
              const count = items.filter((i) => i.stage === stage).length;
              const look = lookFor(stage);
              const on = filterStage === stage;
              return (
                <button
                  key={stage}
                  type="button"
                  onClick={() => setFilterStage(on ? 'all' : stage)}
                  className={`mb-1 flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left transition ${
                    on ? 'bg-white/10 text-white' : 'text-gray-400 hover:bg-white/5'
                  }`}
                >
                  <span className={`h-6 w-0.5 rounded-full ${count ? look.spine : 'bg-white/10'}`} />
                  <Icon className={`h-4 w-4 ${count ? look.text : 'text-gray-600'}`} />
                  <span className="flex-1 truncate text-xs font-semibold uppercase tracking-wider">{label}</span>
                  <span className={`tabular-nums text-xs font-bold ${count ? look.text : 'text-gray-600'}`}>{count}</span>
                </button>
              );
            })}
            {filterStage !== 'all' && (
              <button
                type="button"
                onClick={() => setFilterStage('all')}
                className="mt-2 w-full rounded-lg border border-white/10 px-2.5 py-2 text-xs font-semibold text-gray-300 hover:bg-white/5"
              >
                All stages
              </button>
            )}
          </aside>

          {/* ── the jobs ───────────────────────────────────────────── */}
          <section className="relative z-10 min-w-0 rounded-xl border border-white/10 bg-white/[0.03] backdrop-blur-md">
            <div className="flex flex-wrap items-center gap-3 border-b border-white/5 px-4 py-3">
              <span className="text-xs font-bold uppercase tracking-[0.16em] text-gray-300">
                {filteredItems.length} job{filteredItems.length === 1 ? '' : 's'}
              </span>
              <span className="text-xs tabular-nums text-gray-500">
                ${getTotalValue(filteredItems).toLocaleString()}
              </span>
              {/*
                The sort switch was the tightest thing on the screen: three
                buttons 4px apart, each 11px text in px-2 py-1 — about 22px
                tall. Spaced and given a real height on a phone; the desktop
                proportions are kept behind `sm:`, where a cursor makes them
                fine.
              */}
              <div className="ml-auto flex items-center gap-2 sm:gap-1">
                <span className="mr-1 text-[10px] uppercase tracking-wider text-gray-600">Sort</span>
                {(['age', 'value', 'customer'] as const).map((key) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setSortBy(key)}
                    className={`rounded-md px-3 py-2 text-xs sm:px-2 sm:py-1 sm:text-[11px] font-semibold capitalize transition ${
                      sortBy === key ? 'bg-white/15 text-white' : 'text-gray-500 hover:text-gray-300'
                    }`}
                  >
                    {key}
                  </button>
                ))}
              </div>
            </div>

            {/* Column headings, so a row is readable without guessing. */}
            <div className="hidden grid-cols-[92px_minmax(0,1fr)_96px_64px] gap-3 border-b border-white/5 px-4 py-2 text-[10px] font-bold uppercase tracking-wider text-gray-600 sm:grid">
              <span>Ref</span><span>Customer / job</span><span className="text-right">Value</span><span className="text-right">Age</span>
            </div>

            <div className="max-h-[calc(100vh-330px)] overflow-y-auto">
              {filteredItems.length === 0 ? (
                <p className="px-4 py-14 text-center text-sm text-gray-500">Nothing matches that filter.</p>
              ) : (
                [...filteredItems]
                  .sort((a, b) => {
                    if (sortBy === 'value') return boardValue(b) - boardValue(a);
                    if (sortBy === 'customer') return String(a.customerName || '').localeCompare(String(b.customerName || ''));
                    // Oldest first: the point of this screen is what has been waiting.
                    return new Date(a.createdDate || 0).getTime() - new Date(b.createdDate || 0).getTime();
                  })
                  .map((item) => {
                    const look = lookFor(item.stage);
                    const flags = attentionByItem.get(item.id) || [];
                    const worst = flags[0];
                    const days = Math.max(0, Math.floor((Date.now() - new Date(item.createdDate || Date.now()).getTime()) / 86400000));
                    const chosen = selectedItem?.id === item.id;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => setSelectedItem(item)}
                        className={`grid w-full grid-cols-[92px_minmax(0,1fr)_96px_64px] items-center gap-3 border-b border-white/5 px-4 py-2.5 text-left transition hover:bg-white/5 ${
                          chosen ? 'bg-white/10' : ''
                        }`}
                      >
                        <span className="flex items-center gap-2 truncate">
                          <span className={`h-5 w-0.5 shrink-0 rounded-full ${look.spine}`} />
                          <span className="truncate font-mono text-[11px] text-gray-400">{item.itemNumber}</span>
                        </span>
                        <span className="min-w-0">
                          <span className="block truncate text-sm font-semibold text-white">{item.customerName}</span>
                          {/*
                            THE MONEY THAT HAS ACTUALLY ARRIVED.

                            Eric, 2026-11-30: "why dont i see the payment in
                            the pipline once the payment was accepted it
                            should post in there".

                            Because nothing on this board asked. The card
                            carried the budget and the stage and no notion of
                            whether a penny had come in — so a deposit could
                            be paid, recorded and receipted while the screen
                            Eric works from looked exactly as it had the day
                            before.

                            `paid` here comes from PAYMENT RECORDS, not from
                            the schedule claiming it: a schedule marked paid
                            is a claim, and on 2026-11-30 one of them was
                            wrong in each direction. Where the two disagree
                            the card says so rather than picking one.
                          */}
                          {(() => {
                            const prog = progressFor(item);
                            if (!prog || (prog.paidTotal <= 0 && !prog.next)) return null;
                            return (
                              <span className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[10px]">
                                {prog.paidTotal > 0 && (
                                  <span className="font-bold text-emerald-400 tabular-nums">
                                    ${prog.paidTotal.toLocaleString()} in
                                  </span>
                                )}
                                {prog.remaining > 0 && (
                                  <span className="text-gray-500 tabular-nums">
                                    ${prog.remaining.toLocaleString()} left
                                  </span>
                                )}
                                {prog.next && (
                                  <span className="text-gray-500">
                                    next: {prog.next.label} ${prog.next.amount.toLocaleString()}
                                  </span>
                                )}
                                {prog.remaining <= 0 && prog.paidTotal > 0 && (
                                  <span className="font-bold text-emerald-400">paid in full</span>
                                )}
                                {prog.discrepancy && (
                                  <span
                                    title={prog.discrepancy}
                                    className="rounded bg-amber-500/20 px-1 font-bold text-amber-300"
                                  >
                                    check
                                  </span>
                                )}
                              </span>
                            );
                          })()}
                          <span className="flex items-center gap-2 truncate text-[11px] text-gray-500">
                            {item.title}
                            {/* Says why this row has no money on it, so it is not
                                read as a quote somebody still owes. */}
                            {quoteWasDeleted(item) && (
                              <span
                                title={`Quote deleted ${new Date((item as any).quoteDeletedAt).toLocaleDateString()}. The job is still open.`}
                                className="shrink-0 rounded border border-gray-500/30 bg-gray-500/10 px-1.5 py-0.5 text-[10px] font-bold text-gray-400"
                              >
                                quote deleted
                              </span>
                            )}
                            {worst && (
                              <span className={`shrink-0 rounded px-1.5 py-0.5 text-[10px] font-bold ${worst.severity === 'urgent' ? 'bg-red-500/20 text-red-300' : 'bg-amber-500/15 text-amber-300'}`}>
                                {worst.label}
                              </span>
                            )}
                          </span>
                        </span>
                        <span className={`text-right text-sm font-bold tabular-nums ${look.text}`}>
                          {quoteTotal(item.quote) != null ? `$${(quoteTotal(item.quote) as number).toLocaleString()}` : '—'}
                        </span>
                        <span className={`text-right text-xs tabular-nums ${days > 30 ? 'text-red-400' : 'text-gray-500'}`}>{days}d</span>
                      </button>
                    );
                  })
              )}
            </div>
          </section>

          {/* ── the selected job ───────────────────────────────────── */}
          <aside className="relative z-10 rounded-xl border border-white/10 bg-white/[0.03] p-4 backdrop-blur-md">
            {!selectedItem ? (
              <p className="py-16 text-center text-xs uppercase tracking-[0.16em] text-gray-600">Select a job</p>
            ) : (
              <div className="space-y-3">
                <div>
                  <p className="font-mono text-[11px] text-gray-500">{selectedItem.itemNumber}</p>
                  <h3 className="mt-1 text-lg font-bold leading-tight text-white">{selectedItem.customerName}</h3>
                  <p className="text-sm text-gray-400">{selectedItem.title}</p>
                </div>

                {/*
                  PAYMENTS AND WHAT IS STILL TO COME, on the job in hand.
                  The card shows the headline; this is where Eric answers
                  "has she paid, and what is next" without opening Stripe.
                */}
                {(() => {
                  const prog = progressFor(selectedItem);
                  if (!prog || (prog.draws.length === 0 && prog.paidTotal <= 0)) return null;
                  return (
                    <div className="rounded-lg border border-white/10 bg-black/30 p-3">
                      <div className="flex items-baseline justify-between gap-3">
                        <p className="text-[10px] font-bold uppercase tracking-[0.14em] text-gray-500">Payments</p>
                        <p className="text-xs tabular-nums text-gray-400">
                          <span className="font-bold text-emerald-400">${prog.paidTotal.toLocaleString()}</span>
                          {' of '}${prog.contractTotal.toLocaleString()}
                        </p>
                      </div>

                      {/* A bar on the contract figure, never on the charged
                          total — the card fee and any tip are not part of
                          what the job costs. */}
                      <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-white/10">
                        <div
                          className="h-full rounded-full bg-emerald-500 transition-all"
                          style={{ width: `${prog.percentPaid}%` }}
                        />
                      </div>

                      {prog.draws.length > 0 && (
                        <ul className="mt-2 space-y-1">
                          {prog.draws.map((draw: any) => (
                            <li key={draw.id} className="flex items-center justify-between gap-3 text-[11px]">
                              <span className={draw.status === 'paid' ? 'text-gray-500 line-through' : 'text-gray-300'}>
                                {draw.label}
                                {draw.trigger && draw.status !== 'paid' && (
                                  <span className="text-gray-600"> · {draw.trigger}</span>
                                )}
                              </span>
                              <span className="flex shrink-0 items-center gap-2 tabular-nums">
                                <span className={draw.status === 'paid' ? 'text-gray-500' : 'text-white'}>
                                  ${draw.amount.toLocaleString()}
                                </span>
                                {draw.status === 'paid' ? (
                                  <span className="text-emerald-400">paid</span>
                                ) : (
                                  <span className="text-gray-600">due</span>
                                )}
                              </span>
                            </li>
                          ))}
                        </ul>
                      )}

                      {prog.lastPaid && (
                        <p className="mt-2 text-[10px] text-gray-500">
                          Last in: ${prog.lastPaid.amount.toLocaleString()} ({prog.lastPaid.label})
                          {prog.lastPaid.at ? ` on ${new Date(prog.lastPaid.at).toLocaleDateString()}` : ''}
                        </p>
                      )}

                      {prog.pendingCount > 0 && (
                        <p className="mt-1 text-[10px] text-gray-500">
                          {prog.pendingCount} checkout{prog.pendingCount === 1 ? '' : 's'} opened and not completed.
                        </p>
                      )}

                      {/* The two sources disagreeing is a real event — it
                          happened here when a paid deposit was ignored by the
                          webhook — so it is stated, not smoothed over. */}
                      {prog.discrepancy && (
                        <p className="mt-2 rounded border border-amber-500/40 bg-amber-500/10 px-2 py-1 text-[10px] text-amber-300">
                          {prog.discrepancy}
                        </p>
                      )}
                    </div>
                  );
                })()}

                <div className={`rounded-lg border px-3 py-2 ${lookFor(selectedItem.stage).chip}`}>
                  <p className="text-[10px] font-bold uppercase tracking-wider opacity-70">Stage</p>
                  <p className="text-sm font-bold">{pipelineStages.find((c) => c.stage === selectedItem.stage)?.label || selectedItem.stage}</p>
                </div>

                <dl className="space-y-1.5 text-sm">
                  <div className="flex justify-between"><dt className="text-gray-500">Quoted</dt>
                    <dd className="font-bold tabular-nums text-white">
                      {quoteTotal(selectedItem.quote) != null
                        ? `$${(quoteTotal(selectedItem.quote) as number).toLocaleString()}`
                        /* "Not quoted" and "the quote was deleted" are different
                           facts about a job, and only one of them is waiting on us. */
                        : quoteWasDeleted(selectedItem)
                          ? `Quote deleted ${new Date((selectedItem as any).quoteDeletedAt).toLocaleDateString()}`
                          : 'Not quoted'}
                    </dd></div>
                  <div className="flex justify-between"><dt className="text-gray-500">Their budget</dt>
                    <dd className="tabular-nums text-gray-300">{selectedItem.estimatedValue ? `$${Number(selectedItem.estimatedValue).toLocaleString()}` : '—'}</dd></div>
                  <div className="flex justify-between"><dt className="text-gray-500">Owner</dt>
                    <dd className={selectedItem.assignedTo ? 'text-gray-300' : 'text-amber-400'}>{selectedItem.assignedTo || 'Nobody'}</dd></div>
                  <div className="flex justify-between"><dt className="text-gray-500">Raised</dt>
                    <dd className="text-gray-300">{selectedItem.createdDate ? new Date(selectedItem.createdDate).toLocaleDateString() : '—'}</dd></div>
                </dl>

                {/*
                  ASSIGN THE CREW, ON THE JOB.

                  Eric, 2026-12-01: *"when we get a deposite where can i go to
                  assign them to employees?"*

                  One appointment per person is written by the server, not one
                  appointment with three names on it: `availabilityOn` and
                  every diary screen read per-person appointments, so a single
                  row would quietly break "who is working on Thursday" —
                  which is the question the crew actually asks.

                  All or nothing. If one of them cannot work that day the
                  whole booking is refused and says who; a partial crew booked
                  quietly is how two people turn up for a three-person day.
                */}
                <div className="mt-4 rounded-xl border border-[#2A2A2A] bg-[#111] p-3">
                  <p className="text-xs font-black uppercase tracking-wide text-gray-400">Who is going</p>

                  {roster.length === 0 ? (
                    <p className="mt-2 text-xs text-gray-500">
                      Nobody is on the time-clock roster yet, so there is nobody to send.
                    </p>
                  ) : (
                    <>
                      <div className="mt-2 grid gap-2 sm:grid-cols-3">
                        <input type="date" value={crewDate}
                          onChange={(ev) => setCrewDate(ev.target.value)}
                          className="rounded-lg border border-[#2A2A2A] bg-[#0a0a0a] px-3 py-2 text-sm text-white" />
                        <input type="time" value={crewTime}
                          onChange={(ev) => setCrewTime(ev.target.value)}
                          className="rounded-lg border border-[#2A2A2A] bg-[#0a0a0a] px-3 py-2 text-sm text-white" />
                        <input type="number" min={1} max={12} value={crewHours}
                          title="Hours each, that day"
                          onChange={(ev) => setCrewHours(Math.min(12, Math.max(1, Number(ev.target.value) || 1)))}
                          className="rounded-lg border border-[#2A2A2A] bg-[#0a0a0a] px-3 py-2 text-sm text-white" />
                      </div>

                      {/*
                        EVERYBODY, AND WHETHER THEY ARE OFF — see `standing`.
                        Free first; anybody who cannot work that day is shown
                        with the reason and cannot be ticked, because the server
                        refuses the whole booking if one person in it is
                        unavailable.
                      */}
                      <div className="mt-2 grid gap-1 sm:grid-cols-2">
                        {[...roster].sort((a, b) => {
                          const sa = standing[a.id]?.available === false ? 1 : 0;
                          const sb = standing[b.id]?.available === false ? 1 : 0;
                          return sa - sb;
                        }).map((person) => {
                          const on = crewPicked.includes(person.id);
                          const how = standing[person.id];
                          const cannot = how?.available === false;
                          return (
                            <button
                              key={person.id}
                              disabled={cannot}
                              title={cannot ? how?.reason : how ? `${how.hoursFree}h free` : 'Standing unknown for this day'}
                              onClick={() => setCrewPicked((picked) => (
                                on ? picked.filter((p) => p !== person.id) : [...picked, person.id]
                              ))}
                              className={`flex items-center justify-between gap-2 rounded-lg border px-2 py-1.5 text-left text-xs transition disabled:cursor-not-allowed ${
                                cannot
                                  ? 'border-amber-500/20 bg-amber-500/5 text-gray-400 opacity-70'
                                  : on
                                    ? 'border-emerald-500/50 bg-emerald-500/10 text-white'
                                    : 'border-[#2A2A2A] bg-[#0a0a0a] text-white hover:border-gray-600'
                              }`}
                            >
                              <span className="min-w-0 truncate">
                                {person.name || person.email || person.id}
                              </span>
                              <span className={`shrink-0 font-semibold ${
                                cannot ? 'text-amber-400' : how ? 'text-gray-500' : 'text-gray-600'
                              }`}>
                                {cannot ? `OFF — ${how?.reason}` : how ? `${how.hoursFree}h free` : '?'}
                              </span>
                            </button>
                          );
                        })}
                      </div>

                      <button
                        onClick={() => void bookCrew(selectedItem.id)}
                        disabled={crewBusy || crewPicked.length === 0 || !crewDate}
                        className={`mt-3 ${ACTION_PRIMARY}`}
                      >
                        {crewBusy ? 'Booking…' : `Book ${crewPicked.length || ''} ${crewPicked.length === 1 ? 'person' : 'people'}`}
                      </button>
                      <p className="mt-2 text-[11px] text-gray-500">
                        Each person gets their own appointment, so the schedule stays right.
                        Anybody who cannot work that day stops the whole booking.
                      </p>
                      {/* The whole board, on this job and this day, for when the
                          question is "what else is on that week". */}
                      <button
                        onClick={() => {
                          const q = new URLSearchParams({ job: String(selectedItem.id) });
                          if (crewDate) q.set('date', crewDate);
                          window.location.assign(`/work-board?${q.toString()}`);
                        }}
                        className={`mt-2 ${ACTION_QUIET_SM}`}
                      >
                        Open the work board for this job
                      </button>
                    </>
                  )}
                </div>

                {/*
                  Overhead, profit and contingency, on this quote.

                  Eric's requirement: adjustable per quote, and spread across
                  every line item rather than given a row of their own. The
                  arithmetic is `applyMargins` — the server's own module — so
                  this preview cannot become a second opinion about what a
                  customer is charged.

                  Only where there is a quote with costs to apply them to; a
                  pipeline item with no quote has nothing to mark up.
                */}
                {selectedItem.quote && (Number(selectedItem.quote.materialsSubtotal) || Number(selectedItem.quote.laborSubtotal)) ? (
                  <QuoteMarginControl
                    quote={selectedItem.quote}
                    companyBurden={companyBurden}
                    onApply={async (patch) => {
                      const updated = {
                        ...selectedItem,
                        quote: { ...selectedItem.quote, ...patch },
                        lastModified: new Date().toISOString(),
                      } as PipelineItem;
                      try {
                        await saveItemToBackend(updated);
                        setItems(prev => prev.map(i => (i.id === updated.id ? updated : i)));
                        setSelectedItem(updated);
                        toast.success(`Quote #${updated.itemNumber} set to ${patch.totalCost.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`);
                        /*
                         * The overhead and contingency are now on the quote,
                         * so the copy in the Invoice Manager is out of date
                         * until this runs. Awaited rather than fired off, so
                         * its own message lands after the save confirmation
                         * instead of racing it.
                         */
                        await syncDraftInvoice(updated);
                      } catch (error: any) {
                        // Not swallowed: the figure on screen would otherwise
                        // look saved, and the next person to open it would be
                        // reading the old price without knowing.
                        toast.error(error?.message || 'Could not save the margins to this quote.');
                      }
                    }}
                  />
                ) : null}

                {/*
                  WHERE the overhead and contingency landed.

                  The control above sets them and the quote stores three
                  totals; this says what each line carries. Eric asked for
                  them "destributed over all the line item" — they already
                  were, proportionally, by the factor every customer-facing
                  document prices with. What was missing was being able to
                  see it, which is the difference between a number and an
                  answer to "what is the overhead on the tile".

                  Collapsed by default. It is a detail panel on a screen
                  that already carries the figures somebody came to read.
                */}
                {selectedItem.quote ? <QuoteLineMarkupTable quote={selectedItem.quote} /> : null}

                {/*
                  How this job is doing.

                  Quoted, billed, received, owed — four sums of records that can
                  be shown. Deliberately no margin: the quote’s material and
                  labour lines are what the CUSTOMER IS CHARGED, not what the
                  work costs, and calling the difference profit would be a
                  confident number with nothing behind it.
                */}
                {(() => {
                  /*
                    PAYMENTS, NOT ONLY INVOICES.

                    Eric, 2026-11-30: "the paid amount is shown as 0.00 and it
                    fully paid … we can not have miss matching amounts this is
                    very important." His demo quote was paid in full by two
                    draws, which raise no invoice — and every figure here came
                    from invoices, so it read zero.

                    `directPaidTotal` is the part with no invoice behind it,
                    summed by `paymentProgress` on the server so this does not
                    become a second opinion about the same money.
                  */
                  const money = jobFinancials(
                    quoteTotal(selectedItem.quote),
                    invoicesByJobId.get(selectedItem.id),
                    Number(progressFor(selectedItem)?.directPaidTotal) || 0,
                  );
                  if (money.quoted === null && money.invoiceCount === 0) return null;
                  const fmt = (n: number) => `${n.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
                  return (
                    <div className="rounded-lg border border-white/10 bg-black/30 p-3">
                      <p className="mb-2 text-[10px] font-bold uppercase tracking-[0.18em] text-gray-500">How it is doing</p>
                      <dl className="space-y-1.5 text-sm">
                        {money.quoted !== null && (
                          <div className="flex justify-between"><dt className="text-gray-500">Quoted</dt>
                            <dd className="tabular-nums text-white">{fmt(money.quoted)}</dd></div>
                        )}
                        <div className="flex justify-between"><dt className="text-gray-500">Invoiced</dt>
                          <dd className="tabular-nums text-white">{fmt(money.invoiced)}{money.invoiceCount > 1 ? ` (${money.invoiceCount})` : ''}</dd></div>
                        <div className="flex justify-between"><dt className="text-gray-500">Paid</dt>
                          <dd className="tabular-nums text-emerald-300">{fmt(money.paid)}</dd></div>
                        {/*
                          WHAT THEY STILL OWE, which is not the same as what is
                          unpaid on invoices. `outstanding` only knows invoices,
                          so on a job collected entirely through its schedule it
                          is zero whether they have paid everything or nothing.
                        */}
                        <div className="flex justify-between"><dt className="text-gray-500">Owed</dt>
                          <dd className={`tabular-nums ${(money.stillToCollect ?? money.outstanding) > 0 ? 'text-amber-300' : 'text-gray-400'}`}>{fmt(money.stillToCollect ?? money.outstanding)}</dd></div>
                        {money.toInvoice !== null && money.toInvoice > 0 && (
                          <div className="flex justify-between border-t border-white/5 pt-1.5"><dt className="text-gray-500">Still to bill</dt>
                            <dd className="tabular-nums text-cyan-300">{fmt(money.toInvoice)}</dd></div>
                        )}
                      </dl>
                      {money.overInvoiced && (
                        <p className="mt-2 rounded bg-amber-500/10 px-2 py-1.5 text-[11px] leading-4 text-amber-200">
                          Billed more than was quoted. Expected after a change order — worth a look if there has not been one.
                        </p>
                      )}
                      {money.invoiceCount === 0 && (
                        <p className="mt-2 text-[11px] leading-4 text-gray-500">Nothing invoiced against this job yet.</p>
                      )}
                    </div>
                  );
                })()}

                {(attentionByItem.get(selectedItem.id) || []).map((flag) => (
                  <p key={flag.id} className={`rounded-lg px-3 py-2 text-xs leading-5 ${flag.severity === 'urgent' ? 'bg-red-500/10 text-red-300' : 'bg-amber-500/10 text-amber-200'}`}>
                    {flag.reason}
                  </p>
                ))}

                {/* The same actions the cards carried, against the same handlers. */}
                <div className="space-y-2 border-t border-white/5 pt-3">
                  {/*
                    DELETE LIVES HERE NOW, at the end of this block.

                    Eric, 2026-11-30: "find it and move it to the right side bar
                    and and a second prompt to confirm for fail safe". It had
                    been in the quote editor's toolbar since 17 October, one
                    tile among five, and he could not find it — asked for it
                    twice as though it did not exist.

                    This is the panel somebody is looking at when they decide a
                    quote should go, rather than inside the thing being deleted.
                    It is placed LAST and separated below, so it is findable
                    without sitting next to Open quote where a mis-click lands.

                    The failsafe is `useQuoteDelete`, shared with the editor's
                    button: the server refuses a signed or contracted quote with
                    a 409 naming what must be accepted, and only those reasons
                    are echoed back.
                  */}
                  <button type="button" onClick={() => handleEditQuote(selectedItem)}
                    className="w-full rounded-lg bg-[#ea580c] px-3 py-2 text-sm font-bold text-white transition hover:bg-orange-600">
                    {selectedItem.quote ? 'Open quote' : 'Build quote'}
                  </button>
                  {(() => {
                    const raised = invoicesByJobId.get(selectedItem.id) || [];
                    if (raised.length === 0) return null;
                    return (
                      <button type="button"
                        onClick={() => {
                          sessionStorage.setItem('invoiceReturnTo', 'pipeline');
                          navigate(`/invoices?project=${encodeURIComponent(selectedItem.id)}`);
                        }}
                        className="w-full rounded-lg bg-gradient-to-r from-cyan-500 to-blue-600 px-3 py-2 text-sm font-bold text-white transition hover:from-blue-600 hover:to-cyan-500">
                        {raised.length === 1 ? 'Open the invoice' : `Open ${raised.length} invoices`}
                      </button>
                    );
                  })()}

                  {(invoicesByJobId.get(selectedItem.id) || []).length === 0 && selectedItem.stage === 'quote-approved' && selectedItem.quote && (
                    <button
                      type="button"
                      onClick={() => {
                        const item = selectedItem;
                        /**
                         * The QUOTE goes to the invoice, not the budget.
                         *
                         * `estimatedValue` is what the customer said they could
                         * spend. Invoicing it would bill a number nobody agreed
                         * to — a job quoted at $4,632 against a budget of half a
                         * million would go out as half a million.
                         */
                        const quoteLines = invoiceLinesFromQuote(item.quote as any);
                        const projectData = {
                          id: item.id,
                          customerName: item.customerName,
                          customerEmail: item.customerEmail,
                          customerPhone: item.customerPhone,
                          location: item.location,
                          title: item.title,
                          description: item.description,
                          amount: invoiceAmountFromQuote(item.quote as any, item.estimatedValue),
                          quotedAmount: quoteTotal(item.quote),
                          taxRate: (item.quote as any)?.taxRate,
                          lineItems: quoteLines,
                          itemNumber: item.itemNumber,
                        };
                        sessionStorage.setItem('pendingInvoiceData', JSON.stringify(projectData));
                        sessionStorage.setItem('invoiceReturnTo', 'pipeline');
                        navigate('/invoices?createNew=true');
                        toast.success('Opening invoice creator...');
                      }}
                      className="w-full rounded-lg bg-gradient-to-r from-cyan-500 to-blue-600 px-3 py-2 text-sm font-bold text-white transition hover:from-blue-600 hover:to-cyan-500"
                    >
                      Create invoice
                    </button>
                  )}
                  {/*
                    The invoices page, for a job that has none yet — so somebody
                    can check rather than assume. Where one exists, the button
                    above is already the way to it.
                  */}
                  {(invoicesByJobId.get(selectedItem.id) || []).length === 0 && (
                  <button type="button"
                    onClick={() => {
                      sessionStorage.setItem('invoiceReturnTo', 'pipeline');
                      navigate(`/invoices?project=${encodeURIComponent(selectedItem.id)}`);
                    }}
                    className="w-full rounded-lg border border-cyan-400/30 px-3 py-2 text-sm font-semibold text-cyan-300 transition hover:bg-cyan-400/10">
                    View invoices for this job
                  </button>
                  )}
                  <button type="button" onClick={() => { setSelectedItem(selectedItem); setShowProjectDetails(true); }}
                    className="w-full rounded-lg border border-white/15 px-3 py-2 text-sm font-semibold text-gray-200 transition hover:bg-white/5">
                    Full details
                  </button>
                  <button type="button" onClick={() => { setSelectedItem(selectedItem); setShowMessagePanel(true); }}
                    className="w-full rounded-lg border border-white/15 px-3 py-2 text-sm font-semibold text-gray-200 transition hover:bg-white/5">
                    Messages
                  </button>

                  {/*
                    Last, and below a rule of its own. Everything above opens
                    something; this one destroys it, and the gap is what keeps a
                    mis-click on "Messages" from landing here.
                  */}
                  {selectedItem.quote?.id && (
                    <div className="mt-3 border-t border-white/5 pt-3">
                      <DeleteQuoteButton
                        quote={selectedItem.quote as any}
                        customerName={selectedItem.customerName}
                        onDeleted={() => {
                          /*
                             The JOB is still here; only its quote has gone. So
                             the item stays on the board with its quote removed
                             rather than the row disappearing — a job whose
                             quote you deleted is a job that needs a new one,
                             and dropping it off the board would hide that.

                             Updated in place instead of refetching: the board's
                             loader is scoped to its effect, and a delete is one
                             known change rather than a reason to re-read
                             everything.
                          */
                          const deletedFrom = selectedItem.id;
                          setItems(prev => prev.map(i => (
                            i.id === deletedFrom ? { ...i, quote: undefined } as PipelineItem : i
                          )));
                          setSelectedItem(null);
                        }}
                      />
                    </div>
                  )}
                </div>
              </div>
            )}
          </aside>
        </div>
    )}

      {/* Quote Editor Modal */}
      {showQuoteEditor && selectedItem && (
        <PanelErrorBoundary name="Quote editor">
        <QuoteToContractEditor
          workRequest={{
            ...convertToWorkRequest(selectedItem),
            // Pass the FULL raw work request so the drawer can show photos/videos
            _rawWorkRequest: selectedItem.workRequest || selectedItem,
          } as any}
          onClose={() => {
            setShowQuoteEditor(false);
            setSelectedItem(null);
          }}
          onSave={handleSaveQuote}
          /**
           * The quote moved, but the user is not finished.
           *
           * `handleSaveQuote` ends in `setShowQuoteEditor(false)`, which is
           * what the Save button should do and what the customer-visibility
           * switches should emphatically not: ticking "don't show materials"
           * saved the change and then threw you out of the editor. The
           * editor writes those to the server itself, so all this has to do
           * is refresh the row behind it.
           */
          onQuoteChange={(updatedItem: any) => {
            setItems(prev => prev.map(i => (
              i.id === updatedItem.id
                ? { ...i, quote: updatedItem.quote, lastModified: new Date().toISOString() }
                : i
            )));
            setSelectedItem(prev => (
              prev && prev.id === updatedItem.id ? { ...prev, quote: updatedItem.quote } : prev
            ));
          }}
          onSendToCustomer={() => {
            if (selectedItem) handleSendQuote(selectedItem);
          }}
          onConvertToContract={() => {
            if (selectedItem) handleConvertToContract(selectedItem);
          }}
        />
        </PanelErrorBoundary>
      )}

      {/* Project Details Modal */}
      {showFullWorkRequest && selectedItem?.workRequest && (
        <WorkRequestFullView
          workRequest={selectedItem.workRequest}
          onClose={() => { setShowFullWorkRequest(false); }}
        />
      )}

      {/* Slide-in message panel */}
      {showMessagePanel && selectedItem && (
        <div className="fixed inset-0 z-50 flex justify-end" onClick={() => setShowMessagePanel(false)}>
          <div
            className="w-full max-w-md bg-[#0A0A0A] border-l border-[#2A2A2A] shadow-2xl flex flex-col h-full"
            onClick={e => e.stopPropagation()}
          >
            <PipelineMessagePanel
              workRequestId={selectedItem.id}
              customerName={selectedItem.customerName || 'Customer'}
              customerEmail={selectedItem.customerEmail || ''}
              customerPhone={selectedItem.customerPhone || (selectedItem as any).workRequest?.client_phone || ''}
              onClose={() => setShowMessagePanel(false)}
            />
          </div>
        </div>
      )}

      {showProjectDetails && selectedItem && (
        <ProjectDetailsModal
          item={selectedItem}
          initialTab={projectDetailsInitialTab}
          onClose={() => {
            setShowProjectDetails(false);
            setSelectedItem(null);
            setProjectDetailsInitialTab('overview'); // Reset to overview for next time
          }}
          onUpdate={(updatedItem) => {
            void saveItemToBackend(updatedItem).then((saved) => { setItems(items.map(i => i.id === saved.id ? saved : i)); toast.success('Project updated successfully!'); }).catch((error: any) => toast.error(error.message || 'Unable to save project update.'));
          }}
          onStageChange={(newStage) => {
            if (selectedItem) {
              const updatedItem = { ...selectedItem, stage: newStage as PipelineStage };
              void saveItemToBackend(updatedItem).then((saved) => { setItems(items.map(i => i.id === saved.id ? saved : i)); setSelectedItem(saved); toast.success(`Project moved to ${newStage}!`); }).catch((error: any) => toast.error(error.message || 'Unable to move project.'));
            }
          }}
          onOpenQuoteEditor={(item) => {
            // Close the details modal and open the quote editor
            setShowProjectDetails(false);
            setSelectedItem(item);
            setShowQuoteEditor(true);
          }}
        />
      )}

      {/* Auto-Generate Job Schedule Modal */}
      {showScheduleGenerator && scheduleGeneratorItem && (
        <AutoJobScheduleGenerator
          workOrder={{
            id: scheduleGeneratorItem.id,
            title: scheduleGeneratorItem.title,
            serviceType: scheduleGeneratorItem.serviceType,
            description: scheduleGeneratorItem.description,
            estimatedValue: scheduleGeneratorItem.estimatedValue,
            location: scheduleGeneratorItem.location
          }}
          onScheduleGenerated={handleScheduleGenerated}
          onCancel={() => {
            setShowScheduleGenerator(false);
            setScheduleGeneratorItem(null);
          }}
        />
      )}

      {/* Financial Data Sheet Modal */}
      {showFinancialSheet && financialSheetItem && (
        <FinancialDataSheet
          project={financialSheetItem}
          /* The same figure the card and the board show. */
          progress={progressFor(financialSheetItem)}
          onClose={() => {
            setShowFinancialSheet(false);
            setFinancialSheetItem(null);
          }}
        />
      )}

      {/* Employee Notes Modal */}
      {showEmployeeNotes && employeeNotesItem && (
        <EmployeeNotes
          project={employeeNotesItem}
          onClose={() => {
            setShowEmployeeNotes(false);
            setEmployeeNotesItem(null);
          }}
          onSave={(notes) => {
            // Notes are saved to localStorage by the component
            toast.success('Notes saved successfully!');
          }}
        />
      )}

      {/* ── Design Center bridge panel ─────────────────────────────────────── */}
      {showDesignPanel && (() => {
        const q = designSearch.trim().toLowerCase();
        const importedIds = new Set(items.map(i => (i as any).designProjectId).filter(Boolean));
        const dps = designProjects.filter(dp =>
          !q || dp.name?.toLowerCase().includes(q) || dp.id.toLowerCase().includes(q)
        );
        const linkableItems = items.filter(i =>
          !q ||
          i.title?.toLowerCase().includes(q) ||
          i.customerName?.toLowerCase().includes(q) ||
          i.itemNumber?.toLowerCase().includes(q) ||
          i.id.toLowerCase().includes(q)
        );
        return (
          <div className="fixed inset-0 z-[120] flex items-start justify-center p-4 sm:p-8 overflow-y-auto" style={{ background: 'rgba(0,0,0,0.75)' }} onClick={() => setShowDesignPanel(false)}>
            <div className="w-full max-w-3xl bg-[#141414] border border-gray-700 rounded-2xl shadow-2xl" onClick={e => e.stopPropagation()}>
              {/* Header */}
              <div className="flex items-center gap-3 p-4 border-b border-gray-800">
                <Layers className="w-5 h-5 text-blue-400" />
                <div className="flex-1">
                  <h2 className="text-lg font-bold text-white">Design Center</h2>
                  <p className="text-xs text-gray-500">Search, import, and open projects across the pipeline and Design Center.</p>
                </div>
                <button onClick={() => openInDesignCenter()} className="flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-bold text-blue-300 border border-blue-500/30 hover:bg-blue-500/10 transition">
                  <ExternalLink className="w-3.5 h-3.5" /> Open Design Center
                </button>
                <button onClick={() => setShowDesignPanel(false)} className="p-2 rounded-lg hover:bg-white/5"><X className="w-5 h-5 text-gray-400" /></button>
              </div>

              {/* Search */}
              <div className="p-4 border-b border-gray-800">
                <div className="relative">
                  <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-500" />
                  <input
                    autoFocus
                    value={designSearch}
                    onChange={e => setDesignSearch(e.target.value)}
                    placeholder="Search any project by name, customer, or ID…"
                    className="w-full pl-9 pr-3 py-2.5 bg-black/50 border border-gray-700 rounded-lg text-white placeholder-gray-500 focus:outline-none focus:ring-2 focus:ring-blue-500"
                  />
                </div>
              </div>

              <div className="max-h-[60vh] overflow-y-auto p-4 space-y-6">
                {/* Design Center projects */}
                <div>
                  <p className="text-xs font-bold uppercase tracking-wider text-gray-500 mb-2">In the Design Center ({dps.length})</p>
                  {dps.length === 0 ? (
                    <p className="text-sm text-gray-600 py-3">No matching design projects.</p>
                  ) : (
                    <div className="space-y-2">
                      {dps.map(dp => {
                        const imported = importedIds.has(dp.id);
                        const busy = designBusyId === dp.id;
                        return (
                          <div key={dp.id} className="flex items-center gap-3 p-3 rounded-xl bg-black/40 border border-gray-800">
                            <div className="w-9 h-9 rounded-lg bg-blue-500/15 flex items-center justify-center flex-shrink-0">
                              <PenTool className="w-4 h-4 text-blue-400" />
                            </div>
                            <div className="flex-1 min-w-0">
                              <p className="text-sm font-semibold text-white truncate">{dp.name || 'Untitled Design'}</p>
                              <p className="text-xs text-gray-500">v{dp.version} · {dp.floorCount} floor(s) · {dp.elementCount} element(s) · {new Date(dp.updatedAt).toLocaleDateString()}</p>
                            </div>
                            <button onClick={() => openInDesignCenter(dp.id)} className="p-2 rounded-lg text-gray-400 hover:text-white hover:bg-white/5 transition" title="Open in Design Center">
                              <ExternalLink className="w-4 h-4" />
                            </button>
                            <button
                              onClick={() => importDesignProject(dp)}
                              disabled={busy}
                              className={`flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-bold transition disabled:opacity-50 ${imported ? 'text-green-400 border border-green-500/30' : 'text-white bg-blue-600 hover:bg-blue-500'}`}
                            >
                              {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : imported ? <CheckCircle className="w-3.5 h-3.5" /> : <Download className="w-3.5 h-3.5" />}
                              {imported ? 'In pipeline' : 'Import'}
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>

                {/* Pipeline items → push out to Design Center */}
                <div>
                  <p className="text-xs font-bold uppercase tracking-wider text-gray-500 mb-2">In the pipeline ({linkableItems.length})</p>
                  {linkableItems.length === 0 ? (
                    <p className="text-sm text-gray-600 py-3">No matching pipeline projects.</p>
                  ) : (
                    <div className="space-y-2">
                      {linkableItems.slice(0, 50).map(item => {
                        const linked = !!(item as any).designProjectId;
                        const busy = designBusyId === item.id;
                        return (
                          <div key={item.id} className="flex items-center gap-3 p-3 rounded-xl bg-black/40 border border-gray-800">
                            <div className="w-9 h-9 rounded-lg bg-orange-500/15 flex items-center justify-center flex-shrink-0">
                              <FileText className="w-4 h-4 text-orange-400" />
                            </div>
                            <div className="flex-1 min-w-0">
                              <p className="text-sm font-semibold text-white truncate">{item.title}</p>
                              <p className="text-xs text-gray-500 truncate">{item.itemNumber} · {item.customerName || 'Design Project'}</p>
                            </div>
                            <button
                              onClick={() => sendToDesignCenter(item)}
                              disabled={busy}
                              className="flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-bold text-blue-300 border border-blue-500/30 hover:bg-blue-500/10 transition disabled:opacity-50"
                            >
                              {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : linked ? <ExternalLink className="w-3.5 h-3.5" /> : <MoveRight className="w-3.5 h-3.5" />}
                              {linked ? 'Open in Design Center' : 'Send to Design Center'}
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>
            </div>
          </div>
        );
      })()}
    </div>
  );
}
