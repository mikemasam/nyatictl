import type { Task } from "../parsers/parse.config.js";

type Script = Pick<Task, "cmd"> & Partial<Omit<Task, "name" | "cmd">>;

const pull = "git pull";
const down = "docker compose down";
const up = "docker compose up -d --build";

export const scripts: ReadonlyMap<string, Script> = new Map([
  ["git.pull", { cmd: pull }],
  ["docker.down", { cmd: down }],
  ["docker.up", { cmd: up }],
  ["docker.deploy", { cmd: [pull, down, up].join(" && ") }],
]);
