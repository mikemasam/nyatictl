import type { Config, Task } from "./parse.config.js";
import type { Argv } from "./parse.argv.js";
import type { Plan } from "../types.js";

function render(
  config: Config,
  host: string,
  task: Task,
  release: number,
): Task {
  function expand(value: string, field: string): string {
    return value.replace(/\$\{([a-z_]*)\}/g, (_, key: string) => {
      if (key === "appname") return config.appname;
      if (key === "host") return host;
      if (key === "release_version") return String(release);
      if (key === "dir" && config.dir) return expand(config.dir, "dir");
      if (
        config.params &&
        Object.prototype.hasOwnProperty.call(config.params, key)
      )
        return String(config.params[key] || "");
      throw new Error(
        "tasks." +
          task.name +
          "." +
          field +
          ": unresolved template parameter " +
          key,
      );
    });
  }
  return {
    ...task,
    cmd: expand(task.cmd, "cmd"),
    dir: expand(task.dir ?? config.dir ?? "", "dir"),
    message: task.message && expand(task.message, "message"),
    timeout: task.timeout ?? config.timeout,
  };
}

export default function buildPlan(
  config: Config,
  args: Argv,
  file: string,
): Plan[] {
  const names = new Set<string>();
  const errors: string[] = [];
  for (const [i, t] of config.tasks.entries()) {
    if (names.has(t.name))
      errors.push("tasks." + i + ".name: duplicate task " + t.name);
    names.add(t.name);
    for (const h of t.hosts ?? [])
      if (!Object.prototype.hasOwnProperty.call(config.hosts, h))
        errors.push("tasks." + i + ".hosts: unknown host " + h);
  }
  if (errors.length)
    throw new Error(errors.map((e) => file + ": " + e).join("\n"));
  if (args.info) return [];
  if (!args.target) throw new Error("Select a host or all");
  if (
    args.target !== "all" &&
    !Object.prototype.hasOwnProperty.call(config.hosts, args.target)
  )
    throw new Error("Unknown host: " + args.target);
  if (args.task && !names.has(args.task))
    throw new Error("Unknown task: " + args.task);
  const release = Date.now();
  const plan: Plan[] = [];
  for (const [name, server] of Object.entries(config.hosts)) {
    if (args.target !== "all" && name !== args.target) continue;
    const tasks = config.tasks.filter(
      (t) =>
        (args.task ? t.name === args.task : !t.lib) &&
        (!t.hosts || t.hosts.includes(name)),
    );
    if (!tasks.length) continue;
    try {
      plan.push({
        name,
        server,
        tasks: tasks.map((t) => render(config, name, t, release)),
      });
    } catch (err) {
      throw new Error(
        file + ": " + (err instanceof Error ? err.message : "template error"),
      );
    }
  }
  if (!plan.length) throw new Error("No tasks match the selected host(s)");
  return plan;
}
