import { draw, plainText, type Description } from "./description";

export type Kind = "model" | "image" | "video";
export type Original = { id: string; name: string; url: string; sizeBytes?: number; mimeType?: string;
  sha256?: string; file?: File; keepWithNewModel?: boolean };
export type Media = Original & { kind: Kind; emissive?: boolean; altText?: string | null; usdz?: Original };
export type Draft = { name: string; description: Description; media: Media[]; cover?: string; bloom: boolean; automaticBloom?: boolean };

export function cover(draft: Draft) {
  return draft.media.find(m => m.kind === "image" && m.id === draft.cover)
    ?? draft.media.find(m => m.kind === "image");
}

// El iframe se genera con Proposal.astro
// y conserva el visor, estilos, controles y tipografías reales.
export function preview(get: () => Draft, inspect: (media: Media) => void, notify: (text: string) => void) {
  const frame = document.querySelector("iframe")!;
  const screen = document.querySelector<HTMLElement>(".screen")!;
  const resize = () => {
    if (!screen.clientWidth) return;
    const width = Math.max(document.body.classList.contains("phone") ? 390 : 1152, screen.clientWidth);
    const scale = screen.clientWidth / width;
    frame.style.width = `${width}px`;
    frame.style.height = `${Math.ceil(screen.clientHeight / scale)}px`;
    frame.style.transform = `scale(${scale})`;
  };
  new ResizeObserver(resize).observe(screen);
  let render = (_media = true) => {};
  function bind() {
    const doc = frame.contentDocument;
    const root = doc?.querySelector<HTMLElement>("[data-proposal-root]");
    if (!doc || !root || root.dataset.editor) return;
    root.dataset.editor = "true";
    const title = root.querySelector("h1")!;
    const summary = title.nextElementSibling!;
    const gallery = root.querySelector<HTMLElement>("[data-gallery-root]")!;
    const details = gallery.previousElementSibling as HTMLElement;
    const description = doc.createElement("div");
    description.className = details.querySelector("p")!.className;
    details.querySelector("p")!.replaceWith(description);
    const image = gallery.querySelector<HTMLButtonElement>('[data-gallery-type="image"]')!;
    const video = gallery.querySelector<HTMLButtonElement>('[data-gallery-type="video"]')!;
    const grid = image.parentElement!;
    const viewer = root.querySelector<HTMLElement>("model-viewer")!;
    const shell = root.querySelector<HTMLElement>("[data-model-shell]")!;
    const bloom = shell.querySelector<HTMLButtonElement>("[data-model-bloom-toggle]")!;
    const fallback = doc.createElement("div");
    fallback.style.cssText = "min-height:320px;display:grid;place-items:center;text-align:center";
    shell.parentNode!.insertBefore(fallback, shell);
    viewer.removeAttribute("ar");
    shell.querySelector('[slot="ar-button"]')?.remove();
    doc.querySelectorAll("a").forEach(a => a.removeAttribute("href"));
    doc.addEventListener("click", e => {
      const target = e.target as Element;
      if (target.closest("a,[data-share-proposal]")) {
        e.preventDefault();
        e.stopImmediatePropagation();
        notify("Acción externa desactivada en la vista privada");
      }
    }, true);
    const syncBloom = () => {
      const draft = get();
      const model = draft.media.find(m => m.kind === "model");
      const enabled = (model?.emissive ?? (bloom.getAttribute("aria-hidden") === "false")) && draft.bloom;
      if ((bloom.getAttribute("aria-pressed") === "true") !== enabled) bloom.click();
    };
    // Reutilizar el análisis del visor para modelos persistidos, sin descargar el GLB dos veces.
    const syncControl = () => {
      const model = get().media.find(m => m.kind === "model");
      if (!model || model.emissive !== undefined) return;
      const row = document.querySelector("#media .file");
      const control = row?.querySelector<HTMLElement>(".bloom");
      const label = row?.querySelector("small");
      const lit = bloom.getAttribute("aria-hidden") === "false";
      if (control) control.hidden = !lit;
      if (label) label.textContent = lit ? "Material emisivo" : "Sin emisión";
    };
    new MutationObserver(() => {
      syncControl();
      syncBloom();
    }).observe(bloom, { attributes: true, attributeFilter: ["aria-hidden"] });
    viewer.addEventListener("load", () => {
      shell.classList.add("is-loaded");
      requestAnimationFrame(syncBloom);
    });
    viewer.addEventListener("error", () => notify("No se pudo mostrar el modelo 3D"));
    render = (media = true) => {
      const draft = get();
      title.textContent = draft.name.trim() || "Sin nombre";
      viewer.setAttribute("alt", title.textContent);
      const plain = plainText(draft.description);
      details.hidden = !plain.trim();
      draw(description, draft.description);
      summary.textContent = plain.replace(/\s+/g, " ").trim().slice(0, 180)
        || "Revisa esta propuesta de LuminArte, valida detalles y confirma por WhatsApp si avanzamos o si necesitas ajustes.";
      if (!media) return;
      const model = draft.media.find(m => m.kind === "model" && m.url);
      const poster = cover(draft);
      shell.style.display = model ? "" : "none";
      (shell.nextElementSibling as HTMLElement).style.display = model ? "" : "none";
      fallback.style.display = model ? "none" : "grid";
      fallback.replaceChildren();
      if (!model && poster?.url) {
        const img = doc.createElement("img");
        img.src = poster.url;
        img.alt = poster.name;
        fallback.appendChild(img);
      } else if (!model) fallback.textContent = "Modelo 3D no disponible por ahora";
      if (!model) viewer.removeAttribute("src");
      if (model?.usdz?.url) viewer.setAttribute("ios-src", model.usdz.url);
      else viewer.removeAttribute("ios-src");
      if (model && viewer.getAttribute("src") !== model.url) {
        shell.classList.remove("is-loaded");
        viewer.setAttribute("src", model.url);
      }
      syncControl();
      syncBloom();
      const items = draft.media.filter(m => m.kind !== "model" && m.url);
      gallery.hidden = !items.length;
      gallery.querySelector("span")!.textContent = `${items.length} ${items.length === 1 ? "elemento" : "elementos"}`;
      grid.replaceChildren(...items.map(item => {
        const button = (item.kind === "image" ? image : video).cloneNode(true) as HTMLButtonElement;
        button.setAttribute("aria-label", `Abrir ${item.name}`);
        const element = button.querySelector<HTMLImageElement | HTMLVideoElement>("img, video")!;
        element.src = item.url;
        if (item.kind === "video") element.setAttribute("poster", poster?.url ?? "");
        else element.setAttribute("alt", item.name);
        button.addEventListener("click", event => {
          event.stopPropagation();
          inspect(item);
        });
        return button;
      }));
    };
    doc.addEventListener("keydown", e => {
      if (e.key === "Escape" && document.body.classList.contains("full")) document.getElementById("full")!.click();
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
        e.preventDefault();
        document.getElementById("save")!.click();
      }
    });
    render();
  }
  frame.addEventListener("load", bind);
  if (frame.contentDocument?.readyState === "complete") bind();
  return (media = true) => render(media);
}
