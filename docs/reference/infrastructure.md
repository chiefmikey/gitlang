# GitLang infrastructure (live state)

Verified against AWS on 2026-12-08. Everything lives in AWS account 419678419277. The CloudFront
distribution, the S3 bucket, DNS and the certificate are managed by hand (only the routing function's source is in this repo); only the API
Lambda is in `infra/template.yaml`. Keep this page current when any of them changes.

## Request path

`gitlang.net` / `www.gitlang.net` (Route 53 zone `gitlang.net`) -> CloudFront distribution `ES7GZWCHRON7C`
(comment `gitlang`, ACM cert for gitlang.net in us-east-1, TLS 1.2+, HTTP/2 and HTTP/3, all edge locations):

| Path                | Origin                                                          | Cache policy             | Notes                                                       |
| ------------------- | --------------------------------------------------------------- | ------------------------ | ----------------------------------------------------------- |
| `/gitlang/github/*` | Lambda Function URL `gitlang-api` (origin `gitlang-lambda-api`) | Managed CachingDisabled  | Sends `X-Origin-Verify`; origin request AllViewerExceptHost |
| everything else     | S3 bucket `gitlang-s3` (us-east-2) via OAC                      | Managed CachingOptimized | Response headers policy `gitlang-static-headers`            |

- Default root object: `index.html` (set 2026-12-08; before that `/` went through the 403 error page and was
  re-fetched from S3 every 10 seconds).
- Deep links (`/chiefmikey`, `/owner/repo`): the CloudFront Function `gitlang-spa-router`
  (`infra/cloudfront/spa-router.js`, viewer request, static behavior only) rewrites everything except files
  under `assets/` and `dist/` to `/index.html`. Keep the distribution's error responses empty: until
  2026-12-25 they turned every API 403 and 404 into the home page with status 200. Deploy Client checks both
  after each deploy. The function is published by hand: `aws cloudfront update-function`, `test-function`,
  then `publish-function`.
- `gitlang-static-headers` (custom response headers policy, created 2026-12-08): `Access-Control-Allow-Origin: *`
  for GET/HEAD (same as the managed SimpleCORS policy it replaced), `Strict-Transport-Security: max-age=31536000`
  (no includeSubDomains, so `convert.gitlang.net` is unaffected), `X-Content-Type-Options: nosniff`,
  `Referrer-Policy: strict-origin-when-cross-origin`. No CSP and no frame options.
- `convert.gitlang.net` is a separate distribution and bucket, not part of this repo.

## Static site (S3)

Bucket `gitlang-s3`, private, read only through CloudFront OAC, no versioning. The Deploy Client workflow
uploads the webpack `build/` directory:

- `dist/bundle.<hash>.js`: `Cache-Control: public, max-age=31536000, immutable` (the name changes with the content).
- `index.html`: `Cache-Control: public, max-age=60, s-maxage=31536000` (the CDN holds it until the deploy
  invalidates it; browsers revalidate every minute).
- `assets/*`: `Cache-Control: public, max-age=86400`.
- Each deploy invalidates only `/`, `/index.html` and any asset whose content changed, never `/*`.
- After the invalidation completes, the deploy prunes old bundles under `dist/`. It keeps the current bundle,
  the bundle the previous `index.html` loaded (edges may still serve that page until the invalidation lands),
  and anything uploaded in the last 7 days.

## API (Lambda)

Stack `gitlang-api` (us-east-2, SAM): function `gitlang-api`, Node.js 24, arm64, 256 MB, 30 s timeout,
Function URL with `AuthType: NONE` locked to CloudFront by the `X-Origin-Verify` header
(`docs/decisions/2026-10-12-lambda-origin-verify-header.md`; enforcement is ON: a direct Function URL call
returns 403). Log group `/aws/lambda/gitlang-api` has 30-day retention, set by hand; the stack does not own it,
so redeploys keep it.

GitHub App credentials come from Secrets Manager `AUTH_GITLANG` (us-east-2). Traffic is tiny (5 API calls in
the 30 days to 2026-12-08, average 0.6 s), so the API costs effectively nothing.

API deploys are manual (the CI user cannot deploy the stack):

```bash
npm run build:lambda
sam deploy --template-file infra/template.yaml --stack-name gitlang-api \
  --capabilities CAPABILITY_IAM --resolve-s3 --region us-east-2 --no-execute-changeset
# review the printed changeset, then:
aws cloudformation execute-change-set --change-set-name <arn printed above> --region us-east-2
```

Omitting `--parameter-overrides` keeps the stack's existing origin secret. Afterwards check that an API call
through `https://gitlang.net/gitlang/github/...` returns 200 and a direct Function URL call returns 403. SAM keeps its upload artifacts in
the managed bucket `aws-sam-cli-managed-default-samclisourcebucket-lctpiypxddkl` (a few hundred KB).

## CI

GitHub Actions on `chiefmikey/gitlang` (public repo, so Actions minutes are free):

- **Test** (every PR, every push to main, and Mondays at 18:00 UTC): `unit` (ESLint and Stylelint, then Vitest with coverage) then
  `e2e` (Playwright, Chromium, browsers cached between runs). Both are required checks on `main`; superseded PR
  runs are cancelled.
- **Deploy Client**: runs after Test succeeds on a push to main or on its Monday scheduled run, or by hand.
  Builds and uploads the site as above, then checks live routing.
  It signs in to AWS over OIDC: role `github-actions-gitlang-deploy` (trust pinned to audience `sts.amazonaws.com`
  and subject `repo:chiefmikey/gitlang:ref:refs/heads/main`, no wildcard), named by the repo variable
  `AWS_ROLE_ARN`. Its inline policy `site-deploy` allows List and Get/Put/Delete on `gitlang-s3`, create and read
  invalidations on `ES7GZWCHRON7C`, and `ListDistributions` (the workflow finds the distribution by comment). No
  AWS keys are stored in the repo; the old IAM user `chief-mikey-deploy` key is being retired.
- **Deploy API**: manual only, and in practice it cannot run (see above).
- **Auto-Merge**: turns on auto-merge for Dependabot PRs; it waits for the required checks.
- Dependabot: npm and GitHub Actions, weekly, grouped.
