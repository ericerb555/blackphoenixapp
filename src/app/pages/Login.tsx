/**
 * Login Page
 * 
 * Universal login page for all user types
 */

import { useState, useEffect, useRef } from 'react';
import { motion } from 'motion/react';
import { Mail, Lock, Eye, EyeOff, ArrowRight, Shield } from 'lucide-react';
import { toast } from 'sonner';
import { useAuth } from '../contexts/AuthContext';
import { autoSyncBranding } from '../utils/autoSyncBranding';
import { supabase } from '../lib/supabase';
import { signInMessage } from '../lib/signInMessage';
import SignUpOptionsModal from '../components/SignUpOptionsModal';
import phoenixLogo from '../../imports/BPB_phoenix_full_color_logo.png';
import { consumeReturnTo } from '../lib/returnTo';
import { API_BASE_URL } from '../lib/apiConfig';
import { ADMIN_HOME } from '../lib/adminAccess';

interface LoginProps {
  onNavigate: (page: string) => void;
}

export default function Login({ onNavigate }: LoginProps) {
  const { signIn } = useAuth();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [rememberMe, setRememberMe] = useState(true); // Default to true
  // Default to the bundled Black Phoenix logo so it is ALWAYS present on the
  // sign-in page, even on a fresh device or cleared cache. Custom branding (if
  // configured) overrides it below.
  const [companyLogo, setCompanyLogo] = useState<string>(phoenixLogo);
  const [showSignUpModal, setShowSignUpModal] = useState(false);
  const navigationStarted = useRef(false);

  // Load remembered email on mount
  useEffect(() => {
    const remembered = localStorage.getItem('rememberMe') === 'true';
    const lastEmail = localStorage.getItem('lastEmail');

    setRememberMe(remembered);
    if (remembered && lastEmail) {
      setEmail(lastEmail);
    }
  }, []);

  // Load company logo from branding
  useEffect(() => {
    const loadLogo = async () => {
      try {
        // FIRST: Load from localStorage IMMEDIATELY (instant display)
        const brandingProfile = localStorage.getItem('company_branding_profile');
        if (brandingProfile && brandingProfile !== 'undefined' && brandingProfile !== 'null') {
          const profile = JSON.parse(brandingProfile);

          if (profile.logo_url && profile.logo_url !== 'null' && profile.logo_url !== 'undefined') {
            setCompanyLogo(profile.logo_url);
            console.log('✅ [Login] Logo loaded from cache (' + (profile.logo_url.length / 1024).toFixed(1) + 'KB)');
          }
        }

        // THEN: Sync from database in background (update if changed)
        // Note: autoSyncBranding runs automatically on page load, so we don't need to call it here

      } catch (error) {
        console.error('❌ [Login] Error loading logo:', error);
      }
    };

    loadLogo();

    // Listen for branding updates
    const handleBrandingUpdate = () => {
      console.log('🔔 [Login] Received brandingUpdated event - reloading logo');
      loadLogo();
    };
    window.addEventListener('brandingUpdated', handleBrandingUpdate);

    return () => {
      window.removeEventListener('brandingUpdated', handleBrandingUpdate);
    };
  }, []);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isLoading) return;
    setIsLoading(true);

    const OWNER_EMAIL = 'ericerb555@proton.me';
    const isOwnerEmail = email.toLowerCase() === OWNER_EMAIL.toLowerCase();

    try {
      // A real sign-in always exits any legacy demo/role-preview state. Those
      // tools must never influence the authenticated account's portal routing.
      localStorage.removeItem('demo_mode');
      localStorage.removeItem('demo_role_profile');
      sessionStorage.removeItem('role_switching');

      // Persist remember-me before any async work
      if (rememberMe) {
        localStorage.setItem('rememberMe', 'true');
        localStorage.setItem('lastEmail', email);
      } else {
        localStorage.removeItem('rememberMe');
        localStorage.removeItem('lastEmail');
      }

      const { error } = await signIn(email, password);

      if (error) {
        /*
         * One wording for both sign-in screens, in signInMessage.ts.
         *
         * What stood here said "Incorrect email or password" to somebody who
         * had never had a password — which is how Josh spent days guessing at
         * one that did not exist. It also said "Please confirm your email" to
         * an unconfirmed account without saying how, when the reset link is
         * the thing that confirms it.
         */
        toast.error(signInMessage(error));
        setIsLoading(false);
        return;
      }

      // ── signIn succeeded — Supabase session is live ───────────────────────
      // Update user profile in localStorage (sync, no network calls needed here)
      const userProfiles = JSON.parse(localStorage.getItem('userProfiles') || '{}');
      const userName = email.split('@')[0].replace(/[._-]/g, ' ').replace(/\b\w/g, (c: string) => c.toUpperCase());

      let profile = userProfiles[email.toLowerCase()] || {
        email,
        fullName: userName,
        createdAt: new Date().toISOString(),
        status: 'active',
      };

      // Ensure fullName is meaningful
      if (!profile.fullName || profile.fullName === 'User') profile.fullName = userName;

      // Never infer elevated access from browser storage. A user signing in on a
      // new phone has an empty local profile, and their actual portal role is loaded
      // from the authenticated server identity below.
      if (isOwnerEmail) {
        profile.accountType = 'owner';
        profile.phone = profile.phone || '6177100058';
      } else {
        const locallyElevated = ['owner', 'admin', 'master_admin', 'management'].includes(String(profile.accountType || '').toLowerCase());
        if (!profile.accountType || locallyElevated) profile.accountType = 'customer';
      }

      userProfiles[email.toLowerCase()] = profile;
      localStorage.setItem('userProfiles', JSON.stringify(userProfiles));
      localStorage.setItem(`currentUserProfile_${email.toLowerCase()}`, JSON.stringify(profile));
      // Also set the shared key that ProtectedRoutes reads
      localStorage.setItem('currentUserProfile', JSON.stringify(profile));

      // Write current_user for UserContext/RoleSwitcher so it has the real role immediately
      const roleMap: Record<string, string> = {
        owner: 'PLATFORM_OWNER',
        admin: 'ADMIN',
        master_admin: 'PLATFORM_OWNER',
        management: 'ADMIN',
        customer: 'CUSTOMER',
        vendor: 'VENDOR',
        subcontractor: 'SUBCONTRACTOR',
        employee: 'EMPLOYEE',
        investor: 'INVESTOR',
        advertiser: 'ADVERTISER',
        property_manager: 'PROPERTY_MANAGER',
      };
      const existingCurrentUser = JSON.parse(localStorage.getItem('current_user') || '{}');
      localStorage.setItem('current_user', JSON.stringify({
        ...existingCurrentUser,
        email,
        name: userName,
        role: roleMap[profile.accountType] || 'CUSTOMER',
        tenant_id: profile.accountType === 'owner' || profile.accountType === 'master_admin' ? null : 'tenant-001',
        status: 'active',
      }));

      // Sync branding in background — don't await, don't block navigation
      autoSyncBranding().catch(() => {});

      toast.success(isOwnerEmail ? 'Welcome back, Platform Owner!' : 'Login successful!');

      // The identity/onboarding lookups are optional enrichment after Supabase has
      // authenticated the user. Run them in parallel and bound them so an Edge Function
      // timeout cannot leave a mobile sign-in spinner or race the route transition.
      const { data: { session } } = await supabase.auth.getSession();
      // Prefer the authenticated Supabase claims over any old browser profile.
      // This keeps Platform Owner access intact even if the Edge Function is
      // briefly unavailable while the user signs in.
      const claimedRole = String(session?.user?.app_metadata?.role || session?.user?.user_metadata?.role || session?.user?.user_metadata?.accountType || '').toLowerCase().replace(/[\s-]+/g, '_');
      const claimedOwner = ['owner', 'master_admin', 'platform_owner', 'business_owner'].includes(claimedRole);
      if (claimedOwner) {
        profile.accountType = 'owner';
        userProfiles[email.toLowerCase()] = profile;
        localStorage.setItem('userProfiles', JSON.stringify(userProfiles));
        localStorage.setItem('currentUserProfile', JSON.stringify(profile));
      }
      let requiresOnboarding = false;
      if (session?.access_token) {
        const optionalJson = async (url: string) => {
          const controller = new AbortController();
          const timer = window.setTimeout(() => controller.abort(), 4000);
          try {
            const response = await fetch(url, { headers: { Authorization: `Bearer ${session.access_token}` }, signal: controller.signal });
            if (!response.ok) return null;
            return await response.json();
          } finally {
            window.clearTimeout(timer);
          }
        };
        try {
          const [identity, onboarding] = await Promise.all([
            optionalJson(`${API_BASE_URL}/make-server-3eae23a6/auth/me`),
            optionalJson(`${API_BASE_URL}/make-server-3eae23a6/intake/my-onboarding`),
          ]);
          if (identity?.user?.role && !isOwnerEmail) {
            const verifiedRole = String(identity.user.role).toLowerCase();
            // Normalize every server-recognized platform owner role so the
            // post-login route cannot be overridden by a stale browser profile.
            profile.accountType = ['owner', 'master_admin', 'platform_owner', 'business_owner'].includes(verifiedRole) ? 'owner' : verifiedRole;
            userProfiles[email.toLowerCase()] = profile;
            localStorage.setItem('userProfiles', JSON.stringify(userProfiles));
            localStorage.setItem('currentUserProfile', JSON.stringify(profile));
          }
          requiresOnboarding = Boolean(onboarding?.success && onboarding.intake?.status !== 'active' && !onboarding.ownerBypass);
        } catch {
          // A noncritical backend delay must never block a successful Supabase sign-in.
        }
      }

      const navigateOnce = (page: string) => {
        if (navigationStarted.current) return;
        navigationStarted.current = true;
        onNavigate(page);
      };

      // The Command Center is the Platform Owner's home.  Check both the
      // verified identity role and the known owner account so a new phone or an
      // empty local browser profile cannot send the owner to a customer portal.
      const platformOwnerRoles = ['owner', 'master_admin', 'platform_owner', 'business_owner'];
      const isPlatformOwner = isOwnerEmail || claimedOwner || platformOwnerRoles.includes(String(profile.accountType || '').toLowerCase());

      // Owners do not go through applicant onboarding; they always land in the
      // Command Center where they can manage every portal and workflow.
      if (requiresOnboarding && !isPlatformOwner) {
        navigateOnce('portal-onboarding');
        setIsLoading(false);
        return;
      }

      // If they were sent here from a page they actually asked for, put them
      // back on it. Checked against the real route map, so a value edited in the
      // browser can only ever name a page this application has — and it is
      // consumed, so it steers this sign-in and not the next one.
      //
      // Deliberately below the onboarding branch above: somebody who still has
      // an application to finish needs to finish it, whatever they clicked.
      // Imported here rather than at the top of the file on purpose: routes.tsx
      // imports Login, so a top-level import back into routes is a cycle, and
      // pageMap would be undefined while this module is still evaluating.
      const knownRoutes = await import('../routes')
        .then(m => Object.keys(m.pageMap))
        .catch(() => [] as string[]);
      const returnTo = consumeReturnTo(knownRoutes);
      if (returnTo) {
        navigateOnce(returnTo);
        setIsLoading(false);
        return;
      }

      // Navigate immediately — no polling, reloads, or duplicate redirects.
      /**
       * AN ADMIN IS AN EMPLOYEE WITH AN ADMIN BADGE, SO THEY LAND WHERE AN
       * EMPLOYEE LANDS.
       *
       * Eric, 2026-12-05: *"an admin should have a employee dash board and
       * then be able to access any things the are allowed to from that spot."*
       *
       * This sent them to `owners-dashboard` — the owner's control centre, all
       * twenty-one tabs of it, companies and refunds and access control
       * included, with no role check anywhere in that file. The employee
       * portal is their own work (shifts, timesheet, assigned work orders) and
       * it carries the admin alerts and a button to every section they may
       * open; `src/app/lib/adminAccess.ts` is the list behind both.
       *
       * The owner is unchanged: still the Command Center.
       */
      const adminRoles = ['admin', 'management'];
      if (isPlatformOwner) {
        navigateOnce('unified-dashboard');
      } else if (adminRoles.includes(String(profile.accountType || '').toLowerCase())) {
        navigateOnce(ADMIN_HOME);
      } else {
        const portalRoutes: Record<string, string> = {
          customer: 'customer-portal-app',
          investor: 'investor-portal',
          advertiser: 'advertiser-portal',
          vendor: 'vendor-portal',
          subcontractor: 'subcontractor-portal',
          employee: 'employee-portal',
          service_provider: 'subcontractor-portal',
          property_manager: 'property-manager-portal',
          condo_manager: 'condo-manager-portal',
          condo_association: 'condo-association-portal',
          landlord: 'landlord-portal',
          tenant: 'tenant-portal',
          territory_owner: 'territory-portal',
          territory: 'territory-portal',
        };
        navigateOnce(portalRoutes[profile.accountType] || 'customer-portal-app');
      }

      setIsLoading(false);
    } catch (err) {
      console.error('Login error:', err);
      toast.error('An unexpected error occurred. Please try again.');
      setIsLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#0A0A0A] flex items-center justify-center p-4 sm:p-8">
      <motion.div
        initial={{ opacity: 0, y: 20 }}
        animate={{ opacity: 1, y: 0 }}
        className="w-full max-w-md"
      >
        {/* Logo/Header */}
        <div className="text-center mb-8">
          <div className="flex justify-center mb-5">
            <img
              src={companyLogo || phoenixLogo}
              alt="Black Phoenix Builders"
              className="w-24 h-24 object-contain"
              onError={(e) => { (e.currentTarget as HTMLImageElement).src = phoenixLogo; }}
            />
          </div>
          <h1 className="text-3xl font-bold text-white mb-1">Welcome Back</h1>
          <p className="text-gray-400 text-sm">Sign in to your account</p>
        </div>

        {/* Login Form */}
        <div className="bg-[#1A1A1A] border border-[#2A2A2A] rounded-2xl p-6 sm:p-8">
          <form onSubmit={handleLogin} className="space-y-4">
            {/* Email */}
            <div>
              <label className="block text-sm font-medium text-gray-400 mb-1.5">Email Address</label>
              <div className="flex items-center bg-[#0A0A0A] border border-[#2A2A2A] rounded-xl focus-within:border-[#ea580c] transition">
                <div className="flex-shrink-0 flex items-center justify-center w-11 h-full py-3">
                  <Mail className="w-4 h-4 text-gray-500" />
                </div>
                <input
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="flex-1 min-w-0 pr-3 py-3 bg-transparent text-white text-sm placeholder-gray-500 focus:outline-none"
                  placeholder="you@example.com"
                  autoComplete="email"
                  required
                />
              </div>
            </div>

            {/* Password */}
            <div>
              <label className="block text-sm font-medium text-gray-400 mb-1.5">Password</label>
              <div className="flex items-center bg-[#0A0A0A] border border-[#2A2A2A] rounded-xl focus-within:border-[#ea580c] transition">
                <div className="flex-shrink-0 flex items-center justify-center w-11 h-full py-3">
                  <Lock className="w-4 h-4 text-gray-500" />
                </div>
                <input
                  type={showPassword ? 'text' : 'password'}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="flex-1 min-w-0 py-3 bg-transparent text-white text-sm placeholder-gray-500 focus:outline-none"
                  placeholder="••••••••"
                  autoComplete="current-password"
                  required
                />
                <button
                  type="button"
                  onClick={() => setShowPassword(!showPassword)}
                  className="flex-shrink-0 flex items-center justify-center w-11 h-full py-3 text-gray-500 hover:text-gray-400 transition"
                >
                  {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            {/* Remember Me & Forgot Password */}
            <div className="flex items-center justify-between text-sm">
              <label className="flex items-center gap-2 text-gray-400 cursor-pointer">
                <input
                  type="checkbox"
                  className="w-4 h-4 rounded border-[#2A2A2A] bg-[#0A0A0A] text-[#ea580c] focus:ring-[#ea580c]"
                  checked={rememberMe}
                  onChange={(e) => setRememberMe(e.target.checked)}
                />
                Remember me
              </label>
              <button type="button" onClick={() => onNavigate('forgot-password')}
                className="text-[#ea580c] hover:text-orange-400 transition text-sm">
                Forgot password?
              </button>
            </div>

            {/* Submit Button */}
            <button
              type="submit"
              disabled={isLoading}
              className="w-full flex items-center justify-center gap-2 px-6 py-3.5 bg-gradient-to-r from-[#ea580c] to-orange-700 hover:shadow-lg hover:shadow-[#ea580c]/30 rounded-xl text-white text-sm font-bold transition-all disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {isLoading ? 'Signing in…' : 'Sign In'}
              {!isLoading && <ArrowRight className="w-4 h-4" />}
            </button>
          </form>

          {/* Divider */}
          <div className="relative my-6">
            <div className="absolute inset-0 flex items-center">
              <div className="w-full border-t border-[#2A2A2A]" />
            </div>
            <div className="relative flex justify-center text-xs">
              <span className="px-3 bg-[#1A1A1A] text-gray-500">Don't have an account?</span>
            </div>
          </div>

          {/* Sign Up Link */}
          <button onClick={() => setShowSignUpModal(true)}
            className="w-full px-6 py-3.5 bg-[#0A0A0A] border border-[#2A2A2A] hover:bg-[#2A2A2A] rounded-xl text-white text-sm font-bold transition-all">
            Create Account
          </button>
        </div>

        {/* Security Badge */}
        <div className="mt-6 text-center">
          <div className="inline-flex items-center gap-2 text-xs text-gray-500">
            <Shield className="w-4 h-4" />
            <span>Secure SSL Connection</span>
          </div>
        </div>
      </motion.div>

      {/* Sign Up Options Modal */}
      <SignUpOptionsModal
        isOpen={showSignUpModal}
        onClose={() => setShowSignUpModal(false)}
      />
    </div>
  );
}