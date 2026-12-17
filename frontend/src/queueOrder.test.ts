import { expect, it } from "vitest";
import { canMove, classRuns } from "./queueOrder";

const queue = [
  { id: "a", workClass: "stabilization" },
  { id: "b", workClass: "stabilization" },
  { id: "c", workClass: "critical_path" },
  { id: "d", workClass: "" },
  { id: "e", workClass: null },
];

it("moves a step only past a neighbour of its own work class", () => {
  expect(canMove(queue, 0, -1)).toBe(false);
  expect(canMove(queue, 0, 1)).toBe(true);
  expect(canMove(queue, 1, -1)).toBe(true);
  // The last of one class and the first of the next stay where the classes put them.
  expect(canMove(queue, 1, 1)).toBe(false);
  expect(canMove(queue, 2, -1)).toBe(false);
  expect(canMove(queue, 2, 1)).toBe(false);
  // A step with no class and one whose class was never set are the same class.
  expect(canMove(queue, 3, 1)).toBe(true);
  expect(canMove(queue, 4, 1)).toBe(false);
});

it("splits a queue into its runs of one class, keeping each step's place", () => {
  expect(
    classRuns(queue).map((run) => [
      run.workClass,
      run.steps.map(({ step, index }) => step.id + index),
    ]),
  ).toEqual([
    ["stabilization", ["a0", "b1"]],
    ["critical_path", ["c2"]],
    ["", ["d3", "e4"]],
  ]);
  expect(classRuns([])).toEqual([]);
});
