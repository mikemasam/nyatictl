import { progress } from "./progress.js";
import prompt from "prompt";
import dotenv from "dotenv";
import { readFileSync, existsSync } from "node:fs";
import { homedir } from "node:os";
import type { ConnectConfig } from "ssh2";
import type { Plan } from "../types.js";

let queue = Promise.resolve();
export function ask(
  label: string,
  nonInteractive: boolean,
  hidden = true,
): Promise<string> {
  if (nonInteractive || !process.stdin.isTTY)
    throw new Error(label + " requires interactive input");
  const answer = queue.then(async () => {
    const result = await progress.prompt(() =>
      prompt.get<{ value: string }>([
        { name: "value", description: label, required: true, hidden },
      ]),
    );
    return result.value;
  });
  queue = answer.then(
    () => {},
    () => {},
  );
  return answer;
}

function read(file: string, field: string) {
  try {
    return readFileSync(file.replace(/^~\//, homedir() + "/"));
  } catch {
    throw new Error(field + ": cannot read " + file);
  }
}

export function prepare({ server: s, name, tasks }: Plan) {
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
  const sudoPassword = tasks.some((t) => t.askpass)
    ? resolve("sudoPassword", s.sudoPassword)
    : undefined;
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
  return { auth, variables, sudoPassword };
}
export type Settings = ReturnType<typeof prepare>;
