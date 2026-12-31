import { defineConfig } from "astro/config";
import cloudflare from "@astrojs/cloudflare";
import tailwindcss from "@tailwindcss/vite";
import { syncDraco } from "./scripts/draco.mjs";

syncDraco();

export default defineConfig({
  output: "server",
  adapter: cloudflare({ imageService: "passthrough" }),
  session: false,
  devToolbar: {
    enabled: false,
  },
  vite: {
    plugins: [tailwindcss()],
    // Los módulos del panel deben cargarse desde 'self' bajo su CSP.
    build: { assetsInlineLimit: path => /(?:Shell|ProjectList)\..*\.js$/.test(path) ? false : undefined },
  },
});
