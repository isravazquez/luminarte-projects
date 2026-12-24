import { createHash, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
export function fixtures() {
  const sql = ["INSERT INTO user (id,name,email) VALUES ('fixture','Fixture','fixture@example.invalid');"];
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
VALUES ('${randomUUID()}','${slug}','${name}','${draft}','${key}','${mime}',${bytes.length},'${sha}',0,'fixture');`,
        `INSERT INTO revision_assets VALUES ('${slug}','${ext === "glb" ? "model" : "video"}',0,'/media/${key}');`);
    }
  }
  return { sql: sql.join("\n"), objects };
}
