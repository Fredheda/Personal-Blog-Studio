# Architecture notes

Contracts and detail that `AGENTS.md` and `frontend/AGENTS.md` link to. The code is the source of truth; this file records what the code cannot show.

## Backend

`backend/` holds one Poetry project and two images.

- `Dockerfile.blogapi` copies `blog_core` and `blog_api` only. The read-API process never imports studio code or agent/LLM libraries; `backend/tests/test_apps.py` and `backend/tests/test_dockerfiles.py` pin both.
- `blog_core` holds ids (`ids.py`), blob paths (`layout.py`), stored-document models (`models.py`) and the `BlobStore` interface (`store.py`).
- `AzureBlobStore` is the production store (managed identity). `tests/fake_blob_store.py` is the store of the unit tests and the browser tests.
- The fake's default clock is earlier than any service clock: a test that needs blob times to count passes the service's clock.
- The store lists last-modified times (`modified_times`), which is how a body save counts as an edit without rewriting `draft.json`.
- Every blob path comes from `layout.py`.
- Change the store or the fake only together with `tests/test_store_contract.py`. CI's `storage-contract` job also runs it against Azurite; by hand, see `DEPLOYMENT.md`, "Storage tests against Azurite".
- `blog_core/layout.py` reads `BLOG_DRAFTS_CONTAINER` and `BLOG_PUBLISHED_CONTAINER`. Unset means the production names; equal or malformed names refuse to load. `tests/test_infra_bicep.py` pins that the Bicep values equal the defaults.
- Apps are built through `blog_core.app_factory.create_base_app`. Interactive docs and OpenAPI are off unless an app passes its own `openapi_url`.
- `create_base_app` caps every request body at 1 MiB (413 problem+json, also for a chunked body: reading stops past the cap and the app's own answer, a framework 400 included, is replaced by the 413).
- It answers unknown paths and wrong methods with problem+json (`backend/tests/test_base_app.py`).
- `GET /healthz` (both apps) is the path Easy Auth and token validation exclude. Keep it free of data.

### Studio API

- Markdown parsing (`markdown-it-py`, `mdit-py-plugins`) is in Poetry group `studio`, installed by `Dockerfile.studio` only.
- `studio_api.markdown.validate_body` is the publish-time check: no raw HTML; only `https:`, `#anchor` and relative links.
- Maths is checked too (`studio_api/maths.py`, not KaTeX): no `$$$` fence, no unescaped `$` inside a formula (`\text{}` and `\$` are fine), balanced braces, matching `\begin`/`\end`, paired `\left`/`\right`. Each problem has its line and says "one formula per maths block".
- `studio_api.posts.PostService` holds no state. Publish writes the snapshot first and `index.json` last.
- Routes (`studio_api/routes.py`) are a thin layer over `PostService`.
- Every non-GET needs header `X-Blog-Studio: 1`, and a listed `Origin` when `BLOG_STUDIO_ORIGINS` is set. Body, meta, restore and publish need `If-Match`.
- Errors are problem+json (`blog_core.problem`).
- Draft responses and list items carry `published`, `version`, `publishedAt` (first publish), `versionPublishedAt` (when the current version went live) and `everPublished` (a `meta.json` exists for it in the published container; one listing per list call).
- These come from `index.json`, read once per call. Drafts also carry `slugLocked`.
- `updatedAt` is the later of the details save and the body save.
- `GET /posts/{id}/check` answers what publish would refuse on for the saved post. It is read-only; publish and check share `PostService._blockers`.
- `DELETE /posts/{id}` takes any post down and removes every blob, `draft.json` last, so a failed delete is finished by pressing Delete again. Publish undoes its own writes when `draft.md` is gone after its index write.
- A post that was ever published needs `?confirm=published`; otherwise the answer is 409 with problem `type` `urn:blog-studio:confirmation-required`.
- Deleted blobs stay recoverable for 7 days (account soft delete). `DEPLOYMENT.md` has the restore steps.

### Read API

- `blog_api` serves `/v1` from `blog-published` only.
- The platform validates the token and injects `X-MS-CLIENT-PRINCIPAL`. `blog_api/principal.py` checks the `Blog.Read` role from it: 401 without a principal, 403 without the role. Platform authentication must stay enabled.
- Media links are 10-minute read-only user-delegation SAS (`blog_api/media.py`).
- `openapi/v1.json` is the `v1` contract with examples. It must match the generated schema (`tests/test_openapi_contract.py`).
- A contract change needs a `docs/api-changelog.md` entry and the new `info.version`.

## Frontend

### Proxy

- The browser reaches the studio API only through the web app's route handler `/api/studio/...` (`frontend/lib/proxy.ts`).
- The proxy waits 60 s, because the studio API scales to zero and starts in about 30 s. A timeout answers with a 504 "waking up" problem.
- It logs one line per upstream answer: status, content-type, length, `server`, `www-authenticate`. It never logs tokens, cookies or bodies.
- Read the logs with `az containerapp logs show -g rg-chatbot -n ca-blogstudio-web --type console`.
- A 403 with no proxy line was answered before the proxy (the web app's own Easy Auth or ingress).
- The bearer token comes from the web app's managed identity. It is absent when `STUDIO_API_AUDIENCE` is unset, the local-run case.

### Editor

- The studio editor is Milkdown Crepe (`frontend/components/CrepeEditor.tsx`), client-only through `next/dynamic`.
- Markdown stays the source of truth. `frontend/tests/fixtures/crepe-output/` plus `backend/tests/test_editor_fixtures.py` keep what Crepe writes valid for `validate_body`; `lib/normalise.ts` turns an HTML line break into what the validator accepts.
- Maths is MathML only (`katexOptions.output: "mathml"`).
- Crepe's `theme/common/style.css` and `latex.css` import KaTeX's stylesheet and with it its fonts. `CrepeEditor.tsx` imports the theme parts one by one and `app/globals.css` carries the maths popup rules.
- The studio sends `Content-Security-Policy: img-src 'self' data: blob:; media-src 'self'`.
- `npm run build` fails on any font file under `.next/static` (`scripts/check-no-fonts.mjs`).
- Only the body autosaves (`lib/autosave.ts`): one save loop; it stops on a 412; after any other failure it waits for the next edit or Save and never retries on a timer.
- Details save through the one Save button (`saveAll()` in `PostEditor`). Publish stays disabled while anything is unsaved.

### Post page

- The post page is a lane and a column (`PostEditor`).
- The steps lane (`StepsLane`, views from `lib/steps.ts`) is sticky beside the page. The save state, Preview (a toggle), Save and Publish sit in the sticky top bar: `TopBar` renders a slot (`TopBarSlot`) and `PostEditor` portals `TopBarActions` into it.
- `lib/use-check.ts` asks `GET /posts/{id}/check` when the post has loaded and after every successful save or reload. Answers with other ETags are dropped.
- Publish needs a saved post and a check without problems (`publishGate`). A failed check does not block it, and a conflict switches Save and Publish off.
- A publish the server refuses lists its problems under Check with the amber strip.
- Below 760px the lane is hidden. `StepChips` show the steps: the Check chip opens the problems and the Publish chip opens the Publish step with Unpublish, each in a `Sheet`. Preview and Save form a fixed bottom bar.
- A problem with a line is a button (lane and sheet). `CrepeEditor`'s `jumpToLine(line, markdown)` moves the caret to the editor block that holds the line of the saved text (`lib/line-map.ts`).
- `lib/line-map.ts` maps one block per top-level Markdown block, skips `definition` nodes and allows one trailing empty paragraph. Any other block count is not trusted, and a strip says the line was not found.
- In code and table blocks the scroll is sure, the caret less so.
- The details are typed in the page (`PostDetails`): the title is the page `h1`, the summary sits under it, the slug and the tags are pills. `slugLocked` makes the slug pill read only. Preview shows them as plain text. They save only through Save.

### Components

- Shared components live in `frontend/components`.
- `Button`: default look from the base rule in `globals.css`; `variant="primary"` is the white one.
- `Pill`: status; Draft is a ring, Published is a dot.
- `MessageStrip`: `conflict`, `warning` (amber) and `error` are `role="alert"`; `success` is `role="status"`. `ProblemList` renders the error strip.
- `Dialog`: a modal question. Esc, the backdrop and the cautious button cancel. Focus starts on the cautious button and returns to where it was. `Sheet` is the bottom-sheet version; both share `useModal`.
- The posts list (`Posts`, `PostsTable`, `PostsFilter`, helpers in `lib/posts-view.ts`) asks before Delete and Unpublish in `Dialog`s.
- A post that is published now or was ever published (`everPublished`) gets the post dialog once and is deleted with `confirm=published`. Any other post gets the draft dialog. The API's confirmation answer (`isConfirmationRequired`) opens the post dialog and marks the row.

### Styling

- Styling is Tailwind CSS v4 (`postcss.config.mjs`, `@import "tailwindcss"` in `app/globals.css`).
- The studio tokens (spec section 7.1 of the studio design) are `--color-*` in the `@theme static` block of `globals.css`. Keep every text pair at a contrast of at least 4.5; no test checks it.
- Preflight is on: an element needs a base rule or a class to look like anything. The page `h1`, `p` and links have base rules in `globals.css`.
- The Preview is `.post-body`, the class later pages share. It is highlighted by rehype-highlight with the public blog's options (`common` languages plus MATLAB, `plainText` for `math`, `text`, `txt`).
- The Preview's type rules (headings, paragraph line height, links, inline code) are one unlayered rule shared with the editor (`.crepe-host .milkdown .ProseMirror`), so the two cannot drift.
- The editor is Crepe's dark theme with its variables mapped to the tokens (`.crepe-host .milkdown`; `outline` is `muted`).
- Code blocks sit on `deep` through an unlayered three-selector rule, because Crepe's own rule is more specific than a CodeMirror theme. A CodeMirror theme built on the same variables is in `lib/code-theme.ts`.
- `globals.css` may not contain `url(`: the theme loads nothing by URL.

### Browser tests

- Browser tests (`frontend/e2e/*.spec.ts`, Playwright) run the production build against the real studio API (`backend/e2e_support/studio_app.py`, copied by no Dockerfile). Two things are faked: the blob store (`tests/fake_blob_store.py`, in the API process, empty at each start) and the managed-identity token endpoint (`frontend/e2e/msi.ts`).
- `AzureBlobStore` is not covered here: the `storage-contract` CI job runs it against Azurite.
- Easy Auth, Entra tokens and cold starts are not covered. 500, 504 and slow answers stay unit tests of the proxy.
