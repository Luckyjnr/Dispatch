# Dispatch web

Next.js App Router UI for the Dispatch API. The landing page, login, and dashboard
follow the HTML references in `../docs/design/`.

Start the API with `pnpm api:dev` from the repository root, then run `pnpm web:dev`
in a second terminal. The web app listens on `http://localhost:3000`. The API's
`WEB_ORIGIN` must match that browser origin.

`API_URL` defaults to `http://localhost:4000`. To change it, copy
`web/.env.example` to `web/.env.local`. It stays server-side: browser requests use
the same-origin `/api` rewrite. Sign-in uses the users created by `pnpm db:seed`
or `pnpm demo:prepare`; admin credentials come from the root `.env`.

From the root:

- `pnpm --filter @dispatch/web typecheck`
- `pnpm web:lint`
- `pnpm web:build`
- `pnpm --filter @dispatch/web start` after building

Dashboard requests bypass the cache, forward only the session cookie, and
validate API responses. The proxy checks for a cookie; the server-rendered page
also verifies the session with `/api/me`. Approval controls display confirmed API
results and refresh server data. The API remains responsible for permissions and
payment safety.

Public landing figures are in `content/stats.ts`, with their sources. Dashboard
figures always come from the API. No evaluation datasets are loaded by the web app.

Web imports must stay inside the web package or shared modules. Node builtins
and dependencies declared by this package are allowed. `pnpm check:imports`
checks source, configuration and comments for backend references, including
type imports, re-exports, dynamic imports and require calls. The same boundary
is enforced by the `dispatch/web-import-boundaries` ESLint rule. The check runs
before lint, regular builds and the production Docker build.

Whenever web files or Dockerfiles change, verify with
`docker compose -f compose.prod.yml build`; local builds can accidentally see
backend files that are deliberately absent from the web image.
