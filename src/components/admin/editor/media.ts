import { cover, type Draft, type Kind, type Media, type Original } from "./preview";
import { MiB, limits, maxBytes, maxMetadata } from "../../../lib/storage/contracts";
import { sha256 } from "@noble/hashes/sha2.js";

const labels = { model: "Modelo 3D", image: "Fotografías", video: "Videos" };
const accept = { model: ".glb", image: ".jpg,.jpeg,.webp,.png", video: ".mp4", usdz: ".usdz" };
const kinds: Kind[] = ["model", "image", "video"];
const heavy = { model: 25, image: 4, video: 80, usdz: 25 };
export const weight = (bytes: number) => bytes < MiB ? `${Math.ceil(bytes / 1024)} KB` :
  `${(bytes / MiB).toLocaleString("es-MX", { maximumFractionDigits: 1 })} MB`;
export function originals(draft: Draft) {
  return draft.media.flatMap(item => [
    { kind: item.kind, item: item as Original, altText: item.altText },
    ...(item.usdz ? [{ kind: "usdz" as const, item: item.usdz, altText: null }] : []),
  ]);
}
const objectURLs = new Set<string>();
function localURL(file: File) {
  const url = URL.createObjectURL(file);
  objectURLs.add(url);
  return url;
}
// Solo en el navegador. Se procesa un original por vez y R2 verifica los bytes independientemente.
export async function digest(bytes: ArrayBuffer) {
  const hash = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(hash), b => b.toString(16).padStart(2, "0")).join("");
}
export async function fileDigest(file: Blob, check = () => {}) {
  if (file.size <= 8 * MiB) return digest(await file.arrayBuffer());
  const hash = sha256.create();
  try {
    for (let offset = 0; offset < file.size; offset += MiB) {
      check();
      hash.update(new Uint8Array(await file.slice(offset, offset + MiB).arrayBuffer()));
    }
    return Array.from(hash.digest(), b => b.toString(16).padStart(2, "0")).join("");
  } finally { hash.destroy(); }
}
export async function restoreMedia(saved: Draft, work: Draft, files: File[]) {
  const known = originals(work);
  const restored = originals(saved);
  for (const { item, kind } of restored) {
    const stored = known.find(entry => entry.kind === kind && entry.item.id === item.id);
    if (stored) {
      const { url, sha256, sizeBytes, mimeType, name } = stored.item;
      Object.assign(item, { url, sha256, sizeBytes, mimeType, name });
      continue;
    }
    const i = files.findIndex(file => file.name === item.name && file.size === item.sizeBytes);
    if (i < 0) return false;
    const [file] = files.splice(i, 1);
    if (item.sha256 && item.sha256 !== await fileDigest(file)) return false;
    if (kind === "model") (item as Media).emissive = await analyze(file);
    item.file = file;
    item.url = localURL(file);
  }
  work.media = saved.media;
  work.bloom = saved.bloom;
  work.automaticBloom = saved.automaticBloom;
  work.cover = saved.cover;
  return true;
}
export function releaseUnused(drafts: Draft[]) {
  const used = new Set(drafts.flatMap(draft => originals(draft).map(({ item }) => item.url)));
  for (const url of objectURLs) {
    if (used.has(url)) continue;
    URL.revokeObjectURL(url);
    objectURLs.delete(url);
  }
}

async function analyze(file: File) {
  const header = new DataView(await file.slice(0, 20).arrayBuffer());
  const size = header.getUint32(12, true);
  if (header.getUint32(0, true) !== 0x46546c67 || header.getUint32(4, true) !== 2 ||
      header.getUint32(8, true) !== file.size || size > file.size - 20 || size > maxMetadata ||
      header.getUint32(16, true) !== 0x4e4f534a) throw Error("GLB no válido");
  const json = JSON.parse(await file.slice(20, 20 + size).text(), (key, value: unknown) => {
    if (/^(uri|url|__proto__|constructor|prototype)$/i.test(key)) throw Error("Recurso externo");
    return value;
  });
  return !!json.materials?.some((m: {
    emissiveTexture?: object; emissiveFactor?: number[];
    extensions?: { KHR_materials_emissive_strength?: { emissiveStrength: number } };
  }) => (m.extensions?.KHR_materials_emissive_strength?.emissiveStrength ?? 1) > 0
    && (m.emissiveTexture || m.emissiveFactor?.some(n => n > 0)));
}

type Actions = {
  get: () => Draft;
  change: () => void;
  notify: (text: string) => void;
  open: (name: string, message?: string) => void;
  action: (label: string, callback: () => void) => void;
  inspect: (item: Media) => void;
  release: () => void;
};

export function mediaEditor({ get, change, notify, open, action, inspect, release }: Actions) {
  const input = document.querySelector<HTMLInputElement>("#files")!;
  const drop = document.querySelector<HTMLButtonElement>("#drop")!;
  const container = document.getElementById("media")!;
  const template = document.querySelector<HTMLTemplateElement>("#media-row")!;
  type Target = Media | "usdz";
  let replacing: Target | undefined;
  let paired: Media | undefined;
  let pending = false;
  function choose(item?: Target, model?: Media) {
    paired = model;
    replacing = item;
    input.accept = item ? accept[item === "usdz" ? item : item.kind] : Object.values(accept).join(",");
    input.multiple = !item;
    input.value = "";
    input.click();
  }
  async function add(files: File[], target?: Target, replacement?: Media) {
    if (pending) return notify("Espera a que terminen de leerse los archivos");
    const draft = get();
    pending = true;
    drop.setAttribute("aria-busy", "true");
    try {
      if (!files.length) return;
      const existing = draft.media.find(m => m.kind === "model");
      const additions: Media[] = [];
      let apple: Original | undefined;
      const all = [...kinds, "usdz" as const];
      const replacingKind = target === "usdz" ? target : target?.kind;
      const counts = { model: 0, image: 0, video: 0, usdz: 0 };
      const known = originals(draft).map(entry => entry.item);
      const sums = new Map<Original, string>();
      let duplicates = 0;
      for (const { kind } of originals(draft)) counts[kind]++;
      if (replacingKind) counts[replacingKind]--;
      for (const file of files) {
        const extension = file.name.match(/\.[^.]+$/)?.[0].toLowerCase();
        const kind = all.find(k => extension && accept[k].split(",").includes(extension));
        if (!kind || (target && kind !== replacingKind)) return notify("Elige un archivo de un tipo compatible");
        if (!file.size || file.size > limits[kind].size * MiB) return notify(`Archivo vacío o mayor de ${limits[kind].size} MB`);
        // Comparar bytes sólo cuando coincide el tamaño. No gastar cupo ni sustituir la portada.
        const candidates = known.filter(item => item.sizeBytes === file.size);
        const sum = candidates.length ? await fileDigest(file) : undefined;
        let duplicate = false;
        for (const other of candidates) {
          if (!other.sha256 && other.file && !sums.has(other)) sums.set(other, await fileDigest(other.file));
          if (sum && sum === (other.sha256 ?? sums.get(other))) { duplicate = true; break; }
        }
        if (duplicate) { duplicates++; continue; }
        if (++counts[kind] > limits[kind].count) {
          return notify(kind === "image" ? `Puedes incluir hasta ${limits.image.count} fotos` : kind === "video" ?
            `Puedes incluir hasta ${limits.video.count} videos` : "Ya hay uno. Usa Sustituir en su menú.");
        }
        const emissive = kind === "model" ? await analyze(file) : undefined;
        if (get() !== draft) return;
        const url = localURL(file);
        const mimeType = extension === ".webp" ? "image/webp" : extension === ".png" ? "image/png" : limits[kind].mime[0];
        const item = { id: crypto.randomUUID(), name: file.name, url, file, sizeBytes: file.size, mimeType, sha256: sum };
        known.push(item);
        if (kind === "usdz") apple = item;
        else additions.push({ ...item, kind, emissive });
      }
      if (duplicates) notify(duplicates === 1 ? "Se omitió un archivo duplicado." : `Se omitieron ${duplicates} archivos duplicados.`);
      if (!additions.length && !apple) return;
      const model = replacement ?? additions.find(m => m.kind === "model") ?? existing;
      if (apple && !model) return notify("Añade el GLB antes o junto con el USDZ");
      function apply(attached?: Original) {
        if (draft !== get()) return;
        const next = [...draft.media];
        const previous = target === "usdz" ? existing : target;
        const substitute = replacement ?? additions[0];
        if (previous && substitute) {
          const index = next.indexOf(previous);
          if (index < 0) return;
          next[index] = substitute;
        } else next.push(...additions);
        if (model && (attached || model !== existing)) {
          const index = next.indexOf(model);
          next[index] = { ...model, usdz: attached };
        }
        const total = originals({ ...draft, media: next }).reduce((sum, { item }) => sum + (item.sizeBytes ?? 0), 0);
        if (total > maxBytes) return notify(`El conjunto supera ${weight(maxBytes)}. Elige archivos más ligeros.`);
        if (previous && draft.cover === previous.id) draft.cover = substitute.id;
        for (const [item, hash] of sums) item.sha256 = hash;
        draft.media = next.sort((a, b) => kinds.indexOf(a.kind) - kinds.indexOf(b.kind));
        change();
      }
      if (target && target !== "usdz" && target.usdz) {
        const old = target.usdz;
        const next = additions[0];
        paired = next;
        open("¿Qué hacemos con el USDZ de Apple?", "Al cambiar el GLB, el USDZ actual podría mostrar otro modelo.");
        document.querySelector("dialog")!.addEventListener("close", () => {
          if (paired === next && replacing !== "usdz") { paired = undefined; release(); }
        }, { once: true });
        action("Sustituir también el USDZ", () => choose("usdz", next));
        action("Conservar el USDZ actual", () => { paired = undefined; apply({ ...old, keepWithNewModel: true }); });
        action("Retirar el USDZ", () => { paired = undefined; apply(); });
        return;
      }
      apply(apple);
    } catch { notify("Usa un GLB 2.0 válido con recursos integrados"); }
    finally { pending = false; drop.removeAttribute("aria-busy"); if (!paired) release(); }
  }
  drop.onclick = () => choose();
  input.onchange = () => {
    const model = paired;
    paired = undefined;
    const files = Array.from(input.files ?? []);
    input.value = "";
    void add(files, replacing, model);
  };
  input.oncancel = () => { paired = undefined; release(); };
  for (const event of ["dragover", "drop"]) window.addEventListener(event, e => e.preventDefault());
  drop.ondragover = () => drop.classList.add("over");
  drop.ondragleave = () => drop.classList.remove("over");
  drop.ondrop = e => {
    drop.classList.remove("over");
    void add(Array.from(e.dataTransfer?.files ?? []));
  };
  return () => {
    const draft = get();
    const active = document.activeElement;
    const focusedId = active?.closest<HTMLElement>("[data-file-id]")?.dataset.fileId;
    const control = active?.matches("input") ? "input" : active?.matches(".select-cover") ? ".select-cover" : ".file-menu";
    let refocus: HTMLElement | undefined;
    container.replaceChildren();
    const total = originals(draft).reduce((sum, { item }) => sum + (item.sizeBytes ?? 0), 0);
    document.getElementById("weight")!.textContent = total ?
      `${weight(total)} de ${weight(maxBytes)}${total >= 200 * MiB ? " · La propuesta puede tardar en cargar" : ""}` : "";
    function size(row: DocumentFragment, item: Original, kind: keyof typeof heavy) {
      const text = row.querySelector<HTMLElement>(".size")!;
      if (!item.sizeBytes) return;
      const large = item.sizeBytes >= heavy[kind] * MiB;
      text.textContent = weight(item.sizeBytes) + (large ? " · Puede tardar en cargar" : "");
      text.classList.toggle("heavy", large);
    }
    for (const kind of kinds) {
      const items = draft.media.filter(m => m.kind === kind);
      if (!items.length) continue;
      const heading = document.createElement("h3");
      heading.textContent = labels[kind] + (kind === "model" ? "" : ` · ${items.length}`);
      container.appendChild(heading);
      items.forEach((item, i) => {
        const row = template.content.cloneNode(true) as DocumentFragment;
        row.querySelector<HTMLElement>(".file")!.dataset.fileId = item.id;
        if (item.id === focusedId) refocus = row.querySelector<HTMLElement>(control) ?? undefined;
        const thumb = row.querySelector<HTMLButtonElement>(".thumbnail")!;
        thumb.title = thumb.ariaLabel = `Ver ${item.name}`;
        thumb.onclick = () => inspect(item);
        if (kind !== "model" && item.url) {
          const el = document.createElement(kind === "image" ? "img" : "video");
          el.src = item.url;
          if (el instanceof HTMLVideoElement) { el.muted = true; el.preload = "metadata"; }
          else el.alt = "";
          el.onerror = () => { el.remove(); notify("No se pudo leer el archivo"); };
          thumb.replaceChildren(el);
        }
        row.querySelector("b")!.textContent = item.name;
        size(row, item, kind);
        const selected = cover(draft) === item;
        row.querySelector("small")!.textContent = kind === "model"
          ? item.emissive ? "Material emisivo" : "Sin emisión"
          : selected ? draft.cover ? "Portada manual" : "Portada automática" : `${i + 1} de ${items.length}`;
        const select = row.querySelector<HTMLButtonElement>(".select-cover")!;
        select.hidden = kind !== "image";
        select.ariaLabel = `Portada: ${item.name}`;
        select.setAttribute("aria-pressed", String(selected));
        select.title = selected && draft.cover ? "Volver a portada automática" : "Elegir portada";
        select.onclick = () => { draft.cover = draft.cover === item.id ? undefined : item.id; change(); };
        row.querySelector<HTMLElement>(".bloom")!.hidden = !item.emissive;
        const bloom = row.querySelector("input")!;
        bloom.checked = draft.bloom;
        bloom.onchange = () => { draft.bloom = bloom.checked; draft.automaticBloom = false; change(); };
        const menu = row.querySelector<HTMLButtonElement>(".file-menu")!;
        menu.ariaLabel = `Opciones de ${item.name}`;
        menu.onclick = () => {
          open(item.name);
          const index = draft.media.indexOf(item);
          const move = (offset: number) => {
            draft.media.splice(index, 1);
            draft.media.splice(index + offset, 0, item);
            change();
          };
          action("Sustituir", () => choose(item));
          if (i > 0) action("Mover arriba", () => move(-1));
          if (i < items.length - 1) action("Mover abajo", () => move(1));
          if (draft.cover === item.id) action("Portada automática", () => { draft.cover = undefined; change(); });
          action("Quitar", () => {
            if (draft.cover === item.id) draft.cover = undefined;
            draft.media.splice(index, 1);
            change();
          });
        };
        container.appendChild(row);
        const apple = item.usdz;
        if (apple) {
          const sub = template.content.cloneNode(true) as DocumentFragment;
          sub.querySelector<HTMLElement>(".file")!.dataset.fileId = apple.id;
          const icon = sub.querySelector<HTMLButtonElement>(".thumbnail")!;
          icon.disabled = true;
          icon.textContent = "USDZ";
          sub.querySelector(".select-cover")!.remove();
          sub.querySelector(".bloom")!.remove();
          sub.querySelector("b")!.textContent = apple.name;
          sub.querySelector("small")!.textContent = "Realidad aumentada · Apple";
          size(sub, apple, "usdz");
          const options = sub.querySelector<HTMLButtonElement>(".file-menu")!;
          options.ariaLabel = `Opciones de ${apple.name}`;
          options.onclick = () => {
            open(apple.name);
            action("Sustituir", () => choose("usdz"));
            action("Quitar", () => { delete item.usdz; change(); });
          };
          container.appendChild(sub);
        }
      });
    }
    // El visor activa el control Bloom al terminar de dibujar la fila.
    if (focusedId) queueMicrotask(() => (refocus ?? drop).focus({ preventScroll: true }));
  };
}
