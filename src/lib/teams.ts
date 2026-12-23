import type { Employee } from "./domain";

export const ONBOARDING_TEAM = "Listing Onboarding Team";
export const UNASSIGNED_TEAM = "Unassigned";

export function canonicalTeam(value: string) {
  const team = value.trim();
  return /^(?:listing\s+)?onboarding(?:\s+team)?$/i.test(team) ? ONBOARDING_TEAM : team;
}

export function isActiveMember(person: Pick<Employee, "accessStatus">) {
  return !person.accessStatus || person.accessStatus === "active";
}

export function canAccessOnboarding(person: Pick<Employee, "role" | "team" | "accessStatus">): boolean {
  return isActiveMember(person) && (person.role === "Administrator" || canonicalTeam(person.team) === ONBOARDING_TEAM);
}

// The organization label on its own must never grant an old invitation CRM access.
export function defaultMemberTeam(teamName: string) {
  return canonicalTeam(teamName) === ONBOARDING_TEAM ? UNASSIGNED_TEAM : teamName;
}
