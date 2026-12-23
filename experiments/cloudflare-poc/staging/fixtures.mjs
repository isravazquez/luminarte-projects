import { createHash, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { hashPassword } from "better-auth/crypto";

// 1F.2: un único operador independiente, sin credenciales reutilizables de la PoC.
export async function operator(email, password) {
  if (!/^[\w.+-]+@[\w.-]+\.[a-z]{2,}$/i.test(email) || /\.invalid$/i.test(email) || password.length < 24) {
    throw new Error("Usar un correo de operador y una contraseña nueva de al menos 24 caracteres");
  }
  const id = randomUUID();
  return `INSERT INTO user (id,name,email,email_verified,role) VALUES ('${id}','Staging','${email}',1,'employee');
INSERT INTO account (id,account_id,provider_id,user_id,password,updated_at) VALUES ('${randomUUID()}','${id}','credential','${id}','${await hashPassword(password)}',unixepoch()*1000);`;
}

export function fixtures() {
  const sql = [];
  const objects = [];
  for (const model of ["lit", "plain"]) {
    const slug = `ar-${model}`;
    sql.push(`INSERT INTO projects(id,slug) VALUES ('${slug}','${slug}');`,
      `INSERT INTO project_revisions(id,project_id,state,name,description) VALUES ('${slug}','${slug}','published','AR · ${model}','160 × 85 × 16 cm · Prueba sintética');`);
    for (const name of model === "lit" ? ["lit.glb", "test.mp4"] : ["plain.glb"]) {
      const bytes = readFileSync(`../../tests/fixtures/baseline/${name}`);
      const sha = createHash("sha256").update(bytes).digest("hex");
      const ext = name.split(".")[1];
      const mime = ext === "glb" ? "model/gltf-binary" : "video/mp4";
      const key = `published-${randomUUID()}.${ext}`;
      const draft = `draft-${randomUUID()}.${ext}`;
      objects.push({ name, key, draft, sha, mime, size: bytes.length });
      sql.push(`INSERT INTO assets(id,project_id,original_name,storage_key,public_key,mime,size_bytes,sha256,position,uploaded_by)
VALUES ('${randomUUID()}','${slug}','${name}','${draft}','${key}','${mime}',${bytes.length},'${sha}',0,(SELECT id FROM user WHERE role='employee' AND (SELECT count(*) FROM user)=1));`,
        `INSERT INTO revision_assets VALUES ('${slug}','${ext === "glb" ? "model" : "video"}',0,'/media/${key}');`);
    }
  }
  return { sql: sql.join("\n"), objects };
}
