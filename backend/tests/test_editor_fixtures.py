from conftest import REPO_ROOT

from studio_api.markdown import validate_body

FIXTURES = REPO_ROOT / "frontend" / "tests" / "fixtures" / "crepe-output"


def test_everything_the_editor_writes_passes_the_publish_validator() -> None:
    paths = sorted(FIXTURES.glob("*.md"))
    assert paths
    for path in paths:
        result = validate_body(path.read_text())
        assert result.problems == [], (path.name, result.problems)
