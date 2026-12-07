import { expect, test, type Page } from "@playwright/test";
import { bearer, send, signIn, type Box } from "./helpers";

const SHOTS = process.env.SHOTS ?? "test-results/shots";
const shot = (page: Page, name: string) => page.screenshot({ path: `${SHOTS}/${name}.png`, animations: "disabled" });

/** Fails the test on any script error, console error or blocked-by-CSP message. */
function watch(page: Page) {
  const problems: string[] = [];
  page.on("pageerror", (e) => problems.push(e.message));
  page.on("console", (m) => { if (m.type() === "error") problems.push(`${m.text()} ${m.location().url}`); });
  page.on("dialog", (d) => { problems.push(`dialog opened: ${d.message()}`); void d.dismiss(); });
  return problems;
}

const column = (page: Page, name: string) => page.getByRole("region", { name, exact: true });
const card = (page: Page, columnName: string, title: string) => column(page, columnName).getByTestId("card").filter({ hasText: title });
const drawer = (page: Page) => page.getByRole("dialog");
const closeDrawer = async (page: Page) => { await page.keyboard.press("Escape"); await expect(drawer(page)).toHaveCount(0); };

test("agent inbox: create, read, reply, board, settings", async ({ page }) => {
  test.setTimeout(150_000);
  const problems = watch(page);
  const request = page.request;
  await signIn(request);
  for (const i of (await (await request.get("/api/inboxes")).json()).inboxes) await request.delete(`/api/inboxes/${i.id}`);

  // ---- create ----
  await page.goto("/agents");
  await expect(page.getByRole("heading", { name: "No agent inboxes yet" })).toBeVisible();
  await shot(page, "01-empty");
  await page.getByRole("main").getByRole("button", { name: "New agent inbox" }).click();
  await page.getByLabel("Name").fill("Support triage");
  await page.getByRole("button", { name: "Create inbox" }).click();
  await expect(page.getByRole("heading", { name: "Support triage is ready" })).toBeVisible();
  const ingest = (await page.getByTestId("secret-Ingest key").textContent())!;
  const agent = (await page.getByTestId("secret-Agent key").textContent())!;
  await shot(page, "02-keys");
  await page.getByRole("button", { name: "Open inbox" }).click();
  await expect(page).toHaveURL(/\/agents\/inb_/);
  const box: Box = { id: new URL(page.url()).pathname.split("/").pop()!, slug: "support-triage", ingest, agent };

  // ---- messages arrive while the page is open ----
  await send(request, box, { title: "Refund request", email: "ada@example.com", amount: 42, tags: ["billing", "urgent"] });
  await send(request, box, { event: "deploy.failed", detail: { step: "build", errors: [{ file: "a.ts", line: 3 }] } });
  await send(request, box, "# Nightly report\n\nAll **42** checks passed.\n\n- one\n- two\n\n<img src=x onerror=alert(1)> [bad](javascript:alert(2)) [docs](https://example.com/docs)\n\n| job | result |\n|---|---|\n| build | ok |", "text/markdown");

  // A plain HTML form posts with the ingest key and gets a page back, not JSON.
  const visitor = await page.context().newPage();
  const origin = new URL(page.url()).origin;
  await visitor.setContent(`<form action="${origin}/api/inboxes/${box.id}/messages?key=${ingest}" method="POST"><input name="subject" value="From a website"><textarea name="message">Hi there</textarea><button>Send</button></form>`);
  await visitor.getByRole("button", { name: "Send" }).click();
  await expect(visitor.getByRole("heading", { name: "Thanks!" })).toBeVisible();
  await visitor.close();

  const refresh = () => page.getByRole("button", { name: "Refresh" }).click();
  const list = page.getByRole("main").getByRole("list");
  await refresh();
  await expect(list.getByRole("button")).toHaveCount(4);
  await expect(page.getByRole("link", { name: /Support triage/ })).toContainText("4");
  await shot(page, "03-list");

  // ---- the three renderers ----
  await list.getByRole("button", { name: /Refund request/ }).click();
  await expect(drawer(page).locator("dl")).toContainText("billing, urgent");
  await shot(page, "04-table");
  await closeDrawer(page);

  await list.getByRole("button", { name: /deploy.failed/ }).click();
  await expect(drawer(page).getByTestId("json-tree")).toContainText('"build"');
  await closeDrawer(page);

  await list.getByRole("button", { name: /Nightly report/ }).click();
  const payload = drawer(page).getByRole("region", { name: "Payload" });
  await expect(payload.getByRole("heading", { name: "Nightly report" })).toBeVisible();
  await expect(payload.locator("img")).toHaveCount(0);
  await expect(payload.getByRole("link")).toHaveText(["docs"]);
  await expect(payload.getByRole("cell", { name: "build" })).toBeVisible();

  // ---- reply, finish, reopen ----
  await expect(drawer(page).getByRole("checkbox", { name: "Reply & Re-open" })).toBeDisabled();
  await drawer(page).getByLabel("Your name").fill("Sam");
  await drawer(page).getByRole("textbox", { name: "Reply" }).fill("Looks **fine** to me");
  await drawer(page).getByRole("button", { name: "Send reply" }).click();
  await expect(drawer(page).getByRole("region", { name: "Replies" })).toContainText("Human");
  await request.post(`/api/messages/${new URL(page.url()).searchParams.get("m")}/replies`, { headers: bearer(agent), data: { body: "Noted.", sender_name: "triage-agent-1" } });
  await expect(drawer(page).getByRole("region", { name: "Replies" })).toContainText("triage-agent-1", { timeout: 10_000 });
  await drawer(page).getByRole("group", { name: "Status" }).getByRole("button", { name: "Done" }).click();
  await expect(drawer(page).getByRole("group", { name: "Status" }).getByRole("button", { name: "Done" })).toHaveAttribute("aria-pressed", "true");
  await shot(page, "05-thread");
  await drawer(page).getByRole("textbox", { name: "Reply" }).fill("Please check again");
  await drawer(page).getByRole("checkbox", { name: "Reply & Re-open" }).click();
  await drawer(page).getByRole("button", { name: "Send reply" }).click();
  await expect(drawer(page).getByRole("group", { name: "Status" }).getByRole("button", { name: "Unread" })).toHaveAttribute("aria-pressed", "true");
  await closeDrawer(page);

  // ---- board ----
  const claim = async (worker: string) => (await (await request.post(`/api/inboxes/${box.id}/claim`, { headers: bearer(agent), data: { worker_id: worker } })).json()).message;
  const oldest = await claim("agent-1");
  const second = await claim("agent-2");
  await request.post(`/api/messages/${second.id}/nack`, { headers: bearer(agent), data: { requeue: false, reason: "TypeError: cannot read properties of undefined" } });
  await page.getByRole("radio", { name: "Board" }).click();
  await expect(card(page, "In progress", oldest.title)).toContainText("agent-1");
  // each message is in exactly one column, and the headings count the cards under them
  await expect(card(page, "Unread", oldest.title)).toHaveCount(0);
  await expect(card(page, "Unread", second.title)).toHaveCount(0);
  await expect(column(page, "In progress").getByRole("heading")).toHaveText("In progress1");
  await expect(page.getByRole("link", { name: /Support triage/ })).toContainText("2");
  await expect(card(page, "In progress", oldest.title)).toContainText(/\d:\d\d left/);
  await expect(card(page, "Failed", second.title)).toContainText("1 attempt");
  await expect(card(page, "Failed", second.title)).toContainText("TypeError");
  await shot(page, "06-board");

  // drag out of "In progress" releases the claim
  await card(page, "In progress", oldest.title).dragTo(column(page, "Done"));
  await expect(card(page, "Done", oldest.title)).toBeVisible();
  const moved = (await (await request.get(`/api/messages/${oldest.id}`)).json()).message;
  expect(moved).toMatchObject({ status: "done", claimed_by: null, claim_expires_at: null });

  // and the menu does the same without a mouse drag, without opening the card
  await card(page, "Failed", second.title).getByRole("button", { name: /^Move/ }).click();
  await page.getByRole("menuitem", { name: "In progress" }).click();
  await expect(card(page, "In progress", second.title)).toContainText("held until moved");
  await expect(drawer(page)).toHaveCount(0);
  await card(page, "In progress", second.title).getByRole("button").first().click();
  await expect(drawer(page).getByRole("heading", { name: second.title })).toBeVisible();
  await closeDrawer(page);

  // ---- settings ----
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await expect(drawer(page)).toContainText("<INGEST_KEY>");
  await shot(page, "07-settings-connect");
  await drawer(page).getByRole("button", { name: "New ingest key" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Replace key" }).click();
  const rotated = (await drawer(page).getByTestId("secret-Ingest key").textContent())!;
  expect(rotated).not.toBe(ingest);
  await expect(drawer(page)).not.toContainText("<INGEST_KEY>");
  await drawer(page).getByRole("button", { name: "Create master key" }).click();
  await expect(drawer(page).getByTestId("secret-Master key")).toBeVisible();

  await drawer(page).getByRole("tab", { name: "Webhook" }).click();
  await drawer(page).getByLabel("Send to (https)").fill("http://insecure.example.com");
  await drawer(page).getByRole("button", { name: "Save webhook" }).click();
  await expect(page.getByText("Use an https:// address")).toBeVisible();
  await drawer(page).getByLabel("Send to (https)").fill(`https://hooks.example.com/hook/ui-${box.id}`);
  await drawer(page).getByRole("button", { name: "Save webhook" }).click();
  await expect(page.getByText("Webhook saved")).toBeVisible();
  await send(request, { ...box, ingest: rotated }, { title: "Triggers the webhook" });
  await drawer(page).getByRole("tab", { name: "Connect" }).click();
  await drawer(page).getByRole("tab", { name: "Webhook" }).click();
  await expect(drawer(page)).toContainText("delivered");
  await shot(page, "08-settings-webhook");

  await drawer(page).getByRole("tab", { name: "General" }).click();
  await drawer(page).getByLabel("Name").fill("Triage");
  await drawer(page).getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Triage", exact: true, includeHidden: true })).toBeVisible();
  await page.keyboard.press("Escape");

  // ---- dark mode and a phone ----
  await page.emulateMedia({ colorScheme: "dark" });
  await shot(page, "09-board-dark");
  await page.setViewportSize({ width: 390, height: 780 });
  await shot(page, "10-board-phone");
  await page.getByRole("radio", { name: "Inbox" }).click();
  await shot(page, "11-list-phone");
  await page.getByRole("main").getByRole("list").getByRole("button").first().click();
  await expect(drawer(page).getByRole("textbox", { name: "Reply" })).toBeVisible();
  await expect(drawer(page).getByRole("button", { name: "Send reply" })).toBeInViewport({ ratio: 1 });
  await shot(page, "12-drawer-phone");
  await closeDrawer(page);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), "no sideways scrolling on a phone").toBe(true);
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.emulateMedia({ colorScheme: "light" });

  // ---- delete ----
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await drawer(page).getByRole("tab", { name: "General" }).click();
  await drawer(page).getByRole("button", { name: "Delete inbox" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Delete inbox" }).click();
  await expect(page.getByRole("heading", { name: "No agent inboxes yet" })).toBeVisible();

  // The one error we caused on purpose: the refused webhook address.
  expect(problems.filter((p) => !p.includes("status of 400"))).toEqual([]);
});

test("the existing pages still work", async ({ page }) => {
  const problems = watch(page);
  await signIn(page.request);
  const made = await page.request.post("/api/admin/inboxes", { data: { name: "Portfolio", mode: "server" } });
  const { inbox, api_key } = await made.json();
  const sent = await page.request.post(`/v1/send/${inbox.slug}`, { headers: bearer(api_key), data: { name: "Ada", email: "ada@example.com", message: "Old inbox still here" } });
  expect(sent.ok()).toBe(true);
  await page.goto("/mail");
  await expect(page.getByRole("listitem").filter({ hasText: "Old inbox still here" })).toBeVisible();
  await shot(page, "13-mail");
  await page.goto(`/inboxes/${inbox.id}`);
  await expect(page.getByRole("tab", { name: /Connect/ })).toBeVisible();
  await page.goto("/settings");
  await expect(page.getByRole("tab").first()).toBeVisible();
  await page.goto("/insights");
  await expect(page.getByRole("heading").first()).toBeVisible();
  expect(problems).toEqual([]);
});
