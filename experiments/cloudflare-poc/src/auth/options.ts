import type { BetterAuthOptions } from "better-auth";

export const options = {
  emailAndPassword: {
    enabled: true, disableSignUp: true, revokeSessionsOnPasswordReset: true,
    resetPasswordTokenExpiresIn: 600,
  },
  user: { additionalFields: {
    role: { type: "string", required: true, defaultValue: "employee", input: false },
  } },
  session: { expiresIn: 3600, disableSessionRefresh: true },
  verification: { storeIdentifier: "hashed" },
  advanced: {
    useSecureCookies: true,
    defaultCookieAttributes: { secure: true, httpOnly: true, sameSite: "lax" },
    ipAddress: { ipAddressHeaders: ["cf-connecting-ip"] },
  },
  rateLimit: {
    enabled: true, storage: "database",
    customRules: { "/sign-in/email": { window: 10, max: 5 } },
  },
  telemetry: { enabled: false },
} satisfies BetterAuthOptions;
