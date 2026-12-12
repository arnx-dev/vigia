---
name: vigia
description: Find the lines of a TypeScript/JavaScript project that a vendor API change will break (Stripe, AbacatePay, Resend, Firecrawl, WorkOS, Devin API). Use when the user asks whether a deprecation, sunset, removed endpoint or breaking change affects their code, before upgrading a vendor SDK or pinned API version, when code calls one of these vendors, or to list recent breaking changes of these vendors.
---

# vigia

vigia reads vendor API changelogs every day and keeps each change with the vendor's own sentence and link.
It reads the project's code with the TypeScript parser (it never runs the code, no AI model) and reports
each call a change hits as `file:line`. No affected call, no finding.

## Check the project

From the project root (Node 24 or later):

```sh
npx -y @arnx-dev/vigia --json
```

Exit code: `0` nothing affected, `1` affected calls found, `2` could not check (for example no feed and no cached copy;
the message says why). Do not treat exit 1 as a tool failure.

The JSON has `findings` and `fyi`:

- `findings[]`: `failing` (true = an affected call; false = a heads-up, such as an old pinned API version),
  `reason`, `daysLeft` (days until the vendor's date; negative = already past), `site` (`file`, `line`, `snippet`,
  `sdkMethod` or `method` + `path`, `event`) and `entry` (`vendor`, `date`, `kind`, `quote`, `url`,
  `replacements`, `fields`, `sunset_date`).
- `fyi[]`: vendor changes that touch no call in this project.

## Tell the user

1. Lead with the count of affected calls, grouped by vendor change (`entry.id`).
2. For each change: the vendor and date, the vendor's sentence quoted exactly as `entry.quote` gives it,
   `entry.url`, and how many days are left (or that the date has passed). Then each `file:line` with its snippet.
3. Heads-ups (`failing: false`) go after the affected calls and are not failures.
4. Say what vigia covers: catalogued vendors only, TypeScript/JavaScript only. "No findings" means no affected call
   for those vendors, not that the project is safe from every API change.

Never add a finding vigia did not report, and never change the vendor's quote.

## Fix, when the user asks

Open the line, read the vendor page at `entry.url` for the migration, and change the call (`entry.replacements`
names new endpoints when the vendor gave them; `entry.fields` names the parameters that go away).
Run `npx -y @arnx-dev/vigia` again: the finding must be gone. Do not hide a finding to make the run pass.

## Questions without a project

For "what did Stripe deprecate lately?" read the public feed, https://vigia.arnx.dev/changes.json
(per vendor, each entry has `date`, `kind`, `breaking`, `quote` and `url`). Quote entries as they are.

## Limits

- Files: `.ts .tsx .js .jsx .mjs .cjs .mts .cts`; `node_modules` and `dist` are skipped.
- A client passed around as a function argument or through a context object is not followed.
- For Stripe, only changes its changelog marks as breaking are read.
- More: https://vigia.arnx.dev/llms-full.txt
