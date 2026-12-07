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

test("each row shows the title as a link, the slug or its absence, the status and a readable edit time", () => {
  setup();
  const first = rowOf("Notes");
  expect(within(first).getByRole("link", { name: "Notes" }).getAttribute("href")).toBe("/posts/01AAAAAAAAAAAAAAAAAAAAAAAA");
  expect(within(first).getByText("/notes")).toBeTruthy();
  expect(within(first).getByText("Draft")).toBeTruthy();
  expect(within(first).queryByText(/^version/)).toBeNull();
  expect(within(first).getByText(/^Today, \d\d:\d\d$/).getAttribute("datetime")).toBe(draft.updatedAt);

  const second = rowOf("Live");
  expect(within(second).getByText("Published")).toBeTruthy();
  expect(within(second).getByText("version 2")).toBeTruthy();
  expect(within(second).getByText(/^Yesterday, \d\d:\d\d$/)).toBeTruthy();

  const third = rowOf("untitled");
  expect(within(third).getByRole("link", { name: "(untitled)" })).toBeTruthy();
  expect(within(third).getByText("No slug yet")).toBeTruthy();
  expect(within(third).getByText(/^\d{1,2} [A-Z][a-z]{2} 2026$/)).toBeTruthy();
});

test("Unpublish is offered on published rows only, and both buttons name their post", () => {
  const props = setup();
  expect(within(rowOf("Notes")).queryByRole("button", { name: "Unpublish Notes" })).toBeNull();
  fireEvent.click(within(rowOf("Live")).getByRole("button", { name: "Unpublish Live" }));
  expect(props.onUnpublish).toHaveBeenCalledWith(live);
  fireEvent.click(within(rowOf("Notes")).getByRole("button", { name: "Delete Notes" }));
  expect(props.onDelete).toHaveBeenCalledWith(draft);
});

test("both buttons of the row that is busy are disabled", () => {
  setup({ busyId: live.postId });
  expect((within(rowOf("Live")).getByRole("button", { name: "Unpublish Live" }) as HTMLButtonElement).disabled).toBe(true);
  expect((within(rowOf("Live")).getByRole("button", { name: "Delete Live" }) as HTMLButtonElement).disabled).toBe(true);
  expect((within(rowOf("Notes")).getByRole("button", { name: "Delete Notes" }) as HTMLButtonElement).disabled).toBe(false);
});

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

test("the new-post row puts the focus in its Title input and creates on Enter or Create post", () => {
  const row = creating({ title: "Draft title" });
  setup({ creating: row });
  const input = screen.getByLabelText("Title") as HTMLInputElement;
  expect(document.activeElement).toBe(input);
  expect(screen.getByText("Enter creates the draft and opens it. Esc cancels.")).toBeTruthy();
  fireEvent.keyDown(input, { key: "Enter" });
  fireEvent.click(screen.getByRole("button", { name: "Create post" }));
  expect(row.onCreate).toHaveBeenCalledTimes(2);
  fireEvent.change(input, { target: { value: "More" } });
  expect(row.onTitle).toHaveBeenCalledWith("More");
});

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
