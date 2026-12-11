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
| Workspace | viewerId, employees, projects, tasks, notifications, threads, activity, settings |
| Employee | id, name, role, title, team, email, initials, color, optional emailNotifications and desktopNotifications |
| Project | id, name, description, ownerId, memberIds, targetDate, color |
| TaskInput | title, description, projectId, assigneeId, priority, dueDate, effort in hours, status |
| Task | All TaskInput fields plus id, subtasks, comments, attachments, activity, submissions, createdAt, updatedAt, optional completedAt |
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
| createTask | input: TaskInput, subtasks?: string[] | Validate the project and assignee. Create the task, subtasks, assignment notification and activity entry. |
| updateTask | taskId, input: Partial<TaskInput> | Apply only supplied fields. Validate assignment changes and record the update. |
| toggleSubtask | taskId, subtaskId | Toggle the subtask completion state. |
| commentTask | taskId, body | Append an attributed comment and process relevant @mentions. |
| submitTask | taskId, note, attachment?: string | Add a submission, transition to In Review and alert the reviewer. |
| reviewTask | taskId, decision: "approve" or "changes", feedback | Require a reviewer with access. Approve to Done or request changes to In Progress. Changes require feedback. |
| createThread | projectId, title, body, attachment?: string | Create a discussion in the authorized project. |
| replyThread | threadId, body, attachment?: string | Append a discussion reply. |
| readNotification | notificationId | Mark the viewer's notification as read. |
| readAll | None | Mark all of the viewer's notifications as read. |
| updateSettings | input: Partial<Settings> | Change personal profile and preferences. Organization settings are restricted to administrators. |

Server commands must run transactionally, including validation, state transitions, activity and notifications. The UI does not automatically retry mutations. Reconcile a timed-out mutation by reloading the workspace before resubmitting it. New integrations should add idempotency keys before enabling mutation retries.

## Pagination and filtering

The current workspace endpoint returns a complete scoped snapshot. My Work searches, filters, sorts and then paginates that snapshot in the browser. CSV export uses the selected report filters across the matching rows. Neither endpoint accepts pagination parameters. A backend that needs server-side paging should introduce a versioned collection contract with a cursor and page size before replacing the snapshot implementation.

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

With no configuration the read route creates synthetic employees, projects and date-relative tasks. Browser transactions update a versioned synthetic snapshot in local storage. Demo role selection changes the simulated actor and personal preferences. Attachments are filename and size metadata, discussions and notifications stay within the demo, and AI replies and confirmed task actions are deterministic simulations. Clear the `castle.synthetic-workspace.v1` site storage entry to restore fresh sample data. n8n and Plaky are unconnected integration placeholders.

## Workspace invitations

The workspace response supports an `invitations` array. Each entry includes `id`, `name`, `email`, `role` (Employee or Manager), optional `projectId`, `createdAt`, and `status` (Pending, Accepted, or Revoked). Older responses default to an empty array. The frontend sends `inviteUser` with an `input` object and sends `revokeInvitation` or `acceptInvitation` with an `invitationId` through the existing command interface.

The local demo simulates the recipient in the same browser. A production backend must authenticate the administrator, deliver the invitation email, validate a single-use expiring token and recipient identity, create the membership and session atomically, and enforce access on every request. Return only invitations and workspace data the current session may see. The production recipient landing flow will need a token exchange before loading the authenticated workspace.
