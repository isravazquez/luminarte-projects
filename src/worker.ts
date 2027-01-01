import astro from "@astrojs/cloudflare/entrypoints/server";
import { cleanMedia } from "./lib/storage/maintenance";

export default {
  fetch: astro.fetch,
  async scheduled(_event: ScheduledController, env: { DB: D1Database; MEDIA_BUCKET: R2Bucket }) {
    console.info("media-cleanup", await cleanMedia(env.DB, env.MEDIA_BUCKET));
  },
};
