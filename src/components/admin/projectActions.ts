import { submitAdmin } from "./manage";

type Project = { projectId: string; lockVersion: number; revisionId?: string | null; archived: boolean };
type Add = (label: string, run: () => void) => void;

export function projectActions(add: Add, project: Project, editor = false) {
  const { projectId, lockVersion, revisionId, archived } = project;
  const labels = {
    archive: ["Archivar", "Proyecto archivado", revisionId
      ? "El proyecto pasará a Archivados. Su enlace seguirá funcionando."
      : "El proyecto pasará a Archivados."],
    unarchive: ["Restaurar", "Proyecto restaurado", ""],
    delete: ["Eliminar definitivamente", "Proyecto eliminado", "El enlace dejará de funcionar de inmediato. Se perderán el borrador y la publicación. Esta acción no se puede deshacer."],
    unpublish: ["Despublicar", "Propuesta despublicada", "El enlace dejará de mostrar la propuesta. Podrás volver a publicarla más adelante."],
  };
  function choose(action: keyof typeof labels) {
    const [label, notice, message] = labels[action];
    const dialog = document.createElement("dialog");
    dialog.className = "project-confirm";
    const title = document.createElement("b");
    title.textContent = action === "delete" ? "¿Eliminar definitivamente este proyecto?" :
      action === "unpublish" ? "¿Despublicar propuesta?" : "¿Archivar proyecto?";
    dialog.setAttribute("aria-label", title.textContent);
    const status = document.createElement("p");
    status.setAttribute("role", "status");
    status.textContent = message;
    const cancel = document.createElement("button");
    cancel.textContent = "Cancelar";
    cancel.onclick = () => dialog.close();
    const accept = document.createElement("button");
    accept.textContent = label;
    accept.className = "primary";
    const row = document.createElement("div");
    row.className = "flex";
    row.appendChild(cancel);
    row.appendChild(accept);
    dialog.appendChild(title);
    dialog.appendChild(status);
    dialog.appendChild(row);
    document.body.appendChild(dialog);
    dialog.onclose = () => dialog.remove();
    dialog.oncancel = event => { if (cancel.disabled) event.preventDefault(); };
    const run = async () => {
      cancel.disabled = accept.disabled = true;
      status.textContent = "Guardando…";
      const result = await submitAdmin("editorial", {
        action, projectId, lockVersion, revisionId: action === "unpublish" ? revisionId : undefined,
        confirmed: action === "delete" ? true : undefined,
      }, notice, editor && action === "archive" ? "/admin/projects" : location.href);
      if (result) {
        status.textContent = result;
        accept.hidden = false;
        accept.textContent = "Actualizar página";
        accept.onclick = () => location.reload();
        cancel.disabled = accept.disabled = false;
      }
    };
    accept.onclick = run;
    if (action === "unarchive") {
      title.textContent = "Restaurando proyecto";
      dialog.setAttribute("aria-label", title.textContent);
      accept.hidden = true;
      void run();
    }
    dialog.showModal();
  }
  if (archived) add("Restaurar", () => choose("unarchive"));
  else add("Archivar", () => choose("archive"));
  if (revisionId) add("Despublicar", () => choose("unpublish"));
  if (archived) add("Eliminar definitivamente", () => choose("delete"));
}
