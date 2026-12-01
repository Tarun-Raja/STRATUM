# STRATUM frontend

Phase 4.4.1 delivers a six-chapter public research site, API-backed authentication, and the authenticated Overview and Research pages. Routes for later workflows display their planned phase.

## Local setup

This frontend targets Node.js 24.x and npm 11.x. The lockfile was generated with Node.js 24.14.0 and npm 11.9.0 on Windows. Use current Chromium, Firefox or Safari versions with support for CSS colour mixing and AbortSignal composition.

Start the existing backend from the repository root after preparing the local PostgreSQL database, Alembic revision `0002_batch_metadata`, trusted bundle 1.0.0 and backend `.env`. Perform first-time setup using the backend instructions. [Backend setup](../backend/README.md)

```powershell
.\.venv-app\Scripts\python.exe -m uvicorn backend.app.main:create_app --factory --host 127.0.0.1 --port 8000 --no-proxy-headers
```

In a separate terminal at the repository root, run the frontend.

```powershell
Set-Location frontend
npm.cmd ci
npm.cmd run dev -- --port 5173 --strictPort
```

Open `http://127.0.0.1:5173/`. Vite proxies `/api/v1/` and `/health/` to port 8000. No frontend environment file is required locally. For a custom API origin, copy `.env.example` to `.env.local` and set `VITE_API_BASE_URL` to the HTTPS origin, or HTTP on loopback. The value is public build configuration. For cross-origin access, the backend must allow the exact frontend origin. The current backend does not expose Retry-After to cross-origin JavaScript, so the client can only show the server wait duration when the header is available. The same-origin proxy preserves it.

## Checks and production bundle

Run from `frontend/`:

```powershell
npm.cmd run typecheck
npm.cmd run lint
npm.cmd test
npm.cmd run build
npx.cmd playwright install chromium
npm.cmd run test:browser
```

For an existing Edge install, set `$env:STRATUM_BROWSER_CHANNEL = 'msedge'` in the test terminal and skip the Chromium download. Set `$env:STRATUM_CAPTURE = '1'` to write the review images to `.visual-review-refined/`. The original review is preserved in `.visual-review/`. Browser tests start a production preview on port 4173 and intercept application API requests with **synthetic fixtures**. The tests require no backend or database. The build emits `dist/`. A production static host needs SPA routing to `index.html` for frontend URLs and a same-origin reverse proxy for API and health routes, or an explicitly configured API origin and allowed CORS origin. Serve only `dist/`.

To manage the preview separately, run `npm.cmd run preview -- --port 4173 --strictPort` in another terminal and set `$env:STRATUM_USE_EXISTING_PREVIEW = '1'` for the browser test command.

## Architecture

- `src/app` owns routing, providers and the dark-default theme. Only the theme preference is stored in localStorage. Shared CSS custom properties map to Tailwind v4 utilities.
- `src/lib/api` holds concrete API response types and an origin-scoped fetch client. Requests omit cookies, reject redirects, time out, can be cancelled, and support both JSON and browser-managed multipart boundaries.
- `src/features/auth` handles register, sign-in, profile retrieval and the in-memory session. Registration moves to sign-in using the backend’s ID-only response. Refreshing or reopening clears the session. Logout clears the browser state, while the issued token remains subject to backend expiry. A protected 401 or the reported expiry clears the active session.
- `src/features/workspace` contains grouped navigation, account controls, a responsive inspector column and Overview resources. The Overview reads the owned wafer page and loaded model evidence. Readiness comes from the backend. Recent wafer timestamps are ingestion timestamps formatted in the browser’s locale and timezone.
- `src/features/landing` owns the static research projection and the lazy GSAP ScrollTrigger choreography. Media queries switch to normal document flow at small sizes and when reduced motion is requested. Route unmounts revert the scoped GSAP context and cancel outstanding reads. The hero and material chapters share one scene. CSS transforms position three locally served studio-rendered WebP plates (272 kB combined). A cached decode promise gates the handoff from the immediate vector wafer. Reduced-motion, tablet and mobile layouts show static compositions in document order. Authentication reuses the same assets in a tighter crop. The artwork has no continuous rendering loop or WebGL dependency. To regenerate it with the existing research environment, run `.\.venv\Scripts\python.exe frontend/art/render_material.py` at the repository root. The generator uses NumPy and Pillow only at authoring time.
- `src/components` contains original brand components, Radix-backed primitives, semantic controls, table and feedback states and the chart frame reserved for later analytics. Recharts is deferred until the model analytics phase. CSS handles simple interface transitions.

Phase 4.4.1 is complete. The user approved the refined cinematic frontend and confirmed live authentication and verification of genuine workspace data. Phase 4.4.2 Virtual Metrology frontend covers prediction entry and batch upload. [Acceptance evidence](../docs/testing_report.md#phase-441-user-acceptance) · [Design and provenance](../docs/design/creative_direction.md)
