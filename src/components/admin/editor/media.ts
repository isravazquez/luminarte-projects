import { cover, type Draft, type Kind, type Media } from "./preview";

const labels = { model: "Modelo 3D", image: "Fotografías", video: "Videos" };
const accept = { model: ".glb", image: ".jpg,.jpeg,.webp,.png", video: ".mp4" };
const kinds: Kind[] = ["model", "image", "video"];
const sizes = { model: 100, image: 12, video: 220 };
const objectURLs = new Set<string>();
export function releaseUnused(drafts: Draft[]) {
  const used = new Set(drafts.flatMap(draft => draft.media.map(item => item.url)));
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
      header.getUint32(8, true) !== file.size || size > file.size - 20 || size > 8 * 1024 * 1024 ||
      header.getUint32(16, true) !== 0x4e4f534a) throw Error("GLB no válido");
  const json = JSON.parse(await file.slice(20, 20 + size).text(), (key, value: unknown) => {
    if (key === "uri" && (typeof value !== "string" || !value.startsWith("data:"))) throw Error("Recurso externo");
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
  open: (name: string) => void;
  action: (label: string, callback: () => void) => void;
  inspect: (item: Media) => void;
  release: () => void;
};

export function mediaEditor({ get, change, notify, open, action, inspect, release }: Actions) {
  const input = document.querySelector<HTMLInputElement>("#files")!;
  const drop = document.querySelector<HTMLButtonElement>("#drop")!;
  const container = document.getElementById("media")!;
  const template = document.querySelector<HTMLTemplateElement>("#media-row")!;
  let replacing: Media | undefined;
  let pending = false;
  function choose(item?: Media) {
    replacing = item;
    input.accept = item ? accept[item.kind] : Object.values(accept).join(",");
    input.multiple = !item;
    input.value = "";
    input.click();
  }
  async function add(files: File[], target?: Media) {
    if (pending) return notify("Espera a que terminen de leerse los archivos");
    const draft = get();
    pending = true;
    drop.setAttribute("aria-busy", "true");
    try {
      const additions: Media[] = [];
      for (const file of files) {
        const extension = file.name.match(/\.[^.]+$/)?.[0].toLowerCase();
        const kind = kinds.find(k => extension && accept[k].split(",").includes(extension));
        if (!kind || (target && kind !== target.kind)) return notify("Elige un archivo de un tipo compatible");
        if (!file.size || file.size > sizes[kind] * 1048576) return notify(`Archivo vacío o mayor de ${sizes[kind]} MB`);
        if (kind === "model" && !target && [...draft.media, ...additions].some(m => m.kind === kind)) {
          return notify("Ya hay un modelo. Usa Sustituir en su menú.");
        }
        const emissive = kind === "model" ? await analyze(file) : undefined;
        if (get() !== draft) return;
        const url = URL.createObjectURL(file);
        objectURLs.add(url);
        additions.push({ kind, id: crypto.randomUUID(), name: file.name, url, emissive });
      }
      if (!additions.length) return;
      if (target) {
        const index = draft.media.indexOf(target);
        if (index < 0) return;
        draft.media[index] = additions[0];
        if (target.id === draft.cover) draft.cover = additions[0].id;
      } else draft.media.push(...additions);
      draft.media.sort((a, b) => kinds.indexOf(a.kind) - kinds.indexOf(b.kind));
      if (additions.some(m => m.emissive) && !target?.emissive) draft.bloom = true;
      change();
    } catch { notify("Usa un GLB 2.0 válido con recursos integrados"); }
    finally { pending = false; drop.removeAttribute("aria-busy"); release(); }
  }
  drop.onclick = () => choose();
  input.onchange = () => void add(Array.from(input.files ?? []), replacing);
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
      });
    }
    // El visor activa el control Bloom al terminar de dibujar la fila.
    if (focusedId) queueMicrotask(() => (refocus ?? drop).focus({ preventScroll: true }));
  };
}
