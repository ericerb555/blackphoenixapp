/**
 * Everything you can do to an invoice, behind one button.
 *
 * Eric, 2026-12-02: *"can you add a button on the invoice for all the
 * options"*.
 *
 * The actions were spread across a grid that changed shape by role and by
 * whether money was outstanding: View and Edit for an owner, View and two
 * payment buttons for everybody else, Record check or cash on its own row,
 * Delete on another. Which ones appeared depended on three conditions, so the
 * card never looked the same twice and nothing was anywhere in particular.
 *
 * ADDITIVE, DELIBERATELY. The existing buttons stay. This is a money screen
 * that works, and replacing its controls wholesale to tidy them is how a
 * payment button goes missing for the one person who needed it. The menu
 * gathers the same actions in one predictable place; if it earns its keep, the
 * loose buttons can go later.
 *
 * WHICH ITEMS APPEAR IS THE CALLER'S DECISION. Every action is an optional
 * callback and an absent one renders nothing, so the page keeps deriving
 * "can this be edited / paid / deleted" from `isOwner` and `hasOutstanding`
 * the way it already does — and the server works `hasOutstanding` out the same
 * way, so the button and the rule agree. A second copy of that logic in here
 * would be a third answer.
 */

import { useEffect, useRef, useState } from 'react';
import {
  MoreVertical, Eye, Mail, Edit2, CreditCard, Building2, Receipt, Trash2,
} from 'lucide-react';

export interface InvoiceActionsMenuProps {
  onView: () => void;
  onEmail?: () => void;
  onEdit?: () => void;
  onPayCard?: () => void;
  onPayBank?: () => void;
  onRecordPayment?: () => void;
  onDelete?: () => void;
  /** Smaller trigger for the dense row layout. */
  compact?: boolean;
}

export default function InvoiceActionsMenu({
  onView, onEmail, onEdit, onPayCard, onPayBank, onRecordPayment, onDelete, compact,
}: InvoiceActionsMenuProps) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement | null>(null);

  /* Close on a click anywhere else, and on Escape. A menu that only closes by
     pressing its own button is one somebody has to fight. */
  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => {
      if (box.current && !box.current.contains(e.target as Node)) setOpen(false);
    };
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', away);
    document.addEventListener('keydown', esc);
    return () => {
      document.removeEventListener('mousedown', away);
      document.removeEventListener('keydown', esc);
    };
  }, [open]);

  const item = (
    label: string,
    Icon: typeof Eye,
    run: (() => void) | undefined,
    tone = 'text-gray-200',
  ) => {
    if (!run) return null;
    return (
      <button
        onClick={(e) => { e.stopPropagation(); setOpen(false); run(); }}
        className={`w-full flex items-center gap-3 px-3 py-2.5 text-sm text-left hover:bg-white/5 ${tone}`}
      >
        <Icon className="w-4 h-4 shrink-0" />
        {label}
      </button>
    );
  };

  return (
    <div className="relative" ref={box}>
      <button
        onClick={(e) => { e.stopPropagation(); setOpen((v) => !v); }}
        title="All options"
        aria-haspopup="menu"
        aria-expanded={open}
        className={compact
          ? 'p-2 rounded-lg border border-transparent hover:border-white/20 hover:bg-white/5 transition'
          : 'w-full flex items-center justify-center gap-2 px-3 py-2 rounded-lg border border-white/15 bg-white/[0.03] hover:bg-white/[0.07] text-gray-200 text-sm font-semibold transition'}
      >
        <MoreVertical className="w-4 h-4" />
        {!compact && 'Options'}
      </button>

      {open && (
        <div
          role="menu"
          /* Right-aligned and above the card below it. On a phone the card is
             full width, so the menu is too. */
          className="absolute right-0 z-30 mt-2 w-56 max-w-[calc(100vw-2rem)] rounded-xl border border-[#2A2A2A] bg-[#111] shadow-xl overflow-hidden"
        >
          {/*
            ONE ENTRY, NOT THREE. Download and Print live inside the preview,
            which builds the PDF — the card has no bytes to hand over. A
            "Download PDF" item here would open the preview and leave somebody
            looking for the download they thought they had just pressed.
          */}
          {item('View, download or print', Eye, onView)}
          {item('Email to customer', Mail, onEmail)}
          {item('Edit invoice', Edit2, onEdit, 'text-blue-300')}
          {item('Pay by card', CreditCard, onPayCard, 'text-emerald-300')}
          {item('Pay by bank (ACH)', Building2, onPayBank, 'text-emerald-300')}
          {item('Record check or cash', Receipt, onRecordPayment, 'text-emerald-300')}
          {item('Delete invoice', Trash2, onDelete, 'text-red-300')}
        </div>
      )}
    </div>
  );
}
