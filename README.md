# Castle management workspace

Castle opens on the administrator’s Overview. Use **User access** to invite an Employee or Manager by email address and optionally assign an initial project. In demo mode, **Open demo invitation** opens a new tab where the recipient can accept and try their workspace. The admin tab tracks the invitation status. Demo records persist in this browser, and the invited identity persists for that tab.

## Run locally

Use Node.js 22 LTS or newer and npm. The default demo works immediately with synthetic data.

```sh
npm ci
npm run dev
```

Open [the local application](http://localhost:3000). To make an explicit data-mode selection, copy `.env.example` to `.env.local` and set `CASTLE_DATA_MODE=demo`.

## Explore Castle

| View | What you can do |
| --- | --- |
| Dashboard | Switch demo roles to see the relevant projects, deadlines, review queue, effort chart and activity. Follow the summary links to the underlying tasks. |
| My Work | Manage assignments, update stages, expand task checklists, or open the editor and review submissions. |
| Projects | Create projects, assign owners, edit members and dates, and expand a row to work with its tasks. |
| Task details | Change task fields, toggle subtasks, comment, submit work with a demo attachment, approve work or request changes with feedback. |
| Team | Open a profile to inspect assigned work, estimated effort and overdue tasks. |
| Inbox and discussions | Open relevant work from notifications, mark messages read, post threads, reply and mention teammates. |
| AI Assistant | Ask about progress and overdue work. Preview a supplier review assignment for Joey and confirm it to add the task. |
| Reports | Filter by dates and team, inspect trends and progress, and export the filtered work as CSV. |
| Settings | Choose Light or Dark in Appearance, update your profile and notification preferences, manage organization settings as an administrator and inspect integrations. |

Workspace screens have shareable hash links such as `/#castle/work`, `/#castle/assistant` and `/#castle/reports`. Browser back and forward navigate between screens.

Use [Settings and Appearance](http://127.0.0.1:3000/#castle/settings/appearance) for side-by-side previews or select Light or Dark at the bottom of the sidebar. Theme and text size are saved independently in this browser and sync across tabs.

## Tasks and Projects boards

Each board has a Main table, Kanban, Calendar, Timeline and Dashboard. Use **Column Center** or the **+** at the end of a header to add fields. Click the column name to change its settings. Use the header menu to sort, hide, freeze or relocate a column. Drag the boundary to resize it. Built-in columns stay connected to the personnel profiles and can be hidden. Adding a custom Status or People column creates a separate field.

- Use **My templates** in the Column Center to reuse a custom column on either page. Templates contain settings only. **Duplicate column** can also copy editable cell values on the same board. Files, votes and timers start empty.
- Use **Group by** to organize rows. **Add new group** switches to manual groups. Move items with the drag handle or select rows and choose **Change**. Use the arrow beside a row to expand its subitems.
- Use **+** beside the view tabs to save a named view with filters, grouping and sorting. Named views, table layout and templates stay in the current browser for each user.
- **Automate** lets managers and administrators define status changes that trigger a priority, deadline or assignee update. Reassignment requires a status change by a manager or administrator.
- The menu beside the board title provides CSV export, import and archived items. Imports add new rows after preview and confirmation. Archive and import require management access. Archiving a project also hides its tasks until restored.
- Formula cells support arithmetic, references such as {Hours} * {Rate}, SUM, AVERAGE, MIN, MAX and ROUND. Connect boards and Mirror can show linked data from the other board. Mirror reflects changes at the source.
- File column uploads use IndexedDB in this browser. A copied board link opens the page in the recipient's own workspace. It cannot transfer demo data or local files.

## Demo-only behavior

- The persistent **Demo** label and role selector identify the simulation. The initial dataset contains seven employees, two projects and three tasks, with dates relative to the first visit. The selector changes the synthetic viewer.
- Task edits, discussions, settings, submissions and inbox state persist in the current browser. Remove the `castle.synthetic-workspace.v2` local storage entry to reset the dataset.
- The assistant uses deterministic responses derived from the workspace. A proposed assignment changes the dataset only after confirmation.
- Task and discussion attachments are metadata. The n8n and Plaky entries display **Not connected**. Notifications stay inside the app.

## Architecture and API mode

The app uses Next.js App Router, strict TypeScript, Tailwind CSS, shadcn-style Radix dialog components, Lucide icons, TanStack Query, React Hook Form, Zod and Recharts. Geist is bundled locally.

- `src/lib/domain.ts` defines shared schemas, types and the `CastleApi` interface.
- `src/lib/seed.ts` and `src/lib/mock-api.ts` provide synthetic data and validated demo operations.
- `src/lib/api.ts` selects the browser adapter from the server’s mode response. `HttpCastleApi` calls the same-origin Next.js routes.
- `src/lib/server-api.ts` reads the server-only environment, and the gateway forwards validated requests to fixed upstream endpoints.
- `src/components/work` and `src/components/operations` contain the workspace views.

For the future live service, set `CASTLE_DATA_MODE=api` and `CASTLE_API_BASE_URL` to your NestJS API prefix in the server environment. Missing configuration produces a setup error. A compatible backend and a valid session are required to use API mode. The API must enforce authorization on every resource and validate the session identity. The route contract covers expected requests, responses, caching, CSRF checks and secure cookies. [API contract](API_CONTRACT.md)

## Verification

```sh
npm run typecheck
npm run lint
npm test
npm run build
npm run test:browser
```

The browser suite starts or reuses a local production server on port 3100. It uses installed Microsoft Edge on Windows when available. On other systems install Chromium with `npx playwright install chromium`. Set `PLAYWRIGHT_CHANNEL` to select an installed browser channel.

## Deploy to Vercel

1. Push the source and `package-lock.json` to your Git provider and import the repository into Vercel.
2. Select the **Next.js** framework preset, the repository root, and Node.js 22 or newer.
3. Set `CASTLE_DATA_MODE=demo` for the frontend demonstration. The demo needs no additional environment variables.
4. Deploy with the standard `npm run build` command. Open the deployed root to view the Castle Overview.
5. When the backend and authentication service are ready, add the server-only API settings for the intended environment and redeploy. Keep credentials and API configuration on the server.
