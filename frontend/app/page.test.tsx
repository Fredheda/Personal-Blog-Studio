import { render, screen } from "@testing-library/react";
import { expect, test, vi } from "vitest";

import Home from "./page";

vi.mock("../components/Posts", () => ({ Posts: () => <p>posts</p> }));

test("home page shows the post list", () => {
  render(<Home />);
  expect(screen.getByText("posts")).toBeDefined();
});
