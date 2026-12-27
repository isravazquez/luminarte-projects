const messages: Record<string, string> = {
  duplicate: "Este correo ya está autorizado. Revisa Usuarios.",
  self: "No puedes cambiar tu propio rol ni desactivarte.",
  last_admin: "Debe permanecer al menos un administrador activo.",
};

export async function submitAdmin(endpoint: "users" | "editorial", command: object, notice: string,
  destination = location.href): Promise<string> {
  try {
    const response = await fetch(`/api/${endpoint}`, {
      method: "POST", redirect: "error", credentials: "same-origin",
      headers: { "Content-Type": "application/json" }, body: JSON.stringify(command),
    });
    if (response.status === 401) {
      location.replace("/login");
      return "";
    }
    if (response.status === 403) return "No tienes permiso para esta acción.";
    if (response.status === 400) return "Revisa los datos e inténtalo de nuevo.";
    if (response.status === 409) {
      const result = await response.json().catch(() => null) as { code?: string } | null;
      return messages[result?.code ?? ""] ?? "Los datos cambiaron. Actualiza la página.";
    }
    if (!response.ok) throw Error("Operación sin confirmar");
    try { sessionStorage.setItem("luminarte.admin.notice", notice); } catch { /* Sin almacenamiento. */ }
    location.replace(destination);
    return "";
  } catch {
    return "No se pudo confirmar. Actualiza la página antes de reintentar.";
  }
}
