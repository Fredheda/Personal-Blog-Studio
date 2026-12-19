# `pip-audit` on the exported lock

- **Ticket:** BLOG-65, small. Owner decision 2026-12-19: "3 yes".
- **Status:** approved by the owner as a ticket; spec and plan in review. Plan: `docs/plans/2026-12-19-pip-audit-export.md`.

## Intent

The `pip-audit` job of `security.yml` runs `poetry run pip install pip-audit==2.10.1`. The version is exact, but `pip` resolves the tool's own dependencies freshly and installs them into the project environment, which is then what gets audited. The audit should read the locked versions and install nothing beside them.

## Goals

- The job exports `poetry.lock` to a requirements file and audits that file with `pipx run pip-audit`.
- It covers the same dependency groups as today: main, `studio` and `dev`.
- It fails on a vulnerable pin.
- The local command in `AGENTS.md` does the same and leaves the developer's Poetry alone.

## Non-goals

- No change to when the job runs or to its advisory status on pull requests.
- No change to `npm-audit`, `bandit` or any other job, and no dependency change.

## Decisions

| Decision | Reason |
|---|---|
| `poetry export --all-groups` | `poetry install`, used today, installs every group; a group added later is audited without an edit |
| `pipx run --python "$(which python)"` | Every exported line carries `python_version == "3.13"`, from `requires-python`. `pip-audit` skips a line whose marker is false on the Python it runs on. `pipx` uses its own Python by default, so on another version the job would audit nothing and pass |
| `--no-deps --disable-pip` | `pip-audit` takes the list as it is, with no resolution of its own |
| Poetry 2.5.1, `poetry-plugin-export` 1.9.0, `pip-audit` 2.10.1 | Exact pins, all older than 14 days |
| `poetry install` and the Poetry cache leave the job | Nothing else in it needs the environment |

## What changes in coverage

Measured on `main` at 5bd8d9c with Python 3.13 on macOS:

- The export has 49 packages. 47 are audited; `colorama` (Windows) and `httpx2-jsfetch` (Emscripten) are skipped by their platform markers and are not installed today either.
- The 47 equal what `poetry install` puts into the environment, except `pip` itself.
- No longer audited: `pip`, and `pip-audit` with its dependencies. They are tools of the job, not part of the lock.

## Acceptance

- The `pip-audit` job passes on the exported list, or fails only on a real advisory.
- A planted vulnerable pin in a scratch copy makes the same command exit 1. Proven locally; no throwaway pull request.
- `AGENTS.md` has the new local command.
