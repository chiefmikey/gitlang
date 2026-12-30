# GitLang - Claude Code Instructions

## Project Overview

GitLang (gitlang.net) shows programming language usage stats for any GitHub user, organization, or repo. Users type a username and see animated percentage bars for each language.

## Tech Stack

- **Frontend:** Svelte 5 (using Svelte 4 syntax), SCSS, Webpack 5 + Babel + svelte-loader
- **Backend:** AWS Lambda (Node.js 24, arm64) with @octokit/rest; Koa 3 for local dev
- **Auth:** GitHub App (GitLang Stats) with auto-rotating installation tokens via @octokit/auth-app
- **Analytics:** Wolfe telemetry standard v1: the shared loader tag (`<script async src="https://e.wolfe.works/static/w.js" data-site="gitlang">`) in `public/index.html` (cookie-free; pageviews, vitals, errors automatic). Custom events go through `client/src/lib/analytics.ts` -> `window.wolfeTelemetry.capture`, documented in `docs/reference/analytics-events.md`; props are enumerated values only. No bundled posthog-js, no third-party trackers (GTM/GA4 removed). Keep telemetry ON in e2e (loader tags those events `actor=e2e`). No CSP today; if one is added it must allow `https://e.wolfe.works` in script-src and connect-src
- **Testing:** Vitest + @testing-library/svelte (unit), Playwright (e2e)
- **Linting:** ESLint via `@mikey-pro/eslint-config-svelte`, Prettier, Stylelint (local `.stylelintrc.cjs`)

## Architecture

```
client/src/components/   # Svelte components (App, Input, Card, Results, Progress, ScrollTop, Footer)
client/lib/data/         # Data fetching, parsing, aggregation
server/helpers/github/   # Octokit wrappers (repositories, languages, rateLimit, tokenManager, auth)
server/requests/         # Koa router endpoints (local dev)
server/lambda.ts         # AWS Lambda handler (production)
infra/                   # SAM template; cloudfront/spaRouter.js (deep links, published by hand)
local/                   # Local dev servers (client.ts, server.ts)
public/                  # index.html template + static assets (copied into build/)
build-tools/             # pageScriptPlugin.ts: writes index.html (no html-webpack-plugin, keep it out)
build/                   # Client build output (gitignored): index.html, dist/bundle.<hash>.js, assets/
tests/                   # client/, server/, e2e/, setup/
```

## Commands

```bash
npm run build:dev     # Development build with watch (output in build/)
npm run build:prod    # Production build (client) -> build/index.html + build/dist/bundle.<hash>.js + build/assets
npm run build:lambda  # Production build (API Lambda bundle, esbuild)
npm run start:client  # Client dev server via tsx, serves build/ (port 8080; run build first)
npm run start:server  # API dev server via tsx (port 3000)
npm run fix           # ESLint autofix
npm test              # Vitest (unit tests)
npm run test:e2e      # Playwright e2e tests
npm run test:coverage # Vitest with V8 coverage
```

## Input Formats

- `username` — all repos | `username/repo` — single repo | `username/repo1,repo2` — multiple repos
- `@org` or `org:name` — organization | `user1+user2` — aggregated | `user1~user2` — compare mode
- `user/repo@author` — contributor mode (language stats for specific author's commits)

## Conventions

- **DO NOT change the animation or UI design** — intentionally crafted
- Svelte components use Svelte 4 syntax (export let, on:click, $:) inside `<template>` wrappers, stripped by `svelte-preprocess` in the webpack build and by a Vite plugin in `vitest.config.ts` for tests
- API routes prefixed `/gitlang/github/`; primary endpoint: `GET /merged?username=X` (GraphQL-backed, cached 5min)
- Forks are excluded from user and org totals; a repo named explicitly is counted even if it is a fork, and `user@author` (contributor mode with no repo) includes forks
- Conventional commits: `feat:`, `fix:`, `chore:`, `refactor:`

## Deployment

- **Client:** `Deploy Client` runs after `Test` succeeds on a push to main or on its Monday scheduled run, or by hand. Node 24, `npm ci`, `npm run build:prod`, then uploads: hashed `dist/` bundle (immutable, 1y cache) -> changed `assets/` only (1d cache) -> `index.html` last (60s browser / 1y CloudFront) -> prune `dist/` objects older than 7 days -> CloudFront invalidation of `/`, `/index.html` and changed assets (never `/*`)
- **API:** Manual. The CI user has no CloudFormation/Lambda rights (last CI deploy 2026-03-03), so `Deploy API` is `workflow_dispatch` only. Deploy by hand: `npm run build:lambda`, review the changeset, then `sam deploy --template-file infra/template.yaml --stack-name gitlang-api --capabilities CAPABILITY_IAM --resolve-s3 --region us-east-2` with an admin AWS profile
- **CloudFront:** Single distribution routes `/gitlang/github/*` -> Lambda, `*` -> S3

## Dependencies

- Dependabot npm groups carry minor and patch only; each major is its own PR. Held majors and why are commented in `.github/dependabot.yml`

## Testing

- **Unit:** Vitest + jsdom + @testing-library/svelte (`tests/client/`, `tests/server/`)
- **E2E:** Playwright (`tests/e2e/`)
- **Run:** `npm test`, `npm run test:e2e`, `npm run test:coverage`

### Test gotchas

- **Constructor mocks must be classes, not arrow/function fns.** ESLint/Prettier autofix rewrites `vi.fn(function () {...})` into a non-constructable arrow, which breaks `new` (e.g. `new SecretsManagerClient()` in `auth.ts`). For any mock instantiated with `new`, use a `class { ... }` mock — it is both constructable and lint-stable.
- **Test files are NOT in the lint scope.** `npm run fix` only targets `client/src/**` and `server/**`; `tests/**` is intentionally excluded, so existing test files carry many un-enforced lint violations. Don't run repo-wide `npm run fix` expecting clean test diffs — it produces large formatting churn (key-sorting, import reordering, numeric separators).
