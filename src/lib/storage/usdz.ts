import { crc32 } from "node:zlib";
import { check, type Reader } from "./inspect.ts";
import { photo } from "./photos.ts";

// Perfil de una capa USDA con animación declarativa e imágenes locales. No
// interpretar USDC como texto: el directorio ZIP no demuestra el cierre de la escena.
function layer(text: string, images: Set<string>) {
  check(/^#usda 1\.0\r?\n/.test(text) && !/[\x00-\x08\x0b\x0c\x0e-\x1f\\]/.test(text));
  const stack: string[] = [];
  let definitions = 0;
  const closing: Record<string, string> = { "(": ")", "[": "]", "{": "}" };
  for (let p = 0; p < text.length; p++) {
    const char = text[p];
    if (char === "#") {
      const next = text.indexOf("\n", p);
      if (next === -1) break;
      p = next;
    } else if (char === '"') {
      const end = text.indexOf('"', p + 1);
      check(end !== -1 && !/[\n\r@]/.test(text.slice(p + 1, end)));
      p = end;
    } else if (char === "@") {
      const end = text.indexOf("@", p + 1);
      const path = text.slice(p + 1, end).replace(/^\.\//, "");
      check(end > p + 1 && images.has(path), "external");
      p = end;
    } else if (Object.hasOwn(closing, char)) {
      check(stack.length < 64);
      stack.push(closing[char]);
    } else if (")]}".includes(char)) {
      check(stack.pop() === char);
    } else if (/[A-Za-z_]/.test(char)) {
      const start = p;
      while (p + 1 < text.length && /[A-Za-z0-9_]/.test(text[p + 1])) p++;
      const word = text.slice(start, p + 1);
      if (word === "def") definitions++;
      check(!["subLayers", "references", "payload", "clips", "assetPaths", "implementationSource",
        "sourceAsset", "sourceCode", "relocates", "customLayerData"].includes(word), "external");
    }
  }
  check(!stack.length && definitions > 0 && definitions <= 1024 &&
    /\bdef\s+(Mesh|Cube|Sphere|Cylinder|Cone|Capsule|Plane)\s+"[A-Za-z_]\w*"\s*[{(]/.test(text));
}

export async function usdz(file: Reader) {
  const end = await file.read(file.size - 22, 22);
  check(end.readUInt32LE() === 0x06054b50 && !end.readUInt32LE(4) && !end.readUInt16LE(20));
  const count = end.readUInt16LE(10), offset = end.readUInt32LE(16), length = end.readUInt32LE(12);
  check(count && count <= 17 && count === end.readUInt16LE(8) &&
    length <= 65536 && offset + length === file.size - 22);
  const directory = await file.read(offset, length);
  const images = new Set<string>();
  const names = new Set<string>();
  let next = 0, p = 0, root = "";
  for (let i = 0; i < count; i++) {
    check(p + 46 <= length && directory.readUInt32LE(p) === 0x02014b50);
    const flags = directory.readUInt16LE(p + 8);
    const sum = directory.readUInt32LE(p + 16), size = directory.readUInt32LE(p + 24);
    const n = directory.readUInt16LE(p + 28), local = directory.readUInt32LE(p + 42);
    check((flags === 0 || flags === 2048) && !directory.readUInt16LE(p + 10) &&
      directory.readUInt32LE(p + 20) === size && size && local === next &&
      !directory.readUInt16LE(p + 34) && (directory.readUInt32LE(p + 38) >>> 28) !== 10);
    check(n && n <= 255 && p + 46 + n <= length);
    const bytes = directory.subarray(p + 46, p + 46 + n);
    const name = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
    const normalized = name.normalize("NFC").toLowerCase();
    check((flags === 2048 || /^[\x20-\x7e]+$/.test(name)) &&
      /^[\p{L}\p{N}_-][\p{L}\p{N}\p{M}_. /-]*$/u.test(name) &&
      !name.split("/").some(s => !s || s.startsWith(".")) && !names.has(normalized), "external");
    names.add(normalized);
    const header = await file.read(local, 30 + n);
    check(header.readUInt32LE() === 0x04034b50 && header.readUInt16LE(6) === flags && !header.readUInt16LE(8) &&
      header.readUInt32LE(14) === sum && header.readUInt32LE(18) === size && header.readUInt32LE(22) === size &&
      header.readUInt16LE(26) === n && header.subarray(30).equals(bytes));
    const base = local + 30 + n + header.readUInt16LE(28);
    next = base + size;
    check(base % 64 === 0 && next <= offset);
    if (i === 0) {
      check(/^[^/]+\.usda?$/i.test(name) && size <= 1048576, "usd-profile");
      const data = await file.read(base, size);
      check(crc32(data) === sum && data.toString("latin1", 0, 8) !== "PXR-USDC", "usd-profile");
      root = new TextDecoder("utf-8", { fatal: true }).decode(data);
    } else {
      check(/\.(png|jpe?g)$/i.test(name) && await file.crc(base, size, 0) === sum);
      images.add(name);
      const at = (q: number, len: number) => {
        check(q >= 0 && q + len <= size);
        return base + q;
      };
      await photo({ size, read: (q, len) => file.read(at(q, len), len),
        stream: (q, len) => file.stream(at(q, len), len),
        crc: (q, len, seed) => file.crc(at(q, len), len, seed) }, /\.png$/i.test(name) ? "image/png" : "image/jpeg");
    }
    p += 46 + n + directory.readUInt16LE(p + 30) + directory.readUInt16LE(p + 32);
  }
  check(next === offset && p === length);
  layer(root, images);
}
