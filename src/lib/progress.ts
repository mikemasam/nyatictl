import type { Plan } from "../types.js";
import chalk, { Chalk } from "chalk";
import { performance } from "node:perf_hooks";
import { stripVTControlCharacters } from "node:util";

const frames = "⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏";
const terminal =
  process.stdout.isTTY && !process.env.CI && process.env.TERM !== "dumb";
const colors = terminal ? chalk : new Chalk({ level: 0 });

export function elapsed(start: number) {
  const seconds = (performance.now() - start) / 1000;
  return seconds < 60
    ? seconds.toFixed(1) + "s"
    : Math.floor(seconds / 60) + "m " + Math.floor(seconds % 60) + "s";
}

interface Activity {
  label: string;
  start: number;
}

// One renderer owns the terminal, including when several hosts are running.
class Progress {
  private active = new Map<string, Activity>();
  private rows = 0;
  private timer?: NodeJS.Timeout;
  private paused = false;
  private backlog = "";
  private frame = 0;

  private clear() {
    if (!this.rows) return;
    process.stdout.write("\x1b[" + this.rows + "A\r\x1b[0J");
    this.rows = 0;
  }

  private draw() {
    if (!terminal || this.paused || !this.active.size) return;
    const width = Math.max(12, (process.stdout.columns || 80) - 1);
    const capacity = Math.max(1, (process.stdout.rows || 24) - 3);
    const spinner = colors.cyan(frames[this.frame % frames.length]);
    const lines = [];
    for (const [host, { label, start }] of this.active) {
      if (lines.length === capacity - 1 && this.active.size > capacity) {
        lines.push(
          `  ${spinner}  +${this.active.size - lines.length} more hosts`,
        );
        break;
      }
      const time = elapsed(start);
      const room = Math.max(1, width - time.length - 7);
      const text = host + "  " + label;
      const visible = text.length > room ? text.slice(0, room - 1) + "…" : text;
      lines.push("  " + spinner + "  " + visible + "  " + colors.dim(time));
    }
    this.rows = lines.length;
    process.stdout.write(lines.join("\n") + "\n");
  }

  log(line: string) {
    if (this.paused) {
      this.backlog = (this.backlog + line + "\n").slice(-65536);
      return;
    }
    this.clear();
    process.stdout.write(line + "\n");
    this.draw();
  }

  start(host: string, label: string) {
    this.active.set(host, { label, start: performance.now() });
    if (!terminal) return this.log("  →  " + host + "  " + label);
    if (!this.timer) {
      this.timer = setInterval(() => {
        this.frame++;
        this.clear();
        this.draw();
      }, 90);
      this.timer.unref();
    }
    this.clear();
    this.draw();
  }

  finish(host: string, ok: boolean, label?: string) {
    const current = this.active.get(host);
    if (!current) return;
    this.active.delete(host);
    if (!this.active.size) {
      clearInterval(this.timer);
      this.timer = undefined;
    }
    const icon = ok ? colors.green("✓") : colors.red("✗");
    const time = colors.dim(elapsed(current.start));
    this.log(
      `  ${icon}  ${colors.bold(host)}  ${label ?? current.label}  ${time}`,
    );
  }

  output(label: string, text: string) {
    const clean = stripVTControlCharacters(text).replace(
      /[\x00-\x08\x0b-\x1f\x7f]/g,
      "",
    );
    const prefix = colors.dim("     [" + label + "] ");
    this.log(prefix + clean.replaceAll("\n", "\n" + prefix));
  }

  async prompt<T>(read: () => Promise<T>) {
    this.clear();
    this.paused = true;
    try {
      return await read();
    } finally {
      this.paused = false;
      if (this.backlog) process.stdout.write(this.backlog);
      this.backlog = "";
      this.draw();
    }
  }

  stop() {
    clearInterval(this.timer);
    this.timer = undefined;
    this.active.clear();
    this.clear();
  }
}
export const progress = new Progress();
export function header(appname: string, plan: Plan[]) {
  const total = plan.reduce((sum, p) => sum + p.tasks.length, 0);
  const hosts = plan.length === 1 ? "1 host" : `${plan.length} hosts`;
  const tasks = total === 1 ? "1 task" : `${total} tasks`;
  progress.log(
    `\n  ${colors.bold.cyan("nyatictl")}  ${colors.bold(appname)}  ·  ${hosts}  ·  ${tasks}\n`,
  );
}

export type Outcome = { ok: boolean; duration: string };

export function summary(
  plan: Plan[],
  results: Map<string, Outcome>,
  start: number,
  connected: boolean,
) {
  progress.log(
    "\n" +
      colors.bold(
        connected
          ? "Deployment summary"
          : "Deployment stopped before tasks started",
      ),
  );
  let succeeded = 0,
    failed = 0,
    skipped = 0;
  const rows = plan.flatMap(({ name, tasks }) =>
    tasks.map((task) => {
      const result = results.get(name + "/" + task.name);
      if (!result) skipped++;
      else if (result.ok) succeeded++;
      else failed++;
      return {
        host: name,
        task: task.name,
        status: !result
          ? colors.yellow("SKIPPED")
          : result.ok
            ? colors.green("SUCCESS")
            : colors.red("FAILED "),
        duration: result?.duration ?? "—",
      };
    }),
  );
  const hostWidth = Math.max(4, ...plan.map((p) => p.name.length));
  const taskWidth = rows.reduce(
    (width, row) => Math.max(width, row.task.length),
    4,
  );
  function row(host: string, task: string, status: string, time: string) {
    return `  ${host.padEnd(hostWidth)}   ${task.padEnd(taskWidth)}   ${status}   ${time.padStart(8)}`;
  }
  progress.log(colors.dim(row("HOST", "TASK", "STATUS ", "DURATION")));
  for (const item of rows)
    progress.log(row(item.host, item.task, item.status, item.duration));
  const totals = [
    colors.green(`${succeeded} succeeded`),
    (failed ? colors.red : colors.dim)(`${failed} failed`),
    (skipped ? colors.yellow : colors.dim)(`${skipped} skipped`),
    elapsed(start) + " total",
  ];
  progress.log("\n  " + totals.join("  ·  ") + "\n");
}
