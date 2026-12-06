import { expect, it } from "vitest";
import { changeVerb, fieldLabel, namedReferences } from "./changeWords";

it("says an action as a verb and a kind of record", () => {
  expect(changeVerb("step.update")).toBe("Edit step");
  expect(changeVerb("note.create")).toBe("Add note");
  expect(changeVerb("item.recover")).toBe("Restore work item");
  expect(changeVerb("todo_item.create")).toBe("Add to-do");
  expect(changeVerb("progress.set")).toBe("Set progress");
  expect(changeVerb("roadmap.revise")).toBe("Revise roadmap");
  expect(changeVerb("blocker.some_new_verb")).toBe("Some new verb blocker");
});

it("says a field's name in words", () => {
  expect(fieldLabel("title")).toBe("Title");
  expect(fieldLabel("workClass")).toBe("Work class");
  expect(fieldLabel("repositoryIds")).toBe("Repositories");
  expect(fieldLabel("roadmapId")).toBe("Roadmap");
  expect(fieldLabel("acceptedAt")).toBe("Accepted at");
});

it("names the records a change points at and moves their ids to its details", () => {
  const roadmap = { type: "roadmap", id: "r1", title: "UI fixes" };
  const { references, detailKeys } = namedReferences(
    { ownerType: "roadmap", ownerId: "r1", text: "A note", parentId: "@new" },
    [roadmap],
  );
  expect(references).toEqual([{ key: "ownerId", label: "On", record: roadmap }]);
  expect([...detailKeys].sort()).toEqual(["ownerId", "ownerType"]);
  // A record this proposal creates is not named yet, so its reference stays a field.
  expect(namedReferences({ parentId: "@new" }, [roadmap]).references).toEqual([]);
  // Even when the current values relate the created record under its name.
  const created = { type: "item", id: "@fix", title: "Fix rounding" };
  expect(namedReferences({ itemId: "@fix" }, [created]).references).toEqual([]);
});
