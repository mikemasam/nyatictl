import { progress } from "./progress.js";
import chalk from "chalk";
import prompt from "prompt";
import { on } from "node:events";
import { emitKeypressEvents } from "node:readline";
import dotenv from "dotenv";
import { readFileSync, existsSync } from "node:fs";
import { homedir } from "node:os";
import type { ConnectConfig } from "ssh2";
import type { Plan } from "../types.js";

prompt.message = "";
prompt.colors = false;
prompt.delimiter = ":";

let queue = Promise.resolve();
function ask(read: () => Promise<string>) {
  const answer = queue.then(() => progress.prompt(read));
  queue = answer.then(
    () => {},
    () => {},
  );
  return answer;
}

export function askRetry(label: string) {
  return ask(async () => {
    const result = await prompt.get<{ value: string }>([
      {
        name: "value",
        description: chalk.cyan.bold("❯") + "  Retry " + label + "? [y/n]",
        required: true,
      },
    ]);
    return result.value;
  });
}

export function askPassword(
  context: string,
  label: string,
  nonInteractive: boolean,
) {
  const { stdin, stdout } = process;
  if (nonInteractive || !stdin.isTTY || !stdout.isTTY)
    throw new Error(context + " " + label + " requires interactive input");
  const title = label.replace(/^\[sudo\]\s+password/i, "Sudo password");
  return ask(async () => {
    const raw = stdin.isRaw;
    const paused = !stdin.readableFlowing;
    const chars: string[] = [];
    emitKeypressEvents(stdin);
    stdin.setRawMode(true);
    try {
      stdout.write(
        `  ${chalk.cyan.bold("❯")}  ${chalk.bold(context)}${chalk.dim("  ›  ")}${title}: `,
      );
      stdin.resume();
      for await (const [text, key] of on(stdin, "keypress")) {
        if (key.ctrl && (key.name === "c" || key.name === "d")) break;
        if (key.name === "return" || key.name === "enter") {
          if (chars.length) return chars.join("");
          stdout.write("\x07");
        } else if (key.ctrl && key.name === "u") {
          stdout.write("\b \b".repeat(chars.length));
          chars.length = 0;
        } else if (key.name === "backspace" || key.name === "delete") {
          if (chars.pop()) stdout.write("\b \b");
        } else if (
          text &&
          !key.ctrl &&
          !key.meta &&
          !/[\x00-\x1f\x7f]/.test(text)
        ) {
          chars.push(...text);
          stdout.write("*".repeat([...text].length));
        }
      }
      throw new Error("Password entry cancelled");
    } finally {
      chars.length = 0;
      stdin.setRawMode(raw);
      if (paused) stdin.pause();
      stdout.write("\n");
    }
  });
}

function read(file: string, field: string) {
  try {
    return readFileSync(file.replace(/^~\//, homedir() + "/"));
  } catch {
    throw new Error(field + ": cannot read " + file);
  }
}

export function prepare({ server: s, name }: Plan) {
  const credentials = s.credentialsFile ?? ".env";
  const env =
    s.credentialsFile || existsSync(credentials)
      ? dotenv.parse(read(credentials, name + ".credentialsFile"))
      : {};
  function resolve(field: string, value?: string) {
    if (!value?.startsWith("#env")) return value;
    const match = /^#env(\?)?:([a-zA-Z_][a-zA-Z_0-9]*)$/.exec(value);
    if (!match)
      throw new Error(name + "." + field + ": invalid environment reference");
    const key = match[2].startsWith("NYATI_") ? match[2] : "NYATI_" + match[2];
    const result = process.env[key] ?? env[key];
    if (!result && !match[1])
      throw new Error(name + "." + field + ": missing " + key);
    return result || undefined;
  }
  const variables = s.envfile
    ? dotenv.parse(read(s.envfile, name + ".envfile"))
    : {};
  for (const key of Object.keys(variables))
    if (!/^[a-zA-Z_][a-zA-Z_0-9]*$/.test(key))
      throw new Error(name + ".envfile: invalid variable name");
  const auth: ConnectConfig = {};
  if (!s.local) {
    auth.host = resolve("host", s.host);
    auth.username = resolve("username", s.username);
    if (!auth.host || !auth.username)
      throw new Error(name + ": host and username required");
    auth.port = s.port ?? 22;
    if (!s.agent) {
      auth.password = resolve("password", s.password);
      const key = resolve("privateKey", s.privateKey);
      if (key) {
        auth.privateKey = read(key, name + ".privateKey");
        auth.passphrase = resolve("passphrase", s.passphrase);
      }
    }
    const agent = s.agent ?? (!auth.password && !auth.privateKey);
    if (agent) {
      auth.agent =
        agent === true ? process.env.SSH_AUTH_SOCK : resolve("agent", agent);
      if (!auth.agent)
        throw new Error(
          name +
            ".agent: missing SSH agent socket. Set SSH_AUTH_SOCK or configure password, privateKey, or agent: false for a password prompt.",
        );
    }
  }
  return { auth, variables };
}
export type Settings = ReturnType<typeof prepare>;
