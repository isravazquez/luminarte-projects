import { projectActions } from "./projectActions";

const root = document.documentElement;
const sidebar = document.querySelector<HTMLElement>("#sidebar")!;
const menu = document.querySelector<HTMLButtonElement>("#menu")!;
const main = document.querySelector("main")!;
const mobile = matchMedia("(max-width: 850px)");
const dismiss = sidebar.querySelector<HTMLButtonElement>(".dismiss")!;
const appearance = document.querySelector<HTMLDialogElement>("#appearance")!;
const detail = document.querySelector<HTMLDialogElement>("#detail")!;
try {
  const message = sessionStorage.getItem("luminarte.admin.notice");
  if (message) {
    sessionStorage.removeItem("luminarte.admin.notice");
    const feedback = document.querySelector("#feedback")!;
    feedback.textContent = message;
    setTimeout(() => { feedback.textContent = ""; }, 3000);
  }
} catch { /* Preferencias no disponibles. */ }
const expires = Number(sidebar.dataset.expiry);
window.setTimeout(() => location.replace("/login"), Math.max(0, expires - Date.now()));
window.addEventListener("pageshow", event => {
  if (event.persisted) location.reload();
});
for (const img of document.querySelectorAll<HTMLImageElement>("img.thumb")) {
  const fallback = () => img.remove();
  img.addEventListener("error", fallback);
  if (img.complete && !img.naturalWidth) fallback();
}

function prefer(key: string, value: string) {
  root.dataset[key] = value;
  try { localStorage.setItem(`luminarte.admin.${key}`, value); }
  catch { /* La preferencia sigue activa en esta página. */ }
}

function navigation(open = false) {
  const overlay = mobile.matches && open;
  root.classList.toggle("open", overlay);
  main.inert = overlay;
  sidebar.inert = mobile.matches && !overlay;
  menu.setAttribute("aria-expanded", String(mobile.matches ? overlay : root.dataset.sidebar !== "mini"));
  if (overlay) dismiss.focus();
}
navigation();
mobile.addEventListener("change", () => navigation());
menu.addEventListener("click", () => {
  if (!mobile.matches) prefer("sidebar", root.dataset.sidebar === "mini" ? "full" : "mini");
  navigation(true);
});
function closeMenu() {
  navigation();
  menu.focus();
}
dismiss.addEventListener("click", closeMenu);
document.addEventListener("keydown", event => {
  if (event.key === "Escape" && root.classList.contains("open") && !document.querySelector("dialog[open]")) closeMenu();
});
document.addEventListener("click", event => {
  if (!(event.target instanceof Element)) return;
  if (root.classList.contains("open") && !event.target.closest("aside, dialog, #menu")) closeMenu();
  const button = event.target.closest("button");
  if (!button) return;
  if (button.matches(".appearance")) {
    for (const option of appearance.querySelectorAll<HTMLButtonElement>("[data-theme-option]")) {
      option.setAttribute("aria-pressed", String(option.dataset.themeOption === (root.dataset.theme || "system")));
    }
    appearance.showModal();
  } else if (button.dataset.themeOption) {
    prefer("theme", button.dataset.themeOption);
    appearance.close();
  } else if (button.hasAttribute("data-details")) {
    const project = button.closest<HTMLElement>("[data-project]");
    if (!project) return;
    const media = detail.querySelector(".detail-media")!;
    media.replaceChildren();
    const image = project.querySelector("img");
    if (image) media.appendChild(image.cloneNode());
    detail.querySelector("b")!.textContent = project.dataset.project ?? "";
    detail.querySelector("p")!.textContent =
      `${project.dataset.status} · ${project.dataset.owner} · ${project.querySelector(".date")?.textContent}`;
    const actions = detail.querySelector("#detail-actions")!;
    actions.replaceChildren();
    const add = (text: string, run: () => void) => {
      const item = document.createElement("button");
      item.textContent = text;
      item.onclick = () => { detail.close(); run(); };
      actions.appendChild(item);
    };
    const share = project.querySelector<HTMLButtonElement>("[data-share]");
    if (share) add("Compartir", () => share.click());
    if (project.dataset.manage) projectActions(add, JSON.parse(project.dataset.manage));
    detail.showModal();
  }
});

const views = document.querySelectorAll<HTMLButtonElement>("[data-view-option]");
function syncView() {
  for (const button of views) button.setAttribute("aria-pressed", String(button.dataset.viewOption === (root.dataset.view || "grid")));
}
syncView();
for (const button of views) button.addEventListener("click", () => {
  prefer("view", button.dataset.viewOption!);
  syncView();
});
