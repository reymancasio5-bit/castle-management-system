# Castle API contract

Castle uses a role-scoped workspace snapshot and a fixed set of typed commands. The Next.js routes serve a built-in PostgreSQL backend, an optional upstream API or a browser demo. The source of truth for fields, enum values, lengths and required properties is [src/lib/domain.ts](src/lib/domain.ts).

## AI Assistant

`POST /api/ai` requires PostgreSQL mode, the same session, origin and workspace headers as commands, and Assistant permission. The request is limited to 64 KiB. It accepts one of the following JSON bodies.

- `{type:"chat", message, history?}` takes a question up to 2,000 characters and at most six previous `{role:"user"|"assistant", text}` messages. Each prior message is limited to 2,400 characters. The server derives visible work from the authenticated user's scoped workspace.
- `{type:"listing", id, version}` also requires Onboarding Team access. The server reads the current listing and derives selected status fields. Archived, closed or stale versions return 409.
- `{type:"attachment", id, fileId}` also requires Onboarding Team access. This explicit request accepts the listing ID and file UUID only. The server looks up the file by both IDs, including for read-only listings. A missing, mismatched or deleted file returns 404. The server checks that the file still exists before returning the analysis.

Attachment analysis sends the selected content and a derived listing summary. It omits the original filename, uploader and other attachments. TXT, MD, CSV, TSV, JSON, LOG, SRT and VTT are decoded as text up to 256 KiB. PDF, DOCX, PPTX, PNG, JPEG and WebP use inline data under the 4 MiB listing upload limit. Embedded metadata can be present. Castle rejects unsupported, unreadable or oversized files with 422. Recognized credentials in input return 400 `AI_SENSITIVE_INPUT`. These checks cannot detect all sensitive information.

The only success payload is `{text}`, returned as private and noncacheable. The fixed OpenAI Responses request uses `gpt-5.4-mini`, no tools, no redirects, bounded output and `store: false`. The timeout is 55 seconds for attachments and 25 seconds otherwise. Only completed assistant text is accepted. The server checks credentials and permissions again before returning the response. PostgreSQL limits each user to 12 chat requests, 24 listing analyses and 6 attachment analyses per five minutes. The workspace limit is 120 requests combined per five minutes.

Castle returns its own error codes and fixed messages. It never forwards provider error bodies, authentication headers or partial output. HTTP 401 and 403 refer to Castle access. An OpenAI authentication failure returns HTTP 502 `AI_AUTH_FAILED`. Other 502 responses distinguish provider permissions, model availability, connection failures and unusable answers. HTTP 503 identifies missing configuration, API quota, exhausted credits or spend limits. HTTP 429 indicates throttling, 504 a timeout and 422 a refusal.

## Airtable intake through n8n

In PostgreSQL mode, `GET /api/integrations/n8n` requires an active administrator session. `POST` also requires the usual Castle origin and mutation headers. Send `{type:"connect"|"rotate"|"disconnect"}`. The response contains `configured` and `lastReceivedAt`. Only connect and rotate return the new random `key`. Save it in n8n Header Auth. Castle retains only its digest. Disconnect removes the credential and preserves receipts.

`POST /api/webhooks/airtable` accepts HTTPS requests (HTTP only on loopback) with `X-Castle-Webhook-Key` and `application/json`, at most 16 KiB. Only the configured base and table 06 are accepted. Each request requires `baseId`, `tableId`, `recordId`, `name` and `address`. Optional fields are `contactName`, `contactEmail`, `contactPhone`, `propertyType`, `bedrooms`, `bathrooms` and `guests`. Unknown fields are rejected. An authenticated sender can create listings only. Castle sets Intake, an empty `assigneeId`, the usual dates and checklist, and credits the creation event to Airtable. The Onboarding Team can edit an unassigned Intake listing and must manually select a specialist before advancing it.

The record receipt, listing and activity are atomic. A first delivery returns 201 `{"status":"created"}`. A repeat returns 200 `{"status":"duplicate"}` without modifying or recreating the listing. Distinct records can share the same address. Missing or invalid credentials return 401. Invalid listing data returns 400 and the integration limit of 300 accepted deliveries per five minutes returns 429. No listing data or secret is returned to the sender. See [setup and recovery](deploy/airtable/README.md).

## Built-in PostgreSQL backend

`CASTLE_DATA_MODE=postgres` uses the server-only `DATABASE_URL`. Both workspace endpoints return `{ mode: "api", localAuth: true, workspace }`. Workspace reads before setup return HTTP 401 with `SETUP_REQUIRED`. After setup, unauthenticated reads return HTTP 401 with `SIGN_IN_REQUIRED`. Writes require an exact same-origin `Origin` and `X-Castle-Request: workspace`. JSON bodies are limited to 2 MiB.

Send JSON to `POST /api/auth`. All actions return `{ ok: true }` on success except link generation, which returns `{ token }`. Authentication uses an opaque seven-day session in an HttpOnly, SameSite=Lax cookie. HTTPS uses the Secure `__Host-castle_session` cookie. HTTP is restricted to loopback hosts and uses `castle_local_session`. Passwords use salted scrypt hashes. The server stores only digests of invitation and session tokens. Authentication attempts are rate limited in PostgreSQL.

| type | Fields | Behavior |
| --- | --- | --- |
| setup | name, email, password, code | Verify `CASTLE_SETUP_CODE`, create the first administrator and start a session in one transaction. |
| login | email, password | Check credentials and issue a new session. A temporary password creates a restricted 15-minute session. The server consumes an emailed password atomically. |
| forgotPassword | email | Queue one-time password delivery to an active account. Return the same acknowledgement for unknown or inactive addresses. Does not set a cookie. |
| setMemberPassword | employeeId, revision, password | An active administrator can set a temporary password for an active Employee or Manager. Verify the access revision, revoke the target's sessions and outstanding email recovery password, and record a Password reset event. Leaves the acting administrator signed in. |
| changePassword | password | Requires a restricted session and a different password. Consume the session, rotate the password, clear other credentials and sessions, and issue a normal seven-day session. |
| logout | None | Revoke the current session and expire the cookie. |
| invitationLink | invitationId | Administrators can issue a new seven-day link for a pending invitation. Earlier tokens for the same invitation stop working. |
| join | token, email, password | Require a valid token and matching email. Redeem it, grant membership and start a session atomically. |

The `setup`, `join`, `changePassword` and `setMemberPassword` actions accept passwords of 8–15 characters inclusive. Emailed temporary passwords contain 15 characters. The `login` action continues to accept passwords up to 128 characters for existing accounts.

Apply `014_password_recovery.sql` before enabling the new authentication flow. A restricted session cannot authorize workspace requests, including commands, messaging, files and invitations. The server returns HTTP 401 `PASSWORD_CHANGE_REQUIRED` so the client can display the change screen. An expired session returns HTTP 401 `SIGN_IN_REQUIRED`. Administrator-set passwords must be changed at sign-in. Account credentials and password values stay out of workspace snapshots, access history and JSON responses.

Email recovery requires the server-side [SMTP settings](README.md#passwords-and-recovery-email). Missing configuration returns HTTP 503 `PASSWORD_EMAIL_UNAVAILABLE` for all addresses. Requests are limited to two per normalized email and 30 overall per five minutes. Only the latest emailed password can be used, once, for 15 minutes. The current password works until the user completes recovery. SMTP runs after the HTTP response to avoid disclosing which accounts exist. Delivery is best effort. On SMTP failure the server discards the corresponding temporary hash and logs a generic error.

The administrator shares the link privately. The browser places the token in the URL fragment `#join/<token>` and exchanges it through the auth endpoint. Email delivery and mailbox verification are outside this flow. The PostgreSQL backend rejects direct `acceptInvitation` commands, client-selected acting identities and changes to the sign-in email. It scopes every returned snapshot to the session. A member’s saved profile and preferences come from the employee record.

For an upload, `POST /api/board-files` takes a multipart `command` field containing one JSON command and repeated `files` entries. Supported commands include `setBoardCell` on Doc, Long Text and Files columns, task, project and mistake creation or update, `submitTask`, and `changeBoard` with a `saveItem` action. Files columns also support the original multipart address fields `board`, `rowId` and `columnId` in place of `command`. The server validates the same headers and permissions as a command, accepts up to 20 files totaling 10 MiB, and saves the bytes and record atomically. The response is a workspace envelope.

These commands and `postUpdate` accept an optional top-level `attachmentLinks` array of up to 20 `{name, url}` objects. Each URL must use HTTP or HTTPS without embedded credentials. Editable records and cells also accept `removeAttachmentIds` for existing attachments on that record. Send changes without new bytes through the ordinary JSON command endpoint. File IDs are server-generated. API clients cannot supply `demoFiles`. Links open at the provider and do not create downloadable bytes.

Task and project boards store attachments separately from cell text in `cellAttachments[rowId][columnId]`. Legacy Files values remain readable. Tasks, projects, standalone rows and mistakes expose their own `itemAttachments` arrays. `GET /api/board-files?key=<uuid>` requires access to a referencing cell, item, submission, mistake, update or reply. Downloads bypass caches. Unlinking the final reference removes stored bytes.

Each database holds one workspace. A row lock serializes changes. Each collection has a table with one JSONB record per domain object and generated relational keys. Account credentials, sessions and file contents stay outside the snapshot. The full snapshot is loaded on the server, so capacity planning should account for workspace size and concurrent writers.

### Administrator access management

Apply `008_access_history.sql` before deploying. It imports each existing invitation as an `Invited` event with the original creation date, `Unknown` actor and last known status in `detail`. It does not infer acceptance or revocation dates.

Send same-origin JSON to `POST /api/access` with the session cookie and `X-Castle-Request: workspace`. Both reads require an active administrator. Other data modes return HTTP 404. Use `POST /api/commands` for changes.

| type | Fields | Result |
| --- | --- | --- |
| preview | employeeId | Returns `{ listings: number }` for the member’s open listings. |
| history | before? | Returns `{ events: AccessEvent[], next?: string }`, newest first, up to 30 events per page. Pass `next` as `before` for older events. |

The optional employee field `pageAccess` maps page IDs to booleans. Accepted IDs are `dashboard`, `work`, `projects`, `board`, `onboarding`, `team`, `messages`, `sop`, `assistant` and `reports`. An omitted entry inherits the existing role and team policy. False denies access. True enables all actions available on the page. An explicit grant to Tasks or Projects applies workspace-wide for that page. Board access includes every [standalone board](#board-imports). A full Board grant also enables board management. Other pages respect the underlying task and project scopes. Keep conversation membership, user administration and personal account controls separate. Require access to all affected tasks for cascading project deletions.

Use `projects` for all project conversations, including existing threads. Ignore `pageAccess.discussions` when reading older records and omit it from new grants. The legacy `#castle/discussions` link redirects to Projects. Links in the form `#castle/discussions/<projectId>?update=<updateId>` open the corresponding project update, subject to current access. The conversation records remain in `workspace.threads`.

Check the current employee on each request, including uploads, downloads and calls. End live messaging sessions on Messages revocation. Scope workspace responses, notifications and activity to the allowed records. Return other members’ page settings only to administrators. Store changes in employee JSON, increment the revision and record `Page access changed` in access history. Do not change the member’s role, team or sessions for unrelated pages.

Send the employee’s `accessRevision` as `revision`, defaulting to zero. Every handoff requires a different active recipient (`toId`) and the reviewed counts (`expected`). Count unfinished, unarchived tasks outside archived projects, including standalone tasks the member oversees. Count each task once. Include unfinished, unarchived projects they own and unarchived listings assigned to them before **Live**. Open listings require a recipient with onboarding access. If an Employee receives standalone work, the acting administrator takes over managerial oversight. Reload and review the counts again after HTTP 409 `STALE_ACCESS`.

Only active accounts can sign in or receive new assignments. Deactivation and removal revoke sessions and reserve the member’s email address. Retain historical references and existing group conversations. Administrator roles and account statuses are protected except for the explicit reversal of a previous promotion by a different administrator. Administrators can receive work, but a handoff must originate from an Employee or Manager.

Apply `015_delete_member.sql` before enabling permanent deletion. Delete the employee and login account in the same transaction as their invitations, sessions, personal notifications and chat memberships. Preserve shared work, files and conversation history. Use the reserved ID `deleted` for former authors and historical assignments. Never offer it as an employee or a new assignment. Direct chats with a deleted member become read-only. Clear listing assignments and transfer required issue ownership and standalone board ownership to the acting administrator. Redact the deleted account’s identifiers, name and email in access history, including the new `Deleted` event. A later invitation starts a new identity.

### SOP library

Authenticated requests to `/api/sop` require the SOP page. An administrator or a member explicitly granted full SOP access can publish and remove documents. Writes require the normal same-origin and Castle request headers.

- `GET` returns `{ documents, canManage }`, newest first. Each record includes `id`, `title`, `filename`, `source`, `size`, `uploadedBy` and `createdAt`.
- `GET ?id=<uuid>` serves the stored PDF inline with private, no-store caching. Add `&download=1` for an attachment.
- `POST` accepts a multipart `file` and optional `title`. PDFs and unprotected DOCX files up to 10 MiB are accepted. The server converts DOCX before publication, checks access again and stores the PDF (20 MiB maximum). Success returns HTTP 201 with `{ document }`.
- `DELETE ?id=<uuid>` requires the JSON mutation headers and returns `{ ok: true }`.

In demo mode only, `POST /api/sop/convert` converts a DOCX upload to a PDF response without storing it on the server. The browser manages the demo library.

### Notification status

The header bell checks `GET /api/notifications/status` every 30 seconds in active PostgreSQL tabs and when the panel opens. The endpoint requires a valid session and returns a private, uncached `{ viewerId, unread, total, latestId, accessRevision?: number }` response without loading the full workspace. A changed access revision prompts a workspace refresh for role and team changes, even when notification counts stay the same. Other data modes return HTTP 404.

Both counts include only the viewer’s visible notifications. `latestId` is the newest visible notification ID or `null` if none are visible. Ties on `createdAt` use the greater ID in JavaScript string order. The panel gets notification details from the workspace snapshot and sends read status changes through `POST /api/commands`.

### Messenger

Messenger requires PostgreSQL and a signed-in account. Other modes return HTTP 404. Every POST requires the same-origin and Castle headers above, including polls and uploads. Only conversation members can read messages, download files or participate in calls. Administrators have no override. Responses are private and uncached.

Send one JSON command with a `type` to `POST /api/messenger`. See [Messenger types](src/lib/messenger.ts) for the full schemas. Conversation and file IDs are UUIDs. Keep message IDs as decimal strings to preserve precision. Fields marked `?` are optional.

| type | Fields | Result |
| --- | --- | --- |
| start | memberIds, name? | Returns `{ conversationId }`. Select 1–49 distinct active, registered teammates, excluding yourself. For a direct chat, select one person and omit `name` to open or create the pair's chat. For a group, supply a name of up to 80 characters. |
| sync | conversationId?, version?, readThrough? | Updates presence and returns `{ viewerId, contacts, conversations, incoming, page? }`. Pass the selected chat's last version to omit its page when unchanged. A receipt advances only to a message in that chat. |
| history | conversationId, before?, search?, archived? | Returns `{ messages, hasMore }` with up to 40 messages in chronological order. Pass the oldest ID as the exclusive cursor for earlier results. Search matches text and filenames case-insensitively. Set `archived: true` to search or page through the viewer's individually archived messages. |
| send | conversationId, body, nonce, replyTo? | Returns `{ message }`. Reuse the same UUID nonce on retries. Text is limited to 6,000 characters and may be empty with files. Replies must target a visible, unarchived, undeleted message in the chat. |
| edit | conversationId, messageId, body | Only the sender can change the text. |
| delete | conversationId, messageId | Only the sender can delete for everyone. A deleted marker replaces the text, reactions and files. This also removes the message from all archives. |
| deleteForMe | conversationId, messageId | Permanently hides a sent or received message, its quoted previews and attachments for the viewer, including in their archive. |
| archiveMessage | conversationId, messageId, archived | Set true to move a message into the viewer's archive or false to restore it in chronological order. |
| deleteChat | conversationId, through | Clear the viewer's history, including archived messages, through the `lastMessageId` from sync when confirmation opened. Use `null` for an empty chat. Later messages remain visible. |
| react | conversationId, messageId, emoji | Select one reaction per member. Repeat it to remove it. |
| typing | conversationId | Shows typing to other members for five seconds. |
| preferences | conversationId, pinned?, muted?, archived? | Updates only the viewer's settings. Archiving a chat keeps its history together and stays in effect until reversed. |

Commands from `edit` through `preferences` return `{ ok: true }`. Each conversation includes its latest visible preview, unread count, typing members, per-member read receipts and a version specific to the viewer. Treat the version as opaque. Individually archived messages are excluded from the normal history, preview and unread count.

Sync also returns `archived`, `archivedCount` (individual messages), `hidden` and `lastMessageId` (including archived and hidden messages). Omit hidden chats from the directory. A new message or an explicit direct chat start makes the chat visible again while preserving the viewer's history cutoff. Muted and archived chats are excluded from the workspace unread total.

#### Private files

For attachments, send multipart form data to the same endpoint with one serialized `send` command in `command` and 1–5 nonempty `files` totaling up to 4 MiB. The message and files commit together. `GET /api/messenger/files?id=<uuid>` downloads the file. Append `&inline=1` to preview server-recognized PNG, JPEG, GIF or WebP images. Other files download as binary attachments. Inaccessible and deleted files return HTTP 404.

#### Direct calls and group meetings

Send [call commands](src/lib/calls.ts) to `POST /api/messenger/calls`. WebRTC carries the media. Castle handles signaling. Use a distinct private `tab` UUID per browser tab and the returned call or meeting UUID as `id`. A user can participate in only one call or meeting at a time.

Direct chats use the following commands.

| type | Fields | Result |
| --- | --- | --- |
| start | conversationId, video, tab | Returns `{ call, iceServers }`. If either participant is busy, returns HTTP 409. |
| accept | id, tab | Only the recipient can answer. Returns `{ call, iceServers, offer }`. |
| sync | id, tab, received, needDescription, camera, sharing?, description?, candidates? | Send the local SDP offer or answer and cumulative ICE candidates. Set `received` to the remote candidate count already processed. Returns `{ state, camera, sharing, description?, candidates }` with new remote candidates. |
| decline | id | Only the recipient can decline a ringing call. Returns `{ ok: true }`. |
| end | id, tab | Either participant can end the call. Returns `{ ok: true }`. |

Messenger sync exposes `incoming` only to the recipient once the offer is ready. Only the initiating and answering tabs can sync or end the call. Ringing expires after 45 seconds. Active calls require both participants to keep polling. Expired or inaccessible calls return HTTP 404.

Group chats support one live meeting per conversation. Messenger sync includes a `meeting` on the conversation while it is joinable and an `incoming` invitation for available members who have yet to respond in the first 45 seconds. The invitation includes `groupName` and the starter's profile in `peer`.

| type | Fields | Result |
| --- | --- | --- |
| startMeeting | conversationId, video, tab | Creates a meeting and joins the starter. Returns `{ call, iceServers, participantId }`. |
| joinMeeting | id, tab | Joins a live meeting. Returns the same fields as `startMeeting`, with a new public participant UUID on each join. |
| declineMeeting | id | Dismisses this member's invitation. Returns `{ ok: true }`. The member can still join a live meeting from chat. |
| syncMeeting | id, tab, camera, sharing, peers | Returns `{ state, peers }`. State is `ringing`, `active`, `declined` or `ended`. Only the joined tab can exchange signals. |
| leaveMeeting | id, tab | Removes this participant and their pairwise signals. Returns `{ ok: true }`. |

Start polling with an empty `peers` array. Each response lists the other current participants with `participantId`, `peer`, `camera`, `sharing`, optional `description` and new `candidates`. Send one entry per remote participant with their `participantId`, `received`, `needDescription` and optional `description` and `candidates` as in direct sync. The participant with the lexicographically smaller UUID offers. Each pair exchanges signals privately. Stop sending to departed participants. A participant expires after 90 seconds without polling. Once active, a meeting ends when fewer than two participants remain.

In both modes, negotiate audio, then camera video if requested, then a separate send/receive video transceiver for the screen. Set `sharing` when sending display video. The microphone and camera remain independent.

### Board, task and project updates

Send these commands to `POST /api/commands` in PostgreSQL mode. The server checks the page permission, the active record and any referenced root update. Each panel reads only its own conversation, attachments and activity.

| Panel | Target fields | Required access | Link to the panel |
| --- | --- | --- | --- |
| Board item | `board: "standalone"`, `boardId` (UUID), `rowId` | Board page access and an active item on the specified board | `#castle/board/<boardId>/updates/<rowId>` |
| Task | `board: "tasks"`, `rowId` | Tasks page and task access | `#castle/work/updates/<rowId>` |
| Project | `board: "projects"`, `rowId` | Projects page and project access | `#castle/projects/updates/<rowId>` |

Include `boardId` only for standalone boards. URL-encode each path component. Append `/<updateId>` to open a specific root post.

| Command | Additional fields | Effect |
| --- | --- | --- |
| postUpdate | body, parentId? | Post an update or reply to a root post. Project updates are threads with an automatically derived subject and `inlineUpdate: true`. Task replies store `parentId`. Standalone replies store the resolved `parentIndex`. |
| toggleUpdateLike | updateId | Toggle the authenticated viewer in the root update's `likedBy` array. |
| seeUpdates | updateIds | Record the viewer once per root update in `seenBy`. |

Standalone updates append to the row’s `updates` array. For a historical entry without an ID, use `import-<index>` where the index is its zero-based position in the original array including replies. Sorting the panel does not change that ID. Send the root ID as `parentId` when replying, even for imported posts. A new post or reply increments the board revision and records activity on that row. Likes and read receipts leave the revision unchanged.

When the workspace includes standalone boards, `workspace.boardMentionIds` lists visible teammates with Board access for mention suggestions. The server checks the recipient’s current Board access before sending a mention. Bell notifications include `boardId`, `rowId` and the root `updateId`, including for mentions in replies. Both the workspace and `GET /api/notifications/status` filter board notifications by current Board access and an active row on the specified board. Revoking access hides existing notifications and excludes them from counts. Imported messages do not generate mention notifications.

For attachments on any of these panels, use `POST /api/update-files` with the same origin and Castle request header. Send multipart form data with one `command` containing serialized `postUpdate` JSON and up to 20 `files` totaling 10 MiB. PostgreSQL commits the post and all attachments together. Download an authorized attachment with `GET /api/board-files?key=<attachment.id>` when `downloadable` is true. Older file name references lack this flag. The browser demo uses IndexedDB and local metadata. API clients cannot supply `demoFiles`.

Archived board items retain files for restoration. Only an accessible, active reference permits download. A duplicate item or board keeps its own references. Deleting an item or board removes the underlying bytes only after the last reference disappears.

## Common endpoints and optional upstream mapping

| Browser route | NestJS endpoint under the configured API prefix | Request | Successful response |
| --- | --- | --- | --- |
| `GET /api/workspace` | `GET /workspace` | Authenticated session | Browser receives `{ mode, workspace: Workspace }`. NestJS returns a `Workspace`. |
| `POST /api/commands` | `POST /commands` | One JSON `Command` | Same response shapes as GET, containing the complete authorized state after the transaction. |

In API mode the server validates each NestJS response, even after a mutation. Requests carry `Content-Type: application/json` for POST and expect JSON. `viewerId` must identify an employee present in the returned workspace. Reports and lists derive from this same snapshot. The API must compute access to each collection for the authenticated viewer before responding.

## Read model

| Type | Fields |
| --- | --- |
| Workspace | viewerId, employees, projects, tasks, mistakes, boards, notifications, threads, activity, settings, invitations, optional boardMentionIds |
| Employee | id, name, role, title, team, email, initials, color, optional emailNotifications, desktopNotifications, accessStatus (active by default, deactivated or removed) and accessRevision (zero by default) |
| AccessEvent | id, createdAt, actor, actorId?, target, targetId?, email? (omitted for a deleted target), action, detail |
| TransferCounts | tasks, projects, listings (nonnegative integers) |
| ProjectInput | name, description, ownerId, memberIds, targetDate, color, optional status and priority |
| Project | All ProjectInput fields plus id and optional archived, createdAt, updatedAt |
| TaskInput | title, description, projectId (ID or explicit null), assigneeId, priority, dueDate, effort in hours, status |
| Task | All TaskInput fields plus id, subtasks, comments, attachments, activity, submissions, createdAt, updatedAt, optional completedAt, archived and server-managed standaloneOwnerId |
| MistakeInput | memberId, dateFound (ISO calendar date), detail (1–8,000 characters), severity (Low, Medium or High), status (Open or Resolved), repeat (boolean), optional HTTP or HTTPS link and evidenceLink |
| Mistake | All MistakeInput fields plus id, team, createdAt and updatedAt. Older snapshots may omit team. |
| BoardData | columns, groups, cells by row then column ID, membership by row ID, order of row IDs, rules, optional variants |
| StandaloneBoard | id (UUID), name, ownerId, shared (always true), columns, groups, ordered rows, optional revision (defaults to 0), automations and queuedTasks |
| StandaloneRow | id, cells keyed by column ID, optional groupId, parentId, updates, activity, archived and archivedWithParent |
| Standalone update | body, optional parentIndex, id, authorId, authorName, createdAt, attachments, likedBy and seenBy |
| BoardColumn | id, name, type, width in pixels, optional options, colors, formula and builtin |
| BoardGroup | id, name, color |
| BoardRule | id, when (status), field (priority, person or date), value (priority name, employee ID or string containing a day offset from 0 through 365) |
| Subtask | id, title, done |
| Comment | id, authorId, body, createdAt, optional parentId, attachments, likedBy and seenBy |
| Attachment | id, name, size label, createdAt, optional downloadable and optional url for shared links |
| Submission | id, authorId, note, createdAt, optional attachments and optional legacy attachment filename |
| Activity | id, actorId, text, createdAt, optional projectId and taskId |
| Notification | id, recipientId, kind, title, body, read, createdAt, optional taskId, projectId, boardId, rowId and updateId |
| DiscussionThread | id, projectId, title, authorId, body, createdAt, comments, attachments, optional inlineUpdate, likedBy and seenBy |
| Settings | displayName, email, organization, teamName, emailNotifications, desktopNotifications |

IDs are opaque strings. Deadline and target dates are ISO calendar dates. Timestamps include a time zone. Status values are `To Do`, `In Progress`, `Blocked`, `In Review`, and `Done`. Priority values are `Low`, `Medium`, and `High`. Roles are `Administrator`, `Manager`, and `Employee`. Notification kinds are `Assignment`, `Mention`, `Reminder`, and `Review request`.

## Mutations

Send the discriminator in a string field named `type`. The body also contains the fields listed below. Optional fields are marked with `?`.

| type | Command fields | Expected action |
| --- | --- | --- |
| setPageAccess | employeeId, revision, pageAccess | Administrators replace one active non-administrator’s page overrides. Pass an empty object to restore defaults. |
| setMemberTeam | employeeId, team, revision? | Administrators can assign an active member to a team or choose Unassigned. Preserve their role and project memberships. |
| setMemberRole | employeeId, revision, role | Administrator only. Switch an active member between Employee and Manager. |
| grantAdministrator | employeeId, revision, confirmed | An actual administrator can promote another active Employee or Manager when `confirmed` is `true` and the current revision matches. Grant the same protected administrator role, increment the revision and record a role change. Leave existing administrators and private conversation membership unchanged. |
| revokeAdministrator | employeeId, revision, confirmed | Only a different administrator may reverse a promotion, with the current revision and `confirmed: true`. Restore the member’s server-stored `roleBeforeAdmin` and existing page permissions, increment the revision, record the change and end their sessions. Protect original administrators who have no earlier role. |
| reassignWork | employeeId, revision, toId, expected: TransferCounts | Administrator only. Transfer all open work from an active or deactivated member without changing account status. |
| deactivateMember | employeeId, revision, toId?, expected?: TransferCounts | Administrator only. Block access with an optional handoff. |
| reactivateMember | employeeId, revision | Administrator only. Restore a deactivated or removed member's existing identity, credentials, role and page permissions. Keep revoked sessions signed out and transferred work with its current owners. |
| removeMember | employeeId, revision, toId?, expected?: TransferCounts | Administrator only. Revoke access and retain the account for possible restoration. Require a handoff for any remaining open work or return HTTP 409 `TRANSFER_REQUIRED`. |
| deleteMember | employeeId, revision, confirmed | Administrator only. Permanently delete a removed Employee or Manager with `confirmed: true`. Reject changed revisions and non-removed accounts with HTTP 409 `STALE_ACCESS`. If work has reopened since removal, require reassignment with HTTP 409 `TRANSFER_REQUIRED`. |
| createProject | input: ProjectInput, groupId?, cells? | Validate membership and create the project, owner notification and activity entry. |
| updateProject | projectId, input: Partial<ProjectInput> | Apply only supplied fields. Retain membership for owners and anyone assigned to a task. |
| createTask | input: TaskInput, subtasks?: string[], groupId?, cells? | Validate the assignee and any linked project. Create the task, subtasks, assignment notification and activity entry. |
| updateTask | taskId, input: Partial<TaskInput> | Apply only supplied fields. Validate assignment changes and record the update. |
| editSubtask | taskId, subtaskId?, title? | Provide only a title to create, both fields to rename or only a subtaskId to remove. |
| importBoard | id, name, shared?, columns, groups, rows | Create a workspace board owned by the authenticated member in one transaction. |
| createBoard | id, name, shared? | Start an empty workspace board with a group, item name, status, person and due date. |
| changeBoard | boardId, action, revision? | Apply one board operation. A mismatched revision returns HTTP 409 STALE_BOARD. |
| addBoardItem | boardId, groupId?, name | Append an item with a generated ID to a visible board. |
| editBoardItem | boardId, rowId, columnId, value, expectedValue? | Set an active cell. A mismatch returns HTTP 409 STALE_CELL. An empty string clears any field except the item name. |
| renameBoard | boardId, name | Requires board management access. |
| setBoardCell | board, rowId, columnId, value | Write a custom cell. An empty string clears its value. |
| setBoardColumns | board, columns: BoardColumn[] | Replace the ordered column list. Keep the name column first and retain built-in fields and their active replacements. Deleting a custom column removes all its saved types and cells. |
| changeColumnType | board, columnId, to | Select one single-column type from Column Center for an existing column other than the item name. The active column stays in position and retains its name and width. Use the returned ID for future edits. |
| duplicateBoardColumn | board, columnId, name, copyValues: boolean | Insert a new custom column directly after its source with a fresh ID and matching settings. Copy values only on the same active rows the caller can edit. Files, votes and time tracking always start empty. |
| setBoardGroups | board, groups: BoardGroup[] | Replace the ordered groups. Deleting a group leaves its rows ungrouped. |
| setBoardRules | board, rules: BoardRule[] | Replace status rules. Validate employee references. |
| moveBoardRows | board, ids: string[], groupId?, beforeId? | Insert rows before the specified row or append. An empty groupId clears membership and omitting it preserves membership. |
| archiveRows | board, ids: string[], archived: boolean | Archive or restore the selection. Keep its history and custom cells. Archiving a project also hides its tasks until the project is restored. |
| duplicateRows | board, ids: string[] | Copy rows, manual groups and custom cells with fresh IDs and a To Do status. Task copies restart their checklists. Project copies start with empty task lists. |
| deleteTasks | ids: string[] | Permanently delete a nonempty list of distinct active task IDs. Require an administrator or a manager with access to every selected task. Reject the whole batch if any task is missing, archived or inaccessible. Remove task-specific updates, notifications, activity, board references and unshared files. Record counts for each project and standalone work separately. |
| deleteProjects | ids: string[], taskIds: string[] | Permanently delete distinct active projects and their tasks in one transaction. Administrators can delete any active project. Managers must own or belong to every selected project. Supply the complete set of linked task IDs shown at confirmation, including archived tasks. Send an empty array for projects with no tasks. |
| toggleSubtask | taskId, subtaskId | Toggle the subtask completion state. |
| commentTask | taskId, body | Append an attributed comment and process relevant @mentions. |
| submitTask | taskId, note, attachmentLinks?, attachment?: string | Add a submission with optional uploads or links, transition to In Review and alert the reviewer. The singular attachment is a legacy filename. |
| reviewTask | taskId, decision: "approve" or "changes", feedback | Require a reviewer with access. Approve to Done or request changes to In Progress. Changes require feedback. |
| createMistake | input: MistakeInput | Log a standalone quality issue for an active member and record their team. |
| updateMistake | mistakeId, input: MistakeInput | Replace the record's input fields, retaining its ID and creation time. Omit a link to clear it. |
| deleteMistake | mistakeId | Remove a single authorized record. |
| createThread | projectId, title, body, attachment?: string | Create a discussion in the authorized project. |
| replyThread | threadId, body, attachment?: string | Append a discussion reply. |
| readNotification | notificationId | Mark the viewer's notification as read. |
| unreadNotification | notificationId | Mark the viewer's notification as unread. |
| readAll | None | Mark all of the viewer's notifications as read. |
| updateSettings | input: Partial<Settings> | Change personal profile and preferences. Organization settings are restricted to administrators. |

Server commands must run transactionally, including validation, state transitions, activity and notifications. The UI does not automatically retry mutations. Reconcile a timed-out mutation by reloading the workspace before resubmitting it. New integrations should add idempotency keys before enabling mutation retries.

For `deleteProjects`, require at least one project and reject duplicate IDs in either array. After locking the workspace and authorizing all projects, compare the confirmed task IDs to current project membership. Return HTTP 409 with `STALE_PROJECT` if the sets differ. Delete only tasks currently in those projects. Remove related threads, activity, notifications, board rows, references and unshared files. Preserve all mistake records. Clear the deleted project from invitations while retaining invitation status and account access. Keep a project count in the activity feed for the acting member and administrators.

## Board imports

The browser reads the spreadsheet locally and sends one `importBoard` JSON command to `POST /api/commands` after confirmation. The request limit is 2 MiB in UTF-8. Reject the entire batch if any row fails. The same command runs against browser storage in demo mode.

The optional `workspace.boards.standalone` array contains independent boards. PostgreSQL stores it in the existing workspace `boards` JSONB field. Append a board with the authenticated member’s ID as `ownerId`. Leave assignments, task and project tables, discussions, notifications and activity unchanged.

- Return all standalone boards to active, authenticated workspace members with Board access, including members granted access after a board was created. They can create and import boards and work on items, including deletion. Omit standalone boards for members without Board access and reject their board commands with HTTP 403, including commands from a board owner. Return HTTP 404 for missing boards.
- Accept the optional legacy boolean `shared` on imports and creation. Normalize it to `true` when parsing commands and stored boards, including formerly private boards. Copies also have `shared: true`. The client has no sharing controls and `setSharing` is no longer a valid action.
- Use `changeBoard.action.kind` for item operations (`saveItem`, `setCells`, `moveItems`, `duplicateItems`, `archiveItems`, `restoreItems`, `deleteItems`). The older `postUpdate` action accepts a row ID and optional `parentIndex`. For new integrations, use the [update commands](#board-task-and-project-updates) with the root post ID for replies. Only imports can supply historical updates. A row's optional `parentId` must identify a top-level row in its own group. Moving or deleting a parent includes its subitems. Restoring it also restores subitems archived with it.
- Reserve board management for the owner with Board access, administrators and members with an explicit full Board grant. They can rename, duplicate or delete a board and manage columns and groups. Deleting a group clears its rows' group IDs. See `BoardAction` in `src/lib/domain.ts` for the payloads.
- Successful changes to items or board structure increment the board revision. A conflicting revision returns HTTP 409 `STALE_BOARD`. The Castle client fetches the latest workspace automatically after a conflict. The board toolbar has no manual refresh control. Other clients should fetch the current revision and review the affected fields before retrying.
- The board `id` is a UUID. Reject a repeated board ID with HTTP 409. Board, group and column names are nonempty and limited to 180 characters. Column, group and row IDs must be unique within their respective lists. IDs can be reused across boards.
- Supply 1–512 `columns`, up to 5,000 `groups` and 1–5,000 `rows`. Preserve their order. The first column has ID `name`, type `text` and the selected heading. Exclude built-in and formula columns. Use `#RRGGBB` colors for groups and labels. Each label column supports up to 100 distinct options. Validate each row’s optional `groupId` and every cell key against the same board. Require a nonempty `cells.name` for every item.
- Each cell is a string of up to 32,000 characters. Supported column types include `text`, `long-text`, `person-name` (display names without workspace account links), `label` (one of the column’s options), `numbers` (finite decimal), `tags` (JSON string array), `link` (HTTP or HTTPS URL, optionally encoded as `[url, label]`), `checkbox` (`true` or `false`), `email` and `date` (ISO calendar date).
- Each row may contain up to 1,000 historical `updates`, oldest first. Each update includes `body` (1–8,000 characters) and optionally `parentIndex`, the zero-based index of an earlier top-level update on the same row. Historical messages remain on that item.

## Standalone board automations

Use **Automate** on the source board to configure rules. Send `changeBoard` with the current `revision` and an action of `{ kind: "setAutomations", automations: [...] }`. The list replaces that board's rules. An empty list clears them. The server requires Board management and Tasks access. A missing or stale revision returns HTTP 409. Imports cannot submit rules or queued tasks.

Each board supports up to 30 uniquely identified rules. Each rule has `id`, `name`, `enabled`, `trigger`, optional `condition` and one `action`. See `StandaloneAutomation` in `src/lib/domain.ts`.

| Field | Behavior |
| --- | --- |
| Trigger | `{kind:"created"}` matches new top-level items, including item and group copies. `{kind:"changed", columnId, value?}` matches actual edits to that column on an existing top-level item. Omit the value for any change. A target value matches only on entry. |
| Condition | `{columnId, value}` filters the item after the edit. Labels use the stored option, tags match one tag, links match the URL and text ignores case and extra whitespace. |
| Task action | `{kind:"task", recipientId, title, priority, dueDays, effort, groupId?}` creates a To Do task with no project, a source link and an assignment notification. The optional group belongs to Tasks. Due dates offset the Toronto calendar day by 0–365 days. |
| Notification action | `{kind:"notify", recipientId, message}` creates a Reminder linked to the source item. |
| Move action | `{kind:"move", groupId}` moves the item and its subitems to a group on this board. The last matching move wins. |

Titles and messages support `{item}`, `{board}` and the new column `{value}`. Multiple rules can share a trigger. Apply them once inside the board write transaction, including inline, form, file and bulk edits. Imports, restoring items, copying a whole board and renaming labels do not run rules. Label renames update stored targets. The server checks current recipient access for each run. Managers with both pages receive eligible IDs in `workspace.taskAssigneeIds` and `workspace.boardMentionIds`. A task's optional server-managed `boardSource` contains `boardId` and `rowId` only while the viewer can open that item.

The New Listings Creation Tracker starts with a creation task for Ahl regardless of Type and a verification task for Reyman when Listing Status changes to Pending Verification. Existing records are never backfilled. Names resolve to unique accounts when installing these defaults. The saved IDs survive renames. When a preset refers to a pending invitation, preserve the returned recipient ID. Only already-bound presets can use invitation recipients. `workspace.pendingTaskAssignees` supplies their IDs and display names without exposing emails or tokens. `queuedTasks` holds pending events until that exact invitation is accepted. Acceptance creates tasks for active items using current rule settings, starting deadlines that day. Pausing stops new events. Revoking the invitation, deleting the item or rule, or changing the action or assignee cancels affected queued work.

## Standalone tasks

Apply `005_standalone_tasks.sql` before enabling standalone work in PostgreSQL. On creation, supply `projectId: null` for **No project**. On update, omitting `projectId` leaves it unchanged. Non-null IDs must reference an active, accessible project. Project discussions still require a project.

The server assigns `standaloneOwnerId` to the actor creating, duplicating or detaching a standalone task. Linking it to a project clears that field and adds its assignee to the project. Reassigning a standalone task preserves its owner. The API rejects client-supplied ownership fields.

Administrators have access to all standalone work. A manager must be its owner or current assignee. Employees can create work only for themselves and access their own active tasks. They may link a self-created standalone task to an accessible project. Only management can detach a project task or link a standalone task assigned by someone else. Check each standalone task individually for all batch operations. Scope comments, notifications, files and reviews to the same task permissions.

## Onboarding Team

The built-in PostgreSQL backend stores listings and contact history separately from `/api/workspace`. Use `POST /api/onboarding` for reads and writes to keep owner searches out of URLs. Send a same-origin JSON request with the session cookie and `X-Castle-Request: workspace`. Responses are private and uncached. The PostgreSQL endpoint requires migrations `003_listing_onboarding.sql` and `013_onboarding_stages.sql`. Apply `019_intake_follow_up.sql` to exclude reminders for the retired `notifyAM` task from Due counts and follow-up sorting. Demo mode uses browser storage.

The server checks the current employee on every request. Administrators and members with Onboarding Team access share all records. Existing **Listing Onboarding Team** membership grants access by default. An explicit `onboarding` override takes precedence for non-administrators. The assignee tracks responsibility. Assignment to a property or project alone grants no access. A team change takes effect on the next request even for an existing session.

| type | Request fields | Result |
| --- | --- | --- |
| list | view, filter, today, page, sort, search, assigneeId, stage | Eligible people, global counts, matched counts by stage and a page of results. Table pages start at 1 and contain up to 20 records. Pipeline returns up to 8 per stage. |
| detail | id, before? | Listing, up to 20 newest events and a more flag. Pass the oldest returned event ID as before for the next page. |
| create | input | New listing and creation event. Require a name, full address, eligible specialist and plan. |
| update | id, version, input | Replace editable fields and increment the version. Require all launch checks, a current assignee and no blocker for Live. |
| archive | id, version, archived | Archive or restore the listing and increment the version. Restore archived records before editing them. |
| batch | action, listings | Send `archive`, `restore` or `delete` with 1–20 distinct `{id, version, updatedAt}` entries. Returns `{count}` for the entire selection. |
| log | id, kind, text | Append a Note, Call, Email or Meeting without overwriting fields or changing the edit version. |

Use the strict schemas in `src/lib/onboarding.ts` and `src/lib/onboarding-plan.ts`. The six workflow stages run from Intake through Go-Live & Handover. Live is the closed state. The plan contains the Sales completion date, optional preparation override and extension request, reviewer, Listing Team contact, STR licence information, check-in date, preparation checkpoints, task states, corrections and issue reports. Completed task IDs and any explicit task states must agree. Stage advances validate earlier checks, licence status, unresolved issues and approval. The server derives the specialist’s checkpoint start, follow-up activity and approval dates. Only administrators can designate a reviewer. Legacy handovers retain their existing checks.

Setting `plan.licence` to `Not required` excludes `licenceCheck` and `licence` from progress, deadlines and stage requirements while preserving their task states. Readiness Review has four checks. Saved `pricing` progress carries over to Listing Verification and the retired `readiness` ID is ignored on read. Only the assigned onboarding specialist can update `verifyGuidebook`. The listing reviewer owns the other verification checks and can approve launch once all applicable checks are complete. Listings already live under the previous checklist retain their handover without a retroactive guidebook sign-off.

`GET /api/notifications/onboarding` returns `{viewerId, alerts}` for the authenticated onboarding member. Reminders are calculated from current records in Toronto time, using Monday through Friday as business days. The bell polls every 30 seconds and refreshes on open. A same-origin POST with the workspace header accepts `{type:"markAlert", viewerId, id, read}` or `{type:"markAllAlerts", viewerId}`. Both return the updated list. Receipts stay private to the member. The endpoint returns 403 when the member loses access.

The optional listing field `salesRepresentative` accepts `Yilin`, `Evan`, `Charles`, `Ami` or `Other`. Omitting it on update preserves the current selection. It is independent of the onboarding specialist (`assigneeId`).

The listing's `notes` field holds up to 4,000 characters of multiline property information. It defaults to an empty string on older listings. Activity records that the notes changed without copying their contents. If no reviewer is assigned, review defaults to the administrator Reyman, then to the onboarding lead.

Dates use YYYY-MM-DD and an empty string represents an unset date. The server calculates `nextFollowUp` from listing, waiting task and pending licence dates. The due filter includes open records with a follow-up on or before the supplied local day. The unassigned filter includes records whose assignee has lost access.

Batch actions apply to the full selection or none of it. Send the exact version and timestamp from each listing to detect both edits and new activity. Archive and restore retain files and record an event for each listing. Delete permanently removes active or archived listings and their files and activity history.

Other writes return the latest detail response. The server supplies identity, timestamps and activity entries and commits each change and event together. Stale edits return HTTP 409 with `STALE_LISTING`. Reload before reapplying a change. Each listing has its own ID. Multiple active listings may share a property address, including after a restore.

### Listing attachments

Create and update inputs accept up to 20 named HTTP or HTTPS links in `input.attachmentLinks`. An explicit empty array clears links. Omitting the field preserves existing links on edits. URLs are available in the first detail response and omitted from searches and older activity pages.

Apply `004_listing_files.sql` before deploying. The first detail page and successful writes that return a detail response include a `files` array with each attachment's `id`, `name`, byte `size`, `actorId`, `actorName` and `createdAt`. Older activity pages return an empty files array. Keep file metadata and bytes out of workspace snapshots and listing searches.

Use the same session and onboarding membership checks on every request to `/api/onboarding/files`. Both write methods require the same origin and `X-Castle-Request: workspace` header as other onboarding writes.

| Method | Request | Result |
| --- | --- | --- |
| POST | Multipart form with one JSON string field `command` and repeated file parts named `files`. Use the existing create or update command, or `{"type":"attach","id":"listing-id"}`. | Commit listing changes, 1 to 20 nonempty files totaling at most 4 MiB and history together. Return the updated detail. |
| GET | Supply `id` and `fileId` in the query string. | Return the matching file as a private, uncached download, including for archived listings. |
| DELETE | Send JSON with `id` and `fileId`. | Permanently remove one file from the specified active listing, record the removal and return the updated detail. |

File-only changes update the activity timestamp and preserve the listing edit version. Archived listings reject all file changes. The server generates identifiers and uploader metadata. An attachment ID from a different listing cannot be used to retrieve or remove a file.

## Mistake Board

Mistakes are independent team records. Omit `projectId`, `taskId` and `team` from commands. The server records the responsible member’s team when creating or reassigning a mistake. Other edits preserve the recorded team. Logging an issue leaves project memberships, tasks and the shared activity feed unchanged.

Require Overview (`dashboard`) access for reads and writes. Employees can view and manage their own records. Managers can view and manage their team’s records. Administrators and members with full Overview access can manage records across teams. Authorize both the original record and the requested replacement on edits.

Apply `012_standalone_mistakes.sql` before deploying to PostgreSQL. The migration preserves existing records and fills missing teams from the responsible members’ teams at migration time. Workspace snapshots without `mistakes` default to an empty array.

## Boards and automation

`workspace.boards.tasks` and `workspace.boards.projects` each contain independent BoardData. Task and project table commands select one by the `board` field, either `tasks` or `projects`. Older snapshots default to two boards with standard columns, empty settings and no custom cells. Supply the boards on subsequent reads and command responses to persist customization in API mode. A project's absent status and priority display as To Do and Medium.

Built-in values come from the task, project or a computed rollup. Write them via their corresponding task and project commands. Custom cells are strings up to 32,000 characters. The optional `cells` object on a creation command maps custom column IDs to initial values. Reject unknown columns before committing any part of that row. Formula, file and multi-value cells use the codecs supplied by the board UI. The server must scope board cells, references, membership and row order to authorized resources, including in archive views.

The optional `variants` map on each board maps an active column ID to its saved column definitions. Each type retains a separate ID and its own values. Only active cells are returned on authenticated reads. Changing to a new type copies compatible values. References, votes and uploaded files remain attached to their original IDs. Restoring a type restores its values and settings, including current task or project data for a built-in field. The underlying fields remain available to deadlines, assignments and automation rules.

Workspace members can arrange columns and groups. Administrators and managers can configure rules, create projects, edit accessible project rows and archive or restore accessible rows. Employees can edit, duplicate and move their own tasks. Check access to every selected row before committing a batch. Archived resources must be restored before further edits.

Apply automation rules in the same transaction as a change to the built-in status, including submissions and reviews. Match the new status, taking the last matching rule for each field. Offset dates from the current local calendar date. Skip reassignment if the acting user lacks permission. Include the final assignee or project owner in membership, notify them when reassigned and record changes in activity history.

## Pagination and filtering

The current workspace endpoint returns a complete scoped snapshot. The Tasks and Projects boards search, filter, group and sort that snapshot in the browser. CSV export uses the selected filters across the matching rows. Neither endpoint accepts pagination parameters. A backend that needs server-side paging should introduce a versioned collection contract with a cursor and page size before replacing the snapshot implementation.

## Errors

All error bodies use `{ "error": { "code": "STABLE_CODE", "message": "User-facing explanation" } }`. Use 400 for invalid commands, 401 for missing or expired sessions, 403 for authorization or origin failures, 404 for missing resources, 409 for conflicting transitions, and 415 for unsupported media types. The gateway returns 502 for an unavailable or invalid upstream response and 503 for missing server configuration. Backend messages must be appropriate for end users.

## External API mode session and deployment contract

- The browser requests same-origin Next.js routes on Vercel. Only the Next.js server reads `CASTLE_API_BASE_URL`. The NestJS API owns PostgreSQL access on the VPS.
- The future sign-in provider issues a signed or opaque, verifiable `__Host-castle_session` session cookie with `Secure`, `HttpOnly`, `Path=/` and a suitable `SameSite` policy. Sign-in, renewal, revocation and session storage belong to the backend integration.
- Next.js forwards only this named session cookie to the configured NestJS host. The backend must validate the session, bind it to its principal and authorize every resource read, write, owner change and review. Assignee and recipient IDs identify target resources only. Production commands containing a browser-selected acting identity are rejected. Do not accept client-provided roles, privileged headers or identity claims.
- The mutation gateway requires an exact same-origin Origin header, JSON content type and the Castle custom request header. Do not enable cross-origin credentialed CORS. Protect any other cookie-authenticated mutation entry points at the backend as well.
- Both reads and writes bypass the Next.js fetch cache. Responses set `Cache-Control: private, no-store` and vary by cookie. Never cache an authenticated snapshot in a public CDN. Do not log cookies or include secrets in an error response.
- `CASTLE_DATA_MODE=api` requires a configured API and valid session. Setup, network and session errors remain visible. Production snapshots and credentials are never written to local storage.

## Demo behavior

With no configuration the read route creates synthetic employees, projects and date-relative tasks. Browser transactions update a versioned synthetic snapshot in local storage. Demo role selection changes the simulated actor and personal preferences. Files uploaded via updates or board columns use browser-local IndexedDB. Discussions and notifications stay within the demo, and AI replies and confirmed task actions are deterministic simulations. Clear the `castle.synthetic-workspace.v2` site storage entry to restore fresh sample data. n8n and Plaky are unconnected integration placeholders.

## Workspace invitations

The workspace response supports an `invitations` array. Each entry includes `id`, `name`, `email`, `role` (Employee or Manager), optional `projectId` and `team`, `createdAt`, and `status` (Pending, Accepted, or Revoked). Older responses default to an empty array. An administrator can supply the team when inviting a member. Invitations without a team cannot inherit onboarding access from the organization name. The frontend sends `inviteUser` with an `input` object and sends `revokeInvitation` or `acceptInvitation` with an `invitationId` through the existing command interface.

The local demo simulates the recipient in the same browser. The built-in backend uses the link exchange documented above. An external provider implementing email delivery must authenticate the administrator, validate a single-use expiring token and recipient identity, create the membership and session atomically, and enforce access on every request.
