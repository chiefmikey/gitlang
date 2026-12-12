# Not built

Ideas discussed for GitLang and deliberately not built, so a later session can revisit them instead of
re-deriving them. Rule (Mikl, 2026-11-06, all projects): an idea we decide not to build is logged the same
turn with the reason and what would reopen it.

## Not built

### Cache API responses at CloudFront

Decided: 2026-12-08
Why not: the API served 5 requests in the 30 days before the 2026-12 cleanup; the Lambda already keeps a
5-minute in-memory cache for `/merged`. A CloudFront cache policy for `/gitlang/github/*` would add a second
cache layer (and a risk of caching 429s) for no measurable saving.
Source: 2026-12-08 infrastructure cleanup thread
Revisit when: API traffic passes roughly 10k requests a month, or GitHub rate limits start biting.

### Lower the CloudFront price class

Decided: 2026-12-08
Why not: at this traffic the bill difference is cents, and PriceClass_100 would slow visitors outside North
America and Europe.
Source: 2026-12-08 infrastructure cleanup thread
Revisit when: CloudFront data transfer for gitlang shows up as a real line on the AWS bill.

### Move the CloudFront distribution into the SAM template

Decided: 2026-12-08
Why not: the distribution predates the stack and is shared with the S3 site; importing it into CloudFormation
is a risky one-way migration for a config that changes about once a year. Its live settings are written down
in `docs/reference/infrastructure.md` instead.
Source: 2026-12-08 infrastructure cleanup thread
Revisit when: the distribution needs regular changes, or a second environment is wanted.

### Declare the Lambda log group (30-day retention) in the SAM template

Decided: 2026-12-08
Why not: the log group already exists with 30-day retention set by hand, and the stack does not own it, so
redeploys never reset it. Adding it to the template would fail with "already exists" unless imported.
Source: 2026-12-08 infrastructure cleanup thread
Revisit when: the function is ever deleted and recreated (then add the log group to the template first).
