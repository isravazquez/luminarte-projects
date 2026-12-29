/** Datos de una sola revisión. Las URLs están resueltas y en orden de presentación. */
export interface Proposal {
  slug: string;
  name: string | null;
  description: string | null;
  lines?: import("../admin/document").Description;
  bloom?: "auto" | "on" | "off";
  cover?: string;
  model: string | null;
  usdz?: string;
  images: readonly string[];
  videos: readonly string[];
}
