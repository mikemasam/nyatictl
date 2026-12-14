import { existsSync, writeFileSync } from "node:fs";
import { basename } from "node:path";
import YAML from "yaml";

export default function initConfig() {
  const file = "nyati.yml";
  const config = YAML.stringify({
    version: "1.0",
    appname: basename(process.cwd()).trim() || "myapp",
    dir: "/srv/${appname}",
    hosts: {
      live: { host: "#env:HOST", username: "#env:USERNAME" },
    },
    tasks: [{ name: "deploy", extends: "docker.deploy", output: true }],
  });
  try {
    writeFileSync(file, config, { flag: "wx" });
  } catch (err) {
    if (err instanceof Error && "code" in err && err.code === "EEXIST")
      throw new Error("nyati.yml already exists. No changes made.");
    throw err;
  }
  console.log("Created nyati.yml");
  if (existsSync("nyati.yaml"))
    console.warn(
      "nyati.yaml takes precedence. Use --conf nyati.yml to select the new file.",
    );
}
