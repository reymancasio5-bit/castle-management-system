# Castle and the BrewedOps project portfolio

Castle opens on the administrator’s Overview. Use **User access** to invite an Employee or Manager by email address and optionally assign an initial project. In demo mode, **Open demo invitation** opens a new tab where the recipient can accept and try their workspace. The admin tab tracks the invitation status. Demo records persist in this browser, and the invited identity persists for that tab. Administrators can open the project portfolio from the sidebar.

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
| My Work | Search, filter, sort and paginate tasks, switch to a Kanban board, create tasks or open the editor. |
| Projects | Inspect progress, owner and target date. Open a project for its work, members, discussions and activity. |
| Task details | Change task fields, toggle subtasks, comment, submit work with a demo attachment, approve work or request changes with feedback. |
| Team | Open a profile to inspect assigned work, estimated effort and overdue tasks. |
| Inbox and discussions | Open relevant work from notifications, mark messages read, post threads, reply and mention teammates. |
| AI Assistant | Ask about progress and overdue work. Preview a supplier review assignment for Sarah and confirm it to add the task. |
| Reports | Filter by dates and team, inspect trends and progress, and export the filtered work as CSV. |
| Settings | Update profile and notification preferences, manage organization settings as an administrator and inspect integration status. |

Workspace screens have shareable hash links such as `/#castle/work`, `/#castle/assistant` and `/#castle/reports`. Browser back and forward navigate between screens.

## Demo-only behavior

- The persistent **Demo** label and role selector identify the simulation. The initial dataset contains 12 employees, five projects and 35 tasks, with dates relative to the first visit. The selector changes the synthetic viewer.
- Task edits, discussions, settings, submissions and inbox state persist in the current browser. Remove the `castle.synthetic-workspace.v1` local storage entry to reset the dataset.
- The assistant uses deterministic responses derived from the workspace. A proposed assignment changes the dataset only after confirmation.
- Attachments are metadata. The n8n and Plaky entries display **Not connected**. Notifications stay inside the app.
- The portfolio portrait and project previews were recreated for this implementation. The visit count reproduces the reference. Social controls show the displayed handle and offer platform search where available.

## Architecture and API mode

The app uses Next.js App Router, strict TypeScript, Tailwind CSS, shadcn-style Radix dialog components, Lucide icons, TanStack Query, React Hook Form, Zod and Recharts. Geist is bundled locally.

- `src/lib/domain.ts` defines shared schemas, types and the `CastleApi` interface.
- `src/lib/seed.ts` and `src/lib/mock-api.ts` provide synthetic data and validated demo operations.
- `src/lib/api.ts` selects the browser adapter from the server’s mode response. `HttpCastleApi` calls the same-origin Next.js routes.
- `src/lib/server-api.ts` reads the server-only environment, and the gateway forwards validated requests to fixed upstream endpoints.
- `src/components/portfolio`, `work` and `operations` contain the portfolio and workspace views.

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
4. Deploy with the standard `npm run build` command. Open the deployed root to view the portfolio, then select **Castle workspace**.
5. When the backend and authentication service are ready, add the server-only API settings for the intended environment and redeploy. Keep credentials and API configuration on the server.
