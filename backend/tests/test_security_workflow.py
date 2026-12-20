import re

from conftest import REPO_ROOT

WORKFLOWS = REPO_ROOT / ".github" / "workflows"
SEC = (WORKFLOWS / "security.yml").read_text()


def job(name: str) -> str:
    jobs = SEC.split("\njobs:\n", 1)[1]
    match = re.search(
        rf"^  {name}:\n(.*?)(?=^  [a-z][a-z0-9-]*:\s*$|\Z)",
        jobs,
        re.MULTILINE | re.DOTALL,
    )
    assert match, name
    return match.group(1)


def test_the_token_is_read_only_and_only_codeql_may_write_security_events() -> None:
    top, _ = SEC.split("\njobs:\n", 1)
    assert "permissions:\n  contents: read" in top
    assert SEC.count("security-events: write") == 1
    assert "security-events: write" in job("codeql")


def test_the_blocking_scans_cannot_be_advisory_and_the_audits_fail_on_the_weekly_run() -> (
    None
):
    for name in ("gitleaks", "bandit"):
        assert "continue-on-error" not in job(name), name
    for name in ("pip-audit", "npm-audit"):
        assert "continue-on-error: ${{ github.event_name == 'pull_request' }}" in job(
            name
        ), name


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
