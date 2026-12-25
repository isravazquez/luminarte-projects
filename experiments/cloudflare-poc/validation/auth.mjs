import assert from "node:assert/strict";
import { createHash, createHmac, generateKeyPairSync, randomUUID, sign } from "node:crypto";
import { readFileSync } from "node:fs";

const start = "/api/auth/sign-in/social";
const callback = "/api/auth/callback/google";
const logout = "/api/auth/sign-out";
const session = "/api/auth/session";
const email = "synthetic.admin@gmail.com";
const encode = obj => Buffer.from(JSON.stringify(obj)).toString("base64url");
const cookie = response => response.headers.getSetCookie().map(c => c.split(";")[0]).join("; ");

// El único transporte de salida de Miniflare. Nunca contactar con Google.
export function provider(origin) {
  const codes = new Map();
  const { publicKey, privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const key = { ...publicKey.export({ format: "jwk" }), kid: "test", alg: "RS256", use: "sig" };
  const clientId = "offline.apps.googleusercontent.com";
  const clientSecret = randomUUID();
  return {
    bindings: { GOOGLE_CLIENT_ID: clientId, GOOGLE_CLIENT_SECRET: clientSecret },
    issue(params, claims, invalidSignature) {
      const code = randomUUID();
      const iat = Math.floor(Date.now() / 1000);
      const payload = { iss: "https://accounts.google.com", aud: clientId, iat, exp: iat + 600,
        sub: "10001", email, email_verified: true, name: "Test", ...claims };
      const data = `${encode({ kid: key.kid, alg: key.alg })}.${encode(payload)}`;
      const signature = sign("RSA-SHA256", Buffer.from(data), privateKey);
      if (invalidSignature) signature[0] ^= 1;
      codes.set(code, { jwt: `${data}.${signature.toString("base64url")}`, challenge: params.get("code_challenge") });
      return code;
    },
    async respond(req) {
      if (req.url === "https://www.googleapis.com/oauth2/v3/certs") return Response.json({ keys: [key] });
      assert.ok(req.url === "https://oauth2.googleapis.com/token", "Destino OAuth inesperado");
      assert.equal(req.method, "POST");
      const q = new URLSearchParams(await req.text());
      assert.equal(q.get("client_id"), clientId);
      assert.ok(q.get("client_secret") === clientSecret);
      assert.ok(q.get("redirect_uri") === origin + callback);
      const entry = codes.get(q.get("code"));
      if (!entry) return Response.json({ error: "invalid_grant" }, { status: 400 });
      codes.delete(q.get("code"));
      assert.ok(createHash("sha256").update(q.get("code_verifier")).digest("base64url") === entry.challenge);
      return Response.json({ id_token: entry.jwt, access_token: randomUUID(), refresh_token: randomUUID(),
        token_type: "Bearer", expires_in: 3600, scope: "openid email profile" });
    },
  };
}

export async function exercise(mf, db, origin, gate, google, restart, measure) {
  const run = (sql, ...args) => db.prepare(sql).bind(...args).run();
  const count = table => db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).first("n");
  let ticket = "";
  let ip = 1;
  const send = (path, cookies = ticket, body, overrides = {}) => mf.dispatchFetch(origin + path, {
    redirect: "manual", method: body === undefined ? "GET" : "POST", body,
    headers: { cookie: cookies, "cf-connecting-ip": `192.0.2.${ip}`,
      ...(body !== undefined ? { origin, "content-type": "application/x-www-form-urlencoded" } :
        { "sec-fetch-site": path.startsWith(callback) ? "cross-site" : "same-origin" }), ...overrides },
  });
  const check = async (status, ...args) => {
    const res = await send(...args);
    assert.equal(res.status, status, `${args[0].split("?")[0]}: ${res.status}, esperado ${status}`);
    assert.match(res.headers.get("cache-control"), /no-store/);
    if (status >= 400) assert.ok(!cookie(res) && !res.headers.has("location"));
    return res;
  };
  const secure = value => {
    for (const flag of [/;\s*Secure/i, /HttpOnly/i, /SameSite=Lax/i]) assert.ok(flag.test(value), "Atributo de cookie ausente");
    assert.ok(!/Domain=/i.test(value));
  };
  const gatePage = await (await check(200, "/login")).text();
  assert.ok(!gatePage.includes(gate) && !gatePage.includes("<script"));
  await check(404, "/login", "", "gate=incorrect");
  await check(404, "/login", "", `gate=${gate}`, { origin: "https://wrong.invalid" });
  const opened = await check(303, "/login", "", `gate=${gate}`);
  secure(opened.headers.get("set-cookie"));
  ticket = cookie(opened);
  assert.ok(!ticket.includes(gate));
  assert.match(await (await check(200, "/login")).text(), /Continuar con Google/);
  const expired = Math.floor(Date.now() / 1000) - 10;
  const mac = createHmac("sha256", gate).update(`validation:${origin}:${expired}`).digest("hex");
  await check(404, start, `__Host-validation=${expired}.${mac}`, "");
  await check(404, start, ticket + "x", "");
  await check(404, start, ticket, "", { origin: "https://wrong.invalid" });
  await check(404, start, ticket, "", { "sec-fetch-site": "cross-site" });
  for (const body of ["requestSignUp=true", "provider=github", "role=admin", "callbackURL=https://wrong.invalid", "idToken=x"]) {
    await check(404, start, ticket, body);
  }
  for (const action of ["sign-in/email", "sign-up/email", "request-password-reset", "reset-password", "link-social"]) {
    await check(404, `/api/auth/${action}`, ticket, "");
  }
  await check(401, session);
  await check(404, "/api/auth/callback/github?code=x&state=y");
  await check(400, `${callback}?code=x`);
  await check(400, `${callback}?code=x&state=y&state=z`);
  await check(400, `${callback}?code=x&state=y&iss=wrong`);
  async function begin(claims, invalidSignature = false) {
    ip++;
    const signed = await measure("inicio", () => check(303, start, ticket, ""));
    const url = new URL(signed.headers.get("Location"));
    const params = url.searchParams;
    assert.equal(url.origin, "https://accounts.google.com");
    assert.ok(params.get("redirect_uri") === origin + callback);
    assert.deepEqual(params.get("scope").split(" ").sort(), ["email", "openid", "profile"]);
    assert.equal(params.get("code_challenge_method"), "S256");
    assert.notEqual(params.get("access_type"), "offline");
    assert.ok(!url.href.includes(gate) && params.get("state") && params.get("code_challenge"));
    const code = google.issue(params, claims, invalidSignature);
    const state = params.get("state");
    return [`${callback}?code=${code}&state=${state}&authuser=0&scope=openid&prompt=none`, `${ticket}; ${cookie(signed)}`];
  }
  async function login(claims, label = "callback") {
    const args = await begin(claims);
    const response = await measure(label, () => check(303, ...args));
    assert.ok(response.headers.get("location") === origin + "/protected");
    assert.equal(response.headers.get("referrer-policy"), "no-referrer");
    const value = response.headers.getSetCookie().find(c => c.includes("session_token="));
    secure(value);
    assert.ok(/Max-Age=3600/i.test(value));
    return `${ticket}; ${value.split(";")[0]}`;
  }
  async function close(signed) {
    const result = await measure("logout", () => check(303, logout, signed, ""));
    for (const name of ["__Secure-better-auth.session_token=", "__Host-validation="]) {
      const cleared = result.headers.getSetCookie().find(c => c.startsWith(name));
      assert.ok(cleared && /Max-Age=0/i.test(cleared));
      secure(cleared);
    }
    await check(401, session, signed);
    await check(401, "/protected", signed);
  }
  await check(403, ...await begin());
  assert.equal(await count("user"), 0);
  const id = randomUUID();
  await run("INSERT INTO user(id,name,email,role,status) VALUES(?, 'Test',?,'admin','pending')", id, email);
  const [path, cookies] = await begin();
  await check(404, path, "");
  await check(403, path.replace("state=", "state=x"), cookies);
  await check(403, path, ticket);
  const cancel = await begin();
  await check(403, cancel[0].replace(/code=[^&]+/, "error=access_denied"), cancel[1]);
  const invalid = await begin();
  await check(403, invalid[0].replace(/code=[^&]+/, "code=invalid"), invalid[1]);
  for (const claims of [{ email_verified: false }, { email: "other@gmail.com" }, { exp: 100 },
    { iss: "wrong" }, { aud: "wrong" }, { azp: "wrong" }, { sub: "" }]) await check(403, ...await begin(claims));
  await check(403, ...await begin({}, true));
  assert.equal(await count("session"), 0);
  assert.equal(await count("account"), 0);
  assert.equal(await db.prepare("SELECT status FROM user").first("status"), "pending");
  await run(`CREATE TRIGGER fail_activation BEFORE UPDATE ON user
    BEGIN SELECT RAISE(ABORT, 'activation failed'); END`);
  const failed = await send(...await begin());
  assert.ok(failed.status >= 400 && !cookie(failed));
  assert.equal(await count("account"), 0);
  assert.equal(await count("session"), 0);
  await run("DROP TRIGGER fail_activation");
  console.log("OK · puerta, origen, rutas, PKCE, estado, cancelación, firma, audiencia, emisor, vigencia y correo");
  const admin = await login({}, "primer vínculo");
  assert.equal(await db.prepare("SELECT user_id FROM account").first("user_id"), id);
  db = await restart();
  await check(204, session, admin);
  await check(200, "/protected/admin", admin);
  await check(404, logout, admin, "", { origin: "https://wrong.invalid" });
  await run(`CREATE TRIGGER fail_logout BEFORE DELETE ON session
    BEGIN SELECT RAISE(ABORT, 'logout failed'); END`);
  await check(503, logout, admin, "");
  await check(204, session, admin);
  await run("DROP TRIGGER fail_logout");
  // SQLite puede informar éxito sin eliminar la fila. La cookie debe seguir
  // disponible para reintentar y nunca se debe anunciar una revocación falsa.
  await run("CREATE TRIGGER skip_logout BEFORE DELETE ON session BEGIN SELECT RAISE(IGNORE); END");
  const skipped = await check(503, logout, admin, "");
  assert.ok(!skipped.headers.has("set-cookie") && !skipped.headers.has("location"));
  await check(204, session, admin);
  await run("DROP TRIGGER skip_logout");
  const other = await login();
  const forged = other.replace(/(session_token=[^.]+\.)./, (_, prefix) =>
    prefix + (other.includes(`${prefix}A`) ? "B" : "A"));
  assert.ok(forged !== other);
  await check(303, logout, forged, "");
  await check(204, session, other);
  await run("UPDATE rate_limit SET count=10000, last_request=?", Date.now());
  await check(429, logout, other, "");
  await check(204, session, other);
  ip++;
  await check(404, logout, other, "", { "sec-fetch-site": "cross-site" });
  await check(404, logout, other, "unexpected=1");
  await check(204, session, other);
  await close(other);
  await check(303, logout, other, "");
  assert.equal(await count("session"), 1);
  await check(204, session, admin);
  await close(admin);
  assert.equal(await count("session"), 0);
  await check(403, ...await begin({ sub: "20002" }));
  await check(403, ...await begin({ email_verified: false }));
  const replay = await begin();
  await check(303, ...replay);
  await check(403, ...replay);
  const [fresh] = await begin();
  await check(403, replay[0].replace(/code=[^&]+/, fresh.match(/code=[^&]+/)[0]), replay[1]);
  assert.equal(await count("session"), 1);
  await run("DELETE FROM session");
  const existing = await login({ email: "changed@gmail.com" });
  const second = await login();
  const revoke = readFileSync("validation/revoke.sql", "utf8");
  await run(revoke, randomUUID());
  assert.equal(await count("session"), 2);
  await run("UPDATE user SET status='disabled'");
  await check(401, session, existing);
  await check(403, ...await begin());
  await run(revoke, id);
  assert.equal(await count("session"), 0);
  await run("UPDATE user SET status='active'");
  await check(401, "/protected", existing);
  await check(401, "/protected/admin", second);
  const old = await login();
  await run("UPDATE session SET expires_at=1");
  await check(401, session, old);
  await run("DELETE FROM session");
  const employee = { email: "synthetic.employee@gmail.com", sub: "30003" };
  await run("INSERT INTO user(id,name,email,role,status) VALUES(?, 'Staff',?,'employee','pending')", randomUUID(), employee.email);
  const attempts = [await begin(employee), await begin({ ...employee, sub: "40004" })];
  const concurrent = await Promise.all(attempts.map(args => send(...args)));
  assert.deepEqual(concurrent.map(r => r.status).sort(), [303, 403]);
  const staff = `${ticket}; ${cookie(concurrent.find(r => r.status === 303))}`;
  await check(200, "/protected", staff);
  await check(403, "/protected/admin", staff);
  await close(staff);
  assert.equal(await count("account"), 2);
  assert.equal(await count("session"), 0);
  assert.equal(await db.prepare(`SELECT COUNT(*) n FROM account WHERE password IS NOT NULL OR access_token IS NOT NULL
    OR refresh_token IS NOT NULL OR id_token IS NOT NULL OR provider_id!='google'`).first("n"), 0);
  assert.deepEqual((await db.prepare("PRAGMA foreign_key_check").all()).results, []);
  ip++;
  for (let i = 0; i < 5; i++) await check(303, start, ticket, "");
  await check(429, start, ticket, "");
  console.log("OK · UUID, vínculo concurrente, roles, reinicio, logout, revocación, caducidad, tokens ausentes y 429");
  if (process.argv.includes("--bench") || process.argv.includes("--queries")) {
    for (let i = 0; i < (process.argv.includes("--queries") ? 1 : 25); i++) {
      const pending = { sub: `6000${i}`, email: `synthetic${i}@gmail.com` };
      await run("INSERT INTO user(id,name,email,role,status) VALUES(?, 'Test',?,'admin','pending')", randomUUID(), pending.email);
      const first = await login(pending, "primer vínculo");
      await check(204, session, first);
      await run("DELETE FROM session");
      const signed = await login();
      await measure("sesión", () => check(204, session, signed));
      await measure("protegida", () => check(200, "/protected", signed));
      await close(signed);
      const denied = await begin({ email: "other@gmail.com", sub: "50005" });
      await measure("denegado", () => check(403, ...denied));
    }
  }
}
