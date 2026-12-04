/**
 * Every policy and security URL, in one place, ready to send to somebody.
 *
 * Eric, 2026-12-03: *"can we have a page in the unified dash that has all the
 * seucrity/ policy links urls? so i can share them with people if needed"*.
 *
 * These pages all existed and were reachable only by knowing the path. The
 * moment they are wanted is the moment somebody is waiting — an insurer, a
 * commercial customer's procurement, a platform review form — and hunting for
 * "what is our privacy policy URL" in front of them is the whole problem.
 *
 * ABSOLUTE URLS, NOT ROUTES
 *
 * The point is pasting them into somebody else's form or email, so every link
 * is the full `https://` address. A relative path copied out of here would be
 * useless at the other end, which is the one way a list like this fails
 * silently — it looks right on screen and arrives broken.
 *
 * WHICH SPELLING IS SHOWN
 *
 * Several of these routes answer to three or four paths, because they get
 * typed by hand off a receipt or a diligence checklist. One canonical URL is
 * shown per document — the one to give out — and the alternates are noted
 * where they were submitted to a third party, because changing what Stripe or
 * Meta has on file is not something to do by accident.
 *
 * DRAFTS ARE MARKED, LOUDLY
 *
 * The DPA and the MSA are drafts and not in force; each page says so in a
 * banner. Sending a draft agreement to a customer's lawyer as though it were
 * the operative one is a different kind of mistake from sending the wrong
 * link, so they carry a warning here and are not mixed in with the rest.
 */
import { useState } from 'react';
import { Shield, Copy, Check, ExternalLink, AlertTriangle } from 'lucide-react';
import { toast } from 'sonner';

/** The live site. A deployment URL would be pinned to one build for ever. */
const SITE = 'https://theblackphoenixcompany.com';

interface Policy {
  name: string;
  path: string;
  what: string;
  /** Who already has this URL on file, when somebody does. */
  filedWith?: string;
  alsoAt?: string[];
  draft?: boolean;
}

const POLICIES: Policy[] = [
  {
    name: 'Privacy Policy',
    path: '/privacy',
    what: 'How customer data is collected, used and kept. The one most forms ask for.',
    alsoAt: ['/privacy-policy'],
  },
  {
    name: 'Terms of Service',
    path: '/terms',
    what: 'The terms customers agree to by using the site and buying through it.',
    alsoAt: ['/terms-of-service'],
  },
  {
    name: 'Security',
    path: '/security',
    what: 'How the company protects data. Send this one to insurers and to commercial procurement.',
    alsoAt: ['/security-policy', '/trust'],
  },
  {
    name: 'Refund Policy',
    path: '/refund-policy',
    what: 'Refunds and returns.',
    filedWith: 'Stripe — submitted as the refund-policy disclosure',
    alsoAt: ['/refunds', '/return-policy'],
  },
  {
    name: 'Data Deletion',
    path: '/data-deletion',
    what: 'How somebody asks for their data to be deleted.',
    filedWith: 'Meta, Google Play and the App Store — required before an app leaves development mode',
    alsoAt: ['/data-deletion-instructions', '/delete-my-data'],
  },
];

const DRAFTS: Policy[] = [
  {
    name: 'Data Processing Agreement',
    path: '/dpa',
    what: 'DPA for customers who process personal data through the platform.',
    alsoAt: ['/data-processing-agreement'],
    draft: true,
  },
  {
    name: 'Master Service Agreement',
    path: '/msa',
    what: 'The MSA for commercial engagements.',
    alsoAt: ['/master-service-agreement'],
    draft: true,
  },
];

export default function PolicyLinksPanel() {
  const [copied, setCopied] = useState<string>('');

  const copy = async (url: string, name: string) => {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(url);
      toast.success(`${name} link copied.`);
      setTimeout(() => setCopied((c) => (c === url ? '' : c)), 2000);
    } catch {
      // Clipboard is blocked in some browsers without a user gesture it
      // recognises. Saying so beats a button that silently does nothing.
      toast.error('Could not copy — select the link and copy it by hand.');
    }
  };

  const Row = ({ p }: { p: Policy }) => {
    const url = `${SITE}${p.path}`;
    return (
      <div className={`rounded-xl border p-4 ${p.draft ? 'border-amber-500/30 bg-amber-500/5' : 'border-[#2A2A2A] bg-[#0F0F0F]'}`}>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="font-bold text-white">{p.name}</h3>
              {p.draft && (
                <span className="rounded-full border border-amber-500/40 bg-amber-500/10 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-amber-300">
                  Draft — not in force
                </span>
              )}
            </div>
            <p className="mt-0.5 text-sm text-gray-400">{p.what}</p>

            {/* Selectable, because copying by hand has to stay possible. */}
            <p className="mt-2 select-all break-all font-mono text-xs text-orange-300">{url}</p>

            {p.filedWith && (
              <p className="mt-2 text-[11px] text-gray-500">
                On file with {p.filedWith}. Changing this address means telling them.
              </p>
            )}
            {p.alsoAt && p.alsoAt.length > 0 && (
              <p className="mt-1 text-[11px] text-gray-600">
                Also answers at {p.alsoAt.join(', ')}
              </p>
            )}
          </div>

          <div className="flex shrink-0 items-center gap-2">
            <button
              type="button"
              onClick={() => void copy(url, p.name)}
              className="flex h-10 items-center gap-1.5 rounded-lg border border-[#2A2A2A] px-3 text-xs font-bold text-gray-300 transition hover:border-orange-500/50 hover:text-white"
            >
              {copied === url ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : <Copy className="h-3.5 w-3.5" />}
              {copied === url ? 'Copied' : 'Copy'}
            </button>
            <a
              href={url}
              target="_blank"
              rel="noreferrer"
              className="flex h-10 items-center gap-1.5 rounded-lg border border-[#2A2A2A] px-3 text-xs font-bold text-gray-300 transition hover:border-orange-500/50 hover:text-white"
            >
              <ExternalLink className="h-3.5 w-3.5" />
              Open
            </a>
          </div>
        </div>
      </div>
    );
  };

  const allUrls = [...POLICIES].map((p) => `${p.name}: ${SITE}${p.path}`).join('\n');

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="flex items-center gap-2 text-xl font-bold text-white">
            <Shield className="h-5 w-5 text-orange-400" />
            Policy &amp; security links
          </h2>
          <p className="mt-1 text-sm text-gray-400">
            Every published policy, as a full address ready to paste into somebody else&apos;s form.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void copy(allUrls, 'All policy')}
          className="flex h-10 items-center gap-2 rounded-lg bg-orange-600 px-4 text-sm font-bold text-white transition hover:bg-orange-500"
        >
          <Copy className="h-4 w-4" />
          Copy all five
        </button>
      </div>

      <div className="space-y-3">
        {POLICIES.map((p) => <Row key={p.path} p={p} />)}
      </div>

      <div>
        <p className="mb-2 flex items-center gap-2 text-sm font-bold text-amber-300">
          <AlertTriangle className="h-4 w-4" />
          Drafts — do not send these as the operative agreement
        </p>
        <div className="space-y-3">
          {DRAFTS.map((p) => <Row key={p.path} p={p} />)}
        </div>
      </div>
    </div>
  );
}
