import { partBytes, transfer, validateFiles, type Intent, type Upload } from "../../../lib/storage/contracts.ts";

type Ticket = { number: number; url: string; headers: Record<string, string> };
type Reservation = Pick<Upload, "id" | "assetId" | "method" | "status">;
type Progress = { index: number; loaded: number; size: number; totalLoaded: number; totalSize: number };
type Options = {
  operation: string; userId: string; input: Intent; files: readonly (Blob | null)[];
  progress: (value: Progress) => void;
};

export class TransferError extends Error {
  readonly status: number;
  readonly reason: "transfer" | "security" | "unsupported" | "format";
  constructor(status: number, reason: TransferError["reason"] = "transfer") {
    super(status === 410 ? "La subida caducó. Vuelve a guardar para iniciar una nueva." :
      status === 401 ? "Inicia sesión para reanudar la subida." :
      status === 409 ? "La reserva ha cambiado o ha caducado. Revisa el proyecto antes de guardar." :
      status === 403 ? "No tienes permiso para continuar esta subida." :
      status === 413 ? "Revisa el tamaño de los archivos y la descripción." :
      status === 400 ? "Revisa los nombres y formatos de los archivos." :
      "No se pudo completar la subida. Conserva los archivos y vuelve a intentarlo.");
    this.status = status;
    this.reason = reason;
  }
}

function wait(ms: number, signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    signal.throwIfAborted();
    const stop = () => { clearTimeout(timer); reject(signal.reason); };
    const timer = setTimeout(() => { signal.removeEventListener("abort", stop); resolve(); }, ms);
    signal.addEventListener("abort", stop, { once: true });
  });
}

async function retry<T>(signal: AbortSignal, run: (attempt: number) => Promise<T>) {
  for (let attempt = 0; ; attempt++) {
    signal.throwIfAborted();
    try { return await run(attempt); }
    catch (error) {
      if (attempt >= 3 || !(error instanceof TransferError) ||
        (error.status < 500 && ![0, 408, 429].includes(error.status))) throw error;
      await wait(500 * 2 ** attempt + Math.random() * 250, signal);
    }
  }
}

async function post<T>(user: string, body: unknown, signal: AbortSignal): Promise<T> {
  const response = await fetch("/api/media/uploads", {
    method: "POST", credentials: "same-origin", redirect: "error", cache: "no-store",
    headers: { "Content-Type": "application/json", "X-Editor-User": user },
    body: JSON.stringify(body), signal: AbortSignal.any([signal, AbortSignal.timeout(
      body && typeof body === "object" && "action" in body && body.action === "verify" ? 120000 : 30000)]),
  }).catch(() => { signal.throwIfAborted(); throw new TransferError(0); });
  if (!response.ok) {
    const info = response.status === 422 ? await response.json().catch(() => null) : null;
    const code = info && typeof info === "object" && "code" in info ? info.code : null;
    throw new TransferError(response.status,
      code === "security" || code === "unsupported" || code === "format" ? code : "transfer");
  }
  return response.json();
}

function put(ticket: Ticket, blob: Blob, multipart: boolean, signal: AbortSignal, update: (n: number) => void) {
  return new Promise<string>((resolve, reject) => {
    signal.throwIfAborted();
    const xhr = new XMLHttpRequest();
    const stop = () => xhr.abort();
    xhr.open("PUT", ticket.url);
    xhr.timeout = 600000;
    for (const [key, value] of Object.entries(ticket.headers)) xhr.setRequestHeader(key, value);
    xhr.upload.onprogress = event => update(Math.min(blob.size, event.loaded));
    xhr.onloadend = () => signal.removeEventListener("abort", stop);
    xhr.onabort = () => reject(signal.reason);
    xhr.onerror = xhr.ontimeout = () => reject(new TransferError(0));
    xhr.onload = () => {
      // Una respuesta perdida del PUT condicional puede dejar el objeto ya creado.
      if (!multipart && xhr.status === 412) return resolve("");
      if (xhr.status < 200 || xhr.status >= 300) {
        return reject(new TransferError(xhr.status === 403 ? 408 : xhr.status));
      }
      const etag = xhr.getResponseHeader("ETag")?.replace(/^"|"$/g, "") ?? "";
      if (multipart && !etag) return reject(new TransferError(422));
      resolve(etag);
    };
    signal.addEventListener("abort", stop, { once: true });
    xhr.send(blob);
  });
}

// Solo ETags de partes en esta pestaña. Si no hay almacenamiento, se pueden repetir las partes.
function receipts(key: string, count: number): string[] {
  try {
    const data: unknown = JSON.parse(sessionStorage.getItem(key) ?? "[]");
    if (Array.isArray(data) && data.length <= count &&
      data.every(tag => tag === null || (typeof tag === "string" && /^[a-zA-Z0-9._+/=-]{1,256}$/.test(tag)))) return data;
  } catch { /* almacenamiento bloqueado */ }
  return [];
}
function remember(key: string, tags?: string[]) {
  try {
    if (tags) sessionStorage.setItem(key, JSON.stringify(tags));
    else sessionStorage.removeItem(key);
  } catch { /* la transferencia continúa en memoria */ }
}

const active = new Set<string>();

// Se invoca al guardar. Reanudar con la misma operación, intención y archivos reseleccionados.
export function transferMedia(options: Options) {
  const { userId, operation, input, files, progress } = options;
  const totalSize = validateFiles(input.files);
  if (active.has(operation) || files.length !== input.files.length) throw new TransferError(409);
  active.add(operation);
  const controller = new AbortController();
  const signal = controller.signal;
  const loaded = files.map(() => 0);
  let rows: Reservation[] = [];
  const call = <T>(body: unknown) => retry(signal, () => post<T>(userId, body, signal));
  // Al cancelar, permitir que termine la reserva para que la anulación no se adelante al alta.
  const reserve = retry(signal, () => post<Reservation[]>(userId, { action: "reserve", operation, input },
    new AbortController().signal));
  async function run() {
    rows = await reserve;
    for (const [index, row] of rows.entries()) {
      signal.throwIfAborted();
      const { id, method, status } = row;
      const size = input.files[index].sizeBytes;
      const update = (bytes: number) => {
        loaded[index] = bytes;
        progress({ index, loaded: bytes, size, totalLoaded: loaded.reduce((a, b) => a + b, 0), totalSize });
      };
      if (status === "expired") throw new TransferError(410);
      if (["failed", "cancelled"].includes(status)) throw new TransferError(409);
      if (["verifying", "prepared", "committed"].includes(status) || method === "copy") {
        update(size);
        continue;
      }
      const file = files[index];
      if (!file || file.size !== size) throw new TransferError(422);
      const multipart = method === "multipart";
      const count = transfer(size).parts;
      const key = `media-parts:${id}`;
      const tags = multipart ? receipts(key, count) : [];
      // Conservar tamaños, no los Blob de todas las partes. Chromium puede agotar
      // su almacén de Blob antes del primer PUT si se fragmenta todo de una vez.
      const sizes = Array.from({ length: count }, (_, i) =>
        multipart ? Math.min(partBytes, size - i * partBytes) : size);
      const done = sizes.map((bytes, i) => tags[i] ? bytes : 0);
      const missing = sizes.map((_, i) => i + 1).filter(n => !tags[n - 1]);
      update(done.reduce((a, b) => a + b, 0));
      const sign = (numbers: number[]) => call<{ received: boolean; parts: Ticket[] }>({ action: "sign", id, numbers });
      let received = false;
      for (let start = 0; start < missing.length && !received; start += 4) {
        const batch = await sign(missing.slice(start, start + 4));
        if (batch.received) { received = true; break; }
        for (let i = 0; i < batch.parts.length; i += 2) {
          await Promise.all(batch.parts.slice(i, i + 2).map(async ticket => {
            const n = ticket.number - 1;
            const report = (bytes: number) => {
              done[n] = bytes;
              update(done.reduce((a, b) => a + b, 0));
            };
            tags[n] = await retry(signal, async attempt => {
              const fresh = attempt ? await sign([n + 1]) : batch;
              if (fresh.received) { received = true; return ""; }
              report(0);
              // Volver a crear la vista al reintentar: un Blob inválido no se recupera.
              const offset = n * partBytes;
              const chunk = multipart ? file.slice(offset, offset + sizes[n]) : file;
              return put(attempt ? fresh.parts[0] : ticket, chunk, multipart, signal, report);
            });
            if (multipart) remember(key, tags);
            report(sizes[n]);
          }));
        }
      }
      if (!received) {
        const parts = multipart ? tags.map((etag, i) => ({ partNumber: i + 1, etag })) : [];
        try { await call({ action: "receive", id, parts }); }
        catch (error) {
          if (error instanceof TransferError && (error.status === 422 || error.status >= 500)) remember(key);
          throw error;
        }
      }
      remember(key);
      update(size);
    }
    return operation;
  }
  const result = run().catch(error => {
    controller.abort();
    throw error;
  }).finally(() => active.delete(operation));
  return {
    result,
    async finish(checking: (index: number) => void, committing: () => void) {
      await result;
      for (const [index, row] of rows.entries()) {
        if (row.status === "committed") continue;
        checking(index);
        await call({ action: "verify", id: row.id });
      }
      signal.throwIfAborted();
      committing();
      const receipt = await call<{ revisionId: string; editVersion: number; lockVersion: number }>(
        { action: "commit", operation, input });
      return { receipt, ids: rows.map(row => row.assetId) };
    },
    async cancel() {
      controller.abort();
      await reserve.catch(() => undefined);
      const stop = new AbortController();
      await retry(stop.signal, () => post(userId, { action: "cancel", operation }, stop.signal));
      for (const row of rows) remember(`media-parts:${row.id}`);
    },
  };
}
