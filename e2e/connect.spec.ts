import { expect, test, type Page } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { bearer, shot, signIn, watch } from "./helpers";

// Everything here is done with what the page shows, so a snippet that doesn't work fails the run.
test("connect: every way in works as written, at any time", async ({ page }) => {
  test.setTimeout(120_000);
  const problems = watch(page);
  const request = page.request;
  await signIn(request);
  for (const i of (await (await request.get("/api/inboxes")).json()).inboxes) await request.delete(`/api/inboxes/${i.id}`);

  await page.goto("/inboxes?new=1");
  await page.getByLabel("Name").fill("Front door");
  await shot(page, "40-new-inbox-dialog");
  await page.getByRole("button", { name: "Create inbox" }).click();
  await expect(page.getByRole("heading", { name: "It's empty" })).toBeVisible();
  await expect(page.getByText("Connect this inbox to start receiving")).toBeVisible();
  await shot(page, "41-empty-inbox");
  const inboxUrl = page.url();
  await page.getByRole("link", { name: "Connect this inbox" }).click();
  await expect(page.getByRole("heading", { name: "Connect Front door" })).toBeVisible();

  const main = page.getByRole("main");
  const open = async (name: string, shotName: string) => {
    await page.getByRole("navigation", { name: "Ways to connect" }).getByRole("link", { name }).click();
    await expect(main.getByRole("heading", { level: 2, name })).toBeVisible();
    await shot(page, shotName);
  };
  const code = async (i = 0) => (await main.locator("pre").nth(i).textContent())!;
  const value = async (label: string) => (await main.getByTestId(`copy-${label}`).textContent())!;
  const titles = async () => {
    const id = inboxUrl.split("/").pop()!;
    const list = await (await request.get(`/api/inboxes/${id}/messages?limit=100`)).json();
    return list.messages.map((m: { title: string }) => m.title) as string[];
  };

  // ---- HTML form: paste it into a page and submit ----
  await expect(main.getByRole("heading", { level: 2, name: "HTML form" })).toBeVisible();
  await shot(page, "42-connect-form");
  const visitor = await page.context().newPage();
  await visitor.setContent(await code());
  await visitor.getByPlaceholder("Subject").fill("Via the form");
  await visitor.locator("textarea").fill("Hello");
  await visitor.getByRole("button", { name: "Send" }).click();
  await expect(visitor.getByRole("heading", { name: "Thanks!" })).toBeVisible();
  await visitor.close();

  // a website added here is saved at once
  const allowed = async () => (await (await request.get(`/api/inboxes/${inboxUrl.split("/").pop()}`)).json()).inbox.allowed_origins;
  await main.getByLabel("Your website").fill("https://example.com");
  await main.getByLabel("Your website").press("Enter");
  await expect.poll(allowed).toEqual(["https://example.com"]);

  // ---- code: run the curl command in a shell ----
  await open("From your code", "43-connect-code");
  expect(execFileSync("sh", ["-c", await code(0)]).toString()).toContain('"ok":true');

  // ---- automations ----
  await open("Automations", "44-connect-automation");
  const [header, headerValue] = (await value("Header")).split(": ");
  expect((await request.post(await value("URL"), { headers: { [header]: headerValue }, data: { title: "Via a header" } })).status()).toBe(201);
  expect((await request.post(await value("Webhook URL"), { data: { title: "Via the address" } })).status()).toBe(201);

  // ---- GitHub ----
  await page.getByRole("navigation", { name: "Ways to connect" }).getByRole("link", { name: "GitHub" }).click();
  await expect(main.getByRole("heading", { level: 2, name: "GitHub issues" })).toBeVisible();
  await shot(page, "45-connect-github");
  const hook = await value("Payload URL");
  const github = (data: object) => request.post(hook, { headers: { "User-Agent": "GitHub-Hookshot/abc", "X-GitHub-Event": "issues" }, data });
  expect((await github({ zen: "Design for failure.", hook_id: 7 })).status()).toBe(201);
  expect((await github({ action: "opened", issue: { title: "Crash on save", body: "steps".repeat(2000) } })).status()).toBe(201);

  // ---- agent prompt: do what it says with what it contains ----
  await open("Agent prompt", "46-connect-agent");
  const prompt = await code();
  const key = /^Key: (\S+)$/m.exec(prompt)![1];
  const claimUrl = /POST (\S+\/claim)$/m.exec(prompt)![1];
  const claimed = await (await request.post(claimUrl, { headers: bearer(key), data: { worker_id: "agent-1", lease_seconds: 600 } })).json();
  const messageUrl = (end: string) => new RegExp(`POST (\\S+/api/messages/)<message id>/${end}`).exec(prompt)![1] + `${claimed.message.id}/${end}`;
  expect((await request.post(messageUrl("replies"), { headers: bearer(key), data: { sender_name: "agent-1", body: "On it" } })).status()).toBe(201);
  expect((await request.post(messageUrl("ack"), { headers: bearer(key), data: { worker_id: "agent-1", result: "Answered" } })).status()).toBe(200);

  // ---- MCP: connect with the shown config ----
  await open("MCP", "47-connect-mcp");
  await main.getByRole("tab", { name: "Other clients (JSON)" }).click();
  const server = Object.values(JSON.parse(await code()).mcpServers)[0] as { url: string; headers: Record<string, string> };
  const rpc = async (headers: Record<string, string>) =>
    request.post(server.url, { headers: { ...headers, Accept: "application/json, text/event-stream" }, data: { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "list_inboxes", arguments: {} } } });
  expect(await (await rpc(server.headers)).text()).toContain("front-door");
  await main.getByRole("button", { name: "Create master key" }).click();
  const master = await value("Master key");
  expect(await (await rpc(bearer(master))).text()).toContain("front-door");

  // ---- back in the inbox, what was sent is there without pressing anything ----
  await main.getByRole("link", { name: "Front door" }).click();
  await expect(page).toHaveURL(inboxUrl);
  await expect(main.getByRole("list").getByRole("button", { name: /Crash on save \(opened\)/ })).toBeVisible({ timeout: 5_000 });
  expect(await titles()).toEqual(expect.arrayContaining(["Via the form", "Hello", "Via a header", "Via the address", "GitHub webhook connected", "Crash on save (opened)"]));

  // ---- a later visit, in a fresh page load, still has the keys ----
  await main.getByRole("link", { name: "Connect" }).click();
  await page.goto(`${inboxUrl}/connect?via=keys`);
  expect(await value("Agent key")).toBe(key);
  await shot(page, "48-connect-keys");
  await page.reload();
  expect(await value("Agent key")).toBe(key);
  await open("MCP", "49-connect-mcp-later");
  expect(await value("Master key")).toBe(master);
  const stored = await page.evaluate(() => JSON.stringify([{ ...localStorage }, { ...sessionStorage }]));
  for (const secret of [key, master]) expect(stored).not.toContain(secret);

  // ---- phone and dark ----
  await page.emulateMedia({ colorScheme: "dark" });
  await open("Agent prompt", "50-connect-agent-dark");
  await page.setViewportSize({ width: 390, height: 780 });
  const fits = async (where: string) =>
    expect(await page.evaluate(() => [...document.querySelectorAll("main *")].every((e) => e.closest("pre, code") || e.getBoundingClientRect().right <= window.innerWidth + 1)), `${where} fits a phone`).toBe(true);
  for (const via of ["form", "code", "automation", "github", "agent", "mcp", "keys"]) {
    await page.goto(`${inboxUrl}/connect?via=${via}`);
    await expect(main.getByRole("heading", { level: 2 })).toBeVisible();
    await shot(page, `51-phone-${via}`);
    await fits(via);
  }

  expect(problems).toEqual([]);
});
