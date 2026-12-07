import { expect, test } from "@playwright/test";
import { EMAIL, logOut, PASSWORD, shot, watch } from "./helpers";

// Runs first (by name): it needs the instance before anyone has an account.
test("self-hosted: create the one account, sign out, sign in, and nobody else can join", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByText("Create your account")).toBeVisible();
  await page.getByLabel("Email").fill(EMAIL);
  await page.getByLabel("Password", { exact: true }).fill(PASSWORD);
  await page.getByLabel("Confirm password").fill("something else entirely");
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page.getByText("The passwords don't match.")).toBeVisible();
  await page.getByLabel("Confirm password").fill(PASSWORD);
  await shot(page, "20-selfhost-setup");
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page).toHaveURL(/\/inboxes$/);
  await expect(page.getByRole("heading", { name: "No inboxes yet" })).toBeVisible();

  const problems = watch(page);
  await page.goto("/settings?tab=access");
  await expect(page.getByText("One account")).toBeVisible();
  await expect(page.getByText("Invites")).toHaveCount(0);
  await logOut(page);
  await expect(page.getByText("Sign in to your dashboard.")).toBeVisible();
  expect(problems).toEqual([]);

  const join = await page.request.post("/api/auth/register", { data: { email: "second@example.com", password: PASSWORD, invite: "x" } });
  expect(join.status()).toBe(403);
  await page.goto("/signup#anything");
  await expect(page).toHaveURL(/\/login$/);

  await page.getByLabel("Email").fill(EMAIL);
  await page.getByLabel("Password").fill("not the password at all");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByText("Incorrect email or password")).toBeVisible();
  await shot(page, "21-login");
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL(/\/inboxes$/);
  await page.goto("/settings");
  await expect(page.getByRole("button", { name: "Account menu" })).toContainText(EMAIL);
});
