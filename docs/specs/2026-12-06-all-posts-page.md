# All posts page: table, filter, new-post row, delete and unpublish dialogs

- **Ticket:** BLOG-41. Parent design: `docs/specs/2026-11-15-studio-design.md`, sections 7.7, 7.8 and 10 (approved 2026-11-15, BLOG-32). The behaviour that matters is restated below, so this spec stands alone.
- **Status:** draft, awaiting specialist approval (plan: `docs/plans/2026-12-06-all-posts-page.md`).

## Intent

The page at `/` is the owner's list of every post. Today it is a form (Title, Create post) above a bulleted list with a raw ISO time and no Unpublish. After this change it is the "Posts" page of the design: a table with status and a readable edit time, a filter, a New post row, and Delete and Unpublish that always ask first.

## Goals

- Heading "Posts" (the page's only `h1`; the "Blog Studio" heading of `app/page.tsx` goes) and a white "New post" button.
- New post adds a first table row with a "Title" input (focused, at most 200 characters). Enter creates the post and opens it; Escape and a "Cancel" button remove the row; "Create post" does the same as Enter and is off while the title is blank. A failed create keeps the row and shows the error strip.
- Filter: "All n", "Drafts n", "Published n" (counts of the whole list, `aria-pressed` on the active one) and a "Filter by title" field that matches while typing, ignoring case and surrounding spaces. A post with no title matches "(untitled)".
- Table columns: Title (a link to the editor, with `/slug` or "No slug yet" under it), Status (grey ring "Draft"; green dot "Published" and "version n"), Last edited, actions. A post that was published and then unpublished is a Draft.
- Last edited reads "Today, 14:05", "Yesterday, 09:12" or "17 Nov 2026", counted in the browser's time zone, with the full date and time as the tooltip and the ISO time in `datetime`. The order is the API's: last edited, newest first.
- A click on a row (not on its link or buttons) opens the post.
- Every row has "Delete"; a published row also has "Unpublish". Both buttons name their post (`Delete <title>`, `Unpublish <title>`) and are off while that row's request runs.
- Delete asks one question. The post question ("Delete this post?", "Delete post", sends `confirm=published`) for a post that is published now or was ever published; the draft question ("Delete this draft?", "Delete draft") for any other post. Texts and buttons as in design 7.7. If the API still answers 409 `urn:blog-studio:confirmation-required` (the post was published elsewhere after the list loaded), the row learns it was published and the post question opens. A 404 counts as done. Any other failure shows the error strip and keeps the row.
- Unpublish asks ("Unpublish this post?", "Keep it published", "Unpublish"), then the row becomes a Draft and the green strip says "Unpublished. /blog/<slug> can stay on the live site for a few seconds." ("The post" without a slug). The strip goes away with the next action.
- Empty studio: "Nothing written yet", "Give the first post a title. The page, the checks and publishing follow from there.", one "New post" button. A status filter with no post: "No published posts yet." or "No drafts yet."; a title filter with no match: `No post matches "<text>".`
- A failed list load shows the error strip and not the empty-studio text.
- Phone (under 760px): each row stacks to title, then status and date, then actions; nothing scrolls sideways; both buttons stay inside the screen and at least 32px high.
- One browser test per flow; each behaviour has a failing test written and run red first.

## Non-goals

- No change to the post page, the steps lane, the top bar or the proxy.
- No sort control, paging or search of the body text.
- No restore of deleted posts (soft delete stays a manual step).
- No new dependency, no workflow change, no new Azure resource, no font or `url()`.

## Approaches considered

1. **The list answers `everPublished`; the page uses it to pick the delete question (chosen).** `GET /posts` items gain one boolean, computed from one extra listing of the published container (not one read per post). The owner sees the right question at once, as design 7.7 and the owner's 2026-11-17 decision ask. The 409 fallback stays for a post published after the list loaded.
2. Keep the API as is and ask the draft question first, then the post question after the 409 (today's behaviour). Rejected: two questions for a post published earlier, which the design calls one.
3. Read each post's versions from the browser. Rejected: one request per post and a proxy allowlist change.

## Constraints

- Existing accessible names stay: "Title", "New post" replaces "Create post" as the entry, "Create post" stays the row's submit button.
- The list is read once per page load by the existing `useRequest` hook; no effect hook in a component (ESLint rule).
- `GET /posts` stays one listing of the drafts container, one read of the published index and, new, one listing of the published container under `posts/`; a test pins the count so the list never grows a per-post read.
- Tailwind class names are literal strings; the phone layout uses `max-[759px]:`; buttons in the table use `m-0` (the base layer gives buttons a margin).
- Files this PR edits follow the comment standard: a separate cleanup commit removes comments that restate the code.
- The studio API change is additive (a new field in list items); the read API contract `openapi/v1.json` is untouched.

## Owner decisions this rests on

Design 7.8 and 7.7 (approved 2026-11-15) and the delete decision of 2026-11-17 (a 404 counts as done; Delete of a post that was ever published uses the post dialog with `confirm=published`). My calls, for the reviewer to check:

- The delete question is chosen from `everPublished`, one list field, not from a second request.
- "Last edited" uses the browser's time zone; the tests pin it with an explicit zone.
- The row of the New post input has the same input as the lane's, but its own "Create post" and "Cancel" buttons so a mouse user is not forced to use Enter.
- A post published and then unpublished counts under Drafts, and keeps the post-delete question.

## Left to the builder

Tailwind classes, the table's markup on a phone (a stacked grid), the empty-state spacing, and how the list refreshes after a delete (the page removes the row; it does not reload).
