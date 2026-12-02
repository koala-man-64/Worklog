import { expect, test } from "@playwright/test";

test("roadmap To-do lists support scoped checklists, completion, and archive recovery", async ({
  page,
  baseURL,
}) => {
  const origin = new URL(baseURL!).origin;
  const boot = await page.request.post("/api/v1/session/bootstrap", {
    headers: { Origin: origin, "X-Worklog-Bootstrap": "1" },
    data: {},
  });
  expect(boot.ok(), await boot.text()).toBeTruthy();
  const { csrfToken } = await boot.json();

  async function write(
    path: string,
    data: unknown,
    method = "POST",
  ): Promise<{ id: string; revision: number }> {
    const response = await page.request.fetch("/api/v1" + path, {
      method,
      headers: {
        Origin: origin,
        "X-CSRF-Token": csrfToken,
        "Idempotency-Key": crypto.randomUUID(),
      },
      data,
    });
    expect(response.ok(), await response.text()).toBeTruthy();
    return response.json();
  }

  const suffix = crypto.randomUUID().slice(0, 8);
  const root = await write("/roadmaps", {
    title: `To-do acceptance ${suffix}`,
    overview: "Roadmap-scoped checklist coverage.",
    steps: [],
  });
  const child = await write("/roadmaps", {
    title: `To-do child ${suffix}`,
    overview: "Child lists stay with their owner roadmap.",
    parentId: root.id,
    steps: [],
  });
  const rootTodos = `/#roadmaps/${root.id}/todos`;
  const rootListUrl = (id: string) => `${rootTodos}/${id}`;
  const lists = page.getByRole("region", { name: "To-do lists" });

  // Create two independent lists, then rename and populate the first one.
  await page.goto(rootTodos);
  await lists
    .getByLabel("New to-do list title")
    .fill(`Launch checks ${suffix}`);
  await lists.getByRole("button", { name: "Add list", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: `Launch checks ${suffix}` }),
  ).toBeVisible();
  const firstListId = new URL(page.url()).hash.split("/").at(-1)!;
  expect(firstListId).toMatch(/^[0-9a-f-]{36}$/);

  await page.goto(rootTodos);
  await lists
    .getByLabel("New to-do list title")
    .fill(`Rollback checks ${suffix}`);
  await lists.getByRole("button", { name: "Add list", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: `Rollback checks ${suffix}` }),
  ).toBeVisible();
  const secondListId = new URL(page.url()).hash.split("/").at(-1)!;
  expect(secondListId).toMatch(/^[0-9a-f-]{36}$/);
  expect(secondListId).not.toBe(firstListId);
  await expect(
    lists.getByRole("link", { name: new RegExp(`Launch checks ${suffix}`) }),
  ).toBeVisible();
  await expect(
    lists.getByRole("link", { name: new RegExp(`Rollback checks ${suffix}`) }),
  ).toBeVisible();

  await page.goto(rootListUrl(firstListId));
  const detail = page.getByRole("region", { name: "To-do list", exact: true });
  await detail.getByRole("button", { name: "Edit list" }).click();
  const rename = detail.getByRole("form", { name: "Rename to-do list" });
  const titleDraft = rename.getByLabel("List title");
  await titleDraft.fill(`Release checklist ${suffix}`);
  await write(`/todo-lists/${firstListId}`, { title: "Updated in another session", revision: 1 }, "PATCH");

  // Adding an item refreshes the list while retaining the unsaved title and its original revision.
  const addItem = detail.getByRole("form", { name: "Add to-do item" });
  await addItem.getByLabel("New to-do item").fill("Read the release runbook");
  await addItem.getByRole("button", { name: "Add item" }).click();
  await expect(detail.getByText("Read the release runbook", { exact: true })).toBeVisible();
  await expect(rename.getByRole("status")).toContainText("Updated in another session");
  await expect(titleDraft).toHaveValue(`Release checklist ${suffix}`);
  const saveList = rename.getByRole("button", { name: "Save list" });
  await expect(saveList).toBeDisabled();
  await rename.getByRole("button", { name: "Keep draft" }).click();
  await saveList.click();
  await expect(
    detail.getByRole("heading", { name: `Release checklist ${suffix}` }),
  ).toBeVisible();
  await addItem.getByLabel("New to-do item").fill("Confirm the release owner");
  await addItem.getByRole("button", { name: "Add item" }).click();
  await expect(detail.getByText("Confirm the release owner", { exact: true })).toBeVisible();

  const ownerItem = detail
    .locator(".roadmap-todo-items > li")
    .filter({ hasText: "Confirm the release owner" });
  await ownerItem
    .getByRole("button", { name: "Edit item Confirm the release owner" })
    .click();
  const editItem = ownerItem.getByRole("form", {
    name: "Edit item Confirm the release owner",
  });
  const itemDraft = editItem.getByLabel("Item text");
  await itemDraft.fill("Confirm the release owner and fallback");
  const listRead = await page.request.get(`/api/v1/todo-lists/${firstListId}`);
  expect(listRead.ok(), await listRead.text()).toBeTruthy();
  const savedList = (await listRead.json()) as { items: { id: string; revision: number; text: string }[] };
  const savedOwner = savedList.items.find((item) => item.text === "Confirm the release owner");
  expect(savedOwner).toBeDefined();
  await write(`/todo-items/${savedOwner!.id}`, {
    text: "Confirm the release owner today",
    revision: savedOwner!.revision,
  }, "PATCH");

  await detail
    .getByRole("checkbox", { name: "Complete Read the release runbook" })
    .click();
  await expect(detail.getByText("1 of 2 completed")).toBeVisible();
  await expect(editItem.getByRole("status")).toContainText("Confirm the release owner today");
  await expect(itemDraft).toHaveValue("Confirm the release owner and fallback");
  const saveItem = editItem.getByRole("button", { name: "Save item" });
  await expect(saveItem).toBeDisabled();
  await editItem.getByRole("button", { name: "Keep draft" }).click();
  await saveItem.click();
  await expect(detail.getByText("Confirm the release owner and fallback", { exact: true })).toBeVisible();

  // Reload through the durable list address and reopen a completed item.
  await expect(page).toHaveURL(new URL(rootListUrl(firstListId), origin).href);
  await page.reload();
  const reloaded = page.getByRole("region", {
    name: "To-do list",
    exact: true,
  });
  const completed = reloaded.getByRole("checkbox", {
    name: "Complete Read the release runbook",
  });
  await expect(completed).toBeChecked();
  await completed.click();
  await expect(reloaded.getByText("0 of 2 completed")).toBeVisible();

  // Archived items are hidden by default, then recoverable from the on-demand archive view.
  const ownerItemAfterReload = reloaded
    .locator(".roadmap-todo-items > li")
    .filter({ hasText: "Confirm the release owner and fallback" });
  await ownerItemAfterReload
    .getByRole("button", {
      name: "Archive item Confirm the release owner and fallback",
    })
    .click();
  await reloaded.getByLabel("Show archived items").check();
  const archivedItem = reloaded
    .locator(".roadmap-todo-items > li")
    .filter({ hasText: "Confirm the release owner and fallback" });
  await archivedItem
    .getByRole("button", {
      name: "Recover item Confirm the release owner and fallback",
    })
    .click();
  await expect(
    archivedItem.getByRole("button", {
      name: "Archive item Confirm the release owner and fallback",
    }),
  ).toBeVisible();

  // Archive the list, find it only after asking to show archives, and recover it there.
  await reloaded.getByRole("button", { name: "Archive list" }).click();
  await lists.getByLabel("Show archived lists").check();
  const archivedLists = lists.getByRole("list", {
    name: "Archived to-do lists",
  });
  const archivedListRow = archivedLists
    .getByRole("listitem")
    .filter({ hasText: `Release checklist ${suffix}` });
  await expect(archivedListRow).toBeVisible();
  await archivedListRow.getByRole("button", { name: "Recover list" }).click();
  await expect(
    reloaded.getByRole("button", { name: "Archive list" }),
  ).toBeVisible();

  // A child roadmap owns its own lists. An invalid parent direct link never exposes its title.
  await page.goto(`/#roadmaps/${child.id}/todos`);
  await lists
    .getByLabel("New to-do list title")
    .fill(`Child-only list ${suffix}`);
  await lists.getByRole("button", { name: "Add list", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: `Child-only list ${suffix}` }),
  ).toBeVisible();
  const childListId = new URL(page.url()).hash.split("/").at(-1)!;
  expect(childListId).toMatch(/^[0-9a-f-]{36}$/);

  await page.goto(rootListUrl(childListId));
  const invalidDetail = page.getByRole("region", {
    name: "To-do list",
    exact: true,
  });
  await expect(invalidDetail.getByRole("alert")).toHaveText(
    "This to-do list is not part of this roadmap.",
  );
  await expect(
    invalidDetail.getByRole("heading", { name: `Child-only list ${suffix}` }),
  ).toHaveCount(0);

  await page.goto(rootTodos);
  await expect(
    lists.getByRole("link", { name: new RegExp(`Child-only list ${suffix}`) }),
  ).toHaveCount(0);
});
