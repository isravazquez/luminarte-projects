export interface Project {
  name: string;
  slug: string;
  status: "Publicado" | "Borrador" | "Con cambios";
  owner: string;
  minutes: number;
  thumbnail: string;
  archived: boolean;
  created: number;
}

const samples = [
  ["Yoikami Sushi", "yoikami-sushi-6bcdfcf5", "Publicado", 3],
  ["Cactus Bloom", "cactus-bloom-79fd4417", "Borrador", 26],
  ["Mamba", "mamba-33de0c8d", "Con cambios", 120],
  ["El Molino", "el-molino-ec8a7dea", "Publicado", 245],
  ["Alboa", "alboa-3020c404", "Publicado", 1500],
  ["Emina Gelateria", "emina-gelateria-fc1de75c", "Borrador", 2600],
  ["Pirma", "pirma-09e6b8f1", "Publicado", 4000],
  ["Studio Diseño", "studio-diseno-c720603d", "Publicado", 5100],
] as const;

export const projects: Project[] = samples.map(([name, slug, status, minutes], i) => ({
  name, slug, status, minutes, owner: ["Jorge Vázquez", "Jaime López", "Eduardo Reyes"][i % 3],
  thumbnail: `/examples/${i}.webp`, archived: i === 7, created: i,
}));
