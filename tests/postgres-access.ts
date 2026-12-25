import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { accessEvent, type Command, type Workspace } from "../src/lib/domain";
import type { CallSetup, CallSync } from "../src/lib/calls";
import type { ChatPage, ChatSync } from "../src/lib/messenger";
import { detailSchema, emptyListing } from "../src/lib/onboarding";
import { ONBOARDING_TEAM } from "../src/lib/teams";

type Fixture = {
  origin: string; admin: string; ownerId: string; member: string; memberId: string; manager: string;
  workspace: (cookie: string, command?: Command) => Promise<Workspace>;
  session: (response: Response) => Promise<string>;
  invitationLink: (cookie: string, invitationId: string) => Promise<string>;
  rejected: (response: Response, status: number, code?: string) => Promise<void>;
};

// Use a separate account so removing it cannot affect the suite's other sessions.
export async function verifyMemberAccess({ origin, admin, ownerId, member, memberId, manager,
  workspace, session, invitationLink, rejected }: Fixture) {
  const post = (path: string, cookie: string, input: unknown, csrf = true) => fetch(origin + "/api/" + path, {
    method: "POST", redirect: "error", body: JSON.stringify(input),
    headers: { origin, cookie, "Content-Type": "application/json", "X-Castle-Request": csrf ? "workspace" : "" },
  });
  async function ok<T>(path: string, cookie: string, input: {type: string; [key: string]: unknown}): Promise<T> {
    const response = await post(path, cookie, input);
    assert.equal(response.status, 200, path + " " + input.type + " returned HTTP " + response.status);
    assert.match(response.headers.get("cache-control") ?? "", /private.*no-store/i);
    return response.json();
  }
  const denied = async (cookie: string) => {
    for (const path of ["workspace", "notifications/status"]) {
      await rejected(await fetch(origin + "/api/" + path, { headers: { cookie }, redirect: "error" }), 401, "SIGN_IN_REQUIRED");
    }
    await rejected(await post("commands", cookie, { type: "readAll" }), 401, "SIGN_IN_REQUIRED");
    await rejected(await post("messenger", cookie, { type: "sync" }), 401, "SIGN_IN_REQUIRED");
  };
  const history = { type: "history" };
  await rejected(await post("access", "", history), 401);
  await rejected(await post("access", admin, history, false), 403);
  for (const cookie of [member, manager]) await rejected(await post("access", cookie, history), 403);
  const name = "Access Test Member", email = "access-test@castle.example";
  const password = randomBytes(7).toString("hex");
  const invite = await workspace(admin, { type: "inviteUser", input: { name, email, role: "Employee" } });
  const invitation = invite.invitations.find(item => item.email === email)!;
  const token = await invitationLink(admin, invitation.id);
  const joined = await session(await post("auth", "", { type: "join", email, password, token }));
  const login = () => post("auth", "", { type: "login", email, password });
  const another = await session(await login());
  const employeeId = (await workspace(joined)).viewerId;
  const target = (state: Workspace) => state.employees.find(person => person.id === employeeId)!;
  const revision = (state: Workspace) => target(state).accessRevision ?? 0;
  // Exercise the same two sessions before, during and after a change in page access.
  const pages = {
    type: "setPageAccess", employeeId, revision: 0,
    pageAccess: { messages: false, onboarding: true, projects: true, board: false, work: false },
  } as const;
  const listings = {type:"list", view:"table", filter:"all", today:"2030-04-10", page:1,
    sort:"recent", search:"", assigneeId:"", stage:""};
  await rejected(await post("onboarding", joined, listings), 403);
  await ok("messenger", another, {type:"sync"});
  for (const cookie of [member, manager, joined]) await rejected(await post("commands", cookie, pages), 403);
  await rejected(await post("commands", admin, {...pages, employeeId:ownerId}), 403);
  await rejected(await post("commands", admin, {...pages, pageAccess:{access:true}}), 400);
  const temporary = { type: "startRoom", memberIds: [employeeId, memberId], name: "Private review", tab: randomUUID(), video: false };
  const room = await ok<CallSetup>("messenger/calls", admin, temporary);
  const enter = { type: "joinMeeting", id: room.call.id, tab: randomUUID() };
  const outsider = await ok<ChatSync>("messenger", manager, { type: "sync" });
  assert(!outsider.meetings?.length && !outsider.incoming);
  await rejected(await post("messenger/calls", manager, enter), 404);
  await rejected(await post("messenger/calls", manager, { type: "declineMeeting", id: room.call.id }), 404);
  await ok("messenger/calls", member, { ...enter, tab: randomUUID() });
  await ok("messenger/calls", joined, enter);
  const configured = await workspace(admin, pages);
  assert.deepEqual(target(configured).pageAccess, pages.pageAccess);
  await rejected(await post("commands", admin, pages), 409, "STALE_ACCESS");
  for (const cookie of [joined, another]) {
    const allowed = await workspace(cookie);
    assert.equal(target(allowed).role, "Employee");
    assert.deepEqual(target(allowed).pageAccess, pages.pageAccess);
    assert.deepEqual(allowed.tasks, []);
    assert(!allowed.boards.standalone?.length);
    await ok("onboarding", cookie, listings);
    await rejected(await post("messenger", cookie, {type:"sync"}), 403, "FORBIDDEN");
    await rejected(await post("messenger/calls", cookie, {type:"start", conversationId:randomUUID(), tab:randomUUID(), video:false}), 403, "FORBIDDEN");
    await rejected(await fetch(origin + "/api/messenger/files?id=" + randomUUID(), { headers: { cookie } }), 403, "FORBIDDEN");
    await rejected(await post("access", cookie, history), 403);
  }
  const contacts = await ok<ChatSync>("messenger", admin, {type:"sync"});
  assert(!contacts.contacts.some(person => person.id === employeeId));
  await rejected(await post("messenger", admin, {type:"start", memberIds:[employeeId]}), 400, "INVALID_MEMBERS");
  await rejected(await post("messenger/calls", manager, temporary), 400, "INVALID_MEMBERS");
  const reloadedAccess = await workspace(admin);
  assert.deepEqual(target(reloadedAccess).pageAccess, pages.pageAccess);
  const reset = await workspace(admin, {...pages, revision:revision(reloadedAccess), pageAccess:{}});
  assert.equal(target(reset).pageAccess, undefined);
  assert(!(await ok<ChatSync>("messenger", joined, {type:"sync"})).meetings?.length);
  await rejected(await post("messenger/calls", joined, enter), 404);
  await ok("messenger/calls", admin, { type: "leaveMeeting", id: room.call.id, tab: temporary.tab });
  await rejected(await post("onboarding", another, listings), 403);
  console.log("Page access persisted across sessions, with Onboarding Team, Messages, calls and files enforced.");
  const initial = await workspace(admin);
  const first = { employeeId, revision: revision(initial) };
  const grant = { type: "setMemberTeam", ...first, team: ONBOARDING_TEAM } as const;
  for (const cookie of [member, manager, joined]) {
    await rejected(await post("commands", cookie, grant), 403);
    await rejected(await post("commands", cookie, { type: "deactivateMember", ...first }), 403);
  }
  for (const type of ["deactivateMember", "removeMember", "setMemberRole"]) {
    const change = { type, employeeId: ownerId, revision: 0, ...(type === "setMemberRole" ? { role: "Manager" } : {}) };
    await rejected(await post("commands", admin, change), 403);
  }
  const granted = await workspace(admin, grant);
  assert.equal(target(granted).team, ONBOARDING_TEAM);
  assert.equal(revision(granted), first.revision + 1);
  const promote = { type: "setMemberRole", ...first, role: "Manager" } as const;
  await rejected(await post("commands", admin, promote), 409, "STALE_ACCESS");
  const promoted = await workspace(admin, { ...promote, revision: revision(granted) });
  assert.equal(target(await workspace(joined)).role, "Manager");
  assert.equal(revision(promoted), revision(granted) + 1);
  await rejected(await post("commands", admin, { ...promote, role: "Administrator" }), 400);

  const project = { name: "Access handoff", ownerId: employeeId, memberIds: [employeeId],
    description: "", targetDate: "2030-05-11", color: "#c5dffa" };
  const created = await workspace(admin, { type: "createProject", input: project });
  const projectId = created.projects.find(p => p.name === project.name)!.id;
  const task = { title: "Handoff task", description: "", assigneeId: employeeId, projectId,
    dueDate: project.targetDate, effort: 1, priority: "Medium", status: "To Do" } as const;
  const assigned = await workspace(admin, { type: "createTask", input: task });
  const taskId = assigned.tasks.find(t => t.title === task.title)!.id;
  const input = emptyListing(employeeId);
  input.plan.listingOwnerId = employeeId;
  const listing = detailSchema.parse(await ok("onboarding", joined, { type: "create", input: {
    ...input, name: "Handoff listing", address: "120 Garden Lane, Unit 8",
  } }));
  const detail = { type: "detail", id: listing.listing.id };
  const readListing = async () => detailSchema.parse(await ok("onboarding", admin, detail));
  const preview = { type: "preview", employeeId };
  await rejected(await post("access", manager, preview), 403);
  assert.deepEqual(await ok("access", admin, preview), { listings: 1 });
  const expected = { tasks: 1, projects: 1, listings: 1 };
  const access = { employeeId, revision: revision(assigned) };
  const remove = { type: "removeMember", ...access, expected };
  await rejected(await post("commands", admin, remove), 409, "TRANSFER_REQUIRED");
  const move = { type: "reassignWork", ...access, expected, toId: ownerId } as const;
  await rejected(await post("commands", manager, move), 403);
  await rejected(await post("commands", admin, { ...move, expected: { ...expected, tasks: 0 } }), 409, "STALE_ACCESS");
  await rejected(await post("commands", admin, { ...move, expected: { ...expected, listings: 0 } }), 409, "STALE_ACCESS");
  await rejected(await post("commands", admin, { ...move, toId: memberId }), 400, "INVALID_ASSIGNEE");
  const checkWork = (state: Workspace, assignee: string) => {
    assert.equal(state.projects.find(p => p.id === projectId)?.ownerId, assignee);
    assert.equal(state.tasks.find(t => t.id === taskId)?.assigneeId, assignee);
  };
  checkWork(await workspace(admin), employeeId);
  assert.deepEqual(await readListing(), listing);

  const start = { type: "start", memberIds: [employeeId] };
  const { conversationId } = await ok<{conversationId: string}>("messenger", admin, start);
  const group = await ok<{conversationId: string}>("messenger", admin,
    { type: "start", memberIds: [employeeId, memberId], name: "Access test group" });
  const send = (id: string) => ({ type: "send", conversationId: id, body: "Retained conversation", nonce: randomUUID() });
  await ok("messenger", joined, send(conversationId));
  await ok("messenger", joined, { type: "typing", conversationId });
  const overview = () => ok<ChatSync>("messenger", admin, { type: "sync" });
  const tab = randomUUID(), otherTab = randomUUID();
  const call = { type: "start", conversationId, tab, video: false };
  const setup = await ok<CallSetup>("messenger/calls", admin, call);
  const sync = { type: "sync", id: setup.call.id, tab, received: 0, needDescription: true, camera: false };
  await ok("messenger/calls", admin, { ...sync, description: "v=0\r\ns=offer\r\n" });
  await ok("messenger/calls", joined, { type: "accept", id: setup.call.id, tab: otherTab });
  await ok("messenger/calls", joined, { ...sync, tab: otherTab, description: "v=0\r\ns=answer\r\n",
    candidates: [{ candidate: "test-candidate" }] });

  const inactive = await workspace(admin, { type: "deactivateMember", ...access, expected });
  assert.equal(target(inactive).accessStatus, "deactivated");
  for (const cookie of [joined, another]) await denied(cookie);
  await rejected(await login(), 401, "INVALID_CREDENTIALS");
  await rejected(await post("onboarding", joined, detail), 401);
  await rejected(await post("messenger/calls", joined, { ...sync, tab: otherTab }), 401);
  const ended = await ok<CallSync>("messenger/calls", admin, sync);
  assert.equal(ended.state, "ended");
  assert(!ended.description && !ended.candidates.length);
  const unavailable = await overview();
  assert(!unavailable.contacts.some(p => p.id === employeeId));
  const chat = unavailable.conversations.find(item => item.id === conversationId)!;
  assert.equal(chat.unavailableName, name);
  assert(!chat.typing.includes(employeeId));
  const previous = await ok<ChatPage>("messenger", admin, { type: "history", conversationId });
  assert.equal(previous.messages[0].body, "Retained conversation");
  await rejected(await post("messenger", admin, start), 400, "INVALID_MEMBERS");
  await rejected(await post("messenger", admin, { type: "typing", conversationId }), 403, "MEMBER_UNAVAILABLE");
  await rejected(await post("messenger", admin, send(conversationId)), 403, "MEMBER_UNAVAILABLE");
  await rejected(await post("messenger/calls", admin, call), 404);
  await ok("messenger", member, send(group.conversationId));
  await rejected(await post("commands", admin, { type: "createTask", input: task }), 400, "INVALID_ASSIGNEE");

  const moved = await workspace(admin, { ...move, revision: revision(inactive) });
  checkWork(moved, ownerId);
  assert.deepEqual(await ok("access", admin, preview), { listings: 0 });
  const reassigned = await readListing();
  assert.equal(reassigned.listing.assigneeId, ownerId);
  assert.equal(reassigned.listing.version, listing.listing.version + 1);
  assert.equal(reassigned.events[0].actorId, ownerId);
  assert.match(reassigned.events[0].text, /Transferred listing/);
  const restored = await workspace(admin, { type: "reactivateMember", employeeId, revision: revision(moved) });
  assert.equal(target(restored).accessStatus, "active");
  await denied(joined);
  const fresh = await session(await login());
  assert.equal((await workspace(fresh)).viewerId, employeeId);
  assert((await overview()).contacts.some(p => p.id === employeeId));
  await ok("messenger", fresh, send(conversationId));
  // If login wins the race, its session must still be revoked by removal.
  const [attempt, closed] = await Promise.all([
    login(),
    workspace(admin, { type: "removeMember", employeeId, revision: revision(restored),
      expected: { tasks: 0, projects: 0, listings: 0 } }),
  ]);
  if (attempt.ok) await denied(await session(attempt));
  else await rejected(attempt, 401, "INVALID_CREDENTIALS");
  await denied(fresh);
  await rejected(await login(), 401, "INVALID_CREDENTIALS");
  await rejected(await post("commands", admin, { type: "inviteUser", input: {
    name, email: email.toUpperCase(), role: "Employee",
  } }), 409, "DUPLICATE_EMAIL");
  assert(!(await overview()).contacts.some(p => p.id === employeeId));
  checkWork(closed, ownerId);
  const reopen = { type: "reactivateMember", employeeId, revision: revision(closed) } as const;
  await rejected(await post("commands", manager, reopen), 403);
  await rejected(await post("commands", admin, { ...reopen, revision: revision(restored) }), 409, "STALE_ACCESS");
  const reopened = await workspace(admin, reopen);
  assert.equal(target(reopened).accessStatus, "active");
  assert.equal(target(reopened).role, "Manager");
  checkWork(reopened, ownerId);
  await denied(fresh);
  const returning = await session(await login());
  assert.equal((await workspace(returning)).viewerId, employeeId);
  assert((await overview()).contacts.some(p => p.id === employeeId));

  const audit = await ok<{events: unknown[]; next?: string}>("access", admin, history);
  const events = accessEvent.array().parse(audit.events).filter(event => event.targetId === employeeId);
  assert(events.some(event => event.action === "Page access changed" && event.detail.includes("Onboarding Team")));
  assert.deepEqual(events.slice(0, 7).map(event => event.action), [
    "Reactivated", "Removed", "Reactivated", "Work reassigned", "Deactivated", "Role changed", "Team changed",
  ]);
  assert(events.slice(0, 7).every(event => event.actorId === ownerId && event.email === email));
  assert(!JSON.stringify(audit).includes(password) && !JSON.stringify(audit).includes(token));
  // Check the cursor boundary with enough events to cross it in a fresh database.
  for (let i = audit.events.length; i < 31; i++) {
    await workspace(admin, { type: "inviteUser", input: {
      name: "History fixture", email: "history-" + i + "@castle.example", role: "Employee",
    } });
  }
  const page = await ok<typeof audit>("access", admin, history);
  assert.equal(page.events.length, 30);
  assert(page.next);
  const older = await ok<typeof audit>("access", admin, { ...history, before: page.next });
  assert(older.events.length > 0);
  const ids = accessEvent.array().parse([...page.events, ...older.events]).map(e => e.id);
  assert.equal(new Set(ids).size, ids.length);
  assert(ids.includes(events[0].id));

  // A permanent deletion must preserve shared work and other members' replies.
  const completed = await workspace(admin, { type: "createTask", input: { ...task, title: "Completed handoff", status: "Done" } });
  const completedId = completed.tasks[0].id;
  const discussion = await workspace(returning, { type: "createThread", projectId, title: "Handoff", body: "Finished" });
  const threadId = discussion.threads[0].id;
  const issue = await workspace(admin, { type: "createMistake", input: {
    memberId: employeeId, dateFound: "2030-04-10", detail: "Handoff issue", severity: "Low", status: "Resolved", repeat: false,
  } });
  const mistakeId = issue.mistakes[0].id;
  await ok("messenger", admin, { ...send(conversationId), body: "Thanks", replyTo: previous.messages[0].id });
  await ok("messenger", returning, { type: "react", conversationId, messageId: previous.messages[0].id, emoji: "👍" });

  const deletion = { type: "deleteMember", employeeId, revision: revision(reopened), confirmed: true } as const;
  await rejected(await post("commands", admin, deletion), 409);
  const removed = await workspace(admin, { type: "removeMember", employeeId, revision: revision(reopened) });
  const confirmed = { ...deletion, revision: revision(removed) };
  await rejected(await post("commands", manager, confirmed), 403);
  await rejected(await post("commands", admin, { ...confirmed, confirmed: false }), 400);
  await rejected(await post("commands", admin, deletion), 409, "STALE_ACCESS");
  await workspace(admin, confirmed);
  await denied(returning);
  await rejected(await login(), 401, "INVALID_CREDENTIALS");
  await rejected(await post("commands", admin, { ...reopen, revision: revision(removed) }), 404);

  const after = await workspace(admin);
  assert(!after.employees.some(person => person.id === employeeId || person.email === email));
  assert(!after.invitations.some(item => item.email === email));
  checkWork(after, ownerId);
  assert(!after.projects.find(p => p.id === projectId)!.memberIds.includes(employeeId));
  assert.equal(after.tasks.find(t => t.id === completedId)?.assigneeId, "deleted");
  assert.equal(after.threads.find(t => t.id === threadId)?.authorId, "deleted");
  assert.equal(after.activity.find(item => item.discussionId === threadId)?.actorId, "deleted");
  assert.equal(after.mistakes.find(item => item.id === mistakeId)?.memberId, "deleted");
  await workspace(admin, { type: "deleteMistake", mistakeId });
  const keptListing = await readListing();
  assert.equal(keptListing.listing.assigneeId, ownerId);
  assert.equal(keptListing.listing.plan.listingOwnerId, "");
  assert.equal(keptListing.listing.version, reassigned.listing.version + 1);
  assert(keptListing.events.some(event => event.actorId === "deleted" && event.actorName === "Deleted user"));
  const redacted = await ok<typeof audit>("access", admin, history);
  const last = accessEvent.parse(redacted.events[0]);
  assert.equal(last.action, "Deleted");
  assert.equal(last.actorId, ownerId);
  assert.equal(last.target, "Deleted user");
  assert(!JSON.stringify(redacted).includes(email) && !JSON.stringify(redacted).includes(employeeId));
  assert.equal((await overview()).conversations.find(item => item.id === conversationId)?.unavailableName, "Deleted user");
  const retained = await ok<ChatPage>("messenger", admin, { type: "history", conversationId });
  assert.equal(retained.messages[0].senderId, "deleted");
  assert.deepEqual(retained.messages[0].reactions, []);
  assert.equal(retained.messages.at(-1)?.reply?.body, "Retained conversation");
  assert.equal(retained.messages.at(-1)?.reply?.senderId, "deleted");
  await rejected(await post("messenger", admin, send(conversationId)), 403, "MEMBER_UNAVAILABLE");
  await ok("messenger", member, send(group.conversationId));

  const reinvited = await workspace(admin, { type: "inviteUser", input: { name, email, role: "Employee" } });
  const newToken = await invitationLink(admin, reinvited.invitations.find(item => item.email === email)!.id);
  const replacement = await session(await post("auth", "", {
    type: "join", email, password: randomBytes(7).toString("hex"), token: newToken,
  }));
  const newAccount = await workspace(replacement);
  assert.notEqual(newAccount.viewerId, employeeId);
  const retainedProject = newAccount.projects.find(p => p.id === projectId);
  assert(retainedProject && !retainedProject.memberIds.includes(newAccount.viewerId));
  assert(!newAccount.notifications.some(item => item.recipientId === employeeId));
  assert.deepEqual((await ok<ChatSync>("messenger", replacement, { type: "sync" })).conversations, []);
  await rejected(await login(), 401, "INVALID_CREDENTIALS");
  console.log("Access changes, transfers, session revocation, permanent deletion, retained history and re-invitation passed.");
}
