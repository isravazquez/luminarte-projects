import { randomBytes } from "node:crypto";
import { existsSync, writeFileSync } from "node:fs";
import { drizzle } from "drizzle-orm/d1";
import { account, user } from "../src/db/auth-schema.ts";
import { local } from "./local.ts";

export async function setupUsers(binding: D1Database) {
  const db = drizzle(binding);
  for (const role of ["admin", "employee"]) {
    const id = `synthetic-${role}`;
    await db.batch([
      db.insert(user).values({ id, role, name: role, email: `${role}@example.invalid`,
        status: "active", emailVerified: true }).onConflictDoNothing(),
      db.insert(account).values({ id, userId: id, providerId: "google", accountId: id }).onConflictDoNothing(),
    ]);
  }
}
if (import.meta.main) {
  if (!existsSync(".dev.vars")) {
    writeFileSync(".dev.vars", `BETTER_AUTH_SECRET=${randomBytes(32).toString("hex")}\n`, { mode: 0o600, flag: "wx" });
  }
  await local(setupUsers);
  console.log("Identidades multimedia locales listas.");
}
