// Laboratorio local: solo copias de la revisión sintética, sin publicar ni migrar.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { cpSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

const variant = process.argv[2];
assert.match(variant, /^V[0-2]$/);
const base = resolve(".wrangler/review-build");
const root = resolve(`.wrangler/experiment-${variant}`);
const read = path => readFileSync(path, "utf8");
const config = JSON.parse(read(`${base}/wrangler.json`));
assert.equal(config.vars.VALIDATION_ORIGIN, "https://luminarte-projects.invalid");
assert.equal(config.d1_databases[0].database_id, "00000000-0000-4000-8000-000000000002");
assert.equal(read(`${base}/src/auth/options.ts`), read("src/auth/options.ts"));
assert.equal(read(`${base}/src/worker.ts`), read("validation/worker.ts"));
rmSync(root, { force: true, recursive: true });
for (const path of ["src", "public", "package.json", "wrangler.json", "worker-configuration.d.ts",
  "astro.config.mjs", "tsconfig.json"]) cpSync(`${base}/${path}`, `${root}/${path}`, { recursive: true });

function edit(path, from, to) {
  const file = `${root}/src/${path}`;
  const source = read(file);
  assert.equal(source.split(from).length, 2, `Ancla inesperada en ${path}`);
  writeFileSync(file, source.replace(from, () => to));
}

const auth = "auth/options.ts";
if (variant !== "V0") {
  const route = variant === "V1" ? "callback" : "logout";
  edit("worker.ts", "clientSecret: env.GOOGLE_CLIENT_SECRET });",
    `clientSecret: env.GOOGLE_CLIENT_SECRET }, undefined, path === ${route});`);
  edit(auth, "logQuery?: () => void)", `logQuery?: () => void, ${route === "callback" ? "joins" : "localLogout"} = false)`);
}
if (variant === "V1") {
  edit(auth, "const db = drizzle(binding, { logger:", "const db = drizzle(binding, { ...(joins && { schema }), logger:");
  edit(auth, "...options, secret,", `...options, secret,
    ...(joins && { advanced: { ...options.advanced, database: { joins: true } } }),`);
}
if (variant === "V2") {
  edit(auth, 'import type { BetterAuthOptions } from "better-auth";', `import type { BetterAuthOptions } from "better-auth";
import { createAuthMiddleware } from "better-auth/api";
import { deleteSessionCookie } from "better-auth/cookies";`);
  edit(auth, "    databaseHooks: {", `    hooks: localLogout ? {
      before: createAuthMiddleware(async ctx => {
        if (ctx.path !== "/sign-out" || ctx.request?.method !== "POST") return;
        const token = await ctx.getSignedCookie(ctx.context.authCookies.sessionToken.name, ctx.context.secret);
        if (token) {
          try {
            const result = await binding.prepare("DELETE FROM session WHERE token=?").bind(token).run();
            if (!result.success) return new Response(null, { status: 503 });
          } catch {
            return new Response(null, { status: 503 });
          }
        }
        deleteSessionCookie(ctx);
        return ctx.json({ success: true });
      }),
    } : undefined,
    databaseHooks: {`);
}
for (const step of ["check", "build"]) {
  execFileSync(resolve("node_modules/.bin/astro"), [step], { cwd: root, stdio: "inherit",
    env: { PATH: process.env.PATH, HOME: root, ASTRO_TELEMETRY_DISABLED: "1", WRANGLER_SEND_METRICS: "false", CI: "true" } });
}
