/**
 * People & Access — one place to invite anybody, and to set what they reach.
 *
 * WHY THIS EXISTS WHEN ALL THREE PANELS INSIDE IT ALREADY DID
 *
 * Eric, 2026-12-06: *"move everything for inviting all people
 * empolyees,sub.adver,customer everyone here to be in one spot easy to fine."*
 *
 * Nothing in here is new, and that is the point. Inviting any of the ten
 * audiences has been possible the whole time — `CreatePortalPanel` has carried
 * customer, landlord, property manager, condo manager, vendor, subcontractor,
 * employee, advertiser, investor and territory owner on a single dropdown, and
 * production holds eleven live invite tokens to prove people have used it.
 *
 * What was wrong was WHERE the three jobs sat:
 *
 *     invite anyone     portals admin view, under a tab called "Create Portal",
 *                       which does not read as "invite a person"
 *     see what was sent  that same view, and again on the dashboard
 *     set what they reach  the dashboard's own tab, somewhere else entirely
 *
 * Four tabs across two screens, so "where do I invite a subcontractor" had no
 * findable answer. This composes the three panels that already work.
 *
 * IT ADDS NO BEHAVIOUR, DELIBERATELY
 *
 * This file issues no request, holds no form state and writes nothing. Each tab
 * renders the panel that owns that job, which keeps the two things that must
 * stay single: one invite path — `POST /owner-provisioning/invites`, which all
 * four existing surfaces already share, so none of them can disagree — and one
 * place authority is written, `POST /team/members/role`, the field roughly
 * thirty route guards read.
 *
 * WHAT IT IS NOT, AND WHY THAT IS WORTH SAYING OUT LOUD
 *
 * It is not a fourth role screen. Two have been built here already: a
 * 1350-line `RoleManagementSystem` headed "FULLY FUNCTIONAL", seeded with
 * twenty invented people, which made no network call of any kind; and a
 * `UserManagementHub` whose Add button had no handler. Both were dropped for
 * `TeamAccessPanel` because a screen that looks like it works is worse than an
 * empty one — somebody spends an afternoon in it and changes nothing. So if a
 * tab here ever needs to DO something, it goes in the panel that owns it, not
 * in this file.
 *
 * Tenants are absent on purpose. A tenant is invited by their landlord, from
 * the landlord's own portal, because invitation authority follows the
 * real-world relationship. "Everyone" here means everyone we deal with
 * directly.
 */
import { useState } from 'react';
import { UserPlus, Send, Key, Gift } from 'lucide-react';
import CreatePortalPanel from '../portals/CreatePortalPanel';
import SentInvitesPanel from '../portals/SentInvitesPanel';
import TeamAccessPanel from './TeamAccessPanel';
import AddOnGrantsPanel from './AddOnGrantsPanel';

type Section = 'invite' | 'sent' | 'team' | 'extras';

const SECTIONS: { id: Section; label: string; icon: typeof UserPlus; blurb: string }[] = [
  { id: 'invite', label: 'Invite someone', icon: UserPlus, blurb: 'Any of the ten portals. They finish their own profile at first sign-in.' },
  { id: 'sent', label: 'Sent invites', icon: Send, blurb: 'What went out, who has not accepted yet, and resending.' },
  { id: 'team', label: 'Team & roles', icon: Key, blurb: 'The real roster. The role is the access.' },
  /*
   * The per-person half of "what features do they get". The plan is the rule;
   * this is the exception an administrator can make at any moment, and it never
   * touches what anybody pays.
   */
  { id: 'extras', label: 'Granted extras', icon: Gift, blurb: 'Give one account something its plan does not include, without billing them for it.' },
];

export default function PeopleAndAccessPanel() {
  /**
   * Opens on Invite rather than on the roster, because the invite form is the
   * half that could not be found. The tab that leads here is named for what
   * this does, so landing on an invite form is not a surprise.
   */
  const [section, setSection] = useState<Section>('invite');
  const current = SECTIONS.find(s => s.id === section) ?? SECTIONS[0];

  return (
    <div className="space-y-6">
      <div>
        <h2 className="mb-2 text-2xl font-bold text-white">People &amp; Access</h2>
        <p className="text-gray-400">
          Invite anyone onto the platform, see what has been sent, and set what they can reach — in one place.
        </p>
      </div>

      <div className="flex flex-wrap gap-2" role="tablist" aria-label="People and access sections">
        {SECTIONS.map(s => {
          const Icon = s.icon;
          const active = s.id === section;
          return (
            <button
              key={s.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => setSection(s.id)}
              className={`flex items-center gap-2 rounded-lg border px-4 py-2.5 text-sm font-semibold transition ${
                active
                  ? 'border-red-500 bg-red-600/15 text-white'
                  : 'border-[#2A2A2A] bg-[#1A1A1A] text-gray-400 hover:border-[#3A3A3A] hover:text-white'
              }`}
            >
              <Icon className="h-4 w-4" />
              {s.label}
            </button>
          );
        })}
      </div>

      <p className="text-sm text-gray-500">{current.blurb}</p>

      {section === 'invite' && <CreatePortalPanel />}
      {section === 'sent' && <SentInvitesPanel />}
      {section === 'team' && <TeamAccessPanel />}
      {section === 'extras' && <AddOnGrantsPanel />}
    </div>
  );
}
