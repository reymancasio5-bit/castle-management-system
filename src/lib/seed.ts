import type { Employee, Project, Role, Task, Workspace } from "./domain";

import { defaultBoards } from "./domain";

const operations = "Data Operations Team";
const onboarding = "Listing Onboarding Team";
const people: Array<[string, Role, string, string, string]> = [
  ["Arfey Li", "Administrator", "Manager", operations, "#c5dffa"],
  ["Reyman Casio", "Manager", "Team Leader", operations, "#cfebe3"],
  ["Joey", "Employee", "Team Member", operations, "#ffe3b7"],
  ["Ahl", "Employee", "Team Member", operations, "#e4dbfb"],
  ["Dennis", "Employee", "Team Member", operations, "#cde4e9"],
  ["Echo", "Employee", "Team Member", onboarding, "#f9d6ca"],
  ["Julia", "Employee", "Team Member", onboarding, "#d9ebc9"],
];

export function createSeed(now = new Date()): Workspace {
  const date = (days: number) => new Date(now.getTime() + days * 86400000).toISOString().slice(0,10);
  const createdAt = now.toISOString();
  const employees: Employee[] = people.map(([name, role, title, team, color], index) => ({
    id: "e" + (index + 1), name, role, title, team, color,
    email: name.toLowerCase().replace(" ", ".") + "@castle.example",
    initials: name.split(" ").map(part => part[0]).join(""),
    emailNotifications: true, desktopNotifications: false,
  }));
  const projects: Project[] = [
    { id:"p1", name:"Data Operations", description:"Statements, listing creation and cleaning coordination.", ownerId:"e2", memberIds:["e1","e2","e3","e4","e5"], targetDate:date(30), color:"#d6ebff", createdAt, updatedAt:createdAt },
    { id:"p2", name:"Listing Onboarding", description:"Coordinate new listing intake and launch.", ownerId:"e1", memberIds:["e1","e6","e7"], targetDate:date(30), color:"#dce9dd", createdAt, updatedAt:createdAt },
  ];
  const tasks: Task[] = [
    ["Statement Task", "Collect statement records", "Reconcile totals", "Prepare statement for review"],
    ["Listing Creation Task", "Gather property details", "Draft listing", "Verify details and photos"],
    ["Cleaning Coordination Task", "Check turnover schedule", "Assign cleaner", "Confirm completion"],
  ].map(([title, ...steps], i) => {
    const id = "t" + (i + 1);
    const assigneeId = employees[i + 2].id;
    return {
      id, title, projectId:"p1", assigneeId, description:steps.join(". ") + ".", status:"To Do",
      createdAt, updatedAt:createdAt, priority:"Medium", effort:1, dueDate:date(i + 1),
      subtasks:steps.map((step, j) => ({id:id + "-" + j, title:step, done:false})),
      comments:[], attachments:[], submissions:[],
      activity:[{id:"a" + i, actorId:"e2", text:"Assigned " + title + " to " + employees[i + 2].name + ".", createdAt, projectId:"p1", taskId:id}],
    };
  });
  return {
    viewerId:"e1", invitations:[], boards:defaultBoards(), employees, projects, tasks, mistakes:[], threads:[],
    activity:tasks.flatMap(task => task.activity),
    notifications:tasks.flatMap(task => [task.assigneeId, "e1"].map(recipientId => ({
      id:task.id + recipientId, recipientId, kind:"Assignment" as const, title:"Task assigned",
      body:task.activity[0].text, read:false, createdAt, taskId:task.id, projectId:task.projectId ?? undefined,
    }))),
    settings:{displayName:employees[0].name, email:employees[0].email, organization:"Castle", teamName:operations, emailNotifications:true, desktopNotifications:false},
  };
}
