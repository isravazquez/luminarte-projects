import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { databases, local } from "./local.mjs";
import { probes } from "./probes.mjs";

mkdirSync(".wrangler", { recursive: true });
const root = mkdtempSync(resolve(".wrangler/scale-"));
const report = [];
try {
  for await (const { copy, ...size } of databases(root)) {
    const results = await local(copy, db => probes(db, size.count));
    report.push({ ...size, ...results });
    rmSync(copy, { recursive: true, force: true });
  }
  writeFileSync(".wrangler/scale.json", JSON.stringify(report, null, 2) + "\n");
  console.log("OK · tres escalas, integridad y equivalencia de Proposal · .wrangler/scale.json");
} finally {
  rmSync(root, { recursive: true, force: true });
}
