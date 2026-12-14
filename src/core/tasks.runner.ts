import { performance } from "node:perf_hooks";
import clientsManager, { parallel } from "./clients.manager.js";
import type { Config } from "../parsers/parse.config.js";
import type { Argv } from "../parsers/parse.argv.js";
import type { Plan } from "../types.js";
import { ask } from "../lib/get.input.js";
import {
  header,
  elapsed,
  progress,
  summary,
  type Outcome,
} from "../lib/progress.js";

export default async function tasksRunner(
  config: Config,
  plan: Plan[],
  args: Argv,
) {
  const start = performance.now();
  const results = new Map<string, Outcome>();
  header(config.appname, plan);
  const manager = clientsManager(plan, args.parallel, !!args.nonInteractive);
  let failed = false;
  let connected = false;
  try {
    await manager.open();
    connected = true;
    for (const { name } of config.tasks) {
      const batch = manager.clients.flatMap((entry) => {
        const task = entry.tasks.find((t) => t.name === name);
        return task ? [{ entry, task }] : [];
      });
      await parallel(batch, args.parallel, async ({ entry, task }) => {
        if (failed) return;
        const host = entry.name;
        const label = host + "/" + task.name;
        const position = entry.tasks.indexOf(task) + 1;
        const title = `[${position}/${entry.tasks.length}] ${task.name}`;
        const stream =
          args.debug ||
          entry.server.output ||
          task.output ||
          task.debug ||
          entry.server.debug;
        const taskStart = performance.now();
        let attempt = 0;
        for (;;) {
          attempt++;
          const heading = title + (attempt > 1 ? " · attempt " + attempt : "");
          let step = "";
          progress.start(host, heading);
          const { code, output, error } = await entry.client.exec(task, {
            step(command) {
              if (step) progress.finish(host, true);
              step = heading + " › " + command;
              progress.start(host, step);
            },
            output: stream ? (line) => progress.output(label, line) : undefined,
          });
          const ok = !error && code === task.expect;
          results.set(label, { ok, duration: elapsed(taskStart) });
          if (!ok && output) progress.output(label, output.trimEnd());
          const detail = ok
            ? ""
            : " FAILED (" +
              (error ?? "exit " + code + ", expected " + task.expect) +
              ")";
          progress.finish(host, ok, (step || heading) + detail);
          if (ok) {
            if (task.message) progress.output(label, task.message);
            return;
          }
          if (
            task.retry &&
            !args.nonInteractive &&
            process.stdin.isTTY &&
            /^y(es)?$/i.test(
              await ask("Retry " + label + "? [y/n]", false, false),
            )
          )
            continue;
          failed = true;
          return;
        }
      });
      if (failed) break;
    }
    return failed ? 1 : 0;
  } finally {
    progress.stop();
    manager.close();
    summary(plan, results, start, connected);
  }
}
