import { handle } from "@astrojs/cloudflare/handler";

// Marca toda respuesta que atraviesa el punto de entrada, incluso un 404.
export default {
  async fetch(request, env, context) {
    const result = await handle(request, env, context);
    const response = new Response(result.body, result);
    response.headers.set("X-Poc-Worker", "executed");
    return response;
  },
} satisfies ExportedHandler<Env>;
