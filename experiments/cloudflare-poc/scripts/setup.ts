import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { hashPassword } from "better-auth/crypto";
import { drizzle } from "drizzle-orm/d1";
import { account, user } from "../src/db/auth-schema.ts";
import { local } from "./local.ts";

const random = () => randomBytes(32).toString("base64url");
const file = ".wrangler/test-users.json";
if (!existsSync(".dev.vars")) {
  writeFileSync(".dev.vars", `BETTER_AUTH_SECRET=${random()}\n`, { mode: 0o600, flag: "wx" });
}
if (!existsSync(file)) {
  const users = [
    ["owner", "Administrador principal"],
    ["admin", "Administrador secundario"],
    ["employee", "Empleado"],
  ].map(([role, name]) => ({ role, name, email: `${role}@example.invalid`, password: random() }));
  writeFileSync(file, JSON.stringify(users), { mode: 0o600, flag: "wx" });
}

export async function setupUsers(binding: D1Database) {
  const db = drizzle(binding);
  for (const { role, name, email, password } of JSON.parse(readFileSync(file, "utf8"))) {
    const id = `synthetic-${role}`;
    await db.batch([
      db.insert(user).values({ id, role, name, email, emailVerified: true }).onConflictDoNothing({ target: user.id }),
      db.insert(account).values({
        id, userId: id, providerId: "credential", accountId: id, password: await hashPassword(password),
      }).onConflictDoNothing({ target: account.id }),
    ]);
  }
}
if (import.meta.main) {
  await local(setupUsers);
  console.log("Usuarios locales listos. Datos de acceso en .wrangler/test-users.json (ignorado).");
}
