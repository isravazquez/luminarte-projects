import { readFileSync } from "node:fs";
import { operator } from "./fixtures.mjs";

// Solo en 1F.2. Entrada por stdin; redirigir a un SQL temporal de permisos 0600.
if (process.stdout.isTTY || process.stdin.isTTY) throw new Error("Usar entrada y salida redirigidas");
const { email, password } = JSON.parse(readFileSync(0, "utf8"));
process.stdout.write(await operator(email, password));
