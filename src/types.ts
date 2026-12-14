import type { Server, Task } from "./parsers/parse.config.js";

export interface Plan {
  name: string;
  server: Server;
  tasks: Task[];
}
export interface Result {
  code: number | null;
  output: string;
  error?: string;
}
export interface CommandEvents {
  step: (label: string) => void;
  output?: (line: string) => void;
}
export interface Client {
  connect(): Promise<void>;
  disconnect(): void;
  exec(task: Task, events: CommandEvents): Promise<Result>;
}
