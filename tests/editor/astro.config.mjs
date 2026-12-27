import { defineConfig } from "astro/config";
import tailwindcss from "@tailwindcss/vite";
import { fileURLToPath } from "node:url";

// Sitio estático aislado: no importar la configuración del Worker ni sus bindings.
const src = fileURLToPath(new URL("../../src", import.meta.url));
export default defineConfig({
  publicDir: "../../public",
  vite: {
    plugins: [tailwindcss()],
    resolve: { alias: { "@": src, "@components": `${src}/components`, "@layouts": `${src}/layouts`, "@lib": `${src}/lib` } },
  },
});
