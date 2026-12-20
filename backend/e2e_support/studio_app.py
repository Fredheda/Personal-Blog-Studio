"""The studio API on the in-memory store, for the browser tests. No Dockerfile copies it."""

import os
from datetime import UTC, datetime

from studio_api.app import create_app
from studio_api.posts import PostService
from tests.fake_blob_store import InMemoryBlobStore

# The fake's default clock would date every body save before the post itself.
store = InMemoryBlobStore(clock=lambda: datetime.now(UTC))

app = create_app(PostService(store), allowed_origins=[os.environ["E2E_WEB_ORIGIN"]])
