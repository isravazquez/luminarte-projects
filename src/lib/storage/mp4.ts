import type { Buffer } from "node:buffer";
import { check, dimensions, type Reader } from "./inspect.ts";

function box(b: Buffer, p: number, remaining: number) {
  check(p + 8 <= b.length);
  const kind = b.toString("latin1", p + 4, p + 8);
  const raw = b.readUInt32BE(p);
  const header = raw === 1 ? 16 : 8;
  check(p + header <= b.length);
  const size = raw === 1 ? Number(b.readBigUInt64BE(p + 8)) : raw || remaining;
  check(size >= header && size <= remaining);
  // ISO BMFF: UUID extendido de 16 bytes, también en cajas anidadas.
  if (kind === "uuid") check(size >= header + 16);
  return { kind, size, header };
}
function children(b: Buffer, start = 0) {
  const result: { kind: string; bytes: Buffer }[] = [];
  for (let p = start; p < b.length;) {
    const { kind, size, header } = box(b, p, b.length - p);
    check(result.length < 128 && !["sinf", "pssh", "mvex", "moof"].includes(kind));
    result.push({ kind, bytes: b.subarray(p + header, p + size) });
    p += size;
  }
  return result;
}
function one(items: ReturnType<typeof children>, name: string, min = 0) {
  const found = items.filter(item => item.kind === name);
  check(found.length === 1 && found[0].bytes.length >= min);
  return found[0].bytes;
}
function table(b: Buffer, width: number) {
  const n = b.readUInt32BE(4);
  check(n && n <= 100000 && b.length === 8 + n * width);
  return n;
}

// Enteros Exp-Golomb de la cabecera, retirando los bytes de prevención de emulación.
function prefix(data: Buffer) {
  const bytes: number[] = [];
  for (let i = 0; i < Math.min(32, data.length); i++) {
    if (i >= 2 && data[i] === 3 && !data[i - 1] && !data[i - 2]) continue;
    bytes.push(data[i]);
  }
  let pos = 0;
  function bit() {
    check(pos < bytes.length * 8);
    const value = (bytes[pos >> 3] >> (7 - pos % 8)) & 1;
    pos++;
    return value;
  }
  return () => {
    let zeros = 0;
    while (!bit()) check(++zeros <= 24);
    let value = 1;
    while (zeros--) value = 2 * value + bit();
    return value - 1;
  };
}

function avcConfig(avc: Buffer) {
  check(avc[0] === 1 && (avc[4] & 3) === 3);
  const sequences = new Set<number>(), pictures = new Set<number>();
  let p = 6;
  for (const type of [7, 8]) {
    const n = type === 7 ? avc[5] & 31 : avc[p++];
    check(n > 0 && n <= 32);
    for (let i = 0; i < n; i++) {
      check(p + 3 <= avc.length);
      const length = avc.readUInt16BE(p);
      check(length && p + 2 + length <= avc.length && (avc[p + 2] & 31) === type);
      const payload = avc.subarray(p + 3, p + 2 + length);
      if (type === 7) {
        const id = prefix(payload.subarray(3))();
        check(id <= 31);
        sequences.add(id);
      } else {
        const field = prefix(payload);
        const id = field();
        check(id <= 255 && sequences.has(field()));
        pictures.add(id);
      }
      p += 2 + length;
    }
  }
  return pictures;
}

async function videoSample(file: Reader, offset: number, length: number, pictures: Set<number>) {
  let picture = false;
  // Las longitudes NAL permiten saltar los datos comprimidos, incluso en fotogramas grandes.
  for (let i = 0; i < 32 && length; i++) {
    check(length >= 5);
    const h = await file.read(offset, Math.min(37, length));
    const n = h.readUInt32BE(), type = h[4] & 31;
    check(n && n + 4 <= length && !(h[4] & 128) && type > 0 && type <= 23);
    if (type === 1 || type === 5) {
      const field = prefix(h.subarray(5, n + 4));
      check(field() <= 250000 && field() <= 9 && pictures.has(field()));
      picture = true;
    }
    length -= n + 4;
    offset += n + 4;
  }
  check(!length && picture);
}

// Perfil progresivo autocontenido: AVC y, opcionalmente, AAC. No recorrer mdat en JS.
export async function mp4(file: Reader) {
  let moov: Buffer | undefined, boxes = 0;
  const regions: { start: number; end: number }[] = [];
  for (let p = 0; p < file.size;) {
    check(++boxes <= 64, "complexity");
    const h = await file.read(p, Math.min(16, file.size - p));
    const { kind, size, header } = box(h, 0, file.size - p);
    if (!p) {
      check(kind === "ftyp" && size >= header + 8 && size <= 1024 && size % 4 === 0);
      const brands = await file.read(header, size - header);
      // Marca principal o compatible, sin interpretar la versión menor como marca.
      let compatible = false;
      for (let i = 0; i < brands.length; i += 4) {
        if (i !== 4 && /^(isom|iso[2-9]|mp4[12]|avc1|M4V )$/.test(brands.toString("latin1", i, i + 4))) {
          compatible = true;
        }
      }
      check(compatible, "container");
    } else if (kind === "moov") {
      check(!moov);
      moov = await file.read(p + header, size - header);
    } else if (kind === "mdat") {
      check(size > header);
      regions.push({ start: p + header, end: p + size });
    } else {
      // Cajas auxiliares sin intervenir en la selección de pistas ni en los offsets.
      check(["free", "skip", "wide", "uuid"].includes(kind), "container");
    }
    p += size;
  }
  check(moov && regions.length);
  const movie = children(moov);
  const mvhd = one(movie, "mvhd", 100);
  check(mvhd[0] <= 1 && mvhd.readUInt32BE(mvhd[0] ? 20 : 12) > 0);
  const tracks = movie.filter(item => item.kind === "trak");
  check(tracks.length > 0 && tracks.length <= 2);
  let videos = 0;
  for (const track of tracks) {
    const trak = children(track.bytes);
    one(trak, "tkhd", 84);
    const mdia = children(one(trak, "mdia"));
    const mdhd = one(mdia, "mdhd", 24);
    check(mdhd[0] <= 1 && mdhd.readUInt32BE(mdhd[0] ? 20 : 12) > 0);
    const handler = one(mdia, "hdlr", 12).toString("latin1", 8, 12);
    check(handler === "vide" || handler === "soun");
    const minf = children(one(mdia, "minf"));
    const dref = one(children(one(minf, "dinf")), "dref", 20);
    check(dref.length === 20 && dref.readUInt32BE(4) === 1 &&
      one(children(dref, 8), "url ", 4).readUInt32BE() === 1, "external");
    const stbl = children(one(minf, "stbl"));
    const stsd = one(stbl, "stsd", 16);
    const entries = children(stsd, 8);
    check(stsd.readUInt32BE(4) === 1 && entries.length === 1);
    const { kind, bytes } = entries[0];
    check(bytes.length >= 28 && bytes.readUInt16BE(6) === 1);
    let pictures: Set<number> | undefined;
    if (handler === "vide") {
      videos++;
      check((kind === "avc1" || kind === "avc3") && bytes.length >= 78, "codec");
      dimensions(bytes.readUInt16BE(24), bytes.readUInt16BE(26));
      const avc = one(children(bytes, 78), "avcC", 8);
      pictures = avcConfig(avc);
    } else {
      check(kind === "mp4a" && bytes.readUInt16BE(8) === 0, "codec");
      one(children(bytes, 28), "esds", 12);
    }
    const sizes = one(stbl, "stsz", 12);
    const fixed = sizes.readUInt32BE(4), count = sizes.readUInt32BE(8);
    check(count > 0 && count <= 100000 && sizes.length === 12 + (fixed ? 0 : count * 4));
    const times = one(stbl, "stts", 16), runs = table(times, 8);
    let samples = 0;
    for (let i = 0; i < runs; i++) samples += times.readUInt32BE(8 + 8 * i);
    check(samples === count);
    const wide = stbl.some(item => item.kind === "co64");
    check(!wide || !stbl.some(item => item.kind === "stco"));
    const offsets = one(stbl, wide ? "co64" : "stco", 8);
    const chunks = table(offsets, wide ? 8 : 4);
    const mapping = one(stbl, "stsc", 20), changes = table(mapping, 12);
    let sample = 0, entry = 0, per = 0, region = 0, last = regions[0].start;
    for (let i = 0; i < chunks; i++) {
      if (entry < changes && mapping.readUInt32BE(8 + entry * 12) === i + 1) {
        per = mapping.readUInt32BE(12 + entry * 12);
        check(per && mapping.readUInt32BE(16 + entry * 12) === 1);
        entry++;
      }
      const offset = wide ? Number(offsets.readBigUInt64BE(8 + i * 8)) : offsets.readUInt32BE(8 + i * 4);
      check(per && offset >= last && sample + per <= count);
      while (region < regions.length && offset >= regions[region].end) region++;
      check(region < regions.length && offset >= regions[region].start);
      const end = regions[region].end;
      last = offset;
      for (let j = 0; j < per; j++, sample++) {
        const length = fixed || sizes.readUInt32BE(12 + sample * 4);
        check(length > 0 && last + length <= end);
        if (pictures && (!sample || sample === count - 1)) await videoSample(file, last, length, pictures);
        last += length;
      }
    }
    check(sample === count && entry === changes);
  }
  check(videos === 1);
}
