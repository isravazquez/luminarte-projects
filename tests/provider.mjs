import assert from "node:assert/strict";
import { createHash, generateKeyPairSync, randomUUID, sign } from "node:crypto";
const callback = "/api/auth/callback/google";
const email = "synthetic.admin@gmail.com";
const encode = obj => Buffer.from(JSON.stringify(obj)).toString("base64url");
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
