import { expect, type Page, test } from "@playwright/test";

import { addNode, boxOf, card, choose, connect, edge, moveNode } from "./canvas.ts";

const saved = async (page: Page): Promise<void> => {
  await expect(page.getByText("Saved", { exact: true })).toBeVisible();
};

test("builds a branching workflow that survives a reload and runs", async ({ page }, testInfo) => {
  // Everything a user does to make a workflow of their own, from the sample to its result.
  await page.goto("/editor");
  await card(page, "SEARCH_API").click();
  await page.getByRole("button", { name: "Delete node" }).click();
  await expect(card(page, "SEARCH_API")).toHaveCount(0);
  await expect(page.locator(".react-flow__edge")).toHaveCount(1);

  await addNode(page, "Router");
  await moveNode(page, "ROUTER_1", 520, 330);
  await addNode(page, "Output");
  await moveNode(page, "OUTPUT_1", 760, 60);
  await connect(page, "PLANNER_LM", "ROUTER_1");
  await connect(page, "ROUTER_1", "CRITIC_LM");
  await connect(page, "ROUTER_1", "OUTPUT_1");
  await expect(page.locator(".react-flow__edge")).toHaveCount(4);

  await card(page, "ROUTER_1").click();
  await page.getByRole("button", { name: "Add rule" }).click();
  const rule = page.getByRole("region", { name: "Rule 1" });
  await rule.getByLabel("Value").fill("yes");
  await choose(rule, page, "Then_Go_To", "OUTPUT_1");
  await choose(page, page, "Otherwise_Go_To", "CRITIC_LM");

  // The rule has to follow the new name. Clicking elsewhere applies it.
  await card(page, "OUTPUT_1").click();
  await page.getByLabel("Node_ID").fill("result");
  await card(page, "USER_QUERY").click();
  await expect(card(page, "RESULT")).toBeVisible();
  await page.getByLabel("Value").fill("Please say yes");
  await saved(page);
  const before = await boxOf(card(page, "RESULT"));

  await page.reload();
  await expect(card(page, "RESULT")).toBeVisible();
  await expect(card(page, "SEARCH_API")).toHaveCount(0);
  await expect(edge(page, "ROUTER_1", "RESULT")).toHaveCount(1);
  const critic = await boxOf(card(page, "CRITIC_LM"));
  expect((await boxOf(card(page, "RESULT"))).y).toBeLessThan(critic.y);
  expect(before.y).toBeLessThan(critic.y);
  await card(page, "ROUTER_1").click();
  await expect(rule.getByLabel("Then_Go_To")).toHaveText("RESULT");

  await page.getByRole("button", { name: "Run", exact: true }).click();
  await expect(page.getByText("Complete", { exact: true })).toBeVisible();
  await expect(card(page, "RESULT")).toHaveAttribute("data-status", "succeeded");
  await expect(card(page, "CRITIC_LM")).toHaveAttribute("data-status", "skipped");
  await expect(page.getByText(/RESULT: Succeeded: .*say yes/)).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath("branching.png") });
});

test("removes connections and refuses cycles", async ({ page }) => {
  // A graph with a cycle cannot run, so the canvas must not let one be drawn.
  await page.goto("/editor");
  await connect(page, "CRITIC_LM", "PLANNER_LM");
  await expect(page.locator(".react-flow__edge")).toHaveCount(3);

  const line = await boxOf(edge(page, "PLANNER_LM", "SEARCH_API").locator("path").first());
  await page.mouse.click(line.x + line.width / 2, line.y + line.height / 2);
  await page.keyboard.press("Delete");
  await expect(edge(page, "PLANNER_LM", "SEARCH_API")).toHaveCount(0);

  await card(page, "CRITIC_LM").click();
  // Deleting text must not delete the node.
  await page.getByLabel("System_Prompt").fill("abc");
  await page.getByLabel("System_Prompt").press("Backspace");
  await expect(card(page, "CRITIC_LM")).toBeVisible();
  await card(page, "CRITIC_LM").click();
  await page.keyboard.press("Delete");
  await expect(card(page, "CRITIC_LM")).toHaveCount(0);
  await saved(page);
});

test("undoes and redoes changes", async ({ page }, testInfo) => {
  // An accidental Delete must not cost a prompt.
  await page.goto("/editor");
  const undo = page.getByRole("button", { name: "Undo" });
  const redo = page.getByRole("button", { name: "Redo" });
  await expect(undo).toBeDisabled();

  await card(page, "PLANNER_LM").click();
  await page.keyboard.press("Delete");
  await expect(card(page, "PLANNER_LM")).toHaveCount(0);
  await saved(page);
  await page.keyboard.press("Control+z");
  await expect(card(page, "PLANNER_LM")).toBeVisible();
  await expect(page.locator(".react-flow__edge")).toHaveCount(3);
  await expect(undo).toBeDisabled();
  await page.keyboard.press("Control+Shift+z");
  await expect(card(page, "PLANNER_LM")).toHaveCount(0);
  await undo.click();

  const before = await boxOf(card(page, "USER_QUERY"));
  await moveNode(page, "USER_QUERY", 60, 40);
  expect((await boxOf(card(page, "USER_QUERY"))).y).not.toBeCloseTo(before.y, 0);
  await undo.click();
  expect((await boxOf(card(page, "USER_QUERY"))).y).toBeCloseTo(before.y, 0);
  await expect(redo).toBeEnabled();
  await page.screenshot({ path: testInfo.outputPath("undo.png") });

  await saved(page);
  await page.reload();
  await expect(card(page, "PLANNER_LM")).toBeVisible();
  await expect(undo).toBeDisabled();
});

test("says when edits cannot be saved, and saves them on retry", async ({ page }) => {
  // Losing work silently would be the worst outcome.
  await page.goto("/editor");
  await page.route("**/workflows", (route) => route.abort());
  await card(page, "USER_QUERY").click();
  await page.getByLabel("Value").fill("Keep me");
  const retry = page.getByRole("button", { name: /Not saved/ });
  await expect(retry).toBeVisible();
  await page.unroute("**/workflows");
  await retry.click();
  await saved(page);
  await page.reload();
  await card(page, "USER_QUERY").click();
  await expect(page.getByLabel("Value")).toHaveValue("Keep me");
});
