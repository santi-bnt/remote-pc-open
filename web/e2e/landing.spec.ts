import { expect, test } from "@playwright/test";

test("shows a private sign-in screen and installable PWA metadata", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { name: /tu computadora/i })).toBeVisible();
  await expect(page.getByRole("button", { name: /continuar con google/i })).toBeVisible();
  await expect(page.locator('link[rel="manifest"]')).toHaveAttribute("href", "/manifest.webmanifest");
});
