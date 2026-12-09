/**
 * The junk pricer, for somebody who has never been here before.
 *
 * Eric, in `anonPricer.ts`: *"Some Should not have to login to use the junk
 * remaval picer until they decied to create an account and get 5 percent
 * off.. anyone can try the pricer."*
 *
 * THE SERVER HAS ALLOWED THIS FOR A WHILE. NOTHING ON THE SITE REACHED IT.
 *
 * `trash-estimator` names three kinds of caller — signed in, a texted link,
 * and "nobody — allowed, and counted per address per day". `anonPricer.ts`
 * exists solely to make that third one affordable, and goes to some length
 * over why an IP ceiling cannot run through `aiSpend`. `TrashEstimatePanel`
 * sends `authedHeadersOrAnon` for the same reason: *"Anybody may price a job,
 * so this never throws for want of a session."*
 *
 * And the only way into the pricer was the Junk Removal button, which sends a
 * signed-out visitor to `sign-up?next=trash-estimate`. So the one requirement
 * the anonymous path was built for — try it before you make an account — was
 * the one thing a visitor could not do. Found by trying to use the site as a
 * new customer rather than by reading it.
 *
 * This page is the missing entry. It is the same panel the portal and the
 * texted link already render, with no token and no session.
 *
 * WHY NOT REUSE /junk-quote
 *
 * That page exists for a link that was texted to somebody, and when it finds
 * no token it says so — because a truncated text message is the likely cause
 * and a person whose link got cut short otherwise concludes the site is
 * broken. Turning its empty state into a pricer would take that explanation
 * away from the people who need it.
 */
import { useEffect } from 'react';
import { Trash2, Camera, UserPlus, BadgePercent } from 'lucide-react';
import TrashEstimatePanel from '../components/portals/TrashEstimatePanel';
import ProjectEstimatePanel from '../components/portals/ProjectEstimatePanel';

interface JunkPricerProps {
  onNavigate?: (page: string) => void;
}

export default function JunkPricer({ onNavigate }: JunkPricerProps) {
  /**
   * The app's router when there is one, a hard load otherwise.
   *
   * Lifted out of the panel's prop so the banner's sign-up button and the
   * panel's own account button go through ONE path. They were about to be two
   * copies of the same three lines, and the note below records what happened
   * the last time this page had a navigation hole: the panel's account button
   * called `onNavigate?.('signup')` with no handler, so it looked live, did
   * nothing, and reported nothing. That shipped once already.
   */
  const go = (page: string) => {
    if (onNavigate) onNavigate(page);
    else window.location.href = `/${page}`;
  };

  useEffect(() => {
    document.title = 'Junk & Demo Removal — price it from your photos | Black Phoenix';
  }, []);

  return (
    <div className="min-h-screen bg-[#0A0A0A] px-4 py-8">
      <div className="mx-auto w-full max-w-3xl">
        {/*
          * A BANNER, BECAUSE MOST PEOPLE ARRIVE HERE FROM A QR CODE.
          *
          * Eric: "make a banner on the top so people know they are in the junk
          * removal pricer. just want them to know they are in the right area".
          *
          * This page is reached by scanning a code on a van or a yard sign, so
          * the visitor has no navigation, no breadcrumb and nothing telling them
          * what they just opened. A plain heading reads as the top of a website;
          * a banner reads as "you are in the right place". That is the whole job
          * of it.
          */}
        <header
          className="mb-6 overflow-hidden rounded-2xl border border-orange-500/40"
          style={{ background: 'linear-gradient(135deg, rgba(234,88,12,0.18), rgba(234,88,12,0.04))' }}
        >
          <div className="flex flex-wrap items-center gap-3 px-5 py-4">
            <div
              className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl"
              style={{ background: 'rgba(234,88,12,0.2)', border: '1px solid rgba(234,88,12,0.45)' }}
            >
              <Trash2 className="h-6 w-6 text-orange-400" />
            </div>
            <div className="min-w-0 flex-1">
              <p className="text-[11px] font-black uppercase tracking-[0.2em] text-orange-400">
                Black Phoenix
              </p>
              <h1 className="text-xl font-black leading-tight text-white sm:text-2xl">
                Junk Removal Pricer
              </h1>
            </div>
          </div>

          <div className="border-t border-orange-500/20 px-5 py-3">
            <p className="flex items-start gap-2 text-sm text-gray-300">
              <Camera className="mt-0.5 h-4 w-4 shrink-0 text-orange-400/80" />
              <span>
                Photograph the pile and we will price it — junk, demolition and
                haul-away. <strong className="text-white">No account needed</strong> to get a
                number.
              </span>
            </p>
          </div>
        </header>

        {/*
          * THE SIGN-UP, ON THE PAGE RATHER THAN ONLY AFTER A PRICE.
          *
          * Eric: "put a sign up now for free button somewhere on this page as
          * well linking them to a customer account".
          *
          * The panel already offers an account, but only once an estimate exists
          * — it renders inside `estimate.signupOffer`. So somebody who lands here
          * and is not ready to photograph anything yet had no way to open an
          * account at all, which is the opposite of the intent: the free price is
          * the hook, and the account is the thing it is hooking toward.
          *
          * `?next=trash-estimate` is on the allow-list in `SignUp.tsx` and lands
          * them on their own estimator tab, so the journey continues instead of
          * dumping them on a portal home page. `SignUp` always creates a CUSTOMER
          * account, which is what was asked for.
          *
          * Routed through `onNavigate` where the shell provides one and a hard
          * load otherwise, for the same reason the panel below is: this page is
          * opened cold from a QR code as often as it is reached inside the app.
          */}
        <div
          className="mb-6 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-emerald-500/30 px-5 py-4"
          style={{ background: 'rgba(16,185,129,0.07)' }}
        >
          <p className="flex items-start gap-2 text-sm text-gray-300">
            <BadgePercent className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" />
            <span>
              Opening a free account takes{' '}
              <strong className="text-white">5% off</strong> the job you book — and keeps your
              photos and prices in one place.
            </span>
          </p>
          <button
            onClick={() => go('sign-up?next=trash-estimate')}
            className="inline-flex min-h-[44px] shrink-0 items-center gap-2 rounded-xl bg-emerald-600 px-4 py-2.5 text-sm font-bold text-white transition-colors hover:bg-emerald-500 focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-300"
          >
            <UserPlus className="h-4 w-4" />
            Sign up now — free
          </button>
        </div>

        {/*
          * `onNavigate` is not optional in practice, whatever the prop type
          * says. The panel's account button calls `onNavigate?.('signup')`,
          * and rendering it without one made that button a no-op on the
          * texted-link page: it looked live, did nothing, and reported
          * nothing. That shipped once already.
          *
          * The app's router when there is one, a hard load otherwise, so this
          * works whether it is reached inside the shell or cold from a QR
          * code on a van.
          */}
        <TrashEstimatePanel onNavigate={go} />

        {/*
          The rest of the work, under the junk pricer on the same page. It
          needs an account and tells the visitor so itself rather than being
          hidden from them — somebody who came for a price on an addition
          should see that we do them, not an empty page.
        */}
        <div className="mt-6">
          <ProjectEstimatePanel onNavigate={go} />
        </div>
      </div>
    </div>
  );
}
