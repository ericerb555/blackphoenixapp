// App.tsx - Main Application Entry Point with Navigation
// Updated: 2026-05-29 19:11 - Fixed UnifiedProjectPipeline icon issue

// Keep the entry module intentionally small: operational utilities are initialized
// after React paints rather than while the browser is fetching this module, so a
// failed optional utility can no longer prevent every portal from opening.
//
// This used to say "App-3 is loaded dynamically by Make". That re-export shim was
// deleted on 2026-12-05 — Eric confirmed the project is no longer opened in Figma
// Make — but the reason above never depended on it and still holds.
import phoenixLogo from '../imports/BPB_phoenix_full_color_logo.png';

import { useState, useEffect, Suspense, useTransition, useDeferredValue, createContext, startTransition } from "react";
import {
  Building2,
  Crown,
  LayoutDashboard,
  Users,
  DollarSign,
  Palette,
  Store,
  Wrench,
  MessageSquare,
  UserCog,
  Workflow,
  Shield,
  BarChart3,
  LogOut,
  Home,
  TrendingUp,
} from "lucide-react";
import { CompanyContextProvider, useCompany } from "./contexts/CompanyContext";
import { ActiveCompanyProvider } from "./contexts/ActiveCompanyContext";
import { CompanySwitcher } from "./components/CompanySwitcher";
import { UserProvider, useUser } from "./lib/user-context";
import { UserRole } from "./lib/rbac";
import { ADMIN_HOME, isOwnerOnlyRoute } from "./lib/adminAccess";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { Toaster } from "./components/ui/sonner";
import StoreAccessButton from "./components/StoreAccessButton";
import { ThemeManager, ThemeProvider } from "./components/ThemeManager";
import { RoleSwitcher } from "./components/RoleSwitcher";
import DataInitializer from "./components/DataInitializer";

// Simple loading component
const LoadingFallback = () => (
  <div
    style={{
      display: "flex",
      alignItems: "center",
      justifyContent: "center",
      minHeight: "100vh",
      backgroundColor: "#0A0A0A",
      color: "#ffffff",
    }}
  >
    <div style={{ textAlign: "center" }}>
      <div
        style={{
          width: "48px",
          height: "48px",
          border: "4px solid #2A2A2A",
          borderTop: "4px solid #ea580c",
          borderRadius: "50%",
          animation: "spin 1s linear infinite",
          margin: "0 auto 16px",
        }}
      />
      <p style={{ color: "#9ca3af" }}>Loading...</p>
    </div>
    <style>{`
      @keyframes spin {
        0% { transform: rotate(0deg); }
        100% { transform: rotate(360deg); }
      }
    `}</style>
  </div>
);

// Page imports and route map live in routes.tsx — edit that file to add new pages
import { pageMap, Login, SignUp, ForgotPassword, ResetPassword, DirectoryLandingPage } from "./routes";
import { rememberReturnTo, clearReturnTo } from "./lib/returnTo";
import ExitIntentPopup from "./components/ExitIntentPopup";
import LiveChatWidget from "./components/LiveChatWidget";
import { API_BASE_URL } from './lib/apiConfig';
import { useAuth, AuthProvider } from './contexts/AuthContext';

// Create Navigation Context
export const NavigationContext = createContext<{ navigate: (page: string) => void }>({
  navigate: () => {},
});


// Sign Out Button Component
function SignOutButton() {
  const { signOut, user } = useAuth();

  const handleSignOut = (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();

    console.log('🔴 Sign out clicked!');

    try {
      // CRITICAL: DO NOT clear company data - only clear user session data
      console.log('🔴 Clearing user session data (preserving company data)...');

      // Preserve company data during sign out
      const companyDataKeys = [
        'companies_offline',
        'companies_global_backup',
        'companies_latest',
        'company_blackphoenix_primary',
        'company_branding_profile',
        'company_branding_profile_backup',
        'company_logo_variants',
        'company_documents',
        'investmentOpportunities',
      ];

      const preservedData: Record<string, string | null> = {};
      companyDataKeys.forEach(key => {
        const value = localStorage.getItem(key);
        if (value) {
          preservedData[key] = value;
          console.log(`  ✅ Preserving: ${key}`);
        }
      });

      // Clear all localStorage
      localStorage.clear();
      sessionStorage.clear();

      // Restore company data immediately
      Object.entries(preservedData).forEach(([key, value]) => {
        if (value) {
          localStorage.setItem(key, value);
          console.log(`  ♻️ Restored: ${key}`);
        }
      });

      console.log('🔴 Calling signOut...');
      signOut();

      console.log('🔴 Force redirecting to login...');
      // Use replace instead of href to prevent back button issues
      window.location.replace('/login');
    } catch (error) {
      console.error('Sign out error:', error);
      // Don't clear localStorage on error - might lose data.
      // The remembered destination is dropped regardless: a deliberate sign-out
      // must not fling the next person who signs in at the previous person's
      // page. The success path above already clears it with sessionStorage.clear().
      clearReturnTo();
      window.location.replace('/login');
    }
  };

  // Always show sign out button if there's any user data
  const hasProfile = localStorage.getItem('currentUserProfile');

  console.log('SignOutButton render - user:', !!user, 'hasProfile:', !!hasProfile);

  return (
    <button
      onClick={handleSignOut}
      className="flex items-center gap-2 px-3 py-2 text-sm text-gray-300 hover:text-white hover:bg-[#2A2A2A] rounded-lg transition-colors"
      title="Sign Out"
      type="button"
    >
      <LogOut className="w-4 h-4" />
      <span className="hidden sm:inline">Sign Out</span>
    </button>
  );
}

// Company Selector Component
function CompanySelector() {
  // Use optional chaining and provide default values to handle loading state
  const companyContext = useCompany();
  const [logo, setLogo] = useState<string>(phoenixLogo);
  const [dbaName, setDbaName] = useState<string>('Black Phoenix Builds');

  // Load company branding and logo
  useEffect(() => {
    const loadBranding = () => {
      try {
        let foundLogo = null;

        // Try 1: Load logo from logo variants
        const logoVariants = localStorage.getItem('company_logo_variants');
        console.log('🔍 [CompanySelector] Logo variants raw:', logoVariants);
        if (logoVariants && logoVariants !== 'undefined' && logoVariants !== 'null') {
          const logos = JSON.parse(logoVariants);
          console.log('🔍 [CompanySelector] Logo variants parsed:', logos);
          foundLogo = logos.logo_primary || logos.logo_horizontal || logos.logo_square || logos.logo_icon;
          console.log('🔍 [CompanySelector] Selected logo from variants:', foundLogo);
        }

        // Try 2: Fallback to branding profile logo_url
        if (!foundLogo) {
          const branding = localStorage.getItem('company_branding_profile');
          if (branding && branding !== 'undefined' && branding !== 'null') {
            const data = JSON.parse(branding);
            foundLogo = data.logo_url || data.primaryLogo;
            console.log('🔍 [CompanySelector] Logo from branding profile:', foundLogo);
          }
        }

        // Only upgrade to a Storage URL — never replace the bundled phoenix default with null/base64
        if (foundLogo && typeof foundLogo === 'string' && foundLogo.startsWith('https://')) {
          setLogo(foundLogo);
        }

        // Load DBA name from branding profile
        const branding = localStorage.getItem('company_branding_profile');
        if (branding && branding !== 'undefined' && branding !== 'null') {
          const data = JSON.parse(branding);
          console.log('🔍 [CompanySelector] DBA name:', data.dbaName);
          setDbaName(data.dbaName || data.businessName || 'Black Phoenix Builds');
        }
      } catch (error) {
        console.error('❌ [CompanySelector] Error loading branding:', error);
      }
    };
    loadBranding();

    // Also listen for storage events in case logo is uploaded while app is running
    const handleStorageChange = (e: StorageEvent) => {
      if (e.key === 'company_logo_variants' || e.key === 'company_branding_profile') {
        console.log('🔄 [CompanySelector] Storage changed, reloading branding');
        loadBranding();
      }
    };
    window.addEventListener('storage', handleStorageChange);
    return () => window.removeEventListener('storage', handleStorageChange);
  }, []);

  // Handle case where context is still loading
  if (!companyContext) {
    return (
      <div className="flex items-center gap-2 px-3 py-2">
        {logo ? (
          <img
            src={logo}
            alt="Logo"
            className="w-8 h-8 object-contain rounded-lg relative z-[9999]"
            onError={(e) => {
              // A stored Storage URL can go stale/404. Never leave the header
              // logo-less — fall back to the bundled phoenix instead of hiding.
              console.error('❌ Logo failed to load, reverting to bundled logo:', logo);
              if (e.currentTarget.src !== phoenixLogo) {
                e.currentTarget.src = phoenixLogo;
              } else {
                e.currentTarget.style.display = 'none';
              }
              if (logo !== phoenixLogo) setLogo(phoenixLogo);
            }}
          />
        ) : (
          <div className="w-8 h-8 bg-gradient-to-br from-orange-600 to-orange-700 rounded-lg flex items-center justify-center relative z-[9999]">
            <Building2 className="w-4 h-4 text-white" />
          </div>
        )}
        <span className="font-semibold hidden md:inline text-white">
          {dbaName}
        </span>
      </div>
    );
  }

  const { activeCompany, userCompanies = [], switchCompany } = companyContext;
  const [isOpen, setIsOpen] = useState(false);

  // Show app branding if no company is selected
  if (!activeCompany || !userCompanies || userCompanies.length === 0) {
    return (
      <div className="flex items-center gap-2 px-3 py-2">
        {logo ? (
          <img src={logo} alt="Logo" className="w-8 h-8 object-contain rounded-lg relative z-[9999]" />
        ) : (
          <div className="w-8 h-8 bg-gradient-to-br from-orange-600 to-orange-700 rounded-lg flex items-center justify-center relative z-[9999]">
            <Building2 className="w-4 h-4 text-white" />
          </div>
        )}
        <span className="font-semibold hidden md:inline text-white">
          {dbaName}
        </span>
      </div>
    );
  }

  const handleSwitch = async (companyId: string) => {
    const result = await switchCompany(companyId);
    if (result.success) {
      setIsOpen(false);
      window.location.reload(); // Reload to apply new company context
    }
  };

  return (
    <div className="relative">
      <button
        onClick={() => setIsOpen(!isOpen)}
        className="flex items-center gap-2 px-3 py-2 text-sm text-white hover:bg-[#2A2A2A] rounded-lg transition-colors"
      >
        {logo ? (
          <img src={logo} alt="Logo" className="w-8 h-8 object-contain rounded-lg" />
        ) : (
          <div className="w-8 h-8 bg-gradient-to-br from-orange-600 to-orange-700 rounded-lg flex items-center justify-center">
            <Building2 className="w-4 h-4 text-white" />
          </div>
        )}
        <span className="font-semibold hidden md:inline">
          {dbaName}
        </span>
        <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
        </svg>
      </button>

      {isOpen && userCompanies.length > 1 && (
        <>
          <div
            className="fixed inset-0 z-40"
            onClick={() => setIsOpen(false)}
          />
          <div className="absolute right-0 mt-2 w-64 bg-[#1A1A1A] border border-[#2A2A2A] rounded-lg shadow-xl z-50">
            <div className="p-2">
              <div className="text-xs text-gray-400 px-3 py-2 font-semibold">
                Switch Company
              </div>
              {userCompanies.map((company) => (
                <button
                  key={company.id}
                  onClick={() => handleSwitch(company.id)}
                  className={`w-full flex items-center gap-3 px-3 py-2 rounded-lg transition-colors ${
                    company.id === activeCompany.id
                      ? 'bg-[#ea580c]/20 text-[#ea580c]'
                      : 'text-gray-300 hover:bg-[#2A2A2A]'
                  }`}
                >
                  {logo ? (
                    <img src={logo} alt="Logo" className="w-8 h-8 object-contain rounded-lg flex-shrink-0" />
                  ) : (
                    <div className="w-8 h-8 bg-gradient-to-br from-orange-600 to-orange-700 rounded-lg flex items-center justify-center flex-shrink-0">
                      <Building2 className="w-4 h-4 text-white" />
                    </div>
                  )}
                  <div className="flex-1 text-left">
                    <div className="font-medium">{dbaName}</div>
                    <div className="text-xs text-gray-500">{company.role}</div>
                  </div>
                  {company.id === activeCompany.id && (
                    <svg className="w-5 h-5 text-[#ea580c]" fill="currentColor" viewBox="0 0 20 20">
                      <path fillRule="evenodd" d="M16.707 5.293a1 1 0 010 1.414l-8 8a1 1 0 01-1.414 0l-4-4a1 1 0 011.414-1.414L8 12.586l7.293-7.293a1 1 0 011.414 0z" clipRule="evenodd" />
                    </svg>
                  )}
                </button>
              ))}
            </div>
          </div>
        </>
      )}
    </div>
  );
}

/**
 * Routes that carry an identifier after them, e.g. /work/abc123.
 *
 * Every other route in this app is a whole path matched against a map, which is
 * why nothing has ever had an item-level URL: /work/abc123 would look up the key
 * "work/abc123", find nothing, and fall through. These few are matched on their
 * first segment instead, and the page reads the rest of the path itself.
 *
 * Kept as an explicit list rather than a general rule, because turning every
 * route into a prefix match would change how ~185 existing paths resolve.
 */
// 'architect-review' is here because the token rides in the path:
// /architect-review/<token> must resolve to the page, not to a 404.
// 'junk-quote' joins them for the same reason: /junk-quote/<token> is a link
// Eric texts to somebody standing in front of a pile, and the token is a path
// segment rather than a query parameter because SMS clients truncate the end
// of a long URL, which is precisely where a query parameter lives.
/*
 * `shop-item` joins these because a product's URL carries its id:
 * /shop-item/cj_CJYD3061696. Without it the router would look for a page
 * named after the whole path and find nothing, so every link a search
 * engine sent us would land on a blank screen — which is a worse outcome
 * than not being indexed at all.
 */
const PREFIX_ROUTES = new Set<string>(['work', 'blog', 'architect-review', 'junk-quote', 'shop-item', 'my-estimate']);

// Helper function to extract page name from path
const getPageFromPath = (pathname: string): string => {
  // Strip query parameters and hash fragments from the pathname
  const pathWithoutQuery = pathname.split('?')[0].split('#')[0];
  const key = pathWithoutQuery.slice(1) || "landing";
  const first = key.split('/')[0];
  return PREFIX_ROUTES.has(first) ? first : key;
};

// Full-bleed pages render edge-to-edge (public marketing/landing + auth screens)
// and must NOT be constrained by the standard app content container.
const FULL_BLEED_PAGES = new Set<string>([
  // Opened by an outside architect who has never seen this app. It should not
  // be wrapped in our chrome.
  "architect-review",
  // Same: somebody who followed a text message, on a phone, in a basement.
  "junk-quote",
  "landing",
  "landing-page",
  "directory",
  "directory-landing-page",
  "builds-landing-page",
  "work",
  "blog",
  "handyman-landing-page",
  "demo-landing-page",
  "property-management-landing-page",
  "contractor-network-landing-page",
  "territory-landing-page",
  "emergency-services-landing-page",
  "marketing-hub-landing-page",
  "login",
  "signup",
  "join-us",
  "join",
  "create-account",
  "get-started",
  "forgot-password",
  "reset-password",
  "apply",
]);

const isFullBleedPage = (page: string): boolean => FULL_BLEED_PAGES.has(page);

// Protected Route Wrapper Component
function ProtectedRoutes({ children }: { children: React.ReactNode }) {
  const { user, loading, userRole, isOwner } = useAuth();
  const currentPath = window.location.pathname.slice(1) || 'landing';
  // STRICT: Only landing pages and authentication pages are public
  // Everything else requires authentication
  const publicRoutes = [
    // Main landing pages
    'landing',
    'landing-page',
    'directory',
    'directory-landing-page',
    'home',
    '',

    // Section landing pages (marketing/info pages)
    'builds-landing-page',
    'handyman-landing-page',
    'demo-landing-page',
    'property-management-landing-page',
    'contractor-network-landing-page',
    'territory-landing-page',
    'emergency-services-landing-page',
    'marketing-hub-landing-page',

    // Marketing pages (public marketing materials)
    'marketing-trades-worker',
    'marketing-vendor',
    'marketing-subcontractor',

    // Authentication pages
    'login',
    'signup',
    'forgot-password',
    'reset-password',

    /**
     * THE LEGAL PAGES, WHICH WERE BEHIND THE LOGIN WALL.
     *
     * Eric, 2026-11-30, setting up the Facebook app: "i need privacy policy url
     * and terms of service and data deletion instruction url".
     *
     * `PrivacyPolicy` and `TermsOfService` had existed and been routed for
     * months, and neither was public — so the URL handed to a reviewer, an app
     * store, Stripe or a customer bounced to /login. The person who most needs
     * to read a privacy policy is precisely the person who has not signed up,
     * and a review that cannot open the page fails the app.
     *
     * It went unnoticed for the reason the note further down gives about
     * prefix routes: signed-in staff short-circuit this branch entirely, so the
     * only people who could open these pages were the ones who did not need to.
     *
     * Every spelling, because each of these gets pasted off a different review
     * form and `routes.tsx` answers to all of them.
     */
    'privacy',
    'privacy-policy',
    'terms',
    'terms-of-service',
    'data-deletion',
    'data-deletion-instructions',
    'delete-my-data',
    'refund-policy',
    'refunds',
    'return-policy',
    'security',

    /**
     * The other spellings of "sign up", which are real routes and were not public.
     *
     * `SignUpOptionsModal` sends Customer, Subcontractor and Advertiser to
     * `/sign-up`. The page exists — `routes.tsx` maps `sign-up` to `SignUp` —
     * but only `signup` was listed here, so a signed-out visitor clicking the
     * main sign-up button was redirected straight to `/login` and asked to
     * authenticate before they could create an account.
     *
     * `join`, `join-us`, `create-account` and `get-started` had the same gap.
     * All four are in FULL_BLEED_PAGES, which is how we know they were built as
     * public marketing screens; being absent here contradicted that.
     */
    'sign-up',
    'join',
    'join-us',
    'create-account',
    'get-started',

    /*
     * The junk pricer, without an account.
     *
     * `anonPricer.ts` exists to make anonymous estimates affordable, and says
     * why: "anyone can try the pricer". The server has allowed it all along.
     * This list was one of the two things keeping a visitor out of it — the
     * other being the Junk Removal button, which sent anybody without a
     * session to sign-up instead.
     */
    'junk-pricer',

    /*
     * The junk estimate portal. The token in the path is the whole
     * credential, so this has to be reachable with no session at all —
     * the people it is for have never had one.
     */
    'my-estimate',

    /*
     * The email confirmation link. PUBLIC because it has to be: the person
     * clicking it is usually on a phone that has never signed in, and the
     * token in the URL is the credential. Gating it behind a session would
     * make the link useless exactly where it is most often opened.
     */
    'verify-email',

    // Pricing page (so visitors can see plans before signing up)
    'pricing',
    'plans',

    // Investment pages (public - anyone can view opportunities)
    'investment-opportunities',
    'investment-calculator',

    /**
     * Phoenix Exchange listings.
     *
     * A resident looking up a local plumber has no account and is not going
     * to make one to read a phone number — and hiding one behind a sign-up
     * is the most resented thing the lead-resale sites do.
     *
     * It is also the whole free-traffic plan. The Exchange launches on a new
     * domain with no search authority, and the only way to earn it is for
     * listing pages to be indexable. A paywalled directory cannot be found.
     *
     * Nothing private is here: the server decides the column list, and the
     * licence number, the lead ledger and the demand ledger are not in it.
     */
    'exchange-listing',
    /**
     * The browse surface above it: the front door and the category pages.
     *
     * These are what make a listing reachable by anything other than a typed
     * slug, and what a crawler walks to find them. Public for exactly the same
     * reasons as the listing itself — and nothing private is served, because
     * the directory routes choose their own column list and the licence
     * number, the lead ledger and the demand ledger are not in it.
     */
    'exchange',
    'exchange-category',
    // The map of a whole town. Public for the same reason as the tree
    // above it: a resident looking for a shop has no account.
    'exchange-places',
    /**
     * The claim screen. Reachable without a session so an owner can read what
     * claiming involves before signing in; the screen itself asks them to sign
     * in before anything starts, and the server refuses every claim route to an
     * unidentified caller regardless of what this list says.
     */
    'exchange-claim',
    /**
     * A resident's own account, for the same reason as the claim screen above:
     * reachable without a session so the page itself can explain what it is.
     *
     * Behind the global gate it rendered the generic "Welcome Back" login, and
     * a resident who followed "Your Exchange" learned nothing about why an
     * account exists here. The page's own signed-out state says the thing that
     * matters — browsing the Exchange never needs an account and never will,
     * and this exists only so the businesses you kept are still here next time.
     * That sentence is the positioning, and it was unreachable.
     *
     * Nothing is served without a session regardless of this list: the page
     * fetches only when it holds a token, and every `/exchange/me/*` route
     * refuses an unidentified caller — verified against production, including
     * with the anon key a signed-out browser actually carries.
     */
    'exchange-account',
    /**
     * A business writing a deal. Public in the route sense only, like the
     * claim screen above: an owner arrives from their own listing and the
     * page itself asks them to sign in. Nothing is served without a
     * session — every deal route refuses an unidentified caller, and the
     * business ones additionally refuse anybody without a granted claim.
     *
     * `exchange-deal-review` is deliberately NOT here. It is staff only.
     */
    'exchange-business-deals',

    // Store and tracking (public - anyone can browse and track)
    'public-store',
    // Past work — public marketing, and the destination for shared links.
    'work',
    // Published articles. An article nobody can reach is not published.
    'blog',
    // An outside architect reviewing one framing submittal. They have no
    // account here on purpose; the token in the path is the whole credential
    // and the server checks it against a stored hash.
    'architect-review',

    /**
     * A customer signing a quote, or answering a change order.
     *
     * Both are opened from an email by somebody who has no account and is not
     * going to make one to answer a question about their own house. The token
     * in the link is the credential — 256 bits, stored as a hash, expiring,
     * revocable, one decision only.
     *
     * `customer-quote-approval` was missing from this list, so a signed-out
     * customer opening a quote link was told to log in. Together with the
     * server-side 401 on `/quotes/by-token/`, that made every quote link sent
     * to somebody without an account a dead end at two separate layers.
     */
    'customer-quote-approval',
    'change-order-approval',
    'shop',
    'store',
    'order-tracking',
    'order-success',

    // Geo-targeted ad landing page (public opt-in)
    'local',
    'offer',
    'nearby',

    // Loyalty program (public — customers check their points)
    'loyalty',
    'rewards',

    // Shopper account portal (page itself gates content on sign-in)
    'my-account',
    'account',
    'my-orders',

    // Affiliate program (public — anyone can join and share)
    'affiliate',
    'referral',
    'refer',

    // Subscribe & Save (public — customers sign up for recurring orders)
    'subscribe',
    'subscribe-and-save',
    'subscriptions',

    // Gift cards (public — customers buy and redeem)
    'gift-cards',
    'gift-card',
    'gifts',

    // Service booking (public — customers book jobs)
    'book',
    'booking',
    'services',
    'quote',

    // Application forms (lead generation - people apply then get login)
    'vendor-application',
    'subcontractor-application',
    'investor-application',
    'advertiser-application',
    'service-provider-application',
    'territory-application',
    'property-manager-application',
    'customer-registration',
    'apply',

    // Portal invite landing — recipients arrive here from the emailed/SMS invite
    // link (with their session in the URL) before their account is fully set up,
    // so it must be reachable without an existing authenticated session.
    'portal-onboarding',
    'onboarding',

    // Service request forms (lead generation)
    'request-service',
    'get-quote',

    // The texted junk pricing link. The whole point is that the recipient has
    // no account — the authority is the link token, checked by the server, so
    // requiring a session here would make the link useless to everyone it was
    // sent to. See `junkLinks.ts`.
    'junk-quote',

    // Customer portal (public view - allow visitors to explore features)
    'customer-portal',
    'customer-portal-app',

    // PermitAI (public - useful for anyone researching permits)
    'permit-ai',
    'permits',
    'building-codes',

    // Diagnostic pages (public - for debugging)
    'diagnostic-logos',
    'diagnostic-logos-debug',
    'upload-my-logo',
    'check-my-companies',
    'publish-my-branding',
    'fix-my-logo',

    // Legal (public — anyone can read)
    'privacy',
    'privacy-policy',
    'terms',
    'terms-of-service',
    /**
     * The refund policy, and the reason it MUST be on this list.
     *
     * Its URL is what gets submitted to Stripe as the refund-policy
     * disclosure, so it is read by people who are not signed in and never will
     * be: the issuer's analyst reviewing a dispute, and a customer who has
     * stopped being one. A disclosure that redirects to a login is not a
     * disclosure.
     *
     * `customer-quote-approval` was missing from this list once and every quote
     * link sent to a signed-out customer was a dead end. Same trap.
     */
    'refund-policy',
    'refunds',
    'return-policy',

    /**
     * The security and trust page, and the same trap as the refund policy
     * above: it is read almost entirely by people with no account. An
     * enterprise customer's IT reviewer, an acquirer's diligence checklist and
     * a researcher looking for where to report a vulnerability all arrive
     * signed out, from a link somebody pasted into an email. A security page
     * that redirects to a login answers none of them, and the one about
     * reporting a vulnerability is the one we least want to turn away.
     */
    'security',
    'security-policy',
    'trust',
  ];

  /*
   * IS THIS PATH PUBLIC? ASKED ONCE, BECAUSE THERE ARE TWO GATES.
   *
   * `currentPath` is the whole path — `junk-quote/abc123` — and
   * `publicRoutes` holds page NAMES, so an exact match never matched a
   * path carrying a token. Every prefix route therefore shut out visitors
   * with no account: the pricing link Eric texts, an architect’s submittal,
   * an indexed product page, the estimate portal.
   *
   * That was fixed in the redirect below and NOT in the render gate further
   * down, which carried its own copy of the same comparison. The link then
   * stopped redirecting to /login and started rendering "Please log in to
   * continue..." in place — a different wrong answer, from the half of the
   * bug that had not been looked for.
   *
   * So it is computed once, here, and both gates read it. A duplicated
   * condition is how one of them gets fixed alone.
   */
  const firstSegment = currentPath.split('/')[0];
  const isPublicPath = publicRoutes.includes(currentPath)
    || (PREFIX_ROUTES.has(firstSegment) && publicRoutes.includes(firstSegment));

  const [redirecting, setRedirecting] = useState(false);

  console.log('🔒 [ProtectedRoutes] Rendering - loading:', loading, 'user:', !!user, 'currentPath:', currentPath);

  // Handle redirects in useEffect to avoid render issues
  useEffect(() => {
    console.log('🔒 [ProtectedRoutes] useEffect running');
    console.log('🔒 [ProtectedRoutes] redirecting:', redirecting);
    console.log('🔒 [ProtectedRoutes] loading:', loading);
    console.log('🔒 [ProtectedRoutes] user:', !!user);
    console.log('🔒 [ProtectedRoutes] currentPath:', currentPath);

    // Skip if already redirecting
    if (redirecting) {
      console.log('🔒 [ProtectedRoutes] Already redirecting, skipping...');
      return;
    }

    // RoleSwitcher is a visual demo tool only. It never pauses or bypasses
    // real Supabase authentication and route protection.

    // Define portal pages list (used for owner redirect check)
    const portalPages = [
      'customer-portal-app',
      'investor-portal',
      'advertiser-portal',
      'vendor-portal',
      'subcontractor-portal',
      'employee-portal',
      'customer-portal',
      'property-manager-portal',
      'condo-manager-portal',
      'condo-association-portal',
      'landlord-portal'
    ];

    // Check if user is authenticated
    const isAuthenticated = !!user;
    console.log('🔐 [ProtectedRoutes] Auth check - User:', !!user, 'Authenticated:', isAuthenticated);
    console.log('📍 [ProtectedRoutes] Current path:', currentPath, 'Is public:', isPublicPath);

    // An authenticated Platform Owner must never remain on applicant onboarding,
    // including a stale URL left open from an earlier portal session.
    if (!loading && isAuthenticated && isOwner && currentPath === 'portal-onboarding') {
      window.history.replaceState({}, '', '/unified-dashboard');
      window.dispatchEvent(new PopStateEvent('popstate'));
      return;
    }

    // Redirect to login if not authenticated and trying to access protected route
    /*
     * A TOKEN IN THE PATH DOES NOT MAKE A PUBLIC PAGE PRIVATE.
     *
     * `currentPath` is the whole path — `junk-quote/abc123` — and this list
     * holds page names. An exact match therefore never matched any of the
     * prefix routes, so every one of them bounced a signed-out visitor to
     * the login screen.
     *
     * That is the link Eric texts to somebody standing in front of a pile.
     * It landed on "Welcome Back — Sign in to your account", which is the
     * precise outcome `junkLinks.ts` was written to avoid and the one the
     * note beside PREFIX_ROUTES says is handled. Measured on production:
     * /junk-quote/<token> signed out redirected to /login.
     *
     * So the first segment decides for a prefix route. The page is listed
     * public or it is not; what rides after the slash is the credential, and
     * the page itself checks that.
     */
    if (!loading && !isAuthenticated && !isPublicPath) {
      console.log("🔒 [ProtectedRoutes] REDIRECTING TO LOGIN - user not authenticated");
      // Remember what they were actually trying to open. Without this, Login
      // sends everyone to their role's home page and the requested page is
      // simply lost — which reads as the page not existing.
      rememberReturnTo(currentPath);
      setRedirecting(true);
      window.location.href = '/login';
      return;
    }

    // Get user profile and account type
    const currentUserProfile = localStorage.getItem('currentUserProfile');
    let accountType = 'customer'; // Default
    let userEmail = '';

    // CRITICAL: Also check user object from auth context for email
    if (user && user.email) {
      userEmail = user.email;
    }

    if (currentUserProfile) {
      try {
        const profile = JSON.parse(currentUserProfile);
        accountType = profile.accountType || 'customer';
        // Prefer email from profile, but fallback to user object
        if (profile.email) {
          userEmail = profile.email;
        }

        console.log('👤 [ProtectedRoutes] RAW profile from localStorage:', profile);
        console.log('👤 [ProtectedRoutes] Extracted - accountType:', accountType, 'hasEmail:', !!userEmail);

        // CRITICAL: Force owner email to always be treated as owner
        const OWNER_EMAIL = 'ericerb555@proton.me';
        if (userEmail.toLowerCase() === OWNER_EMAIL.toLowerCase()) {
          console.log('👑 [ProtectedRoutes] OWNER EMAIL DETECTED!');
          if (accountType !== 'owner') {
            console.log('👑 [ProtectedRoutes] FORCE: Setting accountType to owner');
            accountType = 'owner';
            // Update the stored profile
            profile.accountType = 'owner';
            localStorage.setItem('currentUserProfile', JSON.stringify(profile));
            const userProfiles = JSON.parse(localStorage.getItem('userProfiles') || '{}');
            userProfiles[userEmail.toLowerCase()] = profile;
            localStorage.setItem('userProfiles', JSON.stringify(userProfiles));
          }
        }

        console.log('👤 [ProtectedRoutes] FINAL - accountType:', accountType, 'hasEmail:', !!userEmail);
      } catch (e) {
        console.error('Error parsing user profile:', e);
      }
    }

    // Define portal home pages for each account type
    const portalHomePages: Record<string, string> = {
      'customer': 'customer-portal-app',
      'investor': 'investor-portal',
      'advertiser': 'advertiser-portal',
      'vendor': 'vendor-portal',
      'subcontractor': 'subcontractor-portal',
      'employee': 'employee-portal',
      'property_manager': 'property-management-hub',
      'condo_manager': 'condo-manager-portal',
      'landlord': 'landlord-portal',
      'tenant': 'tenant-portal',
      'condo_association': 'condo-association-portal',
    };

    // Admin/Owner routes that should be accessible to elevated users
    const adminRoutes = [
      'unified-dashboard',
      'owners-dashboard',
      'product-catalog',
      'catalog-pricing',
      'master-admin-dashboard',
      'admin-dashboard',
      'admin-advanced-dashboard',
      'company-setup',
      'company-recovery',
      'company-data-restoration',
      'user-management-hub',
      'subscription-hub',
      'cohort-management',
      'pricing-and-packages',
      'job-tracking-hub',
      'job-financial-tracker',
      'investment-management',
      'module-manager',
      'settings',
      'admin-alerts',
      'phoenix',
      'phoenix-ai',
      'phoenix-prototype',
    ];

    // Define allowed routes for each portal type (base access without subscriptions)
    const portalAllowedRoutes: Record<string, string[]> = {
      'customer': [
        'customer-portal-app',
        'customer-app',
        'customer-portal',
        'materials-center',
        'materials-hub',
        'public-store',
        'order-tracking',
        'customer-quote-approval',
      ],
      'investor': [
        'investor-portal',
        'investor-app',
        'public-store',
        'order-tracking',
      ],
      'advertiser': [
        'advertiser-portal',
        'advertiser-app',
        'public-store',
        'order-tracking',
      ],
      'vendor': [
        'vendor-portal',
        'public-store',
        'order-tracking',
        'materials-center',
      ],
      'subcontractor': [
        'subcontractor-portal',
        'public-store',
        'order-tracking',
        'materials-center',
        'service-scheduling',
      ],
      'employee': [
        'employee-portal',
        'employee-mobile-app',
        'mobile-hub',
        'service-scheduling',
        'time-tracking',
        'change-order-camera',
      ],
      'property_manager': [
        'property-management-hub',
        'crm',
        'service-scheduling',
        'materials-center',
        'public-store',
        'order-tracking',
      ],
      'condo_manager': [
        'condo-manager-portal',
        'property-management-hub',
        'crm',
        'service-scheduling',
        'materials-center',
        'public-store',
        'order-tracking',
      ],
      'landlord': [
        'landlord-portal',
        'property-management-hub',
        'crm',
        'service-scheduling',
        'materials-center',
        'public-store',
        'order-tracking',
      ],
      'condo_association': [
        'condo-association-portal',
        'public-store',
        'order-tracking',
      ],
      'tenant': [
        'tenant-portal',
        'sub-tenant-portal',
        'public-store',
        'order-tracking',
      ],
    };

    // Helper function to check if user has elevated permissions
    const hasElevatedPermissions = (accountType: string): boolean => {
      const elevatedRoles = ['admin', 'owner', 'master_admin', 'management'];
      return elevatedRoles.includes(accountType);
    };

    // Helper function to check if user has CRM access
    const hasCRMAccess = (accountType: string): boolean => {
      const crmRoles = ['admin', 'owner', 'master_admin', 'management', 'property_manager'];
      return crmRoles.includes(accountType);
    };

    // Helper function to get user's subscription/granted access
    const getGrantedAccess = (userEmail: string): string[] => {
      try {
        const subscriptions = JSON.parse(localStorage.getItem('userSubscriptions') || '{}');
        const userSub = subscriptions[userEmail.toLowerCase()];
        if (userSub && userSub.grantedRoutes) {
          return userSub.grantedRoutes;
        }
      } catch (e) {
        console.error('Error getting granted access:', e);
      }
      return [];
    };

    // Check if user has elevated permissions (admin, owner, management)
    const isElevated = hasElevatedPermissions(accountType);
    console.log('👑 [ProtectedRoutes] Elevated permissions:', isElevated);

    // CRITICAL: Owner email ALWAYS goes to command center
    const PLATFORM_OWNER_EMAIL = 'ericerb555@proton.me';
    const isPlatformOwner = userEmail.toLowerCase() === PLATFORM_OWNER_EMAIL.toLowerCase();

    console.log('🔍 [ProtectedRoutes] isPlatformOwner:', isPlatformOwner, 'hasEmail:', !!userEmail);
    console.log('🔍 [ProtectedRoutes] currentPath:', currentPath);
    console.log('🔍 [ProtectedRoutes] accountType:', accountType);

    // Login owns the post-auth destination. Redirecting from this guard at the
    // same time creates a full-page reload race on mobile: the auth event fires,
    // this effect reloads the app, and Login then tries to navigate again.
    if (!loading && isAuthenticated && (currentPath === 'login' || currentPath === 'signup')) {
      console.log('🔒 [ProtectedRoutes] Auth page navigation is being handled by the auth form.');
      return;
    }

    // CRITICAL: Platform owner gets full access to admin routes
    if (isPlatformOwner && !isPublicPath && !portalPages.includes(currentPath)) {
      // Platform owner is trying to access a route - allow it (they have full access)
      console.log('👑 [ProtectedRoutes] Platform owner - full access to all routes');
      return;
    }

    // Allow anyone to view unified-dashboard (command center)
    // Non-elevated users will see limited/demo version
    // Removed redirect to portal for unified-dashboard access

    // Skip route checks for public routes. Uses the shared answer so a
    // tokenised public link is not dragged through the role checks below.
    if (isPublicPath) {
      console.log('🔒 [ProtectedRoutes] Public route, no restrictions');
      return;
    }

    /*
     * STAFF GET THROUGH. AN ADMIN ROUTE DOES NOT LET ANYBODY ELSE THROUGH.
     *
     * This read:
     *
     *     if (isPlatformOwner || isElevated || adminRoutes.includes(currentPath))
     *
     * — a third OR, so BEING ON AN ADMIN ROUTE granted full access. The list
     * written to restrict the admin pages was exempting them from every check
     * instead, and any signed-in account of any role could open
     * owners-dashboard, master-admin-dashboard, user-management-hub,
     * module-manager or settings by typing the path.
     *
     * Eric, 2026-11-14: "no admin page should render without a verified
     * session from a user with explicit admin privileges period" and "not a
     * regular user session an admin session with role based verification".
     *
     * So the admin list is now a GATE rather than a key: staff pass on their
     * own identity, and anybody else asking for one of those paths is sent to
     * their own portal.
     */
    const isStaff = isPlatformOwner || isElevated;
    if (isStaff) {
      /**
       * STAFF GET THROUGH — BUT AN ADMIN IS NOT THE OWNER.
       *
       * `isElevated` folds `admin` and `management` in with `owner`, and this
       * returned on the spot, so an administrator held the platform owner's
       * route access: companies, Team & Access, access control, cohorts and
       * pricing, refunds, bank accounts, every one of them a typed path away.
       *
       * Eric, 2026-12-05: an admin gets *"a button to bring them to each
       * section they have access to"* — which only means anything if the
       * sections they do NOT have access to are actually shut. The list is
       * `OWNER_ONLY_ROUTES`, and the launcher on their dashboard is generated
       * from its other half, so the menu cannot offer what this refuses.
       */
      const ownerAccountRoles = ['owner', 'master_admin', 'platform_owner', 'business_owner'];
      const isOwnerAccount = isPlatformOwner || ownerAccountRoles.includes(accountType);
      if (!isOwnerAccount && isOwnerOnlyRoute(currentPath)) {
        console.warn(
          '⛔ [ProtectedRoutes] Owner-only route refused to an administrator:',
          currentPath, 'accountType:', accountType,
        );
        setRedirecting(true);
        /* Their own dashboard, which carries the alerts and every section they
           may open. Not the landing page — they are staff, signed in, and
           asking for one page too far is not a reason to put them outside. */
        window.location.href = `/${ADMIN_HOME}`;
        return;
      }
      console.log('👑 [ProtectedRoutes] Staff — full access to:', currentPath);
      return;
    }

    if (adminRoutes.includes(currentPath)) {
      console.warn(
        '⛔ [ProtectedRoutes] Admin route refused to a non-admin account:',
        currentPath, 'accountType:', accountType,
      );
      setRedirecting(true);
      /*
       * The landing page, not the login screen and NOT a dashboard.
       *
       * Login would read as a broken session and invite them to try the same
       * account again. And every dashboard worth sending them to is itself in
       * `adminRoutes` — `unified-dashboard` is the first entry — so
       * redirecting there would bounce straight back into this branch and
       * loop. The public front door is the one destination this check cannot
       * refuse.
       */
      window.location.href = '/directory-landing-page';
      return;
    }

    // DISABLED: CRM and route restrictions for portals - portals handle their own access
    // This prevents the blinking/redirect loop when switching roles
    console.log('✅ [ProtectedRoutes] All portal access allowed - portals handle their own permissions');
    
    console.log('🔒 [ProtectedRoutes] No redirect needed, rendering children');
  }, [user, loading, currentPath, redirecting, isOwner]);

  // Show loading while checking auth ONLY on initial load (no user yet)
  // If user is already set, skip the loading screen to prevent post-login blink
  if (loading && !user) {
    console.log('🔒 [ProtectedRoutes] Showing loading state');
    return (
      <div className="min-h-screen bg-[#0A0A0A] flex items-center justify-center">
        <div className="text-white">Loading...</div>
      </div>
    );
  }

  // Show redirecting state
  if (redirecting) {
    console.log('🔒 [ProtectedRoutes] Showing redirecting state');
    return (
      <div className="min-h-screen bg-[#0A0A0A] flex items-center justify-center">
        <div className="text-white">Redirecting...</div>
      </div>
    );
  }

  // Check if user is authenticated
  const isAuthenticated = !!user;

  // Don't render protected content if not authenticated
  if (!isAuthenticated && !isPublicPath) {
    console.log('🔒 [ProtectedRoutes] Not authenticated, showing login prompt');
    return (
      <div className="min-h-screen bg-[#0A0A0A] flex items-center justify-center">
        <div className="text-white">Please log in to continue...</div>
      </div>
    );
  }

  console.log('🔒 [ProtectedRoutes] Rendering children');
  return <>{children}</>;
}

/**
 * The portal each gated page requires, by route.
 *
 * WHY THIS IS A MAP AND NOT A LIST
 *
 * It was a list, and the guard below asked the server "does this account hold
 * a portal?" — `canEnterPortal`, true when ANY access row is active — and
 * then rendered whichever of these pages the browser had asked for. So a
 * vendor-only account that typed `/landlord-portal` was let in. The sign-in
 * screen had the matching half right all along: it compares the chosen portal
 * against the granted set and refuses the rest. The render gate is the half
 * that runs when somebody navigates straight to a URL, and it did not.
 *
 * The server decides what each account holds (`effectivePortalGrants`,
 * including the landlord/property-manager compatibility path documented in
 * `rentalAccess.ts`). This map only says which grant a page needs, because
 * route names are a front-end concept and the server should not learn them.
 */
const PORTAL_ROUTE_GRANT: Record<string, string> = {
  "employee-portal": "employee",
  "vendor-portal": "vendor",
  "advertiser-portal": "advertiser",
  "subcontractor-portal": "subcontractor",
  "investor-portal": "investor",
  "territory-portal": "territory_owner",
  "property-manager-portal": "property_manager",
  "condo-manager-portal": "condo_manager",
  "condo-association-portal": "condo_association",
  "landlord-portal": "landlord",
};

/* Derived, so a route can never be gated without naming what it requires —
   nor named here and left ungated. `tests/portalRouteGrants.test.ts` holds
   both halves. */
const APPROVED_PORTAL_ROUTES = new Set(Object.keys(PORTAL_ROUTE_GRANT));

/** Keeps an invited or unapproved applicant out of role portals while leaving
 * owner/admin access intact. The server is the source of truth; this is only
 * the user-facing gate before portal components load their data. */
function PortalAccessGuard({ page, children }: { page: string; children: React.ReactNode }) {
  const { session, isAdmin, isOwner, loading } = useAuth();
  const [state, setState] = useState<"checking" | "allowed" | "blocked" | "held" | "not-granted">("checking");
  /* What they DO hold, so the refusal can name it instead of sending an
     approved vendor to an onboarding checklist they finished months ago. */
  const [heldGrants, setHeldGrants] = useState<string[]>([]);
  /**
   * Why the portal is held, when it is.
   *
   * "held" covers both a payment freeze and an account somebody switched off
   * by hand. They are different things — one lifts by paying and the other
   * does not — so the screen reads the state rather than assuming.
   */
  const [standing, setStanding] = useState<any>(null);
  const needsGate = APPROVED_PORTAL_ROUTES.has(page);
  // RoleSwitcher is restricted to the platform owner. Its preview flag lives
  // only in this browser tab and bypasses *only* this visual onboarding gate;
  // it never provisions an account or changes Supabase authentication.
  const isOwnerRolePreview = typeof window !== 'undefined' && sessionStorage.getItem('role_switching') === 'owner_preview';

  useEffect(() => {
    let active = true;
    // Flipping to "allowed" synchronously mounts the lazy page chunk. If that
    // chunk isn't loaded yet, suspending on an urgent update (while content is
    // already on screen) throws "A component suspended while responding to
    // synchronous input". Marking these state flips as transitions lets React
    // keep the current UI and stream in the lazy chunk instead of erroring.
    const setStateSafe = (next: "checking" | "allowed" | "blocked" | "held" | "not-granted") =>
      startTransition(() => setState(next));
    if (!needsGate || isAdmin || isOwner || isOwnerRolePreview) { setStateSafe("allowed"); return; }
    if (!session?.access_token) { setStateSafe("blocked"); return; }
    setStateSafe("checking");
    fetch(`${API_BASE_URL}/make-server-3eae23a6/intake/my-access`, {
      headers: { Authorization: `Bearer ${session.access_token}` },
    }).then(async response => ({ response, data: await response.json() }))
      .then(({ data }) => {
        if (!active) return;
        setStanding(data?.standing || null);
        /*
         * THIS portal, not any portal.
         *
         * `canEnterPortal` answers "do you hold one", which is the right
         * question for the sign-in screen and the wrong one here: it let a
         * vendor-only account open /landlord-portal by typing the URL. The
         * server now returns `grants` — the portal types this account may
         * open, compatibility paths included — and the page is allowed only
         * when its required grant is among them.
         *
         * `grants` absent means a server build that predates this. Falling
         * back to the old any-portal answer would reopen the hole on exactly
         * the deploy where the front end shipped first, so a missing field is
         * treated as "not granted" and the page stays shut. The two deploy in
         * the same push; if this ever blocks a real portal, the server half is
         * what is missing.
         */
        const required = PORTAL_ROUTE_GRANT[page];
        const grants: string[] = Array.isArray(data?.grants) ? data.grants.map(String) : [];
        setHeldGrants(grants);
        const anyPortal = data?.success && (data?.canEnterPortal || data?.access?.active);
        if (!anyPortal) { setStateSafe("blocked"); return; }
        /* Holds a portal, just not this one. A different refusal: the
           onboarding checklist is the wrong answer for an approved vendor
           standing at the landlord door. */
        if (data?.admin !== true && !(required && grants.includes(required))) {
          setStateSafe("not-granted"); return;
        }
        // Owed money, or switched off. Either way the portal does not open.
        setStateSafe(data?.standing?.blocked ? "held" : "allowed");
      })
      .catch(() => { if (active) setStateSafe("blocked"); });
    return () => { active = false; };
  }, [needsGate, session?.access_token, isAdmin, isOwner, isOwnerRolePreview, page]);

  if (!needsGate || isAdmin || isOwner || isOwnerRolePreview) return <>{children}</>;
  if (loading || state === "checking") return <div className="min-h-[60vh] grid place-items-center text-gray-300">Checking portal access…</div>;
  if (state === "held") {
    const deactivated = standing?.state === "deactivated";
    return <section className="mx-auto my-12 max-w-xl border border-orange-400/20 bg-[#151515] p-7 text-center text-white shadow-[0_20px_60px_rgba(0,0,0,0.45)]">
      <p className="text-xs font-semibold uppercase tracking-[0.16em] text-orange-300">
        {deactivated ? "Account deactivated" : "Portal on hold"}
      </p>
      <h1 className="mt-3 text-2xl font-semibold">
        {deactivated ? "This account has been switched off." : "There is a payment outstanding."}
      </h1>
      <p className="mt-3 text-sm leading-6 text-gray-400">{standing?.reason}</p>
      {!deactivated && standing?.daysPastDue > 0 && (
        <p className="mt-2 text-xs text-gray-500">{standing.daysPastDue} days past due.</p>
      )}
      {/*
        Paying is the way out of a freeze, so the button goes there. A
        deactivation is somebody’s decision and paying does not lift it, so
        that case is pointed at a person instead.
      */}
      {deactivated ? (
        <p className="mt-6 text-sm text-gray-400">Contact Black Phoenix to discuss reinstating it.</p>
      ) : (
        <button type="button" onClick={() => { window.location.href = "/customer-portal-app?tab=payments"; }} className="mt-6 border border-orange-400 bg-orange-500 px-5 py-2.5 text-sm font-semibold text-black transition hover:bg-orange-400">
          Settle the balance
        </button>
      )}
      <p className="mt-5 text-xs leading-5 text-gray-500">
        Emergencies are never held. If you have one, call it in as usual.
      </p>
    </section>;
  }
  /**
   * Approved, but not for this door.
   *
   * Separate from "blocked" because the cause is different and so is the way
   * out: there is nothing to finish and nothing to pay, the portal simply is
   * not on the account. Only Eric or an admin can add one, so that is what it
   * says — and it lists the portals they do hold, which is both the useful
   * information and a link straight back to work.
   */
  if (state === "not-granted") {
    const readable = (type: string) => type.replace(/_/g, " ");
    const home: Record<string, string> = {
      employee: "/employee-portal", vendor: "/vendor-portal", advertiser: "/advertiser-portal",
      subcontractor: "/subcontractor-portal", investor: "/investor-portal",
      territory_owner: "/territory-portal", property_manager: "/property-manager-portal",
      condo_manager: "/condo-manager-portal", condo_association: "/condo-association-portal",
      landlord: "/landlord-portal", customer: "/customer-portal-app", tenant: "/tenant-portal",
    };
    const mine = heldGrants.filter((g) => home[g]);
    return <section className="mx-auto my-12 max-w-xl border border-orange-400/20 bg-[#151515] p-7 text-center text-white shadow-2xl">
      <p className="text-xs font-semibold uppercase tracking-[0.16em] text-orange-300">Not on this account</p>
      <h1 className="mt-3 text-2xl font-semibold">This portal has not been granted to you.</h1>
      <p className="mt-3 text-sm leading-6 text-gray-400">
        Your account is approved and in good standing — it just does not include this portal.
        Black Phoenix adds portals on request; nobody can switch into one on their own.
      </p>
      {mine.length > 0 && (
        <div className="mt-6">
          <p className="text-xs uppercase tracking-[0.14em] text-gray-500">Your portals</p>
          <div className="mt-3 flex flex-wrap justify-center gap-2">
            {mine.map((g) => (
              <button key={g} type="button" onClick={() => { window.location.href = home[g]; }}
                className="border border-orange-400/60 px-4 py-2 text-sm font-semibold capitalize text-orange-200 transition hover:bg-orange-500 hover:text-black">
                {readable(g)}
              </button>
            ))}
          </div>
        </div>
      )}
      <p className="mt-6 text-xs leading-5 text-gray-500">
        Need this one as well? Ask Black Phoenix to add it to your account.
      </p>
    </section>;
  }
  if (state === "blocked") return <section className="mx-auto my-12 max-w-xl border border-orange-400/20 bg-[#151515] p-7 text-center text-white shadow-2xl">
    <p className="text-xs font-semibold uppercase tracking-[0.16em] text-orange-300">Portal access pending</p>
    <h1 className="mt-3 text-2xl font-semibold">Finish your approved onboarding first.</h1>
    <p className="mt-3 text-sm leading-6 text-gray-400">This role portal unlocks after your application is approved, your invitation is accepted, and any required onboarding tasks are submitted or reviewed.</p>
    <button type="button" onClick={() => { window.location.href = "/portal-onboarding"; }} className="mt-6 border border-orange-400 bg-orange-500 px-5 py-2.5 text-sm font-semibold text-black transition hover:bg-orange-400">Open onboarding checklist</button>
  </section>;
  return <>{children}</>;
}

export default function App() {
  // Non-visual setup is intentionally deferred. These utilities include local storage
  // migrations, optional Supabase sync, and legacy diagnostic helpers; none should
  // be allowed to make the dynamically imported application entry fail to load.
  useEffect(() => {
    let disposed = false;
    const runOptionalSetup = async () => {
      try {
        await import("./utils/cleanupLocalStorage");
        await import("./utils/dataPersistence");
        await Promise.all([
          /*
           * `./utils/autoBackup` was here, and this is where it started.
           *
           * A bare import with no binding and no call, which looked like one
           * more optional setup module and was in fact the whole trigger: the
           * file self-started a thirty-second loop as an import side effect.
           * That loop copied localStorage into other localStorage keys and
           * deleted data when it hit the quota. See the note at the bottom of
           * that file for what it was doing and what actually backs this data
           * up instead.
           */
          import("./utils/ensureDefaultCompany"),
          import("./utils/initializeBrandingProfile"),
          import("./utils/syncBrandingFromDatabase"),
          import("./utils/setPublicBranding"),
          import("./utils/forceUploadLogo"),
          import("./utils/savePermanentLogo"),
        ]);

        const [{ migrateUserProfiles }, { initializeOwnerProfile }, { initializeDataSync }, { verifyCompanyData }] = await Promise.all([
          import("./utils/migrationHelper"),
          import("./utils/initializeOwnerProfile"),
          import("./utils/syncToSupabase"),
          import("./utils/verifyCompanyData"),
        ]);
        if (disposed) return;

        if (migrateUserProfiles()) console.log("✅ User profile migration completed");
        initializeOwnerProfile();
        initializeDataSync().catch(() => console.log("ℹ️ [Sync] Running in local-only mode (sync disabled)"));
        window.verifyCompanyData = verifyCompanyData;
        /**
         * `window.seedPipelineData` used to be assigned here, and that is where
         * 432 demo records came from — 60 separate batches of stock names and
         * invented jobs, sitting in the pipeline beside three real customers.
         *
         * Attaching a data generator to `window` on a production site makes it
         * one console line away for anybody who opens devtools, with no
         * confirmation and nothing recording who did it. The pipeline's "Clear
         * Pipeline" button was removed for the same reason from the other
         * direction: destroying everything and filling it with fiction are the
         * same kind of control, and neither belongs a keystroke away from a
         * board carrying real work.
         *
         * `verifyCompanyData` stays because it reads and reports; it changes
         * nothing.
         *
         * The seeder module is left on disk. Demo data is genuinely useful when
         * demonstrating the product, and it can be imported deliberately by
         * whoever is doing that — which is a different act from it being
         * permanently available on every page load in production.
         */
      } catch (error) {
        // Boot helpers are optional. The application remains usable if an old helper
        // or an unavailable backend dependency fails.
        console.warn("[App] Optional startup setup was skipped:", error);
      }
    };
    void runOptionalSetup();
    return () => { disposed = true; };
  }, []);
  console.log("🚀 App component initializing...");
  console.log("🚀 Current URL:", window.location.href);
  console.log("🚀 Current pathname:", window.location.pathname);

  const [isPageReady, setIsPageReady] = useState(true); // Start ready to avoid loading delays

  // Authentication and routing are driven by the live Supabase session inside
  // ProtectedRoutes/Login. Do not mutate local profiles, reload, or redirect here:
  // those client-side redirects race a mobile sign-in and cause a visible blink loop.

  // Suppress html2canvas iframe errors and fetch errors
  useEffect(() => {
    const handleError = (event: ErrorEvent) => {
      // Suppress html2canvas iframe message abort errors
      if (event.message?.includes('IframeMessageAbortError') ||
          event.message?.includes('message port was destroyed')) {
        console.warn('⚠️ Suppressed html2canvas iframe error (non-critical)');
        event.preventDefault();
        return;
      }

      // Suppress Failed to fetch errors (already handled by components).
      // These are non-actionable — components own their own fetch error UX —
      // so we swallow them silently rather than spamming the console.
      if (event.message?.includes('Failed to fetch') ||
          event.message?.includes('NetworkError') ||
          event.message?.includes('fetch')) {
        event.preventDefault();
        return;
      }

      // Log ANY other error so we can debug black screen issues
      console.error('🔴 CRITICAL ERROR:', event.message, event.error);
    };

    const handleUnhandledRejection = (event: PromiseRejectionEvent) => {
      // Suppress fetch-related promise rejections
      const reason = event.reason?.message || event.reason?.toString() || '';
      if (reason.includes('Failed to fetch') ||
          reason.includes('NetworkError') ||
          reason.includes('fetch') ||
          reason.includes('Network request failed')) {
        // Non-actionable, handled by the originating component — swallow silently.
        event.preventDefault();
        return;
      }

      // Log other unhandled rejections
      console.error('🔴 Unhandled Promise Rejection:', event.reason);
    };

    window.addEventListener('error', handleError);
    window.addEventListener('unhandledrejection', handleUnhandledRejection);

    return () => {
      window.removeEventListener('error', handleError);
      window.removeEventListener('unhandledrejection', handleUnhandledRejection);
    };
  }, []);

  // Set page ready after initial mount
  useEffect(() => {
    console.log("📍 Setting page ready");
    // Use setTimeout to ensure this happens after the initial render completes
    // This prevents suspension errors during the first render cycle
    const timer = setTimeout(() => {
      console.log("✅ Page is now ready!");
      setIsPageReady(true);
    }, 10); // Small delay to ensure everything is mounted
    
    // Emergency fallback - force page ready after 2 seconds max
    const emergencyTimer = setTimeout(() => {
      console.log("⚠️ Emergency timeout - forcing page ready");
      setIsPageReady(true);
    }, 2000);
    
    return () => {
      clearTimeout(timer);
      clearTimeout(emergencyTimer);
    };
  }, []);

  console.log("🔄 Rendering App component...");
  console.log("🔄 isPageReady:", isPageReady);

  // Show loading fallback until page is ready - DO THIS BEFORE ANYTHING ELSE
  if (!isPageReady) {
    console.log("⏳ Page not ready yet, showing loading fallback");
    return <LoadingFallback />;
  }

  // Only render the main app content when ready.
  // Wrap in a TOP-LEVEL ErrorBoundary: the boundary inside AppContent's JSX
  // cannot catch a throw in AppContent's own function body (it lives in the
  // same subtree). Without this outer boundary, such a throw escapes React's
  // root and blanks the page (white screen) instead of showing an error.
  return (
    <ErrorBoundary>
      <AppContent />
    </ErrorBoundary>
  );
}

// Navigation Header Component - Must be inside UserProvider
function NavigationHeader({ currentPage, navigate }: { currentPage: string; navigate: (page: string) => void }) {
  const { user } = useUser();
  const [logo, setLogo] = useState<string>(phoenixLogo);

  // Load company logo
  useEffect(() => {
    const loadLogo = () => {
      try {
        const logoVariants = localStorage.getItem('company_logo_variants');
        if (logoVariants && logoVariants !== 'undefined' && logoVariants !== 'null') {
          const logos = JSON.parse(logoVariants);
          setLogo(logos.logo_primary || logos.logo_horizontal || null);
        }
      } catch (error) {
        console.error('Error loading logo:', error);
      }
    };
    loadLogo();
  }, []);

  return (
    /*
     * The inset is on the HEADER, not on #root.
     *
     * index.html sets `viewport-fit=cover` and a black-translucent status bar,
     * so on a notched iPhone the status bar is drawn OVER the page. globals.css
     * gives #root `padding-top: env(safe-area-inset-top)`, but this header is
     * `position: fixed` — it is laid out against the viewport and never sees a
     * parent's padding. Without this the company switcher and the sign-out
     * button sit under the clock and the battery icon.
     *
     * env() is 0px on every device without a notch, so nothing moves anywhere
     * else. The spacer that reserves room below this header carries the same
     * expression, and the two have to stay in step.
     */
    <header
      className="fixed top-0 left-0 right-0 z-50 bg-[#1A1A1A] border-b border-[#2A2A2A]"
      style={{ paddingTop: 'env(safe-area-inset-top)' }}
    >
      <div className="flex items-center justify-between px-4 py-3">
        <div className="flex items-center gap-4">
          {/* Company Logo/Name */}
          <CompanySelector />

          {/* Platform Owner Dashboard */}
          {user?.role === UserRole.PLATFORM_OWNER && (
            <button
              onClick={() => navigate("owners-dashboard")}
              className="flex items-center gap-2 hover:opacity-80 transition-opacity"
            >
              {logo ? (
                <img src={logo} alt="Logo" className="w-5 h-5 object-contain" />
              ) : (
                <Crown className="w-5 h-5 text-[#ea580c]" />
              )}
              <span className="text-white font-semibold hidden lg:inline">
                Owner's Dashboard
              </span>
            </button>
          )}
        </div>

        <div className="flex items-center gap-4">
          <span className="text-sm text-gray-400 hidden md:inline">
            {currentPage
              .split("-")
              .map(
                (word) =>
                  word.charAt(0).toUpperCase() +
                  word.slice(1),
              )
              .join(" ")}
          </span>
          
          {/* Role Switcher - Demo/Testing */}
          <RoleSwitcher />
          
          {/* Sign Out Button */}
          <SignOutButton />
        </div>
      </div>
    </header>
  );
}

// Separate component for the main app content - only instantiated when ready
function AppContent() {
  console.log("🎬 AppContent component starting...");
  
  const [currentPage, setCurrentPage] = useState(() => {
    // Initialize with the actual current path to avoid unnecessary state changes
    const path = getPageFromPath(window.location.pathname);
    console.log("🚀 Initial page state:", path);
    return path;
  });
  const [isPending, startPageTransition] = useTransition();
  
  console.log("📊 AppContent state initialized successfully");
  
  // Use deferred value to prevent suspension during navigation
  const deferredPage = useDeferredValue(currentPage);

  // Do not clear caches or unregister service workers during startup. Doing so
  // invalidates code chunks while a mobile browser is restoring its session and
  // can produce the visible white-screen/blink immediately after sign-in.

  const [isOnline, setIsOnline] = useState(navigator.onLine);
  const [menuOpen, setMenuOpen] = useState(false);
  const [expandedSection, setExpandedSection] = useState<
    string | null
  >(null);

  // Setup online/offline detection
  useEffect(() => {
    const handleOnline = () => {
      setIsOnline(true);
      console.log("✅ Back online");
    };

    const handleOffline = () => {
      setIsOnline(false);
      console.log("⚠️ Gone offline");
    };

    window.addEventListener("online", handleOnline);
    window.addEventListener("offline", handleOffline);

    // Handle browser back/forward buttons
    const handlePopState = () => {
      startTransition(() => {
        setCurrentPage(getPageFromPath(window.location.pathname));
      });
    };
    window.addEventListener("popstate", handlePopState);

    return () => {
      window.removeEventListener("online", handleOnline);
      window.removeEventListener("offline", handleOffline);
      window.removeEventListener("popstate", handlePopState);
    };
  }, []);

  console.log("📄 Current page:", currentPage);
  console.log("🌐 Online status:", isOnline);

  // ── pageMap lives in routes.tsx — imported at top of this file ──────────────



  const navigate = (page: string) => {
    console.log("🧭 Navigating to:", page);
    // The Design Center used to leave the app entirely for a Figma-published
    // prototype at its own domain. That prototype's left-hand buttons — Permits
    // & Zoning, Plot Plans, Saved Quotes — are mockups with nothing behind
    // them, and because the redirect was a full browser load rather than a
    // route change, there was no way back short of retyping the address.
    //
    // The design tools are real now and live in this app, so Design Center goes
    // to the deck designer instead of off-site.
    const normalized = page.startsWith('/') ? page.slice(1) : page;
    if (normalized === 'design' || normalized.startsWith('design/') || normalized.startsWith('design?')) {
      page = 'deck-designer';
    }
    // Use startTransition to avoid suspense errors during navigation
    // Update state and URL without full page reload
    const fullPath = page.startsWith('/') ? page.slice(1) : page;

    // Split the path from query parameters
    // For example: "investor-application?opportunity=PROP-025" -> ["investor-application", "opportunity=PROP-025"]
    const [basePath, ...queryParts] = fullPath.split('?');
    const queryString = queryParts.length > 0 ? '?' + queryParts.join('?') : '';

    console.log("🧭 Full path:", fullPath);
    console.log("🧭 Base path (for routing):", basePath);
    console.log("🧭 Query string:", queryString);
    console.log("🧭 Route exists in pageMap?", basePath in pageMap);

    startPageTransition(() => {
      console.log("🧭 Inside startTransition - setting state to:", basePath);
      // Set currentPage to just the base path (without query params) for routing
      setCurrentPage(basePath);
      // But push the full URL with query params to history
      window.history.pushState({}, '', `/${basePath}${queryString}`);
      window.scrollTo(0, 0);
      // Notify hub pages that share a base path (e.g. ?tab=) so they can
      // re-sync their active tab even when the component doesn't remount.
      try { window.dispatchEvent(new Event('app:navigate')); } catch { /* ignore */ }
      console.log("🧭 State set complete");
    });
    console.log("🧭 Navigate function complete");
  };

  // Expose navigate globally so portal components can jump to hub pages
  (window as any).__navigateApp = navigate;

  // Portal invites deep-link recipients to their portal's application form via
  // an `?apply=<route>` param appended to the allowlisted /portal-onboarding
  // redirect. On arrival, forward them to that application page and strip the
  // param so a refresh doesn't loop. Only known application routes are honored.
  useEffect(() => {
    try {
      const params = new URLSearchParams(window.location.search);
      const apply = params.get('apply');
      const allowedApplications = new Set([
        'vendor-application',
        'subcontractor-application',
        'investor-application',
        'advertiser-application',
        'service-provider-application',
        'territory-application',
        'property-manager-application',
      ]);
      if (apply && allowedApplications.has(apply)) {
        navigate(apply);
      }
    } catch (error) {
      console.log('Could not process invite deep-link (?apply):', error);
    }
    // Run once on mount — the invite lands the user here a single time.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const toggleSection = (sectionName: string) => {
    setExpandedSection(
      expandedSection === sectionName ? null : sectionName,
    );
  };

  const renderPage = () => {
    // Use deferredPage instead of currentPage to prevent suspension
    const pageToRender = deferredPage;
    console.log("🎨 Rendering page:", pageToRender);
    console.log("🎨 pageToRender === 'directory-landing-page'?", pageToRender === 'directory-landing-page');
    console.log("🎨 pageToRender === 'directory'?", pageToRender === 'directory');

    // Handle deprecated routes with redirects FIRST - before any error logging
    const deprecatedRoutes: { [key: string]: string } = {
      "home": "landing",
      "customer-dashboard": "customer-app",
      "supplier-respond": "supplier-management-hub?tab=respond",
      "supplier-connect": "supplier-management-hub?tab=connect",
      "supplier-audit": "supplier-management-hub?tab=audit",
    };

    if (deprecatedRoutes[pageToRender]) {
      console.log(`🔄 Redirecting deprecated route ${pageToRender} to ${deprecatedRoutes[pageToRender]}`);
      window.location.href = `/${deprecatedRoutes[pageToRender]}`;
      return (
        <div style={{ padding: "40px", color: "#ffffff", backgroundColor: "#0A0A0A", minHeight: "100vh", display: "flex", alignItems: "center", justifyContent: "center" }}>
          <p>Redirecting...</p>
        </div>
      );
    }

    // Handle non-lazy pages separately
    if (pageToRender === "landing") {
      console.log("✅ Rendering DirectoryLandingPage");
      return <DirectoryLandingPage onNavigate={navigate} />;
    }
    if (pageToRender === "landing-page") {
      console.log("✅ Rendering DirectoryLandingPage (landing-page)");
      return <DirectoryLandingPage onNavigate={navigate} />;
    }
    if (pageToRender === "home") {
      console.log("✅ Rendering DirectoryLandingPage (home)");
      return <DirectoryLandingPage onNavigate={navigate} />;
    }
    if (pageToRender === "directory" || pageToRender === "directory-landing-page") {
      console.log("✅ Rendering DirectoryLandingPage - early return!");
      console.log("✅ DirectoryLandingPage component:", DirectoryLandingPage);
      return <DirectoryLandingPage onNavigate={navigate} />;
    }
    if (pageToRender === "login") {
      return <Login onNavigate={navigate} />;
    }
    if (pageToRender === "signup") {
      return <SignUp onNavigate={navigate} />;
    }
    if (pageToRender === "forgot-password") {
      return <ForgotPassword onNavigate={navigate} />;
    }
    if (pageToRender === "reset-password") {
      return <ResetPassword onNavigate={navigate} />;
    }

    console.log("🔍 Looking for:", pageToRender);
    console.log("🔍 Route exists in pageMap?", pageToRender in pageMap);
    console.log("🔍 Component type:", typeof pageMap[pageToRender]);
    console.log("🔍 DirectoryLandingPage import:", typeof DirectoryLandingPage);
    console.log("🔍 pageMap['directory-landing-page']:", typeof pageMap['directory-landing-page']);

    const PageComponent = pageMap[pageToRender];

    if (!PageComponent) {
      console.error(
        "❌ Page component not found for:",
        pageToRender,
      );
      console.error("❌ Available routes:", Object.keys(pageMap).join(', '));
      
      // Auto-redirect common mistakes
      const commonRedirects: { [key: string]: string } = {
        "business-profiles": "company-profile",
        "companies": "company-profile",
        "business-profile": "company-profile",
        "dashboard": "unified-dashboard",
        "shop": "public-store",
        "store": "public-store",
        "": "landing",
      };
      
      if (commonRedirects[pageToRender]) {
        console.log(`🔄 Auto-redirecting ${pageToRender} to ${commonRedirects[pageToRender]}`);
        setTimeout(() => navigate(commonRedirects[pageToRender]), 100);
      }
      
      return (
        <div
          style={{
            padding: "40px",
            color: "#ffffff",
            backgroundColor: "#0A0A0A",
            minHeight: "100vh",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            flexDirection: "column",
          }}
        >
          <h1
            style={{
              color: "#ea580c",
              fontSize: "24px",
              marginBottom: "16px",
            }}
          >
            Page not found: {pageToRender || "(empty)"}
          </h1>
          <p style={{ color: "#888", marginBottom: "24px" }}>
            Looking for Business Profiles? Try the Company Profile page.
          </p>
          <div style={{ display: "flex", gap: "12px" }}>
            <button
              onClick={() => navigate("company-profile")}
              style={{
                padding: "12px 24px",
                backgroundColor: "#ea580c",
                color: "white",
                border: "none",
                borderRadius: "8px",
                cursor: "pointer",
                fontSize: "16px"
              }}
            >
              Go to Business Profiles
            </button>
            <button
              onClick={() => navigate("unified-dashboard")}
              style={{
                padding: "12px 24px",
                backgroundColor: "#2A2A2A",
                color: "white",
                border: "none",
                borderRadius: "8px",
                cursor: "pointer",
                fontSize: "16px"
              }}
            >
              Go to Dashboard
            </button>
          </div>
        </div>
      );
    }

    console.log(
      "✅ Page component found:",
      pageToRender,
      typeof PageComponent,
    );

    // Wrap in error boundary
    try {
      // CustomerPortalApp doesn't need onNavigate prop - it handles its own navigation
      const shouldPassNavigate = pageToRender !== 'customer-portal-app';

      // PermitAI: pass address/workType from URL query params
      if (pageToRender === 'permit-ai' || pageToRender === 'permits' || pageToRender === 'building-codes') {
        const qp = new URLSearchParams(window.location.search);
        return <PageComponent
          onNavigate={navigate}
          initialAddress={qp.get('address') || ''}
          initialWorkType={qp.get('workType') || ''}
          initialWorkOrderId={qp.get('workOrderId') || undefined}
        />;
      }

      return shouldPassNavigate ? (
        <PageComponent onNavigate={navigate} />
      ) : (
        <PageComponent />
      );
    } catch (error) {
      console.error(
        "❌ Error rendering page:",
        pageToRender,
        error,
      );
      return (
        <div
          style={{
            padding: "40px",
            color: "#ffffff",
            backgroundColor: "#0A0A0A",
            minHeight: "100vh",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            flexDirection: "column",
          }}
        >
          <h1
            style={{
              color: "#ea580c",
              fontSize: "24px",
              marginBottom: "16px",
            }}
          >
            Error loading page: {pageToRender}
          </h1>
          <p style={{ color: "#9ca3af", marginBottom: "24px" }}>
            {String(error)}
          </p>
          <button
            onClick={() => navigate("unified-dashboard")}
            style={{
              padding: "12px 24px",
              backgroundColor: "#ea580c",
              color: "#ffffff",
              border: "none",
              borderRadius: "8px",
              cursor: "pointer",
              fontSize: "16px",
            }}
          >
            Go to Dashboard
          </button>
        </div>
      );
    }
  };

  console.log("🎨 About to render AppContent JSX...");
  console.log("🎨 Current page before render:", currentPage);

  return (
    <ErrorBoundary>
      <Suspense fallback={<LoadingFallback />}>
        <ThemeProvider>
          <AuthProvider>
            <UserProvider>
              <ProtectedRoutes>
                <CompanyContextProvider>
                  <ActiveCompanyProvider>
                    <NavigationContext.Provider value={{ navigate }}>
                  <DataInitializer />
                  {/*
                    width:100% rather than 100vw.

                    100vw is the viewport INCLUDING any space a scrollbar
                    takes, so on every desktop browser that reserves one this
                    container is a few pixels wider than the room it has, and
                    the whole page can be dragged sideways. On a phone it is
                    the same value as 100%, so this costs nothing there and
                    removes a sideways-scroll source everywhere else.
                  */}
                  <div className="min-h-screen bg-[#0A0A0A]" style={{ display: 'flex', flexDirection: 'column', width: '100%', margin: 0, padding: 0 }}>
                    {/* Fixed Navigation Header */}
                    {!isFullBleedPage(currentPage) && (
                        <NavigationHeader currentPage={currentPage} navigate={navigate} />
                      )}

                    {/* Main content */}
                    <div className="w-full" style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', width: '100%' }}>

                      {/* Header Spacer */}
                      {currentPage !== "landing" &&
                        currentPage !== "landing-page" &&
                        currentPage !== "directory" &&
                        currentPage !== "directory-landing-page" &&
                        currentPage !== "builds-landing-page" &&
                        currentPage !== "handyman-landing-page" &&
                        currentPage !== "demo-landing-page" &&
                        currentPage !== "property-management-landing-page" &&
                        currentPage !== "contractor-network-landing-page" &&
                        currentPage !== "territory-landing-page" &&
                        currentPage !== "emergency-services-landing-page" &&
                        currentPage !== "marketing-hub-landing-page" &&
                        currentPage !== "login" &&
                        currentPage !== "signup" && (
                          /*
                            Reserves the room the fixed header occupies. It was
                            a flat h-16, and the header now also carries the
                            safe-area inset — so on a notched iPhone the header
                            grew and this did not, and the first 40-odd pixels
                            of every page sat underneath it. The two expressions
                            have to stay in step.
                          */
                          <div
                            className="w-full"
                            style={{ height: 'var(--app-header-h)' }}
                          />
                        )}
                      {/* Wrap page rendering in additional Suspense to handle lazy loading during navigation */}
                      <Suspense fallback={<LoadingFallback />}>
                        {isFullBleedPage(deferredPage) ? (
                          // Marketing / auth pages render edge-to-edge.
                          <div className="w-full flex justify-center">
                            <PortalAccessGuard page={deferredPage}>{renderPage()}</PortalAccessGuard>
                          </div>
                        ) : (
                          // Standard app pages share ONE responsive content width so
                          // every tab looks uniform on phone, tablet, laptop & desktop.
                          <div className="w-full flex justify-center">
                            <div className="w-full max-w-[1440px] px-3 sm:px-5 lg:px-8">
                              <PortalAccessGuard page={deferredPage}>{renderPage()}</PortalAccessGuard>
                            </div>
                          </div>
                        )}
                      </Suspense>

                      {/* Return to Landing Page Footer */}
                      {currentPage !== "landing" &&
                        currentPage !== "landing-page" &&
                        currentPage !== "directory" &&
                        currentPage !== "directory-landing-page" && (
                          <div className="w-full flex flex-col items-center gap-4 py-12 px-4 border-t border-[#2A2A2A] bg-[#0A0A0A] mt-12">
                            <button
                              onClick={() => navigate("directory-landing-page")}
                              className="flex items-center gap-2 px-6 py-3 bg-[#1A1A1A] hover:bg-[#2A2A2A] border border-[#2A2A2A] rounded-xl text-gray-300 hover:text-white transition-all"
                            >
                              <Home className="w-5 h-5" />
                              <span>Return to Landing Page</span>
                            </button>
                            <div className="flex items-center gap-4 text-sm text-gray-500">
                              <button
                                onClick={() => navigate("privacy-policy")}
                                className="hover:text-[#ea580c] transition-colors underline underline-offset-4"
                              >
                                Privacy Policy
                              </button>
                              <span className="text-[#2A2A2A]">|</span>
                              <button
                                onClick={() => navigate("terms-of-service")}
                                className="hover:text-[#ea580c] transition-colors underline underline-offset-4"
                              >
                                Terms of Service
                              </button>
                              <span className="text-[#2A2A2A]">|</span>
                              <button
                                onClick={() => navigate("security")}
                                className="hover:text-[#ea580c] transition-colors underline underline-offset-4"
                              >
                                Security
                              </button>
                            </div>
                          </div>
                        )}
                    </div>

                    {/* Toast Notifications */}
                    <Toaster />

                    {/* Exit-Intent Popup — global, config-driven */}
                    <ExitIntentPopup />

                    {/* Live Chat Widget — global, config-driven */}
                    <LiveChatWidget />

                    {/* Global Store Access Button — visible on every page */}
                    <StoreAccessButton />

                    {/* Theme Manager */}
                    <ThemeManager />
                  </div>
                </NavigationContext.Provider>
                  </ActiveCompanyProvider>
              </CompanyContextProvider>
            </ProtectedRoutes>
            </UserProvider>
          </AuthProvider>
        </ThemeProvider>
      </Suspense>
    </ErrorBoundary>
  );
}