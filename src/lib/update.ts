import { readFileSync } from "node:fs";

const registry = "https://registry.npmjs.org/nyatictl/latest";

export async function checkUpdate(manual = false) {
  const options = {
    cache: "no-store",
    headers: { "Cache-Control": "no-cache" },
  } as const;
  const response = await fetch(registry, options);
  if (!response.ok) throw new Error("npm returned HTTP " + response.status);
  const body = await response.json();
  const latest =
    body && typeof body === "object" && "version" in body && body.version;
  if (
    typeof latest !== "string" ||
    !/^\d{1,15}\.\d{1,15}\.\d{1,15}$/.test(latest)
  )
    throw new Error("Invalid release version from npm");

  const { version: current } = JSON.parse(
    readFileSync(new URL("../../package.json", import.meta.url), "utf8"),
  );
  const installed = current.split(/[+-]/)[0].split(".").map(Number);
  const next = latest.split(".").map(Number);
  const index = next.findIndex((part, i) => part !== installed[i]);
  const newer =
    index < 0
      ? current.split("+")[0].includes("-")
      : next[index] > installed[index];
  if (!newer)
    return manual ? "nyatictl " + current + " is up to date." : undefined;

  const title = "Update available  " + current + " → " + latest;
  const install = "npm install -g nyatictl@latest";
  const width = Math.max(title.length, install.length);
  if (!process.stdout.isTTY || process.stdout.columns < width + 6)
    return title + "\n" + install;

  const rule = "─".repeat(width + 4);
  return [
    "╭" + rule + "╮",
    "│  " + title.padEnd(width) + "  │",
    "│  " + install.padEnd(width) + "  │",
    "╰" + rule + "╯",
  ].join("\n");
}
