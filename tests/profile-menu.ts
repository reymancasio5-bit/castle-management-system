import type { Page } from "@playwright/test";
import type { Role } from "../src/lib/domain";

export const profileButton = (page: Page) =>
  page.getByRole("button", { name: "Open profile menu", exact: true });

export async function openProfileMenu(page: Page) {
  await profileButton(page).click();
  const menu = page.getByRole("dialog", { name: "Profile menu", exact: true });
  await menu.waitFor();
  return menu;
}

export async function openSettings(page: Page) {
  const menu = await openProfileMenu(page);
  await menu.getByRole("button", { name: "Settings", exact: true }).click();
  await menu.waitFor({ state: "hidden" });
}

export async function selectDemoRole(page: Page, role: Role) {
  const menu = await openProfileMenu(page);
  await menu.getByRole("combobox", { name: "Demo role", exact: true }).selectOption(role);
  await menu.waitFor({ state: "hidden" });
}
