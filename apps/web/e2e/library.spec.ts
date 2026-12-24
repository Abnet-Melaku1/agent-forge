import { expect, test } from "@playwright/test";

import { addNode, card, connect, moveNode } from "./canvas.ts";

test("creates, names, and runs a workflow, then finds it in the library", async ({
  page,
}, testInfo) => {
  // The library and the editor have to agree about what is stored.
  await page.goto("/");
  await page.getByRole("button", { name: "New workflow" }).click();
  await expect(page).toHaveURL(/\/editor\?workflow=/);
  await addNode(page, "Constant");
  await moveNode(page, "SOURCE_1", 200, 150);
  await page.getByLabel("Value").fill("hello");
  await addNode(page, "Output");
  await moveNode(page, "OUTPUT_1", 600, 150);
  await connect(page, "SOURCE_1", "OUTPUT_1");
  await page.getByLabel("Workflow name").fill("GREETER");
  await page.getByLabel("Workflow name").press("Enter");
  await page.getByRole("button", { name: "Run", exact: true }).click();
  await expect(page.getByText("Complete", { exact: true })).toBeVisible();

  await page.getByRole("link", { name: "AGENTFORGE" }).click();
  const row = page.getByRole("link", { name: /GREETER/ });
  await expect(row).toContainText("Succeeded");
  await expect(row).toContainText("02");
  await page.screenshot({ path: testInfo.outputPath("library.png") });

  // A second workflow must not get in the way of the first.
  await page.getByRole("button", { name: "New workflow" }).click();
  await expect(page).toHaveURL(/\/editor\?workflow=/);
  await expect(page.getByLabel("Workflow name")).not.toHaveValue("GREETER");
  await expect(page.locator(".react-flow__node")).toHaveCount(0);
  await page.getByRole("link", { name: "AGENTFORGE" }).click();
  await row.click();
  await expect(page.getByLabel("Workflow name")).toHaveValue("GREETER");
  await expect(card(page, "OUTPUT_1")).toBeVisible();
});

test("deletes a workflow and its runs after asking", async ({ page }, testInfo) => {
  // Deleting cannot be undone, and the editor must not bring the workflow back.
  await page.goto("/");
  await page.getByRole("button", { name: "New workflow" }).click();
  await expect(page).toHaveURL(/\/editor\?workflow=/);
  const address = page.url();
  await addNode(page, "Constant");
  await page.getByLabel("Value").fill("hello");
  await page.getByLabel("Workflow name").fill("SHORT_LIVED");
  await page.getByLabel("Workflow name").press("Enter");
  await page.getByRole("button", { name: "Run", exact: true }).click();
  await expect(page.getByText("Complete", { exact: true })).toBeVisible();

  await page.getByRole("link", { name: "AGENTFORGE" }).click();
  const row = page.getByRole("link", { name: /SHORT_LIVED/ });
  await expect(row).toBeVisible();
  const ask = page.getByRole("button", { name: "Delete SHORT_LIVED" });
  await ask.click();
  await expect(page.getByText(/Delete SHORT_LIVED and its/)).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath("delete.png") });
  await page.getByRole("button", { name: "Keep" }).click();
  await expect(row).toBeVisible();
  await ask.click();
  await page.getByRole("button", { name: "Delete", exact: true }).click();
  await expect(row).toHaveCount(0);
  await page.reload();
  await expect(page.getByRole("button", { name: "New workflow" })).toBeVisible();
  await expect(row).toHaveCount(0);
  await page.goto(address);
  await expect(page.getByText(/Could not open the workflow/)).toBeVisible();
});

test("says when a link leads to no workflow", async ({ page }) => {
  // The sample must not appear in its place.
  await page.goto(`/editor?workflow=${crypto.randomUUID()}`);
  await expect(page.getByText(/Could not open the workflow/)).toBeVisible();
  await expect(page.locator(".react-flow__node")).toHaveCount(0);
});
