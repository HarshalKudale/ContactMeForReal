import { expect, test, type Page } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { bearer, makeInbox, send, shot, signIn, sinkHits, SINK, watch, type Box } from "./helpers";

const column = (page: Page, name: string) => page.getByRole("region", { name, exact: true });
const card = (page: Page, columnName: string, title: string) => column(page, columnName).getByTestId("card").filter({ hasText: title });
const drawer = (page: Page) => page.getByRole("dialog");
/** A section's heading in the settings panel (its name, then a line of summary). */
const section = (page: Page, name: string) => drawer(page).getByRole("button", { name: new RegExp(`^${name}`) });
const closeDrawer = async (page: Page) => { await page.keyboard.press("Escape"); await expect(drawer(page)).toHaveCount(0); };

test("inbox: create, read, reply, board, settings", async ({ page }) => {
  test.setTimeout(150_000);
  const problems = watch(page);
  const request = page.request;
  await signIn(request);
  for (const i of (await (await request.get("/api/inboxes")).json()).inboxes) await request.delete(`/api/inboxes/${i.id}`);

  // ---- create ----
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "No inboxes yet" })).toBeVisible();
  await shot(page, "01-empty");
  await page.getByRole("main").getByRole("button", { name: "New inbox" }).click();
  await page.getByLabel("Name").fill("Support triage");
  await page.getByRole("button", { name: "Create inbox" }).click();
  // straight into the new, empty inbox
  await expect(page).toHaveURL(/\/inboxes\/inb_[^/?]+$/);
  await expect(drawer(page)).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "It's empty" })).toBeVisible();
  const id = new URL(page.url()).pathname.split("/").pop()!;
  const { ingest_key: ingest, agent_key: agent } = await (await request.get(`/api/inboxes/${id}/keys`)).json();
  const box: Box = { id, slug: "support-triage", ingest, agent };
  await shot(page, "02-new-inbox");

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
  await section(page, "Keys").click();
  await expect(drawer(page).getByTestId("copy-Ingest key")).toHaveText(ingest);
  await expect(drawer(page).getByTestId("copy-Agent key")).toHaveText(agent);
  await shot(page, "07-settings-keys");
  await drawer(page).getByRole("button", { name: "Replace ingest key" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Replace key" }).click();
  await expect(drawer(page).getByTestId("copy-Ingest key")).not.toHaveText(ingest);
  const rotated = (await drawer(page).getByTestId("copy-Ingest key").textContent())!;

  await section(page, "Outgoing webhook").click();
  await drawer(page).getByLabel("Send to (https)").fill("http://insecure.example.com");
  await drawer(page).getByRole("button", { name: "Save webhook" }).click();
  await expect(page.getByText("Use an https:// address")).toBeVisible();
  await drawer(page).getByLabel("Send to (https)").fill(`https://hooks.example.com/hook/ui-${box.id}`);
  await drawer(page).getByRole("button", { name: "Save webhook" }).click();
  await expect(page.getByText("Webhook saved")).toBeVisible();
  await send(request, { ...box, ingest: rotated }, { title: "Triggers the webhook" });
  await section(page, "Keys").click();
  await section(page, "Outgoing webhook").click();
  await expect(drawer(page)).toContainText("delivered");
  await shot(page, "08-settings-webhook");

  await section(page, "General").click();
  await drawer(page).getByLabel("Name", { exact: true }).fill("Triage");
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
  await drawer(page).getByRole("button", { name: "Delete inbox" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Delete inbox" }).click();
  await expect(page.getByRole("heading", { name: "No inboxes yet" })).toBeVisible();

  // The one error we caused on purpose: the refused webhook address.
  expect(problems.filter((p) => !p.includes("status of 400"))).toEqual([]);
});

test("alerts, form protection, auto-delete and download", async ({ page }) => {
  test.setTimeout(150_000);
  const problems = watch(page);
  const request = page.request;
  await signIn(request);
  for (const i of (await (await request.get("/api/inboxes")).json()).inboxes) await request.delete(`/api/inboxes/${i.id}`);
  const box = await makeInbox(request, "Contact form");
  await page.goto(`/inboxes/${box.id}`);
  const settings = drawer(page);
  const open = (name: string) => section(page, name).click();
  const openSettings = () => page.getByRole("button", { name: "Settings", exact: true }).click();
  const origin = new URL(page.url()).origin;

  // ---- a push alert ----
  await openSettings();
  await open("Alerts");
  await settings.getByRole("button", { name: "Add destination" }).click();
  const add = settings.getByRole("form", { name: "Add a destination" });
  await expect(page.getByRole("dialog")).toHaveCount(1); // the form is in the panel, not on top of it
  await add.getByLabel("Where to?").click();
  await page.getByRole("option", { name: /ntfy/ }).click();
  await add.getByRole("button", { name: "Generate" }).click();
  const topic = await add.getByLabel("Topic").inputValue();
  await add.getByRole("button", { name: "Add destination" }).click();
  await expect(add).toHaveCount(0);
  await settings.getByRole("button", { name: "Test", exact: true }).click();
  await expect(page.getByText("Test sent")).toBeVisible();
  await expect.poll(async () => (await sinkHits(request)).filter((h) => h.body.includes(topic)).length).toBe(1);

  // ---- email copies: connect Resend on the way and come straight back ----
  await settings.getByRole("switch", { name: "Email a copy of each message" }).click();
  await settings.getByText("Resend", { exact: true }).click();
  await settings.getByRole("link", { name: "Configure Resend" }).click();
  await expect(page).toHaveURL(/\/settings\?tab=resend/);
  await page.getByRole("button", { name: "I already have a key" }).click();
  await page.locator("#resend-key").fill("re_" + "e2e".repeat(12));
  await expect(page).toHaveURL(/settings=alerts/, { timeout: 20_000 });
  await expect(settings.getByRole("radio", { name: /Resend/ })).toBeChecked();
  await expect(settings.getByRole("switch", { name: "Email a copy of each message" })).toBeChecked();
  await settings.getByRole("combobox", { name: "From domain" }).click();
  await page.getByRole("option", { name: "example.com" }).click();
  await settings.getByLabel("Send copies to").fill("me@example.org");
  await settings.getByRole("button", { name: "Add", exact: true }).click();
  await settings.getByRole("button", { name: "Save email" }).click();
  await expect(page.getByText("Email copies saved")).toBeVisible();
  await settings.getByRole("button", { name: "Send test" }).click();
  await expect(page.getByText("Test email sent")).toBeVisible();
  await expect(settings).toContainText(/Last email .*: sent/);
  await shot(page, "30-alerts");

  // ---- form protection, checked with a real browser on another origin ----
  const site = await page.context().newPage();
  await site.goto(`${SINK}/site`);
  const fromSite = (body: object) =>
    site.evaluate(async ([url, key, data]) => {
      try {
        const r = await fetch(url as string, { method: "POST", headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" }, body: data as string });
        return r.status;
      } catch {
        return "blocked";
      }
    }, [`${origin}/api/inboxes/${box.id}/messages`, box.ingest, JSON.stringify(body)] as const);
  expect(await fromSite({ message: "before the site is allowed" })).toBe("blocked");

  await open("Protection");
  await settings.getByLabel("Allowed websites", { exact: true }).fill(SINK);
  await settings.getByLabel("Allowed websites", { exact: true }).press("Enter");
  await settings.getByText("Content filters").click();
  await settings.getByLabel("Required fields").fill("email");
  await settings.getByLabel("Required fields").press("Enter");
  await settings.getByRole("button", { name: "Save protection" }).click();
  await expect(page.getByText("Protection saved")).toBeVisible();
  await shot(page, "31-protection");

  expect(await fromSite({ message: "no email" })).toBe(422);
  expect(await fromSite({ email: "bot@example.com", _gotcha: "filled" })).toBe(201);
  expect(await fromSite({ email: "visitor@example.com", message: "From the website" })).toBe(201);
  await site.close();
  await expect.poll(async () => (await sinkHits(request)).filter((h) => h.url === "/emails" && h.body.includes("From the website")).length).toBe(1);
  await expect.poll(async () => (await sinkHits(request)).filter((h) => h.body.includes(topic) && h.body.includes("From the website")).length).toBe(1);

  await page.goto(`/inboxes/${box.id}/connect?via=github`);
  await expect(page.getByRole("main").last()).toContainText("required fields turned on");
  await page.goto(`/inboxes/${box.id}/connect?via=form`);
  await expect(page.getByRole("main").last()).toContainText(`name="_gotcha"`);
  await expect(page.getByRole("main").last()).toContainText(SINK);
  await page.goto(`/inboxes/${box.id}?settings=general`);

  // ---- auto-delete and download ----
  await settings.getByLabel("Delete finished messages after (days)").fill("30");
  await settings.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByText("Saved", { exact: true })).toBeVisible();
  const [file] = await Promise.all([page.waitForEvent("download"), settings.getByRole("button", { name: "Download" }).click()]);
  const csv = await readFile((await file.path())!, "utf8");
  expect(file.suggestedFilename()).toMatch(/^ticketboard-contact-form-.*\.csv$/);
  expect(csv).toContain("From the website");
  expect(csv).not.toContain("bot@example.com");
  await shot(page, "32-general");
  expect((await (await request.get(`/api/inboxes/${box.id}`)).json()).inbox.retention_days).toBe(30);

  // ---- the link in an alert opens that message ----
  const email = (await sinkHits(request)).find((h) => h.url === "/emails" && h.body.includes("From the website"))!;
  const link = new RegExp(`/inboxes/${box.id}\\?m=msg_\\w+`).exec(email.body)![0];
  await page.goto(link);
  await expect(drawer(page)).toContainText("visitor@example.com");
  await page.keyboard.press("Escape");

  // ---- on a phone ----
  await page.setViewportSize({ width: 390, height: 780 });
  for (const [name, file] of [["Alerts", "33-alerts-phone"], ["Protection", "34-protection-phone"], ["General", "35-general-phone"]]) {
    await page.goto(`/inboxes/${box.id}?settings=${name.toLowerCase()}`);
    await expect(section(page, name)).toHaveAttribute("aria-expanded", "true");
    await shot(page, file);
    expect(await settings.evaluate((d) => d.scrollWidth <= d.clientWidth + 1), `${name} fits a phone`).toBe(true);
  }
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.emulateMedia({ colorScheme: "dark" });
  await page.goto("/settings");
  await expect(page.getByRole("button", { name: "Download" })).toBeVisible();
  await shot(page, "36-account-dark");

  expect(problems).toEqual([]);
});

test("all inboxes, the account menu, and no screen that scrolls by accident", async ({ page }) => {
  test.setTimeout(120_000);
  const problems = watch(page);
  const request = page.request;
  await signIn(request);
  for (const i of (await (await request.get("/api/inboxes")).json()).inboxes) await request.delete(`/api/inboxes/${i.id}`);
  const sales = await makeInbox(request, "Sales");
  const ops = await makeInbox(request, "Operations");
  await send(request, sales, { title: "Quote wanted" });
  await send(request, ops, { title: "Disk almost full" });

  // ---- everything from every inbox, first in the sidebar and where you land ----
  await page.goto("/");
  await expect(page).toHaveURL(/\/inboxes$/);
  await expect(page.getByRole("heading", { name: "All inboxes" })).toBeVisible();
  const rows = page.getByRole("main").getByRole("list").getByRole("button");
  await expect(rows).toHaveText([/Disk almost full.*Operations/, /Quote wanted.*Sales/]);
  const sidebar = page.locator('[data-slot="sidebar-content"]').getByRole("link");
  await expect(sidebar).toHaveText(["All inboxes2", "New inbox", "Sales1", "Operations1"]);
  await shot(page, "60-all-inboxes");
  await rows.first().click();
  await drawer(page).getByRole("group", { name: "Status" }).getByRole("button", { name: "Done" }).click();
  await closeDrawer(page);
  await expect(rows).toHaveText([/Quote wanted/]);
  await page.getByRole("radio", { name: "Board" }).click();
  await expect(card(page, "Done", "Disk almost full")).toContainText("Operations");
  await shot(page, "61-all-board");
  await page.getByRole("radio", { name: "Inbox" }).click();

  // ---- the account menu is pinned to the bottom ----
  const account = page.getByRole("button", { name: "Account menu" });
  const box = (await account.boundingBox())!;
  expect(box.y + box.height).toBeGreaterThan(700);
  await account.click();
  await expect(page.getByRole("menuitem")).toHaveText(["Account settings", "Log out"]);
  await shot(page, "62-account-menu");
  await page.getByRole("menuitem", { name: "Account settings" }).click();
  await expect(page).toHaveURL(/\/settings$/);

  // ---- nothing scrolls that has a known size ----
  // Every box that actually shows a scrollbar, anywhere on the page.
  const scrollbars = () => page.evaluate(() => [...document.querySelectorAll("*")].filter((e) => {
    const s = getComputedStyle(e);
    const y = e === document.documentElement ? "auto" : s.overflowY;
    const x = e === document.documentElement ? "auto" : s.overflowX;
    return (/auto|scroll/.test(y) && e.scrollHeight > e.clientHeight + 1) || (/auto|scroll/.test(x) && e.scrollWidth > e.clientWidth + 1);
  }).map((e) => e.outerHTML.slice(0, 120)));
  for (const [width, height] of [[1280, 720], [1440, 900]]) {
    await page.setViewportSize({ width, height });
    for (const via of ["form", "code", "automation", "github", "agent", "mcp", "keys"]) {
      await page.goto(`/inboxes/${sales.id}/connect?via=${via}`);
      await expect(page.getByRole("heading", { level: 2 })).toBeVisible();
      await shot(page, `63-connect-${via}-${height}`);
      expect(await scrollbars(), `connect ${via} at ${width}x${height}`).toEqual([]);
      // and nothing is cut off, apart from a snippet that offers to show the rest
      const cut = await page.getByTestId("pane").evaluate((p) => [...p.children].some((c) => c.getBoundingClientRect().bottom > window.innerHeight + 1));
      expect(cut, `connect ${via} at ${width}x${height} fits`).toBe(false);
    }
    for (const tab of ["general", "access", "resend"]) {
      await page.goto(`/settings?tab=${tab}`);
      await expect(page.getByRole("navigation", { name: "Settings sections" })).toBeVisible();
      expect(await scrollbars(), `settings ${tab} at ${width}x${height}`).toEqual([]);
    }
  }
  await page.setViewportSize({ width: 1280, height: 720 });

  // ---- a short snippet is shown whole; the long prompt is only a preview, and opens whole in a panel ----
  await page.goto(`/inboxes/${sales.id}/connect?via=form`);
  await expect(page.locator("pre")).toContainText("</form>");
  await expect(page.getByRole("button", { name: "View all" })).toHaveCount(0);
  await page.goto(`/inboxes/${sales.id}/connect?via=agent`);
  await expect(page.getByRole("button", { name: "View all" })).toBeVisible();
  expect((await page.locator('[data-slot="code-block"]').boundingBox())!.height).toBeLessThanOrEqual(720 * 0.4 + 1);
  await page.getByRole("button", { name: "View all" }).click();
  await expect(drawer(page).locator("pre")).toContainText("## Rules");
  await shot(page, "64-view-all");
  await closeDrawer(page);

  // ---- the settings panel keeps its size, whichever section is open ----
  await page.goto(`/inboxes/${sales.id}?settings=general`);
  const size = async () => { const b = (await drawer(page).boundingBox())!; return [Math.round(b.width), Math.round(b.height)]; }; // whole pixels: mid slide-in it measures 576.00006
  await expect(section(page, "General")).toHaveAttribute("aria-expanded", "true");
  const first = await size();
  await drawer(page).getByLabel("Description").fill("typed but not saved");
  for (const name of ["Keys", "Alerts", "Protection", "Outgoing webhook"]) {
    await section(page, name).click();
    await expect(section(page, name)).toHaveAttribute("aria-expanded", "true");
    expect(await size()).toEqual(first);
    await shot(page, `65-settings-${name.split(" ")[0].toLowerCase()}`);
  }
  await section(page, "General").click();
  await expect(drawer(page).getByLabel("Description")).toHaveValue("typed but not saved");
  await section(page, "General").click();
  await shot(page, "66-settings-folded");
  await closeDrawer(page);

  // ---- on a phone the sidebar gets out of the way ----
  await page.setViewportSize({ width: 390, height: 780 });
  await page.goto("/inboxes");
  await page.getByRole("button", { name: "Toggle Sidebar" }).first().click();
  await shot(page, "67-phone-sidebar");
  await page.getByRole("dialog").getByRole("link", { name: /Sales/ }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Sales" })).toBeVisible();

  expect(problems).toEqual([]);
});
