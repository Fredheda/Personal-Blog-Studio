"use client";

import Link from "next/link";
import type { MouseEvent } from "react";

import { editedLabel, editedTitle } from "../lib/posts-view";
import type { ListItem } from "../lib/studio-api";
import { Button } from "./Button";
import { Pill } from "./Pill";

export type NewPost = {
  title: string;
  busy: boolean;
  onTitle: (value: string) => void;
  onCreate: () => void;
  onCancel: () => void;
};

type Props = {
  items: ListItem[];
  now: Date;
  busyId: string | null;
  creating: NewPost | null;
  onOpen: (post: ListItem) => void;
  onUnpublish: (post: ListItem) => void;
  onDelete: (post: ListItem) => void;
};

const HEAD = "px-3 py-2 text-[12.5px] font-medium text-muted";

export function PostsTable({ items, now, busyId, creating, onOpen, onUnpublish, onDelete }: Props) {
  function open(event: MouseEvent<HTMLTableRowElement>, post: ListItem) {
    if ((event.target as HTMLElement).closest("a, button, input")) return;
    onOpen(post);
  }

  return (
    <table role="table" className="w-full border-collapse text-left max-[759px]:block">
      <caption className="sr-only">Posts</caption>
      <thead className="max-[759px]:sr-only">
        <tr role="row">
          <th role="columnheader" className={HEAD}>
            Title
          </th>
          <th role="columnheader" className={`w-48 ${HEAD}`}>
            Status
          </th>
          <th role="columnheader" className={`w-36 ${HEAD}`}>
            Last edited
          </th>
          <th role="columnheader" className={`w-52 ${HEAD}`}>
            <span className="sr-only">Actions</span>
          </th>
        </tr>
      </thead>
      <tbody className="max-[759px]:block">
        {creating && (
          <tr role="row" className="border-t border-line max-[759px]:grid max-[759px]:gap-y-2 max-[759px]:py-3">
            <td role="cell" colSpan={3} className="px-3 py-3 align-top max-[759px]:p-0">
              <input
                aria-label="Title"
                autoFocus
                maxLength={200}
                placeholder="Title of the new post"
                value={creating.title}
                onChange={(event) => creating.onTitle(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter" && creating.title.trim() !== "") creating.onCreate();
                  if (event.key === "Escape") creating.onCancel();
                }}
              />
              <span className="mt-1 block text-[12.5px] text-muted">Enter creates the draft and opens it. Esc cancels.</span>
            </td>
            <td role="cell" className="px-3 py-3 align-top max-[759px]:p-0">
              <div className="flex justify-end gap-2 max-[759px]:justify-start">
                <Button variant="primary" className="m-0" disabled={creating.title.trim() === "" || creating.busy} onClick={creating.onCreate}>
                  Create post
                </Button>
                <Button className="m-0" onClick={creating.onCancel}>
                  Cancel
                </Button>
              </div>
            </td>
          </tr>
        )}
        {items.map((post) => {
          const name = post.title || "(untitled)";
          const busy = busyId === post.postId;
          return (
            <tr
              key={post.postId}
              role="row"
              onClick={(event) => open(event, post)}
              className="cursor-pointer border-t border-line hover:bg-raise max-[759px]:grid max-[759px]:grid-cols-2 max-[759px]:items-center max-[759px]:gap-x-3 max-[759px]:gap-y-2 max-[759px]:py-3"
            >
              <td role="cell" className="px-3 py-3 align-top max-[759px]:col-span-2 max-[759px]:p-0">
                <Link href={`/posts/${post.postId}`} className="font-medium text-text">
                  {name}
                </Link>
                <span className="block text-[12.5px] text-muted">{post.slug ? `/${post.slug}` : "No slug yet"}</span>
              </td>
              <td role="cell" className="whitespace-nowrap px-3 py-3 align-top max-[759px]:p-0">
                <Pill tone={post.published ? "published" : "draft"}>{post.published ? "Published" : "Draft"}</Pill>
                {post.published && <span className="ml-2 text-[12.5px] text-muted">version {post.version}</span>}
              </td>
              <td role="cell" className="px-3 py-3 align-top text-muted max-[759px]:p-0 max-[759px]:text-right">
                <time dateTime={post.updatedAt} title={editedTitle(post.updatedAt)}>
                  {editedLabel(post.updatedAt, now)}
                </time>
              </td>
              <td role="cell" className="px-3 py-3 align-top max-[759px]:col-span-2 max-[759px]:p-0">
                <div className="flex justify-end gap-2 max-[759px]:justify-start">
                  {post.published && (
                    <Button className="m-0" aria-label={`Unpublish ${name}`} disabled={busy} onClick={() => onUnpublish(post)}>
                      Unpublish
                    </Button>
                  )}
                  <Button className="m-0" aria-label={`Delete ${name}`} disabled={busy} onClick={() => onDelete(post)}>
                    Delete
                  </Button>
                </div>
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}
