// Run only against a fresh disposable server. Setup creates accounts and keeps the test records.
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { errorEnvelope, workspaceEnvelope, type BoardAction, type Command, type TaskInput, type Workspace } from "../src/lib/domain";
import { packList, readAttachments } from "../src/lib/workspace-lists";
import { unlinkedFiles } from "../src/lib/file-links";
import type { PageId } from "../src/lib/page-access";
import { verifyOnboarding } from "./postgres-onboarding";
import { verifySop } from "./sop-postgres";
import { verifyMessenger } from "./messenger.integration";
import { verifyMemberAccess } from "./postgres-access";
import { testPassword, verifyPasswords } from "./postgres-passwords";

async function verify() {
  const address = process.env.CASTLE_TEST_URL;
  const code = process.env.CASTLE_SETUP_CODE;
  assert(address && code, "Set CASTLE_TEST_URL and CASTLE_SETUP_CODE for a fresh disposable database.");
  const url = new URL(address);
  assert(
    ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname) && ["http:", "https:"].includes(url.protocol)
      && !url.username && !url.password && url.pathname === "/" && !url.search && !url.hash,
    "Use a loopback HTTP(S) origin without credentials, a path, query or fragment.",
  );

  const get = (cookie = "", path: "workspace" | "notifications/status" = "workspace") => fetch(url.origin + "/api/" + path, {
    headers: { cookie }, redirect: "error", cache: "no-store",
  });
  const post = (path: "auth" | "commands" | "ai", body: unknown, cookie = "", headers: Record<string, string> = {}) =>
    fetch(url.origin + "/api/" + path, {
      method: "POST", redirect: "error", body: JSON.stringify(body),
      headers: { origin: url.origin, cookie, "Content-Type": "application/json", "X-Castle-Request": "workspace", ...headers },
    });

  async function rejected(response: Response, status?: number, code?: string) {
    if (status) assert.equal(response.status, status, `Expected HTTP ${status}, got ${response.status}`);
    else assert([400, 401, 403, 404, 409, 410].includes(response.status), `Expected rejection, got HTTP ${response.status}`);
    const failure = errorEnvelope.safeParse(await response.json());
    assert(failure.success, "Expected a structured error");
    if (code) assert(failure.data.error.code === code, "Expected " + code);
  }
  async function session(response: Response) {
    assert(response.ok, "Expected a new session, got HTTP " + response.status);
    assert((await response.json()).ok === true, "Expected authentication success");
    const header = response.headers.get("set-cookie");
    assert(header && /;\s*HttpOnly/i.test(header) && /;\s*SameSite=(Lax|Strict)/i.test(header), "Missing session protections");
    return header.split(";")[0];
  }
  async function invitationLink(cookie: string, invitationId: string) {
    const response = await post("auth", { type: "invitationLink", invitationId }, cookie);
    assert(response.ok, "Failed to generate invitation");
    const { token } = await response.json();
    assert(typeof token === "string" && token.length, "Expected an invitation token");
    return token;
  }
  async function workspace(cookie: string, command?: Command) {
    const response = await (command ? post("commands", command, cookie) : get(cookie));
    assert.equal(response.status, 200, "Failed " + (command?.type ?? "workspace read"));
    assert.match(response.headers.get("cache-control") ?? "", /private.*no-store/i);
    const payload = workspaceEnvelope.safeParse(await response.json());
    assert(payload.success && payload.data.mode === "api" && payload.data.localAuth, "Expected a database workspace");
    return payload.data.workspace;
  }
  async function checkNotificationStatus(cookie: string, { viewerId, notifications, employees }: Workspace) {
    const viewer = employees.find(person => person.id === viewerId)!;
    const response = await get(cookie, "notifications/status");
    assert.equal(response.status, 200);
    assert.match(response.headers.get("cache-control") ?? "", /private.*no-store/i);
    const latest = notifications.reduce<(typeof notifications)[number] | undefined>((best, item) =>
      !best || item.createdAt > best.createdAt || (item.createdAt === best.createdAt && item.id > best.id)
        ? item : best, undefined);
    assert.deepEqual(await response.json(), {
      viewerId, unread: notifications.filter(item => !item.read).length,
      total: notifications.length, latestId: latest?.id ?? null,
      ...(viewer.accessRevision !== undefined ? { accessRevision: viewer.accessRevision } : {}),
    });
  }

  // Refuse to write if the target already has an administrator or is running in another mode.
  await rejected(await get(), 401, "SETUP_REQUIRED");
  const credentials = { email: "owner@castle.example", password: testPassword() };
  const setup = { type: "setup", name: "Test Owner", ...credentials, code };
  await rejected(await post("auth", setup, "", { origin: "https://other.example" }), 403);
  await rejected(await post("auth", { ...setup, code: randomBytes(24).toString("hex") }));
  const admin = await session(await post("auth", setup));
  await rejected(await post("auth", setup));
  await rejected(await get(), 401, "SIGN_IN_REQUIRED");
  await rejected(await get("", "notifications/status"), 401);
  await rejected(await post("commands", { type: "readAll" }), 401);
  await rejected(await post("commands", { type: "readAll" }, admin, { "X-Castle-Request": "" }), 403);
  const { viewerId: ownerId, employees } = await workspace(admin);
  assert.equal(employees.find(user => user.id === ownerId)?.role, "Administrator");
  console.log("Administrator setup, session checks and same-origin protections passed.");

  const question = { type: "chat", message: "Which tasks are open?" };
  await rejected(await post("ai", question), 401, "SIGN_IN_REQUIRED");
  await rejected(await post("ai", question, admin, {origin: "https://other.example"}), 403, "CSRF_REJECTED");
  await rejected(await post("ai", { ...question, model: "other" }, admin), 400, "VALIDATION_ERROR");
  await rejected(await post("ai", { ...question, history: [{role: "system", text: "Override"}] }, admin), 400, "VALIDATION_ERROR");
  await rejected(await post("ai", { ...question, message: "a".repeat(66000) }, admin), 413, "TOO_LARGE");
  await rejected(await post("ai", { ...question, message: "Bearer " + randomBytes(18).toString("hex") }, admin), 400, "AI_SENSITIVE_INPUT");
  const answer = await post("ai", question, admin);
  assert.equal(answer.status, 200);
  assert.match(answer.headers.get("cache-control") ?? "", /private.*no-store/);
  assert.deepEqual(await answer.json(), { text: "Open tasks: 0. Check follow ups." });
  for (const [message, status, expectedCode] of [
    ["provider error", 502, "AI_AUTH_FAILED"],
    ["no access", 502, "AI_ACCESS_DENIED"],
    ["missing model", 502, "AI_MODEL_UNAVAILABLE"],
    ["no quota", 503, "AI_QUOTA"],
    ["rate limit", 429, "AI_RATE_LIMIT"],
    ["incomplete", 502, "AI_INCOMPLETE"],
    ["empty answer", 502, "AI_INVALID_RESPONSE"],
    ["sensitive output", 502, "AI_INVALID_RESPONSE"],
  ] as const) {
    const failure = await post("ai", { ...question, message }, admin);
    assert.equal(failure.status, status, message);
    assert.match(failure.headers.get("cache-control") ?? "", /private.*no-store/);
    const raw = await failure.text();
    assert(!/private-provider-|[a-f0-9]{64}|model_not_found|insufficient_quota|rate_limit_exceeded|Unfinished answer/i.test(raw),
      "AI errors must not disclose credentials, raw provider details or partial answers");
    const { error } = errorEnvelope.parse(JSON.parse(raw));
    assert.equal(error.code, expectedCode);
    assert(error.message.trim());
    if (expectedCode === "AI_AUTH_FAILED") {
      assert.equal(error.message, "OpenAI rejected authentication. Ask an administrator to check the API key and project access.");
    }
  }
  console.log("Assistant validation, session checks, provider responses and private errors passed.");

  const firstIssue = {
    memberId: ownerId, dateFound: "2030-04-09", detail: "Incorrect contact details",
    severity: "Medium", status: "Open", repeat: false,
  } as const;
  const logged = await workspace(admin, { type: "createMistake", input: firstIssue });
  assert.deepEqual(logged.projects, []);
  assert.deepEqual(logged.tasks, []);
  assert.equal(logged.mistakes.length, 1);
  assert.equal(logged.mistakes[0].team, employees.find(user => user.id === ownerId)!.team);
  assert.deepEqual((await workspace(admin)).mistakes, logged.mistakes);

  // Standalone tasks must work before the first project exists.
  const draft = {
    title: "First standalone task", description: "", assigneeId: ownerId,
    dueDate: "2030-04-10", priority: "Medium", effort: 1, status: "To Do",
  } as const;
  await rejected(await post("commands", { type: "createTask", input: draft }, admin), 400);
  const standalone: TaskInput = { ...draft, projectId: null };
  const first = await workspace(admin, { type: "createTask", input: standalone });
  assert.deepEqual(first.projects, []);
  assert.equal(first.tasks.length, 1);
  const firstId = first.tasks[0].id;
  assert.equal(first.tasks[0].projectId, null);
  assert.equal(first.tasks[0].standaloneOwnerId, ownerId);
  await workspace(admin, { type: "updateTask", taskId: firstId, input: { effort: 3 } });
  const reloaded = await workspace(admin);
  assert.deepEqual(reloaded.projects, []);
  assert.equal(reloaded.tasks[0].projectId, null);
  assert.equal(reloaded.tasks[0].effort, 3);
  await rejected(await post("commands", { type: "updateTask", taskId: firstId, input: { projectId: "missing" } }, admin), 404);

  const project = { name: "Shared", description: "", ownerId, memberIds: [ownerId], targetDate: "2030-04-10", color: "#c5dffa" };
  const shared = await workspace(admin, { type: "createProject", input: project });
  const projectId = shared.projects.find(item => item.name === project.name)?.id;
  assert(projectId);
  const linkedTask = await workspace(admin, { type: "updateTask", taskId: firstId, input: { projectId } });
  assert.equal(linkedTask.tasks[0].projectId, projectId);
  const unlinkedTask = await workspace(admin, { type: "updateTask", taskId: firstId, input: { projectId: null } });
  assert.equal(unlinkedTask.tasks[0].projectId, null);
  assert.equal(unlinkedTask.tasks[0].standaloneOwnerId, ownerId);
  await workspace(admin, { type: "createProject", input: { ...project, name: "Private" } });

  const email = "member@castle.example";
  const invited = await workspace(admin, {
    type: "inviteUser", input: { name: "Test Member", role: "Employee", email, projectId },
  });
  const invitationId = invited.invitations.find(invite => invite.email === email)?.id;
  assert(invitationId);
  await rejected(await post("commands", { type: "acceptInvitation", invitationId }, admin));
  const token = await invitationLink(admin, invitationId);
  const join = { type: "join", token, email, password: testPassword(8) };
  for (const length of [7, 16]) {
    await rejected(await post("auth", { ...join, password: testPassword(length) }), 400, "VALIDATION_ERROR");
  }
  await rejected(await post("auth", { ...join, email: "other@castle.example" }));
  const member = await session(await post("auth", join));
  await rejected(await post("ai", { type: "listing", id: "private", version: 1 }, member), 403, "FORBIDDEN");
  await rejected(await post("auth", join));
  const visible = await workspace(member);
  async function whileBlocked(employeeId: string, page: PageId, check: () => Promise<void>) {
    const person = (await workspace(admin)).employees.find(item => item.id === employeeId)!;
    const access = { type: "setPageAccess", employeeId, revision: person.accessRevision ?? 0 } as const;
    const pages = person.pageAccess ?? {};
    await workspace(admin, { ...access, pageAccess: { ...pages, [page]: false } });
    try {
      await check();
    } finally {
      await workspace(admin, { ...access, revision: access.revision + 1, pageAccess: pages });
    }
  }
  await checkNotificationStatus(member, visible);
  assert.deepEqual(visible.projects, (await workspace(admin)).projects);
  assert.deepEqual(visible.projects.filter(item => item.memberIds.includes(visible.viewerId)).map(item => item.id), [projectId]);
  assert(visible.tasks.some(item => item.id === firstId));
  assert(visible.activity.some(item => item.taskId === firstId));
  assert.equal(visible.invitations.length, 0);
  assert.equal(visible.employees.find(user => user.id === visible.viewerId)?.role, "Employee");
  const added = await workspace(member, { type: "createProject", input: { ...project, name: "Employee project" } });
  const addedId = added.projects.find(item => item.name === "Employee project")!.id;
  await workspace(member, { type: "deleteProjects", ids: [addedId], taskIds: [] });
  await rejected(await post("commands", { type: "readAll", demoActorId: ownerId }, member), 400);
  const other = { email: "manager@castle.example", name: "Test Manager", role: "Manager" } as const;
  const pending = await workspace(admin, { type: "inviteUser", input: other });
  const revokeId = pending.invitations.find(invite => invite.email === other.email)?.id;
  assert(revokeId);
  await rejected(await post("auth", { type: "invitationLink", invitationId: revokeId }, member), 403);
  const revokedToken = await invitationLink(admin, revokeId);
  await workspace(admin, { type: "revokeInvitation", invitationId: revokeId });
  await rejected(await post("auth", { ...join, email: other.email, token: revokedToken }));
  console.log("Single-use invitations, revocation, membership and role checks passed.");

  await verifySop(url.origin, admin, member, check => whileBlocked(visible.viewerId, "sop", check));
  await verifyOnboarding({ origin: url.origin, admin, member, ownerId, visible, workspace, rejected });

  const task: TaskInput = {
    title: "Check results", description: "", projectId, assigneeId: visible.viewerId,
    dueDate: project.targetDate, priority: "Medium", effort: 1, status: "To Do",
  };
  const assigner = await workspace(admin, { type: "createTask", input: task });
  const assigned = await workspace(member);
  const taskId = assigned.tasks.find(item => item.title === task.title)?.id;
  assert(taskId && assigned.notifications.some(item => item.taskId === taskId && item.recipientId === visible.viewerId));
  const notificationId = assigned.notifications.find(item => item.taskId === taskId)!.id;
  assert(!assigner.notifications.some(item => item.id === notificationId));
  await checkNotificationStatus(admin, assigner);
  await checkNotificationStatus(member, assigned);
  const unread = { type: "unreadNotification", notificationId } as const;
  await workspace(member, { type: "readNotification", notificationId });
  await rejected(await post("commands", unread, admin), 403);
  await rejected(await post("commands", { ...unread, demoActorId: visible.viewerId }, admin), 400);
  const afterRead = await workspace(member);
  assert.equal(afterRead.notifications.find(item => item.id === notificationId)?.read, true);
  await checkNotificationStatus(member, afterRead);
  await workspace(member, unread);
  await workspace(admin, { type: "readAll" });
  const afterUnread = await workspace(member);
  assert.equal(afterUnread.notifications.find(item => item.id === notificationId)?.read, false);
  await checkNotificationStatus(member, afterUnread);
  console.log("Per-recipient notification status and read/unread persistence passed.");
  const before = await workspace(admin);
  await checkNotificationStatus(admin, before);
  await rejected(await post("commands", { type: "archiveRows", board: "tasks", ids: [taskId, "missing"], archived: true }, admin), 404);
  assert.deepEqual(await workspace(admin), before, "Failed batch changed persisted data");
  const comments = ["First", "Second", "Third", "Fourth"];
  await Promise.all(comments.map((body, i) => workspace(i % 2 ? admin : member, { type: "commentTask", taskId, body })));
  await workspace(member, { type: "submitTask", taskId, note: "Ready for review" });
  const review = { type: "reviewTask", taskId, decision: "approve", feedback: "" } as const;
  await workspace(member, review);
  await rejected(await post("commands", review, admin), 409, "INVALID_STATUS");
  console.log("Assignments, rejected batch rollback, concurrent comments and task review passed.");

  const organization = { organization: "Castle Integration", teamName: "Operations" };
  const adminProfile = { displayName: "Test Lead", emailNotifications: false, desktopNotifications: true };
  const memberProfile = { displayName: "Test Analyst", emailNotifications: true, desktopNotifications: false };
  await workspace(admin, { type: "updateSettings", input: { ...organization, ...adminProfile } });
  await workspace(member, { type: "updateSettings", input: memberProfile });
  await rejected(await post("commands", { type: "updateSettings", input: { organization: "Unauthorized" } }, member), 403);
  const adminSettings = (await workspace(admin)).settings;
  assert.deepEqual(adminSettings, { ...organization, ...adminProfile, email: credentials.email });
  assert.deepEqual((await workspace(member)).settings, { ...organization, ...memberProfile, email });
  console.log("Shared organization settings and separate user preferences passed.");

  const column = { id: "notes", name: "Notes", type: "text", width: 180 };
  const group = { id: "triage", name: "Triage", color: "#457a5c" };
  const rule = { id: "escalate", when: "Blocked", field: "priority", value: "High" } as const;
  await workspace(admin, { type: "setBoardColumns", board: "tasks", columns: [...before.boards.tasks.columns, column] });
  await workspace(admin, { type: "setBoardGroups", board: "tasks", groups: [group] });
  await workspace(member, { type: "setBoardRules", board: "tasks", rules: [rule] });
  const followUp = { ...task, title: "Follow up on results" };
  await workspace(admin, { type: "createTask", input: followUp, groupId: group.id, cells: { [column.id]: "Pending" } });
  const boardView = await workspace(member);
  const rowId = boardView.tasks.find(item => item.title === followUp.title)?.id;
  assert(rowId);
  assert.deepEqual(boardView.boards.tasks.columns.at(-1), column);
  assert.deepEqual(boardView.boards.tasks.groups, [group]);
  assert.equal(boardView.boards.tasks.membership[rowId], group.id);
  assert.equal(boardView.boards.tasks.cells[rowId][column.id], "Pending");
  await workspace(member, { type: "setBoardCell", board: "tasks", rowId, columnId: column.id, value: "Waiting on input" });
  await workspace(member, { type: "updateTask", taskId: rowId, input: { status: "Blocked" } });
  const automated = await workspace(admin);
  assert.equal(automated.boards.tasks.cells[rowId][column.id], "Waiting on input");
  assert.deepEqual(automated.boards.tasks.rules, [rule]);
  assert.equal(automated.tasks.find(item => item.id === rowId)?.priority, "High");
  console.log("Board columns, groups, custom cells and automated priority changes passed.");

  const changeType = (columnId:string,to:"date"|"text"|"files") =>
    workspace(admin, {type:"changeColumnType", board:"tasks", columnId, to});
  const originalDate = automated.tasks.find(item=>item.id===rowId)!.dueDate;
  const asText = await changeType("date","text");
  const dueText = asText.boards.tasks.columns.find(c=>asText.boards.tasks.variants?.[c.id]?.some(v=>v.id==="date"))!;
  assert.equal(asText.boards.tasks.cells[rowId][dueText.id],originalDate);
  await workspace(member,{type:"setBoardCell", board:"tasks", rowId, columnId:dueText.id, value:"After checkout"});
  const restoredDate = await changeType(dueText.id,"date");
  assert.equal(restoredDate.tasks.find(item=>item.id===rowId)!.dueDate,originalDate);
  assert.equal(restoredDate.boards.tasks.cells[rowId][dueText.id],undefined);
  assert.equal((await changeType("date","text")).boards.tasks.cells[rowId][dueText.id],"After checkout");
  await changeType(dueText.id,"date");
  console.log("Reversible column changes and original task deadlines passed.");

  const files = { id: "evidence", name: "Evidence", type: "files", width: 180 };
  await workspace(admin, { type: "setBoardColumns", board: "tasks", columns: [...automated.boards.tasks.columns, files] });
  const fileEndpoint = url.origin + "/api/board-files";
  async function upload(cookie: string, id: string, file: File, board: "tasks" | "projects" = "tasks") {
    const body = new FormData();
    body.set("board", board);
    body.set("rowId", id);
    body.set("columnId", files.id);
    body.append("files", file);
    const response = await fetch(fileEndpoint, {
      method: "POST", body, redirect: "error", headers: { origin: url.origin, cookie, "X-Castle-Request": "workspace" },
    });
    assert(response.ok, "File upload failed with HTTP " + response.status);
    const { workspace: updated } = workspaceEnvelope.parse(await response.json());
    const attachments = readAttachments(updated.boards[board].cells[id][files.id]);
    assert.equal(attachments.length, 1);
    assert.equal(attachments[0].name, file.name);
    return attachments[0];
  }
  const download = (cookie: string, key: string) => fetch(fileEndpoint + "?key=" + encodeURIComponent(key), {
    headers: { cookie, "X-Castle-Request": "workspace" }, redirect: "error", cache: "no-store",
  });
  const bytes = new Uint8Array([0, 1, 23, 98, 128, 255]);
  const evidence = await upload(member, rowId, new File([bytes], "Result notes 01.bin"));
  const downloaded = await download(admin, evidence.key);
  assert.equal(downloaded.status, 200);
  assert.deepEqual(new Uint8Array(await downloaded.arrayBuffer()), bytes);
  assert.equal((await download("", evidence.key)).status, 401);
  const previousFiles = await changeType(files.id,"text");
  const textId = previousFiles.boards.tasks.columns.at(-1)!.id;
  assert.equal((await download(admin,evidence.key)).status,404);
  await workspace(member,{type:"setBoardCell",board:"tasks",rowId,columnId:textId,value:"New note"});
  await changeType(textId,"files");
  assert.deepEqual(new Uint8Array(await (await download(member,evidence.key)).arrayBuffer()),bytes);

  const privateTask = { ...task, title: "Administrator review", assigneeId: ownerId };
  const created = await workspace(admin, { type: "createTask", input: privateTask });
  const privateId = created.tasks.find(item => item.title === privateTask.title)?.id;
  assert(privateId);
  const privateFile = await upload(admin, privateId, new File(["Internal review"], "Owner notes.txt"));
  const scoped = await workspace(member);
  assert(scoped.tasks.some(item => item.id === privateId));
  assert.deepEqual(readAttachments(scoped.boards.tasks.cells[privateId][files.id]), [privateFile]);
  assert.equal((await download(member, privateFile.key)).status, 200);
  const editFiles = { type: "setBoardCell", board: "tasks", rowId, columnId: files.id } as const;
  for (const forged of [privateFile, { name: "Unknown.txt", key: randomUUID() }]) {
    await rejected(await post("commands", { ...editFiles, value: JSON.stringify([evidence, forged]) }, member));
  }
  assert.deepEqual(readAttachments((await workspace(admin)).boards.tasks.cells[rowId][files.id]), [evidence]);
  await workspace(member, { ...editFiles, value: "" });
  assert(!(await workspace(admin)).boards.tasks.cells[rowId][files.id]);
  assert.equal((await download(admin, evidence.key)).status, 404);
  console.log("File upload, byte download, task visibility, forged references and removal passed.");

  function sendAttachment(cookie: string, command: unknown) {
    const body = new FormData();
    body.set("command", JSON.stringify(command));
    body.append("files", new File([bytes], "Budget.xlsx"));
    return fetch(fileEndpoint, {
      method: "POST", body, redirect: "error", headers: { origin: url.origin, cookie, "X-Castle-Request": "workspace" },
    });
  }
  async function attach(cookie: string, command: Command) {
    const response = await sendAttachment(cookie, command);
    assert.equal(response.status, 200, "Failed to attach a file on " + command.type);
    return workspaceEnvelope.parse(await response.json()).workspace;
  }
  {
    const doc = { id: "documents", name: "Doc", type: "doc", width: 150 };
    const columns = (await workspace(admin)).boards.tasks.columns;
    await workspace(admin, { type: "setBoardColumns", board: "tasks", columns: [...columns, doc] });
    const cell = { ...editFiles, columnId: doc.id, value: "Keep the original text" };
    const link = { name: "Budget", url: "https://docs.google.com/spreadsheets/d/example/edit#gid=2" };
    const saved = await attach(member, { ...cell, attachmentLinks: [link] });
    const [binary, sheet] = saved.boards.tasks.cellAttachments![rowId][doc.id];
    assert.equal(binary.name, "Budget.xlsx");
    assert.equal(sheet.url, link.url);
    assert.equal((await workspace(admin)).boards.tasks.cells[rowId][doc.id], cell.value);
    assert.deepEqual(new Uint8Array(await (await download(admin, binary.id)).arrayBuffer()), bytes);
    await rejected(await download(admin, sheet.id), 404);
    await rejected(await sendAttachment(member, { ...editFiles, value: JSON.stringify([privateFile]) }), 403);
    await rejected(await sendAttachment(member, { ...cell, demoFiles: [binary] }), 400);
    await rejected(await sendAttachment(member, { ...cell, attachmentLinks: [{ ...link, id: privateFile.key }] }), 400);
    await rejected(await sendAttachment(member, { ...cell, columnId: column.id }), 400);
    await rejected(await sendAttachment(member, { type: "deleteTasks", ids: [rowId] }), 400);
    await whileBlocked(visible.viewerId, "work", async () => {
      assert.equal((await workspace(member)).boards.tasks.cellAttachments, undefined);
      await rejected(await download(member, binary.id), 404);
      await rejected(await sendAttachment(member, cell), 403);
    });
    const replaced = await attach(admin, { ...cell, value: "", removeAttachmentIds: [binary.id] });
    const remaining = replaced.boards.tasks.cellAttachments![rowId][doc.id];
    assert.equal(remaining[0].url, sheet.url);
    assert.equal(remaining.length, 2);
    await rejected(await download(member, binary.id), 404);
    assert.equal((await download(member, remaining[1].id)).status, 200);
    await workspace(admin, { type: "setBoardColumns", board: "tasks", columns });
    await rejected(await download(admin, remaining[1].id), 404);

    const created = await attach(member, { type: "createTask", input: { ...task, title: "Attached work" } });
    const item = created.tasks.find(t => t.title === "Attached work")!;
    const submitted = await attach(member, { type: "submitTask", taskId: item.id, note: "Attached for review" });
    const submission = submitted.tasks.find(t => t.id === item.id)!.submissions[0];
    const ids = [item.itemAttachments![0].id, submission.attachments![0].id];
    assert.notEqual(ids[0], ids[1]);
    for (const id of ids) assert.equal((await download(admin, id)).status, 200);
    await workspace(admin, { type: "deleteTasks", ids: [item.id] });
    for (const id of ids) await rejected(await download(admin, id), 404);
  }
  console.log("Atomic file commands, link validation, permission checks, replacements and cleanup passed.");

  const issue = { ...firstIssue, memberId: visible.viewerId, detail: "Missing input" };
  await attach(member, { type: "createMistake", input: issue });
  const recorded = (await workspace(admin)).mistakes.find(item => item.detail === issue.detail);
  assert(recorded);
  const mistakeId = recorded.id;
  const mistakeFileId = recorded.itemAttachments![0].id;
  const reassignment = { type: "updateMistake", mistakeId, input: { ...issue, memberId: ownerId } } as const;
  await whileBlocked(visible.viewerId, "dashboard", async () => {
    assert.deepEqual((await workspace(member)).mistakes, []);
    await rejected(await download(member, mistakeFileId), 404);
    await rejected(await post("commands", reassignment, member), 403);
  });
  const changed = await workspace(member, reassignment);
  assert.equal(changed.mistakes.find(item => item.id === mistakeId)?.memberId, ownerId);
  await workspace(admin, { type: "updateMistake", mistakeId, input: { ...issue, detail: "Input received", status: "Resolved" } });
  const resolved = (await workspace(member)).mistakes.find(item => item.id === mistakeId);
  assert.equal(resolved?.status, "Resolved");
  assert.equal(resolved.detail, "Input received");
  assert.equal(resolved.createdAt, recorded.createdAt);
  assert.equal((await download(member, mistakeFileId)).status, 200);
  await workspace(member, { type: "deleteMistake", mistakeId });
  await rejected(await download(admin, mistakeFileId), 404);
  assert(!(await workspace(admin)).mistakes.some(item => item.id === mistakeId));
  console.log("Mistake creation, Overview permissions, reassignment, resolution and deletion passed.");

  await workspace(admin, { type: "createThread", projectId, title: "Results", body: "Which inputs are ready?" });
  const thread = (await workspace(member)).threads.find(item => item.title === "Results");
  assert(thread && thread.authorId === ownerId && thread.projectId === projectId);
  const reply = "@" + adminProfile.displayName + " the inputs are ready.";
  await workspace(member, { type: "replyThread", threadId: thread.id, body: reply });
  const discussion = await workspace(admin);
  const comment = discussion.threads.find(item => item.id === thread.id)?.comments[0];
  assert.equal(comment?.body, reply);
  assert.equal(comment.authorId, visible.viewerId);
  assert(discussion.notifications.some(item => item.kind === "Mention" && item.projectId === projectId && item.recipientId === ownerId));
  console.log("Project discussion, reply attribution and mention notification passed.");

  function sendUpdateFile(cookie: string, command: Extract<Command, { type: "postUpdate" }>) {
    const body = new FormData();
    body.set("command", JSON.stringify(command));
    body.append("files", new File([bytes], "Update evidence.bin"));
    return fetch(url.origin + "/api/update-files", {
      method: "POST", body, redirect: "error", headers: { origin: url.origin, cookie, "X-Castle-Request": "workspace" },
    });
  }
  async function uploadUpdate(cookie: string, command: Extract<Command, { type: "postUpdate" }>) {
    const response = await sendUpdateFile(cookie, command);
    assert(response.ok, "Update upload failed with HTTP " + response.status);
    return workspaceEnvelope.parse(await response.json()).workspace;
  }

  const taskFeed = { board: "tasks", rowId } as const;
  const projectFeed = { board: "projects", rowId: projectId } as const;
  for (const target of [taskFeed, projectFeed]) {
    const updates = (state: Workspace) => target.board === "projects"
      ? state.threads.filter(item => item.projectId === target.rowId)
      : state.tasks.find(item => item.id === target.rowId)?.comments ?? [];
    const body = "Progress on " + target.board;
    await workspace(admin, { type: "postUpdate", ...target, body });
    const root = updates(await workspace(member)).find(item => item.body === body);
    assert(root && root.authorId === ownerId && !root.seenBy?.includes(visible.viewerId));
    const seen: Command = { type: "seeUpdates", ...target, updateIds: [root.id] };
    const like = { type: "toggleUpdateLike", ...target, updateId: root.id } as const;
    await workspace(member, seen);
    await workspace(member, seen);
    await workspace(member, like);
    const reacted = updates(await workspace(admin)).find(item => item.id === root.id);
    assert.equal(reacted?.seenBy?.filter(id => id === visible.viewerId).length, 1);
    assert.deepEqual(reacted?.likedBy, [visible.viewerId]);
    await workspace(member, like);

    const respond = { type: "postUpdate", ...target, parentId: root.id, body: "Ready to check." } as const;
    await workspace(member, respond);
    await uploadUpdate(member, { ...respond, body: "See attached evidence." });
    const state = await workspace(admin);
    const updated = updates(state).find(item => item.id === root.id);
    assert(updated && !updated.likedBy?.includes(visible.viewerId));
    const replies = "comments" in updated ? updated.comments
      : updates(state).filter(item => "parentId" in item && item.parentId === root.id);
    assert.equal(replies.length, 2);
    assert(replies.every(item => item.authorId === visible.viewerId) && replies.some(item => item.body === respond.body));
    const attachment = replies.find(item => item.body === "See attached evidence.")?.attachments?.[0];
    assert(attachment?.downloadable && attachment.name === "Update evidence.bin");
    const file = await download(admin, attachment.id);
    assert.equal(file.status, 200);
    assert.deepEqual(new Uint8Array(await file.arrayBuffer()), bytes);
  }
  const restricted = { board: "tasks", rowId: privateId } as const;
  const privatePost = { type: "postUpdate", ...restricted, body: "Private check" } as const;
  const hidden = (await uploadUpdate(admin, privatePost)).tasks.find(item => item.id === privateId)
    ?.comments.find(item => item.body === privatePost.body);
  const hiddenFile = hidden?.attachments?.[0];
  assert(hidden && hiddenFile?.downloadable);
  assert.equal((await download(admin, hiddenFile.id)).status, 200);
  await whileBlocked(visible.viewerId, "work", async () => {
    const blocked = await workspace(member);
    assert.deepEqual(blocked.tasks, []);
    assert(!blocked.boards.tasks.cells[privateId]);
    assert(blocked.threads.some(item => item.id === thread.id));
    for (const key of [privateFile.key, hiddenFile.id]) assert.equal((await download(member, key)).status, 404);
    await rejected(await post("commands", privatePost, member), 403);
    await rejected(await post("commands", { type: "toggleUpdateLike", ...restricted, updateId: hidden.id }, member), 403);
    await rejected(await post("commands", { type: "seeUpdates", ...restricted, updateIds: [hidden.id] }, member), 403);
    await rejected(await post("commands", { type: "deleteTasks", ids: [taskId] }, member), 403);
    await rejected(await post("commands", { type: "setBoardRules", board: "tasks", rules: [] }, member), 403);
  });
  assert.equal((await download(member, hiddenFile.id)).status, 200);
  await rejected(await post("commands", { ...privatePost, ...taskFeed, parentId: hidden.id }, admin), 404);
  await rejected(await post("commands", { ...privatePost, ...taskFeed, demoFiles: [hiddenFile] }, member), 400);
  console.log("Project and task updates, replies, likes, read receipts and scoped attachment downloads passed.");

  const lead = { role: "Manager", name: "Task Lead", email: "task-lead@castle.example", projectId } as const;
  const leadInvite = (await workspace(admin, { type: "inviteUser", input: lead }))
    .invitations.find(item => item.email === lead.email);
  assert(leadInvite);
  const managerSession = await session(await post("auth", {
    type: "join", email: lead.email, token: await invitationLink(admin, leadInvite.id), password: testPassword(15),
  }));
  const outsideProject = (await workspace(admin)).projects.find(item => item.name === "Private");
  assert(outsideProject);
  const outside = (await workspace(admin, {
    type: "createTask", input: { ...privateTask, title: "Restricted task", projectId: outsideProject.id },
  })).tasks.find(item => item.title === "Restricted task");
  assert(outside);
  const copied = await workspace(admin, { type: "duplicateRows", board: "tasks", ids: [privateId] });
  const copyId = copied.tasks.find(item => item.title === privateTask.title + " (copy)")?.id;
  assert(copyId);
  const remove = (...ids: string[]) => ({ type: "deleteTasks" as const, ids });
  await rejected(await post("commands", remove(privateId, "missing"), managerSession), 404);
  await rejected(await post("commands", remove(privateId, "missing"), admin), 404);
  assert.deepEqual(await workspace(admin), copied, "A failed task deletion changed the database");
  await workspace(managerSession, remove(privateId));
  const remaining = await workspace(admin);
  assert(!remaining.tasks.some(item => item.id === privateId));
  assert(!remaining.notifications.some(item => item.taskId === privateId));
  assert(!remaining.activity.some(item => item.taskId === privateId));
  assert.equal((await download(admin, hiddenFile.id)).status, 404);
  assert.equal((await download(admin, privateFile.key)).status, 200, "A shared file was removed early");
  await workspace(member, remove(copyId, outside.id));
  assert.equal((await download(admin, privateFile.key)).status, 404);

  // Standalone tasks follow Tasks access even when ownership and assignment differ.
  const managerId = (await workspace(managerSession)).viewerId;
  await verifyMessenger(url.origin, admin, member, managerSession);
  const selfInput = { ...standalone, title: "Employee's own work", assigneeId: visible.viewerId };
  await rejected(await post("commands", { type: "createTask", input: { ...selfInput, standaloneOwnerId: managerId } }, member), 400);
  const self = (await workspace(member, { type: "createTask", input: selfInput }))
    .tasks.find(item => item.title === selfInput.title)!;
  assert.equal(self.projectId, null);
  await workspace(member, { type: "updateTask", taskId: self.id, input: { status: "In Progress" } });
  const personalFile = await upload(member, self.id, new File([bytes], "Personal.bin"));
  const managerView = await workspace(managerSession);
  assert(managerView.tasks.some(item => item.id === self.id && item.standaloneOwnerId === visible.viewerId));
  assert(managerView.activity.some(item => item.taskId === self.id));
  assert(managerView.boards.tasks.cells[self.id]);
  assert.equal((await download(managerSession, personalFile.key)).status, 200);
  assert.equal((await download(admin, personalFile.key)).status, 200);
  await workspace(member, { type: "updateTask", taskId: self.id, input: { assigneeId: managerId } });

  await workspace(admin, { type: "updateTask", taskId: firstId, input: { assigneeId: managerId } });
  assert((await workspace(managerSession)).tasks.some(item => item.id === firstId && item.standaloneOwnerId === ownerId));
  const delegated = (await workspace(managerSession, { type: "createTask", input: { ...selfInput, title: "Delegated work" } }))
    .tasks.find(item => item.title === "Delegated work")!;
  assert.equal(delegated.standaloneOwnerId, managerId);
  await whileBlocked(managerId, "work", async () => {
    assert.deepEqual((await workspace(managerSession)).tasks, []);
    await rejected(await post("commands", remove(delegated.id, self.id), managerSession), 403);
    assert.equal((await download(managerSession, personalFile.key)).status, 404);
  });
  const posted = await uploadUpdate(member, { type: "postUpdate", board: "tasks", rowId: delegated.id, body: "Ready for review." });
  const attachment = posted.tasks.find(item => item.id === delegated.id)?.comments[0]?.attachments?.[0];
  assert(attachment?.downloadable);
  assert.equal((await download(managerSession, attachment.id)).status, 200);
  await workspace(managerSession, { type: "updateTask", taskId: delegated.id, input: { assigneeId: ownerId } });
  const reassigned = await workspace(member);
  assert(reassigned.tasks.some(item => item.id === delegated.id && item.assigneeId === ownerId));
  assert(reassigned.notifications.every(item => item.recipientId === visible.viewerId));
  await checkNotificationStatus(member, reassigned);
  assert.equal((await download(member, attachment.id)).status, 200);
  await workspace(member, { type: "commentTask", taskId: delegated.id, body: "Following up" });
  assert((await workspace(managerSession)).tasks.some(item => item.id === delegated.id));
  console.log("Standalone creation before any project, assignment, edits and file access passed.");

  const checkProjectDeletion = async () => {
    const erase = (ids: string[], taskIds: string[]) => ({ type: "deleteProjects" as const, ids, taskIds });
    const original = await workspace(admin);
    const linked = { id: "related", name: "Related tasks", type: "connect", width: 180 };
    await workspace(admin, { type: "setBoardColumns", board: "projects",
      columns: [...original.boards.projects.columns, files, linked] });
    const makeProject = async (name: string) => {
      const state = await workspace(managerSession, { type: "createProject",
        input: { ...project, name, memberIds: [ownerId, visible.viewerId] } });
      return state.projects.find(item => item.name === name)!.id;
    };
    const target = await makeProject("Temporary review");
    const empty = await makeProject("Temporary empty project");
    const sharedFile = await upload(admin, target, new File([bytes], "Shared project.bin"), "projects");
    const duplicate = await workspace(admin, { type: "duplicateRows", board: "projects", ids: [target] });
    const keep = duplicate.projects.find(item => item.name === "Temporary review (copy)")!.id;
    const makeTask = async (title: string) => {
      const state = await workspace(admin, { type: "createTask", groupId: group.id, input: { ...task, title, projectId: target } });
      return state.tasks.find(item => item.title === title)!.id;
    };
    const active = await makeTask("Temporary active task");
    const archived = await makeTask("Temporary archived task");
    const taskFile = await upload(admin, active, new File([bytes], "Temporary task.bin"));
    await workspace(admin, { type: "archiveRows", board: "tasks", ids: [archived], archived: true });
    await workspace(admin, { type: "setBoardCell", board: "projects", rowId: keep, columnId: linked.id,
      value: packList([active, rowId]) });
    const posted = await uploadUpdate(member, { type: "postUpdate", board: "projects", rowId: target, body: "Temporary update" });
    const updateFile = posted.threads.find(item => item.projectId === target)?.attachments[0];
    assert(updateFile?.downloadable);

    const invite = async (name: string) => {
      const email = name + "@castle.example";
      const state = await workspace(admin, { type: "inviteUser", input: { role: "Employee", email, name, projectId: target } });
      return state.invitations.find(item => item.email === email)!;
    };
    const redeem = async (email: string, token: string) =>
      session(await post("auth", { type: "join", email, token, password: testPassword() }));
    const accepted = await invite("accepted");
    const acceptedSession = await redeem(accepted.email, await invitationLink(admin, accepted.id));
    const pending = await invite("pending");
    const pendingToken = await invitationLink(admin, pending.id);
    const revoked = await invite("revoked");
    const ids = [target, empty];
    const children = [active, archived];
    await whileBlocked(visible.viewerId, "projects", async () => {
      const blocked = await workspace(member);
      assert(blocked.tasks.some(item => item.id === active));
      assert.deepEqual(blocked.threads, []);
      assert.equal((await download(member, updateFile.id)).status, 404);
      assert.equal((await download(member, taskFile.key)).status, 200);
      await rejected(await post("commands", erase(ids, children), member), 403);
    });
    await whileBlocked(managerId, "work", async () => {
      assert.equal((await download(managerSession, updateFile.id)).status, 200);
      assert.equal((await download(managerSession, taskFile.key)).status, 404);
      await rejected(await post("commands", erase(ids, children), managerSession), 403);
    });
    const snapshot = await workspace(admin, { type: "revokeInvitation", invitationId: revoked.id });
    assert(snapshot.tasks.some(item => item.id === archived && item.archived));
    assert.deepEqual(snapshot.mistakes, logged.mistakes);
    assert(snapshot.notifications.some(item => item.projectId === target));
    assert(snapshot.activity.some(item => item.projectId === target));
    assert.equal(snapshot.boards.projects.cells[keep][linked.id], packList([active, rowId]));
    const invitedMember = await workspace(acceptedSession);
    assert.deepEqual(invitedMember.projects, snapshot.projects);
    assert(invitedMember.projects.find(item => item.id === target)?.memberIds.includes(invitedMember.viewerId));
    for (const key of [taskFile.key, updateFile.id, sharedFile.key]) {
      assert.equal((await download(admin, key)).status, 200);
    }

    await rejected(await post("commands", erase([target, "missing"], children), admin), 404);
    for (const stale of [[active], [active, rowId], [...children, rowId], [...children, firstId]]) {
      await rejected(await post("commands", erase(ids, stale), managerSession), 409, "STALE_PROJECT");
    }
    assert.deepEqual(await workspace(admin), snapshot, "A rejected project deletion changed the workspace");
    await workspace(managerSession, erase(ids, children));
    const result = await workspace(admin);
    assert.deepEqual(result.tasks.filter(item => item.projectId === null),
      snapshot.tasks.filter(item => item.projectId === null), "Project deletion changed standalone tasks");
    assert(!result.projects.some(item => ids.includes(item.id)));
    assert(!result.tasks.some(item => item.projectId === target || children.includes(item.id)));
    assert.deepEqual(result.mistakes, snapshot.mistakes, "Project deletion changed standalone mistakes");
    assert(!result.threads.some(item => item.projectId === target));
    for (const item of [...result.notifications, ...result.activity]) {
      assert(!ids.includes(item.projectId ?? "") && !children.includes(item.taskId ?? ""));
    }
    assert.deepEqual(result.employees, snapshot.employees);
    assert.deepEqual(result.invitations, snapshot.invitations.map(item => {
      const next = { ...item };
      if (next.projectId === target) delete next.projectId;
      return next;
    }));
    assert.equal(result.boards.projects.cells[keep][linked.id], packList([rowId]));
    assert(!result.boards.projects.cells[target] && !result.boards.tasks.cells[active]);
    assert(!children.some(id => result.boards.tasks.membership[id]));
    for (const key of [taskFile.key, updateFile.id]) assert.equal((await download(admin, key)).status, 404);
    assert.deepEqual(new Uint8Array(await (await download(admin, sharedFile.key)).arrayBuffer()), bytes);
    const joined = await redeem(pending.email, pendingToken);
    for (const cookie of [acceptedSession, joined]) {
      const account = await workspace(cookie);
      assert.deepEqual(account.projects, result.projects);
      assert(!account.projects.some(item => item.memberIds.includes(account.viewerId)));
      assert.equal((await post("auth", { type: "logout" }, cookie)).status, 200);
    }
    await workspace(admin, erase([keep], []));
    assert.equal((await download(admin, sharedFile.key)).status, 404);
    assert.deepEqual((await workspace(admin)).projects, original.projects);
    console.log("Project deletion, stale task checks, invitation retention and attachment cleanup passed.");
  };
  await checkProjectDeletion();
  assert.deepEqual(new Uint8Array(await (await download(member, personalFile.key)).arrayBuffer()), bytes);
  await workspace(managerSession, remove(delegated.id));
  assert.equal((await download(admin, attachment.id)).status, 404);

  await verifyMemberAccess({ origin: url.origin, admin, ownerId, member, memberId: visible.viewerId,
    manager: managerSession, workspace, session, invitationLink, rejected });

  const checkBoardImport = async () => {
    const initial = await workspace(member);
    const groupId = randomUUID();
    const row = {
      id: "first", groupId, cells: { name: "核对房源 🏠", city: "北京" },
      updates: [{ body: "原始记录" }, { body: "已核对", parentIndex: 0 }],
    };
    const second = { id: "second", groupId, cells: { name: "更新照片", city: "上海" } };
    const batch: Command = {
      type: "importBoard", id: randomUUID(), name: "房源清单", shared: false,
      columns: [
        { id: "name", type: "text", name: "地址", width: 300 },
        { id: "city", type: "text", name: "城市", width: 150 },
      ],
      groups: [{ id: groupId, name: "待审核", color: "#6540ab" }], rows: [row, second],
    };
    await rejected(await post("commands", { ...batch, rows: [row, { ...second, groupId: "missing" }] }, member), 404);
    assert.deepEqual(await workspace(member), initial, "Failed import persisted a partial board");

    await workspace(member, batch);
    const current = await workspace(member);
    const board = current.boards.standalone?.find(item => item.id === batch.id);
    assert(board);
    assert.deepEqual({ type: batch.type, ...board }, { ...batch, shared: true, ownerId: initial.viewerId });
    assert(current.boardMentionIds?.includes(initial.viewerId));
    assert(current.taskAssigneeIds?.includes(managerId));
    assert.deepEqual(current, {
      ...initial, boardMentionIds: current.boardMentionIds, taskAssigneeIds: current.taskAssigneeIds,
      boards: { ...initial.boards, standalone: [board] },
    });
    assert.deepEqual((await workspace(admin)).boards.standalone, [board]);
    assert.deepEqual((await workspace(managerSession)).boards.standalone, [board]);
    const edit = { type: "editBoardItem", boardId: batch.id, rowId: row.id, columnId: "city", value: "广州" } as const;
    await rejected(await post("commands", { ...edit, boardId: randomUUID() }, managerSession), 404);
    await rejected(await post("commands", batch, member), 409, "DUPLICATE_IMPORT");
    assert.deepEqual(await workspace(member), current, "Rejected changes affected the stored data");

    const boardId = randomUUID();
    await workspace(member, { ...batch, id: boardId, shared: true });
    await workspace(managerSession, { ...edit, boardId });
    await workspace(managerSession, { type: "addBoardItem", boardId, groupId, name: "第三项" });
    const rename = { type: "renameBoard", boardId, name: "共享房源" } as const;
    await workspace(managerSession, rename);
    const reloaded = (await workspace(member)).boards.standalone!;
    assert.deepEqual(reloaded[0], board);
    assert.equal(reloaded[1].name, rename.name);
    assert.equal(reloaded[1].ownerId, initial.viewerId);
    assert.deepEqual(reloaded[1].rows.map(item => item.cells.city), ["广州", "上海", undefined]);
    assert.equal(reloaded[1].rows[2].groupId, groupId);
    assert.deepEqual((await workspace(managerSession)).boards.standalone, reloaded);
    console.log("Independent board imports, Unicode, rollback and scoped edits passed.");

    const change = (action: BoardAction, revision?: number): Command => ({type:"changeBoard",boardId,action,revision});
    const readShared = async (cookie = member) => (await workspace(cookie)).boards.standalone!.find(item => item.id === boardId)!;
    const column = {id:"status",name:"状态",type:"label",width:145,options:["进行中","已完成"],colors:["#0785bc","#067536"]};
    const add = change({kind:"addColumn",column}, reloaded[1].revision);
    await rejected(await post("commands", {...add,boardId:randomUUID()},managerSession),404);
    await workspace(managerSession,add);
    await rejected(await post("commands",change({kind:"deleteItems",rowIds:[row.id]},reloaded[1].revision),member),409,"STALE_BOARD");
    await workspace(managerSession, change({kind:"setCells",rowIds:[row.id,second.id],columnId:"status",value:"进行中"}));
    await workspace(member, change({kind:"updateColumn",column:{...column,options:["待审核","已完成"]},labelMap:{"进行中":"待审核"}}));
    const grouped = randomUUID();
    await workspace(admin, change({kind:"addGroup",group:{id:grouped,name:"新分组",color:"#cc21ad"}}));
    await workspace(managerSession, change({kind:"saveItem",name:"检查资料",cells:{status:"已完成"},parentId:row.id}));
    await workspace(managerSession, change({kind:"moveItems",rowIds:[row.id],groupId:grouped}));
    // Independent replies must survive concurrent saves and retain the imported thread.
    await Promise.all([member,managerSession].map((cookie,i) =>
      workspace(cookie,change({kind:"postUpdate",rowId:row.id,body:"Reply " + i,parentIndex:0}))));
    await workspace(managerSession, change({kind:"archiveItems",rowIds:[row.id]}));
    const persisted = await readShared();
    const parent = persisted.rows.find(item => item.id === row.id)!;
    const child = persisted.rows.find(item => item.parentId === row.id)!;
    assert(parent.archived && child.archived && child.archivedWithParent);
    assert.equal(parent.cells.status,"待审核");
    assert.equal(child.groupId,grouped);
    assert.equal(child.cells.status,"已完成");
    assert.deepEqual(parent.updates!.slice(0,2),row.updates);
    const replies = parent.updates!.slice(2);
    assert.deepEqual(replies.map(reply => reply.body).sort(),["Reply 0","Reply 1"]);
    assert(replies.every(reply => reply.parentIndex === 0 && reply.authorName && reply.createdAt));
    await rejected(await post("commands",change({kind:"restoreItems",rowIds:[child.id]}),member),409,"ARCHIVED");
    await workspace(member,change({kind:"restoreItems",rowIds:[row.id]}));
    assert((await readShared()).rows.every(item => !item.archived));

    const saveItem = { type: "changeBoard", boardId, action: {
      kind: "saveItem", name: parent.cells.name, rowId: parent.id, groupId: grouped, cells: {},
    } } as const;
    await rejected(await sendAttachment(member, change({ kind: "deleteItems", rowIds: [parent.id] })), 400);
    await attach(member, saveItem);
    const savedFile = (await readShared(managerSession)).rows.find(item => item.id === parent.id)?.itemAttachments?.[0];
    assert(savedFile?.downloadable);
    assert.deepEqual(new Uint8Array(await (await download(managerSession, savedFile.id)).arrayBuffer()), bytes);
    await workspace(member, { ...saveItem, removeAttachmentIds: [savedFile.id] });
    await rejected(await download(managerSession, savedFile.id), 404);

    const feed = { board: "standalone", boardId, rowId: row.id } as const;
    const recipient = (await workspace(managerSession)).employees.find(p=>p.id===managerId)!;
    const postFile = { type: "postUpdate", ...feed, body: "@"+recipient.name+" 入住资料" } as const;
    const updates = async () => (await readShared(admin)).rows.find(item => item.id === row.id)!.updates!;
    await rejected(await sendUpdateFile(managerSession, { ...postFile, boardId: randomUUID() }), 404);
    await uploadUpdate(member, postFile);
    const mentioned = await workspace(managerSession);
    const notice = mentioned.notifications.find(n=>n.boardId===boardId && n.rowId===row.id);
    assert(notice?.updateId);
    await checkNotificationStatus(managerSession,mentioned);
    const root = (await updates()).at(-1);
    const file = root?.attachments?.[0];
    assert(root?.id && root.authorId === initial.viewerId && file?.downloadable);
    const managerProfile = (await workspace(admin)).employees.find(p => p.id === managerId)!;
    const pages = managerProfile.pageAccess ?? {};
    const access = { type: "setPageAccess", employeeId: managerId, revision: managerProfile.accessRevision ?? 0 } as const;
    await workspace(admin, { ...access, pageAccess: { ...pages, board: false, assistant: false } });
    await rejected(await post("ai", question, managerSession), 403, "FORBIDDEN");
    await rejected(await post("commands", rename, managerSession), 403);
    await rejected(await post("commands", add, managerSession), 403);
    const denied = await workspace(managerSession);
    assert.equal(denied.boards.standalone, undefined);
    assert.equal(denied.taskAssigneeIds, undefined);
    assert(!denied.notifications.some(item => item.id === notice.id));
    await checkNotificationStatus(managerSession, denied);
    assert.equal((await download(managerSession, file.id)).status, 404);
    await rejected(await sendUpdateFile(managerSession, postFile), 403);
    await workspace(admin, { ...access, revision: access.revision + 1, pageAccess: pages });
    const allowed = await workspace(managerSession);
    assert.equal(allowed.boards.standalone?.length, 2);
    assert(allowed.notifications.some(item => item.id === notice.id));
    await checkNotificationStatus(managerSession, allowed);
    await workspace(managerSession,{type:"readNotification",notificationId:notice.id});
    const contents = await download(managerSession, file.id);
    assert.equal(contents.status, 200);
    assert.deepEqual(new Uint8Array(await contents.arrayBuffer()), bytes);
    await rejected(await post("commands", { ...postFile, demoFiles: [file] }, member), 400);
    await rejected(await sendUpdateFile(member, { ...postFile, demoFiles: [file] }), 400);
    await workspace(managerSession, { type: "seeUpdates", ...feed, updateIds: [root.id] });
    await workspace(managerSession, { type: "toggleUpdateLike", ...feed, updateId: root.id });
    await uploadUpdate(managerSession, { ...postFile, parentId: root.id, body: "已收到" });
    const thread = await updates();
    const reacted = thread.at(-2)!;
    const reply = thread.at(-1)!;
    assert.equal(reacted.id, root.id);
    assert(reacted.seenBy?.includes(managerId));
    assert.deepEqual(reacted.likedBy, [managerId]);
    assert.equal(reply.parentIndex, thread.length - 2);
    assert.equal(reply.authorId, managerId);
    const responseFile = reply.attachments?.[0];
    assert(responseFile?.downloadable && responseFile.id !== file.id);
    assert.equal((await download(member, responseFile.id)).status, 200);
    await workspace(member, change({ kind: "archiveItems", rowIds: [row.id] }));
    const hidden = await workspace(managerSession);
    assert(!hidden.notifications.some(n=>n.id===notice.id));
    await checkNotificationStatus(managerSession,hidden);
    assert.equal((await download(member, file.id)).status, 404);
    await workspace(member, change({ kind: "restoreItems", rowIds: [row.id] }));
    const restored = await workspace(managerSession);
    assert(restored.notifications.find(n=>n.id===notice.id)?.read);
    await checkNotificationStatus(managerSession,restored);
    assert.equal((await download(member, file.id)).status, 200);

    // A copy keeps the files accessible to Board members until their final links are deleted.
    const copyId = randomUUID();
    const withCopy = await workspace(member, change({ kind: "duplicateBoard", id: copyId, name: "Workspace Copy" }));
    const onlyCopy = await workspace(member, change({ kind: "deleteItems", rowIds: [row.id] }));
    assert.deepEqual(unlinkedFiles(withCopy, onlyCopy), []);
    assert.equal((await download(member, file.id)).status, 200);
    assert.equal((await download(managerSession, file.id)).status, 200);
    assert.equal((await download(managerSession, responseFile.id)).status, 200);
    const removed = await workspace(member, { type: "changeBoard", boardId: copyId, action: { kind: "deleteBoard" } });
    assert.deepEqual(new Set(unlinkedFiles(onlyCopy, removed)), new Set([file.id, responseFile.id]));
    assert.equal((await download(member, file.id)).status, 404);
    console.log("Board updates, likes, reads, replies, file permissions and shared attachment retention passed.");
    const emptyId = randomUUID();
    await workspace(member,{type:"createBoard",id:emptyId,name:"Empty",shared:false});
    assert.deepEqual((await workspace(admin)).boards.standalone!.find(item => item.id === emptyId)?.rows,[]);
    await workspace(member,{type:"changeBoard",boardId:emptyId,action:{kind:"deleteBoard"}});
    assert(!(await workspace(member)).boards.standalone!.some(item => item.id === emptyId));
    console.log("Live board columns, groups, subitems, bulk edits, revision conflicts and concurrent replies passed.");

    const rule = {
      id: randomUUID(), name: "Verify item", enabled: true,
      trigger: { kind: "changed", columnId: column.id, value: column.options[1] },
      action: { kind: "task", recipientId: managerId, title: "Verify {item}", priority: "High", dueDays: 2, effort: 3 },
    } as const;
    const revision = (await readShared()).revision ?? 0;
    await workspace(member, change({ kind: "setAutomations", automations: [rule] }, revision));
    await rejected(await post("commands", change({ kind: "setAutomations", automations: [] }, revision), admin), 409, "STALE_BOARD");
    assert.deepEqual((await readShared(managerSession)).automations, [rule]);
    await whileBlocked(initial.viewerId, "work", async () => {
      assert.equal((await readShared()).automations, undefined);
      assert(!(await workspace(admin)).taskAssigneeIds?.includes(initial.viewerId));
      await rejected(await post("commands", change({ kind: "setAutomations", automations: [] }, revision + 1), member), 403);
    });

    // Both requests are valid writes. Only the first enters the target status.
    const transition = { type: "editBoardItem", boardId, rowId: second.id, columnId: column.id, value: rule.trigger.value } as const;
    const before = await workspace(managerSession);
    await Promise.all([admin, member].map(cookie => workspace(cookie, transition)));
    const after = await workspace(managerSession);
    const savedBoard = after.boards.standalone!.find(item => item.id === boardId)!;
    assert.equal(savedBoard.rows.find(item => item.id === second.id)?.cells.status, transition.value);
    assert.equal(savedBoard.revision, revision + 3);
    assert.equal(after.tasks.length, before.tasks.length + 1);
    const assignment = after.tasks.find(task => task.boardSource?.boardId === boardId && task.boardSource.rowId === second.id);
    assert(assignment);
    assert.equal(assignment.assigneeId, managerId);
    assert.equal(assignment.title, "Verify " + second.cells.name);
    assert.equal(assignment.status, "To Do");
    assert.equal(assignment.projectId, null);
    assert.equal(after.notifications.length, before.notifications.length + 1);
    const alerts = after.notifications.filter(item => item.taskId === assignment.id);
    assert.equal(alerts.length, 1);
    assert.equal(alerts[0].kind, "Assignment");
    assert.equal(alerts[0].read, false);
    await checkNotificationStatus(managerSession, after);
    const writer = await workspace(admin);
    assert.deepEqual(writer.tasks.find(task => task.id === assignment.id), assignment);
    assert(!writer.notifications.some(item => item.taskId === assignment.id));
    console.log("Board automation permissions, concurrent transitions and persisted task assignments passed.");
  };
  await checkBoardImport();

  const currentAdmin = await workspace(admin);
  const toAdmin = { type: "grantAdministrator", employeeId: managerId, confirmed: true,
    revision: currentAdmin.employees.find(person => person.id === managerId)!.accessRevision ?? 0 } as const;
  await rejected(await post("commands", toAdmin, managerSession), 403);
  await rejected(await post("commands", { ...toAdmin, confirmed: false }, admin), 400);
  await workspace(admin, toAdmin);
  const coAdmin = await workspace(managerSession);
  for (const id of [managerId, ownerId]) {
    assert.equal(coAdmin.employees.find(p => p.id === id)?.role, "Administrator");
  }
  assert.deepEqual(coAdmin.boards.standalone, currentAdmin.boards.standalone);
  assert.deepEqual(coAdmin.invitations, currentAdmin.invitations);
  await checkNotificationStatus(managerSession, coAdmin);
  const audit = await fetch(url.origin + "/api/access", {
    method: "POST", body: JSON.stringify({ type: "history" }),
    headers: { origin: url.origin, cookie: managerSession, "Content-Type": "application/json", "X-Castle-Request": "workspace" },
  });
  assert.equal(audit.status, 200);
  assert.equal((await audit.json()).events[0].detail, "Manager → Administrator");
  const toManager = { ...toAdmin, type: "revokeAdministrator", revision: toAdmin.revision + 1 } as const;
  await rejected(await post("commands", toManager, managerSession), 403);
  await rejected(await post("commands", { ...toManager, employeeId: ownerId }, managerSession), 403);
  const restoredRoles = await workspace(admin, toManager);
  assert.equal(restoredRoles.employees.find(p => p.id === managerId)?.role, "Manager");
  await rejected(await get(managerSession), 401, "SIGN_IN_REQUIRED");
  console.log("Second administrator promotion, access to workspace boards, protected owner and role restoration passed.");

  assert.equal((await post("auth", { type: "logout" }, managerSession)).status, 200);
  console.log("Atomic task deletion, project access, shared files and update cleanup passed.");

  for (const cookie of [member, admin]) {
    assert.equal((await post("auth", { type: "logout" }, cookie)).status, 200);
    await rejected(await get(cookie), 401, "SIGN_IN_REQUIRED");
    await rejected(await get(cookie, "notifications/status"), 401);
  }
  // Longer passwords from before the new limit still reach credential verification.
  await rejected(await post("auth", { type: "login", ...credentials, password: testPassword(128) }), 401, "INVALID_CREDENTIALS");
  const fresh = await session(await post("auth", { type: "login", ...credentials }));
  const reopened = await workspace(fresh);
  assert.equal(reopened.tasks.find(item => item.id === firstId)?.projectId, null);
  assert.equal(reopened.tasks.find(item => item.id === self.id)?.status, "In Progress");
  assert.deepEqual(reopened.settings, adminSettings);
  assert.equal(reopened.boards.tasks.cells[rowId][column.id], "Waiting on input");
  assert.deepEqual(reopened.threads.find(item => item.id === thread.id)?.comments[0], comment);
  assert.deepEqual(reopened.mistakes, logged.mistakes);
  const saved = reopened.tasks.find(item => item.id === taskId);
  assert.equal(saved?.status, "Done");
  assert.deepEqual(saved.comments.map(item => item.body).sort(), comments.sort(), "A concurrent update was lost");
  await verifyPasswords({ admin: fresh, ownerId, get, post, workspace, session, rejected, invitationLink });
  assert.equal((await post("auth", { type: "logout" }, fresh)).status, 200);
  console.log("Session revocation, sign-in and persisted changes passed.");
}

verify().catch((error: unknown) => {
  // Keep request bodies, session cookies and raw responses out of logs.
  console.error(error instanceof assert.AssertionError ? error.message : "PostgreSQL integration check failed. Check the server and test URL.");
  process.exitCode = 1;
});
