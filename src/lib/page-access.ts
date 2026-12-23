import type { Employee, Role } from "./domain";
import { canAccessOnboarding, isActiveMember } from "./teams";

// Account settings stay personal. User access and changes of role always require
// an actual administrator, so neither is a page a member can be delegated.
export const pageIds = [
  "dashboard", "work", "projects", "board", "onboarding", "team",
  "messages", "discussions", "sop", "assistant", "reports",
] as const;
export type PageId = typeof pageIds[number];
export type PageAccess = Partial<Record<PageId, boolean>>;
export const pageLabels: Record<PageId, string> = {
  dashboard: "Overview", work: "Tasks", projects: "Projects", board: "Board",
  onboarding: "Onboarding Team", team: "Team", messages: "Messages",
  discussions: "Discussions", sop: "SOP", assistant: "Assistant", reports: "Reports",
};

type Subject = Pick<Employee, "role" | "team" | "pageAccess" | "accessStatus">;

// Absent entries inherit existing role and team rules. Explicit denials survive
// changes of team or role. No override can grant sign-in to an inactive member.
export function hasPage(person: Subject, page: PageId): boolean {
  if (!isActiveMember(person)) return false;
  if (person.role === "Administrator") return true;
  if (page === "onboarding") return canAccessOnboarding(person);
  return person.pageAccess?.[page] ??
    ((page !== "team" && page !== "reports") || person.role !== "Employee");
}

export function fullPage(person: Subject, page: PageId): boolean {
  return isActiveMember(person) && (person.role === "Administrator" || person.pageAccess?.[page] === true);
}

// Only for existing role-based tools *within* an allowed page. Never persist
// this role or use it for account, invitation or workspace administration.
export function pageRole(person: Subject, page: PageId): Role {
  return fullPage(person, page) ? "Administrator" : person.role;
}
