import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";

// Cada proceso usa su propia copia sintética. Rotar el orden sin solapar workerd.
const variants = process.argv.slice(2);
assert.ok(variants.length >= 2 && new Set(variants).size === variants.length &&
  variants[0] === "V0" && variants.every(v => /^V[0-3]$/.test(v)));
const rows = new Map();
const quantile = (values, i, p) => values.map(v => v[i]).sort((a,b) => a-b)[Math.ceil(p * values.length)-1];
for (let round = 0; round < variants.length; round++) {
  for (const variant of [...variants.slice(round), ...variants.slice(0, round)]) {
    const result = spawnSync(process.execPath, ["validation/test.mjs", "--snapshot", "--bench", "--series"], {
      env: { PATH: process.env.PATH, LOCAL_VARIANT: variant, WRANGLER_SEND_METRICS: "false" },
      encoding: "utf8", timeout: 180000,
    });
    assert.equal(result.status, 0, `Fallo en ${variant}; revisar la suite local antes de continuar`);
    const run = {};
    for (const line of result.stdout.split("\n").filter(l => l.startsWith("SERIES "))) {
      const { label, values } = JSON.parse(line.slice(7));
      if (values.length !== 25) continue;
      assert.ok(values.every(([cpu, wall]) => cpu > 0 && wall > 0));
      if (!rows.has(label)) rows.set(label, Object.fromEntries(variants.map(v => [v, []])));
      rows.get(label)[variant].push(...values);
      run[label] = quantile(values, 0, .5).toFixed(2);
    }
    assert.equal(Object.keys(run).length, 8);
    console.log(round+1, variant, JSON.stringify(run));
  }
}
console.log("ruta;variante;n;CPU50;CPU95;Wall50;Wall95;reducciónCPU50%;reducciónCPU95%");
for (const [label, series] of rows) {
  for (const variant of variants) {
    const values = series[variant];
    assert.equal(values.length, 25 * variants.length);
    const metrics = [0, 1].flatMap(i => [.5, .95].map(p => quantile(values, i, p)));
    const gains = [.5, .95].map(p => 100 * (1 - quantile(values, 0, p) / quantile(series.V0, 0, p)));
    console.log([label, variant, values.length, ...[...metrics, ...gains].map(n => n.toFixed(2))].join(";"));
  }
}
