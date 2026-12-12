# vigia for Claude Code

One skill: when you ask whether a vendor's API change affects your code, Claude runs [vigia](https://vigia.arnx.dev/en)
on the project and explains each affected call with the vendor's own sentence, its link and the days left.

```
/plugin marketplace add arnx-dev/vigia
/plugin install vigia@vigia
```

It runs `npx @arnx-dev/vigia` (Node 24 or later). vigia reads your code with the TypeScript parser and never runs it;
the vendor changes come from its public feed, https://vigia.arnx.dev/changes.json.
