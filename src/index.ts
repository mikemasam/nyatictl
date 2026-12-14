#!/usr/bin/env node
import { readdirSync } from "node:fs";
import getArgs, { type Argv } from "./parsers/parse.argv.js";
import loadConfig, { configPath } from "./parsers/parse.config.js";
import buildPlan from "./parsers/parse.tasks.js";
import tasksRunner from "./core/tasks.runner.js";
import { scripts } from "./scripts/index.js";
import initConfig from "./init.js";
import { checkUpdate } from "./lib/update.js";

async function run(args: Argv) {
  if (args.target === "init" && args.exec === undefined) {
    if (args.conf !== undefined || args.dryRun || args.task || args.scripts)
      throw new Error("Usage: nyatictl init");
    initConfig();
    return 0;
  }
  if (args.listScripts) {
    const name = args._[1]?.toString();
    if (name === undefined) console.log([...scripts.keys()].join("\n"));
    else {
      const script = scripts.get(name);
      if (!script) throw new Error("Unknown built-in script: " + name);
      console.log(script.cmd);
    }
    return 0;
  }
  const file = configPath(args.conf);
  const config = loadConfig(file);
  if (args.scripts)
    for (const script of readdirSync("./scripts")) {
      config.tasks.push(...loadConfig("./scripts/" + script).tasks);
    }
  const plan = buildPlan(config, args, file);
  if (args.info) {
    if (args.target === "hosts")
      console.log(Object.keys(config.hosts).join("\n"));
    if (args.target === "tasks")
      console.log(config.tasks.map((t) => t.name).join("\n"));
    if (args.target === "validate") console.log("Configuration valid");
    return 0;
  }
  if (args.dryRun) {
    for (const item of plan)
      console.log(
        item.name + ": " + item.tasks.map((t) => t.name).join(" -> "),
      );
    return 0;
  }
  return tasksRunner(config, plan, args);
}

async function main() {
  const args = await getArgs();
  if (("help" in args && args.help) || ("version" in args && args.version))
    return 0;
  if (args.target === "check-update" && args.exec === undefined) {
    if (args.task || args.dryRun || !args.update)
      throw new Error("Usage: nyatictl check-update");
    console.log(await checkUpdate(true));
    return 0;
  }
  const interactive =
    process.stdout.isTTY && process.stdin.isTTY && !process.env.CI;
  if (!interactive || !args.update || args.nonInteractive) return run(args);

  const update = checkUpdate().catch(() => undefined);
  const code = await run(args);
  if (code === 0) {
    void update.then((notice) => {
      if (notice) console.log(notice);
    });
  }
  return code;
}

try {
  process.exitCode = await main();
} catch (err) {
  console.error(err instanceof Error ? err.message : "Deployment failed");
  process.exitCode = 1;
}
