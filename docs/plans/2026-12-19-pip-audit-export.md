# BLOG-65: `pip-audit` on the exported lock, implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use `superpowers:executing-plans`. Steps use checkbox (`- [ ]`) syntax; flip each box when done.

**Status:** done (PR #110).
**Spec:** `docs/specs/2026-12-19-pip-audit-export.md`. Ticket BLOG-65, small; spec and plan merge as a docs-only PR first, the code PR follows from `main`.

**Goal:** the `pip-audit` job audits the exported lock of every dependency group and installs nothing into the project environment.

**Architecture:** Poetry's export plugin writes the lock as a requirements file to `$RUNNER_TEMP`; `pipx run pip-audit` reads that file on the project's Python.

**Tech Stack:** GitHub Actions, Poetry 2.5.1, `poetry-plugin-export` 1.9.0, `pip-audit` 2.10.1, pytest.

## TL;DR

- Ships: the `pip-audit` job of `security.yml`, one test, the local command in `AGENTS.md`.
- One code PR after this docs PR: 3 files plus the status lines of the spec and this plan.
- Same groups as today: main, `studio`, `dev`.
- `--python "$(which python)"` is essential: without it the job can audit nothing and pass. A test pins it.
- Owner action: merge the code PR (it touches `.github/`).
- Cost: none.

## Architecture

Diagram source: `docs/plans/diagrams/2026-12-19-pip-audit-export.mmd` (green new, amber changed, grey unchanged):

```mermaid
flowchart TB
  subgraph repo["Repo"]
    lock["backend/poetry.lock"]
    test["test_security_workflow.py"]
    docs["AGENTS.md: local command"]
  end
  subgraph job["security.yml job pip-audit"]
    poetry["pipx: Poetry 2.5.1 with the export plugin 1.9.0"]
    python["setup-python: 3.13"]
    list["RUNNER_TEMP/backend.txt: all groups"]
    audit["pipx run --python 3.13 pip-audit 2.10.1"]
  end
  advisories["PyPI advisory data"]

  lock --> poetry
  poetry -->|"poetry export --all-groups"| list
  python -->|"which python"| audit
  list --> audit
  audit --> advisories
  test -->|"pins the two commands"| job
  docs -. "same commands" .-> audit

  classDef new fill:#c8e6c9,stroke:#2e7d32,color:#000
  classDef changed fill:#ffe0b2,stroke:#ef6c00,color:#000
  classDef unchanged fill:#e0e0e0,stroke:#616161,color:#000
  class list new
  class poetry,audit,test,docs changed
  class lock,python,advisories unchanged

  legend["Legend: green new, amber changed, grey unchanged."]:::unchanged
```

## Dependency groups: which, and the proof

Today `poetry install --no-interaction` installs main, `studio` and `dev` (no group in `backend/pyproject.toml` is optional) and `pip-audit --local` reads that environment. Checked on 5bd8d9c with Python 3.13.14 on macOS:

| Check | Result |
|---|---|
| `poetry export --all-groups` against `poetry export --with studio,dev` | identical, 49 lines |
| Environment after `poetry install` against the packages `pip-audit` reports from the export | identical, 47 packages, except `pip`, which only the environment has |
| The two lines not audited | `colorama` (`sys_platform == "win32"`) and `httpx2-jsfetch` (`sys_platform == "emscripten"`) |

## Which Python runs `pip-audit`: the proof

Same list, then the same list with `urllib3==1.26.4` planted:

| Python | Packages audited | Clean list | Planted pin |
|---|---|---|---|
| 3.12.8 | 0 | exit 0 | exit 0, missed |
| 3.13.14 | 47 | exit 0 | exit 1, `urllib3` reported |
| 3.14.2 | 0 | exit 0 | exit 0, missed |

## Global constraints

- Worktree `.worktrees/Personal-Blog-Studio-pip-audit-code`, branch `ci/pip-audit-export`, from `origin/main` after the docs PR merged.
- No new comment. Edit and Write only. Commits at most 2 lines, no trailer.
- The Poetry pin stays 2.5.1, equal to the other workflow and the Dockerfiles (`test_supply_chain.py`).
- No throwaway pull request.

## Review focus

- `pipx` on another Python: nothing is audited and the job is green. Pinned by the test in Task 1 and shown by the gate in Task 2.
- `setup-python` moved below the audit: `which python` is then the runner's Python. The test checks the order.
- A dependency group added later: covered by `--all-groups`, which the test pins.

---

### Task 0: worktree

- [x] **Step 1:** from the workspace root: `git -C Personal-Blog-Studio fetch origin`, then `git -C Personal-Blog-Studio worktree add ../.worktrees/Personal-Blog-Studio-pip-audit-code -b ci/pip-audit-export origin/main`, then `cd .worktrees/Personal-Blog-Studio-pip-audit-code/backend && poetry install`. Expected: installs.
- [x] **Step 2:** `poetry run pytest -q tests/test_security_workflow.py tests/test_supply_chain.py`. Expected: `22 passed`.

### Task 1: the job and its test

**Files:** modify `backend/tests/test_security_workflow.py`, `.github/workflows/security.yml`.

- [x] **Step 1: the failing test.** In `test_the_audit_tools_are_pinned_to_exact_versions` delete this line; the new test covers it:

```python
    assert re.search(r"pip-audit==\d+\.\d+\.\d+", job("pip-audit"))
```

After that function add:

```python
def test_pip_audit_reads_the_locked_set_of_every_group_on_the_projects_python() -> None:
    block = job("pip-audit")
    target = '"$RUNNER_TEMP/backend.txt"'
    assert f"poetry export --all-groups --without-hashes -o {target}" in block
    audit = re.search(
        r'pipx run --python "\$\(which python\)" pip-audit==\d+\.\d+\.\d+ '
        rf"-r {re.escape(target)} --no-deps --disable-pip$",
        block,
        re.MULTILINE,
    )
    assert audit, (
        "on another Python every exported line is skipped and the audit passes"
    )
    assert block.index("python-version-file: backend/.python-version") < audit.start()
```

- [x] **Step 2:** `cd backend && poetry run pytest -q tests/test_security_workflow.py tests/test_supply_chain.py`. Expected: `1 failed, 22 passed`; the failure is the new test, on the `poetry export` assertion. Keep the output for the PR description.
- [x] **Step 3: the job.** In `.github/workflows/security.yml`, job `pip-audit`, replace everything after the `actions/checkout` line with:

```yaml
      - name: Install Poetry with the export plugin
        run: |
          pipx install poetry==2.5.1
          pipx inject poetry poetry-plugin-export==1.9.0
      - uses: actions/setup-python@6d4fd22b20465ccc0f7354476588e8df7c9ca0e0 # v7.1.0
        with:
          python-version-file: backend/.python-version
      - name: Audit the locked set
        run: |
          poetry export --all-groups --without-hashes -o "$RUNNER_TEMP/backend.txt"
          pipx run --python "$(which python)" pip-audit==2.10.1 -r "$RUNNER_TEMP/backend.txt" --no-deps --disable-pip
```

The job keeps its `if`, `runs-on`, `timeout-minutes`, `continue-on-error` and `defaults`. If `main` has a newer `setup-python` pin by then, keep the newer one.

- [x] **Step 4:** the command of Step 2. Expected: `23 passed`. Then `poetry run ruff check . && poetry run ruff format --check . && poetry run pyright`. Expected: clean. Then `actionlint .github/workflows/security.yml` from the repo root. Expected: no output.
- [x] **Step 5: commit.** `git add backend/tests/test_security_workflow.py .github/workflows/security.yml && git commit -m "Audit the exported lock with pipx run pip-audit (BLOG-65)"`

### Task 2: the local command, and the gate that it catches a bad pin

**Files:** modify `AGENTS.md` ("Security checks", row "Python dependencies").

- [x] **Step 1:** replace the row with:

```markdown
| Python dependencies | `cd backend && pipx run --with poetry-plugin-export==1.9.0 poetry==2.5.1 export --all-groups --without-hashes -o /tmp/blog-requirements.txt && pipx run --python "$(poetry run which python)" pip-audit==2.10.1 -r /tmp/blog-requirements.txt --no-deps --disable-pip` (without `--python` every line can be skipped and the audit passes) |
```

`pipx run --with` gives the plugin to a temporary Poetry, so the installed one is not changed.

In the "Dependencies" gotcha change ``Poetry (2.5.1) and pip (26.2.2) are pinned exactly in `ci.yml`, `security.yml` and both backend Dockerfiles: bump them together.`` to ``Poetry (2.5.1) and pip (26.2.2) are pinned exactly in `ci.yml`, `security.yml`, both backend Dockerfiles and the local `pip-audit` command below: bump them together.``

- [x] **Step 2: gate, clean list.** Run the new command from the repo root. Expected: `No known vulnerabilities found`, exit 0. A real advisory may have appeared since; then report it on the ticket and go on.
- [x] **Step 3: gate, planted pin**, in a scratch copy, from `backend/`:

```bash
sed 's/^urllib3==[^ ]*/urllib3==1.26.4/' /tmp/blog-requirements.txt > /tmp/blog-planted.txt
pipx run --python "$(poetry run which python)" pip-audit==2.10.1 -r /tmp/blog-planted.txt --no-deps --disable-pip; echo "exit=$?"
rm /tmp/blog-requirements.txt /tmp/blog-planted.txt
```

Expected: a table of `urllib3 1.26.4` advisories and `exit=1`. Put the result in the PR description.

- [x] **Step 4: commit.** `git add AGENTS.md && git commit -m "Document the local pip-audit command on the exported lock"`

### Task 3: hand-over

- [x] **Step 1:** look at every comment and test in the touched files; delete what restates the code or repeats another test, in a separate commit. Comment counts must not grow.
- [x] **Step 2:** set `Status: done (PR #n)` in the spec and in this plan once the PR number is known.
- [x] **Step 3:** `./scripts/ci-local.sh`. Expected: `ci-local: all checks passed.` (needs Docker for Azurite; if it is off, say so in the PR and let CI run that step).
- [ ] **Step 4:** `auditing-branch-changes`, draft PR, wait for its CI, `gh pr ready`, wait again. Gate: the log of the `pip-audit` job shows `No known vulnerabilities found`, and its `pipx run` line has `--python`. The job is advisory on a PR, so read its log, not only its colour.
- [ ] **Step 5:** PR URL to the coordinator; the owner merges. Then clean up the worktree and branch, and BLOG-65 to Done.

## Self-review

- Spec coverage: export and audit (Task 1), same groups (`--all-groups`, proof above), fails on a vulnerable pin (Task 2, Step 3), local command (Task 2, Step 1).
- The test, the job and the local command were run in a scratch clone of 5bd8d9c before this plan was written: new test red, then `23 passed`; clean list exit 0; planted pin exit 1.
- Names: the file is `$RUNNER_TEMP/backend.txt` in the job and the test.
