# Operations and release

## Controlled deployment

CI runs on PRs, `main` pushes and explicit manual validation runs. Only a successful `main` push can invoke the reusable Pages workflow. All five currently enabled quality, security and native/WASM interoperability jobs must succeed. The reusable workflow has a read-only preparation job followed by a protected production deployment job; no second CI run is necessary. The general browser/axe job is temporarily paused by the project owner; this is not a passed browser gate or release exception.

### One-time GitHub configuration

Before merging the CD change, open repository **Settings → Pages** and select **GitHub Actions** as the publishing source. Under **Settings → Environments → github-pages**, configure:

| Setting | Required configuration |
| --- | --- |
| Required reviewers | Add the project owner as an individual User reviewer. Team-only rules are not accepted by this repository's supplemental guard. |
| Prevent self-review | Leave off for solo maintenance; enable if a separate authorised reviewer is available. |
| Deployment branches and tags | Selected branches and tags; exactly one Branch rule, `main`. Remove wildcard/tag rules. |
| Administrator bypass | Disable allowing administrators to bypass protection rules. |
| PR and branch protection | Keep the required CI checks and human pre-merge review for selected T2 changes. |

The preparation job reads the environment and branch policy via GitHub's REST API and fails closed if the required reviewer or main-only restriction is missing. The deploy job rechecks protection, recorded review and current main revision after environment approval. GitHub's native gate is the enforcement boundary; the supplemental API checks cannot prove the adequacy of the review or that all platform settings were correctly configured (administrator bypass is not consistently exposed by the environment API). The owner must verify the settings in the UI. No personal access token or additional repository secret is required.

### Normal release

1. Review the PR and security-sensitive changes; record the required pre-merge T2 review, then merge to `main`.
2. Main CI builds `public/` once, writes `SOURCE_COMMIT`, `SOURCE_IDENTITY.json` and `SHA256SUMS`, and uploads an immutable artifact with a run/attempt-specific name. Interoperability downloads that exact artifact ID. All enabled quality and security jobs must pass.
3. The read-only Pages preparation job verifies the source SHA, entire file inventory and hashes, packages the same bytes with pinned `upload-pages-artifact` v5.0.0 (including hidden files), and compares the actual tar contents against the validated manifest. It records the Pages artifact ID, name and tar/WASM hashes. The CD job then waits for `github-pages` review.
4. Open **Actions → CI → Review deployments**, select `github-pages`, review the exact revision and CI evidence, and record an explicit owner release decision. Before approving, complete the [release checklist](RELEASE_CHECKLIST.md), including browser evidence or a valid SFW Section 14 exception. Include the review/exception reference in a non-empty approval comment; GitHub records the run and reviewer automatically. Reject if the evidence is incomplete. No deploy flag or manual commit-SHA input is needed.
5. After approval the protected job checks the exact run and prepared source identity, GitHub's review history for an approval by a configured individual reviewer on this environment and run, checks that `main` has not moved, waits for the exact Pages artifact to become visible, downloads it by ID, verifies its tar hash and deploys that prepared artifact by its unique name. Only this job receives Pages write and OIDC permissions. It does not rebuild or install application dependencies. The post-deployment smoke checks verify the page and served WASM SHA.

### Algorithm-aware source identity (SFW RC.2 trial)

CI records the exact tested commit (the synthetic merge commit on PRs, not the PR head) as `SOURCE_IDENTITY.json`, with canonical GitHub repository, `object_format` and full `commit_oid`. The read-only `check-git-identity.mjs` script checks the expected checkout origin, actual storage/output format, HEAD and commit object; it independently queries GitHub's repository `hash-algorithm` and exact Git commit endpoints using REST API version `2026-03-10`. Missing or contradictory evidence blocks packaging/promotion. Interoperability and Pages preparation verify the recorded identity independently; the protected deployment checks the prepared identity and exact main-push run before the existing approval and artifact gates. The Pages summary records the repository and algorithm alongside the full commit.

Existing GitHub Action and 7-Zip source pins remain SHA-1 because their reviewed provider repositories use that format. `scripts/git-oid.mjs` retains separate provider contexts and resolves each pinned commit through the provider API in CI. Update the reviewed context only with independent evidence; the block-style workflow reference check is not a general YAML parser or a substitute for review of upstream action code. No new token permissions, mutable pins or digest changes. The SHA-256 hash of a release ZIP, public file or tar is not a Git OID.

The trial does not migrate the existing repository or prove hosted SHA-256 Actions/Pages support. If the new GitHub endpoint or required Git command is unavailable, investigate the failed gate; do not silently assume SHA-1. Local tests create actual repositories in both formats and use synthetic remote metadata. Hosted provider resolution and the full protected promotion remain subject to CI and recorded owner review. Revert the trial on staging if necessary; no direct main push or production release is authorised by the trial.

### Failed or stale deployment

If artifact discovery fails, inspect the artifact ID and run logs. The separate preparation job, updated upload action and bounded visibility check reduce the observed upload/discovery race; GitHub's internal artifact listing can still fail. For a transient CD-only failure, use **Re-run failed jobs** on that same run, after checking the exact artifact is still retained and `main` still points to that revision. Reapprove the environment if prompted. Do not create a second build in the deployment stage or blindly retry an action that might already have published. If the deployment already occurred but its smoke check failed, investigate the actual served site before attempting another deployment.

The candidate and Pages artifacts are retained for seven days. Approve within that window, otherwise cancel the stale run. If `main` advances, reject/cancel the old deployment and review the newer main run; the workflow also rejects a superseded revision. A new run is required for expired artifacts or a changed source revision. Retain the source commit, evidence and artifact or equivalent validated build inputs for rollback; archive approved releases separately if longer rollback is needed.

## Incident and rollback

If a compromised dependency, leaked credential, broken gate or unintended data disclosure is suspected, stop releases and remove public exposure as appropriate. Review GitHub audit/deployment history, rotate any exposed credentials, assess affected artifacts and notify users where appropriate. Restore a previously reviewed safe revision by running the full CI and recorded owner-approved release flow; never bypass gates to roll back. Add regression tests and update the threat model.

Monitor HTTPS availability, static asset availability and vendor advisories; use synthetic files only for smoke checks. No user-content telemetry or remote error reporting. Database backups and application server logs are N/A for the browser-only application. Review risk and dependencies at least quarterly, urgently after security advisories. Assign named owner and remediation dates before release.

## Release evidence

Retain the CI run URL and unit, dependency-audit, secret-scan status, SAST and interoperability evidence artifacts, plus separate browser evidence or the approved exception while the general browser/axe CI job is paused. Secret-scan artifacts contain only the exit status; scanner console output is redacted. A recorded owner decision and protected environment approval remain separate from automated verification. The approval record is attached to the existing CI run, not a second CI run. See [release checklist](RELEASE_CHECKLIST.md).
