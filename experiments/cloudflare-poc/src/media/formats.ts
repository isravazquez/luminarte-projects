const MiB = 1024 ** 2;
export const formats = [
  { extensions: ["glb"], mime: "model/gltf-binary", limit: 100 },
  { extensions: ["usdz"], mime: "model/vnd.usdz+zip", limit: 100 },
  { extensions: ["jpg", "jpeg"], mime: "image/jpeg", limit: 12 },
  { extensions: ["png"], mime: "image/png", limit: 12 },
  { extensions: ["webp"], mime: "image/webp", limit: 12 },
  { extensions: ["avif"], mime: "image/avif", limit: 12 },
  { extensions: ["mp4"], mime: "video/mp4", limit: 220 },
  { extensions: ["webm"], mime: "video/webm", limit: 220 },
];

export function format(name: string) {
  const ext = name.slice(name.lastIndexOf(".") + 1).toLowerCase();
  return name.includes(".") ? formats.find(f => f.extensions.includes(ext)) : undefined;
}

export function validSize(size: number, limit: number) {
  return Number.isSafeInteger(size) && size > 0 && size <= limit * MiB;
}

// Inspección acotada de firmas y contenedores. No sustituye a un decodificador.
export function matches(mime: string, head: ArrayBuffer, size: number) {
  if (head.byteLength < 16) return false;
  const bytes = new Uint8Array(head);
  const data = new DataView(head);
  const text = String.fromCharCode(...bytes);
  switch (mime) {
    case "model/gltf-binary":
      return text.startsWith("glTF") && data.getUint32(4, true) === 2 &&
        data.getUint32(8, true) === size && text.slice(16, 20) === "JSON";
    case "model/vnd.usdz+zip": {
      if (head.byteLength < 64 || !text.startsWith("PK\x03\x04") || data.getUint16(8, true) !== 0) return false;
      const end = 30 + data.getUint16(26, true);
      return (end + data.getUint16(28, true)) % 64 === 0 && /\.usd[ac]?$/i.test(text.slice(30, end));
    }
    case "image/jpeg": return text.startsWith("\xff\xd8\xff");
    case "image/png": return text.startsWith("\x89PNG\r\n\x1a\n");
    case "image/webp": return text.startsWith("RIFF") && text.slice(8, 12) === "WEBP";
    case "image/avif": return /^ftyp(avi[fs])/.test(text.slice(4));
    case "video/mp4": return /^ftyp(isom|iso[2-9]|mp4[12]|avc1|M4V )/.test(text.slice(4));
    case "video/webm": return text.startsWith("\x1a\x45\xdf\xa3") && text.includes("webm");
    default: return false;
  }
}
