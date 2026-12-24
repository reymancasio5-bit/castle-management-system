import type { Notification } from "./domain";
import type { Listing, TeamMember } from "./onboarding";
import { businessDate, lead, milestones, phaseOwner, phases, risks } from "./onboarding-plan";

// Group related tasks into one reminder per stage, recipient and trigger.
export function listingAlerts(listings: Listing[], people: TeamMember[], viewerId: string, today: string): Notification[] {
  const alerts = new Map<string, Notification>();
  if (!people.some(p => p.id === viewerId)) return [];
  const escalationLead = lead(people)?.id;
  for (const listing of listings) {
    if (listing.archived) continue;
    const { plan, assigneeId, id: listingId } = listing;
    function add(key: string, date: string, title: string, message: string) {
      const id = ["ob", listingId, key, date].join(":");
      alerts.set(id, { id, listingId, recipientId: viewerId, title, kind: "Reminder", read: false,
        body: listing.name + " · " + message, createdAt: date <= today ? date + "T12:00:00.000Z" : listing.updatedAt });
    }
    if (listing.stage === "Listing Preparation" && assigneeId === viewerId) {
      for (const m of milestones) {
        const day = businessDate(listing.prepStarted || businessDate(plan.start, 1), m.day - 1);
        if (day <= today && !plan.checkpoints.includes(m.day)) add("prep" + m.day, day, "Preparation · Day " + m.day, m.label);
      }
    }
    if (viewerId === escalationLead && plan.extension) add("extension", listing.updatedAt.slice(0,10), "Deadline extension requested", "Review the preparation deadline.");
    if (plan.correction && viewerId === phaseOwner(listing, 3, people)) add("correction", listing.updatedAt.slice(0,10), "Verification returned", "Correct the listing and resubmit.");
    for (const risk of risks(listing, today)) {
      if (risk.level === "Green") continue;
      const owner = people.find(p => p.id === risk.ownerId)?.id ?? phaseOwner(listing, risk.phase, people);
      if (viewerId !== owner && !(risk.level !== "Yellow" && viewerId === escalationLead)) continue;
      const key = risk.phase + "-" + risk.level + "-" + risk.reason.replaceAll(" ", "").slice(0, 24);
      add(key, risk.date, risk.level + " · " + phases[risk.phase], risk.reason);
    }
  }
  return [...alerts.values()];
}
