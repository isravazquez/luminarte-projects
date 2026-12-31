// Transporte exclusivo de Miniflare local. Nunca se importa desde src/.
import { createServer as http } from "node:http";
import { createServer as https } from "node:https";
import { execFileSync } from "node:child_process";
import { randomUUID, createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { extname, join } from "node:path";
import { projects } from "./src/projects.ts";
import { partBytes } from "../../src/lib/storage/contracts.ts";
import { Readable } from "node:stream";
import { maintenanceTimer } from "../../src/lib/storage/maintenance.ts";

async function seed(db) {
  if (await db.prepare("SELECT EXISTS(SELECT 1 FROM user) AS used").first("used")) return;
  const users = [randomUUID(), randomUUID(), randomUUID()];
  const sql = (text, ...args) => db.prepare(text).bind(...args);
  const batch = users.map((id, i) => sql(`INSERT INTO user(id,name,email,role,status) VALUES (?,?,?,?,?)`,
    id, projects[i].owner, `synthetic.${["admin", "staff", "other"][i]}@gmail.com`,
    i ? "employee" : "admin", i < 2 ? "pending" : "disabled"));
  for (let i = 0; i < 33; i++) {
    const sample = projects[i % projects.length];
    const { name, slug, status, minutes } = i < projects.length ? sample : {
      name: `Fachada ${i}`, slug: `fachada-${i}`, status: "Publicado", minutes: i * 900,
    };
    const id = randomUUID(), author = users[i % 3], rev = randomUUID();
    batch.push(sql(`INSERT INTO projects(id,slug,created_by,updated_by,updated_at)
      VALUES (?,?,?,?,unixepoch()-?)`, id, slug, author, author, minutes * 60));
    const draft = (key, n) => sql(`INSERT INTO project_revisions
      (id,project_id,revision_number,name,created_by,updated_by) VALUES (?,?,?,?,?,?)`,
      key, id, n, name, author, author);
    batch.push(draft(rev, 1));
    if (status !== "Borrador") {
      function addFile(key, kind, mime, position = 0) {
        const file = randomUUID(), bytes = readFileSync(fixture(key));
        batch.push(sql(`INSERT INTO assets(id,project_id,kind,storage_key,public_key,original_name,
          mime_type,size_bytes,sha256,status,uploaded_by) VALUES (?,?,?,?,?,?,?,?,?,'ready',?)`,
          file, id, kind, `fixtures/${id}/${file}`, key, key.split("/").at(-1), mime, bytes.length,
          createHash("sha256").update(bytes).digest("hex"), author),
          sql(`INSERT INTO revision_assets(revision_id,project_id,asset_id,kind,position) VALUES (?,?,?,?,?)`,
            rev, id, file, kind, position));
      }
      addFile(`examples/${i}.webp`, "image", "image/webp");
      if (!i) {
        addFile("examples/34.webp", "image", "image/webp", 1);
        addFile("examples/lit.glb", "model", "model/gltf-binary");
        addFile("examples/test.mp4", "video", "video/mp4");
      }
      batch.push(sql(`UPDATE project_revisions SET state='published',published_at=unixepoch(),published_by=? WHERE id=?`, author, rev));
    }
    if (status === "Con cambios") batch.push(draft(randomUUID(), 2));
    if (i === 7) batch.push(sql("UPDATE projects SET archived_at=unixepoch() WHERE id=?", id));
  }
  await db.batch(batch);
}

function fixture(key) {
  const filename = key.split("/").at(-1);
  return filename.endsWith(".webp") ? `tests/panel/public/examples/${parseInt(filename) % 8}.webp`
    : `tests/fixtures/baseline/${filename}`;
}

export const local = "https://127.0.0.1:4328";

// WebKit no acepta cookies Secure sobre HTTP, ni siquiera en loopback.
// Certificado exclusivo de este proceso, sin instalar una CA ni cambiar el llavero.
function loopbackTLS() {
  const dir = mkdtempSync(join(tmpdir(), "luminarte-panel-"));
  try {
    const key = join(dir, "key.pem");
    const config = join(dir, "local.cnf");
    writeFileSync(config, `[req]
prompt = no
distinguished_name = subject
[subject]
CN = 127.0.0.1
[local]
subjectAltName = IP:127.0.0.1
basicConstraints = critical,CA:FALSE
keyUsage = critical,digitalSignature,keyEncipherment
extendedKeyUsage = serverAuth
`);
    const cert = execFileSync("openssl", ["req", "-newkey", "rsa:2048", "-nodes", "-x509",
      "-sha256", "-days", "1", "-keyout", key, "-config", config, "-extensions", "local"],
      { stdio: ["ignore", "pipe", "ignore"] });
    return { key: readFileSync(key), cert };
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

function failure(res, status) {
  const message = status === 429 ? "Demasiados intentos. Espera un minuto." :
    status === 403 ? "Acceso denegado." : "No se pudo completar la solicitud local.";
  res.writeHead(status, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store",
    "Referrer-Policy": "no-referrer", "Content-Security-Policy": "default-src 'none'; frame-ancestors 'none'" })
    .end(`<!doctype html><html lang="es"><title>Panel local</title><p>${message}</p><a href="${local}/login">Volver al acceso</a></html>`);
}
const types = { ".js": "text/javascript", ".wasm": "application/wasm", ".css": "text/css", ".woff2": "font/woff2", ".mp4": "video/mp4", ".glb": "model/gltf-binary",
  ".woff": "font/woff", ".avif": "image/avif", ".png": "image/png", ".webp": "image/webp" };

export async function serve({ mf, db, google, origin, gate, claims, staff }) {
  await seed(db);
  const bucket = await mf.getR2Bucket("MEDIA_BUCKET");
  const tickets = new Map();
  for (const row of (await db.prepare("SELECT storage_key,public_key,mime_type FROM assets WHERE storage_key LIKE 'fixtures/%'").all()).results) {
    const bytes = readFileSync(fixture(row.public_key));
    await bucket.put(row.storage_key, bytes, { httpMetadata: { contentType: row.mime_type },
      sha256: createHash("sha256").update(bytes).digest("hex") });
  }
  const redirect = http((req, res) => {
    if (req.headers.host !== "127.0.0.1:4327" || req.method !== "GET") return failure(res, 403);
    res.writeHead(303, { Location: `${local}/login`, "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" }).end();
  });
  const server = https(loopbackTLS(), async (req, res) => {
    try {
      const post = req.method === "POST";
      const url = new URL(req.url, local);
      const path = url.pathname;
      const editorial = post && path === "/api/editorial";
      const media = post && path === "/api/media/uploads";
      const users = post && path === "/api/users";
      const maintenance = post && path === "/api/media/maintenance";
      const command = editorial || users || media || maintenance;
      // Transporte de pruebas: cada permiso emitido por el Worker se canjea una vez en loopback.
      if (req.method === "PUT") {
        const ticket = tickets.get(path);
        if (`https://${req.headers.host}` !== local || req.headers.origin !== local || !ticket ||
            ticket.until <= Date.now() || req.headers["content-type"] !== ticket.mime ||
            Number(req.headers["content-length"]) !== ticket.size) return failure(res, 403);
        tickets.delete(path);
        const chunks = [];
        for await (const chunk of req) chunks.push(chunk);
        const bytes = Buffer.concat(chunks);
        const object = ticket.upload
          ? await bucket.resumeMultipartUpload(ticket.key, ticket.upload).uploadPart(ticket.number, bytes)
          : await bucket.put(ticket.key, bytes, { onlyIf: { etagDoesNotMatch: "*" },
            httpMetadata: { contentType: ticket.mime } });
        return res.writeHead(object ? 200 : 412, object ? { ETag: `"${object.etag}"` } : {}).end();
      }
      const type = command ? "application/json" : "application/x-www-form-urlencoded";
      if (`https://${req.headers.host}` !== local || (post && (req.headers.origin !== local ||
          req.headers["sec-fetch-site"] === "cross-site" ||
          req.headers["content-type"]?.split(";")[0] !== type ||
          req.headers["transfer-encoding"] || Number(req.headers["content-length"] ?? 0) > (command ? 131072 : 0))) ||
          !["POST", "GET", "HEAD"].includes(req.method)) return failure(res, 403);
      if (!post && path.startsWith("/media/")) {
        const headers = new Headers();
        for (const name of ["cookie", "range", "if-range", "sec-fetch-site"]) {
          if (req.headers[name]) headers.set(name, req.headers[name]);
        }
        const response = await mf.dispatchFetch(origin + path + url.search, {
          method: req.method, headers, redirect: "manual",
        });
        res.writeHead(response.status, Object.fromEntries(response.headers));
        if (!response.body) return res.end();
        const stream = Readable.fromWeb(response.body);
        res.on("close", () => stream.destroy());
        return stream.on("error", () => res.destroy()).pipe(res);
      }
      if (req.method === "HEAD") return failure(res, 405);
      if (/^\/(?:_astro\/[\w.-]+|vendor\/[\w.-]+\.js|vendor\/draco\/\w+\.(?:js|wasm)|logo\.avif|logo\.png|favicon\.png)$/.test(path)) {
        const file = `dist/client${path}`;
        const bytes = readFileSync(file);
        return res.writeHead(200, { "Content-Type": types[extname(file)] }).end(bytes);
      }
      if (!command && !/^\/(?:login|admin(?:\/users|\/preview|\/share\/[a-z0-9-]+|\/projects(?:\/(?:new|[0-9a-f-]{36}))?)?|preview\/[a-z0-9-]+|api\/auth\/(?:session|sign-in\/social|sign-out))$/.test(path)) {
        return failure(res, 404);
      }
      // El visor debe generar el mismo canonical que el QR, incluso en la demo.
      const send = (url, cookie, body) => mf.dispatchFetch((url.startsWith("/preview/") ? local : origin) + url, {
        method: body === undefined ? "GET" : "POST", redirect: "manual", body,
        headers: { cookie, "cf-connecting-ip": "192.0.2.1", "sec-fetch-site": "same-origin",
          ...(body === undefined ? {} : { origin, "content-type": type }),
          ...(editorial || media || maintenance ? { "x-editor-user": req.headers["x-editor-user"] ?? "" } : {}) },
      });
      const cookies = response => response.headers.getSetCookie().map(c => c.split(";")[0]).join("; ");
      let cookie = req.headers.cookie || "";
      if (path === "/login" && !post) {
        const ticket = await send("/login", "", `gate=${gate}`);
        if (ticket.status !== 303) return failure(res, ticket.status);
        res.setHeader("Set-Cookie", ticket.headers.getSetCookie());
        cookie = cookies(ticket);
      }
      let payload = "";
      if (command) {
        req.setEncoding("utf8");
        for await (const part of req) payload += part;
        const allowed = maintenance ? ["simulate", "apply-batch"]
          : media ? ["reserve", "sign", "receive", "verify", "cancel", "commit"]
          : users ? ["invite", "role", "rename", "disable", "activate", "revoke"]
          : ["write", "publish", "archive", "unarchive", "unpublish"];
        if (!allowed.includes(JSON.parse(payload)?.action)) return failure(res, 403);
      }
      const employee = url.search === "?employee=1";
      let response = await send(path + (employee ? "" : url.search), cookie, post ? payload : undefined);
      if (media && response.ok && JSON.parse(payload).action === "sign") {
        const batch = await response.json();
        for (const [key, item] of tickets) if (item.until <= Date.now()) tickets.delete(key);
        for (const part of batch.parts) {
          const signed = new URL(part.url);
          const key = signed.pathname.slice("/luminarte-projects-media/".length);
          const total = await db.prepare("SELECT size_bytes FROM media_uploads WHERE pending_key=?").bind(key).first("size_bytes");
          const upload = signed.searchParams.get("uploadId");
          const size = upload ? Math.min(partBytes, total - (part.number - 1) * partBytes) : total;
          const route = `/local-put/${randomUUID()}`;
          tickets.set(route, { key, upload, size, number: part.number, mime: part.headers["content-type"],
            until: Date.now() + 1000 * Number(signed.searchParams.get("X-Amz-Expires")) });
          part.url = route;
        }
        return res.writeHead(200, { "Content-Type": "application/json", "Cache-Control": "no-store" }).end(JSON.stringify(batch));
      }
      if (post && path.endsWith("/social") && response.status === 303) {
        const params = new URL(response.headers.get("location")).searchParams;
        const query = new URLSearchParams({ code: google.issue(params, employee ? staff : claims), state: params.get("state") });
        response = await send(`/api/auth/callback/google?${query}`, `${cookie}; ${cookies(response)}`);
      }
      if (!command && response.status >= 400) return failure(res, response.status);
      for (const [key, value] of response.headers) {
        if (["content-type", "referrer-policy", "cache-control", "x-robots-tag", "content-security-policy"].includes(key)) {
          res.setHeader(key, value);
        }
      }
      if (path.startsWith("/preview/")) {
        res.setHeader("Content-Security-Policy", "default-src 'self' data: blob:; worker-src 'self' blob:; style-src 'self' 'unsafe-inline'; script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval'");
      }
      const location = response.headers.get("location");
      if (location) res.setHeader("Location", new URL(location, origin).pathname);
      if (response.headers.has("set-cookie")) res.setHeader("Set-Cookie", response.headers.getSetCookie());
      if (employee && path === "/login" && !post) {
        const html = (await response.text()).replace('action="/api/auth/sign-in/social"',
          'action="/api/auth/sign-in/social?employee=1"');
        return res.writeHead(response.status).end(html);
      }
      res.writeHead(response.status).end(Buffer.from(await response.arrayBuffer()));
    } catch { failure(res, 500); }
  });
  const listen = (listener, port) => new Promise((resolve, reject) => {
    listener.once("error", reject);
    listener.listen(port, "127.0.0.1", resolve);
  });
  let maintenance;
  try {
    await listen(server, 4328);
    await listen(redirect, 4327);
    if (process.argv.includes("--maintenance")) {
      const execute = maintenanceTimer(db, bucket, process.argv.includes("--apply"));
      const tick = () => execute(Date.now());
      await tick();
      maintenance = setInterval(tick, 15 * 60000);
    }
    console.log(`Panel local · ${local}/login · ${claims.sub ? "Empleado" : "Administrador"}`);
    await new Promise(resolve => {
      for (const signal of ["SIGINT", "SIGTERM"]) process.once(signal, resolve);
    });
  } finally {
    clearInterval(maintenance);
    redirect.close();
    server.close();
  }
}
