import { z } from "zod";
import type { Listing, ListingInput, TeamMember } from "./onboarding";

export const phases = ["Intake", "Listing Preparation", "Readiness Review", "Listing Creation",
  "Listing Verification", "Go-Live & Handover"] as const;
export const stages = [...phases, "Live"] as const;
export type Phase = typeof phases[number];
export const schedule = [
  { days: "Day 1", owner: "Onboarding Specialist", due: 1,
    trigger: "Start when Sales completes the Zoho or Airtable form.",
    done: "Confirm the internal handover, owner materials and next steps." },
  { days: "Days 2–8", owner: "Onboarding Specialist", due: 8,
    trigger: "Begin after intake. Arfey can adjust this deadline. Government processing is tracked separately.",
    done: "Finish the on-site work, submit any required STR application and complete photography." },
  { days: "Days 9–10", owner: "Onboarding Specialist", due: 10,
    trigger: "Document readiness and report issues as soon as they are identified.",
    done: "Clear launch blockers before handing the property to the Listing Team." },
  { days: "Days 11–12", owner: "Data & Listing Team", due: 12,
    trigger: "Descriptions, neighbourhood information and basic content can be prepared early.",
    done: "Ensure the listing and all system settings are ready for verification." },
  { days: "Day 13", owner: "Listing reviewer", due: 13,
    trigger: "Return failed items to the Listing Team for correction and resubmission.",
    done: "Verify the listing, system settings, pricing meeting and guidebook before approving launch for the rental model." },
  { days: "Day 14", owner: "Arfey and relevant departments", due: 14,
    trigger: "Complete handover on the day of approval.",
    done: "Transition to daily operations with an owner and due date for every outstanding item." },
] as const;

export const guidebookVerification = "verifyGuidebook";
const definitions: [string, number, string][] = [
  ["agreement", 0, "Review the management agreement and verify all details in Zoho or Airtable"],
  ["sales", 0, "Meet Sales to review client background, special requests, fees and commitments"],
  ["supplyList", 0, "Send the property supply checklist to the owner"],
  ["schedule", 0, "Schedule the owner onboarding meeting"],
  ["licenceCheck", 0, "Determine STR licence requirements and send the document checklist if needed"],
  ["licence", 1, "Submit the STR licence application if required"],
  ["meeting", 1, "Conduct the onboarding meeting"],
  ["staging", 1, "Help the owner stage the property"],
  ["supplies", 1, "Help the owner prepare all required supplies"],
  ["inspection", 1, "Complete the on-site property inspection"],
  ["cleaning", 1, "Complete the deep cleaning"],
  ["photography", 1, "Complete professional photography"],
  ["analysis", 1, "Coordinate pricing analysis and schedule the pricing meeting with the Account Manager"],
  ["evidence", 2, "Resolve inspection findings and retain supporting evidence in Files"],
  ["property", 2, "Verify all essential STR supplies, equipment and amenities"],
  ["operations", 2, "Confirm that cleaning and staging meet go-live standards"],
  ["photos", 2, "Confirm the photos are ready without further editing or reshoots"],
  ["airbnb", 3, "Complete the Airbnb listing"],
  ["guidebook", 3, "Complete the guidebook"],
  ["messages", 3, "Set up automated messages"],
  ["hostaway", 3, "Complete the Hostaway integration and configuration"],
  ["rates", 3, "Coordinate pricing and reservation settings"],
  ["content", 4, "Verify all listing content"],
  ["configuration", 4, "Verify all system configurations"],
  ["pricing", 4, "Confirm the Account Manager has held or scheduled the pricing meeting"],
  [guidebookVerification, 4, "Verify guidebook by OB specialist"],
  ["approval", 4, "Confirm go-live requirements for the applicable rental model and approve launch"],
  ["published", 5, "Confirm the listing is published and available for reservations"],
  ["channels", 5, "Verify pricing, calendar availability and Hostaway synchronization"],
  ["amHandover", 5, "Hand over owner and property information to the Account Manager"],
  ["cleanHandover", 5, "Complete the handover to the cleaning team"],
  ["sendLink", 5, "Send the live listing link and Owner App credentials to the owner securely"],
  ["renewal", 5, "Record pending licence approvals, renewal dates and other follow-ups"],
  ["outstanding", 5, "Assign every outstanding item to a responsible person with a due date"],
];
export const checklist = definitions.map(([id, phase, label]) => ({ id, phase, label }));

export const milestones = [
  { day: 1, label: "Confirm receipt of all owner materials and checklists." },
  { day: 2, label: "Confirm owner understanding and obtain the estimated property preparation date." },
  { day: 3, label: "Follow up on licence documents, supply purchases and meeting arrangements." },
  { day: 5, label: "Check timing and confirm the inspection, cleaning and photography bookings." },
  { day: 7, label: "Finish preparation. Report any outstanding work or request a deadline extension." },
];
export const progressStates = ["Not Started", "In Progress", "Waiting for Owner", "Waiting for Government",
  "Waiting for Vendor", "Waiting for Internal Team", "On Hold", "Completed"] as const;
const text = z.string().trim().max(1000);
const id = z.string().trim().max(120);
const date = z.union([z.literal(""), z.iso.date()]);
export const taskState = z.strictObject({
  status: z.enum(progressStates), reason: text, expected: date, followUp: date, note: text, ownerId: id,
});
export type TaskState = z.infer<typeof taskState>;
export const blankTask: TaskState = { status: "Not Started", reason: "", expected: "", followUp: "", note: "", ownerId: "" };
export const issueTypes = {
  Critical: "Safety, regulatory or major facility issue. Block launch until resolved.",
  Major: "Affects normal guest use or check-in. Resolve before the first guest arrives.",
  Minor: "Does not affect stays. Post-launch work requires approval.",
};
const reportText = text.min(1, "Complete the issue report before saving.");
export const issueSchema = z.strictObject({
  id: id.min(1), severity: z.enum(["Critical", "Major", "Minor"]), significant: z.boolean(),
  cause: reportText, actions: reportText, next: reportText, estimated: z.iso.date("Enter an estimated resolution date."),
  assistance: z.enum(["Yes", "No"]), ownerId: id.min(1, "Assign a responsible person."),
  status: z.enum(["Open", "Approved after launch", "Resolved", "Closed"]),
});
export type Issue = z.infer<typeof issueSchema>;
export const planSchema = z.strictObject({
  priorHandover: z.literal(true).optional(),
  start: z.iso.date(), prepDeadline: date, extension: text, listingOwnerId: id, reviewerId: id,
  licence: z.enum(["To assess", "Not required", "Required", "Submitted", "Approved"]),
  licenceFollowUp: date, renewal: date, checkIn: date, correction: text,
  checkpoints: z.array(z.number().int().refine(value => milestones.some(m => m.day === value))).max(5).refine(days => new Set(days).size === days.length),
  tasks: z.record(z.string().refine(key => checklist.some(item => item.id === key)), taskState),
  issues: z.array(issueSchema).max(100),
});
export type Plan = z.infer<typeof planSchema>;
export const isWaiting = (status: string) => status.startsWith("Waiting for ");
export function onboardingToday(now = new Date()) {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Toronto", year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
}
export function defaultPlan(start = onboardingToday()): Plan {
  return { start, prepDeadline: "", extension: "", listingOwnerId: "", reviewerId: "", licence: "To assess",
    licenceFollowUp: "", renewal: "", checkIn: "", correction: "", checkpoints: [], tasks: {}, issues: [] };
}

const weekday = (d: Date) => d.getUTCDay() !== 0 && d.getUTCDay() !== 6;
export function businessDate(start: string, offset = 0) {
  const d = new Date(start + "T12:00:00Z");
  while (!weekday(d)) d.setUTCDate(d.getUTCDate() + 1);
  while (offset > 0) {
    d.setUTCDate(d.getUTCDate() + 1);
    if (weekday(d)) offset--;
  }
  return d.toISOString().slice(0, 10);
}
// Monday through Friday in (start, end]. Cap the loop at the partial week.
export function elapsedBusinessDays(start: string, end: string) {
  if (end <= start) return 0;
  const d = new Date(start + "T12:00:00Z");
  const days = (Date.parse(end + "T12:00:00Z") - d.getTime()) / 86400000;
  let count = Math.floor(days / 7) * 5;
  for (let i = 0; i < days % 7; i++) {
    d.setUTCDate(d.getUTCDate() + 1);
    if (weekday(d)) count++;
  }
  return count;
}
export function deadline(plan: Plan, phase: number, approvalDate?: string) {
  if (phase === 5 && approvalDate) return approvalDate;
  const day = schedule[phase].due;
  return plan.prepDeadline && phase >= 1 ? businessDate(plan.prepDeadline, day - 8) : businessDate(plan.start, day - 1);
}
export function lead(people: TeamMember[]) {
  // Authority comes from the administrator account, never from a self-edited name alone.
  const admins = people.filter(p => p.role === "Administrator");
  return admins.find(p => /^arfey\b/i.test(p.name)) ?? admins[0];
}
export function reviewerId(plan: Plan, people: TeamMember[]) {
  if (plan.reviewerId) return people.find(person => person.id === plan.reviewerId)?.id;
  return people.find(person => person.role === "Administrator" && /^reyman\b/i.test(person.name))?.id ?? lead(people)?.id;
}
export function phaseOwner(input: ListingInput, phase: number, people: TeamMember[]) {
  const assigned = phase === 3 ? input.plan.listingOwnerId :
    phase === 4 ? reviewerId(input.plan, people) :
    phase === 5 ? lead(people)?.id : "";
  return people.some(p => p.id === assigned) ? assigned! : input.assigneeId;
}
export function activeChecks(plan: Plan) {
  return checklist.filter(({ id }) => {
    if (plan.licence === "Not required" && (id === "licenceCheck" || id === "licence")) return false;
    return !plan.priorHandover || id !== guidebookVerification;
  });
}
export function taskProgress(input: ListingInput, id: string): TaskState {
  const task = input.plan.tasks[id] ?? blankTask;
  return input.checklist.includes(id) ? { ...task, status: "Completed" } : task;
}
export function stageProgress(input: ListingInput) {
  if (input.stage === "Live") return "Completed";
  const steps = activeChecks(input.plan).filter(s => stages[s.phase] === input.stage);
  const states = steps.map(step => taskProgress(input, step.id).status);
  if (states.every(s => s === "Completed")) return "Completed";
  return states.find(s => s === "On Hold" || isWaiting(s)) ??
    (states.some(s => s !== "Not Started") ? "In Progress" : "Not Started");
}
export const outstanding = (issue: Issue) => issue.status === "Open" || issue.status === "Approved after launch";
export function issueBlocker(plan: Plan) {
  for (const issue of plan.issues.filter(outstanding)) {
    if (issue.severity === "Critical") return "Resolve the critical issue before launch.";
    if (issue.severity === "Minor" && issue.status !== "Approved after launch") return "Resolve the minor issue or obtain approval for post-launch work.";
    if (issue.severity === "Major" && (!plan.checkIn || issue.estimated >= plan.checkIn || plan.checkIn <= onboardingToday()))
      return "Resolve major issues before guest check-in or record a resolution date before the first check-in.";
  }
}

export type Risk = "Green" | "Yellow" | "Red" | "Escalation";
export function riskForTask(due: string, lastContact: string, followUp: string, waiting: boolean, today: string): { level: Risk; reason: string } {
  if (elapsedBusinessDays(due, today) > 2) return { level: "Escalation", reason: "More than two business days overdue" };
  if (followUp && followUp < today && lastContact < followUp) return { level: "Red", reason: "Missed follow-up" };
  if (due < today) return { level: "Red", reason: "Past deadline" };
  if (elapsedBusinessDays(today, due) <= 1) return { level: "Yellow", reason: "Due within one business day" };
  if (!waiting && elapsedBusinessDays(lastContact, today) >= 2) return { level: "Yellow", reason: "No follow-up for two business days" };
  return { level: "Green", reason: "On schedule" };
}
export function risks(listing: Listing, today: string) {
  const { plan } = listing;
  const results: { level: Risk; reason: string; key: string; ownerId?: string; phase: number; date: string }[] = [];
  if (listing.archived) return results;
  for (const issue of plan.issues.filter(outstanding)) {
    const serious = issue.significant || issue.severity === "Critical" || (issue.severity === "Major" && plan.checkIn && plan.checkIn <= today);
    const risk = serious ? { level: "Escalation" as const, reason: issue.severity + " issue" } :
      riskForTask(issue.estimated, today, "", true, today);
    results.push({ ...risk, key: issue.id, ownerId: issue.ownerId, phase: 2, date: issue.estimated });
  }
  if (plan.licence === "Submitted" && plan.licenceFollowUp && plan.licenceFollowUp <= today)
    results.push({ level: plan.licenceFollowUp < today ? "Red" : "Yellow", reason: "Licence follow-up due", key: "licenceDue", phase: 1, date: plan.licenceFollowUp });
  if (plan.licence !== "Not required" && plan.renewal && plan.renewal <= today)
    results.push({ level: "Yellow", reason: "Licence renewal due", key: "renewal", phase: 1, date: plan.renewal });
  if (listing.stage === "Live") return results;
  const index = stages.indexOf(listing.stage);
  for (const step of activeChecks(plan)) {
    const task = taskProgress(listing, step.id);
    if (task.status === "Completed" || (step.phase > index && task.status === "Not Started")) continue;
    const contact = [listing.lastContact || "", listing.taskUpdates?.[step.id] || ""].sort()[1];
    const started = step.phase === 0 ? businessDate(plan.start) :
      step.phase === 1 && listing.prepStarted ? listing.prepStarted :
      businessDate(deadline(plan, step.phase - 1), 1);
    const last = contact > started ? contact : started;
    const due = deadline(plan, step.phase, listing.approvedOn);
    const followUp = task.followUp || listing.followUp;
    const missed = followUp && followUp < today && contact < followUp;
    const risk = riskForTask(due, missed ? contact : last, followUp, isWaiting(task.status), today);
    const ownerId = step.id === guidebookVerification ? listing.assigneeId : task.ownerId;
    results.push({ ...risk, key: step.id, ownerId, phase: step.phase, date: task.followUp || due });
  }
  if (listing.blocker) results.push({ level: "Red", key: "blocker", phase: index, reason: "Launch blocked", date: plan.start });
  if (listing.followUp && listing.followUp < today && (!listing.lastContact || listing.lastContact < listing.followUp))
    results.push({ level: "Red", key: "listingFollowUp", phase: index, reason: "Missed follow-up", date: listing.followUp });
  return results;
}
export function worstRisk(listing: Listing, today: string) {
  const levels: Risk[] = ["Green", "Yellow", "Red", "Escalation"];
  return risks(listing, today).reduce<{level: Risk; reason: string}>((a,b) =>
    levels.indexOf(a.level) >= levels.indexOf(b.level) ? a : b, { level: "Green", reason: "On schedule" });
}
