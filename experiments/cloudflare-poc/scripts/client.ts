import { readFileSync } from "node:fs";
import { request } from "node:https";
import assert from "node:assert/strict";

export const users: { email: string; password: string; role: string }[] =
  JSON.parse(readFileSync(".wrangler/test-users.json", "utf8"));
const origin = "https://127.0.0.1:8788";
export const login = "/api/auth/sign-in/email";
export const session = "/api/access/session";
export const credentials = ({ email, password }: typeof users[number]) => ({ email, password });

export function call(path: string, data?: object, cookie = "", from = origin, site = "same-origin") {
  return new Promise<{ status: number; body: string; queries: number; cookie: string; attributes: string }>((resolve, reject) => {
    // Solo este cliente de pruebas acepta el certificado autofirmado de Wrangler en loopback.
    const req = request(origin + path, {
      rejectUnauthorized: false,
      method: data ? "POST" : "GET",
      headers: {
        ...(data && { "content-type": "application/json", "sec-fetch-site": site }),
        ...(data && from && { origin: from }), ...(cookie && { cookie }),
      },
    }, res => {
      let body = "";
      res.setEncoding("utf8");
      res.on("data", part => { body += part; });
      res.on("end", () => {
        const [cookie, ...attributes] = (res.headers["set-cookie"]?.find(c => c.includes("session_token=")) ?? "").split(";");
        resolve({ status: res.statusCode!, body, queries: Number(res.headers["x-poc-auth-queries"]),
          cookie, attributes: attributes.join(";") });
      });
    });
    req.on("error", reject);
    req.setTimeout(15000, () => req.destroy(new Error("Timeout HTTPS local")));
    req.end(data && JSON.stringify(data));
  });
}

export async function expectStatus(expected: number, ...args: Parameters<typeof call>) {
  const result = await call(...args);
  assert.equal(result.status, expected, `${args[0]}: ${result.status}, se esperaba ${expected}`);
  return result;
}
