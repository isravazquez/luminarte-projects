import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { cpSync, globSync, mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { getPlatformProxy } from "wrangler";
import { seed } from "./seed.mjs";

export async function local(path, run) {
  const proxy = await getPlatformProxy({
    configPath: "./wrangler.jsonc", envFiles: [], remoteBindings: false,
    persist: { path: resolve(path, "v3") },
  });
  try {
    return await run(proxy.env.DB, proxy.env.MEDIA_BUCKET);
  } finally {
    await proxy.dispose();
  }
}

export async function* databases(root, rich = false) {
  mkdirSync("dist/client", { recursive: true });
  const path = resolve(root, "seed");
  execFileSync(resolve("node_modules/.bin/wrangler"),
    ["d1", "migrations", "apply", "DB", "--local", "--config", "wrangler.jsonc", "--persist-to", path],
    { env: { ...process.env, CI: "1", WRANGLER_SEND_METRICS: "false" } });
  let previous = 0;
  for (const count of [5000, 10000, 20000]) {
    const bytes = await local(path, async db => {
      await seed(db, previous, count, rich);
      return (await db.prepare("SELECT 1").all()).meta.size_after;
    });
    // Inspección de páginas del archivo local una vez cerrado el proxy, sin escribir en SQLite.
    const files = globSync(`${path}/v3/d1/**/*.sqlite`).filter(f => !f.endsWith("/metadata.sqlite"));
    assert.equal(files.length, 1, files.join(", "));
    const inspect = sql => JSON.parse(execFileSync("sqlite3", ["-readonly", "-json", files[0], sql], { encoding: "utf8" }));
    const pages = inspect(`SELECT d.name,coalesce(s.type,'internal') AS type,sum(pgsize) AS bytes
      FROM dbstat d LEFT JOIN sqlite_schema s ON s.name=d.name GROUP BY d.name ORDER BY bytes DESC`);
    const [{ total }] = inspect("SELECT page_count*page_size AS total FROM pragma_page_count,pragma_page_size");
    assert.equal(bytes, total);
    const indexes = pages.filter(row => row.type === "index").reduce((sum, row) => sum + row.bytes, 0);
    const copy = resolve(root, String(count));
    cpSync(path, copy, { recursive: true });
    console.log({ count, bytes, indexes });
    yield { count, copy, bytes, indexes, pages };
    previous = count;
  }
}
