import assert from "node:assert/strict";
import test from "node:test";
import { listingContext, workspaceContext } from "../src/lib/ai-context";
import { emptyListing, type Listing } from "../src/lib/onboarding";
import { blankTask, defaultPlan } from "../src/lib/onboarding-plan";
import { createSeed } from "../src/lib/seed";
import { scopedWorkspace } from "../src/lib/workspace";

const today = "2030-04-01";
const seed = () => createSeed(new Date(today + "T12:00:00Z"));

function listing(): Listing {
  return {
    ...emptyListing("private-specialist"), id: "private-listing", version: 1, archived: false,
    createdAt: "2030-04-01T12:00:00Z", updatedAt: "2030-04-01T12:00:00Z",
    name: "private-property", address: "private-address", contactName: "private-owner",
    contactEmail: "private-owner@example.org", contactPhone: "private-phone", notes: "private-note",
    listingUrl: "https://example.org/private-url", nextStep: "private-next", blocker: "private-blocker",
    targetDate: "2030-04-18", checklist: ["agreement"],
    plan: {
      ...defaultPlan(today), licence: "Not required", reviewerId: "private-reviewer",
      tasks: { sales: { ...blankTask, status: "Waiting for Owner", ownerId: "private-assignee",
        expected: "2030-04-03", followUp: "2030-04-02", note: "private-text", reason: "private-reason" } },
      issues: [{ id: "private-issue", ownerId: "private-issue-owner", severity: "Critical", significant: true,
        status: "Open", assistance: "Yes", estimated: "2030-04-04", cause: "private-cause",
        actions: "private-actions", next: "private-resolution" }],
    },
  };
}

test("automatic analysis uses only listing facts, built-in steps and derived risk", () => {
  const context = listingContext(listing(), today);
  assert.doesNotMatch(JSON.stringify(context), /private|example\.org/);
  assert.equal(context.stageDeadline, today);
  assert.equal(context.nextStage, "Listing Preparation");
  assert.equal(context.launchBlocked, true);
  assert.equal(context.risk.level, "Escalation");
  assert.equal(context.outstandingIssues.critical, 1);
  assert.equal(context.nextFollowUp, "2030-04-02");
  assert.deepEqual(context.checklist, { completed: 1, total: 34 });
  assert.equal(context.currentStageRemaining.length, 5);
  assert.match(context.currentStageRemaining[0].step, /^Meet Sales/);
  assert.equal(context.currentStageRemaining[0].status, "Waiting for Owner");
});

test("preparation checkpoints use the recorded start and a live listing has no more stages", () => {
  const item = listing();
  item.plan.checkpoints = [1];
  item.prepStarted = "2030-04-05";
  const prep = listingContext({ ...item, stage: "Listing Preparation" }, today);
  assert.equal(prep.nextCheckpoint?.due, "2030-04-08");
  const live = listingContext({ ...item, stage: "Live" }, today);
  assert.equal(live.nextStage, null);
  assert.equal(live.stageDeadline, null);
  assert.deepEqual(live.currentStageRemaining, []);
});

test("assistant respects both task scope and project access, including reference-only projects", () => {
  const state = seed();
  const viewer = state.employees[2];
  viewer.pageAccess = { projects: false };
  const workspace = scopedWorkspace(state, viewer.id);
  assert.ok(workspace.projects.length);
  const context = workspaceContext(workspace, today);
  assert.equal(context.projects, null);
  assert.equal(context.tasks?.visible.total, 3);
  assert.equal(context.tasks?.assignedToMe.total, 1);
  assert.equal(context.tasks?.earliestOpenTasks[0].title, "Statement Task");
  assert.doesNotMatch(JSON.stringify(context), /Data Operations|Listing Onboarding/);
  viewer.pageAccess = { work: false };
  assert.equal(workspaceContext(scopedWorkspace(state, viewer.id), today).tasks, null);
  viewer.pageAccess = { assistant: false };
  assert.throws(() => workspaceContext(scopedWorkspace(state, viewer.id), today), { code: "FORBIDDEN" });
});

test("only bounded visible titles and aggregate counts reach the assistant", () => {
  const state = seed();
  const task = state.tasks[0];
  state.tasks = Array.from({ length: 30 }, (_, i) => ({ ...task, id: "private-task-" + i, title: "Routine task " + i,
    description: "private-description", dueDate: "2030-04-10" }));
  state.tasks[29].title = "Ask private-contact@example.org";
  state.tasks[29].dueDate = "2030-03-31";
  state.tasks[28].title = "private-archived";
  state.tasks[28].archived = true;
  state.tasks[27].status = "Done";
  state.tasks[27].completedAt = "2030-04-02T01:00:00Z"; // Still April 1 in Toronto.
  state.projects[0].name = "https://private.example.org";
  state.projects[1].name = "token=private";
  const context = workspaceContext(scopedWorkspace(state, state.viewerId), today);
  assert.equal(context.tasks?.visible.open, 28);
  assert.equal(context.tasks?.visible.completedLastSevenDays, 1);
  assert.equal(context.tasks?.visible.overdue, 1);
  assert.equal(context.tasks?.assignedToMe.open, 0);
  assert.equal(context.tasks?.earliestOpenTasks.length, 20);
  assert.equal(context.tasks?.earliestOpenTasks[0].title, "[title withheld]");
  assert.doesNotMatch(JSON.stringify(context), /private|@|Arfey|Joey|\.example|ownerId|projectId|assigneeId/);
});
