import type { Activity, Employee, Notification, Project, Role, Task, Workspace } from "./domain";
import { priorities, statuses } from "./domain";

const people: Array<[string, Role, string, string, string]> = [
  ["Castle Admin", "Administrator", "Workspace lead", "Operations", "#dde9fc"],
  ["Maya Chen", "Manager", "Delivery manager", "Delivery", "#ffd8c5"],
  ["Sarah Brooks", "Employee", "Operations specialist", "Operations", "#c8e8dc"],
  ["Oliver Reyes", "Employee", "Automation engineer", "Engineering", "#e2d9ff"],
  ["Amara Lewis", "Employee", "Product designer", "Design", "#ffdfbd"],
  ["Theo Martin", "Employee", "Frontend engineer", "Engineering", "#d2e8f6"],
  ["Nina Patel", "Manager", "Engineering lead", "Engineering", "#e3dbf1"],
  ["Luca Romero", "Employee", "QA engineer", "Engineering", "#d4e5df"],
  ["Imani Wells", "Employee", "Content designer", "Design", "#fad4de"],
  ["Ari Kim", "Employee", "Solutions engineer", "Delivery", "#dfe9c9"],
  ["Tess Morgan", "Employee", "Project coordinator", "Delivery", "#f4e1c5"],
  ["Evan Brooks", "Employee", "Data analyst", "Operations", "#d4e5ef"],
];

const projectSpecs = [
  { name: "Automations", description: "Real screens from the GoHighLevel workflows I build.", owner: 2, members: [1, 2, 3, 4, 8, 10], color: "#d6ebff" },
  { name: "The build plan", description: "A real automation plan, before a workflow is clicked together.", owner: 2, members: [2, 3, 5, 9, 11], color: "#ffe8cd" },
  { name: "Funnels and sites", description: "Complete funnel builds and websites. Spin the reel.", owner: 2, members: [2, 5, 6, 8, 9, 11], color: "#e6e4d9" },
  { name: "AI agents and RAG chatbots", description: "Retrieval chatbots and task agents wired to real data.", owner: 7, members: [3, 4, 7, 8, 10, 12], color: "#dce9dd" },
  { name: "Apps and extensions", description: "Desktop and mobile apps, plus the Chrome tools I ship alongside them.", owner: 7, members: [1, 5, 6, 7, 8, 12], color: "#dedff7" },
] as const;

const taskNames = [
  ["Map inbound lead handoff", "Review webhook delivery logs", "QA the renewal reminder", "Document escalation rules", "Test missed-call routing", "Audit duplicate contacts", "Publish the weekly automation digest"],
  ["Confirm supplier requirements", "Draft the automation blueprint", "Map the support ticket lifecycle", "Review delivery dependencies", "Estimate implementation effort", "Collect stakeholder feedback", "Sign off on the rollout plan"],
  ["Write the homepage hero", "Polish the mobile navigation", "Build the booking confirmation", "Check funnel event tracking", "Review the case study layouts", "Publish the campaign landing page", "Run accessibility checks"],
  ["Index the help center", "Evaluate retrieval relevance", "Review assistant handoff copy", "Prepare the support evaluation set", "Verify source attribution", "Tune the knowledge search", "Document fallback responses"],
  ["Design the extension popup", "Implement offline draft saving", "Test mobile notification settings", "Prepare app store screenshots", "Review the release checklist", "Verify keyboard navigation", "Package the desktop preview"],
];
const deliverables = [
  "Capture the current behavior and attach a short walkthrough for the delivery team.",
  "Check the latest implementation against the project brief and record any follow-up work.",
  "Test the primary path and its edge cases. Share the results with the project owner.",
  "Coordinate the next revision with the team and document the agreed acceptance criteria.",
  "Prepare a reviewable draft and include the evidence needed for a handoff.",
  "Validate the change with the project owner and update the shared delivery notes.",
  "Finish the release checks and capture a concise handover note for the team.",
];

export function createSeed(now = new Date()): Workspace {
  const time = (days: number, hours = 0) => new Date(now.getTime() + (days * 24 + hours) * 3_600_000).toISOString();
  const employees: Employee[] = people.map(([name, role, title, team, color], index) => ({
    id: `e${index + 1}`, name, role, title, team, color,
    email: name.toLowerCase().replace(" ", ".") + "@castle.example",
    initials: name.split(" ").map((part) => part[0]).join(""),
    emailNotifications: true, desktopNotifications: false,
  }));
  const projects: Project[] = projectSpecs.map((spec, index) => ({
    id: `p${index + 1}`, name: spec.name, description: spec.description,
    ownerId: `e${spec.owner}`, memberIds: spec.members.map((n) => `e${n}`),
    targetDate: time(12 + index * 7).slice(0, 10), color: spec.color,
  }));
  const tasks: Task[] = projects.flatMap((project, pi) => taskNames[pi].map((title, ti) => {
    const number = pi * 7 + ti + 1;
    const id = `t${number}`;
    const status = statuses[(ti + pi) % statuses.length];
    const createdAt = time(-18 - (number % 12));
    const updatedAt = time(-((number + 1) % 6), -((number + 2) % 16));
    const assigneeId = project.memberIds[(ti + 2) % project.memberIds.length];
    const reviewed = status === "Done" || status === "In Review";
    const description = `${deliverables[ti]} This work belongs to ${project.name}.`;
    const attachments = ti % 3 === 0 ? [{ id: `a${number}`, name: "acceptance-criteria.pdf", size: "84 KB", createdAt }] : [];
    const activity: Activity[] = [
      { id: `a${number}b`, actorId: reviewed ? project.ownerId : assigneeId, text: `Updated “${title}” to ${status}.`, createdAt: updatedAt, projectId: project.id, taskId: id },
      { id: `a${number}a`, actorId: project.ownerId, text: `Created “${title}”.`, createdAt, projectId: project.id, taskId: id },
    ];
    return {
      id, title, projectId: project.id, assigneeId, description, status, createdAt, updatedAt,
      completedAt: status === "Done" ? updatedAt : undefined,
      priority: priorities[(number + pi) % 3], effort: [3, 5, 8, 4, 6, 2, 12][ti],
      dueDate: time(status === "Done" ? -4 : (number * 3 % 17) - 6).slice(0, 10),
      subtasks: [
        { id: `s${number}a`, title: "Confirm acceptance criteria", done: status !== "To Do" },
        { id: `s${number}b`, title: "Share the final deliverable", done: reviewed },
      ],
      comments: ti % 2 === 0 ? [{
        id: `c${number}`, authorId: project.ownerId, body: "The acceptance criteria are ready. Please add a short handoff note when this is ready to review.", createdAt,
      }] : [],
      attachments, activity,
      submissions: reviewed ? [{
        id: `w${number}`, authorId: assigneeId, note: "The agreed checks are complete. The review notes are attached for sign-off.", attachment: "review-notes.pdf", createdAt: updatedAt,
      }] : [],
    };
  }));
  const activity = tasks.flatMap((t) => t.activity).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const notifications: Notification[] = tasks.flatMap((task, i) => {
    const owner = projects.find((p) => p.id === task.projectId)!.ownerId;
    const kind = (["Assignment", "Mention", "Reminder"] as const)[i % 3];
    const recipientId = task.assigneeId;
    const messages = { Assignment: "You have a new assignment", Mention: "You were mentioned in a task", Reminder: "A task is approaching its deadline" };
    const notices: Notification[] = [{
      id: `n${i}a`, kind, recipientId, title: messages[kind], body: task.title,
      read: i % 3 === 1, createdAt: task.updatedAt, taskId: task.id, projectId: task.projectId,
    }];
    if (task.status === "In Review") {
      for (const person of new Set([owner, "e1"])) notices.push({
        id: `n${i}${person}`, recipientId: person, kind: "Review request", title: "Work is ready for review",
        body: task.title, read: false, createdAt: task.updatedAt, taskId: task.id, projectId: task.projectId,
      });
    }
    return notices;
  }).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const threads = projects.map((project, i) => {
    const member = employees.find((e) => e.id === project.memberIds[2])!;
    return {
      id: `d${i + 1}`, projectId: project.id, title: ["Workflow handoff notes", "Blueprint scope and priorities", "Mobile launch checklist", "Knowledge source updates", "Desktop preview feedback"][i],
      authorId: project.ownerId, body: `@${member.name}, can you confirm which items in ${project.name} are ready for the next review?`,
      createdAt: time(-2), comments: [{ id: `r${i + 1}`, authorId: member.id, body: "I’ve updated the task notes and flagged the open questions for our next review.", createdAt: time(-1) }],
      attachments: [{ id: `da${i + 1}`, name: "review-agenda.pdf", size: "46 KB", createdAt: time(-2) }],
    };
  });
  return { viewerId: "e1", invitations: [], employees, projects, tasks, notifications, activity, threads,
    settings: { displayName: employees[0].name, email: employees[0].email, organization: "Castle", teamName: "Delivery", emailNotifications: true, desktopNotifications: false } };
}
