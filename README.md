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

1. Add `.vigia/config.yaml` to your project:

   ```yaml
   vendors: [stripe, abacatepay]
   ```

2. Add the `FIRECRAWL_API_KEY` secret to the repository and copy `templates/vigia-watch.yml` into `.github/workflows/`.
   It runs daily, commits only `.vigia/changes` and opens issues for affected calls.
   Or run it locally: `FIRECRAWL_API_KEY=... vigia watch` (at most 20 extractions per vendor and run; `--max-extracts N` changes that; it ends with `credits used`).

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

Locally: `vigia scan` (exits 1 if any call is affected), `vigia scan --json`, `vigia report --out site/index.html`.

The templates use `arnx-dev/vigia@main` (pin a tag or SHA once released). An optional workflow with `command: report` publishes the page to GitHub Pages (see the vigia-demo repository).

## Pinned API version

An old pinned version (`apiVersion: "2024-06-20"`) shows as a heads-up, never a failure. To lock it, `vigia lock <id> --version`.

## Limits

- Locks run under vitest or jest (with neither, `node:test`).
- TS/JS only: `.ts .tsx .js .jsx .mjs .cjs .mts .cts`.
- Catalogued vendors only (`vendors/`).
- Locks read source text.
