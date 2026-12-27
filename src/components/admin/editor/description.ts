import { type Description, plainText } from "../../../lib/admin/document";
export { type Description, plainText };
type Run = Description[number]["runs"][number];
const limit = 6000;

// El navegador gestiona selección y deshacer. No almacenar ni reproducir su HTML.
function read(root: HTMLElement): Description {
  const lines: Description = [];
  let line: Description[number] | undefined;
  function start(bullet: boolean) {
    line = { bullet, runs: [] };
    lines.push(line);
  }
  function visit(node: Node, bold = false, italic = false) {
    if (node.nodeType === Node.TEXT_NODE) {
      const text = node.textContent ?? "";
      if (!text) return;
      if (!line) start(false);
      const last = line!.runs.at(-1);
      if (last && last.bold === bold && last.italic === italic) last.text += text;
      else line!.runs.push({ text, bold, italic });
      return;
    }
    if (!(node instanceof HTMLElement)) return;
    const tag = node.tagName;
    if (tag === "BR") {
      if (!line) start(false);
      if (node.nextSibling) start(false);
      return;
    }
    const block = ["DIV", "P", "LI", "UL"].includes(tag);
    if (block) line = undefined;
    if (tag === "LI") start(true);
    const weight = node.style.fontWeight;
    const strong = weight ? weight === "bold" || Number(weight) >= 600 : bold || tag === "B" || tag === "STRONG";
    const emphasis = node.style.fontStyle ? node.style.fontStyle === "italic" : italic || tag === "I" || tag === "EM";
    for (const child of node.childNodes) visit(child, strong, emphasis);
    if (block) line = undefined;
  }
  for (const node of root.childNodes) visit(node);
  return lines.length === 1 && !lines[0].bullet && !lines[0].runs.length ? [] : lines;
}

export function draw(target: HTMLElement, lines: Description) {
  const doc = target.ownerDocument;
  target.replaceChildren();
  let list: HTMLUListElement | undefined;
  for (const { bullet, runs } of lines) {
    if (!bullet) list = undefined;
    if (bullet && !list) {
      list = target.appendChild(doc.createElement("ul"));
      list.style.listStyleType = "disc";
      list.style.paddingLeft = "1.4em";
    }
    const row = (list ?? target).appendChild(doc.createElement(bullet ? "li" : "div"));
    if (!runs.length) row.appendChild(doc.createElement("br"));
    for (const run of runs) {
      let node: HTMLElement = row;
      if (run.bold) node = node.appendChild(doc.createElement("strong"));
      if (run.italic) node = node.appendChild(doc.createElement("em"));
      node.append(run.text);
    }
  }
}

// Compatibilidad con los textos de la demo anterior, solo al recuperarlos.
export function recover(value: unknown): Description | null {
  if (typeof value === "string" && value.length <= limit) {
    return value.split("\n").map(line => ({
      bullet: line.startsWith("- "),
      runs: line.replace(/^- /, "").split(/(\*{1,3}[^*]+\*{1,3})/g).filter(Boolean).map(part => {
        const match = /^(\*{1,3})([^*]+)\1$/.exec(part);
        const marks = match?.[1].length ?? 0;
        return { text: match?.[2] ?? part, bold: marks >= 2, italic: marks % 2 === 1 };
      }),
    }));
  }
  if (!Array.isArray(value) || value.length > limit || !value.every(line =>
    typeof line?.bullet === "boolean" && Array.isArray(line.runs) && line.runs.every((run: Run) =>
      typeof run?.text === "string" && typeof run.bold === "boolean" && typeof run.italic === "boolean"))) return null;
  return plainText(value).length <= limit ? value : null;
}

export function visualEditor(root: HTMLElement, change: (lines: Description) => void, notify: (s: string) => void) {
  const buttons = document.querySelectorAll<HTMLButtonElement>("[data-format]");
  let current: Description = [];
  let selection: Range | undefined;
  function sync() {
    const active = document.getSelection();
    const inside = active?.rangeCount && root.contains(active.anchorNode) && root.contains(active.focusNode);
    if (inside) selection = active.getRangeAt(0).cloneRange();
    for (const button of buttons) {
      button.setAttribute("aria-pressed", String(!!inside && document.queryCommandState(button.dataset.format!)));
    }
  }
  function set(lines: Description) {
    current = lines;
    selection = undefined;
    draw(root, lines);
    root.toggleAttribute("data-empty", !lines.length);
    sync();
  }
  function commit() {
    const lines = read(root);
    if (plainText(lines).length > limit) {
      set(current);
      notify("La descripción admite hasta 6.000 caracteres");
      return;
    }
    current = lines;
    root.toggleAttribute("data-empty", !lines.length);
    change(lines);
    sync();
  }
  document.addEventListener("selectionchange", sync);
  root.addEventListener("input", commit);
  root.addEventListener("drop", event => event.preventDefault());
  root.addEventListener("paste", event => {
    event.preventDefault();
    const text = event.clipboardData?.getData("text/plain");
    if (text) document.execCommand("insertText", false, text);
  });
  root.addEventListener("beforeinput", event => {
    if (/^(format|insertFrom|insertOrderedList|insertLink|insertHTML)/.test(event.inputType)
        && !["formatBold", "formatItalic"].includes(event.inputType)) event.preventDefault();
  });
  for (const button of buttons) {
    button.onmousedown = event => event.preventDefault();
    button.onclick = () => {
      // En WebKit, selectionchange puede llegar después del clic.
      sync();
      const saved = selection;
      if (document.activeElement !== root) {
        root.focus();
        if (saved && root.contains(saved.commonAncestorContainer)) {
          const active = document.getSelection()!;
          active.removeAllRanges();
          active.addRange(saved);
        }
      }
      // Mantener el historial nativo de edición de WebKit y Chromium.
      document.execCommand(button.dataset.format!);
      sync();
    };
  }
  return { set };
}
