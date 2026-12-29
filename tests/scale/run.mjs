import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { databases, local } from "./local.mjs";
import { probes } from "./probes.mjs";

mkdirSync(".wrangler", { recursive: true });
const root = mkdtempSync(resolve(".wrangler/scale-"));
const report = [];
const rich = process.argv.includes("--rich");
const destination = `.wrangler/scale${rich ? "-rich" : ""}${process.argv.includes("--usdz") ? "-usdz" : ""}.json`;
try {
  for await (const { copy, ...size } of databases(root, rich)) {
    const results = await local(copy, db => probes(db, size.count, rich));
    report.push({ ...size, ...results });
    rmSync(copy, { recursive: true, force: true });
  }
  writeFileSync(destination, JSON.stringify(report, null, 2) + "\n");
  console.log("OK · tres escalas, integridad y equivalencia de Proposal ·", destination);
} finally {
  rmSync(root, { recursive: true, force: true });
}
