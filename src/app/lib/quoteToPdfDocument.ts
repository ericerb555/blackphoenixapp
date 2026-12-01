/**
 * A quote, turned into the payload the PDF layout draws.
 *
 * THE ONE PLACE THAT DECIDES WHAT GOES ON THE PDF
 *
 * `quotePdfLayout` draws what it is handed and decides nothing. This decides
 * everything and draws nothing. Keeping that line sharp is what stops the
 * PDF and the on-screen document disagreeing: there is one answer to "what
 * is on this quote", and both consumers read it from here.
 *
 * It honours the same two visibility controls the customer-facing projection
 * does, for the obvious reason — a PDF emailed to a customer is exactly as
 * public as the share link, and a section withheld from one that appears in
 * the other is worse than no control at all.
 *
 *   per-line `visible: false`   that line is not drawn, and its cost stays
 *                               folded into the phase total
 *   customerSections            materials, labour and process detail, each
 *                               switchable; off means the section is not
 *                               built into the payload at all
 *
 * `forCustomer` is what connects them. An internal copy — the one Eric
 * prints for himself or hands a site manager — ignores both and shows
 * everything, because the controls exist to manage what the CUSTOMER sees,
 * not to blind the person who priced the job.
 */
import { groupLinesByPhase } from './invoicePhases.ts';
import { selectQuoteLines, selectPaymentSchedule, sectionsOf } from './quotePdfSelection.ts';
import { markupRatesOf, markupOn, hasMarkup, describeRates } from './quoteMarkup.ts';
import { labourDiscountAmount } from '../../../supabase/functions/server/discounts.ts';
import { planHoursDeduction } from './planHoursOnQuote.ts';
import {
  customerPricingOf, preTaxTotalOf, allocate, includedShareOf,
} from '../../../supabase/functions/server/quoteCustomerPrice.ts';
import { customerLabourOf } from '../../../supabase/functions/server/customerQuoteView.ts';
import type { QuotePdfData, QuotePdfPhase, QuotePdfLineGroup } from './services/quotePdfLayout.ts';

/**
 * THE LETTERHEAD IS PASSED IN, AND THAT IS WHY THIS FILE IS TESTABLE.
 *
 * It used to `import { companyInfo }`, which reaches `brandingService` and
 * from there the Supabase client, which constructs on import. That single
 * line is why `quoteToPdfDocument` could never be loaded by the test runner,
 * and therefore why NOTHING ever asserted that the drawn column equals the
 * printed total. Every test covered a part — the selection, the pricing, the
 * markup, the grouping — all of them passing while the assembled document
 * was wrong, three times over.
 *
 * The company block is the only thing it needed, it is pure data, and the
 * one caller already has it. So it comes in through the options and this
 * file imports nothing that touches a network.
 */
export interface PdfCompany {
  name?: string;
  tagline?: string;
  address?: { line1?: string; line2?: string; city?: string; state?: string; zipCode?: string };
  contact?: { email?: string; phone?: string; website?: string };
  branding?: { primaryColor?: string };
}

/** Enough to render a document when a caller passes nothing. */
const NO_COMPANY: PdfCompany = {};


const round2 = (n: number) => Math.round(n * 100) / 100;

const hexToRgb = (hex: string) => {
  const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(String(hex || ''));
  return m
    ? { r: parseInt(m[1], 16), g: parseInt(m[2], 16), b: parseInt(m[3], 16) }
    : { r: 234, g: 88, b: 12 };
};

export interface QuotePdfOptions {
  /** Apply the customer visibility rules. False builds the full internal copy. */
  forCustomer?: boolean;
  /**
   * The discount this customer gets, RESOLVED BY THE SERVER.
   *
   * Passed in rather than read, for the same reason the letterhead is: this
   * file imports nothing networked, and the discount is the plan they are
   * paying for plus any grants aimed at them — a question only the server can
   * answer. The caller has already asked it.
   *
   * Absent means no discount, never "look it up" — a figure this document
   * guessed at is a figure that disagrees with the one the customer was shown
   * when they approved.
   */
  discount?: { percent: number; why?: string } | null;
  /** Already-decoded logo. Fetching is the caller's job — this stays pure. */
  logoDataUrl?: string;
  workRequest?: { title?: string; description?: string; location?: string; customerName?: string; customerEmail?: string; customerPhone?: string };
  /** The letterhead. Passed in so this file imports nothing networked. */
  company?: PdfCompany;
}

export function quoteToPdfDocument(quote: any, options: QuotePdfOptions = {}): QuotePdfData {
  const { forCustomer = true, logoDataUrl, workRequest, company = NO_COMPANY, discount } = options;
  /**
   * Every decision about what appears lives in `selectQuoteLines`, which is
   * dependency-free and tested. This file only assembles the result into the
   * shape the layout draws — the split exists so the rules that decide what a
   * customer sees can be asserted in a test rather than reasoned about.
   */
  const { sections, lines, steps, phaseCost: trueCost, phaseText: describe, showLines, credits, rates: rateVisibility } =
    selectQuoteLines(quote, forCustomer);
  /**
   * THE CUSTOMER'S COPY IS PRICED; OURS IS COSTED.
   *
   * Eric: "on the quotes the line items are not adding up to the total on the
   * bottom." They did not. The lines carried what the work costs us, the
   * total at the foot of the page carried the markup as well, and the
   * difference — a fifth of the job on the standard 10/10/5 — appeared
   * nowhere. A customer adding the column up got a different answer from the
   * one they were being asked to sign.
   *
   * The markup is spread back into the line prices rather than given a row of
   * its own. A contractor's quote says what each part of the job costs the
   * customer, margin included; a line reading "profit" invites a negotiation
   * about the wrong number.
   *
   * The office copy is untouched and stays at cost — it is read beside the
   * "of which ours" annotations below, which only make sense against costs.
   */
  const pricing = customerPricingOf(quote);
  /**
   * How much of the stored total still applies after unticked lines.
   *
   * 1 for a quote nobody has edited. See `includedShareOf` — every total on
   * this document is a stored figure that is not rewritten when a line is
   * taken off, so without this the page draws fifteen lines beneath a total
   * that charges for sixteen.
   */
  const share = includedShareOf(quote);
  /*
   * APPORTIONED FOR EVERY CUSTOMER COPY, MARKUP OR NOT.
   *
   * This used to be guarded on `pricing.markup > 0`, on the reasoning that
   * with no markup there is nothing to spread and scaling by 1.0 is a waste.
   * That stopped being true when a hidden line stopped drawing a row: the
   * apportionment is now also what carries the withheld money into the
   * visible lines of its phase, and that has to happen whether or not there
   * is any margin on the job.
   *
   * Caught by Sarah's quote, Q-2026-0002, which stores a total equal to its
   * direct cost — so markup is zero, the block was skipped, and hiding her
   * Custom Benches left the column 1,050 short of a total that still
   * included them. Exactly the defect that started this: money in the total
   * with nothing on the page accounting for it.
   *
   * Scaling by a factor of 1.0 is a no-op, so the old reason to skip costs
   * nothing to give up.
   */
  if (forCustomer) {
    /**
     * Rates are scaled, not re-derived. `toPdfLine` multiplies quantity by
     * rate for the amount, so lifting the rate lifts the amount with it and
     * the line still multiplies out for anyone who checks it.
     */
    for (const line of lines) {
      line.unit_price = line.unit_price * pricing.factor;
      /* The amount is the authoritative figure, so it is priced too — not
         left behind at cost while the rate beside it moves. */
      if (Number.isFinite((line as any).amount)) {
        (line as any).amount = Math.round((line as any).amount * pricing.factor * 100) / 100;
      }
    }
    /*
     * PHASE SUBTOTALS ARE SCALED TO THE PRINTED TOTAL, NOT TO THE PERCENTAGES.
     *
     * This used to be `atCustomerPrice(cost, pricing)` — cost times
     * 1 + overhead + profit + contingency — while the lines below are
     * allocated to the STORED subtotal and the footer prints the STORED
     * total. Two independent sources for the same money, which agree only
     * when the stored figures were written with exactly these percentages.
     *
     * Change a margin in the editor and they stop agreeing. Measured on
     * Sarah's quote with 10/10/5: the phase subtotals came to 15,832.68
     * under a printed total of 12,666.13. That is the complaint, in the
     * worst form — the column adds up to more than the customer is asked to
     * pay, on the document they are asked to sign.
     *
     * Scaling by the ratio the lines are already scaled by makes the phases
     * sum to the footer by construction, whatever the stored figures say.
     */
    const costBeforePricing = round2(
      [...trueCost.values()].reduce((sum, v) => sum + (Number(v) || 0), 0),
    );
    const pricedTarget = round2(share * preTaxTotalOf(quote, pricing));
    /*
     * Allocated, not rounded one at a time.
     *
     * Scaling each phase and rounding it independently leaves the column of
     * subtotals a cent from the footer: on Jason's quote nine phases came to
     * 14,435.80 under a total of 14,435.81. A penny is not a pricing error
     * and it is the same sentence from the customer either way — "your
     * sections do not add up to your total" — which is the one sentence this
     * document exists to prevent.
     *
     * `allocate` is the same apportionment the LINES already use a few lines
     * below, and for the same reason. Using it in both places is what keeps
     * the two columns agreeing with each other as well as with the footer.
     */
    if (costBeforePricing > 0) {
      const phaseNames = [...trueCost.keys()];
      const phaseAmounts = allocate(phaseNames.map((n) => trueCost.get(n) || 0), pricedTarget);
      phaseNames.forEach((name, i) => trueCost.set(name, phaseAmounts[i]));
    } else {
      /*
       * Nothing to apportion against. `allocate` weights by the costs it is
       * given, so handing it a column of zeros would put the entire total on
       * one arbitrary phase. Falling back to the stated factor leaves each
       * phase where it was, which on an all-zero quote is zero.
       */
      for (const [name, cost] of trueCost) trueCost.set(name, round2(cost * pricing.factor));
    }

    /**
     * AND THEN THE ROUNDING REMAINDER IS PLACED, OR THE COLUMN STILL MISSES.
     *
     * Scaling each rate and rounding each amount independently leaves the
     * column a cent or two from the footer: on Sherry Ducharme's quote,
     * twenty-one lines came to 15,474.17 under a subtotal of 15,474.15. Two
     * cents is not a pricing error, but it is the same sentence from the
     * customer either way — "your lines do not add up to your total" — and
     * this document exists to stop that sentence.
     *
     * `allocate` apportions the printed subtotal across the printed lines and
     * puts the remainder on the largest one, which is what
     * `customerQuoteView` already does on the web copy. That agreement is the
     * real reason to do it here: the PDF and the page a customer approves
     * from must show the same figures, and before this they could differ by
     * the rounding alone.
     *
     * The cost of it: one line's amount may sit a cent off its own rate times
     * quantity. That is the lesser of the two, and it is the line most able to
     * absorb it.
     */
    /*
     * Scaled first, or the allocation hides the bug instead of showing it.
     * `allocate` spreads this figure across the lines being drawn — handed
     * the full stored subtotal with a line unticked, it would inflate the
     * remaining lines until they reached a total that still included the one
     * that was removed. The column would add up perfectly and the customer
     * would be overcharged, which is the worse of the two failures.
     */
    const printedSubtotal = round2(share * preTaxTotalOf(quote, pricing));
    /*
     * WEIGHTED BY THE LINE'S OWN AMOUNT, NOT BY QUANTITY TIMES RATE.
     *
     * A withheld row carries its money in `amount` and prints no quantity
     * and no rate, because naming either would give back the detail the row
     * exists to withhold. Weighting on quantity x rate scores every one of
     * those rows zero, and `allocate` handed nothing but zeroes has no shape
     * to follow — it splits the subtotal evenly. On Jason’s quote that drew
     * nine rows of 1,603.98 each: the column still summed to 14,435.81, so
     * the footer agreed and the bug looked fixed, while every phase was
     * wrong. A demolition phase worth 1,827.04 printed 1,603.97 beside a
     * heading reading 1,827.04.
     *
     * `amount` first, quantity x rate second — the same precedence `amountOf`
     * uses a few lines down, so the weight and the printed figure agree about
     * what a line is worth.
     */
    const weightOf = (l: any) =>
      Number.isFinite(Number(l?.amount))
        ? Number(l.amount)
        : (Number(l?.quantity) || 0) * (Number(l?.unit_price) || 0);
    /*
     * APPORTIONED INSIDE EACH PHASE, AGAINST THAT PHASE’S OWN HEADING.
     *
     * One allocation across every line on the document makes the COLUMN
     * match the footer and says nothing about any phase in between. The
     * phase headings were apportioned separately a few lines above, so the
     * two placed their rounding remainders on different rows: on Jason’s
     * quote, plumbing printed two lines summing to 2,588.30 under a heading
     * reading 2,588.31, and waterproofing was a penny the other way. Both
     * columns reached 14,435.81, and a customer reading one section still
     * saw lines that did not add up to the number beside the section name.
     *
     * Allocating within the phase makes each section self-consistent, and
     * the sections were already allocated to the footer — so the rows reach
     * the footer through the headings rather than alongside them.
     */
    const byPhase = new Map<string, any[]>();
    for (const line of lines) {
      const key = String((line as any).phase ?? '');
      if (!byPhase.has(key)) byPhase.set(key, []);
      byPhase.get(key)!.push(line);
    }
    /*
     * What is left for lines whose phase carries no heading of its own.
     * They are apportioned against the footer minus everything the headings
     * have already claimed, so adding this group cannot push the document
     * past its own total.
     */
    let claimed = 0;
    for (const key of byPhase.keys()) {
      if (trueCost.has(key)) claimed += Number(trueCost.get(key)) || 0;
    }
    const unphasedTarget = round2(printedSubtotal - claimed);
    for (const [key, group] of byPhase) {
      const target = trueCost.has(key) ? round2(Number(trueCost.get(key)) || 0) : unphasedTarget;
      const amounts = allocate(group.map(weightOf), target);
      group.forEach((line: any, i: number) => { line.priced_amount = amounts[i]; });
    }
  }

  const grouped = groupLinesByPhase(lines, steps);

  /**
   * Markup is OURS ONLY — it is computed for the office copy and not at all
   * for the customer's.
   *
   * Guarding at the point of CALCULATION rather than the point of drawing is
   * deliberate. A customer's `QuotePdfPhase` simply has no `markup` on it,
   * so there is no field for a future renderer, a debug dump or a copied
   * block to put on their document. "Present but not drawn" is how the
   * `visible` flag came one keystroke from publishing a labour rate.
   */
  const rates = forCustomer ? null : markupRatesOf(quote);
  const showMarkup = !!rates && hasMarkup(rates);
  const rateLabel = rates ? describeRates(rates) : '';



  /**
   * What one line's amount IS — resolved once, because two callers need it.
   *
   * `toPdfLine` draws it and the per-kind group subtotal below sums it. When
   * those two disagreed the group subtotal was right about rate x quantity and
   * wrong about the column printed underneath it, which is the same complaint
   * in a smaller box.
   */
  const amountOf = (l: any) => {
    if (Number.isFinite(l?.priced_amount)) return l.priced_amount as number;
    /**
     * The selection now carries the line’s OWN total, which is not always
     * quantity x rate — a waste factor lives in the stored figure and not
     * in the unit price. Recomputing it here is what put Q-2026-0002’s
     * column $23.04 under its own footer.
     */
    if (Number.isFinite(l?.amount)) return round2(l.amount as number);
    return round2(l.quantity * l.unit_price);
  };

  const toPdfLine = (l: any) => ({
    description: l.description,
    quantity: l.quantity,
    rate: l.unit_price,
    amount: amountOf(l),
    /* Carried through so the layout can print the amount and leave the
       quantity and rate columns empty. See `detailWithheld`. */
    detailWithheld: l.detailWithheld || undefined,
  });

  let phases: QuotePdfPhase[] = grouped.map((g) => {
    const lines = g.lines.map(toPdfLine);
    const subtotal = g.phase && trueCost.has(g.phase)
      ? round2(trueCost.get(g.phase) as number)
      : g.subtotal;

    /**
     * Materials and labour, split and subtotalled inside the phase.
     *
     * The phase SUBTOTAL above is the true cost and counts withheld lines;
     * these groups can only count the ones actually drawn. So they will not
     * add up whenever anything is held back — which was already true of the
     * flat list, but printing per-kind subtotals puts the sum right under
     * the reader's eye, and a column that visibly does not add up reads as
     * an error in the quote rather than a deliberate omission.
     *
     * The balance is therefore carried as its own row. It names no line, no
     * quantity and no rate — it says only that the phase contains further
     * work at that price, which is exactly what withholding a line means
     * and the least that can be said while keeping the arithmetic honest.
     */
    const groups: QuotePdfLineGroup[] = [];
    for (const [kind, label] of [['material', 'Materials'], ['labor', 'Labour']] as const) {
      const of = g.lines.filter((l: any) => l.kind === kind);
      if (!of.length) continue;
      const groupSubtotal = round2(of.reduce((sum: number, l: any) => sum + amountOf(l), 0));
      groups.push({
        label,
        lines: of.map(toPdfLine),
        subtotal: groupSubtotal,
        /* The subtotal sums the SAME amounts the lines print — see `amountOf`.
           What changes is whether the quantity and rate are DRAWN. */
        showRates: kind === 'material' ? rateVisibility.materials : rateVisibility.labor,
        markup: showMarkup
          ? { total: markupOn(groupSubtotal, rates!).total, label: rateLabel }
          : undefined,
      });
    }

    /*
     * NO BALANCING ROW. The lines themselves carry the money now.
     *
     * There used to be an "Other work in this phase" row here, carrying
     * whatever the drawn lines did not. Eric: "please remove the other work
     * in this phase.. the line item should stay with a total only." A
     * withheld line is no longer dropped from the customer's copy, so there
     * is nothing left over to carry — the groups above already sum to the
     * phase subtotal because every line is in one of them.
     */

    return {
      title: g.phase,
      label: g.label,
      duration: g.duration,
      description: sections.processDetail && g.phase ? describe.get(g.phase) : undefined,
      lines,
      groups,
      /**
       * The phase's markup is taken on its TRUE subtotal, not on the drawn
       * lines. Withholding a line from the customer does not stop us earning
       * on it, and an office copy that said otherwise would under-report
       * what the job is actually worth — on the one document whose whole
       * purpose is to tell the truth about that.
       */
      markup: showMarkup
        ? { total: markupOn(subtotal, rates!).total, label: rateLabel }
        : undefined,
      subtotal,
    };
  });

  /**
   * With every line withheld there are no groups to render, so the phases
   * are built from the job's own steps instead — otherwise turning both
   * sections off produces a PDF with a total and nothing above it.
   */
  /**
   * A PHASE WHOSE LINES ARE ALL HIDDEN STILL HAS TO APPEAR.
   *
   * `groupLinesByPhase` only knows about lines that are drawn, so a phase
   * where every line is hidden from the customer produced no group at all —
   * and vanished from the page, taking its subtotal with it. The money
   * stayed in the total, which is how Q-2026-0002 printed a column of
   * $10,032.94 beneath a total of $12,666.13: Wall Modifications and Fixture
   * Installation were simply not on the customer's copy, and nothing
   * accounted for the $2,633.19 between them.
   *
   * That is the opposite of what hiding is for. The rule this file and
   * `invoiceLineSelection` both state is that hiding withholds the DETAIL
   * and keeps the money, and the phase subtotal is where the money is meant
   * to stay visible. So a phase with cost against it is drawn whether or not
   * any of its lines survived — heading and subtotal, no detail.
   *
   * The office copy never hit this, because it draws hidden lines anyway,
   * which is why the fault only ever showed on the copy a customer reads.
   */
  if (phases.length && trueCost.size) {
    const drawnTitles = new Set(phases.map((p) => String(p.title ?? p.label ?? '').trim()));
    const order = steps
      .map((s: any) => String(s?.title || s?.step || '').trim())
      .filter(Boolean);

    for (const [name, cost] of trueCost) {
      const title = String(name || '').trim();
      if (!title || drawnTitles.has(title)) continue;
      if (!(Math.abs(Number(cost) || 0) > 0.005)) continue;
      const amount = round2(Number(cost) || 0);
      phases.push({
        title,
        label: title,
        description: sections.processDetail ? describe.get(title) : undefined,
        lines: [],
        /*
         * Eric: "no money total are to be left hidden."
         *
         * So the withheld work gets a printed row of its own rather than
         * living only in the phase heading. It names no line, no quantity
         * and no rate — it says only that the phase contains further work at
         * that price, which is what withholding a line is for and the least
         * that can be said while every dollar on the quote still has a row
         * against it.
         *
         * This is the same `balancing` row a partly-hidden phase already
         * gets below; it was never reached when EVERY line in the phase was
         * hidden, because that path built no groups at all.
         */
        subtotal: amount,
        markup: showMarkup ? { total: markupOn(amount, rates!).total, label: rateLabel } : undefined,
      });
    }

    /*
     * Back into the job's own order. Appending would put a withheld phase
     * after the handover, which reads as an afterthought rather than as part
     * of the sequence it belongs to.
     */
    if (order.length) {
      const rank = (p: QuotePdfPhase) => {
        const i = order.indexOf(String(p.title ?? p.label ?? '').trim());
        return i === -1 ? order.length : i;
      };
      phases = phases
        .map((p, i) => ({ p, i }))
        .sort((a, b) => rank(a.p) - rank(b.p) || a.i - b.i)
        .map((x) => x.p);
    }
  }

  /*
   * A row for any money a phase carries, wherever the phase came from.
   *
   * "we can hide things but the totals stay as part of the quote." With a
   * whole section switched off there are no lines to print, so the phase
   * heading and its subtotal are the total — which is on the page, where it
   * belongs. No extra row: a hidden LINE now keeps its own amount, so the
   * only case left is a section the user deliberately withheld entirely.
   */
  if (!phases.length && steps.length) {
    const fromSteps = new Set<string>();
    for (const s of steps) {
      const t = String(s?.title || s?.step || '').trim();
      const amount = round2(trueCost.get(t) || 0);
      fromSteps.add(t);
      phases.push({
        title: t || null,
        label: t || 'Scope of work',
        duration: s?.estimatedDuration ? String(s.estimatedDuration) : undefined,
        description: sections.processDetail && s?.description ? String(s.description) : undefined,
        lines: [],

        subtotal: amount,
        markup: showMarkup ? { total: markupOn(amount, rates!).total, label: rateLabel } : undefined,
      });
    }

    /*
     * AND THE MONEY OF ANY PHASE THE STEPS DO NOT NAME, SPREAD OVER THEM.
     *
     * Eric, 2026-11-20: "i just want all the other items to be devided up
     * and split between all the lines in the individual quotes".
     *
     * A phase can exist on a LINE without existing as a written step — an
     * estimator tags a material with a phase nobody added to the process.
     * On Q-2026-0006 that was "Shower Finish": eight written steps, and a
     * $1,350 shower pan tagged to a ninth that was not one of them.
     *
     * Enumerating only the steps dropped that money off the column while
     * the footer went on charging for it — 11,518.07 under a total of
     * 13,345.11, which was the complaint to the cent. Giving it a row of
     * its own fixed the arithmetic and produced a section with a price and
     * no description, because a description can only come from a step:
     * "you added a section called shower finish with no discription and i
     * cant edit it why?"
     *
     * So it is apportioned instead, which is the treatment he already chose
     * for overhead and contingency. `allocate` places the remainder, so the
     * column comes to exactly what it came to before — no cent is created
     * or lost, and no phase appears that nobody wrote.
     */
    let unhomed = 0;
    for (const [name, cost] of trueCost) {
      const title = String(name || '').trim();
      if (title && fromSteps.has(title)) continue;
      unhomed = round2(unhomed + (Number(cost) || 0));
    }

    if (Math.abs(unhomed) > 0.005) {
      const drawn = phases.map((x) => Number(x.subtotal) || 0);
      const base = round2(drawn.reduce((a, b) => a + b, 0));
      if (base > 0.005) {
        const shares = allocate(drawn, round2(base + unhomed));
        phases.forEach((x, i) => {
          x.subtotal = shares[i];
          if (showMarkup) {
            x.markup = { total: markupOn(shares[i], rates!).total, label: rateLabel };
          }
        });
      } else {
        /*
         * NOTHING TO SPREAD IT ONTO — every written step is priced at zero
         * and all the money is in phases nobody wrote. Apportioning would
         * divide by nothing and silently drop the lot, so here it keeps a
         * row. A section with no description beats a quote that undercharges
         * by the only money on it.
         */
        for (const [name, cost] of trueCost) {
          const title = String(name || '').trim();
          if (title && fromSteps.has(title)) continue;
          if (!(Math.abs(Number(cost) || 0) > 0.005)) continue;
          const amount = round2(Number(cost) || 0);
          phases.push({
            title: title || null,
            label: title || 'Additional work',
            description: sections.processDetail ? describe.get(title) : undefined,
            lines: [],
            subtotal: amount,
            markup: showMarkup ? { total: markupOn(amount, rates!).total, label: rateLabel } : undefined,
          });
        }
      }
    }
  }

  /**
   * And when the job has no written steps either, the phases the LINES name.
   *
   * The fallback above only knew about `processSteps`. A quote whose lines
   * are tagged "Demo" and "Framing" but which carries no written process —
   * a hand-built one, or one whose steps were switched off — fell through
   * both branches and produced a document with a grand total and nothing
   * whatsoever above it. That is the state that was reported: "i just see a
   * total at the bottom of the pdf."
   *
   * `phaseCost` already knows every phase the lines mention and what each
   * one comes to, in the order the lines introduced them. Showing the phase
   * and its price is explicitly the minimum a customer can be asked to
   * agree to, so this is the same floor the step fallback provides, reached
   * from the only other place the information lives.
   */
  if (!phases.length && trueCost.size) {
    for (const [name, cost] of trueCost) {
      phases.push({
        title: name,
        label: name,
        description: sections.processDetail ? describe.get(name) : undefined,
        lines: [],

        subtotal: round2(cost),
        markup: showMarkup ? { total: markupOn(cost, rates!).total, label: rateLabel } : undefined,
      });
    }
  }

  /**
   * THE TWO COSTS THE OFFICE COPY NEVER DREW: the burden and the soft costs.
   *
   * Recorded on `tasks/found-not-fixed.md` against Q-2026-0006 and left as a
   * design question. The arithmetic settles it:
   *
   *     drawn lines                       9,860.70
   *     labour burden                     2,421.13   in directCost, no row
   *     additional costs                    550.00   permit + disposal, no phase
   *                                      ----------
   *                                      12,831.83   = directCost, exactly
   *     markup at 4%                   +    513.28
   *                                      13,345.11   = the printed total
   *
   * So the internal copy was not making a different claim from the customer's
   * — it was missing two rows. Neither word appeared anywhere in this file
   * before now: it has never known about either.
   *
   * ON OUR COPY ONLY, and that is the design decision. The internal copy is
   * the COST document; a page that hides the largest soft cost on a job cannot
   * be used to decide whether the job is worth doing. The customer's copy
   * carries both inside the line prices instead, which is Eric's own
   * instruction for that copy: "i just want all the other items to be devided
   * up and split between all the lines in the individual quotes".
   *
   * Scaled by `share` like every other figure here, so unticking a line still
   * takes its share of these with it, and so a quote nobody has edited — where
   * `share` is 1 — is unaffected.
   *
   * A row appears only when there is money in it, never as furniture.
   */
  /*
   * Kept outside the block because the SUBTOTAL ROW needs them too.
   *
   * The office subtotal was `materialsSubtotal + laborSubtotal`, so once these
   * rows are drawn the column above the subtotal adds up to more than the
   * subtotal does — the same fault one level up, and the one a reader notices
   * second.
   */
  let officeExtra = 0;

  if (!forCustomer) {
    const burdenCost = round2(share * (Number(quote?.laborBurdenAmount) || 0));
    if (burdenCost > 0) {
      phases.push({
        title: 'Labour burden',
        label: 'Labour burden',
        description: sections.processDetail
          ? 'Payroll taxes, workers’ compensation, liability and benefits on the wages above. Real cost with no line of its own.'
          : undefined,
        lines: [],
        subtotal: burdenCost,
        markup: showMarkup ? { total: markupOn(burdenCost, rates!).total, label: rateLabel } : undefined,
      });
      officeExtra = round2(officeExtra + burdenCost);
    }

    /*
     * Only the ones NO phase claims. An additional cost tagged with a phase is
     * already inside that phase's subtotal, and drawing it again here would
     * bill the permit twice — the failure mode this whole file exists to stop.
     */
    const unphased = (Array.isArray((quote as any)?.additionalCosts)
      ? (quote as any).additionalCosts : [])
      .filter((c: any) => !String(c?.phase || '').trim());
    const softCost = round2(share * unphased
      .reduce((sum: number, c: any) => sum + (Number(c?.amount) || 0), 0));
    if (softCost > 0) {
      phases.push({
        title: 'Permits, disposal and other costs',
        label: 'Permits, disposal and other costs',
        /* Itemised, because "other costs 550" is the row somebody queries. */
        lines: unphased.map((c: any, i: number) => ({
          id: String(c?.id || `soft-${i}`),
          description: String(c?.description || c?.name || 'Project cost'),
          quantity: 1,
          unitPrice: round2(share * (Number(c?.amount) || 0)),
          amount: round2(share * (Number(c?.amount) || 0)),
          kind: 'other' as const,
        })),
        subtotal: softCost,
        markup: showMarkup ? { total: markupOn(softCost, rates!).total, label: rateLabel } : undefined,
      });
      officeExtra = round2(officeExtra + softCost);
    }
  }

  /**
   * If there is STILL nothing, say so — on our copy only.
   *
   * A quote that prints a grand total over a blank page is indistinguishable
   * from a broken renderer, and that ambiguity cost a round of guessing. The
   * office copy now names the reason instead. The customer's does not: a
   * note explaining which switches are off is an internal matter, and by
   * this point the two fallbacks above mean an empty customer copy only
   * happens when the quote genuinely has no priced work on it.
   */
  const emptyReason = phases.length || forCustomer
    ? undefined
    : 'No priced lines on this quote yet — add materials or labour, and they will appear here grouped by phase.';

  /**
   * What the page actually shows, used only when the quote stores no total.
   *
   * Some quotes have never had `totalCost`, `preTaxTotal` or the subtotals
   * written at all — Q-2026-0006 is one, with seventeen priced and phased
   * rows under a stored total of null. Without this the document drew every
   * line correctly beneath a footer reading $0.00, which is the same
   * complaint from the other end: the lines do not total the total line.
   *
   * Taken from the phase subtotals, which already count hidden lines and
   * already exclude unticked ones, plus any drawn line that belongs to no
   * phase. Never used when a stored figure exists — a quote that has been
   * priced keeps its own arithmetic, margins and all.
   */
  const drawnTotal = round2(
    phases.reduce((sum, p) => sum + (Number(p.subtotal) || 0), 0)
    + lines
      .filter((l: any) => !String(l?.phase || '').trim())
      .reduce((sum: number, l: any) => sum + amountOf(l), 0),
  );

  /**
   * What the discount takes off, in money.
   *
   * LABOUR ONLY — the standing rule, and the base is the labour figure the
   * CUSTOMER sees (markup included), so the percentage divides into the row
   * printed above it. `labourDiscountAmount` is the same function the
   * approval page uses, so the document and the page cannot differ.
   *
   * `sectionsOf(quote).discount` decides whether the row is drawn on the
   * customer's copy; it never decides whether the money comes off. A quote
   * that charged the discounted total while printing the list one would not
   * add up, and that is the defect this file exists to prevent.
   *
   * The office copy always shows it, marked, because the controls manage what
   * the CUSTOMER sees rather than blinding the person who priced the job.
   */
  const discountPercent = Number(discount?.percent) || 0;
  const discountAmount = discountPercent > 0
    /*
     * `customerLabourOf` reads `customerQuoteView(quote).laborSubtotal` —
     * labour's share of the printed total, which is exactly the figure the
     * labour rows above are allocated to a few lines up. So the percentage
     * divides into the row the customer is looking at.
     *
     * It replaces `share * atCustomerPrice(laborSubtotal, pricing)`, which
     * scaled by the markup FACTOR instead. On Michael's quote that factor is
     * 1.02 and the spread is 1.5035, so the old expression gave 15,442.80
     * where acceptance had stamped 22,762.91 — three screens, three
     * discounts. One function, one answer.
     */
    ? labourDiscountAmount(customerLabourOf(quote), discountPercent)
    : 0;
  const showDiscountRow = forCustomer ? sectionsOf(quote).discount : true;
  const discountRow = discountAmount > 0
    ? {
        percent: discountPercent,
        amount: discountAmount,
        label: discount?.why || `Discount (${discountPercent}% off labour)`,
        itemised: showDiscountRow,
      }
    : undefined;

  return {
    company: {
      /*
       * Coerced to a string, because jsPDF throws "Invalid arguments passed
       * to jsPDF.text" on undefined rather than drawing nothing — so a quote
       * rendered without a letterhead would produce no document at all
       * instead of one missing its header. Caught by building the real PDF
       * in a test, which is now possible.
       */
      name: company.name || '',
      tagline: company.tagline || '',
      addressLines: [
        [company.address?.line1, company.address?.line2].filter(Boolean).join(', '),
        [company.address?.city, company.address?.state, company.address?.zipCode].filter(Boolean).join(' '),
      ].filter(Boolean) as string[],
      email: company.contact?.email,
      phone: company.contact?.phone,
      website: company.contact?.website,
      logoDataUrl,
      primaryColor: hexToRgb(company.branding?.primaryColor || '#ea580c'),
    },
    heading: 'Estimate',
    number: String(quote?.quoteNumber || quote?.number || ''),
    date: String(quote?.generatedAt || quote?.createdAt || '').slice(0, 10),
    validUntil: quote?.validUntil ? String(quote.validUntil).slice(0, 10) : undefined,
    status: String(quote?.status || 'draft'),
    customer: {
      name: String(workRequest?.customerName || quote?.clientName || quote?.customerName || ''),
      email: workRequest?.customerEmail || quote?.clientEmail || undefined,
      phone: workRequest?.customerPhone || quote?.clientPhone || undefined,
      address: workRequest?.location || quote?.clientAddress || undefined,
    },
    job: {
      title: workRequest?.title || quote?.title || undefined,
      // The estimator's narrative is the job description on the document.
      description: quote?.aiSummary || workRequest?.description || undefined,
    },
    phases,
    emptyReason,
    showLines,
    credits,
    /**
     * What the job comes to before tax and the customer's own credits.
     *
     * On the customer's copy this is the PRICED figure — the quote's own
     * `preTaxTotal`, which is materials, labour and soft costs with the
     * markup on, and exactly `total` less tax plus credits. It used to be
     * materials plus labour AT COST, which is why the column never reached
     * the total: the markup and the soft costs were both missing from it.
     *
     * The office copy keeps the cost figure, which is the one that belongs
     * beside the per-phase "of which ours" lines.
     */
    /*
     * SCALED BY WHAT IS STILL ON THE QUOTE.
     *
     * Every figure below is a STORED one, written when the quote was priced
     * and never rewritten when a line is unticked. `preTaxTotalOf` returns
     * the stored number whenever it has one. So the document drew fifteen
     * lines under a total that still charged for sixteen, and the gap was the
     * removed line — exactly "the line items don't total the total line", in
     * the direction that bills a customer for work that was taken off.
     *
     * `includedShareOf` is 1 for a quote nobody has edited, so this changes
     * nothing about an untouched quote, and it removes an excluded line's
     * share of overhead and profit along with its cost rather than leaving
     * the margin it carried on everything else.
     */
    subtotal: round2(
      (share * (forCustomer
        ? preTaxTotalOf(quote, pricing)
        : Number(quote?.materialsSubtotal || 0) + Number(quote?.laborSubtotal || 0)
          || Number(quote?.totalCost || 0) - Number(quote?.taxAmount || 0))
        || drawnTotal)
      /* The burden and the soft costs drawn above, on our copy. Already
         scaled by , and zero on a customer copy. */
      + officeExtra,
    ),
    tax: round2(share * (Number(quote?.taxAmount) || 0)),
    taxRate: Number(quote?.taxRate) || undefined,
    /**
     * THE TOTAL IS NET OF THE DISCOUNT, and the row sits after the tax.
     *
     * Eric, 2026-11-21, having asked for the discount on the quote: "add pdf".
     * It was on the approval page and nowhere else, so a customer could read
     * one price in their browser and a different one on the document attached
     * to the same email.
     *
     * The order is what makes the column add up: subtotal, tax, discount,
     * total. The approval page takes the discount off `totalCost` without
     * recomputing tax — so this does exactly the same, and the two agree to
     * the penny. Recomputing the tax here instead would be defensible
     * arithmetic and a document that disagrees with the page the customer
     * approves on, which is worse.
     */
    /**
     * Hours spent from the customer's maintenance plan.
     *
     * Not switchable, like the credits above it and for the same reason: it
     * is money off their bill for something they already pay for, and hours
     * leaving their bank are their property. A deduction with nothing
     * explaining it is the one that generates a phone call.
     */
    planHours: planHoursDeduction(quote),
    discount: discountRow,
    total: round2((round2(share * (Number(quote?.totalCost || quote?.total) || 0)) || drawnTotal)
      - (discountRow?.amount || 0)
      - (Number(planHoursDeduction(quote)?.amount) || 0)),
    /**
     * How the total gets paid, when the quote says.
     *
     * NOT SCALED BY `share`, and that is deliberate. Every figure above is
     * multiplied down when a line has been unticked since the quote was
     * priced; the schedule is not, because it is a STORED commitment — the
     * draws were written when somebody agreed them and must not quietly
     * move because a line was removed afterwards. If they no longer sum to
     * the total the document says so rather than hiding the gap, which is
     * what `scheduleMismatch` below is for: the editor has a Rebalance
     * button, and this is how somebody knows to press it.
     */
    paymentSchedule: selectPaymentSchedule(quote, forCustomer),
    notes: quote?.notes || undefined,
  };
}
