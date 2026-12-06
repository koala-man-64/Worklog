import { expect, it } from "vitest";
import { proposalScope } from "./proposalScope";
import type { CurrentOperation } from "./reviewDiff";

const ROADMAP = { type: "roadmap", id: "r1", title: "UI fixes" };
const step = (id: string, title: string, roadmap = ROADMAP): CurrentOperation => ({
  number: 1,
  state: "ready",
  conflict: false,
  target: { type: "step", id, title },
  related: [roadmap],
});

it("names the one record a proposal changes, with the roadmap a step link opens in", () => {
  expect(proposalScope([step("s1", "4.2 Search"), step("s1", "4.2 Search")])).toEqual({
    record: { type: "step", id: "s1", title: "4.2 Search", roadmapId: "r1" },
    others: 0,
  });
});

it("names the roadmap when every change lands in it", () => {
  expect(proposalScope([step("s1", "One"), step("s2", "Two")])).toEqual({
    record: { type: "roadmap", id: "r1", title: "UI fixes", roadmapId: "r1" },
    others: 0,
  });
});

it("counts a created record as the roadmap it lands in", () => {
  const created: CurrentOperation = {
    number: 2,
    state: "new",
    conflict: false,
    target: { type: "step", id: "@new", title: "New step" },
    related: [ROADMAP],
  };
  expect(proposalScope([created])?.record).toEqual({
    type: "roadmap",
    id: "r1",
    title: "UI fixes",
    roadmapId: "r1",
  });
});

it("names the first record and how many others when changes spread past one roadmap", () => {
  const other = { type: "roadmap", id: "r2", title: "Other" };
  const item: CurrentOperation = {
    number: 3,
    state: "ready",
    conflict: false,
    target: { type: "item", id: "i1", title: "Work item" },
  };
  expect(proposalScope([step("s1", "One"), step("s2", "Two", other)])).toEqual({
    record: { type: "step", id: "s1", title: "One", roadmapId: "r1" },
    others: 1,
  });
  expect(proposalScope([step("s1", "One"), step("s2", "Two"), item])?.others).toBe(2);
});

it("names nothing until the current values name a record", () => {
  expect(proposalScope(undefined)).toBeNull();
  expect(proposalScope([{ number: 1, state: "ready", conflict: false }])).toBeNull();
});
