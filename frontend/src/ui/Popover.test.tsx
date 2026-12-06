import { useRef } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Popover, useFitted } from "./Popover";

afterEach(() => {
  vi.restoreAllMocks();
});

it("opens its panel from the button and closes it on Escape, a click outside, or close", async () => {
  render(
    <div>
      <Popover label="Nesting" button="Nesting">
        {(close) => (
          <button type="button" onClick={close}>
            Done
          </button>
        )}
      </Popover>
      <p>Elsewhere</p>
    </div>,
  );
  const trigger = screen.getByRole("button", { name: "Nesting" });
  expect(trigger).toHaveAttribute("aria-expanded", "false");
  expect(screen.queryByRole("dialog")).toBeNull();

  await userEvent.click(trigger);
  expect(trigger).toHaveAttribute("aria-expanded", "true");
  expect(screen.getByRole("dialog", { name: "Nesting" })).toBeInTheDocument();
  // Escape closes it and puts focus back on the button.
  await userEvent.click(screen.getByRole("button", { name: "Done" }));
  expect(screen.queryByRole("dialog")).toBeNull();
  await userEvent.click(trigger);
  await userEvent.keyboard("{Escape}");
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(trigger).toHaveFocus();
  // A click inside keeps it open; one outside closes it.
  await userEvent.click(trigger);
  await userEvent.click(screen.getByRole("dialog"));
  expect(screen.getByRole("dialog")).toBeInTheDocument();
  await userEvent.click(screen.getByText("Elsewhere"));
  expect(screen.queryByRole("dialog")).toBeNull();
});

function Row({ widths }: { widths: number[] }) {
  const row = useRef<HTMLDivElement>(null);
  const fitted = useFitted(row, widths.length, 40);
  return (
    <div ref={row} data-testid="row">
      {widths.map((width, n) => (
        <span key={n} data-fit="" data-width={width}>
          {n < fitted ? "shown" : "hidden"}
        </span>
      ))}
    </div>
  );
}

it("counts the items that fit on the row, leaving room for the control after them", () => {
  // jsdom has no layout: each item reports its data-width, and the row is 300 px wide.
  vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockImplementation(
    function (this: HTMLElement) {
      return Number(this.dataset.width ?? 0);
    },
  );
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockImplementation(
    function (this: HTMLElement) {
      return this.dataset.testid === "row" ? 300 : 0;
    },
  );
  const { rerender } = render(<Row widths={[100, 100, 100]} />);
  // All three fit exactly, so nothing needs the control.
  expect(screen.getAllByText("shown")).toHaveLength(3);
  // Past the row, the items that fit beside 40 px for the control show: 100 + 100 + 40 <= 300.
  rerender(<Row widths={[100, 100, 100, 50]} />);
  expect(screen.getAllByText("shown")).toHaveLength(2);
  expect(screen.getAllByText("hidden")).toHaveLength(2);
});

it("counts every item as fitting without a layout", () => {
  render(<Row widths={[100, 100, 100, 100]} />);
  expect(screen.getAllByText("shown")).toHaveLength(4);
});
