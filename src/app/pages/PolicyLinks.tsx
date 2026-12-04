/**
 * The page behind the "Policy & Security Links" card on the dashboard.
 *
 * A thin wrapper: the panel holds everything, and this gives it a route so
 * the command centre can reach it. The command centre is a launcher — it drops
 * any category with no modules — so a thing that lives only as a tab on the
 * classic layout is a thing nobody sees. That was the first attempt at this,
 * and it is the same failure CLAUDE.md §12 describes.
 */
import PolicyLinksPanel from '../components/PolicyLinksPanel';
import { BackToDashboard } from '../components/BackToDashboard';

export default function PolicyLinks() {
  return (
    <div className="min-h-screen w-full bg-[#0A0A0A] text-white">
      <div className="mx-auto max-w-4xl px-6 py-6">
        <BackToDashboard />
        <div className="mt-4">
          <PolicyLinksPanel />
        </div>
      </div>
    </div>
  );
}
