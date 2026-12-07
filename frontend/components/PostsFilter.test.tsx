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
