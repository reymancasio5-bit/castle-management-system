import type { Employee, Role, Task, TaskInput, Workspace } from "@/lib/domain";
import { hasPage, pageRole } from "@/lib/page-access";
import { isActiveMember } from "@/lib/teams";
import { noProjectLabel } from "../work/work-logic";
import { dayOffset, isOverdue, nextFriday, plural, prettyDate, visibleWork } from "./metrics";

export type Proposal = { input: TaskInput; assigneeName: string; projectName: string; subtasks: string[] };
export type Answer = { text: string; taskIds?: string[]; proposal?: Proposal };

export function simulateReply(prompt: string, workspace: Workspace, employee: Employee, role: Role): Answer {
  const { tasks, projects } = visibleWork(workspace, employee, role);
  const query = prompt.trim().toLowerCase();
  if (query.includes("assign") && query.includes("supplier") && query.includes("joey") && query.includes("friday")) {
    if (!hasPage(employee, "work")) return {text:"Ask your administrator for Tasks access to create an assignment."};
    const assignee = workspace.employees.find(person => isActiveMember(person) && person.name.split(/\s+/)[0].toLowerCase() === "joey");
    if (!assignee) return {text:"I couldn’t find an employee named Joey in this workspace."};
    if (pageRole(employee, "work") === "Employee" && assignee.id !== employee.id) return {text:"Employee accounts can create assignments for themselves. Ask a manager to assign this review to Joey."};
    const project = projects.find(item => item.memberIds.includes(assignee.id) || item.ownerId === assignee.id);
    return {
      text: project ? "Review this proposed assignment before adding it to the project." : "Review this standalone assignment before sending it to Joey.",
      proposal: {
        assigneeName: assignee.name, projectName: project?.name ?? noProjectLabel,
        input: { title:"Supplier review", description:"Review the supplier’s delivery, quality and outstanding issues, then share a recommendation.", projectId:project?.id ?? null, assigneeId:assignee.id, priority:"Medium", dueDate:nextFriday(), effort:2, status:"To Do" },
        subtasks: ["Gather supplier records", "Review delivery and quality", "Share the recommendation"],
      },
    };
  }
  return workspaceReply(prompt, tasks);
}

export function workspaceReply(prompt: string, tasks: Task[]): Answer {
  const query = prompt.trim().toLowerCase();
  const overdue = tasks.filter(task => isOverdue(task)).sort((a,b) => a.dueDate.localeCompare(b.dueDate));
  if (query.includes("overdue") || query.includes("past due")) {
    return {text:overdue.length ? `${plural(overdue.length, "open assignment")} past due. The earliest deadline was ${prettyDate(overdue[0].dueDate)}.` : "All open assignments are on schedule.", taskIds:overdue.map(task => task.id)};
  }
  if (/summari[sz]e|progress|this week/.test(query)) {
    const completed = tasks.filter(task => task.completedAt && task.completedAt.slice(0,10) >= dayOffset(-6) && task.status === "Done");
    const ongoing = tasks.filter(task => task.status === "In Progress");
    const reviews = tasks.filter(task => task.status === "In Review");
    return {text:`In the last seven days, ${plural(completed.length, "task")} reached Done. Currently ${ongoing.length} are in progress and ${reviews.length} are awaiting review. ${plural(overdue.length, "unfinished assignment")} past due.`, taskIds:[...completed, ...reviews, ...ongoing].slice(0,4).map(task => task.id)};
  }
  return {text:"I can summarize this week’s progress or find overdue tasks. Select a suggested question to get started."};
}
