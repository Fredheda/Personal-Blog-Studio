# All posts page Implementation Plan

> **For agentic workers:** use `superpowers:executing-plans` (inline). Steps use checkbox syntax; flip each box when the step is done.

**Status:** draft, awaiting specialist approval. Spec: `docs/specs/2026-12-06-all-posts-page.md`. Ticket: BLOG-41. One code PR. Runs after BLOG-61 (merged, deployed) and never in parallel with another PR that edits `frontend/components/Posts.tsx` or `frontend/e2e/studio.spec.ts`. The prototype of this plan (branch `proto/all-posts-page`, local only) passed all of it: 369 frontend unit tests, 27 browser tests, lint, types, the production build and 2 new backend tests.

## TL;DR

- Ships one PR: the `/` page becomes "Posts": a table (title with slug, status badge, readable edit time, Delete and Unpublish), a status and title filter, a New post row, empty states, and one delete question chosen up front.
- Needs one API field: `GET /posts` items gain `everPublished` (one extra listing of the published container, not one read per post). Additive; the read API contract is untouched.
- New files: `lib/posts-view.ts`, `components/PostsFilter.tsx`, `components/PostsTable.tsx` and a test file each. Changed: `Posts.tsx`, `Posts.test.tsx`, `studio-api.ts`, `live-status.ts` and its test, `app/page.tsx` and its test (the page's own `h1` goes: `Posts` brings the heading), `app/globals.css` (the list rules `.posts`, `.posts li` and `.muted` lose their last users), `e2e/studio.spec.ts`, `backend/studio_api/posts.py`, `routes.py`, two backend test files, `AGENTS.md`. 20 files, about 900 changed lines, under the PR limits.
- Tests first: backend and browser tests are written and run red before any frontend code; each unit gets its test red before its code. Each task ends with a mutation check (break the code on purpose, see the test fail, restore).
- Behaviour change worth a look: Delete asks one question (the post question for a post that is or was published; before, a post published earlier got two). Unpublish moves into the list.
- No new dependency, no workflow change, no new Azure resource, no font or `url()`. Cost: none. Feature-class PR: the owner gets the local-run-or-merge choice.
- A separate cleanup commit cuts comments in the edited files that restate the code.

## Cost estimate

None. No paid API and no new Azure resource. One extra blob listing per list request on the existing storage account (a listing of the published container under `posts/`). The listing grows with the number of published versions (it names every version's blobs); at the studio's use (a few list loads a day, a few dozen posts) it is a few hundred names and not measurable.

## Architecture

Source: `docs/plans/diagrams/2026-12-06-all-posts-page.mmd` (green new, amber changed, grey unchanged). The inline copy shows the core only.

```mermaid
flowchart TB
  classDef new fill:#c8e6c9,stroke:#2e7d32,color:#000
  classDef changed fill:#ffe0b2,stroke:#ef6c00,color:#000
  classDef unchanged fill:#e0e0e0,stroke:#616161,color:#000
  page["Posts.tsx"]:::changed
  filter["PostsFilter.tsx"]:::new
  table["PostsTable.tsx"]:::new
  view["lib/posts-view.ts"]:::new
  list["GET /posts + everPublished"]:::changed
  page --> filter
  page --> table
  page --> view
  table --> view
  page -- "list, delete, unpublish" --> list
```

## Global constraints

- Tailwind class names are literal strings; phone layout uses `max-[759px]:`; table buttons use `m-0`; colours are tokens (`text-muted`, `border-line`, `hover:bg-raise`).
- No effect hook in a component; the list load stays `useRequest`.
- No comment unless a reason the code cannot show. The code below has none; keep it that way (`comment-count` fails a growth).
- Commit messages: two lines at most, no trailer. Frontend commands run in `frontend/`, backend commands in `backend/`.
- Tests pin the time zone: `editedLabel` and `editedTitle` take an optional zone; tests pass `Europe/London` or `UTC`.
- Next's build type-checks test files, so `npm run build` and `npm run e2e` run only at Task 7, after every task's types fit. Tasks 3 to 6 run vitest only.

## Files

| File | Change |
|---|---|
| `backend/studio_api/posts.py` | `DraftSummary.ever_published`; `_ever_published_ids` |
| `backend/studio_api/routes.py` | list item field `everPublished` |
| `backend/tests/test_posts.py` | listing-count test |
| `backend/tests/test_post_routes.py` | key set and `everPublished` route test |
| `frontend/e2e/studio.spec.ts` | list flows (browser tests, written first) |
| `frontend/lib/studio-api.ts` | `ListItem.everPublished` |
| `frontend/lib/posts-view.ts`, `posts-view.test.ts` | new |
| `frontend/components/PostsFilter.tsx`, `.test.tsx` | new |
| `frontend/components/PostsTable.tsx`, `.test.tsx` | new |
| `frontend/components/Posts.tsx`, `Posts.test.tsx` | rewritten |
| `frontend/lib/live-status.ts`, `live-status.test.ts` | `postStatus` removed |
| `frontend/app/page.tsx`, `page.test.tsx` | the `Blog Studio` `h1` removed (the page has one `h1`, "Posts") |
| `AGENTS.md` | the list item fields and the delete sentence |

## Task 1: the list says whether a post was ever published (backend)

Worktree from `origin/main` (`git -C Personal-Blog-Studio worktree add ../.worktrees/Personal-Blog-Studio-allposts -b feat/all-posts-page origin/main`), then `cd backend && poetry install`.

- [x] **Step 1: write the failing tests.** In `backend/tests/test_post_routes.py` add `"everPublished",` to the key set of `test_list_shows_drafts_newest_first` (after `"versionPublishedAt",`) and add after `test_a_published_post_reports_its_status_in_the_draft_and_the_list`:

```python
def test_the_list_says_whether_a_post_was_ever_published(client: TestClient) -> None:
    draft = new_draft(client, "Draft")
    live = ready(client, slug="live")
    client.post(
        f"/posts/{live['postId']}/publish", headers={"If-Match": live["bodyEtag"]}
    )
    once = ready(client, slug="once")
    client.post(
        f"/posts/{once['postId']}/publish", headers={"If-Match": once["bodyEtag"]}
    )
    client.post(f"/posts/{once['postId']}/unpublish")
    found = {
        i["postId"]: (i["published"], i["everPublished"])
        for i in client.get("/posts").json()["items"]
    }
    assert found == {
        draft["postId"]: (False, False),
        live["postId"]: (True, True),
        once["postId"]: (False, True),
    }
```

In `backend/tests/test_posts.py` add after `CountingStore`:

```python
class ListingStore(InMemoryBlobStore):
    def __init__(self) -> None:
        super().__init__()
        self.listings: list[tuple[str, str]] = []

    def list(self, container: str, prefix: str) -> list[str]:
        self.listings.append((container, prefix))
        return super().list(container, prefix)
```

and after `test_the_list_reads_the_published_index_once_and_no_body`:

```python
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
```

- [x] **Step 2: run red.** `cd backend && poetry run pytest tests/test_post_routes.py tests/test_posts.py -q`. Expected: `test_list_shows_drafts_newest_first` and `test_the_list_says_whether_a_post_was_ever_published` fail (missing key), `test_the_list_lists_the_published_versions_once` fails (empty list).
- [x] **Step 3: code.** In `backend/studio_api/posts.py`: add `ever_published: bool` as the last field of `DraftSummary`; in `list_drafts` add `ever = self._ever_published_ids("posts/")` after `entries = self._index_entries()` and pass `entry is not None or post_id in ever,` as the last `DraftSummary` argument. Replace `_ever_published` with:

```python
    def _ever_published_ids(self, prefix: str) -> set[str]:
        return {
            name.split("/")[1]
            for name in self._store.list(layout.PUBLISHED, prefix)
            if name.endswith("/meta.json")
        }

    def _ever_published(self, post_id: str) -> bool:
        return post_id in self._ever_published_ids(layout.versions_prefix(post_id))
```

Keep the existing two-line comment above the method (it states why `meta.json` is the marker). In `backend/studio_api/routes.py` add `"everPublished": d.ever_published,` after `"versionPublishedAt": d.version_published_at,` in the list.
- [x] **Step 4: green.** `cd backend && poetry run pytest -q && poetry run ruff check . && poetry run ruff format --check . && poetry run pyright`. Expected: all pass.
- [x] **Step 5: mutation check.** Change `entry is not None or post_id in ever` to `entry is not None`: the route test fails for `once`. Change `_ever_published_ids` to be called inside the loop per post: the listing-count test fails. Restore both and re-run.
- [x] **Step 6: commit.** `git add backend && git commit -m "Say in the post list whether a post was ever published"`.

## Task 2: browser tests for the list flows, run red

Replace or add these tests in `frontend/e2e/studio.spec.ts`. Import `type Locator` next to `type Page` on line 1. Add after `stored(...)`:

```ts
const row = (page: Page, title: string) => page.getByRole("row").filter({ hasText: title });

async function boxOf(locator: Locator) {
  const found = await locator.boundingBox();
  if (found === null) throw new Error("the element is not visible");
  return found;
}
```

- [x] **Step 1: replace the first test's header** (lines 58 to 63 of today's `studio.spec.ts`: from `test("creating a post opens its editor and the API holds the title"` through the `toHaveURL` line) by the block below. Lines 64 to 67 stay: the `toHaveValue(title)` assertion, the `id` line, the `stored(...)` assertion and the closing `});`.

```ts
test("New post adds a title row that creates the post and opens it; Escape closes the row", async ({ page, request }) => {
  const title = unique("First post");
  await page.goto("/");
  await page.getByRole("button", { name: "New post" }).click();
  await expect(page.getByLabel("Title", { exact: true })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(page.getByLabel("Title", { exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: "New post" }).click();
  await page.getByLabel("Title", { exact: true }).fill(title);
  await page.getByLabel("Title", { exact: true }).press("Enter");
  await expect(page).toHaveURL(/\/posts\/[A-Za-z0-9_-]+$/);
```

- [x] **Step 2:** in `the studio is dark and its page elements are restyled` change the heading line to `await expect(page.getByRole("heading", { name: "Posts", level: 1 })).toHaveCSS("font-size", "30px");`.
- [x] **Step 3: replace** the test `Delete asks in a dialog: once for a draft or a post that is live, twice for a post published earlier`: rename it `Delete asks one question: the draft question for a draft, the post question for a live post and for one published earlier`, and replace its last block (the `onceTitle` part) by:

```ts
  await page.getByRole("button", { name: `Delete ${onceTitle}` }).click();
  await expect(page.getByRole("dialog", { name: "Delete this post?" })).toBeVisible();
  await expect(page.getByRole("dialog", { name: "Delete this draft?" })).toHaveCount(0);
  await page.getByRole("button", { name: "Delete post" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.getByRole("link", { name: onceTitle })).toHaveCount(0);
  expect((await request.get(`${API_ORIGIN}/posts/${once.postId}`)).status()).toBe(404);
```

- [x] **Step 4: replace** `the list shows draft and published pills and the white primary button` by these five tests (all inside the same file, after the Delete test):

```ts
test("the list shows each post's status as a badge and a readable edit time, and filters by status and title", async ({ page, request }) => {
  const draft = unique("Status draft");
  const live = unique("Status live");
  const off = unique("Status off");
  await createPost(request, { title: draft });
  await createPost(request, { title: live, slug: slugFor("live"), summary: "Sum", body: "Hello.", publish: true });
  const gone = await createPost(request, { title: off, slug: slugFor("off"), summary: "Sum", body: "Hello.", publish: true });
  await must(await request.post(`${API_ORIGIN}/posts/${gone.postId}/unpublish`, { headers: HEADERS }));
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Posts", level: 1 })).toBeVisible();
  await expect(page.getByRole("button", { name: "New post" })).toHaveCSS("background-color", "rgb(255, 255, 255)");

  const liveRow = row(page, live);
  await expect(liveRow.getByText("Published", { exact: true })).toBeVisible();
  await expect(liveRow.getByText("version 1")).toBeVisible();
  await expect(liveRow.locator(".bg-ok")).toHaveCSS("background-color", "rgb(95, 227, 161)");
  await expect(liveRow.locator("time")).toHaveText(/^Today, \d\d:\d\d$/);
  await expect(liveRow.locator("time")).toHaveAttribute("datetime", /^\d{4}-\d\d-\d\dT/);
  await expect(row(page, draft).getByText("Draft", { exact: true })).toBeVisible();
  await expect(row(page, draft).locator(".bg-ok")).toHaveCount(0);
  await expect(row(page, off).getByText("Draft", { exact: true })).toBeVisible();

  await page.getByRole("button", { name: /^Published \d+$/ }).click();
  await expect(row(page, live)).toHaveCount(1);
  await expect(row(page, draft)).toHaveCount(0);
  await expect(row(page, off)).toHaveCount(0);
  await page.getByRole("button", { name: /^Drafts \d+$/ }).click();
  await expect(row(page, draft)).toHaveCount(1);
  await expect(row(page, off)).toHaveCount(1);
  await expect(row(page, live)).toHaveCount(0);
  await page.getByRole("button", { name: /^All \d+$/ }).click();
  await page.getByLabel("Filter by title").fill(live.toUpperCase());
  await expect(row(page, live)).toHaveCount(1);
  await expect(row(page, draft)).toHaveCount(0);
  await page.getByLabel("Filter by title").fill("zzz no such post");
  await expect(page.getByText('No post matches "zzz no such post".')).toBeVisible();
});

test("a click on a row opens the post", async ({ page, request }) => {
  const title = unique("Row click");
  const { postId } = await createPost(request, { title });
  await page.goto("/");
  await row(page, title).locator("time").click();
  await expect(page).toHaveURL(new RegExp(`/posts/${postId}$`));
});

test("on a wide screen the title, status, date and actions sit apart, with room between the buttons", async ({ page, request }) => {
  const title = unique("Measured wide");
  await createPost(request, { title, slug: slugFor("wide"), summary: "Sum", body: "Hello.", publish: true });
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/");
  const r = row(page, title);
  const link = await boxOf(r.getByRole("link", { name: title }));
  const status = await boxOf(r.getByText("Published", { exact: true }));
  const version = await boxOf(r.getByText("version 1"));
  const edited = await boxOf(r.locator("time"));
  const unpublish = await boxOf(r.getByRole("button", { name: `Unpublish ${title}` }));
  const remove = await boxOf(r.getByRole("button", { name: `Delete ${title}` }));
  const right = (box: { x: number; width: number }) => box.x + box.width;
  expect(right(link)).toBeLessThanOrEqual(status.x);
  expect(version.y).toBeLessThan(status.y + status.height);
  expect(right(version)).toBeLessThanOrEqual(edited.x);
  expect(right(edited)).toBeLessThanOrEqual(unpublish.x);
  expect(remove.x - right(unpublish)).toBeGreaterThanOrEqual(8);
  expect(right(remove)).toBeLessThanOrEqual(1280);
});

test("on a phone each post stacks, nothing scrolls sideways and both buttons stay reachable", async ({ page, request }) => {
  const title = unique("Measured phone");
  await createPost(request, { title, slug: slugFor("phone"), summary: "Sum", body: "Hello.", publish: true });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  const r = row(page, title);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(0);
  const link = await boxOf(r.getByRole("link", { name: title }));
  const status = await boxOf(r.getByText("Published", { exact: true }));
  for (const name of [`Unpublish ${title}`, `Delete ${title}`]) {
    const button = await boxOf(r.getByRole("button", { name }));
    expect(button.height).toBeGreaterThanOrEqual(32);
    expect(button.x).toBeGreaterThanOrEqual(0);
    expect(button.x + button.width).toBeLessThanOrEqual(390);
    expect(status.y + status.height).toBeLessThanOrEqual(button.y);
  }
  expect(link.y + link.height).toBeLessThanOrEqual(status.y);
});

test("Unpublish in the list asks first and turns the row into a draft", async ({ page, request }) => {
  const title = unique("Unpublish row");
  const slug = slugFor("unpub");
  const { postId } = await createPost(request, { title, slug, summary: "Sum", body: "Hello.", publish: true });
  const published = async () => ((await (await request.get(`${API_ORIGIN}/posts/${postId}`)).json()) as { published: boolean }).published;
  await page.goto("/");
  await row(page, title).getByRole("button", { name: `Unpublish ${title}` }).click();
  await expect(page.getByRole("dialog", { name: "Unpublish this post?" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  expect(await published()).toBe(true);
  await row(page, title).getByRole("button", { name: `Unpublish ${title}` }).click();
  await page.getByRole("button", { name: "Unpublish", exact: true }).click();
  await expect(row(page, title).getByText("Draft", { exact: true })).toBeVisible();
  await expect(row(page, title).getByRole("button", { name: `Unpublish ${title}` })).toHaveCount(0);
  await expect(page.getByText(`Unpublished. /blog/${slug} can stay on the live site for a few seconds.`)).toBeVisible();
  await expect.poll(published).toBe(false);
});
```

- [x] **Step 5: run red, in a clean checkout of the commit.** Commit the backend and the e2e tests only (`git add backend frontend/e2e && git commit -m "Browser tests for the All posts page"`), then `cd frontend && npm ci && npm run e2e:install && npm run e2e`. Expected: the build succeeds (no frontend type changed yet) and 8 tests fail (New post, dark, Delete one question, status badge, row click, wide, phone, Unpublish) and 19 pass. Paste the count into the PR description.

## Task 3: `lib/posts-view.ts` and the list item type

- [x] **Step 1: write the failing test** `frontend/lib/posts-view.test.ts`:

```ts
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
```

- [x] **Step 2: run red.** `cd frontend && npx vitest run lib/posts-view.test.ts`. Expected: fails, module not found.
- [x] **Step 3: types and code.** In `frontend/lib/studio-api.ts` add `everPublished: boolean;` as the last field of `ListItem` (after `versionPublishedAt: string | null;`). Create `frontend/lib/posts-view.ts`:

```ts
import type { ListItem } from "./studio-api";

export type StatusFilter = "all" | "drafts" | "published";

export function countPosts(items: ListItem[]): Record<StatusFilter, number> {
  const published = items.filter((post) => post.published).length;
  return { all: items.length, drafts: items.length - published, published };
}

export function visiblePosts(items: ListItem[], filter: StatusFilter, text: string): ListItem[] {
  const needle = text.trim().toLowerCase();
  return items.filter((post) => {
    if (filter === "drafts" && post.published) return false;
    if (filter === "published" && !post.published) return false;
    return (post.title || "(untitled)").toLowerCase().includes(needle);
  });
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

type Parts = { year: number; month: number; day: number; hour: string; minute: string };

function partsOf(date: Date, timeZone: string | undefined): Parts {
  const found = new Intl.DateTimeFormat("en-GB", {
    timeZone,
    year: "numeric",
    month: "numeric",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(date);
  const pick = (type: string) => found.find((part) => part.type === type)?.value ?? "";
  return {
    year: Number(pick("year")),
    month: Number(pick("month")),
    day: Number(pick("day")),
    hour: pick("hour"),
    minute: pick("minute"),
  };
}

const dayNumber = (parts: Parts) => Math.floor(Date.UTC(parts.year, parts.month - 1, parts.day) / 86_400_000);

const dateLabel = (parts: Parts) => `${parts.day} ${MONTHS[parts.month - 1]} ${parts.year}`;

export function editedLabel(iso: string, now: Date, timeZone?: string): string {
  const then = partsOf(new Date(iso), timeZone);
  const age = dayNumber(partsOf(now, timeZone)) - dayNumber(then);
  const time = `${then.hour}:${then.minute}`;
  if (age === 0) return `Today, ${time}`;
  if (age === 1) return `Yesterday, ${time}`;
  return dateLabel(then);
}

export function editedTitle(iso: string, timeZone?: string): string {
  const then = partsOf(new Date(iso), timeZone);
  return `${dateLabel(then)}, ${then.hour}:${then.minute}`;
}
```

- [x] **Step 4: green.** `npx vitest run lib/posts-view.test.ts`. Expected: 7 tests pass.
- [x] **Step 5: mutation check.** Replace `dayNumber(partsOf(now, timeZone)) - dayNumber(then)` by a difference of raw `Date` values divided by 86 400 000: the clock-change test fails. Make `visiblePosts` skip `.toLowerCase()` on the title: the case test fails. Restore.
- [x] **Step 6: commit.** `git add frontend/lib && git commit -m "List view helpers: counts, filter and edit time"`.

## Task 4: `PostsFilter`

- [x] **Step 1: failing test** `frontend/components/PostsFilter.test.tsx`:

```tsx
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";

import { PostsFilter } from "./PostsFilter";

afterEach(cleanup);

const counts = { all: 5, drafts: 3, published: 2 };

test("shows the three filters with their counts and marks the active one", () => {
  render(<PostsFilter filter="drafts" counts={counts} text="" onFilter={vi.fn()} onText={vi.fn()} />);
  expect(screen.getByRole("button", { name: "All 5" }).getAttribute("aria-pressed")).toBe("false");
  expect(screen.getByRole("button", { name: "Drafts 3" }).getAttribute("aria-pressed")).toBe("true");
  expect(screen.getByRole("button", { name: "Published 2" }).getAttribute("aria-pressed")).toBe("false");
});

test("a click on a filter reports it and typing in the field reports the text", () => {
  const onFilter = vi.fn();
  const onText = vi.fn();
  render(<PostsFilter filter="all" counts={counts} text="" onFilter={onFilter} onText={onText} />);
  fireEvent.click(screen.getByRole("button", { name: "Published 2" }));
  expect(onFilter).toHaveBeenCalledWith("published");
  fireEvent.change(screen.getByLabelText("Filter by title"), { target: { value: "maths" } });
  expect(onText).toHaveBeenCalledWith("maths");
});
```

- [x] **Step 2: run red** (`npx vitest run components/PostsFilter.test.tsx`; module not found).
- [x] **Step 3: code** `frontend/components/PostsFilter.tsx`:

```tsx
import type { StatusFilter } from "../lib/posts-view";
import { Button } from "./Button";

const FILTERS: Array<{ id: StatusFilter; label: string }> = [
  { id: "all", label: "All" },
  { id: "drafts", label: "Drafts" },
  { id: "published", label: "Published" },
];

type Props = {
  filter: StatusFilter;
  counts: Record<StatusFilter, number>;
  text: string;
  onFilter: (filter: StatusFilter) => void;
  onText: (text: string) => void;
};

export function PostsFilter({ filter, counts, text, onFilter, onText }: Props) {
  return (
    <div className="my-4 flex flex-wrap items-center gap-3">
      <div role="group" aria-label="Show" className="flex gap-2">
        {FILTERS.map(({ id, label }) => (
          <Button key={id} className="m-0" aria-pressed={filter === id} onClick={() => onFilter(id)}>
            {label} {counts[id]}
          </Button>
        ))}
      </div>
      <input
        aria-label="Filter by title"
        placeholder="Filter by title"
        value={text}
        onChange={(event) => onText(event.target.value)}
        className="max-w-xs"
      />
    </div>
  );
}
```

- [x] **Step 4: green** (2 tests). **Step 5: mutation:** drop `aria-pressed`: first test fails; restore. **Step 6: commit** `git add frontend/components/PostsFilter* && git commit -m "Posts filter: status buttons with counts and a title field"`.

## Task 5: `PostsTable`

- [x] **Step 1: failing test** `frontend/components/PostsTable.test.tsx`:

```tsx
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
```

- [x] **Step 2: run red** (`npx vitest run components/PostsTable.test.tsx`; module not found).
- [x] **Step 3: code** `frontend/components/PostsTable.tsx`:

```tsx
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
```

- [x] **Step 4: green** (6 tests). **Step 5: mutation:** remove the `closest("a, button, input")` guard: the fourth test fails; drop `disabled={busy}` on Delete: the third fails; drop `|| creating.busy` from Create post: the busy test of Task 6 (run later) fails; restore. (The width fix is pinned by the browser test of Task 2: with `w-40` on Status, "version 1" wraps under the badge at 1280px and the wide-screen test fails; the plan's `w-48 whitespace-nowrap` keeps them on one line.) **Step 6: commit** `git add frontend/components/PostsTable* && git commit -m "Posts table: rows, status, edit time, actions and the new-post row"`.

## Task 6: the Posts page

- [x] **Step 1: failing test.** Replace `frontend/components/Posts.test.tsx` with:

```tsx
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
```

- [x] **Step 2: run red.** `npx vitest run components/Posts.test.tsx`. Expected: 12 of 19 fail (the old page has no table, filter, New post or Unpublish).
- [x] **Step 3: code.** Replace `frontend/components/Posts.tsx` with:

```tsx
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
```

- [x] **Step 4: remove `postStatus`.** In `frontend/lib/live-status.ts` delete the `ListItem` import and `postStatus` (the file keeps `publishedNotice` and `unpublishedNotice`). In `frontend/lib/live-status.test.ts` delete the two `postStatus` tests and drop it from the import, leaving `import { publishedNotice, unpublishedNotice } from "./live-status";`. (The page no longer uses it; its two tests only covered the old list, so they go with it.)
- [x] **Step 4b: one page heading.** `frontend/app/page.tsx` renders `<h1>Blog Studio</h1>` above `<Posts />`, which would leave two `h1`s. Make it:

```tsx
import { Posts } from "../components/Posts";

export default function Home() {
  return (
    <main>
      <Posts />
    </main>
  );
}
```

and replace `frontend/app/page.test.tsx` with:

```tsx
import { render, screen } from "@testing-library/react";
import { expect, test, vi } from "vitest";

import Home from "./page";

vi.mock("../components/Posts", () => ({ Posts: () => <p>posts</p> }));

test("home page shows the post list", () => {
  render(<Home />);
  expect(screen.getByText("posts")).toBeDefined();
});
```

The browser test of Task 2 (heading "Posts", level 1) pins the single heading in the real page.

- [x] **Step 4c: dead CSS.** The old list was the last user of `.posts`, `.posts li` and `.muted`. In `frontend/app/globals.css` (inside `@layer components`) replace these three lines:

```css
  .posts { list-style: none; padding: 0; }
  .posts li { margin: 0.5rem 0; }
  .muted, .status { color: var(--color-muted); }
```

by the one line below (`.status` stays: `PostEditor.tsx` uses it), then confirm nothing else uses the removed classes: `grep -rnE 'className="([^"]* )?(muted|posts)[ "]' frontend/components frontend/app` prints nothing (on `main` it finds the three lines of the old `Posts.tsx`; the pattern matches the class as a whole word, so the utility `text-muted` does not count).

```css
  .status { color: var(--color-muted); }
```

- [x] **Step 5: green.** `npx vitest run components/Posts.test.tsx` (19 tests), then `npm test` (full unit run: 369 tests at the prototype), `npm run lint`.
- [x] **Step 6: mutation checks.** (a) In `startDelete` use `post.published` only: the "published once" test fails. (b) Delete `change(post.postId, { everPublished: true })` in the 409 branch: the 409 test fails at its second question. (c) Remove `setNotice(null)` from `begin`: the strip test fails. (d) In `confirmDelete` treat a 404 like any error: the 404 test fails. (e) Drop `|| saving` from the guard in `create`: the busy test fails (two `createPost` calls). Restore each.
- [x] **Step 7: commit.** `git add frontend/components frontend/lib frontend/app && git commit -m "Posts page: table, filter, new-post row and the delete and unpublish questions"` (`frontend/app` carries `page.tsx`, `page.test.tsx` and `globals.css`).

## Task 7: green end to end, docs, comment cleanup

- [x] **Step 1: full frontend gate.** `cd frontend && npm run lint && npm run build && npx tsc --noEmit && npm test`. Expected: all pass (no type error: every `ListItem` literal in tests carries `everPublished`).
- [x] **Step 2: browser tests green.** `npm run e2e`. Expected: 27 passed (19 existing, the 8 from Task 2 now green).
- [x] **Step 3: mutation checks on the browser tests.** (a) Remove `max-[759px]:grid` from the data row in `PostsTable.tsx`: the phone test fails. (b) Remove `m-0` from the two row buttons: the wide test fails on the 8px gap. Restore, re-run `npm run e2e`.
- [x] **Step 4: docs.** In `AGENTS.md` edit the Gotchas bullet that starts "Studio routes": replace "`publishedAt` (first publish) and `versionPublishedAt` (when the current version went live), all from `index.json` read once per call" by "`publishedAt` (first publish), `versionPublishedAt` (when the current version went live) and `everPublished` (a `meta.json` exists for it in the published container; one listing per list call), all from `index.json` read once per call (`everPublished` also from the listing)". In the bullet that starts "Shared studio components" replace the last sentence ("The posts list asks before a delete in `Dialog`s: ... opens the post dialog.") by: "The posts list (`Posts`, `PostsTable`, `PostsFilter`, helpers in `lib/posts-view.ts`) asks before Delete and Unpublish in `Dialog`s: a post that is published now or was ever published (`everPublished`) gets the post dialog once and is deleted with `confirm=published`; any other post gets the draft dialog, and the API's confirmation answer (`isConfirmationRequired`) opens the post dialog and marks the row." Edit `docs/specs/2026-12-06-all-posts-page.md` and this plan headers to `Status: done (PR #n)` in the same commit once the PR number is known (a follow-up commit on the PR). Then `git add AGENTS.md docs && git commit -m "Docs: list item field and the posts list dialogs"`.
- [x] **Step 5: comment cleanup, separate commit.** The edited files carry these comments that only restate the code; delete exactly them (every other comment in these files states a reason the code cannot show and stays):
  - `backend/studio_api/posts.py`: the four section dividers `# drafts ----…`, `# revisions ----…`, `# publish ----…`, `# helpers ----…`. The two-line `meta.json` comment stays; it now sits above `_ever_published_ids`.
  - `backend/tests/test_posts.py`: the trailing comments `# no tags set` (on `pid = ready(svc)`), `# no slug` (on `svc.create("Hi")`), `# nothing happened` (on the `published_version == 1` assertion) and `# still listed` (on the `list_drafts()` assertion).
  - `backend/tests/test_post_routes.py`: the trailing comment `# was published once` on the delete 409 assertion.
  - `backend/studio_api/routes.py`, `frontend/lib/studio-api.ts`, `frontend/lib/live-status.ts` and its test, `frontend/app/page.tsx` and its test, `frontend/app/globals.css`, `frontend/e2e/studio.spec.ts`: none (each remaining comment gives a constraint or a reason).
  - `Posts.tsx`, `PostsTable.tsx`, `PostsFilter.tsx`, `lib/posts-view.ts` and their tests are written without comments.

  Run `scripts/rules/run.sh` and read the `comment-count` table: no file may grow. `git add backend && git commit -m "Cut comments that restate the code"`.
- [ ] **Step 6: CI gate.** `./scripts/ci-local.sh`. Expected: all checks pass.
- [ ] **Step 7: audit and draft PR.** Run `auditing-branch-changes`, put its result in the hand-over, `gh pr create --draft`, wait for the draft's own CI, then `gh pr ready`, watch CI, security and the review verdict.

## Owner gates

- Automated, after the PR is ready: `cd frontend && npm run e2e` runs the eight changed or new list tests against the real studio API on Azurite; CI's `frontend-e2e` does the same.
- Local run (only on the owner's yes for that run; dev containers, `DEPLOYMENT.md` "Complete local run"): open the studio at `127.0.0.1:3000`, check: (1) the page reads "Posts" with counts; (2) "New post", type a title, Enter opens the new post, Escape closes the row; (3) Published, Drafts and the title field narrow the rows; (4) Unpublish on a published row asks, the row turns Draft and a green strip says `/blog/<slug>` stays up for a few seconds; (5) Delete on that draft asks the post question (it was published once), Keep it does nothing; (6) shrink the window under 760px: rows stack, no sideways scroll.
- After deploy (the owner's yes for that deploy): open `/`, same checks (1) to (4) on a post you can lose.

## Self-review

- Spec coverage: heading and New post row (Tasks 5, 6, e2e 2), filter (4, 6), table, time, status (3, 5), row click (5, 6, e2e), Delete one question and the 409 and 404 rules (6, e2e), Unpublish (6, e2e), empty states (6), failed load (6), phone (5, e2e), one browser test per flow (Task 2), API field (1).
- Names: `everPublished` (API, `ListItem`, tests), `StatusFilter`, `NewPost`, `Ask` are used with the same spelling in every task.
- Not covered on purpose: restore of a deleted post (spec non-goal), sorting (the API order stands).
- Review focus (inputs the spec implies and a tester would try): a post with no title and no slug (row shows "(untitled)" and "No slug yet", filter finds it by "untitled"); a delete that gets no answer (error strip, row stays); a post published elsewhere after the list loaded (409 fallback); a post unpublished in the list then deleted (post question, via `everPublished` set by the unpublish); a title filter with spaces and capitals.
