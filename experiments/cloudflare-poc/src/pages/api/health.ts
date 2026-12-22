import type { APIRoute } from "astro";
import { env } from "cloudflare:workers";

export const GET: APIRoute = () => Response.json({
  runtime: navigator.userAgent,
  assetsBinding: typeof env.ASSETS.fetch === "function",
  database: typeof env.DB.prepare === "function",
});
