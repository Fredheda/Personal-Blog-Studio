import { expect, test, type APIRequestContext, type APIResponse, type Locator, type Page } from "@playwright/test";

import { API_ORIGIN } from "./ports.ts";

// The API behind the web app is the real studio API, so these helpers use its
// real rules: the custom header on every write and the ETag in If-Match.
const HEADERS = { "x-blog-studio": "1" };

type Seed = { title: string; slug?: string; summary?: string; tags?: string[]; body?: string; publish?: boolean };

const unique = (label: string) => `${label} ${Math.random().toString(36).slice(2, 8)}`;

async function must(response: APIResponse): Promise<APIResponse> {
  expect(response.ok(), await response.text()).toBeTruthy();
  return response;
}

async function createPost(request: APIRequestContext, seed: Seed): Promise<{ postId: string }> {
  const created = await (
    await must(await request.post(`${API_ORIGIN}/posts`, { headers: HEADERS, data: { title: seed.title } }))
  ).json();
  const id: string = created.postId;
  if (seed.slug || seed.summary || seed.tags) {
    await must(
      await request.patch(`${API_ORIGIN}/posts/${id}/meta`, {
        headers: { ...HEADERS, "if-match": created.metaEtag },
        data: { slug: seed.slug, summary: seed.summary, tags: seed.tags },
      }),
    );
  }
  if (seed.body !== undefined) {
    const saved = await (
      await must(
        await request.put(`${API_ORIGIN}/posts/${id}/body`, {
          headers: { ...HEADERS, "if-match": created.bodyEtag },
          data: { body: seed.body },
        }),
      )
    ).json();
    if (seed.publish) {
      await must(
        await request.post(`${API_ORIGIN}/posts/${id}/publish`, {
          headers: { ...HEADERS, "if-match": saved.bodyEtag },
        }),
      );
    }
  }
  return { postId: id };
}

async function stored(
  request: APIRequestContext,
  id: string,
): Promise<{ title: string; summary: string; slug: string; tags: string[]; body: string }> {
  return (await must(await request.get(`${API_ORIGIN}/posts/${id}`))).json();
}

const row = (page: Page, title: string) => page.getByRole("row").filter({ hasText: title });

async function boxOf(locator: Locator) {
  const found = await locator.boundingBox();
  if (found === null) throw new Error("the element is not visible");
  return found;
}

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
  await expect(page.getByLabel("Title")).toHaveValue(title);
  const id = new URL(page.url()).pathname.split("/").pop() as string;
  expect((await stored(request, id)).title).toBe(title);
});

test("the title, summary, slug and tags are typed in the page and saved with Save", async ({ page, request }) => {
  const { postId } = await createPost(request, { title: unique("Details") });
  await page.goto(`/posts/${postId}`);
  const title = unique("Typed heading");
  await page.getByLabel("Title").fill(title);
  await page.getByRole("textbox", { name: "Summary" }).fill("A short summary.");
  await page.getByRole("button", { name: "Add a slug" }).click();
  const slugText = `typed-${Math.random().toString(36).slice(2, 8)}`;
  await page.getByLabel("Slug").fill(slugText.toUpperCase());
  await page.getByLabel("Slug").press("Enter");
  await expect(page.getByRole("button", { name: `/${slugText}` })).toBeVisible();
  await page.getByRole("button", { name: "Add a tag" }).click();
  await page.getByLabel("Tags").fill("maths, physics, extra,");
  await page.getByLabel("Tags").press("Backspace");
  await expect(page.getByRole("button", { name: "Remove tag extra" })).toHaveCount(0);
  await page.getByRole("button", { name: "Remove tag maths" }).click();
  await page.getByRole("button", { name: "Add a tag" }).click();
  await page.getByLabel("Tags").fill("chemistry");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByRole("banner").getByText(/^Saved/)).toBeVisible();
  await expect
    .poll(async () => {
      const post = await stored(request, postId);
      return [post.title, post.summary, post.slug, post.tags];
    })
    .toEqual([title, "A short summary.", slugText, ["physics", "chemistry"]]);
  await page.reload();
  await expect(page.getByLabel("Title")).toHaveValue(title);
  await expect(page.getByRole("textbox", { name: "Summary" })).toHaveValue("A short summary.");
  await expect(page.getByRole("button", { name: `/${slugText}` })).toBeVisible();
  await expect(page.getByRole("button", { name: "Remove tag physics" })).toBeVisible();
});

test("on a phone the details and their pills fit the width and wrap", async ({ page, request }) => {
  const { postId } = await createPost(request, {
    title: unique("Phone details"),
    slug: "a-fairly-long-slug-for-a-phone-screen",
    tags: ["first-tag", "second-tag", "third-tag", "fourth-tag"],
    body: "Text.",
  });
  await page.setViewportSize({ width: 390, height: 800 });
  await page.goto(`/posts/${postId}`);
  await expect(page.getByRole("button", { name: "Add a tag" })).toBeVisible();
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(0);
  const tag = await page.getByRole("button", { name: "Add a tag" }).boundingBox();
  expect(tag !== null && tag.x + tag.width <= 390).toBeTruthy();
});

test("typing in the editor autosaves the text through the real ETag flow", async ({ page, request }) => {
  const { postId } = await createPost(request, { title: unique("Typing") });
  await page.goto(`/posts/${postId}`);
  await page.locator(".milkdown .ProseMirror").click();
  await page.keyboard.type("Hello from the browser");
  await expect(page.getByRole("banner").getByText(/^Saved/)).toBeVisible();
  await expect.poll(async () => (await stored(request, postId)).body).toContain("Hello from the browser");
});

test("Delete asks one question: the draft question for a draft, the post question for a live post and for one published earlier", async ({ page, request }) => {
  const draftTitle = unique("Doomed draft");
  const liveTitle = unique("Doomed live");
  const onceTitle = unique("Doomed once");
  const slug = () => `del-${Math.random().toString(36).slice(2, 8)}`;
  const draft = await createPost(request, { title: draftTitle });
  const live = await createPost(request, { title: liveTitle, slug: slug(), summary: "Sum", body: "Hello.", publish: true });
  const once = await createPost(request, { title: onceTitle, slug: slug(), summary: "Sum", body: "Hello.", publish: true });
  await must(await request.post(`${API_ORIGIN}/posts/${once.postId}/unpublish`, { headers: HEADERS }));
  await page.goto("/");

  await page.getByRole("button", { name: `Delete ${draftTitle}` }).click();
  await expect(page.getByRole("dialog", { name: "Delete this draft?" })).toBeVisible();
  const backdrop = page.getByRole("dialog").locator("xpath=..");
  await expect(backdrop).not.toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.getByRole("link", { name: draftTitle })).toHaveCount(1);
  await page.getByRole("button", { name: `Delete ${draftTitle}` }).click();
  await page.getByRole("button", { name: "Delete draft" }).click();
  await expect(page.getByRole("link", { name: draftTitle })).toHaveCount(0);
  expect((await request.get(`${API_ORIGIN}/posts/${draft.postId}`)).status()).toBe(404);

  await page.getByRole("button", { name: `Delete ${liveTitle}` }).click();
  await expect(page.getByRole("dialog", { name: "Delete this post?" })).toBeVisible();
  await page.getByRole("button", { name: "Delete post" }).click();
  await expect(page.getByRole("link", { name: liveTitle })).toHaveCount(0);
  expect((await request.get(`${API_ORIGIN}/posts/${live.postId}`)).status()).toBe(404);

  await page.getByRole("button", { name: `Delete ${onceTitle}` }).click();
  await expect(page.getByRole("dialog", { name: "Delete this post?" })).toBeVisible();
  await expect(page.getByRole("dialog", { name: "Delete this draft?" })).toHaveCount(0);
  await page.getByRole("button", { name: "Delete post" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.getByRole("link", { name: onceTitle })).toHaveCount(0);
  expect((await request.get(`${API_ORIGIN}/posts/${once.postId}`)).status()).toBe(404);
});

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

const RAW_HTML_BODY = "# Title\n\nText.\n\n<div>raw</div>\n";
const slugFor = (label: string) => `${label}-${Math.random().toString(36).slice(2, 8)}`;

test("a post with a problem shows it under Check, keeps Publish off, and publishes once it is fixed", async ({ page, request }) => {
  const { postId } = await createPost(request, {
    title: unique("Fix"),
    slug: slugFor("fix"),
    summary: "A summary.",
    body: RAW_HTML_BODY,
  });
  await page.goto(`/posts/${postId}`);
  const lane = page.getByRole("complementary", { name: "Post steps" });
  await expect(lane.getByText(/to fix before publishing/)).toBeVisible();
  await expect(lane.getByText(/^Line \d+/)).toBeVisible();
  const publish = page.getByRole("banner").getByRole("button", { name: "Publish" });
  await expect(publish).toBeDisabled();
  await expect(publish).toHaveAttribute("title", "Fix the problems under Check first");

  await page.locator(".milkdown .ProseMirror").click();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.type("Plain text now");
  await expect(lane.getByText("No problems found")).toBeVisible();
  await expect(publish).toBeEnabled();
  await publish.click();
  await expect(page.getByRole("status").filter({ hasText: /^Published as version 1/ })).toBeVisible();
  await expect(lane.getByText(/^Published, version 1, on /)).toBeVisible();
});

test("Unpublish asks in a dialog from the Publish step, and unpublishes on the answer", async ({ page, request }) => {
  const { postId } = await createPost(request, {
    title: unique("Live"),
    slug: slugFor("live"),
    summary: "A summary.",
    body: "Hello.",
    publish: true,
  });
  await page.goto(`/posts/${postId}`);
  const lane = page.getByRole("complementary", { name: "Post steps" });
  await lane.getByRole("button", { name: "Unpublish" }).click();
  await expect(page.getByRole("dialog", { name: "Unpublish this post?" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(lane.getByText(/^Published, version 1/)).toBeVisible();
  await lane.getByRole("button", { name: "Unpublish" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Unpublish" }).click();
  await expect(page.getByText(/^Unpublished\./)).toBeVisible();
  await expect(lane.getByText(/^Not published yet/)).toBeVisible();
});

test("a change made elsewhere shows the conflict strip and turns Save and Publish off", async ({ page, request }) => {
  const { postId } = await createPost(request, { title: unique("Clash"), body: "One." });
  await page.goto(`/posts/${postId}`);
  await expect(page.getByRole("banner").getByText(/^Saved/)).toBeVisible();
  const current = await (await must(await request.get(`${API_ORIGIN}/posts/${postId}`))).json();
  await must(
    await request.put(`${API_ORIGIN}/posts/${postId}/body`, {
      headers: { ...HEADERS, "if-match": current.bodyEtag },
      data: { body: "Changed elsewhere." },
    }),
  );
  await page.locator(".milkdown .ProseMirror").click();
  await page.keyboard.type(" more");
  await expect(page.getByRole("alert").filter({ hasText: "This post changed elsewhere" })).toBeVisible();
  await expect(page.getByRole("banner").getByText("Not saved: the post changed elsewhere")).toBeVisible();
  await expect(page.getByRole("button", { name: "Save" })).toBeDisabled();
  await expect(page.getByRole("button", { name: "Publish" })).toBeDisabled();
});

test("on a long post the top bar and the steps stay in view at the end of the page", async ({ page, request }) => {
  const body = Array.from({ length: 120 }, (_, i) => `Paragraph ${i + 1}.`).join("\n\n");
  const { postId } = await createPost(request, { title: unique("Long"), body });
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(`/posts/${postId}`);
  await expect(page.locator(".milkdown .ProseMirror")).toBeVisible();
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  await expect(page.getByText("Paragraph 120.")).toBeInViewport();
  await expect(page.getByRole("banner").getByRole("button", { name: "Publish" })).toBeInViewport();
  await expect(page.getByRole("complementary", { name: "Post steps" }).getByText("1 Write")).toBeInViewport();
});

test("on a phone Preview and Save sit in a bottom bar and the steps are chips", async ({ page, request }) => {
  const { postId } = await createPost(request, { title: unique("Phone"), body: "Text." });
  await page.setViewportSize({ width: 390, height: 800 });
  await page.goto(`/posts/${postId}`);
  const box = await page.getByRole("button", { name: "Save", exact: true }).boundingBox();
  expect(box !== null && box.y > 700).toBeTruthy();
  await expect(page.getByRole("complementary", { name: "Post steps" })).toBeHidden();
  await expect(page.getByRole("group", { name: "Steps summary" })).toBeVisible();
});

const FAR_HTML_BODY = `# Title\n\n${Array.from({ length: 60 }, (_, i) => `Paragraph ${i + 1}.`).join("\n\n")}\n\n<div>raw</div>\n`;

async function caretBlockText(page: Page) {
  return page.evaluate(() => {
    const node = document.getSelection()?.anchorNode;
    const element = node instanceof Element ? node : node?.parentElement;
    return element?.closest("p")?.textContent ?? "";
  });
}

test("a click on a problem in the lane moves the caret to its block, and typing lands there", async ({ page, request }) => {
  const { postId } = await createPost(request, {
    title: unique("Jump"),
    slug: slugFor("jump"),
    summary: "A summary.",
    body: FAR_HTML_BODY,
  });
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(`/posts/${postId}`);
  const lane = page.getByRole("complementary", { name: "Post steps" });
  await lane.getByRole("button", { name: /^Line \d+/ }).click();
  const block = page.locator(".milkdown .ProseMirror p", { hasText: "raw" });
  await expect(block).toBeInViewport();
  expect(await caretBlockText(page)).toContain("raw");
  await page.keyboard.type("Z");
  await expect(block).toContainText("Z");
});

test("on a phone the Check chip opens the problems and a tap on one jumps to its line; the strip stays in view", async ({ page, request }) => {
  const { postId } = await createPost(request, {
    title: unique("Phone jump"),
    slug: slugFor("pj"),
    summary: "A summary.",
    body: FAR_HTML_BODY,
  });
  await page.setViewportSize({ width: 390, height: 800 });
  await page.goto(`/posts/${postId}`);
  const chips = page.getByRole("group", { name: "Steps summary" });
  await expect(chips.getByText(/^1 Saved/)).toBeVisible();
  await expect(chips.getByText(/^3 Not published/)).toBeVisible();
  await chips.getByRole("button", { name: /to fix/ }).click();
  await page.getByRole("dialog", { name: "Check" }).getByRole("button", { name: /^Line \d+/ }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.locator(".milkdown .ProseMirror p", { hasText: "raw" })).toBeInViewport();
  expect(await caretBlockText(page)).toContain("raw");
  await expect(chips).toBeInViewport();
});

test("on a phone the Publish chip opens the Publish step and Unpublish asks first", async ({ page, request }) => {
  const { postId } = await createPost(request, {
    title: unique("Phone live"),
    slug: slugFor("pl"),
    summary: "A summary.",
    body: "Hello.",
    publish: true,
  });
  await page.setViewportSize({ width: 390, height: 800 });
  await page.goto(`/posts/${postId}`);
  await page.getByRole("group", { name: "Steps summary" }).getByRole("button", { name: /^3 Published/ }).click();
  const sheet = page.getByRole("dialog", { name: "Publish" });
  await expect(sheet.getByText(/^Published, version 1/)).toBeVisible();
  await sheet.getByRole("button", { name: "Unpublish" }).click();
  await expect(page.getByRole("dialog", { name: "Unpublish this post?" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Publish", exact: true })).toBeVisible();
});
