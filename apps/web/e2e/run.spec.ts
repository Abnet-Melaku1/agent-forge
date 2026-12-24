import { expect, type Page, test } from "@playwright/test";

import { card } from "./canvas.ts";

/** Opens the editor and changes the question the workflow starts with. */
async function openWith(page: Page, question: string): Promise<void> {
  await page.goto("/editor");
  await card(page, "USER_QUERY").click();
  await page.getByLabel("Value").fill(question);
}

test("runs the edited workflow and shows its progress and totals", async ({ page }, testInfo) => {
  // The whole path: canvas, API, queue, worker, event stream, canvas.
  await openWith(page, "What is a DAG?");
  await card(page, "PLANNER_LM").click();
  await page.getByLabel("Model_ID").click();
  await page.getByRole("option", { name: "gpt-4o", exact: true }).click();
  await card(page, "CRITIC_LM").click();
  await page.getByLabel("Model_ID").click();
  await page.getByRole("option", { name: "claude-opus-5-6" }).click();
  await page.getByLabel("Effort").click();
  await page.getByRole("option", { name: "low" }).click();
  await expect(card(page, "CRITIC_LM")).toContainText("claude-opus-5-6");

  await page.getByRole("button", { name: "Run", exact: true }).click();
  await expect(page.getByText("Complete", { exact: true })).toBeVisible();
  for (const id of ["USER_QUERY", "PLANNER_LM", "SEARCH_API", "CRITIC_LM"]) {
    await expect(card(page, id)).toHaveAttribute("data-status", "succeeded");
  }
  // The planner repeats its prompt, which proves that the edited question reached it.
  await expect(page.getByText(/^\[.*PLANNER_LM: You asked: .*What is a DAG\?$/s)).toBeVisible();
  // 100 + 20 tokens of gpt-4o and 200 + 30 of claude-opus-5-6, at their list prices.
  await expect(page.getByText("TOKENS: 350")).toBeVisible();
  await expect(page.getByText("COST: $0.0019")).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath("complete.png") });
});

test("cancels a run in progress", async ({ page }, testInfo) => {
  // The model never answers, so only cancelling can end this run.
  await openWith(page, "[hang]");
  await page.getByRole("button", { name: "Run", exact: true }).click();
  await expect(card(page, "PLANNER_LM")).toHaveAttribute("data-status", "running");
  await page.getByRole("button", { name: "Cancel" }).click();
  await expect(page.getByText("Run cancelled")).toBeVisible();
  await expect(card(page, "PLANNER_LM")).toHaveAttribute("data-status", "cancelled");
  await expect(card(page, "CRITIC_LM")).toHaveAttribute("data-status", "skipped");
  await expect(page.getByRole("button", { name: "Run", exact: true })).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath("cancelled.png") });
});

test("shows why a node failed, and can run again", async ({ page }) => {
  // The provider's reason has to reach the user.
  await openWith(page, "[refuse]");
  await page.getByRole("button", { name: "Run", exact: true }).click();
  await expect(page.getByText(/PLANNER_LM: Failed: .*prompt refused/)).toBeVisible();
  await expect(page.getByText("Failed", { exact: true })).toBeVisible();
  await expect(card(page, "CRITIC_LM")).toHaveAttribute("data-status", "skipped");

  await page.getByLabel("Value").fill("Try again");
  await page.getByRole("button", { name: "Run", exact: true }).click();
  await expect(page.getByText("Complete", { exact: true })).toBeVisible();
});
