import { spawn } from "node:child_process";
import type { Client, CommandEvents, Plan } from "../types.js";
import type { Task } from "../parsers/parse.config.js";
import type { Settings } from "./get.input.js";
import { execute } from "./command.js";

export default class LocalClient implements Client {
  constructor(
    private plan: Plan,
    private settings: Settings,
    private nonInteractive: boolean,
  ) {}
  async connect() {}
  disconnect() {}
  exec(task: Task, events: CommandEvents) {
    return execute(
      this.plan,
      task,
      this.settings,
      this.nonInteractive,
      events,
      (script, ready, fail) => {
        const child = spawn("/bin/sh", ["-c", script], { detached: true });
        child.on("error", () => fail("local command failed"));
        ready({
          stdin: child.stdin,
          stdout: child.stdout,
          stderr: child.stderr,
          onClose: (cb) => child.once("close", cb),
          stop: () => {
            if (child.pid)
              try {
                process.kill(-child.pid, "SIGKILL");
              } catch {
                child.kill("SIGKILL");
              }
          },
        });
      },
      () => {},
    );
  }
}
