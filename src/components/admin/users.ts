import { submitAdmin } from "./manage";
import { invitationEmail } from "../../lib/auth/invitations";

type Member = {
  id: string; name: string; email: string; status: "pending" | "active" | "disabled";
  role: "admin" | "employee"; updated: number;
};
const labels = {
  invite: ["Nuevo usuario", "Autorizar acceso", "Acceso autorizado"],
  rename: ["Editar nombre", "Guardar cambios", "Nombre actualizado"],
  role: ["Cambiar rol", "Guardar cambios", "Rol actualizado"],
  disable: ["¿Desactivar usuario?", "Desactivar", "Usuario desactivado"],
  activate: ["¿Activar usuario?", "Activar", "Usuario habilitado"],
  revoke: ["¿Cerrar todas las sesiones?", "Cerrar sesiones", "Sesiones cerradas"],
};
type Operation = keyof typeof labels;
const dialog = document.querySelector<HTMLDialogElement>("#account")!;
const title = dialog.querySelector("#account-title")!;
const menu = dialog.querySelector<HTMLElement>("#user-actions")!;
const form = dialog.querySelector<HTMLFormElement>("#user-form")!;
const name = form.querySelector<HTMLInputElement>("[name=name]")!;
const email = form.querySelector<HTMLInputElement>("[name=email]")!;
const role = form.querySelector("select")!;
const submit = form.querySelector<HTMLButtonElement>("[type=submit]")!;
const error = form.querySelector("[role=alert]")!;
const search = document.querySelector<HTMLInputElement>("#find")!;
const filter = document.querySelector(".tools")!.querySelector("select")!;
let busy = false;

function show(action: Operation, member?: Member, self = false) {
  const [heading, button, notice] = labels[action];
  title.textContent = heading;
  menu.hidden = true;
  form.hidden = false;
  error.textContent = "";
  const text = member?.name ?? "";
  const questions = {
    invite: "", rename: member?.email ?? "",
    role: `${text} deberá volver a iniciar sesión si cambias su rol.`,
    disable: `${text} perderá el acceso y se cerrarán todas sus sesiones.`,
    activate: `${text} podrá acceder con Google.`,
    revoke: self ? "También se cerrará esta sesión." : `${text} deberá volver a iniciar sesión con Google.`,
  };
  form.querySelector("p")!.textContent = questions[action];
  name.value = text;
  email.value = "";
  role.value = member?.role ?? "employee";
  for (const field of [name, email, role]) {
    field.disabled = action !== "invite" && !(field === name && action === "rename") && !(field === role && action === "role");
    field.closest("label")!.hidden = field.disabled;
  }
  submit.textContent = button;
  submit.disabled = false;
  if (!dialog.open) dialog.showModal();
  form.querySelector<HTMLElement>("input:enabled,select:enabled,#cancel")?.focus();
  form.onsubmit = async event => {
    event.preventDefault();
    if (busy) return;
    const value = name.value.trim();
    if (!name.disabled && !value) { error.textContent = "Escribe el nombre."; return; }
    if (!email.disabled && !invitationEmail(email.value.trim().toLowerCase())) {
      error.textContent = "Usa el correo principal de Gmail o Google Workspace.";
      return;
    }
    if ((action === "role" && role.value === member?.role) || (action === "rename" && value === text)) {
      dialog.close();
      return;
    }
    busy = submit.disabled = true;
    const result = await submitAdmin("users", {
      action, userId: member?.id, expected: member?.updated,
      name: name.disabled ? undefined : value, email: email.disabled ? undefined : email.value.trim(),
      role: role.disabled ? undefined : role.value,
    }, notice, self && action === "revoke" ? "/login" : location.href);
    if (result) {
      error.textContent = result;
      busy = submit.disabled = false;
    }
  };
}
dialog.oncancel = event => { if (busy) event.preventDefault(); };
dialog.querySelector("form")!.onsubmit = event => { if (busy) event.preventDefault(); };
document.querySelector<HTMLButtonElement>("#cancel")!.onclick = () => { if (!busy) dialog.close(); };
document.querySelector<HTMLButtonElement>("#invite")!.onclick = () => show("invite");
const normalize = (value: string) => value.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
const rows = Array.from(document.querySelectorAll<HTMLElement>("[data-member]"), row => {
  const member: Member = JSON.parse(row.dataset.member!);
  const self = !!row.dataset.self;
  row.dataset.state = member.status;
  row.querySelector("button")!.onclick = () => {
    title.textContent = member.name;
    menu.replaceChildren();
    menu.hidden = false;
    form.hidden = true;
    const option = (key: Operation, label: string) => {
      const button = document.createElement("button");
      button.textContent = label;
      button.onclick = () => show(key, member, self);
      menu.appendChild(button);
    };
    option("rename", "Editar nombre");
    if (!self) option("role", "Cambiar rol");
    if (member.status === "active") option("revoke", "Cerrar sesiones");
    if (!self) {
      if (member.status === "disabled") option("activate", "Activar usuario");
      else option("disable", "Desactivar usuario");
    }
    dialog.showModal();
  };
  return { row, text: normalize(`${member.name} ${member.email}`) };
});
function refresh() {
  const value = normalize(search.value.trim());
  let count = 0;
  for (const { row, text } of rows) {
    row.hidden = !text.includes(value) || (!!filter.value && row.dataset.state !== filter.value);
    if (!row.hidden) count++;
  }
  document.querySelector("#count")!.textContent = String(count);
  document.querySelector<HTMLElement>("#no-users")!.hidden = count > 0;
}
search.oninput = filter.onchange = refresh;
refresh();
