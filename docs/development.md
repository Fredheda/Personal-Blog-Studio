# Development notes

## Effects

Components do not call `useEffect`, `useLayoutEffect` or `useInsertionEffect`: ESLint rejects the import and `React.useEffect`. The one exempt folder is `frontend/effects/`; its hooks are named for what they synchronise with. Add a hook there only for a new thing outside React, with its test.

| You wanted an effect to | Do this |
|---|---|
| compute something from props or state | compute it during render (`useMemo` only if measured slow) |
| react to a user action | do it in the event handler |
| reset state when an id changes | give the component `key={id}` |
| tell the parent about a change | call the parent's callback in the same handler that changed the state |
| keep the latest callback for a listener or timer | `useLatest` |
| focus an element when it appears, and give the focus back | `useFocusReturn`, or focus in the handler that showed it |
| listen to the window | `useWindowListener` |
| run a timer | `useInterval` |
| load data when something shows or changes | `useRequest` |
| own an object with a close step (the autosave controller) | `useController` |
| mount a third-party widget on a DOM node | `useWidget` |
| subscribe to a store | `useSyncExternalStore` |

## CI

`.github/workflows/ci.yml` runs on pull requests only. A push to `main` runs no CI, because the PR already ran it. Images are built on demand by the Deploy workflow, never by CI.

- `workflow-lint`: actionlint.
- `backend-test`, `backend-lint` (also lints `scripts/rules`).
- `rules`: `scripts/rules/run.sh` runs `pr-size`, `spec-location`, `shared-block`, `comment-count`, `comment-content` and `plan-diagram`.
- `storage-contract`: `tests/test_store_contract.py` against Azurite from its pinned image, so conditional writes meet real blob semantics.
- `frontend-test`, `frontend-checks`, `frontend-e2e` (draft PRs skip it; marking a PR ready runs it).

The rules:

- `plan-diagram`: a plan added or changed under `docs/plans/` needs `docs/plans/diagrams/<same name>.mmd`, a `flowchart TB` with the classes `new`, `changed`, `unchanged`, linked from the plan.
- Violating inputs are in `backend/tests/test_rules.py`, `test_comment_count.py`, `test_comment_content.py` and `test_plan_diagram.py`.
- What `comment-count` and `comment-content` check: `docs/specs/2026-11-22-comment-count-rule.md` and `docs/specs/2026-11-22-comment-content-rule.md`.
- Lint settings for comments: Ruff `ERA001` and `FIX`, ESLint `no-warning-comments`.
- A directive that switches off the effect-hook ESLint rule fails `comment-content`.

The `main` ruleset (`main-protect`) blocks deletion and force-push and requires a PR with 0 approvals.

- Required CI checks: `workflow-lint`, `backend-test`, `backend-lint`, `frontend-test`, `frontend-checks`, `frontend-e2e`.
- Required security checks: `gitleaks`, `bandit`. `bandit` is skipped on a draft PR, which counts as passing.
- Advisory: `pip-audit`, `npm-audit`, `codeql`.
- A job-id change needs a ruleset update in the same change.

## Browser tests

- `cd frontend && npm run e2e:install` installs Chromium and Azurite once.
- `cd frontend && npm run e2e` builds first. `E2E_SKIP_BUILD=1` reuses `.next`.
- Ports 3200, 8200, 8201 and 10000 to 10002 must be free.
- Each test seeds its own post through the API; no test assumes an empty list. Each UI ticket adds one browser test per flow it ships.
- The architecture is in `docs/architecture.md`, "Browser tests".

## Security checks

`.github/workflows/security.yml` runs these checks.

- `gitleaks` on every push to a PR. It scans only the commits a PR adds; the weekly and manual runs scan the whole history.
- `bandit` (HIGH only) once the PR is ready.
- Advisory `pip-audit`, `npm-audit` and CodeQL (findings in the Security tab) on ready PRs and weekly (Mondays). A new advisory against an old dependency does not fail an unrelated PR; the weekly run goes red.
- `gh workflow run security.yml --ref main` runs it on demand.

Local commands. They run tools the repo does not lock, so run them only on the owner's say-so.

| Check | Command |
|---|---|
| Secrets | `docker run --rm -v "$PWD:/repo" ghcr.io/gitleaks/gitleaks:v8.30.1@sha256:c00b6bd0aeb3071cbcb79009cb16a60dd9e0a7c60e2be9ab65d25e6bc8abbb7f git /repo --redact --no-banner --verbose` |
| Python, HIGH severity | `pipx run bandit==1.9.4 -r backend/blog_core backend/studio_api backend/blog_api -lll` |
| Python dependencies | `cd backend && pipx run --with poetry-plugin-export==1.9.0 poetry==2.5.1 export --all-groups --without-hashes -o /tmp/blog-requirements.txt && pipx run --python "$(poetry run which python)" pip-audit==2.10.1 -r /tmp/blog-requirements.txt --no-deps --disable-pip` |
| Frontend dependencies | `cd frontend && npm audit --omit=dev --audit-level=high` |

Without `--python`, every line of the `pip-audit` run can be skipped and the audit passes.

## Dependencies

- `frontend/.npmrc`, `frontend/e2e/azurite/.npmrc` and `backend/poetry.toml` make npm and Poetry resolve only versions at least 14 days old (Dependabot's window). `npm ci` and `poetry install` install the locked versions and are not affected.
- A security fix younger than 14 days is taken only on the owner's yes for that package and version, with a one-off `npm install <package>@<version> --min-release-age-exclude=<package>` or `POETRY_SOLVER_MIN_RELEASE_AGE_EXCLUDE=<package> poetry update <package>`. Never commit an exclusion.
- npm is pinned to 12.2.2 in every Dockerfile stage and every CI job that uses `actions/setup-node` (needs Node `^24.15.0 || >=26`). `backend/tests/test_npm_pin.py` enforces one version everywhere.
- npm 12 blocks dependency install scripts unless `frontend/package.json` `allowScripts` lists them. Approve a needed script with `npm install-scripts approve <pkg>`.
- Poetry (2.5.1) and pip (26.2.2) are pinned exactly in `ci.yml`, `security.yml`, both backend Dockerfiles and the local `pip-audit` command above. Bump them together.
- GitHub Actions are pinned by commit with the release as a comment. Dependabot updates them.
- Every Docker image is pinned as `<tag>@sha256:<digest>`. Dependabot proposes digest updates for the Dockerfile `FROM` lines.
- The gitleaks, actionlint and Azurite `docker run` images are bumped by hand: `docker buildx imagetools inspect <image>:<tag>`, then copy the top-level `Digest` (the multi-platform index) into every reference to that image.
- References: gitleaks in `security.yml` and the table above; actionlint in `ci.yml` and `scripts/ci-local.sh`; Azurite in the same two, on the version `frontend/e2e/azurite` locks.
- `backend/tests/test_supply_chain.py` fails the PR when a rule is broken.
- Dependabot (`.github/dependabot.yml`) opens weekly PRs: one grouped PR per ecosystem for minor and patch updates, majors separate, only releases older than 14 days.
- The Node 26 and Python 3.13 images are left to hand. The `typescript` major is ignored until typescript-eslint supports TypeScript 7.x; remove the `ignore` entry then.
- Alerts and security updates are repo settings.

## AI PR review

- `.github/workflows/claude-review.yml` reviews each PR once it is ready, on later pushes, and when the owner comments `@claude` on the PR or inline on a diff line.
- The review is comment-only and ends with an advisory `Verdict:` line: `ready to merge`, or `changes requested (N open)` with the findings.
- Secret: `CLAUDE_CODE_OAUTH_TOKEN` (repo secret). It expires about 2027-11; renew it before then.
- Fallback if subscription auth is refused: use `anthropic_api_key: ${{ secrets.ANTHROPIC_API_KEY }}` in both jobs.
- Fork PRs, drafts and bot PRs are skipped, except Devin and Claude (allowlisted in the job `if` and `allowed_bots`). Dependabot never gets a review, because its PRs get no secrets.
- Do not require the `Claude Review` job as a status check: it skips on PRs that change the workflow file.
