/**
 * How to have your data deleted.
 *
 * WHY THIS PAGE EXISTS
 *
 * Eric, 2026-11-30: "i need privacy policy url and terms of service and data
 * deletion instruction url" — the three Facebook asks for before it will let an
 * app out of development mode. The first two existed; this did not.
 *
 * Meta accepts either a DELETION CALLBACK (an endpoint it calls with a signed
 * request when somebody removes the app) or DELETION INSTRUCTIONS (a page a
 * person can read and act on). This is the second, which is the right choice
 * here: the Facebook connection on this app is Eric's own business Page, not a
 * consumer login, so there is no population of Facebook users whose records
 * would need unpicking automatically. A page that says plainly how to ask, and
 * what happens, is both sufficient and true.
 *
 * WHAT IT MUST NOT DO: promise more than the business does. Every timeframe and
 * exception here is one Eric can actually honour — a stated "deleted within 24
 * hours" that takes a week is worse than an honest week. The retained-records
 * section is deliberate: a contractor cannot delete a signed contract or a paid
 * invoice on request, and saying so here is what makes the rest credible.
 *
 * PUBLIC, and that is the whole point — a reviewer reads it signed out. It is
 * in `publicRoutes` in App.tsx alongside the privacy policy and the terms, all
 * three of which were behind the login gate until this was built.
 */

import { Mail, Trash2, Clock, ShieldCheck, FileWarning } from 'lucide-react';

/**
 * THE MAILBOX THAT ACTUALLY RECEIVES MAIL.
 *
 * Eric, 2026-11-30: "use blackphoenixbuilds@proton.me for the deletion email".
 *
 * The privacy policy states privacy@blackphoenixbuilds.com and the terms state
 * legal@blackphoenixbuilds.com, on a domain this app does not send from — it
 * sends as team@send.theblackphoenixcompany.com and replies to this proton
 * address. Whether those two mailboxes exist is unverified, and a deletion
 * instructions URL whose address bounces is worse than not having one: Meta
 * emails it during review, and a person exercising a data right gets silence.
 *
 * So this page gives the address that is known to work. The other two still
 * carry theirs - on tasks/found-not-fixed.md, because changing what a privacy
 * policy says it is reachable at is a decision for Eric, not a tidy-up.
 */
const CONTACT_EMAIL = 'blackphoenixbuilds@proton.me';

interface DataDeletionProps {
  onNavigate?: (page: string) => void;
}

export default function DataDeletion({ onNavigate }: DataDeletionProps) {
  const go = (page: string) => {
    if (onNavigate) onNavigate(page);
    else window.location.href = `/${page}`;
  };

  return (
    <div className="min-h-screen bg-[#0A0A0A] px-4 py-10 text-white">
      <div className="mx-auto w-full max-w-3xl">
        <header className="mb-8">
          <div className="flex items-center gap-3">
            <Trash2 className="h-6 w-6 shrink-0 text-orange-500" />
            <h1 className="text-2xl font-black sm:text-3xl">Deleting your data</h1>
          </div>
          <p className="mt-2 text-sm text-gray-400">
            How to ask Black Phoenix to delete the information we hold about you, what we
            delete, and what we are required to keep.
          </p>
        </header>

        <section className="mb-6 rounded-2xl border border-[#2A2A2A] bg-[#111] p-5">
          <h2 className="mb-3 flex items-center gap-2 text-lg font-bold">
            <Mail className="h-4 w-4 text-orange-400" />
            How to ask
          </h2>
          <p className="text-sm leading-6 text-gray-300">
            Email{' '}
            <a href={`mailto:${CONTACT_EMAIL}?subject=Data%20deletion%20request`}
              className="font-semibold text-orange-400 underline underline-offset-4 hover:text-orange-300">
              {CONTACT_EMAIL}
            </a>{' '}
            from the address you used with us, with <strong className="text-white">&ldquo;Data
            deletion request&rdquo;</strong> as the subject. Tell us:
          </p>
          <ul className="mt-3 space-y-1.5 text-sm text-gray-300">
            <li>• the name and email address on your account or your quote;</li>
            <li>• the phone number you gave us, if you gave one;</li>
            <li>
              {/*
                Named explicitly, because a request to "delete everything" from
                somebody who is mid-job means something different from one from
                somebody who only ever got a price.
              */}
              • whether you want <strong className="text-white">everything</strong> deleted, or
              only part of it — your marketing preferences, for instance, without closing your
              account.
            </li>
          </ul>
          <p className="mt-3 text-sm leading-6 text-gray-400">
            We reply to confirm the request before we act on it, so that nobody else can have
            your records deleted by asking.
          </p>
        </section>

        <section className="mb-6 rounded-2xl border border-[#2A2A2A] bg-[#111] p-5">
          <h2 className="mb-3 flex items-center gap-2 text-lg font-bold">
            <Clock className="h-4 w-4 text-orange-400" />
            How long it takes
          </h2>
          <p className="text-sm leading-6 text-gray-300">
            We confirm within <strong className="text-white">5 business days</strong> and
            complete the deletion within <strong className="text-white">30 days</strong>. If
            something takes longer we write and tell you why rather than letting the date pass.
          </p>
        </section>

        <section className="mb-6 rounded-2xl border border-[#2A2A2A] bg-[#111] p-5">
          <h2 className="mb-3 flex items-center gap-2 text-lg font-bold">
            <ShieldCheck className="h-4 w-4 text-emerald-400" />
            What gets deleted
          </h2>
          <ul className="space-y-1.5 text-sm text-gray-300">
            <li>• Your account and sign-in details.</li>
            <li>• Your contact record: name, email, phone, addresses.</li>
            <li>• Quotes, estimates and work requests that have not become a signed contract.</li>
            <li>• Photos, videos and measurements you uploaded.</li>
            <li>• Messages, notes and marketing preferences.</li>
          </ul>
          <p className="mt-3 text-sm leading-6 text-gray-400">
            Deleted means removed from our systems, not hidden from a screen.
          </p>
        </section>

        <section className="mb-6 rounded-2xl border border-amber-500/30 bg-amber-500/5 p-5">
          <h2 className="mb-3 flex items-center gap-2 text-lg font-bold text-amber-200">
            <FileWarning className="h-4 w-4 shrink-0 text-amber-400" />
            What we have to keep
          </h2>
          {/*
            Stated plainly rather than buried. A contractor genuinely cannot
            delete a signed contract or a tax record on request, and a page that
            implied otherwise would be making a promise the business would then
            break.
          */}
          <p className="text-sm leading-6 text-amber-100/80">
            Some records we are not allowed to delete, and we will tell you which of these apply
            to you:
          </p>
          <ul className="mt-3 space-y-1.5 text-sm text-amber-100/80">
            <li>• Signed contracts and change orders, and the quotes they were built from.</li>
            <li>• Invoices, payments and refunds, which are accounting and tax records.</li>
            <li>• Permit and inspection paperwork filed with a town or city.</li>
            <li>• Records we need for insurance, warranty or a legal claim.</li>
          </ul>
          <p className="mt-3 text-sm leading-6 text-amber-100/80">
            Where a record has to stay, we remove what is not required — marketing data, uploaded
            media, contact preferences — and keep only the document itself for as long as the law
            requires.
          </p>
        </section>

        <section className="mb-8 rounded-2xl border border-[#2A2A2A] bg-[#111] p-5">
          <h2 className="mb-3 text-lg font-bold">If you came from Facebook or Instagram</h2>
          <p className="text-sm leading-6 text-gray-300">
            Removing our app from your Facebook or Instagram settings stops any further sharing
            between those accounts and ours immediately. It does not by itself delete records we
            already hold, so email us as above if you want those removed too.
          </p>
        </section>

        <div className="flex flex-wrap gap-3">
          <button
            onClick={() => go('privacy-policy')}
            className="inline-flex min-h-[44px] items-center rounded-xl border border-[#2A2A2A] px-4 py-2.5 text-sm font-bold text-gray-300 hover:border-gray-500 hover:text-white"
          >
            Privacy policy
          </button>
          <button
            onClick={() => go('terms-of-service')}
            className="inline-flex min-h-[44px] items-center rounded-xl border border-[#2A2A2A] px-4 py-2.5 text-sm font-bold text-gray-300 hover:border-gray-500 hover:text-white"
          >
            Terms of service
          </button>
          <button
            onClick={() => go('landing')}
            className="inline-flex min-h-[44px] items-center rounded-xl bg-orange-600 px-4 py-2.5 text-sm font-bold text-white hover:bg-orange-500"
          >
            Back to Black Phoenix
          </button>
        </div>
      </div>
    </div>
  );
}
