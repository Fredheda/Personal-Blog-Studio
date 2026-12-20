# Personal-Blog-Studio

Blog authoring studio and blog read API (not public: approved callers with an Entra token only).

- **Studio:** WYSIWYG editor (maths, code, images, video), AI writing agent (read-aloud audio comes later). Behind Azure Easy Auth, owner only.
- **Read API:** versioned (`v1`), documented with OpenAPI, not public. Clients are separate apps.
- **Storage:** posts, media and audio live in private Azure storage, never in this repo.

Status: the backend has the content model, blob storage layer, studio post service and studio post routes; the studio frontend lists, creates, edits, publishes and deletes posts through a proxy to the studio API, in a WYSIWYG Markdown editor (Milkdown Crepe: headings, lists, tables, Python and MATLAB code blocks, LaTeX maths as MathML) with body autosave and a preview; Dockerfiles, CI, deploy and security workflows exist. The system design is the workspace spec `2026-11-08-blog-studio.md`; images, video and revisions are not built yet (`openapi/v1.json` is the read API contract).

## Repo setup

- CI: `.github/workflows/ci.yml` (`workflow-lint`, `backend-test`, `backend-lint`, `rules`, `storage-contract`, `frontend-test`, `frontend-checks`, `frontend-e2e` browser tests) on pull requests; run `./scripts/ci-local.sh` before opening for review.
- Security: `.github/workflows/security.yml` (secret scan, Python scan, dependency audits, CodeQL) and `.github/dependabot.yml`; see `docs/development.md`.
- AI PR review: `.github/workflows/claude-review.yml`, secret `CLAUDE_CODE_OAUTH_TOKEN`.
- `main` accepts changes through pull requests only.
- Azure: `DEPLOYMENT.md` (Bicep in `infra/`, image and storage scripts in `scripts/`). The infrastructure code, the Entra setup scripts and the custom-domain script exist; the studio and the read API are deployed (the studio also on its own domain); code deploys by the manual Deploy workflow, see `DEPLOYMENT.md`.
