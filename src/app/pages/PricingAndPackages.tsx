/**
 * Pricing and packages — the one place both halves of the job live.
 *
 * Eric, 2026-12-01: *"why did the portal plans move everything should be out
 * of the cohort tab????"* and *"we need to plan how we can clean this up and
 * make a place where the pricing and package build out can be in the same
 * place"*.
 *
 * WHY THIS PAGE EXISTS RATHER THAN A TAB SOMEWHERE
 *
 * Phase 2 of `tasks/pricing-in-one-place.md` collapsed two duplicate price
 * editors into one, which was right, and then mounted the survivor inside
 * `CohortManagement` as its *Pricing* tab — which defaulted to it, so the
 * cohort screen opened on plan editing. A cohort is who gets which tier. What
 * a tier costs is not a cohort question, and filing it there is the same
 * category error as the dashboard tab the plan document opens by complaining
 * about.
 *
 * NOT `pricing` OR `plans`. Both of those routes are taken by `PricingPage`,
 * which is the public customer-facing one. This is the admin side and says so
 * in its name.
 *
 * THE SECOND PANE IS DELIBERATELY EMPTY FOR NOW. Step 2 of Phase 4 brings
 * `MaintenancePlanCreator` and `MaintenancePlanEditor` here, and step 3 the
 * `maintenance-config` catalogue they price from. Shipping the move on its own
 * answers the complaint without holding it behind the rest, and an announced
 * empty pane is honest about where the other half still is.
 *
 * STYLING: Tailwind on a `#0A0A0A` ground, matching `PricingOverview`'s own
 * note — it was written for this chrome and is moved here unchanged.
 */

import { useState } from 'react';
import PricingOverview from '../components/PricingOverview';
import { ArrowLeft, DollarSign, Package } from 'lucide-react';

interface PricingAndPackagesProps {
  onNavigate?: (path: string) => void;
}

type Pane = 'prices' | 'packages';

export default function PricingAndPackages({ onNavigate }: PricingAndPackagesProps) {
  const [pane, setPane] = useState<Pane>('prices');

  const handleBack = () => {
    if (onNavigate) onNavigate('unified-dashboard');
    else window.location.href = '/unified-dashboard';
  };

  const tab = (id: Pane, label: string, Icon: typeof DollarSign) => (
    <button
      onClick={() => setPane(id)}
      className={`px-4 py-2 rounded-lg font-medium transition-all flex items-center gap-2 ${
        pane === id
          ? 'bg-[#ea580c] text-white shadow-lg shadow-[#ea580c]/20'
          : 'text-zinc-400 hover:text-white hover:bg-zinc-800'
      }`}
    >
      <Icon className="w-4 h-4" />
      {label}
    </button>
  );

  return (
    <div className="min-h-screen bg-[#0A0A0A]">
      <div className="sticky top-0 z-40 bg-[#0A0A0A]/95 backdrop-blur-sm border-b border-zinc-800">
        <div className="px-6 py-4 space-y-4">
          <button
            onClick={handleBack}
            className="flex items-center gap-2 px-4 py-2 rounded-lg bg-zinc-900 hover:bg-zinc-800 text-white transition-all group"
          >
            <ArrowLeft className="w-4 h-4 transition-transform group-hover:-translate-x-1" />
            <span className="font-medium">Back to Command Center</span>
          </button>

          <div className="flex items-center gap-4">
            <div className="flex-1">
              <h1 className="text-2xl font-bold text-white mb-2">Pricing &amp; Packages</h1>
              <p className="text-zinc-400 text-sm">
                Every price in one list, and the packages they are built from
              </p>
            </div>

            <div className="flex gap-2 bg-zinc-900 p-1 rounded-lg">
              {tab('prices', 'Catalogue & prices', DollarSign)}
              {tab('packages', 'Packages', Package)}
            </div>
          </div>
        </div>
      </div>

      <div className="relative">
        {pane === 'prices' ? (
          <PricingOverview />
        ) : (
          <div className="px-6 py-16 text-center">
            <Package className="w-10 h-10 text-zinc-600 mx-auto mb-4" />
            <h2 className="text-lg font-semibold text-white mb-2">Package building moves here next</h2>
            <p className="text-zinc-400 text-sm max-w-xl mx-auto">
              Maintenance packages are still built from the Command Center and edited inside the
              subscription plans screen, and the service catalogue they are priced from is a
              separate editor again. Step 2 of Phase 4 in{' '}
              <span className="text-zinc-300">tasks/pricing-in-one-place.md</span> brings all three
              here, beside the prices.
            </p>
          </div>
        )}
      </div>
    </div>
  );
}
