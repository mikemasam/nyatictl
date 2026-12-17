import { progress } from "../lib/progress.js";
import type { Plan } from "../types.js";
import { prepare } from "../lib/get.input.js";
import LocalClient from "../lib/local.client.js";
import SshClient from "../lib/ssh.client.js";

export async function parallel<T>(
  items: T[],
  limit: number,
  run: (item: T) => Promise<void>,
) {
  const queue = items.values();
  let failed = false;
  async function worker() {
    while (!failed) {
      const next = queue.next();
      if (next.done) return;
      try {
        await run(next.value);
      } catch (err) {
        failed = true;
        throw err;
      }
    }
  }
  // Wait for in-flight workers before disconnecting any clients.
  const results = await Promise.allSettled(
    Array.from({ length: Math.min(limit, items.length) }, worker),
  );
  for (const result of results)
    if (result.status === "rejected") throw result.reason;
}

export default function clientsManager(
  plan: Plan[],
  limit: number,
  nonInteractive: boolean,
) {
  const clients = plan.map((item) => {
    const auth = prepare(item);
    return {
      ...item,
      client: item.server.local
        ? new LocalClient(item, nonInteractive)
        : new SshClient(item, auth, nonInteractive),
    };
  });
  return {
    clients,
    open: () =>
      parallel(clients, limit, async ({ name, server, client }) => {
        progress.start(
          name,
          server.local ? "Preparing local shell" : "Connecting over SSH",
        );
        try {
          await client.connect();
          progress.finish(
            name,
            true,
            server.local ? "Local shell ready" : "Connected",
          );
        } catch (error) {
          progress.finish(
            name,
            false,
            server.local ? "Local setup failed" : "SSH connection failed",
          );
          throw error;
        }
      }),
    close: () => {
      for (const entry of clients) entry.client.disconnect();
    },
  };
}
