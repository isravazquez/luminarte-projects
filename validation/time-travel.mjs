import { createHash } from "node:crypto";
import { source, writeState } from "./upgrade.mjs";

// Diagnósticos cerrados: ni respuestas de Cloudflare ni valores de D1 en logs.
export class RecoveryError extends Error {}

export async function recoveryPoint(read, lookup) {
  const snapshot = async () => {
    const [row] = await read(`SELECT (${source}) AS ok, ${writeState} AS state, unixepoch() AS utc`);
    if (row?.ok !== 1 || !row.state) throw new RecoveryError("Inventario D1 incompatible o sesión activa");
    if (!Number.isSafeInteger(row.utc) || Math.abs(Date.now() - row.utc * 1000) > 60000) {
      throw new RecoveryError("Hora de D1 ausente o fuera de la ventana");
    }
    return row;
  };
  const before = await snapshot();
  const timestamp = new Date(before.utc * 1000).toISOString();
  const resolve = async () => {
    let result;
    try {
      result = await lookup(timestamp);
    } catch {
      throw new RecoveryError("No se pudo consultar Time Travel");
    }
    const bookmark = result?.bookmark;
    if (!bookmark) throw new RecoveryError("D1 no devolvió un bookmark");
    if (typeof bookmark !== "string" || !/^(?:[0-9a-f]{8}-){3}[0-9a-f]{32}$/i.test(bookmark)) {
      throw new RecoveryError("Formato de bookmark no reconocido");
    }
    return bookmark;
  };
  // Un instante fijo es reproducible. El bookmark actual puede avanzar sin escrituras.
  const bookmark = await resolve();
  if (await resolve() !== bookmark) throw new RecoveryError("Time Travel inestable para el mismo instante UTC");
  const after = await snapshot();
  if (before.state !== after.state) throw new RecoveryError("Cambios concurrentes en D1");
  if (after.utc < before.utc || after.utc - before.utc > 60) throw new RecoveryError("Ventana de recuperación vencida");
  return { timestamp, state: before.state, fingerprint: createHash("sha256").update(bookmark).digest("hex") };
}
