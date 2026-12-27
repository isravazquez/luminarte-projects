export type Description = { bullet: boolean; runs: { text: string; bold: boolean; italic: boolean }[] }[];
export type Version = { lockVersion: number; draft: { revisionId: string; editVersion: number } | null };

export function plainText(lines: Description): string {
  return lines.map(line => line.runs.map(run => run.text).join("")).join("\n");
}

export function projectSlug(name: string, id: string): string {
  const prefix = name.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase()
    .replace(/[^a-z0-9]+/g, "-").slice(0, 111).replace(/^-|-$/g, "");
  return `${prefix || "proyecto"}-${id.slice(0, 8)}`;
}
