import { betterAuth } from "better-auth/minimal";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { symmetricEncrypt } from "better-auth/crypto";
import { env } from "cloudflare:workers";
import { drizzle } from "drizzle-orm/d1";
import * as schema from "../db/auth-schema";
import { mailbox } from "../db/schema";
import { options } from "./options";
import { authQueries } from "./queries";

export const origin = "https://127.0.0.1:8788";

export function auth() {
  const secret = env.BETTER_AUTH_SECRET;
  if (!secret) throw new Error("Ejecuta npm run auth:setup");
  const db = drizzle(env.DB, { logger: { logQuery() {
    const stats = authQueries.getStore();
    if (stats) stats.count++;
  } } });
  return betterAuth({
    ...options, secret, baseURL: origin, trustedOrigins: [origin],
    database: drizzleAdapter(db, { provider: "sqlite", schema, transaction: false }),
    emailAndPassword: {
      ...options.emailAndPassword,
      async sendResetPassword({ user, token }) {
        const message = await symmetricEncrypt({ key: secret, data: token });
        await db.insert(mailbox).values({ recipient: user.email, message })
          .onConflictDoUpdate({ target: mailbox.recipient, set: { message } });
      },
    },
  });
}

export const privateHeaders = { "Cache-Control": "private, no-store" };

export async function current(request: Request) {
  const session = await auth().api.getSession({ headers: request.headers });
  if (!session) return null;
  const { name, role } = session.user;
  return { name, role };
}
