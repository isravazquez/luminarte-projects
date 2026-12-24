import { handle } from "@astrojs/cloudflare/handler";
const deny = () => new Response(null, { status: 404 });

export default {
  async fetch(request, env, context) {
    const url = new URL(request.url);
    if (!/^https:\/\/luminarte-projects-staging\.[a-z0-9-]+\.workers\.dev$/.test(env.STAGING_ORIGIN) ||
        url.origin !== env.STAGING_ORIGIN || url.search) return deny();
    const path = url.pathname;
    const ssr = /^\/preview\/ar-(lit|plain)$/.test(path) && request.method === "GET";
    const media = /^\/media\/published-[a-f0-9-]{36}\.(glb|mp4)$/.test(path) &&
      ["GET", "HEAD", "OPTIONS"].includes(request.method);
    return ssr || media ? handle(request, env, context) : deny();
  },
} satisfies ExportedHandler<Env>;
