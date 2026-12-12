# vigia

vigia tells you which lines of your code a vendor's API change will break, before it breaks.

It reads vendor API changelogs every day and keeps each change with the vendor's own sentence.
It then looks for affected calls in your code and reports `file:line`. No matching call, no finding.
Reading the code uses the TypeScript parser: no model, no network, the same result every time.

## Use it

**GitHub App (one click).** Install [vigia-watch](https://github.com/apps/vigia-watch) and pick repositories. You get:

- an issue for each vendor change that hits your code, mentioning who last changed the line;
- a check on every pull request, which fails only for affected calls the pull request adds.

No key, no workflow file. The App reads your code and never runs it.

**CLI.** In a project:

```sh
vigia
```

It downloads the changes vigia knows about ([the feed](https://vigia.arnx.dev/changes.json)), checks the project and exits 1 if any call is affected.
Nothing is written into the project. `vigia --json` prints the findings as JSON.

Run it with npx (Node 24 or later), or install it:

```sh
npx @arnx-dev/vigia            # in your project
npm i -g @arnx-dev/vigia       # then: vigia
```

**Claude Code.** Add the plugin, then ask Claude whether a vendor's API change affects your code:

```
/plugin marketplace add arnx-dev/vigia
/plugin install vigia@vigia
```

Claude runs `npx @arnx-dev/vigia` on the project and explains each affected call with the vendor's own sentence.

**GitHub Action.** If you prefer to run it on your own GitHub Actions instead of installing the App:

```sh
vigia init     # writes .github/workflows/vigia.yml
```

That one file checks pull requests and, once a day, opens issues. It needs no key.
The workflow uses `arnx-dev/vigia@main` (pin a tag or SHA once released).

## Options

- **Which vendors.** vigia checks the catalogued vendors your code calls (SDK import, API host or pinned version).
  To choose them yourself, add `.vigia/config.yaml`; vigia then names any vendor the code calls that the list leaves out.

  ```yaml
  vendors: [stripe, abacatepay]
  ```

- **Mail from the App.** Add an address to `.vigia/config.yaml` on the default branch and the App mails the affected calls there:

  ```yaml
  email: dev@example.com
  ```

  Each call is mailed once, and again when its deadline is 30, 14, 7, 3 and 1 days away.

- **Mail from the Action or the CLI, with your own Resend account.** Uncomment the mail lines in the workflow, or run
  `RESEND_API_KEY=... vigia email --to you@example.com --from "vigia <vigia@your-domain>"` (the sender must be on a domain verified in Resend).
  The record of what was sent is `.vigia/sent.json` (hashes only, no addresses): commit it so the next run sees it; `--all` sends everything again.
  With `--authors` each call goes to whoever last changed its line (`git blame`), and `--to` gets the calls whose author has no usable address.

- **A lock that keeps the old call from coming back** (CLI and Action):

  ```sh
  npm i -D @arnx-dev/arnx@0.1.7
  npx arnx setup
  npx arnx approve
  vigia lock <id>      # the id is shown by vigia and in the pull request comment
  npx arnx check
  ```

  `vigia pr` runs `arnx check` too.

- **Without the feed.** Set `VIGIA_FEED_URL=off` and vigia uses only the project's own `.vigia/changes`.
  When the feed cannot be reached, plain `vigia` uses its last copy and says how old it is; with no copy it exits 2.
  The unattended commands (`pr`, `issues`, `email`) then say that nothing was checked and let the run pass.

- **A report page.** `vigia report --out site/index.html`; a workflow with `command: report` publishes it to GitHub Pages (see the vigia-demo repository).

## Run your own watch

You do not need this: the feed is kept up to date for everyone. To read the changelogs yourself, with your own Firecrawl key:

```sh
FIRECRAWL_API_KEY=... vigia watch
```

It stores the changes in `.vigia/changes` (commit them); a project with that directory uses it instead of the feed.
At most 20 extractions per vendor and run (`--max-extracts N`); `--since YYYY-MM-DD` skips older entries; it ends with `credits used`.
`templates/vigia-watch.yml` runs it daily on GitHub Actions and commits the result.

## Run the server yourself

The App's server is in `src/app/`: it receives GitHub webhooks, checks each repository in a separate process with a time limit,
runs the daily watch under a credit cap and serves the feed. `deploy/` has a systemd unit, a Caddy config, the list of settings
(`vigia.env.example`) and the App's settings (`app-manifest.json`). Start it with `npm run app`.
The machine needs Node 24, `git` and the GitHub CLI (`gh`).
With `TELEGRAM_BOT_TOKEN` and `TELEGRAM_CHAT_ID` set, the server sends you a Telegram message each time the App is installed or removed.

## What vigia reads in your code

- SDK calls, also when the client is created in one file and imported in another, returned by a function, or kept on a class.
- Direct calls to the vendor's API host: `fetch`, `.get/.post(...)`, clients made with a base URL (`axios.create({ baseURL })`), and your own wrapper functions that take the path as a parameter.
- Webhook handlers: event names in `case "invoice.paid":`, comparisons, lists and handler maps, in files that name the vendor. A changelog entry that removes or changes an event hits them.
- Pinned API versions.

Only changes that ask something of your code are reported: removed, deprecated, sunset or breaking. Additions and fixes are counted in the FYI line.

## Pinned API version

An old pinned version (`apiVersion: "2024-06-20"`) shows as a heads-up, never a failure. To lock it, `vigia lock <id> --version`.

## Limits

- TS/JS only: `.ts .tsx .js .jsx .mjs .cjs .mts .cts`.
- Catalogued vendors only (`vendors/`): Stripe, AbacatePay, Resend, Firecrawl, WorkOS, Devin API. For Stripe only entries its changelog marks as breaking are read.
- A client passed around as a function argument or through a context object is not followed.
- The App skips repositories over 200 MB and gives each check 120 seconds.
- Directories named `node_modules` or `dist` are not read, at any depth.
- The App cannot check a repository whose base or default branch name has characters other than letters, digits and `_ . / -`.
- The App ignores a repository's own `.vigia/changes` and `.vigia/vendors`, and reads `.vigia/config.yaml` from the default branch only.
- Locks run under vitest or jest (with neither, `node:test`), and read source text.
