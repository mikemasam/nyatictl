import type clientsManager from "./clients.manager.js";
import type { Config } from "../parsers/parse.config.js";
import type { Argv } from "../parsers/parse.argv.js";
import { ask } from "../lib/get.input.js";
import { parallel } from "./clients.manager.js";

export default async function tasksRunner(
  config: Config,
  manager: ReturnType<typeof clientsManager>,
  args: Argv,
) {
  const { clients } = manager;
  const results = new Map<string, string>();
  let failed = false;
  try {
    await manager.open();
    for (const { name } of config.tasks) {
      const batch = clients.flatMap((entry) => {
        const task = entry.tasks.find((t) => t.name === name);
        return task ? [{ entry, task }] : [];
      });
      await parallel(batch, args.parallel, async ({ entry, task }) => {
        if (failed) return;
        const label = entry.name + "/" + task.name;
        for (;;) {
          console.log("Running " + label);
          const { code, output, error } = await entry.client.exec(task);
          const ok = !error && code === task.expect;
          const status = ok
            ? "OK"
            : "FAILED (" +
              (error ?? "exit " + code + ", expected " + task.expect) +
              ")";
          results.set(label, status);
          if (
            output &&
            (!ok ||
              args.debug ||
              entry.server.output ||
              task.output ||
              task.debug ||
              entry.server.debug)
          )
            console.log("[" + label + "] " + output.trimEnd());
          if (ok) {
            if (task.message) console.log("[" + label + "] " + task.message);
            return;
          }
          console.error(label + " " + status);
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
    console.log("\nDeployment summary");
    for (const { name, tasks } of clients) {
      console.log(
        name +
          ": " +
          tasks
            .map(
              (t) =>
                t.name + " " + (results.get(name + "/" + t.name) ?? "SKIPPED"),
            )
            .join(", "),
      );
    }
  }
}
