// @vitest-environment node
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { expect, test } from "vitest";

import nextConfig from "../next.config";

const ROOT = fileURLToPath(new URL("..", import.meta.url));

test("every route carries the security headers, a CSP that stops remote images and media, and no x-powered-by", async () => {
  expect(nextConfig.poweredByHeader).toBe(false);
  const rules = await nextConfig.headers!();
  const everyRoute = rules.find((rule) => rule.source === "/:path*");
  expect(everyRoute).toBeDefined();
  const headers = Object.fromEntries(
    everyRoute!.headers.map((header) => [header.key, header.value]),
  );
  expect(headers).toMatchObject({
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "Referrer-Policy": "no-referrer",
    "Content-Security-Policy": "img-src 'self' data: blob:; media-src 'self'",
  });
});

test("the dev and start scripts bind the loopback address only", () => {
  const { scripts } = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8")) as {
    scripts: Record<string, string>;
  };
  for (const name of ["dev", "start"]) {
    expect(scripts[name], `script ${name}`).toMatch(/\s(?:-H|--hostname)[ =]127\.0\.0\.1(?:\s|$)/);
  }
});

test("lib/token.ts starts with the server-only marker", () => {
  const first = readFileSync(join(ROOT, "lib", "token.ts"), "utf8")
    .split("\n")
    .find((l) => l.trim() !== "");
  expect(first).toBe('import "server-only";');
});
