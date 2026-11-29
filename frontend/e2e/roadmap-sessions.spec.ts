import { expect, test } from "@playwright/test";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { LocalSessions } from "../src/apiTypes";

const antigravityBrain = fileURLToPath(
  new URL("../../.local/frontend-playwright-antigravity/", import.meta.url),
);

test("Roadmap step Sessions tab creates Antigravity brief, pairs local session, builds handoff brief, and views transcript", async ({
  page,
}) => {
  const suffix = crypto.randomUUID().slice(0, 8);
  const convId = crypto.randomUUID();
  const title = `Explore step session launch ${suffix}`;
  const convDir = path.join(antigravityBrain, convId);
  const logsDir = path.join(convDir, ".system_generated", "logs");
  mkdirSync(logsDir, { recursive: true });
  const nowIso = new Date().toISOString();
  writeFileSync(
    path.join(logsDir, "transcript.jsonl"),
    [
      JSON.stringify({
        source: "USER_EXPLICIT",
        kind: "USER_INPUT",
        created_at: nowIso,
        content: `<USER_REQUEST>${title}</USER_REQUEST>`,
      }),
      JSON.stringify({
        source: "MODEL",
        kind: "PLANNER_RESPONSE",
        created_at: nowIso,
        model: "gemini-3-pro",
        content: `Completed step exploration ${suffix} and verified the plan.`,
      }),
    ].join("\n") + "\n",
  );

  try {
    await page.goto("/#roadmaps");
    // Bootstrap via the app's session and create a roadmap + step through the browser API.
    const created = await page.evaluate(async (tag: string) => {
      const boot = await fetch("/api/v1/session/bootstrap", {
        method: "POST",
        headers: { "X-Worklog-Bootstrap": "1", "Content-Type": "application/json" },
        body: "{}",
      }).then((r) => r.json());
      const res = await fetch("/api/v1/roadmaps", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-CSRF-Token": boot.csrfToken,
          "Idempotency-Key": `e2e-rm-${tag}-${Date.now()}`,
        },
        body: JSON.stringify({
          title: `E2E Sessions Plan ${tag}`,
          overview: "Verify roadmap step Sessions tab end-to-end",
          steps: [
            {
              title: `Step Launch Flow ${tag}`,
              description: "Launch and pair an Antigravity session.",
              outcome: "Transcript visible in Worklog Chats.",
            },
          ],
        }),
      });
      return res.json();
    }, suffix);

    const roadmapId: string = created.id;
    const stepId: string = created.steps[0].id;

    await page.goto(`/#roadmaps/${roadmapId}/${stepId}`);
    const sessionsTab = page.getByRole("tab", { name: /^Sessions/ });
    await expect(sessionsTab).toBeVisible();
    await sessionsTab.click();

    const region = page.getByRole("region", { name: "Step sessions" });
    await expect(region.getByText("Start a session")).toBeVisible();

    // Switch provider to Antigravity and generate a manual brief.
    await region.getByRole("radio", { name: "Antigravity" }).click();
    await expect(region.getByText(/Antigravity bridge:/)).toBeVisible();
    await region
      .getByRole("button", { name: "Create Antigravity brief" })
      .click();
    await expect(region.getByText("Copy slot brief")).toBeVisible();

    // Other specs may have warmed the transcript index before this fixture was written.
    // Wait for discovery before the picker captures its initial list.
    await expect
      .poll(
        async () => {
          const response = await page.request.get(
            "/api/v1/local-sessions?provider=antigravity&untrackedOnly=true",
          );
          await expect(response).toBeOK();
          const { items }: LocalSessions = await response.json();
          return items.some((item) => item.sessionId === convId);
        },
        { message: "Discover the Antigravity pairing fixture", timeout: 15_000 },
      )
      .toBe(true);

    // Pair the local Antigravity conversation from discovery onto this step.
    await region.getByRole("button", { name: "Pair existing session" }).click();
    const pairSection = page.getByRole("region", {
      name: "Pair existing local session",
    });
    const session = pairSection.getByRole("listitem").filter({ hasText: title });
    await expect(session).toBeVisible();
    await session.getByRole("button", { name: "Pair", exact: true }).click();

    // Linked session appears with View transcript and Handoff brief actions.
    await expect(
      region.getByRole("link", { name: "View transcript" }),
    ).toBeVisible({ timeout: 10_000 });

    // Load Handoff brief and confirm the Antigravity reply is included.
    await region.getByRole("button", { name: "Handoff brief" }).click();
    const handoffSection = page.getByRole("region", {
      name: "Session handoff brief",
    });
    await expect(handoffSection).toContainText(
      `Completed step exploration ${suffix}`,
    );

    // Jump to View transcript and verify live Antigravity transcript rendering on Chats!
    await region.getByRole("link", { name: "View transcript" }).click();
    const history = page.getByRole("region", { name: "Chat history" });
    await expect(history).toContainText(`Completed step exploration ${suffix}`, {
      timeout: 15_000,
    });
  } finally {
    rmSync(convDir, { recursive: true, force: true });
  }
});
