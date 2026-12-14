import { randomUUID } from "node:crypto";
import type { Readable, Writable } from "node:stream";
import { stripVTControlCharacters } from "node:util";
import { StringDecoder } from "node:string_decoder";
import { deployCommand, deploySteps } from "../scripts/index.js";
import type { CommandEvents, Plan, Result } from "../types.js";
import type { Task } from "../parsers/parse.config.js";
import { askPassword, type Settings } from "./get.input.js";

function quote(value: string) {
  return "'" + value.replaceAll("'", "'\\''") + "'";
}

// Keep environment uploads off pseudo-terminals, which can echo or truncate input.
export function needsTerminal(task: Task, settings: Settings) {
  return !!task.askpass && !Object.keys(settings.variables).length;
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
  const boundary =
    task.cmd === deployCommand ? "\x1e" + randomUUID() + "\x1f" : undefined;
  const sudo = /^\s*sudo\s+/;
  function withPrompt(cmd: string) {
    if (!task.askpass || (!plan.server.local && needsTerminal(task, settings)))
      return cmd;
    return cmd.replace(sudo, "sudo -S ");
  }

  let cmd = withPrompt(task.cmd);
  if (boundary) {
    // Keep Git off the input channel reserved for sudo. Only rewrite known steps.
    const signal = "printf %s " + quote(boundary) + " >&2";
    cmd = deploySteps
      .map((step) => {
        const command = sudo.test(step)
          ? withPrompt(step)
          : step + " </dev/null";
        return signal + " && " + command + " >&2";
      })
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
  const { script, input, boundary } = command(plan, task, settings);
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
      let asking = false;
      let step = 0;
      const separator = boundary && Buffer.from(boundary);
      let tail: Buffer = Buffer.alloc(0);

      async function handlePrompt(prompt: string) {
        if (asking) return;
        asking = true;
        try {
          const password = await askPassword(
            plan.name + "/" + task.name,
            prompt,
            nonInteractive,
          );
          if (!done) ch.stdin.write(password + "\n");
        } catch {
          fail("Password required. Run interactively to enter it.");
        } finally {
          asking = false;
        }
      }

      // A prompt can arrive across packets and normally has no trailing newline.
      function reader(writer: typeof stdout) {
        let pending = "";
        function flush() {
          if (pending) append(Buffer.from(pending), writer);
          pending = "";
        }
        function receive(data: Buffer) {
          if (!data.length || done) return;
          if (!task.askpass) {
            append(data, writer);
            return;
          }
          pending += data.toString();
          const start =
            Math.max(pending.lastIndexOf("\n"), pending.lastIndexOf("\r")) + 1;
          if (start) {
            append(Buffer.from(pending.slice(0, start)), writer);
            pending = pending.slice(start);
          }
          const prompt = stripVTControlCharacters(pending).trim();
          const requested =
            /^(?:\[sudo\]\s+)?password(?: for [^\r\n]{1,200})?:$/i.test(prompt);
          if (requested) {
            pending = "";
            void handlePrompt(prompt.replace(/:$/, ""));
          } else if (pending.length > 512) flush();
        }
        return { receive, flush };
      }
      const out = reader(stdout);
      const err = reader(stderr);
      ch.onClose((code) => {
        if (tail.length) append(tail);
        out.flush();
        err.flush();
        finish(code);
      });
      const pty = !plan.server.local && needsTerminal(task, settings);
      const { receive, flush } = pty ? out : err;
      if (pty) ch.stderr.on("data", err.receive);
      else ch.stdout.on("data", out.receive);
      // A single SSH packet can contain both a step boundary and a sudo prompt.
      (pty ? ch.stdout : ch.stderr).on("data", (data: Buffer) => {
        if (done) return;
        if (!separator) return receive(data);
        let chunk = Buffer.concat([tail, data]);
        let index;
        while ((index = chunk.indexOf(separator)) >= 0) {
          receive(chunk.subarray(0, index));
          flush();
          (pty ? stdout : stderr)?.();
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
        receive(partial ? chunk.subarray(0, last) : chunk);
      });
      if (input) ch.stdin.write(input);
      if (!task.askpass) ch.stdin.end();
    }
    try {
      start(script, ready, fail);
    } catch {
      fail("could not start command");
    }
  });
}
