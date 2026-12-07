<div align="center">

# TicketBoard

**One inbox for your contact forms, webhooks, scripts and AI agents. No email account in the middle.**
Anything that can POST to a URL lands in your own Cloudflare account. You read it in a dashboard, agents claim it over REST or MCP,
and email or chat alerts are optional.

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/HarshalKudale/ticketboard-temp)

<img src="docs/board-light.png" alt="A TicketBoard inbox as a board" width="49%"> <img src="docs/board-dark.png" alt="The same board in dark mode" width="49%">

</div>

## How it works

You make an **inbox** (*Support*, *Bug reports*, *Nightly jobs*…) and get two keys. There is only one kind of inbox: a form, a
webhook and an agent all post to it the same way.

Each message moves through `unread` → `claimed` → `done` or `failed` and carries a thread of replies. In the dashboard you see an
inbox as a **list** or as a four-column **Board** (drag a card, or use its menu).

| Key | Can | Where it may go |
| --- | --- | --- |
| **Ingest key** | Post messages, nothing else | `Authorization` header, or `?key=` in a URL or public HTML form |
| **Agent key** | Post, read, claim, ack, reply | `Authorization` header only |

You can look both up at any time under *Settings → Keys*, and replace a leaked one there.

A new inbox opens empty with a **Connect this inbox** button (later: **Connect** at the top of the inbox). That page has the
snippets already filled in with the inbox's address and keys, one way of sending at a time: HTML form, your own code,
automations (Zapier, Make, n8n), GitHub, a prompt to paste into an agent, and MCP.

## Sending to an inbox

```bash
curl -X POST https://YOUR-WORKER.workers.dev/api/inboxes/INBOX_ID/messages \
  -H "Authorization: Bearer INGEST_KEY" -H "Content-Type: application/json" \
  -d '{"title":"Nightly report","message":"All 42 checks passed."}'
```

A plain HTML form works too. The sender sees a "Thanks!" page, or your own with `_redirect`:

```html
<form action="https://YOUR-WORKER.workers.dev/api/inboxes/INBOX_ID/messages?key=INGEST_KEY" method="POST">
  <input name="subject">
  <input name="email" type="email">
  <textarea name="message" required></textarea>
  <input name="_gotcha" tabindex="-1" autocomplete="off" style="display:none"> <!-- spam trap -->
  <input type="hidden" name="_redirect" value="https://your-site.com/thanks">
  <button>Send</button>
</form>
```

To use `fetch()` from your website, add the site under *Settings → Protection → Allowed websites*. `_redirect` also only works for
listed websites.

Responses: `201 {"ok":true,"id":"…"}` · `401` bad key · `403` website not allowed or Turnstile failed · `404` unknown inbox ·
`413/415` too large or unknown type · `422` rejected by a filter (the message is safe to show a visitor) · `429` too many (+`Retry-After`).

### GitHub issues

In the repository, *Settings → Webhooks → Add webhook*: use `…/api/inboxes/INBOX_ID/messages?key=INGEST_KEY` as the Payload URL,
`application/json` as the content type, leave *Secret* empty and choose the *Issues* event. Messages are named after the issue
(pull requests and discussions too). GitHub's signature is not checked, so the key in the address is what protects it.

## Protecting a public form

Under *Settings → Protection*. It all applies to the **ingest key** only; agents and MCP are not filtered. Rejected messages are
**not stored**, so there is no spam folder to check.

| Setting | Stops |
| --- | --- |
| **Allowed websites** (exact or `https://*.example.com`) | Other *websites* using your form. **Not** `curl`, which can fake `Origin`. |
| **Spam trap field** (`_gotcha` unless you change it) | Simple form-filling bots, which get a fake success |
| **Cloudflare Turnstile** (your secret) | Scripts that copied the address and key. Your page has to add the widget. |
| **Messages per day** | A slow flood |
| **Content filters** | Required or allowed fields, length, links, words, email domains, IP addresses, HTML tags |

Always on: 20 posts a minute from one address, 60 a minute per key.

## Alerts

Under *Settings → Alerts*, for each new message:

- **Chat and push:** Discord, Slack, Telegram or ntfy, up to 5 per inbox, each with an on/off switch, a **Test** button and
  conditions ("only when `status` is `error`"). Only the services' own addresses are accepted, redirects are never followed, every
  webhook address, token and topic is stored encrypted, and text from strangers can't ping `@everyone`. Topics on ntfy.sh are
  public, so use the generated one.
- **Email copy:** through **Cloudflare Email** or **Resend**, with the same kind of conditions and a **Send test** button. If the
  message has an `email` field, replying goes to that person. Only the instance owner can set this up, because it sends through the
  owner's account.

An alert never affects the sender. A failing one is flagged on the inbox with the service's reason, and is not retried later.

### Email setup

#### With Cloudflare Email

1. **Connect Cloudflare** (about a minute). Click **Create token on Cloudflare**; it opens the token page with the permissions filled in (see your domains, add and list verified addresses, set up domains for sending). The token box is already waiting when you come back (with the link again, in case you closed the tab). Paste the token and the check starts by itself, then you land back on the inbox. The token is stored encrypted in D1 with a random key that is also kept in D1: that keeps it out of the dashboard, logs and ordinary queries, but someone who can read your whole database can read the token, so give it only the permissions listed. A `CF_API_TOKEN` Worker secret also works and takes precedence.
2. **From:** pick one of your Cloudflare domains and a sender name (`contact@example.com`). If the domain isn't onboarded for *Email Sending* yet, one button does it for you (the same as *Email Sending → Onboard Domain*). Cloudflare adds the DNS records itself, which can take a few minutes. A `workers.dev` address can't be a sender, and the domain must use Cloudflare DNS.
3. **To:** pick from your verified addresses or add a new one. On Workers Free, a new address shows *Email needs to be verified*; press **Verify**, Cloudflare emails it a link, then **Check again**. On Workers Paid any address works and there is nothing to verify.

#### With Resend

1. **Connect Resend** (*Account settings → Resend*). Click **Create API key on Resend**, paste the key and it is checked by itself. Use *Full access* so TicketBoard can list your domains; a *Sending access* key also works, you just type the sender domain yourself. A `RESEND_API_KEY` Worker secret works too and takes precedence.
2. **From:** pick a domain that is verified in your Resend account (domains that aren't are marked, with a link to verify them) and a sender name.
3. **To:** any address. Resend doesn't need recipients verified one by one, so there is no verify step.

#### Cloudflare plan

**Which plan are you on?** Under *Account settings → Cloudflare → Your Cloudflare plan* you can pick *Automatic*, *Workers Free* or *Workers Paid*. Automatic asks Cloudflare what the connected account is on; Cloudflare doesn't document a stable way to read that, so it is a best-effort hint, and when it can't tell, TicketBoard assumes Free (the cautious side: it only costs a verification step). Your choice always wins. If a send is refused because an address isn't verified, the inbox's *Settings → Alerts* says what to fix.

> Free plan: sends to verified destination addresses are free and don't count against Email Sending quotas. Sending to *any other* recipient needs Workers Paid.

An email never blocks a message: it goes out after the sender has had their answer.

## Keeping and downloading messages

- **Auto-delete:** done and failed messages are removed after a number of days, counted from when they were last changed. The default
  is 90 (*Account settings → General*), and each inbox can set its own (*Settings → General*). 0 keeps them forever. **Unread and
  claimed messages are never deleted.** The Worker cleans up by itself, at most every 12 h, piggybacking on traffic.
- **Download** one inbox (*Settings → General*) or all of yours (*Account settings → General*) as CSV or JSON, replies included.
  The CSV has one column per field, and cells starting with `=`, `+`, `-` or `@` get a leading `'` so a stranger's text can't run
  as a formula. The file is built in your browser.

## Agents

### REST

```bash
BASE=https://YOUR-WORKER.workers.dev/api
# send: application/json, a form (urlencoded or multipart), text/markdown or text/plain
curl -X POST $BASE/inboxes/INBOX_ID/messages -H "Authorization: Bearer INGEST_KEY" \
  -H "Content-Type: application/json" -H "X-Source: ci" -d '{"title":"Build failed","job":42}'
# take the oldest available message (204 when there is none)
curl -X POST $BASE/inboxes/INBOX_ID/claim -H "Authorization: Bearer AGENT_KEY" -d '{"worker_id":"agent-1","lease_seconds":300}'
# finish it, or give it back (requeue: false marks it failed)
curl -X POST $BASE/messages/MESSAGE_ID/ack  -H "Authorization: Bearer AGENT_KEY" -d '{"worker_id":"agent-1","result":"Fixed"}'
curl -X POST $BASE/messages/MESSAGE_ID/nack -H "Authorization: Bearer AGENT_KEY" -d '{"worker_id":"agent-1","requeue":true,"reason":"busy"}'
# reply on the thread; "reopen": true puts a finished message back in the queue
curl -X POST $BASE/messages/MESSAGE_ID/replies -H "Authorization: Bearer AGENT_KEY" -d '{"sender_name":"agent-1","body":"Done in **abc123**"}'
# look without claiming
curl "$BASE/inboxes/INBOX_ID/messages?status=unread&limit=50" -H "Authorization: Bearer AGENT_KEY"
curl $BASE/messages/MESSAGE_ID -H "Authorization: Bearer AGENT_KEY"
```

- A claim is a **lease**. If it runs out, the next `claim` may hand the message to someone else.
- **Always send `worker_id` with `ack` and `nack`.** Without it, a worker whose lease ran out can still finish a message that another one has since claimed.
- Moving a card to *In progress* by hand holds it with no expiry until you move it again.
- There is no retry limit: a message that is always requeued keeps coming back. Watch `attempts`.

### MCP

The endpoint is `https://YOUR-WORKER.workers.dev/mcp` (Streamable HTTP). Use an inbox's agent key for that one inbox, or create a **master key** (*Connect → MCP* in any inbox) for all of them.

```json
{ "mcpServers": { "ticketboard": { "type": "http", "url": "https://YOUR-WORKER.workers.dev/mcp", "headers": { "Authorization": "Bearer KEY" } } } }
```

Tools: `list_inboxes`, `list_messages`, `get_message`, `claim_next_message`, `reply_to_message`, `ack_message`, `nack_message`, `send_message`.

Message text comes from whoever posted it. The server tells clients to treat it as data, but that is advice to a model, not a guarantee: be careful which tools you give an agent that reads from a public form.

### Webhooks (push)

Under *Settings → Outgoing webhook*, an inbox can `POST` `{ event, inbox_id, message, reply? }` to an `https` address on `message.created` and/or `message.replied`. With a signing secret, check it like this:

```js
const expected = "sha256=" + crypto.createHmac("sha256", SECRET).update(`${headers["x-inbox-timestamp"]}.${rawBody}`).digest("hex");
// compare with headers["x-inbox-signature"] in constant time, and refuse timestamps older than a few minutes
```

One quick retry on a server error, no redirects, no queue of missed deliveries (poll or claim to catch up). The last result is shown in the settings. An agent that subscribes to replies should skip its own (`reply.sender_name`).

## Deploy

1. Click **Deploy to Cloudflare** above. The form lets you name the Worker and D1 database. There are no secrets to enter.
   The database is created during the deploy and the Worker creates its own tables on the first request.
2. Open your Worker URL and **create your account** (email and a password of at least 12 characters). Do it right away: until the
   account exists, whoever opens the page first can claim it.
3. Create an inbox, copy the keys, paste a snippet. No Cloudflare token is needed unless you want email copies.

**Your own domain.** After deploying, add a custom domain to the Worker in the Cloudflare dashboard (Workers → your Worker → Settings → Domains & Routes). Snippets switch to the new address automatically. You can also try putting it in the deploy command field when deploying: `npm run deploy -- --domain forms.example.com` (needs a domain in your Cloudflare account; not verified against the deploy form).

### Deploy from your terminal

```bash
git clone https://github.com/HarshalKudale/ticketboard-temp && cd ticketboard-temp
npm install
npx wrangler login
npm run build && npm run deploy      # creates the D1 database on the first deploy
```

Then open the Worker URL and create your account. Tables are created and upgraded by the Worker itself.

## Self-hosted or cloud

`APP_MODE` decides who can have an account.

| | `selfhosted` (default) | `cloud` |
| --- | --- | --- |
| Accounts | One: yours | An owner, plus the people they invite |
| Sign-up | Closes once your account exists | Invite link only |
| Inboxes and MCP keys | Yours | Each account has its own and can't see anyone else's |
| Instance settings and email copies | You | The owner only |
| Cloudflare Access | Supported | Ignored (accounts are the gate) |

**Cloud mode:** add the Worker variable `APP_MODE` = `cloud`, open the site and create the owner account, then make invites under *Account settings → Invites*. Each link works once, only for the email it was made for, and expires after 7 days. TicketBoard sends no email for this, so you pass the link on yourself.

Set `ADMIN_EMAIL` (either mode) and only that address can create the first account.

This is deliberately basic: there is no email verification, no password reset by email, no way to remove an account from the dashboard, and no per-account quota. Invite people you trust.

## Updating

> **Coming from a version with separate form and webhook inboxes (including ContactMeForReal)?** Updating **deletes those inboxes, their messages, keys and destinations**, and their `/v1/send/…` addresses stop working. Export anything you want to keep first.

The Deploy button copies this project into **your own GitHub account** as a new repository. That copy has no link back to this one, so it doesn't update itself. To get the latest version, run one command in your copy. Apart from that case, your inboxes, messages and settings live in your database and are not touched.

```
git clone https://github.com/<you>/<your-copy>      # once
cd <your-copy>
npm run update
```

It downloads the latest version, lays it over your files, and keeps your Worker name and database. Then review and publish:

```
git diff
git add -A && git commit -m "Update TicketBoard" && git push
```

Pushing rebuilds your Worker, usually within a minute.

- **First time on an older copy:** if `npm run update` says the command doesn't exist, run this once instead, from your project folder: `curl -fsSL https://raw.githubusercontent.com/HarshalKudale/ticketboard-temp/main/scripts/update.mjs | node -`
- **See what would change first:** `npm run update -- --dry-run`
- **Your own edits:** files from the template are replaced by the latest version, and files that no longer exist upstream are removed. `git diff` shows exactly what changed, and `git checkout -- <file>` puts a file back. Keep customisations small, or in files the template doesn't have.
- **What it never touches:** `.github/`, `.dev.vars`, `node_modules`, and your Worker name and database in `wrangler.jsonc`.
- **Needs** git and Node 20 or newer, the same as local development.

## Security

Public form addresses can't be made secret: anything in a browser can be copied. That is why the ingest key can only post.

- Requests are checked against hashes of the keys. An encrypted copy of each inbox key and master key is kept so you can look it
  up in the dashboard; webhook secrets, alert credentials, Turnstile secrets and provider tokens are encrypted the same way. The
  encryption key is in the same database, so someone who can read the whole database can read all of these. Invites are stored
  only as hashes.
- Accounts: salted PBKDF2 password hashes, HMAC-signed `HttpOnly; Secure; SameSite=Strict` sessions bound to the password hash,
  sign-in throttling, same-origin check on dashboard writes, strict CSP. Visitor IP addresses are only stored as a salted HMAC.
- Messages are never turned into HTML: Markdown is formatted without it, only `http(s)` links are clickable, and images become
  links, so opening a message fetches nothing. Email copies escape every value.
- CORS is only sent on the post address, and only to websites you listed.

### Gate the dashboard with Zero Trust

1. Zero Trust → Access → Applications → **Self-hosted**, add your Worker's hostname with an *Allow* policy for you. Copy the **AUD tag**.
2. Forms, webhooks and agents need to get past Access: add **Bypass** applications for `/api/inboxes`, `/api/messages` and `/mcp`. Those paths check their own keys, and the dashboard's requests to them are verified with your Access cookie. (This combination has not been tried against a live Access setup.)
3. In the Worker's *Settings → Variables and Secrets*, add the variables `ACCESS_TEAM_DOMAIN` (e.g. `acme.cloudflareaccess.com`) and `ACCESS_AUD`. They survive redeploys (`keep_vars`).

When both are set the Worker verifies the Access JWT's signature, issuer, audience and expiry on every admin request, and password login is disabled.

## Locked out? Reset a password

If you forgot the owner password, or someone else claimed the instance first, clear it and the setup screen comes back:

```bash
npx wrangler d1 execute DB --remote --command "UPDATE users SET password_hash = NULL WHERE id = 'usr_admin'"
```

Run it from your project folder (it uses the database in `wrangler.jsonc`), and create the account again right away. Inboxes, messages and your Cloudflare connection are kept, and the owner's sessions are signed out.

In cloud mode, an invited person who forgot their password has no reset yet. Removing their account (`DELETE FROM users WHERE email = '...'`) and inviting them again works, but **it also deletes their inboxes and messages**.

## Local development

```bash
npm install
npm run dev                       # Worker :8787 (local D1, simulated email) + dashboard :5173
npm run dev:cloud                 # the same, in cloud mode
npm test && npm run check
npm run e2e                       # browser tests against a throwaway local Worker (first: npx playwright install chromium)
```

Open <http://localhost:5173>. The first screen asks you to create your account, and you're in. The local database lives in `.wrangler/state` and creates its own tables on first request; delete that folder to start fresh.

Locally, `send_email` is simulated: nothing is delivered. Wrangler prints each email in the terminal and writes it to `.wrangler/tmp/email`. Inboxes themselves work fully offline. Pasting a real Cloudflare token in Account settings works locally too: domains and verified addresses come from your real account.

## Layout

```
worker/      Hono Worker: ingest, queue, MCP, auth, alerts, form protection, self-migrating schema
src/         React dashboard (Vite, Tailwind v4, shadcn/ui, TanStack Query)
shared/      Types shared by both
test/, e2e/  Unit tests (real SQLite) and browser tests
```

## Limits worth knowing

- 64 KiB per message. Attachments and file uploads are ignored.
- 60 posts a minute per key (20 from one address on the ingest key), 60 replies a minute per inbox (agents and people counted apart).
- Lists show the newest 100 per status, counts stop at 999+, and the dashboard refreshes every 20–30 s (or press Refresh).
- No search, and no real-time stream: claim on a schedule or use a webhook.
- The Workers Free plan allows 10 ms CPU per request; the password hash cost is modest (20,000 PBKDF2 iterations) for that reason.

MIT licensed.
