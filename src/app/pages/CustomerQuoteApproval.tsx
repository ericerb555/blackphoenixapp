/**
 * Customer Quote Approval Page
 * 
 * This is what a customer sees when they receive a quote and can approve it.
 * After approval, they'll see the contract and payment schedule.
 */

import { toast } from 'sonner';
import { useState, useEffect, useRef } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { publicAnonKey } from '../utils/supabase/info';
import { authedHeadersOrAnon } from "../utils/authHeaders";
/**
 * Reused rather than rewritten: it returns null for a date it cannot parse,
 * which is exactly what a quote with no `validUntil` needs — this page used to
 * print "Invalid Date" at a customer.
 */
import { formatDate } from '../components/documents/quoteMath';
/**
 * Reading a stored quote lives next to `quoteMath` and not in here, because it
 * decides what a customer is told their job costs and the test runner strips
 * types from `.ts` only. See the note at the top of that file for what it
 * replaced — this page held a complete fictional kitchen renovation as its
 * initial state and merged the real quote over the top of it.
 */
import { readQuote, splitPayment, text, DEPOSIT_RATE, type Quote } from '../components/documents/quoteRead';
/**
 * The discount arrives with the quote, resolved by the server.
 *
 * This page used to load a membership record itself and work the percentage
 * out here, falling back to a `localStorage` value the customer owned — so a
 * paying subscriber often got nothing while anyone editing one browser value
 * took 15% off. The figure now comes down with the quote, computed from the
 * plan the payment actually granted plus any grants aimed at this customer,
 * and this page only displays it.
 */
interface ResolvedDiscount {
  percent: number;
  capped?: boolean;
  components?: Array<{ source: string; percent: number; why: string }>;
}
import {
  CheckCircle, X, DollarSign, Calendar, User, MapPin, Phone, Mail,
  FileText, Clock, Package, Users, Download, CreditCard, Shield,
  ArrowRight, Check, ChevronDown, ChevronRight, Building, AlertCircle,
  Sparkles, TrendingUp, Zap, Star, Award
} from 'lucide-react';
import { API_BASE_URL } from '../lib/apiConfig';
import { labourDiscountAmount } from '../../../supabase/functions/server/discounts.ts';
import { CARD_FEE_NOTICE } from '../lib/cardFee';

interface PaymentScheduleItem {
  id: string;
  type: 'deposit' | 'milestone' | 'progress' | 'completion';
  description: string;
  percentage: number;
  amount: number;
  dueDate?: string;
  milestone?: string;
  status: 'pending' | 'paid' | 'overdue';
}


export default function CustomerQuoteApproval() {
  const [loading, setLoading] = useState(true);
  const [tokenRecord, setTokenRecord] = useState<any>(null);
  const [alreadySigned, setAlreadySigned] = useState(false);

  // Signature state
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [isDrawing, setIsDrawing] = useState(false);
  const [signatureMode, setSignatureMode] = useState<'draw' | 'type'>('draw');
  const [typedName, setTypedName] = useState('');
  const [hasSigned, setHasSigned] = useState(false);
  const [signing, setSigning] = useState(false);
  const [approved, setApproved] = useState(false);

  // Load quote from token in URL
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const token = params.get('token');

    // No token, no quote. This used to fall through to the fictional one, with
    // a working Approve button under it.
    if (!token) {
      setLoadError('This page needs the link from your quote email.');
      setLoading(false);
      return;
    }

    let live = true;
    // Deliberately the anon key. The share token IS the credential here — a
    // customer follows this link from an email to approve their quote, and
    // requiring them to be signed in would defeat the point of sending it.
    fetch(`${API_BASE_URL}/make-server-3eae23a6/quotes/by-token/${token}`, {
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${publicAnonKey}` },
    })
      // Read the body either way: a 404 carries the server's own sentence for
      // invalid, expired and revoked, and showing that is better than inventing
      // a message here. `r.ok ? r.json() : null` threw the sentence away.
      .then(async (r) => ({ ok: r.ok, data: await r.json().catch(() => null) }))
      .then(({ ok, data }) => {
        if (!live) return;

        if (!ok || !data?.quote) {
          setLoadError(text(data?.error) || 'This quote link is invalid or has expired.');
          setLoading(false);
          return;
        }

        setTokenRecord(data.quote);
        // Absent when the server could not resolve one, which means no
        // discount rather than a remembered one.
        setDiscount(data.discount || null);
        /*
         * Whether the saving is ITEMISED. The discount above still decides
         * what is owed either way — hiding the row must never change the
         * price, or the column stops matching the total.
         */
        setItemiseDiscount(data.discountItemised !== false);
        if (data.quote.status === 'approved') setAlreadySigned(true);
        setQuote(readQuote(data.quote));
        setLoading(false);
      })
      .catch(() => {
        if (!live) return;
        // A failure to reach the server is not an invalid link, and saying so
        // stops somebody binning a quote because their train went into a
        // tunnel.
        setLoadError('We could not load your quote just now. Check your connection and try again.');
        setLoading(false);
      });

    return () => { live = false; };
  }, []);

  // Canvas drawing helpers
  const startDraw = (e: React.MouseEvent | React.TouchEvent) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    setIsDrawing(true);
    const ctx = canvas.getContext('2d')!;
    const rect = canvas.getBoundingClientRect();
    const x = 'touches' in e ? e.touches[0].clientX - rect.left : e.clientX - rect.left;
    const y = 'touches' in e ? e.touches[0].clientY - rect.top : e.clientY - rect.top;
    ctx.beginPath();
    ctx.moveTo(x, y);
  };
  const draw = (e: React.MouseEvent | React.TouchEvent) => {
    if (!isDrawing) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d')!;
    const rect = canvas.getBoundingClientRect();
    const x = 'touches' in e ? e.touches[0].clientX - rect.left : e.clientX - rect.left;
    const y = 'touches' in e ? e.touches[0].clientY - rect.top : e.clientY - rect.top;
    ctx.lineTo(x, y);
    ctx.strokeStyle = '#ea580c';
    ctx.lineWidth = 2.5;
    ctx.lineCap = 'round';
    ctx.stroke();
    setHasSigned(true);
  };
  const endDraw = () => setIsDrawing(false);
  const clearSignature = () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    canvas.getContext('2d')!.clearRect(0, 0, canvas.width, canvas.height);
    setHasSigned(false);
  };

  /**
   * Open the deposit checkout. One handler, two buttons.
   *
   * Eric, 2026-11-29: "once that is recieved it will be a signed quote". So
   * this is offered BEFORE approval as the way to accept, and after approval
   * as the way to get started — the same request either way, because what
   * makes it an acceptance is the server seeing the money land, not which
   * button was pressed.
   *
   * THE FIGURE IS NOT SENT. The server prices the deposit from the stored
   * quote through `quoteDepositPrice.ts`, preferring the payment schedule the
   * customer was shown over a percentage of a total. This page used to post
   * `depositAmount` and the route charged what arrived, so anyone with the
   * developer tools open could have paid a one-dollar deposit on a
   * ten-thousand-dollar job.
   */
  /**
   * ANY DRAW, FROM THE SAME LINK.
   *
   * Eric, 2026-11-29: "yes do the link for the final payment too then i can
   * test it".
   *
   * `drawId` names a scheduled payment. Omitted, the behaviour is exactly
   * what it was — the deposit — so the two buttons above and below the
   * signature block are unchanged.
   *
   * THE FIGURE IS STILL NOT SENT, and neither is the description any more.
   * The server reads the draw off the stored schedule (`quoteDrawPrice.ts`)
   * and composes the line the customer sees on the Stripe page itself, so
   * both the amount and the business name come from the record rather than
   * from this page.
   */
  /**
   * WHAT IT COSTS, BEFORE THE CARD. Two steps, on purpose.
   *
   * Eric, 2026-11-30: "please make sure the customer is agreeing to pay cc
   * fee if paying with the cards."
   *
   * Agreement means they were shown the surcharge and said yes to it, and
   * both halves have to be true. So this asks the server to PRICE the
   * payment first — `preview: true`, which creates no payment record and no
   * Stripe session — shows the figure it comes back with, and only sends a
   * checkout request once the box is ticked.
   *
   * The page never works the 3% out for itself. A browser that computed its
   * own surcharge could display one number while another was charged, which
   * is the whole reason pricing lives on the server; the agreement has to be
   * to the figure that will actually be taken.
   *
   * The route refuses a card charge without the tick — `CARD_FEE_NOTAGREED` —
   * so this is a real gate and not a decoration on one.
   */
  const [feeQuote, setFeeQuote] = useState<{
    drawId: string | null; drawLabel: string | null;
    amount: number; cardFee: number; chargedTotal: number; feeApplies: boolean;
    /* The fee in words, from the server — never assembled here, so a rate
       change cannot leave this page quoting the old one. */
    cardFeeLabel: string;
  } | null>(null);
  const [feeAgreed, setFeeAgreed] = useState(false);

  const tokenFromUrl = () => new URLSearchParams(window.location.search).get('token');

  /** Step one: what will this cost? Nothing is created. */
  const startPayment = async (drawId?: string | null) => {
    if (!quote) return;
    const token = tokenFromUrl();
    if (!token) {
      toast.error('This page needs the link from your quote email.');
      return;
    }
    setPayingDeposit(true);
    try {
      const res = await fetch(
        `${API_BASE_URL}/make-server-3eae23a6/quotes/by-token/${encodeURIComponent(token)}/pay`,
        {
          method: 'POST',
          headers: await authedHeadersOrAnon(publicAnonKey),
          body: JSON.stringify({ preview: true, ...(drawId ? { drawId } : {}) }),
        },
      );
      const data = await res.json().catch(() => ({} as any));
      if (!res.ok || !data?.success) {
        toast.error(data?.error || 'We could not work out that payment just now.');
        return;
      }
      setFeeAgreed(false);
      setFeeQuote({
        drawId: data.drawId ?? drawId ?? null,
        drawLabel: data.drawLabel ?? null,
        amount: Number(data.amount) || 0,
        cardFee: Number(data.cardFee) || 0,
        chargedTotal: Number(data.chargedTotal) || 0,
        feeApplies: data.feeApplies === true,
        cardFeeLabel: String(data.cardFeeLabel || ''),
      });
    } catch (error: any) {
      toast.error(error?.message || 'We could not reach the payment service just now.');
    } finally {
      setPayingDeposit(false);
    }
  };

  /** Step two: they have seen the total and agreed to the fee. */
  const confirmPayment = async () => {
    if (!feeQuote) return;
    const token = tokenFromUrl();
    if (!token) {
      toast.error('This page needs the link from your quote email.');
      return;
    }
    if (feeQuote.feeApplies && !feeAgreed) {
      toast.error('Please confirm you agree to the card processing fee.');
      return;
    }
    setPayingDeposit(true);
    try {
      const res = await fetch(
        `${API_BASE_URL}/make-server-3eae23a6/quotes/by-token/${encodeURIComponent(token)}/pay`,
        {
          method: 'POST',
          headers: await authedHeadersOrAnon(publicAnonKey),
          body: JSON.stringify({
            ...(feeQuote.drawId ? { drawId: feeQuote.drawId } : {}),
            /* The agreement, recorded server-side on the payment with the
               rate and the figure — a tick that lives only in this browser
               proves nothing later. */
            ...(feeQuote.feeApplies
              ? { cardFeeConsent: { agreed: true, shownTotal: feeQuote.chargedTotal } }
              : {}),
          }),
        },
      );
      const data = await res.json().catch(() => ({} as any));
      /* `checkoutUrl` is what the route returns; `url` is kept because an
         older build answered under that name and a customer mid-payment is
         the worst moment to find out which. */
      const nextUrl = data.checkoutUrl || data.url;
      if (nextUrl) { window.location.href = nextUrl; return; }
      toast.error(data.error || 'Payment setup in progress — we will send you a payment link shortly');
    } catch (error: any) {
      toast.error(error?.message || 'We could not open the secure checkout just now.');
    } finally {
      setPayingDeposit(false);
    }
  };

  /* The buttons below still call one thing. */
  const payDraw = startPayment;

  const payDeposit = () => payDraw(null);

  const handleSign = async (decision: 'approved' | 'rejected' = 'approved') => {
    const params = new URLSearchParams(window.location.search);
    const token = params.get('token');
    /**
     * No token, no decision to record.
     *
     * What was here announced *"Quote approved! We'll be in touch shortly."*
     * and set the signed state, having sent nothing anywhere — a customer told
     * their quote was approved when no such thing had happened. It was labelled
     * "Demo mode" and reachable by anybody opening this page without a link.
     *
     * Unreachable now that a missing token renders the refusal instead, and
     * removed rather than left: a function that reports success for work it did
     * not do is the same failure as the fictional quote, in a different shape.
     */
    if (!token) {
      toast.error('This page needs the link from your quote email.');
      return;
    }

    if (decision === 'approved' && !hasSigned && !typedName.trim()) {
      toast.error('Please sign or type your name to approve');
      return;
    }

    setSigning(true);
    try {
      const signatureData = signatureMode === 'draw' && canvasRef.current
        ? canvasRef.current.toDataURL('image/png')
        : null;

      const res = await fetch(
        `${API_BASE_URL}/make-server-3eae23a6/quotes/by-token/${token}/sign`,
        {
          method: 'POST',
          headers: await authedHeadersOrAnon(publicAnonKey),
          body: JSON.stringify({
            signatureData,
            signerName: typedName || (tokenRecord?.clientName || 'Customer'),
            signedAt: new Date().toISOString(),
            decision,
          }),
        }
      );

      if (res.ok) {
        if (decision === 'approved') {
          setApproved(true);
          toast.success('Quote approved and signed! We\'ll contact you shortly to schedule.');
          /**
           * Telling the office happens on the server, in the route that just
           * recorded the approval.
           *
           * What was here called `sendApprovedQuoteNotification(quote, name)`
           * — a function that takes one argument and returns nothing — and
           * then `.catch()` on the nothing. That threw a TypeError every
           * time, which the outer catch turned into an error toast, so a
           * customer who had just successfully approved their quote was
           * immediately told it had failed.
           *
           * It would not have worked even without the crash: it wrote the
           * alert to `localStorage` on THIS device — the customer's — so the
           * office was never going to see it.
           */
        } else {
          toast.info('Quote rejected. We\'ll reach out to discuss alternatives.');
        }
      } else {
        toast.error('Failed to submit — please try again');
      }
    } catch (err: any) {
      toast.error(err.message);
    }
    setSigning(false);
  };

  /**
   * The quote this link is for, or null until it has been read.
   *
   * WHAT WAS HERE, AND WHY IT MATTERED
   *
   * A complete fictional job, as the initial state: John Smith,
   * john.smith@email.com, a kitchen renovation at 123 Main St Springfield,
   * $10,200 of white shaker cabinets, Kashmir White granite, four labour roles,
   * a seven-step kitchen process and a $27,173 total.
   *
   * The real quote was then merged OVER the top of it, field by field, with
   * `|| prev` on every line — so any field the record did not carry fell back
   * to the fiction. A quote with no `materials` array displayed granite
   * countertops. And `address`, `processSteps`, `taxRate`, `validUntil` and
   * `generatedAt` were not in the merge at all, so even a perfectly good quote
   * showed Springfield, seven kitchen steps and an April 2026 expiry.
   *
   * `loading` was set but never read, and the fetch discarded failures
   * (`r.ok ? r.json() : null`). So an invalid, expired or revoked link — and a
   * network error, and no token at all — left the whole invention on screen,
   * with an Approve button under it and nothing anywhere to say it was not this
   * customer's quote.
   *
   * It is null now. The page renders nothing until the token resolves, a
   * refusal when it does not, and a field the record does not carry is absent
   * rather than inherited.
   */
  const [quote, setQuote] = useState<Quote | null>(null);
  /**
   * Why the quote could not be shown.
   *
   * The server answers invalid, expired and revoked with one sentence on
   * purpose — *"'Expired' would confirm the link was once real, which is
   * information a stranger guessing should not be given"* — so this displays
   * what it said rather than deciding anything itself.
   */
  const [loadError, setLoadError] = useState<string | null>(null);

  // Sent with the quote by the server. Nothing here decides it.
  const [discount, setDiscount] = useState<ResolvedDiscount | null>(null);
  const [itemiseDiscount, setItemiseDiscount] = useState(true);
  const [payingDeposit, setPayingDeposit] = useState(false);
  const discountPct = Number(discount?.percent || 0);
  /*
   * What the customer is SHOWN about the saving, as opposed to what they are
   * charged.  keeps deciding the money below; this only governs
   * the three places the saving is spelled out.
   */
  const showDiscountLine = discountPct > 0 && itemiseDiscount;
  /**
   * THE DISCOUNT COMES OFF LABOUR, AND OFF NOTHING ELSE.
   *
   * Eric: "the discount only comes off labor, not materials."
   *
   * It used to be taken on materials plus labour, which discounted goods we
   * buy in at whatever the supplier charged — margin we do not have to give
   * away and, on a material-heavy job, most of the discount. Our own work is
   * the thing a membership earns money off.
   *
   * It also keeps the figure from rising when the markup moved into the line
   * prices. Ten per cent of a labour line that now reads $7,500 is $750,
   * where ten per cent of materials-plus-labour at the old cost figures was
   * $1,000 — so this is less than a subscriber used to get, not more, which
   * is the direction a change to somebody else’s discount may safely go.
   *
   * Taken on the figure the customer can SEE, so the percentage divides into
   * the labour row above it. A discount worked out against a number not on
   * the page is the arithmetic hole this whole change set exists to close.
   */
  const discountAmount = labourDiscountAmount(quote?.laborSubtotal, discountPct);
  /*
   * Hours spent from their maintenance plan come off too, after the
   * percentage — the order is stated in planHoursOnQuote.ts. Always shown:
   * the hours left a bank they pay for, and that is their property.
   */
  const planHours = (quote as any)?.planHours && Number((quote as any).planHours.amount) > 0
    ? (quote as any).planHours as { planName: string; hours: number; amount: number }
    : null;
  const discountedTotal = Math.max(0,
    (quote?.totalCost || 0) - discountAmount - (Number(planHours?.amount) || 0));

  /**
   * What the customer is asked to pay, and when.
   *
   * WHAT WAS HERE
   *
   * Four hardcoded installments — $8,152, $6,793, $6,793 and $5,435 — being
   * 30/25/25/20 of the fictional $27,173 above, with milestones describing
   * somebody else's job: *"After demolition and rough-in complete"*,
   * *"Cabinets & Countertops Installed"*. They were shown under a heading
   * reading "Your project cost of $X will be paid in 4 installments", in the
   * one section of this page that defaults to expanded.
   *
   * Nothing backed them. There is no payment schedule on a quote record and no
   * milestone policy anywhere in the codebase — `grep` finds `paymentSchedule`
   * in five browser files and zero server ones.
   *
   * WHAT IS HERE INSTEAD
   *
   * The two figures that are real: the deposit this page's own checkout button
   * charges, and the balance. Both computed from the total the customer is
   * being shown, which is the discounted one — the old code took 30% of
   * `quote.totalCost` while the page crossed that number out and displayed
   * `discountedTotal` as the project cost, so a subscriber was asked for a
   * deposit on a price we had just told them they were not paying.
   *
   * No invented triggers and no invented dates. When a quote record carries a
   * real schedule, this is where it goes.
   */
  const { deposit: depositAmount, balance: balanceAmount } = splitPayment(discountedTotal);

  // No effect here any more. Asking the server a second question about who
  // this customer is would be a second chance to get a different answer;
  // the discount comes down with the quote it applies to.

  const [showContract, setShowContract] = useState(false);
  const [expandedSections, setExpandedSections] = useState({
    materials: false,
    labor: false,
    process: false,
    payment: true
  });

  const [contractType, setContractType] = useState<'standard' | 'soroban-smart-contract'>('standard');

  /**
   * The two stages that are real, derived from this quote's own total.
   *
   * See the note on `depositAmount` for what was here. `dueDate` and
   * `milestone` are deliberately left off: a date nobody has agreed and a
   * trigger nobody wrote down are the two fields that made the old schedule
   * read as a commitment.
   */
  /**
   * THE QUOTE'S OWN SCHEDULE WHEN IT HAS ONE — 2026-11-21.
   *
   * The note above ends "when a quote record carries a real schedule, this
   * is where it goes", and this is that. The editor builds a deposit and a
   * draw per phase that sum to the contract total to the cent, and
   * `customerQuoteView` now passes them down when the quote says the
   * customer may see them.
   *
   * The two-stage deposit and balance below is still the fallback, because
   * most quotes have no schedule and a customer has to be told something
   * about when money is due. What it must never do is BOTH: a page showing
   * the real draws and a synthetic deposit underneath would be two different
   * answers to the same question.
   *
   * The percentage is computed from the amount rather than stored, because
   * the schedule is built in money — the percentage is a reading aid, and
   * deriving it keeps it honest when a draw is edited by hand.
   */
  /*
   * `readQuote` carries these now. It did not, and this line read
   * `(quote as any).paymentSchedule` off an object that never had it — so the
   * real draws were always empty and the synthetic 30/70 split below always
   * won, on every quote, however many stages it really had.
   */
  const storedDraws = quote?.paymentSchedule ?? [];

  /**
   * The next payment actually owed, with the id the SERVER knows it by.
   *
   * Read off `storedDraws` and not off `paymentSchedule` below, deliberately:
   * that list renumbers everything `draw-1`, `draw-2` for React keys, and
   * posting one of those as a `drawId` would be a payment against an id no
   * schedule holds. The route refuses an unknown id rather than charging the
   * wrong draw, so this would have failed loudly — but it would have failed.
   *
   * Nothing here decides the amount. The figure shown is the stored one and
   * the figure charged is priced again by `quoteDrawPrice.ts` from the same
   * record; this only decides which button to offer.
   */
  const nextDraw = storedDraws.find((d) =>
    String(d?.status || 'pending') !== 'paid' && (Number(d?.amount) || 0) > 0 && String(d?.id || '').trim(),
  );
  const paidDraws = storedDraws.filter((d) => String(d?.status || '') === 'paid');
  const allDrawsPaid = storedDraws.length > 0 && paidDraws.length === storedDraws.length;

  const paymentSchedule: PaymentScheduleItem[] = storedDraws.length
    ? storedDraws.map((draw, i) => ({
        id: `draw-${i + 1}`,
        type: i === 0 && /deposit/i.test(String(draw.label || '')) ? 'deposit'
          : i === storedDraws.length - 1 ? 'completion' : 'progress',
        description: String(draw.label || 'Payment'),
        percentage: discountedTotal > 0
          ? Math.round(((Number(draw.amount) || 0) / discountedTotal) * 100)
          : 0,
        amount: Number(draw.amount) || 0,
        milestone: String(draw.trigger || '') || undefined,
        status: draw.status === 'paid' ? 'paid' : 'pending',
      }))
    : [
        {
          id: 'deposit',
          type: 'deposit',
          description: 'Deposit — secures your materials and your place in the schedule',
          percentage: Math.round(DEPOSIT_RATE * 100),
          amount: depositAmount,
          status: 'pending',
        },
        {
          id: 'balance',
          type: 'completion',
          description: 'Balance — due as the work completes',
          percentage: 100 - Math.round(DEPOSIT_RATE * 100),
          amount: balanceAmount,
          status: 'pending',
        },
      ];

  const handleApprove = () => {
    if (!quote) return;
    setQuote({ ...quote, approvalStatus: 'approved' });
    toast.success('Quote Approved!', {
      description: 'Your contract is being generated...'
    });
    
    /**
     * Nothing is announced here, because nothing has been approved yet.
     *
     * This is the step that reveals the contract; the approval is recorded
     * further down, when the customer signs. What was here wrote an "approved"
     * alert into this browser's localStorage — so it told the office nothing,
     * and it said it at a moment when the customer had not yet agreed to
     * anything. The office is told by the server when the signature lands.
     */
    
    // Simulate contract generation
    setTimeout(() => {
      setShowContract(true);
      toast.success('Contract Generated!', {
        description: 'Review your contract and payment schedule below'
      });
    }, 2000);
  };

  const handleReject = () => {
    if (!quote) return;
    toast.error('Quote rejected. We\'ll contact you to discuss revisions.');
    setQuote({ ...quote, approvalStatus: 'rejected' });
  };

  const toggleSection = (section: string) => {
    setExpandedSections({
      ...expandedSections,
      [section]: !expandedSections[section]
    });
  };

  /**
   * Nothing is rendered until the link has been resolved.
   *
   * These three returns are what makes the removal of the fictional quote
   * complete: without them an unresolved page renders its empty state, which is
   * a different wrong answer rather than no answer.
   */
  if (loading) {
    return (
      <div className="min-h-screen bg-[#0A0A0A] flex items-center justify-center px-6">
        <div className="text-center">
          <div className="w-12 h-12 mx-auto mb-4 rounded-full border-2 border-[#2A2A2A] border-t-[#ea580c] animate-spin" />
          <p className="text-gray-400">Loading your quote…</p>
        </div>
      </div>
    );
  }

  if (!quote) {
    return (
      <div className="min-h-screen bg-[#0A0A0A] flex items-center justify-center px-6">
        <div className="max-w-md w-full bg-[#1A1A1A] border border-[#2A2A2A] rounded-2xl p-8 text-center">
          <div className="w-14 h-14 mx-auto mb-5 rounded-2xl bg-amber-500/10 border border-amber-500/30 flex items-center justify-center">
            <AlertCircle className="w-7 h-7 text-amber-400" />
          </div>
          <h1 className="text-2xl font-bold text-white mb-3">We can't show this quote</h1>
          <p className="text-gray-400 mb-6">{loadError || 'This quote link is invalid or has expired.'}</p>
          <p className="text-sm text-gray-500">
            Quote links expire after 30 days. If yours has run out, reply to the email it came in
            and we'll send a fresh one.
          </p>
        </div>
      </div>
    );
  }

  if (quote.approvalStatus === 'pending') {
    return (
      <div className="min-h-screen bg-[#0A0A0A]">
        {/* Header */}
        <div className="bg-gradient-to-r from-[#ea580c] to-orange-700 border-b border-orange-600">
          <div className="max-w-5xl mx-auto px-6 py-8">
            <div className="flex items-center gap-3 mb-4">
              <div className="w-12 h-12 rounded-xl bg-white/10 backdrop-blur-sm flex items-center justify-center">
                <FileText className="w-6 h-6 text-white" />
              </div>
              <div>
                <h1 className="text-3xl font-bold text-white">Quote for Review</h1>
                {quote.quoteNumber && (
                  <p className="text-orange-100">Quote #{quote.quoteNumber}</p>
                )}
              </div>
            </div>
            <div className="flex items-center gap-6 text-white/90 text-sm">
              {/*
                `formatDate` returns null for a date it cannot parse, which is
                what every quote with no `validUntil` produced here — the old
                line rendered "Valid until Invalid Date", and before that it
                rendered the mock's April 2026 on every real quote.
              */}
              {formatDate(quote.validUntil) && (
                <span className="flex items-center gap-2">
                  <Clock className="w-4 h-4" />
                  Valid until {formatDate(quote.validUntil)}
                </span>
              )}
              <span className="flex items-center gap-2">
                <Building className="w-4 h-4" />
                Professional Contracting Services
              </span>
            </div>
          </div>
        </div>

        {/* Content */}
        <div className="max-w-5xl mx-auto px-6 py-8">
          {/* Project Info */}
          <div className="bg-[#1A1A1A] border border-[#2A2A2A] rounded-2xl p-6 mb-6">
            <h2 className="text-2xl font-bold text-white mb-4">
              {quote.projectTitle || 'Your project'}
            </h2>
            {quote.projectDescription && (
              <p className="text-gray-400 mb-6">{quote.projectDescription}</p>
            )}

            {/* Each block appears only where the record has something to put in
                it. An empty "Project Location" heading over a blank line is how
                the old merge advertised that it had nothing. */}
            {/* Stacked on a phone: an email address has no space to break
                at, so in a 140px column it breaks mid-word or runs out of
                the card. */}
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              {(quote.customerName || quote.customerEmail || quote.customerPhone) && (
                <div className="flex items-start gap-3">
                  <User className="w-5 h-5 text-[#ea580c] mt-0.5" />
                  <div>
                    <div className="text-sm text-gray-500">Customer</div>
                    {quote.customerName && (
                      <div className="text-white font-medium">{quote.customerName}</div>
                    )}
                    {quote.customerEmail && (
                      <div className="break-all text-sm text-gray-400">{quote.customerEmail}</div>
                    )}
                    {quote.customerPhone && (
                      <div className="text-gray-400 text-sm">{quote.customerPhone}</div>
                    )}
                  </div>
                </div>
              )}
              {quote.address && (
                <div className="flex items-start gap-3">
                  <MapPin className="w-5 h-5 text-[#ea580c] mt-0.5" />
                  <div>
                    <div className="text-sm text-gray-500">Project Location</div>
                    <div className="text-white font-medium">{quote.address}</div>
                  </div>
                </div>
              )}
            </div>
          </div>

          {/*
            A section with no rows is not shown.

            It used to be unconditional, which was invisible while the fictional
            quote guaranteed four materials, four labour roles and seven steps.
            On a real quote it would have rendered "Materials — 0 items" above
            an empty box, and a customer reading that reasonably concludes the
            job includes no materials.
          */}
          {quote.materials.length > 0 && (
          <div className="bg-[#1A1A1A] border border-[#2A2A2A] rounded-2xl mb-6 overflow-hidden">
            <button
              onClick={() => toggleSection('materials')}
              className="w-full flex items-center justify-between p-6 hover:bg-[#2A2A2A]/30 transition"
            >
              <div className="flex items-center gap-3">
                <Package className="w-5 h-5 text-[#ea580c]" />
                <h3 className="text-xl font-bold text-white">
                  {quote.linesAreMaterials ? 'Materials' : 'Items'}
                </h3>
                <span className="px-3 py-1 bg-[#ea580c]/20 text-[#ea580c] rounded-full text-sm font-semibold">
                  {quote.materials.length} {quote.materials.length === 1 ? 'item' : 'items'}
                </span>
              </div>
              {expandedSections.materials ? <ChevronDown className="w-5 h-5 text-gray-400" /> : <ChevronRight className="w-5 h-5 text-gray-400" />}
            </button>
            
            {expandedSections.materials && (
              <div className="border-t border-[#2A2A2A] p-6">
                <div className="space-y-3">
                  {quote.materials.map((item) => (
                    <div key={item.id} className="flex items-start justify-between p-4 bg-[#0A0A0A] rounded-lg">
                      <div className="flex-1">
                        <h4 className="text-white font-semibold mb-1">{item.name}</h4>
                        {item.description && (
                          <p className="text-gray-400 text-sm mb-2">{item.description}</p>
                        )}
                        {/* "Qty: 0  @ $0.00/" is what an unpriced or
                            quantity-less line used to render. Each part appears
                            only where there is a figure behind it. */}
                        <div className="flex items-center gap-4 text-sm">
                          {item.quantity > 0 && (
                            <span className="text-gray-500">Qty: {item.quantity} {item.unit}</span>
                          )}
                          {item.unitCost > 0 && (
                            <span className="text-gray-500">
                              @ ${item.unitCost.toFixed(2)}{item.unit ? `/${item.unit}` : ''}
                            </span>
                          )}
                          {item.category && (
                            <span className="px-2 py-1 bg-[#2A2A2A] text-gray-400 rounded text-sm">{item.category}</span>
                          )}
                        </div>
                      </div>
                      <div className="text-right">
                        <div className="text-xl font-bold text-white">${item.totalCost.toLocaleString()}</div>
                      </div>
                    </div>
                  ))}
                </div>
                <div className="mt-4 pt-4 border-t border-[#2A2A2A] flex justify-between items-center">
                  <span className="text-gray-400 font-semibold">
                    {quote.linesAreMaterials ? 'Materials Subtotal' : 'Subtotal'}
                  </span>
                  <span className="text-2xl font-bold text-white">${quote.materialsSubtotal.toLocaleString()}</span>
                </div>
              </div>
            )}
          </div>
          )}

          {/* Labor */}
          {quote.labor.length > 0 && (
          <div className="bg-[#1A1A1A] border border-[#2A2A2A] rounded-2xl mb-6 overflow-hidden">
            <button
              onClick={() => toggleSection('labor')}
              className="w-full flex items-center justify-between p-6 hover:bg-[#2A2A2A]/30 transition"
            >
              <div className="flex items-center gap-3">
                <Users className="w-5 h-5 text-[#ea580c]" />
                <h3 className="text-xl font-bold text-white">Labor</h3>
                <span className="px-3 py-1 bg-[#ea580c]/20 text-[#ea580c] rounded-full text-sm font-semibold">
                  {quote.labor.length} {quote.labor.length === 1 ? 'role' : 'roles'}
                </span>
              </div>
              {expandedSections.labor ? <ChevronDown className="w-5 h-5 text-gray-400" /> : <ChevronRight className="w-5 h-5 text-gray-400" />}
            </button>
            
            {expandedSections.labor && (
              <div className="border-t border-[#2A2A2A] p-6">
                <div className="space-y-3">
                  {quote.labor.map((item) => (
                    <div key={item.id} className="flex items-start justify-between p-4 bg-[#0A0A0A] rounded-lg">
                      <div className="flex-1">
                        <h4 className="text-white font-semibold mb-1">{item.role}</h4>
                        {item.description && (
                          <p className="text-gray-400 text-sm mb-2">{item.description}</p>
                        )}
                        <div className="flex items-center gap-4 text-sm text-gray-500">
                          {item.hours > 0 && (
                            <span>{item.hours} {item.hours === 1 ? 'hour' : 'hours'}</span>
                          )}
                          {item.hourlyRate > 0 && <span>@ ${item.hourlyRate}/hour</span>}
                        </div>
                      </div>
                      <div className="text-right">
                        <div className="text-xl font-bold text-white">${item.totalCost.toLocaleString()}</div>
                      </div>
                    </div>
                  ))}
                </div>
                <div className="mt-4 pt-4 border-t border-[#2A2A2A] flex justify-between items-center">
                  <span className="text-gray-400 font-semibold">Labor Subtotal</span>
                  <span className="text-2xl font-bold text-white">${quote.laborSubtotal.toLocaleString()}</span>
                </div>
              </div>
            )}
          </div>
          )}

          {/* Process Steps */}
          {quote.processSteps.length > 0 && (
          <div className="bg-[#1A1A1A] border border-[#2A2A2A] rounded-2xl mb-6 overflow-hidden">
            <button
              onClick={() => toggleSection('process')}
              className="w-full flex items-center justify-between p-6 hover:bg-[#2A2A2A]/30 transition"
            >
              <div className="flex items-center gap-3">
                <FileText className="w-5 h-5 text-[#ea580c]" />
                <h3 className="text-xl font-bold text-white">Project Process</h3>
                <span className="px-3 py-1 bg-[#ea580c]/20 text-[#ea580c] rounded-full text-sm font-semibold">
                  {quote.processSteps.length} {quote.processSteps.length === 1 ? 'step' : 'steps'}
                </span>
              </div>
              {expandedSections.process ? <ChevronDown className="w-5 h-5 text-gray-400" /> : <ChevronRight className="w-5 h-5 text-gray-400" />}
            </button>
            
            {expandedSections.process && (
              <div className="border-t border-[#2A2A2A] p-6">
                <div className="space-y-4">
                  {quote.processSteps.map((step, index) => (
                    <div key={step.id} className="flex gap-4">
                      <div className="flex flex-col items-center">
                        <div className="w-10 h-10 rounded-full bg-gradient-to-br from-[#ea580c] to-orange-700 flex items-center justify-center text-white font-bold">
                          {step.stepNumber}
                        </div>
                        {index < quote.processSteps.length - 1 && (
                          <div className="w-0.5 h-full bg-gradient-to-b from-[#ea580c] to-transparent mt-2"></div>
                        )}
                      </div>
                      <div className="flex-1 pb-6">
                        <h4 className="text-white font-semibold mb-1">{step.title}</h4>
                        {step.description && (
                          <p className="text-gray-400 text-sm mb-2">{step.description}</p>
                        )}
                        {step.estimatedDuration && (
                          <div className="flex items-center gap-2 text-sm text-gray-500">
                            <Clock className="w-4 h-4" />
                            <span>{step.estimatedDuration}</span>
                          </div>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
          )}

          {/* Total Cost */}
          <div className="bg-gradient-to-br from-[#1A1A1A] to-[#0d0d0d] border border-[#ea580c]/30 rounded-2xl p-6 mb-6">
            <div className="space-y-3">
              {/* Each component line appears only where there is one. A quote
                  held as a single `items` list has no labour subtotal, and
                  "Labor $0" on it reads as a claim that the work is free. */}
              {quote.materialsSubtotal > 0 && (
                <div className="flex justify-between items-center text-gray-400">
                  <span>{quote.linesAreMaterials ? 'Materials' : 'Subtotal'}</span>
                  <span className="font-semibold">${quote.materialsSubtotal.toLocaleString()}</span>
                </div>
              )}
              {quote.laborSubtotal > 0 && (
                <div className="flex justify-between items-center text-gray-400">
                  <span>Labor</span>
                  <span className="font-semibold">${quote.laborSubtotal.toLocaleString()}</span>
                </div>
              )}
              {/* Permits, skips, plant hire. Real money that reached the total
                  and was itemised nowhere, so the column it sits in did not
                  add up — the same hole the markup left, one row down. */}
              {Number((quote as any).otherCostsSubtotal) > 0 && (
                <div className="flex justify-between items-center text-gray-400">
                  <span>Other project costs</span>
                  <span className="font-semibold">${Number((quote as any).otherCostsSubtotal).toLocaleString()}</span>
                </div>
              )}
              {/* Labelled "Tax", with no rate. See the note on `taxAmount`. */}
              {quote.taxAmount > 0 && (
                <div className="flex justify-between items-center text-gray-400">
                  <span>Tax</span>
                  <span className="font-semibold">${quote.taxAmount.toLocaleString()}</span>
                </div>
              )}
              {/* What the customer is supplying themselves, deducted.
                  It was in the total and on none of these rows, so a quote
                  with a credit on it read as arithmetic that did not work —
                  and the deduction a customer most wants to see confirmed is
                  the one for the tiles they paid for. */}
              {Number((quote as any).creditsSubtotal) > 0 && (
                <div className="flex justify-between items-center text-emerald-400">
                  <span>Supplied by you</span>
                  <span className="font-semibold">−${Number((quote as any).creditsSubtotal).toLocaleString()}</span>
                </div>
              )}
              {planHours && (
                <div className="flex justify-between items-center text-sky-400">
                  <span className="flex items-center gap-2">
                    <Clock className="w-4 h-4" />
                    {planHours.hours} hour{planHours.hours === 1 ? '' : 's'} from {planHours.planName}
                  </span>
                  <span className="font-semibold">−${Number(planHours.amount).toLocaleString()}</span>
                </div>
              )}
              {showDiscountLine && (
                <div className="flex justify-between items-center text-green-400">
                  <span className="flex items-center gap-2">
                    <Award className="w-4 h-4" />
                    {/* The server says what each part of this is for. Shown as
                        given — this page has no plan catalogue to look names up
                        in, and inventing one is how the two came to disagree. */}
                    {discount?.components?.map(c => c.why).filter(Boolean).join(' + ') || 'Discount'}
                    {' '}({discountPct}% off labour)
                  </span>
                  <span className="font-semibold">−${discountAmount.toLocaleString()}</span>
                </div>
              )}
              <div className="pt-3 border-t border-[#2A2A2A] flex justify-between items-center">
                <span className="text-2xl font-bold text-white">Total Project Cost</span>
                <div className="text-right">
                  {showDiscountLine && (
                    <div className="text-lg text-gray-500 line-through">${quote.totalCost.toLocaleString()}</div>
                  )}
                  <span className="text-4xl font-bold text-[#ea580c]">${discountedTotal.toLocaleString()}</span>
                </div>
              </div>
              {showDiscountLine && (
                <div className="text-sm text-green-400/80 text-right">
                  You saved ${discountAmount.toLocaleString()} on labour with your subscription
                </div>
              )}

              {/*
                HOW IT CAN BE PAID, beside the figure being agreed to.
                Eric: "yes add it to the invoices and quote approval too."

                The total above is NOT increased by it, and that is the point.
                This is the number the customer is approving — the cost of the
                work. The surcharge is the cost of one way of settling it, and
                folding it in would overcharge everyone who pays cash or by
                check, which are the two alternatives this names. The 3% is
                applied at the moment a card is actually used.
              */}
              <div className="pt-3 border-t border-[#2A2A2A] text-sm text-amber-300/90">
                {CARD_FEE_NOTICE}
              </div>
            </div>
          </div>

          {/* Action Buttons */}
          <div className="flex gap-4">
            <button
              onClick={handleReject}
              className="flex-1 flex items-center justify-center gap-2 px-8 py-4 bg-[#1A1A1A] border border-red-500/30 hover:bg-red-500/10 rounded-xl text-red-400 font-bold transition-all"
            >
              <X className="w-5 h-5" />
              Request Changes
            </button>
            <button
              onClick={handleApprove}
              className="flex-1 flex items-center justify-center gap-2 px-8 py-4 bg-gradient-to-r from-[#ea580c] to-orange-700 hover:shadow-xl hover:shadow-[#ea580c]/50 rounded-xl text-white font-bold transition-all"
            >
              <CheckCircle className="w-5 h-5" />
              Approve Quote & Continue
              <ArrowRight className="w-5 h-5" />
            </button>
          </div>
        </div>
      </div>
    );
  }

  // Contract View (After Approval)
  return (
    <div className="min-h-screen bg-[#0A0A0A]">
      {/* Success Header */}
      <div className="bg-gradient-to-r from-green-600 to-emerald-700 border-b border-green-500">
        <div className="max-w-5xl mx-auto px-6 py-8">
          <div className="flex items-center gap-4 mb-4">
            <div className="w-16 h-16 rounded-2xl bg-white/10 backdrop-blur-sm flex items-center justify-center">
              <CheckCircle className="w-10 h-10 text-white" />
            </div>
            <div>
              <h1 className="text-3xl font-bold text-white mb-1">Quote Approved!</h1>
              <p className="text-green-100">Your contract is ready for signature</p>
            </div>
          </div>
        </div>
      </div>

      {/* Content */}
      <div className="max-w-5xl mx-auto px-6 py-8">
        {/* Contract Type Selection */}
        <div className="bg-[#1A1A1A] border border-[#2A2A2A] rounded-2xl p-6 mb-6">
          <h2 className="text-2xl font-bold text-white mb-4 flex items-center gap-2">
            <Shield className="w-6 h-6 text-[#ea580c]" />
            Select Contract Type
          </h2>
          <p className="text-gray-400 mb-6">Choose how you'd like to execute this contract</p>

          {/*
            ONE COLUMN ON A PHONE.

            Eric, 2026-11-30: "the two contract button are not legablie the
            coloums are really long and the words go vertical."

            `grid-cols-2` with no breakpoint. At 390px each card has roughly
            95px of text width once the page padding, the card's own p-6 and
            the gap come out — so the headings wrap one letter per line and
            the columns run the height of the screen. This is the screen a
            CUSTOMER commits on, which makes it the worse of the two copies.
          */}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            {/* Standard Contract */}
            <button
              onClick={() => setContractType('standard')}
              className={`rounded-xl border-2 p-5 text-left transition-all sm:p-6 ${
                contractType === 'standard'
                  ? 'border-[#ea580c] bg-[#ea580c]/10'
                  : 'border-[#2A2A2A] bg-[#0A0A0A] hover:border-[#ea580c]/50'
              }`}
            >
              <div className="flex items-start justify-between mb-3">
                <FileText className={`w-8 h-8 ${contractType === 'standard' ? 'text-[#ea580c]' : 'text-gray-400'}`} />
                {contractType === 'standard' && (
                  <div className="w-6 h-6 rounded-full bg-[#ea580c] flex items-center justify-center">
                    <Check className="w-4 h-4 text-white" />
                  </div>
                )}
              </div>
              <h3 className="text-xl font-bold text-white mb-2">Standard Contract</h3>
              <p className="text-gray-400 text-sm mb-4">Traditional digital contract with e-signature</p>
              <ul className="space-y-2 text-sm text-gray-400">
                <li className="flex items-center gap-2">
                  <Check className="w-4 h-4 text-green-400" />
                  PDF download available
                </li>
                <li className="flex items-center gap-2">
                  <Check className="w-4 h-4 text-green-400" />
                  Digital signature
                </li>
                <li className="flex items-center gap-2">
                  <Check className="w-4 h-4 text-green-400" />
                  Email notifications
                </li>
              </ul>
            </button>

            {/* Smart Contract */}
            <button
              onClick={() => setContractType('soroban-smart-contract')}
              className={`p-6 rounded-xl border-2 transition-all text-left relative overflow-hidden ${
                contractType === 'soroban-smart-contract'
                  ? 'border-purple-500 bg-purple-500/10'
                  : 'border-[#2A2A2A] bg-[#0A0A0A] hover:border-purple-500/50'
              }`}
            >
              <div className="absolute top-2 right-2">
                <span className="px-2 py-1 bg-gradient-to-r from-purple-600 to-blue-600 text-white text-sm font-bold rounded-full flex items-center gap-1">
                  <Sparkles className="w-3 h-3" />
                  RECOMMENDED
                </span>
              </div>
              <div className="flex items-start justify-between mb-3">
                <Zap className={`w-8 h-8 ${contractType === 'soroban-smart-contract' ? 'text-purple-400' : 'text-gray-400'}`} />
                {contractType === 'soroban-smart-contract' && (
                  <div className="w-6 h-6 rounded-full bg-purple-500 flex items-center justify-center">
                    <Check className="w-4 h-4 text-white" />
                  </div>
                )}
              </div>
              <h3 className="text-xl font-bold text-white mb-2">Soroban Smart Contract</h3>
              <p className="text-gray-400 text-sm mb-4">Blockchain-powered contract with automated payments</p>
              <ul className="space-y-2 text-sm text-gray-400">
                <li className="flex items-center gap-2">
                  <Check className="w-4 h-4 text-purple-400" />
                  Automated milestone payments
                </li>
                <li className="flex items-center gap-2">
                  <Check className="w-4 h-4 text-purple-400" />
                  Immutable record on blockchain
                </li>
                <li className="flex items-center gap-2">
                  <Check className="w-4 h-4 text-purple-400" />
                  Enhanced security & transparency
                </li>
                <li className="flex items-center gap-2">
                  <Check className="w-4 h-4 text-purple-400" />
                  Instant payment verification
                </li>
              </ul>
            </button>
          </div>
        </div>

        {/* Payment Schedule */}
        <div className="bg-[#1A1A1A] border border-[#2A2A2A] rounded-2xl mb-6 overflow-hidden">
          <div className="p-6 border-b border-[#2A2A2A]">
            <h2 className="text-2xl font-bold text-white mb-2 flex items-center gap-2">
              <CreditCard className="w-6 h-6 text-[#ea580c]" />
              Payment Schedule
            </h2>
            {/* The DISCOUNTED total, which is the figure shown as the project
                cost above. This line quoted `quote.totalCost` — the one the
                page crosses out for a subscriber — and promised "4
                installments" regardless of how many were listed. */}
            <p className="text-gray-400">
              Your project cost of ${discountedTotal.toLocaleString()}, in{' '}
              {paymentSchedule.length === 2 ? 'two stages' : `${paymentSchedule.length} stages`}
            </p>
          </div>

          <div className="p-6">
            <div className="space-y-4">
              {paymentSchedule.map((payment, index) => (
                <div key={payment.id} className="flex gap-4">
                  <div className="flex flex-col items-center">
                    <div className={`w-12 h-12 rounded-full flex items-center justify-center text-white font-bold ${
                      payment.type === 'deposit' ? 'bg-gradient-to-br from-blue-600 to-blue-700' :
                      payment.type === 'milestone' ? 'bg-gradient-to-br from-purple-600 to-purple-700' :
                      'bg-gradient-to-br from-green-600 to-green-700'
                    }`}>
                      {index + 1}
                    </div>
                    {index < paymentSchedule.length - 1 && (
                      <div className="w-0.5 h-full bg-gradient-to-b from-[#ea580c] to-transparent mt-2"></div>
                    )}
                  </div>
                  <div className="flex-1 pb-6">
                    <div className="bg-[#0A0A0A] rounded-xl p-5 border border-[#2A2A2A]">
                      <div className="flex items-start justify-between mb-3">
                        <div className="flex-1">
                          <div className="flex items-center gap-2 mb-2">
                            <h3 className="text-white font-bold text-lg">{payment.description}</h3>
                            <span className={`px-2 py-1 rounded-full text-sm font-bold ${
                              payment.type === 'deposit' ? 'bg-blue-500/20 text-blue-400' :
                              payment.type === 'milestone' ? 'bg-purple-500/20 text-purple-400' :
                              'bg-green-500/20 text-green-400'
                            }`}>
                              {payment.type.toUpperCase()}
                            </span>
                          </div>
                          {payment.milestone && (
                            <p className="text-gray-400 text-sm mb-2">
                              <AlertCircle className="w-4 h-4 inline mr-1" />
                              Triggered by: {payment.milestone}
                            </p>
                          )}
                          {payment.dueDate && (
                            <div className="flex items-center gap-2 text-sm text-gray-500">
                              <Calendar className="w-4 h-4" />
                              Due: {new Date(payment.dueDate).toLocaleDateString()}
                            </div>
                          )}
                        </div>
                        <div className="text-right">
                          <div className="text-sm text-gray-500 mb-1">{payment.percentage}% of total</div>
                          <div className="text-2xl font-bold text-[#ea580c]">${payment.amount.toLocaleString()}</div>
                        </div>
                      </div>
                      <div className="pt-3 border-t border-[#2A2A2A]">
                        <span className={`px-3 py-1 rounded-lg text-sm font-semibold ${
                          payment.status === 'paid' ? 'bg-green-500/20 text-green-400' :
                          payment.status === 'overdue' ? 'bg-red-500/20 text-red-400' :
                          'bg-yellow-500/20 text-yellow-400'
                        }`}>
                          {payment.status.toUpperCase()}
                        </span>
                      </div>
                    </div>
                  </div>
                </div>
              ))}
            </div>

            {/* Payment Summary */}
            <div className="mt-6 p-5 bg-gradient-to-br from-[#ea580c]/10 to-orange-700/10 border border-[#ea580c]/30 rounded-xl">
              <div className="flex items-center justify-between mb-3">
                <span className="text-gray-400 font-semibold">Total Payment Schedule</span>
                <span className="text-3xl font-bold text-[#ea580c]">
                  ${paymentSchedule.reduce((sum, p) => sum + p.amount, 0).toLocaleString()}
                </span>
              </div>
              {/*
                Built from the schedule rather than from three fixed headings.

                The old grid had a "Milestones" column summing every entry of
                that type — zero of them now — and rendered `undefined` into
                any column whose type was absent, because
                `.find(...)?.amount.toLocaleString()` yields undefined rather
                than a dash. "$undefined" is worse than a column that is not
                there.
              */}
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-4 text-sm">
                {paymentSchedule.map((payment) => (
                  <div key={payment.id}>
                    <div className="text-gray-500 mb-1">
                      {payment.type === 'deposit' ? 'Deposit' : 'Balance'}
                    </div>
                    <div className="text-white font-bold">${payment.amount.toLocaleString()}</div>
                  </div>
                ))}
                <div>
                  <div className="text-gray-500 mb-1">Payments</div>
                  <div className="text-white font-bold">{paymentSchedule.length}</div>
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Contract Terms */}
        <div className="bg-[#1A1A1A] border border-[#2A2A2A] rounded-2xl p-6 mb-6">
          <h2 className="text-2xl font-bold text-white mb-4 flex items-center gap-2">
            <FileText className="w-6 h-6 text-[#ea580c]" />
            Contract Terms
          </h2>
          <div className="bg-[#0A0A0A] rounded-xl p-5 border border-[#2A2A2A] text-gray-400 leading-relaxed space-y-4 max-h-96 overflow-y-auto">
            <p><strong className="text-white">1. PROJECT SCOPE:</strong> The Contractor agrees to perform the work described in the approved quote including all materials and labor as specified.</p>
            <p><strong className="text-white">2. PAYMENT TERMS:</strong> Payment shall be made according to the payment schedule outlined above. Each milestone payment is contingent upon completion and approval of the specified work.</p>
            <p><strong className="text-white">3. PROJECT TIMELINE:</strong> Work shall commence within 5 business days of deposit receipt and shall be completed within the estimated timeframe barring unforeseen circumstances.</p>
            <p><strong className="text-white">4. CHANGE ORDERS:</strong> Any changes to the scope of work must be approved in writing and may affect the total cost and timeline.</p>
            <p><strong className="text-white">5. WARRANTIES:</strong> All work is guaranteed for one year from the date of completion. Materials carry manufacturer warranties.</p>
            <p><strong className="text-white">6. PERMITS & INSPECTIONS:</strong> Contractor will obtain all necessary permits. Work will be performed to code and subject to inspection.</p>
            <p><strong className="text-white">7. INSURANCE:</strong> Contractor maintains general liability and workers' compensation insurance.</p>
            <p><strong className="text-white">8. CANCELLATION:</strong> Either party may cancel with 48 hours written notice. Deposit is non-refundable after materials are ordered.</p>

            {/*
              Clauses 9 and 10 are the ones that decide who pays when a job
              turns out to be different from the job that was quoted.

              WHY THEY ARE WRITTEN THIS WAY

              "Any extra cost is yours" on its own is the weak version. A
              concealed-conditions clause is worth having when it is specific
              about what counts, and when it obliges us to stop, show the
              customer what we found, price it, and get approval before
              spending their money. That sequence is what makes it fair, what
              makes it hold up, and what stops the argument happening at the
              end of the job instead of at the moment of discovery.

              The numbers — 30 days, 5%, $250 — are commercial choices, not
              legal requirements, and are meant to be adjusted.
            */}
            <p><strong className="text-white">9. CONCEALED AND UNFORESEEN CONDITIONS:</strong> This quote is based on the
              conditions that were visible and accessible when it was prepared. Renovation and repair work regularly
              uncovers conditions that could not be seen beforehand — rot, water or insect damage behind finishes;
              failed, undersized or missing structure; wiring, plumbing or venting that is unsafe or not to code;
              asbestos, lead or mould; unmarked or mislocated utilities; and existing work that must be brought up to
              current code before an inspector will pass ours.{' '}
              <strong className="text-white">If we find such a condition we will stop work in that area, tell you in
              writing what we found and what it will cost to put right, and wait for your written approval before
              continuing.</strong> Work elsewhere carries on where it is safe to do so. The cost of correcting a
              concealed condition is not included in this quote and is the responsibility of the owner. Black Phoenix
              does not carry the cost of conditions that could not have been seen at the time of quoting.</p>

            <p><strong className="text-white">10. MATERIAL PRICES:</strong> Quoted material prices are held for 30 days
              from the date of this quote. Beyond that, and where a supplier raises a price after the quote is signed,
              the documented difference is passed through at cost — we will show you the supplier's invoice or
              quotation, and we add no markup to an increase. Where an increase on a single item is more than 5% or
              $250, whichever is greater, we will tell you before ordering, and you may approve it, choose an
              alternative, or remove the item from the scope.</p>
          </div>
        </div>

        {/*
          Said in plain words, immediately above the signature.

          Clauses 9 and 10 sit inside a scrolling box with eight others, and the
          one point a customer most needs to have actually understood is the one
          about who pays when the wall comes off. An unread clause is a disputed
          clause — the argument happens at the end of the job, when somebody is
          holding an invoice they were not expecting. Saying it here, briefly and
          without legal furniture, is what stops that.

          It repeats rather than replaces the terms above; nothing here is the
          operative text.
        */}
        {!approved && !alreadySigned && (
          <div className="bg-[#1A1A1A] border border-amber-500/30 rounded-2xl p-6 mb-6">
            <h3 className="flex items-center gap-2 text-lg font-bold text-white">
              <AlertCircle className="w-5 h-5 text-amber-400" />
              Before you sign — what could change this price
            </h3>
            <p className="mt-2 text-gray-300">
              This price covers what we could see. On a renovation, taking a wall or a floor
              apart sometimes reveals things nobody could have known were there — rot behind a
              finish, wiring that is not to code, structure that has failed.
            </p>
            <p className="mt-2 text-gray-300">
              <strong className="text-white">If that happens, we stop and show you</strong> what
              we found and what it costs before we spend a penny of your money on it. You decide
              whether to go ahead. What we will not do is absorb the cost of a problem that was
              hidden when we quoted — and we will not quietly add it to your bill either.
            </p>
            <p className="mt-2 text-sm text-gray-500">
              Material prices are held for 30 days. After that, any documented supplier increase is
              passed on at cost with no markup, and anything over 5% or $250 comes to you first.
              Clauses 9 and 10 above are the full terms.
            </p>
          </div>
        )}

        {/* ── E-SIGNATURE SECTION ── */}
        {approved || alreadySigned ? (
          <div className="bg-green-500/10 border-2 border-green-500/40 rounded-2xl p-8 text-center">
            <CheckCircle className="w-16 h-16 text-green-400 mx-auto mb-4" />
            <h3 className="text-2xl font-bold text-white mb-2">Quote Approved &amp; Signed!</h3>
            {/*
              THE REST OF THE SCHEDULE IS PAYABLE FROM THIS LINK TOO.

              Eric, 2026-11-29: "yes do the link for the final payment too".

              What was here always said "pay your deposit now" and always
              offered the deposit figure — including to a customer who had
              already paid it. They would press it, and the route would price
              the deposit a second time. Now it offers whatever the schedule
              says is next, by its own id, and says plainly when there is
              nothing left to pay.
            */}
            {allDrawsPaid ? (
              <p className="text-gray-300 mb-2">
                Every payment on this quote has been received — thank you. Nothing further is owed.
              </p>
            ) : nextDraw ? (
              <>
                <p className="text-gray-400 mb-6">
                  {paidDraws.length > 0
                    ? `Thank you. Your next payment is ${nextDraw.label || 'due'}.`
                    : 'Thank you! Secure your project by paying your deposit now.'}
                </p>
                <button
                  onClick={() => payDraw(String(nextDraw.id))}
                  disabled={payingDeposit}
                  data-deposit-button
                  className="mx-auto flex min-h-11 items-center justify-center gap-3 rounded-xl bg-gradient-to-r from-green-600 to-emerald-700 px-8 py-4 text-lg font-bold text-white shadow-xl shadow-green-500/30 transition hover:from-green-500 hover:to-emerald-600 disabled:opacity-60"
                >
                  <CreditCard className="w-6 h-6" />
                  {payingDeposit
                    ? 'Opening secure checkout…'
                    : `Pay ${nextDraw.label || 'next payment'} — $${(Number(nextDraw.amount) || 0).toLocaleString()}`}
                </button>
                {paidDraws.length > 0 && (
                  <p className="mt-3 text-xs text-gray-500">
                    {paidDraws.length} of {storedDraws.length} payments received.
                  </p>
                )}
              </>
            ) : (
              <>
                <p className="text-gray-400 mb-6">Thank you! Secure your project by paying your deposit now.</p>
                <button
                  onClick={payDeposit}
                  disabled={payingDeposit}
                  data-deposit-button
                  className="mx-auto flex min-h-11 items-center justify-center gap-3 rounded-xl bg-gradient-to-r from-green-600 to-emerald-700 px-8 py-4 text-lg font-bold text-white shadow-xl shadow-green-500/30 transition hover:from-green-500 hover:to-emerald-600 disabled:opacity-60"
                >
                  <CreditCard className="w-6 h-6" />
                  {payingDeposit
                    ? 'Opening secure checkout…'
                    : `Pay ${Math.round(DEPOSIT_RATE * 100)}% Deposit — $${depositAmount.toLocaleString()}`}
                </button>
              </>
            )}
            <p className="mt-4 text-xs text-gray-500">
              {CARD_FEE_NOTICE} You will see the exact total before you pay.
            </p>
          </div>
        ) : (
          <div className="bg-[#1A1A1A] border border-[#2A2A2A] rounded-2xl p-6 space-y-5">
            <h2 className="text-xl font-bold text-white flex items-center gap-2">
              <Shield className="w-5 h-5 text-orange-400" />
              Approve this quote
            </h2>

            {/*
              PAYING THE DEPOSIT IS THE OTHER WAY TO SAY YES.

              Eric, 2026-11-29: "i would like to send the link if the say they
              want to do it and once that is recieved it will be a signed
              quote."

              The deposit button used to appear only AFTER signing, so a
              customer who had decided — who rang up and said go ahead — still
              had to draw on a phone screen before they could pay. Paying a
              deposit against a priced quote is a more deliberate act than a
              finger-drawn line, and the server treats it as one: `payments/
              confirm` verifies the session with Stripe and stamps the quote
              approved, with `signature.method` recording that it was accepted
              by payment rather than by a signature nobody drew.

              The signature block below stays, because some customers want to
              sign and pay later, and some jobs need the paperwork first.
            */}
            {depositAmount > 0 && (
              <div className="rounded-xl border border-orange-500/40 bg-orange-500/5 p-4">
                <p className="text-sm font-semibold text-white">Happy to go ahead?</p>
                <p className="mt-1 text-sm text-gray-400">
                  Paying the deposit accepts this quote — there is nothing else to sign.
                </p>
                <button
                  onClick={payDeposit}
                  disabled={payingDeposit}
                  className="mt-3 w-full rounded-xl bg-gradient-to-r from-orange-600 to-orange-700 px-6 py-4 font-bold text-white transition hover:from-orange-500 hover:to-orange-600 disabled:opacity-60"
                >
                  {payingDeposit
                    ? 'Opening secure checkout…'
                    : `Accept and pay ${Math.round(DEPOSIT_RATE * 100)}% deposit — $${depositAmount.toLocaleString()}`}
                </button>
                <p className="mt-2 text-center text-xs text-gray-500">
                  Secure checkout. You will see the exact amount before you pay.
                </p>
              </div>
            )}

            <p className="text-xs uppercase tracking-wider text-gray-600">Or sign it instead</p>

            {/* Mode selector */}
            <div className="flex gap-2">
              <button onClick={() => setSignatureMode('draw')} className={`flex-1 py-2.5 rounded-xl text-sm font-semibold transition ${signatureMode === 'draw' ? 'bg-orange-600 text-white' : 'bg-[#0A0A0A] border border-[#2A2A2A] text-gray-400 hover:text-white'}`}>✍️ Draw Signature</button>
              <button onClick={() => setSignatureMode('type')} className={`flex-1 py-2.5 rounded-xl text-sm font-semibold transition ${signatureMode === 'type' ? 'bg-orange-600 text-white' : 'bg-[#0A0A0A] border border-[#2A2A2A] text-gray-400 hover:text-white'}`}>⌨️ Type Name</button>
            </div>

            {signatureMode === 'draw' ? (
              <div>
                <p className="text-xs text-gray-500 mb-2">Draw your signature below:</p>
                <div className="relative border-2 border-dashed border-[#3A3A3A] rounded-xl overflow-hidden bg-[#0A0A0A]">
                  <canvas
                    ref={canvasRef}
                    width={600}
                    height={160}
                    className="w-full touch-none cursor-crosshair"
                    onMouseDown={startDraw}
                    onMouseMove={draw}
                    onMouseUp={endDraw}
                    onMouseLeave={endDraw}
                    onTouchStart={startDraw}
                    onTouchMove={draw}
                    onTouchEnd={endDraw}
                  />
                  {!hasSigned && (
                    <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
                      <p className="text-gray-600 text-sm">Sign here</p>
                    </div>
                  )}
                  <div className="absolute bottom-0 left-0 right-0 border-t border-[#2A2A2A]" />
                </div>
                {hasSigned && (
                  <button onClick={clearSignature} className="mt-2 text-xs text-gray-500 hover:text-white transition">Clear signature</button>
                )}
              </div>
            ) : (
              <div>
                <p className="text-xs text-gray-500 mb-2">Type your full legal name to sign:</p>
                <input
                  value={typedName}
                  onChange={e => setTypedName(e.target.value)}
                  placeholder="Your full name"
                  className="w-full px-4 py-3 bg-[#0A0A0A] border border-[#2A2A2A] rounded-xl text-white text-xl italic focus:border-orange-500 focus:outline-none"
                  style={{ fontFamily: 'cursive' }}
                />
              </div>
            )}

            <p className="text-xs text-gray-500">By signing, you agree to the contract terms above and authorize Black Phoenix Company to begin scheduling your project.</p>

            {/* Action buttons */}
            <div className="flex gap-3">
              <button
                onClick={() => handleSign('rejected')}
                disabled={signing}
                className="px-5 py-3 bg-[#0A0A0A] border border-red-500/30 hover:border-red-500/60 text-red-400 rounded-xl text-sm font-semibold transition disabled:opacity-50"
              >
                Decline Quote
              </button>
              <button
                onClick={() => handleSign('approved')}
                disabled={signing || (signatureMode === 'draw' && !hasSigned && !typedName) || (signatureMode === 'type' && !typedName.trim())}
                className="flex-1 flex items-center justify-center gap-2 py-3 bg-gradient-to-r from-green-600 to-emerald-700 hover:from-green-500 hover:to-emerald-600 text-white font-bold rounded-xl transition disabled:opacity-40 disabled:cursor-not-allowed shadow-lg shadow-green-500/20"
              >
                {signing ? <><span className="w-4 h-4 border-2 border-white/30 border-t-white rounded-full animate-spin" /> Submitting...</> : <><CheckCircle className="w-5 h-5" /> Approve & Sign Quote <ArrowRight className="w-4 h-4" /></>}
              </button>
            </div>
          </div>
        )}

        {/* Info Banner */}
        {!approved && !alreadySigned && (
          <div className="mt-4 p-4 bg-blue-500/10 border border-blue-500/30 rounded-xl flex items-start gap-3">
            <AlertCircle className="w-5 h-5 text-blue-400 mt-0.5 flex-shrink-0" />
            <p className="text-sm text-blue-200">
              <strong className="text-blue-100">After approving:</strong> You'll receive a confirmation email and we'll call you within 24 hours to schedule your start date.
            </p>
          </div>
        )}
      </div>

      {/*
        THE SURCHARGE, SHOWN AND AGREED TO, before any card is touched.

        Eric, 2026-11-30: "please make sure the customer is agreeing to pay
        cc fee if paying with the cards."

        Every figure here came from the server a moment ago — the page does
        not compute the 3%, because a browser that worked out its own
        surcharge could show one number while another was charged. The tick
        travels with the checkout request and is recorded on the payment
        with the rate and the amount, so the agreement can be produced
        later if the charge is ever disputed.

        The fee-free alternative is named, because the notice on the quote
        promises it: cash and check carry no fee. A surcharge with no way
        to avoid it is the thing the card networks object to.
      */}
      {feeQuote && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/70 p-4 sm:items-center">
          <div className="w-full max-w-md rounded-2xl border border-[#2A2A2A] bg-[#121212] p-5 sm:p-6">
            <h3 className="text-lg font-bold text-white">
              {feeQuote.drawLabel || 'Payment'}
            </h3>
            <p className="mt-1 text-sm text-gray-400">Here is exactly what will be charged.</p>

            <dl className="mt-4 space-y-2 text-sm">
              <div className="flex items-center justify-between gap-4">
                <dt className="text-gray-400">{feeQuote.drawLabel || 'Payment'}</dt>
                <dd className="font-semibold tabular-nums text-white">${feeQuote.amount.toFixed(2)}</dd>
              </div>
              {feeQuote.cardFee > 0 && (
                <div className="flex items-center justify-between gap-4">
                  <dt className="text-gray-400">Card processing fee ({feeQuote.cardFeeLabel})</dt>
                  <dd className="font-semibold tabular-nums text-white">${feeQuote.cardFee.toFixed(2)}</dd>
                </div>
              )}
              <div className="flex items-center justify-between gap-4 border-t border-[#2A2A2A] pt-2">
                <dt className="font-bold text-white">Total charged today</dt>
                <dd className="text-lg font-bold tabular-nums text-[#ea580c]">${feeQuote.chargedTotal.toFixed(2)}</dd>
              </div>
            </dl>

            {feeQuote.feeApplies && (
              <>
                <label className="mt-4 flex items-start gap-3 rounded-xl border border-[#2A2A2A] bg-[#0A0A0A] p-3">
                  <input
                    id="card-fee-consent"
                    type="checkbox"
                    checked={feeAgreed}
                    onChange={(e) => setFeeAgreed(e.target.checked)}
                    className="mt-0.5 h-5 w-5 flex-shrink-0 accent-[#ea580c]"
                  />
                  <span className="text-sm text-gray-300">
                    I agree to pay the ${feeQuote.cardFee.toFixed(2)} card processing fee ({feeQuote.cardFeeLabel}),
                    making ${feeQuote.chargedTotal.toFixed(2)} in total.
                  </span>
                </label>
                <p className="mt-2 text-xs text-gray-500">
                  Paying by cash or check instead carries no fee — just let us know.
                </p>
              </>
            )}

            <div className="mt-5 flex flex-col gap-2 sm:flex-row-reverse">
              <button
                onClick={confirmPayment}
                disabled={payingDeposit || (feeQuote.feeApplies && !feeAgreed)}
                className="min-h-11 flex-1 rounded-xl bg-gradient-to-r from-orange-600 to-orange-700 px-6 py-3 font-bold text-white transition hover:from-orange-500 hover:to-orange-600 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {payingDeposit ? 'Opening secure checkout…' : `Pay $${feeQuote.chargedTotal.toFixed(2)}`}
              </button>
              <button
                onClick={() => { setFeeQuote(null); setFeeAgreed(false); }}
                disabled={payingDeposit}
                className="min-h-11 rounded-xl border border-[#2A2A2A] px-5 py-3 font-semibold text-gray-300 transition hover:border-gray-500 disabled:opacity-50"
              >
                Cancel
              </button>
            </div>

            <p className="mt-3 text-center text-xs text-gray-500">
              Payment is taken by Stripe. We never see your card details.
            </p>
          </div>
        </div>
      )}
    </div>
  );
}