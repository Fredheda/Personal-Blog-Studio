from collections.abc import Callable
from datetime import UTC, datetime
from pathlib import Path

import pytest

from blog_core import layout
from blog_core.models import DraftMeta, MediaMeta
from blog_core.store import Blob, StoreError
from studio_api.errors import (
    ConfirmationRequired,
    Conflict,
    MissingMedia,
    PostNotFound,
    SlugLocked,
    SlugTaken,
    StaleEtag,
    ValidationFailed,
)
from studio_api.markdown import MAX_BODY_BYTES, Problem
from studio_api.posts import MetaPatch, PostService
from tests.clock import Clock
from tests.fake_blob_store import InMemoryBlobStore


@pytest.fixture
def store() -> InMemoryBlobStore:
    return InMemoryBlobStore()


@pytest.fixture
def svc(store: InMemoryBlobStore) -> PostService:
    return PostService(store, clock=Clock())


class CountingStore(InMemoryBlobStore):
    def __init__(self, clock: Callable[[], datetime] | None = None) -> None:
        super().__init__(clock)
        self.reads: list[tuple[str, str]] = []

    def read(self, container: str, path: str) -> Blob | None:
        self.reads.append((container, path))
        return super().read(container, path)


class ListingStore(InMemoryBlobStore):
    def __init__(self) -> None:
        super().__init__()
        self.listings: list[tuple[str, str]] = []

    def list(self, container: str, prefix: str) -> list[str]:
        self.listings.append((container, prefix))
        return super().list(container, prefix)


@pytest.fixture
def timed() -> tuple[CountingStore, PostService]:
    """Store and service on one clock, so a body save and a details save are ordered."""
    clock = Clock()
    store = CountingStore(clock)
    return store, PostService(store, clock=clock)


def published_bytes(store: InMemoryBlobStore, path: str) -> bytes:
    blob = store.read(layout.PUBLISHED, path)
    assert blob is not None, path
    return blob.content


def ready(svc: PostService, slug: str = "hello", body: str = "Hello **world**.") -> str:
    d = svc.create("Hello")
    d = svc.update_meta(
        d.post_id, MetaPatch(slug=slug, summary="Sum"), if_match=d.meta_etag
    )
    svc.update_body(d.post_id, body, if_match=d.body_etag)
    return d.post_id


def test_create_makes_an_empty_draft(svc: PostService) -> None:
    d = svc.create("Hi")
    assert d.meta.title == "Hi" and d.body == "" and len(d.post_id) == 26


def test_get_unknown_post(svc: PostService) -> None:
    with pytest.raises(PostNotFound):
        svc.get("01ARZ3NDEKTSV4RRFFQ69G5FAV")


def test_stale_body_etag_conflicts_and_keeps_the_newer_body(svc: PostService) -> None:
    d = svc.create("t")
    svc.update_body(d.post_id, "one", if_match=d.body_etag)
    with pytest.raises(Conflict):
        svc.update_body(d.post_id, "two", if_match=d.body_etag)
    assert svc.get(d.post_id).body == "one"


def test_an_oversized_save_is_refused_and_leaves_the_draft_unchanged(
    svc: PostService, store: InMemoryBlobStore
) -> None:
    d = svc.create("t")
    d = svc.update_body(d.post_id, "small", if_match=d.body_etag)
    store.writes.clear()
    with pytest.raises(ValidationFailed) as e:
        svc.update_body(d.post_id, "a" * (MAX_BODY_BYTES + 1), if_match=d.body_etag)
    assert "larger than" in str(e.value)
    assert store.writes == []
    assert svc.get(d.post_id).body == "small"


def test_meta_validation_reports_problems(svc: PostService) -> None:
    d = svc.create("t")
    with pytest.raises(ValidationFailed):
        svc.update_meta(d.post_id, MetaPatch(slug="Bad Slug"), if_match=d.meta_etag)


def test_cover_can_be_cleared(svc: PostService) -> None:
    d = svc.create("t")
    d = svc.update_meta(d.post_id, MetaPatch(cover_media_id="m1"), if_match=d.meta_etag)
    assert d.meta.cover_media_id == "m1"
    d = svc.update_meta(d.post_id, MetaPatch(clear_cover=True), if_match=d.meta_etag)
    assert d.meta.cover_media_id is None


def test_checkpoints_list_newest_first_and_restore_keeps_the_replaced_body(
    svc: PostService,
) -> None:
    d = svc.create("t")
    d = svc.update_body(d.post_id, "v1", if_match=d.body_etag)
    first = svc.checkpoint(d.post_id)
    d = svc.update_body(d.post_id, "v2", if_match=d.body_etag)
    second = svc.checkpoint(d.post_id)
    assert svc.list_revisions(d.post_id) == [second, first]
    d = svc.get(d.post_id)
    restored = svc.restore_revision(d.post_id, first, if_match=d.body_etag)
    assert restored.body == "v1"
    assert len(svc.list_revisions(d.post_id)) == 3


def test_two_checkpoints_in_the_same_millisecond_do_not_collide(
    store: InMemoryBlobStore,
) -> None:
    frozen = datetime(2026, 1, 1, tzinfo=UTC)
    svc = PostService(store, clock=lambda: frozen)
    d = svc.create("t")
    a, b = svc.checkpoint(d.post_id), svc.checkpoint(d.post_id)
    assert a != b


def test_publish_requires_title_slug_summary_and_clean_body(svc: PostService) -> None:
    d = svc.create("T")
    with pytest.raises(ValidationFailed) as e:
        svc.publish(d.post_id, if_match=d.body_etag)
    assert "slug is required" in str(e.value) and "summary is required" in str(e.value)
    pid = ready(svc, body="<script>x</script>")
    d = svc.get(pid)
    with pytest.raises(ValidationFailed):
        svc.publish(pid, if_match=d.body_etag)


def test_publish_with_stale_etag_conflicts(svc: PostService) -> None:
    pid = ready(svc)
    with pytest.raises(StaleEtag):
        svc.publish(pid, if_match='"stale"')


def test_a_stale_etag_is_a_conflict_subclass_and_every_stale_path_raises_it(
    svc: PostService,
) -> None:
    assert issubclass(StaleEtag, Conflict)
    d = svc.create("t")
    svc.update_body(d.post_id, "one", if_match=d.body_etag)
    with pytest.raises(StaleEtag):
        svc.update_body(d.post_id, "two", if_match=d.body_etag)
    with pytest.raises(StaleEtag):
        svc.update_meta(d.post_id, MetaPatch(summary="s"), if_match='"stale"')


def test_a_stale_restore_leaves_no_extra_revision(svc: PostService) -> None:
    d = svc.create("t")
    d = svc.update_body(d.post_id, "v1", if_match=d.body_etag)
    revision = svc.checkpoint(d.post_id)
    with pytest.raises(StaleEtag):
        svc.restore_revision(d.post_id, revision, if_match='"stale"')
    assert svc.list_revisions(d.post_id) == [revision]


def test_tags_are_optional_a_post_without_any_publishes_with_an_empty_list(
    svc: PostService, store: InMemoryBlobStore
) -> None:
    pid = ready(svc)  # no tags set
    published = svc.publish(pid, if_match=svc.get(pid).body_etag)
    assert published.tags == []
    index = store.read(layout.PUBLISHED, layout.INDEX)
    assert index is not None and '"tags": []' in index.content.decode()


def test_publish_writes_snapshot_slug_and_index_in_that_order(
    svc: PostService, store: InMemoryBlobStore
) -> None:
    pid = ready(svc)
    store.writes.clear()
    meta = svc.publish(pid, if_match=svc.get(pid).body_etag)
    published = [p for c, p in store.writes if c == layout.PUBLISHED]
    assert published == [
        f"posts/{pid}/v1/post.md",
        f"posts/{pid}/v1/meta.json",
        "slugs/hello.json",
        "index.json",
    ]
    assert meta.version == 1 and meta.reading_time_minutes == 1
    assert published_bytes(store, f"posts/{pid}/v1/post.md") == b"Hello **world**."


def test_publish_copies_media_and_records_descriptors(
    svc: PostService, store: InMemoryBlobStore
) -> None:
    pid = ready(svc, body="![a](media:m1)")
    store.write(layout.DRAFTS, layout.media_original("m1", "png"), b"PNG")
    store.write(
        layout.DRAFTS,
        layout.media_meta("m1"),
        MediaMeta(kind="image", mime="image/png", ext="png", bytes=3).dump(),
    )
    meta = svc.publish(pid, if_match=svc.get(pid).body_etag)
    assert [m.id for m in meta.media] == ["m1"]
    assert published_bytes(store, meta.media[0].blob_path) == b"PNG"


def test_publish_with_unknown_media_changes_nothing(
    svc: PostService, store: InMemoryBlobStore
) -> None:
    pid = ready(svc, body="![a](media:nope)")
    store.writes.clear()
    with pytest.raises(MissingMedia):
        svc.publish(pid, if_match=svc.get(pid).body_etag)
    assert [w for w in store.writes if w[0] == layout.PUBLISHED] == []


def test_republish_adds_a_version_keeps_published_at_and_replaces_the_index_entry(
    svc: PostService, store: InMemoryBlobStore
) -> None:
    pid = ready(svc)
    first = svc.publish(pid, if_match=svc.get(pid).body_etag)
    d = svc.get(pid)
    svc.update_body(pid, "Changed", if_match=d.body_etag)
    second = svc.publish(pid, if_match=svc.get(pid).body_etag)
    assert second.version == 2 and second.published_at == first.published_at
    assert second.updated_at > first.updated_at
    assert published_bytes(store, f"posts/{pid}/v1/post.md") == b"Hello **world**."
    index = published_bytes(store, layout.INDEX).decode()
    assert index.count(pid) == 1 and '"version": 2' in index


def test_another_posts_slug_is_taken(svc: PostService) -> None:
    first = ready(svc, slug="same")
    svc.publish(first, if_match=svc.get(first).body_etag)
    other = ready(svc, slug="same")
    with pytest.raises(SlugTaken):
        svc.publish(other, if_match=svc.get(other).body_etag)


def test_a_half_written_first_publish_does_not_lock_the_slug(
    svc: PostService, store: InMemoryBlobStore
) -> None:
    pid = ready(svc)
    # A first publish that died after the body but before meta.json.
    store.write(layout.PUBLISHED, f"posts/{pid}/v1/post.md", b"x")
    d = svc.get(pid)
    renamed = svc.update_meta(pid, MetaPatch(slug="other"), if_match=d.meta_etag)
    assert renamed.meta.slug == "other"


def test_slug_is_locked_after_first_publish(svc: PostService) -> None:
    pid = ready(svc)
    svc.publish(pid, if_match=svc.get(pid).body_etag)
    with pytest.raises(SlugLocked):
        svc.update_meta(pid, MetaPatch(slug="other"), if_match=svc.get(pid).meta_etag)


def test_the_slug_stays_locked_after_unpublish(svc: PostService) -> None:
    pid = ready(svc)
    svc.publish(pid, if_match=svc.get(pid).body_etag)
    svc.unpublish(pid)
    with pytest.raises(SlugLocked):
        svc.update_meta(pid, MetaPatch(slug="other"), if_match=svc.get(pid).meta_etag)


def test_index_update_retries_on_a_concurrent_change(store: InMemoryBlobStore) -> None:
    svc = PostService(store, clock=Clock())
    pid = ready(svc)
    real_read = store.read
    state = {"n": 0}

    def racing_read(container: str, path: str):
        blob = real_read(container, path)
        if path == layout.INDEX and state["n"] == 0:
            state["n"] += 1
            store.write(container, path, b'{"items": []}')  # someone else wrote first
        return blob

    store.read = racing_read  # type: ignore[method-assign]
    svc.publish(pid, if_match=svc.get(pid).body_etag)
    assert pid in published_bytes(store, layout.INDEX).decode()


def test_unpublish_removes_index_and_slug_but_keeps_versions(
    svc: PostService, store: InMemoryBlobStore
) -> None:
    pid = ready(svc)
    svc.publish(pid, if_match=svc.get(pid).body_etag)
    svc.unpublish(pid)
    assert store.read(layout.PUBLISHED, "slugs/hello.json") is None
    assert pid not in published_bytes(store, layout.INDEX).decode()
    assert store.read(layout.PUBLISHED, f"posts/{pid}/v1/post.md") is not None
    svc.unpublish(pid)  # idempotent


def publish(svc: PostService, pid: str):
    return svc.publish(pid, if_match=svc.get(pid).body_etag)


def test_a_new_draft_deletes_without_touching_the_published_container(
    svc: PostService, store: InMemoryBlobStore
) -> None:
    pid = svc.create("Hi").post_id  # no slug
    svc.delete(pid)
    assert store.list(layout.DRAFTS, "posts/") == []
    assert svc.list_drafts() == []
    assert [c for c, _ in store.writes if c == layout.PUBLISHED] == []
    assert store.read(layout.PUBLISHED, layout.INDEX) is None


def test_deleting_a_draft_never_rewrites_the_index(
    svc: PostService, store: InMemoryBlobStore
) -> None:
    other = ready(svc, slug="other")
    publish(svc, other)
    before = store.read(layout.PUBLISHED, layout.INDEX)
    pid = ready(svc, slug="mine")
    svc.delete(pid)
    assert store.read(layout.PUBLISHED, layout.INDEX) == before


def test_delete_of_a_published_post_needs_confirmation_then_takes_everything(
    svc: PostService, store: InMemoryBlobStore
) -> None:
    pid = ready(svc)
    publish(svc, pid)
    svc.checkpoint(pid)
    with pytest.raises(ConfirmationRequired):
        svc.delete(pid)
    assert svc.get(pid).published_version == 1  # nothing happened
    svc.delete(pid, confirmed=True)
    assert store.list(layout.DRAFTS, f"posts/{pid}/") == []
    assert store.list(layout.PUBLISHED, f"posts/{pid}/") == []
    assert store.read(layout.PUBLISHED, "slugs/hello.json") is None
    assert pid not in published_bytes(store, layout.INDEX).decode()


def test_delete_after_unpublish_still_needs_confirmation(
    svc: PostService, store: InMemoryBlobStore
) -> None:
    pid = ready(svc)
    publish(svc, pid)
    svc.unpublish(pid)
    with pytest.raises(ConfirmationRequired):
        svc.delete(pid)
    svc.delete(pid, confirmed=True)
    assert store.list(layout.PUBLISHED, f"posts/{pid}/") == []


def test_delete_leaves_a_slug_reference_owned_by_another_post(
    svc: PostService, store: InMemoryBlobStore
) -> None:
    owner = ready(svc, slug="same")
    publish(svc, owner)
    other = ready(svc, slug="same")  # a draft may carry a published post's slug
    svc.delete(other)
    assert store.read(layout.PUBLISHED, "slugs/same.json") is not None
    assert svc.get(owner).published_version == 1


def test_the_slug_is_free_after_a_delete(svc: PostService) -> None:
    old = ready(svc)
    publish(svc, old)
    svc.delete(old, confirmed=True)
    new = ready(svc, body="New body.")
    assert publish(svc, new).slug == "hello"


def test_delete_retry_after_the_body_is_gone_finishes_the_job(
    svc: PostService, store: InMemoryBlobStore
) -> None:
    pid = ready(svc)
    store.delete(layout.DRAFTS, layout.draft_body(pid))
    with pytest.raises(PostNotFound):
        svc.get(pid)
    assert [d.post_id for d in svc.list_drafts()] == [pid]  # still listed
    svc.delete(pid)
    assert store.list(layout.DRAFTS, "posts/") == []


def test_delete_of_an_unknown_post(svc: PostService) -> None:
    with pytest.raises(PostNotFound):
        svc.delete("01ARZ3NDEKTSV4RRFFQ69G5FAV")


class DeletesStore(InMemoryBlobStore):
    """Records every delete and can fail on the nth one."""

    def __init__(self) -> None:
        super().__init__()
        self.order: list[tuple[str, str]] = []
        self.fail_at: int | None = None

    def delete(self, container: str, path: str) -> None:
        self.order.append((container, path))
        if self.fail_at == len(self.order):
            raise StoreError("boom")
        super().delete(container, path)


def _published_with_revisions(store: DeletesStore) -> tuple[PostService, str]:
    svc = PostService(store, clock=Clock())
    pid = ready(svc)
    publish(svc, pid)
    svc.checkpoint(pid)
    return svc, pid


def _delete_calls() -> int:
    store = DeletesStore()
    svc, pid = _published_with_revisions(store)
    store.order.clear()
    svc.delete(pid, confirmed=True)
    return len(store.order)


def test_the_draft_json_goes_last_and_the_published_side_goes_first() -> None:
    store = DeletesStore()
    svc, pid = _published_with_revisions(store)
    store.order.clear()
    svc.delete(pid, confirmed=True)
    assert store.order[-1] == (layout.DRAFTS, layout.draft_meta(pid))
    kinds = [container for container, _ in store.order]
    assert layout.PUBLISHED not in kinds[kinds.index(layout.DRAFTS) :]


def _left_of(store: InMemoryBlobStore, pid: str) -> list[str]:
    """Every blob and reference that still names the post."""
    index = store.read(layout.PUBLISHED, layout.INDEX)
    indexed = [layout.INDEX] if index and pid in index.content.decode() else []
    return [
        *store.list(layout.DRAFTS, f"posts/{pid}/"),
        *store.list(layout.PUBLISHED, f"posts/{pid}/"),
        *store.list(layout.PUBLISHED, "slugs/"),
        *indexed,
    ]


def test_a_failed_delete_can_be_retried_to_the_end() -> None:
    # The loop is inside the test: a broken delete then fails one test, not collection.
    for n in range(1, _delete_calls() + 1):
        store = DeletesStore()
        svc, pid = _published_with_revisions(store)
        store.order.clear()
        store.fail_at = n
        with pytest.raises(StoreError):
            svc.delete(pid, confirmed=True)
        store.fail_at = None
        svc.delete(pid, confirmed=True)
        assert _left_of(store, pid) == [], f"after failing delete {n}"


def test_a_body_save_moves_updated_at_and_leaves_the_details_etag(timed) -> None:
    _, svc = timed
    d = svc.create("Hi")
    saved = svc.update_body(d.post_id, "More", if_match=d.body_etag)
    assert saved.edited_at > d.edited_at
    assert saved.meta_etag == d.meta_etag
    assert saved.meta.updated_at == d.meta.updated_at


def test_a_details_save_moves_updated_at_too(timed) -> None:
    _, svc = timed
    d = svc.create("Hi")
    body = svc.update_body(d.post_id, "More", if_match=d.body_etag)
    meta = svc.update_meta(d.post_id, MetaPatch(summary="S"), if_match=body.meta_etag)
    assert meta.edited_at > body.edited_at


def test_the_list_is_ordered_by_the_later_edit_and_shows_it(timed) -> None:
    _, svc = timed
    a, b = svc.create("A"), svc.create("B")
    assert [i.post_id for i in svc.list_drafts()] == [b.post_id, a.post_id]
    edited = svc.update_body(a.post_id, "x", if_match=a.body_etag)
    items = svc.list_drafts()
    assert [i.post_id for i in items] == [a.post_id, b.post_id]
    assert items[0].updated_at == edited.edited_at


def test_the_list_reads_the_published_index_once_and_no_body(timed) -> None:
    store, svc = timed
    for title in ("A", "B", "C"):
        svc.create(title)
    store.reads.clear()
    svc.list_drafts()
    assert [r for r in store.reads if r[0] == layout.PUBLISHED] == [
        (layout.PUBLISHED, layout.INDEX)
    ]
    assert not [r for r in store.reads if r[1].endswith("/draft.md")]


def test_the_list_lists_the_published_versions_once() -> None:
    store = ListingStore()
    svc = PostService(store, clock=Clock())
    for title in ("A", "B", "C"):
        svc.create(title)
    store.listings.clear()
    svc.list_drafts()
    assert [i for i in store.listings if i[0] == layout.PUBLISHED] == [
        (layout.PUBLISHED, "posts/")
    ]


def test_a_draft_without_a_body_blob_still_lists_with_its_details_time(
    svc: PostService, store: InMemoryBlobStore
) -> None:
    store.write(
        layout.DRAFTS,
        layout.draft_meta("01ARZ3NDEKTSV4RRFFQ69G5FAV"),
        DraftMeta(
            title="Orphan",
            created_at="2026-11-10T09:00:00Z",
            updated_at="2026-11-10T09:00:00Z",
        ).dump(),
    )
    items = svc.list_drafts()
    assert [(i.title, i.updated_at) for i in items] == [
        ("Orphan", "2026-11-10T09:00:00Z")
    ]


def test_a_new_draft_is_not_published_and_its_slug_is_free(svc: PostService) -> None:
    d = svc.create("Hi")
    assert (d.published, d.published_version, d.published_at, d.slug_locked) == (
        False,
        None,
        None,
        False,
    )


def test_a_published_post_reports_version_first_publish_time_and_a_locked_slug(
    svc: PostService,
) -> None:
    pid = ready(svc)
    first = svc.publish(pid, if_match=svc.get(pid).body_etag)
    d = svc.get(pid)
    assert d.published and d.published_version == 1
    assert d.published_at == first.published_at and d.slug_locked
    assert d.version_published_at == first.updated_at
    svc.update_body(pid, "Changed", if_match=d.body_etag)
    second = svc.publish(pid, if_match=svc.get(pid).body_etag)
    again = svc.get(pid)
    assert again.published_version == 2 and again.published_at == first.published_at
    assert again.version_published_at == second.updated_at
    assert again.version_published_at != again.published_at
    item = next(i for i in svc.list_drafts() if i.post_id == pid)
    assert item.published and item.published_version == 2
    assert item.published_at == first.published_at
    assert item.version_published_at == second.updated_at


def test_unpublishing_clears_the_status_but_the_slug_stays_locked(
    svc: PostService,
) -> None:
    pid = ready(svc)
    svc.publish(pid, if_match=svc.get(pid).body_etag)
    svc.unpublish(pid)
    d = svc.get(pid)
    assert not d.published and d.published_version is None and d.published_at is None
    assert d.version_published_at is None
    assert d.slug_locked


FIXTURES = Path(__file__).resolve().parents[2] / "frontend/tests/fixtures/crepe-output"
BODIES = {
    "plain": "Hello **world**.",
    "empty": "",
    "raw html": "<script>alert(1)</script>",
    "bad link": "[x](javascript:alert(1))",
    "remote image": "![a](https://tracker.example/p.png)",
    "relative link": "[x](/about)",
    "pasted maths": "$$\nEuler's identity $e^{i\\pi}$ here\n$$\n",
    "unbalanced maths": "$$\n\\frac{1}{2\n$$\n",
    # The editor's own output, once the editor PR has landed (the directory is absent before).
    **{f"fixture {p.stem}": p.read_text() for p in sorted(FIXTURES.glob("*.md"))},
}


def publish_problems(svc: PostService, post_id: str) -> list[Problem]:
    try:
        svc.publish(post_id, if_match=svc.get(post_id).body_etag)
    except ValidationFailed as e:
        return e.problems
    return []


@pytest.mark.parametrize("body", BODIES.values(), ids=BODIES.keys())
def test_check_and_publish_agree(svc: PostService, body: str) -> None:
    pid = ready(svc, body=body)
    checked = svc.check(pid)
    assert checked.problems == publish_problems(svc, pid)
    assert checked.ok is (not checked.problems)


def test_the_editor_fixtures_are_part_of_the_agreement_test() -> None:
    # The agreement test above only covers the editor's own output when the
    # fixtures exist; this makes their absence visible and their emptiness fatal.
    if not FIXTURES.is_dir():
        pytest.skip(
            "the editor fixtures arrive with BLOG-30; inline bodies cover until then"
        )
    assert list(FIXTURES.glob("*.md")), "the fixtures directory has no .md file"


def test_check_of_a_ready_post_is_ok_and_carries_the_current_etags(
    svc: PostService,
) -> None:
    pid = ready(svc)
    d = svc.get(pid)
    checked = svc.check(pid)
    assert checked.ok and checked.problems == []
    assert (checked.body_etag, checked.meta_etag) == (d.body_etag, d.meta_etag)


def test_check_lists_the_missing_title_slug_and_summary_without_a_line(
    svc: PostService,
) -> None:
    pid = svc.create("").post_id
    assert svc.check(pid).problems[:3] == [
        Problem(0, "title is required"),
        Problem(0, "slug is required"),
        Problem(0, "summary is required"),
    ]


def test_check_reports_missing_media_as_publish_refuses_it(svc: PostService) -> None:
    pid = ready(svc, body="![a](media:nope)")
    checked = svc.check(pid)
    assert not checked.ok
    assert Problem(0, "media not found: nope") in checked.problems
    with pytest.raises(MissingMedia):
        svc.publish(pid, if_match=svc.get(pid).body_etag)


def test_check_reports_a_slug_taken_by_another_post(svc: PostService) -> None:
    first = ready(svc, slug="same")
    svc.publish(first, if_match=svc.get(first).body_etag)
    other = ready(svc, slug="same")
    checked = svc.check(other)
    assert not checked.ok
    assert (
        Problem(0, "the slug same is already used by another post") in checked.problems
    )
    assert svc.check(first).ok  # a post's own published slug is not a conflict


def test_check_reports_broken_maths_with_its_line(svc: PostService) -> None:
    pid = ready(svc, body="intro\n\n$$\n\\frac{1}{2\n$$\n")
    assert (
        Problem(
            3, "maths does not parse (unbalanced braces): one formula per maths block"
        )
        in svc.check(pid).problems
    )


def test_check_writes_nothing(svc: PostService, store: InMemoryBlobStore) -> None:
    pid = ready(svc)
    store.writes.clear()
    svc.check(pid)
    assert store.writes == []


def test_check_of_an_unknown_post_is_not_found(svc: PostService) -> None:
    with pytest.raises(PostNotFound):
        svc.check("01ARZ3NDEKTSV4RRFFQ69G5FAV")


class RacingStore(InMemoryBlobStore):
    """Runs one action before or after the first write to one blob."""

    def __init__(self) -> None:
        super().__init__()
        self.armed: tuple[str, str, str, Callable[[], None]] | None = None

    def write(self, container: str, path: str, content: bytes, **kwargs) -> str:
        armed = self.armed
        hit = armed is not None and armed[:2] == (container, path)
        if hit and armed is not None and armed[2] == "before":
            self.armed = None
            armed[3]()
        etag = super().write(container, path, content, **kwargs)
        if hit and armed is not None and armed[2] == "after":
            self.armed = None
            armed[3]()
        return etag


def assert_nothing_left(store: InMemoryBlobStore, pid: str) -> None:
    assert store.list(layout.DRAFTS, f"posts/{pid}/") == []
    assert store.list(layout.PUBLISHED, f"posts/{pid}/") == []
    assert store.read(layout.PUBLISHED, "slugs/hello.json") is None
    index = store.read(layout.PUBLISHED, layout.INDEX)
    assert index is None or pid not in index.content.decode()


def test_a_delete_before_publishes_slug_write_leaves_nothing_public() -> None:
    store = RacingStore()
    svc = PostService(store, clock=Clock())
    pid = ready(svc)
    etag = svc.get(pid).body_etag
    store.armed = (
        layout.PUBLISHED,
        "slugs/hello.json",
        "before",
        lambda: svc.delete(pid, confirmed=True),
    )
    with pytest.raises(PostNotFound):
        svc.publish(pid, if_match=etag)
    assert_nothing_left(store, pid)


def test_a_delete_after_publishes_index_write_leaves_nothing_public() -> None:
    store = RacingStore()
    svc = PostService(store, clock=Clock())
    pid = ready(svc)
    etag = svc.get(pid).body_etag
    store.armed = (
        layout.PUBLISHED,
        layout.INDEX,
        "after",
        lambda: svc.delete(pid, confirmed=True),
    )
    with pytest.raises(PostNotFound):
        svc.publish(pid, if_match=etag)
    assert_nothing_left(store, pid)
