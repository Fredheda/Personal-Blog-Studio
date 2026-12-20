import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";

import { Sheet } from "./Sheet";

afterEach(cleanup);

test("Close, Esc and a click on the backdrop close it; a click on the panel does not", () => {
  const onClose = vi.fn();
  render(
    <Sheet title="Check" onClose={onClose}>
      text
    </Sheet>,
  );
  fireEvent.mouseDown(screen.getByRole("dialog"));
  expect(onClose).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Close" }));
  fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
  fireEvent.mouseDown(screen.getByRole("dialog").parentElement as HTMLElement);
  expect(onClose).toHaveBeenCalledTimes(3);
});
