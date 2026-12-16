import { expect, test } from "@playwright/test";

for (const [board, route, theme] of [["Tasks", "work", "light"], ["Projects", "projects", "dark"]]) {
  test(`${board} summaries stay clear of the frozen name column in ${theme} mode`, async ({ page }, info) => {
    await page.setViewportSize({ width: 1200, height: 900 });
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.addInitScript(dark => localStorage.setItem("castle-dark", String(dark)), theme === "dark");
    await page.goto("/#castle/" + route);
    const table = page.locator(".bd-scroll table:has(tfoot)").first();
    await expect(table).toBeVisible();
    await expect(page.locator("html")).toHaveAttribute("data-theme", theme);

    const name = table.locator('th[data-column="name"]');
    const edge = await name.evaluate(cell => cell.getBoundingClientRect().right);
    const distance = await page.locator(".bd-scroll").evaluate(scroller => {
      scroller.scrollLeft = 80;
      return scroller.scrollLeft;
    });
    expect(distance).toBe(80);
    expect(await name.evaluate(cell => cell.getBoundingClientRect().right)).toBe(edge);

    const footer = await table.locator("tfoot").evaluate((foot, right) => {
      const bounds = foot.getBoundingClientRect();
      const y = bounds.top + bounds.height / 2;
      const cellAt = (x: number) => document.elementFromPoint(x, y)?.closest("td");
      const head = foot.closest("table")!.tHead!;
      const marker = head.rows[0].cells[0].getBoundingClientRect();
      const header = head.querySelector('th[data-column="status"]')!.getBoundingClientRect();
      const summary = cellAt(header.left + header.width / 2);
      return {
        underCheckbox: getComputedStyle(cellAt(marker.left + marker.width / 2)!).backgroundColor,
        underName: getComputedStyle(cellAt(right - 6)!).backgroundColor,
        background: getComputedStyle(document.body).backgroundColor,
        statusLeft: summary?.getBoundingClientRect().left,
        headerLeft: header.left,
      };
    }, edge);
    expect(footer.underName).toBe(footer.background);
    expect(footer.underCheckbox).toBe(footer.background);
    expect(footer.statusLeft).toBe(footer.headerLeft);
    await table.screenshot({ path: info.outputPath("scrolled.png"), animations: "disabled" });

    await table.getByRole("button", { name: "Status column menu", exact: true }).click();
    await page.getByRole("button", { name: "Freeze column", exact: true }).click();
    const status = table.locator('th[data-column="status"]');
    const summary = table.locator('tfoot [data-column="status"]');
    await expect(status).toHaveCSS("position", "sticky");
    await page.locator(".bd-scroll").evaluate(scroller => { scroller.scrollLeft = scroller.scrollWidth; });
    for (const cell of [status, summary]) {
      expect(await cell.evaluate(el => el.getBoundingClientRect().left)).toBe(edge);
    }
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(summary).toHaveCSS("position", "static");
    await expect(table.locator('tfoot [data-column="name"]')).toHaveCSS("position", "static");
  });
}
