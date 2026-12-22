import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { readFileSync } from "node:fs";
import { parseEnv } from "node:util";
import { setTimeout as pause } from "node:timers/promises";
import { symmetricDecrypt } from "better-auth/crypto";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import { account, session as sessions } from "../src/db/auth-schema.ts";
import { mailbox } from "../src/db/schema.ts";
import { local } from "./local.ts";
import { credentials, expectStatus, login, session, users } from "./client.ts";

// Detener cada instancia antes de abrir D1 desde el proceso de prueba.
async function run(fn: () => Promise<void>) {
  const server = spawn("wrangler", ["dev", "--local", "--ip", "127.0.0.1", "--port", "8788",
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

const [owner, admin, employee] = users;
const cookies: string[] = [];
const logout = "/api/auth/sign-out";
const recover = "/api/auth/request-password-reset";
const reset = "/api/auth/reset-password";
const other = "https://untrusted.invalid";
const replacement = crypto.randomUUID();
let token = "";

await run(async () => {
  await expectStatus(200, "/login");
  for (const path of [session, "/protected", "/api/access/admin", "/api/access/owner"]) {
    await expectStatus(401, path);
  }
  await expectStatus(404, "/api/auth/sign-up/email", {
    name: "Registro bloqueado", email: "signup@example.invalid", password: crypto.randomUUID(),
  });
  await expectStatus(403, login, credentials(owner), "", other);
  await expectStatus(403, login, credentials(owner), "", "");
  await expectStatus(403, login, credentials(owner), "", undefined, "cross-site");
  await expectStatus(401, login, { email: owner.email, password: crypto.randomUUID() });
  await expectStatus(401, login, { email: "signup@example.invalid", password: replacement });
  for (const user of users) {
    const { cookie, attributes, body } = await expectStatus(200, login, credentials(user));
    assert.ok(cookie.startsWith("__Secure-"));
    for (const flag of ["HttpOnly", "Secure", "SameSite=Lax", "Max-Age=3600", "Path=/"]) {
      assert.ok(attributes.includes(flag), flag);
    }
    assert.doesNotMatch(body, /password|token/i);
    cookies.push(cookie);
    const result = await expectStatus(200, session, undefined, cookie);
    assert.equal(JSON.parse(result.body).role, user.role);
    assert.ok(result.queries > 0);
    await expectStatus(200, "/protected", undefined, cookie);
    await expectStatus(user === employee ? 403 : 200, "/api/access/admin", undefined, cookie);
    await expectStatus(user === owner ? 200 : 403, "/api/access/owner", undefined, cookie);
    const preview = await expectStatus(200, "/preview/completo", undefined, cookie);
    assert.equal(preview.queries, 0);
    assert.doesNotMatch(preview.body, /PRIVADO-1B/);
  }
  await expectStatus(429, login, credentials(admin));
  await expectStatus(403, logout, {}, cookies[0], other);
  await expectStatus(200, session, undefined, cookies[0]);
  await expectStatus(200, logout, {}, cookies[0]);
  await expectStatus(401, session, undefined, cookies[0]);
  await expectStatus(401, session, undefined, cookies[1] + "invalid");
  const known = await expectStatus(200, recover, { email: employee.email });
  const unknown = await expectStatus(200, recover, { email: "nobody@example.invalid" });
  assert.equal(known.body, unknown.body);
  console.log("OK · acceso, roles, cookie, registro, origen, límite, logout y solicitud de recuperación");
});

await local(async binding => {
  const db = drizzle(binding);
  const messages = await db.delete(mailbox).where(eq(mailbox.recipient, employee.email)).returning();
  assert.equal(messages.length, 1);
  const key = parseEnv(readFileSync(".dev.vars", "utf8")).BETTER_AUTH_SECRET!;
  token = await symmetricDecrypt({ key, data: messages[0].message });
  assert.ok(token.length > 0);
  assert.equal((await db.select().from(mailbox)).length, 0);
  assert.equal(await binding.prepare("SELECT count(*) FROM user").first("count(*)"), 3);
});

// Se respeta la ventana del limitador incluso entre procesos.
await pause(10500);
let original: string | null = null;
await local(async binding => {
  original = await binding.prepare("SELECT password FROM account WHERE user_id = ?")
    .bind("synthetic-employee").first<string>("password");
  assert.ok(original);
});
try {
  await run(async () => {
    await expectStatus(200, session, undefined, cookies[1]);
    await expectStatus(200, session, undefined, cookies[2]);
    await expectStatus(200, reset, { token, newPassword: replacement });
    await expectStatus(400, reset, { token, newPassword: crypto.randomUUID() });
    await expectStatus(401, session, undefined, cookies[2]);
    await expectStatus(401, login, credentials(employee));
    await expectStatus(200, login, { email: employee.email, password: replacement });
    console.log("OK · reinicio, recuperación de un uso, revocación y nueva contraseña");
  });
  await local(async binding => {
    const db = drizzle(binding);
    const expired = await db.update(sessions).set({ expiresAt: new Date(Date.now() - 1000) })
      .where(eq(sessions.userId, "synthetic-admin")).returning({ id: sessions.id });
    assert.ok(expired.length > 0);
  });
  await run(async () => {
    await expectStatus(401, session, undefined, cookies[1]);
    await expectStatus(401, "/protected", undefined, cookies[1]);
    console.log("OK · sesión caducada en D1");
  });
} finally {
  await local(async binding => {
    const db = drizzle(binding);
    await db.batch([
      db.update(account).set({ password: original }).where(eq(account.userId, "synthetic-employee")),
      ...users.map(u => db.delete(sessions).where(eq(sessions.userId, `synthetic-${u.role}`))),
    ]);
  });
}
