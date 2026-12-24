import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { verifyHttp } from "./http.mjs";

function valid(path) {
  if (path === "/login") return new Response('<input name="gate">',
    { headers: { "cache-control": "no-store", "x-robots-tag": "noindex" } });
  if (path.startsWith("/preview/")) {
    const slug = path.endsWith("lit") ? "lit" : "plain";
    return new Response(`/examples/${slug}.glb ${slug === "lit" ? "/examples/test.mp4" : ""}`,
      { headers: { "content-type": "text/html", "x-robots-tag": "noindex" } });
  }
  if (path.endsWith(".glb")) {
    return new Response(readFileSync(`../../tests/fixtures/baseline/${path.split("/").pop()}`),
      { headers: { "content-type": "model/gltf-binary" } });
  }
  return new Response(null, { status: 404, headers: { "cache-control": "no-store" } });
}

function simulate(reply, profile = "google") {
  let elapsed = 0;
  const delays = [], logs = [];
  const run = verifyHttp("offline", {
    profile,
    now: () => elapsed, wait: ms => { elapsed += ms; delays.push(ms); },
    log: message => logs.push(message),
    request(url, options) {
      assert.equal(options.method, "GET");
      assert.equal(options.redirect, "manual");
      assert.equal(new URL(url).search, "");
      return reply(new URL(url).pathname, logs.length);
    },
  });
  return { run, delays, logs };
}

test("legacy requires exactly 11 routes and cannot pass as Google or vice versa", async () => {
  const legacy = path => valid(path === "/login" ? "/blocked" : path);
  const { run, logs } = simulate(legacy, "legacy");
  await run;
  assert.match(logs.at(-1), /11 rutas/);
  await assert.rejects(simulate(valid, "legacy").run, /login/);
  await assert.rejects(simulate(legacy).run, /login/);
  await assert.rejects(simulate(valid, "auto").run, /Perfil/);
});

test("propagation, asset failure and network recovery; all 13 routes", async () => {
  const { run, delays, logs } = simulate((path, i) => {
    if (i === 0) return new Response(null, { status: 404 });
    if (i === 1) throw new Error("connection", { cause: { code: "ECONNRESET" } });
    if (i === 3) return new Response(null, { status: 503 });
    return valid(path);
  });
  await run;
  assert.deepEqual(delays, [1000, 2000, 1000]);
  assert.match(logs[2], /\/preview\/ar-lit HTTP=200 intento=3 transcurrido=3000ms/);
  assert.match(logs.at(-1), /13 rutas/);
});

test("persistent public 404 fails within the shared budget", async () => {
  const { run, delays } = simulate((path, i) => i === 4 ? valid(path) : new Response(null, { status: 404 }));
  await assert.rejects(run, /lit.glb.*120 s/);
  assert.ok(delays.reduce((a, b) => a + b) <= 120_000);
});

test("no incluir cookies, cuerpo ni destino OAuth en los diagnósticos", async () => {
  const marker = "synthetic-sensitive";
  const { run, logs } = simulate(path => path === "/login" ? new Response(marker, {
    headers: { "cache-control": marker, "set-cookie": marker, location: `/callback?code=${marker}&state=${marker}` },
  }) : valid(path));
  await assert.rejects(run, error => error.message.includes("/login") && !error.message.includes(marker));
  assert.ok(!logs.join("").includes(marker));
});

test("no retries on redirects, denied access, wrong content or false private 404", async () => {
  for (const [target, response] of [
    ["/preview/ar-lit", new Response(null, { status: 302 })],
    ["/preview/ar-lit", new Response(null, { status: 403 })],
    ["/preview/ar-lit", valid("/preview/ar-plain")],
    ["/examples/lit.glb", valid("/examples/plain.glb")],
    ["/protected", new Response("public")],
    ["/protected", new Response("not found", { status: 404, headers: { "cache-control": "no-store" } })],
    ["/login", new Response("invalid")],
  ]) {
    const { run, delays } = simulate(path => path === target ? response : valid(path));
    await assert.rejects(run, error => error.message.includes(target));
    assert.deepEqual(delays, []);
  }
});
