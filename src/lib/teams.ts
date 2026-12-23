import type { Employee } from "./domain";

export const ONBOARDING_TEAM = "Listing Onboarding Team";
export const UNASSIGNED_TEAM = "Unassigned";

export function canonicalTeam(value: string) {
  const team = value.trim();
  return /^(?:listing\s+)?onboarding(?:\s+team)?$/i.test(team) ? ONBOARDING_TEAM : team;
}

// Keep the stored team key compatible with existing invitations and employee records.
export function teamLabel(team: string) {
  return canonicalTeam(team) === ONBOARDING_TEAM ? "Onboarding Team" : team;
}

export function isActiveMember(person: Pick<Employee, "accessStatus">) {
  return !person.accessStatus || person.accessStatus === "active";
}

export function canAccessOnboarding(person: Pick<Employee, "role" | "team" | "accessStatus" | "pageAccess">): boolean {
  return isActiveMember(person) && (person.role === "Administrator" ||
    (person.pageAccess?.onboarding ?? (canonicalTeam(person.team) === ONBOARDING_TEAM)));
}

// The organization label on its own must never grant an old invitation CRM access.
export function defaultMemberTeam(teamName: string) {
  return canonicalTeam(teamName) === ONBOARDING_TEAM ? UNASSIGNED_TEAM : teamName;
}
