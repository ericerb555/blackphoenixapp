import { useState, useEffect } from 'react';
import { X, FileText, Plus, Trash2, Search, User, Calendar, DollarSign, Phone, MapPin, Mail, UserPlus, Smartphone, Eye, EyeOff } from 'lucide-react';
import { InvoiceService, type InvoiceFormData, type InvoiceLineItem } from '../../lib/services/invoiceService';
import { getCustomers, createCustomer, type Customer } from '../../lib/services/customerService';
import { companyInfo } from '../../lib/config/companyInfo';
import { projectId, publicAnonKey } from '../../utils/supabase/info';
import { supabase } from '../../lib/supabase';
import CompanyHeader from '../branding/CompanyHeader';
import AttachablesSearchPanel from './AttachablesSearchPanel';
import UnbilledCallsPanel from './UnbilledCallsPanel';
import { toast } from 'sonner';
import { API_BASE_URL } from '../../lib/apiConfig';

const SERVER = `${API_BASE_URL}/make-server-3eae23a6`;

interface CreateInvoiceModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSuccess: () => void;
  customerId?: string;
  projectId?: string;
  projectData?: any;
  invoice?: any; // pass existing invoice to edit it
}

export default function CreateInvoiceModal({
  isOpen,
  onClose,
  onSuccess,
  customerId,
  projectId,
  projectData,
  invoice,
}: CreateInvoiceModalProps) {
  const isEditMode = !!invoice;
  const [loading, setLoading] = useState(false);
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [showCustomerSearch, setShowCustomerSearch] = useState(!customerId);
  const [selectedCustomer, setSelectedCustomer] = useState<Customer | null>(null);
  const [useManualRecipient, setUseManualRecipient] = useState(false);
  /**
   * A name typed here reaches the CRM by default.
   *
   * It used to default off, so typing somebody's name and saving left no trace
   * of them anywhere — the invoice carried the name as loose text and the
   * contact list never heard of them. Eric, 2026-12-03: *"once i add it it
   * should go to the crm but not a portal until they create it."* That is two
   * separate things and they are two separate checkboxes; only the defaults
   * were wrong.
   *
   * `inviteToApp` below stays OFF, which is the other half of the same
   * sentence: adding a customer must not create a portal account for them.
   */
  const [saveAsContact, setSaveAsContact] = useState(true);
  const [inviteToApp, setInviteToApp] = useState(false);
  const [inviteBySms, setInviteBySms] = useState(false);

  const [formData, setFormData] = useState({
    customer_id: customerId || '',
    project_id: projectId || '',
    customer_name: '',
    customer_email: '',
    customer_phone: '',
    customer_address: '',
    service_address: '',
    recipient_portal: 'customer' as NonNullable<InvoiceFormData['recipient_portal']>,
    payment_rail: 'services' as NonNullable<InvoiceFormData['payment_rail']>,
    /*
     * 'pending' now, not 'draft'. This is what the invoice BECOMES; whether
     * it is issued at all is the `is_draft` below. It had to start at
     * 'draft' while the select offered that option, and that placeholder is
     * exactly what the old promotion existed to undo.
     */
    status: 'pending' as 'draft' | 'pending' | 'paid' | 'partial' | 'overdue' | 'cancelled',
    /*
     * Starts CLEAR, and used to start ticked.
     *
     * While the checkbox was being ignored, starting ticked cost nothing — the
     * invoice went out as pending whatever it showed. Now that the box
     * decides, starting it ticked would silently turn every ordinary invoice
     * into a draft that never reaches anybody. Clear means the outcome a
     * person gets without touching anything is the one they got yesterday:
     * pick a customer, save, the invoice is pending.
     */
    is_draft: false,
    tax_rate: 0,
    discount_amount: 0,
    due_date: '',
    issue_date: new Date().toISOString().split('T')[0],
    notes: '',
    terms: companyInfo.legal.terms,
    internal_notes: '',
  });

  const [grantReason, setGrantReason] = useState('');
  const [grantSaving, setGrantSaving] = useState(false);
  const [grantRecorded, setGrantRecorded] = useState(false);

  /** What this customer is owed, as resolved by the server. */
  const [available, setAvailable] = useState<null | {
    percent: number; capped: boolean; requestedPercent: number;
    components: Array<{ source: string; percent: number; why: string }>;
  }>(null);

  const [lineItems, setLineItems] = useState<InvoiceLineItem[]>([
    { line_number: 1, description: '', quantity: 1, unit_price: 0, is_taxable: true },
  ]);

  useEffect(() => {
    if (isOpen && !customerId) {
      loadCustomers();
    }
    // Pre-fill form from existing invoice when editing
    if (isOpen && invoice) {
      setFormData({
        customer_id: invoice.customer_id || '',
        project_id: invoice.project_id || '',
        customer_name: invoice.customer_name || '',
        customer_email: invoice.customer_email || '',
        customer_phone: invoice.customer_phone || '',
        customer_address: invoice.customer_address || '',
        service_address: invoice.service_address || '',
        recipient_portal: invoice.recipient_portal || 'customer',
        payment_rail: invoice.payment_rail || 'services',
        // An invoice already saved as a draft loads with the box ticked and
        // the select on 'pending' — 'draft' is no longer one of its options,
        // and leaving it selected would render an empty control.
        status: invoice.status === 'draft' ? 'pending' : (invoice.status || 'pending'),
        is_draft: invoice.is_draft ?? false,
        tax_rate: invoice.tax_rate || 0,
        discount_amount: invoice.discount_amount || 0,
        due_date: invoice.due_date || '',
        issue_date: invoice.issue_date || new Date().toISOString().split('T')[0],
        notes: invoice.notes || '',
        terms: invoice.terms || companyInfo.legal.terms,
        internal_notes: invoice.internal_notes || '',
      });
      if (invoice.line_items && invoice.line_items.length > 0) {
        setLineItems(invoice.line_items);
      }
      setShowCustomerSearch(false);
      setUseManualRecipient(Boolean((invoice.customer_email || invoice.customerEmail) && !invoice.customer_id));
      // Off when EDITING, unlike a fresh invoice. Saving an edit is not the
      // moment to quietly add somebody to the contact list — the person doing
      // it is changing an amount or a date, and a CRM write they did not ask
      // for is a surprise. Ticking the box still works.
      setSaveAsContact(false);
      setInviteToApp(false);
    } else if (isOpen) {
      setUseManualRecipient(false);
      setSaveAsContact(true);
      setInviteToApp(false);
    }
  }, [isOpen]);

  /**
   * Resolve the discount for whoever this invoice is addressed to.
   *
   * Re-asked when the customer or the job changes, because both decide the
   * answer: grants can be scoped to a customer, to a job, or to one quote.
   */
  useEffect(() => {
    let cancelled = false;
    const email = String(formData.customer_email || '').trim().toLowerCase();
    if (!isOpen || !email) { setAvailable(null); return; }
    void (async () => {
      try {
        const { data: { session } } = await supabase.auth.getSession();
        if (!session?.access_token) return;
        const url = new URL(`${SERVER}/my-discount`);
        url.searchParams.set('email', email);
        url.searchParams.set('context', 'quote');
        if (formData.project_id) url.searchParams.set('jobId', String(formData.project_id));
        const res = await fetch(url.toString(), { headers: { Authorization: `Bearer ${session.access_token}` } });
        if (!res.ok) return;
        const body = await res.json();
        if (!cancelled && body?.success) {
          setAvailable({
            percent: Number(body.percent) || 0,
            capped: Boolean(body.capped),
            requestedPercent: Number(body.requestedPercent) || 0,
            components: Array.isArray(body.components) ? body.components : [],
          });
        }
      } catch {
        /* An invoice can still be written without knowing the discount. */
      }
    })();
    return () => { cancelled = true; };
  }, [isOpen, formData.customer_email, formData.project_id]);
  useEffect(() => {
    if (customerId && isOpen) {
      loadCustomerData(customerId);
    }
  }, [customerId, isOpen]);

  // Pre-fill form with project data if provided
  useEffect(() => {
    if (projectData && isOpen) {
      setFormData(prev => ({
        ...prev,
        project_id: projectData.id || prev.project_id,
        customer_name: projectData.customerName || prev.customer_name,
        customer_email: projectData.customerEmail || prev.customer_email,
        notes: projectData.title ? `Project: ${projectData.title}\n\n${projectData.description || ''}` : prev.notes,
      }));
      
      /**
       * The quote’s own lines, where there are any.
       *
       * Each arrives already marked for tax by what it is — materials taxable,
       * labour not — because the quote knows the difference and an invoice
       * line, being a description and a number, cannot work it out. Flattening
       * the quote into a single "Project Work" line loses that, and loses the
       * breakdown the customer was shown when they approved it.
       *
       * The single-line fallback is kept for a job with no quote behind it,
       * which is a real case — somebody invoicing a small piece of work
       * directly.
       */
      const quoted = Array.isArray(projectData.lineItems) ? projectData.lineItems : [];
      if (quoted.length > 0) {
        setLineItems(quoted.map((line: any, i: number) => ({
          line_number: i + 1,
          description: String(line.description || 'Line item'),
          quantity: Number(line.quantity) || 1,
          unit_price: Number(line.unit_price) || 0,
          is_taxable: line.is_taxable !== false,
          // A negative line from the quote IS a credit; say so, so the editor
          // shows it as one instead of as a charge with a minus sign.
          kind: Number(line.unit_price) < 0 ? ('credit' as const) : ('charge' as const),
        })));
      } else if (projectData.amount) {
        setLineItems([
          {
            line_number: 1,
            description: projectData.title || 'Project Work',
            quantity: 1,
            unit_price: projectData.amount,
            is_taxable: true,
          },
        ]);
      }
      
      toast.info(`Pre-filled with project data: ${projectData.itemNumber || 'Project'}`);
    }
  }, [projectData, isOpen]);

  const loadCustomers = async () => {
    try {
      const customerData = await getCustomers();
      setCustomers(customerData);
    } catch (error) {
      console.error('Error loading customers:', error);
    }
  };

  const loadCustomerData = async (id: string) => {
    try {
      const customerData = await getCustomers();
      const customer = customerData.find(c => c.id === id);
      if (customer) {
        setSelectedCustomer(customer);
        setFormData(prev => ({
          ...prev,
          customer_id: customer.id,
          customer_name: `${customer.first_name} ${customer.last_name}`,
          customer_email: customer.email,
        }));
      }
    } catch (error) {
      console.error('Error loading customer:', error);
    }
  };

  const handleCustomerSelect = (customer: Customer) => {
    setSelectedCustomer(customer);
    setFormData({
      ...formData,
      customer_id: customer.id,
      customer_name: `${customer.first_name} ${customer.last_name}`,
      customer_email: customer.email,
    });
    setShowCustomerSearch(false);
  };


  /** Write the extra down, so next time it is part of what they are owed. */
  const recordGrant = async () => {
    if (excessPercent <= 0 || !grantReason.trim()) return;
    setGrantSaving(true);
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session?.access_token) throw new Error('Sign in again to record this.');
      /**
       * Scoped to the job where there is one.
       *
       * A discount given on one job is about that job. Scoping it to the
       * customer would quietly apply it to everything they ever buy, which is
       * a much larger decision than the one being made at this moment.
       */
      const res = await fetch(`${SERVER}/discount-grants`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${session.access_token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          scope: formData.project_id ? 'job' : 'customer',
          scopeId: formData.project_id || String(formData.customer_email || '').trim().toLowerCase(),
          percent: excessPercent,
          reason: grantReason.trim(),
        }),
      });
      const body = await res.json().catch(() => null);
      if (!res.ok || body?.success === false) throw new Error(body?.error || 'Could not record the discount.');
      setGrantRecorded(true);
      toast.success(`${excessPercent}% recorded against this ${formData.project_id ? 'job' : 'customer'}`);
    } catch (error: any) {
      toast.error(error?.message || 'Could not record the discount.');
    } finally { setGrantSaving(false); }
  };

  const addLineItem = () => {
    setLineItems([
      ...lineItems,
      {
        line_number: lineItems.length + 1,
        description: '',
        quantity: 1,
        unit_price: 0,
        is_taxable: true,
      },
    ]);
  };

  /**
   * Emergency callouts, already priced when the call was closed.
   *
   * The ids are held until the invoice saves. Marking a call as billed before
   * there is an invoice to bill it on would strand it: an invoice that fails
   * to save would leave the call marked, and a marked call is one nobody ever
   * bills. So the marker is written afterwards, and `sourceCallId` on the line
   * is what makes the billing detectable even if that write never happens.
   */
  const [callsToMark, setCallsToMark] = useState<string[]>([]);

  const addCallLines = (lines: any[], callIds: string[]) => {
    setLineItems((prev) => [...prev, ...lines]);
    setCallsToMark((prev) => [...new Set([...prev, ...callIds])]);
  };

  /**
   * A credit: something the customer paid for themselves, coming off the bill.
   *
   * Negative, and taxable. The tax part is not an oversight — a credit against
   * material is material leaving the bill, so it takes its tax with it. Marking
   * it non-taxable would drop the charge and keep tax on something no longer
   * being sold.
   */
  const addCredit = () => {
    setLineItems([
      ...lineItems,
      {
        line_number: lineItems.length + 1,
        description: 'Credit — customer-supplied material',
        kind: 'credit' as const,
        quantity: 1,
        unit_price: 0,
        is_taxable: true,
      },
    ]);
  };

  const removeLineItem = (index: number) => {
    if (lineItems.length > 1) {
      setLineItems(lineItems.filter((_, i) => i !== index));
    }
  };

  const updateLineItem = (index: number, field: keyof InvoiceLineItem, value: any) => {
    const updated = [...lineItems];
    updated[index] = { ...updated[index], [field]: value };
    setLineItems(updated);
  };

  /**
   * EXCLUDED LINES ARE NOT CHARGED FOR.
   *
   * The difference between the invoice's two toggles, and the line of code
   * that makes it real. "Hidden" means the customer is not shown the line
   * but is still paying for it, so it stays in this sum. "Off invoice" means
   * the work is not being billed, so it must come out and the total has to
   * drop by exactly its amount.
   *
   * Absent means included, so every invoice already written is unchanged.
   */
  const onInvoice = (item: InvoiceLineItem) => item.included !== false;

  const calculateSubtotal = () => {
    return lineItems.filter(onInvoice).reduce((sum, item) => sum + item.quantity * item.unit_price, 0);
  };

  const calculateTax = () => {
    const subtotal = calculateSubtotal();
    return subtotal * (formData.tax_rate / 100);
  };

  const calculateTotal = () => {
    return calculateSubtotal() + calculateTax() - formData.discount_amount;
  };

  /**
   * How much of this discount is new.
   *
   * Everything already resolved — the plan and existing grants — is subtracted,
   * because recording it again would count it twice on the next invoice.
   */
  const appliedPercent = (() => {
    const subtotal = calculateSubtotal();
    if (subtotal <= 0) return 0;
    return Math.round((formData.discount_amount / subtotal) * 10000) / 100;
  })();
  const excessPercent = Math.round((appliedPercent - (available?.percent || 0)) * 100) / 100;

  // Split a "First Last" string into first/last name parts.
  const splitName = (full: string): { first: string; last: string } => {
    const parts = full.trim().split(/\s+/);
    return { first: parts[0] || full.trim(), last: parts.slice(1).join(' ') };
  };

  // Persist the manually-entered recipient into the CRM as a new contact.
  const saveNewContact = async (): Promise<string | null> => {
    const { first, last } = splitName(formData.customer_name);
    try {
      const created = await createCustomer({
        first_name: first,
        last_name: last,
        email: formData.customer_email.trim(),
        phone: formData.customer_phone.trim() || undefined,
        address_line1: formData.customer_address.trim() || undefined,
        status: 'active',
        source: 'invoice',
      });
      toast.success(`Added ${created.first_name} ${created.last_name} to your contacts`);
      return created.id;
    } catch (err: any) {
      console.error('Failed to save new contact from invoice modal:', err);
      toast.error(`Could not save contact: ${err?.message || err}`);
      return null;
    }
  };

  // Invite the recipient to their portal so their future activity links to them.
  const sendAppInvite = async () => {
    try {
      const { data: { session } } = await supabase.auth.getSession();
      const token = session?.access_token || publicAnonKey;
      const phone = formData.customer_phone.trim();
      const res = await fetch(`${SERVER}/owner-provisioning/invites`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          name: formData.customer_name.trim(),
          email: formData.customer_email.trim(),
          phone,
          portalType: formData.recipient_portal,
          fullAccess: true,
          sendEmail: true,
          sendSms: inviteBySms && !!phone,
        }),
      });
      if (res.status === 409) {
        toast.info('This person already has an account or a pending invite.');
        return;
      }
      if (!res.ok) {
        const detail = await res.text().catch(() => '');
        throw new Error(`${res.status} ${detail}`);
      }
      toast.success('Portal invite sent!');
    } catch (err: any) {
      console.error('Failed to send portal invite from invoice modal:', err);
      toast.error(`Invoice saved, but the portal invite failed: ${err?.message || err}`);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();

    /*
     * Only a draft may be addressed to nobody.
     *
     * The test was `formData.status !== 'draft'`, which worked only because
     * 'draft' was also the placeholder every invoice started on — so this
     * never actually fired on the path it was written for, and would now
     * fire on every ordinary one, 'pending' being the placeholder today.
     * The checkbox is the thing that says "not issued yet", so it is the
     * thing to ask.
     */
    const hasRecipient = Boolean(formData.customer_id || (formData.customer_name.trim() && formData.customer_email.trim()));
    if (!hasRecipient && !formData.is_draft) {
      toast.error('Choose a saved customer, enter a recipient, or tick Save as Draft');
      return;
    }

    if (lineItems.some(item => !item.description.trim())) {
      toast.error('Please fill in all line item descriptions');
      return;
    }

    /*
     * WHAT "SAVE AS DRAFT" MEANT: nothing, as soon as the invoice had a
     * customer on it.
     *
     * This was `const isDraft = !hasRecipient` — the only question asked was
     * whether a recipient existed, and the checkbox the person had just ticked
     * was never read. `handleCustomerSelect` does not touch `is_draft`
     * either, so the ordinary path — open the modal, pick a saved customer,
     * save — showed "Save as Draft" TICKED and posted
     * `status: "pending", is_draft: false`. Captured from the wire on
     * 2026-12-03 with the box ticked, to be sure it was not a misreading.
     *
     * On a live app that is a customer being billed by a screen that said it
     * was saving a draft.
     *
     * The checkbox is now the answer. `!hasRecipient` still forces a draft on
     * top of it: an invoice addressed to nobody cannot be anything else.
     *
     * THE SECOND CONTROL IS GONE. There used to be a draft → pending
     * promotion here, because `status` started at 'draft' as a placeholder
     * rather than as a choice and a real invoice had to escape it. That left
     * the Status select able to read "Draft" while the invoice saved as
     * pending — the same lie in a second place. The select no longer offers
     * Draft at all; the checkbox owns whether this is issued, the select says
     * what it is once it is, and `finalStatus` can now just be what the
     * screen shows.
     */
    const isDraft = !hasRecipient || formData.is_draft;
    const finalStatus = isDraft ? 'draft' : formData.status;

    setLoading(true);
    try {
      // Optionally persist the manual recipient into the CRM first, so the
      // invoice can be linked to a real contact id.
      let resolvedCustomerId = formData.customer_id;
      if (useManualRecipient && saveAsContact && !resolvedCustomerId && formData.customer_name.trim() && formData.customer_email.trim()) {
        const newId = await saveNewContact();
        if (newId) resolvedCustomerId = newId;
      }

      const invoiceData: InvoiceFormData = {
        ...formData,
        customer_id: resolvedCustomerId,
        status: finalStatus,
        is_draft: isDraft,
        line_items: lineItems,
      };

      let error: any;
      let saved: any = null;
      if (isEditMode && invoice?.id) {
        ({ data: saved, error } = await InvoiceService.updateInvoice(invoice.id, invoiceData));
      } else {
        ({ data: saved, error } = await InvoiceService.createInvoice(invoiceData));
      }

      if (error) throw error;

      /*
       * Record which callouts this invoice billed, now that it exists.
       *
       * After the save, never before — see `addCallLines`. A failure here is
       * logged and not raised: the invoice is already saved and correct, and
       * the line on it carries the call id, so a lost marker costs a lookup
       * rather than a double billing.
       */
      if (callsToMark.length) {
        const invoiceRef = String(saved?.invoice_number || saved?.id || invoice?.id || '').trim();
        if (invoiceRef) {
          const { data: { session } } = await supabase.auth.getSession();
          const token = session?.access_token;
          if (token) {
            await Promise.all(callsToMark.map(async (callId) => {
              try {
                const res = await fetch(`${SERVER}/on-call-calls/${encodeURIComponent(callId)}/invoiced`, {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
                  body: JSON.stringify({ invoiceId: invoiceRef }),
                });
                if (!res.ok) {
                  const body = await res.json().catch(() => ({}));
                  console.log('[invoice] could not mark call', callId, body?.error || res.status);
                }
              } catch (err: any) {
                console.log('[invoice] could not mark call', callId, err?.message || err);
              }
            }));
          }
        }
        setCallsToMark([]);
      }

      // Fire the portal invite after the invoice is safely saved.
      if (useManualRecipient && inviteToApp && formData.customer_name.trim() && formData.customer_email.trim()) {
        await sendAppInvite();
      }

      if (isEditMode) {
        toast.success('Invoice updated successfully!');
      } else if (isDraft) {
        toast.success('Draft invoice saved! You can assign a customer later.');
      } else {
        toast.success('Invoice created successfully!');
      }
      onSuccess();
      handleClose();
    } catch (error: any) {
      console.error('Error creating invoice:', error);
      toast.error(error.message || 'Failed to create invoice');
    } finally {
      setLoading(false);
    }
  };

  const handleClose = () => {
    setFormData({
      customer_id: '',
      project_id: '',
      customer_name: '',
      customer_email: '',
      customer_phone: '',
      customer_address: '',
      service_address: '',
      recipient_portal: 'customer',
      payment_rail: 'services',
      status: 'pending',
      // Matches the initial state above — the next invoice opened from this
      // modal must start the same way whether or not one was closed first.
      is_draft: false,
      tax_rate: 0,
      discount_amount: 0,
      due_date: '',
      issue_date: new Date().toISOString().split('T')[0],
      notes: '',
      terms: 'Payment due within 30 days',
      internal_notes: '',
    });
    setLineItems([
      { line_number: 1, description: '', quantity: 1, unit_price: 0, is_taxable: true },
    ]);
    setSelectedCustomer(null);
    setUseManualRecipient(false);
    setSaveAsContact(true);
    setInviteToApp(false);
    setInviteBySms(false);
    setShowCustomerSearch(false);
    onClose();
  };

  const filteredCustomers = customers.filter(
    (customer) =>
      searchQuery === '' ||
      `${customer.first_name} ${customer.last_name}`.toLowerCase().includes(searchQuery.toLowerCase()) ||
      customer.email.toLowerCase().includes(searchQuery.toLowerCase()) ||
      customer.company?.toLowerCase().includes(searchQuery.toLowerCase())
  );

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 bg-black/50 backdrop-blur-sm flex items-center justify-center z-50 p-4">
      <div className="bg-[#1A1A1A] rounded-2xl border border-[#2A2A2A] w-full max-w-5xl max-h-[90vh] overflow-y-auto">
        {/* Header */}
        <div className="sticky top-0 bg-gradient-to-r from-orange-600 to-orange-700 px-6 py-4 flex items-center justify-between rounded-t-2xl z-10">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 bg-white/20 rounded-xl flex items-center justify-center">
              <FileText className="w-5 h-5 text-white" />
            </div>
            <div>
              <h2 className="text-xl font-bold text-white">{isEditMode ? 'Edit Invoice' : 'Create Invoice'}</h2>
              <p className="text-sm text-orange-100">Add line items and customer details</p>
            </div>
          </div>
          <button
            onClick={handleClose}
            className="w-8 h-8 rounded-lg hover:bg-white/20 flex items-center justify-center transition"
          >
            <X className="w-5 h-5 text-white" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-6 space-y-6">
          {/* Company Branding Header */}
          <CompanyHeader variant="invoice" showFullDetails={true} />

          {/* Customer Selection */}
          <div>
            <h3 className="text-lg font-semibold text-white mb-4 flex items-center gap-2">
              <User className="w-5 h-5 text-orange-400" />
              Customer
            </h3>

            {useManualRecipient ? (
              <div className="space-y-4 rounded-xl border border-orange-500/30 bg-orange-500/5 p-4">
                <div className="flex items-start justify-between gap-3">
                  <div><p className="font-semibold text-white">New customer</p><p className="text-sm text-gray-400">Type their details. They are added to your contacts when you save — no account is created for them.</p></div>
                  <button type="button" onClick={() => { setUseManualRecipient(false); setShowCustomerSearch(true); setFormData({ ...formData, customer_id: '', customer_name: '', customer_email: '' }); }} className="text-sm font-semibold text-orange-400 hover:text-orange-300">Choose saved customer</button>
                </div>
                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="relative">
                    <User className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-500" />
                    <input required value={formData.customer_name} onChange={(e) => setFormData({ ...formData, customer_name: e.target.value })} placeholder="Customer name" className="w-full pl-11 rounded-lg border border-[#2A2A2A] bg-[#0A0A0A] pr-3 py-2.5 text-white placeholder-gray-500 focus:outline-none focus:ring-2 focus:ring-orange-500/50" />
                  </div>
                  <div className="relative">
                    <Mail className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-500" />
                    <input required type="email" value={formData.customer_email} onChange={(e) => setFormData({ ...formData, customer_email: e.target.value })} placeholder="Email address" className="w-full pl-11 rounded-lg border border-[#2A2A2A] bg-[#0A0A0A] pr-3 py-2.5 text-white placeholder-gray-500 focus:outline-none focus:ring-2 focus:ring-orange-500/50" />
                  </div>
                  <div className="relative">
                    <Phone className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-500" />
                    <input type="tel" value={formData.customer_phone} onChange={(e) => setFormData({ ...formData, customer_phone: e.target.value })} placeholder="Phone number" className="w-full pl-11 rounded-lg border border-[#2A2A2A] bg-[#0A0A0A] pr-3 py-2.5 text-white placeholder-gray-500 focus:outline-none focus:ring-2 focus:ring-orange-500/50" />
                  </div>
                  <div className="relative">
                    <MapPin className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-500" />
                    <input value={formData.customer_address} onChange={(e) => setFormData({ ...formData, customer_address: e.target.value })} placeholder="Billing address" className="w-full pl-11 rounded-lg border border-[#2A2A2A] bg-[#0A0A0A] pr-3 py-2.5 text-white placeholder-gray-500 focus:outline-none focus:ring-2 focus:ring-orange-500/50" />
                  </div>
                  <select value={formData.recipient_portal} onChange={(e) => setFormData({ ...formData, recipient_portal: e.target.value as NonNullable<InvoiceFormData['recipient_portal']> })} className="w-full rounded-lg border border-[#2A2A2A] bg-[#0A0A0A] px-3 py-2.5 text-white focus:outline-none focus:ring-2 focus:ring-orange-500/50">
                    <option value="customer">Customer portal</option><option value="vendor">Vendor portal</option><option value="advertiser">Advertiser portal</option><option value="subcontractor">Subcontractor portal</option><option value="employee">Employee / technician portal</option><option value="investor">Investor portal</option><option value="property_manager">Property manager portal</option><option value="condo_manager">Condo manager portal</option><option value="landlord">Landlord portal</option><option value="territory_owner">Territory owner portal</option>
                  </select>
                  <select value={formData.payment_rail} onChange={(e) => setFormData({ ...formData, payment_rail: e.target.value as NonNullable<InvoiceFormData['payment_rail']> })} className="w-full rounded-lg border border-[#2A2A2A] bg-[#0A0A0A] px-3 py-2.5 text-white focus:outline-none focus:ring-2 focus:ring-orange-500/50">
                    <option value="services">Black Phoenix Builds — services & projects</option><option value="tbpco_ecommerce">TBPCO E-commerce — merchandise</option>
                  </select>
                </div>

                {/* Save as contact + portal invite */}
                <div className="space-y-2 border-t border-orange-500/20 pt-3">
                  <label className="flex items-start gap-3 cursor-pointer">
                    <input type="checkbox" checked={saveAsContact} onChange={(e) => setSaveAsContact(e.target.checked)} className="mt-0.5 w-4 h-4 rounded bg-[#0A0A0A] border border-[#2A2A2A] text-orange-600 focus:ring-2 focus:ring-orange-500/50" />
                    <span className="text-sm text-gray-300 flex items-center gap-1.5"><UserPlus className="w-4 h-4 text-orange-400" /> Add them to your contacts (CRM)</span>
                  </label>
                  <label className="flex items-start gap-3 cursor-pointer">
                    <input type="checkbox" checked={inviteToApp} onChange={(e) => setInviteToApp(e.target.checked)} className="mt-0.5 w-4 h-4 rounded bg-[#0A0A0A] border border-[#2A2A2A] text-orange-600 focus:ring-2 focus:ring-orange-500/50" />
                    <span className="text-sm text-gray-300">Also invite them to create a portal account — leave this off and they simply get the invoice</span>
                  </label>
                  {inviteToApp && (
                    <label className="flex items-start gap-3 cursor-pointer pl-7">
                      <input type="checkbox" checked={inviteBySms} onChange={(e) => setInviteBySms(e.target.checked)} disabled={!formData.customer_phone.trim()} className="mt-0.5 w-4 h-4 rounded bg-[#0A0A0A] border border-[#2A2A2A] text-orange-600 focus:ring-2 focus:ring-orange-500/50 disabled:opacity-40" />
                      <span className="text-sm text-gray-400 flex items-center gap-1.5"><Smartphone className="w-4 h-4 text-orange-400" /> Also text the invite {formData.customer_phone.trim() ? '' : '(add a phone number first)'}</span>
                    </label>
                  )}
                </div>
              </div>
            ) : selectedCustomer ? (
              <div className="bg-[#0A0A0A] border border-[#2A2A2A] rounded-xl p-4 flex items-center justify-between">
                <div className="flex items-center gap-3">
                  <div className="w-12 h-12 bg-gradient-to-br from-orange-600 to-orange-700 rounded-xl flex items-center justify-center text-white font-semibold">
                    {selectedCustomer.first_name.charAt(0)}{selectedCustomer.last_name.charAt(0)}
                  </div>
                  <div>
                    <p className="font-semibold text-white">
                      {selectedCustomer.first_name} {selectedCustomer.last_name}
                    </p>
                    <p className="text-sm text-gray-400">{selectedCustomer.email}</p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setSelectedCustomer(null);
                    setShowCustomerSearch(true);
                    setFormData({ ...formData, customer_id: '', customer_name: '', customer_email: '' });
                  }}
                  className="px-4 py-2 bg-[#2A2A2A] hover:bg-[#3A3A3A] text-gray-300 rounded-lg text-sm font-semibold transition"
                >
                  Change
                </button>
              </div>
            ) : showCustomerSearch ? (
              <div className="space-y-3">
                <div className="flex items-center justify-between mb-2">
                  <div className="relative flex-1">
                    <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-5 h-5 text-gray-500" />
                    <input
                      type="text"
                      placeholder="Search customers by name, email, or company..."
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      className="w-full pl-11 pr-4 py-3 bg-[#0A0A0A] border border-[#2A2A2A] rounded-xl text-white placeholder-gray-500 focus:outline-none focus:ring-2 focus:ring-orange-500/50"
                    />
                  </div>
                  {/*
                    "Invoice a Portal", this said, and that is why nobody could
                    find it. Eric, 2026-12-03: *"why cant i add a name into the
                    invoice i do need this option"* — the option was right here
                    and was named after a portal account, which is the thing he
                    explicitly does NOT want created. Typing a new customer's
                    name is the ordinary case; invoicing somebody who already
                    has a portal is the special one. The label now says what
                    pressing it does.
                  */}
                  <button type="button" onClick={() => { setUseManualRecipient(true); setSelectedCustomer(null); setShowCustomerSearch(false); setFormData({ ...formData, customer_id: '', status: 'pending', is_draft: false }); }} className="ml-3 shrink-0 inline-flex items-center gap-1.5 px-4 py-3 bg-orange-600 hover:bg-orange-500 text-white rounded-xl text-sm font-semibold transition"><UserPlus className="w-4 h-4" />New customer</button>
                  {/* `shrink-0` on both: the row is a flex with a `flex-1`
                      search box, and without it the buttons were compressed
                      into and behind the input at the modal's own width. */}
                  <button type="button" onClick={() => { setShowCustomerSearch(false); setFormData({ ...formData, is_draft: true, status: 'pending' }); }} className="ml-3 shrink-0 px-4 py-3 bg-[#2A2A2A] hover:bg-[#3A3A3A] text-gray-300 rounded-xl text-sm font-semibold transition">Draft</button>
                </div>

                <div className="max-h-60 overflow-y-auto space-y-2">
                  {filteredCustomers.length > 0 ? (
                    filteredCustomers.map((customer) => (
                      <button
                        key={customer.id}
                        type="button"
                        onClick={() => handleCustomerSelect(customer)}
                        className="w-full flex items-center gap-3 p-3 bg-[#0A0A0A] border border-[#2A2A2A] rounded-xl hover:border-orange-500/30 transition text-left"
                      >
                        <div className="w-10 h-10 bg-gradient-to-br from-orange-600 to-orange-700 rounded-lg flex items-center justify-center text-white font-semibold text-sm">
                          {customer.first_name.charAt(0)}{customer.last_name.charAt(0)}
                        </div>
                        <div>
                          <p className="font-semibold text-white">
                            {customer.first_name} {customer.last_name}
                          </p>
                          <p className="text-sm text-gray-400">{customer.email}</p>
                        </div>
                      </button>
                    ))
                  ) : (
                    <div className="text-center py-8 text-gray-400">
                      <User className="w-12 h-12 mx-auto mb-3 opacity-30" />
                      <p>No customers found</p>
                      <p className="text-sm mt-1">Try a different search or save as draft</p>
                    </div>
                  )}
                </div>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setShowCustomerSearch(true)}
                className="w-full px-4 py-3 border-2 border-dashed border-[#2A2A2A] rounded-xl text-gray-400 hover:border-orange-500/30 hover:text-orange-400 transition flex items-center justify-center gap-2"
              >
                <User className="w-5 h-5" />
                <span>Select Customer (Optional - can save as draft)</span>
              </button>
            )}
          </div>

          {/* Invoice Details */}
          <div>
            <h3 className="text-lg font-semibold text-white mb-4 flex items-center gap-2">
              <Calendar className="w-5 h-5 text-orange-400" />
              Invoice Details
            </h3>
            <div className="grid grid-cols-2 gap-4">
              <div>
                <label className="block text-sm font-medium text-gray-300 mb-2">Issue Date</label>
                <input
                  type="date"
                  value={formData.issue_date}
                  onChange={(e) => setFormData({ ...formData, issue_date: e.target.value })}
                  className="w-full px-4 py-3 bg-[#0A0A0A] border border-[#2A2A2A] rounded-xl text-white focus:outline-none focus:ring-2 focus:ring-orange-500/50"
                />
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-300 mb-2">Due Date</label>
                <input
                  type="date"
                  value={formData.due_date}
                  onChange={(e) => setFormData({ ...formData, due_date: e.target.value })}
                  className="w-full px-4 py-3 bg-[#0A0A0A] border border-[#2A2A2A] rounded-xl text-white focus:outline-none focus:ring-2 focus:ring-orange-500/50"
                />
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-300 mb-2">Status</label>
                {/*
                  NO "Draft" OPTION, and that is the whole repair.
                  Draft-ness had two controls — this select and the checkbox
                  beside it — which is how they came to disagree. Now the
                  checkbox owns whether the invoice is issued at all, and this
                  says what it is once it is. Disabled while it is a draft,
                  because a draft has no status to pick.
                */}
                <select
                  value={formData.status}
                  disabled={formData.is_draft}
                  onChange={(e) => setFormData({ ...formData, status: e.target.value as any })}
                  className="w-full px-4 py-3 bg-[#0A0A0A] border border-[#2A2A2A] rounded-xl text-white focus:outline-none focus:ring-2 focus:ring-orange-500/50 disabled:opacity-40 disabled:cursor-not-allowed"
                >
                  <option value="pending">Pending</option>
                  <option value="paid">Paid</option>
                  <option value="partial">Partial</option>
                  <option value="overdue">Overdue</option>
                  <option value="cancelled">Cancelled</option>
                </select>
              </div>
              <div className="flex items-center gap-2">
                <input
                  type="checkbox"
                  id="is_draft"
                  checked={formData.is_draft}
                  onChange={(e) => setFormData({ ...formData, is_draft: e.target.checked })}
                  className="w-5 h-5 rounded bg-[#0A0A0A] border border-[#2A2A2A] text-orange-600 focus:ring-2 focus:ring-orange-500/50"
                />
                <label htmlFor="is_draft" className="text-sm font-medium text-gray-300">
                  Save as Draft
                </label>
              </div>
            </div>

            {/* Address of Service — where the work was performed (may differ from billing) */}
            <div className="mt-4">
              <label className="block text-sm font-medium text-gray-300 mb-2 flex items-center gap-2">
                <MapPin className="w-4 h-4 text-orange-400" />
                Address of Service
              </label>
              <input
                type="text"
                value={formData.service_address}
                onChange={(e) => setFormData({ ...formData, service_address: e.target.value })}
                placeholder="Where the service was performed (street, city, state, ZIP)"
                className="w-full px-4 py-3 bg-[#0A0A0A] border border-[#2A2A2A] rounded-xl text-white placeholder-gray-500 focus:outline-none focus:ring-2 focus:ring-orange-500/50"
              />
              <p className="mt-1 text-xs text-gray-500">Leave blank to use the billing address.</p>
            </div>
          </div>

          {/* Line Items */}
          <div>
            <div className="flex items-center justify-between mb-4">
              <h3 className="text-lg font-semibold text-white flex items-center gap-2">
                <DollarSign className="w-5 h-5 text-orange-400" />
                Line Items
              </h3>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={addLineItem}
                  className="flex items-center gap-2 px-4 py-2 bg-orange-600 hover:bg-orange-700 text-white rounded-lg text-sm font-semibold transition"
                >
                  <Plus className="w-4 h-4" />
                  Add Item
                </button>
                {/*
                  Enter the amount as a positive number; it is subtracted on the
                  bill. Asking somebody to type a minus sign is asking them to
                  forget it once and overcharge a customer.
                */}
                <button
                  type="button"
                  onClick={addCredit}
                  title="Something the customer bought themselves, coming off this bill"
                  className="flex items-center gap-2 rounded-lg border border-emerald-500/40 px-4 py-2 text-sm font-semibold text-emerald-300 transition hover:bg-emerald-500/10"
                >
                  <Plus className="w-4 h-4" />
                  Add Credit
                </button>
              </div>
            </div>

            <div className="space-y-3">
              {lineItems.map((item, index) => (
                /*
                  A credit is tinted and labelled rather than left to be inferred
                  from a minus sign, which is the one character on an invoice
                  nobody notices missing.
                */
                <div key={index} className="bg-[#0A0A0A] border border-[#2A2A2A] rounded-xl p-4">
                  <div className="grid grid-cols-12 gap-3">
                    <div className="col-span-5">
                      <label className="block text-xs font-medium text-gray-400 mb-1">
                        Description <span className="text-red-400">*</span>
                      </label>
                      <input
                        type="text"
                        required
                        value={item.description}
                        onChange={(e) => updateLineItem(index, 'description', e.target.value)}
                        className="w-full px-3 py-2 bg-[#1A1A1A] border border-[#2A2A2A] rounded-lg text-white text-sm focus:outline-none focus:ring-2 focus:ring-orange-500/50"
                        placeholder="Service or product name"
                      />
                    </div>
                    <div className="col-span-2">
                      <label className="block text-xs font-medium text-gray-400 mb-1">Quantity</label>
                      <input
                        type="number"
                        min="1"
                        step="0.01"
                        value={item.quantity}
                        onChange={(e) => updateLineItem(index, 'quantity', parseFloat(e.target.value) || 1)}
                        className="w-full px-3 py-2 bg-[#1A1A1A] border border-[#2A2A2A] rounded-lg text-white text-sm focus:outline-none focus:ring-2 focus:ring-orange-500/50"
                      />
                    </div>
                    <div className="col-span-2">
                      <label className="block text-xs font-medium text-gray-400 mb-1">Unit Price</label>
                      <input
                        type="number"
                        min="0"
                        step="0.01"
                        value={item.kind === 'credit' ? Math.abs(item.unit_price) : item.unit_price}
                        onChange={(e) => {
                          const typed = Math.abs(parseFloat(e.target.value) || 0);
                          /**
                           * A credit is stored negative and typed positive.
                           * Asking somebody to remember a minus sign is asking
                           * them to forget it once and overcharge a customer.
                           */
                          updateLineItem(index, 'unit_price', item.kind === 'credit' ? -typed : typed);
                        }}
                        className="w-full px-3 py-2 bg-[#1A1A1A] border border-[#2A2A2A] rounded-lg text-white text-sm focus:outline-none focus:ring-2 focus:ring-orange-500/50"
                      />
                    </div>
                    <div className="col-span-2">
                      <label className="block text-xs font-medium text-gray-400 mb-1">Amount</label>
                      <div className="px-3 py-2 bg-[#1A1A1A] border border-[#2A2A2A] rounded-lg text-orange-400 font-semibold text-sm">
                        ${(item.quantity * item.unit_price).toFixed(2)}
                      </div>
                    </div>
                    <div className="col-span-1 flex items-end">
                      <button
                        type="button"
                        onClick={() => removeLineItem(index)}
                        disabled={lineItems.length === 1}
                        className="w-full px-2 py-2 bg-red-600/10 hover:bg-red-600/20 text-red-400 rounded-lg transition disabled:opacity-50 disabled:cursor-not-allowed"
                      >
                        <Trash2 className="w-4 h-4 mx-auto" />
                      </button>
                    </div>
                  </div>

                  {/*
                    Show this line to the customer, or keep the money without
                    the detail.

                    "i should be able to click individual items to show on the
                    invoice i can only show all or none?" — this is the per
                    line control. It was not all-or-none before, it was none:
                    the invoice rendered every line unconditionally.

                    Hiding does NOT reduce the bill. The line stays in every
                    total and the phase it belongs to still costs what it
                    costs; the customer simply is not shown the breakdown of
                    it. That is enforced on the server by
                    `customerInvoiceView`, not here — a line filtered out in
                    the browser has already been sent to it.
                  */}
                  <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-[#1A1A1A] pt-3">
                    {/*
                      On the invoice at all, which is a different question
                      from whether the customer sees the line — and the
                      difference is money. Off means not billed and the total
                      drops; hidden means billed without itemising.
                    */}
                    <button
                      type="button"
                      onClick={() => updateLineItem(index, 'included', item.included === false)}
                      className={`flex items-center gap-1.5 rounded px-2 py-1 text-[11px] font-bold uppercase tracking-wide transition ${
                        item.included === false
                          ? 'border border-gray-700 bg-black/40 text-gray-500 hover:text-gray-300'
                          : 'border border-emerald-500/40 bg-emerald-500/10 text-emerald-400'
                      }`}
                      title={item.included === false
                        ? 'Not billed. Click to put it back on the invoice.'
                        : 'Billed. Click to take it off — the total will drop.'}
                    >
                      {item.included === false ? 'Off invoice' : 'On invoice'}
                    </button>
                    {item.included === false && (
                      <span className="text-[11px] text-gray-500">Not charged — the total drops by this amount.</span>
                    )}
                    <button
                      type="button"
                      disabled={item.included === false}
                      onClick={() => updateLineItem(index, 'visible', item.visible === false)}
                      className={`flex items-center gap-1.5 rounded px-2 py-1 text-[11px] font-bold uppercase tracking-wide transition disabled:opacity-40 ${
                        item.visible === false
                          ? 'border border-amber-500/40 bg-amber-500/10 text-amber-400'
                          : 'border border-[#2A2A2A] text-gray-500 hover:text-gray-300'
                      }`}
                      title={item.included === false
                        ? 'Not on the invoice, so there is nothing to show or hide.'
                        : item.visible === false
                          ? 'The customer is not shown this line. Its cost is still charged.'
                          : 'The customer sees this line itemised.'}
                    >
                      {item.visible === false
                        ? <><EyeOff className="h-3 w-3" /> Hidden from customer</>
                        : <><Eye className="h-3 w-3" /> Shown</>}
                    </button>
                    {item.visible === false && (
                      <span className="text-[11px] text-gray-500">
                        Still charged — the cost stays in the phase total and the invoice total.
                      </span>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* Totals */}
          <div className="bg-[#0A0A0A] border border-[#2A2A2A] rounded-xl p-6">
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-gray-400">Subtotal</span>
                <span className="text-white font-semibold">${calculateSubtotal().toFixed(2)}</span>
              </div>
              <div className="flex items-center gap-4">
                <label className="text-gray-400">Tax Rate (%)</label>
                <input
                  type="number"
                  min="0"
                  max="100"
                  step="0.1"
                  value={formData.tax_rate}
                  onChange={(e) => setFormData({ ...formData, tax_rate: parseFloat(e.target.value) || 0 })}
                  className="w-24 px-3 py-2 bg-[#1A1A1A] border border-[#2A2A2A] rounded-lg text-white text-sm focus:outline-none focus:ring-2 focus:ring-orange-500/50"
                />
                <span className="ml-auto text-white font-semibold">${calculateTax().toFixed(2)}</span>
              </div>
              <div className="flex items-center gap-4">
                <label className="text-gray-400">Discount ($)</label>
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  value={formData.discount_amount}
                  onChange={(e) => setFormData({ ...formData, discount_amount: parseFloat(e.target.value) || 0 })}
                  className="w-32 px-3 py-2 bg-[#1A1A1A] border border-[#2A2A2A] rounded-lg text-white text-sm focus:outline-none focus:ring-2 focus:ring-orange-500/50"
                />
                <span className="ml-auto text-white font-semibold">-${formData.discount_amount.toFixed(2)}</span>
              </div>
              {/*
                What this customer is actually owed, and one press to apply it.

                The figure is the server’s: the plan they pay for plus every
                grant an administrator has made, added up and capped. Typing it
                from memory is how a customer ends up with a different discount
                from the one they were promised.
              */}
              {available && available.percent > 0 && (
                <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/5 p-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-semibold text-emerald-300">
                      {available.percent}% available
                    </span>
                    <button
                      type="button"
                      onClick={() => setFormData({
                        ...formData,
                        discount_amount: Math.round(calculateSubtotal() * (available.percent / 100) * 100) / 100,
                      })}
                      className="rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-bold text-white transition hover:bg-emerald-500"
                    >
                      Apply
                    </button>
                  </div>
                  <ul className="mt-2 space-y-0.5">
                    {available.components.map((c, i) => (
                      <li key={i} className="text-[11px] text-gray-400">
                        {c.percent}% — {c.why}{c.source === 'grant' ? ' (granted)' : ''}
                      </li>
                    ))}
                  </ul>
                  {available.capped && (
                    <p className="mt-2 text-[11px] leading-4 text-amber-300">
                      These add up to {available.requestedPercent}%, which is over the cap. {available.percent}% is the most that can be applied.
                    </p>
                  )}
                </div>
              )}

              {/*
                Everything this customer holds, searchable, so more than one thing
                can go on and nobody has to remember what they were promised.

                A percentage lands in the discount figure above. A gift card or
                banked hours do not: they settle a balance rather than changing the
                price, so they wait until the invoice is issued and there is
                something to pay.
              */}
              <AttachablesSearchPanel
                email={formData.customer_email}
                jobId={formData.project_id}
                subtotal={calculateSubtotal()}
                invoiceId={invoice?.id}
                issued={Boolean(invoice?.id) && !formData.is_draft && formData.status !== 'draft'}
                onPercentChange={(delta) => setFormData((prev) => {
                  const worth = Math.round(calculateSubtotal() * (delta / 100) * 100) / 100;
                  return { ...prev, discount_amount: Math.max(0, Math.round((prev.discount_amount + worth) * 100) / 100) };
                })}
                onApplied={onSuccess}
              />

              {/*
                Callouts already done on this job and not yet billed.

                It is scoped by the job rather than by the customer, because
                that is what a call carries — the call, the quote and the
                invoice being one piece of work is the whole reason the job id
                exists. Where neither the job nor the work request is known the
                panel renders nothing, which is the right failure: showing a
                call that might belong to somebody else's job would put another
                customer's emergency on this bill.
              */}
              <UnbilledCallsPanel
                jobId={invoice?.jobId || projectData?.jobId || formData.project_id}
                workRequestId={invoice?.workRequestId || projectData?.workRequestId || projectData?.id}
                currentLines={lineItems as any}
                nextLineNumber={lineItems.length + 1}
                onAdd={addCallLines}
              />

              {/*
                A discount bigger than what was owed is a decision somebody made.
                Offering to write it down is how it survives this invoice — and
                only the excess is offered, because the rest is already recorded.
              */}
              {excessPercent > 0 && !grantRecorded && (
                <div className="rounded-lg border border-amber-500/30 bg-amber-500/5 p-3">
                  <p className="text-sm font-semibold text-amber-200">
                    {excessPercent}% more than this customer was owed
                  </p>
                  <p className="mt-1 text-[11px] leading-4 text-gray-400">
                    Record it so it counts next time. Scoped to {formData.project_id ? 'this job' : 'this customer'}.
                  </p>
                  <div className="mt-2 flex flex-wrap items-center gap-2">
                    <input
                      value={grantReason}
                      onChange={(e) => setGrantReason(e.target.value)}
                      placeholder="Why is this being given?"
                      className="min-w-0 flex-1 rounded-lg border border-[#2A2A2A] bg-[#1A1A1A] px-3 py-2 text-sm text-white outline-none focus:border-amber-500"
                    />
                    <button
                      type="button"
                      onClick={recordGrant}
                      disabled={grantSaving || !grantReason.trim()}
                      className="rounded-lg bg-amber-600 px-3 py-2 text-xs font-bold text-white transition hover:bg-amber-500 disabled:opacity-40"
                    >
                      {grantSaving ? 'Recording…' : 'Record discount'}
                    </button>
                  </div>
                </div>
              )}
              {grantRecorded && (
                <p className="rounded-lg bg-emerald-500/10 px-3 py-2 text-[11px] text-emerald-300">
                  Recorded. It will be part of what this customer is owed from now on.
                </p>
              )}

              <div className="pt-3 border-t border-[#2A2A2A] flex items-center justify-between">
                <span className="text-lg font-semibold text-white">Total</span>
                <span className="text-2xl font-bold text-orange-400">${calculateTotal().toFixed(2)}</span>
              </div>
            </div>
          </div>

          {/* Notes */}
          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="block text-sm font-medium text-gray-300 mb-2">Customer Notes</label>
              <textarea
                value={formData.notes}
                onChange={(e) => setFormData({ ...formData, notes: e.target.value })}
                rows={3}
                className="w-full px-4 py-3 bg-[#0A0A0A] border border-[#2A2A2A] rounded-xl text-white focus:outline-none focus:ring-2 focus:ring-orange-500/50 resize-none"
                placeholder="Notes visible to customer..."
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-gray-300 mb-2">Internal Notes</label>
              <textarea
                value={formData.internal_notes}
                onChange={(e) => setFormData({ ...formData, internal_notes: e.target.value })}
                rows={3}
                className="w-full px-4 py-3 bg-[#0A0A0A] border border-[#2A2A2A] rounded-xl text-white focus:outline-none focus:ring-2 focus:ring-orange-500/50 resize-none"
                placeholder="Private notes for your team..."
              />
            </div>
          </div>

          {/* Payment Terms */}
          <div>
            <label className="block text-sm font-medium text-gray-300 mb-2">Payment Terms</label>
            <textarea
              value={formData.terms}
              onChange={(e) => setFormData({ ...formData, terms: e.target.value })}
              rows={2}
              className="w-full px-4 py-3 bg-[#0A0A0A] border border-[#2A2A2A] rounded-xl text-white focus:outline-none focus:ring-2 focus:ring-orange-500/50 resize-none"
              placeholder="Payment terms and conditions..."
            />
          </div>

          {/* Actions */}
          <div className="flex justify-end gap-4 pt-6 border-t border-[#2A2A2A]">
            <button
              type="button"
              onClick={handleClose}
              disabled={loading}
              className="px-6 py-3 bg-[#0A0A0A] hover:bg-[#2A2A2A] border border-[#2A2A2A] text-gray-300 rounded-xl font-semibold transition"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={loading}
              className="px-6 py-3 bg-gradient-to-r from-orange-600 to-orange-700 hover:from-orange-700 hover:to-orange-800 text-white rounded-xl font-semibold transition shadow-lg shadow-orange-500/20 disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {loading ? (isEditMode ? 'Saving...' : 'Creating...') : (isEditMode ? 'Save Changes' : 'Create Invoice')}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}