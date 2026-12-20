# frontend/AGENTS.md

Repo-wide rules: `../AGENTS.md`. Details: `../docs/architecture.md`, "Frontend".

## Proxy and token

- The browser reaches the studio API only through `/api/studio/...` (`lib/proxy.ts`). The studio API's same-origin guard relies on the rules below.
- The proxy allows `/posts` only.
- It forwards no query string, except exactly `confirm=published` on `DELETE /posts/{id}`.
- It forwards the browser's `X-Blog-Studio` and `Origin` unchanged and never adds them.
- It sets no CORS headers and has no OPTIONS handler. Next's automatic OPTIONS only sets `Allow`, so a cross-origin preflight still fails.
- It caps the body at 1 MiB and logs no token, cookie or body.
- `lib/token.ts` is `server-only`: the managed-identity token never reaches the browser bundle. `npm run build` fails when a client component uses it, directly or through other modules; `tests/hardening.test.ts` keeps the marker.
- To prove it, import and use the module in a client component. An unused import is dropped before the check.

## Components and styles

- No component calls an effect hook. ESLint rejects it outside `effects/` (named hooks, one per thing outside React). `../docs/development.md` has the cheat sheet of what to write instead.
- Use the colour tokens (`bg-pane`, `text-muted`, `bg-deep/70`). The theme removes Tailwind's default colours, so `bg-black` and `text-white` produce no rule.
- Preflight is on: an element needs a base rule or a class to look like anything.
- Never import Crepe's `theme/common/style.css` or `latex.css`, or any font. They pull in KaTeX's fonts. Import the theme parts one by one, as `CrepeEditor.tsx` does.
- Fonts are system stacks only: `npm run build` fails on a font file under `.next/static`.
- Only the body autosaves. Details save through the one Save button; Publish stays disabled while anything is unsaved.

## Servers and tests

- `npm run dev` and `npm run start` carry `--hostname 127.0.0.1`, because Next binds `0.0.0.0` by default. `tests/hardening.test.ts` fails when a script loses it. The browser-test servers bind `127.0.0.1` too (`playwright.config.ts`). The Docker images keep `0.0.0.0` on purpose.
- Browser tests live in `e2e/*.spec.ts`. Each UI ticket adds one per flow it ships, and each test seeds its own post.
- Azurite is the locked package `e2e/azurite/`. Never run a bare `npx azurite`.
- `next dev` rewrites the block below when the Next.js version changes it. Commit that change; write own rules above the block.

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->
