import { getPlatformProxy } from "wrangler";

export async function local(run: (binding: D1Database) => Promise<void>, path?: string) {
  const proxy = await getPlatformProxy<Env>({
    configPath: "./wrangler.jsonc", remoteBindings: false, envFiles: [],
    persist: path ? { path } : true,
  });
  try {
    await run(proxy.env.DB);
  } finally {
    await proxy.dispose();
  }
}
