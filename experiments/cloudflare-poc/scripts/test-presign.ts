import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { AwsClient } from "aws4fetch";
import { formats } from "../src/media/formats.ts";

// Firma offline. No resolver el host, enviar el PUT ni imprimir la URL portadora.
const signer = new AwsClient({
  service: "s3", region: "auto",
  accessKeyId: randomBytes(16).toString("hex"),
  secretAccessKey: randomBytes(32).toString("hex"),
});
for (const { mime, extensions } of formats) {
  const key = `pending/${crypto.randomUUID()}.${extensions[0]}`;
  const url = new URL(`https://r2.example.invalid/private/${key}`);
  url.searchParams.set("X-Amz-Expires", "300");
  const signed = await signer.sign(url.href, {
    method: "PUT", headers: { "Content-Type": mime },
    aws: { signQuery: true, allHeaders: true },
  });
  const params = new URL(signed.url).searchParams;
  assert.equal(params.get("X-Amz-Algorithm"), "AWS4-HMAC-SHA256");
  assert.equal(params.get("X-Amz-Expires"), "300");
  assert.ok(params.get("X-Amz-Credential")?.endsWith("/auto/s3/aws4_request"));
  assert.equal(params.get("X-Amz-SignedHeaders"), "content-type;host");
  assert.ok(params.has("X-Amz-Signature"));
  assert.equal(signed.body, null);
  // El cliente necesita solo la URL, el tipo firmado y el archivo local.
  const put = new Request(signed.url, {
    method: "PUT", credentials: "omit", headers: { "Content-Type": mime },
    body: new Blob(["synthetic"], { type: mime }),
  });
  assert.equal(put.headers.get("content-type"), mime);
  assert.equal(put.headers.has("authorization"), false);
}
console.log("OK · 8 solicitudes PUT preparadas sin conexión; aceptación por R2 no comprobada");
