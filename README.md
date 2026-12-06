<div align="center">

# ContactMeForReal

**Contact forms → your verified inbox, on Cloudflare's free plan.**
One-click deploy. Per-form mappings, D1 history, spam protection, analytics.

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/HarshalKudale/ContactMeForReal)

<img src="docs/overview-light.png" alt="Dashboard overview" width="49%"> <img src="docs/overview-dark.png" alt="Dashboard overview, dark mode" width="49%">

</div>

## Why this exists

Cloudflare Email Service can send from a Worker on the **free plan — to verified destination addresses only**.
That restriction is useless for newsletters, but it is exactly right for the most common email on the internet:
*"someone filled in the contact form on my site, tell me about it."* You control the receiving end; the sender can be anyone.

ContactMeForReal is a self-hosted template for that. You deploy it into **your own** Cloudflare account — there is no shared
service, no third party and no SaaS in the middle.

## What you get

- **Mappings** — one per workflow (contact form, support request, bug report…). Each has its own sender address on your domain, its own verified receiver, its own callers, limits and filters.
- **Ingest API** — `POST /v1/send/:slug`, accepts JSON, `application/x-www-form-urlencoded` or `multipart/form-data` (so a plain HTML `<form>` works).
- **Every submission stored in D1** and visible in the dashboard: payload, status (sent / failed / filtered / honeypot), Cloudflare error code, origin, country, timing. Resend failed ones with a click.
- **Guided setup** — a five-step timeline (form, sender, inbox, test, live). A 6-digit code emailed to your inbox proves it works before the form goes live.
- **Analytics** — overall and per mapping: volume over time, delivery rate, blocked spam, top origins/countries/errors.
- **shadcn/ui dashboard** with light/dark mode.

## Deploy

1. Click **Deploy to Cloudflare** above. The form lets you name the Worker and D1 database. There are no secrets to enter.

   Everything else is set up from the dashboard (your password on first launch, retention under *Settings*) or, for Zero Trust, as Worker variables afterwards — see [Zero Trust](#gate-the-dashboard-with-zero-trust).
   The D1 database is created during the deploy, and the Worker creates its own tables on the first request (no migration step to run; `migrations/` stays the source of truth). Old records are purged by the Worker itself (at most every 12 h, piggybacking on traffic) — no cron needed.
2. Open your Worker URL. Three short steps run in order:

   **Choose your password** — the first screen asks you to pick a password (at least 12 characters). Do it right after deploying: until a password is set, whoever opens the page first chooses it. That's safe in the sense that an unclaimed dashboard has no Cloudflare token and can't do anything, but you'd be locked out of your own instance, so don't leave it open. The password is stored as a salted hash in your D1 database, not as a Worker secret, and you can change it any time under *Settings → Password*.

   **Connect Cloudflare** (about a minute) — click **Create token on Cloudflare**. After you paste the token, a live checklist runs four real steps: check the token, save it encrypted, fetch your domains, fetch your verified inboxes. The link opens Cloudflare's token page with the permissions already filled in (see your domains, add and list inboxes, and set up domains for sending). Click **Continue to summary**, then **Create Token**, copy it, and paste it back. If a permission is missing it tells you which one. The token is stored encrypted in D1 with a random key that is also kept in D1: that keeps it out of the dashboard, logs and ordinary queries, but someone who can read your whole database can read the token, so give it only the permissions listed. Changing your dashboard password doesn't affect it. (A `CF_API_TOKEN` Worker secret also works and takes precedence.)

   **Your first form** — a five-step timeline:
   1. **Your form** — name it and enter your website.
   2. **Sender** — pick a domain from your account and choose the sender address.
   3. **Inbox** — pick a verified inbox, or add one (Cloudflare emails it a link).
   4. **Test** — we email a 6-digit code to the inbox; type it in.
   5. **Live** — copy the snippet into your site.

   The sender step sets the domain up for sending for you (the same as *Email Sending → Onboard Domain* in Cloudflare) using the token you connected, which is why the token needs the *Email Sending: Edit* permission. If the token can't, or you'd rather do it yourself, the step links to Cloudflare, and the test tells you if the domain still isn't ready. Cloudflare adds the DNS records itself; it can take a few minutes before the test works.

**Which domain can send?** Mail is sent through Cloudflare Email Service, so the sender address must be on a domain you've onboarded under *Email Sending* in your Cloudflare account, and Cloudflare's docs say you must be using Cloudflare DNS for it. A domain registered elsewhere should work once you add it to Cloudflare and point its nameservers there (Cloudflare's docs don't spell this case out). There is no default sender: without a domain you can't send (a `workers.dev` address can't be a sender), though you can still deploy and explore the dashboard. Receivers can be any inbox you verify; it doesn't need to be on your domain.

**Your own domain.** After deploying, *Settings → Your address → Use your own domain* opens the Worker's domain settings in Cloudflare. Forms and snippets switch to the new address automatically. You can also try putting it in the deploy command field when deploying: `npm run deploy -- --domain forms.example.com` (needs a domain in your Cloudflare account; not verified against the deploy form).

> Free plan: sends to verified destination addresses are free and don't count against Email Sending quotas. Sending to *any other* recipient needs Workers Paid — this template deliberately only ever sends to the receiver you confirmed.

## Updating

The Deploy button copies this project into **your own GitHub account** as a new repository. That copy has no link back to this one, so it doesn't update itself. To get the latest version, run one command in your copy. Your forms, messages and settings live in your database and are not touched.

```
git clone https://github.com/<you>/<your-copy>      # once
cd <your-copy>
npm run update
```

It downloads the latest version, lays it over your files, and keeps your Worker name and database. Then review and publish:

```
git diff
git add -A && git commit -m "Update ContactMeForReal" && git push
```

Pushing rebuilds your Worker, usually within a minute.

- **First time on an older copy:** if `npm run update` says the command doesn't exist, run this once instead, from your project folder: `curl -fsSL https://raw.githubusercontent.com/HarshalKudale/ContactMeForReal/main/scripts/update.mjs | node -`
- **See what would change first:** `npm run update -- --dry-run`
- **Your own edits:** files from the template are replaced by the latest version, and files that no longer exist upstream are removed. `git diff` shows exactly what changed, and `git checkout -- <file>` puts a file back. Keep customisations small, or in files the template doesn't have.
- **What it never touches:** `.github/`, `.dev.vars`, `node_modules`, and your Worker name and database in `wrangler.jsonc`.
- **Needs** git and Node 20 or newer, the same as local development.

## Calling a mapping

A mapping is either **browser** (public form) or **server** (your backend). Pick per mapping.

### Server mode — API key

Keys are generated by the dashboard, shown once, and stored only as SHA-256 hashes. Rotate by creating a new key before revoking the old one.

```bash
curl -X POST https://YOUR-WORKER.workers.dev/v1/send/support \
  -H "Authorization: Bearer cmfr_…" \
  -H "Content-Type: application/json" \
  -d '{"name":"Ada","email":"ada@example.com","message":"Hello!"}'
```

### Browser mode — static sites

```html
<form action="https://YOUR-WORKER.workers.dev/v1/send/contact" method="POST">
  <input name="name" required>
  <input name="email" type="email" required>
  <textarea name="message" required></textarea>
  <input name="website" tabindex="-1" autocomplete="off" style="position:absolute;left:-9999px"> <!-- honeypot -->
  <input type="hidden" name="_redirect" value="https://your-site.com/thanks">
  <button>Send</button>
</form>
```

…or `fetch()` with JSON from your own JS. `_redirect` only works for URLs on an allowed origin.

### Responses

`200 {"ok":true,"id":"…"}` · `401` bad key · `403` origin/paused/Turnstile · `404` unknown mapping · `413/415` bad payload ·
`422 {"error":{"code","message"}}` filter rejected (validation messages are safe to show users) · `429` rate/daily limit (+`Retry-After`) · `502` delivery failed (details in the dashboard).

## Security model

Public form endpoints can't be made "secret" — anything in a browser can be copied. So the layers are honest about what they stop:

| Layer | Stops | Mode |
| --- | --- | --- |
| **API key** (hashed, per mapping, revocable) | Anyone without your backend's secret | server |
| **Origin allow-list + CORS** (exact or `https://*.example.com`, never `*`) | Other *websites* and browsers embedding your endpoint. **Not** `curl`, which can fake `Origin`. | browser |
| **Honeypot field** | Naive form-filling bots (they get a fake success; it's stored, never emailed) | browser |
| **Cloudflare Turnstile** (per-mapping secret) | Scripts that copied the endpoint from dev tools — the only control that does | browser |
| **Rate limits** — per visitor/key + daily cap | Floods | both |
| **Filters** — required/allowed fields, max length, max links, keywords, email-domain and IP blocklists | Spam content | both |
| **Sanitisation** | Header injection (CR/LF stripped from subject/names), HTML injection (every value escaped), prototype pollution, oversized bodies (64 KiB / 50 fields), bidi/control characters | both |
| **From = your domain, submitter in Reply-To** | DMARC failures / spoofing | both |
| **Receiver confirmation code** | Pointing a mapping at an inbox you can't read; changing sender/receiver re-requires it | both |

Dashboard: salted PBKDF2 password hash in D1, HMAC-signed `HttpOnly; Secure; SameSite=Strict` session bound to that hash (changing the password logs everyone else out), a first-password-wins setup (an unclaimed instance has no token and can't act on anything), login throttling, same-origin check on writes, strict CSP. IP addresses are stored only as a salted HMAC. Rate-limited and unauthenticated requests are not stored (they'd amplify an attack into D1 writes).

### Gate the dashboard with Zero Trust

1. Zero Trust → Access → Applications → **Self-hosted**, add your Worker's hostname with an *Allow* policy for you. Copy the **AUD tag**.
2. Add a second application for `YOUR-WORKER.workers.dev/v1` with a **Bypass** policy, so your forms keep working.
3. In the Worker's *Settings → Variables and Secrets*, add the variables `ACCESS_TEAM_DOMAIN` (e.g. `acme.cloudflareaccess.com`) and `ACCESS_AUD`. They survive redeploys (`keep_vars`).

When both are set the Worker verifies the Access JWT's signature, issuer, audience and expiry on every admin request, and password login is disabled.

## Locked out? Reset the password

If someone else set the password first, or you forgot it, clear it and the setup screen comes back:

```bash
npx wrangler d1 execute DB --remote --command "DELETE FROM settings WHERE key = 'admin_password_hash'"
```

Run it from your project folder (it uses the database in `wrangler.jsonc`). Your forms, messages and Cloudflare connection are kept, and every existing session is signed out.

## Local development

```bash
npm install
npm run dev                       # Worker :8787 (local D1, simulated email) + dashboard :5173
npm test && npm run check
```

Open <http://localhost:5173>. The first screen asks you to pick a password, and you're in. The local database lives in `.wrangler/state` and creates its own tables on first request; delete that folder to start fresh.

Locally, `send_email` is simulated: nothing is delivered. Wrangler prints each message in the terminal, including the 6-digit confirmation code from the test step, and writes it to `.wrangler/tmp/email`. Pasting a real Cloudflare token on the Connect page works locally too: domains and inboxes come from your real account.

## Layout

```
worker/      Hono Worker: ingest, admin API, auth, filters, mail, self-migrating schema
src/         React dashboard (Vite, Tailwind v4, shadcn/ui, Recharts, TanStack Query)
shared/      Types shared by both
migrations/  D1 schema
```

## Limits worth knowing

- Cloudflare's per-zone burst limits still apply to sends to verified addresses.
- The Workers Free plan allows 10 ms CPU/request; the code avoids heavy hashing for that reason (hence the modest PBKDF2 cost on the password hash, 20,000 iterations).
- Attachments/file uploads are intentionally ignored.

MIT licensed.
