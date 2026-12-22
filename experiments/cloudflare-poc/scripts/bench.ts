import { execFileSync } from "node:child_process";
import { setTimeout as pause } from "node:timers/promises";
import assert from "node:assert/strict";
import { hashPassword, verifyPassword } from "better-auth/crypto";
import { call, credentials, login, session, users } from "./client.ts";

// El CPU externo incluye Miniflare/D1. Requiere un único Wrangler local en macOS.
function workerCpu() {
  const rows = execFileSync("ps", ["-axo", "time,comm"], { encoding: "utf8" })
    .split("\n").filter(line => line.endsWith("/workerd") && line.includes(process.cwd()));
  assert.equal(rows.length, 2, "Ejecutar solo el servidor de la prueba, sin otros workerd");
  return rows.reduce((sum, row) => {
    const [m, s] = row.trim().split(/\s/)[0].split(":").map(Number);
    return sum + Math.round((60 * m + s) * 1000);
  }, 0);
}
function nodeCpu() {
  const { user, system } = process.cpuUsage();
  return (user + system) / 1000;
}
function stats(values: number[]) {
  values.sort((a,b) => a-b);
  return [((values[14]+values[15])/2).toFixed(2), values[28].toFixed(2)];
}
async function measure(name: string, cpu: () => number, operation: () => Promise<boolean>) {
  const elapsed: number[] = [], usage: number[] = [];
  let retries = 0;
  for (let i = -2; i < 30;) {
    const before = cpu();
    const start = performance.now();
    const ok = await operation();
    const wall = performance.now() - start;
    const delta = cpu() - before;
    if (!ok) {
      assert.ok(++retries <= 10, "Demasiados 429");
      await pause(10500);
      continue;
    }
    if (i++ >= 0) { elapsed.push(wall); usage.push(delta); }
  }
  console.log(name, "wall", stats(elapsed), "cpu", stats(usage), "429", retries);
}

if (process.argv[2] === "kdf") {
  for (const action of ["hash", "verify"]) {
    await measure(`workerd ${action}`, workerCpu, async () => {
      const res = await fetch(`http://127.0.0.1:8789/${action}`, {
        method: "POST", headers: { "x-local-test": "kdf" }, redirect: "error",
      });
      assert.equal(res.status, 204);
      return true;
    });
  }
  process.exit(0);
}
const { email, password } = credentials(users[0]);
const hash = await hashPassword(password);
await measure("Node hash", nodeCpu, async () => { await hashPassword(password); return true; });
await measure("Node verify", nodeCpu, async () => {
  assert.ok(await verifyPassword({ hash, password }));
  return true;
});
let cookie = "";
for (const valid of [true, false]) {
  await measure(valid ? "Login OK" : "Login incorrecto", workerCpu, async () => {
    const result = await call(login, { email, password: valid ? password : crypto.randomUUID() });
    if (result.status === 429) return false;
    assert.equal(result.status, valid ? 200 : 401);
    if (valid) cookie = result.cookie;
    return true;
  });
}
for (const path of [session, "/protected"]) {
  await measure(path, workerCpu, async () => {
    const res = await call(path, undefined, cookie);
    assert.equal(res.status, 200);
    assert.ok(res.queries > 0);
    return true;
  });
}
