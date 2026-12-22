import assert from "node:assert/strict";
import { spawn, execFileSync } from "node:child_process";
import { once } from "node:events";

// Ejecutar sin otro servidor en 8787. Las dos instancias usan el mismo estado.
async function run() {
  const server = spawn("wrangler", ["dev", "--local", "--ip", "127.0.0.1", "--port", "8787"], {
    stdio: ["ignore", "pipe", "inherit"],
  });
  const exit = once(server, "exit");
  const timeout = setTimeout(() => server.kill(), 30000);
  try {
    let output = "";
    for await (const chunk of server.stdout.iterator({ destroyOnReturn: false })) {
      output += chunk;
      if (/Ready on http:\/\/127\.0\.0\.1:8787/.test(output)) break;
    }
    assert.match(output, /Ready on http:\/\/127\.0\.0\.1:8787/);
    clearTimeout(timeout);
    server.stdout.resume();
    execFileSync(process.execPath, ["smoke.mjs"], { stdio: "inherit" });
    const response = await fetch("http://127.0.0.1:8787/preview/completo");
    assert.equal(response.status, 200);
    return await response.text();
  } finally {
    clearTimeout(timeout);
    server.kill();
    await exit;
  }
}

assert.equal(await run(), await run());
console.log("OK · mismo HTML publicado tras reiniciar Wrangler sin resembrar");
