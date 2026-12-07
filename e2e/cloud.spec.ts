import { expect, test, type Page } from "@playwright/test";
import { CLOUD_URL, EMAIL, logOut, PASSWORD, shot, watch } from "./helpers";

test.use({ baseURL: CLOUD_URL });

const ANN = "ann@example.com";

async function fillAccount(page: Page, email: string, button = "Create account") {
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password", { exact: true }).fill(PASSWORD);
  if (button === "Create account") await page.getByLabel("Confirm password").fill(PASSWORD);
  await page.getByRole("button", { name: button }).click();
}

test("cloud: the owner invites someone, who gets their own space", async ({ page, browser }) => {
  test.setTimeout(90_000);
  // ---- the owner ----
  await page.goto("/");
  await expect(page.getByText("Create the owner account")).toBeVisible();
  await fillAccount(page, EMAIL);
  await expect(page).toHaveURL(/\/inboxes$/);
  const ownerProblems = watch(page);
  expect((await page.request.post("/api/inboxes", { data: { name: "Owner queue" } })).status()).toBe(201);
  await page.goto("/settings?tab=invites");
  await page.getByLabel("Email to invite").fill(ANN);
  await page.getByRole("button", { name: "Create invite" }).click();
  const link = (await page.getByTestId("invite-link").textContent())!;
  expect(link).toContain(`${CLOUD_URL}/signup#`);
  await expect(page.getByRole("list", { name: "Pending invites" })).toContainText(ANN);
  await shot(page, "22-invites");

  // opening the link while signed in doesn't silently do anything
  await page.goto(link);
  await expect(page.getByText(`You're signed in as ${EMAIL}`)).toBeVisible();

  // ---- the invited person, in their own browser ----
  const context = await browser.newContext({ baseURL: CLOUD_URL });
  const ann = await context.newPage();
  await ann.goto("/");
  await expect(ann.getByText("Open the invite link you were sent.")).toBeVisible();
  await ann.goto(link);
  await fillAccount(ann, "eve@example.com");
  await expect(ann.getByText("This invite is not valid.")).toBeVisible();
  await shot(ann, "23-signup-refused");
  await fillAccount(ann, ANN);
  await expect(ann).toHaveURL(/\/inboxes$/);
  const annProblems = watch(ann); // any call to an owner-only API would show up as a failed request

  await expect(ann.getByRole("heading", { name: "No inboxes yet" })).toBeVisible();
  await expect(ann.getByText("Owner queue")).toHaveCount(0);
  await ann.getByRole("main").getByRole("button", { name: "New inbox" }).click();
  await ann.getByLabel("Name").fill("Ann's queue");
  await ann.getByRole("button", { name: "Create inbox" }).click();
  await expect(ann.getByRole("heading", { name: "It's empty" })).toBeVisible();
  await expect(ann.getByRole("heading", { name: "Ann's queue" })).toBeVisible();
  await shot(ann, "24-member");

  // a member gets chat alerts and protection, but email goes through the owner's account, so it isn't offered
  await ann.getByRole("button", { name: "Settings", exact: true }).click();
  await ann.getByRole("dialog").getByRole("button", { name: /^Alerts/ }).click();
  await expect(ann.getByRole("button", { name: "Add destination" })).toBeVisible();
  await expect(ann.getByText("Email a copy")).toHaveCount(0);
  await shot(ann, "24b-member-alerts");
  await ann.keyboard.press("Escape");
  await ann.goto("/settings");
  await expect(ann.getByText(`Signed in as ${ANN}.`)).toBeVisible();
  await expect(ann.getByText("Change password").first()).toBeVisible();
  await expect(ann.getByRole("navigation", { name: "Settings sections" })).toHaveCount(0);
  await shot(ann, "25-member-settings");
  expect((await ann.request.get("/api/admin/instance")).status()).toBe(403);
  expect(annProblems).toEqual([]);

  await logOut(ann);
  await fillAccount(ann, ANN, "Sign in");
  await expect(ann.getByRole("link", { name: /Ann's queue/ })).toBeVisible();

  // ---- the link is spent, and the owner sees none of Ann's things ----
  const late = await (await browser.newContext({ baseURL: CLOUD_URL })).newPage();
  await late.goto(link);
  await fillAccount(late, ANN);
  await expect(late.getByText("This invite is not valid.")).toBeVisible();

  await page.goto("/settings?tab=access");
  await expect(page.getByRole("list", { name: "Pending invites" })).toHaveCount(0);
  await expect(page.getByRole("link", { name: /Owner queue/ })).toBeVisible();
  await expect(page.getByText("Ann's queue")).toHaveCount(0);
  expect(ownerProblems).toEqual([]);
});
