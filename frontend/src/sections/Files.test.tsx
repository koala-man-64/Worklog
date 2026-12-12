import { expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { anAttachment } from "../fixtures";
import { Files } from "./Files";
function wrapper({ children }: { children: React.ReactNode }) {
  return (
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      {children}
    </QueryClientProvider>
  );
}
it("shows the saved upload time in local time", () => {
  const createdAt = "2026-11-02T01:23:45+00:00";
  const file = anAttachment({ id: "f1", name: "report.txt", createdAt });
  render(<Files ownerType="item" ownerId="i1" files={[file]} />, { wrapper });

  const time = screen.getByRole("time");
  expect(time).toHaveAttribute("datetime", createdAt);
  expect(time).toHaveTextContent(new Date(createdAt).toLocaleString());
});

it("offers only an attached copy where local paths are not kept", () => {
  // Paths belong to work items alone; roadmaps, steps and proposals keep copies.
  render(<Files ownerType="roadmap" ownerId="r1" files={[]} />, { wrapper });
  expect(screen.getByLabelText("Attach a file")).toBeInTheDocument();
  expect(
    screen.queryByRole("group", { name: "How to add a file" }),
  ).not.toBeInTheDocument();
  expect(
    screen.queryByRole("textbox", { name: "Local path" }),
  ).not.toBeInTheDocument();
});
