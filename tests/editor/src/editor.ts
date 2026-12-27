import { preview, type Draft, type Media } from "@components/admin/editor/preview";
import { mediaEditor, releaseUnused } from "@components/admin/editor/media";
import { recover, visualEditor } from "@components/admin/editor/description";
import { sample } from "./sample";

type Project = {
  id: string; work: Draft; saved?: Draft; live?: Draft; slug?: string; archived: boolean;
};
const $ = <T extends HTMLElement = HTMLButtonElement>(id: string) => document.getElementById(id) as T;
const name = $<HTMLInputElement>("name");
const description = visualEditor($<HTMLElement>("description"), lines => {
  get().description = lines;
  textChanged();
}, notify);
const dialog = document.querySelector("dialog")!;
const content = $("content");
const body = document.body;
const empty = (): Draft => ({ name: "", description: [], media: [], bloom: true });
const projects: Project[] = [{
  id: "67fc3b21", work: structuredClone(sample), saved: structuredClone(sample), archived: false,
}];
let project = projects[0];
let timer = 0;
const key = () => `luminarte.demo.text.${project.id}`;
const get = () => project.work;
const dirty = () => JSON.stringify(project.work) !== JSON.stringify(project.saved ?? project.live ?? empty());
function slug() {
  const prefix = get().name.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase()
    .replace(/[^a-z0-9]+/g, "-").slice(0, 111).replace(/^-|-$/g, "");
  return project.slug ?? `${prefix || "proyecto"}-${project.id}`;
}
function notify(message: string) {
  $("feedback").textContent = message;
  clearTimeout(timer);
  timer = window.setTimeout(() => { $("feedback").textContent = ""; }, 3200);
}
function open(title: string, message?: string) {
  $("dialog-title").textContent = title;
  content.replaceChildren();
  if (message) {
    const p = document.createElement("p");
    p.textContent = message;
    content.append(p);
  }
  dialog.showModal();
}
function action(label: string, run: () => void, primary = false) {
  const button = document.createElement("button");
  button.textContent = label;
  if (primary) button.className = "primary";
  button.onclick = () => { dialog.close(); run(); };
  content.append(button);
}
function inspect(item: Media) {
  if (item.kind === "model") {
    body.classList.add("viewing", "full");
    $("switch").textContent = "Volver al editor";
    document.querySelector("iframe")?.contentWindow?.scrollTo(0, 0);
    return;
  }
  open(item.name);
  const el = document.createElement(item.kind === "video" ? "video" : "img");
  el.src = item.url;
  if (el instanceof HTMLVideoElement) el.controls = true;
  else el.alt = item.name;
  content.append(el);
}
dialog.addEventListener("close", () => {
  if (!dialog.open) content.replaceChildren();
});
const render = preview(get, inspect, notify);
function release() {
  releaseUnused(projects.flatMap(p => [p.work, p.saved, p.live].filter((d): d is Draft => !!d)));
}
const media = mediaEditor({ get, change: () => update(), notify, open, action, inspect, release });

function update(withMedia = true) {
  const changed = dirty();
  const state = changed ? "Sin guardar" : project.live ? project.saved ? "Con cambios" : "Publicado" : "Borrador";
  $("state").textContent = state;
  $("state").parentElement!.dataset.status = state;
  $("slug").textContent = `/preview/${slug()}`;
  $("slug").title = project.slug ? "Enlace permanente" : "Se fija al publicar";
  $("save").disabled = !changed && !!(project.live || project.saved);
  $("publish").disabled = changed || !project.saved;
  $("publish").title = changed ? "Guarda los cambios primero" : "";
  $("publish").textContent = project.live ? "Actualizar" : "Publicar";
  $("shareBtn").disabled = !project.live;
  $("shareBtn").title = project.live ? "Compartir publicación" : "Disponible al publicar";
  if (withMedia) media();
  render(withMedia);
  release();
}
function edit(next: Project) {
  project = next;
  name.value = get().name;
  name.setCustomValidity("");
  description.set(get().description);
  document.querySelector("h1")!.textContent = project.saved || project.live ? "Editar proyecto" : "Nuevo proyecto";
  document.querySelector(".fields")!.scrollTop = 0;
  $("recover").hidden = true;
  update();
}
function forget() {
  $("recover").hidden = true;
  try { sessionStorage.removeItem(key()); } catch { /* El editor funciona también sin almacenamiento. */ }
}
function textChanged() {
  name.setCustomValidity("");
  const text = { name: name.value, description: get().description };
  Object.assign(get(), text);
  $("recover").hidden = true;
  try {
    sessionStorage.setItem(key(), JSON.stringify(text));
    sessionStorage.setItem("luminarte.demo.current", project.id);
  } catch { notify("Recuperación local no disponible"); }
  update(false);
}
name.oninput = textChanged;
function valid() {
  name.setCustomValidity(name.value.trim() ? "" : "Escribe el nombre del proyecto");
  if (!name.checkValidity()) {
    body.classList.remove("viewing", "full");
    $("switch").textContent = "Ver propuesta";
    name.reportValidity();
    return false;
  }
  return true;
}
function save() {
  if (!valid()) return;
  get().name = name.value = name.value.trim();
  project.saved = structuredClone(get());
  forget();
  document.querySelector("h1")!.textContent = "Editar proyecto";
  update(false);
  notify("Borrador guardado en memoria");
}
$("save").onclick = save;
function publish() {
  if (!project.saved || dirty() || !valid()) return;
  project.slug = slug();
  project.live = project.saved;
  project.saved = undefined;
  update(false);
  notify("Publicación simulada");
}
$("publish").onclick = () => {
  if (!project.live) return publish();
  open("¿Actualizar publicación?", "La propuesta guardada sustituirá la actual en el mismo enlace.");
  action("Actualizar publicación", publish, true);
  action("Cancelar", () => {});
};
function create(source?: Draft) {
  const work = source ? structuredClone(source) : empty();
  if (source) {
    work.name = `${work.name} · Copia`;
    for (const item of work.media) {
      const id = crypto.randomUUID();
      if (work.cover === item.id) work.cover = id;
      item.id = id;
    }
  }
  const next = { id: crypto.randomUUID().slice(0, 8), work, archived: false };
  projects.push(next);
  edit(next);
  name.focus();
  name.select();
}
function chooseProject() {
  open("Proyectos locales");
  action("Nuevo proyecto", () => create(), true);
  for (const entry of projects) {
    const label = entry.work.name || "Sin nombre";
    action(entry.archived ? `Restaurar · ${label}` : label, () => {
      entry.archived = false;
      edit(entry);
    });
  }
}
$("projects").onclick = chooseProject;
function conflict() {
  open("Hay una versión más reciente", "Tus cambios siguen aquí. Carga la versión guardada o consérvalos en otro proyecto.");
  action("Guardar una copia independiente", () => {
    if (!valid()) return;
    const source = get();
    project.work = structuredClone(project.saved ?? project.live!);
    forget();
    create(source);
    save();
  }, true);
  action("Cargar última versión", () => {
    project.work = structuredClone(project.saved ?? project.live!);
    forget();
    edit(project);
  });
}
function share() {
  if (!project.live) return;
  const url = `https://propuestas.invalid/preview/${slug()}`;
  open("Compartir", "Enlace de ejemplo. La propuesta sigue siendo local.");
  const field = document.createElement("input");
  field.readOnly = true;
  field.value = url;
  field.ariaLabel = "Enlace de ejemplo";
  content.append(field);
  action("Copiar enlace", async () => {
    try { await navigator.clipboard.writeText(url); notify("Enlace de ejemplo copiado"); }
    catch { share(); content.querySelector("input")?.select(); }
  });
  action("WhatsApp", () => open("Mensaje de ejemplo", `Revisa la propuesta ${project.live!.name}: ${url}`));
  action("Código QR", () => {
    open("QR de ejemplo", "Simulación visual, sin enlace activo.");
    const canvas = document.createElement("canvas");
    canvas.height = canvas.width = 174;
    canvas.style.margin = "auto";
    const ctx = canvas.getContext("2d")!;
    ctx.fillStyle = "white";
    ctx.fillRect(0, 0, 174, 174);
    ctx.fillStyle = "#191919";
    for (let i = 0; i < 441; i++) if ((i * i + 13 * i) % 31 < 14) {
      ctx.fillRect(24 + i % 21 * 6, 24 + Math.floor(i / 21) * 6, 6, 6);
    }
    for (const [x, y] of [[24, 24], [108, 24], [24, 108]]) {
      for (const n of [-1, 0, 1, 2]) {
        ctx.fillStyle = n % 2 ? "white" : "#191919";
        ctx.fillRect(x + 6*n, y + 6*n, 42 - 12*n, 42 - 12*n);
      }
    }
    content.append(canvas);
  });
}
$("shareBtn").onclick = share;
function theme() {
  open("Apariencia");
  for (const [label, value] of [["Sistema", "system"], ["Claro", "light"], ["Oscuro", "dark"]]) {
    action(label, () => {
      document.documentElement.dataset.theme = value;
      try { localStorage.setItem("luminarte.admin.theme", value); } catch { /* Solo esta vista. */ }
    });
  }
}
$("theme").onclick = theme;
$("options").onclick = () => {
  open("Opciones del proyecto");
  const source = project.saved ?? project.live;
  if (source) action("Duplicar última versión guardada", () => {
    create(source);
    save();
  });
  if (project.live) action("Compartir publicación", share);
  action("Apariencia", theme);
  if (source) {
    action("Simular conflicto", conflict);
    action("Archivar", () => {
      project.archived = true;
      const next = projects.find(p => !p.archived);
      if (next) edit(next); else create();
      notify("Archivado. Puedes restaurarlo en Proyectos.");
    });
  }
};
document.querySelectorAll<HTMLButtonElement>("[data-device]").forEach(button => {
  button.onclick = () => {
    body.classList.toggle("phone", button.dataset.device === "phone");
    for (const el of document.querySelectorAll("[data-device]")) el.setAttribute("aria-pressed", String(button === el));
  };
});
$("full").onclick = () => {
  const full = body.classList.toggle("full");
  $("full").ariaLabel = $("full").title = full ? "Salir de pantalla completa" : "Pantalla completa";
};
$("switch").onclick = () => {
  $("switch").textContent = body.classList.toggle("viewing") ? "Volver al editor" : "Ver propuesta";
};
document.addEventListener("keydown", event => {
  if (event.key === "Escape" && !dialog.open) body.classList.remove("full");
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "s") {
    event.preventDefault();
    if (!dialog.open) $("save").click();
  }
});

edit(project);
try {
  const id = sessionStorage.getItem("luminarte.demo.current");
  const raw = id && sessionStorage.getItem(`luminarte.demo.text.${id}`);
  if (raw && id) {
    const text = JSON.parse(raw);
    const lines = recover(text.description);
    if (typeof text.name === "string" && lines) {
      $("recover").hidden = false;
      const [restore, discard] = $("recover").querySelectorAll("button");
      restore.onclick = () => {
        if (id !== project.id) create();
        name.value = text.name;
        get().description = lines;
        description.set(lines);
        textChanged();
      };
      discard.onclick = () => {
        $("recover").hidden = true;
        sessionStorage.removeItem(`luminarte.demo.text.${id}`);
      };
    }
  }
} catch { /* Sin recuperación si la pestaña no admite almacenamiento. */ }
