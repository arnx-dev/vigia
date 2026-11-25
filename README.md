# vigia

vigia reads vendor API changelogs (through Firecrawl) and stores each change with its quote from the page.
It then looks for affected calls in your code and reports `file:line`. No matching call, no finding.
Breaking changes fail `scan`, the PR check and open issues.

## Run from source (no npm package yet)

```sh
git clone https://github.com/arnx-dev/vigia.git
cd vigia && npm ci && npm run build
cd /path/to/your/project
node /path/to/vigia/dist/cli.js scan
```

Below, `vigia` = `node /path/to/vigia/dist/cli.js`.

## Quick start

1. Nothing to configure: vigia watches the catalogued vendors your code calls (SDK import, API host or pinned version).
   To choose them yourself, add `.vigia/config.yaml`; vigia then names any vendor the code calls that the list leaves out.

   ```yaml
   vendors: [stripe, abacatepay]
   ```

2. Add the `FIRECRAWL_API_KEY` secret to the repository and copy `templates/vigia-watch.yml` into `.github/workflows/`.
   It runs daily, commits only `.vigia/changes` and opens issues for affected calls.
   Or run it locally: `FIRECRAWL_API_KEY=... vigia watch` (at most 20 extractions per vendor and run; `--max-extracts N` changes that; `--since YYYY-MM-DD` skips older entries; it ends with `credits used`).

3. Copy `templates/vigia-pr.yml` into `.github/workflows/`. On every PR it runs `vigia pr` over the diff, comments on the PR and fails only on new affected calls.

4. Optional, a lock that keeps the old call from coming back:

   ```sh
   npm i -D @arnx-dev/arnx@0.1.7
   npx arnx setup
   npx arnx approve
   vigia lock <id>      # the id is shown by scan, the PR comment and issues
   npx arnx check
   ```

   `vigia pr` runs `arnx check` too.

To get the affected calls by email, add the `RESEND_API_KEY` secret and the commented step in `templates/vigia-watch.yml`, or run `RESEND_API_KEY=... vigia email --to you@example.com --from "vigia <vigia@your-domain>"` (the sender must be on a domain verified in Resend).

Each call is mailed once, and again when its deadline is 30, 14, 7, 3 and 1 days away; `--all` sends everything again. The record is `.vigia/sent.json` (hashes only, no addresses): commit it so the next run sees it. With `--authors` each call goes to whoever last changed its line (`git blame`), and `--to` gets the calls whose author has no usable address, such as a GitHub no-reply address. In the Action that is `email-authors: true`, and the checkout needs `fetch-depth: 0`.

Locally: `vigia scan` (exits 1 if any call is affected), `vigia scan --json`, `vigia report --out site/index.html`.

The templates use `arnx-dev/vigia@main` (pin a tag or SHA once released). An optional workflow with `command: report` publishes the page to GitHub Pages (see the vigia-demo repository).

## What vigia reads in your code

- SDK calls, also when the client is created in one file and imported in another, returned by a function, or kept on a class.
- Direct calls to the vendor's API host: `fetch`, `.get/.post(...)`, clients made with a base URL (`axios.create({ baseURL })`), and your own wrapper functions that take the path as a parameter.
- Webhook handlers: event names in `case "invoice.paid":`, comparisons, lists and handler maps, in files that name the vendor. A changelog entry that removes or changes an event hits them.
- Pinned API versions.

Only changes that ask something of your code are reported: removed, deprecated, sunset or breaking. Additions and fixes are counted in the FYI line.

## Pinned API version

An old pinned version (`apiVersion: "2024-06-20"`) shows as a heads-up, never a failure. To lock it, `vigia lock <id> --version`.

## Limits

- Locks run under vitest or jest (with neither, `node:test`).
- TS/JS only: `.ts .tsx .js .jsx .mjs .cjs .mts .cts`.
- Catalogued vendors only (`vendors/`): Stripe, AbacatePay, Resend, Firecrawl, WorkOS, Devin API. For Stripe only entries its changelog marks as breaking are read.
- A client passed around as a function argument or through a context object is not followed.
- Locks read source text.
