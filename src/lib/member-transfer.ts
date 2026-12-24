import { CastleError, type Activity, type Employee, type Task, type Workspace } from "./domain";
import type { Listing, ListingEvent, TeamMember } from "./onboarding";
import { canAccessOnboarding, isActiveMember } from "./teams";

function outstanding(state: Workspace, from: Employee) {
  const active = new Map(state.projects.filter(p => !p.archived).map(p => [p.id, p]));
  const projects = [...active.values()].filter(p => p.ownerId === from.id && p.status !== "Done");
  const tasks = state.tasks.filter(t => !t.archived && t.status !== "Done" &&
    (t.projectId === null || active.has(t.projectId)) &&
    (t.assigneeId === from.id || (t.projectId === null && t.standaloneOwnerId === from.id)));
  return { active, tasks, projects };
}

export function transferSummary(state: Workspace, from: Employee) {
  const { tasks, projects } = outstanding(state, from);
  return { tasks: tasks.length, projects: projects.length };
}

function validateTransfer(from: Employee, to: Employee, actor: Employee) {
  if (actor.role !== "Administrator" || !isActiveMember(actor)) {
    throw new CastleError("Only an active administrator can transfer work.", "FORBIDDEN", 403);
  }
  if (from.id === to.id || !isActiveMember(to)) {
    throw new CastleError("Choose another active member to receive this work.", "INVALID_ASSIGNEE");
  }
}

// Called only if there are open listings. A regular task transfer does not require CRM access.
export function listingTransferText(from: Employee, to: Employee, actor: Employee) {
  validateTransfer(from, to, actor);
  if (!canAccessOnboarding(to)) {
    throw new CastleError("Choose an onboarding team member or administrator to receive open listings.", "INVALID_ASSIGNEE");
  }
  return `Transferred listing from ${from.name} to ${to.name}.`;
}

// Archived assignments remain historical until a restore brings work back into the queue.
export function checkRestoredListing(listing: Listing, event: ListingEvent, people: TeamMember[]) {
  if (listing.archived || listing.stage === "Live" || !listing.assigneeId ||
      people.some(person => person.id === listing.assigneeId)) return;
  listing.assigneeId = "";
  event.text = "Restored the listing and cleared an unavailable assignee.";
}

// A handoff only changes the main assignee. A former member can still own
// individual steps and issues, including on another specialist's listing.
export function detachListingMember(listing: Listing, employeeId: string, adminId: string, now: string) {
  let changed = false;
  const replace = (id: string, fallback = "") => {
    if (id !== employeeId) return id;
    changed = true;
    return fallback;
  };
  listing.assigneeId = replace(listing.assigneeId);
  const plan = listing.plan;
  if (plan) { // Older stored listings predate plans.
    plan.listingOwnerId = replace(plan.listingOwnerId);
    plan.reviewerId = replace(plan.reviewerId);
    for (const task of Object.values(plan.tasks)) task.ownerId = replace(task.ownerId);
    // Issues require an owner, even after resolution.
    for (const issue of plan.issues) issue.ownerId = replace(issue.ownerId, adminId);
  }
  if (changed) {
    listing.version++;
    listing.updatedAt = now;
  }
  return changed;
}

/** Mutate only the caller's private copy. Retain past memberships, submissions and authorship. */
export function transferWork(state: Workspace, from: Employee, to: Employee, actor: Employee, now: string) {
  validateTransfer(from, to, actor);
  const { active, tasks, projects } = outstanding(state, from);
  const record = (text: string, projectId?: string, task?: Task) => {
    const entry: Activity = { id: crypto.randomUUID(), actorId: actor.id, text, projectId, taskId: task?.id, createdAt: now };
    state.activity.unshift(entry);
    if (task) task.activity = [entry, ...task.activity];
  };
  const notify = (recipient: Employee, title: string, body: string, projectId?: string, task?: Task, review = false) => {
    state.notifications.unshift({
      id: crypto.randomUUID(), recipientId: recipient.id, title, body, projectId, taskId: task?.id,
      kind: review ? "Review request" : "Assignment", createdAt: now, read: false,
    });
  };
  for (const project of projects) {
    project.ownerId = to.id;
    if (!project.memberIds.includes(to.id)) project.memberIds = [...project.memberIds, to.id];
    project.updatedAt = now;
    record(`Transferred ownership of “${project.name}” from ${from.name} to ${to.name}.`, project.id);
    notify(to, "You own a project", project.name, project.id);
  }
  for (const task of tasks) {
    const projectId = task.projectId ?? undefined;
    const assigned = task.assigneeId === from.id;
    const oversight = task.projectId === null && task.standaloneOwnerId === from.id;
    const owner = to.role === "Employee" ? actor : to;
    const changes = [];
    if (assigned) {
      task.assigneeId = to.id;
      const project = projectId && active.get(projectId);
      if (project && !project.memberIds.includes(to.id)) {
        project.memberIds = [...project.memberIds, to.id];
        project.updatedAt = now;
      }
      changes.push(`Reassigned “${task.title}” from ${from.name} to ${to.name}.`);
      notify(to, "You have a new assignment", task.title, projectId, task);
    }
    if (oversight) {
      task.standaloneOwnerId = owner.id;
      changes.push(`Transferred oversight of “${task.title}” from ${from.name} to ${owner.name}.`);
      if (!assigned || owner.id !== to.id) {
        const review = task.status === "In Review";
        notify(owner, review ? "Work is ready for review" : "You oversee a task", task.title, undefined, task, review);
      }
    }
    task.updatedAt = now;
    record(changes.join(" "), projectId, task);
  }
  return { tasks: tasks.length, projects: projects.length };
}
