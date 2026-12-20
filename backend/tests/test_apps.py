import json
import subprocess
import sys
from pathlib import Path

BACKEND = Path(__file__).resolve().parents[1]


def _modules_after_import(module: str) -> set[str]:
    """Import `module` in a fresh interpreter with an empty environment."""
    code = f"import json, sys; import {module}; print(json.dumps(sorted(sys.modules)))"
    result = subprocess.run(
        [sys.executable, "-c", code],
        cwd=BACKEND,
        env={},
        capture_output=True,
        text=True,
        check=True,
    )
    return set(json.loads(result.stdout))


def test_apps_import_with_an_empty_environment():
    for module in ("studio_api.app", "blog_api.app"):
        assert module in _modules_after_import(module)


def test_blog_api_does_not_import_studio_code():
    loaded = _modules_after_import("blog_api.app")
    forbidden = (
        "studio_api",
        "markdown_it",
        "mdit_py_plugins",
        "langgraph",
        "langchain",
        "anthropic",
        "elevenlabs",
    )
    top_level = {name.split(".")[0] for name in loaded}
    assert not [name for name in top_level if name.startswith(forbidden)]
