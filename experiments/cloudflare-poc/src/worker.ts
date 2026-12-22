import { handle } from "@astrojs/cloudflare/handler";
import { authQueries } from "./auth/queries";

// Marca toda respuesta que atraviesa el punto de entrada, incluso un 404.
export default {
  async fetch(request, env, context) {
    const queries = { count: 0 };
    const result = await authQueries.run(queries, () => handle(request, env, context));
    const response = new Response(result.body, result);
    response.headers.set("X-Poc-Worker", "executed");
    response.headers.set("X-Poc-Auth-Queries", String(queries.count));
    return response;
  },
} satisfies ExportedHandler<Env>;
