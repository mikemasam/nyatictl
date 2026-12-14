import { randomUUID } from "node:crypto";
import type { Readable, Writable } from "node:stream";
import type { Plan, Result } from "../types.js";
import type { Task } from "../parsers/parse.config.js";
import { ask, type Settings } from "./get.input.js";

function quote(value: string) {
  return "'" + value.replaceAll("'", "'\\''") + "'";
}

function command(plan: Plan, task: Task, settings: Settings) {
  const steps: string[] = [];
  if (task.dir) steps.push("cd " + quote(task.dir));
  if (plan.server.envpath) {
    const path = plan.server.envpath;
    const file = quote(path.startsWith("/") ? path : "./" + path);
    steps.push(
      "(test -f " +
        file +
        " && test -r " +
        file +
        " || { echo 'Cannot read envpath' >&2; false; })",
      "set -a",
      ". " + file,
      "set +a",
    );
  }
  // Send deployment values through stdin, never in the command line.
  let input = "";
  for (const [key, value] of Object.entries(settings.variables)) {
    input += Buffer.from(value).toString("base64") + "\n";
    steps.push(
      "IFS= read -r __nyati_value",
      key + '=$(printf %s "$__nyati_value" | base64 -d && printf .)',
      "export " + key + '="${' + key + '%.}"',
    );
  }
  const marker =
    task.askpass && /^\s*sudo\s+/.test(task.cmd)
      ? "nyati-" + randomUUID() + ":"
      : undefined;
  const cmd = marker
    ? task.cmd.replace(/^\s*sudo\s+/, "sudo -S -p " + quote(marker) + " ")
    : task.cmd;
  // A setup failure must never satisfy a task's expected nonzero exit code.
  const setup = steps.length
    ? steps.join(" && ") +
      " || exit " +
      (task.expect === 255 ? 254 : 255) +
      "\n"
    : "";
  return {
    script: setup + "(\n" + cmd + "\n)",
    input,
    marker,
  };
}

export interface Channel {
  stdin: Writable;
  stdout: Readable;
  stderr: Readable;
  onClose: (callback: (code: number | null) => void) => void;
  stop: () => void;
}
const limit = 64 * 1024;
export function execute(
  plan: Plan,
  task: Task,
  settings: Settings,
  nonInteractive: boolean,
  start: (
    script: string,
    ready: (channel: Channel) => void,
    fail: (error: string) => void,
  ) => void,
  cancel: () => void,
): Promise<Result> {
  const { script, input, marker } = command(plan, task, settings);
  return new Promise((resolve) => {
    let channel: Channel | undefined;
    let done = false,
      truncated = false;
    let output: Buffer = Buffer.alloc(0);
    function append(data: Buffer) {
      if (output.length + data.length > limit) truncated = true;
      output = Buffer.concat([output, data]).subarray(-limit);
    }
    function finish(code: number | null, error?: string) {
      if (done) return;
      done = true;
      clearTimeout(timer);
      if (error) {
        if (channel) channel.stop();
        else cancel();
      }
      resolve({
        code,
        error,
        output: (truncated ? "[output truncated]\n" : "") + output.toString(),
      });
    }
    const fail = (message: string) => finish(null, message);
    const timer = setTimeout(
      () => fail("timed out after " + task.timeout + " ms"),
      task.timeout,
    );
    function ready(ch: Channel) {
      if (done) {
        ch.stop();
        return;
      }
      channel = ch;
      for (const stream of [ch.stdin, ch.stdout, ch.stderr])
        stream.on("error", () => fail("command stream failed"));
      ch.onClose((code) => {
        if (pending && !sent) append(Buffer.from(pending));
        finish(code);
      });
      ch.stdout.on("data", append);
      let pending = "",
        sent = false;
      ch.stderr.on("data", async (data: Buffer) => {
        if (!marker || sent) {
          append(data);
          return;
        }
        pending += data.toString();
        const lineStart = pending.lastIndexOf("\n") + 1;
        if (lineStart) {
          append(Buffer.from(pending.slice(0, lineStart)));
          pending = pending.slice(lineStart);
        }
        if (!marker.startsWith(pending)) {
          append(Buffer.from(pending));
          pending = "";
          return;
        }
        if (pending !== marker) return;
        sent = true;
        try {
          const password =
            settings.sudoPassword ??
            (await ask(plan.name + " sudo password", nonInteractive));
          if (!done) ch.stdin.end(password + "\n");
        } catch {
          fail("sudo password required; configure sudoPassword");
        }
      });
      if (input) ch.stdin.write(input);
      if (!marker) ch.stdin.end();
    }
    try {
      start(script, ready, fail);
    } catch {
      fail("could not start command");
    }
  });
}
