import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";

// Detener cada instancia antes de abrir D1 desde el proceso de prueba.
export async function run(fn: () => Promise<void>, state?: string, secret?: string) {
  const server = spawn("wrangler", ["dev", "--local", "--ip", "127.0.0.1", "--port", "8788",
    ...(secret ? ["--var", `BETTER_AUTH_SECRET:${secret}`] : []),
    ...(state ? ["--persist-to", state] : []),
    "--local-protocol", "https", "--upstream-protocol", "https"], { stdio: ["ignore", "pipe", "inherit"] });
  const exit = once(server, "exit");
  const timeout = setTimeout(() => server.kill(), 30000);
  try {
    let log = "";
    for await (const chunk of server.stdout.iterator({ destroyOnReturn: false })) {
      log += chunk;
      if (log.includes("Ready on https://127.0.0.1:8788")) break;
    }
    assert.ok(log.includes("Ready on https://127.0.0.1:8788"), "Wrangler HTTPS no arrancó");
    clearTimeout(timeout);
    server.stdout.resume();
    await fn();
  } finally {
    clearTimeout(timeout);
    server.kill();
    await exit;
  }
}
