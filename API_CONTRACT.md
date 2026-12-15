# Castle API contract

Castle uses a role-scoped workspace snapshot and a fixed set of typed commands. Both endpoint paths are fixed in the Next.js server. A client can never supply an upstream URL. The source of truth for fields, enum values, lengths and required properties is [src/lib/domain.ts](src/lib/domain.ts).

## Endpoints

| Browser route | NestJS endpoint under the configured API prefix | Request | Successful response |
| --- | --- | --- | --- |
| `GET /api/workspace` | `GET /workspace` | Authenticated session | Browser receives `{ mode, workspace: Workspace }`. NestJS returns a `Workspace`. |
| `POST /api/commands` | `POST /commands` | One JSON `Command` | Same response shapes as GET, containing the complete authorized state after the transaction. |

In API mode the server validates each NestJS response, even after a mutation. Requests carry `Content-Type: application/json` for POST and expect JSON. `viewerId` must identify an employee present in the returned workspace. Reports and lists derive from this same snapshot. The API must compute access to each collection for the authenticated viewer before responding.

## Read model

| Type | Fields |
| --- | --- |
| Workspace | viewerId, employees, projects, tasks, mistakes, boards, notifications, threads, activity, settings, invitations |
| Employee | id, name, role, title, team, email, initials, color, optional emailNotifications and desktopNotifications |
| ProjectInput | name, description, ownerId, memberIds, targetDate, color, optional status and priority |
| Project | All ProjectInput fields plus id and optional archived, createdAt, updatedAt |
| TaskInput | title, description, projectId, assigneeId, priority, dueDate, effort in hours, status |
| Task | All TaskInput fields plus id, subtasks, comments, attachments, activity, submissions, createdAt, updatedAt, optional completedAt and archived |
| MistakeInput | projectId, memberId, dateFound (ISO calendar date), detail (1–8,000 characters), severity (Low, Medium or High), status (Open or Resolved), repeat (boolean), optional HTTP or HTTPS link and evidenceLink |
| Mistake | All MistakeInput fields plus id, createdAt and updatedAt |
| BoardData | columns, groups, cells by row then column ID, membership by row ID, order of row IDs, rules |
| BoardColumn | id, name, type, width in pixels, optional options, formula and builtin |
| BoardGroup | id, name, color |
| BoardRule | id, when (status), field (priority, person or date), value (priority name, employee ID or string containing a day offset from 0 through 365) |
| Subtask | id, title, done |
| Comment | id, authorId, body, createdAt, optional attachment metadata array |
| Attachment | id, name, size label, createdAt |
| Submission | id, authorId, note, createdAt, optional attachment filename |
| Activity | id, actorId, text, createdAt, optional projectId and taskId |
| Notification | id, recipientId, kind, title, body, read, createdAt, optional taskId and projectId |
| DiscussionThread | id, projectId, title, authorId, body, createdAt, comments, attachments |
| Settings | displayName, email, organization, teamName, emailNotifications, desktopNotifications |

IDs are opaque strings. Deadline and target dates are ISO calendar dates. Timestamps include a time zone. Status values are `To Do`, `In Progress`, `Blocked`, `In Review`, and `Done`. Priority values are `Low`, `Medium`, and `High`. Roles are `Administrator`, `Manager`, and `Employee`. Notification kinds are `Assignment`, `Mention`, `Reminder`, and `Review request`.

## Mutations

Send the discriminator in a string field named `type`. The body also contains the fields listed below. Optional fields are marked with `?`.

| type | Command fields | Expected action |
| --- | --- | --- |
| createProject | input: ProjectInput, groupId?, cells? | Validate membership and create the project, owner notification and activity entry. |
| updateProject | projectId, input: Partial<ProjectInput> | Apply only supplied fields. Retain membership for owners and anyone assigned to a task. |
| createTask | input: TaskInput, subtasks?: string[], groupId?, cells? | Validate the project and assignee. Create the task, subtasks, assignment notification and activity entry. |
| updateTask | taskId, input: Partial<TaskInput> | Apply only supplied fields. Validate assignment changes and record the update. |
| editSubtask | taskId, subtaskId?, title? | Provide only a title to create, both fields to rename or only a subtaskId to remove. |
| setBoardCell | board, rowId, columnId, value | Write a custom cell. An empty string clears its value. |
| setBoardColumns | board, columns: BoardColumn[] | Replace the ordered column list. Keep the name column first and retain all built-in IDs and types. Deleting a custom column removes its cells. |
| duplicateBoardColumn | board, columnId, name, copyValues: boolean | Insert a new custom column directly after its source with a fresh ID and matching settings. Copy values only on the same active rows the caller can edit. Files, votes and time tracking always start empty. |
| setBoardGroups | board, groups: BoardGroup[] | Replace the ordered groups. Deleting a group leaves its rows ungrouped. |
| setBoardRules | board, rules: BoardRule[] | Replace status rules. Validate employee references. |
| moveBoardRows | board, ids: string[], groupId?, beforeId? | Insert rows before the specified row or append. An empty groupId clears membership and omitting it preserves membership. |
| archiveRows | board, ids: string[], archived: boolean | Archive or restore the selection. Keep its history and custom cells. Archiving a project also hides its tasks until the project is restored. |
| duplicateRows | board, ids: string[] | Copy rows, manual groups and custom cells with fresh IDs and a To Do status. Task copies restart their checklists. Project copies start with empty task lists. |
| toggleSubtask | taskId, subtaskId | Toggle the subtask completion state. |
| commentTask | taskId, body | Append an attributed comment and process relevant @mentions. |
| submitTask | taskId, note, attachment?: string | Add a submission, transition to In Review and alert the reviewer. |
| reviewTask | taskId, decision: "approve" or "changes", feedback | Require a reviewer with access. Approve to Done or request changes to In Progress. Changes require feedback. |
| createMistake | input: MistakeInput | Log a quality issue for a member or owner of the selected project. |
| updateMistake | mistakeId, input: MistakeInput | Replace the record's input fields, retaining its ID and creation time. Omit a link to clear it. |
| deleteMistake | mistakeId | Remove a single authorized record. |
| createThread | projectId, title, body, attachment?: string | Create a discussion in the authorized project. |
| replyThread | threadId, body, attachment?: string | Append a discussion reply. |
| readNotification | notificationId | Mark the viewer's notification as read. |
| readAll | None | Mark all of the viewer's notifications as read. |
| updateSettings | input: Partial<Settings> | Change personal profile and preferences. Organization settings are restricted to administrators. |

Server commands must run transactionally, including validation, state transitions, activity and notifications. The UI does not automatically retry mutations. Reconcile a timed-out mutation by reloading the workspace before resubmitting it. New integrations should add idempotency keys before enabling mutation retries.

## Mistake Board

Older workspace snapshots default to an empty `mistakes` array. Scope reads and writes to active projects the viewer can access. Employees can view and manage only their own records. Managers can manage records for projects they own or belong to. Administrators can manage records across all active projects, including those they do not belong to. Authorize both the original record and the requested replacement on edits. Logging an issue leaves project memberships, tasks and the shared activity feed unchanged.

## Boards and automation

`workspace.boards.tasks` and `workspace.boards.projects` each contain independent BoardData. Each board command selects one by the `board` field, either `tasks` or `projects`. Older snapshots default to two boards with standard columns, empty settings and no custom cells. Supply the boards on subsequent reads and command responses to persist customization in API mode. A project's absent status and priority display as To Do and Medium.

Built-in values come from the task, project or a computed rollup. Write them via their corresponding task and project commands. Custom cells are strings up to 32,000 characters. The optional `cells` object on a creation command maps custom column IDs to initial values. Reject unknown columns before committing any part of that row. Formula, file and multi-value cells use the codecs supplied by the board UI. The server must scope board cells, references, membership and row order to authorized resources, including in archive views.

Workspace members can arrange columns and groups. Administrators and managers can configure rules, create projects, edit accessible project rows and archive or restore accessible rows. Employees can edit, duplicate and move their own tasks. Check access to every selected row before committing a batch. Archived resources must be restored before further edits.

Apply automation rules in the same transaction as a change to the built-in status, including submissions and reviews. Match the new status, taking the last matching rule for each field. Offset dates from the current local calendar date. Skip reassignment if the acting user lacks permission. Include the final assignee or project owner in membership, notify them when reassigned and record changes in activity history.

## Pagination and filtering

The current workspace endpoint returns a complete scoped snapshot. The Tasks and Projects boards search, filter, group and sort that snapshot in the browser. CSV export uses the selected filters across the matching rows. Neither endpoint accepts pagination parameters. A backend that needs server-side paging should introduce a versioned collection contract with a cursor and page size before replacing the snapshot implementation.

## Errors

All error bodies use `{ "error": { "code": "STABLE_CODE", "message": "User-facing explanation" } }`. Use 400 for invalid commands, 401 for missing or expired sessions, 403 for authorization or origin failures, 404 for missing resources, 409 for conflicting transitions, and 415 for unsupported media types. The gateway returns 502 for an unavailable or invalid upstream response and 503 for missing server configuration. Backend messages must be appropriate for end users.

## Session and deployment contract

- The browser requests same-origin Next.js routes on Vercel. Only the Next.js server reads `CASTLE_API_BASE_URL`. The NestJS API owns PostgreSQL access on the VPS.
- The future sign-in provider issues a signed or opaque, verifiable `__Host-castle_session` session cookie with `Secure`, `HttpOnly`, `Path=/` and a suitable `SameSite` policy. Sign-in, renewal, revocation and session storage belong to the backend integration.
- Next.js forwards only this named session cookie to the configured NestJS host. The backend must validate the session, bind it to its principal and authorize every resource read, write, owner change and review. Assignee and recipient IDs identify target resources only. Production commands containing a browser-selected acting identity are rejected. Do not accept client-provided roles, privileged headers or identity claims.
- The mutation gateway requires an exact same-origin Origin header, JSON content type and the Castle custom request header. Do not enable cross-origin credentialed CORS. Protect any other cookie-authenticated mutation entry points at the backend as well.
- Both reads and writes bypass the Next.js fetch cache. Responses set `Cache-Control: private, no-store` and vary by cookie. Never cache an authenticated snapshot in a public CDN. Do not log cookies or include secrets in an error response.
- `CASTLE_DATA_MODE=api` requires a configured API and valid session. Setup, network and session errors remain visible. Production snapshots and credentials are never written to local storage.

## Demo behavior

With no configuration the read route creates synthetic employees, projects and date-relative tasks. Browser transactions update a versioned synthetic snapshot in local storage. Demo role selection changes the simulated actor and personal preferences. Task and discussion attachments are filename and size metadata. Files uploaded via board columns use browser-local IndexedDB with references in the cell data. Discussions and notifications stay within the demo, and AI replies and confirmed task actions are deterministic simulations. Clear the `castle.synthetic-workspace.v2` site storage entry to restore fresh sample data. n8n and Plaky are unconnected integration placeholders.

## Workspace invitations

The workspace response supports an `invitations` array. Each entry includes `id`, `name`, `email`, `role` (Employee or Manager), optional `projectId`, `createdAt`, and `status` (Pending, Accepted, or Revoked). Older responses default to an empty array. The frontend sends `inviteUser` with an `input` object and sends `revokeInvitation` or `acceptInvitation` with an `invitationId` through the existing command interface.

The local demo simulates the recipient in the same browser. A production backend must authenticate the administrator, deliver the invitation email, validate a single-use expiring token and recipient identity, create the membership and session atomically, and enforce access on every request. Return only invitations and workspace data the current session may see. The production recipient landing flow will need a token exchange before loading the authenticated workspace.
