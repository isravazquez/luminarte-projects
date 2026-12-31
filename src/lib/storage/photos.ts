import { crc32 } from "node:zlib";
import { Buffer } from "node:buffer";
import { check, dimensions, type Reader } from "./inspect.ts";

async function png(file: Reader) {
  const header = await file.read(0, 33);
  check(header.toString("hex", 0, 8) === "89504e470d0a1a0a" &&
    header.readUInt32BE(8) === 13 && header.toString("latin1", 12, 16) === "IHDR" &&
    crc32(header.subarray(12, 29)) === header.readUInt32BE(29));
  dimensions(header.readUInt32BE(16), header.readUInt32BE(20));
  const depths: Record<number, number[]> = {
    0: [1, 2, 4, 8, 16], 2: [8, 16], 3: [1, 2, 4, 8], 4: [8, 16], 6: [8, 16],
  };
  check(depths[header[25]]?.includes(header[24]) && !header[26] && !header[27] && header[28] <= 1);
  let offset = 33, data = false, ended = false, palette = false;
  const z = Buffer.alloc(2);
  let prefix = 0;
  const stream = (await file.stream(33, file.size - 33)).getReader();
  let available: Uint8Array = new Uint8Array();
  async function consume(n: number, handle: (part: Uint8Array) => void) {
    while (n) {
      if (!available.byteLength) {
        const chunk = await stream.read();
        check(!chunk.done);
        available = chunk.value;
      }
      const take = Math.min(n, available.byteLength);
      handle(available.subarray(0, take));
      available = available.subarray(take);
      n -= take;
    }
  }
  const small = async (length: number) => {
    const bytes = Buffer.alloc(length);
    let pos = 0;
    await consume(length, part => { bytes.set(part, pos); pos += part.length; });
    return bytes;
  };
  const nextChunk = async () => {
    const chunk = await small(8);
    const length = chunk.readUInt32BE(), name = chunk.toString("latin1", 4);
    let sum = crc32(chunk.subarray(4)), remaining = length;
    check(/^[a-zA-Z]{4}$/.test(name) && offset + 12 + length <= file.size);
    check(!["acTL", "fcTL", "fdAT"].includes(name), "animation");
    check(name !== "IHDR");
    if (name === "PLTE") {
      check(!palette && !data && length > 0 && length <= 768 && length % 3 === 0);
      palette = true;
    } else if (name === "IDAT") {
      check(!ended && (header[25] !== 3 || palette));
      // El flujo zlib puede comenzar en varios IDAT consecutivos, incluso vacíos.
      if (prefix < 2 && length) {
        const part = await small(Math.min(2 - prefix, length));
        z.set(part, prefix);
        prefix += part.length;
        if (prefix === 2) check((z[0] & 15) === 8 && z.readUInt16BE() % 31 === 0 && !(z[1] & 32));
        sum = crc32(part, sum);
        remaining -= part.length;
      }
      data = true;
    } else if (name !== "IEND") {
      check(/^[a-z]/.test(name));
      if (data) ended = true;
    }
    await consume(remaining, part => { sum = crc32(part, sum); });
    offset += 12 + length;
    check(sum === (await small(4)).readUInt32BE());
    if (name === "IEND") check(prefix === 2 && !length && offset === file.size);
    return name;
  };
  try {
    for (let i = 0; i < 2048 && offset < file.size; i++) {
      if (await nextChunk() === "IEND") return;
    }
    check(false);
  } finally { await stream.cancel(); }
}

async function jpeg(file: Reader) {
  let b = await file.read(0, Math.min(file.size, 262144));
  check(b.length >= 32 && b.readUInt16BE() === 0xffd8 &&
    (await file.read(file.size - 2, 2)).readUInt16BE() === 0xffd9);
  let frame = 0, quant = false, huffman = false, p = 2;
  let base = 0;
  for (let i = 0; i < 256 && base + p + 4 <= file.size; i++) {
    // Perfiles ICC y EXIF grandes: ampliar sólo al cruzar la ventana.
    if (p + 65537 > b.length && base + b.length < file.size) {
      base += p;
      p = 0;
      b = await file.read(base, Math.min(file.size - base, 262144));
    }
    check(b[p++] === 255);
    while (b[p] === 255) p++;
    check(p + 3 <= b.length);
    const marker = b[p++], length = b.readUInt16BE(p);
    check(length >= 2 && p + length <= b.length);
    if (marker === 0xc0 || marker === 0xc1 || marker === 0xc2) {
      check(!frame && length >= 11 && b[p + 2] === 8);
      frame = b[p + 7];
      check([1, 3, 4].includes(frame) && length === 8 + frame * 3);
      dimensions(b.readUInt16BE(p + 5), b.readUInt16BE(p + 3));
    } else if (marker === 0xdb) {
      check(length >= 67);
      quant = true;
    } else if (marker === 0xc4) {
      check(length >= 20);
      huffman = true;
    } else if (marker === 0xda) {
      check(frame && quant && huffman && b[p + 2] > 0 && b[p + 2] <= frame &&
        length === 6 + 2 * b[p + 2] && base + p + length < file.size - 2);
      return;
    } else check((marker >= 0xe0 && marker <= 0xef) || marker === 0xfe || marker === 0xdd);
    p += length;
  }
  check(false);
}

async function webp(file: Reader) {
  const h = await file.read(0, 12);
  check(h.toString("latin1", 0, 4) === "RIFF" && h.readUInt32LE(4) + 8 === file.size &&
    h.toString("latin1", 8) === "WEBP");
  let p = 12, image = false, width = 0, height = 0;
  while (p < file.size) {
    const b = await file.read(p, Math.min(18, file.size - p));
    check(b.length >= 8);
    const name = b.toString("latin1", 0, 4), n = b.readUInt32LE(4);
    check(n > 0 && p + 8 + n + (n & 1) <= file.size);
    if (name === "VP8X") {
      check(p === 12 && n === 10 && !(b[8] & 0xc1) && !b.readUIntLE(9, 3));
      check(!(b[8] & 2), "animation");
      width = 1 + b.readUIntLE(12, 3);
      height = 1 + b.readUIntLE(15, 3);
      dimensions(width, height);
    } else if (name === "VP8 " || name === "VP8L") {
      check(!image);
      let w, h;
      if (name === "VP8 ") {
        check(n > 10 && !(b[8] & 1) && (b.readUIntLE(8, 3) >>> 5) < n - 3 &&
          b.readUIntBE(11, 3) === 0x9d012a);
        w = b.readUInt16LE(14) & 16383;
        h = b.readUInt16LE(16) & 16383;
      } else {
        check(n > 5 && b[8] === 0x2f && !(b[12] & 0xe0));
        const bits = b.readUInt32LE(9);
        w = (bits & 16383) + 1;
        h = ((bits >>> 14) & 16383) + 1;
      }
      dimensions(w, h);
      check(!width || (width === w && height === h));
      image = true;
    } else {
      check(name !== "ANIM" && name !== "ANMF", "animation");
      if (["EXIF", "XMP ", "ICCP", "ALPH"].includes(name)) check(width);
      else check(image && /^[ -~]{4}$/.test(name)); // Bloques opcionales tras la imagen.
    }
    p += 8 + n + (n & 1);
  }
  check(image && p === file.size);
}

export function photo(file: Reader, mime: string) {
  if (mime === "image/jpeg") return jpeg(file);
  if (mime === "image/png") return png(file);
  check(mime === "image/webp");
  return webp(file);
}
