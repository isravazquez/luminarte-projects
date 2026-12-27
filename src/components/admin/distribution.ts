export {};
const dialog = document.querySelector<HTMLDialogElement>("#distribution")!;
const status = dialog.querySelector<HTMLElement>("[role=status]")!;
const options = dialog.querySelector<HTMLElement>("#share-options")!;
const compose = dialog.querySelector<HTMLElement>("#compose")!;
const field = dialog.querySelector<HTMLInputElement>("#manual-copy")!;
const message = dialog.querySelector("textarea")!;
const whatsapp = dialog.querySelector("a")!;
const copy = dialog.querySelector<HTMLButtonElement>("#copy-link")!;
const qr = dialog.querySelector<HTMLButtonElement>("#qr")!;
const edit = dialog.querySelector<HTMLButtonElement>("#whatsapp")!;
let current: AbortController | undefined;

async function download(url: string, slug: string) {
  const { default: generate } = await import("qrcode-generator");
  const code = generate(0, "Q");
  code.addData(url);
  code.make();
  const count = code.getModuleCount();
  // Módulos enteros, cuatro módulos blancos por lado y al menos 2400 px.
  const step = Math.ceil(2400 / (count + 8));
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = (count + 8) * step;
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = "#000";
  for (let y = 0; y < count; y++) {
    for (let x = 0; x < count; x++) {
      if (code.isDark(y, x)) ctx.fillRect((x + 4) * step, (y + 4) * step, step, step);
    }
  }
  const link = document.createElement("a");
  link.download = `${slug}.png`;
  link.href = canvas.toDataURL("image/png");
  if (!link.href.startsWith("data:image/png;")) throw Error("PNG");
  link.click();
}

function updateMessage() {
  if (message.value.trim()) whatsapp.href = `https://wa.me/?text=${encodeURIComponent(message.value)}`;
  else whatsapp.removeAttribute("href");
}
message.oninput = updateMessage;
function showOptions() {
  options.hidden = false;
  compose.hidden = field.hidden = true;
  status.textContent = "";
}
dialog.querySelector<HTMLButtonElement>("#back-options")!.onclick = () => { showOptions(); edit.focus(); };
edit.onclick = () => {
  options.hidden = field.hidden = true;
  compose.hidden = false;
  status.textContent = "";
  message.focus();
};
dialog.onclose = () => current?.abort();

async function share(path: string) {
  const slug = path.split("/").at(-1)!;
  const url = new URL(path, location.origin).href;
  const name = dialog.querySelector<HTMLElement>("#live-name")!;
  current = new AbortController();
  const { signal } = current;
  options.hidden = compose.hidden = field.hidden = true;
  name.textContent = "";
  status.textContent = "Comprobando publicación…";
  dialog.showModal();
  try {
    const response = await fetch(`/admin/share/${slug}`, { redirect: "error", signal });
    if (response.status === 404) {
      status.textContent = "Esta propuesta ya no está disponible. Actualiza la página.";
      return;
    }
    if (!response.ok) throw Error("Publicación");
    const live = await response.json() as { name: string };
    if (signal.aborted) return;
    name.textContent = live.name;
    message.value = `¡Hola! Te comparto la propuesta de ${live.name}.\n\n${url}\n\nPuedes revisarla y comentarnos cualquier ajuste que necesites.`;
    updateMessage();
    showOptions();
  } catch {
    if (!signal.aborted) status.textContent = "No se pudo comprobar la publicación. Revisa tu sesión y vuelve a intentarlo.";
    return;
  }
  copy.onclick = async () => {
    try {
      await navigator.clipboard.writeText(url);
      if (!signal.aborted) status.textContent = "Enlace copiado";
    } catch {
      if (signal.aborted) return;
      field.hidden = false;
      field.value = url;
      field.select();
      status.textContent = "Copia el enlace seleccionado.";
    }
  };
  qr.onclick = async () => {
    qr.disabled = true;
    status.textContent = "Preparando PNG…";
    try {
      await download(url, slug);
      if (!signal.aborted) status.textContent = "Código QR generado";
    } catch {
      if (!signal.aborted) status.textContent = "No se pudo generar el QR. Vuelve a intentarlo.";
    } finally { qr.disabled = false; }
  };
}
document.addEventListener("click", event => {
  if (!(event.target instanceof Element)) return;
  const path = event.target.closest<HTMLButtonElement>("button[data-share]")?.dataset.share;
  if (path && /^\/preview\/[a-z0-9-]+$/.test(path)) void share(path);
});
