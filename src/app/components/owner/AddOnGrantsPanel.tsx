/**
 * Granted extras — giving one account something its plan does not include.
 *
 * Eric chose "the plan, with a per-person override" for how features attach to
 * people, and his standing rule is that an administrator can grant something
 * whenever one is needed, and more on top, at any moment. The server has the
 * rule and the record; this is the control.
 *
 * WHAT IT DELIBERATELY DOES NOT DECIDE
 *
 * Nothing. The add-ons come from the catalogue, the refusals come from the
 * server, and whether a grant still stands is the server's answer — this screen
 * renders `stands` rather than comparing a date itself. A browser working out
 * whether somebody's access has expired is how two answers to the same question
 * come about, and the one that matters is the server's.
 *
 * It also never touches what anybody PAYS. A granted extra is usable and is not
 * revenue, which is enforced server-side by keeping it out of the paid set
 * entirely; there is nothing here that could bill for one by accident.
 *
 * A GRANT IS WITHDRAWN, NEVER DELETED
 *
 * So the list shows the dead ones too, marked. The record of why an account had
 * something is the only thing that explains it months later, and a list that
 * hid them would hide exactly the history somebody is looking for.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import { toast } from 'sonner';
import { Gift, Loader2, RefreshCw, Trash2, AlertTriangle, Mail } from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { API_BASE_URL } from '../../lib/apiConfig';

const SERVER = `${API_BASE_URL}/make-server-3eae23a6`;

const inputClass =
  'w-full rounded-lg border border-[#2A2A2A] bg-[#1A1A1A] px-3 py-2 text-sm text-white placeholder-gray-500 outline-none focus:border-red-500';

interface CatalogueAddOn { id: string; name: string; audiences: string[] }

interface Grant {
  id: string;
  email: string;
  addOnId: string;
  portalType?: string;
  reason: string;
  grantedBy: string;
  grantedAt: string;
  expiresAt?: string;
  revokedAt?: string;
  revokedBy?: string;
  stands: boolean;
  openEnded: boolean;
}

const dayLabel = (iso?: string): string => {
  if (!iso) return '';
  const at = new Date(iso);
  return Number.isNaN(at.getTime()) ? iso : at.toLocaleDateString();
};

export default function AddOnGrantsPanel() {
  const { session } = useAuth();
  const token = session?.access_token;

  const [grants, setGrants] = useState<Grant[]>([]);
  const [catalogue, setCatalogue] = useState<CatalogueAddOn[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [saving, setSaving] = useState(false);
  const [revoking, setRevoking] = useState('');
  const [form, setForm] = useState({ email: '', addOnId: '', reason: '', expiresAt: '' });

  const load = useCallback(async () => {
    if (!token) { setLoading(false); setLoadError('Sign in again to see granted extras.'); return; }
    setLoading(true); setLoadError('');
    try {
      const [grantsRes, catalogueRes] = await Promise.all([
        fetch(`${SERVER}/addon-grants`, { headers: { Authorization: `Bearer ${token}` } }),
        fetch(`${SERVER}/addon-grants/catalogue`, { headers: { Authorization: `Bearer ${token}` } }),
      ]);
      const grantsBody = await grantsRes.json().catch(() => ({}));
      if (!grantsRes.ok || !grantsBody?.success) {
        throw new Error(grantsBody?.error || 'Granted extras could not be read.');
      }
      setGrants(grantsBody.grants || []);

      /*
       * The catalogue failing is not fatal. The list of what has been granted
       * is still worth showing, and the form says why it cannot be used rather
       * than offering a text box that would store an id nothing recognises.
       */
      const catalogueBody = await catalogueRes.json().catch(() => ({}));
      setCatalogue(catalogueRes.ok && catalogueBody?.success ? catalogueBody.addOns || [] : []);
    } catch (err: any) {
      setLoadError(err?.message || 'Granted extras could not be read.');
    } finally {
      setLoading(false);
    }
  }, [token]);

  useEffect(() => { void load(); }, [load]);

  const grant = async () => {
    if (!token) { toast.error('Sign in again.'); return; }
    setSaving(true);
    try {
      const res = await fetch(`${SERVER}/addon-grants`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: form.email.trim(),
          addOnId: form.addOnId,
          reason: form.reason.trim(),
          expiresAt: form.expiresAt || undefined,
        }),
      });
      const body = await res.json().catch(() => ({}));
      /* The server's refusal, verbatim — it is the one that knows why. */
      if (!res.ok || !body?.success) throw new Error(body?.error || 'The extra could not be granted.');
      toast.success(body.note ? `Granted. ${body.note}` : 'Granted.');
      setForm({ email: '', addOnId: '', reason: '', expiresAt: '' });
      await load();
    } catch (err: any) {
      toast.error(err?.message || 'The extra could not be granted.');
    } finally {
      setSaving(false);
    }
  };

  const revoke = async (row: Grant) => {
    if (!token) { toast.error('Sign in again.'); return; }
    setRevoking(row.id);
    try {
      const res = await fetch(`${SERVER}/addon-grants/${encodeURIComponent(row.id)}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${token}` },
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok || !body?.success) throw new Error(body?.error || 'It could not be withdrawn.');
      toast.success('Withdrawn. The record is kept.');
      await load();
    } catch (err: any) {
      toast.error(err?.message || 'It could not be withdrawn.');
    } finally {
      setRevoking('');
    }
  };

  const nameOf = useMemo(() => {
    const byId = new Map(catalogue.map((a) => [a.id, a.name]));
    return (id: string) => byId.get(id) || id;
  }, [catalogue]);

  const ready = form.email.trim().length > 3 && form.addOnId && form.reason.trim().length >= 3;

  return (
    <div className="space-y-6">
      <div>
        <h3 className="flex items-center gap-2 text-lg font-bold text-white">
          <Gift className="h-5 w-5 text-red-400" />
          Granted extras
        </h3>
        <p className="mt-1 text-sm text-gray-400">
          Give one account something its plan does not include. They can use it; they are never billed for it.
        </p>
      </div>

      <div className="rounded-xl border border-[#2A2A2A] bg-[#141414] p-4">
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="block">
            <span className="mb-1 block text-xs font-semibold uppercase tracking-wide text-gray-500">Account email</span>
            <div className="relative">
              <Mail className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
              <input
                type="email" value={form.email}
                onChange={(e) => setForm((f) => ({ ...f, email: e.target.value }))}
                placeholder="jordan@email.com" className={`${inputClass} pl-9`}
              />
            </div>
          </label>

          <label className="block">
            <span className="mb-1 block text-xs font-semibold uppercase tracking-wide text-gray-500">Extra</span>
            <select
              value={form.addOnId}
              onChange={(e) => setForm((f) => ({ ...f, addOnId: e.target.value }))}
              disabled={catalogue.length === 0}
              className={`${inputClass} appearance-none disabled:opacity-50`}
            >
              <option value="" className="bg-[#1A1A1A]">
                {catalogue.length === 0 ? 'No add-on catalogue to read' : 'Choose an extra…'}
              </option>
              {catalogue.map((a) => (
                <option key={a.id} value={a.id} className="bg-[#1A1A1A] text-white">
                  {a.name}{a.audiences.length ? ` — ${a.audiences.join(', ')}` : ''}
                </option>
              ))}
            </select>
          </label>

          <label className="block sm:col-span-2">
            <span className="mb-1 block text-xs font-semibold uppercase tracking-wide text-gray-500">
              Why — this is what explains the account later
            </span>
            <input
              value={form.reason}
              onChange={(e) => setForm((f) => ({ ...f, reason: e.target.value }))}
              placeholder="Comped while we sort out their reels" className={inputClass}
            />
          </label>

          <label className="block">
            <span className="mb-1 block text-xs font-semibold uppercase tracking-wide text-gray-500">
              Ends (optional)
            </span>
            <input
              type="date" value={form.expiresAt}
              onChange={(e) => setForm((f) => ({ ...f, expiresAt: e.target.value }))}
              className={inputClass}
            />
            <span className="mt-1 block text-[11px] text-gray-500">
              Leave empty and it stands until you withdraw it.
            </span>
          </label>
        </div>

        <div className="mt-4 flex flex-wrap items-center gap-3">
          <button
            type="button" onClick={() => void grant()} disabled={!ready || saving}
            className="inline-flex items-center gap-2 rounded-lg bg-red-600 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-red-500 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Gift className="h-4 w-4" />}
            Grant this extra
          </button>
          <button
            type="button" onClick={() => void load()}
            className="inline-flex items-center gap-2 rounded-lg border border-[#2A2A2A] px-3 py-2 text-sm text-gray-300 transition hover:text-white"
          >
            <RefreshCw className="h-4 w-4" />
            Refresh
          </button>
        </div>
      </div>

      {loading && (
        <p className="flex items-center gap-2 text-sm text-gray-400">
          <Loader2 className="h-4 w-4 animate-spin" /> Reading granted extras…
        </p>
      )}

      {!loading && loadError && (
        <p className="flex items-start gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-sm text-amber-200">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          {loadError}
        </p>
      )}

      {!loading && !loadError && grants.length === 0 && (
        <p className="text-sm text-gray-500">Nothing has been granted yet.</p>
      )}

      {!loading && grants.length > 0 && (
        <div className="space-y-2">
          {grants.map((row) => (
            <div
              key={row.id}
              className={`flex flex-wrap items-start justify-between gap-3 rounded-lg border p-3 ${
                row.stands ? 'border-[#2A2A2A] bg-[#141414]' : 'border-[#222] bg-[#101010] opacity-70'
              }`}
            >
              <div className="min-w-0">
                <p className="text-sm font-semibold text-white">
                  {nameOf(row.addOnId)}
                  <span className="text-gray-400"> → {row.email}</span>
                </p>
                <p className="mt-0.5 text-[11px] text-gray-500">
                  {row.reason} · granted by {row.grantedBy} on {dayLabel(row.grantedAt)}
                  {row.expiresAt ? ` · ends ${dayLabel(row.expiresAt)}` : ' · no end date'}
                  {row.revokedAt ? ` · withdrawn by ${row.revokedBy} on ${dayLabel(row.revokedAt)}` : ''}
                </p>
              </div>
              <div className="flex items-center gap-2">
                <span
                  className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                    row.stands ? 'bg-emerald-500/15 text-emerald-300' : 'bg-gray-500/15 text-gray-400'
                  }`}
                >
                  {row.stands ? 'in force' : row.revokedAt ? 'withdrawn' : 'ended'}
                </span>
                {row.stands && (
                  <button
                    type="button" onClick={() => void revoke(row)} disabled={revoking === row.id}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-[#2A2A2A] px-2.5 py-1.5 text-xs text-gray-300 transition hover:border-red-500/50 hover:text-white disabled:opacity-50"
                  >
                    {revoking === row.id ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Trash2 className="h-3.5 w-3.5" />}
                    Withdraw
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
