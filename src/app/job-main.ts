#!/usr/bin/env node
// The process that reads one repository. Started by the server with the job on stdin and a bare environment.
import { tmpdir } from "node:os";
import { defaultRun } from "../run.js";
import { runJob, type Job, type JobSettings } from "./jobs.js";

let text = "";
for await (const chunk of process.stdin) text += chunk;
const { job, token, s } = JSON.parse(text) as { job: Job; token: string; s: JobSettings };
const findings = await runJob(job, {
  s,
  token,
  run: defaultRun,
  fetch,
  now: new Date(),
  tmp: process.env.VIGIA_JOB_TMP || tmpdir(),
  log: (line) => process.stdout.write(line + "\n"),
});
process.stdout.write(`RESULT ${JSON.stringify({ findings })}\n`);
