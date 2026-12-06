import { afterEach, expect, it } from "vitest";
import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import {
  StaleProposals,
  dismissStaleProposals,
  noteWrite,
} from "./staleProposals";

const sent = [
  { id: "p-1", title: "Start 4.2" },
  { id: "p-2", title: "Retitle 4.2" },
];

afterEach(() => act(() => dismissStaleProposals()));

it("names the waiting proposals a step edit sent back, under the step and nowhere else", async () => {
  const page = render(
    <>
      <StaleProposals records={["road", "step-1", "step-2"]} />
      <StaleProposals records={["step-1"]} beside />
    </>,
  );
  act(() =>
    noteWrite({
      id: "step-1",
      title: "4.2 Search",
      roadmapId: "road",
      staleProposals: sent,
    }),
  );
  const [line] = screen.getAllByRole("status");
  expect(screen.getAllByRole("status")).toHaveLength(1);
  expect(line).toHaveTextContent(
    "2 waiting proposals were written against the old version and went back to their agents: Start 4.2, Retitle 4.2.",
  );
  expect(line).not.toHaveTextContent("Saved");
  expect(screen.getByRole("link", { name: "Retitle 4.2" })).toHaveAttribute(
    "href",
    "#review/p-2",
  );
  // With the step's details closed, the page-wide line says it, naming the step.
  page.rerender(<StaleProposals records={["road", "step-1", "step-2"]} />);
  expect(screen.getByRole("status")).toHaveTextContent(
    /^Saved 4\.2 Search\. 2 waiting proposals/,
  );
  await userEvent.click(screen.getByRole("button", { name: "Dismiss" }));
  expect(screen.queryByRole("status")).not.toBeInTheDocument();
});

it("says one proposal in the singular, and the next edit that sends none back clears it", () => {
  render(<StaleProposals records={["road"]} />);
  act(() =>
    noteWrite({ id: "road", title: "Plan", staleProposals: [sent[0]] }),
  );
  expect(screen.getByRole("status")).toHaveTextContent(
    "Saved Plan. 1 waiting proposal was written against the old version and went back to its agent: Start 4.2.",
  );
  // A write that is not a plan edit leaves it; a plan edit that sends none back clears it.
  act(() => noteWrite({ id: "note-1", text: "A note" }));
  expect(screen.getByRole("status")).toBeInTheDocument();
  act(() => noteWrite({ id: "road", title: "Plan", staleProposals: [] }));
  expect(screen.queryByRole("status")).not.toBeInTheDocument();
});

it("says a split's line under its parent step, and nothing for another roadmap's edit", () => {
  render(<StaleProposals records={["step-1"]} beside />);
  act(() =>
    noteWrite({
      parent: { id: "step-1", title: "4.2 Search" },
      children: [],
      roadmapId: "road",
      staleProposals: sent,
    }),
  );
  expect(screen.getByRole("status")).toBeInTheDocument();
  act(() =>
    noteWrite({ id: "elsewhere", title: "Other", staleProposals: sent }),
  );
  expect(screen.queryByRole("status")).not.toBeInTheDocument();
});
