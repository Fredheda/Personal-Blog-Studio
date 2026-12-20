import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";

import type { ListItem } from "../lib/studio-api";
import { PostsTable, type NewPost } from "./PostsTable";

afterEach(cleanup);

const now = new Date("2026-11-17T12:00:00Z");
const day = 24 * 60 * 60 * 1000;

const draft: ListItem = {
  postId: "01AAAAAAAAAAAAAAAAAAAAAAAA",
  title: "Notes",
  slug: "notes",
  updatedAt: now.toISOString(),
  published: false,
  version: null,
  publishedAt: null,
  versionPublishedAt: null,
  everPublished: false,
};
const live: ListItem = {
  ...draft,
  postId: "01BBBBBBBBBBBBBBBBBBBBBBBB",
  title: "Live",
  slug: "live",
  updatedAt: new Date(now.getTime() - day).toISOString(),
  published: true,
  version: 2,
  publishedAt: "2026-11-01T09:00:00Z",
  everPublished: true,
};
const untitled: ListItem = {
  ...draft,
  postId: "01CCCCCCCCCCCCCCCCCCCCCCCC",
  title: "",
  slug: "",
  updatedAt: new Date(now.getTime() - 20 * day).toISOString(),
};

function setup(overrides: Partial<Parameters<typeof PostsTable>[0]> = {}) {
  const props = {
    items: [draft, live, untitled],
    now,
    busyId: null,
    creating: null,
    onOpen: vi.fn(),
    onUnpublish: vi.fn(),
    onDelete: vi.fn(),
    ...overrides,
  };
  render(<PostsTable {...props} />);
  return props;
}

const rowOf = (name: string) => screen.getByRole("row", { name: new RegExp(name) });

test("a click on the row opens the post, but a click on its link or a button does not open it a second time", () => {
  const props = setup();
  fireEvent.click(within(rowOf("Notes")).getByText(/^Today/));
  expect(props.onOpen).toHaveBeenCalledTimes(1);
  expect(props.onOpen).toHaveBeenCalledWith(draft);
  fireEvent.click(within(rowOf("Notes")).getByRole("button", { name: "Delete Notes" }));
  const link = within(rowOf("Notes")).getByRole("link", { name: "Notes" });
  link.addEventListener("click", (event) => event.preventDefault());
  fireEvent.click(link);
  expect(props.onOpen).toHaveBeenCalledTimes(1);
});

function creating(overrides: Partial<NewPost> = {}): NewPost {
  return { title: "", busy: false, onTitle: vi.fn(), onCreate: vi.fn(), onCancel: vi.fn(), ...overrides };
}

test("the new-post row cancels on Escape and on Cancel, and cannot create without a title", () => {
  const row = creating({ title: "   " });
  setup({ creating: row });
  fireEvent.keyDown(screen.getByLabelText("Title"), { key: "Enter" });
  expect(row.onCreate).not.toHaveBeenCalled();
  expect((screen.getByRole("button", { name: "Create post" }) as HTMLButtonElement).disabled).toBe(true);
  fireEvent.keyDown(screen.getByLabelText("Title"), { key: "Escape" });
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  expect(row.onCancel).toHaveBeenCalledTimes(2);
});
