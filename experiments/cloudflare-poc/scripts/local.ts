import { mkdirSync } from "node:fs";
import { getPlatformProxy } from "wrangler";

export async function local(run: (binding: D1Database, env: Env) => Promise<void>, path?: string) {
  // ASSETS necesita un directorio existente incluso al preparar D1 antes del primer build.
  mkdirSync("dist/client", { recursive: true });
  const proxy = await getPlatformProxy<Env>({
    configPath: "./wrangler.jsonc", remoteBindings: false, envFiles: [],
    persist: path ? { path } : true,
  });
  try {
    await run(proxy.env.DB, proxy.env);
  } finally {
    await proxy.dispose();
  }
}
