import type { Locator, Page } from "@playwright/test";

/** The card of a node. */
export const card = (page: Page, id: string): Locator =>
  page.locator(`.react-flow__node[data-id="${id}"] [data-status]`);

export const edge = (page: Page, source: string, target: string): Locator =>
  page.locator(`.react-flow__edge[data-id="${source}->${target}"]`);

export async function addNode(page: Page, label: string): Promise<void> {
  await page.getByRole("button", { name: "New node" }).click();
  await page.getByRole("menuitem", { name: label }).click();
}

async function drag(page: Page, from: Locator, to: { x: number; y: number }): Promise<void> {
  await from.hover();
  await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps: 8 });
  await page.mouse.up();
}

/** Drags a node so that its top left corner ends up near this point of the canvas. */
export async function moveNode(page: Page, id: string, x: number, y: number): Promise<void> {
  const node = await boxOf(card(page, id));
  const canvas = await boxOf(page.locator(".react-flow"));
  await drag(page, card(page, id), {
    x: canvas.x + x + node.width / 2,
    y: canvas.y + y + node.height / 2,
  });
}

export async function connect(page: Page, source: string, target: string): Promise<void> {
  const to = await boxOf(card(page, target).locator(".react-flow__handle.target"));
  await drag(page, card(page, source).locator(".react-flow__handle.source"), {
    x: to.x + to.width / 2,
    y: to.y + to.height / 2,
  });
}

export async function choose(within: Page | Locator, page: Page, label: string, option: string) {
  await within.getByLabel(label, { exact: true }).click();
  await page.getByRole("option", { name: option, exact: true }).click();
}

export async function boxOf(locator: Locator) {
  const box = await locator.boundingBox();
  if (!box) throw new Error("the element is not visible");
  return box;
}
