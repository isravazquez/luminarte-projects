import { z } from "astro/zod";
import { plainText, type Description } from "./document.ts";

export const richText = z.strictObject({
  version: z.literal(1),
  lines: z.array(z.strictObject({
    bullet: z.boolean(),
    runs: z.array(z.strictObject({ text: z.string().max(6000), bold: z.boolean(), italic: z.boolean() })).max(1000),
  })).max(6000),
}).refine(value => plainText(value.lines).length <= 6000);

// Cada grupo de viñetas consecutivas pertenece a una misma lista semántica.
export function displayBlocks(lines: Description) {
  const rows = lines.map(line => ({
    bullet: line.bullet,
    runs: line.runs.map(({ text, bold, italic }) => ({ text, bold, emphasis: italic })),
  }));
  const blocks: { list: boolean; rows: typeof rows }[] = [];
  for (const row of rows) {
    const last = blocks.at(-1);
    if (row.bullet && last?.list) last.rows.push(row);
    else blocks.push({ list: row.bullet, rows: [row] });
  }
  return blocks;
}
