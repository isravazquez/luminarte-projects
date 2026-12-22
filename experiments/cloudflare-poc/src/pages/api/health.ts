import type { APIRoute } from "astro";
import { env } from "cloudflare:workers";

export const GET: APIRoute = () => Response.json({
  runtime: navigator.userAgent,
  assetsBinding: typeof env.ASSETS.fetch === "function",
  localFixtures: env.FIXTURE_ORIGIN === "http://127.0.0.1:4319",
});
