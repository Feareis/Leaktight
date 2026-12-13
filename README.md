# Leaktight

**Is your app leaking?** Leaktight tests web apps built with AI (Lovable, Bolt, Cursor, Claude Code…) and finds the mistakes that expose data: secret keys in public code, Supabase tables anyone can read, files published by accident. Each problem comes with a plain explanation and its fix. The app itself is in French, for French-speaking freelancers and agencies, with a GDPR angle.

**Try Leaktight: https://leaktight.leaktight.workers.dev**

## How it works

1. Sign in with GitHub.
2. Add your app's address under "Mes sites".
3. Prove you own it, any one of: a meta tag on the home page, a `/.well-known/leaktight.txt` file, or a DNS TXT record. One proof is enough, and it stays valid.
4. Start the test. The report usually arrives in under a minute, and the page refreshes by itself.

Leaktight only looks at what any visitor can see of your app: it needs no access to your code or your database.

## What the test checks

| Check                         | How                                                                                                                                                                                          |
| ----------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Secrets in public JavaScript  | Stripe, OpenAI, Anthropic, AWS, GitHub, SendGrid keys, Supabase `service_role` / `sb_secret_`, private keys. Keys that are public by design (Supabase anon, Firebase, Stripe `pk_`) are not reported. |
| Readable Supabase tables      | A `HEAD` request with a count: Leaktight knows how many rows are readable without downloading a single one.                                                                                  |
| Exposed files                 | `/.env`, `/.git/config`, source maps. The content is checked, not just the HTTP status: SPAs answer 200 everywhere.                                                                          |
| Security headers              | HSTS, CSP, X-Content-Type-Options, protection against being framed.                                                                                                                         |

## Your data

- Leaktight never downloads the content of your tables: it only counts readable rows.
- Secrets found are masked in the report.
- A report is only visible to the account that ran the test, and is deleted after 30 days.
- You can remove a site or delete your account at any time: your account, sites and reports are then erased right away.
- GitHub sends Leaktight your name, profile picture and email address, nothing else. Leaktight does not store your IP address and loads no third-party scripts or fonts.

## Limits

- 10 tests per account per 24 hours.
- The test covers the most common mistakes, not all of them: a clean report does not prove the app is safe.
- A readable but empty table is not reported: telling "RLS blocks it" from "the table is empty" would require writing to the database.
- Tables are only found through `.from("…")` calls in the loaded JavaScript (60 scripts at most).

## Command line

The same scanner exists as a CLI, to test an app locally or in CI. It needs Node 24 or later.

```sh
pnpm install
pnpm scan https://your-app.com
```

Exit code: `2` if a critical or high-severity issue is found, `1` if the scan is incomplete, `0` otherwise. The CLI accepts any address, local ones included, since it runs on your machine.

> Only test apps you own or are authorized to test.

## Development

Leaktight runs entirely on Cloudflare's free plan: Workers, D1 and Queues, with Hono for the pages and Better Auth for accounts. TypeScript is run directly by Node.

1. Create a GitHub OAuth app (github.com/settings/developers) with the callback URL `http://127.0.0.1:8787/api/auth/callback/github`.
2. Copy `.dev.vars.example` to `.dev.vars` and fill it in.
3. Run:

```sh
pnpm db:local   # create or update the local D1 database
pnpm dev        # http://127.0.0.1:8787
pnpm check      # tsc + Biome (zero warnings) + tests
```
