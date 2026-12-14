import type { Task } from "../parsers/parse.config.js";

type Script = Pick<Task, "cmd"> & Partial<Omit<Task, "name" | "cmd">>;

const pull = "git pull";
const down = "sudo docker compose down";
const up = "sudo docker compose up -d --build";

export const deploySteps = [pull, down, up] as const;
export const deployCommand = deploySteps.join(" && ");

export const scripts: ReadonlyMap<string, Script> = new Map([
  ["git.pull", { cmd: pull }],
  ["docker.down", { cmd: down, askpass: true }],
  ["docker.up", { cmd: up, askpass: true }],
  ["docker.deploy", { cmd: deployCommand, askpass: true }],
]);
