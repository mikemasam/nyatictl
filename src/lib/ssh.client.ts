import { progress } from "./progress.js";
import { Client as SSH } from "ssh2";
import type { Client, CommandEvents, Plan } from "../types.js";
import type { Task } from "../parsers/parse.config.js";
import { askPassword, type Settings } from "./get.input.js";
import { execute, needsTerminal } from "./command.js";

export default class SshClient implements Client {
  private client = new SSH();
  constructor(
    private plan: Plan,
    private settings: Settings,
    private nonInteractive: boolean,
  ) {}
  async connect() {
    const auth = this.settings.auth;
    if (!auth.agent && !auth.password && !auth.privateKey)
      auth.password = await askPassword(
        this.plan.name,
        "SSH password",
        this.nonInteractive,
      );
    await new Promise<void>((resolve, reject) => {
      this.client.once("handshake", () => {
        progress.finish(this.plan.name, true, "SSH handshake complete");
        const method = auth.agent
          ? "SSH agent"
          : auth.privateKey
            ? "key"
            : "password";
        progress.start(this.plan.name, "Authenticating · " + method);
      });
      this.client.once("ready", resolve);
      this.client.on("error", () =>
        reject(new Error(this.plan.name + ": SSH connection failed")),
      );
      this.client.once("close", () =>
        reject(new Error(this.plan.name + ": SSH connection closed")),
      );
      this.client.connect({
        ...auth,
        keepaliveInterval: 1000,
        keepaliveCountMax: 30,
      });
    });
  }
  disconnect() {
    this.client.end();
  }
  exec(task: Task, events: CommandEvents) {
    return execute(
      this.plan,
      task,
      this.settings,
      this.nonInteractive,
      events,
      (script, ready, fail) => {
        const pty = needsTerminal(task, this.settings)
          ? { modes: { ECHO: 0 as const } }
          : false;
        this.client.exec(script, { pty }, (err, stream) => {
          if (err) return fail("SSH command failed");
          ready({
            stdin: stream,
            stdout: stream,
            stderr: stream.stderr,
            onClose: (cb) => stream.once("close", cb),
            stop: () => {
              stream.signal("KILL");
              stream.close();
            },
          });
        });
      },
      () => this.client.end(),
    );
  }
}
