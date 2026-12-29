import { CastleError, type Task, type Workspace } from "./domain";
import { nextFollowUp, type Listing } from "./onboarding";
import { activeChecks, businessDate, deadline, milestones, outstanding, stages, taskProgress, worstRisk } from "./onboarding-plan";
import { hasPage } from "./page-access";
import { workScope } from "./work-access";

// Only dates, enums, derived facts and built-in checklist text go to the model.
// Never spread the listing, a task, an issue or a risk row into this payload.
export function listingContext(listing: Listing, today: string) {
  const { plan, stage } = listing;
  const index = stages.indexOf(stage);
  const checks = activeChecks(plan);
  const remaining = checks.filter(step => !listing.checklist.includes(step.id));
  const issues = plan.issues.filter(outstanding);
  const { level, reason } = worstRisk(listing, today);
  const checkpoint = stage === "Listing Preparation" && milestones.find(m => !plan.checkpoints.includes(m.day));
  return {
    today, stage, nextStage: stages[index + 1] ?? null,
    stageDeadline: stage === "Live" ? null : deadline(plan, index, listing.approvedOn),
    targetLaunch: listing.targetDate || null, nextFollowUp: nextFollowUp(listing) || null,
    assigned: !!listing.assigneeId, launchBlocked: !!listing.blocker, returnedForCorrection: !!plan.correction,
    risk: { level, reason },
    licence: plan.licence, licenceRenewal: plan.licence === "Not required" ? null : plan.renewal || null, firstGuestCheckIn: plan.checkIn || null,
    outstandingIssues: {
      critical: issues.filter(i => i.severity === "Critical").length,
      major: issues.filter(i => i.severity === "Major").length,
      minor: issues.filter(i => i.severity === "Minor").length,
      approvedAfterLaunch: issues.filter(i => i.status === "Approved after launch").length,
      earliestEstimatedResolution: issues.map(i => i.estimated).sort()[0] ?? null,
    },
    checklist: { completed: checks.length - remaining.length, total: checks.length },
    currentStageRemaining: remaining.filter(step => step.phase === index).map(step => {
      const task = taskProgress(listing, step.id);
      return { step: step.label, status: task.status, expected: task.expected || null, followUp: task.followUp || null };
    }),
    nextCheckpoint: checkpoint ? {
      step: checkpoint.label, due: businessDate(listing.prepStarted || businessDate(plan.start, 1), checkpoint.day - 1),
    } : null,
  };
}

// Titles are the only user-authored workspace text included. Omit obvious
// contact details, links and secrets even if someone puts them in a title.
function safeTitle(value: string) {
  if (/@|:\/\/|www\.|\bsk-[\w-]{12,}|(?:\d[\s().+-]*){8}|\b(password|token|secret|api[ _-]?key)\s*[:=]/i.test(value)) {
    return "[title withheld]";
  }
  return value.replace(/\s+/g, " ").slice(0, 100);
}

const completedDay = new Intl.DateTimeFormat("en-CA", {
  timeZone: "America/Toronto", year: "numeric", month: "2-digit", day: "2-digit",
});

function summarize(tasks: Task[], today: string) {
  const since = new Date(today + "T00:00:00Z");
  since.setUTCDate(since.getUTCDate() - 6);
  const start = since.toISOString().slice(0, 10);
  const open = tasks.filter(task => task.status !== "Done");
  return {
    total: tasks.length, open: open.length, overdue: open.filter(task => task.dueDate < today).length,
    dueToday: open.filter(task => task.dueDate === today).length,
    inProgress: open.filter(task => task.status === "In Progress").length,
    blocked: open.filter(task => task.status === "Blocked").length,
    inReview: open.filter(task => task.status === "In Review").length,
    completedLastSevenDays: tasks.filter(task => {
      if (task.status !== "Done" || !task.completedAt) return false;
      const date = completedDay.format(new Date(task.completedAt));
      return date >= start && date <= today;
    }).length,
  };
}

// Start with the authenticated viewer's scoped snapshot. A task can carry
// a reference to a project that the viewer cannot open on the Projects page.
export function workspaceContext(workspace: Workspace, today: string) {
  const viewer = workspace.employees.find(p => p.id === workspace.viewerId);
  if (!viewer || !hasPage(viewer, "assistant")) throw new CastleError("Assistant access required.", "FORBIDDEN", 403);
  const scope = workScope(viewer, workspace.projects, workspace.tasks);
  const tasks = workspace.tasks.filter(task => scope.taskRows.has(task.id));
  const projects = workspace.projects.filter(p => scope.projectRows.has(p.id));
  const names = new Map(projects.map(p => [p.id, safeTitle(p.name)]));
  return {
    today,
    tasks: hasPage(viewer, "work") ? {
      visible: summarize(tasks, today),
      assignedToMe: summarize(tasks.filter(task => task.assigneeId === viewer.id), today),
      earliestOpenTasks: tasks.filter(task => task.status !== "Done")
        .sort((a, b) => a.dueDate.localeCompare(b.dueDate)).slice(0, 20).map(task => ({
          title: safeTitle(task.title), due: task.dueDate, status: task.status, priority: task.priority,
          assignedToMe: task.assigneeId === viewer.id,
          project: task.projectId ? names.get(task.projectId) : null,
        })),
    } : null,
    projects: hasPage(viewer, "projects") ? {
      total: projects.length,
      earliestTargets: projects.sort((a, b) => a.targetDate.localeCompare(b.targetDate)).slice(0, 8).map(project => ({
        name: names.get(project.id), target: project.targetDate, status: project.status, ownedByMe: project.ownerId === viewer.id,
      })),
    } : null,
  };
}
