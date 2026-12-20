/**
 * Privacy Policy — public, standalone legal page.
 * Linked from the global footer. Route keys: privacy, privacy-policy.
 */
import { Shield, Home } from 'lucide-react';

const COMPANY = 'Black Phoenix Builds';
const CONTACT_EMAIL = 'privacy@blackphoenixbuilds.com';
const LAST_UPDATED = 'December 20, 2026';

interface PrivacyPolicyProps {
  onNavigate?: (page: string) => void;
}

export default function PrivacyPolicy({ onNavigate }: PrivacyPolicyProps) {
  return (
    <div className="min-h-screen bg-[#0A0A0A] text-white py-10 px-4">
      <div className="max-w-3xl mx-auto">
        {/* Header */}
        <div className="flex items-center gap-3 mb-2">
          <div className="w-11 h-11 rounded-xl bg-[#ea580c]/10 flex items-center justify-center">
            <Shield className="w-6 h-6 text-[#ea580c]" />
          </div>
          <div>
            <h1 className="text-2xl font-bold">Privacy Policy</h1>
            <p className="text-sm text-gray-400">Last updated: {LAST_UPDATED}</p>
          </div>
        </div>

        <div className="mt-6 space-y-8 text-[15px] leading-relaxed text-gray-300">
          <section>
            <p>
              {COMPANY} ("we," "us," or "our") respects your privacy and is committed to
              protecting the personal information you share with us. This Privacy Policy
              explains what we collect, how we use it, and the choices you have. By using
              our website, applications, and services (collectively, the "Services"), you
              agree to the practices described below.
            </p>
          </section>

          <section>
            <h2 className="text-lg font-semibold text-white mb-2">1. Information We Collect</h2>
            <ul className="list-disc pl-5 space-y-1.5">
              <li>
                <strong className="text-white">Information you provide:</strong> name, email,
                phone number, billing/shipping address, company details, and any content you
                submit through forms, applications, or messages.
              </li>
              <li>
                <strong className="text-white">Payment information:</strong> payments are
                processed securely by our payment provider (Stripe). We do not store full
                card numbers on our servers.
              </li>
              <li>
                <strong className="text-white">Usage data:</strong> device, browser, IP
                address, pages viewed, and interactions, collected automatically to operate
                and improve the Services.
              </li>
              <li>
                <strong className="text-white">Location data:</strong> approximate or precise
                location, only when you grant permission (e.g., for field/job-site features).
              </li>
            </ul>
          </section>

          <section>
            <h2 className="text-lg font-semibold text-white mb-2">2. How We Use Your Information</h2>
            <ul className="list-disc pl-5 space-y-1.5">
              <li>Provide, maintain, and improve the Services.</li>
              <li>Process orders, payments, and payouts.</li>
              <li>Communicate with you about your account, orders, and support requests.</li>
              <li>Send updates, promotions, or marketing where you have opted in.</li>
              <li>Detect, prevent, and address fraud, security, or technical issues.</li>
              <li>Comply with legal obligations.</li>
            </ul>
          </section>

          <section>
            <h2 className="text-lg font-semibold text-white mb-2">3. How We Share Information</h2>
            <p>
              We do not sell your personal information. We share it only with:
            </p>
            <ul className="list-disc pl-5 space-y-1.5 mt-2">
              <li>
                <strong className="text-white">Service providers</strong> who help us operate
                the Services, under contracts that require them to protect your data. They are
                named individually below.
              </li>
              <li>
                <strong className="text-white">Legal and safety</strong> recipients when
                required by law or to protect our rights, users, or the public.
              </li>
              <li>
                <strong className="text-white">Business transfers</strong> in connection with
                a merger, acquisition, or sale of assets.
              </li>
            </ul>

            {/*
              Named, not gestured at.

              Until 2026-11-14 this section said "service providers (e.g.
              payment processing, hosting, email, and SMS delivery)" and named
              exactly one company, Stripe — while the platform was in fact
              sending customer photographs of the insides of their homes to two
              AI providers. A list of ten that names one is not a disclosure.

              This table is generated from nothing: it is maintained by hand and
              must be checked whenever a new outbound integration is added. If
              you are adding one and you are reading this, add it here too.
            */}
            <p className="mt-4">
              The companies that process information on our behalf:
            </p>
            <div className="mt-2 overflow-x-auto">
              <table className="w-full text-sm">
                <tbody>
                  {[
                    ['Supabase', 'Database, sign-in, and file storage — where your account and uploads live'],
                    ['Vercel and Cloudflare', 'Hosting and security filtering; all traffic to the Services passes through them'],
                    ['Anthropic', 'AI processing of photographs, video frames and job descriptions you submit'],
                    ['OpenAI', 'AI processing of photographs, drawings and project descriptions you submit'],
                    ['Stripe', 'Card and bank payments. We never hold your full card number'],
                    ['Resend', 'Email we send you'],
                    ['Bird', 'Text messages we send you'],
                    ['MapTiler, OpenStreetMap', 'Maps and turning an address into a location'],
                    ['CJdropshipping', 'Fulfilling store orders you place'],
                  ].map(([name, why]) => (
                    <tr key={name} className="border-b border-white/10 align-top">
                      <td className="py-2 pr-4 font-semibold text-white whitespace-nowrap">{name}</td>
                      <td className="py-2 text-gray-300">{why}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          <section>
            <h2 className="text-lg font-semibold text-white mb-2">
              3a. Photographs, Video, and Automated Estimates
            </h2>
            <p>
              Some of our tools ask you to photograph or film your property — for example to
              price junk removal, demolition, or a renovation. You should know exactly what
              happens to those files.
            </p>
            <ul className="list-disc pl-5 space-y-1.5 mt-2">
              <li>
                <strong className="text-white">They are sent to an AI provider.</strong> Your
                photographs, and still frames taken from your video, are sent to Anthropic or
                OpenAI so their systems can describe what is in them. The description comes
                back to us and our own software works out the price. The AI is never asked
                what to charge you.
              </li>
              <li>
                <strong className="text-white">They are stored privately.</strong> Uploads are
                held in private storage, not on the public internet, and are reachable only
                through short-lived links issued to you or to our staff.
              </li>
              <li>
                <strong className="text-white">They are kept as the record of the price.</strong>{' '}
                If an estimate is later disputed, the pictures it was based on are the
                evidence, so we retain them with the estimate.
              </li>
              <li>
                <strong className="text-white">Photograph only what you want read.</strong>{' '}
                The tools look at whatever is in frame. Please avoid including documents,
                screens, or other people where you can.
              </li>
              <li>
                <strong className="text-white">A person can do it instead.</strong> If you
                would rather not have anything read automatically, contact us and we will
                price the work by visiting.
              </li>
            </ul>
          </section>

          {/*
            THE PHONE APP.

            Added 2026-12-20, when the junk pricer shipped as a native app for
            iOS and Android. Apple requires a policy at a public URL that
            describes what the app itself collects, and "the website policy
            probably covers it" is not an answer when the app has a camera, a
            sign-in and a permission prompt the website does not.

            Everything claimed here is enforced by tests in
            `tests/junkAppIsNotASecondPricer.test.ts`, which is what keeps this
            section from becoming a description of an older version.
          */}
          <section>
            <h2 className="text-lg font-semibold text-white mb-2">
              3b. The Black Phoenix Junk App
            </h2>
            <p>
              Our junk removal pricer is also an app for iPhone and Android.
              Section 3a above applies to it in full — here is what is specific
              to the app.
            </p>
            <ul className="list-disc pl-5 space-y-1.5 mt-2">
              <li>
                <strong className="text-white">Location and camera details are
                removed before anything is sent.</strong> The app re-encodes
                every photograph on your phone before it leaves, which strips
                the hidden information the original file carried — including
                any GPS coordinates recording where it was taken. We never
                receive it.
              </li>
              <li>
                <strong className="text-white">The app never asks for your
                location.</strong> There is no location permission, and no
                location is read from the device. If you type a ZIP code we use
                it to work out how far the truck is driving, and for nothing
                else.
              </li>
              <li>
                <strong className="text-white">The camera and photo library are
                used only when you tap for them.</strong> Permission is asked
                for at that moment, not when the app starts, and refusing it
                stops nothing except that one button.
              </li>
              <li>
                <strong className="text-white">You do not need an account.</strong>{' '}
                You can get a price without signing in. Signing in keeps your
                estimates and applies the account discount; that is the only
                difference.
              </li>
              <li>
                <strong className="text-white">There is no tracking,
                advertising or analytics in the app.</strong> Nothing in it
                follows you across other companies' apps or websites, there is
                no advertising identifier, and no third-party analytics
                software is included. That is why the app does not ask for
                permission to track you.
              </li>
            </ul>
          </section>

          <section>
            <h2 className="text-lg font-semibold text-white mb-2">4. Data Security</h2>
            <p>
              We use administrative, technical, and physical safeguards designed to protect
              your information. However, no method of transmission or storage is completely
              secure, and we cannot guarantee absolute security.
            </p>
          </section>

          <section>
            <h2 className="text-lg font-semibold text-white mb-2">5. Your Choices &amp; Rights</h2>
            <ul className="list-disc pl-5 space-y-1.5">
              <li>Access, update, or delete your personal information.</li>
              <li>Opt out of marketing emails or SMS at any time.</li>
              <li>Disable location or notification permissions in your device settings.</li>
              <li>
                Depending on your location, you may have additional rights under laws such as
                the GDPR or CCPA. To exercise any right, contact us using the details below.
              </li>
            </ul>
          </section>

          {/*
            HOW LONG, AND HOW TO BE RID OF IT.

            The policy promised a right to deletion in section 5 and never said
            what deletion meant, how long anything was kept, or what survives
            it. Apple requires an account made in an app to be deletable from
            inside that app (guideline 5.1.1(v)), and a person reading this
            deserves the same answer whichever door they came in through.
          */}
          <section>
            <h2 className="text-lg font-semibold text-white mb-2">
              5a. How Long We Keep Things, and How to Delete Your Account
            </h2>
            <ul className="list-disc pl-5 space-y-1.5">
              <li>
                <strong className="text-white">Estimates and their
                photographs</strong> are kept for as long as the estimate could
                still be acted on or questioned, and with any job that came out
                of it, because they are the record of how the price was
                reached.
              </li>
              <li>
                <strong className="text-white">Your account</strong> is kept
                until you delete it.
              </li>
              <li>
                <strong className="text-white">Deleting your account.</strong>{' '}
                In the Black Phoenix Junk app, open the account menu and choose
                Delete account. On the website, or if you would rather not use
                the app, email us at {CONTACT_EMAIL} and we will do it. Either
                way we will tell you when it is done.
              </li>
              <li>
                <strong className="text-white">What deletion removes.</strong>{' '}
                Your sign-in, your contact details, and the estimates and
                photographs attached to your account.
              </li>
              <li>
                <strong className="text-white">What survives it, and why.</strong>{' '}
                Records of work we actually carried out and money that changed
                hands — invoices, payments, signed agreements — are kept because
                tax and accounting law requires it, and because they are the
                record of an agreement between us. They are no longer linked to
                a sign-in you can use. If you ask, we will tell you exactly what
                was kept.
              </li>
            </ul>
          </section>

          <section>
            <h2 className="text-lg font-semibold text-white mb-2">6. Cookies &amp; Tracking</h2>
            <p>
              We use cookies and similar technologies to keep you signed in, remember
              preferences, and understand how the Services are used. You can control cookies
              through your browser settings, though some features may not function properly if
              disabled.
            </p>
          </section>

          <section>
            <h2 className="text-lg font-semibold text-white mb-2">7. Children's Privacy</h2>
            <p>
              The Services are not directed to children under 13, and we do not knowingly
              collect personal information from them. If you believe a child has provided us
              information, please contact us so we can remove it.
            </p>
          </section>

          <section>
            <h2 className="text-lg font-semibold text-white mb-2">8. Changes to This Policy</h2>
            <p>
              We may update this Privacy Policy from time to time. When we do, we will revise
              the "Last updated" date above. Material changes may be communicated through the
              Services or by email.
            </p>
          </section>

          <section>
            <h2 className="text-lg font-semibold text-white mb-2">9. Contact Us</h2>
            <p>
              If you have questions about this Privacy Policy or your data, contact us at{' '}
              <a href={`mailto:${CONTACT_EMAIL}`} className="text-[#ea580c] hover:underline">
                {CONTACT_EMAIL}
              </a>
              .
            </p>
          </section>
        </div>

        {/* Footer nav */}
        <div className="mt-12 pt-6 border-t border-[#2A2A2A]">
          <button
            onClick={() => onNavigate?.('directory-landing-page')}
            className="flex items-center gap-2 px-5 py-2.5 bg-[#1A1A1A] hover:bg-[#2A2A2A] border border-[#2A2A2A] rounded-xl text-gray-300 hover:text-white transition-all"
          >
            <Home className="w-4 h-4" />
            <span>Return to Home</span>
          </button>
        </div>
      </div>
    </div>
  );
}
