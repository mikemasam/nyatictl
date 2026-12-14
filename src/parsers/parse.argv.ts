import yargs from "yargs";
import { hideBin } from "yargs/helpers";

export default async function getArgs() {
  const args = await yargs(hideBin(process.argv))
    .scriptName("nyatictl")
    .usage(
      `Run deployment tasks locally or over SSH.

Usage
  $0 <host> [task] [options]
  $0 all [task] [options]

Omit the task to run all applicable non-library tasks in order.
Use "all" to target every configured host.

Project commands
  $0 init            Create nyati.yml without overwriting it
  $0 validate        Check syntax, task names and host references
  $0 hosts           List host names from your config
  $0 tasks           List configured tasks, including library tasks

Updates
  $0 check-update    Compare the installed version with npm
  --no-update              Skip the automatic check and notification

Built-in scripts
  $0 scripts         List scripts available through extends
  $0 scripts <name>  Print the command without running it`,
    )
    .example("$0 live --dry-run", "Preview tasks for live without connecting")
    .example("$0 live", "Run the full deployment on live")
    .example("$0 live deploy", "Run only the deploy task on live")
    .example("$0 all deploy --parallel 2", "Deploy to two hosts at a time")
    .example("$0 scripts docker.deploy", "Inspect the Docker Compose script")
    .epilog(
      "Use --conf <file> to override the default search for nyati.yaml then nyati.yml.",
    )
    .option("conf", {
      alias: "c",
      type: "string",
      requiresArg: true,
      description: "Use a specific configuration file",
    })
    .option("debug", {
      alias: "d",
      type: "boolean",
      description: "Show output for every task",
    })
    .option("task", {
      alias: "t",
      type: "string",
      requiresArg: true,
      description: "Select a task by name",
    })
    .option("exec", {
      alias: "e",
      type: "string",
      requiresArg: true,
      description: "Select a host by name or use all",
    })
    .option("scripts", {
      alias: "s",
      type: "boolean",
      description: "Add tasks from config files in ./scripts",
    })
    .option("parallel", {
      type: "number",
      requiresArg: true,
      default: 4,
      description: "Maximum hosts running at once",
    })
    .option("dry-run", {
      type: "boolean",
      description: "Preview tasks without connecting",
    })
    .option("non-interactive", {
      type: "boolean",
      description: "Disable prompts and retries for CI",
    })
    .option("update", { type: "boolean", default: true })
    .hide("update")
    .help()
    .alias("help", "h")
    .strictOptions()
    .parserConfiguration({
      "parse-positional-numbers": false,
      "duplicate-arguments-array": false,
    })
    .exitProcess(false)
    .fail((message, err) => {
      throw err ?? new Error(message);
    })
    .parseAsync();
  if (!Number.isSafeInteger(args.parallel) || args.parallel < 1)
    throw new Error("--parallel must be a positive integer");
  if (args._.length > 2 || (args._.length && args.exec !== undefined))
    throw new Error("Usage: nyatictl <host|all> [task]");
  const target = args.exec ?? args._[0]?.toString();
  const listScripts = args.exec === undefined && target === "scripts";
  const info =
    args.exec === undefined && ["validate", "tasks", "hosts"].includes(target);
  const positionalTask = listScripts ? undefined : args._[1]?.toString();
  if (positionalTask !== undefined && args.task !== undefined)
    throw new Error("Specify the task either positionally or with --task");
  const task = args.task ?? positionalTask;
  if (task === "") throw new Error("Missing task name");
  if ((info || listScripts) && task !== undefined)
    throw new Error("Task selection requires a host or all");
  return {
    ...args,
    task,
    listScripts,
    target,
    info,
  };
}
export type Argv = Awaited<ReturnType<typeof getArgs>>;
