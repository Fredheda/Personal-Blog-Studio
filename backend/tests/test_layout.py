import importlib
from collections.abc import Callable
from types import ModuleType

import pytest

from blog_core import layout

P = "01ARZ3NDEKTSV4RRFFQ69G5FAV"
VARIABLES = ("BLOG_DRAFTS_CONTAINER", "BLOG_PUBLISHED_CONTAINER")


@pytest.fixture
def load_layout(monkeypatch: pytest.MonkeyPatch):
    """Reload `layout` under chosen container variables; defaults again afterwards."""

    def load(**env: str) -> ModuleType:
        for name in VARIABLES:
            monkeypatch.delenv(name, raising=False)
        for name, value in env.items():
            monkeypatch.setenv(name, value)
        return importlib.reload(layout)

    yield load
    for name in VARIABLES:
        monkeypatch.delenv(name, raising=False)
    importlib.reload(layout)


def test_the_environment_names_the_containers(
    load_layout: Callable[..., ModuleType],
) -> None:
    loaded = load_layout(
        BLOG_DRAFTS_CONTAINER="blog-drafts-dev",
        BLOG_PUBLISHED_CONTAINER="blog-published-dev",
    )
    assert (loaded.DRAFTS, loaded.PUBLISHED) == (
        "blog-drafts-dev",
        "blog-published-dev",
    )


def test_an_empty_variable_means_the_default(
    load_layout: Callable[..., ModuleType],
) -> None:
    loaded = load_layout(BLOG_DRAFTS_CONTAINER="", BLOG_PUBLISHED_CONTAINER="")
    assert (loaded.DRAFTS, loaded.PUBLISHED) == ("blog-drafts", "blog-published")


@pytest.mark.parametrize("bad", ["Blog-Drafts", "a/b"])
def test_a_malformed_container_name_refuses_to_load(
    load_layout: Callable[..., ModuleType], bad: str
) -> None:
    with pytest.raises(ValueError, match="BLOG_DRAFTS_CONTAINER"):
        load_layout(BLOG_DRAFTS_CONTAINER=bad)


def test_equal_container_names_refuse_to_load(
    load_layout: Callable[..., ModuleType],
) -> None:
    with pytest.raises(ValueError, match="must differ"):
        load_layout(
            BLOG_DRAFTS_CONTAINER="blog-same", BLOG_PUBLISHED_CONTAINER="blog-same"
        )


def test_draft_paths() -> None:
    assert layout.post_folder(P) == f"posts/{P}/"
    assert layout.draft_body(P) == f"posts/{P}/draft.md"
    assert layout.draft_meta(P) == f"posts/{P}/draft.json"
    assert layout.revision_prefix(P) == f"posts/{P}/rev/"
    assert (
        layout.revision_body(P, "20261110T120000123Z")
        == f"posts/{P}/rev/20261110T120000123Z.md"
    )
    assert layout.media_original("m_1", "png") == "media/m_1/original.png"
    assert layout.media_meta("m_1") == "media/m_1/meta.json"


def test_published_paths() -> None:
    assert layout.slug_ref("hello-world") == "slugs/hello-world.json"
    assert layout.versions_prefix(P) == f"posts/{P}/"
    assert layout.version_body(P, 2) == f"posts/{P}/v2/post.md"
    assert layout.version_meta(P, 2) == f"posts/{P}/v2/meta.json"
    assert layout.version_media(P, 2, "m_1", "png") == f"posts/{P}/v2/media/m_1.png"


@pytest.mark.parametrize(
    ("build", "args"),
    [
        (layout.post_folder, ("../x",)),
        (layout.draft_body, ("../x",)),
        (layout.draft_meta, ("../x",)),
        (layout.revision_prefix, ("../x",)),
        (layout.versions_prefix, ("../x",)),
        (layout.version_body, ("../x", 1)),
        (layout.version_body, (P, 0)),
        (layout.media_meta, ("..",)),
        (layout.media_original, ("..", "png")),
        (layout.media_original, ("m", "../x")),
        (layout.version_media, (P, 1, "m", "../x")),
        (layout.slug_ref, ("../x",)),
        (layout.revision_body, (P, "../x")),
    ],
)
def test_a_part_that_leaves_its_folder_raises(
    build: Callable[..., str], args: tuple
) -> None:
    with pytest.raises(ValueError):
        build(*args)
