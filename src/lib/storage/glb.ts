import { check, InvalidMedia, type Reader } from "./inspect.ts";
import { photo } from "./photos.ts";
import { limits, maxMetadata, MiB } from "./contracts.ts";

type Obj = Record<string, unknown>;
function object(value: unknown): Obj {
  check(value && typeof value === "object" && !Array.isArray(value));
  return value as Obj;
}
function list(value: unknown): unknown[] {
  check(Array.isArray(value) && value.length <= 4096);
  return value;
}
function integer(value: unknown, max = limits.model.size * MiB) {
  check(typeof value === "number" && Number.isSafeInteger(value) && value >= 0 && value <= max);
  return value;
}

// No cargar decodificadores externos ni admitir extensiones con recursos no inspeccionados.
const draco = "KHR_draco_mesh_compression";
const supported = new Set([draco, "KHR_materials_emissive_strength", "KHR_materials_unlit",
  "KHR_texture_transform", "KHR_materials_ior", "KHR_materials_transmission",
  "KHR_materials_clearcoat", "KHR_materials_specular", "KHR_lights_punctual",
  "KHR_materials_sheen", "KHR_materials_volume", "KHR_materials_iridescence",
  "KHR_materials_anisotropy", "KHR_materials_dispersion", "KHR_materials_variants"]);

// Draco 2.2, malla triangular. Acotar la conectividad antes de que el visor
// reserve memoria. EdgeBreaker puede reconstruir vértices extra en las costuras.
async function meshHeader(file: Reader, offset: number, length: number, vertices: number, indices: number) {
  const h = await file.read(offset, Math.min(length, 48));
  check(h.length >= 16 && h.toString("latin1", 0, 5) === "DRACO");
  check(h[5] === 2 && h[6] === 2 && h[7] === 1 && h[8] <= 1 && !h.readUInt16LE(9), "draco");
  let p = 11;
  function count() {
    let value = 0;
    for (let shift = 0; shift < 28; shift += 7) {
      check(p < h.length);
      const byte = h[p++];
      value += (byte & 127) * 2 ** shift;
      if (!(byte & 128)) return value;
    }
    throw new InvalidMedia("complexity");
  }
  if (h[8] === 0) {
    check(count() * 3 === indices && count() === vertices);
  } else {
    check(h[p++] <= 1, "draco");
    const points = count(), faces = count();
    check(points > 0 && points <= vertices && faces * 3 === indices);
    check(p < h.length && h[p++] <= 32, "complexity");
    const symbols = count(), splits = count();
    check(symbols > 0 && symbols <= faces && splits <= symbols);
  }
  check(p < length);
}

export async function glb(file: Reader) {
  const h = await file.read(0, 20);
  check(h.toString("latin1", 0, 4) === "glTF" && h.readUInt32LE(4) === 2 &&
    h.readUInt32LE(8) === file.size && h.toString("latin1", 16) === "JSON");
  const length = h.readUInt32LE(12);
  check(length <= maxMetadata, "complexity");
  check(length > 0 && length % 4 === 0 && length + 28 < file.size);
  const bytes = await file.read(20, length);
  const root = object(JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)));
  let nodes = 0, compressed = 0;
  function inspect(value: unknown, depth: number) {
    check(depth < 48 && ++nodes <= 50000, "complexity");
    if (typeof value === "number") check(Number.isFinite(value));
    if (!value || typeof value !== "object") return;
    for (const [key, item] of Object.entries(value)) {
      check(!["uri", "url", "__proto__", "constructor", "prototype"].includes(key.toLowerCase()), "external");
      if (key === "extensions") {
        const names = Object.keys(object(item));
        check(names.every(name => supported.has(name) ||
          (name.startsWith("KHR_materials_") && !required.has(name))), "extension");
        if (names.includes(draco)) compressed++;
      }
      inspect(item, depth + 1);
    }
  }
  const required = new Set(list(root.extensionsRequired ?? []));
  inspect(root, 0);
  check(object(root.asset).version === "2.0");
  for (const name of required) check(typeof name === "string" && supported.has(name), "extension");
  if (compressed) check(list(root.extensionsUsed).includes(draco) && compressed <= 48, "complexity");
  const bin = await file.read(20 + length, 8);
  const base = 28 + length, binSize = bin.readUInt32LE();
  check(binSize % 4 === 0 && binSize + base === file.size && bin.readUInt32LE(4) === 0x004e4942);
  const buffers = list(root.buffers);
  check(buffers.length === 1);
  const size = integer(object(buffers[0]).byteLength, binSize);
  check(binSize - size < 4);
  const views = list(root.bufferViews).map(value => {
    const v = object(value);
    const start = integer(v.byteOffset ?? 0), n = integer(v.byteLength);
    const stride = integer(v.byteStride ?? 0, 252);
    check(v.buffer === 0 && n && start + n <= size && stride % 4 === 0);
    return { start, n, stride };
  });
  const components: Record<number, number> = { 5120: 1, 5121: 1, 5122: 2, 5123: 2, 5125: 4, 5126: 4 };
  const types: Record<string, number> = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT2: 4, MAT3: 9, MAT4: 16 };
  const unbound = new Set<number>();
  const accessors = list(root.accessors).map((value, index) => {
    const a = object(value);
    const unit = components[integer(a.componentType)], count = integer(a.count, 10000000);
    const offset = integer(a.byteOffset ?? 0);
    check(!a.sparse && unit && count && typeof a.type === "string" && Object.hasOwn(types, a.type));
    const width = unit * types[a.type];
    const descriptor = { count, type: a.type, component: a.componentType, width, stored: a.bufferView !== undefined };
    if (a.bufferView === undefined) {
      check(required.has(draco) && !offset);
      unbound.add(index);
      return descriptor;
    }
    const view = views[integer(a.bufferView, views.length - 1)];
    const stride = view.stride || width;
    check(stride >= width && (offset + view.start) % unit === 0 &&
      offset + stride * (count - 1) + width <= view.n);
    return descriptor;
  });
  const meshes = list(root.meshes);
  let vertices = 0, decoded = 0;
  for (const mesh of meshes) {
    const primitives = list(object(mesh).primitives);
    check(primitives.length > 0);
    for (const entry of primitives) {
      const primitive = object(entry);
      const attributes = object(primitive.attributes);
      const extension = object(primitive.extensions ?? {})[draco];
      const position = accessors[integer(attributes.POSITION, accessors.length - 1)];
      check(position.type === "VEC3" && position.component === 5126);
      check((vertices += position.count) <= 5000000, "complexity");
      const encoded = extension === undefined ? null : object(extension);
      const mapping = encoded && object(encoded.attributes);
      if (mapping) {
        compressed--;
        const ids = Object.values(mapping);
        check(Object.hasOwn(mapping, "POSITION") && ids.length <= 32 && new Set(ids).size === ids.length);
        for (const [name, id] of Object.entries(mapping)) {
          check(Object.hasOwn(attributes, name));
          integer(id, 65535);
        }
        check(primitive.indices !== undefined && (primitive.mode ?? 4) === 4, "draco");
      }
      for (const [name, index] of Object.entries(attributes)) {
        const id = integer(index, accessors.length - 1);
        const attr = accessors[id];
        check(attr.count === position.count);
        if (mapping && Object.hasOwn(mapping, name)) {
          unbound.delete(id);
          decoded += attr.width * attr.count;
        } else check(attr.stored);
      }
      if (primitive.indices !== undefined) {
        const id = integer(primitive.indices, accessors.length - 1);
        const indices = accessors[id];
        check(indices.type === "SCALAR" && [5121, 5123, 5125].includes(Number(indices.component)));
        if (encoded) {
          unbound.delete(id);
          decoded += 4 * indices.count;
          check(decoded <= 100 * 1048576, "complexity");
          const view = views[integer(encoded.bufferView, views.length - 1)];
          check(!view.stride);
          await meshHeader(file, base + view.start, view.n, position.count, indices.count);
        } else check(indices.stored);
      }
      if (primitive.material !== undefined) integer(primitive.material, list(root.materials).length - 1);
      integer(primitive.mode ?? 4, 6);
    }
  }
  check(!compressed && !unbound.size);
  const graph = list(root.nodes).map(object);
  const scenes = list(root.scenes);
  const scene = object(scenes[integer(root.scene ?? 0, scenes.length - 1)]);
  const seen = new Set<number>();
  let visible = false;
  function visit(index: unknown, depth: number) {
    const id = integer(index, graph.length - 1);
    check(depth <= 64 && !seen.has(id));
    seen.add(id);
    const node = graph[id];
    if (node.mesh !== undefined) { integer(node.mesh, meshes.length - 1); visible = true; }
    for (const child of list(node.children ?? [])) visit(child, depth + 1);
  }
  for (const index of list(scene.nodes)) visit(index, 0);
  check(visible && vertices > 0);
  const images = list(root.images ?? []);
  check(images.length <= 32, "complexity");
  for (const item of images) {
    const image = object(item);
    const view = views[integer(image.bufferView, views.length - 1)];
    check(typeof image.mimeType === "string" && view.n <= limits.image.size * MiB);
    const at = (p: number, n: number) => {
      check(p >= 0 && p + n <= view.n);
      return base + view.start + p;
    };
    await photo({ size: view.n, read: (p, n) => file.read(at(p, n), n),
      stream: (p, n) => file.stream(at(p, n), n),
      crc: (p, n, sum) => file.crc(at(p, n), n, sum) }, image.mimeType);
  }
  for (const texture of list(root.textures ?? [])) integer(object(texture).source, images.length - 1);
}
