// Configuración exclusivamente para el generador oficial; no abre una base.
import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { drizzle } from "drizzle-orm/d1";
import { options } from "../src/auth/options.ts";

export const auth = betterAuth({
  ...options,
  secret: crypto.randomUUID(),
  baseURL: "https://127.0.0.1:8787",
  database: drizzleAdapter(drizzle({} as D1Database), { provider: "sqlite", transaction: false }),
});
