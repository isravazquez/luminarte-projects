import { type Intent, type FileSpec, validateFiles, recoveryMs } from "../../../lib/storage/contracts";
import { digest, fileDigest, originals, weight } from "./media";
import type { Draft } from "./preview";
import { transferMedia, TransferError } from "./transfers";

export class FileProblem extends Error {}

type Receipt = { revisionId: string; editVersion: number; lockVersion: number };
type Pending = { operation: string; fingerprint: string; projectId: string; copy: boolean };
export function uploadSession(key: string, userId: string) {
  let pending: Pending | undefined;
  let previous: ReturnType<typeof transferMedia> | undefined;
  try {
    const stored = JSON.parse(sessionStorage.getItem(key) ?? "null");
    if (stored?.expires > Date.now()) pending = stored;
  } catch { /* La pestaña puede seguir guardando sin persistencia. */ }

  function forget() {
    pending = previous = undefined;
    try { sessionStorage.removeItem(key); } catch { /* Almacenamiento bloqueado. */ }
  }

  async function save(work: Draft, command: Omit<Intent, "files" | "coverSlot">, dialog: HTMLDialogElement,
    content: HTMLElement, title: HTMLElement, checkpoint: () => void): Promise<Receipt> {
    const list = originals(work);
    const total = document.createElement("small");
    const current = document.createElement("b");
    current.className = "transfer-name";
    const global = document.createElement("progress");
    const individual = document.createElement("progress");
    global.ariaLabel = "Progreso total";
    individual.ariaLabel = "Progreso del archivo";
    const cancel = document.createElement("button");
    cancel.textContent = "Cancelar subida";
    content.replaceChildren(total, global, current, individual, cancel);
    const close = dialog.querySelector("form button") as HTMLButtonElement;
    let task: ReturnType<typeof transferMedia> | undefined;
    let stopped = false;
    let index = 0;
    const stop = (event: Event) => {
      event.preventDefault();
      if (cancel.disabled) return;
      stopped = cancel.disabled = true;
      title.textContent = "Cancelando…";
      forget();
      void task?.cancel().catch(() => undefined);
    };
    cancel.onclick = stop;
    dialog.addEventListener("cancel", stop);
    close.addEventListener("click", stop);
    const check = () => { if (stopped) throw new DOMException("Cancelado", "AbortError"); };
    const files: FileSpec[] = [];
    try {
      const hashes = new Map<string, string>();
      const duplicates = new Set<string>();
      let cover = work.cover;
      for (let i = 0; i < list.length; i++) {
        const { item, kind, altText } = list[i];
        check();
        total.textContent = `Preparando ${files.length + 1} de ${list.length}`;
        current.textContent = item.name;
        const sha256 = item.sha256 ?? (item.file && await fileDigest(item.file, check));
        if (!sha256 || !item.mimeType || !item.sizeBytes) throw new FileProblem(`Vuelve a elegir ${item.name}.`);
        const kept = hashes.get(sha256);
        if (kept && (kind === "image" || kind === "video")) {
          if (cover === item.id) cover = kept;
          duplicates.add(item.id);
          list.splice(i--, 1);
          continue;
        }
        item.sha256 = sha256;
        hashes.set(sha256, item.id);
        files.push({ kind, originalName: item.name, mimeType: item.mimeType, sizeBytes: item.sizeBytes,
          sha256, sourceId: item.file ? undefined : item.id, altText, keepWithNewModel: item.keepWithNewModel });
      }
      try { validateFiles(files); }
      catch { throw new FileProblem("Revisa los nombres, la cantidad y el peso de los archivos."); }
      const input: Intent = { ...command, files,
        coverSlot: cover ? list.findIndex(({ item }) => item.id === cover) : null };
      const fingerprint = await digest(new TextEncoder().encode(JSON.stringify(input)).buffer);
      check();
      if (pending?.fingerprint !== fingerprint) {
        if (previous) await previous.cancel().catch(() => undefined);
        check();
        pending = { fingerprint, operation: crypto.randomUUID(), projectId: command.projectId, copy: !!command.copyFrom };
        try { sessionStorage.setItem(key, JSON.stringify({ ...pending, expires: Date.now() + recoveryMs })); }
        catch { /* Reintento en memoria. */ }
      }
      checkpoint();
      title.textContent = "Subiendo archivos";
      previous = task = transferMedia({
        operation: pending.operation, input, userId, files: list.map(({ item }) => item.file ?? null),
        progress(p) {
          index = p.index;
          global.value = p.totalLoaded / p.totalSize;
          individual.value = p.loaded / p.size;
          total.textContent = `${weight(p.totalLoaded)} de ${weight(p.totalSize)} · ${Math.floor(global.value * 100)} %`;
          current.textContent = `${list[index].item.name} · ${Math.floor(individual.value * 100)} %`;
        },
      });
      const { receipt, ids } = await task.finish(i => {
        index = i;
        title.textContent = "Comprobando archivos";
        total.textContent = `Archivo ${i + 1} de ${list.length}`;
        current.textContent = list[i].item.name;
        individual.removeAttribute("value");
      }, () => {
        title.textContent = "Guardando borrador…";
        close.disabled = cancel.disabled = true;
        content.replaceChildren(global);
      });
      if (!receipt?.revisionId || !Number.isInteger(receipt.editVersion) || !Number.isInteger(receipt.lockVersion) ||
          ids.length !== list.length || ids.some(id => !id)) throw Error("Guardado sin confirmar");
      work.cover = cover;
      if (duplicates.size) work.media = work.media.filter(m => !duplicates.has(m.id));
      list.forEach(({ item }, i) => {
        if (work.cover === item.id) work.cover = ids[i];
        item.id = ids[i];
        item.sha256 = files[i].sha256;
        delete item.file;
        delete item.keepWithNewModel;
      });
      forget();
      return receipt;
    } catch (error) {
      check();
      if (error instanceof TransferError && [400, 409, 410, 413, 422].includes(error.status)) {
        forget();
        void task?.cancel().catch(() => undefined);
        if (error.status === 422) {
          const name = files[index].originalName;
          if (error.reason === "security") {
            throw new FileProblem(`${name} se bloqueó por seguridad. Revisa las referencias externas, las dimensiones y la complejidad.`);
          }
          if (error.reason === "format") {
            throw new FileProblem(`No se pudo validar la estructura de ${name}. Comprueba que la exportación esté completa.`);
          }
          if (error.reason === "transfer") {
            throw new FileProblem(`No se pudo comprobar la transferencia de ${files[index].originalName}. Vuelve a intentar la subida.`);
          }
          const hint = { usdz: "Elige un USDZ con capa USDA y texturas internas.", model: "El GLB usa una extensión o variante de compresión no admitida.",
            video: "Usa un MP4 H.264 progresivo.", image: "Elige otra fotografía." };
          throw new FileProblem(`${files[index].originalName} no es compatible. ${hint[files[index].kind]}`);
        }
      }
      throw error;
    } finally {
      close.disabled = false;
      close.removeEventListener("click", stop);
      dialog.removeEventListener("cancel", stop);
      dialog.close();
    }
  }
  return { save, forget, copyId: () => pending?.copy ? pending.projectId : undefined };
}
