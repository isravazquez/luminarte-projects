// Worker aislado para medir el KDF sin D1, Astro ni datos de usuarios.
import { hashPassword, verifyPassword } from "better-auth/crypto";

let fixture: { password: string; hash: string } | undefined;
export default {
  async fetch(request) {
    const url = new URL(request.url);
    if (url.hostname !== "127.0.0.1" || request.method !== "POST" || request.headers.get("x-local-test") !== "kdf") {
      return new Response(null, { status: 404 });
    }
    const password = crypto.randomUUID();
    if (url.pathname === "/hash") {
      fixture = { password, hash: await hashPassword(password) };
    } else if (url.pathname !== "/verify" || !fixture || !await verifyPassword(fixture)) {
      return new Response(null, { status: 400 });
    }
    return new Response(null, { status: 204 });
  },
} satisfies ExportedHandler;
