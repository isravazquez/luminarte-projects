import type { BetterAuthOptions } from "better-auth";
import { google, verifyGoogleIdToken } from "better-auth/social-providers";
import { betterAuth } from "better-auth/minimal";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { drizzle } from "drizzle-orm/d1";
import * as schema from "../db/schema/auth";
import { gmail, invitationEmail } from "./invitations";

export const options = {
  emailAndPassword: { enabled: false, disableSignUp: true },
  account: { accountLinking: { enabled: false, disableImplicitLinking: true }, updateAccountOnSignIn: false },
  user: { additionalFields: {
    role: { type: "string", required: true, defaultValue: "employee", input: false },
    status: { type: "string", required: true, defaultValue: "disabled", input: false },
  } },
  session: { expiresIn: 12 * 3600, disableSessionRefresh: true, cookieCache: { enabled: false } },
  verification: { storeIdentifier: "hashed" },
  advanced: {
    useSecureCookies: true,
    defaultCookieAttributes: { secure: true, httpOnly: true, sameSite: "lax" },
    ipAddress: { ipAddressHeaders: ["cf-connecting-ip"] },
  },
  rateLimit: {
    enabled: true, storage: "database",
    customRules: { "/sign-in/social": { window: 10, max: 5 }, "/callback/google": { window: 60, max: 15 } },
  },
  onAPIError: { throw: true }, logger: { disabled: true }, telemetry: { enabled: false },
} satisfies BetterAuthOptions;

async function authorize(db: D1Database, sub: string, email: string, hostedDomain: unknown) {
  const lookup = db.prepare("SELECT id FROM active_google WHERE subject=?").bind(sub);
  const owner = await lookup.first<string>("id");
  if (owner) return owner;
  // Para el primer vínculo corporativo exigir el dominio firmado de Workspace,
  // además del correo verificado y la invitación individual exacta.
  if (!invitationEmail(email) || (!gmail.test(email) &&
      (typeof hostedDomain !== "string" || hostedDomain.toLowerCase() !== email.split("@")[1]))) return null;
  const id = crypto.randomUUID();
  // D1 batch es atómico. Solo la cuenta recién insertada puede activar una invitación.
  await db.batch([
    db.prepare(`INSERT INTO account(id,provider_id,account_id,user_id,updated_at)
      SELECT ?,'google',?,id,? FROM user WHERE email=? AND status='pending' AND email_verified=0
      AND role IN ('admin','employee') AND NOT EXISTS (SELECT 1 FROM account WHERE user_id=user.id)
      ON CONFLICT DO NOTHING`).bind(id, sub, Date.now(), email),
    db.prepare(`UPDATE user SET status='active',email_verified=1,updated_at=?
      WHERE status='pending' AND id=(SELECT user_id FROM account WHERE id=?)`).bind(Date.now(), id),
    db.prepare(`INSERT INTO editorial_guard SELECT 'access' FROM account a WHERE a.id=?
      AND NOT EXISTS (SELECT 1 FROM active_google WHERE id=a.user_id)`).bind(id),
  ]);
  return lookup.first<string>("id");
}

type Credentials = { clientId: string; clientSecret: string };

// Una instancia por petición: el sujeto verificado nunca se comparte entre callbacks.
export function createAuth(binding: D1Database, baseURL: string, secret: string, credentials: Credentials) {
  const db = drizzle(binding);
  let authorizedId: string | null = null;
  return betterAuth({
    ...options, secret, baseURL, trustedOrigins: [baseURL],
    database: drizzleAdapter(db, { provider: "sqlite", schema, transaction: false }),
    socialProviders: { google: {
      ...credentials, disableSignUp: true, disableImplicitSignUp: true, accessType: "online",
      includeGrantedScopes: false, requireEmailVerification: true,
      async getUserInfo(tokens) {
        if (!tokens.idToken) return null;
        const claims = await verifyGoogleIdToken({ token: tokens.idToken, audience: credentials.clientId });
        if (!claims || claims.email_verified !== true || typeof claims.email !== "string" ||
            typeof claims.exp !== "number" || claims.aud !== credentials.clientId ||
            (claims.azp !== undefined && claims.azp !== credentials.clientId) ||
            typeof claims.sub !== "string" || !/^[\x21-\x7e]{1,255}$/.test(claims.sub) ||
            ["undefined", "null"].includes(claims.sub)) return null;
        const profile = await google(credentials).getUserInfo(tokens);
        if (!profile || profile.data.sub !== claims.sub) return null;
        authorizedId = await authorize(binding, claims.sub, claims.email.toLowerCase(), "hd" in claims ? claims.hd : null);
        return authorizedId ? profile : null;
      },
    } },
    databaseHooks: {
      user: { create: { before: async () => false } },
      account: { create: { before: async () => false }, update: { before: async () => false } },
      session: { create: { before: async session => {
        if (!authorizedId || session.userId !== authorizedId ||
            !await binding.prepare("SELECT id FROM active_google WHERE id=?").bind(authorizedId).first()) return false;
      } } },
    },
  });
}

export async function authorizedSession(auth: ReturnType<typeof createAuth>, db: D1Database, headers: Headers) {
  const session = await auth.api.getSession({ headers });
  if (!session) return null;
  const actor = { userId: session.user.id, sessionId: session.session.id };
  const current = await db.prepare(`SELECT u.role FROM active_google u JOIN session s ON s.user_id=u.id
    WHERE u.id=? AND s.id=? AND s.expires_at>unixepoch('subsecond')*1000`)
    .bind(actor.userId, actor.sessionId).first<{ role: "admin" | "employee" }>();
  return current ? { ...actor, role: current.role, name: session.user.name,
    expiresAt: session.session.expiresAt.getTime() } : null;
}
