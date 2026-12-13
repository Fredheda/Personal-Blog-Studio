"use client";

import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";

import { useRequest } from "../effects/useRequest";
import { unpublishedNotice } from "../lib/live-status";
import { countPosts, visiblePosts, type StatusFilter } from "../lib/posts-view";
import { ApiError } from "../lib/problem";
import { createStudioApi, isConfirmationRequired, type ListItem, type StudioApi } from "../lib/studio-api";
import { Button } from "./Button";
import { Dialog } from "./Dialog";
import { MessageStrip } from "./MessageStrip";
import { PostsFilter } from "./PostsFilter";
import { PostsTable } from "./PostsTable";
import { ProblemList } from "./ProblemList";

type Ask = { post: ListItem; kind: "draft" | "post" | "unpublish" };

const asApiError = (e: unknown) => (e instanceof ApiError ? e : new ApiError(0, null));
const nameOf = (post: ListItem) => post.title || "(untitled)";

function emptyFilterText(filter: StatusFilter, text: string): string {
  if (text.trim() !== "") return `No post matches "${text.trim()}".`;
  return filter === "published" ? "No published posts yet." : "No drafts yet.";
}

export function Posts({ api }: { api?: StudioApi }) {
  const client = useMemo(() => api ?? createStudioApi(), [api]);
  const router = useRouter();
  const [now] = useState(() => new Date());
  const [items, setItems] = useState<ListItem[] | null>(null);
  const [loadError, setLoadError] = useState<ApiError | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [ask, setAsk] = useState<Ask | null>(null);
  const [creating, setCreating] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [filter, setFilter] = useState<StatusFilter>("all");
  const [text, setText] = useState("");

  useRequest(() => client.listPosts(), client, {
    onResult: setItems,
    onError: (e) => setLoadError(asApiError(e)),
  });

  function change(id: string, patch: Partial<ListItem>) {
    setItems((list) => list && list.map((p) => (p.postId === id ? { ...p, ...patch } : p)));
  }

  function begin() {
    setError(null);
    setNotice(null);
  }

  async function create() {
    if (creating === null || saving) return;
    begin();
    setSaving(true);
    try {
      const draft = await client.createPost(creating.trim());
      router.push(`/posts/${draft.postId}`);
    } catch (e) {
      setError(asApiError(e));
      setSaving(false);
    }
  }

  function startDelete(post: ListItem) {
    begin();
    setAsk({ post, kind: post.published || post.everPublished ? "post" : "draft" });
  }

  function startUnpublish(post: ListItem) {
    begin();
    setAsk({ post, kind: "unpublish" });
  }

  async function confirmDelete({ post, kind }: Ask) {
    setAsk(null);
    setBusyId(post.postId);
    const drop = () => setItems((list) => list && list.filter((p) => p.postId !== post.postId));
    try {
      if (kind === "post") {
        await client.deletePost(post.postId, { confirm: "published" });
      } else {
        try {
          await client.deletePost(post.postId);
        } catch (e) {
          if (!isConfirmationRequired(e)) throw e;
          change(post.postId, { everPublished: true });
          setAsk({ post, kind: "post" });
          return;
        }
      }
      drop();
    } catch (e) {
      if (e instanceof ApiError && e.status === 404) drop();
      else setError(asApiError(e));
    } finally {
      setBusyId(null);
    }
  }

  async function confirmUnpublish(post: ListItem) {
    setAsk(null);
    setBusyId(post.postId);
    try {
      await client.unpublish(post.postId);
      change(post.postId, { published: false, version: null, everPublished: true });
      setNotice(unpublishedNotice(post.slug));
    } catch (e) {
      setError(asApiError(e));
    } finally {
      setBusyId(null);
    }
  }

  const all = items ?? [];
  const shown = visiblePosts(all, filter, text);
  const newPost = (
    <Button variant="primary" className="m-0" onClick={() => setCreating("")}>
      New post
    </Button>
  );

  return (
    <section>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1>Posts</h1>
        {all.length > 0 && creating === null && newPost}
      </div>
      <ProblemList error={error} />
      <ProblemList error={loadError} />
      {notice && <MessageStrip kind="success">{notice}</MessageStrip>}
      {all.length > 0 && (
        <PostsFilter filter={filter} counts={countPosts(all)} text={text} onFilter={setFilter} onText={setText} />
      )}
      {items !== null && all.length === 0 && creating === null && (
        <div className="py-10 text-center">
          <p className="font-medium text-text">Nothing written yet</p>
          <p className="mb-4 text-muted">Give the first post a title. The page, the checks and publishing follow from there.</p>
          {newPost}
        </div>
      )}
      {all.length > 0 && shown.length === 0 && creating === null && <p className="text-muted">{emptyFilterText(filter, text)}</p>}
      {(shown.length > 0 || creating !== null) && (
        <PostsTable
          items={shown}
          now={now}
          busyId={busyId}
          creating={
            creating === null
              ? null
              : {
                  title: creating,
                  busy: saving,
                  onTitle: setCreating,
                  onCreate: () => void create(),
                  onCancel: () => setCreating(null),
                }
          }
          onOpen={(post) => router.push(`/posts/${post.postId}`)}
          onUnpublish={startUnpublish}
          onDelete={startDelete}
        />
      )}
      {ask && ask.kind === "unpublish" && (
        <Dialog
          title="Unpublish this post?"
          cancelLabel="Keep it published"
          confirmLabel="Unpublish"
          onCancel={() => setAsk(null)}
          onConfirm={() => void confirmUnpublish(ask.post)}
        >
          It leaves the blog at once. The draft and its published versions stay in the studio.
        </Dialog>
      )}
      {ask && ask.kind !== "unpublish" && (
        <Dialog
          title={ask.kind === "draft" ? "Delete this draft?" : "Delete this post?"}
          cancelLabel="Keep it"
          confirmLabel={ask.kind === "draft" ? "Delete draft" : "Delete post"}
          onCancel={() => setAsk(null)}
          onConfirm={() => void confirmDelete(ask)}
        >
          {ask.kind === "draft"
            ? `"${nameOf(ask.post)}" and its revisions are removed. You can get it back for 7 days by asking.`
            : `"${nameOf(ask.post)}" is taken off the blog and removed, with its published versions. You can get it back for 7 days by asking.`}
        </Dialog>
      )}
    </section>
  );
}
