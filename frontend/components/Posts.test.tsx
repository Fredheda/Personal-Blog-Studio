import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";

import { ApiError } from "../lib/problem";
import type { ListItem, StudioApi } from "../lib/studio-api";
import { Posts } from "./Posts";

const push = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }) }));

afterEach(() => {
  cleanup();
  push.mockReset();
  vi.restoreAllMocks();
});

function fakeApi(overrides: Partial<StudioApi> = {}): StudioApi {
  return {
    listPosts: async () => [],
    createPost: async () => {
      throw new Error("unused");
    },
    getPost: async () => {
      throw new Error("unused");
    },
    saveBody: async () => {
      throw new Error("unused");
    },
    patchMeta: async () => {
      throw new Error("unused");
    },
    publish: async () => {
      throw new Error("unused");
    },
    unpublish: async () => undefined,
    checkPost: async () => {
      throw new Error("unused");
    },
    deletePost: async () => undefined,
    ...overrides,
  };
}

const ID = "01AAAAAAAAAAAAAAAAAAAAAAAA";
const draft: ListItem = {
  postId: ID,
  title: "First",
  slug: "first",
  updatedAt: new Date().toISOString(),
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
  published: true,
  version: 3,
  publishedAt: "2026-11-10T09:00:00Z",
  everPublished: true,
};
const earlier: ListItem = { ...draft, postId: "01CCCCCCCCCCCCCCCCCCCCCCCC", title: "Earlier", slug: "earlier", everPublished: true };
const confirmation = new ApiError(409, {
  type: "urn:blog-studio:confirmation-required",
  title: "Confirmation required",
  status: 409,
});

const press = async (name: string) => fireEvent.click(await screen.findByRole("button", { name }));

test("lists the posts under the heading Posts, each with a link to its editor", async () => {
  render(<Posts api={fakeApi({ listPosts: async () => [draft, { ...draft, postId: "01DDDDDDDDDDDDDDDDDDDDDDDD", title: "", slug: "" }] })} />);
  expect(screen.getByRole("heading", { name: "Posts", level: 1 })).toBeTruthy();
  const first = await screen.findByRole("link", { name: "First" });
  expect(first.getAttribute("href")).toBe("/posts/01AAAAAAAAAAAAAAAAAAAAAAAA");
  expect(screen.getByRole("link", { name: "(untitled)" })).toBeTruthy();
});

test("an empty studio says so and offers one New post button", async () => {
  render(<Posts api={fakeApi()} />);
  expect(await screen.findByText("Nothing written yet")).toBeTruthy();
  expect(screen.getByText("Give the first post a title. The page, the checks and publishing follow from there.")).toBeTruthy();
  expect(screen.getAllByRole("button", { name: "New post" })).toHaveLength(1);
  expect(screen.queryByRole("table")).toBeNull();
});

test("New post adds a title row; Enter creates the post and opens it, Escape removes the row", async () => {
  const createPost = vi.fn(async (title: string) => ({ postId: "01EEEEEEEEEEEEEEEEEEEEEEEE", title }) as never);
  render(<Posts api={fakeApi({ listPosts: async () => [draft], createPost })} />);
  await press("New post");
  fireEvent.keyDown(screen.getByLabelText("Title"), { key: "Escape" });
  expect(screen.queryByLabelText("Title")).toBeNull();
  await press("New post");
  fireEvent.change(screen.getByLabelText("Title"), { target: { value: "  My post " } });
  fireEvent.keyDown(screen.getByLabelText("Title"), { key: "Enter" });
  await waitFor(() => expect(push).toHaveBeenCalledWith("/posts/01EEEEEEEEEEEEEEEEEEEEEEEE"));
  expect(createPost).toHaveBeenCalledWith("My post");
});

test("a create that gets no answer says the session may have expired and keeps the row", async () => {
  const createPost = vi.fn(async () => {
    throw new ApiError(0, null);
  });
  render(<Posts api={fakeApi({ listPosts: async () => [draft], createPost })} />);
  await press("New post");
  fireEvent.change(screen.getByLabelText("Title"), { target: { value: "T" } });
  fireEvent.click(screen.getByRole("button", { name: "Create post" }));
  expect((await screen.findByRole("alert")).textContent).toMatch(/session may have expired/i);
  expect(screen.getByLabelText("Title")).toBeTruthy();
});

test("while the create runs, a second Enter and the Create post button send nothing", async () => {
  const createPost = vi.fn(() => new Promise<never>(() => {}));
  render(<Posts api={fakeApi({ listPosts: async () => [draft], createPost })} />);
  await press("New post");
  fireEvent.change(screen.getByLabelText("Title"), { target: { value: "T" } });
  fireEvent.keyDown(screen.getByLabelText("Title"), { key: "Enter" });
  fireEvent.keyDown(screen.getByLabelText("Title"), { key: "Enter" });
  expect((screen.getByRole("button", { name: "Create post" }) as HTMLButtonElement).disabled).toBe(true);
  fireEvent.click(screen.getByRole("button", { name: "Create post" }));
  expect(createPost).toHaveBeenCalledTimes(1);
});

test("a failed list shows the session message, not an empty studio", async () => {
  render(<Posts api={fakeApi({ listPosts: async () => Promise.reject(new Error("x")) })} />);
  expect((await screen.findByRole("alert")).textContent).toMatch(/session may have expired/i);
  expect(screen.queryByText("Nothing written yet")).toBeNull();
});

test("the filters narrow the rows and the counts stay those of the whole list", async () => {
  render(<Posts api={fakeApi({ listPosts: async () => [draft, live, earlier] })} />);
  await screen.findByRole("link", { name: "First" });
  expect(screen.getByRole("button", { name: "All 3" })).toBeTruthy();
  await press("Published 1");
  expect(screen.getAllByRole("row")).toHaveLength(2);
  expect(screen.getByRole("link", { name: "Live" })).toBeTruthy();
  await press("Drafts 2");
  expect(screen.queryByRole("link", { name: "Live" })).toBeNull();
  fireEvent.change(screen.getByLabelText("Filter by title"), { target: { value: " EARL" } });
  expect(screen.getByRole("link", { name: "Earlier" })).toBeTruthy();
  expect(screen.queryByRole("link", { name: "First" })).toBeNull();
  expect(screen.getByRole("button", { name: "Drafts 2" })).toBeTruthy();
  fireEvent.change(screen.getByLabelText("Filter by title"), { target: { value: "nothing like it" } });
  expect(screen.getByText('No post matches "nothing like it".')).toBeTruthy();
});

test("a status filter without a post says what is missing", async () => {
  render(<Posts api={fakeApi({ listPosts: async () => [draft] })} />);
  await press("Published 0");
  expect(screen.getByText("No published posts yet.")).toBeTruthy();
});

test("Delete asks the draft question for a draft, deletes it and removes its row", async () => {
  const deletePost = vi.fn(async () => undefined);
  render(<Posts api={fakeApi({ listPosts: async () => [draft], deletePost })} />);
  await press("Delete First");
  const dialog = await screen.findByRole("dialog", { name: "Delete this draft?" });
  expect(dialog.textContent).toContain('"First" and its revisions are removed. You can get it back for 7 days by asking.');
  fireEvent.click(screen.getByRole("button", { name: "Delete draft" }));
  await waitFor(() => expect(screen.queryByRole("link", { name: "First" })).toBeNull());
  expect(deletePost).toHaveBeenCalledTimes(1);
  expect(deletePost).toHaveBeenCalledWith(ID);
});

test("Keep it closes the dialog and sends nothing; Escape does the same", async () => {
  const deletePost = vi.fn(async () => undefined);
  render(<Posts api={fakeApi({ listPosts: async () => [draft], deletePost })} />);
  await press("Delete First");
  fireEvent.click(await screen.findByRole("button", { name: "Keep it" }));
  expect(screen.queryByRole("dialog")).toBeNull();
  await press("Delete First");
  fireEvent.keyDown(await screen.findByRole("dialog"), { key: "Escape" });
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(deletePost).not.toHaveBeenCalled();
});

test("a post that is live, or was published once, asks the post question once and deletes with confirm", async () => {
  const deletePost = vi.fn(async () => undefined);
  render(<Posts api={fakeApi({ listPosts: async () => [live, earlier], deletePost })} />);
  await press("Delete Live");
  const dialog = await screen.findByRole("dialog", { name: "Delete this post?" });
  expect(dialog.textContent).toContain('"Live" is taken off the blog and removed, with its published versions. You can get it back for 7 days by asking.');
  fireEvent.click(screen.getByRole("button", { name: "Delete post" }));
  await waitFor(() => expect(screen.queryByRole("link", { name: "Live" })).toBeNull());
  await press("Delete Earlier");
  await screen.findByRole("dialog", { name: "Delete this post?" });
  fireEvent.click(screen.getByRole("button", { name: "Delete post" }));
  await waitFor(() => expect(screen.queryByRole("link", { name: "Earlier" })).toBeNull());
  expect(deletePost).toHaveBeenCalledTimes(2);
  expect(deletePost).toHaveBeenNthCalledWith(1, live.postId, { confirm: "published" });
  expect(deletePost).toHaveBeenNthCalledWith(2, earlier.postId, { confirm: "published" });
});

test("a draft that was published elsewhere after the list loaded gets the post question the API asks for", async () => {
  const deletePost = vi.fn<StudioApi["deletePost"]>().mockRejectedValueOnce(confirmation).mockResolvedValueOnce(undefined);
  render(<Posts api={fakeApi({ listPosts: async () => [draft], deletePost })} />);
  await press("Delete First");
  fireEvent.click(await screen.findByRole("button", { name: "Delete draft" }));
  await screen.findByRole("dialog", { name: "Delete this post?" });
  fireEvent.click(screen.getByRole("button", { name: "Keep it" }));
  expect(deletePost).toHaveBeenCalledTimes(1);
  await press("Delete First");
  await screen.findByRole("dialog", { name: "Delete this post?" });
  fireEvent.click(screen.getByRole("button", { name: "Delete post" }));
  await waitFor(() => expect(screen.queryByRole("link", { name: "First" })).toBeNull());
  expect(deletePost).toHaveBeenLastCalledWith(ID, { confirm: "published" });
});

test("another 409 shows an error and never opens the post dialog", async () => {
  const busy = new ApiError(409, { type: "about:blank", title: "Conflict", status: 409 });
  render(<Posts api={fakeApi({ listPosts: async () => [draft], deletePost: vi.fn().mockRejectedValue(busy) })} />);
  await press("Delete First");
  fireEvent.click(await screen.findByRole("button", { name: "Delete draft" }));
  expect(await screen.findByRole("alert")).toBeTruthy();
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(screen.getByRole("link", { name: "First" })).toBeTruthy();
});

test("a 404 means it is already gone: the row leaves and no error shows", async () => {
  render(<Posts api={fakeApi({ listPosts: async () => [draft], deletePost: vi.fn().mockRejectedValue(new ApiError(404, null)) })} />);
  await press("Delete First");
  fireEvent.click(await screen.findByRole("button", { name: "Delete draft" }));
  await waitFor(() => expect(screen.queryByRole("link", { name: "First" })).toBeNull());
  expect(screen.queryByRole("alert")).toBeNull();
});

test("a delete that gets no answer says the session may have expired and keeps the row", async () => {
  render(<Posts api={fakeApi({ listPosts: async () => [draft], deletePost: vi.fn().mockRejectedValue(new ApiError(0, null)) })} />);
  await press("Delete First");
  fireEvent.click(await screen.findByRole("button", { name: "Delete draft" }));
  expect((await screen.findByRole("alert")).textContent).toMatch(/session may have expired/i);
  expect(screen.getByRole("link", { name: "First" })).toBeTruthy();
});

test("while a delete is in flight the buttons of that row are disabled", async () => {
  let finish: () => void = () => {};
  const deletePost = vi.fn(() => new Promise<void>((resolve) => (finish = resolve)));
  render(<Posts api={fakeApi({ listPosts: async () => [draft, live], deletePost })} />);
  await press("Delete First");
  fireEvent.click(await screen.findByRole("button", { name: "Delete draft" }));
  await waitFor(() => expect((screen.getByRole("button", { name: "Delete First" }) as HTMLButtonElement).disabled).toBe(true));
  expect((screen.getByRole("button", { name: "Delete Live" }) as HTMLButtonElement).disabled).toBe(false);
  finish();
  await waitFor(() => expect(screen.queryByRole("link", { name: "First" })).toBeNull());
});

test("Unpublish asks, unpublishes, and the row turns into a draft that still asks the post question", async () => {
  const unpublish = vi.fn(async () => undefined);
  const deletePost = vi.fn(async () => undefined);
  render(<Posts api={fakeApi({ listPosts: async () => [live], unpublish, deletePost })} />);
  await press("Unpublish Live");
  const dialog = await screen.findByRole("dialog", { name: "Unpublish this post?" });
  expect(dialog.textContent).toContain("It leaves the blog at once. The draft and its published versions stay in the studio.");
  fireEvent.click(screen.getByRole("button", { name: "Unpublish" }));
  await waitFor(() => expect((screen.getByRole("row", { name: /Live/ })).textContent).toContain("Draft"));
  expect(unpublish).toHaveBeenCalledWith(live.postId);
  expect(screen.queryByRole("button", { name: "Unpublish Live" })).toBeNull();
  expect(screen.getByRole("status").textContent).toBe("Unpublished. /blog/live can stay on the live site for a few seconds.");
  expect(screen.getByRole("button", { name: "Drafts 1" })).toBeTruthy();
  await press("Delete Live");
  await screen.findByRole("dialog", { name: "Delete this post?" });
  expect(deletePost).not.toHaveBeenCalled();
});

test("Keep it published and Escape send nothing, and the green strip goes away with the next action", async () => {
  const unpublish = vi.fn(async () => undefined);
  render(<Posts api={fakeApi({ listPosts: async () => [live, draft], unpublish })} />);
  await press("Unpublish Live");
  fireEvent.click(await screen.findByRole("button", { name: "Keep it published" }));
  await press("Unpublish Live");
  fireEvent.keyDown(await screen.findByRole("dialog"), { key: "Escape" });
  expect(unpublish).not.toHaveBeenCalled();
  await press("Unpublish Live");
  fireEvent.click(await screen.findByRole("button", { name: "Unpublish" }));
  await screen.findByRole("status");
  await press("Delete First");
  expect(screen.queryByRole("status")).toBeNull();
});

test("a failed unpublish keeps the row published and shows the error", async () => {
  const unpublish = vi.fn(async () => {
    throw new ApiError(0, null);
  });
  render(<Posts api={fakeApi({ listPosts: async () => [live], unpublish })} />);
  await press("Unpublish Live");
  fireEvent.click(await screen.findByRole("button", { name: "Unpublish" }));
  expect((await screen.findByRole("alert")).textContent).toMatch(/session may have expired/i);
  expect(screen.getByRole("button", { name: "Unpublish Live" })).toBeTruthy();
});
