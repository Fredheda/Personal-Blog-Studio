import { describe, expect, it } from "vitest";

import { countPosts, editedLabel, editedTitle, visiblePosts } from "./posts-view";
import type { ListItem } from "./studio-api";

const draft: ListItem = {
  postId: "01AAAAAAAAAAAAAAAAAAAAAAAA",
  title: "Notes on Maths",
  slug: "notes",
  updatedAt: "2026-11-10T10:00:00Z",
  published: false,
  version: null,
  publishedAt: null,
  versionPublishedAt: null,
  everPublished: false,
};
const live: ListItem = {
  ...draft,
  postId: "01BBBBBBBBBBBBBBBBBBBBBBBB",
  title: "Live Post",
  slug: "live",
  published: true,
  version: 1,
  publishedAt: "2026-11-09T09:00:00Z",
  everPublished: true,
};
const unpublished: ListItem = {
  ...draft,
  postId: "01CCCCCCCCCCCCCCCCCCCCCCCC",
  title: "",
  slug: "",
  everPublished: true,
};
const items = [draft, live, unpublished];

describe("countPosts", () => {
  it("counts a post that was published and then unpublished as a draft", () => {
    expect(countPosts(items)).toEqual({ all: 3, drafts: 2, published: 1 });
  });
});

describe("visiblePosts", () => {
  it("keeps the order of the list and filters by status", () => {
    expect(visiblePosts(items, "all", "")).toEqual(items);
    expect(visiblePosts(items, "drafts", "")).toEqual([draft, unpublished]);
    expect(visiblePosts(items, "published", "")).toEqual([live]);
  });

  it("matches the title ignoring case and surrounding spaces, and narrows the status filter", () => {
    expect(visiblePosts(items, "all", "  maths ")).toEqual([draft]);
    expect(visiblePosts(items, "published", "maths")).toEqual([]);
  });

  it("matches an empty title by the word shown for it", () => {
    expect(visiblePosts(items, "all", "untitled")).toEqual([unpublished]);
  });
});

describe("editedLabel", () => {
  const london = "Europe/London";

  it("says Today, Yesterday or the date, in the given time zone", () => {
    const now = new Date("2026-11-17T14:30:00Z");
    expect(editedLabel("2026-11-17T14:05:00Z", now, london)).toBe("Today, 14:05");
    expect(editedLabel("2026-11-16T09:12:00Z", now, london)).toBe("Yesterday, 09:12");
    expect(editedLabel("2026-11-10T10:00:00Z", now, london)).toBe("10 Nov 2026");
  });

  it("counts days in the given time zone across the clock change of 2026-10-25", () => {
    const now = new Date("2026-10-25T12:00:00Z");
    expect(editedLabel("2026-10-24T23:30:00Z", now, london)).toBe("Today, 00:30");
    expect(editedLabel("2026-10-24T08:12:00Z", now, london)).toBe("Yesterday, 09:12");
    expect(editedLabel("2026-10-24T23:30:00Z", now, "UTC")).toBe("Yesterday, 23:30");
  });
});

describe("editedTitle", () => {
  it("gives the full date and time for the tooltip", () => {
    expect(editedTitle("2026-11-17T14:05:00Z", "Europe/London")).toBe("17 Nov 2026, 14:05");
  });
});
