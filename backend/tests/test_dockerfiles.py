import re
from pathlib import Path

import pytest

BACKEND = Path(__file__).resolve().parents[1]

IMAGES = ["Dockerfile.studio", "Dockerfile.blogapi"]


def _read(name: str) -> str:
    return (BACKEND / name).read_text()


def _copy_lines(text: str) -> list[str]:
    return [line for line in text.splitlines() if line.startswith("COPY")]


def test_blogapi_image_contains_only_blog_code():
    text = _read("Dockerfile.blogapi")
    assert "studio_api" not in text
    copies = " ".join(_copy_lines(text))
    assert "blog_core" in copies and "blog_api" in copies


@pytest.mark.parametrize("name", IMAGES)
def test_images_run_as_a_non_root_user(name: str):
    text = _read(name)
    users = re.findall(r"^USER (\S+)", text, re.M)
    assert users and users[-1] not in {"root", "0"}
