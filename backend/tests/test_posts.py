from collections.abc import Callable
from datetime import datetime

import pytest

from blog_core import layout
from blog_core.models import MediaMeta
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


def test_publish_requires_title_slug_summary_and_clean_body(svc: PostService) -> None:
    d = svc.create("")
    with pytest.raises(ValidationFailed) as e:
        svc.publish(d.post_id, if_match=d.body_etag)
    for field in ("title", "slug", "summary"):
        assert f"{field} is required" in str(e.value)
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
    (revision,) = svc.list_revisions(pid)
    assert svc.get_revision(pid, revision) == "Hello **world**."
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


def test_the_slug_stays_locked_after_unpublish(svc: PostService) -> None:
    pid = ready(svc)
    svc.publish(pid, if_match=svc.get(pid).body_etag)
    svc.unpublish(pid)
    assert svc.get(pid).slug_locked and not svc.get(pid).published
    with pytest.raises(SlugLocked):
        svc.update_meta(pid, MetaPatch(slug="other"), if_match=svc.get(pid).meta_etag)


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


def test_delete_of_a_published_post_needs_confirmation_then_takes_everything(
    svc: PostService, store: InMemoryBlobStore
) -> None:
    pid = ready(svc)
    publish(svc, pid)
    svc.checkpoint(pid)
    with pytest.raises(ConfirmationRequired):
        svc.delete(pid)
    assert svc.get(pid).published_version == 1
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


def test_delete_retry_after_the_body_is_gone_finishes_the_job(
    svc: PostService, store: InMemoryBlobStore
) -> None:
    pid = ready(svc)
    store.delete(layout.DRAFTS, layout.draft_body(pid))
    with pytest.raises(PostNotFound):
        svc.get(pid)
    assert [d.post_id for d in svc.list_drafts()] == [pid]
    svc.delete(pid)
    assert store.list(layout.DRAFTS, "posts/") == []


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


def test_check_writes_nothing(svc: PostService, store: InMemoryBlobStore) -> None:
    pid = ready(svc)
    store.writes.clear()
    svc.check(pid)
    assert store.writes == []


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


def test_two_posts_published_at_once_both_stay_in_the_index() -> None:
    store = RacingStore()
    svc = PostService(store, clock=Clock())
    first, second = ready(svc), ready(svc, slug="other")

    def second_publish() -> None:
        publish(svc, second)

    store.armed = (
        layout.PUBLISHED,
        layout.INDEX,
        "before",
        second_publish,
    )
    publish(svc, first)
    index = published_bytes(store, layout.INDEX).decode()
    assert first in index and second in index
