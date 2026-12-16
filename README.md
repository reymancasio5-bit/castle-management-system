# Castle management workspace

Castle includes a PostgreSQL backend in the Next.js app. Sign in to manage projects, assign work, review submissions and invite your team. Each database holds one organization. Demo mode keeps a separate set of synthetic records in the browser.

## Run locally

Use Node.js 22.18 or later and npm. For an installation with an existing `.env.local` and database, run the commands below from the project directory. Install dependencies with `npm ci` first on a fresh checkout.

```sh
npm run db:migrate
npm run dev -- --hostname 127.0.0.1
```

Open [Castle](http://127.0.0.1:3000). On first use, enter your name, email, a password of 12–128 characters and the `CASTLE_SETUP_CODE` value from `.env.local`. The first administrator starts with an empty workspace. You can remove the setup code after setup. Subsequent visits use your email and password. Keep `.env.local` private, including in shared or synced folders.

Use **User access** to invite an Employee or Manager and optionally assign an initial project. Click **Copy invitation link** and deliver it privately to the recipient. Reissuing a link invalidates the previous link. Each link works once, expires after seven days and requires the invited email address. Castle does not send email or check mailbox ownership. A link generated on localhost works on that computer only. Team access from other computers requires a reachable HTTPS deployment.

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
| My Work | Manage assignments, update stages, expand task checklists, or open the editor and review submissions. |
| Projects | Create projects, assign owners, edit members and dates, and expand a row to work with its tasks. |
| Task sidebar | Update progress, edit task fields, toggle subtasks, comment, submit work, approve it or request changes with feedback. |
| Team | Open a profile to inspect assigned work, estimated effort and overdue tasks. |
| Inbox and discussions | Open work from notifications, post updates, reply, mention teammates, attach files and see who liked an update. |
| Assistant | Ask about progress and overdue work. Answers are calculated from visible records. The supplier assignment example is available in demo mode. |
| Reports | Filter by dates and team, inspect trends and progress, and export the filtered work as CSV. |
| Settings | Choose Light or Dark, update your profile and notification preferences, manage organization settings as an administrator and inspect integrations. |

Workspace screens have shareable hash links such as `/#castle/work`, `/#castle/assistant` and `/#castle/reports`. Browser back and forward navigate between screens.

Select your initials in the top-right corner to open the profile menu. Choose **My profile** to see your details and work, or [Settings](http://127.0.0.1:3000/#castle/settings) to edit your profile and preferences. The profile menu and Settings header both let you switch between Light and Dark or sign out. Your theme is saved in this browser and syncs across tabs. In demo workspaces, the role selector is also in the profile menu.

## Updates and discussions

Click a project or task name or its speech bubble to open the **Updates** sidebar. The **Discussions** page shows the same project conversations. Type `@` to mention a teammate, use the paperclip to attach files and press Ctrl+Enter or ⌘+Enter to post. Replies stay with their update. The eye count shows distinct readers, and the thumbs-up button toggles your like.

Use the **…** menu beside the task title for **Task details**, **Submissions**, **Edit task** and available workflow actions. The task board shows status and progress.

The **All** dropdown stays in place and remembers each tab’s selection until you close the sidebar. Filter **Updates** by author, mentions or attachments, **Files** by source (updates and replies or board attachments), and **Activity Log** by who made the change. The menu beside **Updates** changes the sort order. Copied links open the relevant sidebar for a viewer who has access. **Share via email** starts a draft in your mail app with the link. Castle does not receive updates by email.

## Tasks and Projects boards

Each board has a Main table, Kanban, Calendar, Timeline and Dashboard. Use **Column Center** or the **+** at the end of a header to add fields. Click the column name to change its settings. Use the header menu to sort, hide, freeze or relocate a column. Drag the boundary to resize it. Built-in columns stay connected to the personnel profiles and can be hidden. Adding a custom Status or People column creates a separate field.

To change a column on Tasks or Projects, open its **…** menu, choose **Change column type**, pick a type and confirm with **Change type**. The first column always holds the item name. Selecting a new type copies compatible values and leaves incompatible cells empty. Switching back restores that type’s saved settings and values. Each type keeps its own edits. For example, converting **Due date** to **Text** copies the dates as text. The calendar continues to use the task deadlines, which you can edit from the task menu. Choosing **Date** again displays the current deadlines.

- Use **My templates** in the Column Center to reuse a custom column on either page. Templates contain settings only. **Duplicate column** can also copy editable cell values on the same board. Files, votes and timers start empty.
- Use **Group by** to organize rows. **Add new group** switches to manual groups. Move items with the drag handle or check rows and choose **Move to** in the floating action bar. Use **Change** to edit fields across the selection. Use the arrow beside a row to expand its subitems.
- Use **+** beside the view tabs to save a named view with filters, grouping and sorting. Named views, table layout and templates stay in the current browser for each user.
- **Automate** lets managers and administrators define status changes that trigger a priority, deadline or assignee update. Reassignment requires a status change by a manager or administrator.
- The menu beside the board title provides CSV export, import and archived items. Imports add new rows after preview and confirmation. Archive and import require management access. Archiving a project also hides its tasks until restored.
- Formula cells support arithmetic, references such as {Hours} * {Rate}, SUM, AVERAGE, MIN, MAX and ROUND. Connect boards and Mirror can show linked data from the other board. Mirror reflects changes at the source.
- In PostgreSQL mode, **Files** columns store the bytes in the database and check row access on each download. Upload up to 20 files totaling 10 MiB at once. Removing the last reference deletes the file. In demo and upstream API modes, board files use browser-local IndexedDB.

Task submission references and older discussion file names remain text only. New updates and replies support real file uploads in PostgreSQL and demo mode. Notifications appear in the app. Email delivery, desktop alerts, password recovery and the external n8n and Plaky integrations are unavailable.

## Demo-only behavior

- The persistent **Demo** label and role selector identify the simulation. The initial dataset contains seven employees, two projects and three tasks, with dates relative to the first visit. The selector changes the synthetic viewer.
- Task edits, discussions, settings, submissions and inbox state persist in the current browser. Remove the `castle.synthetic-workspace.v2` local storage entry to reset the dataset.
- The assistant uses deterministic responses derived from the workspace. A proposed assignment changes the dataset only after confirmation.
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

The PostgreSQL suite uses the production build and creates disposable schemas in a local database. It needs permission to create schemas. It runs HTTP and browser checks, removing each test schema afterward. The demo browser suite uses port 3100. Both use installed Microsoft Edge on Windows when available. On other systems install Chromium with `npx playwright install chromium`. Set `PLAYWRIGHT_CHANNEL` to select an installed browser channel.

## Deploy to Vercel

1. Push the source and `package-lock.json` to your Git provider and import the repository into Vercel.
2. Select the **Next.js** framework preset, the repository root, and Node.js 22 or newer.
3. Set `CASTLE_DATA_MODE=demo` for the frontend demonstration. The demo needs no additional environment variables.
4. Deploy with the standard `npm run build` command. Open the deployed root to view the Castle Overview.
5. For a hosted workspace, use a PostgreSQL database reachable from the server, apply the migrations and configure server-only environment variables for that deployment. A hosted app cannot connect to the database on your PC via `127.0.0.1`. Review backups, request size limits and file storage capacity before sharing it with a team.
