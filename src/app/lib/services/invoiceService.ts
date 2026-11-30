/**
 * Invoice Service - Supabase CRUD Operations
 * Handles all invoice-related database operations
 * ISO20022 Compliant | App Store Guidelines Compatible
 */

import { supabase } from '../supabase';
import { publicAnonKey } from '../../utils/supabase/info';
import { API_BASE_URL } from '../apiConfig';

// Mock data for development (when Supabase tables aren't created yet)
/*
 * MOCK_INVOICES removed, 2026-11-30.
 *
 * Roughly a hundred lines of fabricated invoices - John Smith, $5,500 paid,
 * balance zero - declared here and READ NOWHERE. Found while auditing every
 * surface that reports a paid amount, after Eric: "we can not have miss
 * matching amounts this is very important."
 *
 * It was harmless only because nothing imported it, and that is exactly how
 * this project got burned before: dashboards carrying revenue and conversion
 * figures that were literals typed into a component. Fake money sitting in
 * the service the invoices page imports is one wiring mistake away from being
 * shown as real, so it is gone rather than left as a fixture nobody owns.
 */

export interface InvoiceLineItem {
  id?: string;
  line_number: number;
  description: string;
  quantity: number;
  unit_price: number;
  amount?: number;
  is_taxable?: boolean;
  tax_rate?: number;
  /**
   * A credit is a line the customer is owed rather than charged — material
   * they bought themselves, most often.
   *
   * `unit_price` still carries the real signed number, so everything that
   * adds a bill up keeps working without knowing this field exists. It is
   * here so an editor can show the amount as a positive figure and label the
   * line for what it is, rather than leaving somebody to read a minus sign.
   */
  kind?: 'charge' | 'credit';
  /**
   * Which phase of the job this line belongs to.
   *
   * Set when the invoice is generated from a draw on the payment schedule.
   * Absent on a hand-written invoice, which then renders as one ungrouped
   * section exactly as invoices always have.
   */
  phase?: string;
  /**
   * Is this line shown on the customer's copy?
   *
   * ABSENT MEANS SHOWN. Every invoice already written has no such field, and
   * defaulting the other way would blank lines off documents that have gone
   * out — changing paper somebody is holding, which is not a feature.
   *
   * HIDING REMOVES THE DETAIL, NOT THE MONEY. The line stays on the stored
   * record and in every total; `customerInvoiceView` is what withholds it,
   * and it sends per-phase costs alongside so the customer's sections still
   * add up. Setting this to false here is recording a choice, not enforcing
   * one — the enforcement is on the server, because a field hidden in the
   * browser has already been sent.
   */
  visible?: boolean;
  /**
   * Is this line on the invoice at all?
   *
   * NOT THE SAME QUESTION AS `visible`, and the difference is money:
   * excluded is not charged and the total drops; hidden is charged and the
   * customer simply is not shown the line. ABSENT MEANS INCLUDED.
   */
  included?: boolean;
}

export interface InvoiceFormData {
  customer_id?: string | null;
  project_id?: string | null;
  customer_name?: string;
  customer_email?: string;
  customer_phone?: string;
  customer_address?: string;
  /** Physical address where the work/service was performed (may differ from billing). */
  service_address?: string;
  /** Portal that owns this invoice and should receive the in-app payment request. */
  recipient_portal?: 'customer' | 'vendor' | 'advertiser' | 'subcontractor' | 'employee' | 'investor' | 'property_manager' | 'condo_manager' | 'landlord' | 'territory_owner';
  /** Uses the correct connected company Stripe account; services is the default. */
  payment_rail?: 'services' | 'tbpco_ecommerce';
  status?: 'draft' | 'pending' | 'paid' | 'partial' | 'overdue' | 'cancelled' | 'refunded';
  is_draft?: boolean;
  tax_rate?: number;
  discount_amount?: number;
  due_date?: string;
  issue_date?: string;
  notes?: string;
  terms?: string;
  internal_notes?: string;
  line_items: InvoiceLineItem[];
}

export interface Invoice extends InvoiceFormData {
  id: string;
  invoice_id: string;
  invoice_number: string;
  subtotal: number;
  tax_amount: number;
  total_amount: number;
  paid_amount: number;
  balance_due: number;
  paid_date?: string;
  created_date: string;
  payment_method?: string;
  payment_reference?: string;
  created_by?: string;
  updated_by?: string;
  created_at: string;
  updated_at: string;
  deleted_at?: string;
}

export interface ValidationError {
  field: string;
  message: string;
}

export class InvoiceService {
  private static readonly endpoint = `${API_BASE_URL}/make-server-3eae23a6/invoices`;

  private static async headers(contentType = false) {
    const { data: { session } } = await supabase.auth.getSession();
    if (!session?.access_token) throw new Error('Sign in to manage invoices.');
    return { Authorization: `Bearer ${session.access_token || publicAnonKey}`, ...(contentType ? { 'Content-Type': 'application/json' } : {}) };
  }

  private static normalize(record: any): Invoice {
    const lineItems = record.line_items || record.lineItems || [];
    const subtotal = Number(record.subtotal ?? lineItems.reduce((sum: number, item: any) => sum + Number(item.amount ?? Number(item.quantity || 0) * Number(item.unit_price ?? item.unitPrice ?? 0)), 0));
    const taxAmount = Number(record.tax_amount ?? record.taxAmount ?? 0);
    const total = Number(record.total_amount ?? record.totalAmount ?? subtotal + taxAmount - Number(record.discount_amount ?? record.discountAmount ?? 0));
    const paid = Number(record.paid_amount ?? record.paidAmount ?? 0);
    return { ...record, invoice_id: record.invoice_id || record.invoiceId || `INV-${String(record.id).slice(0, 8).toUpperCase()}`, invoice_number: record.invoice_number || record.invoiceNumber || record.invoice_id || `INV-${String(record.id).slice(0, 8).toUpperCase()}`, customer_id: record.customer_id ?? record.customerId ?? null, customer_name: record.customer_name ?? record.customerName ?? '', customer_email: record.customer_email ?? record.customerEmail ?? '', recipient_portal: record.recipient_portal ?? record.recipientPortal ?? 'customer', payment_rail: record.payment_rail ?? record.paymentRail ?? 'services', is_draft: record.is_draft ?? record.isDraft ?? record.status === 'draft', subtotal, tax_amount: taxAmount, total_amount: total, paid_amount: paid, balance_due: Number(record.balance_due ?? record.balanceDue ?? Math.max(0, total - paid)), discount_amount: Number(record.discount_amount ?? record.discountAmount ?? 0), tax_rate: Number(record.tax_rate ?? record.taxRate ?? 0), line_items: lineItems.map((item: any, index: number) => ({ ...item, line_number: item.line_number ?? index + 1, unit_price: Number(item.unit_price ?? item.unitPrice ?? 0), amount: Number(item.amount ?? Number(item.quantity || 0) * Number(item.unit_price ?? item.unitPrice ?? 0)) })), created_date: record.created_date || record.createdAt || new Date().toISOString().slice(0, 10), created_at: record.created_at || record.createdAt || new Date().toISOString(), updated_at: record.updated_at || record.updatedAt || new Date().toISOString(), status: record.status || 'draft' } as Invoice;
  }

  static validateInvoice(data: InvoiceFormData): { isValid: boolean; errors: ValidationError[] } {
    const errors: ValidationError[] = [];
    if (!data.line_items?.length) errors.push({ field: 'line_items', message: 'At least one line item is required' });
    data.line_items?.forEach((item, index) => { if (!item.description?.trim()) errors.push({ field: `line_items.${index}`, message: `Line item ${index + 1}: Description is required` }); if (!(Number(item.quantity) > 0)) errors.push({ field: `line_items.${index}`, message: `Line item ${index + 1}: Quantity must be greater than zero` }); });
    return { isValid: errors.length === 0, errors };
  }

  static async createInvoice(data: InvoiceFormData): Promise<{ data: Invoice | null; error: any }> {
    const validation = this.validateInvoice(data); if (!validation.isValid) return { data: null, error: new Error(validation.errors.map(error => error.message).join(', ')) };
    try { const response = await fetch(this.endpoint, { method: 'POST', headers: await this.headers(true), body: JSON.stringify(data) }); const result = await response.json(); if (!response.ok || !result.success) throw new Error(result.error || 'Could not create invoice.'); return { data: this.normalize(result.invoice), error: null }; } catch (error) { return { data: null, error }; }
  }

  static async updateInvoice(invoiceId: string, data: Partial<InvoiceFormData>): Promise<{ data: Invoice | null; error: any }> {
    try { const response = await fetch(`${this.endpoint}/${encodeURIComponent(invoiceId)}`, { method: 'PUT', headers: await this.headers(true), body: JSON.stringify(data) }); const result = await response.json(); if (!response.ok || !result.success) throw new Error(result.error || 'Could not update invoice.'); return { data: this.normalize(result.invoice), error: null }; } catch (error) { return { data: null, error }; }
  }

  static async getInvoiceById(invoiceId: string): Promise<{ data: Invoice | null; error: any }> {
    const result = await this.getInvoices(); if (result.error) return { data: null, error: result.error }; const invoice = result.data?.find(item => item.id === invoiceId) || null; return { data: invoice, error: invoice ? null : new Error('Invoice not found') };
  }

  static async getInvoices(filters?: { status?: string; is_draft?: boolean; search?: string; limit?: number; offset?: number }): Promise<{ data: Invoice[] | null; error: any; count?: number }> {
    try { const response = await fetch(this.endpoint, { headers: await this.headers() }); const result = await response.json(); if (!response.ok || !result.success) throw new Error(result.error || 'Could not load invoices.'); let data = (result.invoices || []).map(this.normalize); if (filters?.status && filters.status !== 'all') data = data.filter((invoice: Invoice) => invoice.status === filters.status); if (filters?.is_draft !== undefined) data = data.filter((invoice: Invoice) => invoice.is_draft === filters.is_draft); if (filters?.search) { const term = filters.search.toLowerCase(); data = data.filter((invoice: Invoice) => [invoice.invoice_number, invoice.customer_name, invoice.customer_email].some(value => String(value || '').toLowerCase().includes(term))); } const count = data.length; if (filters?.offset !== undefined) data = data.slice(filters.offset, filters.offset + (filters.limit || 10)); else if (filters?.limit) data = data.slice(0, filters.limit); return { data, error: null, count }; } catch (error) { return { data: null, error, count: 0 }; }
  }

  static async deleteInvoice(invoiceId: string): Promise<{ error: any }> { try { const response = await fetch(`${this.endpoint}/${encodeURIComponent(invoiceId)}`, { method: 'DELETE', headers: await this.headers() }); const result = await response.json(); if (!response.ok || !result.success) throw new Error(result.error || 'Could not delete invoice.'); return { error: null }; } catch (error) { return { error }; } }
  static async attachToCustomer(invoiceId: string, customerId: string, dueDate?: string): Promise<{ data: Invoice | null; error: any }> { return this.updateInvoice(invoiceId, { customer_id: customerId, is_draft: false, status: 'pending', due_date: dueDate || new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10) }); }
  static async getInvoiceStats() { const result = await this.getInvoices(); const invoices = result.data || []; return { total: invoices.length, draft: invoices.filter(i => i.is_draft).length, pending: invoices.filter(i => i.status === 'pending').length, paid: invoices.filter(i => i.status === 'paid').length, overdue: invoices.filter(i => i.status === 'overdue').length, totalRevenue: invoices.filter(i => i.status === 'paid').reduce((sum, i) => sum + i.total_amount, 0), pendingRevenue: invoices.filter(i => ['pending','overdue','partial'].includes(i.status)).reduce((sum, i) => sum + i.balance_due, 0) }; }
}

export default InvoiceService;
