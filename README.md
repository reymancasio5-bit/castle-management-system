# Castle management workspace

Castle includes a PostgreSQL backend in the Next.js app. Sign in to manage projects, assign work, review submissions and invite your team. Each database holds one organization. Demo mode keeps a separate set of synthetic records in the browser.

## Run locally

Use Node.js 24.22.1 or a newer 24.x release and npm for Word conversion. For an installation with an existing `.env.local` and database, run the commands below from the project directory. Install dependencies with `npm ci` first on a fresh checkout.

```sh
npm run db:migrate
npm run dev -- --hostname 127.0.0.1
```

Open [Castle](http://127.0.0.1:3000). On first use, enter your name, email, a password of 8–15 characters and the `CASTLE_SETUP_CODE` value from `.env.local`. The first administrator starts with an empty workspace. You can remove the setup code after setup. Subsequent visits use your email and password. Keep `.env.local` private, including in shared or synced folders.

Use **User access** to invite an Employee or Manager and optionally assign an initial project. Click **Copy invitation link** and deliver it privately to the recipient. Reissuing a link invalidates the previous link. Each link works once, expires after seven days and requires the invited email address. Castle does not email invitations or verify mailbox ownership during signup. A link generated on localhost works on that computer only. Team access from other computers requires a reachable HTTPS deployment.

### Set up a new database on another machine

1. In PostgreSQL, create a dedicated login with a strong random password and no superuser, role creation or database creation privileges. Create a UTF-8 database owned by that login. Set its access so only the intended application and administrative accounts can connect. The local installation uses `castle_app` and `castle_workspace`.
2. Copy `.env.example` to `.env.local` and set `DATABASE_URL` to the new database URL. Percent-encode special characters in the password. Use `CASTLE_DATA_MODE=postgres`.
3. Generate a setup code with `node -e "console.log(require('node:crypto').randomBytes(24).toString('hex'))"` and place it in `CASTLE_SETUP_CODE`. Run the migration and start commands above. Each migration runs once. Append a new numbered SQL file in `db/migrations` to change the schema.
4. For the local production build, use `npm run build` followed by `npm start -- --hostname 127.0.0.1`. Restart the server when changing environment variables.

For a browser demo, set `CASTLE_DATA_MODE=demo` or start with no configuration. Select **Open demo invitation** to simulate joining in a separate tab. Switching modes leaves both datasets intact.

## Explore Castle

| View | What you can do |
| --- | --- |
| Dashboard | Switch demo roles to see the relevant projects, deadlines, review queue, effort chart and activity. Follow the summary links to the underlying tasks. |
| Tasks | Manage assignments, update stages, expand checklists, review submissions and follow each task’s conversation. |
| Projects | Create projects, assign owners, edit members and dates, follow project updates and expand a row to work with its tasks. |
| Board | Import and edit independent spreadsheets. Choose a board in the side panel, search, filter, sort or group its items and open individual item conversations. |
| Onboarding Team | Record new properties, assign follow-ups and move listings through the launch pipeline. |
| Task sidebar | Update progress, edit task fields, toggle subtasks, comment, submit work, approve it or request changes with feedback. |
| Team | Find active teammates and open a profile to inspect assigned work, estimated effort and overdue tasks. |
| User access | Administrators can invite people, manage page access, roles and teams, transfer open work and review access history. |
| Messages | Use the speech bubble in the top-right corner to chat with registered members, exchange photos and files, start calls and group meetings, and share your screen. Available in PostgreSQL mode. |
| Notifications | Use the bell beside your initials to open a linked task, project or board mention, mark a notification read or unread, or mark all as read. |
| AI Assistant | Use the crowned Castle AI icon next to Messages for answers about your visible work. Signed-in PostgreSQL accounts with Assistant access can use it when OpenAI is configured. |
| Reports | Filter by dates and team, inspect trends and progress, and export the filtered work as CSV. |
| Settings | Choose Light or Dark, update your profile and notification preferences, manage organization settings as an administrator and inspect integrations. |

Workspace screens have shareable hash links such as `/#castle/work` and `/#castle/reports`. Browser back and forward navigate between screens. The former `/#castle/assistant` bookmark opens the assistant panel.

The bell replaces the Inbox page and keeps your current screen in place. In PostgreSQL mode, Castle checks for new notifications every 30 seconds while the tab is active and whenever you open the panel.

Select your initials in the top-right corner to open the profile menu. Choose **My profile** to see your details and work, or [Settings](http://127.0.0.1:3000/#castle/settings) to edit your profile and preferences. The profile menu and Settings header both let you switch between Light and Dark or sign out. Your theme is saved in this browser and syncs across tabs. In demo workspaces, the role selector is also in the profile menu.

## Manage User Access

As an administrator, open **User Access → Active Users**. Choose **Manage → Change Role** to switch an active member between Employee and Manager.

To add another administrator, choose **Manage → Make Administrator** for the intended member. Verify the name and email, check the confirmation box and select **Make Administrator**. Both accounts will have full workspace administration, including management of every board. Private messages remain restricted to conversation participants. Existing administrators retain their access.

To reverse a promotion, another administrator can choose **Manage → Remove Admin Access** and confirm. This restores the previous role and page settings, then signs the member out on all devices. The original administrator is protected, and nobody can remove their own administrator access.

Castle checks the new permissions on the next request and refreshes the member’s workspace during notification sync.

Choose **Page Access** beside an active member to review workspace pages. Every checked page grants full access, including creating, editing and deleting records where available. This also applies to pages inherited from a role or team. Existing accounts keep their page list and gain full actions on those pages automatically. Clear a box to block navigation, direct links and related data requests. Click **Save Changes** to apply the selection. Changes appear in **Access History**. Use the reset arrow beside a page or **Reset To Defaults** to return to role and team rules.

Full access to **Tasks** or **Projects** covers that page across the workspace, including its conversations. Review this before granting access. The former Discussions setting has no effect. Use **Projects** to control access to project conversations. Deleting a project also requires access to its linked tasks. Overview, Reports and Assistant use the member’s allowed task and project data. A separate override remains in effect after a change of role or team. Personal settings and sign-out stay available even when all workspace pages are blocked. User access, invitations and account administration remain restricted to administrators.

Anyone with **Board** access can see every [workspace board](#board) and work on its items. Granting full **Board** access also lets the member manage every board. Blocking **Board** hides the boards, their conversations, files and mention notifications, including on boards the member created.

- **Reassign work** to transfer all open tasks, project ownership and listings to one active member. Review the counts before confirming. If the handoff includes listings, choose someone who has access to **Onboarding Team**.
- **Deactivate** to end current sessions and block sign-in. You can transfer open work now or later. Under **Deactivated users**, choose **Reactivate** to let the member sign in again.
- **Remove** blocks sign-in and ends current sessions. Transfer any open work before or during removal. Past assignments, discussions and group chats remain available to authorized members.
- **Removed Users → Restore → Restore Access** lets the same person return with their existing email and password. Review their role, team and page permissions before confirming. They regain their previous access and conversation history. Previously transferred work stays with its new owners. Entering the same email in **Invite A User** also offers to restore the account. If the person never joined and you revoked their invitation, create a new invitation.
- **Removed Users → Delete User** permanently deletes the selected account after you confirm the email address. This clears sign-in credentials, sessions, invitations and personal notifications. The email can receive a new invitation, which creates a separate account with no access to the previous account’s chats. Shared work, files and conversations remain available to authorized members. Access history shows **Deleted user** instead of the former member’s name and email. Deletion leaves the contents of shared messages and notes intact.

Check **Pending invitations** for outstanding links and **Access history** to see who changed access and when. Run `npm run db:migrate` before updating an existing PostgreSQL installation. Migration `008_access_history.sql` imports each existing invitation’s original creation date and last known status. Earlier status changes have no recorded dates.

### AI Assistant and automatic listing analysis

Open the crowned Castle AI icon in the top right corner or choose **Open Assistant** on Overview. Use **Start new chat** for a fresh conversation and **Chat history** to switch between recent chats. The tab keeps up to ten previous chats in memory until you reload or sign out. Use the trash button to clear the current conversation.

Castle sends the question, up to six previous messages from that conversation and a limited summary of visible tasks and projects to OpenAI. Task and project titles may contain sensitive information. Leave credentials and confidential details out of titles and chat. The assistant cannot edit records.

Opening an active listing shows a brief analysis in the Next Step area for users with both Onboarding Team and Assistant access. The analysis uses stage, checklist progress, risk, issue counts and dates. It excludes the address, contact details, files, property notes and other free text. Manual next steps stay separate.

The browser saves your last successful analysis for each listing. Reopening or reloading an unchanged listing reuses it, even on another day. Check the generated date when reading time-sensitive advice. Castle requests a new analysis when the listing version or last update changes, or when this browser has no saved result for your account.

### Analyze a listing file

Open a listing, choose **Files** and select **Analyze with AI** under a file. You need Onboarding Team and Assistant access. Each generation sends that file's contents and a limited listing status summary to OpenAI and may incur API charges. Review the file for confidential information, including embedded data, before sending it.

Your last successful analysis appears below the file even after you reload or edit the listing. **Show analysis** reopens a dismissed result for free. Select **Generate** to request a fresh analysis. If you cancel or the request fails, the previous result stays available.

Listing and file analyses are saved in this browser's site data for your account. They can remain on the device after sign-out. Clearing site data removes them. The cache stores the answer, date and record identifiers without copying the original file into browser storage. Castle keeps these answers separate from the listing and chat.

The assistant reads multilingual documents, including Chinese meeting transcripts, and reports key decisions, risks, dates and recommended actions in English. Check the source before acting on the findings.

- Text files up to 256 KiB include TXT, Markdown, CSV, TSV, JSON, LOG, SRT and VTT. Use UTF-8 for best results. Split larger transcripts into smaller files.
- PDF, DOCX, PPTX, PNG, JPEG and WebP files use the existing listing upload limit of 4 MiB. For Word and PowerPoint files with important diagrams, export a PDF so the model can review page images. See [OpenAI file inputs](https://developers.openai.com/api/docs/guides/file-inputs).

### Configure the assistant

For production, follow [OpenAI setup on the Hostinger VPS](deploy/hostinger/README.md#configure-openai). For local Windows testing with PostgreSQL, run `npm run build` and then `.\scripts\start-ai.ps1` in PowerShell. Enter the key at the masked prompt. The launcher gives the key only to the local server process. Keep it out of the project folder, GitHub, command arguments, chat, screenshots and all `NEXT_PUBLIC_` variables. Without the service, Castle shows availability information and never generates a simulated answer.

### Passwords and recovery email

These controls use Castle's built-in PostgreSQL accounts. Run `npm run db:migrate` for migration `014_password_recovery.sql` and restart all instances with the updated build before using temporary passwords. Older builds do not enforce password-change restrictions.

New passwords must be 8–15 characters long, including when accepting an invitation or changing a password. Existing longer passwords still work at sign-in.

- **User Access → Active Users → Manage → Set Password** lets an administrator set a temporary password of 8–15 characters for an active Employee or Manager. Share it privately with the user. This ends their sessions immediately and records the reset in Access History. Administrators use email recovery for their own accounts.
- **Forgot Password?** on the sign-in screen sends a random one-time password to the active account's email, including for administrators. Use the latest email within 15 minutes. Requesting recovery leaves the current password and sessions working. If the email is missing, check spam and request another. Castle limits requests to two per address in five minutes.
- Signing in with either temporary password opens **Change Your Password**. Enter a different password twice within 15 minutes. Saving signs out all other devices and opens the workspace. If the change screen expires after using an emailed password, request another email.

For recovery mail, configure the five server-only variables in [`.env.example`](.env.example) in `.env.local` and in the hosting provider's environment settings for each deployment. Set `CASTLE_SMTP_HOST` to your SMTP server, `CASTLE_SMTP_PORT` to 587 for STARTTLS or 465 for implicit TLS, `CASTLE_SMTP_USER` and `CASTLE_SMTP_PASSWORD` to your provider's SMTP credentials, and `CASTLE_SMTP_FROM` to a verified sender email address. Restart or redeploy after changing them. Keep credentials out of source control. Without these settings, **Forgot Password?** reports that password email is unavailable. Administrators can still use **Set Password** for active employees and managers.

## Standard Operating Procedures

Open **SOP → Upload SOP** to publish a PDF or Word file (`.docx`, up to 10 MB). Review the title, then choose **Upload** or **Convert & Upload**. The server converts Word files locally and stores only the resulting PDF and document details. Complex layouts can reflow. Upload a PDF directly when exact page layout matters. The reader fits the whole page and scrolls continuously. Choose **Fit Width** for larger text. **Expand Reader** opens the document in full screen, or fills the browser when native full screen is unavailable. Use the arrow keys or page controls to navigate. Press Escape to return to the same page in the library.

Everyone with **SOP** access can read, download, publish and delete procedures. To block the library for a member, clear **SOP** in **User Access → Manage → Page Access**.

PostgreSQL installations need migration `011_sop_documents.sql`. Include the SOP table in database backups. Demo uploads stay in that browser's local storage and demo conversions run on the demo server. To run the converter, keep production dependencies in the server working directory and allow Node.js to launch its local worker.

## Castle Messenger

**Messages** appears when you sign in to the PostgreSQL-backed app with Messages access. Demo mode has no live messaging service. A local authenticated PostgreSQL installation works without a public deployment. Removing access also ends active calls.

Select **Quick messages** beside the notification bell, then select the compose icon. Choose a teammate for a private conversation, or select several people and enter a group name. You can also select **Message** on a teammate’s profile. Minimize the window or choose **Expand messages** for a larger view over your current page. Old Messages bookmarks open the window on your workspace landing page.

- Press Enter to send, or Shift+Enter for another line. Use the smiley for emoji. You can reply, react and edit your own text. Unsent drafts stay in memory until the page reloads.
- Choose the photo or paperclip icon, paste a file, or drop files into the composer. Each message accepts up to five files totaling 4 MiB. JPEG, PNG, GIF and WebP have previews. Files download through a route that checks conversation membership.
- Search within a conversation by message text or filename. Open **Chat details** to pin a chat, mute its message alerts or see its members. Muted chats keep their unread count in the list.
- The directory includes active registered accounts across departments. Pending invitations and demo profiles have no access. Membership controls the chat history and files, including for administrators. This is application access control. Database operators can access stored messages and files.

### Archive and delete

- **Archive message** moves a sent or received message out of your history and search results. Open **Archived** in the conversation list or **Chat details → Archived messages** to search the archive and restore a message to its original place. Attachments stay available there.
- **Delete message** opens a confirmation. **Delete for me** removes the message and attachment access from your account. For messages you sent, **Delete for everyone** removes the text, reactions and attachments for the entire conversation, including other people’s archives. Deletion can’t be undone.
- **Archive chat** in **Chat details** moves the whole conversation to **Archived**. It stays there when new messages arrive. You can still see unread counts in Archived. Use **Unarchive chat** to return it to **All**.
- **Delete chat** clears your copy of the conversation, including individually archived messages. Other members keep their copies and you remain a member. New messages bring the chat back with only the new history. You can also reopen a direct chat by starting a message to that person.

### Calls and group meetings

Starting, answering or joining a call opens a dedicated **Castle | Call** tab. Allow pop-ups for Castle if your browser blocks the tab. You can refresh or close the workspace and keep talking. Leave the call tab open. Closing or reloading the call tab disconnects you, and reopening its URL does not dial anyone. Signing out or losing Messages access also ends the call.

To start a one-time meeting, open **Quick messages** in the top right and select **Meet**. Choose **Voice** or **Video**, name the meeting and select 2–49 teammates. **Start meeting** invites them to a temporary room. While it is active, invitees can join from **Live meetings** in the **All** tab. The room leaves no group chat behind. For an ongoing conversation, use **New message** and **Create Group**. Existing group chats still support calls.

Open a direct or group chat and choose the phone or video icon. Use HTTPS or localhost and allow microphone access. Video also requires camera access. People signed into Castle can answer or decline from any screen. The caller hears a repeating tone until someone answers, everyone declines, the caller cancels or the invitation times out after 45 seconds. Browser audio settings can silence the tone.

- Voice calls and voice meetings use only the microphone. In a video call or meeting, **Turn Camera Off** releases Castle’s webcam access while audio and screen sharing continue. Only **Turn Camera On** requests the camera again during that call. Another tab or app using the camera can keep its indicator lit.
- In a group chat, use **Join** to enter a meeting already in progress, even after dismissing the invitation. **Leave meeting** disconnects you. The meeting continues while at least two people remain.
- **Maximize call** fills the window. **Minimize call** keeps the audio and controls handy while you work. **Hide call** leaves a small call indicator. Select it to bring the window back. These controls keep your microphone, camera and screen share in their current states.
- During a voice or video call, choose **Share screen** and select a tab, window or screen in the browser picker. Participants who join later can see the share too. Your microphone and camera stay independent of the share. Castle shares the display without system audio. Use **Stop sharing** in Castle or the browser to stop. Display capture requires a supported browser, typically on desktop.

Castle handles call setup in PostgreSQL and sends media through WebRTC. Each pair of participants connects directly or through a relay, so larger meetings require more bandwidth and processing power per device. The default configuration uses Google’s public STUN service for address discovery. Participants’ browsers may learn one another’s network addresses. Some networks require a [TURN relay](https://webrtc.org/getting-started/turn-server) for the call to connect.

To use your own infrastructure, set the server environment variable `CASTLE_ICE_SERVERS` to a JSON array such as `[{"urls":"stun:relay.example.com:3478"},{"urls":"turns:relay.example.com:5349"}]`, replacing the example host with your server. For a coturn server using shared-secret authentication, set `CASTLE_TURN_SECRET` on the server to issue one-hour credentials. Otherwise supply `username` and `credential` on each TURN entry. Participants receive the configured credentials, so prefer short-lived ones. Redeploy after environment changes.

### Optional meeting recording

Recording starts when a connected participant with Assistant access clicks **Record**. Everyone sees the recording indicator and a **Stop recording** button. Tell attendees before you start that everyone who joins during recording will receive the entire recording, including discussions they missed. There is no approval prompt. The recording uses the call’s existing cameras, microphones and shared screens. Turning off a camera keeps it off.

When recording stops, Castle sends private emails to the registered address of each eligible attendee, including late joiners and people who left early. Invitees who never joined receive nothing. The email body summarizes the full recorded discussion, decisions and agreed next steps. Each email has two attachments, a playable video with audio and a text transcript. Longer recordings and changes in attendance produce numbered video parts. Everyone receives every part with the same full summary and transcript. For transcripts larger than 2 MiB, each email carries the matching section of the transcript. If the person recording leaves, another eligible participant can take over. Starting another recording starts a separate set of files and recipients.

Castle sends individual microphone clips to OpenAI for transcription. Castle labels each turn with the time within its video part and the participant’s Castle name. People sharing a microphone share a label. Quiet speech, background noise and echoes can affect accuracy. Castle sends the named transcript to OpenAI for summarization with response storage disabled. Very long meetings use the preceding summary alongside the next section. The video stays out of both requests. Check important details against the recording. If a summary is unavailable or incomplete, the email says so and still includes both files.

Use **Stop recording** or **Leave meeting** and keep the recording tab open until it confirms upload or delivery. Use **Retry delivery** in that tab if needed. Castle retries only missing copies. Closing or refreshing the tab early, losing the connection or restarting the server can lose unsent parts. Castle keeps transcripts and summaries in memory and temporarily stages video in a private, unnamed file on the server. Allow up to 2 GiB of temporary space per recording. The server releases files after successful delivery, after 15 minutes without a retry following a delivery failure, or when the process exits. Castle keeps no recording archive in PostgreSQL or chat history. Copies sent by email remain with the mail provider and recipients.

This workflow uses one Castle server process, the existing SMTP credentials and the assistant’s OpenAI key with access to `gpt-transcribe` for audio and `gpt-5.4-mini` on the Responses API for summaries. The hosting proxy must accept multipart requests a little over 10 MiB. Allow for email encoding overhead and provider send limits. Transcription, summaries and email usage may incur charges. Recording requires MediaRecorder, canvas capture and AudioWorklet support in a secure browser context.

### Database and verification

Run `npm.cmd run db:migrate` before starting or updating Castle. Migrations 006 and 007 add Messenger and direct call signaling. Migration 009 adds group meetings and screen sharing status. Migration 010 adds personal archives and deletion. Migration 018 adds temporary meeting rooms and invitation lists. Active chats check for messages about every two seconds. Inactive and background views check less often.

After a production build, run `npm.cmd run test:postgres -- --messenger` to test messaging, calls and recording delivery with temporary accounts, simulated devices, a local test inbox and mock transcription and summary responses. The full PostgreSQL suite also tests access restrictions, private files and call signaling.

## Onboarding Team

Administrators can always see the entire pipeline. To grant access without moving someone to another team, open **User access → Active users → Page access** for the member and check **Onboarding Team**. Team members inherit access unless an administrator explicitly blocks it. Everyone with access shares all onboarding records, including contact details and history.

Administrators can [connect Airtable through n8n](deploy/airtable/README.md) in **Workspace Settings → Integrations**. Listings imported from table 06 start at Intake with a blank specialist. In **Onboarding Team**, filter by **Unassigned**, open the listing and select an **Onboarding Specialist** before advancing the stage. Check the pipeline before creating a listing manually.

1. For manual intake, open **Onboarding Team → New Listing** when Sales completes its Zoho or Airtable form. Enter the property name and address. Multiple listings can share the same address and keep separate files, checklists and activity. Enter the form completion date manually and confirm the specialist. You can select a **Sales Representative** when creating a listing or later from the **Onboarding** tab or **Edit Listing**. The **Listings** table shows the selection between **Stage** and **Specialist**. The specialist coordinates the handover, owner communications and follow-ups. Add optional **Notes** under **Property Details**, directly below **Listing URL**. You can update them in **Edit Listing**.
2. Follow **Intake → Listing Preparation → Readiness Review → Listing Creation → Listing Verification → Go-Live & Handover**. **Live** indicates a finished handover. The standard schedule counts 14 weekdays in Toronto time, including the first business day. It does not skip public holidays. Expand any stage to prepare tasks early. Finish applicable checks before moving forward by button, stage selector or drag and drop.
3. Record whether an STR licence is needed. Selecting **Not required** hides the Intake licence requirements check and the preparation application check. Changing the selection back restores their previous progress. The application deadline and government approval are tracked separately. The specialist receives preparation reminders on days 1, 2, 3, 5 and 7. Report outstanding work or request an extension in **Edit Listing**. Arfey, or the first administrator when no administrator named Arfey is available, manages the preparation deadline and post-launch approvals.
4. Select a task’s status to record progress. Each waiting status keeps the original owner and requires a reason, expected date and follow-up date. Document approval for holds. Log calls, notes, emails and meetings in **Activity**. The notification bell shows upcoming deadlines and inactivity in yellow. Overdue tasks and missed follow-ups notify the responsible person and the lead. Significant issues and tasks more than two business days overdue escalate to the lead.
5. Use **Report issue** to document cause, actions, proposed steps, assistance needs, owner and estimated resolution. Resolve critical issues before launch and major issues before check-in. Minor issues need approval to carry over. Resolve each report and formally close it. Keep supporting evidence in **Files**.
6. The specialist handles listing creation unless the listing already has a separate contact. During **Listing Verification**, the assigned onboarding specialist verifies the guidebook. The reviewer checks listing content and system settings, confirms the Account Manager has held or scheduled the pricing meeting, and approves launch or returns the listing for correction. If no reviewer is assigned, the administrator Reyman reviews it, or the onboarding lead if Reyman is unavailable. Complete handover on the approval date, including outstanding owners and due dates. Publishing to booking channels and contacting owners happen outside Castle.
7. Open a listing or use its **…** menu to **Archive** or **Delete** it. For bulk actions, check individual rows or use the header checkbox to select the current page of filtered results, up to 20 listings. Review the names and addresses before confirming.
8. **Archive** keeps contacts, files and activity history. In **Archived**, restore or delete one or more listings. **Delete** permanently removes the selected records, their files and their activity history for everyone in the workspace.

Migration `013_onboarding_stages.sql` preserves previous stage progress, checks and finished handovers. Migration `019_intake_follow_up.sql` refreshes follow-up dates that came from the retired Intake task to notify the Account Manager.

To remove access, assign the person to another team or choose **Unassigned** and save. The server checks membership on each request. Use the **Unassigned** filter to find listings that need a new assignee. Administrator access remains available regardless of team.

### Attach files to a listing

In **New listing** or **Edit listing**, choose files or drop them into **Attachments**. Review the selection and save the listing to upload everything together. Removing a pending file leaves the original file on your device.

On a saved listing, open **Files** to upload immediately, download individual files or confirm permanent removal. You can add up to 20 files totaling 4 MiB per upload. Use another upload for the next batch. Use **Attach link** in the listing editor or **Files** to share up to 20 web documents per listing. The team can see who uploaded each file and when. The **Activity** tab records additions and removals. Archived listings keep their downloads available.

All administrators and onboarding team members can access these attachments. Use the shared CRM only for files intended for that group. The demo keeps sample listings under `castle.demo-listings.v1` and files in this browser's IndexedDB. PostgreSQL stores real files separately from board documents.

Run `npm run db:migrate` against the intended PostgreSQL database before deploying this feature. Migration `020_shared_listing_addresses.sql` removes the address uniqueness constraint and leaves existing listings intact. Migration `021_onboarding_checklist.sql` refreshes follow-up dates affected by retired or inactive checks.

## Updates on Board, Tasks and Projects

Open the speech bubble beside a board item, task or project. Each has its own **Updates** panel with its own conversation, files and activity. On **Board**, clicking the item name still opens the editor. On **Tasks** and **Projects**, clicking the name opens the corresponding Updates panel.

Existing project conversations are available in **Projects**. Older Discussions links redirect there and still require access to the project.

Type `@` to mention a teammate and press Ctrl+Enter or ⌘+Enter to post. Replies stay with their update. The eye count shows distinct readers, and the thumbs-up button toggles your like. A board mention appears in the recipient’s bell only if they can access that board and item. The link opens the relevant conversation. Imported updates and replies stay with their item and do not send new mentions during import.

In PostgreSQL or demo mode, use the paperclip to attach up to 20 files totaling 10 MiB per post or reply. Use the link button to share a Google Doc, Sheet or other web document. The **Files** tab collects attachments for the item. From there you can add files or links and choose **Share in updates** to publish them together. Archiving a board item keeps its files for restoration. Deleting the item removes files that have no remaining references.

Use the **…** menu beside the task title for **Task details**, **Submissions**, **Edit task** and available workflow actions. The task board shows status and progress.

The **All** dropdown remembers each tab’s selection until you close the sidebar. Filter **Updates** by author, mentions or attachments and **Activity Log** by who made the change. On task and project panels, filter **Files** by source to distinguish update attachments from board files. The menu beside **Updates** changes the sort order. Copied links open the relevant sidebar for a viewer who has access. **Share via email** starts a draft in your mail app with the link. Castle does not receive updates by email.

## Mistake Board

In **Property Operations**, choose **Mistake Board → Log Mistake**. Select the responsible member, describe what happened and check the date. Save the record even if the workspace has no projects or tasks. Castle records the member’s team automatically and keeps it when you edit the record unless you reassign it.

Everyone with **Overview** access can manage mistake records across teams. PostgreSQL installations need migration `012_standalone_mistakes.sql` to keep existing records and remove the project requirement.

## Tasks and Projects boards

On **Tasks**, click **+ Add task** under a group, enter the task name, choose the assignee and due date, and click **Add**. Open the arrow beside the group button and choose **New Task** for the full editor. When there are no active projects, both forms start with **No project**. You can also select **No project** when projects exist. Use **Filter → Project → No project** to find standalone work.

Everyone with **Tasks** access can see, assign, edit, review and delete tasks across the workspace, including standalone tasks created by other people.

To link a standalone task later, choose a project in the **Project** column. This adds the assignee to that project. Choose **No project** to detach a task. Detaching keeps existing project memberships. Deleting a project leaves standalone tasks intact.

Each board has a Main table, Kanban, Calendar, Timeline and Dashboard. Use **Column Center** or the **+** at the end of a header to add fields. Click the column name to change its settings. Use the header menu to sort, hide, freeze or relocate a column. Drag the boundary to resize it. Built-in columns stay connected to the personnel profiles and can be hidden. Adding a custom Status or People column creates a separate field.

To change a column on Tasks or Projects, open its **…** menu, choose **Change column type**, pick a type and confirm with **Change type**. The first column always holds the item name. Selecting a new type copies compatible values and leaves incompatible cells empty. Switching back restores that type’s saved settings and values. Each type keeps its own edits. For example, converting **Due date** to **Text** copies the dates as text. The calendar continues to use the task deadlines, which you can edit from the task menu. Choosing **Date** again displays the current deadlines.

- Use **My templates** in the Column Center to reuse a custom column on either page. Templates contain settings only. **Duplicate column** can also copy editable cell values on the same board. Files, votes and timers start empty.
- On **Tasks**, **Projects**, and **Board**, choose **Create Group** in the top toolbar for the first saved group or **Add New Group** for subsequent groups. Creating a group shows the table with saved groups. Use the adjacent arrow for the full task, project or item editor.
- Use **Group by** to organize rows. Move items with the drag handle or check rows and choose **Move to** in the floating action bar. Use **Change** to edit fields across the selection. Use the arrow beside a row to expand its subitems.
- Use **+** beside the view tabs to save a named view with filters, grouping and sorting. Named views, table layout and templates stay in the current browser for each user.
- Use **Automate** to define status changes that trigger a priority, deadline or assignee update.
- Use the menu beside the title to export tasks or projects to CSV. Archiving a project hides its tasks until restored.
- Select active tasks and choose **Delete** on the selection toolbar or a task's row menu. Confirming permanently removes the selected tasks, their updates, unshared attachments and related notifications. Project discussions and files still referenced elsewhere remain available. Choose **Archive** for a reversible change.
- On **Projects**, select one or more projects and choose **Delete** on the bottom toolbar, or open a project's **…** menu and choose **Delete**. Deleting a project with linked tasks requires access to those tasks. Review the project names and task count before confirming. If the set of linked tasks changes, close the dialog and review the updated selection.
- Project deletion permanently removes all its tasks, including archived tasks, discussions, associated notifications, history and unshared files. Workspace members and invitations remain, with the deleted project removed from invitations. Mistake records, files used elsewhere and listing onboarding records stay intact. To hide a project and restore it later, use **Archive**.
- Formula cells support arithmetic, references such as {Hours} * {Rate}, SUM, AVERAGE, MIN, MAX and ROUND. Connect boards and Mirror can show linked data from the other board. Mirror reflects changes at the source.
- In PostgreSQL mode, **Files** columns store the bytes in the database and check row access on each download. Upload up to 20 files totaling 10 MiB at once. Removing the last reference deletes the file. In demo and upstream API modes, board files use browser-local IndexedDB.

### Attach files and links

In Tasks and Projects, open a **Doc** or **Long Text** cell and choose **Attach files** or drop files into the attachment area. You can save attachments with or without notes. **Save** applies your edits and **Cancel** discards them. A paperclip count in the cell shows how many attachments it contains.

The same options are available when creating and editing tasks, projects, board items, subitems and mistake records, and when submitting work for review. In PostgreSQL and demo mode, each save accepts any file type, including PDF, Word and Excel, with up to 20 files totaling 10 MiB. Demo files stay in the current browser. Older submissions and discussions that stored only a filename still display that name.

Choose **Attach link**, paste the sharing URL and optionally name the document. Choose **Add link** and save the form. Links open the original document and retain its sharing permissions. **Files** columns save uploads and links immediately.

Notifications appear in the app. Task emails, desktop alerts and Plaky are unavailable. The n8n integration supports Airtable listing intake in PostgreSQL mode.

## Board

Open **Board** to work with imported spreadsheets or choose **New Board** to start from scratch. Boards stay separate from assigned tasks, projects and workload reports. People columns store display names. To notify a teammate, mention them in an item update.

**Workspace Boards** includes existing boards that were previously private, new boards, imports and copies. Only signed-in workspace members with **Board** access can open them. Members who gain access later see the same list. Everyone with access can create boards and edit, archive or delete items. There is no per-board sharing or private mode.

Everyone with **Board** access can manage columns and groups and use **Board Options** to rename, duplicate or delete any board. A copy is visible to the same workspace members.

Castle applies saved changes automatically. In PostgreSQL mode it also checks for changes when you return to the tab or reconnect. The board toolbar no longer has a manual refresh button.

1. Open **Board → Import**. Select a monday.com Excel workbook (.xlsx), a Plaky CSV or another delimited table. The browser reads the file locally. Choose one worksheet per import.
2. Review the worksheet, header row and date order. Plaky uses day/month/year. If a Chinese CSV looks wrong, try GB18030 or Big5 under **Text encoding**. Excel dates come from the workbook.
3. Review **Match columns**. Choose one required item name and an optional board group. Adjust the suggested types or skip unwanted columns. Monday group headings stay separate from fields such as 分组. Repeated headers and group totals are excluded. A companion updates sheet can attach discussions by unique item ID. Parent IDs, links and asset references remain available as data.
4. Check the preview and **Board Name**. Click **Import Board** to create an editable workspace board. Each import creates a separate copy. Changes in Castle do not sync back to the source.

New imports can nest one level of subitems from monday.com sections or matching Plaky parent IDs. Ambiguous links or conflicting groups leave the rows separate. Existing boards are editable without reimporting. Importing again to detect parent links creates a second board.

Select a board in **Content** or use **Find a Board**. The board list and main navigation collapse independently. On small screens use **Show Boards** by the title.

- Click a cell to edit it or an item name to edit all fields. Use the speech bubble for updates and replies. Open an item's menu to add a subitem. Select several rows to edit, move, duplicate, archive or delete them together. Moving a parent moves its subitems too. Deleting a parent also deletes archived subitems. Use **Archived Items** to restore archived work.
- In **Main Table**, drag items, groups and columns to reorder them. Drag a column edge to resize it. Use group and column menus to change names, types, labels and colors. Deleting a group keeps its rows as ungrouped items.
- In **Kanban**, drag a card between lanes to change its value. In **Calendar**, move an item to change its date. Both views edit the same board as the table.
- **Saved Views** keeps personal searches, filters, sorts, grouping and hidden columns in the current browser. **Export CSV** includes visible columns and matching active rows, limited to the selection if you checked any matching items.

Files are limited to 10 MB, 512 source columns and 5,000 items per board, including subitems and archived rows. The mapped data must fit the 2 MiB request limit. Split larger files into smaller boards. PostgreSQL saves each import in one transaction. Demo changes stay in this browser.

For a sample from your own exports, run `npm run build` and then `npm run demo:imports -- "path/to/board.xlsx" "path/to/tracker.csv"`. Open [Board in the local demo](http://127.0.0.1:3218/#castle/board). The script uses up to eight items per group plus an example discussion if available. It keeps samples in memory, listens on loopback only and forces demo mode. Use a fresh browser session if this origin has an older saved demo.

## Demo-only behavior

- The persistent **Demo** label and role selector identify the simulation. The initial dataset contains seven employees, two projects and three tasks, with dates relative to the first visit. The selector changes the synthetic viewer.
- Task edits, discussions, settings, submissions and notification read status persist in the current browser. Remove the `castle.synthetic-workspace.v2` local storage entry to reset the dataset.
- AI requests are disabled in the demo. The assistant requires an authenticated PostgreSQL workspace.
- Files in demo updates use browser-local IndexedDB. The n8n and Plaky entries display **Not connected**. Notifications stay inside the app.

## Architecture and API mode

The app uses Next.js App Router, strict TypeScript, Tailwind CSS, shadcn-style Radix dialog components, Lucide icons, TanStack Query, React Hook Form, Zod and Recharts. Geist is bundled locally.

- `src/lib/domain.ts` defines shared schemas, types and the `CastleApi` interface.
- `src/lib/seed.ts` and `src/lib/mock-api.ts` provide synthetic data and validated demo operations.
- `src/lib/api.ts` selects the browser adapter from the server’s mode response. `HttpCastleApi` calls the same-origin Next.js routes.
- `src/lib/server-api.ts` selects the backend. The route handlers in `src/lib/server` manage authentication, transactions, file storage and PostgreSQL queries. `src/lib/workspace.ts` scopes responses and authorizes commands.
- `src/components/work` and `src/components/operations` contain the workspace views.

The optional external gateway uses `CASTLE_DATA_MODE=api` and `CASTLE_API_BASE_URL`. It requires a compatible service and session provider. See the [API contract](API_CONTRACT.md) for both backends.

## Verification

```sh
npm run typecheck
npm run lint
npm test
npm run build
npm run test:postgres
npm run test:browser
```

The PostgreSQL suite uses the production build and creates disposable schemas in a local database. It needs permission to create schemas. It runs HTTP and browser checks, removing each test schema afterward. Recovery tests override the SMTP settings with a local test inbox that only accepts synthetic addresses ending in `@castle.example`. The demo browser suite uses port 3100. Both use installed Microsoft Edge on Windows when available. On other systems install Chromium with `npx playwright install chromium`. Set `PLAYWRIGHT_CHANNEL` to select an installed browser channel.

## Deploy to Vercel

### Connect the Castle site to this Windows PC for a testing session

Open PowerShell in this checkout. Check that the PostgreSQL Windows service is running, then start the tunnel.

```powershell
Get-Service postgresql-x64-19
npm.cmd run db:vercel
```

Wait for **Verified Castle sign-in against PostgreSQL**. Open [the Castle site](https://castle-management-system.vercel.app) and sign in with your existing Castle account. Keep this PC awake, connected to the internet and running the command. The site uses the same database as the local app. Changes made there affect real records. You do not need to start the local Next.js website.

**To stop**, press Ctrl+C in that terminal, or run `npm.cmd run db:stop` from another terminal in the same directory. This also stops a session started in the background. The Vercel site stays deployed, but database operations will fail until you reconnect. **To reconnect**, run `npm.cmd run db:vercel` again. Each run publishes the current application files from this folder to the linked **production** site, including local edits. Review those files first. It does not push to GitHub.

#### What the command does

1. Reads the dedicated login from `.env.local`, checks that the database is local and already has a Castle account, and tries a read-only query.
2. Starts a WebSocket bridge on an ephemeral loopback port, then opens a [Cloudflare Quick Tunnel](https://developers.cloudflare.com/tunnel/get-started/quick-tunnels/) to that bridge. It rejects unauthenticated connections. Vercel's Node.js `pg` client and the bridge authenticate each other with fresh TLS certificates inside the WebSocket. The bridge forwards only to the configured PostgreSQL port on `127.0.0.1`. No router port forwarding or new firewall rule is needed.
3. Checks both a rejected anonymous WebSocket and a successful PostgreSQL query through Cloudflare. A temporary DNS failure (`ENOTFOUND`) can take several minutes to clear. The command retries for up to 25 minutes. Restarting while DNS is pending starts the wait over with a new address.
4. Sets two [Vercel production secrets](https://vercel.com/docs/environment-variables) via standard input. `CASTLE_DATA_MODE` selects `postgres`. `CASTLE_POSTGRES_TUNNEL` contains the hostname, token, client credentials, trusted bridge certificate and the dedicated database login including its password. Never print or share this value. The server's private key stays in memory on this PC. The setup code and local environment file are excluded from deployment.
5. Redeploys so Vercel uses the new address. A signed-out request to [the workspace API](https://castle-management-system.vercel.app/api/workspace) should return HTTP 401 with `SIGN_IN_REQUIRED` after querying the accounts table. A demo response means the deployment is still serving demonstration data.

Each Quick Tunnel is temporary. Restart before the seven-day certificates expire, or after a reboot or tunnel failure. Stopping ends access through this tunnel. It leaves the Vercel secrets in place. To retire the setup, stop it, remove the two variables in Vercel's production environment and redeploy to restore demo mode. Previous deployments retain their own environment values. Rotate the PostgreSQL login and update `.env.local` if you also need to revoke that password. A push to the linked Git branch deploys that branch's code, so keep the tunnel integration in any code you publish while using this setup.

#### Checks and recovery

- `npm.cmd run db:tunnel -- --local` checks the local bridge and database only. `npm.cmd run db:tunnel` also tests a fresh Quick Tunnel and closes it. Neither modifies Vercel. `npm.cmd run test:tunnel` tests the access controls with a disposable local echo server.
- This PC uses Node.js 24, Git for Windows with OpenSSL 3, and the verified `%LOCALAPPDATA%\Castle\Tools\cloudflared-2026.12.1.exe`. Keep those installed. The older `npm run tunnel` shares a locally running website and serves a different purpose.
- If Vercel asks for authentication again, run `npx.cmd --yes vercel@69.7.0 login` and approve the code in your browser. If the project link is missing, run `npx.cmd --yes vercel@69.7.0 link --scope castle-5832 --project castle-management-system` and preserve your existing `.env.local`. Retry the reconnect command.
- Quick Tunnels are for testing. Large attachments can also hit the [Vercel Function request limit](https://vercel.com/docs/functions/limitations#request-body-size). Use a stable, managed database or named tunnel for an always-on workspace.

### Other Vercel installations

1. Push the source and `package-lock.json` to your Git provider and import the repository into Vercel.
2. Select the **Next.js** framework preset, the repository root, and Node.js 22 or newer.
3. Set `CASTLE_DATA_MODE=demo` for the frontend demonstration. The demo needs no additional environment variables.
4. Deploy with the standard `npm run build` command. Open the deployed root to view the Castle Overview.
5. For a hosted workspace, use a PostgreSQL database reachable from the server, apply the migrations and configure server-only environment variables for that deployment. A hosted app cannot connect to the database on your PC via `127.0.0.1`. Review backups, request size limits and file storage capacity before sharing it with a team.
