import { projectSlug } from "@lib/admin/document";
import { recoveryMs } from "@lib/storage/contracts";
import type { EditorData } from "@lib/admin/editor";
import { recover, visualEditor } from "./description";
import { mediaEditor, originals, releaseUnused, restoreMedia } from "./media";
import { FileProblem, uploadSession } from "./saveMedia";
import { TransferError } from "./transfers";
import { preview, type Media } from "./preview";
import "../distribution";
import { projectActions } from "../projectActions";

const $ = <T extends HTMLElement = HTMLButtonElement>(id: string) => document.getElementById(id) as T;
const header = document.querySelector<HTMLElement>("[data-editor]")!;
const data: EditorData = JSON.parse(header.dataset.editor!);
header.removeAttribute("data-editor");
const { work, userId } = data;
const listing = "/admin/projects";
const body = document.body;
const dialog = document.querySelector("dialog")!;
const content = $("content");
const name = $<HTMLInputElement>("name");
const description = visualEditor($("description"), lines => {
  work.description = lines;
  textChanged();
}, notify);
const get = () => work;
const render = preview(get, inspect, notify);
const media = mediaEditor({ get, change: () => { update(); checkpoint(); releaseUnused([work]); }, notify, open, action, inspect,
  release: () => releaseUnused([work]) });
let baseline = JSON.stringify(work);
let dirty = false;
let saving = false;
let publishing = false;
let leaving = false;
let timer = 0;

function notify(message: string) {
  $("feedback").textContent = message;
  clearTimeout(timer);
  timer = window.setTimeout(() => { $("feedback").textContent = ""; }, 3600);
}
function open(title: string, message?: string) {
  $("dialog-title").textContent = title;
  content.replaceChildren();
  if (message) {
    const p = document.createElement("p");
    p.textContent = message;
    content.appendChild(p);
  }
  dialog.showModal();
}
function action(label: string, run: () => void, primary = false) {
  const button = document.createElement("button");
  button.textContent = label;
  if (primary) button.className = "primary";
  button.onclick = () => { dialog.close(); run(); };
  content.appendChild(button);
}
dialog.addEventListener("close", () => {
  if (!dialog.open) content.replaceChildren();
});
function inspect(item: Media) {
  if (!item.url) return notify("Archivo sin vista previa");
  if (item.kind === "model") {
    body.classList.add("viewing");
    setFull(true);
    $("switch").textContent = "Volver al editor";
    document.querySelector("iframe")?.contentWindow?.scrollTo(0, 0);
    return;
  }
  open(item.name);
  const el = document.createElement(item.kind === "video" ? "video" : "img");
  el.src = item.url;
  if (el instanceof HTMLVideoElement) el.controls = true;
  else el.alt = item.name;
  content.appendChild(el);
}
function update(withMedia = true) {
  dirty = JSON.stringify(work) !== baseline;
  const state = publishing ? "Publicando…" : saving ? "Guardando…" : dirty ? "Sin guardar" : !data.base ? "Nuevo" :
    data.published ? data.base.draft ? "Con cambios" : "Publicado" : data.base.draft ? "Borrador" : "Sin publicar";
  $("state").textContent = state;
  $("state").parentElement!.dataset.status = state;
  $("slug").textContent = `/preview/${data.permanent ?? (!dirty && data.slug ? data.slug : projectSlug(work.name, data.id))}`;
  $("slug").title = data.permanent ? "Enlace permanente" : "Se fija al publicar";
  $("save").disabled = saving || publishing || (!dirty && !!data.base);
  $("options").disabled = saving || publishing;
  $("publish").disabled = saving || publishing || !data.base?.draft || dirty || !work.name.trim();
  $("publish").textContent = data.published ? "Actualizar" : "Publicar";
  $("publish").title = dirty ? "Guarda los cambios antes de publicar" :
    !data.base?.draft ? "No hay un borrador guardado" : data.published ? "Actualizar publicación" : "Publicar borrador";
  $("shareBtn").disabled = !data.published || publishing;
  if (data.published && data.permanent) $("shareBtn").dataset.share = `/preview/${data.permanent}`;
  if (withMedia) media();
  render(withMedia);
}

// Al caducar la sesión se pierde history.state. Recuperar solo en la misma
// pestaña y con la misma cuenta, sin pasar ni textos ni identificadores en la URL.
const resume = `luminarte.editor.resume.${userId}`;
if (!data.base) {
  if (history.state?.owner === userId && typeof history.state?.draftId === "string") data.id = history.state.draftId;
  else {
    try {
      const id = sessionStorage.getItem(resume);
      if (id && /^[a-f0-9-]{36}$/.test(id)) data.id = id;
      sessionStorage.removeItem(resume);
    } catch { /* Navegación privada sin almacenamiento. */ }
    history.replaceState({ owner: userId, draftId: data.id }, "");
  }
}
const key = `luminarte.editor.v1.${userId}.${data.id}`;
const uploads = uploadSession(`${key}.upload`, userId);
function forget() {
  uploads.forget();
  $("recover").hidden = true;
  try { sessionStorage.removeItem(key); } catch { /* Sin almacenamiento local. */ }
}
function textChanged() {
  $("recover").hidden = true;
  work.name = name.value;
  name.setCustomValidity("");
  update(false);
  checkpoint();
}
function checkpoint() {
  if (!dirty) return forget();
  try {
    sessionStorage.setItem(key, JSON.stringify({
      name: work.name, lines: work.description, base: data.base, expires: Date.now() + recoveryMs,
      layout: { ...work, description: [], media: work.media.map(({ file, url, usdz, ...item }) => ({
        ...item, usdz: usdz && { ...usdz, file: undefined, url: undefined },
      })) },
    }));
  } catch { notify("No hay recuperación local disponible. Guarda antes de salir."); }
}
function offerRecovery() {
  try {
    const raw = sessionStorage.getItem(key);
    if (!raw) return;
    const item = JSON.parse(raw);
    const lines = recover(item.lines);
    if (!lines || typeof item.name !== "string" || item.name.length > 160 ||
        !Number.isFinite(item.expires) || Date.now() >= item.expires) return forget();
    const stale = JSON.stringify(item.base) !== JSON.stringify(data.base);
    const prompt = $("recover");
    const [restore, discard] = prompt.querySelectorAll("button");
    prompt.hidden = false;
    const existing = new Set(originals(work).map(({ item }) => item.id));
    const missing = item.layout ? originals(item.layout).filter(({ item }) => !existing.has(item.id)) : [];
    if (item.layout) prompt.querySelector("span")!.textContent = "Hay cambios sin guardar.";
    if (missing.length) prompt.querySelector("span")!.textContent = `Para recuperar, vuelve a elegir: ${missing.map(m => m.item.name).join(", ")}.`;
    if (stale) prompt.querySelector("span")!.prepend("La versión cambió. Recupera como copia. ");
    const restoreDraft = async (files: File[], onlyText = false) => {
      if (Date.now() >= item.expires) return forget();
      if (item.layout && !onlyText) {
        const fields = document.querySelector<HTMLElement>(".fields")!;
        fields.inert = true;
        $("drop").setAttribute("aria-busy", "true");
        try {
          if (!await restoreMedia(structuredClone(item.layout), work, files)) {
            return notify("Los archivos no coinciden. Elige los originales de la lista.");
          }
        } catch {
          return notify("No se pudieron leer los originales. Vuelve a elegirlos.");
        } finally {
          fields.inert = false;
          $("drop").removeAttribute("aria-busy");
          releaseUnused([work]);
        }
      }
      name.value = item.name;
      description.set(lines);
      work.description = lines;
      // La recuperación nunca hereda silenciosamente una versión más reciente.
      if (stale) data.base = item.base;
      prompt.hidden = true;
      textChanged();
      update();
      if (stale) conflict();
    };
    if (missing.length) {
      const text = document.createElement("button");
      text.textContent = "Solo texto";
      text.onclick = () => void restoreDraft([], true);
      prompt.appendChild(text);
    }
    restore.onclick = () => {
      if (!missing.length) return restoreDraft([]);
      const picker = document.createElement("input");
      picker.type = "file";
      picker.multiple = true;
      picker.onchange = () => restoreDraft(Array.from(picker.files ?? []));
      picker.click();
    };
    discard.onclick = forget;
  } catch { forget(); }
}
function conflict() {
  open("El proyecto cambió", "Tus cambios siguen aquí. Guarda una copia o carga la última versión para sustituirlos.");
  action("Guardar una copia independiente", () => void save(true), true);
  action("Cargar última versión", () => {
    forget();
    leaving = true;
    location.replace(`${listing}/${data.id}`);
  });
}

async function save(copy = false) {
  if (saving || publishing || (!copy && $("save").disabled)) return;
  name.setCustomValidity(name.value.trim() ? "" : "Escribe el nombre del proyecto");
  if (!name.checkValidity()) {
    body.classList.remove("viewing");
    setFull(false);
    $("switch").textContent = "Ver propuesta";
    name.reportValidity();
    return;
  }
  if ($("drop").hasAttribute("aria-busy")) return notify("Espera a que termine la lectura de los archivos");
  const projectId = copy ? uploads.copyId() ?? crypto.randomUUID() : data.id;
  const positions = { image: 0, video: 0, model: 0 };
  const command = {
    action: "write", projectId, base: copy ? null : data.base, copyFrom: copy ? data.id : undefined,
    name: name.value.trim(), richText: { version: 1, lines: work.description },
    coverId: work.cover ?? null, bloom: !work.automaticBloom && work.media.some(m => m.kind === "model")
      ? work.bloom ? "on" : "off" : "auto",
    media: work.media.flatMap(({ id, kind, altText, usdz }) => [
      { assetId: id, kind, position: positions[kind]++, altText: altText ?? null },
      ...(usdz ? [{ assetId: usdz.id, kind: "usdz", position: 0, altText: null, modelAssetId: id }] : []),
    ]),
  } as const;
  saving = true;
  const fields = document.querySelector<HTMLElement>(".fields")!;
  fields.inert = true;
  update(false);
  try {
    let result: Record<string, unknown> | null;
    if (work.media.length && (copy || originals(work).some(({ item }) => item.file))) {
      open("Preparando archivos");
      const { media: _media, coverId: _cover, ...intent } = command;
      result = await uploads.save(work, intent, dialog, content, $("dialog-title"), checkpoint);
    } else {
      const response = await fetch("/api/editorial", {
        method: "POST", credentials: "same-origin", redirect: "error",
        headers: { "Content-Type": "application/json", "X-Editor-User": userId },
        body: JSON.stringify(command),
      });
      if (response.status === 401 || response.status === 403) throw new TransferError(response.status);
      result = await response.json().catch(() => null) as Record<string, unknown> | null;
      if (!response.ok) {
        if (!copy && response.status === 409 && (result?.code === "conflict" || result?.code === "draft")) return conflict();
        open("No se guardó el borrador", typeof result?.message === "string" ? result.message :
          "Revisa los datos y el tamaño de la descripción. Tus cambios siguen aquí.");
        return;
      }
    }
    if (typeof result?.revisionId !== "string" || typeof result.lockVersion !== "number" || typeof result.editVersion !== "number") {
      throw new Error("Guardado sin confirmar");
    }
    forget();
    if (copy) {
      leaving = true;
      location.replace(`${listing}/${projectId}`);
      return;
    }
    data.base = { lockVersion: result.lockVersion,
      draft: { revisionId: result.revisionId, editVersion: result.editVersion } };
    name.value = work.name = command.name;
    data.slug = data.permanent ?? projectSlug(command.name, projectId);
    baseline = JSON.stringify(work);
    document.querySelector("h1")!.textContent = "Editar proyecto";
    history.replaceState(null, "", `${listing}/${projectId}`);
    media();
    notify("Borrador guardado");
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") return notify("Subida cancelada. Conservas tus cambios.");
    if (error instanceof TransferError && error.status === 409 && !copy) return conflict();
    if (error instanceof TransferError && [401, 403].includes(error.status)) {
      lockEditor();
      return;
    }
    if (error instanceof TransferError || error instanceof FileProblem) {
      open("No se guardó el borrador", error.message);
      if (error instanceof TransferError) action("Reintentar", () => void save(copy), true);
      action("Volver al editor", () => {});
      return;
    }
    open("Guardado sin confirmar", "Tus cambios siguen aquí. Comprueba la versión guardada antes de volver a intentarlo.");
  } finally {
    fields.inert = false;
    saving = false;
    update(false);
  }
}

name.value = work.name;
name.oninput = textChanged;
description.set(work.description);
document.querySelector("h1")!.textContent = data.base ? "Editar proyecto" : "Nuevo proyecto";
$("save").onclick = () => void save();
$("projects").onclick = () => location.assign(listing);
async function publish() {
  const { base, slug } = data;
  if (!base?.draft || !slug || $("publish").disabled || publishing) return;
  if ($("drop").hasAttribute("aria-busy")) return notify("Espera a que termine la lectura de los archivos");
  const fields = document.querySelector<HTMLElement>(".fields")!;
  fields.inert = true;
  publishing = true;
  update(false);
  try {
    const response = await fetch("/api/editorial", {
      method: "POST", credentials: "same-origin", redirect: "error",
      headers: { "Content-Type": "application/json", "X-Editor-User": userId },
      body: JSON.stringify({ action: "publish", projectId: data.id, lockVersion: base.lockVersion, ...base.draft }),
    });
    const result = await response.json().catch(() => null) as Record<string, unknown> | null;
    if (response.status === 401 || response.status === 403) {
      lockEditor();
      return;
    }
    if (response.status === 409 && result?.code === "conflict") return conflict();
    if (!response.ok && response.status < 500) {
      open("No se publicó la propuesta", typeof result?.message === "string" ? result.message : "Revisa el borrador.");
      return;
    }
    if (!response.ok || result?.revisionId !== null || result.lockVersion !== base.lockVersion + 1) {
      throw Error("Publicación sin confirmar");
    }
    notify(data.published ? "Publicación actualizada" : "Propuesta publicada");
    data.permanent = slug;
    data.published = true;
    data.liveId = base.draft.revisionId;
    data.base = { lockVersion: result.lockVersion, draft: null };
  } catch {
    open("Publicación sin confirmar", "Comprueba la versión vigente antes de volver a intentarlo.");
    action("Recargar proyecto", () => location.reload());
  } finally {
    publishing = false;
    fields.inert = false;
    update(false);
  }
}
$("publish").onclick = () => {
  if (!data.published) return void publish();
  open("¿Actualizar la publicación?", "La propuesta guardada sustituirá a la versión visible en el mismo enlace.");
  action("Actualizar publicación", () => void publish(), true);
  action("Cancelar", () => {});
};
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
  action("Apariencia", theme);
  if (data.published) action("Compartir propuesta", () => $("shareBtn").click());
  if (data.admin && data.base) {
    projectActions((label, run) => action(label, () => {
      if (dirty || $("drop").hasAttribute("aria-busy")) return notify("Guarda los cambios antes de continuar");
      run();
    }), { projectId: data.id, lockVersion: data.base.lockVersion, revisionId: data.liveId, archived: false }, true);
  }
  action("Proyectos", () => $("projects").click());
};
document.querySelectorAll<HTMLButtonElement>("[data-device]").forEach(button => {
  button.onclick = () => {
    body.classList.toggle("phone", button.dataset.device === "phone");
    for (const el of document.querySelectorAll("[data-device]")) el.setAttribute("aria-pressed", String(button === el));
  };
});
function setFull(full: boolean) {
  body.classList.toggle("full", full);
  $("full").ariaLabel = $("full").title = full ? "Salir de pantalla completa" : "Pantalla completa";
}
$("full").onclick = () => setFull(!body.classList.contains("full"));
$("switch").onclick = () => {
  $("switch").textContent = body.classList.toggle("viewing") ? "Volver al editor" : "Ver propuesta";
};
document.addEventListener("keydown", event => {
  if (event.key === "Escape" && !document.querySelector("dialog[open]")) setFull(false);
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "s") {
    event.preventDefault();
    if (!document.querySelector("dialog[open]")) $("save").click();
  }
});
window.addEventListener("beforeunload", event => {
  if (!leaving && (dirty || saving || publishing)) {
    event.preventDefault();
    event.returnValue = true;
  }
});
window.addEventListener("pageshow", event => {
  if (event.persisted) { leaving = true; location.reload(); }
});
const expired = $<HTMLDialogElement>("expired");
expired.oncancel = event => event.preventDefault();
let warning: number, expiry: number;
function lockEditor() {
  clearTimeout(warning);
  clearTimeout(expiry);
  if (dirty) checkpoint();
  if (!data.base && (dirty || !$("recover").hidden)) {
    try { sessionStorage.setItem(resume, data.id); } catch { /* Sin almacenamiento. */ }
  }
  if (!expired.open) expired.showModal();
}
function schedule(expiresAt: number) {
  const remaining = expiresAt - Date.now();
  if (remaining > 0) warning = window.setTimeout(() => {
    notify("Tu sesión termina en menos de 10 minutos. Guarda los cambios.");
  }, Math.max(0, remaining - 600000));
  expiry = window.setTimeout(lockEditor, Math.max(0, remaining));
}
$("resume-edit").onclick = async () => {
  const button = $("resume-edit");
  button.disabled = true;
  try {
    const response = await fetch("/api/auth/session", { cache: "no-store", redirect: "error" });
    const user = response.ok ? await response.json() as { id: string; expiresAt: number } : null;
    if (!user || user.id !== userId || !Number.isFinite(user.expiresAt) || user.expiresAt <= Date.now()) {
      expired.querySelector("p")!.textContent = "Inicia sesión con la cuenta que abrió este proyecto y vuelve a intentarlo.";
      return;
    }
    try { sessionStorage.removeItem(resume); } catch { /* Sin almacenamiento. */ }
    schedule(user.expiresAt);
    expired.close();
    notify("Sesión recuperada. Ya puedes guardar.");
  } catch {
    expired.querySelector("p")!.textContent = "No se pudo comprobar la sesión. Revisa la conexión y vuelve a intentarlo.";
  } finally { button.disabled = false; }
};
schedule(data.expiresAt);
update();
offerRecovery();
try {
  const notice = sessionStorage.getItem("luminarte.admin.notice");
  if (notice) { sessionStorage.removeItem("luminarte.admin.notice"); notify(notice); }
} catch { /* Sin almacenamiento. */ }
