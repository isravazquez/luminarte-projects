import { check, type Reader } from "./inspect.ts";
import { photo } from "./photos.ts";

type Obj = Record<string, unknown>;
function object(value: unknown): Obj {
  check(value && typeof value === "object" && !Array.isArray(value));
  return value as Obj;
}
function list(value: unknown): unknown[] {
  check(Array.isArray(value) && value.length <= 4096);
  return value;
}
function integer(value: unknown, max = 100 * 1048576) {
  check(typeof value === "number" && Number.isSafeInteger(value) && value >= 0 && value <= max);
  return value;
}

// No cargar decodificadores externos ni admitir extensiones con recursos no inspeccionados.
const supported = new Set(["KHR_materials_emissive_strength", "KHR_materials_unlit",
  "KHR_texture_transform", "KHR_materials_ior", "KHR_materials_transmission",
  "KHR_materials_clearcoat", "KHR_materials_specular", "KHR_lights_punctual"]);

export async function glb(file: Reader) {
  const h = await file.read(0, 20);
  check(h.toString("latin1", 0, 4) === "glTF" && h.readUInt32LE(4) === 2 &&
    h.readUInt32LE(8) === file.size && h.toString("latin1", 16) === "JSON");
  const length = h.readUInt32LE(12);
  check(length > 0 && length <= 1048576 && length % 4 === 0 && length + 28 < file.size);
  const bytes = await file.read(20, length);
  const root = object(JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)));
  let nodes = 0;
  function inspect(value: unknown, depth: number) {
    check(depth < 48 && ++nodes <= 50000, "complexity");
    if (typeof value === "number") check(Number.isFinite(value));
    if (!value || typeof value !== "object") return;
    for (const [key, item] of Object.entries(value)) {
      check(!["uri", "url", "__proto__", "constructor", "prototype"].includes(key.toLowerCase()), "external");
      if (key === "extensions") check(Object.keys(object(item)).every(name => supported.has(name)), "extension");
      inspect(item, depth + 1);
    }
  }
  inspect(root, 0);
  check(object(root.asset).version === "2.0");
  for (const name of list(root.extensionsRequired ?? [])) check(typeof name === "string" && supported.has(name));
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
  const accessors = list(root.accessors).map(value => {
    const a = object(value);
    const view = views[integer(a.bufferView, views.length - 1)];
    const unit = components[integer(a.componentType)], count = integer(a.count, 10000000);
    const offset = integer(a.byteOffset ?? 0);
    check(!a.sparse && unit && count && typeof a.type === "string" && Object.hasOwn(types, a.type));
    const width = unit * types[a.type], stride = view.stride || width;
    check(stride >= width && (offset + view.start) % unit === 0 &&
      offset + stride * (count - 1) + width <= view.n);
    return { count, type: a.type, component: a.componentType };
  });
  const meshes = list(root.meshes);
  let vertices = 0;
  for (const mesh of meshes) {
    const primitives = list(object(mesh).primitives);
    check(primitives.length > 0);
    for (const entry of primitives) {
      const primitive = object(entry);
      const attributes = object(primitive.attributes);
      const position = accessors[integer(attributes.POSITION, accessors.length - 1)];
      check(position.type === "VEC3" && position.component === 5126);
      check((vertices += position.count) <= 5000000, "complexity");
      for (const index of Object.values(attributes)) check(accessors[integer(index, accessors.length - 1)].count === position.count);
      if (primitive.indices !== undefined) {
        const indices = accessors[integer(primitive.indices, accessors.length - 1)];
        check(indices.type === "SCALAR" && [5121, 5123, 5125].includes(Number(indices.component)));
      }
      if (primitive.material !== undefined) integer(primitive.material, list(root.materials).length - 1);
      integer(primitive.mode ?? 4, 6);
    }
  }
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
  check(images.length <= 16, "complexity");
  for (const item of images) {
    const image = object(item);
    const view = views[integer(image.bufferView, views.length - 1)];
    check(typeof image.mimeType === "string" && view.n <= 12 * 1048576);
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
