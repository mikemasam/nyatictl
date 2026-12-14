import { randomUUID } from "node:crypto";
import type { Readable, Writable } from "node:stream";
import { StringDecoder } from "node:string_decoder";
import { deployCommand, deploySteps } from "../scripts/index.js";
import type { CommandEvents, Plan, Result } from "../types.js";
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
  let cmd = marker
    ? task.cmd.replace(/^\s*sudo\s+/, "sudo -S -p " + quote(marker) + " ")
    : task.cmd;
  // Only instrument known commands. Never parse or print arbitrary shell text.
  const boundary =
    cmd === deployCommand ? "\x1e" + randomUUID() + "\x1f" : undefined;
  if (boundary) {
    // Use one stream for output and boundaries so labels precede their output.
    const signal = "printf %s " + quote(boundary) + " >&2";
    cmd = deploySteps
      .map((step) => signal + " && " + step + " >&2")
      .join(" && ");
  }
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
    boundary,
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

// Preserve split UTF-8 characters and bound partial lines from verbose tools.
function lineWriter(write: (line: string) => void) {
  const decoder = new StringDecoder("utf8");
  let pending = "";
  return (data?: Buffer) => {
    const lines = (
      pending + (data ? decoder.write(data) : decoder.end())
    ).split(/\r\n?|\n/);
    pending = lines.pop() ?? "";
    if (lines.length) write(lines.join("\n"));
    if (pending && (!data || pending.length >= 8192)) {
      write(pending);
      pending = "";
    }
  };
}

export function execute(
  plan: Plan,
  task: Task,
  settings: Settings,
  nonInteractive: boolean,
  events: CommandEvents,
  start: (
    script: string,
    ready: (channel: Channel) => void,
    fail: (error: string) => void,
  ) => void,
  cancel: () => void,
): Promise<Result> {
  const { script, input, marker, boundary } = command(plan, task, settings);
  return new Promise((resolve) => {
    let channel: Channel | undefined;
    let done = false,
      truncated = false;
    let output: Buffer = Buffer.alloc(0);
    const stdout = events.output && lineWriter(events.output);
    const stderr = events.output && lineWriter(events.output);
    function append(data: Buffer, writer = stderr) {
      if (done || !data.length) return;
      if (writer) return writer(data);
      if (output.length + data.length > limit) truncated = true;
      output = Buffer.concat([output, data]).subarray(-limit);
    }
    function finish(code: number | null, error?: string) {
      if (done) return;
      done = true;
      stdout?.();
      stderr?.();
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
        if (tail.length) append(tail);
        if (pending && !sent) append(Buffer.from(pending));
        finish(code);
      });
      ch.stdout.on("data", (data: Buffer) => append(data, stdout));
      let pending = "",
        sent = false;
      // SSH can split or coalesce step boundaries across stderr packets.
      let step = 0;
      const separator = boundary && Buffer.from(boundary);
      let tail: Buffer = Buffer.alloc(0);
      ch.stderr.on("data", async (data: Buffer) => {
        if (done) return;
        if (separator) {
          let chunk = Buffer.concat([tail, data]);
          let index;
          while ((index = chunk.indexOf(separator)) >= 0) {
            append(chunk.subarray(0, index));
            stderr?.();
            events.step(deploySteps[step++]);
            chunk = chunk.subarray(index + separator.length);
          }
          const last = chunk.lastIndexOf(separator[0]);
          const partial =
            last >= 0 &&
            separator
              .subarray(0, chunk.length - last)
              .equals(chunk.subarray(last));
          tail = partial ? chunk.subarray(last) : Buffer.alloc(0);
          append(partial ? chunk.subarray(0, last) : chunk);
          return;
        }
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
