import { existsSync, readFileSync } from "node:fs";
import YAML from "yaml";
import { z } from "zod";
import { scripts } from "../scripts/index.js";

const text = z.string().trim().min(1);
const name = text.regex(/^[\w.-]+$/);
const flag = z
  .union([z.boolean(), z.literal(0), z.literal(1)])
  .transform(Boolean);
const timeout = z.number().int().positive().max(2147483647);
const server = z
  .object({
    local: flag.optional(),
    host: text.optional(),
    username: text.optional(),
    port: z.number().int().min(1).max(65535).optional(),
    password: z.string().optional(),
    privateKey: text.optional(),
    passphrase: z.string().optional(),
    agent: z.union([z.boolean(), text]).optional(),
    sudoPassword: z.string().optional(),
    credentialsFile: text.optional(),
    envpath: text.optional(),
    envfile: text.optional(),
    output: flag.optional(),
    debug: flag.optional(),
  })
  .strict()
  .nullable()
  // A bare YAML alias (e.g. "local:") parses as null. Decide the transport
  // before resolving environment references so a missing SSH host stays an error.
  .transform((s) => ({ ...s, local: s?.local ?? s?.host === undefined }))
  .superRefine((s, ctx) => {
    if (s.local) {
      for (const key of [
        "host",
        "username",
        "port",
        "password",
        "privateKey",
        "passphrase",
        "agent",
      ] as const)
        if (s[key] !== undefined)
          ctx.addIssue({
            code: "custom",
            path: [key],
            message: "SSH option on local host",
          });
    } else {
      for (const key of ["host", "username"] as const)
        if (!s[key])
          ctx.addIssue({
            code: "custom",
            path: [key],
            message: "Required for SSH",
          });
    }
  });
const task = z
  .object({
    name,
    cmd: z.string().regex(/\S/),
    expect: z.number().int().default(0),
    message: z.string().optional(),
    dir: text.optional(),
    hosts: z.array(name).nonempty().optional(),
    timeout: timeout.optional(),
    error: z.number().optional(),
    desc: z.string().optional(),
    output: flag.optional(),
    lib: flag.optional(),
    retry: flag.optional(),
    askpass: flag.optional(),
    debug: flag.optional(),
  })
  .strict();
// Merge before applying task defaults so only explicit fields override a script.
const configuredTask = z.preprocess((value, ctx) => {
  if (!value || typeof value !== "object" || !("extends" in value))
    return value;
  const { extends: reference, ...overrides } = value;
  const script = typeof reference === "string" && scripts.get(reference);
  if (!script) {
    ctx.addIssue({
      code: "custom",
      path: ["extends"],
      message: "Unknown built-in script. Run nyatictl scripts to list names.",
    });
    return z.NEVER;
  }
  return { ...script, ...overrides };
}, task);

const schema = z
  .object({
    version: z.union([z.number().positive(), text.regex(/^\d+(\.\d+)*$/)]),
    appname: text,
    dir: text.optional(),
    timeout: timeout.default(300000),
    params: z.record(z.union([z.string(), z.number(), z.boolean()])).optional(),
    hosts: z
      .record(name, server)
      .refine((h) => Object.keys(h).length > 0, "At least one host required"),
    tasks: z.array(configuredTask).min(1),
  })
  .strict();

export type Config = z.infer<typeof schema>;
export type Server = z.infer<typeof server>;
export type Task = z.infer<typeof task>;

export function configPath(conf?: string) {
  return (
    conf ??
    (!existsSync("nyati.yaml") && existsSync("nyati.yml")
      ? "nyati.yml"
      : "nyati.yaml")
  );
}

export default function loadConfig(file: string): Config {
  let source: string;
  try {
    source = readFileSync(file, "utf8");
  } catch {
    throw new Error(file + ": cannot read configuration");
  }
  let data: unknown;
  try {
    data = YAML.parse(source, { prettyErrors: false });
  } catch (err) {
    const line =
      err instanceof YAML.YAMLParseError
        ? source.slice(0, err.pos[0]).split("\n").length
        : "?";
    throw new Error(file + ": invalid YAML at line " + line);
  }
  const parsed = schema.safeParse(data);
  if (!parsed.success)
    throw new Error(
      parsed.error.issues
        .map(
          (issue) =>
            file +
            ": " +
            (issue.path.join(".") || "config") +
            ": " +
            issue.message,
        )
        .join("\n"),
    );
  return parsed.data;
}
